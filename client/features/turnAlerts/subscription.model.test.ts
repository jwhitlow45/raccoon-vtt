import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import type { IntentStore, Order } from "./store.ts";
import { sharedStore } from "./storeTesting.ts";
import { bytesToBase64Url, createTurnAlerts, RouteError, type PushPlatform, type PushRegistration, type PushSub, type Role, type RouteFailure, type TurnAlerts } from "./subscription.ts";

/*
 * A model of this browser's turn alerts across its tabs (TURNALERTB round 7,
 * the bug class of an intent with no shared order across tabs and a server
 * that applied requests in the order they arrived): two or three tabs, each
 * with its own controller and page, share one IndexedDB store
 * (storeTesting.ts), one lock, one push subscription and one server. Random
 * sequences of room opens as a player and as the DM, Home, taps of the
 * switch, Leave room, Home's Forget, the worker's renewal and the server's
 * key change run with every await the fakes answer paused and resumed in
 * any order (fast-check's scheduler), the person acting while work is
 * paused. Each store transaction runs at a step of its own, in the order it
 * was begun. Each request reaches the server at a step of its own and its
 * answer comes back at a later one. A tab's wake reaches each other open tab
 * at a step of its own, and that tab follows it with `reconcile()`. The
 * switch's display is the page's own, mirrored in localStorage, which other
 * tabs follow through storage events in the order written, as
 * features/device/settings.ts does. `Date.now` reads the model's clock
 * during a run, a second on at each op and a millisecond at each read, so
 * the epochs the stores make (store.ts `newEpoch`) order as the model made
 * the stores. Each kind of run is its own property, with
 * TURN_ALERTS_MODEL_RUNS runs.
 *
 * The server keeps the real server's rules (server/push/store.ts): a row
 * with its order and gen, or a DELETE's tombstone, per room, and the
 * session's highest epoch. Orders and gens compare by epoch, then by seq. A
 * request under an epoch above the session's makes it the session's, and
 * one below it is refused with a 409 that names the session's epoch and
 * changes nothing, which the store moves above and sends once more. A gen
 * moves no epoch. A PUT below a tombstone stores nothing, a row's order
 * rises to the PUT's, and the row takes the PUT's endpoint only with a
 * newer gen. A DELETE above the row's order leaves a tombstone. The
 * worker's renewal moves rows and leaves their order and gen.
 *
 * Five kinds of run:
 * - plain: the person, the worker and the server's key, nothing more.
 * - closes: a tab closes, or reloads, at any time, and the tabs that send
 *   the run's nth PUTs and DELETEs close as each goes. A closed tab's store
 *   transactions not yet run never run and its answers never come, but
 *   what it sent still reaches the server, some of the person's ops later
 *   or only after the person's room open before the checks, so it can land
 *   after a request sent long after it. As the ops end the endpoint or the
 *   server's key may change, with such requests still on their way.
 * - refusals: the prompt denied, the config read off or unknown, a room
 *   where this device is no longer a player, a 429, a request that landed
 *   with its answer lost, a subscribe refused.
 * - eviction: the browser drops the store between two transactions, or as
 *   the ops end, a new store under a new epoch, with tabs closing as in the
 *   closes runs. Or, in a third of these runs, the only tab is a page whose
 *   IndexedDB is blocked, which keeps the store in its memory, and reloads.
 *   The clock may step back an hour before the new store is made, so its
 *   epoch is below the server's until a 409 mends it.
 * - mixed: a tab whose store is in its memory beside two tabs that share
 *   IndexedDB, so two stores take turns at the server, each moving above
 *   the other's epoch at its 409. Half these runs are on a browser without
 *   Web Locks, where each page has only its own queue and two tabs'
 *   requests cross at the server.
 *
 * The person's order of actions is kept by the model: each action's
 * transaction is begun in its handler, and the model notes when it commits,
 * so an action whose tab closed before it committed never happened, and one
 * that committed before the store was lost is lost with it. Once all has
 * settled, and after a close that left work under way, a lost store, a
 * change as the ops end or a refusals run, once the person has opened a
 * room in a tab still open with the server answering well:
 * - The subscription exists exactly when the person's newest tap was on,
 *   but where that tap on's tab closed before its turning on ended, which
 *   may end either way, in refusals runs, and where the store that held the
 *   tap was lost, which then ends off.
 * - Every open tab's switch shows whether the subscription exists.
 * - While on, the rooms whose row holds the live endpoint are exactly the
 *   listed rooms: opened as a player, or tapped on in as one, and not left
 *   since. A room listed only in a lost store may keep its live row or not.
 *   In refusals runs the room where this device is no longer a player is
 *   left out.
 * - No room the person left or forgot last has a live row, and no row
 *   holds the live endpoint while the switch is off.
 * - No row for the DM's room, a device that never turned alerts on sends
 *   the server no request, and every call of an open tab ends.
 * In mixed runs only what every store agrees on is asked for, as the two
 * stores' limit is that the last to send wins and each tab follows its own
 * store, so a memory tab can relist a room the other store left, or drop a
 * subscription the other made: with every store's newest tap off there is
 * no subscription, no room that no store lists has a live row, and the
 * last two checks above hold.
 * A second limit: epochs order stores by device-clock creation time, so a
 * clock step-back larger than the gap between two stores lets the older
 * store's late request win, and the room keeps the dead endpoint until its
 * next PUT. A run where the session's epoch moves back to a store lost
 * before the store it held was made skips the checks of the listed rooms'
 * rows, and keeps every other. A property of its own draws eviction runs
 * that start that way: a tap on whose first PUT goes out as its tab closes
 * and lands only at the end, then the clock steps back and the store goes.
 *
 * The deps also carry what the round 6 controller took (localStorage, the
 * switch's reads, a clock), and a request with no order applies in arrival
 * order, as the round 6 server did, so these runs can be pointed at it.
 */

