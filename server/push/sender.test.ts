import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, randomUUID, type ECDH } from "node:crypto";
import { describe, test } from "node:test";
import fc from "fast-check";
import { TurnAlertSender, type PushTransport, type SenderLimits, type Timers } from "./sender.ts";
import type { LiveRow, Revision, RowOutcome, TurnAlertRows } from "./store.ts";
import type { StillWanted, TurnAlert } from "./types.ts";
import { vapidKeys, type VapidKeys } from "./vapid.ts";
import type { PushAnswer } from "./webPush.ts";

/*
 * The sender (docs/design/design-v1-turn-alerts.md 4.6) against rows in
 * memory, a scripted push service and a clock the test moves.
 */

const ROOM = "K7QHMXA2";
const ORIGIN = "https://vtt.example.com";

/** Timers on the test's clock, run in time order by `advance`. */
class Clock implements Timers {
  now = Date.UTC(2026, 10, 28, 12);
  #seq = 0;
  #due = new Map<number, { at: number; fn: () => void }>();
  set(fn: () => void, ms: number): unknown {
    const id = ++this.#seq;
    this.#due.set(id, { at: this.now + ms, fn });
    return id;
  }
  clear(handle: unknown): void {
    this.#due.delete(handle as number);
  }
  /** Moves the clock, running each timer that comes due on the way. */
  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      await settle();
      const next = [...this.#due.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.#due.delete(next[0]);
      this.now = Math.max(this.now, next[1].at);
      next[1].fn();
    }
    this.now = end;
    await settle();
  }
  get timers(): number {
    return this.#due.size;
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}

type Row = LiveRow;

/** Rows in memory, applying an outcome only to the revision it names, as the store's statements do. */
class Rows implements TurnAlertRows {
  rows: Row[] = [];
  outcomes: Array<{ revision: string; outcome: RowOutcome }> = [];
  reads = 0;
  gate: Promise<void> | null = null;
  onRead: () => void = () => undefined;
  async liveRows(roomId: string, memberId: string): Promise<LiveRow[]> {
    this.reads++;
    this.onRead();
    if (this.gate) await this.gate;
    return this.rows.filter((r) => r.roomId === roomId && (r as Row & { memberId?: string }).memberId === memberId).map((r) => ({ ...r }));
  }
  async outcome(revision: Revision, outcome: RowOutcome): Promise<void> {
    this.outcomes.push({ revision: rev(revision), outcome });
    const i = this.rows.findIndex((r) => rev(r) === rev(revision));
    if (i < 0) return;
    const row = this.rows[i]!;
    if (outcome === "ok") this.rows[i] = { ...row, proven: true };
    if (outcome === "gone") this.rows.splice(i, 1);
  }
  async sweep(): Promise<number> {
    return 0;
  }
}

function rev(r: Revision): string {
  return `${r.sessionId}|${r.roomId}|${r.endpointHash.toString("hex")}|${r.vapidKey.toString("hex")}`;
}

/** Each row's browser side by its p256dh, so a test can read what was sent. */
const browsers = new Map<string, ECDH>();

function makeRow(keys: VapidKeys, memberId: string, endpoint: string, extra: Partial<Row> = {}): Row & { memberId: string } {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  browsers.set(ua.getPublicKey("hex"), ua);
  return {
    memberId,
    sessionId: randomUUID(),
    roomId: ROOM,
    endpoint,
    endpointHash: createHash("sha256").update(endpoint).digest(),
    p256dh: ua.getPublicKey(),
    auth: randomBytes(16),
    vapidKey: keys.fingerprint,
    proven: false,
    backedOff: false,
    ...extra,
  };
}

type Sent = { url: string; headers: Record<string, string>; body: Buffer; answer(a: PushAnswer): void; stop: AbortSignal };

/** A push service whose answers the test gives, at once by `script` or later by hand. */
class Service {
  sent: Sent[] = [];
  script: (url: string) => PushAnswer | null = () => ({ kind: "status", status: 201, retryAfterS: null });
  readonly transport: PushTransport = (url, headers, body, stop) =>
    new Promise<PushAnswer>((resolve) => {
      const entry: Sent = { url, headers, body, answer: resolve, stop };
      this.sent.push(entry);
      stop.addEventListener("abort", () => resolve({ kind: "aborted" }), { once: true });
      const scripted = this.script(url);
      if (scripted) resolve(scripted);
    });
  to(endpoint: string): Sent[] {
    return this.sent.filter((s) => s.url === endpoint);
  }
}

const status = (s: number, retryAfterS: number | null = null): PushAnswer => ({ kind: "status", status: s, retryAfterS });

type Logged = { level: "info" | "warn"; obj: Record<string, unknown>; msg: string };

