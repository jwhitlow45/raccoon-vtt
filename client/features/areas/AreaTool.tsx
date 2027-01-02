import type { AreaTemplate } from "#shared/model.ts";
import type { AreaContext, AreaToken } from "#shared/rules/aoe.ts";
import { footprintRect } from "#shared/rules/footprint.ts";
import { TAP_SLOP_PX } from "../../lib/gestures.ts";
import { boardPickOf, drawnAt, pressGap, pressView } from "../../canvas/boardPick.ts";
import { toWorld } from "../../lib/view.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import type { RoomActions } from "../../state/types.ts";
import type { ToolContext, ToolDef, ToolPointer } from "../tools.ts";
import { AreaOptions } from "./AreaOptions.tsx";
import { areaCreatures, castFrom, draftCaster, idleTapPicks, pickedPress, savedChoice, seeSelection, tappedToken, withoutDeparted } from "./caster.ts";
import { areaContext } from "./coverage.ts";
import {
  areaContains,
  draftTemplate,
  handlePoint,
  isDirectional,
  liveOrigin,
  movePatch,
  freePointHeight,
  pointHeight,
  rotatePatch,
  snapCubeCenter,
  snapFootprintCenter,
  snapPoint,
  snapYaw,
  templatePivot,
  usesFrom,
  yawToward,
  type AreaDraft,
  type Point3,
} from "./placement.ts";
import {
  areaSlot,
  canEdit,
  castsYours,
  GRAB_PX,
  HANDLE_GAP_PX,
  markMoving,
  markRested,
  noteCaster,
  resetAreaTool,
  resolvedChoice,
  select,
  setChoice,
  setDraft,
  startDraft,
  updateTemplate,
  type AreaEnv,
  type AreaToolState,
} from "./store.ts";
import { areaCycle } from "../toolChoices.ts";
import { TOOL_ORDER } from "../toolbarOrder.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { labelsOf } from "../../state/labels.ts";

/**
 * The area of effect tool (design section 9.3, features section 9).
 *
 * With nothing in progress, a tap on a token casts the last shape used from
 * it, even inside a placed area (caster.ts), a tap on the map places it
 * there, and a tap on a placed area's open ground picks it for editing. A
 * player's new area starts from their saved choice, the From control's
 * (docs/design/design-v1-area-from-character.md). While a draft is out:
 *
 * - A token tapped becomes what a cone, line, cube or emanation starts from
 *   (for Ice Knife, its target). A sphere or cylinder goes on the token.
 *   While the area is cast from one of the player's own creatures, a tap
 *   on another creature aims the area at it instead (caster.ts tokenTap).
 * - A drag aims a cone, line or cube from its caster's center, snapped to
 *   15 or 45 degrees or free. With no caster, the first press sets the
 *   origin and the drag aims from it, and a later press near the origin
 *   moves it. Aiming works from anywhere on the map, so the rotation handle
 *   drawn past the far end is a cue as much as a grip.
 * - A drag moves a sphere, a cylinder, a free emanation or a free cube.
 *
 * A picked placed area moves by dragging inside it, in whole cells, and a
 * cone, line or cube turns from its handle or a drag anywhere else
 * (caster.ts pickedPress). One cast from a creature turns around it from
 * inside too, so it never leaves its caster. Both go out as one
 * `template.update` on lift.
 */

type Gesture =
  | { kind: "none" }
  | { kind: "aim"; pivot: { x: number; y: number } }
  | { kind: "point" }
  | { kind: "center" }
  | { kind: "moveTemplate"; template: AreaTemplate; start: { x: number; y: number } }
  | { kind: "turnTemplate"; template: AreaTemplate; pivot: { x: number; y: number }; letGo?: boolean };

/** What a press may change before its lift, as it stood then, which a cancel puts back. */
type Before = Pick<AreaToolState, "draft" | "selectedId" | "pickCaster" | "saved"> & { choiceAt: number };

