import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { bytesToBase64Url, createTurnAlerts, ROOM_PREFIX, type Keep, type PushPlatform, type PushRegistration, type PushSub, type Role, type TurnAlerts } from "./subscription.ts";

/*
 * A model of this browser's turn alerts across its tabs (TURNALERTB round 3,
 * the bug class of cross-tab and late-completion races): two or three tabs,
 * each with its own controller and page, share one storage, one lock, one
 * push subscription and one server. Random sequences of taps on and off,
 * room opens as a player and as the DM, Leave room, Home's Forget, the
 * worker's renewal and the server's key change run with every await the
 * fakes answer paused and resumed in any order (fast-check's scheduler).
 *
 * Once everything has settled, the result must follow from the order the
 * person did things in, whatever order the work finished in:
 * - the subscription exists exactly when the newest tap was on, and the
 *   stored switch says the same;
 * - the saved room list is the rooms enrolled (a tap on as a player there,
 *   or a room open while the newest tap was on) and not left or forgotten
 *   since;
 * - while on, the rooms whose row holds the live subscription are exactly
 *   that list (a row under a dropped endpoint alerts nobody: the push
 *   service answers 410 and the server deletes it);
 * - no row for a room this device is the DM in;
 * - a device that never turned alerts on sends the server no request.
 */

const PLAYER_ROOMS = ["ROOM0001", "ROOM0002"] as const;
const DM_ROOM = "ROOMDM01";
const ROLE_OF = (room: string): Role => (room === DM_ROOM ? "dm" : "player");
const SWITCH_KEY = "raccoon.turnAlerts";
const KEYS = [bytesToBase64Url(new Uint8Array(65).fill(4)), bytesToBase64Url(new Uint8Array(65).fill(9))];

type Op =
  | { k: "open"; tab: number; room: string }
  | { k: "home"; tab: number }
  | { k: "tap"; tab: number }
  | { k: "leave"; tab: number }
  | { k: "forget"; tab: number; room: string }
  | { k: "renew" }
  | { k: "key" }
  | { k: "run"; steps: number };

const op = (tabs: number): fc.Arbitrary<Op> => {
  const tab = fc.integer({ min: 0, max: tabs - 1 });
  return fc.oneof(
    { weight: 3, arbitrary: fc.record({ k: fc.constant("open" as const), tab, room: fc.constantFrom(...PLAYER_ROOMS, DM_ROOM) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("home" as const), tab }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant("tap" as const), tab }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("leave" as const), tab }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("forget" as const), tab, room: fc.constantFrom(...PLAYER_ROOMS) }) },
    { weight: 1, arbitrary: fc.constant({ k: "renew" as const }) },
    { weight: 1, arbitrary: fc.constant({ k: "key" as const }) },
    { weight: 3, arbitrary: fc.record({ k: fc.constant("run" as const), steps: fc.integer({ min: 1, max: 6 }) }) },
  );
};

const scenario = fc.integer({ min: 2, max: 3 }).chain((tabs) => fc.tuple(fc.constant(tabs), fc.array(op(tabs), { maxLength: 40 })));

