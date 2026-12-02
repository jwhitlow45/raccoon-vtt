import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { draw, newEpoch, type IntentState, type IntentStore, type Order } from "./store.ts";
import { storageJournal, storageWaits } from "./browser.ts";
import { sharedStore } from "./storeTesting.ts";
import { base64UrlToBytes, bytesToBase64Url, createTurnAlerts, JOURNAL_RETRY_MS, memoryJournal, memoryWaits, RouteError, type AlertsServer, type Outcome, type RoomPage, type PushPlatform, type PushRegistration, type PushSub, type RouteFailure, type TapLocks, type TurnAlerts } from "./subscription.ts";

/*
 * This browser's push subscription (docs/design/design-v1-turn-alerts.md
 * 4.2, 4.8 and 4.9, D-261128-264, 268, 275, 430 to 432) against a fake
 * browser, one fake IndexedDB every tab shares (storeTesting.ts), and a
 * fake server that keeps the real server's order guard: turning on and
 * off, the sync at a room open, renewal under a new key, `replaces`, the
 * cleanup and its retry, the tabs' turns through the lock, and requests
 * that reach the server long after they were sent.
 */

const KEY_A = bytesToBase64Url(new Uint8Array(65).fill(4));
const KEY_B = bytesToBase64Url(new Uint8Array(65).fill(9));
const FCM = "https://fcm.googleapis.com/fcm/send/";
const E1 = `${FCM}e1`;
const WORKER = `${FCM}worker`;

class FakeSub implements PushSub {
  readonly endpoint: string;
  readonly made: Uint8Array;
  readonly browser: FakeBrowser;
  constructor(browser: FakeBrowser, endpoint: string, key: Uint8Array) {
    this.browser = browser;
    this.endpoint = endpoint;
    this.made = key;
  }
  key() {
    return this.browser.saysKey ? this.made : null;
  }
  json(): TurnAlertSubscription | null {
    return this.browser.keys ? { endpoint: this.endpoint, keys: { p256dh: "P256DH", auth: "AUTH" } } : null;
  }
  async unsubscribe() {
    this.browser.log.push(`unsubscribe ${this.endpoint}`);
    const hold = this.browser.holdUnsubscribe;
    this.browser.holdUnsubscribe = null;
    if (hold) await hold;
    if (this.browser.failUnsubscribe) throw new Error("unsubscribe failed");
    if (this.browser.sub === this) this.browser.sub = null;
    return true;
  }
}

class FakeBrowser implements PushPlatform {
  permit: "default" | "granted" | "denied" = "granted";
  answer: "default" | "granted" | "denied" = "granted";
  registered = false;
  sub: FakeSub | null = null;
  saysKey = true;
  keys = true;
  failUnsubscribe = false;
  /** The worker's registration lookup rejects, as a browser's service worker container can. */
  registrationFails = false;
  /** The next this many registration lookups reject, and those after find it again. */
  registrationFailures = 0;
  /** The push subscription lookup rejects. */
  lookupFails = false;
  subscribeError: Error | null = null;
  /** Holds each subscribe until the test lets it go. */
  holdSubscribe: Promise<void> | null = null;
  /** Holds the one registration lookup that finds it. */
  holdRegistration: Promise<void> | null = null;
  /** Holds the one unsubscribe that finds it. */
  holdUnsubscribe: Promise<void> | null = null;
  /** Holds the one permission prompt that finds it, as a person who has not answered yet. */
  holdPermission: Promise<void> | null = null;
  next = 1;
  /** The endpoint a push service hands back again on a new subscribe, as one may after a key change. */
  endpointAgain: string | null = null;
  log: string[] = [];
  asked = 0;
  permission() {
    return this.permit;
  }
  requestPermission() {
    this.asked++;
    this.log.push("ask");
    const hold = this.holdPermission;
    this.holdPermission = null;
    const answer = this.answer;
    return (hold ?? Promise.resolve()).then(() => {
      this.permit = answer;
      return answer;
    });
  }
  async registration(): Promise<PushRegistration | null> {
    const hold = this.holdRegistration;
    this.holdRegistration = null;
    if (hold) await hold;
    if (this.registrationFailures > 0) {
      this.registrationFailures--;
      throw new Error("registration lookup failed");
    }
    if (this.registrationFails) throw new Error("registration lookup failed");
    return this.registered ? this.reg() : null;
  }
  async register(): Promise<PushRegistration> {
    this.log.push("register");
    this.registered = true;
    return this.reg();
  }
  reg(): PushRegistration {
    return {
      subscription: async () => {
        if (this.lookupFails) throw new Error("subscription lookup failed");
        return this.sub;
      },
      subscribe: async (key) => {
        this.log.push(`subscribe ${bytesToBase64Url(key).slice(0, 4)}`);
        if (this.holdSubscribe) await this.holdSubscribe;
        if (this.subscribeError) throw this.subscribeError;
        // Chrome refuses a new key over a live subscription.
        if (this.sub && bytesToBase64Url(this.sub.made) !== bytesToBase64Url(key)) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" });
        this.sub ??= new FakeSub(this, this.endpointAgain ?? `${FCM}e${this.next++}`, key);
        return this.sub;
      },
      update: async () => void this.log.push("update"),
      unregister: async () => {
        this.log.push("unregister");
        this.registered = false;
        return true;
      },
    };
  }
}

/**
 * A clock that moves on a millisecond at each reading, so the epochs that
 * stores and pages make compare in the order they were made, as they do
 * across real page loads, and a test can step it back.
 */
const realNow = Date.now;
let clock = realNow();
Date.now = () => ++clock;
after(() => {
  Date.now = realNow;
});

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const held = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
};
const until = async (done: () => boolean) => {
  for (let i = 0; i < 50 && !done(); i++) await tick();
  assert.ok(done());
};

/**
 * The server's order rule: a higher epoch is above every value of a lower
 * one, and within one epoch the higher seq is. Epochs compare as text, in
 * the order they were made (store.ts `newEpoch`).
 */
const above = (next: Order, stored: Order) => next.epoch > stored.epoch || (next.epoch === stored.epoch && next.seq > stored.seq);

/** `key` is the server's push key the row was last stamped with, as only a write that takes the endpoint stamps it. */
type Row = { endpoint: string; order: Order; gen: Order; key: string };

/**
 * The server's rows for this device's one session, with the order guard of
 * D-261129-431 and 432: a row per room with its order and gen, a tombstone
 * per room a DELETE took, and the session's highest epoch. An order under
 * a lower epoch is refused with a 409 that names the session's, which the
 * page must not take as done. A request can be refused before it reaches
 * the server, held on the wire until the test lets it land, or answered as
 * a network failure while it is still on its way, as an answer and its
 * request part.
 */
class FakeServer {
  alerts: ServerAlerts;
  configFails = false;
  configReads = 0;
  /** Holds the one config read that finds it. */
  holdConfig: Promise<void> | null = null;
  /** The session's highest epoch, the only one it keeps. */
  epoch: string | null = null;
  readonly rows = new Map<string, Row>();
  readonly tombstones = new Map<string, Order>();
  /** Each request as a tab sends it: `put ROOM0001`, `delete ROOM0001` or `renew`. */
  readonly calls: string[] = [];
  /** Each PUT as it reaches the server, with what the order guard made of it: `epoch` is the 409. */
  readonly puts: { roomId: string; body: TurnAlertSubscription; order: Order; gen: Order; result: "stored" | "stale" | "epoch" }[] = [];
  readonly deletes: { roomId: string; order: Order; result: "removed" | "stale" | "epoch" }[] = [];
  readonly renewals: (TurnAlertSubscription & { replaces: string })[] = [];
  /** Requests refused before they reach the server, by call. */
  readonly failing = new Map<string, RouteFailure>();
  /** The Retry-After a refusal carries, by call. */
  readonly retryAfter = new Map<string, number>();
  /** Rooms whose PUT lands with its answer lost on the way back. */
  readonly lostAnswers = new Set<string>();
  /** Calls whose one next request is answered as a network failure at once, while the request itself goes on to the server. */
  readonly failsEarly = new Set<string>();
  /** Holds one request's arrival at the server, by call, as a request still on the wire. */
  readonly arrivals = new Map<string, Promise<void>>();
  /** Calls whose every request finds the session's epoch moved just above its own, as another store's request landing just before it would. */
  readonly jumps = new Set<string>();
  /** Runs after each request the server applies, as the worker's own requests landing between the page's. */
  afterEach: (() => void) | null = null;

  constructor(alerts: ServerAlerts) {
    this.alerts = alerts;
  }

  async config(): Promise<ServerAlerts> {
    this.configReads++;
    const hold = this.holdConfig;
    this.holdConfig = null;
    if (hold) await hold;
    if (this.configFails) throw new Error("config failed");
    return this.alerts;
  }

  async put(roomId: string, body: TurnAlertSubscription, order: Order, gen: Order): Promise<void> {
    const call = `put ${roomId}`;
    await this.send(call, () => this.applyPut(call, roomId, { ...body }, { ...order }, { ...gen }));
    if (this.lostAnswers.has(roomId)) throw new RouteError("network");
  }

  async remove(roomId: string, order: Order): Promise<void> {
    const call = `delete ${roomId}`;
    await this.send(call, () => this.applyDelete(call, roomId, { ...order }));
  }

  /** A renewal carries no order, so it never meets the epoch rule. */
  async renew(body: TurnAlertSubscription & { replaces: string }): Promise<void> {
    await this.send("renew", () => {
      this.renewals.push(body);
      this.move(body.replaces, body.endpoint);
      return null;
    });
  }

  /** `apply` gives the server's refusal, if any, which reaches the tab only where its answer does. */
  async send(call: string, apply: () => RouteError | null): Promise<void> {
    this.calls.push(call);
    const why = this.failing.get(call);
    if (why) throw new RouteError(why, undefined, this.retryAfter.get(call) ?? null);
    const arrival = this.arrivals.get(call);
    this.arrivals.delete(call);
    const landed = (arrival ?? Promise.resolve()).then(() => {
      const refused = apply();
      this.afterEach?.();
      return refused;
    });
    if (this.failsEarly.delete(call)) throw new RouteError("network");
    const refused = await landed;
    if (refused) throw refused;
  }

  /** The epoch rule: an order's epoch above the session's becomes its epoch, an equal one passes, and a lower one is refused. */
  epochOf(call: string, order: Order): RouteError | null {
    if (this.jumps.has(call)) this.epoch = newEpoch(order.epoch);
    if (this.epoch !== null && order.epoch < this.epoch) return new RouteError("epoch", this.epoch);
    this.epoch = order.epoch;
    return null;
  }

  applyPut(call: string, roomId: string, body: TurnAlertSubscription, order: Order, gen: Order): RouteError | null {
    const refused = this.epochOf(call, order);
    let result: "stored" | "stale" | "epoch" = refused ? "epoch" : "stale";
    const tombstone = this.tombstones.get(roomId);
    if (!refused && (!tombstone || above(order, tombstone))) {
      result = "stored";
      const row = this.rows.get(roomId);
      const raised = !row || above(order, row.order) ? order : row.order;
      if (row && !above(gen, row.gen)) row.order = raised;
      else {
        if (body.replaces) this.move(body.replaces, body.endpoint);
        this.rows.set(roomId, { endpoint: body.endpoint, order: raised, gen, key: this.key() });
        this.tombstones.delete(roomId);
      }
    }
    this.puts.push({ roomId, body, order, gen, result });
    return refused;
  }

  applyDelete(call: string, roomId: string, order: Order): RouteError | null {
    const refused = this.epochOf(call, order);
    let result: "removed" | "stale" | "epoch" = refused ? "epoch" : "stale";
    const last = this.rows.get(roomId)?.order ?? this.tombstones.get(roomId);
    if (!refused && (!last || above(order, last))) {
      result = "removed";
      this.rows.delete(roomId);
      this.tombstones.set(roomId, order);
    }
    this.deletes.push({ roomId, order, result });
    return refused;
  }

  /** The session's rows that hold `from` take `to`, keeping their order and gen, as a renewal moves them. */
  move(from: string, to: string): void {
    for (const row of this.rows.values()) {
      if (row.endpoint !== from) continue;
      row.endpoint = to;
      row.key = this.key();
    }
  }

  key(): string {
    return this.alerts.kind === "on" ? this.alerts.key : "";
  }

  /**
   * One tab's way to the server. Once the tab closes it sends nothing new,
   * and what it sent before still lands, with its answer never coming back.
   */
  view(life: { closed: boolean }): AlertsServer {
    const answer = <T>(send: () => Promise<T>): Promise<T> => {
      if (life.closed) return never();
      return send().then(
        (v) => (life.closed ? never<T>() : v),
        (err: unknown) => (life.closed ? never<T>() : Promise.reject(err)),
      );
    };
    return {
      config: () => answer(() => this.config()),
      put: (roomId, subscription, order, gen) => answer(() => this.put(roomId, subscription, order, gen)),
      remove: (roomId, order) => answer(() => this.remove(roomId, order)),
      renew: (subscription) => answer(() => this.renew(subscription)),
    };
  }
}

type Tab = { alerts: TurnAlerts; raw: TurnAlerts; page: { on: boolean | null }; id: number; store: IntentStore; close(): void };