function harness(opts: { limits?: Partial<SenderLimits>; keys?: VapidKeys; fakeOrigin?: string } = {}) {
  const keys = opts.keys ?? vapidKeys(randomBytes(32));
  const clock = new Clock();
  const rows = new Rows();
  const service = new Service();
  const logs: Logged[] = [];
  const sender = new TurnAlertSender({
    rows,
    keys,
    subject: ORIGIN,
    dispatcher: () => {
      throw new Error("the transport is the test's");
    },
    fakeOrigin: opts.fakeOrigin,
    log: {
      info: (obj, msg) => logs.push({ level: "info", obj: obj as Record<string, unknown>, msg }),
      warn: (obj, msg) => logs.push({ level: "warn", obj: obj as Record<string, unknown>, msg }),
    },
    now: () => clock.now,
    timers: clock,
    transport: service.transport,
    limits: opts.limits,
  });
  let turn = 0;
  const alert = (memberId: string, still: StillWanted = () => true, deadlineMs = 30_000): TurnAlert => {
    const a = { roomId: ROOM, memberId, roomName: "Curse of Strahd", turn: ++turn, deadline: clock.now + deadlineMs };
    sender.turn(a, still);
    return a;
  };
  return { keys, clock, rows, service, logs, sender, alert };
}

describe("the sender's answers (design 4.6)", () => {
  test("201 and 202 record the row proven, 404 and 410 delete it, each by the revision it sent to", async () => {
    for (const [code, outcome] of [
      [201, "ok"],
      [202, "ok"],
      [404, "gone"],
      [410, "gone"],
      [401, "denied"],
      [403, "denied"],
      [400, "failed"],
      [413, "failed"],
    ] as const) {
      const h = harness();
      const row = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree");
      h.rows.rows.push(row);
      h.service.script = () => status(code);
      h.alert("bree");
      await h.clock.advance(0);
      assert.equal(h.service.sent.length, 1, String(code));
      assert.deepEqual(h.rows.outcomes, [{ revision: rev(row), outcome }], String(code));
      await h.sender.close();
    }
  });

  test("a 410 that lands after a PUT replaced the endpoint deletes nothing, and a late 201 proves nothing", async () => {
    for (const late of [410, 201]) {
      const h = harness();
      const row = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/old");
      h.rows.rows.push(row);
      h.service.script = () => null;
      h.alert("bree");
      await h.clock.advance(0);
      assert.equal(h.service.sent.length, 1);
      // The PUT rewrites the row while the request is out: a new endpoint, unproven.
      const replaced = { ...row, endpoint: "https://fcm.googleapis.com/fcm/send/new", endpointHash: createHash("sha256").update("new").digest(), proven: false };
      h.rows.rows[0] = replaced;
      h.service.sent[0]!.answer(status(late));
      await h.clock.advance(0);
      assert.equal(h.rows.outcomes[0]?.revision, rev(row), "the outcome names the revision read at dispatch");
      assert.deepEqual(h.rows.rows, [replaced], "the new row is untouched");
      await h.sender.close();
    }
  });

  test("a 5xx or a failed request is retried once after 5 s, and no more", async () => {
    for (const first of [status(500), status(503), { kind: "failed" } as const]) {
      const h = harness();
      h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
      h.service.script = () => first;
      h.alert("bree");
      await h.clock.advance(4_999);
      assert.equal(h.service.sent.length, 1);
      assert.equal(h.rows.reads, 1);
      await h.clock.advance(1);
      assert.equal(h.service.sent.length, 2, "one retry");
      assert.equal(h.rows.reads, 2, "the retry reads the rows again");
      await h.clock.advance(60_000);
      assert.equal(h.service.sent.length, 2, "and no second");
      assert.deepEqual(h.rows.outcomes, []);
      await h.sender.close();
    }
  });

  test("a retry that succeeds proves the row", async () => {
    const h = harness();
    const row = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree");
    h.rows.rows.push(row);
    let n = 0;
    h.service.script = () => (n++ === 0 ? status(502) : status(201));
    h.alert("bree");
    await h.clock.advance(5_000);
    assert.deepEqual(h.rows.outcomes, [{ revision: rev(row), outcome: "ok" }]);
    await h.sender.close();
  });

  test("a retry goes only to the rows that failed, and only while each is the revision that failed", async () => {
    const h = harness();
    const failing = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/phone");
    const fine = makeRow(h.keys, "bree", "https://updates.push.services.mozilla.com/wpush/v2/laptop");
    const replacedLater = makeRow(h.keys, "bree", "https://web.push.apple.com/tablet");
    h.rows.rows.push(failing, fine, replacedLater);
    h.service.script = (url) => (url.includes("mozilla") ? status(201) : status(500));
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 3);
    h.rows.rows[2] = { ...replacedLater, endpoint: "https://web.push.apple.com/tablet2", endpointHash: createHash("sha256").update("t2").digest() };
    await h.clock.advance(5_000);
    assert.deepEqual(h.service.sent.slice(3).map((s) => s.url), [failing.endpoint]);
    await h.sender.close();
  });

  test("a 429 skips that push host until its Retry-After, and other hosts go on", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"), makeRow(h.keys, "bree", "https://web.push.apple.com/bree"));
    h.service.script = (url) => (url.includes("fcm") ? status(429, 30) : status(201));
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 2);
    h.alert("bree");
    await h.clock.advance(0);
    assert.deepEqual(h.service.sent.slice(2).map((s) => new URL(s.url).hostname), ["web.push.apple.com"]);
    await h.clock.advance(30_000);
    h.alert("bree");
    await h.clock.advance(0);
    assert.deepEqual(h.service.sent.slice(3).map((s) => new URL(s.url).hostname).sort(), ["fcm.googleapis.com", "web.push.apple.com"]);
    await h.sender.close();
  });

  test("a 429 without Retry-After skips its host a minute", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
    h.service.script = () => status(429);
    h.alert("bree");
    await h.clock.advance(59_999);
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 1);
    await h.clock.advance(1);
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 2);
    await h.sender.close();
  });
});

