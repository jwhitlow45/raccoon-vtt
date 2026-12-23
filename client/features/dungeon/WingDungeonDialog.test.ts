import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { DM, room, scene } from "#shared/testutil.ts";
import { viewOf } from "../search/search.testutil.ts";

/*
 * Add a wing's Generate a dungeon (WingDungeonDialog.tsx): when it stands,
 * what it opens with, and where a Make lands the DM. The dialog itself
 * draws through a portal, which server rendering has none of, so the parts
 * are called inside a drawing and read as elements. Effects are caught as
 * they render and run after, as React runs them after a commit.
 */

const captureKey = Symbol.for("wing-dungeon-effects");
let effects: (() => void | (() => void))[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: () => void) => void effects.push(run);
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/dungeon/WingDungeonDialog.tsx")) return result;
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    const replaced = source.replaceAll(/\buseEffect\(/g, 'globalThis[Symbol.for("wing-dungeon-effects")](');
    assert.ok(replaced !== source, "the dialog has effects to catch");
    return { ...result, source: replaced };
  },
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { builderSlot, NO_WING } = await import("../builder/store.ts");
const { resetAllFeatures, setModuleShown } = await import("../modules/store.ts");
const { arrivalRoomSlot, arrivalSlot } = await import("../scenes/arrival.ts");
const { WingDungeonDialog, wingDungeonStart } = await import("./WingDungeonDialog.tsx");

type Element = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

/** The first element under a node whose props pass, not looking inside components. */
function find(node: unknown, pass: (props: Element["props"]) => boolean): Element | null {
  if (Array.isArray(node)) return node.reduce<Element | null>((hit, n) => hit ?? find(n, pass), null);
  if (node === null || typeof node !== "object" || !("props" in node)) return null;
  const el = node as Element;
  return pass(el.props) ? el : find(el.props.children, pass);
}

function table(state: RoomState) {
  const scope = new RoomScope();
  const { store, wingOpener } = scope.get(builderSlot);
  store.getInitialState = store.getState;
  store.setState({ mode: "wing", wingGenerate: true });
  const calls: string[] = [];
  const t = { state, sceneId: "s1" as string | null };
  const read = () => ({ ...viewOf(t.state, DM, { sceneId: t.sceneId ?? "none" }), sceneId: t.sceneId, confirmed: t.state });
  scope.get(arrivalRoomSlot).room = { read: read as never, settled: () => undefined };
  const actions = { switchScene: (id: string) => void calls.push(`switchScene ${id}`) };
  const ui = { setTool: (id: string) => void calls.push(`setTool ${id}`) };
  /** What the dialog would open with now, or null while it does not stand, with the effects of the drawing run. */
  const draw = () => {
    effects = [];
    let dialog: Element | null = null;
    const value = { store: createStore(read), actions, ui, assets: { url: () => "" } } as unknown as Parameters<typeof RoomProvider>[0];
    const Probe = () => {
      const opened = WingDungeonDialog() as Element | null;
      if (opened) dialog = find((opened.type as (props: unknown) => unknown)(opened.props), (props) => "onMade" in props);
      return null;
    };
    renderToStaticMarkup(createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { ...value, children: createElement(Probe) }) }));
    const cleanups = effects.map((run) => run());
    return { dialog: dialog as Element | null, unmount: () => cleanups.forEach((clean) => clean?.()) };
  };
  return Object.assign(t, { scope, store, wingOpener, calls, draw });
}

const two = () => room({ scenes: { s1: scene("s1", { name: "Keep" }), s2: scene("s2", { name: "Camp" }) } });

beforeEach(() => resetAllFeatures());

