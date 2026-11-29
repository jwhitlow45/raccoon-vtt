import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import type { TurnAlertsFailure } from "./words.ts";

/*
 * This browser's push subscription for turn alerts
 * (docs/design/design-v1-turn-alerts.md 4.2, 4.8 and 4.9, D-261128-264,
 * 268, 275): turning on from the switch's tap, turning off, and the sync at
 * each room open that renews, mends and cleans up. One subscription serves
 * every room the device plays in, and the server keeps a row per room.
 *
 * The browser and the server are passed in (`TurnAlertsDeps`), so the unit
 * tests drive every path. browser.ts binds the real ones.
 */


/*
 * What the person wants, and what the server holds, are kept as records
 * (D-261128-410): one key each, written once and never changed, but for a
 * tap's ending, and dropped only once another record outranks them. Web
 * Storage locks nothing across tabs, and a write can reach another tab after
 * a newer one, so a single value would end as whichever write landed last.
 * A late record only adds to the set, and every tab that holds the same set
 * reads the same answer from it.
 *
 * Each record carries a stamp: `seq`, one above every record its maker had
 * seen, and `at`, the device's clock, but never below a thousandth of a
 * millisecond above any record its maker had seen. A record dominates
 * another when both are greater, so a record made after its maker saw
 * another always dominates it, and two records made in tabs that had not
 * seen each other may neither dominate. The step is that small so a burst
 * of writes runs ahead of the clock by well under a millisecond, and an
 * action a millisecond or more later, in a tab that has not yet received
 * those writes, is not dominated by them (D-261128-420).
 */

/**
 * Each tap of the switch, `raccoon.turnAlerts.tap.k3x9q2` holding
 * `{"seq":7,"at":1764360000000,"on":true}`. A turning on that does not end
 * on rewrites its own tap as off, keeping its stamp.
 */
export const TAP_PREFIX = "raccoon.turnAlerts.tap.";
/**
 * Each Open and Leave of a room, `raccoon.turnAlerts.room.K7QH1MX0.k3x9q2`
 * holding `{"seq":8,"at":1764360000000,"open":true}`: a tap on as a player
 * there, a player's room open whatever the switch says, Leave room and
 * Forget.
 */
export const ROOM_PREFIX = "raccoon.turnAlerts.room.";
/**
 * The endpoint each room's row is under, as the server last said,
 * `raccoon.turnAlerts.row.K7QH1MX0.k3x9q2` holding
 * `{"seq":9,"at":1764360000000,"endpoint":"https://..."}`: null once its
 * DELETE lands, and "" where a request failed and a row may be there or not.
 * A PUT or DELETE is marked before it goes, `"endpoint":"","sent":true`,
 * until its answer comes (D-261128-422). These are not ordered by their stamps
 * (D-261128-415): the tab that writes
 * an answer drops every record of that room it had seen, so a record it had
 * not seen, from another tab, stays beside it, and the row is known only
 * where all of the room's records agree.
 */
export const ROW_PREFIX = "raccoon.turnAlerts.row.";
/**
 * The endpoint this device last stored on the server, sent as `replaces`
 * once the browser's endpoint changes, one record each time it changes,
 * `raccoon.turnAlerts.endpoint.k3x9q2` holding
 * `{"seq":9,"at":1764360000000,"endpoint":"https://..."}`, null once
 * unsubscribed. Where the records disagree it is unknown, and named in no
 * `replaces`, so each listed room is PUT instead.
 */
export const ENDPOINT_PREFIX = "raccoon.turnAlerts.endpoint.";
/**
 * Each endpoint a key change unsubscribed, until the server's rows have
 * moved from it, `raccoon.turnAlerts.dropped.k3x9q2` holding
 * `{"seq":9,"at":1764360000000,"endpoint":"https://..."}`. The worker's
 * renewal can move every row to an endpoint the page never stored, so after
 * a key change the rows may hold this one (TURNALERTB-SOL-03).
 */
export const DROPPED_PREFIX = "raccoon.turnAlerts.dropped.";
/** At most this many rooms are listed, and at most this many left with no row keep their row records. */
const ROOMS_MAX = 100;
/** At most this many rooms left with no row keep the Leave that decides them (TA-B-OPUS-13). */
const LEFT_MAX = 1_000;
/** How far each record's `at` stands above every record its maker saw, in milliseconds. */
const AT_STEP = 0.001;
/** How long a request whose answer never came may still reach the server, in milliseconds: past the routes' worst case. */
const REQUEST_LANDS_MS = 60_000;

/**
 * Whether another tab's change to this key is one the tab that hears of it
 * follows (browser.ts): a tap, an Open or Leave, or the endpoint stored,
 * which changes as a tab subscribes or unsubscribes the browser's one
 * subscription, as a tab whose records lag may do against the taps.
 */
export function wantKey(key: string): boolean {
  return key.startsWith(TAP_PREFIX) || key.startsWith(ROOM_PREFIX) || key.startsWith(ENDPOINT_PREFIX);
}

export type Stamp = { seq: number; at: number };

/** Greater on both counts. Each is a strict order, so this is too, and every tab that holds the same records orders them alike. */
export function dominates(r: Stamp, o: Stamp): boolean {
  return r.seq > o.seq && r.at > o.at;
}

/**
 * What a set of yes and no records says: yes exactly when one yes record
 * dominates every no record, and null with no records. Of two records
 * neither of which dominates, as two taps made in tabs that had not seen
 * each other, the no wins, so the switch reads off, or a room left stays
 * left, and one more tap or room open decides.
 */