describe("refusals: the row's back-off, the key fingerprint and the host's (D-261128-271 to 273, 282)", () => {
  test("a row under another key and a row backed off get no request, and nothing deletes them", async () => {
    const h = harness();
    const old = vapidKeys(randomBytes(32));
    const stale = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/stale", { vapidKey: old.fingerprint, proven: true });
    const backedOff = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/backed", { backedOff: true });
    const good = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/good");
    h.rows.rows.push(stale, backedOff, good);
    h.alert("bree");
    await h.clock.advance(0);
    assert.deepEqual(h.service.sent.map((s) => s.url), [good.endpoint]);
    assert.deepEqual(h.rows.outcomes.map((o) => o.revision), [rev(good)]);
    await h.sender.close();
  });

  test("a hostile row and a stale-key row on FCM beside Bree's good row: her push goes at once, every time", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    const stale = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/stale", { vapidKey: vapidKeys(randomBytes(32)).fingerprint });
    const hostile = makeRow(h.keys, "mallory", "https://fcm.googleapis.com/fcm/send/hostile");
    const good = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/good");
    h.rows.rows.push(stale, hostile, good);
    h.service.script = (url) => (url === hostile.endpoint ? status(403) : status(201));
    for (let i = 0; i < 3; i++) {
      h.alert("mallory");
      h.alert("bree");
      await h.clock.advance(0);
    }
    assert.equal(h.service.to(good.endpoint).length, 3, "every one of Bree's pushes went");
    assert.equal(h.service.to(stale.endpoint).length, 0, "the stale row got no request");
    assert.equal(h.service.to(hostile.endpoint).length, 3, "the hostile row backs off only itself, here by its own outcome write");
    await h.sender.close();
  });

  test("401 or 403 on a row never proven backs off that row, warns once an hour per host, and leaves the host open", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    const a = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/a");
    const b = makeRow(h.keys, "cara", "https://fcm.googleapis.com/fcm/send/b");
    h.rows.rows.push(a, b);
    h.service.script = (url) => (url === a.endpoint ? status(403) : status(201));
    h.alert("bree");
    h.alert("bree");
    await h.clock.advance(0);
    h.alert("cara");
    await h.clock.advance(0);
    assert.equal(h.service.to(b.endpoint).length, 1, "the host's other rows unaffected");
    assert.deepEqual(h.rows.outcomes.filter((o) => o.revision === rev(a)).map((o) => o.outcome), ["denied", "denied"]);
    const warnings = () => h.logs.filter((l) => l.level === "warn" && l.msg === "a push service refused a turn alert");
    assert.equal(warnings().length, 1, "one warning for two refusals");
    await h.clock.advance(3_600_000);
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(warnings().length, 2, "another an hour on");
    assert.deepEqual(warnings()[0]!.obj, { roomId: ROOM, host: "fcm.googleapis.com", status: 403 });
    await h.sender.close();
  });

  test("401 or 403 on a row proven under the current key backs off its host 15 minutes, doubling to an hour while it repeats", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    const proven = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/proven", { proven: true });
    const other = makeRow(h.keys, "cara", "https://fcm.googleapis.com/fcm/send/other");
    const apple = makeRow(h.keys, "cara", "https://web.push.apple.com/other");
    h.rows.rows.push(proven, other, apple);
    h.service.script = (url) => (url === proven.endpoint ? status(401) : status(201));
    const sentTo = (row: Row) => h.service.to(row.endpoint).length;
    const tryCara = async () => {
      h.alert("cara");
      await h.clock.advance(0);
    };
    h.alert("bree");
    await h.clock.advance(0);
    await tryCara();
    assert.equal(sentTo(other), 0, "the host is backed off");
    assert.equal(sentTo(apple), 1, "another host is not");
    await h.clock.advance(15 * 60_000 - 1);
    await tryCara();
    assert.equal(sentTo(other), 0);
    await h.clock.advance(1);
    // The proven row refuses again before Cara's row is tried: 30 minutes now.
    h.alert("bree");
    await h.clock.advance(0);
    await h.clock.advance(30 * 60_000 - 1);
    await tryCara();
    assert.equal(sentTo(other), 0, "doubled to 30 minutes");
    await h.clock.advance(1);
    h.alert("bree");
    await h.clock.advance(0);
    h.alert("bree");
    await h.clock.advance(60 * 60_000);
    h.alert("bree");
    await h.clock.advance(0);
    await h.clock.advance(60 * 60_000 - 1);
    await tryCara();
    assert.equal(sentTo(other), 0, "held to an hour");
    await h.clock.advance(1);
    await tryCara();
    assert.equal(sentTo(other), 1);
    await h.sender.close();
  });

  test("a success from the host ends its doubling, so the next proven refusal backs it off 15 minutes again", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    const proven = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/proven", { proven: true });
    const other = makeRow(h.keys, "cara", "https://fcm.googleapis.com/fcm/send/other");
    h.rows.rows.push(proven, other);
    let refuse = true;
    h.service.script = (url) => (url === proven.endpoint && refuse ? status(403) : status(201));
    h.alert("bree");
    await h.clock.advance(15 * 60_000);
    refuse = false;
    h.alert("cara");
    await h.clock.advance(0);
    assert.equal(h.service.to(other.endpoint).length, 1);
    refuse = true;
    h.alert("bree");
    await h.clock.advance(15 * 60_000);
    h.alert("cara");
    await h.clock.advance(0);
    assert.equal(h.service.to(other.endpoint).length, 2, "15 minutes again, not 30");
    await h.sender.close();
  });

  test("a row whose endpoint the push list no longer takes gets no request", async () => {
    const h = harness();
    h.rows.rows.push(makeRow(h.keys, "bree", "https://push.example.com/bree"), makeRow(h.keys, "bree", "http://fcm.googleapis.com/fcm/send/plain"));
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 0);
    await h.sender.close();
  });

  test("a proven row whose endpoint a PUT replaced, answering 403, backs off that row and not the host", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    // The store clears ok_at on the endpoint change, so the read at dispatch finds it unproven.
    const replaced = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/hostile", { proven: false });
    const other = makeRow(h.keys, "cara", "https://fcm.googleapis.com/fcm/send/other");
    h.rows.rows.push(replaced, other);
    h.service.script = (url) => (url === replaced.endpoint ? status(403) : status(201));
    h.alert("bree");
    await h.clock.advance(0);
    h.alert("cara");
    await h.clock.advance(0);
    assert.equal(h.service.to(other.endpoint).length, 1);
    assert.deepEqual(h.rows.outcomes[0], { revision: rev(replaced), outcome: "denied" });
    await h.sender.close();
  });

  test("the host rule judges the revision read at dispatch, not the row when the answer lands", async () => {
    // Unproven at dispatch, then proven by a parallel success before the 403 lands: the host stays open.
    const h = harness({ limits: { rowGapMs: 0 } });
    const row = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree");
    const other = makeRow(h.keys, "cara", "https://fcm.googleapis.com/fcm/send/other");
    h.rows.rows.push(row, other);
    h.service.script = () => null;
    h.alert("bree");
    await h.clock.advance(0);
    h.rows.rows[0] = { ...row, proven: true };
    h.service.sent[0]!.answer(status(403));
    await h.clock.advance(0);
    h.service.script = () => status(201);
    h.alert("cara");
    await h.clock.advance(0);
    assert.equal(h.service.to(other.endpoint).length, 1);
    await h.sender.close();
  });

  test("after a key change, old-key rows get no request and stay, and once renewed both rooms' rows alert", async () => {
    const before = vapidKeys(randomBytes(32));
    const h = harness();
    const roomA = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/phone", { vapidKey: before.fingerprint, proven: true });
    const roomB = { ...roomA, roomId: "M2XA7QH3" };
    h.rows.rows.push(roomA, roomB);
    h.sender.turn({ roomId: ROOM, memberId: "bree", roomName: "A", turn: 1, deadline: h.clock.now + 30_000 }, () => true);
    h.sender.turn({ roomId: "M2XA7QH3", memberId: "bree", roomName: "B", turn: 1, deadline: h.clock.now + 30_000 }, () => true);
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 0);
    assert.equal(h.rows.rows.length, 2, "kept");
    // One renewal PUT from room A rewrites both rows under the new key, unproven.
    h.rows.rows = h.rows.rows.map((r) => ({ ...r, vapidKey: h.keys.fingerprint, proven: false }));
    await h.clock.advance(15_000);
    h.sender.turn({ roomId: ROOM, memberId: "bree", roomName: "A", turn: 2, deadline: h.clock.now + 30_000 }, () => true);
    h.sender.turn({ roomId: "M2XA7QH3", memberId: "bree", roomName: "B", turn: 2, deadline: h.clock.now + 30_000 }, () => true);
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 2);
    await h.sender.close();
  });
});

