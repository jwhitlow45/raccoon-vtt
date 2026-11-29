import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { base64UrlToBytes, bytesToBase64Url, createTurnAlerts, decides, ENDPOINT_PREFIX, outranked, recordsIn, RouteError, wantKey, type Keep, type PushPlatform, type PushRegistration, type PushSub, type RouteFailure } from "./subscription.ts";

/*
 * This browser's push subscription (docs/design/design-v1-turn-alerts.md
 * 4.2, 4.8 and 4.9, D-261128-264, 268, 275) against a fake browser and a
 * fake server: turning on and off, the sync at a room open, renewal under
 * a new key, `replaces`, the cleanup and its retry, and the newest call
 * winning.
 */

const KEY_A = bytesToBase64Url(new Uint8Array(65).fill(4));
const KEY_B = bytesToBase64Url(new Uint8Array(65).fill(9));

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
    return this.registered ? this.reg() : null;
  }
  async register(): Promise<PushRegistration> {
    this.log.push("register");
    this.registered = true;
    return this.reg();
  }
  reg(): PushRegistration {
    return {
      subscription: async () => this.sub,
      subscribe: async (key) => {
        this.log.push(`subscribe ${bytesToBase64Url(key).slice(0, 4)}`);
        if (this.holdSubscribe) await this.holdSubscribe;
        if (this.subscribeError) throw this.subscribeError;
        // Chrome refuses a new key over a live subscription.
        if (this.sub && bytesToBase64Url(this.sub.made) !== bytesToBase64Url(key)) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" });
        this.sub ??= new FakeSub(this, `https://fcm.googleapis.com/fcm/send/e${this.next++}`, key);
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

function setup(opts: { alerts?: ServerAlerts; on?: boolean; locks?: boolean } = {}) {
  const browser = new FakeBrowser();
  /**
   * The browser's one lock for every tab, granted in the order asked, as
   * Web Locks grants an exclusive lock, and let go when the tab holding it
   * closes, whatever its work was waiting on.
   */
  let held: Promise<unknown> = Promise.resolve();
  const closing = new Map<number, () => void>();
  const closed = new Map<number, Promise<void>>();
  const closedOf = (tab: number) => {
    if (!closed.has(tab)) closed.set(tab, new Promise<void>((resolve) => closing.set(tab, resolve)));
    return closed.get(tab)!;
  };
  const exclusiveFor =
    (tab: number) =>
    <T,>(work: () => Promise<T>): Promise<T> => {
      const run = held.then(() => Promise.race([work(), closedOf(tab).then(() => undefined as T)]));
      held = run.catch(() => undefined);
      return run;
    };
  const exclusive = exclusiveFor(0);
  const locks = opts.locks ? { exclusive } : {};
  const calls: string[] = [];
  const puts: { roomId: string; body: TurnAlertSubscription }[] = [];
  const failing = new Map<string, RouteFailure>();
  /** `on` is the switch as storage holds it, which the first tab's page reads straight. */
  const state = { alerts: opts.alerts ?? ({ kind: "on", key: KEY_A } as ServerAlerts), on: opts.on ?? false, configFails: false, holdPut: null as Promise<void> | null, holdConfig: null as Promise<void> | null, configReads: 0, holdPutIn: new Map<string, Promise<void>>(), lostAnswers: new Set<string>() };
  const stored = new Map<string, string>();
  /** The endpoint of this device's row in each room, as each PUT, renewal and DELETE lands, `replaces` moving every row that holds it. */
  const rows = new Map<string, string>();
  const move = (from: string | undefined, to: string) => {
    for (const [room, endpoint] of rows) if (from !== undefined && endpoint === from) rows.set(room, to);
  };
  const renewals: (TurnAlertSubscription & { replaces: string })[] = [];
  const server = {
      config: async () => {
        state.configReads++;
        const hold = state.holdConfig;
        state.holdConfig = null;
        if (hold) await hold;
        if (state.configFails) throw new Error("config failed");
        return state.alerts;
      },
      put: async (roomId: string, body: TurnAlertSubscription) => {
        calls.push(`put ${roomId}`);
        // Held for the one PUT that finds it, as a slow answer would be.
        const hold = state.holdPut ?? state.holdPutIn.get(roomId) ?? null;
        state.holdPut = null;
        state.holdPutIn.delete(roomId);
        if (hold) await hold;
        const why = failing.get(`put ${roomId}`);
        if (why) throw new RouteError(why);
        puts.push({ roomId, body });
        move(body.replaces, body.endpoint);
        rows.set(roomId, body.endpoint);
        // Landed, its answer lost on the way back.
        if (state.lostAnswers.has(roomId)) throw new RouteError("network");
      },
      remove: async (roomId: string) => {
        calls.push(`delete ${roomId}`);
        const why = failing.get(`delete ${roomId}`);
        if (why) throw new RouteError(why);
        rows.delete(roomId);
      },
      renew: async (body: TurnAlertSubscription & { replaces: string }) => {
        calls.push("renew");
        const why = failing.get("renew");
        if (why) throw new RouteError(why);
        renewals.push(body);
        move(body.replaces, body.endpoint);
      },
  };
  /** Storage that refuses every write while `failWrites` is set, as a private mode or a full disk does. */
  const writes = { fail: false };
  const keep: Keep = {
    get: (key) => stored.get(key) ?? null,
    set(key, value) {
      if (writes.fail) return false;
      if (value === null) stored.delete(key);
      else stored.set(key, value);
      return true;
    },
    keys: (prefix) => [...stored.keys()].filter((key) => key.startsWith(prefix)),
  };
  /**
   * Another tab's view of the same storage: reads come from what it last
   * saw, until `look()` reads storage again, while its writes land at once,
   * as a read and a write in one tab can straddle another tab's write.
   */
  const staleKeep = () => {
    let seen = new Map(stored);
    const view: Keep & { look(): void } = {
      get: (key) => seen.get(key) ?? null,
      set(key, value) {
        const landed = keep.set(key, value);
        if (landed) value === null ? seen.delete(key) : seen.set(key, value);
        return landed;
      },
      keys: (prefix) => [...seen.keys()].filter((key) => key.startsWith(prefix)),
      look: () => void (seen = new Map(stored)),
    };
    return view;
  };
  /**
   * Another tab's view whose writes reach storage late: each lands in its
   * own view at once and in storage only at `publish()`, as Web Storage
   * gives another tab a write some time after it was made. `look()` takes
   * in what storage holds now, its own writes still on their way kept.
   */
  const lateKeep = () => {
    let seen = new Map(stored);
    const pending: [string, string | null][] = [];
    const put = (map: Map<string, string>, key: string, value: string | null) => void (value === null ? map.delete(key) : map.set(key, value));
    return {
      get: (key: string) => seen.get(key) ?? null,
      set(key: string, value: string | null) {
        put(seen, key, value);
        pending.push([key, value]);
        return true;
      },
      keys: (prefix: string) => [...seen.keys()].filter((key) => key.startsWith(prefix)),
      look() {
        seen = new Map(stored);
        for (const [key, value] of pending) put(seen, key, value);
      },
      publish() {
        for (const [key, value] of pending.splice(0)) keep.set(key, value);
      },
    } satisfies Keep & { look(): void; publish(): void };
  };
  /** Each tap's lock, shared by the tabs, and which tab holds it, so a tab that closes lets its locks go. */
  const tapHolders = new Map<string, number>();
  let tabsMade = 0;
  const tapLocksFor = (tab: number) => ({
    hold(id: string) {
      tapHolders.set(id, tab);
      return () => void tapHolders.delete(id);
    },
    free: async (id: string) => !tapHolders.has(id),
  });
  const closeTab = (tab: number) => {
    for (const [id, holder] of tapHolders) if (holder === tab) tapHolders.delete(id);
    closedOf(tab);
    closing.get(tab)!();
  };
  const tapLocks = opts.locks ? { tapLocks: tapLocksFor(0) } : {};
  /** The device's clock, one tick for each reading, so taps made one after another order by it. */
  let clock = 0;
  const now = () => ++clock;
  /** The device's clock moves on by `ms`, as time passes between the person's actions. */
  const advance = (ms: number) => void (clock += ms);
  const alerts = createTurnAlerts({ platform: browser, server, keep, now, setting: { get: () => state.on, set: (on) => void (state.on = on), fresh: () => state.on }, ...locks, ...tapLocks });
  /**
   * Another tab of the same browser: the same subscription, storage and
   * server, with its own page's reading of the switch, made as the page
   * loads and changed only by its own taps, or by a fresh read.
   */
  const tab = (view: Keep = keep, clockOf: () => number = now, serverOf: typeof server = server) => {
    const page = { on: state.on };
    const id = ++tabsMade;
    const controller = createTurnAlerts({
      platform: browser,
      server: serverOf,
      keep: view,
      now: clockOf,
      setting: {
        get: () => page.on,
        set: (on) => void (page.on = state.on = on),
        fresh: () => (page.on = state.on),
      },
      ...(opts.locks ? { exclusive: exclusiveFor(id), tapLocks: tapLocksFor(id) } : {}),
    });
    return { alerts: controller, page, id };
  };
  /** What storage's records say, as every tab reads them. */
  const records = () => recordsIn(keep);
  /** The rooms whose row a record says may be there, and that the switch and the rooms no longer want. */
  const cleanup = () => {
    const now = records();
    const on = now.wantsOn() ?? state.on;
    const listed = new Set(now.listed());
    return [...now.rows()]
      .filter(([room, endpoint]) => endpoint !== null && !(on && listed.has(room)))
      .map(([room]) => room)
      .sort();
  };
  const listed = () => records().listed();
  const dropped = () => records().dropped().map((d) => d.value);
  const taps = () => records().taps();
  const endpoint = () => records().endpoint();
  return { browser, calls, puts, failing, state, stored, alerts, cleanup, tab, rows, renewals, writes, staleKeep, lateKeep, closeTab, tapHolders, server, keep, listed, dropped, taps, records, endpoint, advance };
}

describe("turning on", () => {
  test("asks the browser before anything waits, registers, subscribes under the server's key and stores the row", async () => {
    const s = setup();
    const done = s.alerts.turnOn("ROOM0001", "player");
    assert.equal(s.browser.asked, 1, "asked within the tap");
    assert.deepEqual(await done, { kind: "on" });
    assert.deepEqual(s.browser.log, ["ask", "register", `subscribe ${KEY_A.slice(0, 4)}`]);
    assert.deepEqual(s.puts, [{ roomId: "ROOM0001", body: { endpoint: "https://fcm.googleapis.com/fcm/send/e1", keys: { p256dh: "P256DH", auth: "AUTH" } } }]);
    assert.equal(s.endpoint(), "https://fcm.googleapis.com/fcm/send/e1");
    assert.equal(s.state.on, true);
  });

  test("permission refused or dismissed reads as blocked, and nothing registers", async () => {
    for (const answer of ["denied", "default"] as const) {
      const s = setup();
      s.browser.answer = answer;
      assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
      assert.deepEqual(s.browser.log, ["ask"]);
      assert.equal(s.state.on, false);
    }
  });

  test("a browser whose push fails is none, and one that refuses the subscribe is blocked", async () => {
    const s = setup();
    s.browser.subscribeError = Object.assign(new Error("push service error"), { name: "AbortError" });
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "none" });
    s.browser.subscribeError = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    assert.equal(s.state.on, false);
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
      assert.equal(s.state.on, false);
      assert.equal(s.endpoint(), null);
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
  });

  test("a subscription under another key is unsubscribed first, and the new one replaces its endpoint", async () => {
    const s = setup();
    s.browser.sub = new FakeSub(s.browser, "https://fcm.googleapis.com/fcm/send/old", base64UrlToBytes(KEY_B));
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.deepEqual(s.browser.log.slice(2), ["unsubscribe https://fcm.googleapis.com/fcm/send/old", `subscribe ${KEY_A.slice(0, 4)}`]);
    assert.equal(s.puts[0]!.body.replaces, "https://fcm.googleapis.com/fcm/send/old");
  });
});

describe("turning off", () => {
  test("reads off at once, then unsubscribes and sends DELETE for the room on screen", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const done = s.alerts.turnOff("ROOM0001", "player");
    assert.equal(s.state.on, false, "off before anything waits");
    assert.deepEqual(await done, { kind: "off" });
    assert.equal(s.browser.sub, null);
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001"]);
    assert.equal(s.endpoint(), null);
    assert.deepEqual(s.cleanup(), []);
  });

  test("a DELETE that fails is kept and tried again at each room open until it goes", async () => {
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
    assert.deepEqual(s.calls.filter((c) => c === "delete ROOM0001").length, 3);
  });

  test("an unsubscribe that fails leaves the switch off, and the next room open unsubscribes and deletes", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.failUnsubscribe = true;
    await s.alerts.turnOff("ROOM0001", "player");
    assert.equal(s.state.on, false);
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
    const s = setup({ on: true });
    s.browser.registered = true;
    s.stored.set(`${ENDPOINT_PREFIX}old`, JSON.stringify({ seq: 1, at: 1, endpoint: "https://fcm.googleapis.com/fcm/send/gone" }));
    assert.deepEqual(await s.alerts.sync("ROOM0002"), { kind: "synced" });
    assert.ok(s.browser.log.includes("update"));
    assert.deepEqual(s.puts, [{ roomId: "ROOM0002", body: { endpoint: "https://fcm.googleapis.com/fcm/send/e1", keys: { p256dh: "P256DH", auth: "AUTH" }, replaces: "https://fcm.googleapis.com/fcm/send/gone" } }]);
    assert.equal(s.endpoint(), "https://fcm.googleapis.com/fcm/send/e1");
  });

  test("two rooms enrolled and a renewed endpoint: the next room open's one PUT names the old endpoint, which the server rewrites in both", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    assert.equal(s.puts[1]!.body.replaces, undefined, "the same endpoint replaces nothing");
    // The push service hands the browser a new endpoint while no page runs.
    s.browser.sub = new FakeSub(s.browser, "https://fcm.googleapis.com/fcm/send/renewed", base64UrlToBytes(KEY_A));
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.puts[2], { roomId: "ROOM0001", body: { endpoint: "https://fcm.googleapis.com/fcm/send/renewed", keys: { p256dh: "P256DH", auth: "AUTH" }, replaces: "https://fcm.googleapis.com/fcm/send/e1" } });
  });

  test("after the server's key changed, unsubscribes the old subscription before subscribing under the new key, and PUTs with replaces", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.alerts = { kind: "on", key: KEY_B };
    s.browser.log = [];
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.browser.log.filter((l) => l !== "update"), ["unsubscribe https://fcm.googleapis.com/fcm/send/e1", `subscribe ${KEY_B.slice(0, 4)}`]);
    assert.deepEqual(s.puts[1]!.body, { endpoint: "https://fcm.googleapis.com/fcm/send/e2", keys: { p256dh: "P256DH", auth: "AUTH" }, replaces: "https://fcm.googleapis.com/fcm/send/e1" });
    assert.equal(s.state.on, true);
  });

  test("a renewal under a new key the browser refuses without a tap turns the switch off with the server change's words", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.alerts = { kind: "on", key: KEY_B };
    s.browser.subscribeError = Object.assign(new Error("gesture"), { name: "NotAllowedError" });
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "stopped", failure: "keyChanged" });
    assert.equal(s.state.on, false);
    assert.equal(s.records().wantsOn(), false, "a tap off of the device's own tells every tab, so none waits on the tap on");
  });

  test("a missing subscription the browser will not renew turns the switch off with the plain failure", async () => {
    const s = setup({ on: true });
    s.browser.registered = true;
    s.browser.subscribeError = new Error("refused");
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "stopped", failure: "failed" });
    assert.equal(s.state.on, false);
  });

  test("a browser that does not say a subscription's key keeps it", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.browser.saysKey = false;
    s.state.alerts = { kind: "on", key: KEY_B };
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
    s.state.alerts = { kind: "unknown" };
    await s.alerts.sync("ROOM0001");
    assert.ok(s.browser.sub && s.browser.registered, "a failed read is never off");
    s.state.alerts = { kind: "off" };
    await s.alerts.sync("ROOM0001");
    assert.equal(s.browser.sub, null);
    assert.equal(s.browser.registered, false);
  });

  test("a PUT that fails at a room open is tried again at the next", async () => {
    const s = setup({ on: true });
    s.browser.registered = true;
    s.failing.set("put ROOM0001", "network");
    await s.alerts.sync("ROOM0001");
    s.failing.delete("put ROOM0001");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0001"]);
    assert.equal(s.puts.length, 1);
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
  test("a device that never enrolled sends no request and keeps nothing to clean up", async () => {
    const s = setup();
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.cleanup(), []);
  });

  test("a device that may hold a row sends the DELETE while the switch reads off: a PUT sent, a stored endpoint, or a subscription", async () => {
    // The PUT went but its answer was lost, so the turning on undid itself.
    const sent = setup();
    sent.failing.set("put ROOM0001", "network");
    await sent.alerts.turnOn("ROOM0001", "player");
    assert.equal(sent.state.on, false);
    await sent.alerts.forget("ROOM0001");
    assert.deepEqual(sent.calls, ["put ROOM0001", "delete ROOM0001"]);
    // Another tab enrolled, and the browser has since dropped the subscription.
    const stored = setup();
    await stored.alerts.turnOn("ROOM0001", "player");
    stored.browser.sub = null;
    stored.state.on = false;
    await stored.tab().alerts.forget("ROOM0001");
    assert.deepEqual(stored.calls, ["put ROOM0001", "delete ROOM0001"]);
    // Another tab enrolled on a device whose storage did not keep the endpoint.
    const held = setup();
    await held.alerts.turnOn("ROOM0001", "player");
    for (const key of [...held.stored.keys()]) if (key.startsWith(ENDPOINT_PREFIX)) held.stored.delete(key);
    held.state.on = false;
    await held.tab().alerts.forget("ROOM0001");
    assert.deepEqual(held.calls, ["put ROOM0001", "delete ROOM0001"]);
  });

  test("drop the room's row while alerts are on", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.forget("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001"]);
    assert.equal(s.state.on, true, "the switch is the device's, for its other rooms");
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
    assert.deepEqual(s.browser.log.filter((l) => l.startsWith("subscribe")), []);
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
    let release!: () => void;
    s.state.holdPut = new Promise((resolve) => (release = resolve));
    const synced = b.alerts.sync("ROOM0003");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const off = b.alerts.turnOff("ROOM0002", "player");
    assert.equal(s.state.on, false, "the tap reads off at once");
    // The first tab's tap, after the second's, turns alerts on again.
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    release();
    await synced;
    assert.deepEqual(await off, { kind: "superseded" });
    assert.ok(s.browser.sub, "the newer choice keeps its subscription");
    assert.equal(s.state.on, true);
    await s.alerts.sync("ROOM0001");
    assert.ok(!s.calls.includes("delete ROOM0002"), "nor does a later room open delete the room the tap was made in");
  });
});

