import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS } from "#shared/limits.ts";
import { CHUNK_CELLS, type Pin, type RoomState } from "#shared/model.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { room, scene } from "#shared/testutil.ts";
import { boardPickFor, boardPickSlot, DrawnHeightsMemo, pressAt, viewGround } from "../../canvas/boardPick.ts";
import { screenToView, viewToScreen, type Camera } from "../../lib/camera.ts";
import { isometric, toWorld } from "../../lib/view.ts";
import { RoomScope } from "../../state/scope.ts";
import { placersSlot } from "../placing/placers.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";
import { PIN_HEIGHT_PX, pinScreenBox, pinTip } from "./rules.ts";
import { pinSlot } from "./store.ts";

const { pinTool, placingHint } = await import("./PinTool.tsx");
const { OptionsStrip } = await import("../measure/controls.tsx");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

test("where to place a journal page's pin is an instruction, so its line wraps whole however long the title, and alerts keep clear of it", () => {
  const line = placingHint("The Ash Abbot's crypt");
  assert.match(String(line.content), /the map to place the pin for The Ash Abbot's crypt\.$/);
  const markup = renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(OptionsStrip, { tool: "Pin", line, slots: [] }) }));
  const words = /data-options-words=""[^>]*style="([^"]*)"/.exec(markup)?.[1] ?? "";
  assert.match(words, /overflow-wrap:anywhere/);
  assert.doesNotMatch(words, /nowrap/);
  assert.match(markup, /data-options-reading=""/);
});

const CAM: Camera = { x: 400, y: 120, scale: 40 };

/** A 16 by 16 scene with a 10 ft platform over cells 3 to 8 each way, and a pin on it. */
function shrine(): RoomState {
  const state = room();
  state.scenes.s1 = scene("s1", { bounds: { w: 16, h: 16 } });
  const feet = new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  for (let y = 3; y < 9; y++) for (let x = 3; x < 9; x++) feet[y * CHUNK_CELLS + x] = 10;
  state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: encodeHeights(feet) };
  state.pins.pin = { id: "pin", rev: 0, sceneId: "s1", x: 5.5, y: 5.5, color: "#f7df00", visibility: "all", label: "Old shrine" } as Pin;
  return state;
}

function setUp() {
  const state = shrine();
  const scope = new RoomScope();
  const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(1), camera: CAM, lowPower: false }, new DrawnHeightsMemo());
  scope.get(boardPickSlot).read = () => pick;
  const sent: unknown[] = [];
  const said: string[] = [];
  const ctx = {
    actions: { dispatch: (op: unknown) => (sent.push(op), 1), newId: () => "new" },
    ui: { select: () => {}, notify: (text: string) => void said.push(text) },
    getState: () => ({ view: state, local: { tool: "pin", selectedId: null } }),
    scene: state.scenes.s1!,
    role: "dm",
    camera: () => CAM,
    scope,
  } as unknown as ToolContext;
  const at = (screen: { x: number; y: number }): ToolPointer => ({ world: pressAt(pick, screen), screen, pointerId: 1, pointerType: "mouse", button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, tokenId: null });
  const tip = viewToScreen(CAM, pinTip(state.pins.pin!, viewGround(pick)));
  return { state, pick, ctx, sent, said, at, tip, head: { x: tip.x, y: tip.y - PIN_HEIGHT_PX / 2 } };
}

test("the Pin tool in Isometric: a tap on a pin standing on a 10 ft platform opens it, and its pane stands by it (ISO34-ASTRA-1)", () => {
  const { ctx, sent, at, tip, head, state, pick } = setUp();
  pinTool.pointer!.down!(at(head), ctx);
  pinTool.pointer!.up!(at(head), ctx);
  assert.equal(ctx.scope.get(pinSlot).store.getState().paneId, "pin", "the pin's pane opens, and no new pin is placed");
  assert.deepEqual(sent, []);
  const box = pinScreenBox(state.pins.pin!, CAM, viewGround(pick));
  assert.ok(Math.abs((box.x0 + box.x1) / 2 - tip.x) < 1e-9 && Math.abs(box.y1 - tip.y) < 1e-9, "the pane's box is the marker as drawn");
});

