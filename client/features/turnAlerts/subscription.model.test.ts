import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { bytesToBase64Url, createTurnAlerts, RouteError, type Keep, type PushPlatform, type PushRegistration, type PushSub, type Role, type TurnAlerts } from "./subscription.ts";

/*
 * A model of this browser's turn alerts across its tabs (TURNALERTB rounds
 * 3 to 5, the bug class of cross-tab and late-completion races, and of
 * storage taken to land, to lock, and to land in order): two or three
 * tabs, each with its own controller and page, share one storage, one
 * lock, one push subscription and one server. Random sequences of taps on
 * and off, room opens as a player and as the DM, Leave room, Home's
 * Forget, a tab's closing, the worker's renewal in its two steps, one
 * renewal at a time, the server's key change, and the device's clock
 * standing still or stepping back, run with every await the fakes answer
 * paused and resumed in any order (fast-check's scheduler), the person
 * acting while work is paused. Each kind of run is its own property, with
 * TURN_ALERTS_MODEL_RUNS runs (TA-B-OPUS-10).
 *
 * Four kinds of run:
 * - plain: every write reaches every tab at once, with a storage event to
 *   each other tab. Once all has settled, the result must follow from the
 *   order the person acted in. The subscription exists exactly when the
 *   newest tap was on, and the stored switch, the records and every tab's
 *   switch say the same. The listed rooms are those opened as a player, or
 *   tapped on in as one, whatever the switch said, and not left or
 *   forgotten since. While on, the rooms whose row holds the live
 *   subscription are exactly those (a row under a dropped endpoint alerts
 *   nobody, and dies at the push service's 410). No room left keeps a row
 *   record. A tap on whose tab closed before its turning on ended may end
 *   either way, so then only agreement is asked for.
 * - late: each write lands in its own tab at once and reaches storage and
 *   the other tabs only at a landing of its tab's writes, or as the run
 *   settles, each tab's writes in their order but the tabs' in any order,
 *   so a write can land after a newer one, with a storage event to each
 *   other tab that it changed. Once every write has landed, every event
 *   been heard and all work drained, the subscription, the stored switch,
 *   every tab's switch and the records agree, the live rows are the listed
 *   rooms while on, and no room left keeps a row record. Half these runs
 *   keep the clock moving on, by a second or by a millisecond at each of
 *   the person's actions, and there the records never say on where the
 *   person's newest tap was off, nor list a room the person left last,
 *   from a tab however far behind, and where every two taps are ordered
 *   they say what the person did.
 * - failing storage: one tab whose storage refuses writes at random. Its
 *   own choices must still hold: the subscription follows the newest tap,
 *   and while on the live rows are the rooms enrolled.
 * - refusals: the prompt denied, the config read off or unknown, a room
 *   where this device is no longer a player, a 429, a subscribe refused. A
 *   newest tap off still means no subscription, a subscription means the
 *   switch reads on, and the stored switch agrees with the records.
 * In plain and late runs, whatever the clock does, the person's newest tap,
 * and the newest Open or Leave of each room, decides where its tab had
 * received every earlier write. A tab can close as it sends a PUT, and a
 * closed tab's requests reach the server only as the run settles, after
 * what the open tabs sent (TURNALERTB-SOL-09).
 * In every run: no tab ends the newest tap of a page still open, no row for
 * a room this device is the DM in, a device that never turned alerts on
 * sends the server no request, and every call of a tab still open ends.
 */

const PLAYER_ROOMS = ["ROOM0001", "ROOM0002", "ROOM0003"] as const;
const DM_ROOM = "ROOMDM01";
const GONE_ROOM = "ROOM0003";
const ROLE_OF = (room: string): Role => (room === DM_ROOM ? "dm" : "player");
const SWITCH_KEY = "raccoon.turnAlerts";
const TAP_PREFIX = "raccoon.turnAlerts.tap.";
const ROOM_PREFIX = "raccoon.turnAlerts.room.";
const ROW_PREFIX = "raccoon.turnAlerts.row.";
const ENDPOINT_PREFIX = "raccoon.turnAlerts.endpoint.";
/** The single keys the controller kept before round 5, read so the model runs against that controller too. */
const OLD_TAP_KEY = "raccoon.turnAlerts.tap";
const OLD_CLEANUP_KEY = "raccoon.turnAlerts.cleanup";
const KEYS = [bytesToBase64Url(new Uint8Array(65).fill(4)), bytesToBase64Url(new Uint8Array(65).fill(9))];

type Mode = "plain" | "late" | "failing" | "refusals";
type Op =
  | { k: "open"; tab: number; room: string }
  | { k: "home"; tab: number }
  | { k: "tap"; tab: number }
  | { k: "leave"; tab: number }
  | { k: "forget"; tab: number; room: string }
  | { k: "close"; tab: number }
  | { k: "both"; tab: number; other: number }
  | { k: "behind"; tab: number; other: number; room: string; leave: boolean }
  | { k: "land"; tab: number; count: number }
  | { k: "renew" }
  | { k: "key" }
  | { k: "clock"; by: number; still: number }
  | { k: "run"; steps: number }
  | { k: "settle" };