function setup(opts: { alerts?: ServerAlerts; locks?: boolean; on?: boolean; stored?: string; blocked?: boolean; step?: () => Promise<void>; storageJournals?: boolean; storageWaits?: boolean } = {}) {
  const browser = new FakeBrowser();
  const db = sharedStore(opts.step);
  const server = new FakeServer(opts.alerts ?? { kind: "on", key: KEY_A });
  /** A change written by a tab of its own once its store opens, as an earlier page load left the store. */
  const seed = async (change: (s: IntentState) => void) => {
    const t = db.tab();
    await t.settled();
    await t.update(change);
    t.close();
  };
  // Begun before any tab of the test, so its store opens first and the seed commits before their first reads.
  const seeded =
    opts.on || opts.stored !== undefined
      ? seed((s) => {
          if (opts.on) s.switch = { on: true, seq: draw(s), tap: "before", done: true };
          if (opts.stored !== undefined) s.endpoint = { stored: opts.stored, adopted: opts.stored, gen: draw(s) };
        })
      : Promise.resolve();
  /**
   * The browser's one lock for every tab, granted in the order asked, as
   * Web Locks grants an exclusive lock, and let go when the tab holding it
   * closes, whatever its work was waiting on.
   */
  let lock: Promise<unknown> = Promise.resolve();
  /** Each tap's lock, shared by the tabs, and which tab holds it, so a tab that closes lets its locks go. */
  const tapHolders = new Map<string, number>();
  /** The tabs that called `wake`, in order. */
  const wakes: number[] = [];
  /**
   * Runs after each `setting.set`, which a tab calls as each of its own
   * transactions commits and before its work goes on, so a test can begin
   * another tab's action at that exact point.
   */
  const hooks = { afterSet: null as (() => void) | null };
  /** The journal every tab shares, as localStorage is shared by a browser's tabs. */
  const journal = memoryJournal();
  /** The rooms whose cancellation waits on a fresh store's revoke, shared by the tabs too. */
  const waits = memoryWaits();
  /** With `storageJournals` and `storageWaits`, each tab keeps its own journal and waits over one Storage, as browser.ts binds them per page over localStorage. */
  const items = new Map<string, string>();
  /**
   * `beforeWrite` runs once, at the next write, before it lands, as another
   * tab's write that lands between this tab's read and its own write.
   */
  const storage = {
    beforeWrite: null as (() => void) | null,
    /** Every read throws, as a browser's can once it stops letting the page read site data, while writes still land. */
    unreadable: false,
    interleave() {
      const run = storage.beforeWrite;
      storage.beforeWrite = null;
      run?.();
    },
    read() {
      if (storage.unreadable) throw new DOMException("The operation is insecure.", "SecurityError");
    },
    getItem: (key: string) => (storage.read(), items.get(key) ?? null),
    setItem: (key: string, value: string) => {
      storage.interleave();
      items.set(key, value);
    },
    removeItem: (key: string) => {
      storage.interleave();
      items.delete(key);
    },
    key: (i: number) => (storage.read(), [...items.keys()][i] ?? null),
    get length() {
      storage.read();
      return items.size;
    },
  };
  /** Each `every` a tab asked for, which a test runs with `fireTimers`, as an interval's tick. */
  const timers: { ms: number; tick: () => void; stopped: boolean }[] = [];
  const every = (ms: number, tick: () => void) => {
    const timer = { ms, tick, stopped: false };
    timers.push(timer);
    return () => void (timer.stopped = true);
  };
  const fireTimers = () => {
    for (const timer of [...timers]) if (!timer.stopped) timer.tick();
  };
  /** Each tab's word that the browser came back online, which `goOnline` gives. */
  const onlines: (() => void)[] = [];
  const goOnline = () => {
    for (const back of onlines) back();
  };
  let made = 0;
  /**
   * A tab of the same browser: the same subscription, IndexedDB and server,
   * with its own page's switch, set only from its own reads of the store.
   * Closing it drops its lock holds and its store transactions not yet run,
   * and its requests still out reach the server with their answers lost.
   */
  /** `journalStorage` is this tab's own view of localStorage, as one whose reads throw. */
  const tab = (options: { blocked?: boolean; opened?: Promise<void>; openTimeoutMs?: number; journalStorage?: Parameters<typeof storageJournal>[0] } = {}): Tab => {
    const id = ++made;
    const life = { closed: false };
    let shut!: () => void;
    const gone = new Promise<void>((resolve) => (shut = resolve));
    const store = db.tab(options);
    const page = { on: null as boolean | null };
    const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
      let result: Promise<T> = never();
      const turn = lock.then(() => {
        if (life.closed) return;
        result = work();
        return Promise.race([result.then(
          () => undefined,
          () => undefined,
        ), gone]);
      });
      lock = turn;
      return turn.then(() => result);
    };
    const tapLocks: TapLocks = {
      hold(tap) {
        tapHolders.set(tap, id);
        return () => void tapHolders.delete(tap);
      },
      free: async (tap) => !tapHolders.has(tap),
    };
    const raw = createTurnAlerts({
      platform: browser,
      server: server.view(life),
      store,
      setting: {
        set: (on) => {
          if (life.closed) return;
          page.on = on;
          hooks.afterSet?.();
        },
      },
      wake: () => void (life.closed || wakes.push(id)),
      journal: opts.storageJournals ? storageJournal(options.journalStorage ?? storage) : journal,
      waits: opts.storageWaits ? storageWaits(storage) : waits,
      every,
      online: (back) => void onlines.push(back),
      ...(opts.locks ? { exclusive, tapLocks } : {}),
    });
    /** The person taps once the switch is ready, as the group takes no tap before, and at the call where it is. `raw` taps at once. */
    const ready =
      <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      (...args: A): Promise<R> =>
        store.status() === "loading" ? store.settled().then(() => call(...args)) : call(...args);
    const alerts: TurnAlerts = { ...raw, turnOn: ready(raw.turnOn), turnOff: ready(raw.turnOff) };
    return {
      alerts,
      raw,
      page,
      id,
      store,
      close() {
        life.closed = true;
        store.close();
        for (const [tap, holder] of tapHolders) if (holder === id) tapHolders.delete(tap);
        shut();
      },
    };
  };
  const first = tab(opts.blocked ? { blocked: true } : {});
  /** The rooms the store lists. */
  const listed = () =>
    [...db.now().rooms]
      .filter(([, r]) => r.open)
      .map(([id]) => id)
      .sort();
  /** The rooms whose row the store says may be there and that the switch and the rooms no longer want. */
  const cleanup = () => {
    const s = db.now();
    const on = s.switch?.on === true;
    return [...s.rooms]
      .filter(([, r]) => r.row !== null && !(on && r.open))
      .map(([id]) => id)
      .sort();
  };
  /** The endpoint of each live row the server holds. */
  const endpoints = () => Object.fromEntries([...server.rows].map(([room, row]) => [room, row.endpoint]));
  const order = (seq: number): Order => ({ epoch: db.now().epoch, seq });
  /** The seed committed and the first tab's store opened, as a page that has loaded. */
  const ready = Promise.all([seeded, first.store.settled()]).then(() => undefined);
  return { ready, journal, waits, storage, timers, fireTimers, goOnline, browser, db, server, calls: server.calls, puts: server.puts, rows: server.rows, renewals: server.renewals, failing: server.failing, tab, first, alerts: first.alerts, page: first.page, wakes, hooks, tapHolders, listed, cleanup, endpoints, seed, order };
}

type Setup = ReturnType<typeof setup>;

const DAY = 86_400_000;

/** The browser evicts the store, and the first tab's store opens a new one, as the next transaction of any open page does. */
async function evict(s: Setup): Promise<void> {
  s.db.evict();
  assert.equal(await s.first.store.settled(), "ready");
}

/** A room page that shows its room and is visible, until the test says otherwise. */
function roomPage(): RoomPage & { hide(): void; show(): void; leave(): void } {
  let shown = true;
  let visible = true;
  let seen: (() => void)[] = [];
  return {
    shown: () => shown,
    visible: () => (visible ? Promise.resolve() : new Promise<void>((resolve) => seen.push(resolve))),
    hide: () => void (visible = false),
    show() {
      visible = true;
      for (const resolve of seen.splice(0)) resolve();
    },
    leave: () => void (shown = false),
  };
}

/**
 * One alert to a room, as the sender makes it: the push service answers 410
 * for an endpoint the browser no longer holds, and the sender deletes the row.
 */
const sendTo = (s: Setup, roomId: string): "delivered" | 410 | "no row" => {
  const row = s.rows.get(roomId);
  if (!row) return "no row";
  if (row.endpoint === s.browser.sub?.endpoint) return "delivered";
  s.rows.delete(roomId);
  return 410;
};

/** The worker's pushsubscriptionchange: a new endpoint under the same key, and this session's rows moved to it by PUT /api/turn-alerts, which the page never hears of. */
const workerRenews = (s: Setup, endpoint: string) => {
  const old = s.browser.sub!;
  s.browser.sub = new FakeSub(s.browser, endpoint, old.made);
  s.server.move(old.endpoint, endpoint);
};

describe("turning on", () => {
  test("asks the browser before anything waits, registers, subscribes under the server's key and stores the row", async () => {
    const s = setup();
    await s.ready;
    const done = s.first.raw.turnOn("ROOM0001", "player");
    assert.equal(s.browser.asked, 1, "asked within the tap");
    assert.deepEqual(await done, { kind: "on" });
    assert.deepEqual(s.browser.log, ["ask", "register", `subscribe ${KEY_A.slice(0, 4)}`]);
    assert.deepEqual(
      s.puts.map((p) => ({ roomId: p.roomId, body: p.body })),
      [{ roomId: "ROOM0001", body: { endpoint: E1, keys: { p256dh: "P256DH", auth: "AUTH" } } }],
    );
    assert.equal(s.db.now().endpoint.stored, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1 });
    assert.equal(s.page.on, true);
  });

  test("the PUT carries the tap's order and the endpoint's gen under the store's epoch", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const now = s.db.now();
    const put = s.puts[0]!;
    assert.equal(put.order.epoch, now.epoch);
    assert.equal(put.gen.epoch, now.epoch);
    assert.equal(put.order.seq, Math.max(now.switch!.seq, now.rooms.get("ROOM0001")!.seq));
    assert.equal(put.gen.seq, now.endpoint.gen);
    assert.ok(put.gen.seq > put.order.seq, "the endpoint was taken up after the tap");
  });

  test("permission refused or dismissed reads as blocked, and nothing registers", async () => {
    for (const answer of ["denied", "default"] as const) {
      const s = setup();
      s.browser.answer = answer;
      assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
      assert.deepEqual(s.browser.log, ["ask"]);
      assert.equal(s.page.on, false);
      assert.equal(s.db.now().switch?.on, false, "the tap is ended off");
    }
  });

  test("a browser whose push fails is none, and one that refuses the subscribe is blocked", async () => {
    const s = setup();
    s.browser.subscribeError = Object.assign(new Error("push service error"), { name: "AbortError" });
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "none" });
    s.browser.subscribeError = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    assert.equal(s.page.on, false);
    assert.deepEqual(s.calls, []);
  });

  test("a browser that gives no keys is none", async () => {
    const s = setup();
    s.browser.keys = false;
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "none" });
    assert.equal(s.browser.sub, null, "unsubscribed");
  });

  test("a PUT the server refuses says why, and unsubscribes, so the switch never reads off over a live subscription", async () => {
    for (const [why, failure] of [
      ["network", "network"],
      ["service", "service"],
      ["other", "failed"],
      ["off", "failed"],
    ] as const) {
      const s = setup();
      s.failing.set("put ROOM0001", why);
      assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure }, why);
      assert.equal(s.browser.sub, null, why);
      assert.equal(s.page.on, false, why);
      assert.equal(s.db.now().endpoint.stored, null, why);
    }
  });

  test("a server that cannot be read, or sends no alerts, turns nothing on", async () => {
    const unknown = setup({ alerts: { kind: "unknown" } });
    assert.deepEqual(await unknown.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "network" });
    const off = setup({ alerts: { kind: "off" } });
    assert.deepEqual(await off.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "failed" });
    for (const s of [unknown, off]) assert.equal(s.browser.registered, false);
  });

  test("in a DM's room it subscribes and stores no row, since a DM gets no alerts", async () => {
    const s = setup();
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "dm"), { kind: "on" });
    assert.deepEqual(s.calls, []);
    assert.ok(s.browser.sub);
    assert.deepEqual(s.listed(), [], "a DM's room is not listed");
  });

  test("a subscription under another key is unsubscribed first, and the new one replaces its endpoint", async () => {
    const s = setup({ stored: `${FCM}old` });
    await s.ready;
    s.browser.sub = new FakeSub(s.browser, `${FCM}old`, base64UrlToBytes(KEY_B));
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.deepEqual(s.browser.log.slice(2), [`unsubscribe ${FCM}old`, `subscribe ${KEY_A.slice(0, 4)}`]);
    assert.equal(s.puts[0]!.body.replaces, `${FCM}old`);
  });

  test("a subscription the store knows nothing of, as after the browser evicted the store, is dropped and made anew, and never named as replaces, so the lost store's rows go with it", async () => {
    const s = setup();
    s.browser.sub = new FakeSub(s.browser, `${FCM}lost`, base64UrlToBytes(KEY_A));
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.ok(s.browser.log.includes(`unsubscribe ${FCM}lost`));
    assert.notEqual(s.browser.sub!.endpoint, `${FCM}lost`);
    assert.equal(s.puts[0]!.body.replaces, undefined);
  });
});

describe("turning off", () => {
  test("reads off at once, then unsubscribes and sends DELETE for the room on screen", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const done = s.alerts.turnOff("ROOM0001", "player");
    assert.equal(s.page.on, false, "off before anything waits");
    assert.deepEqual(await done, { kind: "off" });
    assert.equal(s.browser.sub, null);
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001"]);
    assert.equal(s.db.now().endpoint.stored, null);
    assert.deepEqual(s.endpoints(), {});
    assert.deepEqual(s.cleanup(), []);
  });

  test("the DELETE carries the tap off's order, and the server keeps it as the room's tombstone", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.turnOff("ROOM0001", "player");
    const off = s.db.now().switch!;
    assert.deepEqual(s.server.deletes, [{ roomId: "ROOM0001", order: s.order(off.seq), result: "removed" }]);
    assert.deepEqual(s.server.tombstones.get("ROOM0001"), s.order(off.seq));
  });

  test("a DELETE that fails is kept and tried again at each room open, with the same order, until it goes", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.failing.set("delete ROOM0001", "network");
    await s.alerts.turnOff("ROOM0001", "player");
    assert.deepEqual(s.cleanup(), ["ROOM0001"]);
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(s.cleanup(), ["ROOM0001"], "still failing");
    s.failing.delete("delete ROOM0001");
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(s.cleanup(), []);
    assert.equal(s.calls.filter((c) => c === "delete ROOM0001").length, 3);
    assert.deepEqual(s.server.deletes.map((d) => d.order), [s.order(s.db.now().switch!.seq)], "the retry reuses the tap off's order");
    assert.deepEqual(s.endpoints(), {});
  });

  test("an unsubscribe that fails leaves the switch off, and the next room open unsubscribes and deletes", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.failUnsubscribe = true;
    await s.alerts.turnOff("ROOM0001", "player");
    assert.equal(s.page.on, false);
    assert.ok(s.browser.sub, "still subscribed");
    s.browser.failUnsubscribe = false;
    await s.alerts.sync("ROOM0002");
    assert.equal(s.browser.sub, null);
    assert.ok(s.calls.includes("delete ROOM0002"), "the room open's DELETE");
  });

  test("with the switch off and nothing subscribed, a room open sends nothing", async () => {
    const s = setup();
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, []);
    assert.equal(s.browser.registered, false, "no worker is registered for a device that never turned alerts on");
  });
});

describe("a room open's sync", () => {
  test("with alerts on, updates the worker, renews a missing subscription and PUTs, with replaces the endpoint stored before", async () => {
    const s = setup({ on: true, stored: `${FCM}gone` });
    await s.ready;
    s.browser.registered = true;
    assert.deepEqual(await s.alerts.sync("ROOM0002"), { kind: "synced" });
    assert.ok(s.browser.log.includes("update"));
    assert.deepEqual(
      s.puts.map((p) => ({ roomId: p.roomId, body: p.body })),
      [{ roomId: "ROOM0002", body: { endpoint: E1, keys: { p256dh: "P256DH", auth: "AUTH" }, replaces: `${FCM}gone` } }],
    );
    assert.equal(s.db.now().endpoint.stored, E1);
  });

  test("two rooms enrolled and a renewed endpoint: the next room open's PUT names the old endpoint, which the server rewrites in both", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    assert.equal(s.puts[1]!.body.replaces, undefined, "the same endpoint replaces nothing");
    // The push service hands the browser a new endpoint while no page runs.
    s.browser.sub = new FakeSub(s.browser, `${FCM}renewed`, base64UrlToBytes(KEY_A));
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(
      { roomId: s.puts[2]!.roomId, body: s.puts[2]!.body },
      { roomId: "ROOM0001", body: { endpoint: `${FCM}renewed`, keys: { p256dh: "P256DH", auth: "AUTH" }, replaces: E1 } },
    );
    assert.deepEqual(s.endpoints(), { ROOM0001: `${FCM}renewed`, ROOM0002: `${FCM}renewed` });
  });

  test("after the server's key changed, unsubscribes the old subscription before subscribing under the new key, and PUTs with replaces", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "on", key: KEY_B };
    s.browser.log = [];
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(
      s.browser.log.filter((l) => l !== "update"),
      [`unsubscribe ${E1}`, `subscribe ${KEY_B.slice(0, 4)}`],
    );
    assert.deepEqual(s.puts[1]!.body, { endpoint: `${FCM}e2`, keys: { p256dh: "P256DH", auth: "AUTH" }, replaces: E1 });
    assert.ok(s.puts[1]!.gen.seq > s.puts[0]!.gen.seq, "the new subscription draws a gen of its own");
    assert.equal(s.page.on, true);
  });

  test("a renewal under a new key the browser refuses without a tap turns the switch off with the server change's words", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "on", key: KEY_B };
    s.browser.subscribeError = Object.assign(new Error("gesture"), { name: "NotAllowedError" });
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "stopped", failure: "keyChanged" });
    assert.equal(s.page.on, false);
    assert.equal(s.db.now().switch?.on, false, "a tap off of the device's own tells every tab, so none waits on the tap on");
  });

  test("a missing subscription the browser will not renew turns the switch off with the plain failure", async () => {
    const s = setup({ on: true });
    await s.ready;
    s.browser.registered = true;
    s.browser.subscribeError = new Error("refused");
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "stopped", failure: "failed" });
    assert.equal(s.page.on, false);
  });

  test("a browser that does not say a subscription's key keeps it", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.saysKey = false;
    s.server.alerts = { kind: "on", key: KEY_B };
    s.browser.log = [];
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.browser.log, ["update"]);
  });

  test("notifications blocked since: nothing renews", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.permit = "denied";
    s.browser.sub = null;
    s.calls.length = 0;
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, []);
    assert.equal(s.browser.sub, null);
  });

  test("the server's switch off unsubscribes and unregisters the worker, and a read that failed changes nothing (4.8)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "unknown" };
    await s.alerts.sync("ROOM0001");
    assert.ok(s.browser.sub && s.browser.registered, "a failed read is never off");
    s.server.alerts = { kind: "off" };
    await s.alerts.sync("ROOM0001");
    assert.equal(s.browser.sub, null);
    assert.equal(s.browser.registered, false);
  });

  test("a PUT that fails at a room open is tried again at the next", async () => {
    const s = setup({ on: true });
    await s.ready;
    s.browser.registered = true;
    s.failing.set("put ROOM0001", "network");
    await s.alerts.sync("ROOM0001");
    s.failing.delete("put ROOM0001");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0001"]);
    assert.equal(s.puts.length, 1);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1 });
  });

  test("a room in the cleanup list that this device opens again with alerts on is PUT, not deleted", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.failing.set("delete ROOM0001", "network");
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(s.cleanup(), ["ROOM0001"]);
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001", "put ROOM0001"]);
    assert.deepEqual(s.cleanup(), []);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1 });
  });

  test("a DELETE the server answers with turn alerts off is done", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.failing.set("delete ROOM0001", "off");
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(s.cleanup(), []);
  });
});