const PLAYER_ROOMS = ["ROOM0001", "ROOM0002", "ROOM0003"] as const;
const DM_ROOM = "ROOMDM01";
/** In refusals runs, a room where this device holds no player's grant now. */
const GONE_ROOM = "ROOM0003";
const ROLE_OF = (room: string): Role => (room === DM_ROOM ? "dm" : "player");
/** The switch's display in localStorage (features/device/settings.ts). */
const SWITCH_KEY = "raccoon.turnAlerts";
/** The localStorage records of the round 6 controller that another tab followed with `reconcile()`. */
const ROUND_6_FOLLOWED = ["raccoon.turnAlerts.tap.", "raccoon.turnAlerts.room.", "raccoon.turnAlerts.endpoint."];
const KEYS = [bytesToBase64Url(new Uint8Array(65).fill(4)), bytesToBase64Url(new Uint8Array(65).fill(9))];
/** The model's clock as a run starts. `Date.now` reads it during a run, so the epochs the stores make (store.ts `newEpoch`) order as the model says. */
const MODEL_START = Date.UTC(2026, 10, 1);
/** How far the device's clock steps back before a store is made, as a clock set back by hand or by a time server. */
const CLOCK_BACK_MS = 3_600_000;

type Kind = "plain" | "closes" | "refusals" | "eviction" | "mixed";
type Op =
  | { k: "open"; tab: number; room: string }
  | { k: "home"; tab: number }
  | { k: "tap"; tab: number }
  | { k: "leave"; tab: number }
  | { k: "forget"; tab: number; room: string }
  | { k: "close"; tab: number }
  | { k: "reload"; tab: number; back: boolean }
  | { k: "renew" }
  | { k: "key" }
  | { k: "evict"; back: boolean }
  | { k: "run"; steps: number }
  | { k: "settle" };

const op = (kind: Kind, tabs: number, blocked: boolean): fc.Arbitrary<Op> => {
  // A tab is named by its place among the tabs open when the op runs.
  const tab = fc.integer({ min: 0, max: 2 });
  const closing = kind === "closes" || kind === "eviction";
  const choices: fc.WeightedArbitrary<Op>[] = [
    { weight: 3, arbitrary: fc.record({ k: fc.constant("open" as const), tab, room: fc.constantFrom(...PLAYER_ROOMS, DM_ROOM) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("home" as const), tab }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant("tap" as const), tab }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("leave" as const), tab }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("forget" as const), tab, room: fc.constantFrom(...PLAYER_ROOMS) }) },
    // An endpoint that changes while a closed tab's PUT is on its way is what a PUT's gen is for.
    { weight: closing ? 2 : 1, arbitrary: fc.constant({ k: "renew" as const }) },
    { weight: closing ? 2 : 1, arbitrary: fc.constant({ k: "key" as const }) },
    // A turning on takes some twenty steps, store transactions included, so a few runs of steps or a settle let the switch read on.
    { weight: 4, arbitrary: fc.record({ k: fc.constant("run" as const), steps: fc.integer({ min: 1, max: 40 }) }) },
    { weight: 4, arbitrary: fc.constant({ k: "settle" as const }) },
  ];
  if (closing && tabs > 1) choices.push({ weight: 1, arbitrary: fc.record({ k: fc.constant("close" as const), tab }) });
  // In eviction runs the clock may step back before the next store is made, so its epoch is below the server's.
  const back = kind === "eviction" ? fc.oneof({ weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }) : fc.constant(false);
  if (closing) choices.push({ weight: blocked ? 2 : 1, arbitrary: fc.record({ k: fc.constant("reload" as const), tab, back }) });
  if (kind === "eviction" && !blocked) choices.push({ weight: 2, arbitrary: fc.record({ k: fc.constant("evict" as const), back }) });
  return fc.oneof(...choices);
};

type AtEnd = "none" | "renew" | "key" | "lose" | "loseBack";
const scenario = (kind: Kind) => {
  const closing = kind === "closes" || kind === "eviction";
  return (kind === "eviction" ? fc.oneof({ weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }) : fc.constant(false)).chain((blocked) =>
    // A mixed run's memory tab sits beside two IndexedDB tabs, which can both meet the other store's epoch.
    (blocked ? fc.constant(1) : kind === "mixed" ? fc.constant(3) : fc.integer({ min: 2, max: 3 })).chain((tabs) =>
      fc.record({
        kind: fc.constant(kind),
        tabs: fc.constant(tabs),
        // Half the mixed runs are on a browser without Web Locks, where each page has only its own queue, so two tabs' requests cross at the server.
        locks: kind === "mixed" ? fc.boolean() : fc.constant(true),
        blocked: fc.constant(blocked),
        ops: fc.array(op(kind, tabs, blocked), { minLength: 8, maxLength: 60 }),
        // Answers drawn in turn: a coin per prompt, a die per config read or subscribe, and one per PUT or DELETE.
        coins: fc.array(fc.boolean(), { minLength: 1, maxLength: 40 }),
        dice: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 40 }),
        answers: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 20 }),
        // The tabs that send the run's nth PUTs and nth DELETEs close as they go, each request still on the wire (TURNALERTB-SOL-09).
        closeAtPuts: closing ? fc.uniqueArray(fc.integer({ min: 1, max: 10 }), { maxLength: 4 }) : fc.constant<number[]>([]),
        closeAtDeletes: closing ? fc.uniqueArray(fc.integer({ min: 1, max: 4 }), { maxLength: 2 }) : fc.constant<number[]>([]),
        // How many of the person's ops later each request of a closed tab lands, past the last op only after the person's room open before the checks.
        lateness: fc.array(fc.integer({ min: 0, max: 60 }), { minLength: 1, maxLength: 8 }),
        // What changes as the ops end, with a closed tab's requests still on their way: the endpoint, the server's key, or the store.
        atEnd: kind === "eviction" ? fc.constantFrom<AtEnd>("none", "renew", "key", "lose", "loseBack") : kind === "closes" ? fc.constantFrom<AtEnd>("none", "renew", "key") : fc.constant<AtEnd>("none"),
      }),
    ),
  );
};

/** How often the generated runs reached what the model is for, checked once every kind has run (TA-B-OPUS-08, 11, 12). */
const reached = {
  turnOffs: 0,
  wakesHeard: 0,
  liveRenewals: 0,
  liveKeyChanges: 0,
  actedDuringWork: 0,
  closes: 0,
  /** A tap on ended by another tab, its lock found free. */
  endedByFreeLock: 0,
  refusals: 0,
  /** A request that landed with its answer lost. */
  lostAnswers: 0,
  /** A request that reached the server after one sent after it. */
  landedAfterLater: 0,
  /** A closed tab's PUT that reached the server after a DELETE of its room sent after it (TURNALERTB-SOL-09). */
  closedPutsAfterDeletes: 0,
  putsBelowTombstones: 0,
  /** A PUT under an older endpoint that reached a row whose gen is newer, and left its endpoint. */
  staleGenPuts: 0,
  /** A request under a new epoch after the store was lost. */
  newEpochsAfterLoss: 0,
  /** A request refused for an epoch below the session's, which answers 409 with the server's epoch. */
  epochRefusals: 0,
  /** A 409 for a request sent before the first request under the newer epoch that refused it. */
  lateOlderEpochRefusals: 0,
  /** A resend after a 409 under an epoch another tab had already moved the store to, so no second new epoch. */
  resendsFoundMoved: 0,
  /** A resend accepted after the clock stepped back before a store was made. */
  clockBackMends: 0,
  /** A mixed run whose session epoch passed from one store's to the other's and back. */
  storesTakingTurns: 0,
  /** A run whose session epoch moved back to a lost store's, past the epoch of a store made after it. */
  epochInversions: 0,
  blockedRuns: 0,
};

