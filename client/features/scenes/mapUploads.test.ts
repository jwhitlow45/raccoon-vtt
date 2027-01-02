import { PageEvent, place, settled, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import { PHASE_WORDS } from "#shared/reducer/phases.ts";
import type { OnAnswer } from "../../state/types.ts";
import type { Scene } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { apply, room, scene } from "#shared/testutil.ts";
import { api } from "../../lib/api.ts";
import type { RunOutcome } from "../animmap/upload.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PanelHere } = await import("../panels.ts");
const { mapUploadsSlot, STILL_HOLD, TURN_MS, useMapUpload } = await import("./mapUploads.ts");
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
  /** What the page's reload was told to wait for, one after the other. */
  const told: unknown[] = [];
  const ui = { notify: (text: string) => said.push(text), setTool() {}, holdReload: (key: symbol, held: unknown) => (told.push(held), void (held === null ? holds.delete(key) : holds.set(key, held))) };
  /** Answers the last op sent, as the room does. */
  let answer: OnAnswer | undefined;
  const actions = { newId: () => `id${sent.length}`, dispatch: (op: Op, opts?: { onAnswer?: OnAnswer }) => ((answer = opts?.onAnswer), sent.push(op)) };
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
  return { root: at.root, store, holds, told, said, sent, answers: (...end: Parameters<OnAnswer>) => answer?.(...end), scope, show, hide: async () => (root.unmount(), await settled()) };
}

const file = () => new File([new Uint8Array(40)], "Flooded.png", { type: "image/png" });
const real = { ...api };
// The server's owner has animated maps on, which a page reads once.
api.getConfig = async () => ({ animatedMaps: true }) as never;
afterEach(() => {
  api.uploadAsset = real.uploadAsset;
});

/** The uploads that wait for the server, each answered by hand, and none told that it was stopped unless it listens. */
function uploads(listens = true) {
  const waiting: ((fail?: boolean) => void)[] = [];
  api.uploadAsset = ((_room: string, _kind: string, _file: Blob, options: { signal: AbortSignal }) =>
    new Promise((resolve, reject) => {
      if (listens) options.signal.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
      waiting.push((fail) => (fail ? reject(new Error("gone")) : resolve({ id: `b${waiting.length}`, width: 2000, height: 2000, cellPx: null })));
    })) as unknown as typeof api.uploadAsset;
  return waiting;
}

