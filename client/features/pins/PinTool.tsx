import { useStore } from "zustand";
import { LIMITS } from "#shared/limits.ts";
import type { Pin, RoomState } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import { TAP_SLOP_PX } from "../../lib/gestures.ts";
import { pointerWords } from "../../lib/pointerWords.ts";
import { memberColorName } from "../../components/Swatches.tsx";
import { MEMBER_COLORS, theme } from "../../lib/theme.ts";
import { CANCEL } from "../../pages/optionsLayout.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { OptionsStrip, PopoverSwatches, ValueChip, type StripLine } from "../measure/controls.tsx";
import { HIDES, OptLeave, OptTurnOn } from "../measure/optionKinds.tsx";
import type { ToolContext, ToolDef, ToolPointer } from "../tools.ts";
import { boardPickOf, pressAt, viewGround } from "../../canvas/boardPick.ts";
import { viewToScreen, type Point } from "../../lib/camera.ts";
import { placeHere, placeLine, useMarkerShown } from "../placing/PlaceRow.tsx";
import { placersSlot, type Placed, type Placer } from "../placing/placers.ts";
import { stopPlacing } from "../tokens/placement.ts";
import { pinAt, pinTip, pinToolTap } from "./rules.ts";
import { pinSlot, type PinToolState } from "./store.ts";
import { TOOL_ORDER } from "../toolbarOrder.ts";

/**
 * The Pin tool (docs/design/design-v1-dm-tools.md 3.8), the DM's: a tap places a
 * pin and opens its pane, a tap on a pin opens its pane, and a drag moves
 * one. A journal page's "Pin to the map" picks this tool with the page
 * waiting, and the next tap places a pin linked to it.
 */

const round = (v: number) => Math.round(v * 100) / 100;

function scenePins(ctx: ToolContext): Pin[] {
  const pins = ctx.getState().view?.pins ?? {};
  return Object.values(pins).filter((p) => p.sceneId === ctx.scene.id);
}

/** The limit's error and a refused op's have shown already, so there is no more to say. */
const NOT_PLACED: Placed = { placed: null, why: null };

function memberColor(ctx: ToolContext): string {
  const s = ctx.getState();
  return (s.you && s.view?.members[s.you.memberId]?.color) || theme.color.crest;
}

/** Places a pin at `world` and opens its pane. A tap and the placement marker's Enter both end here. */
function place(ctx: ToolContext, world: Point, pageId: string | null): Placed {
  const tool = ctx.scope.get(pinSlot).store;
  const st = tool.getState();
  if (scenePins(ctx).length >= LIMITS.pinsPerScene) {
    ctx.ui.notify(`A scene holds at most ${LIMITS.pinsPerScene} pins. Delete one to place another.`, "error");
    return NOT_PLACED;
  }
  const id = ctx.actions.newId();
  const pin = {
    id,
    sceneId: ctx.scene.id,
    x: round(world.x),
    y: round(world.y),
    color: st.color ?? memberColor(ctx),
    // A linked pin starts visible, and its page decides who sees it.
    visibility: pageId !== null || !st.dmOnly ? ("all" as const) : ("dm" as const),
    ...(pageId !== null ? { pageId } : {}),
  };
  if (ctx.actions.dispatch({ t: "pin.put", pin }) === null) return NOT_PLACED;
  // One thing floats over the map at a time: the pane, or a token's bar.
  ctx.ui.select(null);
  tool.setState({ paneId: id, placing: null });
  return { placed: id };
}

/** What waits for its spot, in the words of the options row and of the marker's name. */
const placedWhat = (title: string | null) => (title === null ? "a pin" : `the pin for ${title}`);

/** The page a pin waits for, by its title now, or as the placing started where it is gone. */
const waitingTitle = (placing: PinToolState["placing"], view: RoomState | null) => (placing ? ((view ? ownEntry(view.journal, placing.pageId)?.title : undefined) ?? placing.title) : null);

/** What the placement marker draws and places for this tool. */
const pinPlacer: Placer = {
  tool: "pin",
  ghosts: (world) => [{ kind: "point", at: { x: round(world.x), y: round(world.y) } }],
  commit: (world, ctx) => place(ctx, world, ctx.scope.get(pinSlot).store.getState().placing?.pageId ?? null),
  what: (ctx) => placedWhat(waitingTitle(ctx.scope.get(pinSlot).store.getState().placing, ctx.getState().view)),
};

function onDown(p: ToolPointer, ctx: ToolContext): void {
  const slot = ctx.scope.get(pinSlot);
  const placing = slot.store.getState().placing !== null;
  // A pin stands at the drawn ground under it in Isometric, and is pressed and dragged by its tip there (design 6.4).
  const pick = boardPickOf(ctx);
  const shown = viewGround(pick);
  const hit = placing ? null : pinAt(scenePins(ctx), pick.camera, p.screen, shown);
  const tip = hit ? viewToScreen(pick.camera, pinTip(hit, shown)) : null;
  slot.gesture = { start: p.screen, hit, grab: tip ? { dx: p.screen.x - tip.x, dy: p.screen.y - tip.y } : null, moved: false };
}

function onMove(p: ToolPointer, ctx: ToolContext): void {
  const slot = ctx.scope.get(pinSlot);
  const g = slot.gesture;
  if (!g) return;
  if (!g.moved && Math.hypot(p.screen.x - g.start.x, p.screen.y - g.start.y) < TAP_SLOP_PX) return;
  g.moved = true;
  if (!g.hit || !g.grab) return;
  // The tip follows the finger by the offset it was grabbed at, onto the drawn ground under it.
  const at = pressAt(boardPickOf(ctx), { x: p.screen.x - g.grab.dx, y: p.screen.y - g.grab.dy });
  slot.store.setState({ drag: { id: g.hit.id, x: round(at.x), y: round(at.y) } });
}