describe("renewal names every endpoint the rows may hold (TURNALERTB-SOL-03)", () => {
  /** The worker's pushsubscriptionchange: a new endpoint under the same key, and this session's rows moved to it by PUT /api/turn-alerts, which the page never hears of. */
  const workerRenews = (s: ReturnType<typeof setup>, endpoint: string) => {
    const old = s.browser.sub!;
    s.browser.sub = new FakeSub(s.browser, endpoint, old.made);
    for (const [room, e] of s.rows) if (e === old.endpoint) s.rows.set(room, endpoint);
  };

  test("the worker's renewal, then a key change: one room open moves both enrolled rooms to the new subscription", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    workerRenews(s, "https://fcm.googleapis.com/fcm/send/worker");
    assert.equal(s.endpoint(), "https://fcm.googleapis.com/fcm/send/e1", "the page still stores the endpoint before the worker's");
    s.state.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now }, "both rooms alert under the new key");
    assert.equal(s.puts.find((p) => p.roomId === "ROOM0001" && p.body.endpoint === now)!.body.replaces, "https://fcm.googleapis.com/fcm/send/worker", "the room's PUT names the endpoint just dropped");
    assert.deepEqual(s.renewals.map((r) => r.replaces), ["https://fcm.googleapis.com/fcm/send/e1"], "and a renewal the one stored before");
    assert.equal(s.endpoint(), now);
    assert.deepEqual(s.dropped(), []);
  });

  test("a PUT that fails after the key change keeps the dropped endpoint, and the next room open moves both rooms", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    workerRenews(s, "https://fcm.googleapis.com/fcm/send/worker");
    s.state.alerts = { kind: "on", key: KEY_B };
    s.failing.set("put ROOM0001", "network");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.dropped(), ["https://fcm.googleapis.com/fcm/send/worker"]);
    s.failing.delete("put ROOM0001");
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
  });

  test("a renewal that fails leaves the stored endpoint, so the next room open names it again", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    workerRenews(s, "https://fcm.googleapis.com/fcm/send/worker");
    // ROOM0003's row still holds the endpoint the page stored, as a room whose rows the worker's renewal missed would.
    s.rows.set("ROOM0003", "https://fcm.googleapis.com/fcm/send/e1");
    s.state.alerts = { kind: "on", key: KEY_B };
    s.failing.set("renew", "network");
    await s.alerts.sync("ROOM0001");
    assert.equal(s.endpoint(), "https://fcm.googleapis.com/fcm/send/e1");
    s.failing.delete("renew");
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now, ROOM0003: now });
  });

  test("after a key change one room open stores every room's row, each other listed room by a PUT of its own, once (D-261128-414)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.state.alerts = { kind: "on", key: KEY_B };
    s.calls.length = 0;
    await s.alerts.sync("ROOM0001");
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, ["put ROOM0001", "put ROOM0002", "put ROOM0001"]);
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
  });

  test("with nothing renewed, a room open sends one PUT and no renewal", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.renewals, []);
    assert.equal(s.puts.at(-1)!.body.replaces, "https://fcm.googleapis.com/fcm/send/e1");
  });
});