const flush = () => new Promise((resolve) => setImmediate(resolve));
const sorted = (rooms: Iterable<string>) => [...rooms].sort();

type Run = {
  kind: Kind;
  tabs: number;
  locks: boolean;
  blocked: boolean;
  ops: readonly Op[];
  coins: readonly boolean[];
  dice: readonly number[];
  answers: readonly number[];
  closeAtPuts: readonly number[];
  closeAtDeletes: readonly number[];
  lateness: readonly number[];
  atEnd: AtEnd;
};

type Page = {
  n: number;
  /** The store this page's actions go to: "main", the IndexedDB store every page shares or in blocked runs each page's memory in turn, or in mixed runs a memory tab's own. */
  store: string;
  closed: boolean;
  closing: () => void;
  whenClosed: Promise<void>;
  /** The switch as this page shows it. */
  on: boolean;
  /** Whether localStorage kept this page's last write of the switch, as the round 6 controller's `fresh` asks. */
  saved: boolean;
  room: string | null;
  alerts: TurnAlerts;
  intents: IntentStore & { close(): void };
  calls: number;
  settled: number;
  /** Storage events on their way to this page, in the order written. */
  events: [string, string | null][];
  /** The request the server last refused this page for its epoch, which a resend repeats. */
  refused: string | null;
};

/** One of the person's actions: `committed` is its transaction's place in the stores' order, 0 until it runs, `store` the store it went to, and `era` that store's era as it ran. */
type Action = { what: "tap" | "open" | "leave"; on: boolean; room: string; role: Role; page: Page; store: string; committed: number; era: number; ended: boolean };

/** What the person's committed actions say, in the order the store ran them, of the store `era`. */
function intentOf(actions: readonly Action[], era: number) {
  const done = actions.filter((a) => a.committed > 0).sort((a, b) => a.committed - b.committed);
  let tap: Action | null = null;
  const last = new Map<string, Action>();
  for (const a of done) {
    if (a.what === "tap") {
      tap = a;
      if (a.on && a.role === "player") last.set(a.room, a);
    } else last.set(a.room, a);
  }
  const opens = (a: Action) => a.what !== "leave";
  return {
    tap,
    on: tap !== null && tap.on && tap.era === era,
    listed: sorted([...last].filter(([, a]) => opens(a) && a.era === era).map(([room]) => room)),
    /** Rooms whose newest action was an Open the store lost. */
    lost: sorted([...last].filter(([, a]) => opens(a) && a.era < era).map(([room]) => room)),
    left: sorted([...last].filter(([, a]) => !opens(a)).map(([room]) => room)),
  };
}

/**
 * TURN_ALERTS_MODEL_DEBUG=1 with a seed prints each failing run as it
 * shrinks, the last one printed the counterexample: what each tab did, each
 * transaction's commit, and each request as sent and as it landed.
 */
async function play(s: fc.Scheduler, run: Run): Promise<void> {
  const trace: string[] = [];
  // Each read moves the clock on a millisecond, so no two epochs share a time and their order never rests on their random part.
  const time = { ms: MODEL_START };
  const realNow = Date.now;
  Date.now = () => ++time.ms;
  try {
    await playing(s, run, trace, time);
  } catch (err) {
    if (process.env.TURN_ALERTS_MODEL_DEBUG === "1") console.log(["model run", JSON.stringify(run), ...trace].join("\n"));
    throw err;
  } finally {
    Date.now = realNow;
  }
}