describe("what the sender drops (D-261128-260)", () => {
  test("an alert past its deadline is dropped before its rows are read", async () => {
    const h = harness();
    h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
    h.service.script = () => null;
    // Four slow sends hold every slot while a fifth alert waits past its deadline.
    for (let i = 0; i < 4; i++) h.rows.rows.push(makeRow(h.keys, `m${i}`, `https://fcm.googleapis.com/fcm/send/m${i}`));
    for (let i = 0; i < 4; i++) h.alert(`m${i}`);
    await h.clock.advance(0);
    h.alert("bree", () => true, 30_000);
    await h.clock.advance(30_001);
    const reads = h.rows.reads;
    for (const s of h.service.sent) s.answer(status(201));
    await h.clock.advance(0);
    assert.equal(h.rows.reads, reads, "no read for the late alert");
    assert.equal(h.service.to("https://fcm.googleapis.com/fcm/send/bree").length, 0);
    assert.deepEqual(h.logs.filter((l) => l.msg === "turn alert dropped").map((l) => l.obj), [{ roomId: ROOM, reason: "late" }]);
    await h.sender.close();
  });

  test("still() is asked before dispatch, after the rows' read, and before the retry", async () => {
    // False before dispatch: no read at all.
    {
      const h = harness();
      h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
      h.alert("bree", () => false);
      await h.clock.advance(0);
      assert.equal(h.rows.reads, 0);
      assert.equal(h.service.sent.length, 0);
      await h.sender.close();
    }
    // False by the time the read answers: no request.
    {
      const h = harness();
      h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
      let wanted = true;
      h.rows.onRead = () => {
        wanted = false;
      };
      h.alert("bree", () => wanted);
      await h.clock.advance(0);
      assert.equal(h.rows.reads, 1);
      assert.equal(h.service.sent.length, 0);
      await h.sender.close();
    }
    // False before the retry: one request only.
    {
      const h = harness();
      h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
      let wanted = true;
      h.service.script = () => status(500);
      h.alert("bree", () => wanted);
      await h.clock.advance(0);
      wanted = false;
      await h.clock.advance(5_000);
      assert.equal(h.service.sent.length, 1);
      assert.equal(h.rows.reads, 1, "the retry stopped before reading");
      await h.sender.close();
    }
    // A kick before the retry: the read finds no row.
    {
      const h = harness();
      h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
      h.service.script = () => status(500);
      h.alert("bree");
      await h.clock.advance(0);
      h.rows.rows = [];
      await h.clock.advance(5_000);
      assert.equal(h.service.sent.length, 1);
      assert.equal(h.rows.reads, 2);
      await h.sender.close();
    }
  });

  test("the queue holds 200, dropping the oldest, and sends 4 at once", async () => {
    const h = harness();
    h.service.script = () => null;
    for (let i = 0; i < 210; i++) h.rows.rows.push(makeRow(h.keys, `m${i}`, `https://fcm.googleapis.com/fcm/send/m${i}`));
    for (let i = 0; i < 210; i++) h.alert(`m${i}`);
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 4, "4 at once");
    assert.equal(h.sender.pending, 204);
    for (let round = 0; round < 60; round++) {
      for (const s of h.service.sent) s.answer(status(201));
      await h.clock.advance(0);
    }
    const members = new Set(h.service.sent.map((s) => s.url.split("/").at(-1)));
    assert.equal(members.size, 204);
    for (const i of [4, 5, 6, 7, 8, 9]) assert.ok(!members.has(`m${i}`), `m${i} was among the oldest waiting and dropped`);
    for (const i of [0, 1, 2, 3, 10, 209]) assert.ok(members.has(`m${i}`), `m${i} went`);
    assert.equal(h.logs.filter((l) => l.msg === "turn alert dropped" && l.obj.reason === "queue full").length, 6);
    await h.sender.close();
  });

  test("Next pressed 20 times in a minute sends at most 4 pushes to a row", async () => {
    const h = harness();
    const row = makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree");
    h.rows.rows.push(row);
    for (let i = 0; i < 20; i++) {
      h.alert("bree");
      await h.clock.advance(3_000);
    }
    assert.equal(h.service.sent.length, 4);
    assert.deepEqual(h.logs.find((l) => l.msg === "turn alert dropped")?.obj, { roomId: ROOM, host: "fcm.googleapis.com", reason: "rate limit" });
    await h.sender.close();
  });

  test("a row gets at most 40 pushes an hour, and a room 300", async () => {
    {
      const h = harness();
      h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
      for (let i = 0; i < 60; i++) {
        h.alert("bree");
        await h.clock.advance(15_000);
      }
      assert.equal(h.service.sent.length, 40, "15 minutes of turns every 15 s, 40 of them sent");
      await h.clock.advance(60 * 60_000);
      h.alert("bree");
      await h.clock.advance(0);
      assert.equal(h.service.sent.length, 41, "an hour on, again");
      await h.sender.close();
    }
    {
      const h = harness();
      for (let i = 0; i < 10; i++) for (let d = 0; d < 4; d++) h.rows.rows.push(makeRow(h.keys, `m${i}`, `https://fcm.googleapis.com/fcm/send/m${i}d${d}`));
      for (let t = 0; t < 10; t++) {
        for (let i = 0; i < 10; i++) h.alert(`m${i}`);
        await h.clock.advance(15_000);
      }
      assert.equal(h.service.sent.length, 300, "400 rows' pushes, 300 sent");
      await h.sender.close();
    }
  });
});

