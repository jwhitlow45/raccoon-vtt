import { keys } from "../keys.ts";
import { LIMITS } from "../limits.ts";
import type { MapPhase, PhaseGrid, Scene, SceneMap } from "../model.ts";
import type { ImageSize, MapPhaseInput, OpOf, PhaseChange } from "../protocol.ts";
import { HEX_ORIGIN, hexOriginBefore } from "../rules/grid.ts";
import { patchedVision } from "./sceneVision.ts";
import { gone, invalid, type Tx } from "./tx.ts";

/**
 * Map phases (docs/design/design-v1-maps-vision.md section 3.4): one scene, several
 * images, the same grid. `Scene.map` is always the active phase's image, so
 * nothing that draws, projects or exports the map knows phases exist.
 *
 * The grid is kept once, in `phaseGrid`, in the pixels of a reference size
 * stored there. Each phase's grid is that reference scaled by the phase's
 * width over the reference width, one multiplication, so reordering,
 * replacing or removing phases never moves the grid off its cells.
 */

export const NOT_SAME_SHAPE = "This image is not the same shape as the map, so the grid would not line up.";
export const TOO_SMALL = "This image is too small for the map's grid.";
export const GRID_DOES_NOT_FIT = "That grid would not fit every phase of this map.";

/** The refusals of a change made on a map that changed meanwhile (docs/design/design-v1-two-at-once.md 12). */
export const PHASE_WORDS = {
  gone: "That phase was removed.",
  last: "A map keeps its last phase.",
  moved: "The order changed as you pressed.",
  switches: "The map would switch to another phase now.",
  noImage: "That map image was removed.",
  full: `A map can have at most ${LIMITS.phasesPerScene} phases.`,
  otherShape: "The map has an image of another shape now.",
  gridMisfit: "That grid does not fit the map's image now.",
} as const;

/** What a map's image is called as the first phase of its list. */
export const FIRST_PHASE_NAME = "Day";

/**
 * The bounds the protocol puts on a map's grid (`sceneMap` in
 * shared/protocol.ts), so every stored calibration imports again. The
 * client's checks import these rather than keep copies.
 */
export const MIN_CELL_PX = 1;
export const MAX_CELL_PX = 16_384;
export const MAX_ORIGIN_PX = 100_000;

type Grid = Pick<SceneMap, "cellPx" | "originPx">;

/** A grid in the pixels of an image `scale` times as wide: one multiplication. */
export function scaledBy({ cellPx, originPx }: Grid, scale: number): Grid {
  return { cellPx: cellPx * scale, originPx: { x: originPx.x * scale, y: originPx.y * scale } };
}

/** The reference grid scaled to an image of this width. */
function scaledGrid(grid: PhaseGrid, widthPx: number): Grid {
  return scaledBy(grid, widthPx / grid.refWidthPx);
}

/** Whether two images show the same picture at two sizes. Each is rounded to whole pixels, so the smaller one's height may be a pixel off. */
export function sameShape(a: ImageSize, b: ImageSize): boolean {
  const [small, large] = a.widthPx <= b.widthPx ? [a, b] : [b, a];
  return Math.abs((small.widthPx * large.heightPx) / large.widthPx - small.heightPx) <= 1;
}

/**
 * The active image a phase gives the map: its own asset and size, with the
 * reference grid scaled to it, and its video if it has one. So the map's
 * video is always the showing phase's, the only one players receive
 * (docs/design/design-v1-animated-maps.md 7).
 */
export function phaseMap(grid: PhaseGrid, phase: Pick<MapPhase, "assetId" | "widthPx" | "heightPx" | "video">): SceneMap {
  const map: SceneMap = { assetId: phase.assetId, widthPx: phase.widthPx, heightPx: phase.heightPx, ...scaledGrid(grid, phase.widthPx) };
  if (phase.video !== undefined) map.video = phase.video;
  return map;
}