describe("a map image's upload", () => {
  type Row = ReturnType<typeof useMapUpload>;
  /** The one a form named `key` shows, as its last draw had it, and the images that landed through it. */
  const made = (stops: boolean) => {
    const seen: { now?: Row } = {};
    const closed: string[] = [];
    const landed: string[] = [];
    let forms = 0;
    const Form = () => {
      seen.now = useMapUpload("new", "r1", { close: () => void closed.push(name) }, { stops });
      return createElement("div", { ref: seen.now.upload.host });
    };
    let name = "";
    const bring = () => seen.now!.bring(file(), { words: { of: "Crypt", still: "It needs a still." }, land: ({ asset }) => (landed.push(asset.id), { kept: true, words: "It landed." }) });
    return { seen, closed, landed, bring, Form: () => ((name = `form ${++forms}`), createElement(Form)) };
  };

  test("goes on as a turn of the screen draws its form anew, which shows it and takes its close, and holds the page's reload throughout", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const stops of [true, false]) {
      const f = made(stops);
      const [waiting, r] = [uploads(), await drawn(f.Form)];
      void f.bring();
      await settled();
      f.seen.now!.ask("crypt");
      f.seen.now!.setFogIt(false);
      await r.hide();
      await r.show();
      mock.timers.tick(TURN_MS);
      assert.deepEqual([f.seen.now!.now.busy, f.seen.now!.asks, f.seen.now!.fogIt, [...r.holds.values()]], [true, "crypt", false, ["upload"]]);
      f.seen.now!.upload.place!.close();
      assert.deepEqual(f.closed.length, 1);
      waiting[0]!();
      await settled();
      assert.deepEqual([f.landed, f.seen.now!.now.busy, r.holds.size, r.said], [["b1"], false, 0, []]);
      leave();
    }
  });

  test("with its form gone for good ends where closing gives it up, else goes on without the question and is said over the page", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const stops of [true, false]) {
      const f = made(stops);
      const [waiting, r] = [uploads(false), await drawn(f.Form)];
      void f.bring();
      await settled();
      f.seen.now!.ask("crypt");
      const { upload } = f.seen.now!;
      await r.hide();
      assert.equal(upload.place, null);
      mock.timers.tick(TURN_MS);
      assert.deepEqual([upload.store.getState().now.busy, upload.store.getState().asks, r.holds.size], [!stops, null, stops ? 0 : 1]);
      waiting[0]!();
      await settled();
      assert.deepEqual([f.landed, r.said], stops ? [[], []] : [["b1"], ["It landed."]]);
      leave();
    }
  });

  test("that is done as its form is away waits to know whether that was closed", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const back of [true, false]) {
      const f = made(true);
      const [waiting, r] = [uploads(), await drawn(f.Form)];
      void f.bring();
      await settled();
      await r.hide();
      waiting[0]!();
      await settled();
      assert.deepEqual(f.landed, [], "not with the form away");
      if (back) await r.show();
      mock.timers.tick(TURN_MS);
      await settled();
      assert.deepEqual(f.landed, back ? ["b1"] : []);
      leave();
    }
  });

  test("of a form that stops ends at once as its panel is closed, however soon that opens again, and a turn of the screen closes nothing", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    // The side panel's tab and its second pane, as the test's window is wide.
    for (const [before, after, goesOn] of [
      [{ tab: "scenes", below: null }, { tab: "log", below: null }, false],
      [{ tab: "log", below: "scenes" }, { tab: "log", below: null }, false],
      [{ tab: "scenes", below: null }, { tab: "scenes", below: null }, true],
    ] as const) {
      const f = made(true);
      const waiting = uploads(false);
      const r = await drawn(() => createElement(PanelHere, { id: "scenes" }, f.Form()));
      const local = (pane: object) => r.store.setState({ local: { selectedIds: [], multi: false, panel: null, ...pane } as never });
      local(before);
      void f.bring();
      await settled();
      local(after);
      await r.hide();
      local(before);
      await r.show();
      assert.deepEqual([f.seen.now!.now.busy, r.holds.size], [goesOn, goesOn ? 1 : 0]);
      waiting[0]!();
      mock.timers.tick(TURN_MS);
      await settled();
      assert.deepEqual(f.landed, goesOn ? ["b1"] : []);
      leave();
    }
  });

  test("outlives a second turn soon after the first", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const f = made(true);
    const [waiting, r] = [uploads(), await drawn(f.Form)];
    void f.bring();
    await settled();
    await r.hide();
    await r.show();
    mock.timers.tick(TURN_MS - 50);
    await r.hide();
    mock.timers.tick(100);
    await r.show();
    assert.equal(f.seen.now!.now.busy, true);
    waiting[0]!();
    await settled();
    assert.deepEqual(f.landed, ["b1"]);
  });

  test("that was stopped touches nothing of the next one as it ends, its video least of all", async () => {
    const f = made(true);
    const r = await drawn(f.Form);
    const film = new File([new Uint8Array(40)], "Sea.webm", { type: "video/webm" });
    const bring = () => void f.seen.now!.bring(film, { words: { of: "Crypt", still: "" }, land: () => ({ kept: true }) });
    /** Holds a go's video until the test lets it end, and counts how often that video is let go of. */
    const hold = () => {
      const { hold } = f.seen.now!.upload;
      const ends: { let: (outcome: RunOutcome | Error) => void; released: number } = { let: () => {}, released: 0 };
      hold.run = () => new Promise((resolve, reject) => (ends.let = (o) => (o instanceof Error ? reject(o) : resolve(o))));
      hold.release = () => void ends.released++;
      return ends;
    };
    const asks = (problem: string): RunOutcome => ({ t: "ask", lowPower: false, problem });
    for (const late of [asks("the first's"), new Error("gone")]) {
      const first = hold();
      bring();
      await settled();
      f.seen.now!.cancel();
      const second = hold();
      bring();
      await settled();
      const was = second.released;
      first.let(late);
      await settled();
      assert.deepEqual([f.seen.now!.now.busy, f.seen.now!.now.error, f.seen.now!.pending, second.released], [true, null, null, was]);
      second.let(asks("the second's"));
      await settled();
      assert.deepEqual([f.seen.now!.now.busy, f.seen.now!.pending?.problem, r.holds.size], [false, "the second's", 1], "and the reload waits for the still");
      f.seen.now!.cancel();
      await settled();
      assert.deepEqual([f.seen.now!.pending, r.holds.size], [null, 0]);
    }
  });

  test("says over the page that its video needs a still, with its row out of sight", async () => {
    for (const hidden of [true, false]) {
      const f = made(false);
      const r = await drawn(() => createElement("div", { hidden }, f.Form()));
      f.seen.now!.upload.hold.run = async () => ({ t: "ask", lowPower: false, problem: null });
      await f.seen.now!.bring(new File([], "Sea.webm", { type: "video/webm" }), { words: { of: "Crypt", still: "It needs a still." }, land: () => ({ kept: true }) });
      await settled();
      assert.deepEqual(r.said, hidden ? ["It needs a still."] : []);
      leave();
    }
  });

  const sea = () => new File([new Uint8Array(40)], "Sea.webm", { type: "video/webm" });
  const asks: RunOutcome = { t: "ask", lowPower: false, problem: null };

  test("holds the page's reload by what it waits for, and never lets go in between", async () => {
    const f = made(true);
    const r = await drawn(f.Form);
    const bring = (run: () => Promise<RunOutcome>) => {
      f.seen.now!.upload.hold.run = run;
      return f.seen.now!.bring(sea(), { words: { of: "Crypt", still: "" }, land: () => ({ kept: true }) });
    };
    await bring(async () => asks);
    await bring(async () => asks);
    f.seen.now!.cancel();
    assert.deepEqual(r.told, ["upload", STILL_HOLD, "upload", STILL_HOLD, null]);
  });

  test("of a phase ends with what it is for, and holds no reload for a row that never comes back", async () => {
    const crypt = { ...scene("s1", { name: "Crypt" }), map: { assetId: "a", widthPx: 2000, heightPx: 2000, cellPx: 50, originPx: { x: 0, y: 0 } } } as unknown as Scene;
    const { map: _, ...bare } = crypt;
    const full = Array.from({ length: LIMITS.phasesPerScene }, (_, i) => ({ id: `p${i}`, name: `Phase ${i}`, assetId: "a", widthPx: 2000, heightPx: 2000 }));
    for (const [what, scenes, role, ends] of [
      ["the scene is deleted", {}, "dm", true],
      ["its map is removed", { s1: bare }, "dm", true],
      ["the list is full", { s1: { ...crypt, phases: full } }, "dm", true],
      ["the DM is made a player", { s1: crypt }, "player", true],
      ["the scene is renamed", { s1: { ...crypt, name: "Tomb" } }, "dm", false],
    ] as const) {
      // The change comes while the video waits for its still, or while it is still read, and the question after it.
      for (const first of ["the question", "the change"]) {
        const view = { ...room(), scenes: { s1: crypt } };
        const r = await drawn(() => createElement(PhasesSection, { scene: crypt }), view);
        const { upload } = r.scope.get(mapUploadsSlot).get("phase:s1")!;
        let answer!: (outcome: RunOutcome) => void;
        upload.hold.run = () => new Promise((resolve) => (answer = resolve));
        const input = r.root.querySelectorAll("input").find((i) => i.getAttribute("type") === "file") as PageInput;
        Object.assign(input, { files: [sea()] });
        input.dispatchEvent(new PageEvent("change"));
        await settled();
        await r.hide();
        const change = () => r.store.setState({ view: { ...view, scenes } as never, you: { memberId: "dm1", role } });
        if (first === "the change") change();
        answer(asks);
        await settled();
        if (first === "the question") change();
        await settled();
        assert.deepEqual([upload.store.getState().pending === null, upload.store.getState().now.busy, r.holds.size], [ends, false, ends ? 0 : 1], `${what}, after ${first}`);
        const asked = ends && first === "the change" ? [] : ["Crypt's new map phase needs a still image. Scene settings asks for it."];
        const gone = what === "the scene is deleted" ? ["Crypt was deleted, so its new map phase was not added."] : [];
        assert.deepEqual(r.said, [...asked, ...gone], `${what}, after ${first}: nobody is sent to a row that is gone, and a deleted scene is said once`);
        leave();
      }
    }
  });

  test("of a phase lands with the Scenes panel shut or the row in a folded group, and is said over the page once the room has it", async () => {
    const base = room();
    base.scenes.s1 = { ...scene("s1", { name: "Crypt" }), map: { assetId: "a", widthPx: 2000, heightPx: 2000, cellPx: 50, originPx: { x: 0, y: 0 } } } as unknown as Scene;
    for (const where of ["shut", "folded", "in sight"]) {
      for (const fails of [false, true]) {
        const waiting = uploads();
        const r = await drawn(() => createElement("div", { hidden: where === "folded" }, createElement(PhasesSection, { scene: base.scenes.s1! })), base);
        const input = r.root.querySelectorAll("input").find((i) => i.getAttribute("type") === "file") as PageInput;
        Object.assign(input, { files: [file()] });
        input.dispatchEvent(new PageEvent("change"));
        await settled();
        assert.equal(r.holds.size, 1);
        assert.ok(r.root.querySelectorAll("button").some((b) => b.textContent === "Cancel"), "Cancel stands while an image uploads too");
        if (where === "shut") await r.hide();
        waiting[0]!(fails);
        await settled();
        assert.deepEqual(r.sent.map((op) => (op as { patch: { phase: { add: { name: string } } } }).patch.phase.add.name), fails ? [] : ["Flooded"]);
        assert.deepEqual(r.said, where !== "in sight" && fails ? ["Crypt: The upload failed. Try again."] : [], "another DM may take the list's last place first");
        r.answers("refused", { code: "invalid", message: PHASE_WORDS.full, text: "Not saved." });
        assert.equal(r.said.length, where !== "in sight" && fails ? 1 : 0, "the store says why");
        if (!fails) r.answers("taken");
        assert.deepEqual(r.said, where === "in sight" ? [] : fails ? ["Crypt: The upload failed. Try again."] : ["Crypt has a new map phase, Flooded."]);
        assert.equal(r.holds.size, 0);
        leave();
      }
    }
  });

  test("of a phase whose answer was lost with the connection is said to be in where the snapshot holds it", async () => {
    const base = room();
    base.scenes.s1 = { ...scene("s1", { name: "Crypt" }), map: { assetId: "a", widthPx: 2000, heightPx: 2000, cellPx: 50, originPx: { x: 0, y: 0 } } } as unknown as Scene;
    for (const landed of [true, false]) {
      const waiting = uploads();
      const r = await drawn(() => createElement(PhasesSection, { scene: base.scenes.s1! }), base);
      const input = r.root.querySelectorAll("input").find((i) => i.getAttribute("type") === "file") as PageInput;
      Object.assign(input, { files: [file()] });
      input.dispatchEvent(new PageEvent("change"));
      await settled();
      await r.hide();
      waiting[0]!();
      await settled();
      if (landed) r.store.setState({ view: apply(base, r.sent[0]!) });
      r.answers("unknown", undefined, "snapshot");
      assert.deepEqual(r.said, landed ? ["Crypt has a new map phase, Flooded."] : []);
      leave();
    }
  });
});
