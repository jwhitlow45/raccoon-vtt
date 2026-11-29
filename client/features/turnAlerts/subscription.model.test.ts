import assert from "node:assert/strict";
import { after, test } from "node:test";
import fc from "fast-check";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { bytesToBase64Url, createTurnAlerts, RouteError, type Keep, type PushPlatform, type PushRegistration, type PushSub, type Role, type TurnAlerts } from "./subscription.ts";

/*
 * A model of this browser's turn alerts across its tabs (TURNALERTB rounds
 * 3 and 4, the bug class of cross-tab and late-completion races, and of
 * storage taken to land and to lock): two or three tabs, each with its own
 * controller and page, share one storage, one lock, one push subscription
 * and one server. Random sequences of taps on and off, room opens as a
 * player and as the DM, Leave room, Home's Forget, the worker's renewal in
 * its two steps, one renewal at a time, and the server's key change run
 * with every await the fakes answer paused and resumed in any order
 * (fast-check's scheduler), the person acting while work is paused.
 *
 * Four kinds of run:
 * - plain: every request answers. Once all has settled, the result must
 *   follow from the order the person acted in: the subscription exists
 *   exactly when the newest tap was on, and the stored switch says the
 *   same; the saved rooms are those enrolled (a tap on as a player there,
 *   or a room open while the newest tap was on) and not left or forgotten
 *   since; while on, the rooms whose row holds the live subscription are
 *   exactly those (a row under a dropped endpoint alerts nobody, and dies at
 *   the push service's 410); the cleanup list is empty.
 * - stale: each tab reads storage as it last looked, looking again as its
 *   work takes the lock and now and then, while its writes land at once, so
 *   a read and the write after it straddle another tab's write. Two taps
 *   can then be numbered alike, and only agreement is asked for: the
 *   subscription, the stored switch and the stored tap agree, and while on
 *   the live rows are the saved rooms.
 * - failing storage: one tab whose storage refuses writes at random. Its
 *   own choices must still hold: the subscription follows the newest tap,
 *   and while on the live rows are the rooms enrolled.
 * - refusals: the prompt denied, the config read off or unknown, a room
 *   where this device is no longer a player, a 429. A newest tap off still
 *   means no subscription, and a subscription means the switch reads on.
 * In every run: no row for a room this device is the DM in, a device that
 * never turned alerts on sends the server no request, and every call ends.
 */

const PLAYER_ROOMS = ["ROOM0001", "ROOM0002", "ROOM0003"] as const;
const DM_ROOM = "ROOMDM01";
const GONE_ROOM = "ROOM0003";
const ROLE_OF = (room: string): Role => (room === DM_ROOM ? "dm" : "player");
const SWITCH_KEY = "raccoon.turnAlerts";
const TAP_KEY = "raccoon.turnAlerts.tap";
const ROOM_PREFIX = "raccoon.turnAlerts.room.";
/** The one list of rooms the controller kept before round 4, read so the model runs against that controller too. */
const LIST_KEY = "raccoon.turnAlerts.rooms";
const CLEANUP_KEY = "raccoon.turnAlerts.cleanup";
const KEYS = [bytesToBase64Url(new Uint8Array(65).fill(4)), bytesToBase64Url(new Uint8Array(65).fill(9))];

type Mode = "plain" | "stale" | "failing" | "refusals";
type Op =
  | { k: "open"; tab: number; room: string }
  | { k: "home"; tab: number }
  | { k: "tap"; tab: number }
  | { k: "leave"; tab: number }
  | { k: "forget"; tab: number; room: string }
  | { k: "renew" }
  | { k: "key" }
  | { k: "look"; tab: number }
  | { k: "run"; steps: number }
  | { k: "settle" };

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
    { weight: 1, arbitrary: fc.record({ k: fc.constant("look" as const), tab }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant("run" as const), steps: fc.integer({ min: 1, max: 12 }) }) },
    { weight: 2, arbitrary: fc.constant({ k: "settle" as const }) },
  );
};

