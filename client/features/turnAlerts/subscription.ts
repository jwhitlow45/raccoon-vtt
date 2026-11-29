import type { TurnAlertSubscription } from "../../lib/api.ts";
import type { ServerAlerts } from "./server.ts";
import { draw, newEpoch, type IntentState, type IntentStore, type Order, type RoomRecord } from "./store.ts";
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
 * reaches it late, from a tab long closed, undoes nothing.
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
 * `RouteError.epoch` (D-261129-432).
 */
export type RouteFailure = "network" | "service" | "off" | "gone" | "epoch" | "other";

export class RouteError extends Error {
  readonly why: RouteFailure;
  /** With `epoch`: the server's epoch, which this store's must pass. */
  readonly epoch: string | undefined;
  constructor(why: RouteFailure, epoch?: string) {
    super(`turn alerts route failed: ${why}`);
    this.why = why;
    this.epoch = epoch;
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
   * Another tab changed the store (browser.ts hears it on its
   * BroadcastChannel): this page follows what the store now says, with the
   * work a room open does but for a room of its own. Calls made while one
   * waits share it.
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

  /** The store as committed now, which the switch then shows too. */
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
  const act = async <T>(change: (s: IntentState) => T, wakes: "switch" | "room" | null): Promise<T> => {
    let shown = false;
    let woken = false;
    const result = await store.update((s) => {
      const r = change(s);
      shown = shownOn(s);
      woken = wakes === "switch" || (wakes === "room" && (s.switch !== null || s.endpoint.adopted !== null || s.endpoint.stored !== null));
      return r;
    });
    setting.set(shown);
    if (woken) wake();
    return result;
  };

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
  const setRow = (roomId: string, row: string | null, when: (now: string | null) => boolean = () => true) =>
    act((s) => {
      const room = s.rooms.get(roomId);
      if (room && when(room.row)) room.row = row;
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
   * it looks again after each.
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
      } catch {
        // Found again at the next room open, while the switch is off.
        return found;
      }
      await forgetEndpoint();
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
    await act((s) => {
      if (s.endpoint.adopted !== endpoint || enrollment.made || s.endpoint.gen === 0) s.endpoint = { ...s.endpoint, adopted: endpoint, gen: draw(s) };
    }, null);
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
      if (other !== roomId && isListed(s, other) && s.rooms.get(other)?.row !== endpoint) await putRoom(other, { endpoint, keys }).catch(() => undefined);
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
    if (room.row === null) await setRow(roomId, "", (row) => row === null);
    /** Under the store's epoch as it is now, which a resend reads again. A room no longer wanted by then is not sent, and its row is not taken as stored. */
    let sent = false;
    const send = async () => {
      sent = false;
      const s = await store.read();
      const now = s.rooms.get(roomId);
      if (!now?.open || !wantsOn(s)) return;
      sent = true;
      await server.put(roomId, subscription, putOrder(s, now), orderOf(s, s.endpoint.gen));
    };
    try {
      await send().catch((err: unknown) => againAbove(err, send));
    } catch (err) {
      if (err instanceof RouteError && err.why === "gone") await act((t) => leaveRoom(t, roomId), "room");
      await setRow(roomId, "", (row) => row === null || row === subscription.endpoint);
      throw err;
    }
    // Left as may be there where nothing went: the next enrollment or cleanup reads it so.
    if (sent) await setRow(roomId, subscription.endpoint);
  }

  /**
   * One DELETE, with the order of the newest record that makes the room
   * unwanted, kept for the next room open when it fails. A server that
   * sends no alerts holds no rows, so its 404 is done too.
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
        // Tried again at each room open, as a row this device may hold.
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
  function serial(work: () => Promise<Outcome>): Promise<Outcome> {
    const run = chain.then(() => exclusive(work));
    chain = run.catch(() => undefined);
    return run;
  }

  async function on(roomId: string, role: Role, granted: "default" | "granted" | "denied", tap: Tap): Promise<Outcome> {
    try {
      if (!standing(await read(), tap)) return { kind: "superseded" };
      /** The switch ends off, so the subscription an older turning on left behind goes too. */
      const refuse = async (failure: TurnAlertsFailure): Promise<Outcome> => {
        if (standing(await read(), tap)) {
          await tapEnded(tap.id);
          await unsubscribe(await registration());
        }
        return { kind: "refused", failure };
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
        const why = err instanceof RouteError ? err.why : "other";
        // Left subscribed, the switch would read off over a live subscription. The next sync would drop it, but the browser should not wait for one.
        await sub.unsubscribe().then(forgetEndpoint, () => undefined);
        return await refuse(why === "network" ? "network" : why === "service" ? "service" : "failed");
      }
      // A newer tap, in any tab, decides the switch: a turning off after this one cleans up after it.
      const ended = await act((s) => {
        if (!standing(s, tap) || !s.switch) return false;
        s.switch = { ...s.switch, done: true };
        return true;
      }, "switch");
      return ended ? { kind: "on" } : { kind: "superseded" };
    } finally {
      letGo(tap.id);
    }
  }

  /** Turning off, unless a newer tap outranks it. */
  async function off(roomId: string, role: Role, tap: Tap): Promise<Outcome> {
    if (!standing(await read(), tap)) return { kind: "superseded" };
    await unsubscribe(await registration());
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
   * A subscription the store says nothing of, as after the browser evicted
   * the store, is dropped as the device's own tap off would drop it, with
   * that tap off written first so its DELETE has an order.
   */
  async function dropUnknown(roomId: string | null): Promise<void> {
    const reg = await registration();
    const held = (await reg?.subscription().catch(() => null)) ?? null;
    if (!held) return;
    await act((s) => {
      if (s.switch === null) s.switch = { on: false, seq: draw(s), tap: tapId(), done: true };
    }, "switch");
    if ((await unsubscribe(reg)) && roomId !== null) await remove(roomId);
  }

  /**
   * A room open's work, and with no room the work of following another
   * tab's change: the switch, the subscription and the rows are made to
   * follow what the store says.
   */
  async function sync(roomId: string | null): Promise<Outcome> {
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
      if (s.switch === null) await dropUnknown(roomId);
      else if ((await unsubscribe(await registration())) && roomId !== null) await remove(roomId);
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
      if ((await unsubscribe(await registration())) && roomId !== null) await remove(roomId);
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
    } catch {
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
    } catch {
      // Tried again at the next room open.
    }
    return { kind: "synced" };
  }

  /** A follow that has not started yet, which another change joins. */
  let following: Promise<Outcome> | null = null;

  // The switch shows what the store says from the first read.
  void read().catch(() => undefined);

  return {
    turnOn(roomId, role) {
      // Before anything waits, so the browser still counts the tap (Safari asks for one).
      const permission = platform.requestPermission();
      const id = tapId();
      const tapped = act((s) => {
        s.switch = { on: true, seq: draw(s), tap: id, done: false };
        if (role === "player") openRoom(s, roomId);
      }, "switch");
      letGo();
      if (deps.tapLocks) heldTap = { id, release: deps.tapLocks.hold(id) };
      const tap = { id, on: true };
      // The prompt is answered before the lock is taken, so other tabs do not wait on it (TA-B-OPUS-07).
      return permission.then(
        (granted) => serial(() => tapped.then(() => on(roomId, role, granted, tap))),
        () => serial(() => tapped.then(() => on(roomId, role, "denied", tap))),
      );
    },
    turnOff(roomId, role) {
      setting.set(false);
      const id = tapId();
      letGo();
      const tapped = act((s) => {
        s.switch = { on: false, seq: draw(s), tap: id, done: true };
      }, "switch");
      return serial(() => tapped.then(() => off(roomId, role, { id, on: false })));
    },
    sync(roomId) {
      // Listed as the person opens it, whatever the switch says, so turning on later, from any page, stores it, and a Leave after this, in any tab, takes it off again (TURNALERTB-SOL-10).
      const opened = act((s) => openRoom(s, roomId), "room");
      return serial(() => opened.then(() => sync(roomId)));
    },
    dropIfOff() {
      return serial(dropIfOff);
    },
    async forget(roomId) {
      /*
       * Off the list at once, then in turn with the room opens and taps
       * (TURNALERTB-SOL-02, 04), so its DELETE follows a PUT under way rather
       * than lose to it, whatever the switch says. A room opened again since
       * keeps its row. A device that never enrolled sends nothing, since on a
       * server without turn alerts the DELETE is a 404 (D-261128-372).
       */
      const left = act((s) => leaveRoom(s, roomId), "room");
      await serial(async () => {
        await left;
        const s = await store.read();
        if (!isListed(s, roomId) && (await mayHoldRow(s, roomId))) await remove(roomId);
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
