import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import type { IntentState, IntentStore, Order, StoreStatus } from "./store.ts";
import { sharedStore } from "./storeTesting.ts";
import { bytesToBase64Url, createTurnAlerts, RouteError, type Journal, type JournalEntry, type PushPlatform, type PushRegistration, type PushSub, type Role, type RouteFailure, type TurnAlerts } from "./subscription.ts";

/*
 * A model of this browser's turn alerts across its tabs (TURNALERTB rounds
 * 7 and 8, the bug class of an intent with no shared order across tabs, a
 * server that applied requests in the order they arrived, and a page that
 * fell into a store of its own when IndexedDB failed): two or three tabs,
 * each with its own controller and page, share one IndexedDB
 * (storeTesting.ts, under the real store of store.ts), one lock, one push
 * subscription, one journal and one server. Random sequences of room opens
 * as a player and as the DM, Home, taps of the switch, Leave room, Home's
 * Forget, the worker's renewal and the server's key change run with every
 * await the fakes answer paused and resumed in any order (fast-check's
 * scheduler), the person acting while work is paused. Each store
 * transaction runs at a step of its own, in the order it was begun. Each
 * request reaches the server at a step of its own and its answer comes back
 * at a later one. A tab's wake reaches each other open tab at a step of its
 * own, and that tab follows it with `reconcile()`. The switch's display is
 * the page's own, mirrored in localStorage, which other tabs follow through
 * storage events, each taking what storage holds as its event comes, as
 * features/device/settings.ts does. The journal of Leaves and Offs a page could not store is the
 * browser's, as localStorage is, and its timer ticks at the model's `tick`
 * ops. `Date.now` reads the model's clock during a run, a second on at each
 * op and a millisecond at each read, so the epochs the stores make
 * (store.ts `newEpoch`) order as the model made the stores. Each kind of run
 * is its own property, with TURN_ALERTS_MODEL_RUNS runs.
 *
 * Every tab's store starts loading, and the person taps as the page lets
 * them: a tap the page does not take answers `unready` and is not made, and
 * a tap whose write fails answers refused `unsaved` and is not made either,
 * nor is an Open whose write fails. A turning on that fails or is refused
 * after its tap committed ends off, as the device's own Off, since the
 * page shows it refused (status.ts). A room opened while the store loads
 * is written at readiness only while the page still shows that room.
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
 * Six kinds of run:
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
 *   the ops end, and the next open makes a new one under a new epoch, with
 *   tabs closing as in the closes runs. The clock may step back an hour
 *   before the new store is made, so its epoch is below the server's until a
 *   409 mends it. Or, in a third of these runs, IndexedDB is blocked in
 *   every tab, as in some private windows, and nothing is stored or sent.
 * - mixed: a tab where IndexedDB is blocked beside two tabs that share it.
 *   The blocked tab sends nothing, and its Leaves and Offs wait in the
 *   journal for a healthy tab to commit.
 * - failures: the next transaction in any tab aborts, as WebKit's lost
 *   connection does, or every transaction and open fails until a later op
 *   heals it, and a reloaded tab's open can be held while the person acts
 *   in it and in the others.
 *
 * The person's order of actions is kept by the model: it notes when each
 * action's record commits, from what each transaction wrote, so an action
 * whose tab closed or whose store failed before it committed never
 * happened, one that committed before the store was lost is lost with it,
 * and a journaled Leave or Off counts as made at its commit, the privacy
 * direction: one committed after a later Open in a healthy tab leaves the
 * room unlisted. Once all has settled, the journal has ticked and, after a
 * close that left work under way, a lost store, a change as the ops end, a
 * failure or a refusals run, the person has opened a room in a tab still
 * open whose store is not blocked (and in each tab whose store failed) with
 * the server answering well, and again where a failure an earlier op left
 * took that room open's work. Where every tab still open was blocked by
 * storage that failed as it loaded, the person first reloads one, as its
 * line asks, and opens the room there. Then:
 * - The subscription exists exactly when the person's newest tap was on,
 *   but where that tap on's tab closed before its turning on ended, or its
 *   turning on failed with no tab whose store works left open to end it,
 *   which may end either way, in refusals runs, and where the store that
 *   held the tap was lost, which then ends off.
 * - Every open tab's switch shows whether the subscription exists.
 * - While on, the rooms whose row holds the live endpoint are exactly the
 *   listed rooms: opened as a player, or tapped on in as one, and not left
 *   since. In refusals runs the room where this device is no longer a
 *   player is left out, and a room whose Leave waits in the journal, as
 *   below, may keep its row.
 * - No room the person left or forgot last has a live row, but one whose
 *   Leave still waits in the journal with no tab whose store works left
 *   open, and no row holds the live endpoint while the switch is off.
 * - No row for the DM's room, a device that never turned alerts on sends
 *   the server no request, and every call of an open tab ends.
 * And all through every run: no request comes from a tab whose store is
 * not ready as it sends, no transaction finds a new store the browser did
 * not make by losing the old one, no epoch moves while storage is broken,
 * and, but in refusals runs, no DELETE goes that the person's actions do
 * not call for.
 *
 * One limit: epochs order stores by device-clock creation time, so a clock
 * step-back larger than the gap between two stores lets the older store's
 * late request win, and the room keeps the dead endpoint until its next
 * PUT. It misses alerts and never sends unwanted ones: a new store revokes
 * the subscription it does not know before its first request, so the row
 * the late request brings back is on a dead endpoint. A run where the
 * session's epoch moves back to a store lost before the store it held was
 * made skips only the check that every listed room has a live row. A
 * property of its own draws eviction runs that start that way: a tap on
 * whose first PUT goes out as its tab closes and lands only at the end,
 * then the clock steps back, the store goes, and the person turns alerts on
 * in the next store. Half of its runs let that first PUT land at once, so
 * the next store's first request is refused for its epoch until a 409
 * mends it.
 */