describe("Leave room and Forget", () => {
  test("a device that never enrolled sends no request and keeps nothing to clean up (D-261128-372)", async () => {
    const s = setup();
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.cleanup(), []);
  });

  test("a device that may hold a row sends the DELETE while the switch reads off: a PUT sent, a stored endpoint, or a subscription", async () => {
    // The PUT landed but its answer was lost, so the turning on undid itself.
    const sent = setup();
    sent.server.lostAnswers.add("ROOM0001");
    await sent.alerts.turnOn("ROOM0001", "player");
    assert.equal(sent.page.on, false);
    assert.deepEqual(sent.endpoints(), { ROOM0001: E1 }, "the row is there");
    await sent.alerts.forget("ROOM0001");
    assert.deepEqual(sent.calls, ["put ROOM0001", "delete ROOM0001"]);
    assert.deepEqual(sent.endpoints(), {});
    // Another tab enrolled, and the browser has since dropped the subscription.
    const stored = setup();
    await stored.alerts.turnOn("ROOM0001", "player");
    stored.browser.sub = null;
    await stored.tab().alerts.forget("ROOM0001");
    assert.deepEqual(stored.calls, ["put ROOM0001", "delete ROOM0001"]);
    // The store keeps neither the endpoint nor the row, and the browser still holds the subscription.
    const held = setup();
    await held.alerts.turnOn("ROOM0001", "player");
    await held.seed((s) => {
      s.endpoint = { stored: null, adopted: null, gen: s.endpoint.gen };
      s.rooms.get("ROOM0001")!.row = null;
    });
    await held.tab().alerts.forget("ROOM0001");
    assert.deepEqual(held.calls, ["put ROOM0001", "delete ROOM0001"]);
  });

  test("drop the room's row while alerts are on", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001"]);
    assert.deepEqual(s.server.deletes.map((d) => d.order), [s.order(s.db.now().rooms.get("ROOM0001")!.seq)], "the DELETE carries the Leave's order");
    assert.equal(s.page.on, true, "the switch is the device's, for its other rooms");
  });
});

describe("two tabs of one browser share its subscription (TURNALERTB-SOL-01)", () => {
  test("a tab that read off before another turned alerts on renews and stores its room at its room open, rather than unsubscribing", async () => {
    const s = setup();
    const b = s.tab();
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.equal(b.page.on, false, "the other tab read off as it loaded");
    await b.alerts.sync("ROOM0002");
    assert.ok(s.browser.sub, "the subscription the first tab made stays");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0002"]);
    assert.equal(b.page.on, true, "and the other tab now reads on");
  });

  test("a tab that read on before another turned alerts off does not subscribe again at its room open", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    await s.alerts.turnOff("ROOM0001", "player");
    s.browser.log = [];
    await b.alerts.sync("ROOM0002");
    assert.equal(s.browser.sub, null);
    assert.deepEqual(
      s.browser.log.filter((l) => l.startsWith("subscribe")),
      [],
    );
    assert.ok(!s.calls.includes("put ROOM0002"));
  });

  test("Leave room in a tab that read off before another turned alerts on still drops the room's row", async () => {
    const s = setup();
    const b = s.tab();
    await s.alerts.turnOn("ROOM0001", "player");
    await b.alerts.forget("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001"]);
  });

  test("a turning off queued in one tab leaves the subscription another tab turned on after the tap, and its room's row", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0003", wire.promise);
    const synced = b.alerts.sync("ROOM0003");
    await tick();
    const off = b.alerts.turnOff("ROOM0002", "player");
    assert.equal(b.page.on, false, "the tap reads off at once");
    // The first tab's tap, after the second's, turns alerts on again.
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    wire.release();
    await synced;
    assert.deepEqual(await off, { kind: "superseded" });
    assert.ok(s.browser.sub, "the newer choice keeps its subscription");
    assert.equal(s.page.on, true);
    await s.alerts.sync("ROOM0001");
    assert.ok(!s.calls.includes("delete ROOM0002"), "nor does a later room open delete the room the tap was made in");
    assert.deepEqual(s.endpoints(), { ROOM0001: E1, ROOM0003: E1 });
  });
});

describe("renewal names every endpoint the rows may hold (TURNALERTB-SOL-03)", () => {
  test("the worker's renewal, then a key change: one room open moves both enrolled rooms to the new subscription", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    workerRenews(s, WORKER);
    assert.equal(s.db.now().endpoint.stored, E1, "the page still stores the endpoint before the worker's");
    s.server.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now }, "both rooms alert under the new key");
    assert.equal(s.puts.find((p) => p.roomId === "ROOM0001" && p.body.endpoint === now)!.body.replaces, WORKER, "the room's PUT names the endpoint just dropped");
    assert.deepEqual(
      s.renewals.map((r) => r.replaces),
      [E1],
      "and a renewal the one stored before",
    );
    assert.equal(s.db.now().endpoint.stored, now);
    assert.deepEqual(s.db.now().dropped, []);
  });

  test("a PUT that fails after the key change keeps the dropped endpoint, and the next room open moves both rooms", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    workerRenews(s, WORKER);
    s.server.alerts = { kind: "on", key: KEY_B };
    s.failing.set("put ROOM0001", "network");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.db.now().dropped, [WORKER]);
    s.failing.delete("put ROOM0001");
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("a renewal that fails leaves the stored endpoint, so the next room open names it again", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    workerRenews(s, WORKER);
    // ROOM0003's row still holds the endpoint the page stored, as a room whose rows the worker's renewal missed would.
    s.rows.set("ROOM0003", { endpoint: E1, order: s.order(1), gen: s.order(1), key: KEY_A });
    s.server.alerts = { kind: "on", key: KEY_B };
    s.failing.set("renew", "network");
    await s.alerts.sync("ROOM0001");
    assert.equal(s.db.now().endpoint.stored, E1);
    s.failing.delete("renew");
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now, ROOM0003: now });
  });

  test("after a key change one room open stores every room's row, each other listed room by a PUT of its own, once (D-261128-414)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.server.alerts = { kind: "on", key: KEY_B };
    s.calls.length = 0;
    await s.alerts.sync("ROOM0001");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0002", "put ROOM0001"]);
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("a key change whose new subscription keeps the same endpoint draws a new gen, so the server takes the row under the new key (D-261129-431)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const before = s.rows.get("ROOM0001")!.gen;
    s.server.alerts = { kind: "on", key: KEY_B };
    s.browser.endpointAgain = E1;
    await s.alerts.sync("ROOM0001");
    assert.equal(s.browser.sub!.endpoint, E1);
    assert.equal(bytesToBase64Url(s.browser.sub!.made), KEY_B);
    const row = s.rows.get("ROOM0001")!;
    assert.ok(row.gen.seq > before.seq);
    assert.equal(row.key, KEY_B);
  });

  test("a renewal from a DM's page or a reconcile names the endpoint stored before, so a row the store does not list moves too (TURNALERTB-SOL-03)", async () => {
    for (const how of ["dm", "reconcile"] as const) {
      const s = setup();
      await s.alerts.turnOn("ROOM0001", "player");
      // A row this device's store does not list, as one enrolled before the browser evicted an older store.
      s.rows.set("ROOM0009", { endpoint: E1, order: s.order(1), gen: s.order(1), key: KEY_A });
      // The push service hands the browser a new endpoint while no page runs, and no worker moves the rows.
      s.browser.sub = new FakeSub(s.browser, `${FCM}renewed`, base64UrlToBytes(KEY_A));
      if (how === "dm") assert.deepEqual(await s.alerts.turnOn("ROOMDM01", "dm"), { kind: "on" });
      else await s.alerts.reconcile();
      assert.deepEqual(
        s.renewals.map((r) => r.replaces),
        [E1],
        how,
      );
      assert.deepEqual(s.endpoints(), { ROOM0001: `${FCM}renewed`, ROOM0009: `${FCM}renewed` }, how);
    }
  });

  test("with nothing renewed, a room open sends one PUT and no renewal", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.renewals, []);
    assert.equal(s.puts.at(-1)!.body.replaces, E1);
  });
});

describe("every room this device enrolled alerts again after the switch goes off and on (LP65-ROWS-2)", () => {
  test("off and on by the player's tap: the new subscription is stored in every room, not only the one tapped in", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.sync("ROOM0003");
    assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0002", "ROOM0003"]);
    await s.alerts.turnOff("ROOM0001", "player");
    await s.alerts.turnOn("ROOM0001", "player");
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now, ROOM0003: now });
  });

  test("off and on by the server: the next room open stores the new subscription in every room", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.server.alerts = { kind: "off" };
    await s.alerts.sync("ROOM0001");
    assert.equal(s.browser.sub, null);
    s.server.alerts = { kind: "on", key: KEY_A };
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("a room where this device holds no player's grant now leaves the list, and one that fails otherwise stays", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.sync("ROOM0003");
    await s.alerts.turnOff("ROOM0001", "player");
    s.failing.set("put ROOM0002", "gone");
    s.failing.set("put ROOM0003", "network");
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" }, "the tapped room's own turning on stands");
    assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0003"]);
  });

  test("Leave room and Forget take the room off the list, so turning on again stores nothing there", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.forget("ROOM0002");
    await s.alerts.turnOff("ROOM0001", "player");
    s.calls.length = 0;
    await s.alerts.turnOn("ROOM0001", "player");
    assert.deepEqual(s.calls, ["put ROOM0001"]);
  });

  test("a room open under the same subscription stores only its own row", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.calls.length = 0;
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(s.calls, ["put ROOM0002"]);
  });

  test("a player's room open while the switch is off lists the room and sends nothing, and turning on from a DM's page stores its row (TURNALERTB-SOL-10)", async () => {
    const s = setup();
    await s.alerts.sync("ROOM0001");
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(s.calls, [], "a device that never turned alerts on sends nothing");
    assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0002"]);
    assert.deepEqual(await s.alerts.turnOn("ROOMDM01", "dm"), { kind: "on" });
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
    assert.ok(!s.rows.has("ROOMDM01"));
  });
});

describe("every page drops the worker once the server sends no alerts (LP65-OFF-3)", () => {
  test("a browser with the worker, on Home or a DM's page, drops its subscription and the worker while the server sends none", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "off" };
    await s.alerts.dropIfOff();
    assert.equal(s.browser.sub, null);
    assert.equal(s.browser.registered, false);
    assert.deepEqual(s.browser.log.slice(-2), [`unsubscribe ${E1}`, "unregister"]);
  });

  test("a server that sends alerts, or a read that fails, keeps both", async () => {
    for (const alerts of [{ kind: "on", key: KEY_A }, { kind: "unknown" }] as const) {
      const s = setup();
      await s.alerts.turnOn("ROOM0001", "player");
      s.server.alerts = alerts;
      await s.alerts.dropIfOff();
      assert.ok(s.browser.sub, alerts.kind);
      assert.equal(s.browser.registered, true, alerts.kind);
    }
  });

  test("a browser without the worker reads no config", async () => {
    const s = setup({ alerts: { kind: "off" } });
    await s.alerts.dropIfOff();
    assert.equal(s.server.configReads, 0);
    assert.deepEqual(s.browser.log, []);
  });
});

describe("the races through the lock (D-261128-390)", () => {
  test("an older turning on in one tab that ends after a newer turning off in another yields, and the switch ends off (TURNALERTB-SOL-01)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const older = s.alerts.turnOn("ROOM0001", "player");
    assert.deepEqual(await a.alerts.turnOn("ROOM0002", "player"), { kind: "on" });
    const off = a.alerts.turnOff("ROOM0002", "player");
    prompt.release();
    assert.deepEqual(await older, { kind: "superseded" });
    assert.deepEqual(await off, { kind: "off" });
    assert.equal(s.browser.sub, null);
    assert.equal(s.db.now().switch?.on, false);
    assert.equal(s.page.on, false);
    assert.equal(a.page.on, false);
  });

  test("Leave room while turning on again stores that room: its late PUT never puts it back on the list, and a room left before its turn gets no PUT (TURNALERTB-SOL-04)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.sync("ROOM0003");
    await s.alerts.turnOff("ROOM0001", "player");
    const late = held();
    s.server.arrivals.set("put ROOM0002", late.promise);
    s.calls.length = 0;
    const on = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.at(-1) === "put ROOM0002");
    const b = s.tab();
    const left = b.alerts.forget("ROOM0002");
    const leftToo = b.alerts.forget("ROOM0003");
    late.release();
    await Promise.all([on, left, leftToo]);
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.equal(s.rows.has("ROOM0003"), false);
    assert.ok(!s.calls.includes("put ROOM0003"), "the room left before its turn in the loop");
    await s.alerts.turnOff("ROOM0001", "player");
    s.calls.length = 0;
    await s.alerts.turnOn("ROOM0001", "player");
    assert.deepEqual(s.calls, ["put ROOM0001"], "turning on again stores nothing for the room left");
  });

  test("off and on from a DM's page stores the new subscription in every room this device plays in, and none for the DM's room (TURNALERTB-SOL-06)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.turnOff("ROOMDM01", "dm");
    await s.alerts.turnOn("ROOMDM01", "dm");
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("a permission prompt left open in one tab holds no other tab's room open (TA-B-OPUS-07)", async () => {
    const s = setup({ locks: true });
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const on = s.alerts.turnOn("ROOM0001", "player");
    const opened = s.tab().alerts.sync("ROOM0002");
    const first = await Promise.race([opened.then(() => "room open"), new Promise((resolve) => setTimeout(() => resolve("waiting"), 20))]);
    assert.equal(first, "room open");
    prompt.release();
    assert.deepEqual(await on, { kind: "on" });
  });

  test("Leave room right after the tap on: the switch still turns on, with no row for the room left", async () => {
    const s = setup();
    const on = s.alerts.turnOn("ROOM0001", "player");
    const left = s.alerts.forget("ROOM0001");
    assert.deepEqual(await on, { kind: "on" });
    await left;
    assert.ok(s.browser.sub);
    assert.equal(s.page.on, true);
    assert.equal(s.rows.has("ROOM0001"), false);
  });

  test("Leave in one tab, then the room opened again in another whose room open gets the lock first: the row stays", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const b = s.tab();
    const busy = held();
    s.browser.holdRegistration = busy.promise;
    // This tab's room open holds the lock, so its Leave waits behind the other tab's room open.
    const opened = s.alerts.sync("ROOM0001");
    await tick();
    const left = s.alerts.forget("ROOM0002");
    const back = b.alerts.sync("ROOM0002");
    busy.release();
    await Promise.all([opened, left, back]);
    assert.ok(s.rows.has("ROOM0002"), "opened after the Leave, so it keeps its row");
    assert.ok(s.listed().includes("ROOM0002"));
  });

  test("a turning on that is refused leaves the newest tap off, so a room opened after it is listed but stores nothing", async () => {
    const s = setup();
    s.browser.answer = "denied";
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    await s.alerts.sync("ROOM0002");
    assert.ok(s.listed().includes("ROOM0002"));
    assert.deepEqual(s.calls, []);
  });

  test("Forget, then a room open, on a device that never turned alerts on sends no request", async () => {
    const s = setup();
    const forgot = s.alerts.forget("ROOM0001");
    const opened = s.alerts.sync("ROOM0001");
    await Promise.all([forgot, opened]);
    assert.deepEqual(s.calls, []);
  });

  test("a room opened in one tab while another tab leaves a room cannot list the left room again", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const c = s.tab();
    const left = s.alerts.forget("ROOM0002");
    const opened = c.alerts.sync("ROOM0003");
    await Promise.all([left, opened]);
    assert.equal(s.rows.has("ROOM0002"), false, "Leave's DELETE went");
    assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0003"]);
  });

  test("an Open begun before a Forget of that room in another tab is followed by the Forget: the room is left, with no PUT and no row (TURNALERTB-SEC-01)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    const read = held();
    s.server.holdConfig = read.promise;
    const opened = b.alerts.sync("ROOM0002");
    await tick();
    const left = s.alerts.forget("ROOM0002");
    read.release();
    await Promise.all([opened, left]);
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.ok(!s.calls.includes("put ROOM0002"));
  });

  test("a tab closed during its turning on leaves no subscription for a room open in another tab to keep, and its PUT landing late leaves no row once a room open cleans up (TA-B-OPUS-09)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0001", wire.promise);
    void a.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    assert.ok(s.browser.sub, "its subscription is made, its PUT out");
    a.close();
    const c = s.tab();
    await c.alerts.sync("ROOM0002");
    assert.equal(s.browser.sub, null);
    assert.equal(s.db.now().switch?.on, false, "the tap is ended");
    wire.release();
    await tick();
    await c.alerts.sync("ROOM0002");
    assert.deepEqual(s.endpoints(), {});
    assert.deepEqual(s.cleanup(), []);
  });

  test("a tab still waiting on its permission prompt holds its tap, so a room open elsewhere leaves it be", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const on = a.alerts.turnOn("ROOM0001", "player");
    await s.tab().alerts.sync("ROOM0002");
    assert.equal(s.db.now().switch?.on, true);
    prompt.release();
    assert.deepEqual(await on, { kind: "on" });
    assert.ok(s.browser.sub);
  });

  test("a turning on that ends after a room open waited for it stores that room too, though its endpoint was stored already (TURNALERTB-SOL-08)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const b = s.tab();
    const put = held();
    s.server.arrivals.set("put ROOM0001", put.promise);
    const older = a.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const newer = b.alerts.turnOn("ROOM0001", "player");
    put.release();
    assert.deepEqual(await older, { kind: "superseded" }, "a holds the subscription, its turning on yields");
    await a.alerts.sync("ROOM0002");
    prompt.release();
    assert.deepEqual(await newer, { kind: "on" });
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("a newer tap on refused in a tab whose page read off puts the switch off that an older turning on put on, and the older tab follows at its reconcile", async () => {
    const s = setup({ locks: true });
    const b = s.tab();
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.equal(b.page.on, false, "this page read the switch before it went on");
    s.browser.answer = "denied";
    s.browser.permit = "default";
    assert.deepEqual(await b.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    assert.equal(s.db.now().switch?.on, false);
    assert.equal(b.page.on, false);
    assert.equal(s.browser.sub, null);
    assert.equal(s.page.on, true, "the other tab has not read the store since");
    await s.alerts.reconcile();
    assert.equal(s.page.on, false);
    assert.deepEqual(s.endpoints(), {}, "and its reconcile deletes the row the turning on stored");
  });

  test("DELETEs that fail in two tabs at once are both tried again", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.failing.set("delete ROOM0001", "network");
    s.failing.set("delete ROOM0002", "network");
    const a = s.tab();
    const b = s.tab();
    await Promise.all([a.alerts.forget("ROOM0001"), b.alerts.forget("ROOM0002")]);
    assert.deepEqual(s.cleanup(), ["ROOM0001", "ROOM0002"]);
    s.failing.clear();
    await s.alerts.sync("ROOM0003");
    assert.deepEqual(s.cleanup(), []);
    assert.equal(s.rows.has("ROOM0001") || s.rows.has("ROOM0002"), false);
  });
});

