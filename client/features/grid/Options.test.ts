import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import { room } from "#shared/testutil.ts";
import type { FoundNote } from "./store.ts";

/*
 * Line up grid's options line (docs/design/design-v1-design-pass.md 2.4 rules 5
 * and 6, LP24-B-FIND-4): a search past the shared delay is a muted wait in
 * the small loading line that keeps a reading's place, never the success
 * green, which is for a grid applied or saved.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { gridOfShape, SQUARES } = await import("#shared/rules/grid.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { OptionsStrip } = await import("../measure/controls.tsx");
const { default: GridOptions, gridLine } = await import("./Options.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { gridSlot } = await import("./store.ts");
const { theme } = await import("../../lib/theme.ts");
const { drawn: rendered } = await import("../../components/testing/drawn.ts");
const { mapFocusSlot } = await import("../../pages/mapFocus.ts");
const { fitBounds } = await import("./calibrate.ts");

const color = (c: string) => new RegExp(`color:${c.replace(/[()]/g, "\\$&")}`);

function drawn(line: ReturnType<typeof gridLine>): { attrs: string; inner: string } {
  const html = renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(OptionsStrip, { tool: "Line up grid", line, slots: [] }) }));
  const found = /<div([^>]*data-options-line="shown"[^>]*)>(.*?)<\/div>/.exec(html);
  assert.ok(found, "the line is drawn");
  return { attrs: found[1]!, inner: found[2]! };
}

describe("Line up grid's line", () => {
  const box = { x: 0, y: 0, size: 141 };

  test("a search past the shared delay says Looking for a grid… muted, with the small spinner, keeping a reading's place", () => {
    for (const grid of [SQUARES, gridOfShape("hexRows")]) {
      const line = gridLine({ slow: true, note: null, saved: "Grid saved at 50 px per square.", grid });
      assert.equal(line.tone, "hint");
      const { attrs, inner } = drawn(line);
      assert.ok(inner.includes("Looking for a grid…"));
      assert.match(inner, /<svg[^>]*width="16"/, "the small spinner");
      assert.match(inner, color(theme.color.textMuted));
      assert.doesNotMatch(attrs, color(theme.color.success), "the success green");
      assert.doesNotMatch(inner, /<div/);
      assert.match(attrs, /data-options-reading=""/);
      assert.match(attrs, /data-finding=""/);
    }
  });

  test("before the delay, and after, the line says what it said: the note, Grid saved in green, or the hint", () => {
    assert.deepEqual(gridLine({ slow: false, note: { sceneId: "s1", outcome: "none", cellPx: 0, box }, saved: null, grid: SQUARES }), { tone: "warning", content: "No grid found. Drag a box over 3 by 3 squares instead." });
    assert.deepEqual(gridLine({ slow: false, note: null, saved: "Grid saved at 50 px per square.", grid: SQUARES }), { tone: "status", content: "Grid saved at 50 px per square." });
    assert.equal(gridLine({ slow: false, note: null, saved: null, grid: SQUARES }).tone, "hint");
    assert.match(drawn(gridLine({ slow: false, note: null, saved: "Grid saved at 50 px per square.", grid: SQUARES })).attrs, color(theme.color.success));
  });

  test("Use default stays beside Apply after only the shape switched, but an ordinary offer has none", () => {
    const map = { assetId: "a1", widthPx: 760, heightPx: 600, cellPx: 47, originPx: { x: 0, y: 0 } };
    for (const switched of [true, false]) {
      const scope = new RoomScope();
      const grid = scope.get(gridSlot);
      const note: FoundNote = { sceneId: "s1", outcome: "offered", cellPx: 70, box, cal: { cellPx: 70, originPx: { x: 9, y: 4 } }, shape: "hexRows", ...(switched ? { switched: true, fallback: { ...map, bounds: { w: 29, h: 21 }, shape: "squares" } } : {}) };
      grid.setState({ box, found: note, sceneId: "s1" });
      grid.getInitialState = grid.getState;
      const view = room();
      view.scenes.s1 = { ...view.scenes.s1!, gridShape: "hexRows", map };
      const store = createStore(() => ({ view, floorView: view, sceneId: "s1", you: { memberId: "dm1", role: "dm" } }));
      const html = renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(GridOptions) }) }));
      assert.match(html, />Apply</);
      assert.equal(html.includes("Use default"), switched);
      if (switched) assert.match(html, /The grid is hex rows now/);
    }
  });
});

/*
 * The primary button: Done while nothing waits to be applied and no search
 * runs, else Apply.
 */
