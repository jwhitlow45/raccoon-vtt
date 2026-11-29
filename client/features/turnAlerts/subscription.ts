import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { draw, newEpoch, type IntentState, type IntentStore, type Order, type RoomRecord, type StoreStatus, StoreUnavailable } from "./store.ts";
import type { TurnAlertsFailure } from "./words.ts";

/*
 * This browser's push subscription for turn alerts
 * (docs/design/design-v1-turn-alerts.md 4.2, 4.8 and 4.9, D-261128-264,
 * 268, 275): turning on from the switch's tap, turning off, and the sync at
 * each room open that renews, mends and cleans up. One subscription serves
 * every room the device plays in, and the server keeps a row per room.
 *
 * What the person wants and what the server holds live in store.ts's
 * IndexedDB store (D-261129-430), where each action is one transaction in
 * the order the browser received it. Each room PUT and DELETE carries the
 * seq of the intent it serves as its `order`, and the server applies only
 * what is newer than what it holds (D-261129-431), so a request that
 * reaches it late, from a tab long closed, undoes nothing. A page without
 * the store changes no intent and sends nothing (D-261129-450): its Leaves
 * and Offs wait in a journal until the store works again (D-261129-451),
 * and an Off still drops the subscription at once (D-261129-452).
 *
 * The browser, the server and the store are passed in (`TurnAlertsDeps`),
 * so the unit tests drive every path. browser.ts binds the real ones.
 */

/** At most this many rooms are listed. */
const ROOMS_MAX = 100;
/** At most this many rooms are kept, the rooms left longest ago dropped past it, but never one whose row may be there. */
const ROOMS_KEPT = 1_000;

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

/**
 * Why a route call failed, as the server's answer says. `gone` is a room
 * where this device holds no player's grant now. `epoch` is an order under
 * an epoch below the session's highest, which the server names in
 * `RouteError.epoch` (D-261129-432). `busy` is the server's 429, past the
 * session's calls for the hour.
 */
export type RouteFailure = "network" | "service" | "off" | "gone" | "epoch" | "busy" | "other";

