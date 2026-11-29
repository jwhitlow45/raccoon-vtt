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

/** The endpoint this device last stored on the server, sent as `replaces` once the browser's endpoint changes. */
export const ENDPOINT_KEY = "raccoon.turnAlerts.endpoint";
/**
 * The endpoint a key change unsubscribed, until the server's rows have moved
 * from it. The worker's renewal can move every row to an endpoint the page
 * never stored, so after a key change the rows may hold this one rather
 * than ENDPOINT_KEY's (TURNALERTB-SOL-03).
 */
export const DROPPED_KEY = "raccoon.turnAlerts.dropped";
/** The rooms whose DELETE failed, as a JSON list, retried at each room open (D-261128-268). */
export const CLEANUP_KEY = "raccoon.turnAlerts.cleanup";
/**
 * The rooms this device wants alerts in, one key each,
 * `raccoon.turnAlerts.room.K7QH1MX0`: each room it turned alerts on in as a
 * player, or opened as a player while the newest tap was on, and has not
 * left or forgotten since. It changes as the person acts, not as requests
 * land, so a late answer never brings a room back, and a key per room makes
 * each change one write, which no other tab's write can undo, as a list read
 * and written again could be (Web Storage locks nothing across tabs). A new
 * subscription that no old endpoint leads to, as after the switch went off
 * and on, is stored in each of them (LP65-ROWS-2).
 */
export const ROOM_PREFIX = "raccoon.turnAlerts.room.";
/**
 * The endpoint each room's row was last stored under, one key each,
 * `raccoon.turnAlerts.row.K7QH1MX0`, written by the work once the server
 * has it, apart from the room's key that the person's actions write. A
 * turning on and a room open store every listed room whose row is not
 * under the current subscription (TURNALERTB-SOL-08), and a PUT that fails
 * leaves it so, for the next room open to try again.
 */
export const ROW_PREFIX = "raccoon.turnAlerts.row.";
/** At most this many rooms are listed. */
const ROOMS_MAX = 100;
/**
 * The newest tap of the switch in any tab,
 * `{"seq":7,"at":1764360000000,"id":"k3x9q2","on":true}`, timed and
 * numbered as it is made and told apart by its id, so work that finishes
 * late can tell whether a newer tap has decided since, and two tabs that
 * number the same tap at the same moment resolve to the one storage kept
 * (TURNALERTB-SOL-01).
 */