/** TURN_ALERTS_MODEL_MODE runs one kind alone, for a look at one failure. */
const MODES: Mode[] = process.env.TURN_ALERTS_MODEL_MODE ? [process.env.TURN_ALERTS_MODEL_MODE as Mode] : ["plain", "stale", "failing", "refusals"];
const scenario = fc.constantFrom<Mode>(...MODES).chain((mode) =>
  (mode === "failing" ? fc.constant(1) : fc.integer({ min: 2, max: 3 })).chain((tabs) =>
    fc.record({
      mode: fc.constant(mode),
      tabs: fc.constant(tabs),
      ops: fc.array(op(tabs), { minLength: 8, maxLength: 50 }),
      // Answers drawn in turn: a coin per write or prompt, a die per config read or PUT.
      coins: fc.array(fc.boolean(), { minLength: 1, maxLength: 40 }),
      dice: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 40 }),
    }),
  ),
);

/** How often the generated runs reached what the model is for, checked once every run is done (TA-B-OPUS-08). */
const reached = { turnOffs: 0, liveRenewals: 0, liveKeyChanges: 0, actedDuringWork: 0, staleRuns: 0, failedWrites: 0, refusals: 0 };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Run = { mode: Mode; tabs: number; ops: readonly Op[]; coins: readonly boolean[]; dice: readonly number[] };

