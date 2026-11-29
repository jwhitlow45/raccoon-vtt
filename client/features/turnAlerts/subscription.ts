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
 * The rooms this device wants alerts in, as a JSON list: each room it
 * turned alerts on in as a player, or opened as a player while the newest
 * tap was on, and has not left or forgotten since. It changes as the person
 * acts, not as requests land, so a late answer never brings a room back.
 * A new subscription that no old endpoint leads to, as after the switch
 * went off and on, is stored in each of them (LP65-ROWS-2).
 */
export const ROOMS_KEY = "raccoon.turnAlerts.rooms";
/**
 * The newest tap of the switch in any tab, `{"seq":7,"on":true}`, numbered
 * as it is made, so work that finishes late can tell whether a newer tap
 * has decided since (TURNALERTB-SOL-01).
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

export type Keep = { get(key: string): string | null; set(key: string, value: string | null): void };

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

  /** A stored list of rooms, the newest last, read up to 100. */
  const roomList = (key: string) => {
    const read = (): string[] => {
      try {
        const list: unknown = JSON.parse(keep.get(key) ?? "[]");
        return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string").slice(0, 100) : [];
      } catch {
        return [];
      }
    };
    const write = (rooms: readonly string[]) => keep.set(key, rooms.length === 0 ? null : JSON.stringify([...new Set(rooms)]));
    return { read, add: (roomId: string) => write([...read().filter((id) => id !== roomId), roomId]), drop: (roomId: string) => write(read().filter((id) => id !== roomId)) };
  };
  const cleanupRooms = roomList(CLEANUP_KEY);
  const cleanup = cleanupRooms.read;
  const addCleanup = cleanupRooms.add;
  const dropCleanup = cleanupRooms.drop;
  const enrolled = roomList(ROOMS_KEY);

  /** One DELETE, kept for the next room open when it fails. A server that sends no alerts holds no rows, so its 404 is done too. */
  async function remove(roomId: string): Promise<boolean> {
    try {
      await server.remove(roomId);
      dropCleanup(roomId);
      return true;
    } catch (err) {
      if (err instanceof RouteError && err.why === "off") {
        dropCleanup(roomId);
        return true;
      }
      addCleanup(roomId);
      return false;
    }
  }

  /** Unsubscribes what the browser holds, forgetting the stored endpoint once it is gone. A failure leaves it for the next sync, which finds it again. */
  async function unsubscribe(reg: PushRegistration | null): Promise<boolean> {
    if (!reg) return false;
    let sub: PushSub | null;
    try {
      sub = await reg.subscription();
    } catch {
      return false;
    }
    if (!sub) return false;
    try {
      await sub.unsubscribe();
      keep.set(ENDPOINT_KEY, null);
      keep.set(DROPPED_KEY, null);
    } catch {
      // Found again at the next room open, while the switch is off.
    }
    return true;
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
   * new subscribe so a refusal still knows the key changed.
   */
  async function subscribed(reg: PushRegistration, key: Uint8Array, dropped: { old: string | null }): Promise<PushSub> {
    let sub = await reg.subscription();
    if (sub && !underKey(sub, key)) {
      dropped.old = sub.endpoint;
      // Kept before it goes, so a PUT that fails after it still knows where the rows are.
      keep.set(DROPPED_KEY, sub.endpoint);
      await sub.unsubscribe();
      sub = null;
    }
    return sub ?? (await reg.subscribe(key));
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
    const previous = [...new Set([old, keep.get(DROPPED_KEY), keep.get(ENDPOINT_KEY)])].filter((e): e is string => typeof e === "string" && e !== "" && e !== json.endpoint);
    const [replaces, ...more] = previous;
    return { subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, ...(replaces ? { replaces } : {}) }, more };
  }

  /** Whether this device wants alerts in the room now, as the saved list says. */
  const listed = (roomId: string) => enrolled.read().includes(roomId);

  type Tap = { seq: number; on: boolean };
  const readTap = (): Tap | null => {
    try {
      const tap: unknown = JSON.parse(keep.get(TAP_KEY) ?? "null");
      return typeof tap === "object" && tap !== null && typeof (tap as Tap).seq === "number" && typeof (tap as Tap).on === "boolean" ? (tap as Tap) : null;
    } catch {
      return null;
    }
  };
  /** A tap as it is made, numbered after every tap of every tab before it. */
  const newTap = (on: boolean): Tap => {
    const tap = { seq: (readTap()?.seq ?? 0) + 1, on };
    keep.set(TAP_KEY, JSON.stringify(tap));
    return tap;
  };
  const newestTap = (tap: Tap) => readTap()?.seq === tap.seq;
  /** The switch as the newest tap left it, or as stored where no tap was ever numbered, as on a device that turned alerts on before taps were. */
  const wanted = () => readTap()?.on ?? setting.fresh();
  /** A turning on that did not end on leaves the newest tap off, so a room open does not wait for it. */
  const tapEnded = (tap: Tap) => {
    if (newestTap(tap)) keep.set(TAP_KEY, JSON.stringify({ seq: tap.seq, on: false }));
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
    const unreached = first === undefined && keep.get(ENDPOINT_KEY) !== endpoint;
    if (roomId !== null) await putRoom(roomId, subscription);
    for (const replaces of roomId === null && first !== undefined ? [first, ...more] : more) {
      try {
        await server.renew({ endpoint, keys, replaces });
      } catch {
        return;
      }
    }
    // The first request named the dropped endpoint, so no row holds it now.
    keep.set(DROPPED_KEY, null);
    keep.set(ENDPOINT_KEY, endpoint);
    if (!unreached) return;
    for (const other of enrolled.read()) {
      // Read again before each, so a room left meanwhile is not stored. One that fails stays listed, and its own room open stores it again.
      if (other !== roomId && listed(other)) await putRoom(other, { endpoint, keys }).catch(() => undefined);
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
    const refuse = (failure: TurnAlertsFailure): Outcome => {
      tapEnded(tap);
      return { kind: "refused", failure };
    };
    if (granted !== "granted") return refuse("blocked");
    const alerts = await server.config();
    if (alerts.kind === "off") return refuse("failed");
    if (alerts.kind === "unknown") return refuse("network");
    const dropped = { old: null as string | null };
    let sub: PushSub;
    try {
      sub = await subscribed(await platform.register(), base64UrlToBytes(alerts.key), dropped);
    } catch (err) {
      // Brave with Google's push off, and a browser whose push service is down, fail here with an AbortError.
      return refuse(notAllowed(err) ? "blocked" : "none");
    }
    const enrollment = body(sub, dropped.old);
    if (!enrollment) {
      await sub.unsubscribe().catch(() => false);
      return refuse("none");
    }
    try {
      // A DM gets no alerts (D-261128-233), so a DM's room stores nothing, and a room left since the tap neither.
      await enroll(role === "player" && listed(roomId) ? roomId : null, enrollment);
    } catch (err) {
      const why = err instanceof RouteError ? err.why : "other";
      // Left subscribed, the switch would read off over a live subscription. The next sync would drop it, but the browser should not wait for one.
      await sub.unsubscribe().then(() => keep.set(ENDPOINT_KEY, null), () => undefined);
      return refuse(why === "network" ? "network" : why === "service" ? "service" : "failed");
    }
    // A newer tap, in any tab, decides the switch: a turning off after this one cleans up after it.
    if (!newestTap(tap)) return { kind: "superseded" };
    setting.set(true);
    return { kind: "on" };
  }

  /** Turning off, unless a newer tap in any tab has decided since. */
  async function off(roomId: string, role: Role, tap: Tap): Promise<Outcome> {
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
    if (keep.get(ENDPOINT_KEY) !== null || putRooms.has(roomId)) return true;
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
    // The newest tap is on, but its turning on has not ended: it stores every listed room once it does.
    if (!setting.fresh()) return { kind: "synced" };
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
    // Left since it opened, or opened while the switch was off: no row for it.
    if (!enrollment || !listed(roomId)) return { kind: "synced" };
    try {
      await enroll(roomId, enrollment);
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
      if (role === "player") enrolled.add(roomId);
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
