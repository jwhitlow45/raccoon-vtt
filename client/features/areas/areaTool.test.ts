import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { SQUARES } from "#shared/rules/grid.ts";
import { CHUNK_CELLS, type RoomState } from "#shared/model.ts";
import { encodeHeights } from "#shared/rules/heights.ts";
import { room, scene, template, token } from "#shared/testutil.ts";
import { boardPickFor, boardPickSlot, drawnAt, DrawnHeightsMemo, pressAt } from "../../canvas/boardPick.ts";
import { screenToView, viewToScreen, type Camera } from "../../lib/camera.ts";
import { isometric, toView, toWorld, type Turn } from "../../lib/view.ts";
import { RoomScope } from "../../state/scope.ts";
import { labelsOf } from "../../state/labels.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";
import { areaContext } from "./coverage.ts";
import { draftTemplate, handlePoint, newDraft, yawToward } from "./placement.ts";
import { areaSlot, cancelDraft, HANDLE_GAP_PX, openAreaWith, placeDraft, setShared, type AreaEnv } from "./store.ts";

const { aimTrapArea, areaTool } = await import("./AreaTool.tsx");
const { endTrapAim } = await import("./AreaOptions.tsx");
const { trapSlot } = await import("../traps/store.ts");
const { resetAllFeatures, setModuleShown } = await import("../modules/store.ts");

const CAM: Camera = { x: 400, y: 300, scale: 40 };
/** The platform's top in cells: 20 ft at 5 ft a cell. */
const TOP = 4;
const ORIGIN = { x: 6, y: 5.5, z: 20 };

/** A 16 by 16 scene with a 20 ft platform over cells 3 to 8 each way, and a 30 ft cone from its top whose far end and handle lie past its edge. */
function ledge(): RoomState {
  const state = room();
  state.scenes.s1 = scene("s1", { bounds: { w: 16, h: 16 } });
  const feet = new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0);
  for (let y = 3; y < 9; y++) for (let x = 3; x < 9; x++) feet[y * CHUNK_CELLS + x] = 20;
  state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: encodeHeights(feet) };
  state.templates.a1 = template("a1", { shape: "cone", size: 30, origin: ORIGIN, yaw: 0 });
  return state;
}

function setUp(turn: Turn) {
  const state = ledge();
  const scope = new RoomScope();
  const pick = boardPickFor({ room: state, scene: state.scenes.s1!, role: "dm", fog: false, view: isometric(turn), camera: CAM, lowPower: false }, new DrawnHeightsMemo());
  scope.get(boardPickSlot).read = () => pick;
  const area = scope.get(areaSlot);
  area.store.setState({ snap: "free" });
  const sent: unknown[] = [];
  const ctx = {
    actions: { dispatch: (op: unknown) => (sent.push(op), 1), newId: () => "new", sendEph: () => {} },
    ui: { select: () => {} },
    getState: () => ({ view: state, floorView: state, you: { memberId: "dm1" }, local: { tool: "area", selectedId: null, selectedIds: [] } }),
    scene: state.scenes.s1!,
    role: "dm",
    camera: () => CAM,
    scope,
  } as unknown as ToolContext;
  const at = (screen: { x: number; y: number }): ToolPointer => ({ world: pressAt(pick, screen), screen, pointerId: 1, pointerType: "mouse", button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, tokenId: null });
  /** A point on the plane at the platform's top, as the preview draws there. */
  const drawn = (w: { x: number; y: number }) => viewToScreen(CAM, toView(pick.view, w, TOP));
  /** Where the finger at a screen point is on that plane. */
  const onTop = (screen: { x: number; y: number }) => toWorld(pick.view, screenToView(CAM, screen), TOP);
  return { state, area, ctx, sent, at, drawn, onTop, pick };
}

const TURNS: Turn[] = [0, 1, 2, 3];