export function decides(records: readonly (Stamp & { yes: boolean })[]): boolean | null {
  if (records.length === 0) return null;
  const noes = records.filter((r) => !r.yes);
  return records.some((r) => r.yes && noes.every((n) => dominates(r, n)));
}

/**
 * The records that can go without changing what `decides` says: a yes
 * dominated by any record, and a no dominated by another no. A no dominated
 * only by a yes stays, since were that yes ended or pruned the no would
 * decide again.
 */
export function outranked<R extends Stamp & { yes: boolean }>(records: readonly R[]): R[] {
  return records.filter((r) => records.some((o) => o !== r && dominates(o, r) && (r.yes || !o.yes)));
}

type Read = Pick<Keep, "get" | "keys">;
type Rec<V> = Stamp & { key: string; id: string; room: string; value: V };

/** The records under `prefix`, with the room their key names where `rooms`, skipping any that do not parse. */
function recordsOf<V>(store: Read, prefix: string, rooms: boolean, value: (json: Record<string, unknown>) => V | undefined): Rec<V>[] {
  const out: Rec<V>[] = [];
  for (const key of store.keys(prefix)) {
    const raw = store.get(key);
    if (raw === null) continue;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      continue;
    }
    if (typeof json !== "object" || json === null) continue;
    const fields = json as Record<string, unknown>;
    if (typeof fields.seq !== "number" || typeof fields.at !== "number") continue;
    const v = value(fields);
    if (v === undefined) continue;
    const rest = key.slice(prefix.length);
    // The record's id is the last part, after the room's.
    const dot = rest.lastIndexOf(".");
    if (rooms && dot <= 0) continue;
    out.push({ key, id: rooms ? rest.slice(dot + 1) : rest, room: rooms ? rest.slice(0, dot) : "", seq: fields.seq, at: fields.at, value: v });
  }
  return out;
}

const byRoom = <V>(records: readonly Rec<V>[]): Map<string, Rec<V>[]> => {
  const rooms = new Map<string, Rec<V>[]>();
  for (const r of records) rooms.set(r.room, [...(rooms.get(r.room) ?? []), r]);
  return rooms;
};

const yesNo = (r: Rec<boolean>) => ({ seq: r.seq, at: r.at, yes: r.value });

/** What every tab reads from the records it holds, and what the tests read from storage. */
export function recordsIn(store: Read) {
  const taps = () => recordsOf(store, TAP_PREFIX, false, (json) => (typeof json.on === "boolean" ? json.on : undefined));
  const roomRecords = () => recordsOf(store, ROOM_PREFIX, true, (json) => (typeof json.open === "boolean" ? json.open : undefined));
  const rowRecords = () => recordsOf(store, ROW_PREFIX, true, (json) => (json.endpoint === null || typeof json.endpoint === "string" ? json.endpoint : undefined));
  const dropped = () => recordsOf(store, DROPPED_PREFIX, false, (json) => (typeof json.endpoint === "string" && json.endpoint !== "" ? json.endpoint : undefined));
  const endpoints = () => recordsOf(store, ENDPOINT_PREFIX, false, (json) => (json.endpoint === null || typeof json.endpoint === "string" ? json.endpoint : undefined));
  /** Whether the taps say on, or null where no tap was ever kept. */
  const wantsOn = () => decides(taps().map(yesNo));
  const listedIn = (records: readonly Rec<boolean>[]) => decides(records.map(yesNo)) === true;
  /** The rooms listed, sorted, at most 100. */
  const listed = () =>
    [...byRoom(roomRecords())]
      .filter(([, records]) => listedIn(records))
      .map(([room]) => room)
      .sort()
      .slice(0, ROOMS_MAX);
  /** The endpoint of the room's row: null for none, undefined where a row may be there or not, or the records disagree. */
  const rowIn = (records: readonly Rec<string | null>[]): string | null | undefined => {
    if (records.length === 0) return null;
    const values = new Set(records.map((r) => r.value));
    if (values.size !== 1) return undefined;
    const [endpoint] = values;
    return endpoint === "" ? undefined : endpoint;
  };
  const rows = () => new Map([...byRoom(rowRecords())].map(([room, records]) => [room, rowIn(records)] as const));
  /** The endpoint stored, read and written as a row is: null for none, undefined where the records disagree. */
  const endpoint = () => rowIn(endpoints());
  return { taps, roomRecords, rowRecords, dropped, endpoints, wantsOn, listedIn, listed, rowIn, rows, endpoint };
}

export type PushSub = {
  readonly endpoint: string;
  /** The server key the subscription was made under, or null where the browser does not say. */
  key(): Uint8Array | null;
  /** The endpoint and keys in base64url, or null when the browser gives no keys. */
  json(): TurnAlertSubscription | null;
  unsubscribe(): Promise<boolean>;
};

export type PushRegistration = {
  subscription(): Promise<PushSub | null>;
  subscribe(key: Uint8Array): Promise<PushSub>;
  update(): Promise<void>;
  unregister(): Promise<boolean>;
};

export type PushPlatform = {
  permission(): "default" | "granted" | "denied" | null;
  requestPermission(): Promise<"default" | "granted" | "denied">;
  /** The worker's registration at the root scope, or null with none. */
  registration(): Promise<PushRegistration | null>;
  /** Registers public/sw.js at the root scope and waits for it to be active. */
  register(): Promise<PushRegistration>;
};