const op = (tabs: number, mode: Mode, clock: Clock): fc.Arbitrary<Op> => {
  const coarse = clock === "coarse";
  // With the clock a millisecond a step, writes stay on their way longer, so the person acts more often in a tab behind the others.
  const tight = clock === "tight";
  const tab = fc.integer({ min: 0, max: tabs - 1 });
  const choices: fc.WeightedArbitrary<Op>[] = [
    { weight: 3, arbitrary: fc.record({ k: fc.constant("open" as const), tab, room: fc.constantFrom(...PLAYER_ROOMS, DM_ROOM) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("home" as const), tab }) },
    { weight: tight ? 10 : 4, arbitrary: fc.record({ k: fc.constant("tap" as const), tab }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("leave" as const), tab }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant("forget" as const), tab, room: fc.constantFrom(...PLAYER_ROOMS) }) },
    { weight: 1, arbitrary: fc.constant({ k: "renew" as const }) },
    { weight: 1, arbitrary: fc.constant({ k: "key" as const }) },
    // The clock moves on or steps back, and stands still for the next few actions: more often where writes land late, where two tabs can then make records at one moment unseen by each other.
    { weight: !coarse ? 0 : mode === "late" ? 5 : 2, arbitrary: fc.record({ k: fc.constant("clock" as const), by: fc.oneof(fc.constant(0), fc.integer({ min: -3000, max: -1 })), still: fc.integer({ min: 1, max: mode === "late" ? 8 : 3 }) }) },
    { weight: tight ? 8 : 4, arbitrary: fc.record({ k: fc.constant("run" as const), steps: fc.integer({ min: 1, max: 12 }) }) },
    { weight: tight ? 1 : 2, arbitrary: fc.constant({ k: "settle" as const }) },
  ];
  if (tabs > 1) choices.push({ weight: 1, arbitrary: fc.record({ k: fc.constant("close" as const), tab }) });
  // Taps in two tabs at one moment of a coarse clock, before either tab has seen the other's.
  if (tabs > 1 && mode === "late" && coarse) choices.push({ weight: 2, arbitrary: fc.record({ k: fc.constant("both" as const), tab, other: tab }).filter((o) => o.tab !== o.other) });
  /*
   * The person acts in a tab behind another: alerts turned on in one tab and
   * heard everywhere, then off and on again in another, whose writes are
   * still on their way when the first taps off. Or a room opened in one tab
   * and heard everywhere, then opened in another after other work there, its
   * writes on their way when the first leaves it.
   */
  if (tabs > 1 && tight) choices.push({ weight: 5, arbitrary: fc.record({ k: fc.constant("behind" as const), tab, other: tab, room: fc.constantFrom(...PLAYER_ROOMS), leave: fc.boolean() }).filter((o) => o.tab !== o.other) });
  // A tab's oldest writes on their way reach storage and the other tabs.
  if (mode === "late") choices.push({ weight: tight ? 1 : 4, arbitrary: fc.record({ k: fc.constant("land" as const), tab, count: fc.integer({ min: 1, max: 3 }) }) });
  return fc.oneof(...choices.filter((c) => c.weight > 0));
};

/**
 * How the device's clock moves: a second at each of the person's actions,
 * a millisecond (the least a clock that moves on gives between two of them,
 * the work's writes between them sharing it), or coarse, standing still
 * and stepping back. Half the late runs move on, a quarter each way, so
 * the person's order can be asked for there.
 */
type Clock = "moving" | "tight" | "coarse";
const clockOf = (mode: Mode): fc.Arbitrary<Clock> =>
  mode === "late" ? fc.oneof({ weight: 1, arbitrary: fc.constant<Clock>("moving") }, { weight: 1, arbitrary: fc.constant<Clock>("tight") }, { weight: 2, arbitrary: fc.constant<Clock>("coarse") }) : fc.constant<Clock>("coarse");
const scenario = (mode: Mode) =>
  fc.tuple(mode === "failing" ? fc.constant(1) : fc.integer({ min: 2, max: 3 }), clockOf(mode)).chain(([tabs, clock]) =>
    fc.record({
      mode: fc.constant(mode),
      tabs: fc.constant(tabs),
      clock: fc.constant(clock),
      ops: fc.array(op(tabs, mode, clock), { minLength: 8, maxLength: 50 }),
      // Answers drawn in turn: a coin per write or prompt, a die per config read or PUT.
      coins: fc.array(fc.boolean(), { minLength: 1, maxLength: 40 }),
      // The tab that sends the run's nth PUT closes as it goes, its PUT still on the wire (TURNALERTB-SOL-09).
      closeAtPut: tabs > 1 ? fc.option(fc.integer({ min: 1, max: 6 }), { nil: null }) : fc.constant(null),
      dice: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 40 }),
    }),
  );

