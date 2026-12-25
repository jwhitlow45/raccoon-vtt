import type { Scene } from "#shared/model.ts";
import { occupiedCells, occupiedHexes, type PlacedToken } from "#shared/rules/footprint.ts";
import { cellWord, isHex, sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { footprintGround } from "#shared/rules/heights.ts";
import { hexAt, sameHex } from "#shared/rules/hex.ts";
import type { Point } from "../../lib/camera.ts";
import { cellNameAt, cellWords } from "../../lib/cellWords.ts";
import type { View } from "../../lib/view.ts";
import type { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { sayTool } from "../../state/toolbar.ts";
import { focusPlaced, placementSlot, placingNow, type PlaceHost } from "../tokens/placement.ts";
import type { ToolContext } from "../tools.ts";
import { markerShown, markerStart, markerStep, markerWithin, markerWords, type Marker } from "./marker.ts";
import { placedNote, placersSlot, type Placer } from "./placers.ts";

/** A held arrow is heard once, from where it left the marker, as a window moved by keys is (canvas/TokenActionBar.tsx). */
const KEYS_REST_MS = 500;

/** What the marker works in now: the scene, the tool in use and the view, read when a key is pressed. */
export type Here = { ctx: ToolContext; tool: string; scene: Scene; view: View };

/** The marker's side of what has focus. */
export type MarkerFocus = {
  /** The marker takes focus with its next render. */
  take(): void;
  /** Whether no control has it: it is nowhere, on the page or on the map (pages/mapFocus.ts). */
  loose(): boolean;
};

export type Voice = {
  now(text: string): void;
  /** Says `text` once the keys rest, unless it is no longer `true` by then. */
  atRest(text: string, stillTrue: () => boolean): void;
  stop(): void;
};

/** The tool's polite status, with held keys heard once, when they rest. */
export function restingVoice(scope: RoomScope): Voice {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    stop,
    now(text) {
      stop();
      sayTool(scope, text);
    },
    atRest(text, stillTrue) {
      stop();
      timer = setTimeout(() => {
        timer = null;
        if (stillTrue()) sayTool(scope, text);
      }, KEYS_REST_MS);
    },
  };
}

function covers(grid: Grid, token: PlacedToken, at: Point): boolean {
  if (isHex(grid)) return occupiedHexes(grid, token).some((h) => sameHex(h, hexAt(grid, at)));
  return occupiedCells(grid, token).some((c) => c.x === Math.floor(at.x) && c.y === Math.floor(at.y));
}

/**
 * Where the marker at `at` is said to stand: its cell in words, and how high
 * the ground is there. Its own cell, unless what waits would not stand on
 * it: from a taken cell the tokens go to the nearest free ones and their
 * ghosts with them, and the words then name where the first one goes, so
 * nobody who only hears the map is told a cell that gets nothing.
 */
function standsAt(here: Here, placer: Placer | undefined, at: Point): { cell: string | null; groundFt: number } {
  const { ctx, scene } = here;
  const grid = sceneGrid(scene);
  const groundUnder = (token: PlacedToken) => footprintGround(ctx.getState().view?.buildChunks ?? {}, { ...token, sceneId: scene.id });
  const tokens = (placer?.ghosts(at, ctx) ?? []).flatMap((g) => (g.kind === "token" ? [g.token] : []));
  const first = tokens[0];
  if (!first || tokens.some((t) => covers(grid, t, at))) return { cell: cellNameAt(grid, scene.bounds, at), groundFt: groundUnder({ size: "medium", x: at.x - 0.5, y: at.y - 0.5 }) };
  // A hex footprint is named by one hex, whatever its size (lib/cellWords.ts).
  const several = !isHex(grid) && occupiedCells(grid, first).length > 1;
  return { cell: `${cellWords(grid, scene.bounds, first)}, the nearest free ${cellWord(grid, several)}`, groundFt: groundUnder(first) };
}

/**
 * What the keys and the options row's button do to the marker, apart from
 * its drawing (PlaceMarker.tsx).
 */
export function createPlaceHost(scope: RoomScope, read: () => Here, voice: Voice, focus: MarkerFocus): PlaceHost {
  const slot = scope.get(placementSlot);
  const keys = scope.get(stageKeysSlot);
  const start = (): Marker => {
    const { scene, tool } = read();
    const middle = keys.middle?.() ?? { x: scene.bounds.w / 2, y: scene.bounds.h / 2 };
    return markerStart(sceneGrid(scene), scene.bounds, middle, tool, scene.id);
  };
  const standing = (at: Point) => {
    const here = read();
    return standsAt(here, scope.get(placersSlot).get(here.tool), at);
  };
  const show = () => {
    focus.take();
    const marker = start();
    slot.store.setState({ marker });
    const say = () => {
      if (slot.store.getState().marker === marker) voice.now(markerShown(standing(marker.at).cell));
    };
    // A tool's first marker shows just before the canvas activates the tool, which is when its placer, and so where its ghosts go, is known.
    if (scope.get(placersSlot).has(read().tool)) say();
    else queueMicrotask(say);
  };
  return {
    show,
    step(arrow, by, held = false) {
      const { scene, tool, view } = read();
      const m = slot.store.getState().marker;
      if (m === null || m.tool !== tool || m.sceneId !== scene.id) {
        if (placingNow(scope, tool)) show();
        return;
      }
      const grid = sceneGrid(scene);
      const next = markerStep(grid, scene.bounds, view, markerWithin(grid, scene.bounds, m), arrow, by);
      // A drag of the map leaves the marker standing with focus on the page, where the arrows still move it and Enter would place nothing.
      if (focus.loose()) focus.take();
      slot.store.setState({ marker: next });
      const { cell, groundFt } = standing(next.at);
      const words = markerWords(next, isHex(grid) ? "hex" : "square", groundFt, cell);
      // The words are about this marker, here. However it goes or moves meanwhile, by Escape, another tool, a placement or another device's change to the scene, they are not said.
      if (held) voice.atRest(words, () => slot.store.getState().marker === next);
      else voice.now(words);
    },
    commit(saidHidden) {
      const { ctx, scene, tool } = read();
      const placer = scope.get(placersSlot).get(tool);
      if (!placer || !placingNow(scope, tool)) return;
      const shown = slot.store.getState().marker;
      const at = shown ? markerWithin(sceneGrid(scene), scene.bounds, shown).at : start().at;
      const what = placer.what(ctx);
      const out = placer.commit(at, ctx, saidHidden);
      const note = placedNote(out);
      if (note !== null) ctx.ui.notify(note);
      // Still waiting, with the marker where it was. A refused op has said why in a toast of its own.
      if (out.placed === null) return;
      slot.keyed = shown ? out.placed : null;
      slot.store.setState({ marker: null, opener: null });
      voice.now(note === null ? `Placed ${what}.` : "Placed the others.");
      // A pin's pane takes focus itself (features/pins/PinPane.tsx).
      if (ctx.getState().local.tool !== tool) focusPlaced(scope);
    },
  };
}