function onUp(p: ToolPointer, ctx: ToolContext): void {
  const slot = ctx.scope.get(pinSlot);
  const g = slot.gesture;
  slot.gesture = null;
  if (!g) return;
  const st = slot.store.getState();
  if (g.moved) {
    const drag = st.drag;
    slot.store.setState({ drag: null });
    // A pin deleted under the finger is moved all the same: the room refuses that, which tells this DM why it is gone.
    const pin = drag && (ctx.getState().view?.pins[drag.id] ?? (g.hit?.sceneId === ctx.scene.id ? g.hit : null));
    // Only its place goes, so the room keeps what another DM has done to the rest.
    if (drag && pin) ctx.actions.dispatch({ t: "pin.put", pin: { ...withoutRev(pin), x: drag.x, y: drag.y }, only: ["x", "y"] });
    return;
  }
  const tap = pinToolTap({ placing: st.placing, hit: g.hit?.id ?? null, paneOpen: st.paneId !== null });
  switch (tap.kind) {
    case "placeLinked":
      place(ctx, p.world, tap.pageId);
      return;
    case "place":
      place(ctx, p.world, null);
      return;
    case "open":
      ctx.ui.select(null);
      slot.store.setState({ paneId: tap.pinId });
      return;
    case "close":
      slot.store.setState({ paneId: null });
      return;
  }
}

function withoutRev(pin: Pin) {
  const { rev: _rev, ...rest } = pin;
  return rest;
}

/** The line while a journal page waits for its spot: a hint, since it is an instruction to read whole, however long the page's title. */
export function placingHint(title: string): StripLine {
  return { tone: "hint", content: pointerWords("Tap the map to place the pin for {title}.", { title }), worded: true, uncovered: true };
}

/**
 * The pin tool's options (docs/design/design-v1-tool-options.md 9.8): a new pin's
 * color, DM only and Place in the middle, nothing while a pin's pane is
 * open, or Place in the middle and Cancel while a journal page waits for its
 * spot.
 */
function PinOptions() {
  const scope = useRoomScope();
  const store = scope.get(pinSlot).store;
  const ui = useRoomUi();
  const marked = useMarkerShown();
  const placing = useStore(store, (s) => s.placing);
  const title = useRoomView((s) => waitingTitle(placing, s.view));
  const color = useStore(store, (s) => s.color);
  const dmOnly = useStore(store, (s) => s.dmOnly);
  const editing = useStore(store, (s) => s.paneId !== null);
  const mine = useRoomView((s) => (s.you ? s.view?.members[s.you.memberId]?.color : undefined)) ?? theme.color.crest;

  if (title !== null) {
    return (
      <OptionsStrip
        tool="Pin"
        task
        line={placeLine(marked, placedWhat(title), placingHint(title))}
        slots={[
          {
            id: "cancel",
            priority: CANCEL,
            compact: true,
            control: (
              <OptLeave ends onClick={() => stopPlacing(scope, ui, { restore: true })}>
                Cancel
              </OptLeave>
            ),
          },
          placeHere(2),
        ]}
      />
    );
  }
  // The pin's pane has its own color and DM only, so the row stands aside while it is open.
  if (editing) return <OptionsStrip tool="Pin" line={{ tone: "hint", content: "Tap another pin to edit it, or drag a pin to move it." }} slots={[]} />;
  const pinColor = color ?? mine;
  return (
    <OptionsStrip
      tool="Pin"
      line={placeLine(marked, placedWhat(null), { tone: "hint", content: "Tap the map to place a pin. Tap a pin to edit it, or drag it to move it." })}
      slots={[
        {
          id: "color",
          priority: 1,
          control: (
            <ValueChip label="Pin color" kind="choice" value={pinColor} valueName={memberColorName(pinColor) ?? pinColor} disk={pinColor} options={MEMBER_COLORS.map((c) => ({ key: c, words: memberColorName(c) ?? c }))}>
              <PopoverSwatches label="Pin color" value={pinColor} options={MEMBER_COLORS} onChange={(c) => store.setState({ color: c })} />
            </ValueChip>
          ),
        },
        {
          id: "dmOnly",
          priority: 1,
          control: (
            <OptTurnOn icons={HIDES} on={dmOnly} title="New pins start DM only" onChange={(on) => store.setState({ dmOnly: on })}>
              DM only
            </OptTurnOn>
          ),
        },
        placeHere(2),
      ]}
    />
  );
}

export const pinTool: ToolDef = {
  id: "pin",
  label: "Pin",
  icon: { path: "M6 2h12v2l-2 1v6l3 3v2h-6v6l-1 1-1-1v-6H5v-2l3-3V5L6 4z" },
  roles: ["dm"],
  order: TOOL_ORDER.pin,
  cursor: "crosshair",
  pointer: {
    down: onDown,
    move: onMove,
    up: onUp,
    cancel(ctx) {
      const slot = ctx.scope.get(pinSlot);
      slot.gesture = null;
      if (slot.store.getState().drag) slot.store.setState({ drag: null });
    },
  },
  activate(ctx) {
    ctx.scope.get(placersSlot).set("pin", pinPlacer);
  },
  deactivate(ctx) {
    const slot = ctx.scope.get(pinSlot);
    slot.gesture = null;
    slot.store.setState({ drag: null, placing: null, paneId: null });
  },
  Options: PinOptions,
};
