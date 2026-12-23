import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { useStore } from "zustand";
import type { Scene } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { boardPickSlot } from "../../canvas/boardPick.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { openerNow, pageHome } from "../../lib/opener.ts";
import { ON_BOARD, ON_BOARD_STYLE, theme } from "../../lib/theme.ts";
import type { View } from "../../lib/view.ts";
import { mapFocusSlot, spaceMovesMap } from "../../pages/mapFocus.ts";
import { useChromeCamera, type ChromeCamera } from "../../state/liveCamera.ts";
import { useScoped } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { useRoomView } from "../../state/view.ts";
import { pinSlot } from "../pins/store.ts";
import { byKeys, focusOnceDrawn, placementSlot, placingNow, placingTool } from "../tokens/placement.ts";
import type { ToolContext } from "../tools.ts";
import { ghostShapes } from "./ghosts.ts";
import { createPlaceHost, restingVoice, type Here } from "./host.ts";
import { MARKER_STOPPED, MARKER_TURNED, markerDescription, markerName, markerRecounted, markerWithin, type Marker } from "./marker.ts";
import { placersSlot, type Placer } from "./placers.ts";
import { markerFrame, type Box } from "./reveal.ts";

/** How far the marker's ring stands from what it holds, in the chrome's px. */
const RING_GAP_PX = 6;

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] };

/**
 * The placement marker: what lets a DM on a keyboard or a screen reader
 * place on the map what a tap places. It shows dashed ghosts of exactly what
 * the next tap would make, in a focus ring. Arrows move it and Enter places
 * there, through the tool's own Placer (placers.ts), so a placement by keys
 * never differs from a tap.
 *
 * The canvas mounts this for the DM, over the map and beside the door's
 * pop-up. It shows the marker as a placing tool comes on by keys, or when a
 * starter asks (tokens/placement.ts startPlacing), and ends it when the
 * tool, the scene or the floor changes.
 */
export function PlaceMarkerHost(props: { ctx: ToolContext; tool: string; scene: Scene; view: View; chrome: ChromeCamera; zoom: number; viewportKey: string }) {
  const { ctx, tool, scene, view } = props;
  const scope = ctx.scope;
  const slot = useScoped(placementSlot);
  const marker = useStore(slot.store, (s) => s.marker);
  // A click with the Pin tool opens a pin's pane, and then nothing waits.
  const waiting = useStore(useScoped(pinSlot).store, () => placingNow(scope, tool));
  const here = useRef<Here>({ ctx, tool, scene, view });
  here.current = { ctx, tool, scene, view };
  const [voice] = useState(() => restingVoice(scope));
  const focusNext = useRef(false);

  useLayoutEffect(() => {
    const map = scope.get(mapFocusSlot);
    const host = createPlaceHost(scope, () => here.current, voice, {
      take: () => {
        focusNext.current = true;
      },
      // As Space reads it, and not whether the last press was on the map (lib/opener.ts wentToMap): that is false once a sheet that closed gave focus to the map, where Enter would still place nothing.
      loose: () => spaceMovesMap(document.activeElement, document.body, map.el),
    });
    slot.host = host;
    return () => {
      voice.stop();
      if (slot.host === host) slot.host = null;
    };
  }, [scope, slot, voice]);

  const mounted = useRef(false);
  useEffect(() => {
    const on = placingTool(tool);
    const cameOn = slot.tool !== on;
    const asked = slot.asked;
    const first = !mounted.current;
    mounted.current = true;
    slot.tool = on;
    slot.asked = null;
    const was = slot.store.getState().marker;
    if (!cameOn) {
      // The canvas deactivates the tool for a new scene or floor and lets go of what waited, so the marker has nothing left to place. A canvas mounted anew did the same.
      if (was === null || (was.sceneId === scene.id && !first)) return;
      slot.store.setState({ marker: null, opener: null });
      if (was.sceneId !== scene.id) voice.now(MARKER_STOPPED);
      return;
    }
    // A starter left its own opener. A tool's key or its button is the opener itself.
    slot.store.setState({ marker: null, ...(on === null ? { opener: null } : asked === null ? { opener: openerNow() } : null) });
    if (on !== null && placingNow(scope, on) && (asked ?? byKeys())) slot.host?.show();
  }, [scope, slot, voice, tool, scene.id]);

  useEffect(() => {
    if (!waiting && slot.store.getState().marker !== null) slot.store.setState({ marker: null });
  }, [slot, waiting]);

  const turn = view.kind === "isometric" ? view.turn : 0;
  const turnSeen = useRef(turn);
  useEffect(() => {
    if (turnSeen.current === turn) return;
    turnSeen.current = turn;
    const now = slot.store.getState().marker;
    if (now === null) return;
    slot.store.setState({ marker: markerRecounted(now) });
    voice.now(MARKER_TURNED);
  }, [slot, voice, turn]);

  const placer = useScoped(placersSlot).get(tool);
  if (marker === null || marker.tool !== tool || marker.sceneId !== scene.id || !placer) return null;
  return <PlaceMarker marker={marker} placer={placer} ctx={ctx} scene={scene} chrome={props.chrome} zoom={props.zoom} viewportKey={props.viewportKey} focusNext={focusNext} />;
}

