import { readFileSync } from "node:fs";
import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import type { Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { DM, room } from "#shared/testutil.ts";
import type { Calibration } from "./calibrate.ts";
import type { FoundGrid } from "./findGrid.ts";
import type { FoundNote } from "./store.ts";

/*
 * Line up grid's options line (docs/design/design-v1-design-pass.md 2.4 rules 5
 * and 6, LP24-B-FIND-4): a search past the shared delay is a muted wait in
 * the small loading line that keeps a reading's place, never the success
 * green, which is for a grid applied or saved.
 */

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { gridOfShape, SQUARES } = await import("#shared/rules/grid.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { OptionsStrip } = await import("../measure/controls.tsx");
const { default: GridOptions, gridLine, standsOn, STOPPED, KEPT_BY } = await import("./Options.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { boxCalibration, gridSlot } = await import("./store.ts");
const { theme } = await import("../../lib/theme.ts");
const { drawn: rendered } = await import("../../components/testing/drawn.ts");
const { mapFocusSlot } = await import("../../pages/mapFocus.ts");
const { boxAt, standingBox, fitBounds } = await import("./calibrate.ts");
const { putBack, showOutcome } = await import("./outcome.ts");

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
      const line = gridLine({ slow: true, note: null, saved: "Grid saved at 50 px per square.", waiting: false, grid });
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
    assert.deepEqual(gridLine({ slow: false, note: { sceneId: "s1", outcome: "none", cellPx: 0, box }, saved: null, waiting: false, grid: SQUARES }), { tone: "warning", content: "No grid found. Drag a box over 3 by 3 squares instead." });
    assert.deepEqual(gridLine({ slow: false, note: null, saved: "Grid saved at 50 px per square.", waiting: false, grid: SQUARES }), { tone: "status", content: "Grid saved at 50 px per square." });
    assert.equal(gridLine({ slow: false, note: null, saved: null, waiting: false, grid: SQUARES }).tone, "hint");
    assert.match(drawn(gridLine({ slow: false, note: null, saved: "Grid saved at 50 px per square.", waiting: false, grid: SQUARES })).attrs, color(theme.color.success));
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

  test("nothing that comes or goes with the first nudge stands before Nudge, whose popover would slide from under the pointer", () => {
    const view = room();
    const map = { assetId: "a1", widthPx: 760, heightPx: 600, cellPx: 47, originPx: { x: 0, y: 0 } };
    view.scenes.s1 = { ...view.scenes.s1!, map };
    const store = createStore(() => ({ view, floorView: view, sceneId: "s1", you: { memberId: "dm1", role: "dm" } }));
    const slotsAt = (at: typeof box, shape: FoundNote) => {
      const scope = new RoomScope();
      const grid = scope.get(gridSlot);
      grid.setState({ box: at, found: shape, sceneId: "s1" });
      // A render on no page reads the first state there was.
      grid.getInitialState = grid.getState;
      const tree = rendered(GridOptions, {}, (child: ReactElement) => createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) })) as unknown as { props: { children: { props: { slots: ({ id: string } | undefined | false)[] } }[] } };
      return tree.props.children[0]!.props.slots.flatMap((s) => (s ? [s.id] : []));
    };
    const note: FoundNote = { sceneId: "s1", outcome: "applied", cellPx: 47, box, fallback: { ...map, cellPx: 70, bounds: { w: 29, h: 21 }, shape: "squares" } } as never;
    const [before, after] = [slotsAt(box, note), slotsAt({ ...box, x: 1 }, note)];
    assert.ok(before.includes("useDefault") && !after.includes("useDefault"), "the set-up: the nudge ends the note");
    assert.deepEqual(before.slice(0, before.indexOf("nudge") + 1), ["apply", "nudge"]);
    assert.deepEqual(after.slice(0, 2), ["apply", "nudge"]);
  });
});

/*
 * The primary button: Done while nothing waits to be applied and no search
 * runs, else Apply.
 */
