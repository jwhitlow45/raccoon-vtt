import { PageEvent, place, settled, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Scene } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { room, scene } from "#shared/testutil.ts";
import { api } from "../../lib/api.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { TURN_MS, useMapUpload } = await import("./mapUploads.ts");
const { PhasesSection } = await import("../phases/PhasesSection.tsx");

/*
 * A map image on its way to the room used to stop as its panel went, which a
 * tablet turned across 900 px does too, and the question its row asked went
 * with it.
 */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => {
  leave();
  mock.timers.reset();
});

async function drawn(what: () => ReturnType<typeof createElement> | null, state = room()) {
  const at = place();
  const holds = new Map<symbol, unknown>();
  const said: string[] = [];
  const sent: Op[] = [];
  const store = createStore(() => ({ view: state, floorView: state, confirmed: state, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const ui = { notify: (text: string) => said.push(text), setTool() {}, holdReload: (key: symbol, held: unknown) => void (held === null ? holds.delete(key) : holds.set(key, held)) };
  const actions = { newId: () => `id${sent.length}`, dispatch: (op: Op) => sent.push(op) };
  const scope = new RoomScope();
  let root = createRoot(at.root as never);
  const show = async () => {
    root = createRoot(at.root as never);
    root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: ui as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: createElement(what) }) }));
    await settled();
  };
  await show();
  leave = () => {
    root.unmount();
    scope.dispose();
    at.remove();
    leave = () => {};
  };
  return { root: at.root, store, holds, said, sent, scope, show, hide: async () => (root.unmount(), await settled()) };
}

describe("a map image's upload", () => {
  /** The one a form named `key` shows, as its last draw had it. */
  const made = (stops: boolean) => {
    const seen: { now?: ReturnType<typeof useMapUpload> } = {};
    const closed: string[] = [];
    let forms = 0;
    const Form = () => {
      seen.now = useMapUpload("new", "r1", { close: () => void closed.push(name) }, stops);
      return null;
    };
    let name = "";
    return { seen, closed, Form: () => ((name = `form ${++forms}`), createElement(Form)) };
  };

  test("goes on as a turn of the screen draws its form anew, which shows it and takes its close, and holds the page's reload throughout", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const stops of [true, false]) {
      const f = made(stops);
      const r = await drawn(f.Form);
      const run = f.seen.now!.begin();
      f.seen.now!.ask("crypt");
      f.seen.now!.setFogIt(false);
      await r.hide();
      await r.show();
      mock.timers.tick(TURN_MS);
      assert.equal(run.signal.aborted, false);
      assert.deepEqual([f.seen.now!.now.busy, f.seen.now!.asks, f.seen.now!.fogIt, [...r.holds.values()]], [true, "crypt", false, ["upload"]]);
      f.seen.now!.upload.place!.close();
      assert.deepEqual(f.closed.length, 1);
      run.end();
      assert.equal(r.holds.size, 0);
      leave();
    }
  });

  test("with its form gone for good ends where closing gives it up, else goes on without the question", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const stops of [true, false]) {
      const f = made(stops);
      const r = await drawn(f.Form);
      const run = f.seen.now!.begin();
      f.seen.now!.ask("crypt");
      const { upload } = f.seen.now!;
      await r.hide();
      assert.equal(upload.place, null);
      mock.timers.tick(TURN_MS);
      assert.deepEqual([run.signal.aborted, upload.store.getState().now.busy, upload.store.getState().asks], [stops, !stops, null]);
      leave();
      assert.equal(run.signal.aborted, true, "and with the room");
    }
  });

  test("of a phase lands with the Scenes panel shut, and a failure is said over the page", async () => {
    const base = room();
    base.scenes.s1 = { ...scene("s1", { name: "Crypt" }), map: { assetId: "a", widthPx: 2000, heightPx: 2000, cellPx: 50, originPx: { x: 0, y: 0 } } } as unknown as Scene;
    const real = api.uploadAsset;
    try {
      for (const fails of [false, true]) {
        let answer!: (fail: boolean) => void;
        api.uploadAsset = ((_room: string, _kind: string, _file: Blob, options: { signal: AbortSignal }) =>
          new Promise((resolve, reject) => {
            options.signal.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
            answer = (fail) => (fail ? reject(new Error("gone")) : resolve({ id: "b", width: 2000, height: 2000, cellPx: null }));
          })) as unknown as typeof api.uploadAsset;
        const r = await drawn(() => createElement(PhasesSection, { scene: base.scenes.s1! }), base);
        const file = r.root.querySelectorAll("input").find((i) => i.getAttribute("type") === "file") as PageInput;
        Object.assign(file, { files: [new File([new Uint8Array(40)], "Flooded.png", { type: "image/png" })] });
        file.dispatchEvent(new PageEvent("change"));
        await settled();
        assert.equal(r.holds.size, 1);
        await r.hide();
        answer(fails);
        await settled();
        assert.deepEqual(r.sent.map((op) => (op as { patch: { phases: { name: string }[] } }).patch.phases.map((p) => p.name).at(-1)), fails ? [] : ["Flooded"]);
        assert.deepEqual(r.said, fails ? ["Crypt: The upload failed. Try again."] : []);
        assert.equal(r.holds.size, 0);
        leave();
      }
    } finally {
      api.uploadAsset = real;
    }
  });
});