export class RouteError extends Error {
  readonly why: RouteFailure;
  /** With `epoch`: the server's epoch, which this store's must pass. */
  readonly epoch: string | undefined;
  /** With `busy`: how long the server asked to wait, from its Retry-After, or null where it did not say. */
  readonly retryAfterMs: number | null;
  constructor(why: RouteFailure, epoch?: string, retryAfterMs: number | null = null) {
    super(`turn alerts route failed: ${why}`);
    this.why = why;
    this.epoch = epoch;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * The store no longer wants a subscription: a newer tap off, or a store the
 * browser replaced while the call ran, which holds no tap at all. The call
 * makes nothing more and drops what the browser holds, since nothing wants
 * it (D-261129-457).
 */
class NotWanted extends Error {
  constructor() {
    super("turn alerts not wanted");
  }
}

/**
 * The store a call began on is gone, as when the browser evicted it while
 * the call ran, so the call writes nothing more: what it read no longer
 * holds, and a write of it would make the lost store's endpoint, rows or
 * subscription the new store's own (D-261129-457). The next call, on the
 * new store, revokes what that store does not know.
 */
class StoreLost extends Error {
  constructor() {
    super("turn alerts store replaced");
  }
}

export type AlertsServer = {
  config(): Promise<ServerAlerts>;
  /** `order` is the intent the PUT serves and `gen` the endpoint's, both as the server compares them (D-261129-431). Rejects with a RouteError. */
  put(roomId: string, subscription: TurnAlertSubscription, order: Order, gen: Order): Promise<void>;
  /** `order` is the newest record that makes the room unwanted. Rejects with a RouteError. */
  remove(roomId: string, order: Order): Promise<void>;
  /** PUT /api/turn-alerts: moves this session's rows that hold `replaces`, in every room, and makes none. Rejects with a RouteError. */
  renew(subscription: TurnAlertSubscription & { replaces: string }): Promise<void>;
};

/**
 * A Web Lock for each tap on, held from the tap until its turning on ends
 * or its page closes (TA-B-OPUS-09), so a room open in another tab can tell
 * a turning on under way from one whose tab closed first: `free` is true
 * only when nobody holds that tap's lock.
 */
export type TapLocks = { hold(id: string): () => void; free(id: string): Promise<boolean> };

export type TurnAlertsDeps = {
  platform: PushPlatform;
  server: AlertsServer;
  store: IntentStore;
  /**
   * What the switch shows (features/device/settings.ts), set from the store
   * each time this page reads it: on once a tap on's work ended on. Nothing
   * here reads it back, so it is only the display's mirror.
   */
  setting: { set(on: boolean): void };
  /** Tells this browser's other tabs that the store changed in a way that can matter to them, as browser.ts does through a BroadcastChannel. */
  wake?: () => void;
  /**
   * Runs `work` while no other tab of this browser runs its own, as
   * browser.ts does through Web Locks, so a tab never changes the browser's
   * one subscription between another tab's read of the store and its
   * subscribe (TURNALERTB-SOL-01). Without it, as on a browser without Web
   * Locks, each page has only its own queue.
   */
  exclusive?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Missing without Web Locks, where a turning on whose tab closed is ended only by the next tap. */
  tapLocks?: TapLocks;
  /** A tap's id, random enough that two tabs never make the same one. */
  tapId?: () => string;
  /** Where a page without the store keeps the person's Leaves and Offs, shared by the browser's tabs as localStorage is. Without it, the page's memory. */
  journal?: Journal;
  /** The rooms whose cancellation waits on a fresh store's revoke. Without it, the page's memory. */
  waits?: RevokeWaits;
  /** Runs `tick` every `ms` until the returned function is called, as setInterval does. Without it, the journal commits only at the next action or store change. */
  every?: (ms: number, tick: () => void) => () => void;
  /** Calls `back` each time the browser comes back online, as browser.ts does from the window's online event. */
  online?: (back: () => void) => void;
};

/**
 * A Leave, Forget or Off the store could not take, kept until it can
 * (D-261129-451). An On or an Open is never kept: one that did not save is
 * tapped or opened again, so it never lands after a newer action of
 * another tab.
 */
export type JournalEntry = { id: string; kind: "leave"; roomId: string } | { id: string; kind: "off" };

export type Journal = {
  /** Throws where the journal cannot be read: an entry another tab added may be there, which is not the same as none (TURNALERTB-SOL-16). */
  load(): JournalEntry[];
  add(entry: JournalEntry): void;
  remove(ids: readonly string[]): void;
};

/**
 * The rooms whose Leave or Forget the store holds but whose cancellation
 * waits on a fresh store's revoke (TA-B-OPUS-26): their DELETE went, but
 * the lost store's subscription may still be live, so Home says they have
 * not stopped yet. Shared by the browser's tabs as localStorage is. Only
 * the revoke clears it, and it writes nothing to the store. No call throws.
 */
export type RevokeWaits = {
  load(): WaitList;
  /** An entry localStorage refuses stays in this page's memory. */
  add(roomId: string): void;
  /** A key that will not delete stays, and Home's notice with it. */
  remove(roomIds: readonly string[]): void;
};

/** The waits, and whether they could be read: where they could not, only this page's own come back, and more may wait. */
export type WaitList = { rooms: string[]; readable: boolean };

/**
 * The entry in the waits that is no room: a subscription a removing step
 * could not confirm gone, as where its lookup failed (TA-B-OPUS-24). It
 * keeps the timer going, and so the cleanup after each tick, until one
 * confirms it gone. The cleanup itself reads no wait list (D-261129-480).
 */
export const CLEANUP_WAIT = "*";

/** Revoke waits in this page's memory alone. */
export function memoryWaits(): RevokeWaits {
  let rooms: string[] = [];
  return {
    load: () => ({ rooms: [...rooms], readable: true }),
    add: (roomId) => void (rooms = rooms.includes(roomId) ? rooms : [...rooms, roomId]),
    remove: (roomIds) => void (rooms = rooms.filter((r) => !roomIds.includes(r))),
  };
}

/** A journal in this page's memory alone. */
export function memoryJournal(): Journal {
  let entries: JournalEntry[] = [];
  return {
    load: () => [...entries],
    add: (entry) => void (entries = [...entries, entry]),
    remove: (ids) => void (entries = entries.filter((e) => !ids.includes(e.id))),
  };
}

/** How often a page with journal entries tries the store again. */
export const JOURNAL_RETRY_MS = 5_000;

/**
 * What a call ended in. `refused` leaves the switch off and says why.
 * `stopped` is a sync that found it could not renew and turned the switch
 * off. `superseded` is a tap that a newer one, in any tab, decided after.
 * `unready` is a tap the page did not take, while the store loads, or an On
 * while it is failed or blocked: nothing was written or sent.
 */
export type Outcome =
  | { kind: "on" }
  | { kind: "off" }
  | { kind: "refused"; failure: TurnAlertsFailure }
  | { kind: "stopped"; failure: TurnAlertsFailure }
  | { kind: "synced" }
  | { kind: "superseded" }
  | { kind: "unready" };

/** What a Leave or Forget came to: done, or not yet, as one kept in the journal, waiting on a revoke, or whose DELETE has not landed. */
export type LeaveOutcome = "saved" | "pending";

/** How long a row's PUT answer stands for a room open, which skips the same PUT meanwhile (LP67-BUCKET-2, D-261129-501). */
export const ROW_CONFIRMED_MS = 10 * 60_000;
/** How long the timer waits after a 429 that names no Retry-After. */
const BUSY_WAIT_MS = 60_000;

/** A room page's guard for an Open that waits for the store (useTurnAlerts.ts). */
export type RoomPage = {
  /** False once the page unmounts or shows another room. */
  shown(): boolean;
  /** Resolves when the page is visible, at once when it is. */
  visible(): Promise<void>;
};

export type Role = "dm" | "player";

export type TurnAlerts = {
  /** From the switch's tap. It asks the browser's permission before anything waits, while the tap still counts. */
  turnOn(roomId: string, role: Role): Promise<Outcome>;
  /** The switch reads off at once, whatever the cleanup after it meets. */
  turnOff(roomId: string, role: Role): Promise<Outcome>;
  /**
   * At a player's room open. Where the store is still opening, the Open is
   * written once it is ready, only while `page` still shows the room and
   * is visible (D-261129-454).
   */
  sync(roomId: string, page?: RoomPage): Promise<Outcome>;
  /** At every page load, Home and a DM's pages included: a browser with the worker drops it and its subscription while the server sends no alerts (LP65-OFF-3). */
  dropIfOff(): Promise<Outcome>;
  /** Leave room and Forget: drops this device's row for the room, so a player who left the table is not buzzed. */
  forget(roomId: string): Promise<LeaveOutcome>;
  /**
   * Another tab changed the store (browser.ts hears it on its
   * BroadcastChannel): this page follows what the store now says, with the
   * work a room open does but for a room of its own. Calls made while one
   * waits share it.
   */
  reconcile(): Promise<Outcome>;
  /** The store's status now. */
  storage(): StoreStatus;
  /** Called at each change of the store's status. */
  watchStorage(listener: (status: StoreStatus) => void): () => void;
  /**
   * The rooms whose Leave is not done, for Home's notice: kept in the
   * journal, waiting on a fresh store's revoke, or with a DELETE owed at
   * this page's last read of the store. `readable` is false where the
   * journal or the waits could not be read, so more may wait.
   */
  waiting(): { rooms: readonly string[]; readable: boolean };
  /** Called at each change those may have had: a call's end, a Leave journaled or waiting on a revoke, a revoke run. */
  watchWaiting(listener: () => void): () => void;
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

// ---- reading the store

/** The switch wanted on: its newest tap was on. With no tap ever, it is off. */
const wantsOn = (s: IntentState): boolean => s.switch?.on === true;
const isListed = (s: IntentState, roomId: string): boolean => s.rooms.get(roomId)?.open === true;
const listedRooms = (s: IntentState): string[] =>
  [...s.rooms]
    .filter(([, r]) => r.open)
    .map(([id]) => id)
    .sort();
/** What the switch shows: on once a tap on's work ended on. */
const shownOn = (s: IntentState): boolean => s.switch?.on === true && s.switch.done;
/** The rooms whose row may be there but that this device no longer wants: left, or every room while the switch is wanted off. */
const unwanted = (s: IntentState): string[] => [...s.rooms].filter(([, r]) => r.row !== null && !(wantsOn(s) && r.open)).map(([id]) => id);
/**
 * The rooms whose DELETE is owed (LP67-LEAVE-1, D-261129-500): a room left
 * whose row may be there, or with the switch wanted off, a row a request
 * left unsure. A row stored under an endpoint while the switch is off owes
 * nothing, as it goes with the subscription at the push service's 410.
 */
const owed = (s: IntentState): string[] => [...s.rooms].filter(([, r]) => r.row !== null && (!r.open || (r.row === "" && !wantsOn(s)))).map(([id]) => id);
/** The rooms left whose DELETE has not landed, for Home's notice. */
const leftOwed = (s: IntentState): string[] => [...s.rooms].filter(([, r]) => !r.open && r.row !== null).map(([id]) => id);
/** A row this device's PUT stored under this endpoint and gen, whose answer came under ROW_CONFIRMED_MS ago. A clock that stepped back reads as not lately. */
function confirmedLately(room: RoomRecord, endpoint: string, gen: number): boolean {
  if (room.row !== endpoint || room.gen !== gen || room.at === undefined) return false;
  const age = Date.now() - room.at;
  return age >= 0 && age < ROW_CONFIRMED_MS;
}
const orderOf = (s: IntentState, seq: number): Order => ({ epoch: s.epoch, seq });
/** A PUT's order: the newer of the room's Open and the switch's tap on, the intent it serves (D-261129-431). */
const putOrder = (s: IntentState, room: RoomRecord): Order => orderOf(s, Math.max(room.seq, s.switch?.seq ?? 0));
/**
 * A DELETE's order: the newest record that makes the room unwanted, its
 * Leave, or the switch's tap off, or both (D-261129-431). A retry sends the
 * same order, never a new one, so it cannot outrank an Open made since.
 */
function deleteOrder(s: IntentState, roomId: string): Order | null {
  const room = s.rooms.get(roomId);
  const seqs: number[] = [];
  if (room && !room.open) seqs.push(room.seq);
  if (s.switch && !s.switch.on) seqs.push(s.switch.seq);
  return seqs.length === 0 ? null : orderOf(s, Math.max(...seqs));
}

/** Past 1,000 rooms the rooms left longest ago go, but never one whose row may be there (TURNALERTB-SEC-04). */
function trim(s: IntentState): void {
  if (s.rooms.size <= ROOMS_KEPT) return;
  const idle = [...s.rooms].filter(([, r]) => !r.open && r.row === null).sort((a, b) => a[1].seq - b[1].seq);
  for (const [id] of idle.slice(0, s.rooms.size - ROOMS_KEPT)) s.rooms.delete(id);
}

/** An Open, where the room is not open already. None past 100 rooms listed. */
function openRoom(s: IntentState, roomId: string): void {
  const room = s.rooms.get(roomId);
  if (room?.open || listedRooms(s).length >= ROOMS_MAX) return;
  s.rooms.set(roomId, { open: true, seq: draw(s), row: room?.row ?? null });
  trim(s);
}

/** A Leave, always written, so its seq is above every PUT order the room was sent before it. */
function leaveRoom(s: IntentState, roomId: string): void {
  s.rooms.set(roomId, { open: false, seq: draw(s), row: s.rooms.get(roomId)?.row ?? null });
  trim(s);
}

export function createTurnAlerts(deps: TurnAlertsDeps): TurnAlerts {
  const { platform, server, store, setting } = deps;
  const exclusive = deps.exclusive ?? (<T>(work: () => Promise<T>) => work());
  const tapId = deps.tapId ?? (() => Math.random().toString(36).slice(2, 12));
  const wake = deps.wake ?? (() => undefined);
  const journal = deps.journal ?? memoryJournal();
  const waits = deps.waits ?? memoryWaits();
  const waitListeners = new Set<() => void>();
  const waitsChanged = () => {
    for (const listener of [...waitListeners]) listener();
  };
  /** Whether a cancellation or a cleanup waits, or may: waits that cannot be read count, so the page keeps trying. */
  const waitsPending = (): boolean => {
    const { rooms, readable } = waits.load();
    return !readable || rooms.length > 0;
  };
  /** The revoke ran, here or in another tab: every cancellation that waited on it is done. A subscription cleanup still waiting stays. */
  const revokeDone = () => {
    const rooms = waits.load().rooms.filter((r) => r !== CLEANUP_WAIT);
    if (rooms.length === 0) return;
    waits.remove(rooms);
    waitsChanged();
  };
  /** Whether a DELETE was owed at this page's last read of the store, which keeps the timer going. */
  let owing = false;
  /** The rooms left whose DELETE was owed at that read, for Home's notice. */
  let unsent: string[] = [];
  /** The time before which the timer sends no DELETE, from a 429's Retry-After. */
  let busyUntil = 0;
  const noteOwed = (s: IntentState) => {
    owing = owed(s).length > 0;
    unsent = leftOwed(s);
    if (owing) keepTrying();
  };
  const cleanupWaits = (pending: boolean) => {
    if (pending) {
      waits.add(CLEANUP_WAIT);
      keepTrying();
      return;
    }
    // Waits that cannot be read may hold it all the same.
    const { rooms, readable } = waits.load();
    if (!readable || rooms.includes(CLEANUP_WAIT)) waits.remove([CLEANUP_WAIT]);
  };

  /** The store as committed now, which the switch then shows too. A page whose store fails keeps showing what it last read. */
  const read = async (): Promise<IntentState> => {
    const s = await store.read();
    setting.set(shownOn(s));
    return s;
  };

  /**
   * One transaction, begun at the call. Other tabs are woken only by a
   * change that can matter to them (TA-B-OPUS-14): the switch's, or a
   * room's while this device has ever tapped the switch or holds an
   * endpoint. A row's answer wakes nobody, as each tab reads rows afresh.
   */
  const act = async <T>(change: (s: IntentState) => T, wakes: "switch" | "room" | null, intent = false): Promise<T> => {
    let shown = false;
    let woken = false;
    const result = await store.update((s) => {
      // The person's own actions go into whatever store is current. A call's writes go only into the store it began on.
      if (!intent && callStore !== null) {
        if (callStore !== "" && s.id !== callStore) throw new StoreLost();
        callStore = s.id;
      }
      const r = change(s);
      shown = shownOn(s);
      woken = wakes === "switch" || (wakes === "room" && (s.switch !== null || s.endpoint.adopted !== null || s.endpoint.stored !== null));
      return r;
    });
    setting.set(shown);
    if (woken) wake();
    return result;
  };

  /**
   * The id of the store the running call began on: one call runs at a
   * time in a page. null outside a call. "none" for a call begun with no
   * store, which may write nothing. "" for a store with no meta record,
   * which takes the id its first write gives it.
   */
  let callStore: string | null = null;

  // ---- taps
  type Tap = { id: string; on: boolean };
  /** This page's own tap on and its lock, let go when its turning on ends or the page taps again. */
  let heldTap: { id: string; release: () => void } | null = null;
  const letGo = (id?: string) => {
    if (!heldTap || (id !== undefined && heldTap.id !== id)) return;
    heldTap.release();
    heldTap = null;
  };
  /** Whether a tap's work goes on: it is still the newest tap, and for a tap on, still on (D-261128-411). */
  const standing = (s: IntentState, tap: Tap): boolean => s.switch?.tap === tap.id && (!tap.on || s.switch.on);
  /**
   * A turning on that did not end on becomes a tap off of the device's own,
   * with a seq of its own, so its DELETEs outrank the PUTs the turning on
   * sent. Only while it is still the newest tap.
   */
  const tapEnded = (id: string) =>
    act((s) => {
      if (s.switch?.tap === id && s.switch.on) s.switch = { on: false, seq: draw(s), tap: id, done: true };
    }, "switch");
  /** The device's own tap off, as when the browser will not renew without a tap. */
  const deviceOff = () =>
    act((s) => {
      s.switch = { on: false, seq: draw(s), tap: tapId(), done: true };
    }, "switch");

  // ---- rows and the endpoints the server's rows may hold
  /** `confirmed` is the gen a PUT that stored `row` carried, kept with the time its answer came. Any other change forgets them. */
  const setRow = (roomId: string, row: string | null, when: (now: string | null) => boolean = () => true, confirmed?: number) =>
    act((s) => {
      const room = s.rooms.get(roomId);
      if (!room || !when(room.row)) return;
      room.row = row;
      delete room.gen;
      delete room.at;
      if (confirmed !== undefined) Object.assign(room, { gen: confirmed, at: Date.now() });
    }, null);
  const forgetEndpoint = () =>
    act((s) => {
      s.endpoint = { stored: null, adopted: null, gen: s.endpoint.gen };
      s.dropped = [];
    }, null);

  /**
   * Unsubscribes what the browser holds, forgetting the endpoint once it is
   * gone. A failure leaves it for the next sync, which finds it again. The
   * worker can renew the subscription while the page drops the old one, so
   * it looks again after each. True where one was there, or may be: a
   * lookup that failed counts as one, so the caller's DELETE goes anyway,
   * which the server's order makes safe (D-261129-462).
   */
  async function unsubscribe(reg: PushRegistration | null): Promise<boolean> {
    return (await unsubscribed(reg)) !== "none";
  }

  /** What an unsubscribe came to: nothing was there, what was there is gone, or the browser would not say, so it may be there still. */
  async function unsubscribed(reg: PushRegistration | null): Promise<"none" | "gone" | "unknown"> {
    if (!reg) return "none";
    let found = false;
    for (let tries = 0; tries < 3; tries++) {
      let sub: PushSub | null;
      try {
        sub = await reg.subscription();
      } catch {
        return "unknown";
      }
      if (!sub) return found ? "gone" : "none";
      found = true;
      try {
        await sub.unsubscribe();
      } catch {
        // Found again at the next room open, while the switch is off.
        return "unknown";
      }
      await forgetEndpoint();
    }
    // The worker renewed it each time: it may be there still.
    return "unknown";
  }

  async function registration(): Promise<PushRegistration | null> {
    try {
      return await platform.registration();
    } catch {
      return null;
    }
  }

  /**
   * Unsubscribes, as `unsubscribe` does, with a registration lookup that
   * failed counted as a subscription that may be there. One that may be
   * there is recorded in the waits, which keeps the timer going, so the
   * cleanup after each call and tick drops it while the switch is not
   * wanted on (TA-B-OPUS-24, D-261129-473, 480).
   */
  async function dropSubscription(): Promise<boolean> {
    let out: "none" | "gone" | "unknown";
    try {
      out = await unsubscribed(await platform.registration());
    } catch {
      out = "unknown";
    }
    cleanupWaits(out === "unknown");
    return out !== "none";
  }

  /**
   * Derived, not recorded: after every call and at every tick, while the
   * store is ready and the switch is not wanted on, whatever subscription
   * the browser holds goes. It reads no wait list, so waits localStorage
   * cannot read never pass for nothing to clean up (TURNALERTB-SOL-17,
   * D-261129-480). A lookup that fails is tried again at the next call and
   * tick. A fresh store's subscription is left to its revoke, which wakes
   * the tabs that still show the lost store's switch.
   */
  async function cleanUp(): Promise<void> {
    if (store.status() !== "ready") return;
    const s = await store.read();
    noteOwed(s);
    if (s.fresh) return;
    // Wanted on, the subscription is the On's, so no cleanup waits.
    if (wantsOn(s)) cleanupWaits(false);
    else await dropSubscription();
  }

  /** What a subscribe left: the endpoint a key change dropped, and whether a subscribe made the one returned. */
  type Made = { old: string | null; made: boolean };

  /**
   * The subscription under the server's key: the one the browser holds, or
   * a new one, after unsubscribing one under another key, since Chrome
   * refuses a new key over a live subscription. `made.old` is the endpoint
   * so dropped, which the server's rows still hold, kept before the new
   * subscribe so a refusal still knows the key changed. The worker can
   * renew the old one under the old key while it goes, and Chrome then
   * refuses the new key again, so that one is dropped too, a few times at
   * most. `made.made` says a subscribe made the one returned, so its
   * endpoint draws a gen of its own even where the browser gives the same
   * endpoint back, as the server takes a new key only with a newer gen. A
   * subscription the store knows nothing of, as after the browser evicted
   * the store, is dropped and made anew, and never named as `replaces`: the
   * rows under it are the lost store's, rooms left among them, and they go
   * at the push service's 410.
   */
  async function subscribed(reg: PushRegistration, key: Uint8Array, made: Made): Promise<PushSub> {
    for (let tries = 0; ; tries++) {
      const sub = await reg.subscription();
      const s = await store.read();
      const known = s.endpoint.stored !== null || s.endpoint.adopted !== null || s.dropped.length > 0;
      if (sub && underKey(sub, key) && known) return sub;
      if (sub && known) {
        const old = sub.endpoint;
        made.old = old;
        // Kept before it goes, so a PUT that fails after it still knows where the rows are.
        await act((t) => {
          if (!t.dropped.includes(old)) t.dropped.push(old);
        }, null);
        await sub.unsubscribe();
      } else if (sub) await sub.unsubscribe();
      try {
        // Read again first: the store a call began on may be gone, or turned off, by the time it subscribes.
        if (!wantsOn(await store.read())) throw new NotWanted();
        const fresh = await reg.subscribe(key);
        made.made = true;
        return fresh;
      } catch (err) {
        if (tries >= 2 || (err as { name?: unknown } | null)?.name !== "InvalidStateError") throw err;
      }
    }
  }

  /** A room's PUT, and the endpoints the server's rows may hold that it does not name. */
  type Enrollment = { subscription: TurnAlertSubscription; more: readonly string[]; made: boolean };

  /**
   * The body of a PUT, with `replaces` an endpoint the server's rows may
   * still hold when it is not this one (D-261128-275): the one a key change
   * dropped just now, then the ones dropped before, newest first, then the
   * one this device stored. Several can hold rows at once after the
   * worker's renewal, which the page never hears of, so the others go in
   * renewals of their own (TURNALERTB-SOL-03).
   */
  function body(s: IntentState, sub: PushSub, made: Made): Enrollment | null {
    const json = sub.json();
    if (!json) return null;
    const previous = [...new Set([made.old, ...[...s.dropped].reverse(), s.endpoint.stored])].filter((e): e is string => typeof e === "string" && e !== "" && e !== json.endpoint);
    const [replaces, ...more] = previous;
    return { subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, ...(replaces ? { replaces } : {}) }, more, made: made.made };
  }

  /**
   * Stores the subscription: a renewal for each endpoint the rows may hold
   * that the room's PUT does not name, all of them from a DM's page, then
   * the room's PUT. A renewal that fails leaves the stored endpoint as it
   * was, so the next room open names it again. Each listed room whose row
   * is not under this subscription is then PUT too (LP65-ROWS-2,
   * TURNALERTB-SOL-06, SOL-08, D-261128-414), since the renewals move the
   * server's rows but which rows they moved is not taken from them.
   */
  async function enroll(roomId: string | null, enrollment: Enrollment): Promise<void> {
    const { subscription, more } = enrollment;
    const { endpoint, keys, replaces: first } = subscription;
    // An endpoint new to this device, or one a subscribe just made, draws its gen before any PUT names it, so a row moves to it only from a PUT made after.
    const wanted = await act((s) => {
      if (!wantsOn(s)) return false;
      if (s.endpoint.adopted !== endpoint || enrollment.made || s.endpoint.gen === 0) s.endpoint = { ...s.endpoint, adopted: endpoint, gen: draw(s) };
      return true;
    }, null);
    if (!wanted) throw new NotWanted();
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
    await act((s) => {
      s.dropped = [];
      if (older.length > 0 || roomId !== null || s.endpoint.stored !== endpoint) s.endpoint = { ...s.endpoint, stored: endpoint };
    }, null);
    for (const other of listedRooms(await store.read())) {
      // Read again before each, so a room left meanwhile is not stored. One that fails is tried again at the next room open.
      const s = await store.read();
      // A route failure is that room's alone, but a store that failed or was replaced stops every PUT after it.
      const room = s.rooms.get(other);
      // A gen of its own makes the row take the new keys even where the endpoint came back the same.
      if (other !== roomId && room?.open && wantsOn(s) && !(room.row === endpoint && room.gen === s.endpoint.gen))
        await putRoom(other, { endpoint, keys }).catch((err: unknown) => {
          if (err instanceof StoreUnavailable || err instanceof StoreLost) throw err;
        });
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
      const next = body(await store.read(), now, { old: null, made: false });
      if (!next) return;
      await enroll(roomId, next);
      enrollment = next;
    }
  }

  /**
   * A request the server refused for its epoch is sent once more, never
   * taken as done (D-261129-432). The store is read again first: where
   * another tab has already moved it above the server's epoch, the request
   * goes under that one. Only a store at or below it moves to a new epoch
   * above, keeping its intent and seqs, so its orders and gen outrank every
   * row and tombstone of older epochs. One resend per request, so two
   * stores that take turns cannot loop inside one call.
   */
  async function againAbove(err: unknown, send: () => Promise<void>): Promise<void> {
    if (!(err instanceof RouteError && err.why === "epoch" && err.epoch !== undefined)) throw err;
    const server = err.epoch;
    await act((s) => {
      if (s.epoch <= server) s.epoch = newEpoch(server);
    }, null);
    await send();
  }

  /**
   * One room's PUT, sent only while the store still wants the room, with
   * the order of the intent it serves. Its row may be there from the moment
   * it goes, whatever becomes of this tab, so a Forget in any tab after it
   * sends the DELETE, and the server's order keeps a late PUT from undoing
   * it (TURNALERTB-SOL-09). A room where this device holds no player's grant
   * now leaves the list. One that fails may have landed with its answer
   * lost, so its row may be there: a room left since is then deleted, and
   * one still listed is PUT again with the same order.
   */
  async function putRoom(roomId: string, subscription: TurnAlertSubscription): Promise<void> {
    const first = await store.read();
    const room = first.rooms.get(roomId);
    if (!room?.open || !wantsOn(first)) return;
    /*
     * The same PUT answered lately is not sent again, so room opens and
     * reloads do not spend the session's 30 calls an hour (LP67-BUCKET-2,
     * D-261129-501). Only lately: the server can lose the row while this
     * store keeps it, as after a new session, a kick and rejoin, or a fifth
     * device of the member, and the next room open past ROW_CONFIRMED_MS
     * PUTs it again. A renewal or a new endpoint draws a new gen, so it
     * mends at once.
     */
    if (confirmedLately(room, subscription.endpoint, first.endpoint.gen)) return;
    if (room.row === null) await setRow(roomId, "", (row) => row === null);
    /** Under the store's epoch as it is now, which a resend reads again. A room no longer wanted by then is not sent, and its row is not taken as stored. */
    let sent = false;
    let gen = 0;
    const send = async () => {
      sent = false;
      const s = await store.read();
      const now = s.rooms.get(roomId);
      if (!now?.open || !wantsOn(s)) return;
      sent = true;
      gen = s.endpoint.gen;
      await server.put(roomId, subscription, putOrder(s, now), orderOf(s, gen));
    };
    try {
      await send().catch((err: unknown) => againAbove(err, send));
    } catch (err) {
      if (err instanceof RouteError && err.why === "gone") await act((t) => leaveRoom(t, roomId), "room");
      await setRow(roomId, "", (row) => row === null || row === subscription.endpoint);
      throw err;
    }
    // Left as may be there where nothing went: the next enrollment or cleanup reads it so.
    if (sent) await setRow(roomId, subscription.endpoint, undefined, gen);
  }

  /**
   * One DELETE, with the order of the newest record that makes the room
   * unwanted. One that fails leaves the row unsure, so the room stays owed
   * and the timer, the online event and the next page load send it again
   * (LP67-LEAVE-1). A server that sends no alerts holds no rows, so its 404
   * is done too.
   */
  async function remove(roomId: string): Promise<boolean> {
    if (deleteOrder(await store.read(), roomId) === null) return false;
    // Unknown from the moment it goes, so a tab that closes before the answer leaves a row the next enrollment PUTs again rather than takes as stored.
    await setRow(roomId, "", (row) => row !== null);
    /** Under the store's epoch as it is now, which a resend reads again, so a Leave always lands. A room opened again by then is not sent. */
    let sent = false;
    const send = async () => {
      sent = false;
      const order = deleteOrder(await store.read(), roomId);
      if (order === null) return;
      sent = true;
      await server.remove(roomId, order);
    };
    try {
      await send().catch((err: unknown) => againAbove(err, send));
    } catch (err) {
      if (!(err instanceof RouteError && err.why === "off")) {
        if (err instanceof RouteError && err.why === "busy") busyUntil = Date.now() + (err.retryAfterMs ?? BUSY_WAIT_MS);
        // Owed, as a row this device may hold.
        await setRow(roomId, "", (row) => row === null);
        return false;
      }
    }
    if (!sent) return false;
    await setRow(roomId, null);
    return true;
  }

  /*
   * Each call one at a time, in this page's order and then under the lock
   * every tab takes (D-261128-268, TURNALERTB-SOL-01). Every call runs: a
   * tap that a newer one outranks yields, and the rest read the store as it
   * is when their turn comes.
   */
  let chain: Promise<unknown> = Promise.resolve();
  /**
   * `adds` says whether the work may add alerts: a subscribe, a PUT, or a
   * guard such as `fresh` cleared. A revoke or journal commit that fails
   * stops such work before it sends (D-261129-461). Work that only removes
   * alerts, an Off, a Leave or the drop at a server's switch off, goes on,
   * since its DELETEs are safe under the server's order and a removal must
   * not wait on a failure.
   */
  function serial(work: () => Promise<Outcome>, adds: () => boolean | Promise<boolean> = () => true, start?: () => void): Promise<Outcome> {
    const run = chain.then(() =>
      exclusive(async () => {
        start?.();
        callStore = "none";
        try {
          try {
            await revokeUnknown();
            await commitJournal();
          } catch (err) {
            if (err instanceof StoreLost || (await adds())) throw err;
          }
          return await work();
        } catch (err) {
          if (err instanceof StoreLost) return { kind: "superseded" } as const;
          throw err;
        } finally {
          // After the work, so a sync's own Off still finds the subscription it drops and sends its DELETE, and after a call stopped early too.
          // A store that cannot be read counts as a cleanup that may be needed, so the timer tries again.
          await cleanUp().catch(() => cleanupWaits(true));
          callStore = null;
          // Home's notice follows each call's end: a journal committed, a revoke run, or a DELETE landed.
          waitsChanged();
        }
      }),
    );
    chain = run.catch(() => undefined);
    return run;
  }

  /**
   * A store IndexedDB made empty knows no subscription, so one the browser
   * holds is the lost store's. It goes before this store's first request of
   * any kind (TURNALERTB-SOL-13, D-261129-455), so a row a late request of
   * the lost store brings back is under a dead endpoint, which alerts
   * nobody. Under the lock, so it never takes a subscription a sibling tab
   * just made, which that tab's own call stored first. A failed unsubscribe
   * stops the call, and the next one tries again.
   */
  async function revokeUnknown(): Promise<void> {
    if (store.status() !== "ready") return;
    const s = await store.read();
    callStore = s.id;
    if (!s.fresh) {
      revokeDone();
      return;
    }
    // A lookup that fails is not absence: it stops the call with the store still fresh, so nothing is sent until the revoke can look (TURNALERTB-SOL-13).
    const reg = await platform.registration();
    const knows = (endpoint: string) => s.endpoint.stored === endpoint || s.endpoint.adopted === endpoint || s.dropped.includes(endpoint);
    // The worker can renew the subscription while the page drops it, so the page looks again after each, a few times at most.
    let revoked = false;
    for (let tries = 0; ; tries++) {
      const held = (await reg?.subscription()) ?? null;
      if (!held || knows(held.endpoint)) break;
      // Still there after three: the store stays fresh, and the call sends nothing, so the next call tries again.
      if (tries >= 3) throw new Error("turn alerts revoke did not take");
      await held.unsubscribe();
      revoked = true;
    }
    // Other tabs still show the switch the lost store had, so a revoke wakes them to read the new one, even where the store went again before its flag cleared.
    try {
      await act(
        (t) => {
          t.fresh = false;
        },
        revoked ? "switch" : null,
      );
    } catch (err) {
      if (revoked) wake();
      throw err;
    }
    revokeDone();
  }

  /**
   * Each journaled Leave and Off becomes a new record the moment the store
   * works (TA-B-OPUS-17), so it is newer than anything committed before it,
   * the privacy direction. Then the left rooms' DELETEs go. Where it cannot
   * commit, the entries stay, a journaled Off still drops the subscription
   * here, and the call stops before anything that adds alerts, since a
   * subscribe or PUT would undo the Off or Leave still waiting
   * (TURNALERTB-SEC-06).
   */
  async function commitJournal(): Promise<void> {
    // A journal that cannot be read may hold another tab's Off: the call stops before it adds alerts, and removing work goes on.
    const entries = journal.load();
    if (entries.length === 0) return;
    const pending = async (err: unknown): Promise<never> => {
      if (entries.some((e) => e.kind === "off")) await dropWithoutStore();
      throw err;
    };
    if (store.status() !== "ready") return pending(new StoreUnavailable(store.status()));
    try {
      await act(
        (s) => {
          for (const entry of entries) {
            if (entry.kind === "leave") leaveRoom(s, entry.roomId);
            else s.switch = { on: false, seq: draw(s), tap: entry.id, done: true };
          }
        },
        entries.some((e) => e.kind === "off") ? "switch" : "room",
      );
    } catch (err) {
      return pending(err);
    }
    journal.remove(entries.map((e) => e.id));
    if (entries.some((e) => e.kind === "off")) await dropSubscription();
    for (const entry of entries) {
      if (entry.kind !== "leave") continue;
      const s = await store.read();
      if (!isListed(s, entry.roomId) && (await mayHoldRow(s, entry.roomId))) await remove(entry.roomId);
    }
  }

  /** Whether the journal holds entries, or may: one that cannot be read counts, so the page keeps trying to commit it. */
  function journalPending(): boolean {
    try {
      return journal.load().length > 0;
    } catch {
      return true;
    }
  }

  /** Whether the timer has work: entries to commit, a wait on a revoke or a cleanup, or a DELETE owed. */
  const hasWork = (): boolean => journalPending() || waitsPending() || owing;

  /**
   * While anything is pending, the store is tried again every
   * JOURNAL_RETRY_MS, so the journal commits and the owed DELETEs go
   * without waiting for an action. The same runs as the browser comes back
   * online.
   */
  let ticking: (() => void) | null = null;
  function keepTrying(): void {
    if (ticking || !deps.every || !hasWork()) return;
    ticking = deps.every(JOURNAL_RETRY_MS, () => {
      if (!hasWork()) {
        ticking?.();
        ticking = null;
        return;
      }
      tryAgain();
    });
  }
  function tryAgain(): void {
    void store
      .retry()
      .then((now) => (now === "ready" ? serial(settleOwed, () => false) : undefined))
      .catch(() => undefined);
  }
  deps.online?.(() => {
    if (hasWork()) tryAgain();
  });

  /** Each owed DELETE sent again, unless the server asked to wait. A failed one stays owed for the next try (LP67-LEAVE-1, D-261129-500). */
  async function settleOwed(): Promise<Outcome> {
    if (store.status() !== "ready") return { kind: "synced" };
    for (const roomId of owed(await store.read())) {
      if (Date.now() < busyUntil) break;
      await remove(roomId);
    }
    return { kind: "synced" };
  }

  /** A journaled entry wakes the other tabs too, so one whose store works commits it at once rather than at its next action. */
  function journalLeave(roomId: string): LeaveOutcome {
    journal.add({ id: tapId(), kind: "leave", roomId });
    keepTrying();
    wake();
    waitsChanged();
    return "pending";
  }

  /**
   * An Off with no store (TA-B-OPUS-18): the subscription goes with no
   * request, so every row dies at the push service's 410, and the Off waits
   * in the journal to become the store's record. The switch reads off.
   */
  async function offWithoutStore(id: string): Promise<Outcome> {
    journal.add({ id, kind: "off" });
    keepTrying();
    wake();
    setting.set(false);
    await dropWithoutStore();
    return { kind: "off" };
  }

  /** The browser's subscription goes with no store and no request. One that will not go is tried again at the next call, while the Off waits in the journal. */
  async function dropWithoutStore(): Promise<void> {
    const reg = await registration();
    for (let tries = 0; reg && tries < 3; tries++) {
      const sub = await reg.subscription().catch(() => null);
      if (!sub) break;
      if (!(await sub.unsubscribe().catch(() => false))) break;
    }
  }

  async function on(roomId: string, role: Role, granted: "default" | "granted" | "denied", tap: Tap): Promise<Outcome> {
    try {
      if (!standing(await read(), tap)) return { kind: "superseded" };
      /** The switch ends off, so the subscription an older turning on left behind goes too, and so does one under a store that lost every tap. */
      const refuse = async (failure: TurnAlertsFailure): Promise<Outcome> => {
        const s = await read();
        if (standing(s, tap)) {
          await tapEnded(tap.id);
          await dropSubscription();
        } else if (s.switch === null) await dropSubscription();
        return { kind: "refused", failure };
      };
      /** Nothing wants a subscription now, so the browser's goes, and the newer tap, if any, decides the switch. */
      const dropUnwanted = async (): Promise<Outcome> => {
        await dropSubscription();
        return { kind: "superseded" };
      };
      if (granted !== "granted") return await refuse("blocked");
      const alerts = await server.config();
      if (alerts.kind === "off") return await refuse("failed");
      if (alerts.kind === "unknown") return await refuse("network");
      const made: Made = { old: null, made: false };
      let sub: PushSub;
      let reg: PushRegistration;
      try {
        reg = await platform.register();
        sub = await subscribed(reg, base64UrlToBytes(alerts.key), made);
      } catch (err) {
        if (err instanceof NotWanted) return await dropUnwanted();
        // The store failed, not the browser: the turning on did not save past its tap.
        if (err instanceof StoreUnavailable) return { kind: "refused", failure: "unsaved" };
        if (err instanceof StoreLost) throw err;
        // Brave with Google's push off, and a browser whose push service is down, fail here with an AbortError.
        return await refuse(notAllowed(err) ? "blocked" : "none");
      }
      const enrollment = body(await store.read(), sub, made);
      if (!enrollment) {
        await sub.unsubscribe().catch(() => false);
        return await refuse("none");
      }
      try {
        // A DM gets no alerts (D-261128-233), so a DM's room stores nothing, and a room left since the tap neither.
        const own = role === "player" && isListed(await store.read(), roomId) ? roomId : null;
        await enroll(own, enrollment);
        await caughtUp(reg, own, enrollment);
      } catch (err) {
        if (err instanceof NotWanted) return await dropUnwanted();
        const why = err instanceof RouteError ? err.why : "other";
        // Left subscribed, the switch would read off over a live subscription. The next sync would drop it, but the browser should not wait for one.
        await sub.unsubscribe().then(forgetEndpoint, () => undefined);
        return await refuse(why === "network" ? "network" : why === "service" ? "service" : why === "busy" ? "busy" : "failed");
      }
      // A newer tap, in any tab, decides the switch: a turning off after this one cleans up after it.
      const ended = await act((s) => {
        if (!standing(s, tap) || !s.switch) return false;
        s.switch = { ...s.switch, done: true };
        return true;
      }, "switch");
      if (ended) return { kind: "on" };
      // The store lost its taps, as when the browser evicted it while this ran: no newer tap will drop what this made, so it goes now.
      if ((await store.read()).switch === null) await dropSubscription();
      return { kind: "superseded" };
    } finally {
      letGo(tap.id);
    }
  }

  /** Turning off, unless a newer tap outranks it. */
  async function off(roomId: string, role: Role, tap: Tap): Promise<Outcome> {
    if (!standing(await read(), tap)) return { kind: "superseded" };
    await dropSubscription();
    if (role === "player") await remove(roomId);
    return { kind: "off" };
  }

  /**
   * Whether this device may hold a row for the room: an endpoint stored or
   * taken up, a row that may be there, or a subscription held. A device with
   * none never enrolled, so it holds no row and sends nothing
   * (D-261128-372).
   */
  async function mayHoldRow(s: IntentState, roomId: string): Promise<boolean> {
    if (s.endpoint.stored !== null || s.endpoint.adopted !== null || (s.rooms.get(roomId)?.row ?? null) !== null) return true;
    // A lookup that failed is not absence: the device may hold a row, so the DELETE goes (D-261129-462).
    try {
      return (await (await platform.registration())?.subscription()) != null;
    } catch {
      return true;
    }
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
   * follow what the store says.
   */
  async function sync(roomId: string | null): Promise<Outcome> {
    if (store.status() !== "ready") return { kind: "synced" };
    const alerts = await server.config();
    if (alerts.kind === "unknown") return { kind: "synced" };
    if (alerts.kind === "off") {
      await dropWorker(await registration());
      return { kind: "synced" };
    }
    const s = await read();
    // A room listed again since its DELETE failed gets its PUT instead.
    for (const id of unwanted(s)) await remove(id);
    if (!s.switch?.on) {
      // With no tap ever there is nothing to drop: a fresh store's unknown subscription went before this call (revokeUnknown).
      if (s.switch !== null && (await dropSubscription()) && roomId !== null) await remove(roomId);
      return { kind: "synced" };
    }
    if (!s.switch.done) {
      /*
       * The newest tap is on and its work has not ended: a turning on under
       * way, or one whose tab closed first. Each tap on holds its lock until
       * its turning on ends, so a free lock means the tab is gone, and its
       * tap is ended. Without Web Locks the next tap ends it.
       */
      const tap = s.switch.tap;
      if (!deps.tapLocks || !(await deps.tapLocks.free(tap))) return { kind: "synced" };
      await tapEnded(tap);
      if ((await dropSubscription()) && roomId !== null) await remove(roomId);
      return { kind: "synced" };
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
    const made: Made = { old: null, made: false };
    let sub: PushSub;
    try {
      sub = await subscribed(reg, base64UrlToBytes(alerts.key), made);
    } catch (err) {
      if (err instanceof NotWanted) {
        await dropSubscription();
        return { kind: "synced" };
      }
      // The store failed, not the browser: nothing was refused, so nothing turns off, and the next room open tries again (TA-B-OPUS-15).
      if (err instanceof StoreUnavailable || err instanceof StoreLost) throw err;
      // Without a tap a browser may refuse a new subscription, and after a key change the old one is gone already, so only a tap mends it. The device's own tap off says so to every tab.
      await deviceOff();
      return { kind: "stopped", failure: made.old !== null ? "keyChanged" : "failed" };
    }
    const enrollment = body(await store.read(), sub, made);
    if (!enrollment) return { kind: "synced" };
    try {
      // Left since it opened: no row for it, but a subscription just renewed still moves the rows of the listed rooms.
      const own = roomId !== null && isListed(await store.read(), roomId) ? roomId : null;
      await enroll(own, enrollment);
      await caughtUp(reg, own, enrollment);
    } catch (err) {
      if (err instanceof NotWanted) await dropSubscription();
      // Anything else is tried again at the next room open.
    }
    return { kind: "synced" };
  }

  /** A follow that has not started yet, which another change joins. */
  let following: Promise<Outcome> | null = null;

  /*
   * The first time the store is ready, as at a page load, the switch shows
   * what it says and the journal commits. Each time after, as when the
   * connection comes back after a failure or the browser's eviction, the
   * page follows the store as for another tab's change, which revokes a
   * fresh store's unknown subscription and shows the switch it now holds.
   */
  let readOnce = false;
  const firstRead = () => {
    readOnce = true;
    void read()
      .then((s) => {
        // Home's notice and the timer from the store as it is, so a page load sends a DELETE an earlier page could not (LP67-LEAVE-1).
        noteOwed(s);
        waitsChanged();
        if (hasWork()) void serial(settleOwed, () => false).catch(() => undefined);
      })
      .catch(() => {
        if (journalPending() || waitsPending()) void serial(settleOwed, () => false).catch(() => undefined);
      });
  };
  store.watch((now) => {
    if (now !== "ready") return;
    if (readOnce) void controller.reconcile().catch(() => undefined);
    else firstRead();
  });
  // A store already open, as one shared with an earlier controller, has no change of status to wait for.
  if (store.status() === "ready") queueMicrotask(firstRead);
  void store
    .settled()
    .then(async (now) => {
      // Nothing to read: the switch is on only over a subscription the browser still holds, so the person can still turn it off.
      if (now === "blocked") setting.set((await (await registration())?.subscription().catch(() => null)) != null);
      keepTrying();
    })
    .catch(() => undefined);

  const controller: TurnAlerts = {
    turnOn(roomId, role) {
      // No tap is taken without an open store, so none waits for one and lands after a newer action (TURNALERTB-SOL-14).
      if (store.status() !== "ready") {
        store.retry();
        return Promise.resolve({ kind: "unready" });
      }
      // Before anything waits, so the browser still counts the tap (Safari asks for one).
      const permission = platform.requestPermission();
      const id = tapId();
      // Whether it saved, settled at once so a failed write is never an unhandled rejection while the prompt and the lock wait.
      // Held from the tap, and the older tap's let go only once this one saved, since an unsaved tap leaves the older one the newest.
      const hold = deps.tapLocks ? { id, release: deps.tapLocks.hold(id) } : null;
      const tapped = act(
        (s) => {
          s.switch = { on: true, seq: draw(s), tap: id, done: false };
          if (role === "player") openRoom(s, roomId);
        },
        "switch",
        true,
      ).then(
        () => {
          letGo();
          heldTap = hold;
          return true;
        },
        () => {
          hold?.release();
          return false;
        },
      );
      const tap = { id, on: true };
      /** A tap whose write failed is never written again on its own: the person taps again (D-261129-453). */
      const go = (granted: "default" | "granted" | "denied") => () =>
        tapped.then((saved): Promise<Outcome> | Outcome => {
          if (saved) return on(roomId, role, granted, tap);
          return { kind: "refused", failure: "unsaved" };
        });
      // The prompt is answered before the lock is taken, so other tabs do not wait on it (TA-B-OPUS-07).
      /** A call stopped before its work, as by a journal that cannot commit or a revoke that cannot look, says so on the switch rather than in silence. */
      const shown = (run: Promise<Outcome>) =>
        run.catch((): Outcome => {
          letGo(id);
          return { kind: "refused", failure: "unsaved" };
        });
      return permission.then(
        (granted) => shown(serial(go(granted))),
        () => shown(serial(go("denied"))),
      );
    },
    turnOff(roomId, role) {
      const now = store.status();
      if (now === "loading") return Promise.resolve({ kind: "unready" });
      const id = tapId();
      letGo();
      setting.set(false);
      if (now !== "ready") {
        store.retry();
        return serial(
          () => offWithoutStore(id),
          () => false,
        );
      }
      const tapped = act(
        (s) => {
          s.switch = { on: false, seq: draw(s), tap: id, done: true };
        },
        "switch",
        true,
      ).then(
        () => true,
        () => false,
      );
      return serial(
        () => tapped.then((saved) => (saved ? off(roomId, role, { id, on: false }) : offWithoutStore(id))),
        () => false,
      );
    },
    sync(roomId, page) {
      // A failed store's open, tried again, stays failed until it opens, so this Open waits on that open rather than on the status (LP67-FAILED-3).
      const reopened = store.retry();
      // Listed as the person opens it, whatever the switch says, so turning on later, from any page, stores it, and a Leave after this, in any tab, takes it off again (TURNALERTB-SOL-10).
      const listed = () => {
        const opened = act((s) => openRoom(s, roomId), "room", true).then(
          () => true,
          () => false,
        );
        return serial(() => opened.then((saved): Promise<Outcome> | Outcome => (saved ? sync(roomId) : { kind: "synced" })));
      };
      if (store.status() === "ready") return listed();
      /*
       * Written once the store is ready, as the person having the room on
       * screen then, and only while this page still shows it and is
       * visible (D-261129-454). The wait is outside the lock, so a page
       * hidden for good never holds it.
       */
      return (async (): Promise<Outcome> => {
        if ((await reopened) !== "ready" || (page && !page.shown())) return { kind: "synced" };
        if (page) {
          await page.visible();
          if (!page.shown()) return { kind: "synced" };
        }
        if (store.status() !== "ready") return { kind: "synced" };
        return listed();
      })();
    },
    dropIfOff() {
      // Only drops, so a journal or revoke that cannot run never stops it.
      return serial(dropIfOff, () => false);
    },
    async forget(roomId) {
      /*
       * Off the list at once, then in turn with the room opens and taps
       * (TURNALERTB-SOL-02, 04), so its DELETE follows a PUT under way rather
       * than lose to it, whatever the switch says. A room opened again since
       * keeps its row. A device that never enrolled sends nothing, since on a
       * server without turn alerts the DELETE is a 404 (D-261128-372). Where
       * the store cannot take the Leave, the journal keeps it.
       */
      store.retry();
      if (store.status() === "loading" && (await store.settled()) !== "ready") return journalLeave(roomId);
      if (store.status() !== "ready") return journalLeave(roomId);
      const left = act((s) => leaveRoom(s, roomId), "room", true);
      if (!(await left.then(() => true, () => false))) return journalLeave(roomId);
      await serial(
        async () => {
          const s = await store.read();
          if (!isListed(s, roomId) && (await mayHoldRow(s, roomId))) await remove(roomId);
          return { kind: "off" };
        },
        () => false,
      ).catch(() => undefined);
      /*
       * The DELETE goes even where a fresh store's revoke failed first, since
       * a DELETE only removes a row. The guard against the lost store's late
       * PUT is the revoke, so until it has run the Leave is not done: the
       * room waits on the revoke, Home says so, and every call and the
       * journal's timer try the revoke again (TURNALERTB-SOL-13,
       * D-261129-471).
       */
      const s = await store.read().catch(() => null);
      // A DELETE that has not landed is tried again until it does, and Home says so meanwhile (LP67-LEAVE-1).
      if (s?.fresh === false) return leftOwed(s).includes(roomId) ? "pending" : "saved";
      // The store already holds the Leave, so it is not journaled again, which would unlist the room should the person open it before the revoke (TA-B-OPUS-26).
      waits.add(roomId);
      waitsChanged();
      keepTrying();
      return "pending";
    },
    reconcile() {
      if (following) return following;
      // No longer joined once it takes the lock, since its revoke then reads, and binds it to, the store as it is.
      const joined = serial(
        () => sync(null),
        undefined,
        () => {
          if (following === joined) following = null;
        },
      );
      following = joined;
      // A call that ends before its work starts, as one whose store was replaced under its revoke, must not leave every later follow joining it.
      void joined
        .finally(() => {
          if (following === joined) following = null;
        })
        .catch(() => undefined);
      return joined;
    },
    storage: () => store.status(),
    watchStorage: (listener) => store.watch(listener),
    waiting: () => {
      const { rooms, readable } = waits.load();
      let journaled: string[] = [];
      let journalReadable = true;
      try {
        journaled = journal.load().flatMap((e) => (e.kind === "leave" ? [e.roomId] : []));
      } catch {
        // A journal that cannot be read may hold a Leave, as waits that cannot be read may.
        journalReadable = false;
      }
      return { rooms: [...new Set([...journaled, ...rooms.filter((r) => r !== CLEANUP_WAIT), ...unsent])], readable: readable && journalReadable };
    },
    watchWaiting(listener) {
      waitListeners.add(listener);
      return () => void waitListeners.delete(listener);
    },
  };
  return controller;
}