describe("Line up grid's Done", () => {
  const map = { assetId: "a1", widthPx: 1500, heightPx: 1000, cellPx: 50, originPx: { x: 0, y: 0 } };
  const linedUp = { x: 0, y: 0, size: 150 };

  type Primary = { children: string; disabled?: boolean; "aria-describedby"?: string; onKeyDown?(e: unknown): void; onClick(): void };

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
    const primary = (tree.props.children[0]!.props.slots.find((s) => s.id === "apply")!.control.props as unknown as { children: { props: Primary } }).children.props;
    const html = renderToStaticMarkup(around(createElement(GridOptions)));
    const word = primary.children;
    const wrapper = tree.props.children[0]!.props.slots.find((s) => s.id === "apply")!.control as unknown as ReactElement<{ done: boolean }>;
    const around_ = rendered(wrapper.type as (props: { done: boolean }) => ReactElement, wrapper.props) as ReactElement<{ onClickCapture?: unknown }>;
    return { primary, html, word, did, guarded: around_.props.onClickCapture !== undefined };
  }

  test("a grid that stands offers Done, which gives the map focus and takes up Select", () => {
    const { primary, word, did } = options();
    assert.equal(word, "Done");
    assert.ok(!primary.disabled);
    primary.onClick();
    assert.deepEqual(did, ["map focused", "tool select"]);
  });

  test("Done takes its presses through the guard against a double click on Apply, and Apply takes them at once", () => {
    assert.equal(options().guarded, true);
    assert.equal(options({ box: { ...linedUp, x: 20 } }).guarded, false);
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
    const id = primary["aria-describedby"];
    assert.ok(id, "described");
    assert.ok(html.includes(`<span id="${id}" hidden="">Leaves Line up grid. The grid stays as it is.</span>`));
    const refused = (key: string, repeat: boolean) => {
      let stopped = false;
      primary.onKeyDown!({ key, repeat, preventDefault: () => (stopped = true) });
      return stopped;
    };
    assert.equal(refused("Enter", true), true);
    assert.equal(refused("Enter", false), false);
    assert.equal(refused("Tab", true), false);
    const apply = options({ box: { ...linedUp, x: 20 } }).primary;
    assert.deepEqual([apply["aria-describedby"], apply.onKeyDown], [undefined, undefined]);
  });
});

/*
 * What the line says follows whether Apply would do anything (FE-29): a
 * grid undone is no longer lined up, and one applied or already the
 * scene's asks for no Apply.
 */