async function playing(s: fc.Scheduler, run: Run, trace: string[], time: { ms: number }): Promise<void> {
  const { kind } = run;
  const note = (line: string) => void trace.push(line);
  let coin = 0;
  const flip = () => run.coins[coin++ % run.coins.length]!;
  let die = 0;
  /** A die for each config read or subscribe. Once they run out every answer is a good one. */
  const roll = () => (die < run.dice.length ? run.dice[die++]! : 5);
  let answer = 0;
  /** A die for each PUT or DELETE, drawn apart from the config reads, which are many more. */
  const rollAnswer = () => (answer < run.answers.length ? run.answers[answer++]! : 5);
  const later = <T>(effect: () => T): Promise<T> => s.schedule(Promise.resolve()).then(effect);
  const never = new Promise<never>(() => undefined);
  let refused = 0;
  let stopped = 0;

  // ---- the store, and the stores the browser lost: each eviction, and each reload of a page whose store was in its memory, starts an era
  const db = sharedStore(() => later(() => undefined));
  let era = 0;
  let commits = 0;
  /** The action whose handler runs now, so its transaction, begun in the handler, is known as it commits. */
  let tagging: { page: Page; action: Action } | null = null;
  const commit = (action: Action) => {
    action.committed = ++commits;
    action.era = era;
    note(`  commits ${action.what}${action.what === "tap" ? (action.on ? " on" : " off") : ""} ${action.room} in era ${era}`);
  };

  // ---- the pages
  const pages: Page[] = [];
  const openPages = () => pages.filter((p) => !p.closed);
  /** An answer for a page, which a page closed meanwhile never gets. The request itself still reached the browser or the server. */
  const answerTo =
    (page: Page) =>
    <T>(p: Promise<T>): Promise<T> =>
      page.closed ? never : p.then((v) => (page.closed ? never : v), (err: unknown) => (page.closed ? never : Promise.reject(err)));
  let open = 0;
  function call(page: Page, p: Promise<unknown>): Promise<unknown> {
    open++;
    page.calls++;
    return p
      .then((outcome) => {
        if ((outcome as { kind?: string } | undefined)?.kind === "stopped") stopped++;
      })
      .catch(() => undefined)
      .finally(() => {
        open--;
        page.settled++;
      });
  }

  // ---- localStorage: the switch's display, and the round 6 controller's records
  const local = new Map<string, string>();
  /** A page hears another's write as a storage event: the switch it shows, or for the round 6 records the follow its browser.ts made. */
  const hear = (page: Page) => {
    const event = page.events.shift();
    if (!event || page.closed) return;
    const [key, value] = event;
    if (key === SWITCH_KEY) {
      page.on = value === "on";
      page.saved = true;
    } else if (value !== null && ROUND_6_FOLLOWED.some((prefix) => key.startsWith(prefix))) call(page, page.alerts.reconcile());
  };
  const keepFor = (page: Page) => ({
    get: (key: string) => local.get(key) ?? null,
    set(key: string, value: string | null): boolean {
      // A browser that blocks IndexedDB in every page, as an old private mode, refuses localStorage writes too.
      if (run.blocked) return false;
      if (page.closed || (local.get(key) ?? null) === value) return true;
      if (value === null) local.delete(key);
      else local.set(key, value);
      for (const other of openPages())
        if (other !== page) {
          other.events.push([key, value]);
          void later(() => hear(other));
        }
      return true;
    },
    keys: (prefix: string) => [...local.keys()].filter((key) => key.startsWith(prefix)),
  });

  // ---- the browser: its one push subscription and the worker's registration
  type Sub = { endpoint: string; key: string };
  let endpoints = 0;
  const browser = { registered: false, sub: null as Sub | null };
  const newSub = (key: string): Sub => ({ endpoint: `https://fcm.googleapis.com/fcm/send/e${++endpoints}`, key });
  const ep = (endpoint: string | undefined | null) => (endpoint ? endpoint.slice(endpoint.lastIndexOf("/") + 1) : String(endpoint));
  const viewOf = (page: Page, sub: Sub): PushSub => ({
    endpoint: sub.endpoint,
    key: () => new Uint8Array(Buffer.from(sub.key, "base64url")),
    json: () => ({ endpoint: sub.endpoint, keys: { p256dh: "P256DH", auth: "AUTH" } }),
    unsubscribe: () =>
      answerTo(page)(
        later(() => {
          if (browser.sub === sub) {
            browser.sub = null;
            note(`  t${page.n} unsubscribes ${ep(sub.endpoint)}`);
          }
          return true;
        }),
      ),
  });
  const regFor = (page: Page): PushRegistration => {
    const answer = answerTo(page);
    return {
      subscription: () => answer(later(() => (browser.sub ? viewOf(page, browser.sub) : null))),
      subscribe: (key) =>
        answer(
          later(() => {
            const text = bytesToBase64Url(key);
            if (kind === "refusals" && roll() === 1) {
              refused++;
              reached.refusals++;
              throw Object.assign(new Error("refused"), { name: "NotAllowedError" });
            }
            // Chrome refuses a new key over a live subscription.
            if (browser.sub && browser.sub.key !== text) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" });
            if (!browser.sub) {
              browser.sub = newSub(text);
              note(`  t${page.n} subscribes ${ep(browser.sub.endpoint)}`);
            }
            return viewOf(page, browser.sub);
          }),
        ),
      update: () => answer(later(() => undefined)),
      unregister: () =>
        answer(
          later(() => {
            // The worker's registration goes, and its push subscription with it.
            browser.registered = false;
            browser.sub = null;
            return true;
          }),
        ),
    };
  };
  const platformFor = (page: Page): PushPlatform => {
    const answer = answerTo(page);
    return {
      permission: () => "granted",
      requestPermission: () =>
        answer(
          later(() => {
            if (kind !== "refusals" || !flip()) return "granted" as const;
            reached.refusals++;
            refused++;
            return "denied" as const;
          }),
        ),
      registration: () => answer(later(() => (browser.registered ? regFor(page) : null))),
      register: () =>
        answer(
          later(() => {
            browser.registered = true;
            return regFor(page);
          }),
        ),
    };
  };

  // ---- the server: this device's session's rows and tombstones, room by room, and its highest epoch
  let key = 0;
  type Row = { endpoint: string; order: Order | null; gen: Order | null };
  const rows = new Map<string, Row>();
  const tombs = new Map<string, Order>();
  const session = { epoch: null as string | null };
  /** Orders compare by epoch, which compares as text in the order the epochs were made, then by seq. */
  const compare = (a: Order, b: Order) => (a.epoch < b.epoch ? -1 : a.epoch > b.epoch ? 1 : a.seq - b.seq);
  const above = (next: Order, stored: Order | null) => stored === null || compare(next, stored) > 0;
  let lostStores = 0;
  /** The store each epoch was first sent from, and the send that first carried it. */
  const epochStore = new Map<string, string>();
  const epochPage = new Map<string, Page>();
  /** The era each epoch was first sent in, so an epoch of a store lost before another was made is known as the older. */
  const epochEra = new Map<string, number>();
  let inverted = false;
  const firstSent = new Map<string, number>();
  let storeTurns = 0;
  /** An epoch as the trace shows it: the model's time it was made at, so the names order as the epochs do. */
  const named = (epoch: string) => {
    const at = parseInt(epoch.slice(0, 9), 36);
    return Number.isFinite(at) ? `E${at - MODEL_START}` : epoch;
  };
  /**
   * The epoch rule: an epoch above the session's becomes its epoch, and
   * every stored value of an older one is below its orders. One below it is
   * refused with the session's epoch, which the store then moves above.
   */
  const admit = (epoch: string): RouteError | null => {
    const now = session.epoch;
    if (now !== null && epoch < now) {
      reached.epochRefusals++;
      return new RouteError("epoch", now);
    }
    if (epoch !== now) {
      if (now !== null) {
        if (lostStores > 0) reached.newEpochsAfterLoss++;
        const from = epochStore.get(now);
        const to = epochStore.get(epoch);
        if (from !== undefined && to !== undefined && from !== to) storeTurns++;
        if ((epochEra.get(epoch) ?? era) < (epochEra.get(now) ?? era)) {
          inverted = true;
          note(`  the session's epoch moves back to ${named(epoch)}, a store lost before the one of ${named(now)} was made`);
        }
      }
      session.epoch = epoch;
    }
    return null;
  };
  /** An order as the trace shows it. */
  const ord = (o: Order | null | undefined) => (o ? `${named(o.epoch)}:${o.seq}` : "none");
  const move = (from: string | undefined, to: string) => {
    for (const row of rows.values()) if (from !== undefined && row.endpoint === from) row.endpoint = to;
  };
  /** What a request did as it landed, and the 409 its answer is where the server refused its epoch. */
  type Landing = { note: string; refusal?: RouteError };
  const putLands = (room: string, body: TurnAlertSubscription, order: Order | undefined, gen: Order | undefined): Landing => {
    if (order === undefined || gen === undefined) {
      move(body.replaces, body.endpoint);
      rows.set(room, { endpoint: body.endpoint, order: null, gen: null });
      return { note: "stored" };
    }
    const refusal = admit(order.epoch);
    if (refusal) return { note: `refused, 409 under ${named(refusal.epoch!)}`, refusal };
    const tomb = tombs.get(room);
    if (tomb && !above(order, tomb)) {
      reached.putsBelowTombstones++;
      return { note: `refused below tombstone ${ord(tomb)}` };
    }
    const row = rows.get(room);
    const kept = row && !above(order, row.order) ? row.order : order;
    // A gen compares as an order does, and moves no epoch.
    if (row && !above(gen, row.gen)) {
      if (row.endpoint !== body.endpoint && row.gen !== null && compare(row.gen, gen) > 0) reached.staleGenPuts++;
      row.order = kept;
      return { note: `order only, row keeps ${ep(row.endpoint)} gen ${ord(row.gen)}` };
    }
    move(body.replaces, body.endpoint);
    rows.set(room, { endpoint: body.endpoint, order: kept, gen });
    tombs.delete(room);
    return { note: "stored" };
  };
  /** A DELETE in a room where this device holds no grant now leaves no tombstone, as the grant would hold it. */
  const granted = (room: string) => !(kind === "refusals" && room === GONE_ROOM);
  const deleteLands = (room: string, order: Order | undefined): Landing => {
    if (order === undefined) {
      rows.delete(room);
      return { note: "removed" };
    }
    const refusal = admit(order.epoch);
    if (refusal) return { note: `refused, 409 under ${named(refusal.epoch!)}`, refusal };
    const last = rows.get(room)?.order ?? tombs.get(room) ?? null;
    if (last && !above(order, last)) return { note: `refused at ${ord(last)}` };
    rows.delete(room);
    if (granted(room)) tombs.set(room, order);
    return { note: "removed" };
  };

  let requests = 0;
  let sends = 0;
  let newestLanded = 0;
  /** The send number of the newest DELETE of each room to land. */
  const deletedAt = new Map<string, number>();
  /** Requests whose page closed before they reached the server, still on their way, each with how many more ops it waits. */
  const strays: { arrive: () => void; ops: number }[] = [];
  let late = 0;
  let clockBacks = 0;
  /**
   * A request reaches the server at a step of its own, or, once its page has
   * closed, later still, and its answer comes back at a step after that: a
   * 409 where the server refused its epoch, or what the dice drew.
   */
  const send = (page: Page | null, what: string, room: { put?: string; del?: string }, effect: () => Landing, failure: RouteFailure | null, resend = false): Promise<void> => {
    const n = ++sends;
    note(`${page ? `t${page.n}` : "worker"} sends #${n} ${what}${resend ? ", again" : ""}`);
    let refusal: RouteError | undefined;
    const arrive = () => {
      if (newestLanded > n) reached.landedAfterLater++;
      newestLanded = Math.max(newestLanded, n);
      if (room.put !== undefined && page?.closed && (deletedAt.get(room.put) ?? 0) > n) reached.closedPutsAfterDeletes++;
      const landing = effect();
      refusal = landing.refusal;
      if (refusal && n < (firstSent.get(refusal.epoch!) ?? Infinity)) reached.lateOlderEpochRefusals++;
      if (!refusal && resend && clockBacks > 0) reached.clockBackMends++;
      if (room.del !== undefined && landing.note === "removed") deletedAt.set(room.del, Math.max(n, deletedAt.get(room.del) ?? 0));
      note(`  #${n} lands${page?.closed ? " from a closed tab" : ""}: ${landing.note}`);
    };
    const landed = later(() => {
      if (page?.closed) strays.push({ arrive, ops: run.lateness[late++ % run.lateness.length]! });
      else arrive();
    });
    const answered = landed.then(() =>
      later(() => {
        // An answer lost on the way back says nothing of what the request met.
        if (failure === "network") throw new RouteError(failure);
        if (refusal) {
          if (page) page.refused = room.put !== undefined ? `PUT ${room.put}` : `DELETE ${room.del}`;
          throw refusal;
        }
        if (failure) throw new RouteError(failure);
      }),
    );
    return page ? answerTo(page)(answered) : answered;
  };
  /** Notes the epoch a page's request is under, and whether it repeats one the server refused for its epoch. */
  const sending = (page: Page, order: Order | undefined, what: string): boolean => {
    const resend = page.refused === what;
    page.refused = null;
    if (order === undefined) return resend;
    const first = epochPage.get(order.epoch);
    if (resend && first === undefined) note(`  t${page.n} moved its store to ${named(order.epoch)}`);
    else if (resend && first !== undefined && first !== page && first.store === page.store) reached.resendsFoundMoved++;
    if (first === undefined) {
      firstSent.set(order.epoch, sends + 1);
      epochStore.set(order.epoch, page.store);
      epochPage.set(order.epoch, page);
      epochEra.set(order.epoch, era);
    }
    return resend;
  };
  let putsSent = 0;
  let deletesSent = 0;
  /** Set once the person's ops have run, so the room open before the checks is not cut short. */
  let checking = false;
  /** A request's answer in refusals runs: a 429 that changes nothing, or one that landed with its answer lost. */
  const routeDie = (): { failure: RouteFailure | null; lands: boolean } => {
    if (kind !== "refusals") return { failure: null, lands: true };
    const d = rollAnswer();
    if (d === 0) {
      refused++;
      reached.refusals++;
      return { failure: "other", lands: false };
    }
    if (d === 2) {
      refused++;
      reached.lostAnswers++;
      return { failure: "network", lands: true };
    }
    return { failure: null, lands: true };
  };
  const serverFor = (page: Page) => ({
    config: () =>
      answerTo(page)(
        later((): ServerAlerts => {
          const d = kind === "refusals" ? roll() : 5;
          if (d === 0 || d === 1) {
            refused++;
            reached.refusals++;
            return d === 0 ? { kind: "off" } : { kind: "unknown" };
          }
          return { kind: "on", key: KEYS[key]! };
        }),
      ),
    put: (roomId: string, body: TurnAlertSubscription, order?: Order, gen?: Order) => {
      requests++;
      const gone = kind === "refusals" && roomId === GONE_ROOM;
      const { failure, lands } = gone ? { failure: "gone" as const, lands: false } : routeDie();
      if (gone) refused++;
      const resend = sending(page, order, `PUT ${roomId}`);
      const what = `PUT ${roomId} ${ep(body.endpoint)}${body.replaces ? ` replacing ${ep(body.replaces)}` : ""} order ${ord(order)} gen ${ord(gen)}${failure ? ` (${failure})` : ""}`;
      const sent = send(page, what, { put: roomId }, () => (lands ? putLands(roomId, body, order, gen) : { note: "nothing" }), failure, resend);
      if (run.closeAtPuts.includes(++putsSent) && !checking) shut(page, run.blocked || openPages().length < 2);
      return sent;
    },
    remove: (roomId: string, order?: Order) => {
      requests++;
      const { failure, lands } = routeDie();
      const resend = sending(page, order, `DELETE ${roomId}`);
      const sent = send(page, `DELETE ${roomId} order ${ord(order)}${failure ? ` (${failure})` : ""}`, { del: roomId }, () => (lands ? deleteLands(roomId, order) : { note: "nothing" }), failure, resend);
      if (run.closeAtDeletes.includes(++deletesSent) && !checking) shut(page, run.blocked || openPages().length < 2);
      return sent;
    },
    renew: (body: TurnAlertSubscription & { replaces: string }) => {
      requests++;
      return send(
        page,
        `renewal ${ep(body.replaces)} to ${ep(body.endpoint)}`,
        {},
        () => {
          move(body.replaces, body.endpoint);
          return { note: "moved" };
        },
        null,
      );
    },
  });

  // ---- one lock for every tab, granted in the order asked, as Web Locks grants an exclusive one and lets go of a closed tab's, and each tap's own lock
  let held: Promise<unknown> = Promise.resolve();
  const exclusiveFor =
    (page: Page) =>
    <T>(work: () => Promise<T>): Promise<T> => {
      const before = held;
      const turn = before.then(() => (page.closed ? never : Promise.race([work(), page.whenClosed.then(() => never)])));
      // A page that closes while it waits gives up its place only once the holder before it lets go.
      held = before.then(() => Promise.race([turn, page.whenClosed])).catch(() => undefined);
      return turn;
    };
  const tapHolders = new Map<string, Page>();
  const tapLocksFor = (page: Page) => ({
    hold(id: string) {
      if (page.closed) return () => undefined;
      tapHolders.set(id, page);
      return () => void (tapHolders.get(id) === page && tapHolders.delete(id));
    },
    free: (id: string) =>
      answerTo(page)(
        later(() => {
          const free = !tapHolders.has(id);
          if (free) reached.endedByFreeLock++;
          return free;
        }),
      ),
  });

  // ---- a page as it loads: its controller, its store, its display
  let ids = 0;
  /** Each wake reaches every other open page at a step of its own, as a BroadcastChannel message. */
  const wakeFrom = (page: Page) => () => {
    if (page.closed) return;
    for (const other of openPages())
      if (other !== page)
        void later(() => {
          if (other.closed) return;
          reached.wakesHeard++;
          note(`  t${other.n} hears t${page.n}'s wake`);
          call(other, other.alerts.reconcile());
        });
  };
  /** A page as it loads, whose store is in its memory where `memory`, as where IndexedDB cannot open. */
  const newPage = (memory: boolean): Page => {
    let closing!: () => void;
    const whenClosed = new Promise<void>((resolve) => (closing = resolve));
    const n = pages.length;
    // The switch shows what localStorage holds as the page loads (features/device/settings.ts), until the controller reads the store.
    const page: Page = {
      n,
      store: memory && !run.blocked ? `memory t${n}` : "main",
      closed: false,
      closing,
      whenClosed,
      on: local.get(SWITCH_KEY) === "on",
      saved: true,
      room: null,
      alerts: null as unknown as TurnAlerts,
      intents: null as unknown as Page["intents"],
      calls: 0,
      settled: 0,
      events: [],
      refused: null,
    };
    const base = db.tab({ blocked: memory });
    page.intents = {
      update(change) {
        const mine = tagging?.page === page ? tagging.action : null;
        if (mine) tagging = null;
        return base.update((state) => {
          const result = change(state);
          if (mine) commit(mine);
          return result;
        });
      },
      read: () => base.read(),
      close: () => base.close(),
    };
    const keep = keepFor(page);
    const deps = {
      platform: platformFor(page),
      server: serverFor(page),
      store: page.intents,
      setting: {
        set(on: boolean) {
          page.saved = keep.set(SWITCH_KEY, on ? "on" : null);
          page.on = on;
        },
        get: () => page.on,
        fresh: () => (page.saved ? (page.on = keep.get(SWITCH_KEY) === "on") : page.on),
      },
      wake: wakeFrom(page),
      ...(run.locks ? { exclusive: exclusiveFor(page), tapLocks: tapLocksFor(page) } : {}),
      tapId: () => `t${page.n}n${ids++}`,
      keep,
      now: () => time.ms,
    };
    pages.push(page);
    page.alerts = createTurnAlerts(deps);
    note(`t${page.n} loads${memory ? ", its store in its memory" : ""}`);
    return page;
  };
  // In mixed runs the first tab's store is in its memory, beside the others' IndexedDB.
  for (let i = 0; i < run.tabs; i++) newPage(run.blocked || (kind === "mixed" && i === 0));
  if (run.blocked) reached.blockedRuns++;

  // ---- what the person did, in order
  const actions: Action[] = [];
  let tappedOn = false;
  /** A page closed with calls of its own still under way. */
  let abandoned = false;
  /** One of the person's actions: its handler begins its transaction, and a controller that writes at once (round 6) has committed it on return. */
  function acting(page: Page, what: Action["what"], on: boolean, room: string, start: () => Promise<unknown>): void {
    const action: Action = { what, on, room, role: ROLE_OF(room), page, store: page.store, committed: 0, era: -1, ended: false };
    actions.push(action);
    note(`t${page.n} ${what}${what === "tap" ? (on ? " on" : " off") : ""} ${room}`);
    tagging = { page, action };
    const out = start();
    if (tagging?.action === action) {
      tagging = null;
      commit(action);
    }
    void call(page, out).then(() => (action.ended = true));
  }
  const shut = (page: Page, reopen: boolean) => {
    if (page.closed || (!reopen && openPages().length < 2)) return;
    reached.closes++;
    page.closed = true;
    page.intents.close();
    for (const [id, holder] of tapHolders) if (holder === page) tapHolders.delete(id);
    page.closing();
    if (page.settled < page.calls) abandoned = true;
    note(`t${page.n} closes${page.settled < page.calls ? " with work under way" : ""}`);
    // A page whose store was in its memory takes it with it.
    if (run.blocked) {
      era++;
      lostStores++;
    }
    if (reopen) newPage(run.blocked);
  };

  /** Steps answered while settling, which a run that never settles, as tabs that wake each other for ever, runs past (TURNALERTB-SOL-11). */
  let settleSteps = 0;
  /** Lands, each at a step of its own, the requests of closed tabs whose wait is over, or with `all` every one. */
  const landStrays = (all: boolean) => {
    for (const stray of [...strays])
      if (all || --stray.ops < 0) {
        strays.splice(strays.indexOf(stray), 1);
        void later(stray.arrive);
      }
  };
  /**
   * Answers every await until nothing is left waiting. It fails past its
   * budget of steps, so a run that would never settle fails with its seed
   * and lets the process go, where fast-check's own timeout leaves it
   * running.
   */
  const settle = async () => {
    for (;;) {
      while (s.count() > 0) {
        if (++settleSteps > SETTLE_STEPS) throw new Error(`the run did not settle within ${SETTLE_STEPS} steps`);
        await s.waitOne();
      }
      await flush();
      if (s.count() === 0) return;
    }
  };

  let renewing = false;
  /** The worker's pushsubscriptionchange: the endpoint changes now, and this session's rows move once its request lands. A push service renews an endpoint seldom, so a renewal comes only once the last one's has landed. */
  const renew = () => {
    if (!browser.sub || renewing) return;
    reached.liveRenewals++;
    const old = browser.sub.endpoint;
    browser.sub = newSub(browser.sub.key);
    const now = browser.sub.endpoint;
    renewing = true;
    note(`the worker renews ${ep(old)} to ${ep(now)}`);
    void send(
      null,
      `renewal ${ep(old)} to ${ep(now)}`,
      {},
      () => {
        move(old, now);
        return { note: "moved" };
      },
      null,
    ).finally(() => (renewing = false));
  };
  const changeKey = () => {
    if (browser.sub) reached.liveKeyChanges++;
    key = 1 - key;
    note("the server's key changes");
  };
  const stepBack = () => {
    time.ms -= CLOCK_BACK_MS;
    clockBacks++;
    note("the device's clock steps back an hour");
  };
  /** The browser drops the store between two transactions, and localStorage with it. */
  const evict = (back: boolean) => {
    if (back) stepBack();
    db.evict();
    local.clear();
    era++;
    lostStores++;
    note(`the browser evicts the store, era ${era}`);
  };
  for (const o of run.ops) {
    landStrays(false);
    // A second between the person's actions, which the round 6 controller's stamps and the epochs of stores made meanwhile read.
    time.ms += 1_000;
    if (o.k === "settle") {
      note("-- settle");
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
      renew();
      continue;
    }
    if (o.k === "key") {
      changeKey();
      continue;
    }
    if (o.k === "evict") {
      evict(o.back);
      continue;
    }
    const tabs = openPages();
    const page = tabs[o.tab % tabs.length]!;
    if (o.k === "close" || o.k === "reload") {
      if (o.k === "reload" && o.back) stepBack();
      shut(page, o.k === "reload");
      continue;
    }
    if (open > 0) reached.actedDuringWork++;
    if (o.k === "open") {
      page.room = o.room;
      call(page, page.alerts.dropIfOff());
      // Listed whatever the switch says (TURNALERTB-SOL-10).
      if (ROLE_OF(o.room) === "player") acting(page, "open", true, o.room, () => page.alerts.sync(o.room));
    } else if (o.k === "home") {
      page.room = null;
      call(page, page.alerts.dropIfOff());
    } else if (o.k === "tap") {
      const room = page.room;
      if (room === null) continue;
      if (page.on) {
        reached.turnOffs++;
        acting(page, "tap", false, room, () => page.alerts.turnOff(room, ROLE_OF(room)));
      } else {
        tappedOn = true;
        acting(page, "tap", true, room, () => page.alerts.turnOn(room, ROLE_OF(room)));
      }
    } else if (o.k === "leave") {
      const room = page.room;
      if (room === null || ROLE_OF(room) !== "player") continue;
      acting(page, "leave", false, room, () => page.alerts.forget(room));
      page.room = null;
    } else {
      if (page.room !== null) continue;
      acting(page, "leave", false, o.room, () => page.alerts.forget(o.room));
    }
  }
  await settle();
  checking = true;
  if (run.atEnd === "renew") renew();
  else if (run.atEnd === "key") changeKey();
  else if (run.atEnd === "lose" || run.atEnd === "loseBack") {
    if (run.blocked) {
      if (run.atEnd === "loseBack") stepBack();
      shut(openPages()[0]!, true);
    } else evict(run.atEnd === "loseBack");
  }
  /*
   * A tab that closed during its work leaves what no wake reports, as its
   * tap on not ended, a lost store leaves a subscription it says nothing of,
   * and the worker's renewal or a key change reaches no page, so the person
   * goes on in a tab still open, whose room open finds it, the server
   * answering well by then. A refusals run ends the same way, so that what
   * was refused is tried again. Only then, so that the follow of a wake, and
   * no extra room open, is what every other run relies on.
   */
  if (abandoned || lostStores > 0 || kind === "refusals" || run.atEnd !== "none") {
    die = run.dice.length;
    answer = run.answers.length;
    const page = openPages()[0]!;
    const room = PLAYER_ROOMS[0];
    note("the person opens a room before the checks");
    page.room = room;
    acting(page, "open", true, room, () => page.alerts.sync(room));
  }
  await settle();
  landStrays(true);
  await settle();
  for (const p of openPages()) assert.equal(p.settled, p.calls, "every call of a tab still open ends once every await has been answered");

  // ---- what the run ended in
  const sub = browser.sub;
  const live = sorted([...rows].filter(([, row]) => sub !== null && row.endpoint === sub.endpoint).map(([room]) => room));
  if (kind === "mixed" && storeTurns >= 2) reached.storesTakingTurns++;
  if (inverted) reached.epochInversions++;
  note(`ended: sub ${ep(sub?.endpoint)}, rows ${JSON.stringify([...rows].map(([room, row]) => [room, ep(row.endpoint), ord(row.order), ord(row.gen)]))}, tombstones ${JSON.stringify([...tombs].map(([room, o]) => [room, ord(o)]))}, session ${session.epoch ? named(session.epoch) : "none"}`);
  if (kind === "mixed") {
    /*
     * Two stores take turns at the server, the last to send winning, and
     * each tab follows only its own store, so a memory tab can relist a room
     * the other store left, or drop a subscription the other made. What
     * every store agrees on still holds.
     */
    const stores = [...new Set(openPages().map((p) => p.store))];
    const wants = stores.map((store) => intentOf(actions.filter((a) => a.store === store), era));
    note(`stores: ${JSON.stringify(stores.map((store, i) => ({ store, on: wants[i]!.tap?.on ?? false, listed: wants[i]!.listed })))}`);
    if (wants.every((w) => !(w.tap?.on ?? false))) assert.equal(sub, null, "with every store's newest tap off, no subscription");
    for (const room of PLAYER_ROOMS) if (!wants.some((w) => w.listed.includes(room))) assert.ok(!live.includes(room), "no live row for a room no store lists");
  } else {
    const want = intentOf(actions, era);
    const unsure = want.tap !== null && want.tap.on && want.tap.era === era && want.tap.page.closed && !want.tap.ended;
    note(`displays ${JSON.stringify(openPages().map((p) => [p.n, p.on]))}, person: ${JSON.stringify({ on: want.on, listed: want.listed, lost: want.lost, left: want.left, unsure, era, stopped, refused })}`);
    if (!unsure && stopped === 0 && kind !== "refusals") assert.equal(sub !== null, want.on, "the subscription exists exactly when the person's newest tap was on");
    if (kind === "refusals") {
      if (want.tap && !want.tap.on) assert.equal(sub, null, "a newest tap off leaves no subscription, whatever was refused");
      if (refused === 0 && !unsure) assert.equal(sub !== null, want.on, "with nothing refused, the subscription exists exactly when the person's newest tap was on");
    }
    for (const p of openPages()) assert.equal(p.on, sub !== null, "every open tab's switch shows whether the subscription exists");
    // After an epoch inversion a listed room's row can keep the dead endpoint the lost store's late PUT put back.
    if (sub !== null && !inverted) {
      const listed = kind === "refusals" ? want.listed.filter((room) => room !== GONE_ROOM) : want.listed;
      if (lostStores === 0) assert.deepEqual(live, listed, "while on, the rooms whose row holds the live endpoint are exactly the listed rooms");
      else {
        for (const room of listed) assert.ok(live.includes(room), "while on, every room listed since the store was lost has a live row");
        for (const room of live) assert.ok(listed.includes(room) || want.lost.includes(room), "while on, a live row is for a listed room, or one the lost store listed");
      }
    }
    for (const room of want.left) assert.ok(!live.includes(room), "no room the person left or forgot last has a live row");
  }
  assert.equal(rows.has(DM_ROOM), false, "no row for the DM's room");
  if (!tappedOn) assert.equal(requests, 0, "a device that never turned alerts on sends no request");
}

