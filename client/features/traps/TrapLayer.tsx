import type Konva from "konva";
import { memo, useContext, useMemo, type ReactNode } from "react";
import { Circle, Ellipse, Group, Line, Path, Rect, Shape } from "react-konva";
import type { BuildChunk, CellRect, FloorLink, RoomSettings, Scene, Token, Trap, TrapRig } from "#shared/model.ts";
import type { AreaTemplateInput } from "#shared/rules/aoe.ts";
import { isHex, sceneGrid, type Grid } from "#shared/rules/grid.ts";
import type { HexGrid } from "#shared/rules/hex.ts";
import { rectHexes } from "#shared/rules/traps.ts";
import { cutName, MIN_CUT_LETTERS, type Box } from "../../lib/boardText.ts";
import { measurePill } from "../../canvas/measureText.ts";
import { drawnAt, footprint, hexOutline } from "../../lib/scene.ts";
import { boardPillsSlot, useBoardPx, usePublishPills, useRestView, type PillSpec } from "../../canvas/boardView.ts";
import { MarkPill } from "../../canvas/IsoParts.tsx";
import { drawsHere, viewPointOf } from "../../canvas/isoPlace.ts";
import { markStands, pillStands } from "../../canvas/markStand.ts";
import { useIsoGround, useTreeShownStore, useTreeShownView, type IsoGround } from "../../canvas/relief/context.ts";
import { IsoNamesContext, isoNamePill, type IsoNames } from "../../canvas/relief/isoText.ts";
import { boardSizes } from "../../lib/boardScale.ts";
import { boardTheme, theme } from "../../lib/theme.ts";
import { isometric } from "../../lib/view.ts";
import { useScoped } from "../../state/scope.ts";
import { contextFrom } from "../areas/coverage.ts";
import { OutlineShape } from "../areas/draw.tsx";
import { areaOutline } from "../areas/placement.ts";
import { findDoor } from "../doors/doors.ts";
import { boxCoversOutline, cornersOf, drawnBox, outlineBox, outlineOf, type DrawSpace, type Outline } from "../floors/linkMarks.ts";
import { pillGeometry, pillPlace } from "../measure/pillPlace.ts";
import type { LayerProps } from "../layers.ts";
import { BADGE_PX, trapBadgeBox } from "./badge.ts";
import { TRAP_ICON_BOX, TRAP_ICON_PATH } from "./icon.ts";
import { boxCenter, trapBadgeAt, trapNameShown, zoneBox, type SeenTrap } from "./rules.ts";
import { trapSlot, type TrapDraft } from "./store.ts";

const NO_TRAPS: Readonly<Record<string, Trap>> = {};
const NO_CHUNKS: Readonly<Record<string, BuildChunk>> = {};
const NO_LINKS: Readonly<Record<string, FloorLink>> = {};
const NO_TOKENS = {};

const ICON_PX = 13;
/** Hatching's spacing, in screen pixels. */
const HATCH_PX = 7;

/**
 * Traps on the board layer (docs/design/design-v1-traps.md 4.1 and 4.5), under the
 * fog as areas are, so a player's map never shows one through it. In
 * Top-down a trap's name draws above the fog instead (TrapNameLayer).
 *
 * The DM sees every trap on the scene: squares hatched in the danger
 * color, a wire as a dashed line with a pin at each end, a door trap as a
 * badge on its door, each with the wolf trap and its name. Armed is
 * strong, sprung grey, disarmed a grey dashed outline, and an eye marks
 * one players found. While a trap's pane is open, what it hits draws
 * faintly. A player sees a found trap the same way in a neutral warning
 * color, "Disarmed" once the DM disarms it, and never whether it is armed.
 * With the Trap tool, the zone being drawn shows too. Nothing animates: it
 * redraws when a trap, the build or the zoom changes.
 *
 * In Isometric the zones lie on the ground stage, and each badge and name
 * stands on the overlay by the stand rule, else lies flat under the fog
 * (docs/design/design-v1-isometric-view.md 5.2 and 5.3).
 */
export const TrapLayer = memo(function TrapLayer(props: LayerProps) {
  // Both trees publish a trap's name pill under one key, so a hidden tree holds its traps with the build they lie on and never sends a pill placed on an old build.
  const traps = useTreeShownView((s) => s.floorView?.traps ?? NO_TRAPS);
  const chunks = useTreeShownView((s) => s.floorView?.buildChunks ?? NO_CHUNKS);
  const links = useTreeShownView((s) => s.floorView?.floorLinks ?? NO_LINKS);
  const settings = useTreeShownView((s) => s.floorView?.meta.settings);
  const tool = useTreeShownView((s) => s.local.tool);
  const store = useScoped(trapSlot).store;
  const draft = useTreeShownStore(store, (s) => s.draft);
  const paneId = useTreeShownStore(store, (s) => s.paneId);
  const dm = props.role === "dm";
  const iso = useIsoGround();
  const ground = iso === null || iso.place === "ground";
  const list = useMemo(
    () =>
      Object.values(traps)
        .filter((t) => t.sceneId === props.scene.id)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [traps, props.scene.id],
  );
  const open = dm && tool === "trap" && paneId ? traps[paneId] : undefined;
  const grid = useMemo(() => sceneGrid(props.scene), [props.scene.gridShape]);
  const frames = useMemo(() => linkFrames(grid, props.scene.id, links), [grid, props.scene.id, links]);
  const names = useContext(IsoNamesContext);
  const view = useRestView();
  const linkPills = useLinkPills();
  // Isometric places the names together, so none covers another's (isoTrapNames). Top-down's TrapNameLayer places each alone.
  // Top-down's names keep off the other traps' badges. Isometric's keep off the badges as they stand (isoTrapNames).
  const badges = useMemo(() => (iso ? NO_BADGES : trapBadgeBoxes(grid, props.scene.id, traps, chunks, props.scale, dm)), [iso, grid, props.scene.id, traps, chunks, props.scale, dm]);
  const bodies = useBodies(grid, props.scene.id, true);
  const standing = useMemo(
    () => (iso && names ? isoTrapNames(grid, props.scene.id, traps, chunks, props.scale, dm, frames, iso, view, names, linkPills) : null),
    [iso, names, grid, props.scene.id, traps, chunks, props.scale, dm, frames, view, linkPills],
  );
  return (
    <Group listening={false}>
      {list.map((t) => (
        <TrapMark key={t.id} trap={t} chunks={chunks} scale={props.scale} dm={dm} iso={iso} grid={grid} frames={frames} badges={badges} bodies={bodies} standing={standing ? (standing.get(t.id) ?? null) : undefined} />
      ))}
      {ground && open?.rig && settings ? <TrapHits trap={open} rig={open.rig} chunks={chunks} scene={props.scene} settings={settings} grid={grid} /> : null}
      {ground && dm && draft ? <Draft draft={draft} scale={props.scale} grid={grid} /> : null}
    </Group>
  );
});