describe("the worker renewing while the page works (D-261128-402)", () => {
  test("a second tap on that is refused ends with no subscription, though the first made one before yielding to it", async () => {
    const s = setup();
    const put = held();
    s.server.arrivals.set("put ROOM0001", put.promise);
    const first = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    s.browser.answer = "denied";
    const second = s.alerts.turnOn("ROOM0001", "player");
    put.release();
    assert.deepEqual(await first, { kind: "superseded" });
    assert.deepEqual(await second, { kind: "refused", failure: "blocked" });
    assert.equal(s.browser.sub, null);
    assert.equal(s.page.on, false);
  });

  test("a room open that renews the subscription after a key change moves the listed rooms' rows, its own room, opened while the switch was off, among them", async () => {
    const s = setup();
    // Opened while the switch was off, which lists the room (TURNALERTB-SOL-10), its room open waiting on its config read.
    const read = held();
    s.server.holdConfig = read.promise;
    const opened = s.tab().alerts.sync("ROOM0002");
    await tick();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "on", key: KEY_B };
    read.release();
    await opened;
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("the worker renewing while a turning on's PUT is out: the new subscription is stored once the PUT lands", async () => {
    const s = setup();
    const put = held();
    s.server.arrivals.set("put ROOM0001", put.promise);
    const on = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    // The worker's own move finds no row yet.
    s.browser.sub = new FakeSub(s.browser, WORKER, s.browser.sub!.made);
    put.release();
    assert.deepEqual(await on, { kind: "on" });
    assert.deepEqual(s.endpoints(), { ROOM0001: WORKER });
  });

  test("the worker renewing under the old key while a key change drops it: the renewed one goes too, and alerts stay on under the new key", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "on", key: KEY_B };
    const gone = held();
    s.browser.holdUnsubscribe = gone.promise;
    const opened = s.alerts.sync("ROOM0001");
    await tick();
    s.browser.sub = new FakeSub(s.browser, WORKER, s.browser.sub!.made);
    gone.release();
    assert.deepEqual(await opened, { kind: "synced" });
    assert.equal(bytesToBase64Url(s.browser.sub!.made), KEY_B);
    assert.equal(s.page.on, true);
    assert.deepEqual(s.endpoints(), { ROOM0001: s.browser.sub!.endpoint });
  });

  test("the worker renewing while a turning off unsubscribes: the renewed subscription goes too", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const gone = held();
    s.browser.holdUnsubscribe = gone.promise;
    const off = s.alerts.turnOff("ROOM0001", "player");
    await tick();
    s.browser.sub = new FakeSub(s.browser, WORKER, s.browser.sub!.made);
    gone.release();
    assert.deepEqual(await off, { kind: "off" });
    assert.equal(s.browser.sub, null);
  });

  test("the worker's move landing between a room open's requests after a key change: every room's row ends under the new subscription", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const before = s.browser.sub!.endpoint;
    s.browser.sub = new FakeSub(s.browser, WORKER, s.browser.sub!.made);
    s.server.alerts = { kind: "on", key: KEY_B };
    // The worker's PUT, moving the rows from the endpoint before its own, lands just after the page's first request.
    let landed = false;
    s.server.afterEach = () => {
      if (landed) return;
      landed = true;
      s.server.move(before, WORKER);
    };
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "synced" });
    assert.ok(landed);
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });
});

describe("tabs take turns through the browser's lock (TURNALERTB-SOL-01)", () => {
  test("a turn-off while another tab's room open waits at its registration lookup leaves no subscription and no row", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    const busy = held();
    s.browser.holdRegistration = busy.promise;
    const synced = b.alerts.sync("ROOM0001");
    await tick();
    assert.equal(b.page.on, true, "the room open read the switch on before the turn-off");
    const off = s.alerts.turnOff("ROOM0001", "player");
    await tick();
    busy.release();
    await Promise.all([synced, off]);
    assert.equal(s.browser.sub, null);
    assert.equal(s.rows.has("ROOM0001"), false);
    assert.equal(s.page.on, false);
  });

  test("room opens that wait for another tab each run once it lets go, so each room opened while on is stored", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    const busy = held();
    s.browser.holdRegistration = busy.promise;
    const other = b.alerts.sync("ROOM0001");
    await tick();
    const older = s.alerts.sync("ROOM0002");
    const newer = s.alerts.sync("ROOM0003");
    busy.release();
    assert.deepEqual(await Promise.all([older, newer, other]), [{ kind: "synced" }, { kind: "synced" }, { kind: "synced" }]);
    assert.deepEqual([...s.rows.keys()].sort(), ["ROOM0001", "ROOM0002", "ROOM0003"]);
  });
});

describe("Leave room and Forget take their turn with the room opens (TURNALERTB-SOL-02)", () => {
  test("Leave room during a first turning on, the switch still off: the turning on stores no row for the room left", async () => {
    const s = setup();
    const read = held();
    s.server.holdConfig = read.promise;
    const turning = s.alerts.turnOn("ROOM0001", "player");
    await tick();
    assert.equal(s.page.on, false, "off until its work ends on");
    const left = s.alerts.forget("ROOM0001");
    read.release();
    assert.deepEqual(await turning, { kind: "on" });
    await left;
    assert.equal(s.rows.has("ROOM0001"), false);
    assert.ok(!s.calls.includes("put ROOM0001"), "its PUT is skipped");
    assert.equal(s.page.on, true, "the switch is the device's, for its other rooms");
  });

  test("a room open's PUT still on its way when the player leaves: the DELETE lands after it, and no row is left", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const wire = held();
    s.server.arrivals.set("put ROOM0002", wire.promise);
    const synced = s.alerts.sync("ROOM0002");
    await until(() => s.calls.at(-1) === "put ROOM0002");
    const left = s.alerts.forget("ROOM0002");
    await tick();
    wire.release();
    await Promise.all([synced, left]);
    assert.deepEqual(s.calls.slice(-2), ["put ROOM0002", "delete ROOM0002"]);
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.deepEqual(s.cleanup(), []);
  });

  test("a room open still before its PUT when the player leaves sends no PUT", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const read = held();
    s.server.holdConfig = read.promise;
    const synced = s.alerts.sync("ROOM0002");
    await tick();
    const left = s.alerts.forget("ROOM0002");
    read.release();
    await Promise.all([synced, left]);
    assert.ok(!s.calls.includes("put ROOM0002"), s.calls.join(", "));
    assert.equal(s.rows.has("ROOM0002"), false);
  });

  test("a turning on still before its PUT when the player leaves turns on without storing the room left", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const read = held();
    s.server.holdConfig = read.promise;
    const on = s.alerts.turnOn("ROOM0002", "player");
    await tick();
    const left = s.alerts.forget("ROOM0002");
    read.release();
    assert.deepEqual(await on, { kind: "on" });
    await left;
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.ok(!s.calls.includes("put ROOM0002"));
  });

  test("opening the room again after leaving stores its row again, above the Leave's tombstone", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.forget("ROOM0001");
    assert.equal(s.rows.has("ROOM0001"), false);
    await s.alerts.sync("ROOM0001");
    assert.equal(s.rows.has("ROOM0001"), true);
    assert.equal(s.server.tombstones.has("ROOM0001"), false);
  });

  test("a room open of another room that takes a leaving's place still deletes the room left", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const read = held();
    s.server.holdConfig = read.promise;
    const before = s.alerts.sync("ROOM0003");
    await tick();
    const left = s.alerts.forget("ROOM0001");
    const next = s.alerts.sync("ROOM0002");
    read.release();
    await Promise.all([before, left, next]);
    assert.equal(s.rows.has("ROOM0001"), false);
    assert.equal(s.rows.has("ROOM0002"), true);
  });
});

describe("one call at a time, the newest tap deciding (D-261128-268, D-261128-390)", () => {
  test("calls made together: each runs, an older tap yields to the newest, and the room open stores nothing before the switch is on", async () => {
    const s = setup();
    const results = await Promise.all([s.alerts.sync("ROOM0001"), s.alerts.turnOff("ROOM0001", "player"), s.alerts.turnOn("ROOM0001", "player")]);
    assert.deepEqual(results, [{ kind: "synced" }, { kind: "superseded" }, { kind: "on" }]);
    assert.equal(s.page.on, true);
    assert.ok(s.browser.sub);
  });

  test("off while turning on: the turning on yields to the newer tap and sends no PUT once the tap off is in the store, and the off cleans up after it", async () => {
    const s = setup();
    const release = held();
    s.browser.holdSubscribe = release.promise;
    const on = s.alerts.turnOn("ROOM0001", "player");
    await new Promise((resolve) => setTimeout(resolve, 5));
    const off = s.alerts.turnOff("ROOM0001", "player");
    release.release();
    assert.deepEqual(await on, { kind: "superseded" });
    assert.deepEqual(await off, { kind: "off" });
    assert.equal(s.page.on, false);
    assert.equal(s.browser.sub, null);
    assert.ok(!s.calls.includes("put ROOM0001"));
    assert.deepEqual(s.endpoints(), {});
  });

  test("a call that throws lets the next one run", async () => {
    const s = setup();
    s.server.configFails = true;
    await assert.rejects(s.alerts.sync("ROOM0001"));
    s.server.configFails = false;
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
  });
});

describe("one store in IndexedDB, and the server's order guard (D-261129-430 to 432)", () => {
  test("a PUT answered with a network failure before the server applies it, then Forget in another tab, then the PUT landing: no live row, now or after later reconciles and room opens (TURNALERTB-SOL-09, sec's first order)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0002", wire.promise);
    s.server.failsEarly.add("put ROOM0002");
    assert.deepEqual(await a.alerts.sync("ROOM0002"), { kind: "synced" });
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, "", "the row may be there");
    assert.ok(!s.rows.has("ROOM0002"), "the PUT has not reached the server");
    await s.alerts.forget("ROOM0002");
    assert.equal(s.server.deletes.at(-1)?.result, "removed");
    wire.release();
    await tick();
    assert.deepEqual(
      { roomId: s.puts.at(-1)?.roomId, result: s.puts.at(-1)?.result },
      { roomId: "ROOM0002", result: "stale" },
      "the PUT's order is below the Leave's tombstone",
    );
    assert.ok(!s.rows.has("ROOM0002"));
    await a.alerts.reconcile();
    await s.alerts.reconcile();
    await s.alerts.sync("ROOM0001");
    await a.alerts.sync("ROOM0003");
    assert.ok(!s.rows.has("ROOM0002"));
    assert.deepEqual(s.cleanup(), []);
  });

  test("a closed tab's PUT held at the server until after another tab's Forget and any number of cleanups is refused when it lands, and no live row comes back (TURNALERTB-SOL-09, sec's second order and sol's)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0002", wire.promise);
    void a.alerts.sync("ROOM0002");
    await until(() => s.calls.includes("put ROOM0002"));
    a.close();
    await s.alerts.forget("ROOM0002");
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, null, "the Forget's DELETE was answered");
    const b = s.tab();
    for (let i = 0; i < 5; i++) {
      await s.alerts.sync("ROOM0001");
      await b.alerts.reconcile();
      await b.alerts.sync(`ROOM001${i}`);
      assert.ok(!s.rows.has("ROOM0002"));
    }
    wire.release();
    await tick();
    assert.equal(s.puts.find((p) => p.roomId === "ROOM0002")?.result, "stale");
    assert.ok(!s.rows.has("ROOM0002"));
    await s.alerts.sync("ROOM0001");
    await b.alerts.reconcile();
    assert.ok(!s.rows.has("ROOM0002"), "no live row ever comes back");
  });

  test("Leaves in two tabs after an Open begun in a third whose transaction is slow to run end with the room left, and that Open's PUT, landing late, is refused below the Leave's tombstone (TURNALERTB-SOL-12)", async () => {
    let slow: Promise<void> | null = null;
    const s = setup({ locks: true, step: () => slow ?? Promise.resolve() });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    const c = s.tab();
    await c.alerts.sync("ROOM0002");
    await s.alerts.forget("ROOM0002");
    const sent = s.calls.length;
    // The store is slow to run what is begun next, so the Open and both Leaves wait, in the order begun.
    const store = held();
    slow = store.promise;
    const opened = c.alerts.sync("ROOM0002");
    const left = s.alerts.forget("ROOM0002");
    const leftToo = b.alerts.forget("ROOM0002");
    await tick();
    assert.ok(s.db.pending() >= 3);
    slow = null;
    store.release();
    await Promise.all([opened, left, leftToo]);
    const room = s.db.now().rooms.get("ROOM0002")!;
    assert.equal(room.open, false, "the person's last action left it");
    assert.ok(!s.calls.slice(sent).includes("put ROOM0002"), "the Open's work read the Leaves begun after it");
    assert.ok(!s.rows.has("ROOM0002"));
    assert.deepEqual(s.server.tombstones.get("ROOM0002"), s.order(room.seq));
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    // An Open whose PUT is on the wire, its tab closed, as Leaves in two tabs come.
    const wire = held();
    s.server.arrivals.set("put ROOM0003", wire.promise);
    void c.alerts.sync("ROOM0003");
    await until(() => s.calls.includes("put ROOM0003"));
    c.close();
    await Promise.all([s.alerts.forget("ROOM0003"), b.alerts.forget("ROOM0003")]);
    wire.release();
    await tick();
    assert.equal(s.puts.find((p) => p.roomId === "ROOM0003")?.result, "stale");
    assert.ok(!s.rows.has("ROOM0003"));
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.endpoints(), { ROOM0001: E1 });
  });

  test("a closed tab's PUT under the old endpoint landing after the re-PUT under the new one at the same order leaves the row under the new endpoint (D-261129-431)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0002", wire.promise);
    void a.alerts.sync("ROOM0002");
    await until(() => s.calls.includes("put ROOM0002"));
    a.close();
    // The server's key changes, so the next room open subscribes again and PUTs every listed room under the new endpoint.
    s.server.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    assert.equal(s.rows.get("ROOM0002")?.endpoint, now);
    wire.release();
    await tick();
    const [rePut, stalePut] = [s.puts.find((p) => p.roomId === "ROOM0002" && p.body.endpoint === now)!, s.puts.find((p) => p.roomId === "ROOM0002" && p.body.endpoint === E1)!];
    assert.deepEqual(stalePut.order, rePut.order, "both PUTs serve the same Open");
    assert.ok(stalePut.gen.seq < rePut.gen.seq);
    assert.equal(s.rows.get("ROOM0002")?.endpoint, now, "the old endpoint's lower gen does not take the row");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.endpoints(), { ROOM0001: now, ROOM0002: now });
  });

  test("after the browser evicts the store, the new epoch's orders outrank the old epoch's rows at the server, and a request still on the wire from the old epoch is refused when it lands (D-261129-432)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    // ROOM0002 opened last, so its row's order is above the seqs the new store draws first.
    for (const room of ["ROOM0006", "ROOM0007", "ROOM0003", "ROOM0004", "ROOM0002"]) await s.alerts.sync(room);
    const old = s.db.now();
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0005", wire.promise);
    void a.alerts.sync("ROOM0005");
    await until(() => s.calls.includes("put ROOM0005"));
    a.close();
    const oldRow = s.rows.get("ROOM0002")!.order;
    await evict(s);
    const fresh = s.db.now().epoch;
    assert.ok(fresh > old.epoch);
    // The new store's first call revokes the subscription it does not know, so the one it enrolls is its own.
    assert.deepEqual(await s.alerts.turnOn("ROOM0003", "player"), { kind: "on" });
    assert.ok(s.browser.log.includes(`unsubscribe ${E1}`));
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    const put = s.puts.at(-1)!;
    assert.deepEqual([put.roomId, put.order.epoch, put.result], ["ROOM0003", fresh, "stored"]);
    assert.deepEqual(s.rows.get("ROOM0003"), { endpoint: now, order: put.order, gen: put.gen, key: KEY_A }, "the row takes the new epoch's order and endpoint");
    // The new store's counter started over, so its Leave's seq is below the old row's, and its epoch still outranks it.
    await s.alerts.forget("ROOM0002");
    const leave = s.server.deletes.at(-1)!;
    assert.deepEqual([leave.roomId, leave.order.epoch, leave.result], ["ROOM0002", fresh, "removed"]);
    assert.ok(leave.order.seq < oldRow.seq);
    assert.ok(!s.rows.has("ROOM0002"));
    wire.release();
    await tick();
    const late = s.puts.find((p) => p.roomId === "ROOM0005")!;
    assert.deepEqual([late.order.epoch, late.result], [old.epoch, "epoch"], "refused with a 409 its closed tab never hears");
    assert.ok(!s.rows.has("ROOM0005"));
  });

  test("a store the browser made empty after an eviction revokes the subscription it does not know before its first request, with no tap off and no DELETE (TURNALERTB-SOL-13)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await evict(s);
    assert.equal(s.db.now().fresh, true);
    const sent = s.calls.length;
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "synced" });
    assert.equal(s.browser.sub, null);
    assert.ok(s.browser.log.includes(`unsubscribe ${E1}`));
    const now = s.db.now();
    assert.equal(now.fresh, false, "cleared once its revoke ran");
    assert.equal(now.switch, null, "no tap off of the device's own");
    assert.equal(s.calls.length, sent, "no DELETE: the old rows are under a dead endpoint and go at the 410");
    assert.equal(s.page.on, false);
  });

  test("a tab whose IndexedDB is blocked takes no On and sends nothing, its Off drops the subscription with no request, and the healthy tab's reconcile sends no On after it (TURNALERTB-SOL-01, TA-B-OPUS-18)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const m = s.tab({ blocked: true });
    assert.equal(await m.store.settled(), "blocked");
    assert.equal(m.raw.storage(), "blocked");
    await tick();
    assert.equal(m.page.on, true, "on while the browser holds a subscription, so the person can turn it off");
    const sent = s.calls.length;
    const epoch = s.server.epoch;
    assert.deepEqual(await m.alerts.turnOn("ROOM0003", "player"), { kind: "unready" });
    assert.deepEqual(await m.alerts.sync("ROOM0003"), { kind: "synced" });
    assert.equal(await m.alerts.forget("ROOM0004"), "pending");
    // Its journal cannot commit, so a follow stops before anything that sends (TURNALERTB-SEC-06).
    await assert.rejects(m.alerts.reconcile());
    assert.equal(s.calls.length, sent, "the blocked tab sends nothing");
    assert.equal(s.browser.asked, 1, "nor asks the browser's permission");
    assert.deepEqual(await m.alerts.turnOff("ROOM0002", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    assert.equal(m.page.on, false);
    assert.equal(s.calls.length, sent, "its Off sends no request: every row dies at the 410");
    assert.equal(s.server.epoch, epoch, "and promotes no epoch");
    // The healthy tab commits the journaled Off first, so its reconcile subscribes nothing again.
    await s.alerts.reconcile();
    assert.equal(s.browser.sub, null);
    assert.equal(s.db.now().switch?.on, false);
    assert.ok(!s.calls.slice(sent).some((c) => c.startsWith("put")), "no On after the Off");
    assert.equal(s.page.on, false);
  });
});

