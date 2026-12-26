import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { drawing, room, token } from "#shared/testutil.ts";
import { boardPickFor, DrawnHeightsMemo, groundIn, ringCenter, type BoardPick } from "../../canvas/boardPick.ts";
import { fitSlot, type MapNow } from "../../canvas/fitSlot.ts";
import { fitRect, viewToScreen, type Camera, type Insets } from "../../lib/camera.ts";
import { isometric, TOP_DOWN, toView, viewBox } from "../../lib/view.ts";
import { RoomScope } from "../../state/scope.ts";
import { raised, world } from "../movement/testing.ts";
import type { OutlineRow } from "./rows.ts";

const { focusOutlineRow } = await import("./focus.ts");
const { frameRect } = await import("./rows.ts");
const { resetAllFeatures, setModuleShown } = await import("../modules/store.ts");
const { trapSlot } = await import("../traps/store.ts");
const { doorPillSlot } = await import("../doors/store.ts");

const viewport = { width: 800, height: 600 };
const bars = { top: 56, right: 0, bottom: 64, left: 0 };

/** A room with what a row stands for where the row has it: a drawing with the row's box for its points. */
function holding(row: OutlineRow): RoomState {
  const { x, y, width, height } = row.rect;
  return room({ drawings: row.kind === "drawing" ? { [row.id]: drawing(row.id, { points: [x, y, x + width, y + height] }) } : {} });
}

/** The camera a tap on a row asks the canvas for, as the canvas works it out from this pick, the map left clear and the room as it is then. */
function framed(row: OutlineRow, tokens: Record<string, ReturnType<typeof token>>, pick: BoardPick, clear: Insets = bars, there = tokens, state = holding(row)): Camera | null {
  const scope = new RoomScope();
  let asked: ((now: MapNow, room: RoomState) => Camera | null) | null = null;
  scope.get(fitSlot).show = (sceneId, camera) => {
    assert.equal(sceneId, "s1");
    asked = camera;
  };
  const ui = { setTool: () => {}, select: () => {}, showActions: () => {} };
  focusOutlineRow(row, { scope, ui: ui as never, actions: {} as never, sceneId: "s1", tokens, selected: null });
  assert.ok(asked);
  return (asked as (now: MapNow, room: RoomState) => Camera | null)({ viewport, bars, clear, clearFor: () => clear, ui: 1, pick, token: (id) => there[id] }, state);
}

const row = (kind: OutlineRow["kind"], id: string, rect: OutlineRow["rect"]) => ({ key: `${kind}:${id}`, group: "creatures", kind, id, name: id, detail: "", mark: null, rect }) as unknown as OutlineRow;

test("an outline row for a 100 ft flier frames its ring where it draws, not its ground (ISO34-ASTRA-2)", () => {
  const state = world({});
  const roc = token("roc", { x: 20, y: 4, elevation: 100 });
  for (const turn of [0, 1, 2, 3] as const) {
    const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera: { x: 0, y: 0, scale: 40 }, lowPower: false, canvasHeight: 600 }, new DrawnHeightsMemo());
    const cam = framed(row("token", "roc", { x: 20, y: 4, width: 1, height: 1 }), { roc }, pick)!;
    const ring = ringCenter({ ...pick, camera: cam }, roc);
    assert.ok(Math.abs(ring.x - 400) < 1e-6 && Math.abs(ring.y - (56 + (600 - 120) / 2)) < 1e-6, `turn ${turn}: ${JSON.stringify(ring)}`);
  }
});

test("an outline row for anything else frames its box's middle at the ground under it", () => {
  const state = world({});
  const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(1), camera: { x: 0, y: 0, scale: 40 }, lowPower: false }, new DrawnHeightsMemo());
  const cam = framed(row("drawing", "d1", { x: 10, y: 10, width: 2, height: 2 }), {}, pick)!;
  const middle = viewToScreen(cam, toView(isometric(1), { x: 11, y: 11 }, 0));
  assert.ok(Math.abs(middle.x - 400) < 1e-6 && Math.abs(middle.y - 296) < 1e-6, JSON.stringify(middle));
});