for (const turn of TURNS) {
  test(`a placed cone on a 20 ft platform turns from its handle drawn past the edge, toward the finger on the cone's plane (ISO34-ASTRA-5, OPUS-4), turn ${turn}`, () => {
    const { state, area, ctx, sent, at, drawn, onTop } = setUp(turn);
    area.store.setState({ selectedId: "a1" });
    const handle = drawn(handlePoint(state.templates.a1!, areaContext(state, state.scenes.s1!), HANDLE_GAP_PX / CAM.scale));
    // A tap on the handle as drawn is a turn, so lifting keeps the area picked.
    areaTool.pointer!.down!(at(handle), ctx);
    areaTool.pointer!.up!(at(handle), ctx);
    assert.equal(area.store.getState().selectedId, "a1", "the press reached the handle where it draws");
    areaTool.pointer!.down!(at(handle), ctx);
    const to = { x: handle.x + 30, y: handle.y + 70 };
    areaTool.pointer!.move!(at(to), ctx);
    const live = area.store.getState().live;
    const want = yawToward(ORIGIN, onTop(to))!;
    assert.ok(live && live.yaw !== undefined && Math.abs(live.yaw - Math.round(want * 10) / 10) < 1e-9, JSON.stringify([live, want]));
    assert.deepEqual(live.origin ?? ORIGIN, ORIGIN, "turning leaves the origin where it was");
    areaTool.pointer!.up!(at(to), ctx);
    assert.equal((sent[0] as { t: string }).t, "template.update");
  });

  test(`a cone's draft with its point on a 20 ft platform aims at the finger on the plane where it draws, turn ${turn}`, () => {
    const { area, ctx, at, drawn, onTop } = setUp(turn);
    area.store.setState({ draft: { ...newDraft("d1", "cone", "#ff8800"), size: 30, point: { ...ORIGIN } } });
    // Over open ground off the platform, where the press's ray meets ground 4 cells lower.
    const press = drawn({ x: 11, y: 9 });
    areaTool.pointer!.down!(at(press), ctx);
    const want = yawToward(ORIGIN, onTop(press))!;
    assert.ok(Math.abs(area.store.getState().draft!.yaw - Math.round(want * 10) / 10) < 1e-9, JSON.stringify([area.store.getState().draft!.yaw, want]));
    const to = { x: press.x - 50, y: press.y + 40 };
    areaTool.pointer!.move!(at(to), ctx);
    const turned = yawToward(ORIGIN, onTop(to))!;
    assert.ok(Math.abs(area.store.getState().draft!.yaw - Math.round(turned * 10) / 10) < 1e-9, JSON.stringify([area.store.getState().draft!.yaw, turned]));
  });

  test(`a cone cast from a Huge creature on the platform's edge aims on the plane at its origin, which draws on the ground below, turn ${turn}`, () => {
    const { state, area, ctx, at, pick } = setUp(turn);
    state.tokens.ogre = token("ogre", { size: "huge", x: 7, y: 4 });
    const d = { ...newDraft("d1", "cone", "#ff8800"), size: 30, casterId: "ogre", fromId: "ogre" };
    area.store.setState({ draft: d });
    const origin = draftTemplate(SQUARES, d, state.tokens, 5)!.origin;
    assert.equal(drawnAt(pick, origin), 0, "the cone starts on the east edge, off the platform");
    assert.equal(drawnAt(pick, { x: 8.5, y: 5.5 }), TOP, "while the creature's center, the aim's pivot, is on it");
    const press = viewToScreen(CAM, toView(pick.view, { x: 13, y: 7.5 }, 0));
    areaTool.pointer!.down!(at(press), ctx);
    const want = yawToward({ x: 8.5, y: 5.5 }, toWorld(pick.view, screenToView(CAM, press), 0))!;
    assert.ok(Math.abs(area.store.getState().draft!.yaw - Math.round(want * 10) / 10) < 1e-9, JSON.stringify([area.store.getState().draft!.yaw, want]));
  });
}