function PlaceMarker(props: { marker: Marker; placer: Placer; ctx: ToolContext; scene: Scene; chrome: ChromeCamera; zoom: number; viewportKey: string; focusNext: RefObject<boolean> }) {
  const { placer, ctx, scene, zoom, focusNext } = props;
  const slot = useScoped(placementSlot);
  const keys = useScoped(stageKeysSlot);
  const pickSlot = useScoped(boardPickSlot);
  const grid = sceneGrid(scene);
  // Another device may have changed the scene's size or its grid since.
  const marker = markerWithin(grid, scene.bounds, props.marker);
  useEffect(() => {
    if (marker !== props.marker) slot.store.setState({ marker });
  });

  // What waits and what stands on the map decide where the ghosts go, so either's change plans them again.
  const room = useRoomView((s) => s.view);
  const pending = useStore(slot.store, (s) => s.pending);
  const { x, y } = marker.at;
  const ghosts = useMemo(() => placer.ghosts({ x, y }, ctx), [placer, ctx, x, y, room, pending]);

  // Read as the marker moves or the map's room changes, not on every camera frame: a sheet's box is a measure of the page.
  const [clear, setClear] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const now = keys.clear?.() ?? null;
    setClear((was) => (JSON.stringify(was) === JSON.stringify(now) ? was : now));
    const pick = pickSlot.read?.();
    if (!pick) return;
    const shapes = ghostShapes(pick, pick.camera, placer.ghosts({ x, y }, ctx), { x, y });
    keys.reveal?.(grown(shapes.box, RING_GAP_PX * zoom), shapes.aim);
  }, [keys, pickSlot, placer, ctx, zoom, x, y, props.viewportKey]);

  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    const el = ref.current;
    el?.focus({ preventScroll: true });
    // A starter in a sheet over the whole screen closes that sheet in this same update. Until it is closed the map takes no focus, and the page sends focus to the sheet's opener as it goes, so the marker takes it once that is over.
    setTimeout(() => {
      if (el !== null && el.isConnected && document.activeElement !== el) el.focus({ preventScroll: true });
    }, 0);
  });
  // However the marker goes, focus that was on it never falls to the page. Escape, Cancel and a placement ask first for a better place (tokens/placement.ts).
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el !== null && el === document.activeElement) focusOnceDrawn(() => pageHome());
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Enter") {
      // Marked as used, so a press that opens a pin's pane types nothing in its field, and a held key places one thing.
      e.preventDefault();
      if (!e.repeat) slot.host?.commit();
      return;
    }
    const arrow = ARROWS[e.key];
    if (!arrow) return;
    // The room's own arrows drop a held key's repeats, which here only move the marker and send nothing (D-261222-135).
    e.preventDefault();
    slot.host?.step(arrow, e.shiftKey ? 5 : 1, e.repeat);
  };

  const describedBy = useId();
  const at = useChromeCamera(props.chrome, true);
  if (!at) return null;
  const shapes = ghostShapes(at.pick, at.camera, ghosts, marker.at);
  const box = grown(shapes.box, RING_GAP_PX);
  const { ring } = clear ? markerFrame({ x0: clear.x0 / zoom, y0: clear.y0 / zoom, x1: clear.x1 / zoom, y1: clear.y1 / zoom }, box, shapes.aim) : { ring: box };
  return (
    <div
      ref={ref}
      tabIndex={0}
      role="application"
      aria-roledescription="placement marker"
      aria-label={markerName(placer.what(ctx))}
      aria-describedby={describedBy}
      data-place-marker=""
      onKeyDown={onKeyDown}
      {...ON_BOARD}
      style={{
        position: "absolute",
        left: ring.x0,
        top: ring.y0,
        width: ring.x1 - ring.x0,
        height: ring.y1 - ring.y0,
        borderRadius: theme.radius.md,
        pointerEvents: "none",
        ...ON_BOARD_STYLE,
      }}
    >
      <svg aria-hidden width="1" height="1" style={{ position: "absolute", left: -ring.x0, top: -ring.y0, overflow: "visible", pointerEvents: "none" }}>
        {shapes.rings.map((d, i) => (
          <g key={i} data-place-ghost="">
            {/* A dark line under the dashes, so they read on any map art. */}
            <path d={d} fill={theme.ringHalo} fillOpacity={0.4} stroke={theme.ringHalo} strokeWidth={4} />
            <path d={d} fill="none" stroke="var(--rvtt-focus)" strokeWidth={2} strokeDasharray="5 4" />
          </g>
        ))}
      </svg>
      <span id={describedBy} style={VISUALLY_HIDDEN}>
        {markerDescription(grid)}
      </span>
    </div>
  );
}

function grown(b: Box, by: number): Box {
  return { x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by };
}