/** Runs of each kind. */
const RUNS = Number(process.env.TURN_ALERTS_MODEL_RUNS ?? 300);
/** Over ten times the most steps a run that settles has taken (307 in 12,000 runs). */
const SETTLE_STEPS = 5_000;
/** TURN_ALERTS_MODEL_MODE runs one kind alone, for a look at one failure. */
const KINDS: Kind[] = process.env.TURN_ALERTS_MODEL_MODE ? [process.env.TURN_ALERTS_MODEL_MODE as Kind] : ["plain", "closes", "refusals", "eviction", "mixed"];
// A seed alone shrinks again, which prints the counterexample's trace where a path's replay can miss it, since a shrunk scheduler does not always replay.
const replay = process.env.TURN_ALERTS_MODEL_SEED ? { seed: Number(process.env.TURN_ALERTS_MODEL_SEED), ...(process.env.TURN_ALERTS_MODEL_PATH ? { path: process.env.TURN_ALERTS_MODEL_PATH, endOnFailure: true } : {}) } : {};

for (const kind of KINDS)
  test(`${kind}: two or three tabs of one browser, every await paused and resumed in any order, end where the person's order of actions says`, async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), scenario(kind), (s, run) => play(s, run)),
      // A run that does not settle within the limit fails with its seed, rather than hold the suite.
      { numRuns: RUNS, timeout: 20_000, ...replay },
    );
  });