describe("the line and Apply agree", () => {
  const map = { assetId: "a1", widthPx: 1500, heightPx: 1000, cellPx: 50, originPx: { x: 0, y: 0 } };
  const cal: Calibration = { cellPx: 75, originPx: { x: 0, y: 0 } };
  const at = { x: 700, y: 500 };
  const SURE: FoundGrid = { tier: "high", cal };
  const DOUBTFUL: FoundGrid = { tier: "medium", cal };

  type Step = (now: { press(): void; find(found: FoundGrid | null, extra?: object): void; undo(): void; putBack(): void; store: ReturnType<typeof gridStore> }) => void;
  const gridStore = (scope: InstanceType<typeof RoomScope>) => scope.get(gridSlot);

  /**
   * The line and the main button after each step, on one mounted strip: a
   * component that sets its own state while it renders renders again, on
   * the server too, so each step acts on what the last one left.
   */
  function through(steps: readonly Step[], bounds = fitBounds(map, SQUARES)): string[] {
    const scope = new RoomScope();
    const store = gridStore(scope);
    store.setState({ sceneId: "s1", box: { x: 0, y: 0, size: 150 } });
    store.getInitialState = store.getState;
    let view = room();
    view.scenes.s1 = { ...view.scenes.s1!, bounds, map };
    const before = view;
    let seq = 0;
    const dispatch = (op: Op) => {
      const result = applyOp(view, op, DM, { seq: ++seq, at: "2026-12-22T00:00:00.000Z" });
      assert.ok(result.ok);
      view = result.state;
      return 1;
    };
    const actions = { dispatch, newId: () => "g" };
    const read = () => ({ view, floorView: view, sceneId: "s1", you: DM });
    const room_ = { ...createStore(read), getState: read, getInitialState: read };
    const scene = () => view.scenes.s1! as Parameters<typeof showOutcome>[0]["scene"];
    const said: string[] = [];
    let tree: ReactElement | null = null;
    function Strip() {
      const [, again] = useState(0);
      tree = (GridOptions as () => ReactElement)();
      const strip = (tree as ReactElement<{ children: ReactElement<{ line: ReturnType<typeof gridLine>; slots: ({ id: string; control: ReactElement<{ disabled?: boolean; children: unknown; onClick(): void }> } | false)[] }>[] }>).props.children[0]!;
      const slot = strip.props.slots.find((x) => x && x.id === "apply");
      assert.ok(slot);
      // The button, inside the element that guards it against the second click of a double one.
      const primary = { control: (slot.control.props as unknown as { children: typeof slot.control }).children };
      const { line } = strip.props;
      said.push(`${primary.control.props.children === "Apply" ? "Apply" : "Done"}: ${line.content as string}`);
      const step = steps[said.length - 1];
      if (step) {
        step({
          press: () => {
            assert.ok(!primary.control.props.disabled, "Apply can be pressed");
            primary.control.props.onClick();
          },
          find: (found, extra) => void showOutcome({ actions: actions as never, store, scene: scene(), found, fit: true, at, ...extra }),
          undo: () => (view = before),
          putBack: () => void putBack({ actions: actions as never, store, scene: scene(), fallback: store.getState().found!.fallback!, refusal: () => "This scene has heights." }),
          store,
        });
        again(said.length);
      }
      return null;
    }
    renderToStaticMarkup(createElement(RoomProvider, { store: room_ as never, actions: actions as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Strip) }) }));
    return said.slice(1);
  }

  test("an undo of a sure find takes Lined up. away with it, and so does a size still to apply", () => {
    assert.deepEqual(through([(s) => s.find(SURE), (s) => s.undo()]), ["Done: Found a grid of 75 px squares. Lined up.", "Apply: Found a grid of 75 px squares."]);
    const small = { w: 3, h: 3 };
    assert.deepEqual(through([(s) => s.store.setState({ fitScene: false }), (s) => s.find(SURE, { fit: false }), (s) => s.store.setState({ fitScene: true })], small).slice(1), [
      "Done: Found a grid of 75 px squares. Lined up.",
      "Apply: Found a grid of 75 px squares.",
    ]);
  });

  test("Apply on a doubtful find says the grid is saved, until the box moves or an undo takes it back", () => {
    const offered = "Apply: These lines may be the map's grid: 75 px squares. Check the box, then Apply.";
    const hint = gridLine({ slow: false, note: null, saved: null, waiting: true, grid: SQUARES }).content as string;
    const move = (by: number): Step => (s) => s.store.setState((g) => ({ box: { ...g.box!, x: g.box!.x + by } }));
    const after = (step: Step) => through([(s) => s.find(DOUBTFUL), (s) => s.press(), step]);
    assert.deepEqual(after(move(20)), [offered, "Done: Grid saved at 75 px per square.", `Apply: ${hint}`]);
    assert.equal(after(move(1))[2], `Done: ${hint}`, "a move too small to change the grid");
    assert.equal(after((s) => s.undo())[2], offered);
  });

  test("a search after Apply speaks over it, and so does Use default refused", () => {
    assert.deepEqual(through([(s) => s.find(DOUBTFUL), (s) => s.press(), (s) => s.find(null)]).slice(1), ["Done: Grid saved at 75 px per square.", "Done: No grid found. Drag a box over 3 by 3 squares instead."]);
    const fallback = { ...cal, cellPx: 50, bounds: { w: 30, h: 20 }, shape: "hexRows" as const };
    const switched: Step = (s) => s.store.setState((g) => ({ found: { ...g.found!, switched: true, fallback } }));
    assert.deepEqual(through([(s) => s.find(DOUBTFUL), switched, (s) => s.press(), (s) => s.putBack()]).slice(2), ["Done: Grid saved at 75 px per square.", "Done: Can't go back to hex rows: this scene has heights."]);
  });

  test("a doubtful find of the scene's own grid says it lines up already, with no Apply to press", () => {
    const own: FoundGrid = { tier: "medium", cal: { cellPx: 50, originPx: { x: 0, y: 0 } } };
    assert.deepEqual(through([(s) => s.find(own)]), ["Done: These lines may be the map's grid: 50 px squares. The scene already lines up with them."]);
    assert.deepEqual(through([(s) => s.find(own, { ownGrid: true })]), ["Done: The lines found make 50 px squares. The scene already lines up with them."]);
    assert.deepEqual(through([(s) => s.find({ ...own, contested: { shape: "hexRows", cellPx: 40 } })]), ["Done: The map shows squares of 50 px and hexes of 40 px. The scene already lines up with the squares."]);
  });
});

