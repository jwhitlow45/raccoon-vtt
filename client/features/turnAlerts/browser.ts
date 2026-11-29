import { api, ApiError, type TurnAlertSubscription } from "../../lib/api.ts";
import { setTurnAlertsOn } from "../device/settings.ts";
import { readServerAlerts } from "./server.ts";
import { indexedDbStore, memoryStore, type IntentStore } from "./store.ts";
import { bytesToBase64Url, createTurnAlerts, RouteError, type TapLocks, type PushPlatform, type PushRegistration, type PushSub, type RouteFailure, type TurnAlerts } from "./subscription.ts";

/*
 * The real browser and server behind subscription.ts. Every API is looked
 * for before it is used (client/lib/secureContext.test.ts): plain HTTP, as
 * the desktop app serves players, has none of them, and the group never
 * shows there since that server sends no alerts.
 */

/** How long a new worker may take to become active before turning on gives up. */
const ACTIVATE_MS = 10_000;

function hasWorkers(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator;
}

function wrapSub(sub: PushSubscription): PushSub {
  return {
    endpoint: sub.endpoint,
    key: () => {
      const key = sub.options?.applicationServerKey;
      return key ? new Uint8Array(key) : null;
    },
    json: (): TurnAlertSubscription | null => {
      const p256dh = sub.getKey("p256dh");
      const auth = sub.getKey("auth");
      return p256dh && auth ? { endpoint: sub.endpoint, keys: { p256dh: bytesToBase64Url(new Uint8Array(p256dh)), auth: bytesToBase64Url(new Uint8Array(auth)) } } : null;
    },
    unsubscribe: () => sub.unsubscribe(),
  };
}

function wrapRegistration(reg: ServiceWorkerRegistration): PushRegistration {
  return {
    subscription: async () => {
      const sub = await reg.pushManager.getSubscription();
      return sub ? wrapSub(sub) : null;
    },
    subscribe: async (key) => wrapSub(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as Uint8Array<ArrayBuffer> })),
    update: () => reg.update().then(() => undefined),
    unregister: () => reg.unregister(),
  };
}

/** Resolves once the registration has an active worker, which a subscribe needs. */
function activated(reg: ServiceWorkerRegistration): Promise<void> {
  if (reg.active) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const worker = reg.installing ?? reg.waiting;
    const timer = setTimeout(() => reject(new Error("the worker did not become active")), ACTIVATE_MS);
    const done = () => {
      if (!reg.active) return;
      clearTimeout(timer);
      worker?.removeEventListener("statechange", done);
      resolve();
    };
    worker?.addEventListener("statechange", done);
    done();
  });
}

export const browserPlatform: PushPlatform = {
  permission: () => (typeof Notification === "undefined" ? null : Notification.permission),
  requestPermission: () => {
    if (typeof Notification === "undefined") return Promise.resolve("denied");
    // Older Safari answers through the callback and returns nothing.
    return new Promise((resolve) => {
      const asked = Notification.requestPermission(resolve) as Promise<NotificationPermission> | undefined;
      void asked?.then(resolve, () => resolve("denied"));
    });
  },
  registration: async () => {
    if (!hasWorkers()) return null;
    const reg = await navigator.serviceWorker.getRegistration("/");
    return reg ? wrapRegistration(reg) : null;
  },
  register: async () => {
    if (!hasWorkers()) throw new Error("no service worker here");
    // The server sends sw.js with no-cache as well, so every update check reaches it (4.8).
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    await activated(reg);
    return wrapRegistration(reg);
  },
};

/** The server's code for an error, read from the body too, since the client's list of codes is the server lane's to extend. */
function codeOf(err: ApiError): string | undefined {
  const raw = err.code ?? err.detail.error ?? err.detail.code;
  return typeof raw === "string" ? raw : undefined;
}

/** Exported for the unit test. */
export function routeFailure(err: unknown): RouteFailure {
  if (!(err instanceof ApiError)) return "other";
  if (err.status === 0) return "network";
  const code = codeOf(err);
  if (code === "push_service_unknown") return "service";
  if (code === "turn_alerts_off") return "off";
  if (code === "turn_alerts_epoch") return "epoch";
  // Signed out, removed, or made the DM: no row of this device's belongs in the room.
  if (code === "no_session" || code === "no_access" || code === "not_a_player") return "gone";
  return "other";
}

/** Exported for the unit test. A refused epoch carries the session's, which the resend moves above. */
export function routeError(err: unknown): RouteError {
  const why = routeFailure(err);
  const epoch = err instanceof ApiError && typeof err.detail.epoch === "string" ? err.detail.epoch : undefined;
  return new RouteError(why, why === "epoch" ? epoch : undefined);
}

const rethrow = (err: unknown): never => {
  throw routeError(err);
};

/** The store in IndexedDB, opened as the page loads, or this page's memory where there is none (D-261129-430). */
function intentStore(): IntentStore {
  return typeof indexedDB === "undefined" ? memoryStore() : indexedDbStore(indexedDB);
}

/** The channel every tab of this browser hears the store's changes on, which only a later commit can send. */
const CHANNEL = "raccoon.turnAlerts";

/** Each tap on's own Web Lock, held from the tap until its turning on ends, and let go by the browser as the page closes, so another tab can tell when the tapping tab has gone. */
const tapLocks: TapLocks = {
  hold(id) {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    void navigator.locks.request(`raccoon.turnAlerts.tap.${id}`, () => held).catch(() => undefined);
    return release;
  },
  free: (id) => navigator.locks.request(`raccoon.turnAlerts.tap.${id}`, { ifAvailable: true }, async (lock) => lock !== null),
};

let shared: TurnAlerts | null = null;

/** The page's one controller, so the switch's tap and a room open's sync take turns. */
export function turnAlerts(): TurnAlerts {
  if (shared) return shared;
  /*
   * Another tab's change to the store reaches this page on the channel,
   * posted after its commit, so the page reads it from the store under the
   * lock, as a room open does. A message never reaches the tab that posted
   * it, which follows its own change in its own work.
   */
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  const controller = createTurnAlerts({
    platform: browserPlatform,
    server: {
      config: readServerAlerts,
      put: (roomId, subscription, order, gen) => api.putTurnAlerts(roomId, { ...subscription, order, gen }).catch(rethrow),
      remove: (roomId, order) => api.deleteTurnAlerts(roomId, order).catch(rethrow),
      renew: (subscription) => api.renewTurnAlerts(subscription).catch(rethrow),
    },
    store: intentStore(),
    setting: { set: setTurnAlertsOn },
    wake: () => channel?.postMessage("changed"),
    ...(typeof navigator !== "undefined" && "locks" in navigator ? { exclusive: (work) => navigator.locks.request("raccoon.turnAlerts", () => work()), tapLocks } : {}),
  });
  if (channel) {
    channel.onmessage = () => void controller.reconcile().catch(() => undefined);
    // Node, where the unit tests load this file, keeps a process alive while a channel is open. A page has nothing to keep alive.
    (channel as { unref?: () => void }).unref?.();
  }
  shared = controller;
  return shared;
}