export function gridFits(map: Grid): boolean {
  const { cellPx, originPx } = map;
  return cellPx >= MIN_CELL_PX && cellPx <= MAX_CELL_PX && Math.abs(originPx.x) <= MAX_ORIGIN_PX && Math.abs(originPx.y) <= MAX_ORIGIN_PX;
}

/**
 * Why an image cannot be a phase of this grid, or null when it can. Its
 * height, computed from its width at the reference's aspect ratio, must be
 * within a pixel of its own: canonical sizes are rounded to whole pixels,
 * which a tolerance in pixels follows and a percentage does not.
 */
export function phaseProblem(grid: PhaseGrid, size: Pick<MapPhase, "widthPx" | "heightPx">): string | null {
  const expected = (size.widthPx * grid.refHeightPx) / grid.refWidthPx;
  if (Math.abs(expected - size.heightPx) > 1) return NOT_SAME_SHAPE;
  return gridFits(scaledGrid(grid, size.widthPx)) ? null : TOO_SMALL;
}

/** The scene's calibration, or the one its current map would start. */
export function gridOf(scene: Scene & { map: SceneMap }): PhaseGrid {
  if (scene.phaseGrid) return scene.phaseGrid;
  const { widthPx, heightPx, cellPx, originPx } = scene.map;
  return { refWidthPx: widthPx, refHeightPx: heightPx, cellPx, originPx };
}

function activePhase(scene: Scene): MapPhase | undefined {
  return scene.phases?.find((p) => p.id === scene.phaseId);
}

/**
 * The scene showing a phase it switched to: a phase with a light level
 * gives it to the scene's vision, so Night can make the scene dark
 * (docs/design/design-v1-maps-vision.md 4.3.8), and one without leaves the level
 * as it was. Every way the showing phase changes applies it the same way: a
 * switch, the list losing the showing phase, and an import whose showing
 * phase's image did not come through. The level a phase gives turns Time of
 * day off, or the clock would take it back.
 */
export function withPhaseLight(scene: Scene, phase: Pick<MapPhase, "light">): Scene {
  if (phase.light === undefined) return scene;
  // A per-player scene stays one, whatever the phase does to its light (docs/design/design-v1-per-player-vision.md 6.7).
  return { ...scene, vision: patchedVision(scene.vision, { light: phase.light, byClock: false }) };
}

/**
 * `scene.update { phases }`: the whole list. A scene's first list takes its
 * grid reference from the map it has then. The active phase stays active
 * while it is listed, and its image may have been replaced. Otherwise the
 * first phase becomes active, with its light level as a switch gives it
 * (withPhaseLight). A light level the list sets on the showing phase
 * applies at once, and taking it away leaves the scene's level as it is.
 */
export function withPhases(scene: Scene, phases: MapPhaseInput[]): Scene {
  if (!scene.map) throw invalid("the scene has no map to add phases to");
  const grid = gridOf({ ...scene, map: scene.map });
  for (const phase of phases) {
    const problem = phaseProblem(grid, phase);
    if (problem) throw invalid(problem);
  }
  const list: MapPhase[] = phases.map((p) => {
    const phase: MapPhase = { id: p.id, name: p.name, assetId: p.assetId, widthPx: p.widthPx, heightPx: p.heightPx };
    if (p.light !== undefined) phase.light = p.light;
    if (p.video !== undefined) phase.video = p.video;
    return phase;
  });
  const active = list.find((p) => p.id === scene.phaseId) ?? list[0]!;
  const next: Scene = { ...scene, phases: list, phaseId: active.id, phaseGrid: grid, map: phaseMap(grid, active) };
  // A first list names the image already showing, so the scene keeps its light until the showing phase or its light
  // level changes. A level set on the showing phase applies at once, as switching to it would apply it.
  if (scene.phaseId === undefined) return next;
  if (active.id !== scene.phaseId || active.light !== activePhase(scene)?.light) return withPhaseLight(next, active);
  return next;
}