describe("every room this device enrolled alerts again after the switch goes off and on (LP65-ROWS-2)", () => {
  const listed = (s: ReturnType<typeof setup>) => s.listed();

  test("off and on by the player's tap: the new subscription is stored in every room, not only the one tapped in", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.sync("ROOM0003");
    assert.deepEqual(listed(s), ["ROOM0001", "ROOM0002", "ROOM0003"]);
    await s.alerts.turnOff("ROOM0001", "player");
    await s.alerts.turnOn("ROOM0001", "player");
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, "https://fcm.googleapis.com/fcm/send/e1");
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now, ROOM0003: now });
  });

  test("off and on by the server: the next room open stores the new subscription in every room", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.state.alerts = { kind: "off" };
    await s.alerts.sync("ROOM0001");
    assert.equal(s.browser.sub, null);
    s.state.alerts = { kind: "on", key: KEY_A };
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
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
    assert.deepEqual(listed(s).sort(), ["ROOM0001", "ROOM0003"]);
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
});

describe("every page drops the worker once the server sends no alerts (LP65-OFF-3)", () => {
  test("a browser with the worker, on Home or a DM's page, drops its subscription and the worker while the server sends none", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.alerts = { kind: "off" };
    await s.alerts.dropIfOff();
    assert.equal(s.browser.sub, null);
    assert.equal(s.browser.registered, false);
    assert.deepEqual(s.browser.log.slice(-2), ["unsubscribe https://fcm.googleapis.com/fcm/send/e1", "unregister"]);
  });

  test("a server that sends alerts, or a read that fails, keeps both", async () => {
    for (const alerts of [{ kind: "on", key: KEY_A }, { kind: "unknown" }] as const) {
      const s = setup();
      await s.alerts.turnOn("ROOM0001", "player");
      s.state.alerts = alerts;
      await s.alerts.dropIfOff();
      assert.ok(s.browser.sub, alerts.kind);
      assert.equal(s.browser.registered, true, alerts.kind);
    }
  });

  test("a browser without the worker reads no config", async () => {
    const s = setup({ alerts: { kind: "off" } });
    await s.alerts.dropIfOff();
    assert.equal(s.state.configReads, 0);
    assert.deepEqual(s.browser.log, []);
  });
});

describe("the races review round 3 and the model found (D-261128-390)", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const held = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };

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
    assert.equal(s.state.on, false);
  });

  test("Leave room while turning on again stores that room: its late PUT never puts it back on the list, and a room left before its turn gets no PUT (TURNALERTB-SOL-04)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    await s.alerts.sync("ROOM0003");
    await s.alerts.turnOff("ROOM0001", "player");
    const late = held();
    s.state.holdPutIn.set("ROOM0002", late.promise);
    s.calls.length = 0;
    const on = s.alerts.turnOn("ROOM0001", "player");
    await tick();
    assert.equal(s.calls.at(-1), "put ROOM0002", "its PUT is out");
    const b = s.tab();
    const left = b.alerts.forget("ROOM0002");
    const leftToo = b.alerts.forget("ROOM0003");
    late.release();
    await Promise.all([on, left, leftToo]);
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    assert.equal(s.rows.has("ROOM0002"), false);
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
    assert.notEqual(now, "https://fcm.googleapis.com/fcm/send/e1");
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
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
    assert.equal(s.state.on, true);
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
});