test("an outline row on a 20 ft platform, tapped from far out where the platform lies flat, centers on its top as the board draws it at the zoom found (ISO34-ASTRA-13)", () => {
  const state = world({ heights: raised(8, 8, 14, 14, 20) });
  for (const lowPower of [false, true]) {
    for (const turn of [0, 1, 2, 3] as const) {
      const board = (camera: Camera) => boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera, lowPower, canvasHeight: 600 }, new DrawnHeightsMemo());
      const rect = { x: 10, y: 10, width: 2, height: 2 };
      const cam = framed(row("drawing", "d1", rect), {}, board({ x: 0, y: 0, scale: lowPower ? 20 : 10 }))!;
      const shown = board(cam);
      assert.equal(groundIn(shown, rect), 4, "the platform stands at the zoom found");
      const middle = viewToScreen(cam, toView(isometric(turn), { x: 11, y: 11 }, 4));
      assert.ok(Math.abs(middle.x - 400) < 1e-6 && Math.abs(middle.y - 296) < 1e-6, `Low power ${lowPower}, turn ${turn}: ${JSON.stringify(middle)}`);
    }
  }
});

const flatPickAt = (scale: number): BoardPick => {
  const state = world({});
  return boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: TOP_DOWN, camera: { x: 0, y: 0, scale }, lowPower: false }, new DrawnHeightsMemo());
};

test("an outline row centers its item in the map a cover leaves, a token zoomed in only until it is easy to see", () => {
  const clear = { ...bars, right: 420 };
  const gob = token("gob", { x: 9, y: 9 });
  const cam = framed(row("token", "gob", { x: 9, y: 9, width: 1, height: 1 }), { gob }, flatPickAt(12), clear)!;
  assert.deepEqual([cam.scale, cam.x + 9.5 * cam.scale, cam.y + 9.5 * cam.scale], [33, 190, 296]);
  const drawing = framed(row("drawing", "d1", { x: 10, y: 10, width: 2, height: 2 }), {}, flatPickAt(12), clear)!;
  assert.deepEqual([drawing.x + 11 * drawing.scale, drawing.y + 11 * drawing.scale], [190, 296]);
});

test("a row for anything but a token keeps its fit between the bars, and goes farther out only where the thing itself would run under a cover", () => {
  const small = { x: 10, y: 10, width: 2, height: 2 };
  const between = fitRect(viewport, viewBox(TOP_DOWN, frameRect(small)), 24, bars).scale;
  assert.equal(framed(row("drawing", "d1", small), {}, flatPickAt(12), { ...bars, right: 420 })!.scale, between);
  const hall = { x: 0, y: 0, width: 20, height: 6 };
  const clear = { ...bars, right: 420 };
  const cam = framed(row("drawing", "d2", hall), {}, flatPickAt(12), clear)!;
  assert.equal(cam.scale, (380 - 48) / 20, "the hall's own box fits the 380 px left clear, with 24 px to each side");
  assert.ok(cam.scale < fitRect(viewport, viewBox(TOP_DOWN, frameRect(hall)), 24, bars).scale);
});

test("a token deleted between the pick and its move moves nothing", () => {
  const gob = token("gob", { x: 9, y: 9 });
  assert.equal(framed(row("token", "gob", { x: 9, y: 9, width: 1, height: 1 }), { gob }, flatPickAt(12), bars, {}), null);
});

test("a thing moved between the drawing of its row and the press's move is framed where the room has it then, and one deleted moves nothing", () => {
  const at = (x: number, y: number) => row("pin", "p1", { x: x - 0.5, y: y - 0.5, width: 1, height: 1 });
  const pinned = (x: number, y: number) => room({ pins: { p1: { id: "p1", rev: 0, sceneId: "s1", x, y, color: "#ff0000", visibility: "all" } } });
  const pick = flatPickAt(12);
  const moved = framed(at(4, 4), {}, pick, bars, {}, pinned(20, 8));
  assert.ok(moved);
  assert.deepEqual(moved, framed(at(20, 8), {}, pick, bars, {}, pinned(20, 8)));
  assert.notDeepEqual(moved, framed(at(4, 4), {}, pick, bars, {}, pinned(4, 4)));
  assert.equal(framed(at(4, 4), {}, pick, bars, {}, room()), null);
});