async function play(s: fc.Scheduler, tabs: number, ops: readonly Op[]): Promise<void> {
  const later = <T>(effect: () => T): Promise<T> => s.schedule(Promise.resolve()).then(effect);

  // ---- the browser: storage, its one push subscription and the worker's registration
  const storage = new Map<string, string>();
  const keep: Keep = {
    get: (key) => storage.get(key) ?? null,
    set: (key, value) => (value === null ? storage.delete(key) : storage.set(key, value), true),
    keys: (prefix) => [...storage.keys()].filter((key) => key.startsWith(prefix)),
  };
  let next = 1;
  const browser = { registered: false, sub: null as Sub | null };
  class Sub implements PushSub {
    readonly endpoint: string;
    readonly made: string;
    constructor(made: string) {
      this.endpoint = `https://fcm.googleapis.com/fcm/send/e${next++}`;
      this.made = made;
    }
    key() {
      return new Uint8Array(Buffer.from(this.made, "base64url"));
    }
    json(): TurnAlertSubscription {
      return { endpoint: this.endpoint, keys: { p256dh: "P256DH", auth: "AUTH" } };
    }
    unsubscribe() {
      return later(() => {
        if (browser.sub === this) browser.sub = null;
        return true;
      });
    }
  }
  const reg: PushRegistration = {
    subscription: () => later(() => browser.sub),
    subscribe: (key) =>
      later(() => {
        const text = bytesToBase64Url(key);
        // Chrome refuses a new key over a live subscription.
        if (browser.sub && browser.sub.made !== text) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" });
        browser.sub ??= new Sub(text);
        return browser.sub;
      }),
    update: () => later(() => undefined),
    unregister: () =>
      later(() => {
        browser.registered = false;
        return true;
      }),
  };
  const platform: PushPlatform = {
    permission: () => "granted",
    requestPermission: () => later(() => "granted" as const),
    registration: () => later(() => (browser.registered ? reg : null)),
    register: () =>
      later(() => {
        browser.registered = true;
        return reg;
      }),
  };

  // ---- the server: this device's session's rows, room by room
  let key = 0;
  const rows = new Map<string, string>();
  let requests = 0;
  const move = (from: string | undefined, to: string) => {
    for (const [room, endpoint] of rows) if (from !== undefined && endpoint === from) rows.set(room, to);
  };
  const server = {
    config: () => later((): ServerAlerts => ({ kind: "on", key: KEYS[key]! })),
    put: (roomId: string, body: TurnAlertSubscription) => {
      requests++;
      return later(() => {
        move(body.replaces, body.endpoint);
        rows.set(roomId, body.endpoint);
      });
    },
    remove: (roomId: string) => {
      requests++;
      return later(() => void rows.delete(roomId));
    },
    renew: (body: TurnAlertSubscription & { replaces: string }) => {
      requests++;
      return later(() => move(body.replaces, body.endpoint));
    },
  };

  // ---- one lock for every tab, granted in the order asked, as Web Locks grants an exclusive one
  let held: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const run = held.then(work);
    held = run.catch(() => undefined);
    return run;
  };

  // ---- the tabs: each page reads the switch as storage held it, and hears another tab's change at once
  const pages: { on: boolean; room: string | null; alerts: TurnAlerts }[] = [];
  for (let i = 0; i < tabs; i++) {
    const page = { on: false, room: null as string | null, alerts: null as unknown as TurnAlerts };
    page.alerts = createTurnAlerts({
      platform,
      server,
      keep,
      exclusive,
      setting: {
        get: () => page.on,
        set: (on) => {
          keep.set(SWITCH_KEY, on ? "on" : null);
          for (const p of pages) p.on = on;
        },
        fresh: () => (page.on = keep.get(SWITCH_KEY) === "on"),
      },
    });
    pages.push(page);
  }

  // ---- what the person did, in order, and what follows from it
  let wantOn = false;
  let tappedOn = false;
  const listed = new Set<string>();
  const calls: Promise<unknown>[] = [];
  const call = (p: Promise<unknown>) => void calls.push(p.catch(() => undefined));

  for (const o of ops) {
    if (o.k === "run") {
      for (let i = 0; i < o.steps && s.count() > 0; i++) await s.waitOne();
      continue;
    }
    if (o.k === "renew") {
      // The worker's pushsubscriptionchange: a new endpoint, and this session's rows moved to it.
      if (browser.sub) {
        const old = browser.sub.endpoint;
        browser.sub = new Sub(browser.sub.made);
        move(old, browser.sub.endpoint);
      }
      continue;
    }
    if (o.k === "key") {
      key = 1 - key;
      continue;
    }
    const page = pages[o.tab]!;
    if (o.k === "open") {
      page.room = o.room;
      call(page.alerts.dropIfOff());
      if (ROLE_OF(o.room) === "player") {
        if (wantOn) listed.add(o.room);
        call(page.alerts.sync(o.room));
      }
    } else if (o.k === "home") {
      page.room = null;
      call(page.alerts.dropIfOff());
    } else if (o.k === "tap") {
      if (page.room === null) continue;
      const role = ROLE_OF(page.room);
      if (page.on) {
        wantOn = false;
        call(page.alerts.turnOff(page.room, role));
      } else {
        wantOn = true;
        tappedOn = true;
        if (role === "player") listed.add(page.room);
        call(page.alerts.turnOn(page.room, role));
      }
    } else if (o.k === "leave") {
      if (page.room === null || ROLE_OF(page.room) !== "player") continue;
      listed.delete(page.room);
      call(page.alerts.forget(page.room));
      page.room = null;
    } else {
      if (page.room !== null) continue;
      listed.delete(o.room);
      call(page.alerts.forget(o.room));
    }
  }
  // Work resumed by one answer may ask for the next only a few microtasks later, so the scheduler is drained until a macrotask finds it empty.
  const settled = { all: false };
  void Promise.all(calls).then(() => (settled.all = true));
  for (;;) {
    await s.waitAll();
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (s.count() === 0) break;
  }
  assert.equal(settled.all, true, "every call settles once every await has been answered");

  assert.equal(browser.sub !== null, wantOn, "the subscription exists exactly when the newest tap was on");
  assert.equal(keep.get(SWITCH_KEY) === "on", wantOn, "the stored switch is the newest tap");
  const saved = keep.keys(ROOM_PREFIX).map((key) => key.slice(ROOM_PREFIX.length));
  assert.deepEqual([...saved].sort(), [...listed].sort(), "the saved room list is the rooms enrolled and not left since");
  if (wantOn) {
    const live = [...rows].filter(([, endpoint]) => endpoint === browser.sub!.endpoint).map(([room]) => room);
    assert.deepEqual(live.sort(), [...listed].sort(), "while on, the rows under the live subscription are the listed rooms");
  }
  assert.equal(rows.has(DM_ROOM), false, "no row for the DM's room");
  if (!tappedOn) assert.equal(requests, 0, "a device that never turned alerts on sends no request");
}

test("two or three tabs of one browser, every await paused and resumed in any order, end where the person's order of actions says", async () => {
  await fc.assert(
    fc.asyncProperty(fc.scheduler(), scenario, (s, [tabs, ops]) => play(s, tabs, ops)),
    { numRuns: Number(process.env.TURN_ALERTS_MODEL_RUNS ?? 500) },
  );
});