describe("storage that refuses writes or straddles another tab's write (D-261128-400)", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const held = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };

  test("a turning off whose writes storage refuses still drops the subscription and the row, and a room open after it stores nothing", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.writes.fail = true;
    assert.deepEqual(await s.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    assert.equal(s.rows.has("ROOM0001"), false);
    s.calls.length = 0;
    await s.alerts.sync("ROOM0002");
    assert.equal(s.browser.sub, null);
    assert.deepEqual(s.calls.filter((c) => c.startsWith("put")), []);
  });

  test("two tabs that number their taps alike at the same moment: neither outranks the other, so the off decides, and switch, subscription and taps agree", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    // Both tabs last read the first tap, so both number theirs alike at the same moment.
    const aView = s.staleKeep();
    const bView = s.staleKeep();
    const moment = () => 1_000;
    const a = s.tab(aView, moment);
    const b = s.tab(bView, moment);
    const on = a.alerts.turnOn("ROOM0001", "player");
    const off = b.alerts.turnOff("ROOM0001", "player");
    const [newOn, newOff] = [s.taps().find((t) => t.value && t.at === 1_000)!, s.taps().find((t) => !t.value)!];
    assert.deepEqual([newOn.seq, newOn.at], [newOff.seq, newOff.at]);
    // Their work, under the lock, reads storage as it is.
    aView.look();
    bView.look();
    assert.deepEqual(await Promise.all([on, off]), [{ kind: "superseded" }, { kind: "off" }]);
    assert.equal(s.records().wantsOn(), false);
    assert.equal(s.browser.sub, null);
    assert.equal(s.state.on, false);
  });

  test("a tap from a tab that read storage long before another tab's taps neither outranks nor is outranked by the off made since, so the off decides until one more tap", async () => {
    const s = setup({ locks: true });
    const view = s.staleKeep();
    const a = s.tab(view);
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.turnOff("ROOM0001", "player");
    const on = a.alerts.turnOn("ROOM0001", "player");
    assert.equal(s.taps().find((t) => t.value && t.seq === 1 && t.at > 1) !== undefined, true, "numbered from what it last read, timed now");
    view.look();
    assert.deepEqual(await on, { kind: "superseded" });
    assert.equal(s.browser.sub, null);
    assert.equal(s.records().wantsOn(), false);
    // Now it has read every tap, so its next one outranks them all.
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.ok(s.browser.sub);
    await s.alerts.sync("ROOM0002");
    assert.ok(s.browser.sub, "the first tab's own older turning off does not outrank it");
  });

  test("a room opened in one tab while another tab leaves a room cannot list the left room again", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    // This tab last read storage before the Leave below.
    const c = s.tab(s.staleKeep());
    const left = s.alerts.forget("ROOM0002");
    const opened = c.alerts.sync("ROOM0003");
    await Promise.all([left, opened]);
    assert.equal(s.rows.has("ROOM0002"), false, "Leave's DELETE went");
    assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0003"]);
  });

  test("a tab closed during its turning on leaves no subscription for a room open in another tab to keep (TA-B-OPUS-09)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const never = held();
    s.state.holdPutIn.set("ROOM0001", never.promise);
    void a.alerts.turnOn("ROOM0001", "player");
    await tick();
    assert.ok(s.browser.sub, "its subscription is made, its PUT out");
    s.closeTab(a.id);
    await s.tab().alerts.sync("ROOM0002");
    assert.equal(s.browser.sub, null);
    assert.deepEqual(s.taps().map((t) => t.value), [false], "the tap is ended");
  });

  test("a tab still waiting on its permission prompt holds its tap, so a room open elsewhere leaves it be", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const on = a.alerts.turnOn("ROOM0001", "player");
    await s.tab().alerts.sync("ROOM0002");
    assert.ok(s.taps().some((t) => t.value));
    prompt.release();
    assert.deepEqual(await on, { kind: "on" });
    assert.ok(s.browser.sub);
  });

  test("a turning on that ends after a room open waited for it stores that room too, though its endpoint was stored already (TURNALERTB-SOL-08)", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    const b = s.tab();
    const put = held();
    s.state.holdPutIn.set("ROOM0001", put.promise);
    const older = a.alerts.turnOn("ROOM0001", "player");
    await tick();
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const newer = b.alerts.turnOn("ROOM0001", "player");
    put.release();
    assert.deepEqual(await older, { kind: "superseded" }, "a holds the subscription, its turning on yields");
    await a.alerts.sync("ROOM0002");
    prompt.release();
    assert.deepEqual(await newer, { kind: "on" });
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
  });
});

