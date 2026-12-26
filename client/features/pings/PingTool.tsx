import { pointerWords } from "../../lib/pointerWords.ts";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { TAP_SLOP_PX } from "../../lib/gestures.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { ToolContext, ToolDef, ToolPointer } from "../tools.ts";
import { OptionsStrip } from "../measure/controls.tsx";
import { OptTurnOn, SOUNDS } from "../measure/optionKinds.tsx";
import { setSoundEnabled, usePingSound } from "./feedback.ts";
import { lookHereEvent } from "./lookHere.ts";
import { TOOL_ORDER } from "../toolbarOrder.ts";

/**
 * Pings, the laser pointer and the DM's "look here" (features section 12,
 * design 7.6): a tap pings the spot for everyone on the scene, and a drag
 * points with the laser, a stroke that fades on its own and is never
 * saved. With Look here on, the DM's tap also moves every player's view to
 * the spot. A press held still on empty map with the select tool pings too
 * (PingLayer.tsx).
 */

/** One Room page's ping tool: its options and the gesture in progress. */
const pingSlot = scopeSlot(() => ({
  store: createStore<{ lookHere: boolean }>(() => ({ lookHere: false })),
  gesture: null as { screen: { x: number; y: number }; last: { x: number; y: number }; laser: boolean } | null,
}));

function onDown(p: ToolPointer, ctx: ToolContext): void {
  ctx.scope.get(pingSlot).gesture = { screen: p.screen, last: p.world, laser: false };
}

function onMove(p: ToolPointer, ctx: ToolContext): void {
  const g = ctx.scope.get(pingSlot).gesture;
  if (!g) return;
  if (!g.laser) {
    if (Math.hypot(p.screen.x - g.screen.x, p.screen.y - g.screen.y) < TAP_SLOP_PX) return;
    g.laser = true;
    ctx.actions.sendEph({ k: "laser", x: g.last.x, y: g.last.y, on: true });
  }
  g.last = p.world;
  ctx.actions.sendEph({ k: "laser", x: p.world.x, y: p.world.y, on: true });
}

function onUp(p: ToolPointer, ctx: ToolContext): void {
  const tool = ctx.scope.get(pingSlot);
  const g = tool.gesture;
  tool.gesture = null;
  if (!g) return;
  if (g.laser) {
    ctx.actions.sendEph({ k: "laser", x: p.world.x, y: p.world.y, on: false });
    return;
  }
  ctx.actions.sendEph({ k: "ping", x: p.world.x, y: p.world.y });
  if (ctx.role === "dm" && tool.store.getState().lookHere) {
    ctx.actions.sendEph(lookHereEvent(p.world, ctx.camera().scale));
  }
}

function onCancel(ctx: ToolContext): void {
  const tool = ctx.scope.get(pingSlot);
  const g = tool.gesture;
  tool.gesture = null;
  if (g?.laser) ctx.actions.sendEph({ k: "laser", x: g.last.x, y: g.last.y, on: false });
}

/** The ping tool's options (docs/design/design-v1-tool-options.md 9.5): Look here for the DM, and Ping sound. */
function PingOptions(props: { role: "dm" | "player" }) {
  const pingStore = useScoped(pingSlot).store;
  const lookHere = useStore(pingStore, (s) => s.lookHere);
  const sound = usePingSound();
  return (
    <OptionsStrip
      tool="Ping"
      line={{ tone: "hint", content: `Tap to ping. Drag to point with the laser.${props.role === "dm" && lookHere ? " Your taps also move every player's view." : ""}` }}
      slots={[
        props.role === "dm" && {
          id: "lookHere",
          priority: 1,
          control: (
            <OptTurnOn on={lookHere} title={pointerWords("Taps move every player's view to the spot")} onChange={(on) => pingStore.setState({ lookHere: on })}>
              Look here
            </OptTurnOn>
          ),
        },
        {
          id: "sound",
          priority: 1,
          control: (
            // The same setting, and the same fixed name, as This device's "Ping sound" (docs/design/design-v1-visual.md 3.7).
            <OptTurnOn icons={SOUNDS} on={sound} title="Play a sound for pings on this device" onChange={setSoundEnabled}>
              Ping sound
            </OptTurnOn>
          ),
        },
      ]}
    />
  );
}

export const pingTool: ToolDef = {
  id: "ping",
  label: "Ping",
  // Not a pin: the Pin tool draws one, and the two read as one tool (docs/design/design-v1-icons.md 2.3).
  icon: { icon: "ping" },
  roles: ["dm", "player"],
  order: TOOL_ORDER.ping,
  cursor: "pointer",
  pointer: { down: onDown, move: onMove, up: onUp, cancel: onCancel },
  deactivate(ctx) {
    onCancel(ctx);
  },
  Options: PingOptions,
};