describe("closing and the logs", () => {
  test("close ends the sends in flight at once, writes nothing for them, and takes no new alert", async () => {
    const h = harness();
    h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
    h.service.script = () => null;
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent.length, 1);
    // A push service that never answers must not hold the stop.
    const late = new Promise<"late">((resolve) => setTimeout(() => resolve("late"), 2_000).unref());
    assert.notEqual(await Promise.race([h.sender.close(), late]), "late", "close ended the send in flight");
    assert.ok(h.service.sent[0]!.stop.aborted);
    assert.deepEqual(h.rows.outcomes, []);
    assert.equal(h.clock.timers, 0, "no timer left");
    h.alert("bree");
    assert.equal(h.sender.pending, 0, "a closed sender takes no alert");
    await h.clock.advance(60_000);
    assert.equal(h.service.sent.length, 1);
  });

  test("close drops a retry that waits", async () => {
    const h = harness();
    h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/bree"));
    h.service.script = () => status(500);
    h.alert("bree");
    await h.clock.advance(0);
    await h.sender.close();
    assert.equal(h.clock.timers, 0, "the retry's timer went with the sweep's");
    await h.clock.advance(10_000);
    assert.equal(h.service.sent.length, 1);
  });

  test("the fake push service takes every push at the endpoint's path, under the real endpoint's audience", async () => {
    const h = harness({ fakeOrigin: "http://127.0.0.1:56650" });
    h.rows.rows.push(makeRow(h.keys, "bree", "https://fcm.googleapis.com/fcm/send/abc:def?x=1"));
    h.alert("bree");
    await h.clock.advance(0);
    assert.equal(h.service.sent[0]?.url, "http://127.0.0.1:56650/fcm/send/abc:def?x=1");
    const token = /^vapid t=([^,]+), k=/.exec(h.service.sent[0]!.headers.authorization ?? "")![1]!;
    assert.equal((JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { aud: string }).aud, "https://fcm.googleapis.com");
    await h.sender.close();
  });

  test("a failing send's logs name the room, the host and the status, never an endpoint, a key or a token", async () => {
    const h = harness({ limits: { rowGapMs: 0 } });
    const rows = ["a", "b", "c", "d"].map((x) => makeRow(h.keys, "bree", `https://fcm.googleapis.com/fcm/send/secret-${x}-endpoint`));
    h.rows.rows.push(...rows);
    const answers: PushAnswer[] = [status(403), status(500), { kind: "failed" }, status(429, 1)];
    h.service.script = (url) => answers[rows.findIndex((r) => r.endpoint === url)] ?? status(201);
    h.rows.outcome = async () => {
      throw Object.assign(new Error(`insert failed for ${rows[0]!.endpoint}`), { code: "57014" });
    };
    h.alert("bree");
    await h.clock.advance(10_000);
    assert.ok(h.logs.length >= 4);
    const printed = JSON.stringify(h.logs);
    const tokens = h.service.sent.map((s) => s.headers.authorization!);
    for (const row of rows) {
      for (const text of [row.endpoint, "secret-", row.p256dh.toString("base64url"), row.auth.toString("base64url"), row.p256dh.toString("hex"), row.endpointHash.toString("hex")]) {
        assert.ok(!printed.includes(text), `no ${text.slice(0, 20)} in the log`);
      }
    }
    for (const t of tokens) assert.ok(!printed.includes(t.slice(8, 40)));
    assert.ok(!printed.includes(h.keys.publicKeyText));
    assert.ok(h.logs.some((l) => l.msg === "turn alert sent" && l.obj.host === "fcm.googleapis.com" && l.obj.status === 403 && l.obj.roomId === ROOM));
    assert.ok(h.logs.some((l) => l.msg === "turn alert outcome not written" && l.obj.code === "57014"));
    await h.sender.close();
  });
});

