import { useMemo, useRef, type ReactNode } from "react";
import { useStore } from "zustand";
import { useDelayed } from "../../components/Loading.tsx";
import { TAP_SLOP_PX } from "../../lib/gestures.ts";
import { boardPickOf, pressGap } from "../../canvas/boardPick.ts";
import { handFocusTo } from "../../lib/handFocus.ts";
import { theme } from "../../lib/theme.ts";
import { groundSource, seenGround } from "../builder/heights/ground.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { sceneGrid, SQUARES } from "#shared/rules/grid.ts";
import { CARRIED_WALKS, rulerStairsName, rulerStairsWords, SHARE_BEFORE_STAIRS } from "../floors/linkWords.ts";
import { useHeldFloors } from "../floors/useFloors.ts";
import { actorOfToken, priorOut, shareLocked, stairsPlan, stillCarried, type Carry, type Stairs } from "./carry.ts";
import type { ToolContext, ToolDef, ToolPointer } from "../tools.ts";
import type { TermId } from "../help/terms.ts";
import { WhatTheseDoChip } from "../help/WhatTheseDo.tsx";
import { OptionsStrip, StripWait } from "./controls.tsx";
import { KeptRulersChip, useKeptRulers } from "./KeptRulers.tsx";
import { CLEAR_GIVES, OptAct, OptChoose, OptRemove, OptTurnOn, SHOWS } from "./optionKinds.tsx";
import {
  allStops,
  beginGesture,
  diagonalLabel,
  dragTo,
  formatFeet,
  keepPlan,
  lift,
  measureStops,
  type GroundReader,
  type RulerState,
  type RulerToken,
} from "./ruler.ts";
import { MEASURES, pickMeasure, publish, refuseKeep, restoreRuler, rulerActivated, rulerDeactivated, rulerSlot, shares, takeStairs, toggleShare } from "./rulerStore.ts";
import { useHeldWalk, useWalkMeasure } from "./useWalkMeasure.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { heldKey, walkShown, walkText, type WalkInput, type WalkMeasure } from "./walkRuler.ts";
import { rulerCycle } from "../toolChoices.ts";
import { TOOL_ORDER } from "../toolbarOrder.ts";

/**
 * The ruler (design sections 7.6 and 9.2, features section 4): drag to
 * measure, tap to add a waypoint, drag from the last stop to carry on.
 *
 * Every change goes out as a `ruler` frame, so other devices see it live
 * and the socket keeps it alive while it stays on the map. Players' rulers
 * are shared by default. The DM's stays on the DM's device (sent with
 * `localOnly`) until the DM taps Share, so measuring to a hidden monster
 * never shows players where it is.
 *
 * A double tap, or Keep, keeps the ruler on the map as a drawing of kind
 * `ruler` (features section 4), shared exactly when the live ruler was. Its
 * owner and the DM remove it from the list under the ruler's options.
 */

function sceneToken(ctx: ToolContext, id: string | null): RulerToken | undefined {
  if (!id) return undefined;
  const t = ctx.getState().floorView?.tokens[id];
  return t && t.sceneId === ctx.scene.id ? t : undefined;
}

/**
 * The ground a free stop stands on, read when the stop is placed: all of it
 * for the DM, and for a player only what their fog shows, 0 elsewhere. The
 * frame carries it, so a player's ruler never tells anyone what lies under
 * their fog, and receivers never need the measurer's fog to read it.
 */
function groundOf(ctx: ToolContext): GroundReader {
  const view = ctx.getState().floorView;
  if (!view) return () => 0;
  const src = groundSource(view, ctx.scene, ctx.role);
  return (cell) => seenGround(src, cell) ?? 0;
}

function onDown(p: ToolPointer, ctx: ToolContext): void {
  const tool = ctx.scope.get(rulerSlot);
  const { ruler: before, carry } = tool.store.getState();
  const gap = pressGap(boardPickOf(ctx), p);
  tool.gesture = { ...beginGesture(before, p.world, sceneToken(ctx, p.tokenId), (stop) => gap(stop), sceneGrid(ctx.scene)), screen: p.screen, before, carry };
}