/**
 * The phases a scene has. A map with no list yet has one: its image, under
 * the scene's own id, so the first changes of two DMs meet in one list. No
 * phases without a map.
 */
export function phasesOf(scene: Scene): MapPhase[] {
  if (scene.phases && scene.phases.length > 0) return scene.phases;
  if (!scene.map) return [];
  const { assetId, widthPx, heightPx, video } = scene.map;
  return [{ id: scene.id, name: FIRST_PHASE_NAME, assetId, widthPx, heightPx, ...(video ? { video } : {}) }];
}

/** The scene with its list of phases stored, as a change to one needs it. */
function withList(scene: Scene): Scene {
  if (scene.phases) return scene;
  if (!scene.map) throw invalid(PHASE_WORDS.noImage);
  return withPhases(scene, phasesOf(scene));
}

/**
 * `scene.update { phase }`: one change, put into the list that stands there,
 * so two DMs who change different things keep both (docs/design/design-v1-two-at-once.md
 * 2.2). The scene itself where the change is done already.
 */
export function changePhases(scene: Scene, change: PhaseChange): Scene {
  const listed = withList(scene);
  const phases = changedList(listed.phases ?? [], listed.phaseId, change);
  return phases === null ? scene : withPhases(listed, phases);
}

/** The list after one change, or null where it stands so already. */
function changedList(phases: readonly MapPhase[], shows: string | undefined, change: PhaseChange): MapPhaseInput[] | null {
  if ("add" in change) {
    if (phases.length >= LIMITS.phasesPerScene) throw invalid(PHASE_WORDS.full);
    if (phases.some((p) => p.id === change.add.id)) throw invalid("that phase is in the list already");
    return [...phases, change.add];
  }
  if ("swap" in change) {
    const [upper, lower] = change.swap.map((id) => phases.find((p) => p.id === id));
    if (!upper || !lower) throw invalid(PHASE_WORDS.gone);
    const apart = phases.indexOf(lower) - phases.indexOf(upper);
    if (apart === -1) return null;
    if (apart !== 1) throw invalid(PHASE_WORDS.moved);
    return phases.map((p) => (p === upper ? lower : p === lower ? upper : p));
  }
  if ("remove" in change) {
    const left = phases.filter((p) => p.id !== change.id);
    if (left.length === phases.length) return null;
    if (left.length === 0) throw invalid(PHASE_WORDS.last);
    if (change.id === shows && left[0]!.id !== change.to) throw invalid(PHASE_WORDS.switches);
    return left;
  }
  const phase = phases.find((p) => p.id === change.id);
  if (!phase) throw invalid(PHASE_WORDS.gone);
  const { light: was, ...rest } = phase;
  const light = change.set.light === undefined ? was : (change.set.light ?? undefined);
  const next = { ...rest, name: change.set.name ?? phase.name, ...(light === undefined ? {} : { light }) };
  return phases.map((p) => (p === phase ? next : p));
}

/**
 * Every op that stores phases checks them, so this refusal is for a scene
 * no op made, such as one a hand-made backup brought in: a switch never
 * writes a map the protocol would refuse. For the same reason it refuses a
 * map whose origin lies before the image on a hex scene, as every other op
 * that writes a map does (reducer/room.ts onHexGrid, D-261026-8).
 */
export function sceneSetPhase(tx: Tx, op: OpOf<"scene.setPhase">): void {
  const scene = tx.scene(op.sceneId);
  const phase = scene.phases?.find((p) => p.id === op.phaseId);
  if (!scene.phaseGrid || !phase) throw gone("phase");
  if (phase.id === scene.phaseId) return;
  const problem = phaseProblem(scene.phaseGrid, phase);
  if (problem) throw invalid(problem);
  const next = withPhaseLight({ ...scene, phaseId: phase.id, map: phaseMap(scene.phaseGrid, phase) }, phase);
  if (hexOriginBefore(next)) throw invalid(HEX_ORIGIN);
  tx.write(keys.scene(scene.id), next);
}