describe("records every tab reads alike, whatever order their writes land in (D-261128-410)", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const held = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };

  test("the same records say the same in any order, a cycle of a pairwise order included, and pruning what they outrank changes nothing (TA-B-OPUS-12)", () => {
    const x = { seq: 1, at: 3, yes: true };
    const y = { seq: 2, at: 1, yes: false };
    const z = { seq: 3, at: 2, yes: true };
    for (const order of [
      [x, y, z],
      [x, z, y],
      [y, x, z],
      [y, z, x],
      [z, x, y],
      [z, y, x],
    ]) {
      assert.equal(decides(order), true, "z dominates the one off");
      const gone = outranked(order);
      assert.equal(decides(order.filter((r) => !gone.includes(r))), true);
    }
    // An off dominated only by an on stays, so were that on ended the off would decide again.
    const off = { seq: 1, at: 1, yes: false };
    const on = { seq: 2, at: 2, yes: true };
    assert.deepEqual(outranked([off, on]), []);
    assert.deepEqual(outranked([on, { seq: 3, at: 3, yes: false }]), [on]);
    assert.equal(decides([{ seq: 5, at: 9, yes: true }, { seq: 6, at: 9, yes: false }]), false, "made at the same moment: neither dominates, so the off decides");
    assert.equal(decides([]), null);
  });

  test("an older tap on whose write reaches storage after a newer tap off in another tab does not undo the off (TURNALERTB-SOL-01)", async () => {
    const s = setup({ locks: true });
    const late = s.lateKeep();
    const b = s.tab(late);
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const older = b.alerts.turnOn("ROOM0001", "player");
    // This tab never saw that tap: alerts go on and off again here.
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.deepEqual(await s.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    // The older tap's write lands now, after the off.
    late.publish();
    late.look();
    prompt.release();
    assert.deepEqual(await older, { kind: "superseded" });
    assert.equal(s.records().wantsOn(), false);
    assert.equal(s.browser.sub, null);
    assert.equal(s.state.on, false);
    assert.equal(s.rows.has("ROOM0001"), false);
  });

  test("an Open whose write reaches storage after a Forget of that room in another tab does not list it again (TURNALERTB-SEC-01)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const late = s.lateKeep();
    const b = s.tab(late);
    const read = held();
    s.state.holdConfig = read.promise;
    const opened = b.alerts.sync("ROOM0002");
    await tick();
    // This tab never saw that Open, and the person forgets the room here after opening it there.
    const left = s.alerts.forget("ROOM0002");
    late.publish();
    late.look();
    read.release();
    await Promise.all([opened, left]);
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.ok(!s.calls.includes("put ROOM0002"));
  });

  /** A pending tap on numbered high, and a tap off made after it in a tab that had seen nothing, numbered 1 (TURNALERTB-SOL-01, sec's order). */
  const pendingOnAndStaleOff = async (offAt: number) => {
    const s = setup({ locks: true });
    let moment = 0;
    let offMoment = 0;
    const bView = s.staleKeep();
    const a = s.tab(s.keep, () => moment);
    const b = s.tab(bView, () => offMoment);
    for (let i = 0; i < 3; i++) {
      moment += 10;
      await a.alerts.turnOn("ROOM0001", "player");
      moment += 10;
      await a.alerts.turnOff("ROOM0001", "player");
    }
    moment = 1_000;
    offMoment = offAt;
    const prompt = held();
    s.browser.holdPermission = prompt.promise;
    const on = a.alerts.turnOn("ROOM0001", "player");
    const off = b.alerts.turnOff("ROOM0001", "player");
    const pending = s.taps().find((t) => t.value && t.at === 1_000)!;
    const stale = s.taps().find((t) => !t.value && t.seq === 1)!;
    assert.ok(pending.seq > stale.seq);
    assert.equal(stale.at, offAt);
    assert.deepEqual(await off, { kind: "off" });
    bView.look();
    prompt.release();
    return { s, a, b, bView, on: await on };
  };

  test("a tap off made at the same moment as a pending tap on numbered higher: neither outranks the other, so the off decides in every tab", async () => {
    const { s, on } = await pendingOnAndStaleOff(1_000);
    assert.deepEqual(on, { kind: "superseded" });
    assert.equal(s.records().wantsOn(), false);
    assert.equal(s.browser.sub, null);
    assert.equal(s.state.on, false);
    assert.equal(s.rows.has("ROOM0001"), false);
  });

  test("the same with the clock stepped back for the tap off: the pending on is newer on both counts, so it decides, every tab, the switch and the subscription agree, and one more tap off decides off", async () => {
    const { s, b, bView, on } = await pendingOnAndStaleOff(900);
    assert.deepEqual(on, { kind: "on" });
    assert.equal(s.records().wantsOn(), true);
    assert.ok(s.browser.sub);
    assert.equal(s.state.on, true);
    bView.look();
    assert.deepEqual(await b.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    assert.equal(s.records().wantsOn(), false);
    assert.equal(s.browser.sub, null);
  });

  test("a clock stepped back between taps in one tab: each tap still outranks every record its tab had seen", async () => {
    const s = setup();
    let moment = 5_000;
    const a = s.tab(s.keep, () => moment);
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    moment = 1_000;
    assert.deepEqual(await a.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    moment = 500;
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.equal(s.records().wantsOn(), true);
    assert.ok(s.browser.sub);
  });

  test("a tap off that reaches a tab after that tab's work renewed the subscription is followed there: the subscription and the row go", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const late = s.lateKeep();
    const a = s.tab(late);
    assert.deepEqual(await a.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    // This tab has not yet seen that tap, so its room open renews the subscription it finds gone.
    s.state.on = true;
    await s.alerts.sync("ROOM0001");
    assert.ok(s.browser.sub);
    // The tap off lands, and this tab hears of it.
    late.publish();
    assert.deepEqual(await s.alerts.reconcile(), { kind: "synced" });
    assert.equal(s.browser.sub, null);
    assert.equal(s.state.on, false);
    assert.equal(s.rows.has("ROOM0001"), false);
    assert.deepEqual(s.cleanup(), []);
  });

  test("following a change that leaves nothing to do writes nothing and sends no request, so the round of events ends", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.turnOff("ROOM0001", "player");
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.calls.length = 0;
    let writes = 0;
    const set = s.keep.set;
    s.keep.set = (key, value) => {
      writes++;
      return set(key, value);
    };
    assert.deepEqual(await s.alerts.reconcile(), { kind: "synced" });
    assert.deepEqual(await s.tab().alerts.reconcile(), { kind: "synced" });
    assert.equal(writes, 0);
    assert.deepEqual(s.calls, []);
    // A refused turning on rewrites its tap as off, outranking the older tap off, which its own work then prunes.
    s.browser.answer = "denied";
    s.browser.permit = "default";
    await s.alerts.turnOff("ROOM0001", "player");
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    assert.deepEqual(outranked(s.taps().map((t) => ({ seq: t.seq, at: t.at, yes: t.value }))), [], "nothing is left to prune");
  });

  test("DELETEs that fail in two tabs at once are both tried again, since no single list holds them", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    s.failing.set("delete ROOM0001", "network");
    s.failing.set("delete ROOM0002", "network");
    const a = s.tab(s.staleKeep());
    const b = s.tab(s.staleKeep());
    await Promise.all([a.alerts.forget("ROOM0001"), b.alerts.forget("ROOM0002")]);
    assert.deepEqual(s.cleanup(), ["ROOM0001", "ROOM0002"]);
    s.failing.clear();
    await s.alerts.sync("ROOM0003");
    assert.deepEqual(s.cleanup(), []);
    assert.equal(s.rows.has("ROOM0001") || s.rows.has("ROOM0002"), false);
  });

  test("a turning on that ended on keeps its tap's lock while its page is open, so another tab that reads the switch off leaves it be, and the page puts the switch back", async () => {
    const s = setup({ locks: true });
    const a = s.tab();
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    // Another tab's write of the switch, made before it saw the tap, lands last.
    s.state.on = false;
    await s.tab().alerts.sync("ROOM0002");
    assert.ok(s.browser.sub, "the tap is not ended");
    assert.equal(s.records().wantsOn(), true);
    await a.alerts.reconcile();
    assert.equal(s.state.on, true);
  });

  test("a DELETE that lands while this tab has not yet seen another tab's row record still outranks that record, so the room is PUT again once the switch reads on", async () => {
    const s = setup({ locks: true });
    const late = s.lateKeep();
    const a = s.tab(late);
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    // This tab has seen none of that: its switch reads off, so its room open drops the subscription and the row.
    s.state.on = false;
    await s.alerts.sync("ROOM0001");
    assert.equal(s.browser.sub, null);
    assert.equal(s.rows.has("ROOM0001"), false);
    // The other tab's records land, its row record among them, and this tab follows.
    late.publish();
    s.state.on = true;
    await s.alerts.reconcile();
    const renewed = s.browser.sub as FakeSub | null;
    assert.ok(renewed);
    assert.equal(s.rows.get("ROOM0001"), renewed.endpoint);
  });

  test("a renewal through an endpoint the worker had already left, named from records another tab has since outdated, moves no row record: each listed room is PUT (D-261128-414)", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const late = s.lateKeep();
    const b = s.tab(late);
    // The worker renews, moving the row to an endpoint no page stored, and another tab's turning off drops that subscription, its records still on their way here.
    const worker = "https://fcm.googleapis.com/fcm/send/worker";
    s.browser.sub = new FakeSub(s.browser, worker, s.browser.sub!.made);
    s.rows.set("ROOM0001", worker);
    assert.deepEqual(await b.alerts.turnOff("ROOMDM01", "dm"), { kind: "off" });
    assert.equal(s.browser.sub, null);
    // Here the stored endpoint still reads as the first one, which the turning on names.
    assert.deepEqual(await s.alerts.turnOn("ROOM0002", "player"), { kind: "on" });
    const now = (s.browser.sub as FakeSub | null)!.endpoint;
    assert.equal(s.puts.find((p) => p.roomId === "ROOM0002")!.body.replaces, "https://fcm.googleapis.com/fcm/send/e1");
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
  });

  test("a room whose row another tab deleted, its record still on its way, is PUT again after a key change, and that tab's record, landing after, does not outrank the PUT's", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    // Another tab's DELETE of the first room's row lands at the server, and its record is still on its way here.
    const seen = s.records();
    const seq = Math.max(...[...seen.taps(), ...seen.roomRecords(), ...seen.rowRecords(), ...seen.endpoints()].map((r) => r.seq)) + 1;
    const at = Math.max(...[...seen.taps(), ...seen.roomRecords(), ...seen.rowRecords(), ...seen.endpoints()].map((r) => r.at)) + 0.5;
    const late = s.lateKeep();
    late.set("raccoon.turnAlerts.row.ROOM0001.other", JSON.stringify({ seq, at, endpoint: null }));
    s.rows.delete("ROOM0001");
    // This tab goes on, its records numbering past that one, and the key changes.
    await s.alerts.sync("ROOM0003");
    s.state.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0002");
    late.publish();
    await s.alerts.sync("ROOM0002");
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now, ROOM0003: now });
  });

  test("an unsubscribe in a tab that has not yet seen another tab's stored endpoint still outranks it, so a renewal never names that endpoint and the rooms are PUT", async () => {
    const s = setup({ locks: true });
    const late = s.lateKeep();
    const a = s.tab(late);
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    await a.alerts.sync("ROOM0002");
    // The worker renews, moving the rows to an endpoint no page stored.
    const worker = "https://fcm.googleapis.com/fcm/send/worker";
    s.browser.sub = new FakeSub(s.browser, worker, s.browser.sub!.made);
    for (const room of s.rows.keys()) s.rows.set(room, worker);
    // This tab has seen none of it, and its switch reads off, so its room open drops the subscription.
    s.state.on = false;
    await s.alerts.sync("ROOM0003");
    assert.equal(s.browser.sub, null);
    late.publish();
    s.state.on = true;
    await s.alerts.reconcile();
    const renewed = s.browser.sub as FakeSub | null;
    assert.ok(renewed);
    assert.deepEqual(s.renewals, [], "no renewal names the endpoint the records no longer agree on");
    // The room opened here while its switch read off is listed too (TURNALERTB-SOL-10).
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: renewed.endpoint, ROOM0002: renewed.endpoint, ROOM0003: renewed.endpoint });
  });

  test("a DELETE answered in a tab whose clock reads earlier does not lose to an older PUT's record: the row reads unknown, and the room is PUT again (D-261128-415)", async () => {
    const s = setup({ locks: true });
    const late = s.lateKeep();
    let moment = 10_000;
    const a = s.tab(late, () => ++moment);
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    // This tab, its clock behind, has seen none of that, and the person forgets the room here after turning alerts on there.
    await s.alerts.forget("ROOM0001");
    assert.equal(s.rows.has("ROOM0001"), false);
    late.publish();
    // Of the Open and the Leave the clock makes the Open the newer, so the room stays listed (D-261128-410's known limit), but its row is not taken as there.
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    assert.equal(s.records().rows().get("ROOM0001"), undefined);
    await s.alerts.sync("ROOM0002");
    assert.equal(s.rows.get("ROOM0001"), s.browser.sub!.endpoint);
  });

  test("a tab follows another's taps, Opens and Leaves, and stored endpoint, which changes as a tab subscribes or unsubscribes, but not its row answers", () => {
    for (const key of ["raccoon.turnAlerts.tap.k3", "raccoon.turnAlerts.room.ROOM0001.k3", "raccoon.turnAlerts.endpoint.k3"]) assert.equal(wantKey(key), true, key);
    for (const key of ["raccoon.turnAlerts.row.ROOM0001.k3", "raccoon.turnAlerts.dropped.k3", "raccoon.turnAlerts.tap"]) assert.equal(wantKey(key), false, key);
  });

  test("a room open of a room this tab reads as listed still writes its Open, which outranks a Leave in another tab made before it and not yet seen here", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const late = s.lateKeep();
    const a = s.tab(late);
    await a.alerts.forget("ROOM0001");
    // This tab has not seen that Leave, and goes on: another room, then the first one again.
    await s.alerts.sync("ROOM0002");
    await s.alerts.sync("ROOM0001");
    late.publish();
    assert.deepEqual(s.listed(), ["ROOM0001", "ROOM0002"]);
  });

  test("a newer tap on refused in a tab whose page read off puts the switch off that an older turning on put on", async () => {
    const s = setup({ locks: true });
    const b = s.tab();
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    assert.equal(b.page.on, false, "this page read the switch before it went on");
    s.browser.answer = "denied";
    s.browser.permit = "default";
    assert.deepEqual(await b.alerts.turnOn("ROOM0001", "player"), { kind: "refused", failure: "blocked" });
    assert.equal(s.records().wantsOn(), false);
    assert.equal(s.state.on, false);
    assert.equal(s.browser.sub, null);
  });

  test("row records read as their one value where all agree, and as unknown where they do not, and outranked taps are pruned", async () => {
    const at = (endpoint: string | null, id: string) => [`raccoon.turnAlerts.row.ROOM0001.${id}`, JSON.stringify({ seq: 4, at: 9, endpoint })] as const;
    const read = (entries: (readonly [string, string])[]) => {
      const map = new Map(entries);
      return recordsIn({ get: (key) => map.get(key) ?? null, keys: (prefix) => [...map.keys()].filter((key) => key.startsWith(prefix)) }).rows().get("ROOM0001");
    };
    assert.equal(read([at(null, "a"), at(null, "b")]), null, "two tabs' DELETEs at one moment");
    assert.equal(read([at("https://e1", "a"), at("https://e1", "b")]), "https://e1");
    assert.equal(read([at("https://e1", "a"), at(null, "b")]), undefined);
    const s = setup();
    for (let i = 0; i < 3; i++) {
      await s.alerts.turnOn("ROOM0001", "player");
      await s.alerts.turnOff("ROOM0001", "player");
    }
    await s.alerts.sync("ROOM0002");
    assert.deepEqual(
      s.taps().map((t) => t.value),
      [false],
      "only the newest tap is kept",
    );
  });

  test("rooms left with no row keep the Leave that decides them up to 1,000, their row records up to 100, oldest first, and no more than 100 rooms are listed (TA-B-OPUS-13)", async () => {
    const s = setup();
    const room = (prefix: string, i: number) => `${prefix}${String(i).padStart(7, "0")}`;
    // Enrolled once, so each Forget sends its DELETE and keeps its answer.
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.forget("ROOM0001");
    for (let i = 0; i < 1_002; i++) await s.alerts.forget(room("F", i));
    const kept = new Set(s.records().roomRecords().map((r) => r.room));
    assert.equal(kept.size, 1_000);
    assert.ok(!kept.has("ROOM0001") && !kept.has(room("F", 0)) && !kept.has(room("F", 1)) && kept.has(room("F", 2)) && kept.has(room("F", 1_001)));
    assert.equal(s.records().roomRecords().length, 1_000, "one Leave each");
    const rowsKept = new Set(s.records().rowRecords().map((r) => r.room));
    assert.equal(rowsKept.size, 100);
    assert.ok(!rowsKept.has(room("F", 901)) && rowsKept.has(room("F", 902)) && rowsKept.has(room("F", 1_001)));
    for (let i = 0; i < 1_002; i++) await s.alerts.forget(room("G", i));
    assert.equal(new Set(s.records().roomRecords().map((r) => r.room)).size, 1_000);
    await s.alerts.turnOn(room("L", 0), "player");
    for (let i = 1; i < 102; i++) await s.alerts.sync(room("L", i));
    assert.equal(new Set(s.records().roomRecords().filter((r) => r.value).map((r) => r.room)).size, 100);
  });
});