function onMove(p: ToolPointer, ctx: ToolContext): void {
  const tool = ctx.scope.get(rulerSlot);
  const gesture = tool.gesture;
  if (!gesture) return;
  if (!gesture.dragging) {
    if (Math.hypot(p.screen.x - gesture.screen.x, p.screen.y - gesture.screen.y) < TAP_SLOP_PX) return;
    gesture.dragging = true;
  }
  publish(ctx, dragTo(tool.store.getState().ruler, gesture, p.world, sceneToken(ctx, p.tokenId), ctx.actions.newId, groundOf(ctx)));
}

function onUp(p: ToolPointer, ctx: ToolContext): void {
  const tool = ctx.scope.get(rulerSlot);
  const g = tool.gesture;
  if (!g) return;
  tool.gesture = null;
  const lifted = lift({
    state: tool.store.getState().ruler,
    gesture: g,
    tap: { at: performance.now(), screen: p.screen },
    lastTap: tool.lastTap,
    world: p.world,
    token: sceneToken(ctx, p.tokenId),
    newId: ctx.actions.newId,
    ground: groundOf(ctx),
  });
  tool.lastTap = lifted.lastTap;
  if ("keep" in lifted) keep(ctx, lifted.keep);
  else publish(ctx, lifted.ruler);
}

/**
 * Keeps a ruler on the map and clears the live one. A ruler that measures
 * nothing yet stays as it was, with a hint, so a stray double tap loses
 * nothing.
 */
function keep(ctx: ToolContext, ruler: RulerState | null): void {
  if (refuseKeep(ctx, ruler)) return;
  const s = ctx.getState();
  const you = s.you;
  const plan = keepPlan(
    ruler,
    you
      ? {
          id: ctx.actions.newId(),
          sceneId: ctx.scene.id,
          ownerId: you.memberId,
          color: s.floorView?.members[you.memberId]?.color ?? theme.color.crest,
          shared: shares(ctx),
          walk: ctx.scope.get(rulerSlot).store.getState().walk,
        }
      : null,
  );
  if ("leave" in plan) {
    publish(ctx, plan.leave);
    ctx.ui.notify(pointerWords("Measure something first, then double-tap to keep the ruler on the map."));
    return;
  }
  if (ctx.actions.dispatch({ t: "drawing.create", drawing: plan.create }) === null) return;
  publish(ctx, null);
}

/** A second finger landed: the gesture was a pinch, so the ruler goes back to how it was, carried if it was. */
function onCancel(ctx: ToolContext): void {
  const tool = ctx.scope.get(rulerSlot);
  const g = tool.gesture;
  if (!g) return;
  tool.gesture = null;
  restoreRuler(ctx, g.before, g.carry);
}

/** The stairs button's offer and press (carry.ts stairsPlan), read on this render's walk. */
function useStairs(input: { role: "dm" | "player"; share: boolean; ruler: RulerState | null; walkInput: WalkInput | null; walked: WalkMeasure | null; carried: Carry | null }): Stairs | null {
  const whole = useRoomView((s) => (input.walkInput ? s.view : null));
  const held = useHeldFloors();
  const { role, share, ruler, walkInput, walked, carried } = input;
  return useMemo(
    () => (ruler && walkInput && whole ? stairsPlan({ role, share, rulerId: ruler.id, walkInput, walked, carried, held: held.map((f) => f.id), whole }) : null),
    [whole, held, role, share, ruler, walkInput, walked, carried],
  );
}

/**
 * The Ruler's row (docs/design/design-v1-tool-options.md 9.2): Shared for the DM,
 * the stairs where the walk ends on them, Measure, Keep and Clear, the
 * kept rulers behind a chip, and what Measure and Keep do. Its line is the
 * hint, or the reading with the diagonal rule: a walking ruler's walk and
 * what terrain added (docs/design/design-v1-movement.md 3.3), and on a ruler
 * carried over stairs the feet before this floor. While a walk is searching
 * the line keeps the last walk, and past the shared loading delay it says
 * "Finding the way…" in the small loading line (StripWait, walkRuler.ts
 * walkShown).
 */