/**
 * The floor link pills the board shows (LinkLayer.tsx), which Isometric's
 * trap names keep off where they draw. The link layer reads the trap names
 * before token text and never these (isoTrapNameMarkers), so no two layers
 * chase each other.
 */
function useLinkPills(): readonly PillSpec[] {
  // Read only while its tree shows, as every board store is, so a hidden tree places nothing (canvas/relief/controllers.test.ts).
  const pills = useTreeShownStore(useScoped(boardPillsSlot), (s) => s.pills);
  const kept = useMemo(() => Object.entries(pills).flatMap(([key, list]) => (key.startsWith("floorLink:") ? list : [])), [pills]);
  const key = JSON.stringify(kept);
  // Keyed on what the pills say, so a publish by another layer places no name again.
  return useMemo(() => kept, [key]);
}

/**
 * The found traps' names on the overlay layer, above the fog and the dark
 * (LP33-B polish note), in Top-down: a trap's zone and badge lie under the
 * fog as the traps layer says, but its name over unseen ground was cut. A
 * player's copy holds only the traps they found, and the DM's every trap, so
 * this draws nothing a viewer may not see. Isometric draws its names with
 * the traps layer, by the stand rule.
 */
export const TrapNameLayer = memo(function TrapNameLayer(props: LayerProps) {
  const traps = useTreeShownView((s) => s.floorView?.traps ?? NO_TRAPS);
  const chunks = useTreeShownView((s) => s.floorView?.buildChunks ?? NO_CHUNKS);
  const links = useTreeShownView((s) => s.floorView?.floorLinks ?? NO_LINKS);
  const dm = props.role === "dm";
  const grid = useMemo(() => sceneGrid(props.scene), [props.scene.gridShape]);
  const frames = useMemo(() => linkFrames(grid, props.scene.id, links), [grid, props.scene.id, links]);
  const view = useRestView();
  const boardPx = useBoardPx();
  const badges = useMemo(() => trapBadgeBoxes(grid, props.scene.id, traps, chunks, props.scale, dm), [grid, props.scene.id, traps, chunks, props.scale, dm]);
  const list = useMemo(() => Object.values(traps).filter((t) => t.sceneId === props.scene.id), [traps, props.scene.id]);
  const bodies = useBodies(grid, props.scene.id, true);
  return (
    <Group listening={false}>
      {list.map((trap) => {
        const name = trapNamePill(grid, trap, chunks, props.scale, boardPx, dm, frames, view, badges, bodies);
        if (!name) return null;
        return (
          <Group key={trap.id} opacity={dm && trap.state === "sprung" ? 0.8 : 1}>
            <MarkPill {...name} scale={props.scale} color={lookOf(trap as SeenTrap, dm).color} />
          </Group>
        );
      })}
    </Group>
  );
});

type Look = { color: string; fill: number; hatch: number; dash: number[] | undefined; width: number };

/** How a trap reads (4.1, 4.5): by its state for the DM, and for players only found and whether it is disarmed. */
function lookOf(trap: SeenTrap, dm: boolean): Look {
  if (dm) {
    if (trap.state === "armed") return { color: boardTheme.color.danger, fill: 0.2, hatch: 0.7, dash: undefined, width: 2 };
    if (trap.state === "sprung") return { color: boardTheme.color.neutral, fill: 0.12, hatch: 0.4, dash: undefined, width: 1.5 };
    return { color: boardTheme.color.neutral, fill: 0, hatch: 0, dash: [6, 4], width: 1.5 };
  }
  if (trap.disarmed) return { color: boardTheme.color.neutral, fill: 0, hatch: 0, dash: [6, 4], width: 1.5 };
  return { color: boardTheme.color.warning, fill: 0.15, hatch: 0.6, dash: undefined, width: 1.5 };
}

/**
 * A trap's name as the board draws it, minus the zoom, or null where it
 * shows none. Squares name the trap over their top edge, as an area does,
 * clear of the name a creature standing in it shows below itself. Where
 * that covers the frame of a floor link's end beside it (`ends`, as the
 * board draws them), the name leans away from it, else hangs under the
 * bottom edge, centered or leaning, and keeps the first spot that covers
 * no end. An end stays where it is whatever its pills do, so no layer
 * chases another. A wire or a door names it under its badge, or over it
 * where that meets another trap's badge. A name keeps off the other traps'
 * badges (`badges`) by its box as drawn at this interface size. One that a
 * bar turns to its point's other side keeps off the creatures there too
 * (`bodies`), where any spot does, and stays turned where none does. Published to
 * the board's label pass (canvas/boardView.ts), which keeps token labels
 * off every place the view can slide it to (canvas/useBoardText.ts
 * pillObstacles).
 */