/** One Room page's gesture in progress, and a pick from the Areas panel waiting for the tool to open. */
const gestureSlot = scopeSlot(() => ({
  gesture: null as (Gesture & { screen: { x: number; y: number }; moved: boolean; before: Before; drafted: boolean }) | null,
  /** A template the Areas panel asked to open the tool on. */
  pendingPick: null as string | null,
  /** A trap's area its pane asked to aim, applied once the tool's activation has cleared the last draft. */
  pendingTrap: null as { trapId: string; draft: AreaDraft } | null,
}));

function envOf(ctx: ToolContext): AreaEnv | null {
  const s = ctx.getState();
  if (!s.floorView || !s.you) return null;
  return { actions: ctx.actions, view: s.floorView, labels: labelsOf(s), scene: ctx.scene, role: ctx.role, youId: s.you.memberId, area: ctx.scope.get(areaSlot) };
}

function sceneToken(env: AreaEnv, id: string | null): AreaToken | undefined {
  if (!id) return undefined;
  const t = env.view.tokens[id];
  return t && t.sceneId === env.scene.id ? t : undefined;
}

function centerOf(env: AreaEnv, t: AreaToken): { x: number; y: number } {
  const r = footprintRect(sceneGrid(env.scene), t);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** The topmost placed template on this scene under a point. */
export function templateAt(env: AreaEnv, actx: AreaContext, p: { x: number; y: number }): AreaTemplate | null {
  const list = Object.values(env.view.templates).filter((t) => t && t.sceneId === env.scene.id);
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i]!;
    if (areaContains(t, actx, p)) return t;
  }
  return null;
}

/**
 * Where a press aims an area, or turns one: on the ground plane at the
 * drawn ground under the area's origin, where its preview draws
 * (AreaPreviewLayer.tsx), not where the press's ray meets other ground, so
 * a cone points at the finger as drawn (design 6.4). The press's own point
 * in Top-down.
 */
function aimPoint(ctx: ToolContext, p: ToolPointer, origin: { x: number; y: number }): { x: number; y: number } {
  const pick = boardPickOf(ctx);
  if (pick.view.kind === "topDown") return p.world;
  return toWorld(pick.view, pressView(pick, p.screen), drawnAt(pick, origin));
}

/** A draft's origin as its preview draws it, or the pivot it turns on when it has none yet. */
function draftOrigin(env: AreaEnv, d: AreaDraft, pivot: { x: number; y: number }): { x: number; y: number } {
  const t = draftTemplate(sceneGrid(env.scene), d, env.view.tokens, env.view.meta.settings.feetPerCell);
  return t ? liveOrigin(t, areaContext(env.view, env.scene)) : pivot;
}

function aimed(env: AreaEnv, d: AreaDraft, pivot: { x: number; y: number }, to: { x: number; y: number }): AreaDraft {
  const yaw = yawToward(pivot, to);
  return yaw === null ? d : { ...d, yaw: snapYaw(sceneGrid(env.scene), yaw, env.area.store.getState().snap) };
}

/** Where an area goes on open map, at the height placement.ts freePointHeight gives it. */
function freePoint(env: AreaEnv, d: AreaDraft, world: { x: number; y: number }, token: AreaToken | undefined): Point3 {
  if (token) return { ...centerOf(env, token), z: pointHeight(token) };
  const grid = sceneGrid(env.scene);
  const at = d.shape === "emanation" && d.footprint ? snapFootprintCenter(grid, world, d.footprint) : snapPoint(grid, world);
  return { ...at, z: freePointHeight(env.view.buildChunks, env.scene.id, at, d.point) };
}

