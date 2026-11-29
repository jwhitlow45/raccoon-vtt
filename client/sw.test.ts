import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import vm from "node:vm";
import { parseRoute } from "./lib/router.ts";

/*
 * public/sw.js, the turn alerts' worker (docs/design/design-v1-turn-alerts.md
 * 4.8), run as the browser runs it: a plain script in a context of its own,
 * with a fake `self`, `registration` and `clients`. `matchAll` returns an
 * uncontrolled window only when asked with includeUncontrolled, as a
 * browser does, since a page that registered the worker is not controlled
 * by it. Every fake answers a few milliseconds later, so work left outside
 * event.waitUntil would land after the event's promise settles.
 */

const SOURCE = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://vtt.example";
const ROOM = "K7QH1MX0";
const KEY = "BPUB_test-key";

const later = <T>(value: T, ms = 3): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));
/** What the worker hands a fake, copied out of its context, whose objects and arrays have prototypes of their own. */
const plain = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

type Notification = { title: string; options: Record<string, unknown> };
/**
 * A window as the worker sees it: `url` is where the page loaded, and
 * `shows` the path it answers when asked, which the app's own moves
 * change, or null for a page that never answers, as one older than the
 * answer.
 */
type FakeWindow = { url: string; shows: string | null; controlled: boolean; focused: number; navigated: string[]; posts: unknown[]; asked: number };

function window(path: string, controlled = false, shows: string | null = path): FakeWindow {
  return { url: `${ORIGIN}${path}`, shows, controlled, focused: 0, navigated: [], posts: [], asked: 0 };
}

type Fetched = { url: string; init: { method?: string; headers?: Record<string, string>; credentials?: string; body?: string } | undefined };