const PLAYER_ROOMS = ["ROOM0001", "ROOM0002", "ROOM0003"] as const;
const DM_ROOM = "ROOMDM01";
/** In refusals runs, a room where this device holds no player's grant now. */
const GONE_ROOM = "ROOM0003";
const ROLE_OF = (room: string): Role => (room === DM_ROOM ? "dm" : "player");
/** The switch's display in localStorage (features/device/settings.ts). */
const SWITCH_KEY = "raccoon.turnAlerts";
const KEYS = [bytesToBase64Url(new Uint8Array(65).fill(4)), bytesToBase64Url(new Uint8Array(65).fill(9))];
/** The model's clock as a run starts. `Date.now` reads it during a run, so the epochs the stores make (store.ts `newEpoch`) order as the model says. */
const MODEL_START = Date.UTC(2026, 10, 1);
/** How far the device's clock steps back before a store is made, as a clock set back by hand or by a time server. */
const CLOCK_BACK_MS = 3_600_000;

type Kind = "plain" | "closes" | "refusals" | "eviction" | "mixed" | "failures";
type Op =
  | { k: "open"; tab: number; room: string }
  | { k: "home"; tab: number }
  | { k: "tap"; tab: number }
  | { k: "leave"; tab: number }
  | { k: "forget"; tab: number; room: string }
  | { k: "close"; tab: number }
  | { k: "reload"; tab: number; back: boolean; held: boolean }
  | { k: "release" }
  | { k: "renew" }
  | { k: "key" }
  | { k: "evict"; back: boolean }
  | { k: "fail" }
  | { k: "break" }
  | { k: "heal" }
  | { k: "tick" }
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
    { weight: 1, arbitrary: fc.constant({ k: "tick" as const }) },
  ];
  if (closing && tabs > 1) choices.push({ weight: 1, arbitrary: fc.record({ k: fc.constant("close" as const), tab }) });
  // In eviction runs the clock may step back before the next store is made, so its epoch is below the server's.
  const back = kind === "eviction" ? fc.oneof({ weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }) : fc.constant(false);
  if (closing) choices.push({ weight: blocked ? 2 : 1, arbitrary: fc.record({ k: fc.constant("reload" as const), tab, back, held: fc.constant(false) }) });
  if (kind === "eviction" && !blocked) choices.push({ weight: 2, arbitrary: fc.record({ k: fc.constant("evict" as const), back }) });
  if (kind === "failures")
    choices.push(
      { weight: 3, arbitrary: fc.constant({ k: "fail" as const }) },
      { weight: 1, arbitrary: fc.constant({ k: "break" as const }) },
      { weight: 2, arbitrary: fc.constant({ k: "heal" as const }) },
      // A reloaded tab whose open is held, so the person opens a room there while it loads.
      { weight: 2, arbitrary: fc.record({ k: fc.constant("reload" as const), tab, back: fc.constant(false), held: fc.boolean() }) },
      { weight: 2, arbitrary: fc.constant({ k: "release" as const }) },
      { weight: 1, arbitrary: fc.constant({ k: "tick" as const }) },
    );
  return fc.oneof(...choices);
};