/**
 * A store made while the clock read a day ahead sends its first PUT, and its
 * tab closes with it on the wire. The clock is set back and the browser
 * evicts the store, so the new store's epoch is below the old one's. The new
 * store turns on in `rooms[0]` and opens the rest, and then the old PUT
 * lands, taking the session's epoch above the new store's.
 */
async function behindAnOldStore(opts: Parameters<typeof setup>[0], rooms: readonly string[]) {
  clock += DAY;
  const s = setup(opts);
  await s.ready;
  const a = s.tab();
  const wire = held();
  s.server.arrivals.set("put ROOM0001", wire.promise);
  void a.alerts.turnOn("ROOM0001", "player");
  await until(() => s.calls.includes("put ROOM0001"));
  const old = s.db.now().epoch;
  a.close();
  clock -= DAY;
  await evict(s);
  assert.ok(s.db.now().epoch < old);
  assert.deepEqual(await s.alerts.turnOn(rooms[0]!, "player"), { kind: "on" });
  for (const room of rooms.slice(1)) await s.alerts.sync(room);
  wire.release();
  await tick();
  assert.equal(s.server.epoch, old, "the old PUT took the session's epoch");
  return { s, old };
}

describe("the server keeps the session's highest epoch, and its 409 is never done (D-261129-432)", () => {
  test("a PUT under an evicted store's epoch that lands after the new store's PUT under a new endpoint is refused, the row stays under the new endpoint, and the new store's later requests apply (model seed -888738481)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0001", wire.promise);
    void a.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    const e0 = s.db.now().epoch;
    a.close();
    await evict(s);
    const e1 = s.db.now().epoch;
    assert.ok(e1 > e0);
    s.server.alerts = { kind: "on", key: KEY_B };
    const b = s.tab();
    assert.deepEqual(await b.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, E1);
    assert.equal(s.rows.get("ROOM0001")?.endpoint, now);
    wire.release();
    await tick();
    const late = s.puts.find((p) => p.order.epoch === e0)!;
    assert.deepEqual([late.body.endpoint, late.result], [E1, "epoch"]);
    assert.equal(s.rows.get("ROOM0001")?.endpoint, now, "the row stays under the new endpoint");
    assert.equal(s.server.epoch, e1);
    await b.alerts.sync("ROOM0002");
    await b.alerts.forget("ROOM0001");
    assert.deepEqual(s.endpoints(), { ROOM0002: now });
    assert.ok(s.puts.filter((p) => p.order.epoch === e1).every((p) => p.result === "stored"));
    assert.deepEqual(
      s.server.deletes.map((d) => d.result),
      ["removed"],
    );
  });

  test("a store made while the clock had stepped back starts below the server's epoch: its first request gets the 409, the store moves above, the resend applies, and later requests apply without another 409", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const e0 = s.db.now().epoch;
    clock -= DAY;
    await evict(s);
    clock += DAY;
    const behind = s.db.now().epoch;
    assert.ok(behind < e0, "the new store's epoch is below the server's");
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    const moved = s.db.now().epoch;
    assert.ok(moved > e0, "the store moved above the server's epoch");
    const [refused, resent] = s.puts.slice(1);
    assert.deepEqual([refused!.order.epoch, refused!.result], [behind, "epoch"]);
    assert.deepEqual([resent!.order.epoch, resent!.result], [moved, "stored"]);
    assert.equal(resent!.order.seq, refused!.order.seq, "the store keeps its seqs");
    assert.deepEqual(resent!.gen, { epoch: moved, seq: refused!.gen.seq });
    assert.equal(s.rows.get("ROOM0001")?.endpoint, s.browser.sub!.endpoint);
    await s.alerts.sync("ROOM0002");
    await s.alerts.forget("ROOM0001");
    assert.ok(s.puts.slice(3).every((p) => p.result === "stored" && p.order.epoch === moved));
    assert.ok(s.server.deletes.every((d) => d.result === "removed" && d.order.epoch === moved));
    assert.equal(s.db.now().epoch, moved);
    assert.deepEqual(s.endpoints(), { ROOM0002: s.browser.sub!.endpoint });
  });

  test("a Forget refused for its epoch, after an evicted store's late PUT took the session's epoch above the new store's, moves the store above and resends, so no live row is left for the room left", async () => {
    const { s, old } = await behindAnOldStore({ locks: true }, ["ROOM0002", "ROOM0003"]);
    await s.alerts.forget("ROOM0002");
    const tries = s.server.deletes.filter((d) => d.roomId === "ROOM0002");
    assert.deepEqual(
      tries.map((d) => d.result),
      ["epoch", "removed"],
    );
    assert.equal(tries[0]!.order.seq, tries[1]!.order.seq, "the same Leave, under the moved epoch");
    assert.ok(s.db.now().epoch > old);
    assert.ok(!s.rows.has("ROOM0002"));
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, null);
    const now = s.browser.sub!.endpoint;
    assert.equal(s.rows.get("ROOM0003")?.endpoint, now);
    assert.notEqual(s.rows.get("ROOM0001")?.endpoint, now, "the old store's row is under the endpoint the new store revoked");
  });

  test("two tabs of one store that each get the 409 move the store's epoch once: the second to handle it finds the store above the server's and resends under it", async () => {
    // Every epoch the store holds before each transaction, from the point the test watches, so a second move shows even where both resends read the last one.
    const epochs = new Set<string>();
    const box: { s?: Setup; watching: boolean } = { watching: false };
    const { s } = await behindAnOldStore({ step: async () => void (box.s && box.watching && epochs.add(box.s.db.now().epoch)) }, ["ROOM0002", "ROOM0003"]);
    box.s = s;
    const e1 = s.db.now().epoch;
    box.watching = true;
    const a = s.tab();
    const b = s.tab();
    await a.store.settled();
    await b.store.settled();
    const wireA = held();
    const wireB = held();
    s.server.arrivals.set("delete ROOM0002", wireA.promise);
    s.server.arrivals.set("delete ROOM0003", wireB.promise);
    const left = [a.alerts.forget("ROOM0002"), b.alerts.forget("ROOM0003")];
    await until(() => s.calls.includes("delete ROOM0002") && s.calls.includes("delete ROOM0003"));
    wireA.release();
    wireB.release();
    await Promise.all(left);
    const moved = s.db.now().epoch;
    assert.ok(moved > s.server.puts[0]!.order.epoch, "above the old store's epoch");
    for (const room of ["ROOM0002", "ROOM0003"]) {
      assert.deepEqual(
        s.server.deletes.filter((d) => d.roomId === room).map((d) => [d.order.epoch, d.result]),
        [
          [e1, "epoch"],
          [moved, "removed"],
        ],
        room,
      );
    }
    epochs.add(s.db.now().epoch);
    assert.deepEqual([...epochs], [e1, moved], "the store's epoch changed once");
    assert.ok(!s.rows.has("ROOM0002") && !s.rows.has("ROOM0003"));
  });

  test("a request the server refuses for its epoch twice is sent exactly twice, and the room's row is kept unknown for the next room open", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.jumps.add("put ROOM0002");
    assert.deepEqual(await s.alerts.sync("ROOM0002"), { kind: "synced" });
    assert.equal(s.calls.filter((c) => c === "put ROOM0002").length, 2);
    assert.deepEqual(
      s.puts.filter((p) => p.roomId === "ROOM0002").map((p) => p.result),
      ["epoch", "epoch"],
    );
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, "");
    assert.ok(!s.rows.has("ROOM0002"));
    s.server.jumps.clear();
    await s.alerts.sync("ROOM0001");
    assert.equal(s.rows.get("ROOM0002")?.endpoint, E1, "the next room open PUTs it");
    // A DELETE the same: two tries, its row kept unknown, and the next room open deletes it.
    s.server.jumps.add("delete ROOM0001");
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(
      s.server.deletes.filter((d) => d.roomId === "ROOM0001").map((d) => d.result),
      ["epoch", "epoch"],
    );
    assert.equal(s.db.now().rooms.get("ROOM0001")?.row, "");
    assert.deepEqual(s.cleanup(), ["ROOM0001"]);
    s.server.jumps.clear();
    await s.alerts.sync("ROOM0002");
    assert.ok(!s.rows.has("ROOM0001"));
    assert.deepEqual(s.cleanup(), []);
  });

  test("a DELETE that lands in a tab closed before its answer leaves the row unknown, so turning on again in another tab PUTs that room", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const a = s.tab();
    // The browser keeps the subscription through the turning off, so turning on again finds the same endpoint.
    s.browser.failUnsubscribe = true;
    const wire = held();
    s.server.arrivals.set("delete ROOM0002", wire.promise);
    void a.alerts.turnOff("ROOM0002", "player");
    await until(() => s.calls.includes("delete ROOM0002"));
    a.close();
    wire.release();
    await tick();
    assert.ok(!s.rows.has("ROOM0002"), "the DELETE landed");
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, "", "its answer never came, so the row may be there or not");
    s.browser.failUnsubscribe = false;
    assert.deepEqual(await s.tab().alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.equal(s.browser.sub!.endpoint, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1, ROOM0002: E1 });
  });

  test("a PUT whose send finds the switch turned off since its first read is not taken as stored, so turning on again under the same subscription PUTs that room", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    // The browser keeps the subscription through the turning off, so turning on again finds the same endpoint.
    s.browser.failUnsubscribe = true;
    // The tap off, from a DM's page in another tab, commits just after the room open's PUT marks its row and before the PUT's send reads the store.
    const between: { off: Promise<unknown> | null } = { off: null };
    s.hooks.afterSet = () => {
      if (s.db.now().rooms.get("ROOM0002")?.row !== "") return;
      // Unset first, since the tap off calls `setting.set` itself.
      s.hooks.afterSet = null;
      between.off = b.alerts.turnOff("ROOMDM01", "dm");
    };
    await s.alerts.sync("ROOM0002");
    s.hooks.afterSet = null;
    assert.ok(between.off, "the tap off came between");
    await between.off;
    assert.ok(!s.calls.includes("put ROOM0002"), "the send found the switch off");
    assert.ok(!s.rows.has("ROOM0002"));
    s.browser.failUnsubscribe = false;
    assert.deepEqual(await s.tab().alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.equal(s.browser.sub!.endpoint, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1, ROOM0002: E1 });
  });
});