/** The room name a message carries, read as the row's browser would (RFC 8291), so a request tells which alert it is. */
function sentName(row: Row, body: Buffer): string {
  const ua = browsers.get(row.p256dh.toString("hex"))!;
  const salt = body.subarray(0, 16);
  const asPublic = body.subarray(21, 86);
  const sealed = body.subarray(86);
  const h = (s: Buffer, k: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", k, s, info, n));
  const ikm = h(row.auth, ua.computeSecret(asPublic), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]), 32);
  const decipher = createDecipheriv("aes-128-gcm", h(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16), h(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  return (JSON.parse(plain.subarray(0, plain.indexOf(2)).toString()) as { name: string }).name;
}

/*
 * Random sequences of alerts, answers, row changes, the clock and a close
 * (common rules: code that juggles retries, timeouts and late answers).
 * Invariants, checked at every request and at the end:
 *   I1 no request after close
 *   I2 no request for an alert past its deadline or no longer wanted
 *   I3 no request to a row under another key, or on a host in its back-off
 *   I4 at most two requests per alert and row revision, the second only after a 5xx or a failure, 5 s or more later
 *   I5 no two first requests to one row within 15 s
 *   I6 requests in flight come from at most 4 alerts
 *   I7 every outcome names a revision read before its request
 */
describe("random sequences of the sender's events", () => {
  test("hold the invariants", async () => {
    // Counts across runs, so a generator that never reaches a path fails the test rather than passing it empty.
    const seen = { requests: 0, retries: 0, hostHeld: 0, rowsSkipped: 0 };
    const action = fc.oneof(
      { weight: 4, arbitrary: fc.record({ k: fc.constant("alert" as const), member: fc.integer({ min: 0, max: 3 }), deadline: fc.integer({ min: 0, max: 40_000 }), drop: fc.option(fc.integer({ min: 0, max: 30_000 }), { freq: 1 }) }) },
      { weight: 4, arbitrary: fc.record({ k: fc.constant("answer" as const), pick: fc.nat(), code: fc.constantFrom(201, 202, 400, 401, 403, 404, 410, 429, 500, 503, 0) }) },
      { weight: 3, arbitrary: fc.record({ k: fc.constant("advance" as const), ms: fc.integer({ min: 0, max: 20_000 }) }) },
      { weight: 1, arbitrary: fc.record({ k: fc.constant("replace" as const), row: fc.nat() }) },
      { weight: 1, arbitrary: fc.record({ k: fc.constant("rekey" as const), row: fc.nat() }) },
    );
    await fc.assert(
      fc.asyncProperty(fc.array(action, { minLength: 20, maxLength: 80 }), fc.boolean(), fc.option(fc.nat({ max: 100 }), { freq: 2 }), async (actions, autoAnswer, closeAt) => {
        const h = harness();
        const old = vapidKeys(randomBytes(32));
        const hosts = ["https://fcm.googleapis.com/fcm/send/", "https://web.push.apple.com/"];
        for (let i = 0; i < 6; i++) h.rows.rows.push(makeRow(h.keys, `m${i % 4}`, `${hosts[i % 2]}r${i}`, { proven: i % 3 === 0 }));
        const read = new Set<string>();
        const realRead = h.rows.liveRows.bind(h.rows);
        h.rows.liveRows = async (roomId, memberId) => {
          const got = await realRead(roomId, memberId);
          for (const r of got) read.add(rev(r));
          return got;
        };
        const alerts = new Map<string, { alert: TurnAlert; wanted: () => boolean }>();
        let closed = false;
        type Request = { alert: string; revision: string; rowKey: string; host: string; proven: boolean; at: number; first: boolean };
        const requests: Request[] = [];
        const answered = new Map<string, { code: number; at: number }>();
        const hostUntil = new Map<string, number>();
        const hostDenials = new Map<string, number>();
        const inFlight = new Map<Sent, Request>();
        let named = 0;

        // The model's own reading of an answer, as the design states it.
        const heard = (q: Request, code: number) => {
          answered.set(`${q.alert}|${q.revision}`, { code, at: h.clock.now });
          if (code >= 200 && code < 300) hostDenials.delete(q.host);
          if (code === 429) hostUntil.set(q.host, Math.max(hostUntil.get(q.host) ?? 0, h.clock.now + 60_000));
          if ((code === 401 || code === 403) && q.proven) {
            const n = hostDenials.get(q.host) ?? 0;
            hostDenials.set(q.host, n + 1);
            hostUntil.set(q.host, Math.max(hostUntil.get(q.host) ?? 0, h.clock.now + Math.min(15 * 60_000 * 2 ** n, 60 * 60_000)));
          }
        };

        // The sender takes a throwing transport as a failed request, so a broken invariant is kept and asserted after.
        const broken: unknown[] = [];
        h.service.script = (url) => {
          try {
            return check(url);
          } catch (err) {
            broken.push(err);
            return null;
          }
        };
        const check = (url: string): PushAnswer | null => {
          const s = h.service.sent.at(-1)!;
          assert.ok(!closed, "I1");
          const row = h.rows.rows.find((r) => r.endpoint === url);
          assert.ok(row, "the request went to a row that exists");
          const turn = sentName(row, s.body);
          const live = alerts.get(turn);
          assert.ok(live, "the message names an alert");
          assert.ok(live.wanted(), "I2");
          assert.equal((row as Row & { memberId: string }).memberId, live.alert.memberId, "the alert's member's row");
          assert.ok(row.vapidKey.equals(h.keys.fingerprint), "I3: the current key");
          const host = new URL(url).hostname;
          assert.ok((hostUntil.get(host) ?? 0) <= h.clock.now, "I3: the host is open");
          const revision = rev(row);
          const rowKey = `${row.roomId}|${row.endpointHash.toString("hex")}`;
          const before = requests.filter((q) => q.alert === turn && q.revision === revision);
          const first = before.length === 0;
          if (!first) {
            assert.equal(before.length, 1, "I4: one retry");
            const previous = answered.get(`${turn}|${revision}`);
            assert.ok(previous && (previous.code >= 500 || previous.code === 0), "I4: a retry follows a 5xx or a failure");
            assert.ok(h.clock.now - previous.at >= 5_000, "I4: 5 s later");
          } else {
            const lastFirst = requests.filter((q) => q.rowKey === rowKey && q.first).at(-1);
            assert.ok(!lastFirst || h.clock.now - lastFirst.at >= 15_000, "I5");
          }
          const q: Request = { alert: turn, revision, rowKey, host, proven: row.proven, at: h.clock.now, first };
          requests.push(q);
          seen.requests++;
          if (!first) seen.retries++;
          if (autoAnswer) {
            heard(q, 201);
            return status(201);
          }
          inFlight.set(s, q);
          assert.ok(new Set([...inFlight.values()].map((r) => r.alert)).size <= 4, "I6");
          return null;
        };

        for (const [i, a] of actions.entries()) {
          if (i === closeAt) {
            closed = true;
            await h.sender.close();
            inFlight.clear();
          }
          if (closed && a.k !== "advance") continue;
          if (a.k === "alert") {
            const created = h.clock.now;
            const name = `t${++named}`;
            const alert = { roomId: ROOM, memberId: `m${a.member}`, roomName: name, turn: named, deadline: created + a.deadline };
            const wanted = () => (a.drop === null || h.clock.now < created + a.drop) && h.clock.now <= alert.deadline;
            alerts.set(name, { alert, wanted });
            h.sender.turn(alert, () => a.drop === null || h.clock.now < created + a.drop);
          } else if (a.k === "answer") {
            const open = [...inFlight.keys()];
            const s = open[a.pick % Math.max(1, open.length)];
            if (s) {
              const q = inFlight.get(s)!;
              inFlight.delete(s);
              heard(q, a.code);
              s.answer(a.code === 0 ? { kind: "failed" } : status(a.code));
            }
          } else if (a.k === "advance") {
            // The real transport gives up on a request after 10 s, which these fakes model by its answer: a failure.
            for (let left = a.ms; left > 0; left -= Math.min(left, 2_500)) {
              await h.clock.advance(Math.min(left, 2_500));
              for (const [s, q] of [...inFlight]) {
                if (h.clock.now - q.at < 10_000) continue;
                inFlight.delete(s);
                heard(q, 0);
                s.answer({ kind: "failed" });
                await settle();
              }
            }
          } else if (a.k === "replace") {
            const r = h.rows.rows[a.row % h.rows.rows.length];
            if (r) {
              const endpoint = `${r.endpoint}x`;
              Object.assign(r, { endpoint, endpointHash: createHash("sha256").update(endpoint).digest(), proven: false });
            }
          } else {
            const r = h.rows.rows[a.row % h.rows.rows.length];
            if (r) Object.assign(r, { vapidKey: r.vapidKey.equals(h.keys.fingerprint) ? old.fingerprint : h.keys.fingerprint, proven: false });
          }
          await settle();
        }
        if (!closed) await h.sender.close();
        assert.deepEqual(broken, []);
        for (const o of h.rows.outcomes) assert.ok(read.has(o.revision), "I7");
        if ([...hostUntil.values()].some((until) => until > h.clock.now)) seen.hostHeld++;
        if (h.rows.rows.some((r) => !r.vapidKey.equals(h.keys.fingerprint))) seen.rowsSkipped++;
      }),
      { numRuns: 100 },
    );
    assert.ok(seen.requests > 300 && seen.retries > 10 && seen.hostHeld > 5 && seen.rowsSkipped > 10, JSON.stringify(seen));
  });
});