test("the tool opened with a spell's area keeps it, from any tool, and the next opening by hand starts with none (LP122A-A-1)", () => {
  const { state, area, ctx } = setUp(0);
  const env: AreaEnv = { actions: ctx.actions, view: state, labels: labelsOf({ view: state, you: null }), scene: state.scenes.s1!, role: "player", youId: "p1", area };
  const fireball = { ...newDraft("d1", "sphere", "#ff0000"), size: 20, spell: "Fireball", fromId: "thorn" };
  let active = false;
  const ui = {
    setTool: () => {
      if (!active) areaTool.activate!(ctx);
      active = true;
    },
  };
  openAreaWith(env, ui, fireball);
  assert.deepEqual(area.store.getState().draft, fireball, "from another tool, whose change clears the last draft");
  assert.equal(area.store.getState().shape, "sphere");
  const ice = { ...fireball, id: "d2", spell: "Ice Storm" };
  openAreaWith(env, ui, ice);
  assert.deepEqual(area.store.getState().draft, ice, "with the tool already active");
  areaTool.deactivate!(ctx);
  areaTool.activate!(ctx);
  assert.equal(area.store.getState().draft, null);
});

test("a trap's Place the area borrows the Area tool, so it opens for the trap's draft while Areas hides (docs/design/design-v1-features.md 8, D-261127-303)", () => {
  const asked: { id: string; opts?: { borrow?: true } }[] = [];
  const draft = newDraft("a1", "sphere", "#ff0000");
  aimTrapArea(new RoomScope(), { setTool: (id, opts) => void asked.push({ id, ...(opts ? { opts } : {}) }) }, "t1", draft);
  assert.deepEqual(asked, [{ id: "area", opts: { borrow: true } }]);
});

test("the trap's aim ends its borrow on Save or Cancel: back to the Trap tool and its pane, or to Select where Traps hid meanwhile (D-261127-659)", () => {
  try {
    const asked: string[] = [];
    const ui = { setTool: (id: string) => void asked.push(id) };
    const shown = new RoomScope();
    endTrapAim(shown, ui, "t1", "dm");
    assert.deepEqual(asked, ["trap"]);
    assert.equal(shown.get(trapSlot).store.getState().paneId, "t1", "the trap's pane opens again");
    setModuleShown("traps", "dm", false);
    const hidden = new RoomScope();
    endTrapAim(hidden, ui, "t1", "dm");
    assert.deepEqual(asked, ["trap", "select"], "Select, which the store never refuses, so the borrowed Area tool ends");
    assert.equal(hidden.get(trapSlot).store.getState().paneId ?? null, null, "no pane of a hidden part");
  } finally {
    resetAllFeatures();
  }
});

/** A player's open map in Top-down, 40 px a cell, with Thorn theirs at 3, 3 and a goblin at 9, 3. */
function flat() {
  const state = room({ tokens: { thorn: token("thorn", { kind: "pc", x: 3, y: 3, ownerIds: ["p1"] }), goblin: token("goblin", { x: 9, y: 3 }) } });
  const scope = new RoomScope();
  const area = scope.get(areaSlot);
  const shown: unknown[] = [];
  const ops: unknown[] = [];
  let ids = 0;
  const ctx = {
    actions: { dispatch: (op: unknown) => (ops.push(op), 1), newId: () => `new${++ids}`, sendEph: (e: unknown) => void shown.push(e) },
    ui: { select: () => {} },
    getState: () => ({ view: state, floorView: state, you: { memberId: "p1", role: "player" }, local: { tool: "area", selectedId: null, selectedIds: [] } }),
    scene: state.scenes.s1!,
    role: "player",
    camera: () => ({ x: 0, y: 0, scale: 40 }),
    scope,
  } as unknown as ToolContext;
  const at = (x: number, y: number, tokenId: string | null = null): ToolPointer => ({ world: { x, y }, screen: { x: x * 40, y: y * 40 }, pointerId: 1, pointerType: "mouse", button: 0, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, tokenId });
  const { down, move, up, cancel } = areaTool.pointer!;
  return {
    area,
    shown,
    ops,
    tap: (...p: Parameters<typeof at>) => (down!(at(...p), ctx), up!(at(...p), ctx)),
    drag: (from: Parameters<typeof at>, to: Parameters<typeof at>) => (down!(at(...from), ctx), move!(at(...to), ctx)),
    cancel: () => cancel!(ctx),
    env: (): AreaEnv => ({ actions: ctx.actions, view: state, labels: labelsOf({ view: state, you: null }), scene: ctx.scene, role: "player", youId: "p1", area }),
  };
}