describe("a page without a working store changes no intent and sends nothing (D-261129-450 to 455)", () => {
  test("one transaction that fails mid-session reopens the store, and the subscription and the switch stay on, with no DELETE (TA-B-OPUS-15)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const seen: string[] = [];
    s.first.raw.watchStorage((now) => void seen.push(now));
    s.db.failNext(1);
    assert.deepEqual(await s.alerts.sync("ROOM0003"), { kind: "synced" });
    assert.equal(await s.first.store.settled(), "ready");
    assert.deepEqual(seen, ["loading", "ready"]);
    assert.ok(s.browser.sub);
    assert.equal(s.page.on, true);
    assert.equal(s.db.now().switch?.on, true);
    assert.deepEqual(s.server.deletes, []);
    // The room whose Open did not save is stored at its next room open.
    await s.alerts.sync("ROOM0003");
    await s.alerts.reconcile();
    assert.deepEqual(s.endpoints(), { ROOM0001: E1, ROOM0002: E1, ROOM0003: E1 });
    assert.deepEqual(s.server.deletes, []);
  });

  test("a store that fails for good keeps showing the last state read, takes no On, and sends no request and promotes no epoch through a tap, a wake's reconcile, a room open and a Forget (TURNALERTB-SOL-01, TA-B-OPUS-15)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    s.db.breakAll();
    // Its Open aborts, and opening the store again errors.
    await s.alerts.sync("ROOM0002");
    assert.equal(await s.first.store.settled(), "failed");
    const before = s.db.now();
    const sent = s.calls.length;
    const epoch = s.server.epoch;
    const asked = s.browser.asked;
    assert.deepEqual(await s.first.raw.turnOn("ROOM0001", "player"), { kind: "unready" });
    assert.equal(await s.first.store.settled(), "failed");
    assert.deepEqual(await s.alerts.reconcile(), { kind: "synced" });
    assert.deepEqual(await s.alerts.sync("ROOM0003"), { kind: "synced" });
    assert.equal(await s.alerts.forget("ROOM0001"), "pending");
    s.fireTimers();
    await s.first.store.settled();
    assert.deepEqual(s.db.now(), before, "nothing written");
    assert.equal(s.calls.length, sent, "no request");
    assert.equal(s.server.epoch, epoch, "no epoch promoted");
    assert.equal(s.browser.asked, asked, "no permission asked for a tap not taken");
    assert.equal(s.page.on, true, "the display keeps the last state read");
    assert.ok(s.browser.sub, "the subscription the device has is left as it is");
  });

  test("no tap is taken while the store loads, at the page's load or after a lost connection until it opens again: each returns unready, writes nothing and asks nothing (TURNALERTB-SOL-14)", async () => {
    const s = setup();
    assert.equal(s.first.raw.storage(), "loading");
    assert.deepEqual(await s.first.raw.turnOn("ROOM0001", "player"), { kind: "unready" });
    assert.deepEqual(await s.first.raw.turnOff("ROOM0001", "player"), { kind: "unready" });
    await s.ready;
    assert.deepEqual([s.db.now().counter, s.db.now().switch, s.browser.asked, s.calls.length], [0, null, 0, 0]);
    await s.alerts.turnOn("ROOM0001", "player");
    const counter = s.db.now().counter;
    // A transaction aborts as the browser drops the connection: taps made while it opens again are not taken.
    const taps: Promise<Outcome>[] = [];
    const stop = s.first.raw.watchStorage((now) => {
      if (now === "loading") taps.push(s.first.raw.turnOff("ROOM0001", "player"), s.first.raw.turnOn("ROOM0001", "player"));
    });
    s.db.failNext(1);
    await s.alerts.sync("ROOM0002");
    stop();
    assert.deepEqual(await Promise.all(taps), [{ kind: "unready" }, { kind: "unready" }]);
    assert.equal(await s.first.store.settled(), "ready");
    assert.deepEqual([s.db.now().counter, s.db.now().switch?.on, s.browser.asked], [counter, true, 1]);
    // An eviction closes the connection too.
    s.db.evict();
    assert.deepEqual(await s.first.raw.turnOff("ROOM0001", "player"), { kind: "unready" });
    assert.equal(await s.first.store.settled(), "ready");
    assert.equal(s.db.now().switch, null, "the new store took no tap");
    assert.deepEqual(await s.first.raw.turnOff("ROOM0001", "player"), { kind: "off" }, "taken once it opens");
  });

  test("a tap on whose call takes the lock while its store opens again after a lost connection waits for it and ends on, rather than stop at its first write and leave its tap to end as abandoned", async () => {
    const s = setup({ locks: true });
    await s.ready;
    // The person has not answered the prompt yet: the tap has saved, and its call has not begun.
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const tapped = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.db.now().switch?.on === true);
    // A room open's write aborts, and the store's open after it takes its time.
    const reopen = s.db.holdOpens();
    s.db.failNext(1);
    const opened = s.alerts.sync("ROOM0002");
    await until(() => s.first.raw.storage() === "loading");
    prompt.release();
    await tick();
    reopen();
    assert.deepEqual(await tapped, { kind: "on" });
    assert.deepEqual(await opened, { kind: "synced" });
    assert.equal(s.page.on, true);
    assert.equal(s.db.now().switch?.done, true);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1 });
    // The next room open keeps the tap's subscription and stores its own row.
    await s.alerts.sync("ROOM0002");
    assert.equal(s.browser.sub?.endpoint, E1);
    assert.deepEqual(s.endpoints(), { ROOM0001: E1, ROOM0002: E1 });
  });

  test("a tap off whose call takes the lock while its store opens again after a lost connection waits for it and sends its DELETE at once", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    // A drop at a page load holds the lock while the browser looks up the worker.
    const lookup = held();
    s.browser.holdRegistration = lookup.promise;
    const dropping = s.alerts.dropIfOff();
    const tapped = s.alerts.turnOff("ROOM0001", "player");
    await until(() => s.db.now().switch?.on === false);
    const reopen = s.db.holdOpens();
    s.db.failNext(1);
    const opened = s.alerts.sync("ROOM0002");
    await until(() => s.first.raw.storage() === "loading");
    lookup.release();
    await dropping;
    await tick();
    reopen();
    assert.deepEqual(await tapped, { kind: "off" });
    await opened;
    assert.equal(s.browser.sub, null);
    assert.deepEqual(
      s.server.deletes.map((d) => [d.roomId, d.result]),
      [["ROOM0001", "removed"]],
    );
    assert.deepEqual(s.endpoints(), {});
  });

  test("a page whose store is still at its first open holds no other tab's tap behind the lock", async () => {
    const s = setup({ locks: true });
    await s.ready;
    const opening = held();
    // A call that waited on this open would hold the lock until it timed out and failed.
    const b = s.tab({ opened: opening.promise, openTimeoutMs: 5_000 });
    // A page load's drop and a follow of another tab's change take the lock before the page's store has opened.
    const dropping = b.raw.dropIfOff();
    const following = b.raw.reconcile();
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.deepEqual(await dropping, { kind: "synced" });
    assert.deepEqual(await following, { kind: "synced" });
    assert.equal(b.raw.storage(), "loading");
    opening.release();
    assert.equal(await b.store.settled(), "ready");
    await until(() => b.page.on === true);
  });

  test("a Leave committed in one tab while another tab still loads that room's page ends with the room listed only because that page shows it, and unlisted with nothing written by a page that no longer shows it (TURNALERTB-SOL-14, D-261129-454)", async () => {
    for (const shows of [true, false]) {
      const s = setup({ locks: true });
      await s.alerts.turnOn("ROOM0001", "player");
      await s.alerts.sync("ROOM0002");
      const opening = held();
      const b = s.tab({ opened: opening.promise });
      const page = roomPage();
      const opened = b.alerts.sync("ROOM0002", page);
      assert.equal(await s.alerts.forget("ROOM0002"), "saved");
      assert.ok(!s.rows.has("ROOM0002"), String(shows));
      const before = s.db.now();
      if (!shows) page.leave();
      opening.release();
      assert.deepEqual(await opened, { kind: "synced" });
      if (shows) {
        assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0002"]);
        assert.ok(s.db.now().rooms.get("ROOM0002")!.seq > before.rooms.get("ROOM0002")!.seq, "an Open newer than the Leave");
        assert.equal(s.rows.get("ROOM0002")?.endpoint, E1);
      } else {
        await tick();
        assert.deepEqual(s.db.now(), before, "nothing written");
        assert.deepEqual(s.listed(), ["ROOM0001"]);
        assert.ok(!s.rows.has("ROOM0002"));
      }
    }
  });

  test("a hidden page's Open that waited for the store is written once the page is visible, while it still shows the room, and not at all once it shows another (D-261129-454)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    for (const leaves of [false, true]) {
      const room = leaves ? "ROOM0004" : "ROOM0003";
      const opening = held();
      const b = s.tab({ opened: opening.promise });
      const page = roomPage();
      page.hide();
      const opened = b.alerts.sync(room, page);
      opening.release();
      assert.equal(await b.store.settled(), "ready");
      await tick();
      assert.ok(!s.listed().includes(room), "not while hidden");
      if (leaves) page.leave();
      page.show();
      assert.deepEqual(await opened, { kind: "synced" });
      assert.equal(s.listed().includes(room), !leaves, room);
      assert.equal(s.rows.has(room), !leaves, room);
    }
  });

  test("a lost store's PUT pending as its tab closes, the clock stepped back and the store evicted, the new store's Forget revoking the unknown subscription first, then the old PUT landing: no live subscription and no live row, with no later On or room open (TURNALERTB-SOL-13, sol's order)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0001", wire.promise);
    void a.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    const lost = s.browser.sub!.endpoint;
    a.close();
    clock -= DAY;
    await evict(s);
    clock += DAY;
    assert.equal(await s.alerts.forget("ROOM0001"), "saved");
    assert.equal(s.browser.sub, null, "revoked before the Forget's own work");
    assert.deepEqual(s.server.deletes, [], "the new store knew no row to delete");
    wire.release();
    await tick();
    assert.equal(s.puts.at(-1)?.result, "stored", "the old PUT lands and takes the session's epoch");
    assert.equal(s.browser.sub, null, "no live subscription");
    // The one row is under the endpoint the browser no longer holds, which alerts nobody and goes at the push service's 410.
    assert.deepEqual(s.endpoints(), { ROOM0001: lost });
  });

  test("a tap on whose write aborts is refused as unsaved and never written again, so an Off committed in another tab while the store reopened stands, with no On and no PUT after it (TURNALERTB-SOL-14, D-261129-453)", async () => {
    const s = setup({ locks: true });
    await s.ready;
    const b = s.tab();
    assert.equal(await b.store.settled(), "ready");
    await tick();
    const offs: Promise<Outcome>[] = [];
    const stop = s.first.raw.watchStorage((now) => {
      if (now === "loading") offs.push(b.raw.turnOff("ROOM0001", "player"));
    });
    s.db.failNext(1);
    assert.deepEqual(await s.first.raw.turnOn("ROOM0001", "player"), { kind: "refused", failure: "unsaved" });
    stop();
    assert.deepEqual(await Promise.all(offs), [{ kind: "off" }]);
    assert.equal(await s.first.store.settled(), "ready");
    await s.alerts.reconcile();
    await s.alerts.sync("ROOM0002");
    await b.alerts.reconcile();
    assert.equal(s.db.now().switch?.on, false);
    assert.ok(!s.calls.some((c) => c.startsWith("put")), "no PUT after the Off");
    assert.equal(s.browser.sub, null);
    assert.equal(s.page.on, false);
  });

  test("a tap or a room open whose write aborts while the prompt and the lock still wait is heard at its turn, never as an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const record = (err: unknown) => void unhandled.push(err);
    process.on("unhandledRejection", record);
    try {
      for (const [call, outcome] of [
        ["turnOn", { kind: "refused", failure: "unsaved" }],
        ["turnOff", { kind: "off" }],
        ["sync", { kind: "synced" }],
      ] as const) {
        const s = setup({ locks: true });
        await s.alerts.turnOn("ROOM0001", "player");
        // Another tab holds the lock, its follow waiting on the server, so this tab's work waits for its turn.
        const b = s.tab();
        assert.equal(await b.store.settled(), "ready");
        const config = held();
        s.server.holdConfig = config.promise;
        const reads = s.server.configReads;
        const holding = b.alerts.reconcile();
        await until(() => s.server.configReads > reads);
        const prompt = held();
        s.browser.holdPermission = prompt.promise;
        const seen: string[] = [];
        const stop = s.first.raw.watchStorage((now) => void seen.push(now));
        s.db.failNext(1);
        const out = call === "turnOn" ? s.first.raw.turnOn("ROOM0001", "player") : call === "turnOff" ? s.first.raw.turnOff("ROOM0001", "player") : s.first.raw.sync("ROOM0002");
        // Past the microtasks in which an unhandled rejection is reported.
        await tick();
        await tick();
        stop();
        assert.deepEqual(seen, ["loading", "ready"], `${call}: the write aborted and the store opened again, the work still waiting`);
        prompt.release();
        config.release();
        await holding;
        assert.deepEqual(await out, outcome, call);
        assert.deepEqual(unhandled, [], `${call}: no unhandled rejection`);
      }
    } finally {
      process.off("unhandledRejection", record);
    }
  });

  test("a read begun beside a write that aborts is read again once the store opens again, though the open ended before the read's turn", async () => {
    // Each transaction waits for a macrotask, so the store has opened again before the read on the lost connection runs.
    const s = setup({ step: tick });
    await s.ready;
    // The page's own first read runs first, so the failure falls on the write.
    await until(() => s.db.pending() === 0);
    s.db.failNext(1);
    const write = s.first.store.update(() => undefined).then(
      () => "saved",
      (err: unknown) => String(err),
    );
    const read = s.first.store.read().then(
      () => "read",
      (err: unknown) => String(err),
    );
    assert.equal(await write, "Error: turn alerts store loading");
    assert.equal(await read, "read");
    assert.equal(s.first.store.status(), "ready");
  });

  test("an Off whose write aborts, its turn's first read on the lost connection, still unsubscribes with no request, and its journaled Off becomes the store's record (TA-B-OPUS-18)", async () => {
    const s = setup({ locks: true, step: tick });
    await s.alerts.turnOn("ROOM0001", "player");
    const sent = s.calls.length;
    s.db.failNext(1);
    assert.deepEqual(await s.first.raw.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null, "unsubscribed");
    assert.equal(s.page.on, false);
    await until(() => s.db.now().switch?.on === false);
    await until(() => s.journal.load().length === 0);
    assert.equal(s.calls.slice(sent).filter((c) => c.startsWith("put")).length, 0, "no PUT after the Off");
  });

  test("an Off whose write aborts still unsubscribes and journals when its call's revoke cannot read the store either, since the Off sends nothing (TA-B-OPUS-18)", async () => {
    const s = setup({ step: tick });
    await s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.db.pending() === 0);
    // The Off's write, then the revoke's read and its one retry.
    s.db.failNext(2);
    assert.deepEqual(await s.first.raw.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null, "unsubscribed");
    assert.equal(s.page.on, false);
    await until(() => s.db.now().switch?.on === false);
    await until(() => s.journal.load().length === 0);
  });

  test("a turning on that the browser's eviction overtakes leaves no subscription under the fresh store, whose switch nobody tapped", async () => {
    const s = setup({ locks: true });
    await s.ready;
    // The turning on waits on the server's config while the browser evicts the store.
    const config = held();
    s.server.holdConfig = config.promise;
    const reads = s.server.configReads;
    const turning = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.server.configReads > reads);
    s.db.evict();
    assert.equal(await s.first.store.settled(), "ready");
    config.release();
    assert.deepEqual(await turning, { kind: "superseded" });
    await until(() => s.browser.sub === null);
    assert.equal(s.db.now().switch, null);
    assert.equal(s.page.on, false);
  });

  test("a follow that read the old store and renews after the browser evicted it makes no subscription under the fresh store, which wants none", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.alerts = { kind: "on", key: KEY_B };
    const b = s.tab();
    assert.equal(await b.store.settled(), "ready");
    // b's follow has read the switch on, and waits for the worker's registration while the browser evicts the store.
    const registered = held();
    s.browser.holdRegistration = registered.promise;
    const following = b.alerts.reconcile();
    await until(() => s.browser.holdRegistration === null);
    s.db.evict();
    assert.equal(await b.store.settled(), "ready");
    registered.release();
    await following;
    await until(() => s.db.pending() === 0);
    assert.equal(s.browser.sub, null, "no subscription under a store with no tap");
    assert.equal(s.db.now().endpoint.adopted, null);
  });

  test("a newer tap on whose write fails keeps the older tap on's lock held, so no other tab ends that tap as abandoned while it still turns on", async () => {
    const s = setup({ locks: true });
    await s.ready;
    // Another tab holds the browser's lock on a held config read, so the first tap's turning on waits.
    const b = s.tab();
    assert.equal(await b.store.settled(), "ready");
    const config = held();
    s.server.holdConfig = config.promise;
    const reads = s.server.configReads;
    const holding = b.alerts.reconcile();
    await until(() => s.server.configReads > reads);
    const first = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.db.now().switch?.on === true);
    const tap = s.db.now().switch!.tap;
    await until(() => s.db.pending() === 0);
    s.db.failNext(1);
    const second = s.first.raw.turnOn("ROOM0001", "player");
    await until(() => s.first.store.status() === "ready" && s.db.pending() === 0);
    assert.equal(s.tapHolders.has(tap), true, "the older tap's lock is still held");
    config.release();
    await holding;
    assert.deepEqual(await second, { kind: "refused", failure: "unsaved" });
    assert.deepEqual(await first, { kind: "on" });
  });

  test("a room open whose PUT is on the wire as the browser evicts the store writes nothing of the lost store into the new one, so the new store revokes the lost store's subscription", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const wire = held();
    s.server.arrivals.set("put ROOM0002", wire.promise);
    const opening = s.alerts.sync("ROOM0002");
    await until(() => s.calls.includes("put ROOM0002"));
    s.db.evict();
    assert.equal(await s.first.store.settled(), "ready");
    wire.release();
    await opening;
    await until(() => s.browser.sub === null);
    assert.equal(s.db.now().endpoint.stored, null, "the lost store's endpoint never became the new store's");
    assert.equal(s.db.now().fresh, false);
  });

  test("a follow whose store read fails as it checks the subscription leaves the switch on and sends no DELETE, since the browser refused nothing (TA-B-OPUS-15)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    assert.equal(await b.store.settled(), "ready");
    await until(() => s.db.pending() === 0);
    // b's follow waits for the worker's registration, then its read of the store and that read's one retry fail.
    const registered = held();
    s.browser.holdRegistration = registered.promise;
    const following = b.alerts.reconcile();
    await until(() => s.browser.holdRegistration === null);
    await until(() => s.db.pending() === 0);
    s.db.failNext(2);
    const sent = s.calls.length;
    registered.release();
    await following.catch(() => undefined);
    await until(() => s.db.pending() === 0 && b.store.status() === "ready");
    assert.equal(s.db.now().switch?.on, true, "still on");
    assert.notEqual(s.browser.sub, null, "still subscribed");
    assert.deepEqual(
      s.calls.slice(sent).filter((c) => c.startsWith("delete")),
      [],
      "no DELETE",
    );
  });

  test("a follow that ends before its work, its store replaced again under its revoke, never leaves the page's later follows joining it", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    // The follow at the store's reopen revokes the lost store's subscription, and the browser evicts again while it unsubscribes.
    const unsubscribing = held();
    s.browser.holdUnsubscribe = unsubscribing.promise;
    s.db.evict();
    await until(() => s.browser.holdUnsubscribe === null);
    s.db.evict();
    assert.equal(await s.first.store.settled(), "ready");
    unsubscribing.release();
    await until(() => s.db.pending() === 0);
    // The follow begun before the release may still be running, and joining it is right. Once it ends, a later follow reads the store, which holds no tap, so the switch shows off.
    await s.alerts.reconcile();
    await s.alerts.reconcile();
    assert.equal(s.page.on, false);
  });

  test("a store that opens again while a follow is in its revoke on the old store starts a follow of its own, so the page reads the new store", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const unsubscribing = held();
    s.browser.holdUnsubscribe = unsubscribing.promise;
    s.db.evict();
    await until(() => s.browser.holdUnsubscribe === null);
    s.db.evict();
    assert.equal(await s.first.store.settled(), "ready");
    unsubscribing.release();
    // No action of the person's: the reopen's own follow shows the new store's switch.
    await until(() => s.page.on === false);
    assert.equal(s.page.on, false);
  });

  test("a fresh store's revoke looks again after it unsubscribes, so a subscription the worker renewed meanwhile goes too (TURNALERTB-SOL-13)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    // The follow at the store's reopen revokes, and the worker renews the subscription while the page unsubscribes the old one.
    const unsubscribing = held();
    s.browser.holdUnsubscribe = unsubscribing.promise;
    s.db.evict();
    await until(() => s.browser.holdUnsubscribe === null);
    s.browser.sub = new FakeSub(s.browser, `${FCM}renewed`, base64UrlToBytes(KEY_A));
    unsubscribing.release();
    await until(() => s.browser.sub === null);
    assert.equal(s.browser.sub, null, "the renewed subscription went too");
  });

  test("a Leave another tab journals while this tab removes the entries it committed is kept and committed next, so its DELETE lands (TURNALERTB-SOL-15, sol's probe)", async () => {
    const s = setup({ locks: true, storageJournals: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    assert.ok(s.rows.has("ROOM0002"));
    // A failed tab's journal over the same localStorage.
    const failed = storageJournal(s.storage);
    failed.add({ id: "l1", kind: "leave", roomId: "ROOM0003" });
    // The failed tab journals a Forget of ROOM0002 between this tab's read of the journal and its removal of what it committed.
    s.storage.beforeWrite = () => failed.add({ id: "l2", kind: "leave", roomId: "ROOM0002" });
    await s.alerts.reconcile();
    await s.alerts.reconcile();
    assert.equal(s.db.now().rooms.get("ROOM0002")?.open, false, "the Forget became the store's record");
    assert.ok(!s.rows.has("ROOM0002"), "and its DELETE landed");
    assert.deepEqual(storageJournal(s.storage).load(), []);
  });

  test("a journaled Off whose commit fails stops the call before it subscribes or PUTs, keeps the Off, and drops the subscription here (TURNALERTB-SEC-06, sec's probe)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const blocked = s.tab({ blocked: true });
    assert.equal(await blocked.store.settled(), "blocked");
    assert.deepEqual(await blocked.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    await until(() => s.db.pending() === 0);
    const sent = s.calls.length;
    // The healthy tab's follow reads the store for its revoke, then cannot write the Off, and would find the switch still on and the subscription gone.
    s.db.failNext(1, 1);
    await assert.rejects(s.alerts.reconcile());
    assert.equal(s.browser.sub, null, "nothing subscribed while the Off waits");
    assert.deepEqual(s.calls.slice(sent).filter((c) => c.startsWith("put") || c === "renew"), [], "and nothing PUT");
    assert.deepEqual(
      s.journal.load().map((e) => e.kind),
      ["off"],
      "the Off is kept",
    );
    await until(() => s.first.store.status() === "ready");
    await s.alerts.reconcile();
    assert.equal(s.db.now().switch?.on, false, "and committed once the store works");
  });

  test("a fresh store whose subscription lookup fails stays fresh and sends nothing, so the revoke runs once the lookup works (TURNALERTB-SOL-13, sec's probe)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.lookupFails = true;
    const sent = s.calls.length;
    s.db.evict();
    assert.equal(await s.first.store.settled(), "ready");
    await s.alerts.sync("ROOM0002").catch(() => undefined);
    await until(() => s.db.pending() === 0);
    assert.equal(s.db.now().fresh, true, "a failed lookup is not absence");
    assert.deepEqual(s.calls.slice(sent), [], "nothing sent");
    assert.notEqual(s.browser.sub, null);
    s.browser.lookupFails = false;
    await s.alerts.reconcile();
    assert.equal(s.browser.sub, null, "revoked once the lookup works");
    assert.equal(s.db.now().fresh, false);
  });

  test("a switch off whose registration lookup fails still sends the room's DELETE, since the subscription may be there (TA-B-OPUS-23)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.failUnsubscribe = true;
    assert.deepEqual(await s.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    s.browser.failUnsubscribe = false;
    s.browser.registrationFails = true;
    const sent = s.calls.length;
    await s.alerts.sync("ROOM0003");
    assert.ok(s.calls.slice(sent).includes("delete ROOM0003"), "the DELETE went");
  });

  test("a Forget whose subscription lookup fails still sends the DELETE, since the device may hold a row (TA-B-OPUS-23, sec's Forget probe)", async () => {
    const s = setup();
    await s.ready;
    await s.alerts.reconcile();
    assert.equal(s.db.now().fresh, false);
    // A subscription the store knows nothing of, and a lookup that fails.
    s.browser.registered = true;
    s.browser.sub = new FakeSub(s.browser, `${FCM}unknown`, base64UrlToBytes(KEY_A));
    await s.alerts.sync("ROOM0001");
    s.browser.lookupFails = true;
    const sent = s.calls.length;
    assert.equal(await s.alerts.forget("ROOM0001"), "saved");
    assert.ok(s.calls.slice(sent).includes("delete ROOM0001"), "the DELETE went");
  });

  test("a tab whose localStorage cannot be read takes no part of the journal as empty, so it neither subscribes nor PUTs past another tab's journaled Off (TURNALERTB-SOL-16)", async () => {
    const s = setup({ locks: true, storageJournals: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const refused = (): never => {
      throw new DOMException("localStorage is not available", "SecurityError");
    };
    const unreadable = { getItem: refused, setItem: refused, removeItem: refused, key: refused, length: 0 };
    Object.defineProperty(unreadable, "length", { get: refused });
    const a = s.tab({ journalStorage: unreadable });
    assert.equal(await a.store.settled(), "ready");
    const b = s.tab({ blocked: true });
    assert.equal(await b.store.settled(), "blocked");
    assert.deepEqual(await b.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    const sent = s.calls.length;
    await a.alerts.reconcile().catch(() => undefined);
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "unsaved" });
    assert.equal(s.browser.sub, null, "nothing subscribed");
    assert.deepEqual(s.calls.slice(sent).filter((c) => c.startsWith("put") || c === "renew"), [], "and nothing PUT");
  });

  test("a tab that lists the journal's keys but cannot read an entry neither subscribes nor PUTs past another tab's journaled Off (TURNALERTB-SOL-16, sol's probe)", async () => {
    const s = setup({ locks: true, storageJournals: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const shared = s.storage;
    const reads = {
      getItem: (): never => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
      setItem: (key: string, value: string) => shared.setItem(key, value),
      removeItem: (key: string) => shared.removeItem(key),
      key: (i: number) => shared.key(i),
      get length() {
        return shared.length;
      },
    };
    const a = s.tab({ journalStorage: reads });
    assert.equal(await a.store.settled(), "ready");
    const b = s.tab({ blocked: true });
    assert.equal(await b.store.settled(), "blocked");
    assert.deepEqual(await b.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    const sent = s.calls.length;
    await a.alerts.reconcile().catch(() => undefined);
    assert.equal(s.browser.sub, null, "nothing subscribed");
    assert.deepEqual(s.calls.slice(sent).filter((c) => c.startsWith("put") || c === "renew"), [], "and nothing PUT");
  });

  /**
   * A lost store's PUT on the wire as its tab closes, the clock stepped back
   * and the store evicted, and the new store's revoke unable to look. The
   * Forget's DELETE goes, but the Forget is not done until the revoke has
   * run, which the journal's timer retries with no action of the person's
   * (TURNALERTB-SOL-13, D-261129-471).
   */
  async function forgetBehindAFailedRevoke(failing: "registration" | "subscription") {
    const s = setup({ locks: true });
    const a = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0001", wire.promise);
    void a.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    const lost = s.browser.sub!.endpoint;
    a.close();
    clock -= DAY;
    if (failing === "registration") s.browser.registrationFails = true;
    else s.browser.lookupFails = true;
    await evict(s);
    clock += DAY;
    assert.equal(await s.alerts.forget("ROOM0001"), "pending", `${failing}: not done before the revoke`);
    assert.deepEqual(s.first.raw.waiting().rooms, ["ROOM0001"]);
    assert.ok(s.calls.includes("delete ROOM0001"), `${failing}: the DELETE still went`);
    assert.equal(s.db.now().fresh, true);
    const recover = async () => {
      s.browser.registrationFails = false;
      s.browser.lookupFails = false;
      s.fireTimers();
      await until(() => s.browser.sub === null && s.first.raw.waiting().rooms.length === 0);
      assert.equal(s.browser.sub, null, `${failing}: revoked by the timer`);
      assert.deepEqual(s.first.raw.waiting().rooms, [], `${failing}: the Forget done only now`);
    };
    return { s, wire, lost, recover };
  }

  for (const failing of ["registration", "subscription"] as const) {
    test(`a Forget whose fresh-store revoke cannot look because the ${failing} lookup fails sends its DELETE, waits on the revoke, and with the late PUT landing before the revoke ends with no live row for the room (TURNALERTB-SOL-13, sol's order)`, async () => {
      const { s, wire, lost, recover } = await forgetBehindAFailedRevoke(failing);
      wire.release();
      await tick();
      assert.equal(s.endpoints().ROOM0001, lost, "the late PUT put the row back under the lost store's subscription, live until the revoke");
      await recover();
      assert.ok(s.endpoints().ROOM0001 === undefined || s.endpoints().ROOM0001 === lost, "any row left is under the revoked endpoint");
      assert.equal(s.db.now().rooms.get("ROOM0001")?.open, false);
    });

    test(`a Forget whose fresh-store revoke cannot look because the ${failing} lookup fails, with the late PUT landing after the revoke, ends with no live row for the room (TURNALERTB-SOL-13, sec's order)`, async () => {
      const { s, wire, lost, recover } = await forgetBehindAFailedRevoke(failing);
      await recover();
      wire.release();
      await tick();
      assert.equal(s.browser.sub, null);
      assert.ok(s.endpoints().ROOM0001 === undefined || s.endpoints().ROOM0001 === lost, "any row is under the revoked endpoint");
      assert.equal(s.db.now().rooms.get("ROOM0001")?.open, false);
    });
  }

  test("a Forget waiting on the revoke, then the room opened again, then the revoke done: the room ends listed, since the store's Leave is never written again (TA-B-OPUS-26)", async () => {
    const { s, recover } = await forgetBehindAFailedRevoke("subscription");
    await s.alerts.sync("ROOM0001").catch(() => undefined);
    assert.equal(s.db.now().rooms.get("ROOM0001")?.open, true);
    await recover();
    await s.alerts.reconcile();
    assert.equal(s.db.now().rooms.get("ROOM0001")?.open, true, "still listed");
  });

  test("a refused turn on whose registration lookup fails drops the older subscription at the retry, with no action of the person's (TA-B-OPUS-24)", async () => {
    const s = setup();
    await s.ready;
    await s.alerts.reconcile();
    assert.equal(s.db.now().fresh, false);
    // An older subscription nothing wants, and a tap whose prompt is refused.
    s.browser.registered = true;
    s.browser.sub = new FakeSub(s.browser, `${FCM}older`, base64UrlToBytes(KEY_A));
    s.browser.answer = "denied";
    s.browser.registrationFails = true;
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    assert.notEqual(s.browser.sub, null, "the lookup failed, so it may be there");
    s.browser.registrationFails = false;
    s.fireTimers();
    await until(() => s.browser.sub === null);
    assert.equal(s.browser.sub, null, "dropped at the retry");
  });

  /*
   * Sol's and sec's sequence, over the page's own journal and waits on one
   * localStorage: two rooms on, an Off saved whose registration lookup
   * fails, then localStorage unreadable. The cleanup reads no wait list, so
   * the subscription goes at the next tick all the same, and with it every
   * row's endpoint (TURNALERTB-SOL-17, SEC-07).
   */
  for (const order of ["sol", "sec"] as const) {
    test(`an Off whose registration lookup fails drops the subscription at the next tick though localStorage turns unreadable, so no room alerts (TURNALERTB-SOL-17, ${order}'s order)`, async () => {
      const s = setup({ locks: true, storageJournals: true, storageWaits: true });
      await s.ready;
      assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
      await s.alerts.sync("ROOM0002");
      assert.deepEqual(Object.keys(s.endpoints()).sort(), ["ROOM0001", "ROOM0002"]);
      if (order === "sol") s.browser.registrationFails = true;
      else {
        // Fails once, and localStorage turns unreadable as the cleanup's record lands.
        s.browser.registrationFailures = 1;
        s.storage.beforeWrite = () => void (s.storage.unreadable = true);
      }
      assert.deepEqual(await s.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
      assert.equal(s.db.now().switch?.on, false, "the Off saved");
      if (order === "sol") {
        assert.notEqual(s.browser.sub, null, "the lookup failed, so it may be there");
        s.browser.registrationFails = false;
        s.storage.unreadable = true;
      }
      assert.equal(s.storage.unreadable, true);
      s.fireTimers();
      await until(() => s.browser.sub === null);
      assert.equal(s.browser.sub, null, `${order}: gone after the next tick`);
      await s.alerts.reconcile().catch(() => undefined);
      assert.equal(s.browser.sub, null);
      assert.equal(sendTo(s, "ROOM0002"), 410, "the other room's row is under a dead endpoint");
      assert.equal(s.rows.has("ROOM0002"), false, "and goes at its one send");
      assert.equal(s.rows.has("ROOM0001"), false, "the Off's room went by its DELETE");
    });
  }

  test("after an eviction, a tab that does not act shows the switch off once a sibling revokes the subscription the new store does not know (TURNALERTB-SOL-13)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    assert.equal(await b.store.settled(), "ready");
    await until(() => b.page.on === true);
    s.db.evict();
    assert.equal(await s.first.store.settled(), "ready");
    assert.equal(await b.store.settled(), "ready");
    await s.alerts.sync("ROOM0002");
    assert.equal(s.browser.sub, null, "revoked");
    // Only the sibling acted.
    await until(() => b.page.on === false);
    assert.equal(s.page.on, false);
  });

  test("a Leave in a page whose store failed is pending in the journal, and once the store works again it is committed and its DELETE lands, by a later action, the store's reopen, or the journal's timer (TA-B-OPUS-17)", async () => {
    for (const how of ["action", "reopen", "timer"] as const) {
      const s = setup({ locks: true });
      await s.alerts.turnOn("ROOM0001", "player");
      await s.alerts.sync("ROOM0002");
      s.db.breakAll();
      await s.alerts.sync("ROOM0003");
      assert.equal(await s.first.store.settled(), "failed", how);
      assert.equal(await s.alerts.forget("ROOM0002"), "pending", how);
      assert.deepEqual(
        s.journal.load().map((e) => (e.kind === "leave" ? e.roomId : e.kind)),
        ["ROOM0002"],
        how,
      );
      assert.ok(s.listed().includes("ROOM0002") && s.rows.has("ROOM0002"), how);
      s.db.heal();
      if (how === "action") await s.alerts.sync("ROOM0001");
      else if (how === "reopen") s.first.store.retry();
      else s.fireTimers();
      await until(() => !s.rows.has("ROOM0002"));
      assert.deepEqual(s.journal.load(), [], how);
      assert.ok(!s.listed().includes("ROOM0002"), how);
      assert.deepEqual(
        s.server.deletes.map((d) => [d.roomId, d.result]),
        [["ROOM0002", "removed"]],
        how,
      );
      assert.ok(s.browser.sub && s.rows.has("ROOM0001"), how);
    }
  });

  test("a journaled Leave committed after a later Open of that room in a healthy tab ends with the room left, the privacy direction (TA-B-OPUS-17)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const failed = s.tab({ opened: never(), openTimeoutMs: 20 });
    assert.equal(await failed.store.settled(), "failed");
    assert.equal(await failed.alerts.forget("ROOM0002"), "pending");
    // The person opens the room in a healthy tab, whose call commits the journal after that Open.
    assert.deepEqual(await s.alerts.sync("ROOM0002"), { kind: "synced" });
    assert.equal(s.db.now().rooms.get("ROOM0002")?.open, false);
    assert.ok(!s.calls.includes("put ROOM0002"));
    assert.ok(!s.rows.has("ROOM0002"));
    assert.deepEqual(s.journal.load(), []);
  });

  test("an Off journaled in a failed tab and committed by a healthy tab is not committed again when the failed tab recovers, so an On made since stands (TA-B-OPUS-17)", async () => {
    const s = setup({ locks: true, storageJournals: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const opening = held();
    const failed = s.tab({ opened: opening.promise, openTimeoutMs: 20 });
    assert.equal(await failed.store.settled(), "failed");
    assert.deepEqual(await failed.raw.turnOff("ROOM0001", "player"), { kind: "off" });
    await s.alerts.reconcile();
    assert.equal(s.db.now().switch?.on, false, "the healthy tab committed the Off");
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    const now = s.browser.sub!.endpoint;
    opening.release();
    s.fireTimers();
    await until(() => failed.store.status() === "ready");
    await failed.alerts.reconcile();
    await s.alerts.reconcile();
    assert.equal(s.db.now().switch?.on, true, "the person's newest tap stands");
    assert.equal(s.browser.sub?.endpoint, now);
    assert.equal(s.rows.get("ROOM0001")?.endpoint, now);
  });

  test("an open that takes too long counts as failed: the switch takes no On, and an Off still drops the subscription with no request and is committed by a healthy tab later (TA-B-OPUS-18)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const slow = s.tab({ opened: never(), openTimeoutMs: 20 });
    assert.equal(await slow.store.settled(), "failed");
    assert.equal(slow.raw.storage(), "failed");
    const sent = s.calls.length;
    assert.deepEqual(await slow.raw.turnOn("ROOM0002", "player"), { kind: "unready" });
    assert.equal(await slow.store.settled(), "failed");
    assert.deepEqual(await slow.raw.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    assert.equal(slow.page.on, false);
    assert.equal(s.calls.length, sent);
    assert.deepEqual(
      s.journal.load().map((e) => e.kind),
      ["off"],
    );
    await s.alerts.reconcile();
    assert.equal(s.db.now().switch?.on, false);
    assert.deepEqual(s.journal.load(), []);
    assert.ok(!s.calls.slice(sent).some((c) => c.startsWith("put")));
    assert.equal(s.browser.sub, null);
  });

  test("a fresh store's revoke runs under the lock, so it never takes the subscription a sibling tab makes while it waits: the switch ends on with a live row (D-261129-455)", async () => {
    const s = setup({ locks: true });
    await s.ready;
    assert.equal(s.db.now().fresh, true);
    const a = s.tab();
    const b = s.tab();
    assert.equal(await a.store.settled(), "ready");
    assert.equal(await b.store.settled(), "ready");
    await tick();
    // The sibling's revoke waits at its look for the browser's subscription.
    const lookup = held();
    s.browser.holdRegistration = lookup.promise;
    const synced = b.alerts.sync("ROOM0002");
    await tick();
    const on = a.alerts.turnOn("ROOM0001", "player");
    await tick();
    lookup.release();
    assert.deepEqual(await on, { kind: "on" });
    await synced;
    assert.ok(!s.browser.log.some((l) => l.startsWith("unsubscribe")), s.browser.log.join(", "));
    const now = s.browser.sub!.endpoint;
    assert.equal(s.rows.get("ROOM0001")?.endpoint, now);
    assert.equal(s.db.now().switch?.on, true);
  });
});

describe("what wakes other tabs, and what the switch shows (TA-B-OPUS-14)", () => {
  test("a player's room open wakes no other tab on a device that never tapped and holds no endpoint, one after a tap does, and a row answer never does (TA-B-OPUS-14)", async () => {
    const s = setup();
    await s.alerts.sync("ROOM0001");
    await s.alerts.forget("ROOM0009");
    assert.deepEqual(s.wakes, [], "a device that never used turn alerts wakes nobody");
    await s.alerts.turnOn("ROOM0001", "player");
    assert.ok(s.wakes.length > 0, "a tap changes the switch");
    s.wakes.length = 0;
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(s.wakes, [s.first.id], "once, for the Open, though the PUT's answer was stored too");
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, s.browser.sub!.endpoint);
    s.failing.set("delete ROOM0002", "network");
    await s.alerts.forget("ROOM0002");
    s.failing.clear();
    s.wakes.length = 0;
    await s.alerts.reconcile();
    assert.ok(!s.rows.has("ROOM0002"), "the reconcile's DELETE landed");
    assert.deepEqual(s.wakes, [], "and its answer wakes nobody");
    // A device that holds an endpoint, though it never tapped here.
    const enrolled = setup({ stored: `${FCM}earlier` });
    await enrolled.ready;
    await enrolled.alerts.sync("ROOM0001");
    assert.deepEqual(enrolled.wakes, [enrolled.first.id]);
  });

  test("following a change that leaves nothing to do changes nothing in the store, sends no request and wakes no tab, so the round of wakes ends", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.turnOff("ROOM0001", "player");
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const before = s.db.now();
    s.calls.length = 0;
    s.wakes.length = 0;
    assert.deepEqual(await s.alerts.reconcile(), { kind: "synced" });
    assert.deepEqual(await s.tab().alerts.reconcile(), { kind: "synced" });
    assert.deepEqual(s.db.now(), before);
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.wakes, []);
  });

  test("the switch follows the store: on only once the newest tap on's work ended on, off at once at a tap off, and another tab's change shown after its reconcile", async () => {
    const s = setup({ locks: true });
    const b = s.tab();
    const wire = held();
    s.server.arrivals.set("put ROOM0001", wire.promise);
    const on = s.alerts.turnOn("ROOM0001", "player");
    await until(() => s.calls.includes("put ROOM0001"));
    assert.equal(s.page.on, false, "its work has not ended");
    assert.equal(s.db.now().switch?.on, true);
    wire.release();
    assert.deepEqual(await on, { kind: "on" });
    assert.equal(s.page.on, true);
    assert.equal(b.page.on, false, "the other tab has not read the store since");
    await b.alerts.reconcile();
    assert.equal(b.page.on, true);
    const off = b.alerts.turnOff("ROOM0001", "player");
    assert.equal(b.page.on, false, "off before anything waits");
    await off;
    assert.equal(s.page.on, true);
    await s.alerts.reconcile();
    assert.equal(s.page.on, false);
    // A tap on that a newer tap outranks never shows on.
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const outranked = s.alerts.turnOn("ROOM0001", "player");
    await b.alerts.turnOff("ROOM0001", "player");
    prompt.release();
    assert.deepEqual(await outranked, { kind: "superseded" });
    assert.equal(s.page.on, false);
  });
});

describe("rooms kept and listed (TURNALERTB-SEC-04)", () => {
  test("past 1,000 rooms the rooms left longest ago leave the store, never one whose row may be there, and at most 100 rooms are listed (TURNALERTB-SEC-04)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.server.lostAnswers.add("ROOMLOST");
    await s.alerts.sync("ROOMLOST");
    assert.ok(s.rows.has("ROOMLOST"), "the PUT landed");
    assert.equal(s.db.now().rooms.get("ROOMLOST")?.row, "", "its answer was lost, so the row may be there");
    s.failing.set("delete ROOMLOST", "network");
    await s.alerts.forget("ROOMLOST");
    const room = (i: number) => `F${String(i).padStart(7, "0")}`;
    for (let i = 0; i < 1_000; i++) await s.alerts.forget(room(i));
    const kept = s.db.now().rooms;
    assert.equal(kept.size, 1_000);
    assert.ok(kept.has("ROOM0001"), "a listed room stays");
    assert.ok(kept.has("ROOMLOST"), "left before every other, but its row may be there");
    assert.ok(!kept.has(room(0)) && !kept.has(room(1)) && kept.has(room(2)) && kept.has(room(999)));
    s.failing.delete("delete ROOMLOST");
    await s.alerts.sync("ROOM0001");
    assert.ok(!s.rows.has("ROOMLOST"), "its DELETE was tried again and landed");
    assert.equal(s.db.now().rooms.get("ROOMLOST")?.row, null);
    const many = setup();
    const listed = (i: number) => `L${String(i).padStart(7, "0")}`;
    for (let i = 0; i < 101; i++) await many.alerts.sync(listed(i));
    assert.equal(many.listed().length, 100);
    assert.ok(!many.listed().includes(listed(100)));
    assert.deepEqual(many.calls, []);
  });
});