/** Why a route call failed, as the server's answer says. `gone` is a room where this device holds no player's grant now. */
export type RouteFailure = "network" | "service" | "off" | "gone" | "other";

export class RouteError extends Error {
  readonly why: RouteFailure;
  constructor(why: RouteFailure) {
    super(`turn alerts route failed: ${why}`);
    this.why = why;
  }
}

export type AlertsServer = {
  config(): Promise<ServerAlerts>;
  /** Rejects with a RouteError. */
  put(roomId: string, subscription: TurnAlertSubscription): Promise<void>;
  /** Rejects with a RouteError. */
  remove(roomId: string): Promise<void>;
  /** PUT /api/turn-alerts: moves this session's rows that hold `replaces`, in every room, and makes none. Rejects with a RouteError. */
  renew(subscription: TurnAlertSubscription & { replaces: string }): Promise<void>;
};

/** This device's storage. `set` says whether the write landed, since private modes and full storage refuse writes. */
export type Keep = { get(key: string): string | null; set(key: string, value: string | null): boolean; keys(prefix: string): string[] };

/**
 * A Web Lock for each tap on, held from the tap until the page's next tap,
 * the tap's ending, or the page's closing (TA-B-OPUS-09, D-261128-412), so
 * a room open in another tab can tell a turning on under way, or one that
 * ended on in a page still open, from one whose tab closed: `free` is true
 * only when nobody holds that tap's lock.
 */
export type TapLocks = { hold(id: string): () => void; free(id: string): Promise<boolean> };

export type TurnAlertsDeps = {
  platform: PushPlatform;
  server: AlertsServer;
  keep: Keep;
  /**
   * This device's switch (features/device/settings.ts): this page's reading,
   * its change, and `fresh`, the switch as storage holds it now, which
   * another tab may have changed since this page read it.
   */
  setting: { get(): boolean; set(on: boolean): void; fresh(): boolean };
  /**
   * Runs `work` while no other tab of this browser runs its own, as
   * browser.ts does through Web Locks, so a tab never changes the browser's
   * one subscription between another tab's read of the switch and its
   * subscribe (TURNALERTB-SOL-01). Without it, as on a browser without Web
   * Locks, each page has only its own queue.
   */
  exclusive?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Missing without Web Locks, where a turning on whose tab closed is ended only by the next tap. */
  tapLocks?: TapLocks;
  /** A record's id, random enough that two tabs never make the same one. */
  tapId?: () => string;
  /** The device's clock, which every tab shares, so records order by when they were made where neither tab saw the other's. */
  now?: () => number;
};

/**
 * What a call ended in. `refused` leaves the switch off and says why.
 * `stopped` is a sync that found it could not renew and turned the switch
 * off. `superseded` is a tap that a newer one, in any tab, decided after.
 */
export type Outcome = { kind: "on" } | { kind: "off" } | { kind: "refused"; failure: TurnAlertsFailure } | { kind: "stopped"; failure: TurnAlertsFailure } | { kind: "synced" } | { kind: "superseded" };

export type Role = "dm" | "player";

export type TurnAlerts = {
  /** From the switch's tap. It asks the browser's permission before anything waits, while the tap still counts. */
  turnOn(roomId: string, role: Role): Promise<Outcome>;
  /** The switch reads off at once, whatever the cleanup after it meets. */
  turnOff(roomId: string, role: Role): Promise<Outcome>;
  /** At a player's room open. */
  sync(roomId: string): Promise<Outcome>;
  /** At every page load, Home and a DM's pages included: a browser with the worker drops it and its subscription while the server sends no alerts (LP65-OFF-3). */
  dropIfOff(): Promise<Outcome>;
  /** Leave room and Forget: drops this device's row for the room, so a player who left the table is not buzzed. */
  forget(roomId: string): Promise<void>;
  /**
   * Another tab changed a tap or a room (browser.ts hears it as a `storage`
   * event): this page follows what the records now say, with the work a
   * room open does but for a room of its own. Calls made while one waits
   * share it.
   */
  reconcile(): Promise<Outcome>;
};

export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const plain = atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));
  const out = new Uint8Array(plain.length);
  for (let i = 0; i < plain.length; i++) out[i] = plain.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let plain = "";
  for (const b of bytes) plain += String.fromCharCode(b);
  return btoa(plain).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** A browser that does not say which key a subscription has is taken at its word: the server's 403 mends it at the next renewal. */
function underKey(sub: PushSub, key: Uint8Array): boolean {
  const has = sub.key();
  return has === null || sameBytes(has, key);
}

/** A permission refusal in a subscribe, which the browser throws as NotAllowedError. */
function notAllowed(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: unknown }).name === "NotAllowedError";
}