export const TAP_KEY = "raccoon.turnAlerts.tap";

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
 * A Web Lock held for each tap from the tap to the end of its turning on
 * (TA-B-OPUS-09), so a room open in another tab can tell a turning on
 * under way from one whose tab closed: `free` is true only when nobody
 * holds that tap's lock.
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
  /** A tap's id, random enough that two tabs never make the same one. */
  tapId?: () => string;
  /** The device's clock, which every tab shares, so taps order by when they were made. */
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
  const tapId = deps.tapId ?? (() => Math.random().toString(36).slice(2, 12));
  const now = deps.now ?? (() => Date.now());

  /*
   * Storage as this page last wrote it, where a write did not land, so its
   * own choices stand on a device whose storage refuses writes. Another
   * tab cannot see them there, and nothing could make it.
   */
  const unsaved = new Map<string, string | null>();
  const store = {
    get: (key: string): string | null => (unsaved.has(key) ? unsaved.get(key)! : keep.get(key)),
    set(key: string, value: string | null): void {
      if (keep.set(key, value)) unsaved.delete(key);
      else unsaved.set(key, value);
    },
    keys(prefix: string): string[] {
      const found = new Set(keep.keys(prefix));
      for (const [key, value] of unsaved) if (key.startsWith(prefix)) value === null ? found.delete(key) : found.add(key);
      return [...found];
    },
  };

  /** A stored list of rooms, the newest last, read up to 100. */
  const roomList = (key: string) => {
    const read = (): string[] => {
      try {
        const list: unknown = JSON.parse(store.get(key) ?? "[]");
        return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string").slice(0, 100) : [];
      } catch {
        return [];
      }
    };
    const write = (rooms: readonly string[]) => store.set(key, rooms.length === 0 ? null : JSON.stringify([...new Set(rooms)]));
    return { read, add: (roomId: string) => write([...read().filter((id) => id !== roomId), roomId]), drop: (roomId: string) => write(read().filter((id) => id !== roomId)) };
  };
  const cleanupRooms = roomList(CLEANUP_KEY);
  const cleanup = cleanupRooms.read;
  const addCleanup = cleanupRooms.add;
  const dropCleanup = cleanupRooms.drop;
  const roomKey = (roomId: string) => `${ROOM_PREFIX}${roomId}`;
  const rowKey = (roomId: string) => `${ROW_PREFIX}${roomId}`;
  const rowOf = (roomId: string) => store.get(rowKey(roomId));
  /** The server moved every row of this session's that held `from` to `to`, as a `replaces` does. */
  const rowsMoved = (from: string, to: string) => {
    for (const key of store.keys(ROW_PREFIX)) if (store.get(key) === from) store.set(key, to);
  };
  /** Whether this device wants alerts in the room now. */
  const listed = (roomId: string) => store.get(roomKey(roomId)) !== null;
  const enrolled = {
    read: (): string[] =>
      store
        .keys(ROOM_PREFIX)
        .map((key) => key.slice(ROOM_PREFIX.length))
        .sort()
        .slice(0, ROOMS_MAX),
    add(roomId: string): void {
      if (!listed(roomId) && enrolled.read().length >= ROOMS_MAX) return;
      store.set(roomKey(roomId), "1");
    },
    drop: (roomId: string): void => store.set(roomKey(roomId), null),
  };

  /** One DELETE, kept for the next room open when it fails. A server that sends no alerts holds no rows, so its 404 is done too. */
  async function remove(roomId: string): Promise<boolean> {
    try {
      await server.remove(roomId);
      dropCleanup(roomId);
      store.set(rowKey(roomId), null);
      return true;
    } catch (err) {
      if (err instanceof RouteError && err.why === "off") {
        dropCleanup(roomId);
        store.set(rowKey(roomId), null);
        return true;
      }
      addCleanup(roomId);
      return false;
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
        store.set(ENDPOINT_KEY, null);
        store.set(DROPPED_KEY, null);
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
   * endpoint so dropped, which the server's rows still hold, set before the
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
        store.set(DROPPED_KEY, sub.endpoint);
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
   * dropped first, then the one this page stored. Both can hold rows at
   * once after the worker's renewal, which the page never hears of, so the
   * second goes in its own renewal after the PUT (TURNALERTB-SOL-03).
   */
  function body(sub: PushSub, old: string | null): Enrollment | null {
    const json = sub.json();
    if (!json) return null;
    const previous = [...new Set([old, store.get(DROPPED_KEY), store.get(ENDPOINT_KEY)])].filter((e): e is string => typeof e === "string" && e !== "" && e !== json.endpoint);
    const [replaces, ...more] = previous;
    return { subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, ...(replaces ? { replaces } : {}) }, more };
  }

  type Tap = { seq: number; at: number; id: string; on: boolean };
  const storedTap = (): Tap | null => {
    try {
      const tap: unknown = JSON.parse(keep.get(TAP_KEY) ?? "null");
      const t = tap as Tap;
      return typeof tap === "object" && tap !== null && typeof t.seq === "number" && typeof t.at === "number" && typeof t.id === "string" && typeof t.on === "boolean" ? t : null;
    } catch {
      return null;
    }
  };
  /** This page's newest tap, whether or not storage kept it (TURNALERTB-SOL-07). */
  let ownTap: Tap | null = null;
  /**
   * The newest tap this page knows of: the stored one, unless this page's
   * own is newer, as when storage did not keep it or another tab's write
   * from a stale read put an older one back. Taps are ordered by when they
   * were made, then by number, since a tab that read storage before
   * another's tap numbers its own too low. Of two alike, the stored one
   * stands, since storage kept it, and every tab orders them the same way.
   */
  const newest = (): Tap | null => {
    const stored = storedTap();
    if (!ownTap || stored?.id === ownTap.id) return stored ?? ownTap;
    if (!stored) return ownTap;
    const ownNewer = ownTap.at !== stored.at ? ownTap.at > stored.at : ownTap.seq > stored.seq;
    return ownNewer ? ownTap : stored;
  };
  /** A tap as it is made, numbered after every tap this page knows of. */
  const newTap = (on: boolean): Tap => {
    const tap = { seq: Math.max(storedTap()?.seq ?? 0, ownTap?.seq ?? 0) + 1, at: now(), id: tapId(), on };
    ownTap = tap;
    keep.set(TAP_KEY, JSON.stringify(tap));
    return tap;
  };
  const newestTap = (tap: Tap) => newest()?.id === tap.id;
  /** The switch as the newest tap left it, or as stored where no tap was ever numbered, as on a device that turned alerts on before taps were. */
  const wanted = () => newest()?.on ?? setting.fresh();
  /** A turning on that did not end on leaves the newest tap off, so a room open does not wait for it. */
  const tapEnded = (tap: Tap) => {
    if (!newestTap(tap)) return;
    const ended = { ...tap, on: false };
    if (ownTap?.id === tap.id) ownTap = ended;
    keep.set(TAP_KEY, JSON.stringify(ended));
  };

  /**
   * Stores the subscription: the room's PUT when there is a room, which
   * moves the rows holding its `replaces`, then a renewal for each other
   * endpoint the rows may hold, all of them from a DM's page. A renewal that
   * fails leaves the stored endpoint as it was, so the next room open names
   * it again. A subscription that no old endpoint leads to, as after the
   * switch went off and on, is then stored in each listed room, since no
   * `replaces` reaches their rows (LP65-ROWS-2, TURNALERTB-SOL-06).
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
      rowsMoved(replaces, endpoint);
    }
    if (roomId !== null) await putRoom(roomId, subscription);
    if (!renewed) return;
    // Every request named an endpoint the rows may hold, so none holds them now.
    store.set(DROPPED_KEY, null);
    store.set(ENDPOINT_KEY, endpoint);
    for (const other of enrolled.read()) {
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

  /** One room's PUT. A room where this device holds no player's grant now leaves the list. */
  async function putRoom(roomId: string, subscription: TurnAlertSubscription): Promise<void> {
    putRooms.add(roomId);
    try {
      await server.put(roomId, subscription);
    } catch (err) {
      if (err instanceof RouteError && err.why === "gone") enrolled.drop(roomId);
      throw err;
    }
    if (subscription.replaces !== undefined) rowsMoved(subscription.replaces, subscription.endpoint);
    store.set(rowKey(roomId), subscription.endpoint);
    dropCleanup(roomId);
  }

  /*
   * Each call one at a time, in this page's order and then under the lock
   * every tab takes (D-261128-268, TURNALERTB-SOL-01). Every call runs: a
   * tap that a newer one decided after yields by the tap's number, and the
   * rest read the newest tap and the room list as they are when their turn
   * comes, so the end follows the order the person acted in, whatever order
   * the work finishes in.
   */
  let chain: Promise<unknown> = Promise.resolve();
  /** The rooms this page sent a PUT for, which may hold a row though the PUT seemed to fail. */
  const putRooms = new Set<string>();
  function serial(work: () => Promise<Outcome>): Promise<Outcome> {
    const run = chain.then(() => exclusive(work));
    chain = run.catch(() => undefined);
    return run;
  }

  async function on(roomId: string, role: Role, granted: "default" | "granted" | "denied", tap: Tap): Promise<Outcome> {
    if (!newestTap(tap)) return { kind: "superseded" };
    /** The newest tap ends off, so the subscription an older turning on left behind goes too. */
    const refuse = async (failure: TurnAlertsFailure): Promise<Outcome> => {
      if (newestTap(tap)) {
        tapEnded(tap);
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
      await sub.unsubscribe().then(() => store.set(ENDPOINT_KEY, null), () => undefined);
      return await refuse(why === "network" ? "network" : why === "service" ? "service" : "failed");
    }
    // A newer tap, in any tab, decides the switch: a turning off after this one cleans up after it.
    if (!newestTap(tap)) return { kind: "superseded" };
    setting.set(true);
    return { kind: "on" };
  }

  /** Turning off, unless a newer tap in any tab has decided since. */
  async function off(roomId: string, role: Role, tap: Tap): Promise<Outcome> {
    // Only a newer tap seen in storage, or a newer one of this page's, makes it yield: a write that failed never does (TURNALERTB-SOL-07).
    if (!newestTap(tap)) return { kind: "superseded" };
    setting.set(false);
    await unsubscribe(await registration());
    if (role === "player") await remove(roomId);
    return { kind: "off" };
  }

  /**
   * Whether this device may hold a row for the room: an endpoint stored, a
   * subscription held, or a PUT this page sent for it. A device with none
   * never enrolled, so it holds no row. A subscription that cannot be read
   * leaves the room in the cleanup list for the next room open.
   */
  async function mayHoldRow(roomId: string): Promise<boolean> {
    if (store.get(ENDPOINT_KEY) !== null || rowOf(roomId) !== null || putRooms.has(roomId)) return true;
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

  async function sync(roomId: string): Promise<Outcome> {
    const alerts = await server.config();
    if (alerts.kind === "unknown") return { kind: "synced" };
    if (alerts.kind === "off") {
      await dropWorker(await registration());
      return { kind: "synced" };
    }
    // Another tab may have tapped since this page read the switch, and the subscription is the browser's, not the page's.
    const wantOn = wanted();
    // A room listed again since its DELETE failed gets its PUT instead.
    for (const id of cleanup()) if (!(wantOn && listed(id))) await remove(id);
    if (!wantOn) {
      if (await unsubscribe(await registration())) await remove(roomId);
      return { kind: "synced" };
    }
    if (!setting.fresh()) {
      // The newest tap is on, but its turning on has not ended: it stores every listed room once it does, unless its tab closed first.
      const tap = newest();
      if (!tap || !deps.tapLocks || !(await deps.tapLocks.free(tap.id))) return { kind: "synced" };
      tapEnded(tap);
      if (await unsubscribe(await registration())) await remove(roomId);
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
    const dropped = { old: null as string | null };
    let sub: PushSub;
    try {
      sub = await subscribed(reg, base64UrlToBytes(alerts.key), dropped);
    } catch {
      // Without a tap a browser may refuse a new subscription, and after a key change the old one is gone already, so only a tap mends it.
      setting.set(false);
      return { kind: "stopped", failure: dropped.old !== null ? "keyChanged" : "failed" };
    }
    const enrollment = body(sub, dropped.old);
    if (!enrollment) return { kind: "synced" };
    try {
      // Left since it opened, or opened while the switch was off: no row for it, but a subscription just renewed still moves the rows of the listed rooms.
      const own = listed(roomId) ? roomId : null;
      await enroll(own, enrollment);
      await caughtUp(reg, own, enrollment);
    } catch {
      // Tried again at the next room open.
    }
    return { kind: "synced" };
  }

  return {
    turnOn(roomId, role) {
      // Before anything waits, so the browser still counts the tap (Safari asks for one).
      const permission = platform.requestPermission();
      const tap = newTap(true);
      const release = deps.tapLocks?.hold(tap.id) ?? (() => undefined);
      if (role === "player") enrolled.add(roomId);
      // The prompt is answered before the lock is taken, so other tabs do not wait on it (TA-B-OPUS-07).
      return permission
        .then(
          (granted) => serial(() => on(roomId, role, granted, tap)),
          () => serial(() => on(roomId, role, "denied", tap)),
        )
        .finally(release);
    },
    turnOff(roomId, role) {
      setting.set(false);
      const tap = newTap(false);
      return serial(() => off(roomId, role, tap));
    },
    sync(roomId) {
      // Listed as the person opens it, so a Leave after this, in any tab, takes it off again.
      if (wanted()) enrolled.add(roomId);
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
      enrolled.drop(roomId);
      await serial(async () => {
        if (!listed(roomId) && (await mayHoldRow(roomId))) await remove(roomId);
        return { kind: "off" };
      });
    },
  };
}