export function trapNamePill(g: Grid, trap: Trap, chunks: Readonly<Record<string, BuildChunk>>, scale: number, boardPx: number | null, dm: boolean, ends: readonly Outline[] = [], view: Box | null = null, badges: ReadonlyMap<string, Box> = NO_BADGES, bodies: () => readonly Box[] = NO_BODIES): PillSpec | null {
  if (!trapNameShown(scale)) return null;
  const zone = trap.zone;
  const words = !dm && (trap as SeenTrap).disarmed ? "Disarmed" : undefined;
  const pill = { name: trap.name, value: words, size: "map" as const, small: true, maxLines: 1 as const };
  // Judged where Pill.tsx slides it from the screen's edge (`view`, the camera at rest), since a name near the edge can slide onto a frame or a badge that its spot clears (FUUI-SOL-01). A badge stays 20 px at every interface size while a name grows, so only the box as drawn at this size tells whether they meet.
  const meetsBadge = (drawn: Box) => [...badges].some(([id, b]) => id !== trap.id && boxesMeet(drawn, b));
  // Top-down's badges hold this trap's own, so a lone trap would search its spots on every frame of a pinch for nothing.
  const otherBadges = [...badges.keys()].some((id) => id !== trap.id);
  const drawnBox = (p: PillSpec) => pillPlace({ ...p, scale, boardPx }, view).box;
  const turned = (p: PillSpec) => view !== null && pillPlace({ ...p, scale, boardPx }, view).pointer !== (p.above ? "down" : "up");
  /** The first spot that `clear` takes. A name that a bar turns hangs over ground that a creature can stand on, so it also looks for one off every creature, and stays turned where there is none. */
  const pick = (spots: readonly PillSpec[], clear: (p: PillSpec) => boolean): PillSpec => {
    const first = spots.find(clear) ?? spots[0]!;
    if (!turned(first)) return first;
    return spots.find((p) => clear(p) && !bodies().some((b) => boxesMeet(drawnBox(p), b))) ?? first;
  };
  if ("cells" in zone) {
    const box = zoneBox(g, trap, chunks)!;
    const over: PillSpec = { ...pill, ...edgeAnchor(g, zone.cells, box, "top"), above: true };
    if (ends.length === 0 && !otherBadges && !turned(over)) return over;
    const under: PillSpec = { ...pill, ...edgeAnchor(g, zone.cells, box, "bottom"), below: true };
    const spots = [over, under].flatMap((p) => [p, { ...p, side: "right" as const }, { ...p, side: "left" as const }]);
    const clear = (p: PillSpec) => {
      const drawn = drawnBox(p);
      return ends.every((o) => !boxCoversOutline(drawn, cornersOf(o), null)) && !meetsBadge(drawn);
    };
    return pick(spots, clear);
  }
  const badge = "wire" in zone ? { x: (zone.wire.a[0] + zone.wire.b[0]) / 2, y: (zone.wire.a[1] + zone.wire.b[1]) / 2 } : findDoor(chunks, trap.sceneId, zone.door)?.mid;
  if (!badge) return null;
  const under: PillSpec = { ...pill, x: badge.x, y: badge.y, offsetPx: BADGE_PX / 2 + 2, below: true };
  if (!otherBadges && !turned(under)) return under;
  // Under its own badge first, then over it, each centered then leaning to a side, off every other trap's badge.
  const spots = [under, { ...under, below: false, above: true }].flatMap((p) => [p, { ...p, side: "right" as const }, { ...p, side: "left" as const }]);
  return pick(spots, (p) => !meetsBadge(drawnBox(p)));
}

const NO_BADGES: ReadonlyMap<string, Box> = new Map();
const NO_BODIES = (): readonly Box[] => [];

/** The bodies of a scene's creatures and objects where Top-down draws them, in cells, worked out once a name asks (trapNamePill). */
function bodiesOnce(g: Grid, sceneId: string, tokens: Readonly<Record<string, Token | undefined>>): () => readonly Box[] {
  let boxes: readonly Box[] | null = null;
  return () =>
    (boxes ??= Object.values(tokens).flatMap((t) => {
      if (!t || t.sceneId !== sceneId) return [];
      const { x, y } = drawnAt(g, t);
      const { w, h } = footprint(t);
      return [{ x0: x, y0: y, x1: x + w, y1: y + h }];
    }));
}

/** What a turned trap name keeps off on this page (trapNamePill). Not `turns`, as in Isometric, which turns none (Pill.tsx `flip`), it reads no token and stays the same function, so a creature's move draws nothing anew for it. */
export function useBodies(g: Grid, sceneId: string, turns: boolean): () => readonly Box[] {
  const tokens = useTreeShownView((s) => (turns ? (s.floorView?.tokens ?? NO_TOKENS) : NO_TOKENS));
  return useMemo(() => (turns ? bodiesOnce(g, sceneId, tokens) : NO_BODIES), [g, sceneId, tokens, turns]);
}

/** Each trap's badge of a scene as Top-down draws it, in cells, by trap id: what another trap's name keeps off. */
export function trapBadgeBoxes(g: Grid, sceneId: string, traps: Readonly<Record<string, Trap>>, chunks: Readonly<Record<string, BuildChunk>>, scale: number, dm: boolean): ReadonlyMap<string, Box> {
  const out = new Map<string, Box>();
  for (const t of Object.values(traps)) {
    if (t.sceneId !== sceneId) continue;
    const at = trapBadgeAt(g, t, chunks, scale);
    if (at) out.set(t.id, trapBadgeBox(at, scale, dm && t.found));
  }
  return out;
}

/**
 * Every trap name of a scene as `trapNamePill` places it, before Isometric's
 * nudge away from token text. A floor link's pills keep off these and not off
 * the published, nudged names: token text keeps off the link pills (IsoBoard
 * tokenLayoutPills), the nudge keeps trap names off token text, so reading the
 * nudged spot would let a link pill move token text that moves a trap name
 * that moves the link pill. `bodies` are the creatures a turned name keeps
 * off (useBodies), asked of every caller, since without them the spot is one
 * where the name may not draw.
 */