describe("a Leave whose DELETE fails is tried again until it lands, and Home says so meanwhile (LP67-LEAVE-1)", () => {
  /** Pat with alerts on in two rooms, then Leave room in the second while its DELETE fails. */
  async function leftOffline(why: RouteFailure = "network", retryAfterMs?: number) {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.failing.set("delete ROOM0002", why);
    if (retryAfterMs !== undefined) s.server.retryAfter.set("delete ROOM0002", retryAfterMs);
    assert.equal(await s.alerts.forget("ROOM0002"), "pending", "not done while its DELETE has not landed");
    assert.ok(s.rows.has("ROOM0002"), "the row is still live");
    assert.deepEqual(s.first.raw.waiting().rooms, ["ROOM0002"], "Home says so");
    return s;
  }
  const deletes = (s: Setup) => s.calls.filter((c) => c === "delete ROOM0002").length;

  test("the timer sends the DELETE again every few seconds with no action of the person's, and Home's notice goes once it lands", async () => {
    const s = await leftOffline();
    const waited: number[] = [];
    s.first.raw.watchWaiting(() => void waited.push(s.first.raw.waiting().rooms.length));
    assert.deepEqual([...new Set(s.timers.map((t) => t.ms))], [JOURNAL_RETRY_MS]);
    s.fireTimers();
    await until(() => deletes(s) === 2);
    assert.ok(s.rows.has("ROOM0002"), "still failing");
    s.failing.delete("delete ROOM0002");
    s.fireTimers();
    await until(() => !s.rows.has("ROOM0002"));
    await until(() => s.first.raw.waiting().rooms.length === 0);
    assert.equal(s.db.now().rooms.get("ROOM0002")?.row, null);
    assert.ok(waited.includes(0), "the notice heard it");
    const sent = s.calls.length;
    s.fireTimers();
    await tick();
    assert.equal(s.calls.length, sent, "nothing owed, nothing sent");
  });

  test("the browser coming back online sends it at once", async () => {
    const s = await leftOffline();
    s.failing.delete("delete ROOM0002");
    s.goOnline();
    await until(() => !s.rows.has("ROOM0002"));
    await until(() => s.first.raw.waiting().rooms.length === 0);
  });

  test("the next page load sends it, and its Home says so until it lands", async () => {
    const s = await leftOffline();
    s.first.close();
    s.failing.delete("delete ROOM0002");
    const held2 = held();
    s.server.arrivals.set("delete ROOM0002", held2.promise);
    const next = s.tab();
    await until(() => next.raw.waiting().rooms.length === 1);
    assert.deepEqual(next.raw.waiting().rooms, ["ROOM0002"], "said from the store at its first read");
    held2.release();
    await until(() => !s.rows.has("ROOM0002"));
    await until(() => next.raw.waiting().rooms.length === 0);
  });

  test("a 429 holds the timer's DELETE until its Retry-After has passed", async () => {
    const s = await leftOffline("busy", 120_000);
    s.failing.delete("delete ROOM0002");
    s.fireTimers();
    s.goOnline();
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(deletes(s), 1, "the server asked to wait");
    assert.ok(s.rows.has("ROOM0002"));
    clock += 120_000;
    s.fireTimers();
    await until(() => !s.rows.has("ROOM0002"));
  });

  test("an Off whose DELETE fails is tried again too, while Home says nothing, as the switch shows the Off", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    s.failing.set("delete ROOM0001", "network");
    assert.deepEqual(await s.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.deepEqual(s.first.raw.waiting().rooms, []);
    s.failing.delete("delete ROOM0001");
    s.fireTimers();
    await until(() => !s.rows.has("ROOM0001"));
    assert.equal(s.db.now().rooms.get("ROOM0001")?.row, null);
  });

  test("a room opened again before the DELETE lands keeps its row, and nothing more is owed", async () => {
    const s = await leftOffline();
    s.failing.delete("delete ROOM0002");
    await s.alerts.sync("ROOM0002");
    assert.ok(s.rows.has("ROOM0002"));
    assert.deepEqual(s.first.raw.waiting().rooms, []);
    const sent = deletes(s);
    s.fireTimers();
    await tick();
    assert.equal(deletes(s), sent);
  });
});