describe("room opens, stamps, rooms left long ago, and requests still on the wire (D-261128-420 to 423)", () => {
  test("a player's room open while the switch is off lists the room, so turning on from a DM's page stores its row (TURNALERTB-SOL-10)", async () => {
    const s = setup();
    await s.alerts.sync("ROOM0001");
    assert.deepEqual(s.calls, [], "a device that never turned alerts on sends nothing");
    assert.deepEqual(s.listed(), ["ROOM0001"]);
    assert.deepEqual(await s.alerts.turnOn("ROOMDM01", "dm"), { kind: "on" });
    assert.equal(s.rows.get("ROOM0001"), s.browser.sub!.endpoint);
    assert.equal(s.rows.has("ROOMDM01"), false);
  });

  /** Alerts on, off and on in one tab at moments `at`, then off in a tab that has received none of it, at `offAt`, as sec's order has it. */
  const offBehind = async (at: readonly [number, number, number], offAt: number) => {
    const s = setup({ locks: true });
    let moment = 0;
    const bView = s.staleKeep();
    const a = s.tab(s.keep, () => moment);
    const b = s.tab(bView, () => moment);
    moment = at[0];
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    moment = at[1];
    assert.deepEqual(await a.alerts.turnOff("ROOM0001", "player"), { kind: "off" });
    moment = at[2];
    assert.deepEqual(await a.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    moment = offAt;
    await b.alerts.turnOff("ROOM0001", "player");
    bView.look();
    await a.alerts.reconcile();
    await b.alerts.reconcile();
    return s;
  };

  test("with a clock that moves on a millisecond between the person's actions, a later tap off from a tab that has received none of the earlier taps decides, though the work between them wrote many records in each millisecond (D-261128-420)", async () => {
    const s = await offBehind([1_000, 1_001, 1_002], 1_003);
    assert.equal(s.records().wantsOn(), false);
    assert.equal(s.browser.sub, null);
    assert.equal(s.state.on, false);
    assert.equal(s.rows.has("ROOM0001"), false);
  });

  test("with the clock standing still, a later tap off from a tab that has received none of the earlier taps loses to them, as taps neither tab saw the other make do, and every tab agrees on on (the limit D-261128-420 states)", async () => {
    const s = await offBehind([1_000, 1_000, 1_000], 1_000);
    assert.equal(s.records().wantsOn(), true);
    assert.ok(s.browser.sub);
    assert.equal(s.state.on, true);
    assert.equal(s.rows.get("ROOM0001"), s.browser.sub.endpoint);
  });

  test("a room whose row may be there keeps its records past 100 rooms left, so its DELETE is tried again once the server answers (TURNALERTB-SEC-04)", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.lostAnswers.add("ROOMLOST");
    await s.alerts.sync("ROOMLOST");
    assert.equal(s.rows.has("ROOMLOST"), true, "the PUT landed");
    assert.equal(s.records().rows().get("ROOMLOST"), undefined, "its answer was lost, so the row may be there");
    s.failing.set("delete ROOMLOST", "network");
    await s.alerts.forget("ROOMLOST");
    for (let i = 0; i < 101; i++) await s.alerts.forget(`F${String(i).padStart(7, "0")}`);
    s.failing.delete("delete ROOMLOST");
    await s.alerts.sync("ROOM0001");
    assert.equal(s.rows.has("ROOMLOST"), false, "the DELETE was tried again and landed");
    assert.equal(s.records().rows().get("ROOMLOST") ?? null, null);
  });

  test("a room left past 100 rooms keeps the Leave that decides it, so an Open made before the Leave that lands after it does not list the room again (TA-B-OPUS-13)", async () => {
    const s = setup();
    const late = s.lateKeep();
    const a = s.tab(late, () => 1);
    // A turning on the browser refuses, so its Open is written and nothing is sent.
    s.browser.answer = "denied";
    assert.deepEqual(await a.alerts.turnOn("ROOMOLD0", "player"), { kind: "refused", failure: "blocked" });
    // This tab has seen none of it, and its Leave, made after more records of its own, dominates the Open.
    await s.alerts.forget("X0000000");
    await s.alerts.forget("X0000001");
    await s.alerts.forget("ROOMOLD0");
    for (let i = 0; i < 100; i++) await s.alerts.forget(`F${String(i).padStart(7, "0")}`);
    const leave = s.records().roomRecords().find((r) => r.room === "ROOMOLD0")!;
    late.publish();
    const open = s.records().roomRecords().find((r) => r.room === "ROOMOLD0" && r.value)!;
    assert.ok(leave.seq > open.seq && leave.at > open.at, "the Leave dominates the Open");
    assert.ok(!s.listed().includes("ROOMOLD0"));
  });

  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const held = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };
  /** Another tab, whose writes stop once it closes, and whose requests still out reach the server with their answers lost, as a closed page does nothing more. */
  const closable = (s: ReturnType<typeof setup>) => {
    const life = { closed: false };
    const view: Keep = { get: s.keep.get, keys: s.keep.keys, set: (key, value) => life.closed || s.keep.set(key, value) };
    const lost = new Promise<never>(() => undefined);
    const answer = <T,>(p: Promise<T>): Promise<T> => (life.closed ? lost : p.then((v) => (life.closed ? lost : v), (err: unknown) => (life.closed ? lost : Promise.reject(err))));
    const server = {
      config: () => answer(s.server.config()),
      put: (roomId: string, body: TurnAlertSubscription) => answer(s.server.put(roomId, body)),
      remove: (roomId: string) => answer(s.server.remove(roomId)),
      renew: (body: TurnAlertSubscription & { replaces: string }) => answer(s.server.renew(body)),
    };
    const t = s.tab(view, undefined, server);
    return {
      ...t,
      close: () => {
        life.closed = true;
        s.closeTab(t.id);
      },
    };
  };
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 50 && !done(); i++) await tick();
    assert.ok(done());
  };
  const rowRecordsOf = (s: ReturnType<typeof setup>, room: string) => s.records().rowRecords().filter((r) => r.room === room);

  test("a closed tab's PUT that reaches the server after a Forget in another tab is deleted by the first DELETE answered a minute after its mark, those before it leaving the row unknown (TURNALERTB-SOL-09)", async () => {
    const s = setup({ locks: true });
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    const a = closable(s);
    const wire = held();
    s.state.holdPutIn.set("ROOM0002", wire.promise);
    void a.alerts.sync("ROOM0002");
    await until(() => s.calls.includes("put ROOM0002"));
    a.close();
    const deletes = () => s.calls.filter((c) => c === "delete ROOM0002").length;
    await s.alerts.forget("ROOM0002");
    assert.equal(deletes(), 1);
    assert.equal(s.records().rows().get("ROOM0002"), undefined, "the closed tab's PUT may still land");
    await s.alerts.sync("ROOM0001");
    assert.equal(deletes(), 2, "each room open deletes again");
    assert.equal(s.records().rows().get("ROOM0002"), undefined);
    wire.release();
    await tick();
    assert.equal(s.rows.has("ROOM0002"), true, "the PUT landed after both DELETEs");
    s.advance(61_000);
    await s.alerts.sync("ROOM0001");
    assert.equal(deletes(), 3);
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.deepEqual(
      rowRecordsOf(s, "ROOM0002").map((r) => r.value),
      [null],
      "the mark is gone, and the row reads as none",
    );
  });

  test("a closed tab's PUT under an old endpoint that reaches the server after another tab's PUT is replaced by the first PUT answered a minute after its mark", async () => {
    const s = setup({ locks: true });
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
    const a = closable(s);
    const wire = held();
    s.state.holdPutIn.set("ROOM0002", wire.promise);
    void a.alerts.sync("ROOM0002");
    await until(() => s.calls.includes("put ROOM0002"));
    const old = s.browser.sub!.endpoint;
    a.close();
    // The server's key changes, so the next room open subscribes again and PUTs every listed room under the new endpoint.
    s.state.alerts = { kind: "on", key: KEY_B };
    await s.alerts.sync("ROOM0001");
    const now = s.browser.sub!.endpoint;
    assert.notEqual(now, old);
    assert.equal(s.rows.get("ROOM0002"), now);
    assert.equal(s.records().rows().get("ROOM0002"), undefined, "the closed tab's PUT may still land");
    wire.release();
    await tick();
    assert.equal(s.rows.get("ROOM0002"), old, "the old PUT landed last");
    s.advance(61_000);
    await s.alerts.sync("ROOM0001");
    assert.equal(s.rows.get("ROOM0002"), now);
    assert.equal(s.records().rows().get("ROOM0002"), now);
  });
});