function onDown(p: ToolPointer, ctx: ToolContext): void {
  const env = envOf(ctx);
  const local = ctx.scope.get(gestureSlot);
  local.gesture = null;
  if (!env) return;
  const areaStore = env.area.store;
  // A creature the draft names that left the scene or was deleted goes from it first (3.3), and nothing stands in for it.
  const held = areaStore.getState().draft;
  if (held) {
    const live = withoutDeparted(held, (id) => sceneToken(env, id) !== undefined);
    if (live !== held) setDraft(env, live);
  }
  const st = areaStore.getState();
  const token = sceneToken(env, p.tokenId);
  const scale = ctx.camera().scale;
  const fpc = env.view.meta.settings.feetPerCell;
  // On screen, through the view on show (canvas/boardPick.ts pressGap), so a handle on a raised top is reached where it draws.
  const gap = pressGap(boardPickOf(ctx), p);
  const near = (a: { x: number; y: number }, z?: number) => gap(a, z) <= GRAB_PX;
  const aimAt = (d: AreaDraft, pivot: { x: number; y: number }) => aimPoint(ctx, p, draftOrigin(env, d, pivot));
  const before: Before = { draft: st.draft, selectedId: st.selectedId, pickCaster: st.pickCaster, saved: st.saved, choiceAt: env.area.choiceAt };
  const begin = (g: Gesture) => {
    local.gesture = { ...g, screen: p.screen, moved: false, before, drafted: areaStore.getState().draft !== null };
  };

  if (st.pickCaster) {
    areaStore.setState({ pickCaster: false });
    if (token && st.draft) {
      // As the From control turning on with this token: a cube placed at a point stays there.
      setDraft(env, castFrom(sceneGrid(env.scene), st.draft, token.id, env.view.tokens, fpc));
      noteCaster(env, token.id);
    }
    return begin({ kind: "none" });
  }

  const actx = areaContext(env.view, env.scene);

  if (!st.draft && st.selectedId) {
    const t = env.view.templates[st.selectedId];
    if (t && canEdit(env, t)) {
      const directional = isDirectional(t.shape);
      const pivot = templatePivot(actx.grid, t, env.view.tokens, fpc);
      const other = templateAt(env, actx, p.world);
      const press = pickedPress({
        directional,
        onCaster: pivot.onCaster,
        // The handle draws with the whole preview, on the plane at the origin's drawn ground.
        handle: directional && near(handlePoint(t, actx, HANDLE_GAP_PX / scale), drawnAt(boardPickOf(ctx), liveOrigin(t, actx))),
        casterToken: !!token && token.id === t.casterId,
        inside: areaContains(t, actx, p.world),
        nearOrigin: near(liveOrigin(t, actx)),
        attached: !!t.attachedTo,
        otherArea: !!other && other.id !== t.id,
      });
      if (press === "turn" || press === "turnOrLetGo") {
        return begin({ kind: "turnTemplate", template: t, pivot: pivot.point, letGo: press === "turnOrLetGo" });
      }
      if (press === "move") return begin({ kind: "moveTemplate", template: t, start: p.world });
    }
  }

  let d = st.draft;
  if (!d) {
    const hit = idleTapPicks({ token: !!token, template: true }) === "template" ? templateAt(env, actx, p.world) : null;
    if (hit) {
      select(env.area, hit.id);
      return begin({ kind: "none" });
    }
    if (st.selectedId) {
      // A tap away from the picked area lets it go. The next tap starts a new one.
      select(env.area, null);
      return begin({ kind: "none" });
    }
    d = startDraft(env, resolvedChoice(env));
    if (d.casterId && usesFrom(d.shape)) d = { ...d, fromId: d.casterId };
  }

  if (token) {
    const tapped = tappedToken({
      draft: d,
      token,
      yours: castsYours(env, d),
      tokens: env.view.tokens,
      snap: st.snap,
      grid: sceneGrid(env.scene),
      chunks: env.view.buildChunks,
      sceneId: env.scene.id,
      feetPerCell: fpc,
    });
    setDraft(env, tapped.draft);
    const caster = draftCaster(tapped.draft);
    if (caster !== draftCaster(d)) noteCaster(env, caster);
    return begin(tapped.gesture);
  }

  const from = d.fromId ? sceneToken(env, d.fromId) : undefined;
  switch (d.shape) {
    case "sphere":
    case "cylinder":
      setDraft(env, { ...d, point: freePoint(env, d, p.world, undefined) });
      return begin({ kind: "point" });
    case "emanation":
      if (from || d.targetsOther) {
        setDraft(env, d);
        return begin({ kind: "none" });
      }
      setDraft(env, { ...d, point: freePoint(env, d, p.world, undefined) });
      return begin({ kind: "point" });
    case "cone":
    case "line":
    case "cube": {
      if (from) {
        const pivot = centerOf(env, from);
        setDraft(env, aimed(env, d, pivot, aimAt(d, pivot)));
        return begin({ kind: "aim", pivot });
      }
      if (d.shape === "cube") {
        // A free cube's point is its center, so a press inside the square grabs it.
        const half = d.size / fpc / 2;
        const inside = d.point && Math.abs(p.world.x - d.point.x) <= half && Math.abs(p.world.y - d.point.y) <= half;
        if (!d.point || inside || near(d.point)) {
          const center = snapCubeCenter(actx.grid, p.world, d.size, fpc);
          setDraft(env, { ...d, point: { ...center, z: freePointHeight(env.view.buildChunks, env.scene.id, center, d.point) } });
          return begin({ kind: "center" });
        }
        setDraft(env, aimed(env, d, d.point, aimAt(d, d.point)));
        return begin({ kind: "aim", pivot: { x: d.point.x, y: d.point.y } });
      }
      if (!d.point) {
        const point = freePoint(env, d, p.world, undefined);
        setDraft(env, { ...d, point });
        return begin({ kind: "aim", pivot: point });
      }
      if (near(d.point)) {
        setDraft(env, d);
        return begin({ kind: "point" });
      }
      setDraft(env, aimed(env, d, d.point, aimAt(d, d.point)));
      return begin({ kind: "aim", pivot: { x: d.point.x, y: d.point.y } });
    }
  }
}