export function trapNameMarkers(g: Grid, sceneId: string, traps: Readonly<Record<string, Trap>>, chunks: Readonly<Record<string, BuildChunk>>, scale: number, boardPx: number | null, dm: boolean, ends: readonly Outline[] | undefined, view: Box | null | undefined, bodies: () => readonly Box[]): PillSpec[] {
  const badges = trapBadgeBoxes(g, sceneId, traps, chunks, scale, dm);
  return Object.values(traps)
    .filter((t) => t.sceneId === sceneId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((t) => trapNamePill(g, t, chunks, scale, boardPx, dm, ends, view, badges, bodies) ?? []);
}

/**
 * The trap names of a scene as Isometric stands them, before the nudge off token text and only where the stand rule lets them stand: isoTrapNames with
 * no token text to keep off, so each takes the spot the board would on a floor with no creature near the name. A floor link's pills keep off these, and the
 * nudge, which keeps off token text that keeps off the link pills, can still move one (F11-6).
 */
export function isoTrapNameMarkers(g: Grid, sceneId: string, traps: Readonly<Record<string, Trap>>, chunks: Readonly<Record<string, BuildChunk>>, scale: number, dm: boolean, ends: readonly Outline[], iso: IsoGround, view: Box | null): PillSpec[] {
  const allowed = (p: PillSpec) => pillStands(iso.fog, { ...p, scale, boardPx: iso.boardPx });
  return [...isoTrapNames(g, sceneId, traps, chunks, scale, dm, ends, iso, view).values()].flatMap((p) => (p && allowed(p) ? [p] : []));
}

/** The frames of the floor link ends a scene's board draws, which a trap's name keeps off (trapNamePill). */
export function linkFrames(g: Grid, sceneId: string, links: Readonly<Record<string, Pick<FloorLink, "id" | "sceneId" | "rect">>>): Outline[] {
  return Object.values(links)
    .filter((l) => l.sceneId === sceneId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((l) => outlineOf(g, l.rect));
}

/** The squares of a scene's trap zones as the board draws them, which a floor link's pills keep off (floors/linkMarks.ts placeEnds). */
export function trapSquares(g: Grid, sceneId: string, traps: Readonly<Record<string, Trap>>): Outline[] {
  return Object.values(traps)
    .filter((t) => t.sceneId === sceneId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((t) => ("cells" in t.zone ? t.zone.cells.map((r) => outlineOf(g, r)) : []));
}

/** Where a zone's name hangs from its top or bottom edge: on squares the middle of its first rectangle at that edge, on hexes hexNameAnchor's point. */
function edgeAnchor(g: Grid, rects: readonly CellRect[], box: { x0: number; x1: number }, edge: "top" | "bottom"): { x: number; y: number } {
  if (isHex(g)) return hexNameAnchor(g, rects, box, edge);
  const at = (r: CellRect) => (edge === "top" ? r.y : r.y + r.h);
  const r = rects.reduce((a, b) => (edge === "top" ? at(b) < at(a) : at(b) > at(a)) || (at(b) === at(a) && b.x < a.x) ? b : a);
  return { x: r.x + r.w / 2, y: at(r) };
}

/**
 * Where a hex trap's name points: the top of its outline, as the ground
 * draws it, nearest the middle of its box. That is a top point on hex rows
 * and a top side's middle on hex columns. The box's own top middle can lie
 * off the zone, in the notch between two hexes or over an L's empty corner,
 * and an isometric name keeps its anchor only on the zone (FU40B-OPUS-7).
 * The bottom alike, for a name hung under it.
 */
function hexNameAnchor(g: HexGrid, rects: readonly CellRect[], box: { x0: number; x1: number }, edge: "top" | "bottom" = "top"): { x: number; y: number } {
  const mid = (box.x0 + box.x1) / 2;
  const tops: { x: number; y: number }[] = [];
  // The bottom is the top with every y turned over.
  const flip = edge === "top" ? 1 : -1;
  let top = Infinity;
  for (const r of rects) {
    const points = hexOutline(g, rectHexes([r]));
    for (let i = 0; i < points.length; i += 2) {
      const ay = flip * points[i + 1]!;
      if (ay > top + 1e-9) continue;
      if (ay < top - 1e-9) {
        top = ay;
        tops.length = 0;
      }
      const ax = points[i]!;
      const bx = points[(i + 2) % points.length]!;
      const by = flip * points[(i + 3) % points.length]!;
      const py = flip * points[(i - 1 + points.length) % points.length]!;
      // A level side at the top is named at its middle, and a point at itself.
      if (Math.abs(by - ay) < 1e-9) tops.push({ x: (ax + bx) / 2, y: flip * ay });
      else if (Math.abs(py - ay) >= 1e-9) tops.push({ x: ax, y: flip * ay });
    }
  }
  return tops.reduce((a, b) => (Math.abs(b.x - mid) < Math.abs(a.x - mid) - 1e-9 ? b : a));
}

/**
 * Standing trap names use the same candidates in placement and its geometry tests.
 * A candidate that covers a floor link's frame (`frames`) where it draws, in
 * view units at `space`'s turn, is left out while any other candidate keeps
 * off them all: Top-down's pick (`trapNamePill`) does not carry over, since
 * the name stands upright and the frames lie on the turned ground. Where no
 * spot on the zone's edges is clear, centered or leaning, one over the zone's
 * own squares from its far or near edge is tried (ISO-1-MORE-SPOTS). The spots are
 * judged where the name draws, slid back from the edge of `view`, the clear
 * screen at the camera's rest.
 */
export function isoTrapNamePill(original: PillSpec, grid: Grid, trap: Trap, chunks: Readonly<Record<string, BuildChunk>>, names: IsoNames, scale: number, allowed: (p: PillSpec) => boolean, frames: readonly Outline[] = [], space: DrawSpace = null, view: Box | null = null): PillSpec {
  const spots = isoNameSpots(original, grid, trap, chunks);
  if (!spots) return original;
  const { candidates, within } = spots;
  // The original already passed the stand rule. If every sampled edge is
  // fogged, keep it rather than choosing an unpermitted first candidate.
  const permitted = candidates.filter(allowed);
  const offFrames = (p: PillSpec) => {
    const box = drawnBox(p, scale, names.boardPx, space, true, true, view);
    return frames.every((o) => !boxCoversOutline(box, cornersOf(o), space));
  };
  // Tested on the pushed spots isoNamePill tries too, so a nudge never lands on a frame.
  let clear = frames.length ? permitted.filter(offFrames) : permitted;
  // A name wider than its trap can meet a frame from every spot on the trap's edges, as Top-down's does: it then leans to a side, as there.
  if (frames.length > 0 && clear.length === 0) clear = permitted.flatMap(leaning).filter((p) => allowed(p) && offFrames(p));
  // A name that no spot on the edges, centered or leaning, keeps clear of the frames hangs over its own squares instead, where one does.
  if (frames.length > 0 && clear.length === 0) clear = within.flatMap((p) => [p, ...leaning(p)]).filter((p) => allowed(p) && offFrames(p));
  if (frames.length > 0 && clear.length > 0) return isoNamePill(clear, names, scale, (p) => allowed(p) && offFrames(p));
  return permitted.length ? isoNamePill(permitted, names, scale, allowed) : original;
}

const leaning = (p: PillSpec): PillSpec[] => [{ ...p, side: "right" }, { ...p, side: "left" }];

/**
 * The spots isoTrapNamePill picks from: on a zone's top and bottom edges as
 * a vertical slice meets them (`candidates`), or over its own squares from
 * them (`within`), and along a wire or a door. Null for a door that is gone.
 */
function isoNameSpots(original: PillSpec, grid: Grid, trap: Trap, chunks: Readonly<Record<string, BuildChunk>>): { candidates: PillSpec[]; within: PillSpec[] } | null {
  const zone = trap.zone;
  const candidates: PillSpec[] = [];
  const within: PillSpec[] = [];
  const add = (x: number, y: number, above: boolean) => candidates.push({ ...original, x, y, above, below: !above });
  const fractions = [0.5, 0.25, 0.75, 0, 1];
  if ("cells" in zone) {
    const box = zoneBox(grid, trap, chunks)!;
    const outlines = isHex(grid) ? zone.cells.map((r) => hexOutline(grid, rectHexes([r]))) : null;
    // A vertical slice reads occupied boundaries, not the empty corners of
    // an L-shaped zone's box. Hexes use the same outlines the ground draws.
    const edges = (x: number): number[] => outlines
      ? outlines.flatMap((points) => points.flatMap((ax, i) => {
          if (i % 2) return [];
          const ay = points[i + 1]!;
          const bx = points[(i + 2) % points.length]!;
          const by = points[(i + 3) % points.length]!;
          if (x < Math.min(ax, bx) || x > Math.max(ax, bx)) return [];
          return ax === bx ? [ay, by] : [ay + (by - ay) * (x - ax) / (bx - ax)];
        }))
      : zone.cells.filter((r) => x >= r.x && x <= r.x + r.w).flatMap((r) => [r.y, r.y + r.h]);
    const originalEdges = edges(original.x);
    if (originalEdges.length && (Math.abs(original.y - Math.min(...originalEdges)) < 1e-9 || Math.abs(original.y - Math.max(...originalEdges)) < 1e-9)) candidates.push(original);
    for (const f of fractions) {
      const x = box.x0 + f * (box.x1 - box.x0);
      const ys = edges(x);
      if (ys.length === 0) continue;
      add(x, Math.min(...ys), true);
      add(x, Math.max(...ys), false);
      // Last choices, over the trap's own squares from its edge at the grid's greatest or least y, which is its far or near edge on screen only at some turns, for a layout where a floor link's frames meet every spot along the edges (ISO-1-MORE-SPOTS).
      within.push({ ...original, x, y: Math.max(...ys), above: true, below: false }, { ...original, x, y: Math.min(...ys), above: false, below: true });
    }
    return { candidates, within };
  }
  const line = "wire" in zone
    ? { a: { x: zone.wire.a[0], y: zone.wire.a[1] }, b: { x: zone.wire.b[0], y: zone.wire.b[1] } }
    : findDoor(chunks, trap.sceneId, zone.door);
  if (!line) return null;
  candidates.push(original);
  for (const f of fractions) {
    const x = line.a.x + f * (line.b.x - line.a.x);
    const y = line.a.y + f * (line.b.y - line.a.y);
    // Above and below move the pill along view-up after projection. Its
    // pointer stays on the actual wire or door, including diagonal ones.
    add(x, y, true);
    add(x, y, false);
  }
  return { candidates, within };
}

/**
 * The trap names of a scene as Isometric stands them, by trap id, placed
 * together in order of id (LP52-ISO-NAMES-PHONE). Each takes isoTrapNamePill's
 * pick where that covers nothing as it draws: another trap's name placed
 * before it, another trap's squares or badge, a floor link's frame, or what
 * `names` holds, the creatures and their text. Else the first spot of
 * isoNameSpots, centered, leaning, or over its own squares, that covers
 * none of those, and failing that the same with the name cut short, as a
 * creature's name is cut where it has no room (lib/boardText.ts cutName).
 * Where no spot is clear even so, the name is null and hides behind its
 * badge, as it does zoomed out. A name the stand rule lays flat keeps
 * Top-down's spot under the fog. Names with no token text (the default
 * `names`) are the floor link layer's markers (isoTrapNameMarkers).
 */
export function isoTrapNames(g: Grid, sceneId: string, traps: Readonly<Record<string, Trap>>, chunks: Readonly<Record<string, BuildChunk>>, scale: number, dm: boolean, frames: readonly Outline[], iso: IsoGround, view: Box | null, names: IsoNames = { view: isometric(iso.turn), ground: iso.ground, boxes: [], boardPx: iso.boardPx }, linkPills: readonly PillSpec[] = []): Map<string, PillSpec | null> {
  const out = new Map<string, PillSpec | null>();
  const allowed = (p: PillSpec) => pillStands(iso.fog, { ...p, scale, boardPx: iso.boardPx });
  const list = Object.values(traps)
    .filter((t) => t.sceneId === sceneId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const shape = (o: Outline) => {
    const corners = cornersOf(o);
    return { corners, box: outlineBox(corners, iso) };
  };
  const frameShapes = frames.map(shape);
  const squares = list.map((t) => ("cells" in t.zone ? t.zone.cells.map((r) => shape(outlineOf(g, r))) : []));
  const badges = list.map((t) => standingBadge(g, t, chunks, scale, dm, iso));
  // A creature's ring draws its stroke half outside the ellipse its box holds, so a name kept off the box by less still touches it.
  const pad = (boardSizes(scale).ringPx / 2 + 1) / scale;
  const tokens = names.boxes.map((b) => ({ x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad }));
  const placed: Box[] = linkPills.map((p) => drawnBox(p, scale, iso.boardPx, iso, allowed(p), true, view));
  list.forEach((t, i) => {
    const original = trapNamePill(g, t, chunks, scale, iso.boardPx, dm, frames);
    if (!original) return;
    if (!allowed(original)) {
      out.set(t.id, original);
      return;
    }
    const shapes = [...frameShapes, ...squares.flatMap((s, j) => (j === i ? [] : s))];
    const others = badges.flatMap((b, j) => (b && j !== i ? [b] : []));
    const clear = (p: PillSpec, creatures: readonly Box[]) => {
      if (!allowed(p)) return false;
      const box = drawnBox(p, scale, iso.boardPx, iso, true, true, view);
      return shapes.every((s) => !boxesMeet(box, s.box) || !boxCoversOutline(box, s.corners, iso)) && others.every((m) => !boxesMeet(box, m)) && creatures.every((m) => !boxesMeet(box, m)) && placed.every((b) => !boxesMeet(box, b));
    };
    const forms = nameForms(original, scale, iso.boardPx).map((form) => {
      const spots = isoNameSpots(form, g, t, chunks);
      const all = spots ? [...spots.candidates, ...spots.candidates.flatMap(leaning), ...spots.within.flatMap((p) => [p, ...leaning(p)])] : [];
      return [isoTrapNamePill(form, g, t, chunks, names, scale, allowed, frames, iso, view), ...all];
    });
    // Clear of the rings' strokes first, whole or cut, and only then of the creatures' boxes alone, which the nudge keeps a name off and a stroke can touch by a pixel.
    let name: PillSpec | null = null;
    for (const creatures of [tokens, names.boxes]) {
      for (const spots of forms) {
        name = spots.find((p) => clear(p, creatures)) ?? null;
        if (name) break;
      }
      if (name) break;
    }
    out.set(t.id, name);
    if (name) placed.push(drawnBox(name, scale, iso.boardPx, iso, true, true, view));
  });
  return out;
}

/** A trap's badge as Isometric stands it, in view units, or null where it has none. */
function standingBadge(g: Grid, trap: Trap, chunks: Readonly<Record<string, BuildChunk>>, scale: number, dm: boolean, iso: IsoGround): Box | null {
  const at = trapBadgeAt(g, trap, chunks, scale);
  return at ? trapBadgeBox(viewPointOf(iso, at), scale, dm && trap.found) : null;
}

/** The badges of a scene's traps as Isometric stands them, which a floor link's pills keep off (floors/linkMarks.ts placeEnds). */
export function isoTrapBadges(g: Grid, sceneId: string, traps: Readonly<Record<string, Trap>>, chunks: Readonly<Record<string, BuildChunk>>, scale: number, dm: boolean, iso: IsoGround): Box[] {
  return Object.values(traps)
    .filter((t) => t.sceneId === sceneId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((t) => standingBadge(g, t, chunks, scale, dm, iso) ?? []);
}

function boxesMeet(a: Box, b: Box): boolean {
  return Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0);
}

/** A trap's name whole, then cut shorter and shorter, each once, down to its least cut. */
function nameForms(p: PillSpec, scale: number, boardPx: number | null): PillSpec[] {
  const name = p.name?.trim();
  if (!name) return [p];
  const px = pillGeometry({ ...p, scale, boardPx }).fontSize;
  const measure = (text: string, at: number) => measurePill(text, at, theme.font.body);
  const whole = measure(name, px);
  const least = measure(`${[...name].slice(0, MIN_CUT_LETTERS).join("")}…`, px);
  const cuts = [0.6, 0.4].map((f) => Math.max(least, f * whole)).concat(least).flatMap((w) => cutName(name, undefined, w, px, measure) ?? []);
  return [p, ...[...new Set(cuts)].map((cut) => ({ ...p, name: cut }))];
}

const NO_PILLS: readonly PillSpec[] = [];

/** Whether a trap's mark draws its own name: only an isometric tree's does, where the name stands by the stand rule. Top-down, TrapNameLayer draws it. */
export function nameStands(name: PillSpec, iso: IsoGround | null, scale: number): boolean {
  return iso !== null && drawsHere(iso, pillStands(iso.fog, { ...name, scale, boardPx: iso.boardPx }));
}

/** `standing` is the trap's name as the layer places Isometric's together, null where it hides, and undefined where they are not placed so. */
const TrapMark = memo(function TrapMark(props: { trap: Trap; chunks: Readonly<Record<string, BuildChunk>>; scale: number; dm: boolean; iso: IsoGround | null; grid: Grid; frames: readonly Outline[]; badges: ReadonlyMap<string, Box>; bodies: () => readonly Box[]; standing: PillSpec | null | undefined }) {
  const { trap, scale, dm, grid } = props;
  const seen = trap as SeenTrap;
  const look = lookOf(seen, dm);
  const zone = trap.zone;
  const view = useRestView();
  const boardPx = useBoardPx();
  // Top-down's pick is judged in cells, and the rest view is in view units in Isometric, where isoTrapNames reads it by what it draws.
  const original = trapNamePill(grid, trap, props.chunks, scale, boardPx, dm, props.frames, props.iso ? null : view, props.badges, props.bodies);
  const name = props.standing === undefined ? original : props.standing;
  const nameKey = name ? JSON.stringify(name) : "";
  // Keyed on what the name says and where, so a pinch that keeps it shown publishes nothing new.
  usePublishPills(`trap:${trap.id}`, useMemo(() => (name ? [name] : NO_PILLS), [nameKey]));
  const badge = trapBadgeAt(grid, trap, props.chunks, scale);
  const s = 1 / scale;
  let body: ReactNode = null;
  if ("cells" in zone) {
    body = isHex(grid) ? <Hexes grid={grid} rects={zone.cells} look={look} /> : <Squares rects={zone.cells} look={look} />;
  } else if ("wire" in zone) {
    const { a, b } = zone.wire;
    body = (
      <>
        <Line points={[a[0], a[1], b[0], b[1]]} stroke={boardTheme.color.textHalo} opacity={0.5} strokeWidth={look.width + 3} strokeScaleEnabled={false} lineCap="round" />
        <Line points={[a[0], a[1], b[0], b[1]]} stroke={look.color} strokeWidth={look.width + 1} strokeScaleEnabled={false} dash={[8, 5]} lineCap="round" />
        <Circle x={a[0]} y={a[1]} radius={4 * s} fill={look.color} stroke={boardTheme.color.textHalo} strokeWidth={1} strokeScaleEnabled={false} />
        <Circle x={b[0]} y={b[1]} radius={4 * s} fill={look.color} stroke={boardTheme.color.textHalo} strokeWidth={1} strokeScaleEnabled={false} />
      </>
    );
  }
  if (!badge) return null;
  const found = dm && trap.found;
  const iso = props.iso;
  // Top-down draws the badge under the fog, so it stands only where every sub-cell under it is revealed (5.2).
  const badgeHere = drawsHere(iso, iso ? markStands(iso.fog, trapBadgeBox(badge, scale, found)) : true);
  // Top-down draws the name above the fog (TrapNameLayer), so a found trap's name is never cut by fog over ground its zone lies on.
  const nameHere = name !== null && nameStands(name, iso, scale);
  const badgeAt = iso?.place === "upright" ? viewPointOf(iso, badge) : badge;
  return (
    <Group opacity={dm && trap.state === "sprung" ? 0.8 : 1}>
      {iso === null || iso.place === "ground" ? body : null}
      {/* Flat on the ground stage in cells, or standing on the overlay in view units. */}
      {badgeHere ? <Badge x={badgeAt.x} y={badgeAt.y} scale={scale} look={look} found={found} /> : null}
      {nameHere ? <MarkPill {...name} scale={scale} color={look.color} /> : null}
    </Group>
  );
});

/** A zone's squares: one shape for every rectangle, hatched at a fixed spacing on screen, and outlined. */
function Squares(props: { rects: readonly CellRect[]; look: Look; faint?: boolean }) {
  const { rects, look } = props;
  return (
    <>
      {look.fill > 0 || look.hatch > 0 ? (
        <Shape
          listening={false}
          perfectDrawEnabled={false}
          sceneFunc={(ctx: Konva.Context, shape: Konva.Shape) => {
            const px = 1 / (shape.getAbsoluteScale().x || 1);
            const alpha = shape.getAbsoluteOpacity();
            for (const r of rects) {
              ctx.save();
              ctx.beginPath();
              ctx.rect(r.x, r.y, r.w, r.h);
              ctx.clip();
              if (look.fill > 0) {
                ctx.globalAlpha = look.fill * alpha;
                ctx.fillStyle = look.color;
                ctx.fillRect(r.x, r.y, r.w, r.h);
              }
              if (look.hatch > 0) {
                // Diagonal lines a fixed distance apart on screen, so the hatching reads at any zoom.
                ctx.globalAlpha = look.hatch * alpha;
                ctx.strokeStyle = look.color;
                ctx.lineWidth = 1.5 * px;
                const step = HATCH_PX * px;
                ctx.beginPath();
                for (let d = -r.h; d < r.w; d += step) {
                  ctx.moveTo(r.x + d, r.y + r.h);
                  ctx.lineTo(r.x + d + r.h, r.y);
                }
                ctx.stroke();
              }
              ctx.restore();
            }
          }}
        />
      ) : null}
      {rects.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} stroke={look.color} strokeWidth={look.width} strokeScaleEnabled={false} dash={look.dash} listening={false} perfectDrawEnabled={false} opacity={props.faint ? 0.6 : 1} />
      ))}
    </>
  );
}

/**
 * A zone's hexes on a hex scene (docs/design/design-v1-hex-grids.md H2): each
 * rectangle of keys filled and hatched inside its hexes' outline, and the
 * outline drawn, as squares are. A rectangle of hex keys is one joined
 * piece, so each has one outline.
 */
function Hexes(props: { grid: HexGrid; rects: readonly CellRect[]; look: Look; faint?: boolean }) {
  const { grid, rects, look } = props;
  const loops = useMemo(() => rects.map((r) => hexOutline(grid, rectHexes([r]))), [grid, rects]);
  return (
    <>
      {look.fill > 0 || look.hatch > 0 ? (
        <Shape
          listening={false}
          perfectDrawEnabled={false}
          sceneFunc={(ctx: Konva.Context, shape: Konva.Shape) => {
            const px = 1 / (shape.getAbsoluteScale().x || 1);
            const alpha = shape.getAbsoluteOpacity();
            for (const loop of loops) {
              if (loop.length < 6) continue;
              let x0 = Infinity;
              let y0 = Infinity;
              let x1 = -Infinity;
              let y1 = -Infinity;
              ctx.save();
              ctx.beginPath();
              for (let i = 0; i < loop.length; i += 2) {
                const x = loop[i]!;
                const y = loop[i + 1]!;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
                x0 = Math.min(x0, x);
                y0 = Math.min(y0, y);
                x1 = Math.max(x1, x);
                y1 = Math.max(y1, y);
              }
              ctx.closePath();
              ctx.clip();
              if (look.fill > 0) {
                ctx.globalAlpha = look.fill * alpha;
                ctx.fillStyle = look.color;
                ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
              }
              if (look.hatch > 0) {
                ctx.globalAlpha = look.hatch * alpha;
                ctx.strokeStyle = look.color;
                ctx.lineWidth = 1.5 * px;
                const step = HATCH_PX * px;
                const h = y1 - y0;
                ctx.beginPath();
                for (let d = -h; d < x1 - x0; d += step) {
                  ctx.moveTo(x0 + d, y1);
                  ctx.lineTo(x0 + d + h, y0);
                }
                ctx.stroke();
              }
              ctx.restore();
            }
          }}
        />
      ) : null}
      {loops.map((points, i) => (
        <Line key={i} points={points} closed stroke={look.color} strokeWidth={look.width} strokeScaleEnabled={false} dash={look.dash} listening={false} perfectDrawEnabled={false} opacity={props.faint ? 0.6 : 1} />
      ))}
    </>
  );
}

/** The wolf trap in a disc, of one size on screen, with an eye beside it once players found the trap. */
function Badge(props: { x: number; y: number; scale: number; look: Look; found: boolean }) {
  const s = 1 / props.scale;
  const r = (BADGE_PX / 2) * s;
  const k = (ICON_PX * s) / TRAP_ICON_BOX;
  const eye = { x: props.x + r * 1.15, y: props.y - r * 0.85 };
  return (
    <>
      <Circle x={props.x} y={props.y} radius={r} fill={boardTheme.color.overlay} stroke={props.look.color} strokeWidth={1.5} strokeScaleEnabled={false} dash={props.look.dash} />
      <Path data={TRAP_ICON_PATH} x={props.x - (ICON_PX / 2) * s} y={props.y - (ICON_PX / 2) * s} scaleX={k} scaleY={k} fill={props.look.color} />
      {props.found ? (
        <>
          <Circle x={eye.x} y={eye.y} radius={r * 0.6} fill={boardTheme.color.overlay} />
          <Ellipse x={eye.x} y={eye.y} radiusX={r * 0.45} radiusY={r * 0.28} stroke={boardTheme.color.text} strokeWidth={1.2} strokeScaleEnabled={false} />
          <Circle x={eye.x} y={eye.y} radius={r * 0.14} fill={boardTheme.color.text} />
        </>
      ) : null}
    </>
  );
}

/** What the open trap hits, drawn faintly (4.1): its drawn squares, or its area. Its own squares and the creature that set it off need nothing more. */
function TrapHits(props: { trap: Trap; rig: TrapRig; chunks: Readonly<Record<string, BuildChunk>>; scene: Scene; settings: RoomSettings; grid: Grid }) {
  const { rig } = props;
  const outline = useMemo(() => {
    if (typeof rig.hits !== "object" || !("area" in rig.hits)) return null;
    const ctx = contextFrom({ tokens: NO_TOKENS, buildChunks: props.chunks, settings: props.settings }, props.scene);
    return areaOutline({ ...rig.hits.area, sceneId: props.scene.id } as unknown as AreaTemplateInput, ctx);
  }, [rig.hits, props.chunks, props.settings, props.scene]);
  if (typeof rig.hits !== "object") return null;
  if ("cells" in rig.hits) {
    const look = { color: boardTheme.color.danger, fill: 0.1, hatch: 0, dash: [4, 4], width: 1 };
    return isHex(props.grid) ? <Hexes grid={props.grid} rects={rig.hits.cells} look={look} faint /> : <Squares rects={rig.hits.cells} look={look} faint />;
  }
  if (!outline) return null;
  const box = zoneBox(props.grid, props.trap, props.chunks);
  const from = box ? boxCenter(box) : null;
  const o = rig.hits.area.origin;
  return (
    <>
      <OutlineShape outline={outline} color={boardTheme.color.danger} widthPx={1.5} dash={[6, 4]} opacity={0.8} fill={boardTheme.color.dangerTint} />
      {from ? <Line points={[from.x, from.y, o.x, o.y]} stroke={boardTheme.color.danger} strokeWidth={1} strokeScaleEnabled={false} dash={[2, 4]} opacity={0.6} listening={false} /> : null}
    </>
  );
}

/** The zone being drawn with the Trap tool: on hexes the hexes of its keys. */
function Draft(props: { draft: TrapDraft; scale: number; grid: Grid }) {
  const { draft, grid } = props;
  const s = 1 / props.scale;
  if ("rect" in draft && isHex(grid)) return <Hexes grid={grid} rects={[draft.rect]} look={{ color: boardTheme.color.danger, fill: 0.25, hatch: 0, dash: [6, 4], width: 2 }} />;
  if ("rect" in draft) {
    const r = draft.rect;
    return <Rect x={r.x} y={r.y} width={r.w} height={r.h} fill={boardTheme.color.danger} opacity={0.25} stroke={boardTheme.color.danger} strokeWidth={2} strokeScaleEnabled={false} dash={[6, 4]} listening={false} />;
  }
  const { a, b } = draft.wire;
  return (
    <>
      <Line points={[a[0], a[1], b[0], b[1]]} stroke={boardTheme.color.danger} strokeWidth={3} strokeScaleEnabled={false} dash={[8, 5]} lineCap="round" listening={false} />
      <Circle x={a[0]} y={a[1]} radius={5 * s} fill={boardTheme.color.danger} listening={false} />
      <Circle x={b[0]} y={b[1]} radius={5 * s} fill={boardTheme.color.danger} listening={false} />
    </>
  );
}