/**
 * Eviction runs that start with a store's first PUT going out as its tab
 * closes, landing only at the end, then the clock stepping back as the
 * store goes, so the session's epoch moves back to the lost store's once
 * the next store has sent. Apart, so the eviction property's seeds keep
 * their runs.
 */
const inverting = scenario("eviction").map((run): Run => {
  const tab = 0;
  const lose: Op = run.blocked ? { k: "reload", tab, back: true } : { k: "evict", back: true };
  const opening: Op[] = [{ k: "open", tab, room: PLAYER_ROOMS[0] }, { k: "tap", tab }, { k: "run", steps: 40 }, { k: "run", steps: 40 }, lose];
  return { ...run, ops: [...opening, ...run.ops], closeAtPuts: [1, ...run.closeAtPuts.filter((n) => n !== 1)], lateness: [1_000, ...run.lateness] };
});
if (KINDS.includes("eviction"))
  test("eviction: a lost store's first PUT lands after the next store's, the clock stepped back between, and only the listed rooms' rows are let go", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), inverting, (s, run) => play(s, run)),
      { numRuns: Math.ceil(RUNS / 3), timeout: 20_000, ...replay },
    );
  });

test("the runs reached every case the model is for", () => {
  if (process.env.TURN_ALERTS_MODEL_REACH === "1") console.log("model reach", JSON.stringify(reached));
  // A model whose runs never turn alerts off, land a request late, or refuse one below a tombstone proves nothing (TA-B-OPUS-08, 11, 12).
  if (KINDS.length === 5 && !process.env.TURN_ALERTS_MODEL_SEED) for (const [what, count] of Object.entries(reached)) assert.ok(count > 0, `the runs reached ${what} ${count} times`);
});
