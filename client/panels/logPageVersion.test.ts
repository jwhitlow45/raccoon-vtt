import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { DM, member, P1, room } from "#shared/testutil.ts";
import { createPreview } from "../features/dm/preview.ts";
import { createRoomSocket, type SocketLike } from "../state/socket.ts";
import { createRoomStore } from "../state/store.ts";
import { FakeClock } from "../state/testing.ts";
import type { RoomView } from "../state/types.ts";
import { HISTORY_ROWS, historyKey, HistoryWindow, type HistoryPage, type HistoryState } from "./historyWindow.ts";

/*
 * Loaded pages of the Log are read again after an update
 * (docs/design/design-v1-log-history.md 7.3): the version the server says
 * ahead of its snapshot is part of whose window it is.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { PreviewContext } = await import("../features/dm/previewContext.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");

const line = (id: string): LogEntry => ({ id, at: "2026-12-22T19:00:00.000Z", kind: "chat", from: "p1", text: id });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

type Viewer = Parameters<typeof historyKey>[0];
const VIEWERS: Record<string, Viewer> = {
  "a player": { roomId: "R", memberId: "p1", role: "player", sceneId: "s1", previewOf: null, blackout: false },
  "a DM": { roomId: "R", memberId: "dm1", role: "dm", sceneId: "s1", previewOf: null, blackout: false },
  "a DM's preview of a player": { roomId: "R", memberId: "p1", role: "player", sceneId: "s1", previewOf: "p1", blackout: false },
};

/** A window whose pages the test answers by hand. */
function byHand(key: string) {
  const calls: { signal: AbortSignal; resolve(page: HistoryPage): void }[] = [];
  const win = new HistoryWindow({ key, fetch: (_ask, signal) => new Promise((resolve) => calls.push({ signal, resolve })) });
  return { win, calls };
}

describe("a window on a server of another version", () => {
  for (const [who, viewer] of Object.entries(VIEWERS)) {
    test(`${who}: held pages go, a page asked for before is refused, and Show older reads again`, async () => {
      const before = historyKey({ ...viewer, serverVersion: 10 });
      const after = historyKey({ ...viewer, serverVersion: 11 });
      const { win, calls } = byHand(before);
      const main = [line("100:0")];
      win.sync(before, main, 1);
      win.older();
      calls[0]!.resolve({ entries: [line("50:0")], nextBefore: "50:0" });
      await flush();
      assert.deepEqual(win.state.rows.map((e) => e.id), ["50:0"]);
      win.older();

      // The same version again, as after a dropped connection, changes nothing.
      win.sync(before, [...main], 1);
      assert.equal(win.state.rows.length, 1);
      assert.equal(calls[1]!.signal.aborted, false);

      win.sync(after, main, 1);
      assert.equal(win.state.key, after);
      assert.deepEqual([win.state.rows.length, win.state.before, win.state.loading], [0, null, null]);
      assert.equal(calls[1]!.signal.aborted, true);
      const clean = win.state;
      calls[1]!.resolve({ entries: [line("20:0")], nextBefore: null });
      await flush();
      assert.equal(win.state, clean, "the late page changes nothing");

      win.older();
      calls[2]!.resolve({ entries: [line("50:0"), line("60:0")], nextBefore: "50:0" });
      await flush();
      assert.deepEqual(win.state.rows.map((e) => e.id), ["50:0", "60:0"]);
      win.dispose();
    });
  }

  test("a window parted from the live log goes back to it", async () => {
    const at = (serverVersion: number) => historyKey({ ...VIEWERS["a player"]!, serverVersion });
    const { win, calls } = byHand(at(10));
    const main = Array.from({ length: 10 }, (_, i) => line(`${i + 2_000}:0`));
    win.sync(at(10), main, main.length);
    win.older();
    calls[0]!.resolve({ entries: Array.from({ length: HISTORY_ROWS }, (_, i) => line(`${i + 1}:0`)), nextBefore: "1:0" });
    await flush();
    assert.equal(win.state.mode, "history");
    win.sync(at(11), main, main.length);
    assert.deepEqual([win.state.mode, win.state.rows.length, win.state.after], ["live", 0, null]);
    win.dispose();
  });

  test("the key holds the version beside the rest, and a server that says none has a key of its own", () => {
    for (const viewer of Object.values(VIEWERS)) {
      const keys = [undefined, 10, 11].map((serverVersion) => historyKey({ ...viewer, serverVersion }));
      assert.equal(new Set(keys).size, 3);
      assert.equal(historyKey(viewer), keys[0]);
    }
  });
});