function RulerOptions(props: { role: "dm" | "player" }) {
  const scope = useRoomScope();
  const tool = useScoped(rulerSlot);
  const rulerStore = tool.store;
  const { ruler, share, walk: wantsWalk, carry } = useStore(rulerStore);
  const tokens = useRoomView((s) => s.floorView?.tokens);
  const settings = useRoomView((s) => s.floorView?.meta.settings);
  const scene = useRoomView((s) => (s.sceneId ? s.floorView?.scenes[s.sceneId] : undefined));
  const walk = wantsWalk;
  const view = useRoomView((s) => (walk ? s.floorView : null));
  const kept = useKeptRulers(props.role);
  const stops = useMemo(() => (ruler ? allStops(ruler) : []), [ruler]);
  const carried = stillCarried(carry, stops);
  const everything = props.role === "dm" && !share;
  // Only the DM's private carried ruler walks on with the real creature's speeds (4.2 The walk).
  const actor = useRoomView((s) => (carried && everything && s.view ? actorOfToken(s.view, carried.tokenId) : undefined));
  const sceneId = tool.activeCtx?.scene.id;
  const walkInput = useMemo<WalkInput | null>(
    () =>
      walk && view && sceneId && stops.length > 0
        ? { view, sceneId, stops, viewer: { role: props.role }, everything, ...(carried ? { prior: priorOut(carried.prior), ...(actor ? { actor } : {}) } : {}) }
        : null,
    [walk, view, sceneId, stops, props.role, everything, carried, actor],
  );
  let info: ReactNode = pointerWords("Drag to measure. Tap to add a waypoint. Double-tap to keep a ruler on the map.");
  if (stops.length === 1) info = pointerWords("Tap or drag to the next point.");
  const walked = useWalkMeasure(walkInput && (stops.length > 1 || carried) ? walkInput : null, true);
  const slow = useDelayed(walked?.searching === true);
  const held = useHeldWalk(walked, heldKey(ruler?.id ?? "", stops));
  const shown = walked ? walkShown(walked, held, slow) : null;
  const stairs = useStairs({ role: props.role, share, ruler, walkInput, walked, carried });
  const stairsRef = useRef<HTMLButtonElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  // The diagonal rule follows a reading only, never the hint or the wait.
  let reading = false;
  if (shown?.finding) {
    info = <StripWait text="Finding the way…" />;
  } else if (shown?.reading) {
    const [first, extra] = walkText(shown.reading).split("\n");
    reading = true;
    info = (
      <>
        <strong>{first}</strong>
        {extra ? ` · ${extra}` : null}
        {shown.reading.legs.some((l) => l.none) ? " · No way through" : null}
      </>
    );
  } else if (!walked && stops.length > 1 && tokens && settings) {
    const { totalFt, legsFt } = measureStops(scene ? sceneGrid(scene) : SQUARES, stops, tokens, settings);
    reading = true;
    info = (
      <>
        <strong>{formatFeet(totalFt)}</strong>
        {legsFt.length > 1 ? ` (${legsFt.map(formatFeet).join(" + ")})` : null}
      </>
    );
  }
  const shareOff = shareLocked(carried, share);
  return (
    <OptionsStrip
      tool="Ruler"
      line={{
        tone: stops.length > 1 || reading ? "reading" : "hint",
        finding: walked?.searching === true,
        content: (
          <>
            {info}
            {reading && settings ? <span style={{ color: theme.color.textMuted }}> · {diagonalLabel(settings.diagonal, scene ? sceneGrid(scene) : SQUARES, settings.feetPerCell)}</span> : null}
          </>
        ),
      }}
      slots={[
        props.role === "dm" && {
          id: "shared",
          priority: 1,
          // Its eye alone where the row cannot hold its word, so a DM's row with Measure and kept rulers still fits a 375 px phone.
          compact: true,
          control: (
            // A fixed name that says what on means (docs/design/design-v1-visual.md 3.7), or why it is off.
            <OptTurnOn
              icons={SHOWS}
              on={share}
              title={shareOff ? SHARE_BEFORE_STAIRS : "Players see this ruler"}
              compactAlone
              disabled={shareOff}
              onChange={(next) => {
                const ctx = tool.activeCtx;
                if (ctx) toggleShare(ctx);
                else rulerStore.setState({ share: next });
              }}
            >
              Shared
            </OptTurnOn>
          ),
        },
        stairs && {
          id: "stairs",
          priority: 1,
          // Its stairwell alone where the row is short (docs/design/design-v1-floors.md phase 3, 7).
          compact: true,
          control: (
            <OptAct
              ref={stairsRef}
              icon="stairwell"
              compactAlone
              title={rulerStairsName(stairs.offer.dir, stairs.offer.kind, stairs.offer.floor)}
              onClick={() => {
                const ctx = tool.activeCtx;
                if (!ctx || !takeStairs(ctx, stairs.plan)) return;
                // Focus stays on the button while the landing offers stairs again, else it goes to Clear (9).
                handFocusTo(() => (stairsRef.current?.isConnected ? stairsRef.current : clearRef.current));
              }}
            >
              {rulerStairsWords(stairs.offer.dir, stairs.offer.kind)}
            </OptAct>
          ),
        },
        {
          id: "measure",
          // A choice this device keeps, so on a narrow row it waits behind ⋯ before Keep, Clear or the kept rulers' chip.
          priority: 4,
          compact: true,
          control: (
            <OptChoose
              label="Measure"
              value={walk ? "walking" : "straight"}
              choices={carried ? CARRIED_MEASURES : MEASURES}
              onChange={(v) => pickMeasure(scope, v)}
            />
          ),
        },
        {
          id: "keep",
          priority: 2,
          control: (
            <OptAct disabled={!ruler || ruler.stops.length < 2} title="Keep this ruler on the map" onClick={() => tool.activeCtx && keep(tool.activeCtx, rulerStore.getState().ruler)}>
              Keep
            </OptAct>
          ),
        },
        {
          id: "clear",
          priority: 2,
          // Its bin alone where the row cannot hold its words, such as a DM's with kept rulers on a 360 px phone, so the kept rulers' chip never waits behind ⋯ for it.
          compact: true,
          // At 130% on a phone Measure would leave the row for the whole of it.
          gives: CLEAR_GIVES,
          control: (
            <OptRemove ref={clearRef} asks="undo" clear="before" compactAlone disabled={!ruler} onRemove={() => tool.activeCtx && publish(tool.activeCtx, null)}>
              Clear
            </OptRemove>
          ),
        },
        kept.length > 0 && { id: "kept", priority: 3, compact: true, control: <KeptRulersChip kept={kept} /> },
        // Behind ⋯ first. Where even ⋯ would cost the row a control or its words, as a DM's on a 360 px phone, in the kept rulers' chip, or with none kept in Measure's.
        { id: "help", priority: 5, spare: true, home: "kept", compactHome: "measure", control: <WhatTheseDoChip terms={EXPLAINED} /> },
      ]}
    />
  );
}