function onMove(p: ToolPointer, ctx: ToolContext): void {
  const g = ctx.scope.get(gestureSlot).gesture;
  if (!g || g.kind === "none") return;
  const env = envOf(ctx);
  if (!env) return;
  if (!g.moved) {
    if (Math.hypot(p.screen.x - g.screen.x, p.screen.y - g.screen.y) < TAP_SLOP_PX) return;
    g.moved = true;
  }
  markMoving(env.area);
  const areaStore = env.area.store;
  const st = areaStore.getState();
  const fpc = env.view.meta.settings.feetPerCell;
  if (g.kind === "moveTemplate") {
    areaStore.setState({ live: movePatch(sceneGrid(env.scene), g.template, p.world.x - g.start.x, p.world.y - g.start.y) });
    return;
  }
  if (g.kind === "turnTemplate") {
    const yaw = yawToward(g.pivot, aimPoint(ctx, p, liveOrigin(g.template, areaContext(env.view, env.scene))));
    const grid = sceneGrid(env.scene);
    if (yaw !== null) areaStore.setState({ live: rotatePatch(grid, g.template, snapYaw(grid, yaw, st.snap), env.view.tokens, fpc) });
    return;
  }
  const d = st.draft;
  if (!d) return;
  if (g.kind === "aim") setDraft(env, aimed(env, d, g.pivot, aimPoint(ctx, p, draftOrigin(env, d, g.pivot))));
  else if (g.kind === "center") {
    const center = snapCubeCenter(sceneGrid(env.scene), p.world, d.size, fpc);
    setDraft(env, { ...d, point: { ...center, z: freePointHeight(env.view.buildChunks, env.scene.id, center, d.point) } });
  }
  else setDraft(env, { ...d, point: freePoint(env, d, p.world, undefined) });
}

function onUp(_p: ToolPointer, ctx: ToolContext): void {
  const local = ctx.scope.get(gestureSlot);
  const area = ctx.scope.get(areaSlot);
  const g = local.gesture;
  local.gesture = null;
  markRested(area);
  if (!g) return;
  const env = envOf(ctx);
  const { live } = area.store.getState();
  if (env && live && (g.kind === "moveTemplate" || g.kind === "turnTemplate")) updateTemplate(env, g.template.id, live);
  area.store.setState({ live: null });
  // Letting go waits for the lift, so a drag from the same press turns the area instead.
  if (g.kind === "turnTemplate" && g.letGo && !g.moved) select(area, null);
}