test("the Pin tool in Isometric drags a pin by its tip across the platform's top, under the finger", () => {
  const { ctx, sent, at, tip, head, pick } = setUp();
  pinTool.pointer!.down!(at(head), ctx);
  const to = { x: head.x + 60, y: head.y + 10 };
  pinTool.pointer!.move!(at(to), ctx);
  const drag = ctx.scope.get(pinSlot).store.getState().drag;
  const want = toWorld(pick.view, screenToView(CAM, { x: tip.x + 60, y: tip.y + 10 }), 2);
  assert.ok(drag && drag.id === "pin" && Math.abs(drag.x - want.x) < 0.01 && Math.abs(drag.y - want.y) < 0.01, JSON.stringify([drag, want]));
  pinTool.pointer!.up!(at(to), ctx);
  assert.equal((sent[0] as { t: string; pin: Pin }).t, "pin.put");
  assert.deepEqual({ x: (sent[0] as { pin: Pin }).pin.x, y: (sent[0] as { pin: Pin }).pin.y }, { x: drag!.x, y: drag!.y });
  assert.deepEqual((sent[0] as { only: string[] }).only, ["x", "y"]);
});

test("the drag of a pin deleted under the finger goes to the room, which refuses it, unless the DM is on another scene by then", () => {
  const { ctx, sent, at, head, state } = setUp();
  const pin = state.pins.pin!;
  for (const scene of [ctx.scene, { ...ctx.scene, id: "elsewhere" }]) {
    state.pins = { pin };
    pinTool.pointer!.down!(at(head), ctx);
    pinTool.pointer!.move!(at({ x: head.x + 60, y: head.y + 10 }), ctx);
    state.pins = {};
    pinTool.pointer!.up!(at({ x: head.x + 60, y: head.y + 10 }), { ...ctx, scene });
  }
  assert.deepEqual(sent.map((op) => [(op as { pin: Pin }).pin.id, (op as { only: string[] }).only]), [["pin", ["x", "y"]]]);
});

/** What the marker places for the Pin tool, as the tool puts it in when it comes on. */
function placerOf(ctx: ToolContext) {
  pinTool.activate!(ctx);
  return ctx.scope.get(placersSlot).get("pin")!;
}

test("a pin placed at the marker is the pin a tap at the same point places, plain and for a journal page", () => {
  for (const placing of [null, { pageId: "p1", title: "The old shrine" }]) {
    const point = { x: 12.5, y: 13.5 };
    const tapped = setUp();
    tapped.ctx.scope.get(pinSlot).store.setState({ placing });
    const press = { ...tapped.at({ x: 0, y: 0 }), world: point };
    pinTool.pointer!.down!(press, tapped.ctx);
    pinTool.pointer!.up!(press, tapped.ctx);

    const keyed = setUp();
    keyed.ctx.scope.get(pinSlot).store.setState({ placing });
    const placer = placerOf(keyed.ctx);
    assert.equal(placer.what(keyed.ctx), placing ? "the pin for The old shrine" : "a pin");
    assert.deepEqual(placer.ghosts(point, keyed.ctx), [{ kind: "point", at: point }]);
    if (placing) {
      keyed.state.journal.p1 = { id: "p1", rev: 0, title: "The new shrine", access: "dm", blocks: [] };
      assert.equal(placer.what(keyed.ctx), "the pin for The new shrine", "by the page's title now");
    }
    assert.deepEqual(keyed.sent, [], "a ghost sends nothing");
    assert.deepEqual(placer.commit(point, keyed.ctx), { placed: "new" });
    assert.equal(keyed.sent.length, 1);
    assert.deepEqual(keyed.sent, tapped.sent);
    const { paneId, placing: left } = keyed.ctx.scope.get(pinSlot).store.getState();
    assert.deepEqual([paneId, left], ["new", null], "its pane opens, and the page waits no more");
  }
});

test("at the pin limit the marker places nothing, and the limit's own error is all that is said", () => {
  const { ctx, state, sent, said } = setUp();
  for (let i = 0; i < LIMITS.pinsPerScene; i++) state.pins[`p${i}`] = { ...state.pins.pin!, id: `p${i}` };
  ctx.scope.get(pinSlot).store.setState({ placing: { pageId: "p1", title: "The old shrine" } });
  assert.deepEqual(placerOf(ctx).commit({ x: 2.5, y: 2.5 }, ctx), { placed: null, why: null });
  assert.deepEqual(sent, []);
  assert.equal(said.length, 1);
  assert.notEqual(ctx.scope.get(pinSlot).store.getState().placing, null, "the page still waits for its pin");
});

test("a pin the room refused is not placed, and opens no pane", () => {
  const { ctx } = setUp();
  (ctx.actions as { dispatch: unknown }).dispatch = () => null;
  assert.deepEqual(placerOf(ctx).commit({ x: 2.5, y: 2.5 }, ctx), { placed: null, why: null });
  assert.equal(ctx.scope.get(pinSlot).store.getState().paneId, null);
});
