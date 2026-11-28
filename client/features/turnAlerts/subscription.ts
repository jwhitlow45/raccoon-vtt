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
 * The rooms this device stored a row in, as a JSON list, so a new
 * subscription that no old endpoint leads to, as after the switch went off
 * and on, is stored in each of them again (LP65-ROWS-2).
 */
export const ROOMS_KEY = "raccoon.turnAlerts.rooms";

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
 * off. `superseded` is a call a newer one took the place of before it ran.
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

  /**
   * The room's PUT, which moves the rows holding its `replaces`, then a
   * renewal for each other endpoint the rows may hold. A renewal that fails
   * leaves the stored endpoint as it was, so the next room open names it
   * again, while the room's own row stands. A subscription that no old
   * endpoint leads to, as after the switch went off and on, is stored in
   * each room this device enrolled before, since no `replaces` reaches
   * their rows (LP65-ROWS-2).
   */
  async function put(roomId: string, enrollment: Enrollment): Promise<void> {
    const { subscription, more } = enrollment;
    const unreached = subscription.replaces === undefined && keep.get(ENDPOINT_KEY) !== subscription.endpoint;
    await putRoom(roomId, subscription);
    dropCleanup(roomId);
    // The PUT named the dropped endpoint first, so no row holds it now.
    keep.set(DROPPED_KEY, null);
    const { endpoint, keys } = subscription;
    for (const replaces of more) {
      try {
        await server.renew({ endpoint, keys, replaces });
      } catch {
        return;
      }
    }
    keep.set(ENDPOINT_KEY, endpoint);
    if (!unreached) return;
    for (const other of enrolled.read()) {
      // One that fails stays listed, and its own room open stores it again.
      if (other !== roomId) await putRoom(other, subscription).catch(() => undefined);
    }
  }

  /** One room's PUT, which lists the room as enrolled, or takes it off where this device holds no player's grant now. */
  async function putRoom(roomId: string, subscription: TurnAlertSubscription): Promise<void> {
    putRooms.add(roomId);
    try {
      await server.put(roomId, subscription);
    } catch (err) {
      if (err instanceof RouteError && err.why === "gone") enrolled.drop(roomId);
      throw err;
    }
    enrolled.add(roomId);
  }

  /*
   * Each call one at a time, the newest winning (D-261128-268): a call
   * waits for the one before it, then for other tabs' calls, and a call
   * that a newer one followed before its turn came does not run, since the
   * newer one decides. Each reads the switch inside its turn.
   */
  let chain: Promise<unknown> = Promise.resolve();
  let newest = 0;
  /**
   * The number of the newest Leave room or Forget of each room, so a room
   * open or a turning on that began before it never stores that room's row
   * again after its DELETE (TURNALERTB-SOL-02).
   */
  const forgotten = new Map<string, number>();
  const forgottenSince = (roomId: string, n: number) => (forgotten.get(roomId) ?? 0) > n;
  /** The rooms this page sent a PUT for, which may hold a row though the PUT seemed to fail. */
  const putRooms = new Set<string>();
  /** How many of this page's own turnings on ended on, so a turning off knows whether one ended after its tap. */
  let ownOn = 0;
  function serial(work: (n: number) => Promise<Outcome>): Promise<Outcome> {
    const n = ++newest;
    const run = chain.then(() => exclusive(async (): Promise<Outcome> => (n === newest ? work(n) : { kind: "superseded" })));
    chain = run.catch(() => undefined);
    return run;
  }

  async function on(roomId: string, role: Role, permission: Promise<"default" | "granted" | "denied">, n: number): Promise<Outcome> {
    let granted: "default" | "granted" | "denied";
    try {
      granted = await permission;
    } catch {
      granted = "denied";
    }
    if (granted !== "granted") return { kind: "refused", failure: "blocked" };
    const alerts = await server.config();
    if (alerts.kind === "off") return { kind: "refused", failure: "failed" };
    if (alerts.kind === "unknown") return { kind: "refused", failure: "network" };
    const dropped = { old: null as string | null };
    let sub: PushSub;
    try {
      sub = await subscribed(await platform.register(), base64UrlToBytes(alerts.key), dropped);
    } catch (err) {
      // Brave with Google's push off, and a browser whose push service is down, fail here with an AbortError.
      return { kind: "refused", failure: notAllowed(err) ? "blocked" : "none" };
    }
    const enrollment = body(sub, dropped.old);
    if (!enrollment) {
      await sub.unsubscribe().catch(() => false);
      return { kind: "refused", failure: "none" };
    }
    // A DM gets no alerts (D-261128-233), so a DM's room stores nothing. The rooms this device plays in store their row as each opens.
    if (role === "player" && !forgottenSince(roomId, n)) {
      try {
        await put(roomId, enrollment);
      } catch (err) {
        const why = err instanceof RouteError ? err.why : "other";
        // Left subscribed, the switch would read off over a live subscription. The next sync would drop it, but the browser should not wait for one.
        await sub.unsubscribe().then(() => keep.set(ENDPOINT_KEY, null), () => undefined);
        return { kind: "refused", failure: why === "network" ? "network" : why === "service" ? "service" : "failed" };
      }
    }
    setting.set(true);
    ownOn++;
    return { kind: "on" };
  }

  /**
   * Turning off after the tap at `since`. A turning on of this page's that
   * the tap waited for, and that ended on, is older than the tap, so the
   * switch goes off again. One that another tab made since the tap is newer,
   * and holds the browser's one subscription now, so it stays
   * (TURNALERTB-SOL-01).
   */
  async function off(roomId: string, role: Role, since: number): Promise<Outcome> {
    if (ownOn !== since) setting.set(false);
    else if (setting.fresh()) {
      dropCleanup(roomId);
      return { kind: "superseded" };
    }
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

  async function sync(roomId: string, n: number): Promise<Outcome> {
    const alerts = await server.config();
    if (alerts.kind === "unknown") return { kind: "synced" };
    if (alerts.kind === "off") {
      await dropWorker(await registration());
      return { kind: "synced" };
    }
    // Another tab may have turned the switch on or off since this page read it, and the subscription is the browser's, not the page's.
    const on = setting.fresh();
    for (const id of cleanup()) if (!(on && id === roomId)) await remove(id);
    if (!on) {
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
    // Left while this room open was under way: its DELETE comes after this, and the row must not come back.
    if (!enrollment || forgottenSince(roomId, n)) return { kind: "synced" };
    try {
      await put(roomId, enrollment);
    } catch {
      // Tried again at the next room open.
    }
    return { kind: "synced" };
  }

  return {
    turnOn(roomId, role) {
      // Before anything waits, so the browser still counts the tap (Safari asks for one).
      const permission = platform.requestPermission();
      return serial((n) => on(roomId, role, permission, n));
    },
    turnOff(roomId, role) {
      setting.set(false);
      const since = ownOn;
      // Kept until its DELETE goes, so a newer call that takes this one's place still cleans up after it.
      if (role === "player") addCleanup(roomId);
      return serial(() => off(roomId, role, since));
    },
    sync(roomId) {
      return serial((n) => sync(roomId, n));
    },
    dropIfOff() {
      return serial(dropIfOff);
    },
    async forget(roomId) {
      /*
       * In turn with the room opens and taps (TURNALERTB-SOL-02), so its
       * DELETE follows a PUT under way rather than lose to it, whatever the
       * switch says: a first turning on still under way reads off until its
       * PUT lands. Kept for the next room open until it goes, as turning off
       * keeps its room, so a newer call that takes its place still deletes
       * the row. A device that never enrolled sends nothing, since on a
       * server without turn alerts the DELETE is a 404 (D-261128-372).
       */
      addCleanup(roomId);
      // Left, so turning on again does not store it.
      enrolled.drop(roomId);
      forgotten.set(roomId, newest + 1);
      await serial(async () => {
        if (await mayHoldRow(roomId)) await remove(roomId);
        else dropCleanup(roomId);
        return { kind: "off" };
      });
    },
  };
}