/** How often the generated runs reached what the model is for, checked once every kind has run (TA-B-OPUS-08, 11, 12). */
const reached = {
  turnOffs: 0,
  liveRenewals: 0,
  liveKeyChanges: 0,
  actedDuringWork: 0,
  lateRuns: 0,
  failedWrites: 0,
  refusals: 0,
  /** A write that reached storage after a write made after it. */
  lateAfterNewer: 0,
  /** Two taps, or two records of one room, made at the same moment. */
  ties: 0,
  backSteps: 0,
  /** Two taps, or two records of one room, neither of which dominates the other. */
  undominatedPairs: 0,
  closes: 0,
  /** A tap ended by another tab, its lock found free. */
  endedByFreeLock: 0,
  /** The person's newest tap an off, made in a tab that had not yet received every earlier write, with the clock moving on by a millisecond a step. */
  staleLaterOffs: 0,
  /** The same for a Leave or Forget, the person's newest action in its room. */
  staleLaterLeaves: 0,
  /** The person's newest tap made in a tab that had received every earlier write, in a run whose clock stood still or stepped back. */
  freshWithCoarseClock: 0,
  /** A DELETE sent while a PUT's mark for its room stood, which keeps the row unknown for a minute. */
  deletesBesideMarks: 0,
  /** A PUT that reached the server after a DELETE of its room sent after it (TURNALERTB-SOL-09). */
  putsAfterDeletes: 0,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Run = { mode: Mode; tabs: number; clock: Clock; ops: readonly Op[]; coins: readonly boolean[]; dice: readonly number[]; closeAtPut: number | null };
type Stamped = { seq: number; at: number; yes: boolean };
const dominates = (r: { seq: number; at: number }, o: { seq: number; at: number }) => r.seq > o.seq && r.at > o.at;
/** The model's own reading of records, apart from the controller's: yes exactly when one yes dominates every no. */
const decides = (records: readonly Stamped[]): boolean | null => (records.length === 0 ? null : records.some((r) => r.yes && records.every((n) => n.yes || dominates(r, n))));

/** What storage says, read by the model: the round 5 records, or the single keys before them. */
function readStorage(map: ReadonlyMap<string, string>) {
  const json = (raw: string | undefined): Record<string, unknown> | null => {
    try {
      const v: unknown = JSON.parse(raw ?? "null");
      return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const old = json(map.get(OLD_TAP_KEY));
  const taps: Stamped[] = [];
  const rooms = new Map<string, Stamped[]>();
  const rowRecords = new Map<string, { seq: number; at: number; endpoint: unknown }[]>();
  const oldRooms: string[] = [];
  const oldRows: string[] = [];
  for (const [key, raw] of map) {
    const v = json(raw);
    if (key.startsWith(TAP_PREFIX) && v && typeof v.on === "boolean") taps.push({ seq: v.seq as number, at: v.at as number, yes: v.on });
    for (const [prefix, into] of [
      [ROOM_PREFIX, "room"],
      [ROW_PREFIX, "row"],
    ] as const) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const dot = rest.lastIndexOf(".");
      if (dot <= 0) {
        (into === "room" ? oldRooms : oldRows).push(rest);
        continue;
      }
      const room = rest.slice(0, dot);
      if (into === "room" && v && typeof v.open === "boolean") rooms.set(room, [...(rooms.get(room) ?? []), { seq: v.seq as number, at: v.at as number, yes: v.open }]);
      if (into === "row" && v) rowRecords.set(room, [...(rowRecords.get(room) ?? []), { seq: v.seq as number, at: v.at as number, endpoint: v.endpoint }]);
    }
  }
  if (old) {
    const cleanup = JSON.parse(map.get(OLD_CLEANUP_KEY) ?? "[]") as string[];
    const listed = oldRooms.sort();
    return { wantsOn: typeof old.on === "boolean" ? old.on : null, listed, leftRows: [...new Set([...cleanup, ...oldRows.filter((room) => !listed.includes(room))])].sort() };
  }
  const listed = [...rooms]
    .filter(([, records]) => decides(records) === true)
    .map(([room]) => room)
    .sort();
  /** A room's row as the records say: null for none, the one value all of them hold, or unknown where they disagree. */
  const rowOf = (room: string) => {
    const values = new Set((rowRecords.get(room) ?? []).map((r) => r.endpoint));
    if (values.size === 0) return null;
    return values.size === 1 ? [...values][0] : "unknown";
  };
  return { wantsOn: decides(taps), listed, leftRows: [...rowRecords.keys()].filter((room) => rowOf(room) !== null && !listed.includes(room)).sort() };
}

async function play(s: fc.Scheduler, run: Run): Promise<void> {
  const { mode, tabs, ops } = run;
  let coin = 0;
  const flip = () => run.coins[coin++ % run.coins.length]!;
  let die = 0;
  /** A die for each config read, PUT or subscribe. Once they run out every answer is a good one, since tabs that each hear a server's flapping config follow it, and one another, for as long as it flaps. */
  const roll = () => (die < run.dice.length ? run.dice[die++]! : 5);
  const later = <T>(effect: () => T): Promise<T> => s.schedule(Promise.resolve()).then(effect);
  let refused = 0;
  let stopped = 0;
  let endedByFreeLock = 0;
  /** Taps ended by another tab while the page that made them was still open, and that page's newest. */
  let openTapEnded = 0;
  const newestTapOf: (string | null)[] = Array.from({ length: tabs }, () => null);

  // ---- the tabs that are open, and what a closed one's answers become: nothing
  const closed: boolean[] = Array.from({ length: tabs }, () => false);
  const closing: (() => void)[] = [];
  const whenClosed = Array.from({ length: tabs }, (_, i) => new Promise<void>((resolve) => (closing[i] = resolve)));
  const never = new Promise<never>(() => undefined);
  /** An answer for a tab, which a tab closed meanwhile never gets. The request itself still reached the browser or the server. */
  const answerTo =
    (tab: number) =>
    <T>(p: Promise<T>): Promise<T> =>
      closed[tab] ? never : p.then((v) => (closed[tab] ? never : v), (err: unknown) => (closed[tab] ? never : Promise.reject(err)));

  // ---- storage: one shared store, and each tab's view of it
  const shared = new Map<string, string>();
  const views = Array.from({ length: tabs }, () => new Map<string, string>());
  /** Each tab's writes still on their way to storage, oldest first, with when each was made. */
  const pending: [string, string | null, number][][] = Array.from({ length: tabs }, () => []);
  let writesMade = 0;
  let newestLanded = 0;
  const maker = new Map<string, number>();
  const madeRecords: (Stamped & { group: string })[] = [];
  const put = (map: Map<string, string>, key: string, value: string | null) => void (value === null ? map.delete(key) : map.set(key, value));
  const pages: { on: boolean; saved: boolean; room: string | null; alerts: TurnAlerts }[] = [];
  /** Another tab hears a change of storage, as a `storage` event, and follows it as browser.ts and settings.ts do. */
  const heard = (tab: number, key: string, value: string | null) => {
    if (closed[tab]) return;
    const page = pages[tab]!;
    if (key === SWITCH_KEY) {
      page.on = value === "on";
      page.saved = true;
    }
    const follow = (page.alerts as { reconcile?: () => Promise<unknown> }).reconcile;
    if (follow && (key === SWITCH_KEY || (value !== null && (key.startsWith(TAP_PREFIX) || key.startsWith(ROOM_PREFIX) || key.startsWith(ENDPOINT_PREFIX))))) call(tab, follow.call(page.alerts));
  };
  const land = (from: number, key: string, value: string | null) => {
    if ((shared.get(key) ?? null) === value) return;
    put(shared, key, value);
    for (let t = 0; t < tabs; t++) {
      // A tab whose own write to the key is on its way keeps its own, which lands after.
      if (t === from || pending[t]!.some(([k]) => k === key)) continue;
      if ((views[t]!.get(key) ?? null) === value) continue;
      put(views[t]!, key, value);
      heard(t, key, value);
    }
  };
  const publishNext = (tab: number) => {
    const next = pending[tab]!.shift();
    if (!next) return;
    const [key, value, made] = next;
    if (newestLanded > made) reached.lateAfterNewer++;
    newestLanded = Math.max(newestLanded, made);
    land(tab, key, value);
  };
  const noteRecord = (tab: number, key: string, value: string) => {
    let v: { seq?: unknown; at?: unknown; on?: unknown; open?: unknown };
    try {
      v = JSON.parse(value) as typeof v;
    } catch {
      return;
    }
    if (typeof v !== "object" || v === null) return;
    if (!maker.has(key)) {
      maker.set(key, tab);
      if (key.startsWith(TAP_PREFIX)) newestTapOf[tab] = key;
      const yes = typeof v.on === "boolean" ? v.on : v.open;
      if (typeof v.seq === "number" && typeof v.at === "number" && typeof yes === "boolean") madeRecords.push({ group: key.startsWith(TAP_PREFIX) ? "tap" : key.slice(0, key.lastIndexOf(".")), seq: v.seq, at: v.at, yes });
    } else if (key.startsWith(TAP_PREFIX) && maker.get(key) !== tab && v.on === false) {
      endedByFreeLock++;
      reached.endedByFreeLock++;
      // A page's older tap may be ended by a tab that has not yet seen its newer one, which outranks it whatever it ends as.
      if (!closed[maker.get(key)!] && newestTapOf[maker.get(key)!] === key) openTapEnded++;
    }
  };
  const keepFor = (tab: number): Keep => ({
    get: (key) => views[tab]!.get(key) ?? null,
    set(key, value) {
      if (closed[tab]) return true;
      if (mode === "failing" && flip()) {
        reached.failedWrites++;
        return false;
      }
      if (value !== null) noteRecord(tab, key, value);
      put(views[tab]!, key, value);
      const made = ++writesMade;
      if (mode === "late") pending[tab]!.push([key, value, made]);
      else {
        newestLanded = made;
        land(tab, key, value);
      }
      return true;
    },
    keys: (prefix) => [...views[tab]!.keys()].filter((key) => key.startsWith(prefix)),
  });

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
  const regFor = (tab: number): PushRegistration => {
    const answer = answerTo(tab);
    return {
      subscription: () => answer(later(() => browser.sub)),
      subscribe: (key) =>
        answer(
          later(() => {
            const text = bytesToBase64Url(key);
            if (mode === "refusals" && roll() === 1) {
              refused++;
              throw Object.assign(new Error("refused"), { name: "NotAllowedError" });
            }
            // Chrome refuses a new key over a live subscription.
            if (browser.sub && browser.sub.made !== text) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" });
            browser.sub ??= new Sub(text);
            return browser.sub;
          }),
        ),
      update: () => answer(later(() => undefined)),
      unregister: () =>
        answer(
          later(() => {
            browser.registered = false;
            return true;
          }),
        ),
    };
  };
  const platformFor = (tab: number): PushPlatform => {
    const answer = answerTo(tab);
    return {
      permission: () => "granted",
      requestPermission: () =>
        answer(
          later(() => {
            if (mode !== "refusals" || !flip()) return "granted" as const;
            reached.refusals++;
            refused++;
            return "denied" as const;
          }),
        ),
      registration: () => answer(later(() => (browser.registered ? regFor(tab) : null))),
      register: () =>
        answer(
          later(() => {
            browser.registered = true;
            return regFor(tab);
          }),
        ),
    };
  };

  // ---- the server: this device's session's rows, room by room
  let key = 0;
  const rows = new Map<string, string>();
  let requests = 0;
  /** Each request's place in the order sent, and the newest DELETE of each room to reach the server. */
  let sends = 0;
  const deleted = new Map<string, number>();
  const move = (from: string | undefined, to: string) => {
    for (const [room, endpoint] of rows) if (from !== undefined && endpoint === from) rows.set(room, to);
  };
  /**
   * A request reaches the server at its step, but one whose tab closed
   * before then reaches it only as the run settles, after what the open
   * tabs sent meanwhile, as a dying tab's request can still be on the wire
   * (TURNALERTB-SOL-09).
   */
  const strays: (() => void)[] = [];
  let putsSent = 0;
  /** A tab's closing, set with the person's actions below. */
  let closeTab: (tab: number) => void = () => undefined;
  const reach =
    (tab: number) =>
    <T>(effect: () => T): Promise<T> =>
      later(() => {
        if (!closed[tab]) return effect();
        strays.push(effect);
        return undefined as T;
      });
  const serverFor = (tab: number) => {
    const answer = answerTo(tab);
    const arrive = reach(tab);
    return {
      config: () =>
        answer(
          later((): ServerAlerts => {
            const d = mode === "refusals" ? roll() : 5;
            if (d === 0 || d === 1) {
              refused++;
              return d === 0 ? { kind: "off" } : { kind: "unknown" };
            }
            return { kind: "on", key: KEYS[key]! };
          }),
        ),
      put: (roomId: string, body: TurnAlertSubscription) => {
        requests++;
        const sent = ++sends;
        if (++putsSent === run.closeAtPut) closeTab(tab);
        return answer(
          arrive(() => {
            if (mode === "refusals" && (roomId === GONE_ROOM || roll() === 0)) {
              refused++;
              throw new RouteError(roomId === GONE_ROOM ? "gone" : "other");
            }
            if ((deleted.get(roomId) ?? 0) > sent) reached.putsAfterDeletes++;
            move(body.replaces, body.endpoint);
            rows.set(roomId, body.endpoint);
          }),
        );
      },
      remove: (roomId: string) => {
        requests++;
        const sent = ++sends;
        if ([...views[tab]!].some(([k, raw]) => k.startsWith(`${ROW_PREFIX}${roomId}.`) && raw.includes('"sent":true'))) reached.deletesBesideMarks++;
        return answer(
          arrive(() => {
            deleted.set(roomId, sent);
            rows.delete(roomId);
          }),
        );
      },
      renew: (body: TurnAlertSubscription & { replaces: string }) => {
        requests++;
        return answer(arrive(() => move(body.replaces, body.endpoint)));
      },
    };
  };

  // ---- one lock for every tab, granted in the order asked, as Web Locks grants an exclusive one and lets go of a closed tab's, and each tap's own lock
  let held: Promise<unknown> = Promise.resolve();
  const exclusiveFor =
    (tab: number) =>
    <T>(work: () => Promise<T>): Promise<T> => {
      const run = held.then(() => (closed[tab] ? never : Promise.race([work(), whenClosed[tab]!.then(() => never)])));
      held = Promise.race([run, whenClosed[tab]!]).catch(() => undefined);
      return run;
    };
  const tapHolders = new Map<string, number>();
  const tapLocksFor = (tab: number) => ({
    hold(id: string) {
      if (closed[tab]) return () => undefined;
      tapHolders.set(id, tab);
      return () => void (tapHolders.get(id) === tab && tapHolders.delete(id));
    },
    free: (id: string) => answerTo(tab)(Promise.resolve(!tapHolders.has(id))),
  });

  let clock = 1_000_000;
  /** The latest the clock has read. */
  let peak = clock;
  /** How many more actions the clock stands still for. */
  let still = 0;
  let clockOps = 0;
  let ids = 0;
  // ---- the tabs: each page keeps its own reading of the switch, which another tab's change reaches as storage does
  for (let i = 0; i < tabs; i++) {
    const keep = keepFor(i);
    const page = { on: false, saved: true, room: null as string | null, alerts: null as unknown as TurnAlerts };
    page.alerts = createTurnAlerts({
      platform: platformFor(i),
      server: serverFor(i),
      keep,
      exclusive: exclusiveFor(i),
      tapLocks: tapLocksFor(i),
      tapId: () => `t${i}n${ids++}`,
      now: () => clock,
      setting: {
        get: () => page.on,
        set: (on) => {
          page.saved = keep.set(SWITCH_KEY, on ? "on" : null);
          page.on = on;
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
  /** The newest tap was a tap on whose tab closed before its turning on ended, which may then end either way. */
  let unsure = false;
  const listed = new Set<string>();
  /** The rooms the person left or forgot last, whatever was listed. */
  const left = new Set<string>();
  let renewing = false;
  const calls = Array.from({ length: tabs }, () => 0);
  const settledCalls = Array.from({ length: tabs }, () => 0);
  let open = 0;
  function call(tab: number, p: Promise<unknown>): Promise<unknown> {
    open++;
    calls[tab]!++;
    return p
      .then((outcome) => {
        if ((outcome as { kind?: string } | undefined)?.kind === "stopped") stopped++;
      })
      .catch(() => undefined)
      .finally(() => {
        open--;
        settledCalls[tab]!++;
      });
  }
  const acted = () => {
    if (open > 0) reached.actedDuringWork++;
  };
  /** Whether the tab had received every write made before now, which only the late runs hold back. */
  const fresh = (tab: number) => pending.every((p, t) => t === tab || p.length === 0);
  /** The person's newest tap, and in each room the person's newest action there, with whether its tab had received every earlier write. */
  let newestTap: { on: boolean; fresh: boolean } | null = null;
  const newestInRoom = new Map<string, { open: boolean; fresh: boolean }>();
  const actOnRoom = (tab: number, room: string, open: boolean) => {
    newestInRoom.set(room, { open, fresh: fresh(tab) });
    if (open) {
      listed.add(room);
      left.delete(room);
    } else {
      listed.delete(room);
      left.add(room);
    }
  };

  /** How many landings of each tab's writes are waiting their step. */
  const landing = Array.from({ length: tabs }, () => 0);
  /** Steps answered while settling, which a run that never settles, as tabs that wake each other for ever, runs past (TURNALERTB-SOL-11). */
  let settleSteps = 0;
  /**
   * Lands every write on its way, each tab's in order and the tabs' in any
   * order, and answers every await, until nothing is left waiting. It fails
   * past its budget of steps, so a run that would never settle fails with
   * its seed and lets the process go, where fast-check's own timeout leaves
   * it running.
   */
  const settle = async () => {
    for (;;) {
      for (let t = 0; t < tabs; t++)
        while (landing[t]! < pending[t]!.length) {
          landing[t]!++;
          void later(() => {
            landing[t]!--;
            publishNext(t);
          });
        }
      while (s.count() > 0) {
        if (++settleSteps > SETTLE_STEPS) throw new Error(`the run did not settle within ${SETTLE_STEPS} steps`);
        await s.waitOne();
      }
      await flush();
      if (s.count() > 0 || pending.some((p) => p.length > 0)) continue;
      if (strays.length === 0) return;
      for (const effect of strays.splice(0)) {
        try {
          effect();
        } catch {
          // A refusal no tab hears.
        }
      }
    }
  };

  let newestOn: { tab: number; done: boolean } | null = null;
  /** A tab closed with calls of its own still under way. */
  let abandoned = false;
  closeTab = (tab) => {
    if (closed[tab] || closed.filter((c) => !c).length < 2) return;
    reached.closes++;
    closed[tab] = true;
    for (const [id, holder] of tapHolders) if (holder === tab) tapHolders.delete(id);
    closing[tab]!();
    if (newestOn?.tab === tab && !newestOn.done) unsure = true;
    if (settledCalls[tab]! < calls[tab]!) abandoned = true;
  };
  const expanded = ops.flatMap((o): Op[] =>
    o.k === "behind"
      ? o.leave
        ? [
            { k: "open", tab: o.tab, room: o.room },
            { k: "settle" },
            { k: "open", tab: o.other, room: PLAYER_ROOMS.find((r) => r !== o.room)! },
            { k: "run", steps: 12 },
            { k: "open", tab: o.other, room: o.room },
            { k: "leave", tab: o.tab },
          ]
        : [
            { k: "open", tab: o.tab, room: o.room },
            { k: "open", tab: o.other, room: o.room },
            { k: "tap", tab: o.tab },
            { k: "settle" },
            { k: "tap", tab: o.other },
            { k: "run", steps: 12 },
            { k: "tap", tab: o.other },
            { k: "tap", tab: o.tab },
          ]
      : o.k === "both"
      ? [
          { k: "clock", by: 0, still: 2 },
          { k: "tap", tab: o.tab },
          { k: "tap", tab: o.other },
        ]
      : [o],
  );
  for (const o of expanded) {
    if (o.k === "both" || o.k === "behind") continue;
    if (o.k === "clock") {
      // A moment no record has yet, or one some already passed, which the next few actions share, as a coarse clock gives (a privacy mode rounds it to 100 ms).
      clock += o.by === 0 ? 1_000 : o.by;
      peak = Math.max(peak, clock);
      still = o.still;
      clockOps++;
      if (o.by < 0) reached.backSteps++;
      continue;
    }
    if (o.k === "settle") {
      await settle();
      continue;
    }
    if (o.k === "land") {
      for (let i = 0; i < o.count; i++) publishNext(o.tab);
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
        void later(() => move(old, now)).finally(() => (renewing = false));
      }
      continue;
    }
    if (o.k === "key") {
      if (browser.sub) reached.liveKeyChanges++;
      key = 1 - key;
      continue;
    }
    if (closed[o.tab]) continue;
    // The person acts one step at a time, and the device's clock moves with them, unless it stands still.
    if (still > 0) still--;
    else clock += run.clock === "tight" ? 1 : 1_000;
    peak = Math.max(peak, clock);
    const page = pages[o.tab]!;
    if (o.k === "close") {
      closeTab(o.tab);
      continue;
    }
    if (o.k === "open") {
      acted();
      page.room = o.room;
      call(o.tab, page.alerts.dropIfOff());
      if (ROLE_OF(o.room) === "player") {
        // Listed whatever the switch says (TURNALERTB-SOL-10).
        actOnRoom(o.tab, o.room, true);
        call(o.tab, page.alerts.sync(o.room));
      }
    } else if (o.k === "home") {
      acted();
      page.room = null;
      call(o.tab, page.alerts.dropIfOff());
    } else if (o.k === "tap") {
      if (page.room === null) continue;
      acted();
      const role = ROLE_OF(page.room);
      unsure = false;
      newestTap = { on: !page.on, fresh: fresh(o.tab) };
      if (page.on) {
        reached.turnOffs++;
        wantOn = false;
        newestOn = null;
        call(o.tab, page.alerts.turnOff(page.room, role));
      } else {
        wantOn = true;
        tappedOn = true;
        if (role === "player") actOnRoom(o.tab, page.room, true);
        const mine = { tab: o.tab, done: false };
        newestOn = mine;
        void call(o.tab, page.alerts.turnOn(page.room, role)).then(() => (mine.done = true));
      }
    } else if (o.k === "leave") {
      if (page.room === null || ROLE_OF(page.room) !== "player") continue;
      acted();
      actOnRoom(o.tab, page.room, false);
      call(o.tab, page.alerts.forget(page.room));
      page.room = null;
    } else {
      if (page.room !== null) continue;
      acted();
      actOnRoom(o.tab, o.room, false);
      call(o.tab, page.alerts.forget(o.room));
    }
  }
  await settle();
  /*
   * A tab that closed during its work may leave what no storage event
   * reports, as its tap on with the switch off, a subscription it dropped
   * before it could write so, or a PUT that reaches the server after
   * another tab's DELETE, so the person goes on in another tab, a minute
   * later, whose room open finds it. Only then, so that the follow of a
   * storage event, and no extra room open, is what every other run relies
   * on.
   */
  if (closed.some((c) => c) && (abandoned || (readStorage(shared).wantsOn === true && shared.get(SWITCH_KEY) !== "on"))) {
    const t = closed.findIndex((c) => !c);
    const room = PLAYER_ROOMS[0];
    // A minute past every moment the clock has read, a step back since included, and the server answering well by then.
    clock = peak + 61_000;
    die = run.dice.length;
    actOnRoom(t, room, true);
    call(t, pages[t]!.alerts.sync(room));
    await settle();
  }
  for (let t = 0; t < tabs; t++) if (!closed[t]) assert.equal(settledCalls[t], calls[t], "every call of a tab still open ends once every await has been answered");
  if (mode === "late") reached.lateRuns++;

  // ---- what the runs reached
  const groups = new Map<string, typeof madeRecords>();
  for (const r of madeRecords) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  for (const records of groups.values())
    for (let i = 0; i < records.length; i++)
      for (let j = i + 1; j < records.length; j++) {
        const [a, b] = [records[i]!, records[j]!];
        if (a.at === b.at) reached.ties++;
        if (!dominates(a, b) && !dominates(b, a)) reached.undominatedPairs++;
      }

  const stored = readStorage(shared);
  // TURN_ALERTS_MODEL_DEBUG=1 with a replay's seed and path prints the run and what it ended in.
  if (process.env.TURN_ALERTS_MODEL_DEBUG === "1") console.log("model run", JSON.stringify({ ops: expanded, wantOn, listed: [...listed], left: [...left], unsure, closed, stored, shared: [...shared], rows: [...rows], sub: browser.sub?.endpoint }));
  const sorted = (rooms: Iterable<string>) => [...rooms].sort();
  const live = () => sorted([...rows].filter(([, endpoint]) => endpoint === browser.sub?.endpoint).map(([room]) => room));
  const switchOn = shared.get(SWITCH_KEY) === "on";
  const intent = stored.wantsOn ?? switchOn;
  const openPages = pages.filter((_, t) => !closed[t]);

  if (mode === "plain") {
    if (!unsure) {
      assert.equal(browser.sub !== null, wantOn, "the subscription exists exactly when the newest tap was on");
      assert.equal(switchOn, wantOn, "the stored switch is the newest tap");
      assert.equal(intent, wantOn, "the records say the newest tap");
    }
    assert.equal(browser.sub !== null, intent, "the subscription agrees with the records");
    assert.equal(switchOn, intent, "the stored switch agrees with the records");
    for (const p of openPages) assert.equal(p.on, switchOn, "every tab's switch reads as stored");
    assert.deepEqual(stored.listed, sorted(listed), "the listed rooms are the rooms opened as a player, or tapped on in, and not left since");
    for (const room of left) assert.ok(!stored.listed.includes(room), "a room the person left last is not listed");
    if (intent) assert.deepEqual(live(), stored.listed, "while on, every listed room has a row under the live subscription, and no other room does");
    assert.deepEqual(stored.leftRows, [], "with every request answered, no room left keeps a row record");
  } else if (mode === "late") {
    for (let t = 0; t < tabs; t++) if (!closed[t]) assert.deepEqual(sorted(views[t]!.keys()), sorted(shared.keys()), "every write has reached every tab");
    assert.equal(browser.sub !== null, intent, "the subscription agrees with the records");
    assert.equal(switchOn, intent, "the stored switch agrees with the records");
    for (const p of openPages) assert.equal(p.on, switchOn, "every tab's switch reads as stored");
    if (intent) assert.deepEqual(live(), stored.listed, "while on, the live rows are the listed rooms");
    assert.deepEqual(stored.leftRows, [], "with every request answered, no room left keeps a row record");
    if (clockOps === 0) {
      // A later tap off or Leave prevails, from a tab however far behind, once the clock moves on by a millisecond or more between the person's actions (D-261128-420).
      if (intent && !unsure) assert.equal(wantOn, true, "with the clock moving on, the records never say on where the newest tap was off");
      for (const room of left) assert.ok(!stored.listed.includes(room), "with the clock moving on, a room the person left last is not listed");
      if (run.clock === "tight" && newestTap && !newestTap.on && !newestTap.fresh) reached.staleLaterOffs++;
      if (run.clock === "tight" && [...newestInRoom.values()].some((a) => !a.open && !a.fresh)) reached.staleLaterLeaves++;
      const made = groups.get("tap") ?? [];
      const ordered = made.every((a) => made.every((b) => a === b || dominates(a, b) || dominates(b, a)));
      if (ordered && !unsure && stopped === 0 && endedByFreeLock === 0) assert.equal(intent, wantOn, "where every two taps are ordered, the records say the newest tap");
    }
  } else if (mode === "failing") {
    assert.equal(browser.sub !== null, wantOn, "with storage refusing writes, the subscription still follows the newest tap");
    if (wantOn) assert.deepEqual(live(), sorted(listed), "with storage refusing writes, the live rows are still the rooms enrolled");
  } else {
    // A closed tab's tap on is ended by the next room open whose config read answers, which a refusal can put off.
    if (!unsure) assert.equal(switchOn, intent, "the stored switch agrees with the records, whatever was refused");
    if (!wantOn) assert.equal(browser.sub, null, "a newest tap off leaves no subscription, whatever was refused");
    if (browser.sub !== null) assert.equal(switchOn, true, "a subscription means the switch reads on");
    if (refused === 0 && wantOn && !unsure) assert.ok(browser.sub, "with nothing refused, the newest tap on holds a subscription");
  }
  if (mode === "plain" || mode === "late") {
    // Whatever the clock does, an action made after its tab received every earlier write outranks each of them.
    if (newestTap?.fresh && !unsure && stopped === 0 && endedByFreeLock === 0) {
      assert.equal(intent, newestTap.on, "a tap made after its tab received every earlier write decides, whatever the clock");
      if (run.clock === "coarse" && clockOps > 0) reached.freshWithCoarseClock++;
    }
    for (const [room, a] of newestInRoom) if (a.fresh) assert.equal(stored.listed.includes(room), a.open, "an Open or Leave made after its tab received every earlier write decides its room, whatever the clock");
  }
  assert.equal(openTapEnded, 0, "no tab ends the newest tap of a page still open");
  assert.equal(rows.has(DM_ROOM), false, "no row for the DM's room");
  if (!tappedOn) assert.equal(requests, 0, "a device that never turned alerts on sends no request");
}

/** Runs of each kind. */
const RUNS = Number(process.env.TURN_ALERTS_MODEL_RUNS ?? 300);
/** Over ten times the most steps a run that settles has taken (343 in 4,000 runs). */
const SETTLE_STEPS = 5_000;
/** TURN_ALERTS_MODEL_MODE runs one kind alone, for a look at one failure. */
const MODES: Mode[] = process.env.TURN_ALERTS_MODEL_MODE ? [process.env.TURN_ALERTS_MODEL_MODE as Mode] : ["plain", "late", "failing", "refusals"];
const replay = process.env.TURN_ALERTS_MODEL_SEED ? { seed: Number(process.env.TURN_ALERTS_MODEL_SEED), path: process.env.TURN_ALERTS_MODEL_PATH, endOnFailure: true } : {};

for (const mode of MODES)
  test(`${mode}: two or three tabs of one browser, every await paused and resumed in any order, end where the records and the person's order of actions say`, async () => {
    await fc.assert(
      fc.asyncProperty(fc.scheduler(), scenario(mode), (s, run) => play(s, run)),
      // A run that does not settle within the limit fails with its seed, rather than hold the suite.
      { numRuns: RUNS, timeout: 20_000, ...replay },
    );
  });

test("the runs reached every case the model is for", () => {
  if (process.env.TURN_ALERTS_MODEL_REACH === "1") console.log("model reach", JSON.stringify(reached));
  // A model whose runs never turn alerts off, land a write late, or tie the clock proves nothing (TA-B-OPUS-08, 11, 12).
  if (MODES.length === 4 && !process.env.TURN_ALERTS_MODEL_SEED) for (const [what, count] of Object.entries(reached)) assert.ok(count > 0, `the runs reached ${what} ${count} times`);
});