test("a row's press says of the room as it is when the map moves whether the players' maps come along", () => {
  const scope = new RoomScope();
  let openly: ((room: RoomState) => boolean) | undefined;
  scope.get(fitSlot).show = (_sceneId, _camera, asked) => void (openly = asked);
  const gob = token("gob", { x: 9, y: 9 });
  focusOutlineRow(row("token", "gob", { x: 9, y: 9, width: 1, height: 1 }), { scope, ui: { setTool: () => {}, tap: () => {}, select: () => {}, bring: () => {}, showActions: () => {} } as never, actions: {} as never, sceneId: "s1", tokens: { gob }, selected: null });
  const shown = room({ tokens: { gob } });
  assert.equal(openly?.(shown), true);
  assert.equal(openly?.({ ...shown, tokens: { gob: { ...gob, visibility: "dm" } } }), false, "hidden in the meantime");
});

test("a trap's row with Traps hidden on this device frames the trap and picks no tool (docs/design/design-v1-features.md 8)", () => {
  try {
    for (const hidden of [false, true]) {
      resetAllFeatures();
      if (hidden) setModuleShown("traps", "dm", false);
      const scope = new RoomScope();
      let framedIt = false;
      scope.get(fitSlot).show = () => void (framedIt = true);
      const tools: string[] = [];
      const ui = { setTool: (id: string) => void tools.push(id), select: () => {}, showActions: () => {} };
      focusOutlineRow(row("trap", "t1", { x: 1, y: 1, width: 1, height: 1 }), { scope, ui: ui as never, actions: {} as never, sceneId: "s1", tokens: {}, selected: null });
      assert.ok(framedIt, "the map frames it either way");
      assert.deepEqual(tools, hidden ? [] : ["trap"]);
      assert.equal(scope.get(trapSlot).store.getState().paneId, hidden ? null : "t1", hidden ? "no pane waits for a tool that never opens" : "its pane opens");
    }
  } finally {
    resetAllFeatures();
  }
});

test("a door's row opens its pill on Select, with focus only where no pointer picked it, and the token it lets go of is who opens it", () => {
  for (const [selected, keyless] of [["a", true], [null, true], ["a", false], [null, undefined]] as const) {
    const scope = new RoomScope();
    const did: unknown[] = [];
    const ui = { setTool: (id: string) => void did.push(["tool", id]), select: (id: string | null) => void did.push(["select", id]), showActions: () => {} };
    const door = { ...row("door", "0,0:1,1,n", { x: 1, y: 1, width: 1, height: 0 }), door: { edge: "1,1,n" } };
    focusOutlineRow(door, { scope, ui: ui as never, actions: {} as never, sceneId: "s1", tokens: {}, selected, ...(keyless === undefined ? {} : { keyless }) });
    assert.deepEqual(did, [["tool", "select"], ["select", null]]);
    assert.deepEqual(scope.get(doorPillSlot).getState().pill, { sceneId: "s1", ref: { edge: "1,1,n" }, ...(keyless ? { focus: true } : {}), ...(selected ? { selected } : {}) });
  }
});

test("the row of a door whose pill is open asks for focus again and keeps who opens the door, and another door's row does not take them over", () => {
  const scope = new RoomScope();
  const pill = scope.get(doorPillSlot);
  const pick = (edge: string, selected: string | null, keyless: boolean, sceneId = "s1") => {
    const ui = { setTool: () => {}, select: () => {}, showActions: () => {} };
    focusOutlineRow({ ...row("door", `0,0:${edge}`, { x: 1, y: 1, width: 1, height: 0 }), door: { edge } }, { scope, ui: ui as never, actions: {} as never, sceneId, tokens: {}, selected, keyless });
    return pill.getState().pill;
  };
  assert.deepEqual(pick("1,1,n", "a", false), { sceneId: "s1", ref: { edge: "1,1,n" }, selected: "a" });
  assert.deepEqual(pick("1,1,n", null, true), { sceneId: "s1", ref: { edge: "1,1,n" }, focus: true, selected: "a" });
  assert.equal(pick("1,1,n", "b", true)?.selected, "b", "a token selected since is who opens it now");
  assert.deepEqual(pick("2,1,n", null, false), { sceneId: "s1", ref: { edge: "2,1,n" } });
  pick("1,1,n", "a", true);
  assert.deepEqual(pick("1,1,n", null, true, "s2"), { sceneId: "s2", ref: { edge: "1,1,n" }, focus: true }, "the same edge of another scene is another door");
});
