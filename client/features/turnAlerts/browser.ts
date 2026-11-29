import { api, ApiError, type TurnAlertSubscription } from "../../lib/api.ts";
import { setTurnAlertsOn } from "../device/settings.ts";
import { readServerAlerts } from "./server.ts";
import { blockedStore, indexedDbStore, type IntentStore } from "./store.ts";
import {
  bytesToBase64Url,
  createTurnAlerts,
  type Journal,
  type JournalEntry,
  type RevokeWaits,
  RouteError,
  type TapLocks,
  type PushPlatform,
  type PushRegistration,
  type PushSub,
  type RouteFailure,
  type TurnAlerts,
} from "./subscription.ts";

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
  if (err.status === 429) return "busy";
  // Signed out, removed, or made the DM: no row of this device's belongs in the room.
  if (code === "no_session" || code === "no_access" || code === "not_a_player") return "gone";
  return "other";
}

/** Exported for the unit test. A refused epoch carries the session's, which the resend moves above, and a 429 its Retry-After. */
export function routeError(err: unknown): RouteError {
  const why = routeFailure(err);
  const epoch = err instanceof ApiError && typeof err.detail.epoch === "string" ? err.detail.epoch : undefined;
  return new RouteError(why, why === "epoch" ? epoch : undefined, why === "busy" && err instanceof ApiError ? err.retryAfterMs : null);
}

const rethrow = (err: unknown): never => {
  throw routeError(err);
};

/** The store in IndexedDB, opened as the page loads (D-261129-430), or a blocked one where the browser has none (D-261129-450). */
function intentStore(): IntentStore {
  return typeof indexedDB === "undefined" ? blockedStore() : indexedDbStore(indexedDB);
}

/** Each journal entry's own localStorage key is this, then its id. */
const JOURNAL_PREFIX = "raccoon.turnAlerts.journal.";

function isEntry(value: unknown): value is JournalEntry {
  const e = value as { id?: unknown; kind?: unknown; roomId?: unknown } | null;
  return typeof e?.id === "string" && (e.kind === "off" || (e.kind === "leave" && typeof e.roomId === "string"));
}

/**
 * The journal in localStorage, which every tab shares and which outlives
 * the page (TA-B-OPUS-17), so a Leave made in a page whose store failed
 * commits at the next page load that has one, Home included. Each entry
 * has a key of its own (TURNALERTB-SOL-15, SEC-05): adding is one write and
 * removing deletes only the committed entries' own keys, so no tab's write
 * can drop another tab's entry, as a shared list rewritten from a stale
 * read would. Only an entry localStorage refused stays in this page's
 * memory, so one another tab committed never comes back from a copy here,
 * and an entry this page removed is skipped here even where its key would
 * not delete.
 */
export function storageJournal(storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> | null): Journal {
  let unstored: JournalEntry[] = [];
  /** The ids this page committed and removed, skipped in every later load, so one whose key would not delete is never committed again (TA-B-OPUS-25). */
  const removed = new Set<string>();
  /** What localStorage holds, or null where it cannot be read. */
  const stored = (): JournalEntry[] | null => {
    if (!storage) return null;
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(JOURNAL_PREFIX)) keys.push(key);
      }
      const entries: JournalEntry[] = [];
      for (const key of keys) {
        // Outside the parse's catch: a read that throws makes the whole journal unreadable, never one entry fewer (TURNALERTB-SOL-16).
        const raw = storage.getItem(key);
        let entry: unknown;
        try {
          entry = JSON.parse(raw ?? "null") as unknown;
        } catch {
          // A value that does not parse is no Leave or Off of the person's.
          continue;
        }
        if (isEntry(entry) && key === JOURNAL_PREFIX + entry.id && !removed.has(entry.id)) entries.push(entry);
      }
      return entries;
    } catch {
      return null;
    }
  };
  return {
    load() {
      const shared = storage ? stored() : [];
      // Unreadable is not empty: another tab's Off may be there, so the caller stops what would add alerts (TURNALERTB-SOL-16).
      if (shared === null) throw new Error("turn alerts journal unreadable");
      return [...shared, ...unstored.filter((e) => !shared.some((s) => s.id === e.id))];
    },
    add(entry) {
      try {
        if (!storage) throw new Error("no localStorage");
        storage.setItem(JOURNAL_PREFIX + entry.id, JSON.stringify(entry));
      } catch {
        unstored = [...unstored, entry];
      }
    },
    remove(ids) {
      unstored = unstored.filter((e) => !ids.includes(e.id));
      for (const id of ids) {
        removed.add(id);
        try {
          storage?.removeItem(JOURNAL_PREFIX + id);
        } catch {
          // The key stays for other tabs and later pages, which would commit it again with a higher seq, and could so undo a later On or reopen: this page at least skips it (D-261129-472).
        }
      }
    },
  };
}