/** The words on the row that need explaining, in its order. Clear and Shared say what they do. */
const EXPLAINED: readonly TermId[] = ["straight", "walking", "keep"];

/** Measure while a ruler is carried over stairs: Straight is off, since a ruler over stairs walks (4.2). */
const CARRIED_MEASURES = MEASURES.map((o) => (o.value === "straight" ? { ...o, disabled: true, title: CARRIED_WALKS } : o));

export const rulerTool: ToolDef = {
  id: "ruler",
  label: "Ruler",
  icon: { path: "M2 11h20v2H2zM2 7h2v10H2zm18 0h2v10h-2zM7 9h1.6v3H7zm4.2 0h1.6v3h-1.6zm4.2 0H17v3h-1.6z" },
  roles: ["dm", "player"],
  order: TOOL_ORDER.ruler,
  cursor: "crosshair",
  pointer: { down: onDown, move: onMove, up: onUp, cancel: onCancel },
  activate(ctx) {
    ctx.scope.get(rulerSlot).activeCtx = ctx;
    rulerActivated(ctx);
  },
  deactivate(ctx) {
    const tool = ctx.scope.get(rulerSlot);
    rulerDeactivated(ctx);
    if (tool.activeCtx === ctx) tool.activeCtx = null;
  },
  Options: RulerOptions,
  cycle: rulerCycle,
};