describe("what the model found next (D-261128-402)", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const held = () => {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    return { promise, release };
  };

  test("a second tap on that is refused ends with no subscription, though the first made one before yielding to it", async () => {
    const s = setup();
    const put = held();
    s.state.holdPutIn.set("ROOM0001", put.promise);
    const first = s.alerts.turnOn("ROOM0001", "player");
    await tick();
    s.browser.answer = "denied";
    const second = s.alerts.turnOn("ROOM0001", "player");
    put.release();
    assert.deepEqual(await first, { kind: "superseded" });
    assert.deepEqual(await second, { kind: "refused", failure: "blocked" });
    assert.equal(s.browser.sub, null);
    assert.equal(s.state.on, false);
  });

  test("a room open that renews the subscription after a key change moves the listed rooms' rows, its own room, opened while the switch was off, among them", async () => {
    const s = setup();
    // Opened while the switch was off, which lists the room (TURNALERTB-SOL-10), its room open waiting on its config read.
    const read = held();
    s.state.holdConfig = read.promise;
    const opened = s.tab().alerts.sync("ROOM0002");
    await tick();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.alerts = { kind: "on", key: KEY_B };
    read.release();
    await opened;
    assert.notEqual(s.browser.sub!.endpoint, "https://fcm.googleapis.com/fcm/send/e1");
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: s.browser.sub!.endpoint, ROOM0002: s.browser.sub!.endpoint });
  });

  test("the worker renewing while a turning on's PUT is out: the new subscription is stored once the PUT lands", async () => {
    const s = setup();
    const put = held();
    s.state.holdPutIn.set("ROOM0001", put.promise);
    const on = s.alerts.turnOn("ROOM0001", "player");
    await tick();
    // The worker's own move finds no row yet.
    s.browser.sub = new FakeSub(s.browser, "https://fcm.googleapis.com/fcm/send/worker", s.browser.sub!.made);
    put.release();
    assert.deepEqual(await on, { kind: "on" });
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: "https://fcm.googleapis.com/fcm/send/worker" });
  });

  test("the worker renewing under the old key while a key change drops it: the renewed one goes too, and alerts stay on under the new key", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    s.state.alerts = { kind: "on", key: KEY_B };
    const gone = held();
    s.browser.holdUnsubscribe = gone.promise;
    const opened = s.alerts.sync("ROOM0001");
    await tick();
    s.browser.sub = new FakeSub(s.browser, "https://fcm.googleapis.com/fcm/send/worker", s.browser.sub!.made);
    gone.release();
    assert.deepEqual(await opened, { kind: "synced" });
    assert.equal(bytesToBase64Url(s.browser.sub!.made), KEY_B);
    assert.equal(s.state.on, true);
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: s.browser.sub!.endpoint });
  });

  test("the worker renewing while a turning off unsubscribes: the renewed subscription goes too", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    const gone = held();
    s.browser.holdUnsubscribe = gone.promise;
    const off = s.alerts.turnOff("ROOM0001", "player");
    await tick();
    s.browser.sub = new FakeSub(s.browser, "https://fcm.googleapis.com/fcm/send/worker", s.browser.sub!.made);
    gone.release();
    assert.deepEqual(await off, { kind: "off" });
    assert.equal(s.browser.sub, null);
  });

  test("the worker's move landing between a room open's requests after a key change: every room's row ends under the new subscription", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.sync("ROOM0002");
    const before = s.browser.sub!.endpoint;
    const worker = "https://fcm.googleapis.com/fcm/send/worker";
    s.browser.sub = new FakeSub(s.browser, worker, s.browser.sub!.made);
    s.state.alerts = { kind: "on", key: KEY_B };
    // The worker's PUT, moving the rows from the endpoint before its own, lands just after the page's first request.
    let landed = false;
    const workerLands = () => {
      if (landed) return;
      landed = true;
      for (const [room, endpoint] of s.rows) if (endpoint === before) s.rows.set(room, worker);
    };
    const { put, renew } = s.server;
    s.server.put = async (roomId, body) => {
      await put(roomId, body);
      workerLands();
    };
    s.server.renew = async (body) => {
      await renew(body);
      workerLands();
    };
    assert.deepEqual(await s.alerts.sync("ROOM0001"), { kind: "synced" });
    assert.ok(landed);
    const now = s.browser.sub!.endpoint;
    assert.deepEqual(Object.fromEntries(s.rows), { ROOM0001: now, ROOM0002: now });
  });
});