type AtEnd = "none" | "renew" | "key" | "lose" | "loseBack";
const scenario = (kind: Kind) => {
  const closing = kind === "closes" || kind === "eviction";
  return (kind === "eviction" ? fc.oneof({ weight: 2, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }) : fc.constant(false)).chain((blocked) =>
    // A mixed run's blocked tab sits beside two tabs that share IndexedDB.
    (blocked ? fc.constant(1) : kind === "mixed" ? fc.constant(3) : fc.integer({ min: 2, max: 3 })).chain((tabs) =>
      fc.record({
        kind: fc.constant(kind),
        tabs: fc.constant(tabs),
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
  /** A resend accepted after the clock stepped back before a store was made. */
  clockBackMends: 0,
  /** A run whose session epoch moved back to a lost store's, past the epoch of a store made after it. */
  epochInversions: 0,
  /** A tab's store that lost its connection to one aborted transaction and opened again. */
  transientFailures: 0,
  /** A tab's store failed while every transaction and open failed. */
  permanentFailures: 0,
  /** A journaled Leave or Off committed as a record. */
  journalCommits: 0,
  /** A subscription a new store did not know, unsubscribed before its first request. */
  revocations: 0,
  /** A tap on that committed and then failed or was refused, which the device ends as an Off of its own. */
  failedOns: 0,
  /** A tap the page did not take, its store not ready. */
  unreadyTaps: 0,
  /** A tap whose write failed, answered refused "unsaved". */
  unsavedTaps: 0,
  /** An Open made while the store loaded, written once it was ready, the page still showing the room. */
  pendingOpensWritten: 0,
  /** An Open made while the store loaded, never written, the page no longer showing the room or the store not ready. */
  pendingOpensDropped: 0,
  blockedRuns: 0,
  /** Every tab still open blocked by storage that failed as it loaded, so the person reloads one before the checks. */
  blockedReloads: 0,
};

const flush = () => new Promise((resolve) => setImmediate(resolve));
const sorted = (rooms: Iterable<string>) => [...rooms].sort();

type Run = {
  kind: Kind;
  tabs: number;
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
  /** IndexedDB will not open in this tab. */
  blocked: boolean;
  closed: boolean;
  closing: () => void;
  whenClosed: Promise<void>;
  /** The switch as this page shows it. */
  on: boolean;
  room: string | null;
  alerts: TurnAlerts;
  intents: IntentStore & { close(): void };
  /** Lets go of a held open. */
  release: (() => void) | null;
  calls: number;
  settled: number;
  /** Storage events on their way to this page, in the order written. */
  events: [string, string | null][];
  /** The request the server last refused this page for its epoch, which a resend repeats. */
  refused: string | null;
  /** The page last read a store new to the browser, whose unknown subscription it revokes. */
  sawFresh: boolean;
  /** The person's Opens and Leaves in this tab, in the order made. */
  opens: Action[];
  leaves: Action[];
};

/**
 * One of the person's actions. `made` is its place in the order the person
 * acted, `committed` its record's place in the store's order, 0 until it
 * commits, and `era` the store it committed in. `none` is an action the
 * page did not take, or one whose write failed. `journaled` is a Leave or
 * Off kept in the journal, which commits once a store works. `pending` is
 * an Open made while the store loaded. `failed` is an On whose turning on
 * the person saw fail after it committed, which the device ends as an Off
 * of its own.
 */
type Action = { what: "tap" | "open" | "leave"; on: boolean; room: string; role: Role; page: Page; made: number; committed: number; era: number; ended: boolean; none: boolean; journaled: boolean; pending: boolean; failed: boolean };

/**
 * What the person's actions say: those committed, in the order the store
 * ran them, then those still in the journal, which commit after every one
 * of them, in the order made. `era` is the store's now.
 */
function intentOf(actions: readonly Action[], era: number) {
  const done = actions.filter((a) => !a.none && a.committed > 0).sort((a, b) => a.committed - b.committed);
  const waiting = actions.filter((a) => !a.none && a.committed === 0 && a.journaled).sort((a, b) => a.made - b.made);
  let tap: Action | null = null;
  let tapEra = -1;
  const last = new Map<string, { a: Action; era: number }>();
  for (const [a, at] of [...done.map((a) => [a, a.era] as const), ...waiting.map((a) => [a, era] as const)]) {
    if (a.what === "tap") {
      tap = a;
      tapEra = at;
      if (a.on && a.role === "player") last.set(a.room, { a, era: at });
    } else last.set(a.room, { a, era: at });
  }
  const opens = (a: Action) => a.what !== "leave";
  return {
    tap,
    on: tap !== null && tap.on && !tap.failed && tapEra === era,
    listed: sorted([...last].filter(([, l]) => opens(l.a) && l.era === era).map(([room]) => room)),
    left: sorted([...last].filter(([, l]) => !opens(l.a)).map(([room]) => room)),
  };
}

/**
 * TURN_ALERTS_MODEL_DEBUG=1 with a seed prints each failing run as it
 * shrinks, the last one printed the counterexample: what each tab did, each
 * record's commit, and each request as sent and as it landed.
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
  /** What broke a rule that holds all through the run, checked as it ends. */
  const broke: string[] = [];

  // ---- the store, and the stores the browser lost: each eviction starts an era
  const db = sharedStore(() => later(() => undefined));
  let era = 0;
  let commits = 0;
  let broken = false;
  let evicting = false;
  /** A failure or a held open happened, so a tab may be left failed or loading as the ops end. */
  let troubled = false;
  /** The epoch the last transaction left, and the era it was in, so a transaction that finds another knows whether the browser lost the store. */
  let lastEpoch: string | null = null;
  let lastEpochEra = 0;

  // ---- the pages
  const pages: Page[] = [];
  const openPages = () => pages.filter((p) => !p.closed);
  /** An answer for a page, which a page closed meanwhile never gets. The request itself still reached the browser or the server. */
  const answerTo =
    (page: Page) =>
    <T>(p: Promise<T>): Promise<T> =>
      page.closed ? never : p.then((v) => (page.closed ? never : v), (err: unknown) => (page.closed ? never : Promise.reject(err)));
  let open = 0;
  function call<T>(page: Page, p: Promise<T>): Promise<T | undefined> {
    open++;
    page.calls++;
    return p
      .then((outcome) => {
        if ((outcome as { kind?: string } | undefined)?.kind === "stopped") stopped++;
        return outcome;
      })
      .catch((err: unknown) => {
        note(`  t${page.n}'s call fails: ${String(err)}`);
        return undefined;
      })
      .finally(() => {
        open--;
        page.settled++;
      });
  }

  // ---- the person's actions, and how each is known to commit
  const actions: Action[] = [];
  let made = 0;
  /** The action whose handler runs now, so the tap id the controller draws in it names it. */
  let current: Action | null = null;
  const tapActions = new Map<string, Action>();
  const journalActions = new Map<string, Action>();
  const commit = (action: Action, how: string) => {
    if (action.committed > 0 || action.none) return;
    action.committed = ++commits;
    action.era = era;
    if (action.pending && action.what === "open") reached.pendingOpensWritten++;
    note(`  commits t${action.page.n}'s ${action.what}${action.what === "tap" ? (action.on ? " on" : " off") : ""} ${action.room}${how} in era ${era}`);
  };

  // ---- the journal of Leaves and Offs, shared by the browser's tabs as localStorage is, and its timer
  const entries: JournalEntry[] = [];
  /**
   * The loaded entries a transaction's change walked through, so the
   * transaction is known as the one that commits them. Only a commit walks
   * them inside a change, and a load is read for its length in many places
   * that commit nothing.
   */
  let walked: JournalEntry[] | null = null;
  const journal: Journal = {
    load() {
      const out = [...entries];
      const values = out[Symbol.iterator].bind(out);
      Object.defineProperty(out, Symbol.iterator, {
        value: () => {
          walked = out;
          return values();
        },
      });
      return out;
    },
    add(entry) {
      entries.push(entry);
      // An Off's entry carries its tap's id. A Leave's names the tab whose tap ids it draws from.
      const action = entry.kind === "off" ? tapActions.get(entry.id) : pages.find((p) => entry.id.startsWith(`t${p.n}n`))?.leaves.find((a) => a.room === entry.roomId && !a.journaled && a.committed === 0 && !a.none);
      if (action) {
        action.journaled = true;
        journalActions.set(entry.id, action);
      }
      note(`  journals ${entry.kind}${entry.kind === "leave" ? ` ${entry.roomId}` : ""}`);
    },
    remove(ids) {
      for (let i = entries.length - 1; i >= 0; i--) if (ids.includes(entries[i]!.id)) entries.splice(i, 1);
    },
  };
  const ticks = new Set<{ page: Page; tick: () => void }>();
  const tick = () => {
    for (const t of [...ticks]) if (!t.page.closed) t.tick();
  };

  /** What one transaction wrote, as the records it began and ended with: which of the person's actions it commits. */
  const committed = (page: Page, before: IntentState, after: IntentState, journaled: JournalEntry[] | null) => {
    if (before.fresh) page.sawFresh = true;
    if (lastEpoch !== null && before.epoch !== lastEpoch && lastEpochEra === era) broke.push(`a transaction of t${page.n} found a store the browser did not lose`);
    if (after.epoch !== before.epoch && broken) broke.push(`t${page.n} moved its store's epoch while storage was broken`);
    lastEpoch = after.epoch;
    lastEpochEra = era;
    if (before.fresh && !after.fresh) {
      for (const p of pages) p.sawFresh = false;
      note(`  t${page.n} marks the new store as known`);
    }
    if (after.endpoint.adopted !== before.endpoint.adopted) note(`  t${page.n} adopts ${ep(after.endpoint.adopted)}`);
    if (after.endpoint.stored !== before.endpoint.stored) note(`  t${page.n} stores ${ep(after.endpoint.stored)}`);
    if (journaled && journaled.length > 0) {
      for (const entry of journaled) {
        const action = journalActions.get(entry.id);
        if (action) commit(action, " from the journal");
      }
      reached.journalCommits += journaled.length;
      return;
    }
    const sw = after.switch;
    let tapped: Action | undefined;
    if (sw && (before.switch?.tap !== sw.tap || before.switch.seq !== sw.seq)) {
      tapped = tapActions.get(sw.tap);
      if (tapped && tapped.on === sw.on) commit(tapped, "");
      else tapped = undefined;
    }
    for (const [room, record] of after.rooms) {
      if (before.rooms.get(room)?.seq === record.seq) continue;
      if (tapped?.on && tapped.room === room) continue;
      const action = (record.open ? page.opens : page.leaves).find((a) => a.room === room && a.committed === 0 && !a.none && !a.journaled);
      if (action) commit(action, "");
    }
  };

  // ---- localStorage: the switch's display
  const local = new Map<string, string>();
  /** A page hears another's write as a storage event, and shows the switch storage holds then, so an event that a later write overtook says nothing stale. */
  const hear = (page: Page) => {
    const event = page.events.shift();
    if (!event || page.closed) return;
    if (event[0] === SWITCH_KEY) page.on = local.get(SWITCH_KEY) === "on";
  };
  const show = (page: Page, on: boolean) => {
    page.on = on;
    // A browser that blocks IndexedDB in every tab, as some private windows do, keeps no site data, localStorage included.
    if (run.blocked || page.closed || (local.get(SWITCH_KEY) ?? null) === (on ? "on" : null)) return;
    if (on) local.set(SWITCH_KEY, "on");
    else local.delete(SWITCH_KEY);
    for (const other of openPages())
      if (other !== page) {
        other.events.push([SWITCH_KEY, on ? "on" : null]);
        void later(() => hear(other));
      }
  };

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
            if (page.sawFresh) reached.revocations++;
            note(`  t${page.n} unsubscribes ${ep(sub.endpoint)}${page.sawFresh ? ", which its new store did not know" : ""}`);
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
  type Row = { endpoint: string; order: Order; gen: Order };
  const rows = new Map<string, Row>();
  const tombs = new Map<string, Order>();
  const session = { epoch: null as string | null };
  /** Orders compare by epoch, which compares as text in the order the epochs were made, then by seq. */
  const compare = (a: Order, b: Order) => (a.epoch < b.epoch ? -1 : a.epoch > b.epoch ? 1 : a.seq - b.seq);
  const above = (next: Order, stored: Order | null) => stored === null || compare(next, stored) > 0;
  let lostStores = 0;
  /** The page that first sent each epoch, the send that first carried it, and the era it was first sent in. */
  const epochPage = new Map<string, Page>();
  const firstSent = new Map<string, number>();
  const epochEra = new Map<string, number>();
  let inverted = false;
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
  const putLands = (room: string, body: TurnAlertSubscription, order: Order, gen: Order): Landing => {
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
      if (row.endpoint !== body.endpoint && compare(row.gen, gen) > 0) reached.staleGenPuts++;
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
  const deleteLands = (room: string, order: Order): Landing => {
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
  /** Checks a page's request as it goes, notes the epoch it is under, and says whether it repeats one the server refused for its epoch. */
  const sending = (page: Page, order: Order | undefined, what: string): boolean => {
    const status = page.intents.status();
    if (status !== "ready") broke.push(`t${page.n} sent ${what} while its store was ${status}`);
    const resend = page.refused === what;
    page.refused = null;
    if (order === undefined) return resend;
    if (resend && !epochPage.has(order.epoch)) note(`  t${page.n} moved its store to ${named(order.epoch)}`);
    if (!epochPage.has(order.epoch)) {
      firstSent.set(order.epoch, sends + 1);
      epochPage.set(order.epoch, page);
      epochEra.set(order.epoch, era);
    }
    return resend;
  };
  /**
   * Whether the person's actions call for a DELETE of the room: an Off made
   * or committed after their newest committed On, a Leave of the room made
   * or committed after its newest committed Open, or a newest On whose tab
   * closed or whose turning on failed, which the device ends as its own
   * Off. An On or Open not yet committed counts only once it is: a DELETE
   * the records call for may go before it, and its own PUT comes after.
   */
  const calledFor = (room: string): boolean => {
    const taken = actions.filter((a) => !a.none);
    const after = (a: Action, b: Action | undefined) => b === undefined || a.made > b.made || (a.committed > 0 && b.committed > 0 && a.committed > b.committed) || (a.journaled && a.committed === 0);
    const newest = (list: Action[]) => list.reduce<Action | undefined>((m, a) => (m === undefined || a.made > m.made ? a : m), undefined);
    const lastOn = newest(taken.filter((a) => a.what === "tap" && a.on && a.committed > 0));
    if (lastOn?.page.closed || lastOn?.failed) return true;
    if (taken.some((a) => a.what === "tap" && !a.on && after(a, lastOn))) return true;
    const lastOpen = newest(taken.filter((a) => a.room === room && a.committed > 0 && (a.what === "open" || (a.what === "tap" && a.on && a.role === "player"))));
    return taken.some((a) => a.what === "leave" && a.room === room && after(a, lastOpen));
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
    put: (roomId: string, body: TurnAlertSubscription, order: Order, gen: Order) => {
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
    remove: (roomId: string, order: Order) => {
      requests++;
      if (kind !== "refusals" && !calledFor(roomId)) broke.push(`t${page.n} sent a DELETE of ${roomId} that the person's actions do not call for`);
      const { failure, lands } = routeDie();
      const resend = sending(page, order, `DELETE ${roomId}`);
      const sent = send(page, `DELETE ${roomId} order ${ord(order)}${failure ? ` (${failure})` : ""}`, { del: roomId }, () => (lands ? deleteLands(roomId, order) : { note: "nothing" }), failure, resend);
      if (run.closeAtDeletes.includes(++deletesSent) && !checking) shut(page, run.blocked || openPages().length < 2);
      return sent;
    },
    renew: (body: TurnAlertSubscription & { replaces: string }) => {
      requests++;
      sending(page, undefined, "a renewal");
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
  /** A page as it loads. `blocked` is a tab where IndexedDB will not open, and `held` one whose open waits for a later op. */
  const newPage = (options: { blocked: boolean; held?: boolean }): Page => {
    let closing!: () => void;
    const whenClosed = new Promise<void>((resolve) => (closing = resolve));
    const n = pages.length;
    let release: (() => void) | null = null;
    const opened = options.held ? new Promise<void>((resolve) => (release = resolve)) : undefined;
    // The switch shows what localStorage holds as the page loads (features/device/settings.ts), until the controller reads the store.
    const page: Page = {
      n,
      blocked: options.blocked,
      closed: false,
      closing,
      whenClosed,
      on: local.get(SWITCH_KEY) === "on",
      room: null,
      alerts: null as unknown as TurnAlerts,
      intents: null as unknown as Page["intents"],
      release,
      calls: 0,
      settled: 0,
      events: [],
      refused: null,
      sawFresh: false,
      opens: [],
      leaves: [],
    };
    const base = db.tab({ blocked: options.blocked, ...(opened ? { opened } : {}) });
    let was: StoreStatus = base.status();
    base.watch((now) => {
      if (was === "ready" && now === "loading" && !evicting && !broken) reached.transientFailures++;
      if (now === "failed" && broken) reached.permanentFailures++;
      if (!page.closed) note(`  t${page.n}'s store is ${now}`);
      was = now;
    });
    page.intents = {
      update(change) {
        const written = base.update((state) => {
          const before = { ...state, switch: state.switch ? { ...state.switch } : null, rooms: new Map([...state.rooms].map(([id, r]) => [id, { ...r }])) };
          walked = null;
          const result = change(state);
          const journaled = walked;
          walked = null;
          committed(page, before, state, journaled);
          return result;
        });
        // An On's or an Open's own write that aborts is never written again, so from then on it was not made. A Leave's or an Off's goes to the journal instead.
        const action = current;
        if (action && (action.what === "open" || (action.what === "tap" && action.on)))
          written.catch(() => {
            if (action.committed > 0) return;
            action.none = true;
            note(`  t${page.n}'s ${action.what} of ${action.room} did not save`);
          });
        return written;
      },
      read: () =>
        base.read().then((state) => {
          if (state.fresh) page.sawFresh = true;
          return state;
        }),
      status: () => base.status(),
      settled: () => base.settled(),
      retry: () => base.retry(),
      watch: (listener) => base.watch(listener),
      close: () => base.close(),
    };
    const deps = {
      platform: platformFor(page),
      server: serverFor(page),
      store: page.intents,
      setting: { set: (on: boolean) => show(page, on) },
      wake: wakeFrom(page),
      exclusive: exclusiveFor(page),
      tapLocks: tapLocksFor(page),
      tapId: () => {
        const id = `t${n}n${ids++}`;
        if (current?.page === page && current.what === "tap" && !tapActions.has(id)) tapActions.set(id, current);
        return id;
      },
      journal,
      every: (_ms: number, tick: () => void) => {
        const entry = { page, tick };
        ticks.add(entry);
        return () => void ticks.delete(entry);
      },
    };
    pages.push(page);
    page.alerts = createTurnAlerts(deps);
    note(`t${page.n} loads${options.blocked ? ", IndexedDB blocked" : ""}${options.held ? ", its open held" : ""}`);
    return page;
  };
  // In mixed runs the first tab's IndexedDB will not open, beside the others'.
  for (let i = 0; i < run.tabs; i++) newPage({ blocked: run.blocked || (kind === "mixed" && i === 0) });
  if (run.blocked) reached.blockedRuns++;

  let tappedOn = false;
  /** A page closed with calls of its own still under way. */
  let abandoned = false;
  /**
   * One of the person's actions, its outcome noted: a tap the page did not
   * take, or whose write failed, was not made, and an Open made while the
   * store loaded that was never written was dropped.
   */
  function acting(page: Page, what: Action["what"], on: boolean, room: string, start: () => Promise<unknown>): void {
    const action: Action = { what, on, room, role: ROLE_OF(room), page, made: ++made, committed: 0, era: -1, ended: false, none: false, journaled: false, pending: page.intents.status() !== "ready", failed: false };
    actions.push(action);
    if (what === "open") page.opens.push(action);
    if (what === "leave") page.leaves.push(action);
    note(`t${page.n} ${what}${what === "tap" ? (on ? " on" : " off") : ""} ${room}${action.pending ? `, its store ${page.intents.status()}` : ""}`);
    current = action;
    let out: Promise<unknown>;
    try {
      out = start();
    } finally {
      current = null;
    }
    void call(page, out).then((outcome) => {
      action.ended = true;
      const result = outcome as { kind?: string; failure?: string } | undefined;
      note(`  t${page.n}'s ${what} of ${room} ends ${typeof outcome === "string" ? outcome : (result?.kind ?? "in an error")}`);
      if (result?.kind === "unready" && action.committed === 0) {
        action.none = true;
        reached.unreadyTaps++;
        note(`  t${page.n}'s tap was not taken`);
      } else if (result?.kind === "refused" && result.failure === "unsaved" && action.committed === 0) {
        action.none = true;
        reached.unsavedTaps++;
        note(`  t${page.n}'s tap did not save`);
      } else if (what === "tap" && on && action.committed > 0 && (result === undefined || result.kind === "refused")) {
        // The page shows a turning on that threw as refused (status.ts), and the device ends it as an Off of its own.
        action.failed = true;
        reached.failedOns++;
      } else if (what === "open" && action.pending && action.committed === 0 && !page.closed) {
        reached.pendingOpensDropped++;
        note(`  t${page.n}'s open of ${room} was not written`);
      }
    });
  }
  const shut = (page: Page, reopen: boolean, held = false) => {
    if (page.closed || (!reopen && openPages().length < 2)) return;
    reached.closes++;
    page.closed = true;
    page.intents.close();
    for (const [id, holder] of tapHolders) if (holder === page) tapHolders.delete(id);
    for (const t of [...ticks]) if (t.page === page) ticks.delete(t);
    page.closing();
    if (page.settled < page.calls) abandoned = true;
    note(`t${page.n} closes${page.settled < page.calls ? " with work under way" : ""}`);
    if (reopen) newPage({ blocked: run.blocked || page.blocked, held });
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
  /** The browser drops the store between two transactions, and localStorage with it, and closes every connection, so the next open makes a new store. */
  const evict = (back: boolean) => {
    if (back) stepBack();
    era++;
    lostStores++;
    note(`the browser evicts the store, era ${era}`);
    evicting = true;
    db.evict();
    evicting = false;
    local.clear();
  };
  const heal = () => {
    db.heal();
    broken = false;
    note("storage works again");
  };
  const releaseOne = () => {
    const page = openPages().find((p) => p.release);
    if (!page) return;
    page.release!();
    page.release = null;
    note(`t${page.n}'s open goes on`);
  };
  /** The page as the person sees it: the room it shows, which an Open waiting for the store asks for. */
  const roomPage = (page: Page, room: string) => ({ shown: () => !page.closed && page.room === room, visible: () => Promise.resolve() });
  for (const o of run.ops) {
    landStrays(false);
    // A second between the person's actions, which the epochs of stores made meanwhile read.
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
    if (o.k === "fail") {
      troubled = true;
      db.failNext(1);
      note("the next transaction will fail");
      continue;
    }
    if (o.k === "break") {
      troubled = true;
      db.breakAll();
      broken = true;
      note("storage stops answering");
      continue;
    }
    if (o.k === "heal") {
      if (broken) heal();
      continue;
    }
    if (o.k === "tick") {
      tick();
      continue;
    }
    if (o.k === "release") {
      releaseOne();
      continue;
    }
    const tabs = openPages();
    const page = tabs[o.tab % tabs.length]!;
    if (o.k === "close" || o.k === "reload") {
      if (o.k === "reload" && o.back) stepBack();
      if (o.k === "reload" && o.held) troubled = true;
      shut(page, o.k === "reload", o.k === "reload" && o.held);
      continue;
    }
    if (open > 0) reached.actedDuringWork++;
    if (o.k === "open") {
      page.room = o.room;
      call(page, page.alerts.dropIfOff());
      // Listed whatever the switch says (TURNALERTB-SOL-10).
      if (ROLE_OF(o.room) === "player") acting(page, "open", true, o.room, () => page.alerts.sync(o.room, roomPage(page, o.room)));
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
  if (broken) heal();
  while (openPages().some((p) => p.release)) releaseOne();
  if (run.atEnd === "renew") renew();
  else if (run.atEnd === "key") changeKey();
  else if (run.atEnd === "lose" || run.atEnd === "loseBack") {
    if (run.blocked) {
      if (run.atEnd === "loseBack") stepBack();
      shut(openPages()[0]!, true);
    } else evict(run.atEnd === "loseBack");
  }
  await settle();
  /** The journal's timer, until a healthy tab has committed every entry, or no tab can. */
  const drain = async () => {
    for (let i = 0; i < 4 && entries.length > 0; i++) {
      tick();
      await settle();
    }
  };
  await drain();
  /*
   * A tab that closed during its work leaves what no wake reports, as its
   * tap on not ended, a lost store leaves a subscription it says nothing of,
   * the worker's renewal or a key change reaches no page, and a tab whose
   * store failed tries it again only at its next action, so the person goes
   * on in a tab still open, and in each whose store failed, whose room open
   * finds it, the server answering well by then. A refusals run ends the
   * same way, so that what was refused is tried again. Only then, so that
   * the follow of a wake, and no extra room open, is what every other run
   * relies on.
   */
  if (abandoned || lostStores > 0 || troubled || kind === "refusals" || run.atEnd !== "none") {
    die = run.dice.length;
    answer = run.answers.length;
    const room = PLAYER_ROOMS[0];
    // A tab loaded while storage was broken is blocked for good, as one where IndexedDB will not open.
    const blocked = (p: Page) => p.intents.status() === "blocked";
    /*
     * Such a tab sends nothing, so with no other tab left whose store can
     * work, a turning on cut off before its PUTs leaves the switch on over a
     * subscription with no rows. The tab's line asks for a reload, so the
     * person reloads it, now that storage works, and goes on there.
     */
    const reloadable = openPages().every(blocked) ? openPages().find((p) => !p.blocked) : undefined;
    if (reloadable) {
      reached.blockedReloads++;
      note(`the person reloads t${reloadable.n}, blocked by storage that failed as it loaded`);
      shut(reloadable, true);
      await settle();
    }
    // A failure an earlier op left for the next transaction can take this room open's own work, and the person opens the room again.
    for (let round = 0; round < 4; round++) {
      const failures = reached.transientFailures + reached.permanentFailures;
      const healthy = openPages().filter((p) => !blocked(p));
      const first = healthy[0] ?? openPages()[0]!;
      for (const page of openPages())
        if (page === first || (!blocked(page) && page.intents.status() !== "ready")) {
          note(`the person opens a room in t${page.n} before the checks`);
          page.room = room;
          acting(page, "open", true, room, () => page.alerts.sync(room, roomPage(page, room)));
        }
      await settle();
      if (reached.transientFailures + reached.permanentFailures === failures) break;
    }
  }
  await settle();
  landStrays(true);
  await settle();
  await drain();
  for (const p of openPages()) assert.equal(p.settled, p.calls, "every call of a tab still open ends once every await has been answered");

  // ---- what the run ended in
  const sub = browser.sub;
  const live = sorted([...rows].filter(([, row]) => sub !== null && row.endpoint === sub.endpoint).map(([room]) => room));
  if (inverted) reached.epochInversions++;
  const want = intentOf(actions, era);
  // A turning on that failed is ended by the next follow in a tab whose store works, and with none left open its tap stands as stored.
  const working = openPages().some((p) => p.intents.status() === "ready");
  const unended = (tap: Action) => (tap.page.closed && !tap.ended) || (tap.failed && !working);
  // With no tab whose store works left open, a journaled Leave waits there and its row stays until one opens.
  const waiting = new Set(working ? [] : actions.filter((a) => a.what === "leave" && a.journaled && a.committed === 0).map((a) => a.room));
  const unsure = want.tap !== null && want.tap.on && want.tap.era === era && unended(want.tap);
  note(`ended: sub ${ep(sub?.endpoint)}, rows ${JSON.stringify([...rows].map(([room, row]) => [room, ep(row.endpoint), ord(row.order), ord(row.gen)]))}, tombstones ${JSON.stringify([...tombs].map(([room, o]) => [room, ord(o)]))}, session ${session.epoch ? named(session.epoch) : "none"}, journal ${entries.length}`);
  note(`displays ${JSON.stringify(openPages().map((p) => [p.n, p.on, p.intents.status()]))}, person: ${JSON.stringify({ on: want.on, listed: want.listed, left: want.left, unsure, era, stopped, refused })}`);
  for (const what of broke) assert.fail(what);
  if (!unsure && stopped === 0 && kind !== "refusals") assert.equal(sub !== null, want.on, "the subscription exists exactly when the person's newest tap was on");
  if (kind === "refusals") {
    if (want.tap && !want.tap.on) assert.equal(sub, null, "a newest tap off leaves no subscription, whatever was refused");
    if (refused === 0 && !unsure) assert.equal(sub !== null, want.on, "with nothing refused, the subscription exists exactly when the person's newest tap was on");
  }
  for (const p of openPages()) assert.equal(p.on, sub !== null, "every open tab's switch shows whether the subscription exists");
  if (sub !== null) {
    const listed = kind === "refusals" ? want.listed.filter((room) => room !== GONE_ROOM) : want.listed;
    for (const room of live) assert.ok(listed.includes(room) || waiting.has(room), "while on, a live row is only for a listed room");
    // After an epoch inversion a listed room's row can keep the dead endpoint the lost store's late PUT put back.
    if (!inverted) for (const room of listed) assert.ok(live.includes(room), "while on, every listed room has a live row");
  }
  for (const room of want.left) assert.ok(!live.includes(room) || waiting.has(room), "no room the person left or forgot last has a live row");
  assert.equal(rows.has(DM_ROOM), false, "no row for the DM's room");
  if (!tappedOn) assert.equal(requests, 0, "a device that never turned alerts on sends no request");
}

/** Runs of each kind. */
const RUNS = Number(process.env.TURN_ALERTS_MODEL_RUNS ?? 300);
/** Over ten times the most steps a run that settles has taken (307 in 12,000 runs). */
const SETTLE_STEPS = 5_000;
/** TURN_ALERTS_MODEL_MODE runs one kind alone, for a look at one failure. */
const KINDS: Kind[] = process.env.TURN_ALERTS_MODEL_MODE ? [process.env.TURN_ALERTS_MODEL_MODE as Kind] : ["plain", "closes", "refusals", "eviction", "mixed", "failures"];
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
 * A failures run the property found (seed -1769126619), kept as it ran: a
 * tap on whose turning on has subscribed when storage stops answering, its
 * tab reloaded before any PUT, then the other tab reloaded too while
 * storage is broken. Each new tab is blocked for good, so the switch reads
 * on over a subscription with no rows until the person reloads one, as its
 * line asks, and the reloaded tab ends the cut-off tap off. The awaits
 * answer in the order the run printed, then in the order asked.
 */
const CUT_ON_BLOCKED: Run = {
  kind: "failures",
  tabs: 2,
  blocked: false,
  ops: [
    { k: "settle" },
    { k: "open", tab: 0, room: "ROOM0001" },
    { k: "tap", tab: 0 },
    { k: "run", steps: 27 },
    { k: "break" },
    { k: "tap", tab: 0 },
    { k: "release" },
    { k: "run", steps: 1 },
    { k: "reload", tab: 0, back: false, held: false },
    { k: "tap", tab: 0 },
    { k: "fail" },
    { k: "open", tab: 0, room: "ROOM0001" },
    { k: "reload", tab: 0, back: false, held: false },
  ],
  coins: [false],
  dice: [0],
  answers: [0],
  closeAtPuts: [],
  closeAtDeletes: [],
  lateness: [0],
  atEnd: "none",
};
const CUT_ON_BLOCKED_ORDER = [1, 2, 4, 3, 5, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 30, 32, 33, 35, 34, 36, 37, 38];
if (KINDS.includes("failures"))
  test("failures: a tap on cut off before its first PUT, then every tab reloaded while storage is broken, ends off once the person reloads a blocked tab", async () => {
    const before = { ...reached };
    try {
      const after = Array.from({ length: SETTLE_STEPS }, (_, i) => CUT_ON_BLOCKED_ORDER.length + 1 + i);
      await play(fc.schedulerFor([...CUT_ON_BLOCKED_ORDER, ...after]), CUT_ON_BLOCKED);
      assert.equal(reached.blockedReloads, before.blockedReloads + 1, "the replay still blocks every tab, so the person reloads one");
    } finally {
      // Only the random runs count toward what the model reached.
      Object.assign(reached, before);
    }
  });

/**
 * Eviction runs that start with a tap on, then the clock stepping back as
 * the store goes, then a tap on in the next store. In half of them the
 * first store's first PUT goes out as its tab closes and lands only at the
 * end, so the session's epoch moves back to the lost store's once the next
 * store has sent. In the other half it lands at once, and the PUT of a
 * second room opened then goes out as its tab closes and lands only at the
 * end: the next store's first request is under an epoch below the
 * session's until a 409 mends it, and the late PUT is then refused under
 * the mended epoch. Apart, so the eviction property's seeds keep their
 * runs.
 */
const inverting = scenario("eviction").map((run): Run => {
  const tab = 0;
  const lose: Op = run.blocked ? { k: "reload", tab, back: true, held: false } : { k: "evict", back: true };
  // Each store takes no tap until it is ready, so the person waits for it.
  const on: Op[] = [{ k: "settle" }, { k: "open", tab, room: PLAYER_ROOMS[0] }, { k: "tap", tab }, { k: "run", steps: 40 }, { k: "run", steps: 40 }];
  // The new store sends nothing until the person turns alerts on in it, since it revokes the subscription it does not know.
  const after: Op[] = [lose, ...on, ...run.ops];
  const lateness = [1_000, ...run.lateness];
  // Eviction runs draw no prompt, so their first coin is free to choose.
  if (run.coins[0]) {
    const second: Op[] = [{ k: "open", tab, room: PLAYER_ROOMS[1] }, { k: "run", steps: 40 }];
    return { ...run, ops: [...on, ...second, ...after], closeAtPuts: [2, ...run.closeAtPuts.filter((n) => n > 2)], lateness };
  }
  return { ...run, ops: [...on, ...after], closeAtPuts: [1, ...run.closeAtPuts.filter((n) => n !== 1)], lateness };
});
if (KINDS.includes("eviction"))
  test("eviction: a lost store's first PUT lands after the next store's, or before it, the clock stepped back between, and only the listed rooms' rows are let go", async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), inverting, (s, run) => play(s, run)),
      { numRuns: Math.ceil(RUNS / 3), timeout: 20_000, ...replay },
    );
  });

test("the runs reached every case the model is for", () => {
  if (process.env.TURN_ALERTS_MODEL_REACH === "1") console.log("model reach", JSON.stringify(reached));
  // A model whose runs never turn alerts off, land a request late, or refuse one below a tombstone proves nothing (TA-B-OPUS-08, 11, 12).
  if (KINDS.length === 6 && !process.env.TURN_ALERTS_MODEL_SEED) for (const [what, count] of Object.entries(reached)) assert.ok(count > 0, `the runs reached ${what} ${count} times`);
});
