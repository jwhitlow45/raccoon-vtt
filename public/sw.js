// RaccoonVTT's service worker: turn alerts only (docs/design/design-v1-turn-alerts.md 4.8).
//
// A plain script that Vite copies as it is, so its name never changes and it
// imports nothing a deploy could delete. It has exactly four listeners and no
// fetch listener, so no request ever passes through it: it caches nothing and
// the page's reload and chunk rules see the network as they would without it.
// It never claims or navigates a window. Each listener keeps all its work,
// posts included, inside event.waitUntil, so the browser keeps it alive until
// that work ends. client/sw.test.ts runs it.

const ICON = "/icons/app-192.png";
const NAME_MAX = 80;
const ROOM_ID = /^[0-9A-HJKMNP-TV-Z]{8}$/;

/**
 * A room path's room, read as client/lib/router.ts reads `/r/<segment>`, with
 * client/lib/roomId.ts parseRoomId's rules: trimmed, any case, spaces and
 * hyphens dropped, I and L as 1, O as 0. Null for any other path.
 */
function roomOfPath(pathname) {
  const match = /^\/r\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let segment;
  try {
    segment = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  const id = segment.trim().toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  return ROOM_ID.test(id) ? id : null;
}

/** How long a window has to say its path before its URL stands in, well inside the time a tap may still focus a window. */
const ASK_MS = 250;

/**
 * The path a window shows now. Chrome's `client.url` keeps the URL the page
 * loaded at, and the app enters and leaves rooms with history.pushState
 * (client/lib/navigation.ts), so each page answers the question itself
 * (client/features/turnAlerts/pathAnswer.ts). A window that does not
 * answer in time, as a page older than the answer, is read by its URL.
 */
function pathOf(client) {
  let url = null;
  try {
    url = new URL(client.url).pathname;
  } catch {
    // No URL to fall back on.
  }
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    let timer = null;
    const done = (path) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(path);
    };
    timer = setTimeout(() => done(url), ASK_MS);
    channel.port1.onmessage = (event) => done(event.data && typeof event.data.path === "string" ? event.data.path : url);
    try {
      client.postMessage({ t: "whichPath" }, [channel.port2]);
    } catch {
      done(url);
    }
  });
}

/** The windows on this room's own page now, uncontrolled ones included, since a page that registered the worker is not controlled by it. */
async function roomWindows(room) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const paths = await Promise.all(windows.map(pathOf));
  return windows.filter((_, i) => paths[i] !== null && roomOfPath(paths[i]) === room);
}

/** The payload the server encrypted (4.3): `{"v":1,"k":"turn","room":"K7QHMXA2","name":"Curse of Strahd"}`, or null when it cannot be read. */
function turnOf(data) {
  try {
    const body = data ? data.json() : null;
    if (!body || body.v !== 1 || body.k !== "turn" || typeof body.room !== "string" || !ROOM_ID.test(body.room) || typeof body.name !== "string") return null;
    return { room: body.room, name: body.name.slice(0, NAME_MAX) };
  } catch {
    return null;
  }
}

/**
 * Always shows a notification, since Safari ends a subscription whose
 * pushes show none. A newer alert for the same room replaces the older one
 * and buzzes again. The room's windows hear of it, so a visible one closes it.
 */
async function showTurn(data) {
  const turn = turnOf(data);
  if (!turn) {
    await self.registration.showNotification("RaccoonVTT", { body: "Open the app.", icon: ICON });
    return;
  }
  await self.registration.showNotification("Your turn", {
    body: turn.name,
    tag: `turn:${turn.room}`,
    renotify: true,
    icon: ICON,
    vibrate: [120, 80, 120],
    data: { room: turn.room },
  });
  for (const client of await roomWindows(turn.room)) client.postMessage({ t: "turnAlertShown", room: turn.room });
}

/**
 * Brings this device's page of the room forward, or opens the room in a new
 * window. It never navigates a window: another room's page may hold edits
 * that live only in its memory, and a display must stay as it is.
 */
async function openRoom(room) {
  if (typeof room !== "string" || !ROOM_ID.test(room)) {
    await self.clients.openWindow("/");
    return;
  }
  const [first] = await roomWindows(room);
  if (first) {
    await first.focus();
    return;
  }
  await self.clients.openWindow(`/r/${room.slice(0, 4)}-${room.slice(4)}`);
}

/**
 * The push service gave this browser a new endpoint. The worker subscribes
 * again under the server's key and moves this session's rows from the old
 * endpoint to the new one. With no old endpoint, or a request that fails,
 * the page's next room open mends it from its stored endpoint.
 */
async function renew(event) {
  let sub = event.newSubscription || null;
  if (!sub) {
    const res = await fetch("/api/config", { headers: { accept: "application/json" }, credentials: "same-origin" });
    if (!res.ok) return;
    const config = await res.json();
    const key = config && config.turnAlerts && config.turnAlerts.key;
    if (typeof key !== "string") return;
    sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }
  const old = event.oldSubscription && event.oldSubscription.endpoint;
  if (!old || old === sub.endpoint) return;
  const json = sub.toJSON();
  if (!json.keys || !json.keys.p256dh || !json.keys.auth) return;
  await fetch("/api/turn-alerts", {
    method: "PUT",
    headers: { accept: "application/json", "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth }, replaces: old }),
  });
}

self.addEventListener("install", (event) => {
  // A new copy takes over at once. Nothing else waits on it.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("push", (event) => {
  event.waitUntil(showTurn(event.data));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openRoom(event.notification.data && event.notification.data.room));
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(renew(event).catch(() => undefined));
});