/** Escape, or a second finger: the draft writes each move, so it goes back to how the press found it, on the others' screens too where it is shared. One that was placed or given up by a key meanwhile is over, and what the key did stands. */
function onCancel(ctx: ToolContext): void {
  const area = ctx.scope.get(areaSlot);
  const local = ctx.scope.get(gestureSlot);
  const g = local.gesture;
  local.gesture = null;
  markRested(area);
  area.store.setState({ live: null });
  const env = g && envOf(ctx);
  if (!env || (g.drafted && area.store.getState().draft === null)) return;
  const { draft, choiceAt, ...rest } = g.before;
  if (area.store.getState().draft !== draft) setDraft(env, draft);
  area.store.setState(rest);
  area.choiceAt = choiceAt;
}

export const areaTool: ToolDef = {
  id: "area",
  label: "Area",
  icon: { path: "M3 21 19.9 14.8A18 18 0 0 0 9.2 4.1z" },
  roles: ["dm", "player"],
  order: TOOL_ORDER.area,
  cursor: "crosshair",
  pointer: { down: onDown, move: onMove, up: onUp, cancel: onCancel },
  activate(ctx) {
    const s = ctx.getState();
    const area = ctx.scope.get(areaSlot);
    const local = ctx.scope.get(gestureSlot);
    if (s.floorView && s.you) {
      // A player's creature selected since the choice last changed becomes the choice (3.3 step 1). An old selection never undoes it.
      area.selection = seeSelection(area.selection, s.local.selectedIds);
      const saved = area.store.getState().saved;
      const next = savedChoice({
        creatures: areaCreatures({ labels: labelsOf(s), view: s.floorView, sceneId: ctx.scene.id, you: s.you }),
        tokens: s.floorView.tokens,
        sceneId: ctx.scene.id,
        choice: saved,
        selected: { id: s.local.selectedId, fresh: area.selection.count > area.choiceAt },
        role: ctx.role,
      }).choice;
      if (next !== saved) setChoice({ area, role: ctx.role }, next);
    }
    resetAreaTool(area, null);
    if (area.pendingDraft) area.store.setState({ draft: area.pendingDraft, shape: area.pendingDraft.shape });
    area.pendingDraft = null;
    if (local.pendingPick) select(area, local.pendingPick);
    local.pendingPick = null;
    if (local.pendingTrap) area.store.setState({ draft: local.pendingTrap.draft, forTrap: local.pendingTrap.trapId, shape: local.pendingTrap.draft.shape });
    local.pendingTrap = null;
  },
  deactivate(ctx) {
    const local = ctx.scope.get(gestureSlot);
    local.gesture = null;
    local.pendingPick = null;
    local.pendingTrap = null;
    const area = ctx.scope.get(areaSlot);
    area.pendingDraft = null;
    resetAreaTool(area, ctx.actions);
  },
  Options: AreaOptions,
  cycle: areaCycle,
};

/**
 * For the Areas panel: pick a placed template. When the tool is not active
 * yet, its activation would clear the pick, so it is applied after that.
 */
export function pickTemplate(scope: RoomScope, id: string, actions: RoomActions): void {
  const areaStore = scope.get(areaSlot).store;
  const { draft, shared } = areaStore.getState();
  if (draft && shared) actions.sendEph({ k: "aoeEnd", id: draft.id });
  areaStore.setState({ draft: null, shared: false, selectedId: id, live: null, query: "", pickCaster: false });
  scope.get(gestureSlot).pendingPick = id;
}

/**
 * For a trap's pane (docs/design/design-v1-traps.md 4.1): aim the area a trap hits
 * with the area tool's shapes and handles. The draft starts as the trap's
 * own area, and the tool's Save puts it back into the trap. The tool is
 * borrowed, so it opens for the trap's draft alone while Areas hides on
 * this device, until Save or Cancel goes back to the trap, which ends the
 * borrow (docs/design/design-v1-features.md 8, D-261127-303).
 */
export function aimTrapArea(scope: RoomScope, ui: { setTool(id: string, opts?: { borrow?: true }): void }, trapId: string, draft: AreaDraft): void {
  scope.get(gestureSlot).pendingTrap = { trapId, draft };
  ui.setTool("area", { borrow: true });
}