async function play(s: fc.Scheduler, run: Run): Promise<void> {
  const { mode, tabs, ops } = run;
  let coin = 0;
  const flip = () => run.coins[coin++ % run.coins.length]!;
  let die = 0;
  const roll = () => run.dice[die++ % run.dice.length]!;
  const later = <T>(effect: () => T): Promise<T> => s.schedule(Promise.resolve()).then(effect);
  let refused = 0;

  // ---- storage: one shared store, and each tab's view of it
  const shared = new Map<string, string>();
  const keepFor = (): Keep & { look(): void } => {
    let view = new Map(shared);
    const read = () => (mode === "stale" ? view : shared);
    return {
      get: (key) => read().get(key) ?? null,
      set(key, value) {
        if (mode === "failing" && flip()) {
          reached.failedWrites++;
          return false;
        }
        for (const map of [shared, view]) value === null ? map.delete(key) : map.set(key, value);
        return true;
      },
      keys: (prefix) => [...read().keys()].filter((key) => key.startsWith(prefix)),
      look: () => void (view = new Map(shared)),
    };
  };

  // ---- the browser: its one push subscription and the worker's registration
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
    requestPermission: () =>
      later(() => {
        if (mode !== "refusals" || !flip()) return "granted" as const;
        reached.refusals++;
        refused++;
        return "denied" as const;
      }),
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
    config: () =>
      later((): ServerAlerts => {
        const d = mode === "refusals" ? roll() : 5;
        if (d === 0 || d === 1) {
          refused++;
          return d === 0 ? { kind: "off" } : { kind: "unknown" };
        }
        return { kind: "on", key: KEYS[key]! };
      }),
    put: (roomId: string, body: TurnAlertSubscription) => {
      requests++;
      return later(() => {
        if (mode === "refusals" && (roomId === GONE_ROOM || roll() === 0)) {
          refused++;
          throw new RouteError(roomId === GONE_ROOM ? "gone" : "other");
        }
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

  // ---- one lock for every tab, granted in the order asked, as Web Locks grants an exclusive one, and each tap's own lock
  let held: Promise<unknown> = Promise.resolve();
  const keeps: (Keep & { look(): void })[] = [];
  const exclusiveFor =
    (tab: number) =>
    <T>(work: () => Promise<T>): Promise<T> => {
      const run = held.then(() => {
        // A tab's work reads storage as it is once the lock is its own.
        keeps[tab]!.look();
        return work();
      });
      held = run.catch(() => undefined);
      return run;
    };
  const tapHolders = new Set<string>();
  const tapLocks = {
    hold(id: string) {
      tapHolders.add(id);
      return () => void tapHolders.delete(id);
    },
    free: async (id: string) => !tapHolders.has(id),
  };

  let clock = 0;
  // ---- the tabs: each page keeps its own reading of the switch, which another tab's change reaches at once
  const pages: { on: boolean; saved: boolean; room: string | null; alerts: TurnAlerts }[] = [];
  for (let i = 0; i < tabs; i++) {
    const keep = keepFor();
    keeps.push(keep);
    const page = { on: false, saved: true, room: null as string | null, alerts: null as unknown as TurnAlerts };
    page.alerts = createTurnAlerts({
      platform,
      server,
      keep,
      exclusive: exclusiveFor(i),
      tapLocks,
      now: () => clock,
      setting: {
        get: () => page.on,
        set: (on) => {
          page.saved = keep.set(SWITCH_KEY, on ? "on" : null);
          page.on = on;
          if (page.saved) for (const p of pages) p.on = on;
        },
        // As features/device/settings.ts: storage that did not keep this page's last write gives the page's own.
        fresh: () => (page.saved ? (page.on = keep.get(SWITCH_KEY) === "on") : page.on),
      },
    });
    pages.push(page);
  }

  // ---- what the person did, in order, and what follows from it
  let wantOn = false;
  let tappedOn = false;
  const listed = new Set<string>();
  let renewing = false;
  const calls: Promise<unknown>[] = [];
  let open = 0;
  const call = (p: Promise<unknown>) => {
    open++;
    calls.push(p.catch(() => undefined).finally(() => open--));
  };
  const acted = () => {
    if (open > 0) reached.actedDuringWork++;
  };

  /** Answers every await until nothing is left waiting. */
  const settle = async () => {
    for (;;) {
      await s.waitAll();
      await flush();
      if (s.count() === 0) return;
    }
  };

  for (const o of ops) {
    // The person acts one step at a time, and the device's clock moves with them.
    clock++;
    if (o.k === "settle") {
      await settle();
      continue;
    }
    if (o.k === "run") {
      for (let i = 0; i < o.steps; i++) {
        // Work resumed by the last answer asks for its next one a few microtasks later.
        await flush();
        if (s.count() === 0) break;
        await s.waitOne();
      }
      continue;
    }
    if (o.k === "renew") {
      // The worker's pushsubscriptionchange: the endpoint changes now, and this session's rows move once its PUT lands.
      // A push service renews an endpoint seldom, so a renewal comes only once the last one's PUT has landed.
      if (browser.sub && !renewing) {
        reached.liveRenewals++;
        const old = browser.sub.endpoint;
        browser.sub = new Sub(browser.sub.made);
        const now = browser.sub.endpoint;
        renewing = true;
        call(later(() => move(old, now)).finally(() => (renewing = false)));
      }
      continue;
    }
    if (o.k === "key") {
      if (browser.sub) reached.liveKeyChanges++;
      key = 1 - key;
      continue;
    }
    if (o.k === "look") {
      keeps[o.tab]!.look();
      continue;
    }
    const page = pages[o.tab]!;
    if (o.k === "open") {
      acted();
      page.room = o.room;
      call(page.alerts.dropIfOff());
      if (ROLE_OF(o.room) === "player") {
        if (wantOn) listed.add(o.room);
        call(page.alerts.sync(o.room));
      }
    } else if (o.k === "home") {
      acted();
      page.room = null;
      call(page.alerts.dropIfOff());
    } else if (o.k === "tap") {
      if (page.room === null) continue;
      acted();
      const role = ROLE_OF(page.room);
      if (page.on) {
        reached.turnOffs++;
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
      acted();
      listed.delete(page.room);
      call(page.alerts.forget(page.room));
      page.room = null;
    } else {
      if (page.room !== null) continue;
      acted();
      listed.delete(o.room);
      call(page.alerts.forget(o.room));
    }
  }
  const settled = { all: false };
  void Promise.all(calls).then(() => (settled.all = true));
  await settle();
  assert.equal(settled.all, true, "every call ends once every await has been answered");
  if (mode === "stale") reached.staleRuns++;

  const saved = (): string[] => {
    const old = shared.get(LIST_KEY);
    if (old !== undefined) return JSON.parse(old) as string[];
    return [...shared.keys()].filter((k) => k.startsWith(ROOM_PREFIX)).map((k) => k.slice(ROOM_PREFIX.length));
  };
  const sorted = (rooms: Iterable<string>) => [...rooms].sort();
  const live = () => sorted([...rows].filter(([, endpoint]) => endpoint === browser.sub?.endpoint).map(([room]) => room));
  const switchOn = shared.get(SWITCH_KEY) === "on";

  if (mode === "plain") {
    assert.equal(browser.sub !== null, wantOn, "the subscription exists exactly when the newest tap was on");
    assert.equal(switchOn, wantOn, "the stored switch is the newest tap");
    assert.deepEqual(sorted(saved()), sorted(listed), "the saved rooms are the rooms enrolled and not left since");
    if (wantOn) assert.deepEqual(live(), sorted(listed), "while on, every listed room has a row under the live subscription, and no other room does");
    assert.deepEqual(JSON.parse(shared.get(CLEANUP_KEY) ?? "[]"), [], "with every request answered, nothing is left to clean up");
  } else if (mode === "stale") {
    const tap = JSON.parse(shared.get(TAP_KEY) ?? "null") as { on: boolean } | null;
    const tapOn = tap?.on ?? false;
    assert.equal(browser.sub !== null, tapOn, "the subscription agrees with the tap storage kept");
    assert.equal(switchOn, tapOn, "the stored switch agrees with the tap storage kept");
    if (tapOn) assert.deepEqual(live(), sorted(saved()), "while on, the live rows are the saved rooms");
    assert.deepEqual(JSON.parse(shared.get(CLEANUP_KEY) ?? "[]"), [], "with every request answered, nothing is left to clean up");
  } else if (mode === "failing") {
    assert.equal(browser.sub !== null, wantOn, "with storage refusing writes, the subscription still follows the newest tap");
    if (wantOn) assert.deepEqual(live(), sorted(listed), "with storage refusing writes, the live rows are still the rooms enrolled");
  } else {
    if (!wantOn) assert.equal(browser.sub, null, "a newest tap off leaves no subscription, whatever was refused");
    if (browser.sub !== null) assert.equal(switchOn, true, "a subscription means the switch reads on");
    if (refused === 0 && wantOn) assert.ok(browser.sub, "with nothing refused, the newest tap on holds a subscription");
  }
  assert.equal(rows.has(DM_ROOM), false, "no row for the DM's room");
  if (!tappedOn) assert.equal(requests, 0, "a device that never turned alerts on sends no request");
}

const RUNS = Number(process.env.TURN_ALERTS_MODEL_RUNS ?? 600);

test("two or three tabs of one browser, every await paused and resumed in any order, end where the person's order of actions says", async () => {
  await fc.assert(
    fc.asyncProperty(fc.scheduler(), scenario, (s, run) => play(s, run)),
    { numRuns: RUNS, ...(process.env.TURN_ALERTS_MODEL_SEED ? { seed: Number(process.env.TURN_ALERTS_MODEL_SEED), path: process.env.TURN_ALERTS_MODEL_PATH, endOnFailure: true } : {}) },
  );
  // A model whose runs never turn alerts off, renew a live subscription or act while work waits proves nothing (TA-B-OPUS-08).
  if (MODES.length === 4 && !process.env.TURN_ALERTS_MODEL_SEED) for (const [what, count] of Object.entries(reached)) assert.ok(count > 0, `the runs reached ${what} ${count} times`);
});

after(() => {
  if (process.env.TURN_ALERTS_MODEL_REACH === "1") console.log("model reach", JSON.stringify(reached));
});