/** One device's socket and store, a preview's own when `previewOf` is given, on a server the test plays. */
function device(previewOf?: string) {
  const sockets: (SocketLike & { readyState: number })[] = [];
  const clock = new FakeClock();
  const store = createRoomStore({ roomId: "R1", you: P1, clock, random: () => 0.5, clientId: "c1" });
  const socket = createRoomSocket({
    url: "ws://test/ws?room=R1",
    room: store,
    clock,
    random: () => 0.5,
    frame: (cb) => cb(),
    ...(previewOf === undefined ? {} : { previewOf }),
    createSocket: () => {
      const sock = { readyState: 0, send: () => {}, close: () => {}, onopen: null, onmessage: null, onclose: null, onerror: null } as SocketLike & { readyState: number };
      sockets.push(sock);
      return sock;
    },
  });
  const emit = (msg: ServerMessage) => sockets.at(-1)!.onmessage?.({ data: JSON.stringify(msg) });
  return {
    store,
    open() {
      sockets.at(-1)!.readyState = 1;
      sockets.at(-1)!.onopen?.({});
    },
    build: (opVersion: number) => emit({ t: "build", opVersion }),
    snapshot: () => emit({ t: "snapshot", seq: 0, state: projectState(room({ members: { dm1: member("dm1", "dm"), p1: member("p1") } }), P1, { sceneId: null }), you: { ...P1, sceneId: "s1" }, watermark: 0 }),
    reconnect() {
      const n = sockets.length;
      sockets.at(-1)!.readyState = 3;
      sockets.at(-1)!.onclose?.({ code: 1006 });
      clock.advance(10_000);
      assert.equal(sockets.length, n + 1, "the page asked for a new socket");
    },
    start: () => socket.start(),
    dispose() {
      socket.dispose();
      store.dispose();
    },
  };
}

describe("the version a device holds", () => {
  for (const previewOf of [undefined, "p1"]) {
    test(`it changes with the snapshot of the server that said it, and in one change of the store: ${previewOf ? "preview" : "own room"}`, () => {
      const d = device(previewOf);
      const preview = createPreview(d.store.store, "p1", { name: "Pat" });
      try {
        const seen: { version: number | undefined; snapshots: number | undefined }[] = [];
        d.start();
        d.open();
        d.build(10);
        assert.equal(d.store.store.getState().serverVersion, undefined, "the rows on screen are not from it yet");
        d.snapshot();
        assert.equal(d.store.store.getState().serverVersion, 10);
        assert.equal(preview.store.getState().serverVersion, 10);

        d.store.store.subscribe((s) => seen.push({ version: s.serverVersion, snapshots: s.snapshots }));
        d.reconnect();
        d.open();
        d.build(11);
        assert.equal(d.store.store.getState().serverVersion, 10, "the old live log still shows");
        d.snapshot();
        assert.equal(d.store.store.getState().serverVersion, 11);
        assert.equal(preview.store.getState().serverVersion, 11);
        assert.ok(seen.some((s) => s.version === 11));
        assert.ok(seen.every((s) => (s.version === 11) === (s.snapshots === 2)), "the version and the live log it goes with land together");
      } finally {
        preview.dispose();
        d.dispose();
      }
    });
  }

  test("a snapshot no version came with leaves it as it was", () => {
    const d = device();
    try {
      d.start();
      d.open();
      d.snapshot();
      assert.equal(d.store.store.getState().serverVersion, undefined);
      d.build(10);
      d.snapshot();
      d.snapshot();
      assert.equal(d.store.store.getState().serverVersion, 10);
    } finally {
      d.dispose();
    }
  });
});

test("the Log's window is for the version its room holds, in a preview too", () => {
  const state = Object.getOwnPropertyDescriptor(HistoryWindow.prototype, "state")!;
  const keys: string[] = [];
  Object.defineProperty(HistoryWindow.prototype, "state", {
    ...state,
    get(this: HistoryWindow): HistoryState {
      const got = state.get!.call(this) as HistoryState;
      keys.push(got.key);
      return got;
    },
  });
  /** The keys the panel's window was drawn under. */
  const drawn = (you: typeof DM | typeof P1, serverVersion: number | undefined, previewOf: string | null): string[] => {
    keys.length = 0;
    const view = projectState(room({ members: { dm1: member("dm1", "dm"), p1: member("p1") } }), you, { sceneId: "s1" });
    const store = createStore(() => ({ roomId: "R", view, you, sceneId: "s1", serverVersion }) as unknown as RoomView);
    const panel = createElement(LogPanel, { selectedTokenId: null, shown: true, close() {} });
    const children = previewOf === null ? panel : createElement(PreviewContext.Provider, { value: { kind: "member", memberId: previewOf, name: "Pat" } }, panel);
    renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children }) }));
    return [...new Set(keys)];
  };
  try {
    for (const serverVersion of [undefined, 10, 11]) {
      const at = { roomId: "R", sceneId: "s1", blackout: false, serverVersion };
      assert.deepEqual(drawn(P1, serverVersion, null), [historyKey({ ...at, memberId: P1.memberId, role: "player", previewOf: null })]);
      assert.deepEqual(drawn(DM, serverVersion, null), [historyKey({ ...at, memberId: DM.memberId, role: "dm", previewOf: null })]);
      assert.deepEqual(drawn(P1, serverVersion, "p1"), [historyKey({ ...at, memberId: P1.memberId, role: "player", previewOf: "p1" })]);
    }
  } finally {
    Object.defineProperty(HistoryWindow.prototype, "state", state);
  }
});