test("a drag cancelled by escape or a second finger puts a player's draft back as the press found it, in its preview on the others' screens too", () => {
  for (const [shape, from, to, tokenId] of [
    ["sphere", [4, 4], [8, 8], null],
    ["cylinder", [4, 4], [8, 8], null],
    // Aimed anew from open map, moved by its point, and turned toward a creature that was tapped.
    ["cone", [6, 9], [1, 6], null],
    ["cone", [4, 4], [8, 8], null],
    ["line", [6, 9], [1, 6], null],
    ["cube", [4, 4], [8, 8], null],
    ["sphere", [9.5, 3.5], [1, 1], "goblin"],
  ] as const) {
    const t = flat();
    t.area.store.setState({ shape, saved: "none" });
    t.tap(4, 4);
    setShared(t.env(), true);
    const before = t.area.store.getState();
    const frame = t.shown.at(-1);
    const what = `${shape} from ${from.join()}`;
    assert.ok(before.draft && frame, what);
    t.drag([...from, tokenId], [...to]);
    assert.notDeepEqual([t.area.store.getState().draft, t.shown.at(-1)], [before.draft, frame], `${what}: the drag moves it, or this case tests nothing`);
    t.cancel();
    const { draft, shared, saved, selectedId, pickCaster, live } = t.area.store.getState();
    assert.deepEqual({ draft, shared, saved, selectedId, pickCaster, live }, { draft: before.draft, shared: true, saved: before.saved, selectedId: null, pickCaster: false, live: null }, what);
    assert.deepEqual(t.shown.at(-1), frame, `${what}: the others see it back`);
    placeDraft(t.env());
    const placed = t.ops.at(-1) as { t: string; template: { origin: object } };
    assert.equal(placed.t, "template.create");
    assert.deepEqual(placed.template.origin, draftTemplate(SQUARES, before.draft, t.env().view.tokens, 5)!.origin, `${what}: placed where it stood`);
  }
});

test("an area placed or given up by a key while the press is held stays so, whatever ends the press, one the press itself began too", () => {
  for (const begun of [true, false]) {
    for (const key of [placeDraft, cancelDraft]) {
      const t = flat();
      t.area.store.setState({ shape: "sphere" });
      if (begun) t.tap(4, 4);
      t.drag([4, 4], [8, 8]);
      key(t.env());
      const after = t.area.store.getState();
      assert.deepEqual([after.draft, after.selectedId !== null], [null, key === placeDraft]);
      // Escape, then a second finger: the tool is told the same.
      for (let i = 0; i < 2; i++) t.cancel();
      assert.deepEqual(t.area.store.getState(), { ...after, moving: false }, `${key.name}, ${begun ? "a draft before the press" : "none"}`);
      assert.equal(t.ops.length, key === placeDraft ? 1 : 0);
    }
  }
});

test("a drag that started a player's area, chose its caster or let go of a placed one leaves all as it was once it is cancelled", () => {
  const t = flat();
  const saved = "none" as const;
  t.area.store.setState({ shape: "cone", saved });
  const before = t.area.store.getState();
  t.drag([3.5, 3.5, "thorn"], [8, 8]);
  assert.ok(t.area.store.getState().draft);
  assert.notEqual(t.area.store.getState().saved, saved, "a tap on Thorn is a choice of the next area's caster, or this case tests nothing");
  t.cancel();
  assert.deepEqual(t.area.store.getState(), before);
  t.area.store.setState({ selectedId: "a9" });
  t.drag([6, 9], [8, 8]);
  t.cancel();
  assert.equal(t.area.store.getState().selectedId, "a9");
});