/** Each room whose cancellation waits on a fresh store's revoke has a localStorage key of its own: this, then the room's id. */
const WAIT_PREFIX = "raccoon.turnAlerts.revokeWait.";

/**
 * The rooms whose cancellation waits on a fresh store's revoke
 * (TA-B-OPUS-26), in localStorage, so Home's notice after a Leave room
 * reports them and a later page load retries the revoke. A key per room,
 * as the journal keeps, so no tab's write drops another's. One localStorage
 * refused stays in this page's memory. Waits localStorage cannot read come
 * back as this page's own, marked unreadable, so the page counts more as
 * possibly waiting (TURNALERTB-SOL-17, D-261129-481).
 */
export function storageWaits(storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> | null): RevokeWaits {
  let unstored: string[] = [];
  /** The rooms localStorage holds, or null where it cannot be read. */
  const stored = (): string[] | null => {
    if (!storage) return [];
    try {
      const found: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(WAIT_PREFIX)) found.push(key.slice(WAIT_PREFIX.length));
      }
      return found;
    } catch {
      return null;
    }
  };
  return {
    load() {
      const rooms = stored();
      const all = [...(rooms ?? [])];
      for (const room of unstored) if (!all.includes(room)) all.push(room);
      return { rooms: all, readable: rooms !== null };
    },
    add(roomId) {
      try {
        if (!storage) throw new Error("no localStorage");
        storage.setItem(WAIT_PREFIX + roomId, "1");
      } catch {
        if (!unstored.includes(roomId)) unstored = [...unstored, roomId];
      }
    },
    remove(roomIds) {
      unstored = unstored.filter((r) => !roomIds.includes(r));
      for (const room of roomIds) {
        try {
          storage?.removeItem(WAIT_PREFIX + room);
        } catch {
          // Each on its own, so one key that will not delete keeps no other (TA-B-OPUS-27). It stays, and the notice with it.
        }
      }
    },
  };
}

/**
 * The page's localStorage, or null where the page has none at all, as in
 * Node. One whose access throws, as where the browser blocks site data, is
 * a storage that cannot be read rather than none, so the journal says so.
 */
function localStorageOrNull(): Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    const refused = (): never => {
      throw new DOMException("localStorage is not available", "SecurityError");
    };
    return {
      getItem: refused,
      setItem: refused,
      removeItem: refused,
      key: refused,
      get length(): number {
        return refused();
      },
    };
  }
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
    journal: storageJournal(localStorageOrNull()),
    waits: storageWaits(localStorageOrNull()),
    every: (ms, tick) => {
      const timer = setInterval(tick, ms);
      // Node, where the unit tests load this file, keeps a process alive while a timer runs. A page has nothing to keep alive.
      (timer as { unref?: () => void }).unref?.();
      return () => clearInterval(timer);
    },
    wake: () => channel?.postMessage("changed"),
    online: (back) => {
      if (typeof window !== "undefined") window.addEventListener("online", back);
    },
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