function load(opts: { windows?: FakeWindow[]; config?: unknown; configStatus?: number; putStatus?: number } = {}) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const shown: Notification[] = [];
  const opened: string[] = [];
  const fetched: Fetched[] = [];
  const subscribed: unknown[] = [];
  const matchAll: unknown[] = [];
  let skipped = 0;
  /** Each effect in order, with whether an event's promise had settled before it. */
  const effects: string[] = [];
  let settled = false;
  const effect = (what: string) => effects.push(settled ? `late ${what}` : what);
  /** A fake's answer, a moment later, marked done as it lands, so a promise the worker never waited on lands late. */
  const answer = async <T>(what: string, value: T, ms?: number): Promise<T> => {
    const v = await later(value, ms);
    effect(`${what} done`);
    return v;
  };
  const windows = opts.windows ?? [];
  const client = (w: FakeWindow) => ({
    url: w.url,
    type: "window",
    focus: () => {
      effect("focus");
      w.focused++;
      return answer("focus", undefined);
    },
    navigate: (url: string) => {
      effect("navigate");
      w.navigated.push(url);
      return answer("navigate", undefined);
    },
    postMessage: (message: unknown, transfer?: { postMessage(data: unknown): void }[]) => {
      if ((message as { t?: unknown }).t === "whichPath") {
        effect("ask");
        w.asked++;
        const port = transfer?.[0];
        if (w.shows !== null && port) void later(w.shows).then((path) => port.postMessage({ path }));
        return;
      }
      effect("post");
      w.posts.push(plain(message));
    },
  });
  const self = {
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    skipWaiting() {
      effect("skipWaiting");
      skipped++;
      return answer("skipWaiting", undefined);
    },
    registration: {
      showNotification(title: string, options: Record<string, unknown>) {
        effect("show");
        shown.push({ title, options: plain(options) });
        // Slower than the window search after it, so a notification the worker did not wait for lands late.
        return answer("show", undefined, 15);
      },
      pushManager: {
        subscribe(options: unknown) {
          effect("subscribe");
          subscribed.push(plain(options));
          return answer("subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/new", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "P", auth: "A" } }) });
        },
      },
    },
    clients: {
      matchAll(options: { type?: string; includeUncontrolled?: boolean }) {
        effect("matchAll");
        matchAll.push(plain(options));
        return answer("matchAll", windows.filter((w) => w.controlled || options.includeUncontrolled === true).map(client));
      },
      openWindow(url: string) {
        effect("open");
        opened.push(url);
        return answer("open", null);
      },
    },
  };
  const fetch = (url: string, init?: Fetched["init"]) => {
    effect(`fetch ${url}`);
    fetched.push({ url, init: plain(init) });
    const status = url === "/api/config" ? (opts.configStatus ?? 200) : (opts.putStatus ?? 204);
    return answer(`fetch ${url}`, { ok: status >= 200 && status < 300, status, json: () => answer("json", opts.config ?? { turnAlerts: { key: KEY } }) });
  };
  vm.runInContext(SOURCE, vm.createContext({ self, URL, fetch, MessageChannel, setTimeout, clearTimeout }), { filename: "public/sw.js" });

  /** Fires an event as the browser does and waits for the one promise it gave waitUntil, then a little longer, so late work shows. */
  async function fire(type: string, event: Record<string, unknown> = {}): Promise<void> {
    const waits: Promise<unknown>[] = [];
    settled = false;
    for (const fn of listeners.get(type) ?? []) fn({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    assert.equal(waits.length, 1, `${type} gives waitUntil one promise`);
    await waits[0];
    settled = true;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(
      effects.filter((e) => e.startsWith("late ")),
      [],
      `${type}: work left outside waitUntil`,
    );
  }
  const push = (data: unknown) => fire("push", { data: data === undefined ? null : { json: () => (typeof data === "string" ? JSON.parse(data) : data) } });
  const click = (data: unknown) => {
    const notification = { data, closed: 0, close() {
      this.closed++;
    } };
    return { notification, done: fire("notificationclick", { notification }) };
  };
  return { listeners, shown, opened, fetched, subscribed, matchAll, effects, windows, push, click, fire, skipped: () => skipped };
}

const payload = (extra: Record<string, unknown> = {}) => ({ v: 1, k: "turn", room: ROOM, name: "Curse of Strahd", ...extra });

describe("the worker's listeners", () => {
  test("exactly four, one each: install, push, notificationclick and pushsubscriptionchange", () => {
    const sw = load();
    assert.deepEqual(
      [...sw.listeners].map(([type, fns]) => [type, fns.length]),
      [
        ["install", 1],
        ["push", 1],
        ["notificationclick", 1],
        ["pushsubscriptionchange", 1],
      ],
    );
  });

  test("the guard: no fetch listener, no caches, no claim, no controllerchange and no navigate call", () => {
    const code = SOURCE.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const banned of [/addEventListener\(\s*["']fetch["']/, /\bonfetch\b/, /\bcaches\b/, /clients\.claim/, /controllerchange/, /\.navigate\s*\(/, /\bself\.on[a-z]+\s*=/, /\bimportScripts\b/, /\bimport\b/]) {
      assert.doesNotMatch(code, banned, String(banned));
    }
    // The guard looks: each banned shape, written into a copy, is found.
    for (const [shape, banned] of [
      ['self.addEventListener("fetch", () => {});', /addEventListener\(\s*["']fetch["']/],
      ["self.onfetch = null;", /\bonfetch\b/],
      ["caches.open('x');", /\bcaches\b/],
      ["self.clients.claim();", /clients\.claim/],
      ["client.navigate('/');", /\.navigate\s*\(/],
    ] as const) {
      assert.match(`${code}\n${shape}`, banned);
    }
  });

  test("install takes over at once, inside waitUntil", async () => {
    const sw = load();
    await sw.fire("install");
    assert.equal(sw.skipped(), 1);
  });
});

describe("a push", () => {
  test("shows Your turn with the room's name, its tag, renotify, the app icon, the buzz and the room, and tells that room's windows", async () => {
    const own = window("/r/K7QH-1MX0");
    const other = window("/r/AAAA-BBBB");
    const display = window(`/display/${ROOM}`);
    const sw = load({ windows: [own, other, display] });
    await sw.push(JSON.stringify(payload()));
    assert.deepEqual(sw.shown, [
      { title: "Your turn", options: { body: "Curse of Strahd", tag: `turn:${ROOM}`, renotify: true, icon: "/icons/app-192.png", vibrate: [120, 80, 120], data: { room: ROOM } } },
    ]);
    assert.deepEqual(own.posts, [{ t: "turnAlertShown", room: ROOM }]);
    assert.deepEqual([other.posts, display.posts], [[], []], "only that room's own pages hear of it");
    assert.deepEqual(sw.matchAll, [{ type: "window", includeUncontrolled: true }]);
  });

  test("cuts the name to 80 characters", async () => {
    const sw = load();
    await sw.push(payload({ name: "x".repeat(200) }));
    assert.equal(sw.shown[0]!.options.body, "x".repeat(80));
  });

  test("a payload it cannot read still shows a notification, RaccoonVTT and Open the app., since Safari ends a silent subscription", async () => {
    const unreadable: unknown[] = [undefined, "not json", payload({ v: 2 }), payload({ k: "other" }), payload({ room: "K7QH-1MX0" }), payload({ room: "k7qh1mx0" }), payload({ room: "K7QH1MXU" }), payload({ name: 7 }), null, []];
    for (const data of unreadable) {
      const own = window("/r/K7QH-1MX0");
      const sw = load({ windows: [own] });
      await sw.push(data);
      assert.deepEqual(sw.shown, [{ title: "RaccoonVTT", options: { body: "Open the app.", icon: "/icons/app-192.png" } }], JSON.stringify(data));
      assert.deepEqual(own.posts, [], "no room to tell");
    }
  });
});

describe("a tap on the notification", () => {
  test("closes it and focuses the room's own page, though the worker does not control it, navigating nothing", async () => {
    const own = window("/r/K7QH-1MX0");
    const sw = load({ windows: [own] });
    const { notification, done } = sw.click({ room: ROOM });
    await done;
    assert.equal(notification.closed, 1);
    assert.equal(own.focused, 1);
    assert.deepEqual(own.navigated, []);
    assert.deepEqual(sw.opened, []);
  });

  test("with only another room's page and a display of this room, opens a new window and touches neither", async () => {
    const other = window("/r/AAAA-BBBB", true);
    const display = window(`/display/${ROOM}`, true);
    const sw = load({ windows: [other, display] });
    await sw.click({ room: ROOM }).done;
    assert.deepEqual(sw.opened, ["/r/K7QH-1MX0"]);
    for (const w of [other, display]) assert.deepEqual([w.focused, w.navigated, w.posts], [0, [], []]);
  });

  test("after this session's grant became the DM's, the room's page is focused as it is, with no role check and nothing navigated (D-261128-277)", async () => {
    // The same browser's one session holds the room's page, whose grant a putGrant turned to the DM's after the send.
    const dmPage = window("/r/K7QH-1MX0", true);
    const sw = load({ windows: [dmPage] });
    await sw.click({ room: ROOM }).done;
    assert.deepEqual([dmPage.focused, dmPage.navigated, sw.opened], [1, [], []]);
  });

  test("the first of two pages of the room is the one focused", async () => {
    const first = window("/r/K7QH-1MX0");
    const second = window(`/r/${ROOM}`);
    const sw = load({ windows: [first, second] });
    await sw.click({ room: ROOM }).done;
    assert.deepEqual([first.focused, second.focused], [1, 0]);
  });

  test("asks each window its path, since the app enters a room in place: a room page reached from Home is focused, and a page loaded at the room now showing another is not", async () => {
    const reached = window("/", false, "/r/K7QH-1MX0");
    const moved = window("/r/K7QH-1MX0", false, "/r/AAAA-BBBB");
    const sw = load({ windows: [moved, reached] });
    await sw.click({ room: ROOM }).done;
    assert.equal(reached.focused, 1);
    assert.equal(moved.focused, 0);
    assert.deepEqual(sw.opened, []);
    assert.deepEqual([moved.asked, reached.asked], [1, 1]);
  });

  test("a window that does not answer in time, or answers something else, is no match, so the tap opens a window of the room (TURNALERTB-SOL-05)", async () => {
    // Loaded at the room, it may show another room now, and cannot say.
    const silent = window("/r/K7QH-1MX0", false, null);
    const sw = load({ windows: [silent] });
    const started = Date.now();
    await sw.click({ room: ROOM }).done;
    assert.equal(silent.focused, 0);
    assert.deepEqual(sw.opened, ["/r/K7QH-1MX0"]);
    assert.ok(Date.now() - started >= 200, "it waited for the answer first");
    const odd = { ...window("/r/K7QH-1MX0"), shows: 7 as unknown as string };
    const other = load({ windows: [odd] });
    await other.click({ room: ROOM }).done;
    assert.equal(odd.focused, 0);
    assert.deepEqual(other.opened, ["/r/K7QH-1MX0"]);
  });

  test("a push tells the window that shows the room now, wherever it loaded", async () => {
    const reached = window("/", false, "/r/K7QH-1MX0");
    const moved = window("/r/K7QH-1MX0", false, "/");
    const sw = load({ windows: [reached, moved] });
    await sw.push(payload());
    assert.deepEqual(reached.posts, [{ t: "turnAlertShown", room: ROOM }]);
    assert.deepEqual(moved.posts, []);
  });

  test("a notification without a room opens Home", async () => {
    const sw = load({ windows: [window("/r/K7QH-1MX0")] });
    await sw.click(undefined).done;
    assert.deepEqual(sw.opened, ["/"]);
  });
});

/*
 * One table of paths for the router and the worker (D-261128-276): a
 * window is focused for the room exactly where parseRoute reads that room.
 * Look-alikes, case, hyphens, spaces, percent-encoding, a trailing slash,
 * /display/ and a path below the room's are all here.
 */
const PATHS = [
  "/r/K7QH-1MX0",
  "/r/K7QH1MX0",
  "/r/k7qh-1mx0",
  "/r/K7QH-1MX0/",
  "/r/K7QH-IMXO",
  "/r/k7qh-lmxo",
  "/r/K7QH-1MX0-",
  "/r/K7QH%2D1MX0",
  "/r/K7QH%201MX0",
  "/r/%20K7QH1MX0%20",
  "/r/K7QH%2F1MX0",
  "/r/%E0%A4%A",
  "/r/K7QH-1MX0/x",
  "/r/K7QH-1MX",
  "/r/K7QH-1MX0X",
  "/r//K7QH1MX0",
  "/R/K7QH1MX0",
  "/r/",
  "/",
  "/display/K7QH-1MX0",
  "/display/K7QH1MX0/",
  "/r/AAAA-BBBB",
  "/r/K7QH-1MX0?from=link",
  "/r/K7QH-1MX0#dm=x",
];

describe("the worker's room match against the router", () => {
  for (const path of PATHS) {
    test(path, async () => {
      const url = new URL(path, ORIGIN);
      const route = parseRoute(url.pathname, { dev: false });
      const routed = route.name === "room" && route.roomId === ROOM;
      // The page answers its location's pathname, which the router reads.
      const w = { ...window(""), url: url.href, shows: url.pathname };
      const sw = load({ windows: [w] });
      await sw.click({ room: ROOM }).done;
      assert.equal(w.focused === 1, routed, `focused ${w.focused}, the router read ${JSON.stringify(route)}`);
      assert.deepEqual(sw.opened, routed ? [] : ["/r/K7QH-1MX0"]);
      assert.deepEqual(w.navigated, []);
    });
  }

  test("the table holds paths the router reads as the room and paths it does not", () => {
    const read = PATHS.map((p) => parseRoute(new URL(p, ORIGIN).pathname, { dev: false })).map((r) => r.name === "room" && r.roomId === ROOM);
    assert.ok(read.filter(Boolean).length >= 8 && read.filter((r) => !r).length >= 8);
  });
});

describe("a new endpoint (pushsubscriptionchange)", () => {
  test("subscribes again under the server's key and moves this session's rows from the old endpoint", async () => {
    const sw = load();
    await sw.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://fcm.googleapis.com/fcm/send/old" } });
    assert.deepEqual(sw.subscribed, [{ userVisibleOnly: true, applicationServerKey: KEY }]);
    assert.deepEqual(
      sw.fetched.map((f) => f.url),
      ["/api/config", "/api/turn-alerts"],
    );
    const put = sw.fetched[1]!.init!;
    assert.equal(put.method, "PUT");
    assert.equal(put.credentials, "same-origin");
    assert.equal(put.headers?.["content-type"], "application/json");
    assert.deepEqual(JSON.parse(put.body!), { endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "P", auth: "A" }, replaces: "https://fcm.googleapis.com/fcm/send/old" });
  });

  test("takes the event's new subscription when it brings one, without reading the config", async () => {
    const sw = load();
    const fresh = { endpoint: "https://updates.push.services.mozilla.com/wpush/v2/n", toJSON: () => ({ endpoint: "https://updates.push.services.mozilla.com/wpush/v2/n", keys: { p256dh: "P2", auth: "A2" } }) };
    await sw.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://updates.push.services.mozilla.com/wpush/v2/o" }, newSubscription: fresh });
    assert.deepEqual(sw.subscribed, []);
    assert.deepEqual(sw.fetched.map((f) => f.url), ["/api/turn-alerts"]);
    assert.equal(JSON.parse(sw.fetched[0]!.init!.body!).replaces, "https://updates.push.services.mozilla.com/wpush/v2/o");
  });

  test("with no old subscription, subscribes and leaves the rows to the page's next room open", async () => {
    const sw = load();
    await sw.fire("pushsubscriptionchange", {});
    assert.equal(sw.subscribed.length, 1);
    assert.deepEqual(sw.fetched.map((f) => f.url), ["/api/config"]);
  });

  test("a failed config read, or a server that sends no alerts, subscribes to nothing", async () => {
    for (const opts of [{ configStatus: 503 }, { config: { turnAlerts: null } }, { config: {} }]) {
      const sw = load(opts);
      await sw.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://fcm.googleapis.com/fcm/send/old" } });
      assert.deepEqual(sw.subscribed, [], JSON.stringify(opts));
      assert.deepEqual(sw.fetched.map((f) => f.url), ["/api/config"]);
    }
  });
});