describe("Line up grid's Done", () => {
  const map = { assetId: "a1", widthPx: 1500, heightPx: 1000, cellPx: 50, originPx: { x: 0, y: 0 } };
  const linedUp = { x: 0, y: 0, size: 150 };

  type Primary = { ref?: (el: unknown) => (() => void) | undefined; disabled?: boolean; onClick(): void };

  function options(input: { box?: typeof linedUp; bounds?: { w: number; h: number }; finding?: string; found?: FoundNote; fitScene?: boolean } = {}) {
    const scope = new RoomScope();
    const grid = scope.get(gridSlot);
    grid.setState({ fitScene: input.fitScene ?? true, box: input.box ?? linedUp, sceneId: "s1", found: input.found ?? null, finding: input.finding ? { sceneId: input.finding, cancel() {} } : null });
    grid.getInitialState = grid.getState;
    const view = room();
    view.scenes.s1 = { ...view.scenes.s1!, bounds: input.bounds ?? fitBounds(map, SQUARES), map };
    const store = createStore(() => ({ view, floorView: view, sceneId: "s1", you: { memberId: "dm1", role: "dm" } }));
    const did: string[] = [];
    const ui = { setTool: (id: string) => did.push(`tool ${id}`) };
    const mapEl = { isConnected: true, focus: () => did.push("map focused"), ownerDocument: { activeElement: null } };
    scope.get(mapFocusSlot).el = mapEl as never;
    const around = (child: ReactElement) =>
      createElement(RoomProvider, { store: store as never, actions: {} as never, ui: ui as never, children: createElement(RoomScopeProvider, { scope, children: child }) });
    const tree = rendered(GridOptions, {}, around) as unknown as { props: { children: { props: { slots: { id: string; control: { props: Primary } }[] } }[] } };
    const primary = tree.props.children[0]!.props.slots.find((s) => s.id === "apply")!.control.props;
    const html = renderToStaticMarkup(around(createElement(GridOptions)));
    const word = />Done</.test(html) ? "Done" : "Apply";
    return { primary, html, word, did };
  }

  test("a grid that stands offers Done, which gives the map focus and takes up Select", () => {
    const { primary, word, did } = options();
    assert.equal(word, "Done");
    assert.ok(!primary.disabled);
    primary.onClick();
    assert.deepEqual(did, ["map focused", "tool select"]);
  });

  test("Apply while the box or the scene's size waits, and while a search runs for this scene", () => {
    const moved = options({ box: { ...linedUp, x: 20 } });
    assert.equal(moved.word, "Apply");
    assert.ok(!moved.primary.disabled);
    // The grid alone waits: the scene keeps its size.
    assert.equal(options({ box: { ...linedUp, x: 20 }, fitScene: false }).word, "Apply");
    const resize = options({ bounds: { w: 3, h: 3 } });
    assert.equal(resize.word, "Apply");
    assert.ok(!resize.primary.disabled);
    const searching = options({ finding: "s1" });
    assert.equal(searching.word, "Apply");
    assert.equal(searching.primary.disabled, true);
    assert.equal(options({ finding: "s2" }).word, "Done");
  });

  test("a sure find's box offers Done, an offered one Apply", () => {
    const box = { ...linedUp };
    const note = { sceneId: "s1", cellPx: 50, box, cal: { cellPx: 50, originPx: { x: 0, y: 0 } } };
    assert.equal(options({ box, found: { ...note, outcome: "applied" } }).word, "Done");
    assert.equal(options({ box, found: { ...note, outcome: "offered", cal: { cellPx: 50, originPx: { x: 7, y: 0 } } } }).word, "Apply");
  });

  test("Done's element is described by its sentence and refuses a held Enter, until it is Apply again", () => {
    const { primary, html } = options();
    const attrs = new Map<string, string>();
    const listeners = new Set<(e: unknown) => void>();
    const release = primary.ref!({
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
      addEventListener: (_: string, fn: (e: unknown) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (e: unknown) => void) => listeners.delete(fn),
    });
    const id = attrs.get("aria-describedby");
    assert.ok(id, "described");
    assert.ok(html.includes("Leaves Line up grid. The grid stays as it is.</span>"));
    assert.match(html, /<span id="[^"]+" hidden="">Leaves Line up grid\./);
    const refused = (key: string, repeat: boolean) => {
      let stopped = false;
      for (const fn of listeners) fn({ key, repeat, preventDefault: () => (stopped = true) });
      return stopped;
    };
    assert.equal(refused("Enter", true), true);
    assert.equal(refused("Enter", false), false);
    assert.equal(refused("Tab", true), false);
    release!();
    assert.equal(attrs.size, 0);
    assert.equal(listeners.size, 0);
    assert.equal(options({ box: { ...linedUp, x: 20 } }).primary.ref, undefined);
  });
});