/**
 * `scene.setMap` on a scene with phases: a new image replaces the active
 * phase's, or from change format 80 that of the phase it names, whichever
 * shows, on the reference grid, so it must have the reference's shape.
 * The new map's video replaces the phase's too, and a map without one
 * leaves the phase a still, as Use the still only does
 * (docs/design/design-v1-animated-maps.md 4.2). No map at all removes
 * every phase with their grid.
 */
export function setMapWithPhases(scene: Scene, map: SceneMap | null, phaseId?: string): Scene {
  if (map === null) {
    const { map: _map, phases: _phases, phaseId: _phaseId, phaseGrid: _grid, ...rest } = scene;
    return rest;
  }
  const listed = phaseId === undefined ? scene : withList(scene);
  const phase = phaseId === undefined ? activePhase(listed) : listed.phases?.find((p) => p.id === phaseId);
  if (phaseId !== undefined && !phase) throw invalid(PHASE_WORDS.gone);
  if (!listed.phaseGrid || !phase) return { ...scene, map };
  const { video: _video, ...still } = phase;
  const replaced: MapPhase = { ...still, assetId: map.assetId, widthPx: map.widthPx, heightPx: map.heightPx };
  if (map.video !== undefined) replaced.video = map.video;
  const problem = phaseProblem(listed.phaseGrid, replaced);
  if (problem) throw invalid(problem);
  const phases = (listed.phases ?? []).map((p) => (p === phase ? replaced : p));
  return { ...listed, phases, ...(phase.id === listed.phaseId ? { map: phaseMap(listed.phaseGrid, replaced) } : {}) };
}

/**
 * `scene.setGrid` on a map without phases: the grid as sent, or from change
 * format 80 scaled from the image it was lined up on (`of`) to the one the
 * map has now, so the map keeps the squares the DM saw. An image of another
 * shape can't have them, and a grid out of a map's bounds is none an export
 * could bring back.
 */
export function setGridOnMap(map: SceneMap, grid: Grid & { of?: ImageSize | undefined }): SceneMap {
  if (!grid.of) return { ...map, cellPx: grid.cellPx, originPx: grid.originPx };
  if (!sameShape(grid.of, map)) throw invalid(PHASE_WORDS.otherShape);
  const next = { ...map, ...scaledBy(grid, map.widthPx / grid.of.widthPx) };
  if (!gridFits(next)) throw invalid(PHASE_WORDS.gridMisfit);
  return next;
}

/**
 * `scene.setGrid` on a scene with phases: the grid the DM lined up on the
 * active image, or on the one `of` names, converted into reference pixels
 * by that image's width over the reference width. A grid that would leave any phase outside the
 * protocol's bounds is refused, so every stored calibration stays valid.
 * The reference grid itself is not held to them: no image need have the
 * reference's size any more.
 */
export function setGridWithPhases(scene: Scene, grid: Grid & { of?: ImageSize | undefined }): Scene {
  const active = activePhase(scene);
  if (!scene.map || !scene.phaseGrid || !active) throw invalid("the scene has no map to align");
  const { refWidthPx, refHeightPx } = scene.phaseGrid;
  if (grid.of && !sameShape(grid.of, { widthPx: refWidthPx, heightPx: refHeightPx })) throw invalid(PHASE_WORDS.otherShape);
  const next: PhaseGrid = { ...scene.phaseGrid, ...scaledBy(grid, refWidthPx / (grid.of ?? active).widthPx) };
  if ((scene.phases ?? []).some((p) => phaseProblem(next, p) !== null)) throw invalid(GRID_DOES_NOT_FIT);
  return { ...scene, phaseGrid: next, map: phaseMap(next, active) };
}