/*
 * A nudge is a step a person asked for, so it is kept: the hand-drawn box's
 * snap onto the image's edge (ORIGIN_SNAP) would take a few pixels back.
 */
describe("Line up grid's nudges at the image's edge", () => {
  const map = { assetId: "a1", widthPx: 1740, heightPx: 870, cellPx: 87, originPx: { x: 0, y: 0 } };

  const roomStore = (view: ReturnType<typeof room>) => createStore(() => ({ view, floorView: view, sceneId: "s1", you: { memberId: "dm1", role: "dm" } }));
  const gridState = (scope: InstanceType<typeof RoomScope>) => scope.get(gridSlot);

  function nudged(labels: string[], start = { x: 261, y: 261, size: 261 }, gridShape?: "hexRows", scene: { gridFromFile?: true; token?: boolean; at?: { x: number; y: number } } = {}) {
    const scope = new RoomScope();
    const store = scope.get(gridSlot);
    store.setState({ fitScene: false, box: start, sceneId: "s1" });
    store.getInitialState = store.getState;
    const view = room();
    view.scenes.s1 = { ...view.scenes.s1!, map: { ...map, originPx: scene.at ?? map.originPx }, ...(gridShape ? { gridShape } : {}), ...(scene.gridFromFile ? { gridFromFile: true } : {}) };
    view.tokens = scene.token ? ({ t1: { id: "t1", sceneId: "s1" } } as never) : {};
    const room_ = roomStore(view);
    room_.getInitialState = room_.getState;
    const grid = gridShape ? gridOfShape(gridShape) : SQUARES;
    for (const label of labels) {
      const tree = rendered(GridOptions, {}, (child: ReactElement) =>
        createElement(RoomProvider, { store: room_ as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) }),
      ) as unknown as { props: { children: { props: { slots: { id: string; control: { props: { children: { props: { children: { props: { children: string; onClick(): void } }[] } }[] } } }[] } }[] } };
      const rows = tree.props.children[0]!.props.slots.find((s) => s && s.id === "nudge")!.control.props.children;
      rows.flatMap((row) => row.props.children).find((b) => b.props.children === label)!.props.onClick();
    }
    last = { store, room_, scope };
    return boxCalibration(store.getState().box!, null, "s1", grid);
  }

  let last: { store: ReturnType<typeof gridState>; room_: ReturnType<typeof roomStore>; scope: InstanceType<typeof RoomScope> };

  /** Presses Apply, taking down what it sends. */
  function press(sent: unknown[]) {
    const { room_, scope } = last;
    const tree = rendered(GridOptions, {}, (child: ReactElement) =>
      createElement(RoomProvider, { store: room_ as never, actions: { dispatch: (op: unknown) => sent.push(op), newId: () => "press" } as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) }),
    ) as unknown as { props: { children: { props: { slots: { id: string; control: { props: { children: { props: { onClick(): void } } } } }[] } }[] } };
    tree.props.children[0]!.props.slots.find((x) => x && x.id === "apply")!.control.props.children.props.onClick();
  }

  /** The options line's words after the last run of nudges. */
  function said(): unknown {
    const { room_, scope } = last;
    const tree = rendered(GridOptions, {}, (child: ReactElement) =>
      createElement(RoomProvider, { store: room_ as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) }),
    ) as unknown as { props: { children: { props: { line: { content: unknown } } }[] } };
    return tree.props.children[0]!.props.line.content;
  }

  test("one pixel is a change, right of the edge and left of it, where the first column stays", () => {
    const own = { gridFromFile: true as const };
    assert.deepEqual(nudged(["Nudge the box right"]), { cellPx: 87, originPx: { x: 1, y: 0 } });
    assert.deepEqual(nudged(["Nudge the box left"], undefined, undefined, own), { cellPx: 87, originPx: { x: -1, y: 0 } });
    assert.deepEqual(nudged(["Nudge the box up", "Nudge the box up"], undefined, undefined, own), { cellPx: 87, originPx: { x: 0, y: -2 } });
    assert.deepEqual(nudged(["Nudge the box down", "Nudge the box down"]), { cellPx: 87, originPx: { x: 0, y: 2 } });
  });

  test("an ordinary map stops at the edge, empty or not, and the line says why until the grid moves", () => {
    for (const scene of [{}, { token: true }]) {
      for (const label of ["Nudge the box left", "Nudge the box up"]) {
        assert.deepEqual(nudged([label], undefined, undefined, scene), { cellPx: 87, originPx: { x: 0, y: 0 } });
        assert.equal(said(), STOPPED);
      }
      nudged(["Nudge the box left", "Nudge the box right"], undefined, undefined, scene);
      assert.notEqual(said(), STOPPED);
    }
    // A file's grid from before the mark, by its origin, moves as it likes.
    const file = { ...map, originPx: { x: -13, y: 0 } };
    const start = standingBox(file, boxAt(file, SQUARES, { x: 3, y: 3 }));
    assert.deepEqual(nudged(["Nudge the box left"], start, undefined, { token: true, at: file.originPx }).originPx, { x: -14, y: 0 });
  });

  test("a size step on an empty scene takes the same lines from inside the first square, and with a token stops at the edge and says so", () => {
    const larger = ["Make the squares larger"];
    // Near the corner the origin is held there. Far from it, the first line in.
    assert.deepEqual(nudged(larger).originPx, { x: 0, y: 0 });
    const empty = nudged(larger, { x: 1305, y: 696, size: 261 });
    assert.ok(empty.originPx.x > 80 && empty.originPx.y === 0, JSON.stringify(empty));
    assert.notEqual(said(), STOPPED);
    assert.deepEqual(nudged(larger, undefined, undefined, { token: true }).originPx, { x: 0, y: 0 });
    assert.equal(said(), STOPPED);
    press([]);
    assert.notEqual(said(), STOPPED, "Apply ends the words");
  });

  test("Apply on a scene something now stands on takes the origin with the same lines nearest the saved one", () => {
    const saved = { ...map, originPx: { x: 100, y: 0 } };
    const start = standingBox(saved, boxAt(saved, SQUARES, { x: 15, y: 15 }));
    const larger = nudged(["Make the squares larger"], start, undefined, { at: saved.originPx }).originPx;
    assert.ok(Math.abs(larger.x - 7.5) < 0.1, JSON.stringify(larger));
    const at = last.room_.getState();
    last.room_.setState({ view: { ...at.view, tokens: { t1: { id: "t1", sceneId: "s1" } } } as never });
    const sent: { t: string }[] = [];
    press(sent);
    const { originPx } = sent.find((op) => op.t === "scene.setGrid") as unknown as { originPx: { x: number } };
    assert.ok(Math.abs(originPx.x - 94.83) < 0.1, `${originPx.x}`);
  });

  test("Apply on an occupied scene sends a drag as it shows, after a size step too", () => {
    for (const steps of [[], ["Make the squares larger"]]) {
      nudged(steps, { x: 1305, y: 696, size: 261 });
      const at = last.room_.getState();
      const view = { ...at.view, scenes: { s1: { ...at.view.scenes.s1!, map: { ...map, cellPx: 100, originPx: { x: 90, y: 0 } } } }, tokens: { t1: { id: "t1", sceneId: "s1" } } };
      last.room_.setState({ view: view as never, floorView: view as never });
      last.store.setState({ box: { x: 310, y: 300, size: 300 } });
      const sent: { t: string; originPx?: unknown }[] = [];
      press(sent);
      assert.deepEqual(sent.find((op) => op.t === "scene.setGrid")?.originPx, { x: 10, y: 0 });
    }
  });

  test("a box dragged a little off the edge steps from the lines drawn, not from where the finger left it", () => {
    assert.deepEqual(nudged(["Nudge the box right"], { x: 264, y: 258, size: 261 }), { cellPx: 87, originPx: { x: 1, y: 0 } });
  });

  test("a size step keeps the move before it", () => {
    // Far enough from the corner that the origin is not held there.
    const moved = nudged(["Nudge the box right", "Nudge the box right", "Make the squares larger", "Make the squares smaller"], { x: 2175, y: 2175, size: 261 });
    assert.deepEqual(moved, { cellPx: 87, originPx: { x: 2, y: 0 } });
  });

  test("sizes add up with no drift from a cell size that does not divide the box", () => {
    const three = ["Make the squares larger", "Make the squares larger", "Make the squares larger"];
    assert.equal(nudged(three, { x: 0, y: 0, size: 150 }).cellPx, 51);
  });

  test("on hexes too", () => {
    // The hex box over the first whole hex and its neighbors, as the grid at the image's edge puts it.
    const g = gridOfShape("hexRows");
    const start = boxAt(map, g, { x: 4, y: 3 });
    const right = nudged(["Nudge the box right"], start, "hexRows");
    const up = nudged(["Nudge the box up"], start, "hexRows");
    assert.deepEqual(right.originPx, { x: 1, y: 0 });
    // A hex grid starts at or after the image's corner, so it stops there.
    assert.deepEqual(up.originPx, { x: 0, y: 0 });
    nudged(["Nudge the box up"], start, "hexRows");
    assert.equal(said(), STOPPED);
    assert.deepEqual(nudged(["Nudge the box down"], start, "hexRows").originPx, { x: 0, y: 1 });
  });

  test("what stands on a scene: anything kept by its cells, and not an erased chunk or another scene's things", () => {
    assert.equal(standsOn({}, "s1"), false);
    assert.equal(standsOn({ tokens: { t: { sceneId: "s2" } }, buildChunks: { c: { sceneId: "s1", cells: {}, edges: {}, walls: [] } } }, "s1"), false);
    for (const [part, by] of Object.entries(KEPT_BY)) if (by === "scene") assert.equal(standsOn({ [part]: { a: { sceneId: "s1" } } }, "s1"), true, part);
    assert.equal(standsOn({ fogDrafts: { s1: {} } }, "s1"), true);
    for (const part of ["cells", "edges", "heights", "up", "rough"]) assert.equal(standsOn({ buildChunks: { c: { sceneId: "s1", [part]: { "0,0": 1 } } } }, "s1"), true, part);
    assert.equal(standsOn({ buildChunks: { c: { sceneId: "s1", walls: [{}] } } }, "s1"), true);
    assert.equal(standsOn({ floorLinks: { l: { sceneId: "s2", to: "s1" } } }, "s1"), true, "a stair that ends here");
    assert.equal(standsOn({ falls: { f: { sceneId: "s2", from: "s1" } } }, "s1"), true);
    assert.equal(standsOn({ scenes: { s1: { floor: { of: "s1", level: 0 } } } }, "s1"), true, "a floor lines up with the others");
  });

  test("every part of the room's state is listed as kept on cells or not", () => {
    const model = readFileSync(new URL("../../../shared/model.ts", import.meta.url), "utf8");
    const state = model.slice(model.indexOf("export type RoomState = {"));
    const parts = [...state.slice(0, state.indexOf("\n};")).matchAll(/^  (\w+)\??:/gm)].map((m) => m[1]!);
    assert.ok(parts.length > 30);
    for (const part of parts) assert.ok(part in KEPT_BY, `${part} is not listed in KEPT_BY`);
  });
});