describe("every room open PUTs its row, and the server says when it is busy (TURNALERTB-SEC-08, LP67-BUCKET-2)", () => {
  test("every room open and every reload PUTs the room's row again, whatever the store says the row holds, since only a PUT moves the endpoint off another session's row", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.calls.length = 0;
    for (let reload = 0; reload < 3; reload++) {
      const page = s.tab();
      await page.alerts.sync("ROOM0001");
      await page.alerts.sync("ROOM0002");
      page.close();
    }
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0002", "put ROOM0001", "put ROOM0002", "put ROOM0001", "put ROOM0002", "put ROOM0002"]);
  });

  test("the worker's renewal and a key change mend at once, as they change the endpoint or gen", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    workerRenews(s, WORKER);
    s.calls.length = 0;
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001"], "a new endpoint");
    s.server.alerts = { kind: "on", key: KEY_B };
    s.browser.endpointAgain = WORKER;
    s.calls.length = 0;
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001"], "the same endpoint under a new gen");
    assert.equal(s.rows.get("ROOM0001")!.key, KEY_B);
  });

  test("a key change that hands back the same endpoint PUTs every listed room under its new gen", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.server.alerts = { kind: "on", key: KEY_B };
    s.browser.endpointAgain = E1;
    s.calls.length = 0;
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0002"]);
    assert.equal(s.rows.get("ROOM0002")!.key, KEY_B, "the other room takes the new keys too");
  });

  test("a 429 at a tap on says the server is busy", async () => {
    const s = setup();
    await s.ready;
    s.failing.set("put ROOM0001", "busy");
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "busy" });
  });
});

describe("a failed store tries its open again with the failed line kept (LP67-FAILED-3)", () => {
  test("a Leave while the open is tried again is journaled at once, so Home says so at once, and the store never reads loading", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const opening = held();
    const a = s.tab({ opened: opening.promise, openTimeoutMs: 300 });
    assert.equal(await a.store.settled(), "failed");
    const seen: string[] = [];
    a.store.watch((now) => void seen.push(now));
    const left = a.alerts.forget("ROOM0001");
    const first = await Promise.race([left, new Promise((resolve) => setTimeout(() => resolve("waited"), 100))]);
    assert.equal(first, "pending", "at once, not after the open's timeout");
    assert.equal(a.store.status(), "failed", "the failed line stays");
    assert.deepEqual(a.raw.waiting().rooms, ["ROOM0001"]);
    opening.release();
    await until(() => a.store.status() === "ready");
    assert.deepEqual(seen, ["ready"]);
    await until(() => s.db.now().rooms.get("ROOM0001")?.open === false && !s.rows.has("ROOM0001"));
  });

  test("a room open while the open is tried again writes its Open once that open works, as the page still shows the room", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const opening = held();
    const a = s.tab({ opened: opening.promise, openTimeoutMs: 100 });
    assert.equal(await a.store.settled(), "failed");
    const opened = a.alerts.sync("ROOM0002", roomPage());
    opening.release();
    await opened;
    assert.equal(s.db.now().rooms.get("ROOM0002")?.open, true);
    assert.ok(s.rows.has("ROOM0002"), "and stored");
  });
});

test("base64url round trips 65 bytes without padding", () => {
  const bytes = new Uint8Array(65).map((_, i) => (i * 37) & 255);
  const text = bytesToBase64Url(bytes);
  assert.match(text, /^[A-Za-z0-9_-]{87}$/);
  assert.deepEqual(base64UrlToBytes(text), bytes);
});