export function createTurnAlerts(deps: TurnAlertsDeps): TurnAlerts {
  const { platform, server, keep, setting } = deps;
  const exclusive = deps.exclusive ?? (<T>(work: () => Promise<T>) => work());
  const recordId = deps.tapId ?? (() => Math.random().toString(36).slice(2, 12));
  const now = deps.now ?? (() => Date.now());

  /*
   * Storage as this page last wrote it, where a write did not land, so its
   * own choices stand on a device whose storage refuses writes. Another
   * tab cannot see them there, and nothing could make it. A write of the
   * value already there writes nothing, as Web Storage then tells no other
   * tab, so a tab that follows another's change and finds nothing to do
   * ends the round of events.
   */
  const unsaved = new Map<string, string | null>();
  const store = {
    get: (key: string): string | null => (unsaved.has(key) ? unsaved.get(key)! : keep.get(key)),
    set(key: string, value: string | null): void {
      if (store.get(key) === value) return;
      if (keep.set(key, value)) unsaved.delete(key);
      else unsaved.set(key, value);
    },
    keys(prefix: string): string[] {
      const found = new Set(keep.keys(prefix));
      for (const [key, value] of unsaved) if (key.startsWith(prefix)) value === null ? found.delete(key) : found.add(key);
      return [...found];
    },
  };
  const records = recordsIn(store);

  /** The stamp of this page's last record, so its own records always rise, whatever it reads. */
  let last: Stamp = { seq: 0, at: -Infinity };
  const stamp = (): Stamp => {
    let { seq, at } = last;
    for (const r of [...records.taps(), ...records.roomRecords(), ...records.rowRecords(), ...records.endpoints(), ...records.dropped()]) {
      seq = Math.max(seq, r.seq);
      at = Math.max(at, r.at);
    }
    last = { seq: seq + 1, at: Math.max(now(), at + AT_STEP) };
    return last;
  };
  const write = (key: string, fields: Record<string, unknown>): Stamp => {
    const made = stamp();
    store.set(key, JSON.stringify({ seq: made.seq, at: made.at, ...fields }));
    return made;
  };

  // ---- taps
  type Tap = Stamp & { id: string; on: boolean };
  /** This page's own tap on and its lock, let go at the page's next tap or the tap's ending. */
  let heldTap: { id: string; release: () => void } | null = null;
  const letGo = (id?: string) => {
    if (!heldTap || (id !== undefined && heldTap.id !== id)) return;
    heldTap.release();
    heldTap = null;
  };
  /** The taps of this page whose turning on ended on, so it knows a switch read off since is not its own doing. */
  const endedOn = new Set<string>();
  const newTap = (on: boolean): Tap => {
    const id = recordId();
    const made = write(`${TAP_PREFIX}${id}`, { on });
    letGo();
    if (on && deps.tapLocks) heldTap = { id, release: deps.tapLocks.hold(id) };
    return { ...made, id, on };
  };
  /** The switch as the taps say, or as stored where no tap was ever kept, as on a device that turned alerts on before taps were. */
  const wanted = () => records.wantsOn() ?? setting.fresh();
  /** The taps on that decide the switch on: each dominates every tap off. */
  const witnesses = () => {
    const taps = records.taps();
    const offs = taps.filter((t) => !t.value);
    return taps.filter((t) => t.value && offs.every((o) => dominates(t, o)));
  };
  /**
   * Whether a tap's work goes on (D-261128-411): no other tap dominates it,
   * and for a tap on the taps also say on. A tap that another outranks
   * yields to it, whatever its value: a newer tap off does the off's work,
   * and a newer tap on its own turning on. The tap is this page's own, as it
   * was made, so a tap pruned from storage since still counts.
   */
  const standing = (tap: Tap): boolean => {
    if (records.taps().some((t) => t.id !== tap.id && dominates(t, tap))) return false;
    return !tap.on || records.wantsOn() === true;
  };
  /** A turning on that did not end on rewrites its tap as off, keeping its stamp, so a newer tap still outranks it. */
  const tapEnded = (id: string) => {
    const tap = records.taps().find((t) => t.id === id);
    if (tap?.value) store.set(tap.key, JSON.stringify({ seq: tap.seq, at: tap.at, on: false }));
    letGo(id);
  };

  // ---- rooms
  const roomRecords = (roomId: string) => records.roomRecords().filter((r) => r.room === roomId);
  /** Whether this device wants alerts in the room now. */
  const listed = (roomId: string) => records.listedIn(roomRecords(roomId));
  /**
   * An Open, written whatever this page reads, as the person's Leave is,
   * since a Leave in another tab that this page has not yet seen may be
   * older, and the Open must then outrank it where it can. None past 100
   * rooms listed.
   */
  const openRoom = (roomId: string) => {
    if (!listed(roomId) && records.listed().length >= ROOMS_MAX) return;
    write(`${ROOM_PREFIX}${roomId}.${recordId()}`, { open: true });
  };
  /**
   * A Leave. The person's is written whatever this page reads, since a tab
   * that has not yet seen another's Open would otherwise lose to it. The
   * work's, for a room where this device holds no player's grant now, only
   * where the room is listed.
   */
  const leaveRoom = (roomId: string, person: boolean) => {
    if (!person && !listed(roomId)) return;
    write(`${ROOM_PREFIX}${roomId}.${recordId()}`, { open: false });
  };

  // ---- rows and the endpoints the server's rows may hold
  const rowRecordsOf = (roomId: string) => records.rowRecords().filter((r) => r.room === roomId);
  const rowOf = (roomId: string) => records.rowIn(rowRecordsOf(roomId));
  /**
   * A new answer, and the records this page had seen for the same thing go,
   * since the answer came after them whatever the clock says. A record from
   * a tab this page had not yet heard from stays, and where it says another
   * value the row is unknown until the next request answers.
   */
  const answered = (key: string, seen: readonly Rec<unknown>[], endpoint: string | null) => {
    write(key, { endpoint });
    for (const r of seen) store.set(r.key, null);
  };
  /**
   * A row's endpoint as the server just said: null for none, undefined where
   * a request failed and a row may be there or not. The server's answer is
   * written even where this page's records already say the same, since a
   * record another tab wrote before it may still be on its way here. A
   * failure is written only where it changes what the records say.
   */
  const setRow = (roomId: string, endpoint: string | null | undefined) => {
    if (endpoint === undefined && rowOf(roomId) === undefined) return;
    answered(`${ROW_PREFIX}${roomId}.${recordId()}`, rowRecordsOf(roomId), endpoint === undefined ? "" : endpoint);
  };
  /** A request's mark: sent, its answer not yet come. */
  const marked = (r: Rec<string | null>): boolean => {
    try {
      return r.value === "" && (JSON.parse(store.get(r.key) ?? "null") as { sent?: unknown } | null)?.sent === true;
    } catch {
      return false;
    }
  };
  /** The mark, where still there, as a plain unknown, once its request has failed. */
  const unmark = (mark: Stamp & { key: string }) => {
    if (store.get(mark.key) !== null) store.set(mark.key, JSON.stringify({ seq: mark.seq, at: mark.at, endpoint: "" }));
  };
  /**
   * One PUT or DELETE of a room's row (TURNALERTB-SOL-09, D-261128-422). It
   * is marked before it goes, since a tab that closes before the answer
   * leaves its request on its way to the server, where it can land after
   * another tab's. The mark only adds a record, so the row reads unknown
   * while it stands. The answer replaces the records this page had seen but
   * another tab's mark less than a minute old, since that tab's request may
   * still land after it: the row reads unknown while the mark stays, so each
   * room open sends the room's request again, until an answer more than a
   * minute after the mark replaces it, or the mark's own tab answers it. A
   * failure leaves the mark as a plain unknown.
   */
  async function rowRequest(roomId: string, send: () => Promise<void>, answer: string | null): Promise<void> {
    const key = `${ROW_PREFIX}${roomId}.${recordId()}`;
    const mark = { key, ...write(key, { endpoint: "", sent: true }) };
    try {
      await send();
    } catch (err) {
      unmark(mark);
      throw err;
    }
    const at = now();
    const seen = rowRecordsOf(roomId).filter((r) => r.key === key || !marked(r) || at - r.at > REQUEST_LANDS_MS);
    answered(`${ROW_PREFIX}${roomId}.${recordId()}`, seen, answer);
  }
  /** The rooms whose row this device keeps a record of but no longer wants: left, or every room while the switch is wanted off. */
  const unwanted = (wantOn: boolean) => [...records.rows()].filter(([room, endpoint]) => endpoint !== null && !(wantOn && listed(room))).map(([room]) => room);
  const addDropped = (endpoint: string) => {
    if (records.dropped().some((d) => d.value === endpoint)) return;
    write(`${DROPPED_PREFIX}${recordId()}`, { endpoint });
  };
  const clearDropped = () => {
    for (const d of records.dropped()) store.set(d.key, null);
  };
  /** The endpoint the server's rows are under as this page just learned it, written as a server's answer for a row is. */
  const setEndpoint = (endpoint: string | null) => answered(`${ENDPOINT_PREFIX}${recordId()}`, records.endpoints(), endpoint);

  /**
   * Drops the taps and room records that no longer decide anything
   * (`outranked`), and trims the rooms left with no row (D-261128-421). Row
   * and endpoint records go as new answers come.
   */
  const prune = () => {
    const keyed = (recs: readonly Rec<boolean>[]) => outranked(recs.map((r) => ({ ...yesNo(r), key: r.key }))).map((r) => r.key);
    const gone = keyed(records.taps());
    for (const recs of byRoom(records.roomRecords()).values()) gone.push(...keyed(recs));
    for (const key of gone) store.set(key, null);
    /*
     * A room left with no row keeps one Leave that dominates each of its
     * Opens, so an older Open that lands late still loses to it. Every tab
     * keeps the same one of the room's Leaves (the highest `seq`, then `at`,
     * then key), so two tabs never drop each other's. The 100 rooms left
     * last keep their row records too, which say none, so a late PUT's
     * record still reads unknown beside them. Past 1,000 such rooms, the
     * rooms left longest ago go whole, so storage stays bounded. A room
     * whose row may be there is kept until a DELETE answers
     * (TURNALERTB-SEC-04), and one with an Open no Leave dominates is still
     * decided only by the tie, so it is kept too.
     */
    const rowsOf = byRoom(records.rowRecords());
    const idle: { recs: Rec<boolean>[]; rows: Rec<string | null>[]; leave: Rec<boolean> }[] = [];
    for (const [room, recs] of byRoom(records.roomRecords())) {
      const rows = rowsOf.get(room) ?? [];
      if (records.rowIn(rows) !== null) continue;
      const leave = recs
        .filter((r) => !r.value)
        .sort((a, b) => b.seq - a.seq || b.at - a.at || (a.key < b.key ? 1 : -1))[0];
      if (leave && recs.every((r) => !r.value || dominates(leave, r))) idle.push({ recs, rows, leave });
    }
    idle.sort((a, b) => b.leave.at - a.leave.at);
    idle.forEach(({ recs, rows, leave }, i) => {
      for (const r of recs) if (i >= LEFT_MAX || r.key !== leave.key) store.set(r.key, null);
      if (i >= ROOMS_MAX) for (const r of rows) store.set(r.key, null);
    });
  };

  /** One DELETE, kept for the next room open when it fails. A server that sends no alerts holds no rows and stores none, so its 404 is done too. */
  async function remove(roomId: string): Promise<boolean> {
    try {
      await rowRequest(roomId, () => server.remove(roomId), null);
      return true;
    } catch (err) {
      if (!(err instanceof RouteError && err.why === "off")) {
        // Tried again at each room open, as a row this device may hold.
        if (rowOf(roomId) === null) setRow(roomId, undefined);
        return false;
      }
      setRow(roomId, null);
      return true;
    }
  }

  /**
   * Unsubscribes what the browser holds, forgetting the stored endpoint once
   * it is gone. A failure leaves it for the next sync, which finds it
   * again. The worker can renew the subscription while the page drops the
   * old one, so it looks again after each.
   */
  async function unsubscribe(reg: PushRegistration | null): Promise<boolean> {
    if (!reg) return false;
    let found = false;
    for (let tries = 0; tries < 3; tries++) {
      let sub: PushSub | null;
      try {
        sub = await reg.subscription();
      } catch {
        return found;
      }
      if (!sub) return found;
      found = true;
      try {
        await sub.unsubscribe();
        setEndpoint(null);
        clearDropped();
      } catch {
        // Found again at the next room open, while the switch is off.
        return found;
      }
    }
    return found;
  }

  async function registration(): Promise<PushRegistration | null> {
    try {
      return await platform.registration();
    } catch {
      return null;
    }
  }

  /**
   * The subscription under the server's key: the one the browser holds, or
   * a new one, after unsubscribing one under another key, since Chrome
   * refuses a new key over a live subscription. `dropped.old` is the
   * endpoint so dropped, which the server's rows still hold, kept before the
   * new subscribe so a refusal still knows the key changed. The worker can
   * renew the old one under the old key while it goes, and Chrome then
   * refuses the new key again, so that one is dropped too, a few times at
   * most.
   */
  async function subscribed(reg: PushRegistration, key: Uint8Array, dropped: { old: string | null }): Promise<PushSub> {
    for (let tries = 0; ; tries++) {
      const sub = await reg.subscription();
      if (sub && underKey(sub, key)) return sub;
      if (sub) {
        dropped.old = sub.endpoint;
        // Kept before it goes, so a PUT that fails after it still knows where the rows are.
        addDropped(sub.endpoint);
        await sub.unsubscribe();
      }
      try {
        return await reg.subscribe(key);
      } catch (err) {
        if (tries >= 2 || (err as { name?: unknown } | null)?.name !== "InvalidStateError") throw err;
      }
    }
  }

  /** A room's PUT, and the endpoints the server's rows may hold that it does not name. */
  type Enrollment = { subscription: TurnAlertSubscription; more: readonly string[] };

  /**
   * The body of a PUT, with `replaces` an endpoint the server's rows may
   * still hold when it is not this one (D-261128-275): the one a key change
   * dropped just now, then the ones dropped before, then the one this page
   * stored. Several can hold rows at once after the worker's renewal, which
   * the page never hears of, so the others go in renewals of their own
   * (TURNALERTB-SOL-03). An endpoint a row record names but that was
   * unsubscribed is left out, since the push service's 410 may have dropped
   * its rows already: those rooms are PUT instead (LP65-ROWS-2).
   */
  function body(sub: PushSub, old: string | null): Enrollment | null {
    const json = sub.json();
    if (!json) return null;
    const dropped = records
      .dropped()
      .sort((a, b) => b.at - a.at)
      .map((d) => d.value);
    const previous = [...new Set([old, ...dropped, records.endpoint()])].filter((e): e is string => typeof e === "string" && e !== "" && e !== json.endpoint);
    const [replaces, ...more] = previous;
    return { subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, ...(replaces ? { replaces } : {}) }, more };
  }

  /**
   * Stores the subscription: a renewal for each endpoint the rows may hold
   * that the room's PUT does not name, all of them from a DM's page, then
   * the room's PUT. A renewal that fails leaves the stored endpoint as it
   * was, so the next room open names it again. Each listed room whose row
   * record is not under this subscription is then PUT too (LP65-ROWS-2,
   * TURNALERTB-SOL-06, SOL-08). The renewals move the server's rows, but
   * which rows they moved is not taken from them (D-261128-414): the worker
   * may have moved the rows to an endpoint no page stored, and a tab whose
   * records lag another's may name an endpoint already dropped, so a room's
   * row record changes only with that room's own answer.
   */
  async function enroll(roomId: string | null, enrollment: Enrollment): Promise<void> {
    const { subscription, more } = enrollment;
    const { endpoint, keys, replaces: first } = subscription;
    // Renew from the oldest endpoint and send the room's PUT, which names the newest, last. The worker moves rows from an older endpoint to a newer one, so a move it lands meanwhile is caught by a later request.
    const older = roomId === null && first !== undefined ? [first, ...more] : more;
    let renewed = true;
    for (const replaces of [...older].reverse()) {
      try {
        await server.renew({ endpoint, keys, replaces });
      } catch {
        renewed = false;
        break;
      }
    }
    if (roomId !== null) await putRoom(roomId, subscription);
    if (!renewed) return;
    // Every request named an endpoint the rows may hold, so none holds them now. Where none went, nothing was learned.
    clearDropped();
    if (older.length > 0 || roomId !== null || records.endpoint() !== endpoint) setEndpoint(endpoint);
    for (const other of records.listed()) {
      // Read again before each, so a room left meanwhile is not stored. One that fails is tried again at the next room open.
      if (other !== roomId && listed(other) && rowOf(other) !== endpoint) await putRoom(other, { endpoint, keys }).catch(() => undefined);
    }
  }

  /**
   * The worker may renew the subscription while a PUT is out, its own move
   * of the rows landing before that PUT, so the rows the PUT stored hold an
   * endpoint already gone. Once the PUTs land, a subscription that changed
   * meanwhile is stored too, with the old endpoint as `replaces`.
   */
  async function caughtUp(reg: PushRegistration, roomId: string | null, enrollment: Enrollment): Promise<void> {
    for (let tries = 0; tries < 3; tries++) {
      const now = await reg.subscription().catch(() => null);
      if (!now || now.endpoint === enrollment.subscription.endpoint) return;
      const next = body(now, null);
      if (!next) return;
      await enroll(roomId, next);
      enrollment = next;
    }
  }

  /**
   * One room's PUT. A room where this device holds no player's grant now
   * leaves the list. One that fails may have landed with its answer lost,
   * so its row may be there: a room left since is then deleted, and one
   * still listed is PUT again.
   */
  async function putRoom(roomId: string, subscription: TurnAlertSubscription): Promise<void> {
    try {
      await rowRequest(roomId, () => server.put(roomId, subscription), subscription.endpoint);
    } catch (err) {
      if (err instanceof RouteError && err.why === "gone") leaveRoom(roomId, false);
      setRow(roomId, undefined);
      throw err;
    }
  }

  /*
   * Each call one at a time, in this page's order and then under the lock
   * every tab takes (D-261128-268, TURNALERTB-SOL-01). Every call runs: a
   * tap that a newer one outranks yields, and the rest read the records as
   * they are when their turn comes, so the end follows what the records
   * say, whatever order the work finishes in.
   */
  let chain: Promise<unknown> = Promise.resolve();
  function serial(work: () => Promise<Outcome>): Promise<Outcome> {
    // Pruned before the work reads the records, and after it, so the next follow of a change finds nothing left to prune.
    const run = chain.then(() =>
      exclusive(() => {
        prune();
        return work().finally(prune);
      }),
    );
    chain = run.catch(() => undefined);
    return run;
  }

  async function on(roomId: string, role: Role, granted: "default" | "granted" | "denied", tap: Tap): Promise<Outcome> {
    const superseded = (): Outcome => {
      // Outranked for good, so another tab need not wait for its lock.
      letGo(tap.id);
      return { kind: "superseded" };
    };
    if (!standing(tap)) return superseded();
    /** The switch ends off, so the subscription an older turning on left behind goes too. */
    const refuse = async (failure: TurnAlertsFailure): Promise<Outcome> => {
      if (standing(tap)) {
        tapEnded(tap.id);
        if (!wanted() && setting.fresh()) setting.set(false);
        await unsubscribe(await registration());
      }
      return { kind: "refused", failure };
    };
    if (granted !== "granted") return await refuse("blocked");
    const alerts = await server.config();
    if (alerts.kind === "off") return await refuse("failed");
    if (alerts.kind === "unknown") return await refuse("network");
    const dropped = { old: null as string | null };
    let sub: PushSub;
    let reg: PushRegistration;
    try {
      reg = await platform.register();
      sub = await subscribed(reg, base64UrlToBytes(alerts.key), dropped);
    } catch (err) {
      // Brave with Google's push off, and a browser whose push service is down, fail here with an AbortError.
      return await refuse(notAllowed(err) ? "blocked" : "none");
    }
    const enrollment = body(sub, dropped.old);
    if (!enrollment) {
      await sub.unsubscribe().catch(() => false);
      return await refuse("none");
    }
    try {
      // A DM gets no alerts (D-261128-233), so a DM's room stores nothing, and a room left since the tap neither.
      const own = role === "player" && listed(roomId) ? roomId : null;
      await enroll(own, enrollment);
      await caughtUp(reg, own, enrollment);
    } catch (err) {
      const why = err instanceof RouteError ? err.why : "other";
      // Left subscribed, the switch would read off over a live subscription. The next sync would drop it, but the browser should not wait for one.
      await sub.unsubscribe().then(() => setEndpoint(null), () => undefined);
      return await refuse(why === "network" ? "network" : why === "service" ? "service" : "failed");
    }
    // A newer tap, in any tab, decides the switch: a turning off after this one cleans up after it.
    if (!standing(tap)) return superseded();
    endedOn.add(tap.id);
    setting.set(true);
    return { kind: "on" };
  }

  /** Turning off, unless a tap on outranks it. A tap whose write failed still stands here (TURNALERTB-SOL-07). */
  async function off(roomId: string, role: Role, tap: Tap): Promise<Outcome> {
    if (!standing(tap)) return { kind: "superseded" };
    setting.set(false);
    await unsubscribe(await registration());
    if (role === "player") await remove(roomId);
    return { kind: "off" };
  }

  /**
   * Whether this device may hold a row for the room: an endpoint stored, a
   * row record, or a subscription held. A device with none never enrolled,
   * so it holds no row.
   */
  async function mayHoldRow(roomId: string): Promise<boolean> {
    if (records.endpoint() !== null || rowOf(roomId) !== null) return true;
    return (await (await registration())?.subscription()) != null;
  }

  /** The server owner turned the switch off: each device drops its subscription and the worker at its next visit (4.8). */
  async function dropWorker(reg: PushRegistration | null): Promise<void> {
    if (!reg) return;
    await unsubscribe(reg);
    await reg.unregister().catch(() => false);
  }

  /** A browser without the worker has nothing to drop, so it reads no config. */
  async function dropIfOff(): Promise<Outcome> {
    const reg = await registration();
    if (reg && (await server.config()).kind === "off") await dropWorker(reg);
    return { kind: "synced" };
  }

  /**
   * A room open's work, and with no room the work of following another
   * tab's change: the switch, the subscription and the rows are made to
   * follow what the records say.
   */
  async function sync(roomId: string | null): Promise<Outcome> {
    const alerts = await server.config();
    if (alerts.kind === "unknown") return { kind: "synced" };
    if (alerts.kind === "off") {
      await dropWorker(await registration());
      return { kind: "synced" };
    }
    // Another tab may have tapped since this page read the switch, and the subscription is the browser's, not the page's.
    const wantOn = wanted();
    // A room listed again since its DELETE failed gets its PUT instead.
    for (const id of unwanted(wantOn)) await remove(id);
    if (!wantOn) {
      if (setting.fresh()) setting.set(false);
      if ((await unsubscribe(await registration())) && roomId !== null) await remove(roomId);
      return { kind: "synced" };
    }
    if (!setting.fresh()) {
      /*
       * The taps say on, the switch reads off: a turning on under way, one
       * of this page's that ended on with another tab's off written since,
       * or one whose tab closed first. Each tap on holds its lock until its
       * page's next tap or its page closes, so a free lock means the tab is
       * gone, and its tap is ended. Without Web Locks the next tap ends it.
       */
      const deciding = witnesses();
      if (!deciding.some((t) => endedOn.has(t.id))) {
        if (!deps.tapLocks) return { kind: "synced" };
        for (const t of deciding) if (!(await deps.tapLocks.free(t.id))) return { kind: "synced" };
        for (const t of deciding) tapEnded(t.id);
        if ((await unsubscribe(await registration())) && roomId !== null) await remove(roomId);
        return { kind: "synced" };
      }
      setting.set(true);
    }
    // Blocked since it was turned on: the group says so, and nothing can renew until it is allowed again.
    if (platform.permission() !== "granted") return { kind: "synced" };
    let reg: PushRegistration;
    try {
      reg = (await platform.registration()) ?? (await platform.register());
    } catch {
      return { kind: "synced" };
    }
    // A changed sw.js installs and takes over at once (4.8). Its failure changes nothing here.
    void reg.update().catch(() => undefined);
    const dropped = { old: null as string | null };
    let sub: PushSub;
    try {
      sub = await subscribed(reg, base64UrlToBytes(alerts.key), dropped);
    } catch {
      // Without a tap a browser may refuse a new subscription, and after a key change the old one is gone already, so only a tap mends it. The device's own tap off says so to every tab.
      setting.set(false);
      newTap(false);
      return { kind: "stopped", failure: dropped.old !== null ? "keyChanged" : "failed" };
    }
    const enrollment = body(sub, dropped.old);
    if (!enrollment) return { kind: "synced" };
    try {
      // Left since it opened, or opened while the switch was off: no row for it, but a subscription just renewed still moves the rows of the listed rooms.
      const own = roomId !== null && listed(roomId) ? roomId : null;
      await enroll(own, enrollment);
      await caughtUp(reg, own, enrollment);
    } catch {
      // Tried again at the next room open.
    }
    return { kind: "synced" };
  }

  /** A follow that has not started yet, which another change joins. */
  let following: Promise<Outcome> | null = null;

  return {
    turnOn(roomId, role) {
      // Before anything waits, so the browser still counts the tap (Safari asks for one).
      const permission = platform.requestPermission();
      const tap = newTap(true);
      if (role === "player") openRoom(roomId);
      // The prompt is answered before the lock is taken, so other tabs do not wait on it (TA-B-OPUS-07).
      return permission.then(
        (granted) => serial(() => on(roomId, role, granted, tap)),
        () => serial(() => on(roomId, role, "denied", tap)),
      );
    },
    turnOff(roomId, role) {
      setting.set(false);
      const tap = newTap(false);
      return serial(() => off(roomId, role, tap));
    },
    sync(roomId) {
      // Listed as the person opens it, whatever the switch says, so turning on later, from any page, stores it, and a Leave after this, in any tab, takes it off again (TURNALERTB-SOL-10).
      openRoom(roomId);
      return serial(() => sync(roomId));
    },
    dropIfOff() {
      return serial(dropIfOff);
    },
    async forget(roomId) {
      /*
       * Off the list at once, then in turn with the room opens and taps
       * (TURNALERTB-SOL-02, 04), so its DELETE follows a PUT under way rather
       * than lose to it, whatever the switch says: a first turning on still
       * under way reads off until its PUT lands. A room opened again since
       * keeps its row. A device that never enrolled sends nothing, since on a
       * server without turn alerts the DELETE is a 404 (D-261128-372).
       */
      leaveRoom(roomId, true);
      await serial(async () => {
        if (!listed(roomId) && (await mayHoldRow(roomId))) await remove(roomId);
        return { kind: "off" };
      });
    },
    reconcile() {
      following ??= serial(() => {
        following = null;
        return sync(null);
      });
      return following;
    },
  };
}