describe("tabs take turns through the browser's lock (TURNALERTB-SOL-01)", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("a turn-off while another tab's room open waits at its registration lookup leaves no subscription and no row", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    let release!: () => void;
    s.browser.holdRegistration = new Promise((resolve) => (release = resolve));
    const synced = b.alerts.sync("ROOM0001");
    await tick();
    assert.equal(b.page.on, true, "the room open read the switch on before the turn-off");
    const off = s.alerts.turnOff("ROOM0001", "player");
    await tick();
    release();
    await Promise.all([synced, off]);
    assert.equal(s.browser.sub, null);
    assert.equal(s.rows.has("ROOM0001"), false);
    assert.equal(s.state.on, false);
  });

  test("room opens that wait for another tab each run once it lets go, so each room opened while on is stored", async () => {
    const s = setup({ locks: true });
    await s.alerts.turnOn("ROOM0001", "player");
    const b = s.tab();
    let release!: () => void;
    s.browser.holdRegistration = new Promise((resolve) => (release = resolve));
    const other = b.alerts.sync("ROOM0001");
    await tick();
    const older = s.alerts.sync("ROOM0002");
    const newer = s.alerts.sync("ROOM0003");
    release();
    assert.deepEqual(await Promise.all([older, newer, other]), [{ kind: "synced" }, { kind: "synced" }, { kind: "synced" }]);
    assert.deepEqual([...s.rows.keys()].sort(), ["ROOM0001", "ROOM0002", "ROOM0003"]);
  });
});

describe("Leave room and Forget take their turn with the room opens (TURNALERTB-SOL-02)", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("Leave room during a first turning on, the switch still off: the turning on stores no row for the room left", async () => {
    const s = setup();
    let release!: () => void;
    s.state.holdConfig = new Promise((resolve) => (release = resolve));
    const turning = s.alerts.turnOn("ROOM0001", "player");
    await tick();
    assert.equal(s.state.on, false, "off until its PUT lands");
    const left = s.alerts.forget("ROOM0001");
    release();
    assert.deepEqual(await turning, { kind: "on" });
    await left;
    assert.equal(s.rows.has("ROOM0001"), false);
    assert.ok(!s.calls.includes("put ROOM0001"), "its PUT is skipped");
    assert.equal(s.state.on, true, "the switch is the device's, for its other rooms");
  });

  test("a room open's PUT still on its way when the player leaves: the DELETE lands after it, and no row is left", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    let release!: () => void;
    s.state.holdPut = new Promise((resolve) => (release = resolve));
    const synced = s.alerts.sync("ROOM0002");
    await tick();
    assert.deepEqual(s.calls.at(-1), "put ROOM0002", "the PUT is out");
    const left = s.alerts.forget("ROOM0002");
    await tick();
    release();
    await Promise.all([synced, left]);
    assert.deepEqual(s.calls.slice(-2), ["put ROOM0002", "delete ROOM0002"]);
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.deepEqual(s.cleanup(), []);
  });

  test("a room open still before its PUT when the player leaves sends no PUT", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    let release!: () => void;
    s.state.holdConfig = new Promise((resolve) => (release = resolve));
    const synced = s.alerts.sync("ROOM0002");
    await tick();
    const left = s.alerts.forget("ROOM0002");
    release();
    await Promise.all([synced, left]);
    assert.ok(!s.calls.includes("put ROOM0002"), s.calls.join(", "));
    assert.equal(s.rows.has("ROOM0002"), false);
  });

  test("a turning on still before its PUT when the player leaves turns on without storing the room left", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    let release!: () => void;
    s.state.holdConfig = new Promise((resolve) => (release = resolve));
    const on = s.alerts.turnOn("ROOM0002", "player");
    await tick();
    const left = s.alerts.forget("ROOM0002");
    release();
    assert.deepEqual(await on, { kind: "on" });
    await left;
    assert.equal(s.rows.has("ROOM0002"), false);
    assert.ok(!s.calls.includes("put ROOM0002"));
  });

  test("opening the room again after leaving stores its row again", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    await s.alerts.forget("ROOM0001");
    assert.equal(s.rows.has("ROOM0001"), false);
    await s.alerts.sync("ROOM0001");
    assert.equal(s.rows.has("ROOM0001"), true);
  });

  test("a room open of another room that takes a leaving's place still deletes the room left", async () => {
    const s = setup();
    await s.alerts.turnOn("ROOM0001", "player");
    let release!: () => void;
    s.state.holdConfig = new Promise((resolve) => (release = resolve));
    const before = s.alerts.sync("ROOM0003");
    await tick();
    const left = s.alerts.forget("ROOM0001");
    const next = s.alerts.sync("ROOM0002");
    release();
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
    assert.equal(s.state.on, true);
    assert.ok(s.browser.sub);
  });

  test("off while turning on: the turning on yields to the newer tap, and the off cleans up after it", async () => {
    const s = setup();
    let release!: () => void;
    s.browser.holdSubscribe = new Promise((resolve) => (release = resolve));
    const on = s.alerts.turnOn("ROOM0001", "player");
    await new Promise((resolve) => setTimeout(resolve, 5));
    const off = s.alerts.turnOff("ROOM0001", "player");
    release();
    assert.deepEqual(await on, { kind: "superseded" });
    assert.deepEqual(await off, { kind: "off" });
    assert.equal(s.state.on, false);
    assert.equal(s.browser.sub, null);
    assert.deepEqual(s.calls, ["put ROOM0001", "delete ROOM0001"]);
  });

  test("a call that throws lets the next one run", async () => {
    const s = setup();
    s.state.configFails = true;
    await assert.rejects(s.alerts.sync("ROOM0001"));
    s.state.configFails = false;
    assert.deepEqual(await s.alerts.turnOn("ROOM0001", "player"), { kind: "on" });
  });
});

test("base64url round trips 65 bytes without padding", () => {
  const bytes = new Uint8Array(65).map((_, i) => (i * 37) & 255);
  const text = bytesToBase64Url(bytes);
  assert.match(text, /^[A-Za-z0-9_-]{87}$/);
  assert.deepEqual(base64UrlToBytes(text), bytes);
});