describe("Add a wing's Generate a dungeon", () => {
  test("opens with a blank name and Custom from 40 by 30, on the scene's own grid, Players see and view", () => {
    const { dialog } = table(two()).draw();
    const { name, form, grid, view, intent } = dialog!.props;
    assert.deepEqual({ name, form, grid, view, intent }, { name: "", form: { w: 40, h: 30 }, grid: "squares", view: undefined, intent: { value: "reveal" } });
  });

  test("starts on the scene's hexes and Isometric, and the room's own start for Players see", () => {
    const state = room({ scenes: { s1: scene("s1", { gridShape: "hexColumns", suggestedView: "isometric" }) } });
    state.meta = { ...state.meta, settings: { ...state.meta.settings, newScenePlayers: "explore" } };
    assert.deepEqual(wingDungeonStart({ view: state as never, sceneId: "s1" }), { intent: { value: "explore" }, grid: "hexColumns", view: "isometric" });
    assert.deepEqual(wingDungeonStart({ view: state as never, sceneId: null }), { intent: { value: "explore" }, grid: "squares" });
  });

  test("stays while its scene is deleted and another remains", () => {
    const t = table(two());
    assert.ok(t.draw().dialog);
    const { s2 } = t.state.scenes;
    Object.assign(t, { state: { ...t.state, scenes: { s2 } }, sceneId: null });
    assert.ok(t.draw().dialog);
    assert.equal(t.store.getState().wingGenerate, true);
  });

  test("goes with the room's last scene, and the next scene does not bring it back", () => {
    const t = table(two());
    t.draw();
    const { scenes } = t.state;
    t.state = { ...t.state, scenes: {} };
    assert.equal(t.draw().dialog, null);
    assert.equal(t.store.getState().wingGenerate, false);
    t.state = { ...t.state, scenes };
    assert.equal(t.draw().dialog, null);
  });

  test("goes as the Dungeon generator hides on this device, and its Show does not bring it back", () => {
    const t = table(two());
    setModuleShown("dungeon", "dm", false);
    assert.equal(t.draw().dialog, null);
    setModuleShown("dungeon", "dm", true);
    assert.equal(t.draw().dialog, null);
  });

  test("a Room page that ends clears it", () => {
    const t = table(two());
    t.draw().unmount();
    assert.equal(t.store.getState().wingGenerate, false);
  });

  test("closing it, after a Make or not, leaves the DM where they were in Add a wing", () => {
    const t = table(two());
    (t.draw().dialog!.props.onClose as (made: boolean) => void)(false);
    assert.deepEqual([t.store.getState().wingGenerate, t.store.getState().mode, t.calls], [false, "wing", []]);
  });

  test("a whole Make opens the scene with its arrival recorded, in the Map builder on Brush", () => {
    const t = table(two());
    const left = { on: "Battle mat", names: [{ character: "Thistle", companion: "Wolf" }] };
    (t.draw().dialog!.props.onMade as (id: string, left: unknown) => void)("made", left);
    assert.deepEqual(t.calls, ["switchScene made", "setTool build"]);
    assert.deepEqual([t.store.getState().wingGenerate, t.store.getState().mode], [false, "paint"]);
    assert.equal(t.scope.get(arrivalSlot).getState().made?.sceneId, "made");
    assert.deepEqual(t.scope.get(arrivalSlot).getState().made?.left, left, "the companions the dialog read before the scene opened");
  });

  test("one finished behind the hidden dialog lands on Brush too, whatever the DM picked up meanwhile", () => {
    const t = table(two());
    const { onClose, onMadeHidden } = t.draw().dialog!.props as { onClose(made: boolean): void; onMadeHidden(): void };
    onClose(true);
    t.store.setState({ mode: "wing" });
    onMadeHidden();
    assert.deepEqual([t.calls, t.store.getState().mode], [["setTool build"], "paint"], "the send opens the scene itself");
  });

  test("a send holds the row until it ends, well or not, past the dialog, the page and another scene", async () => {
    for (const fails of [false, true]) {
      const t = table(two());
      let end = () => {};
      const ended = new Promise<void>((resolve, reject) => (end = fails ? () => reject(new Error("stopped")) : resolve));
      const drawn = t.draw();
      const { onSent, onClose } = drawn.dialog!.props as { onSent(ended: Promise<unknown>): void; onClose(made: boolean): void };
      onSent(ended);
      onClose(true);
      drawn.unmount();
      t.store.setState(NO_WING);
      t.draw();
      await Promise.resolve();
      assert.deepEqual([t.store.getState().wingMaking, t.store.getState().wingGenerate], [true, false]);
      end();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(t.store.getState().wingMaking, false);
    }
  });

  test("focus goes back where the options say, and to no control of theirs once they are gone", () => {
    const t = table(two());
    const opener = t.draw().dialog!.props.opener as { current: unknown };
    assert.equal(opener.current, null);
    const button = {} as HTMLElement;
    t.wingOpener.find = () => button;
    assert.equal(opener.current, button);
  });
});
