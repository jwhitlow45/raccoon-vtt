import { LIMITS } from "#shared/limits.ts";
import type { MapPhase, MapVideo, PhaseGrid, Scene } from "#shared/model.ts";
import { MAX_NAME, type PhaseChange } from "#shared/protocol.ts";
import { NOT_SAME_SHAPE, PHASE_WORDS, phaseProblem, phasesOf, TOO_SMALL } from "#shared/reducer/phases.ts";
import { cutText } from "#shared/storable.ts";

/**
 * The phase list the Scenes panel edits (docs/design/design-v1-maps-vision.md
 * section 3.4). Each edit goes as the one change it is, which the room puts
 * into the list that stands there, so two DMs can work on one list
 * (docs/design/design-v1-two-at-once.md 2.2). Every edit here is a pure
 * function from the scene to that change. Which image fits is the reducer's
 * own `phaseProblem` (shared/reducer/phases.ts), run here first so the DM
 * reads why an image does not fit beside the button, before an op is sent.
 */

export { NOT_SAME_SHAPE, phaseProblem, TOO_SMALL };

/** The phase showing now. A scene without a stored list shows its only phase. */
export function activePhaseId(scene: Scene, phases: readonly MapPhase[]): string | undefined {
  return scene.phaseId ?? phases[0]?.id;
}

/**
 * Whether a scene still shows the phase it did at `before`, for work that
 * took a while and lands on the one that shows (D-261231-957). A phase
 * whose list is gone shows no more. A map without a list had no phase id
 * yet, so in the list it gets its phase is the one with its image, and its
 * video where it has one, wherever that stands by now. Two animated phases
 * can share a still. Two alike in both leave it open which one it was.
 */
export function samePhaseShows(before: Scene, now: Scene): boolean {
  if (before.phaseId !== undefined || !now.phases) return now.phaseId === before.phaseId;
  const its = now.phases.filter((p) => p.assetId === before.map?.assetId && p.video?.assetId === before.map?.video?.assetId);
  return its.length === 1 && its[0]!.id === now.phaseId;
}

/**
 * The grid every phase is aligned by: the stored reference, or the one the
 * current map would start when the scene first gets phases.
 */
export function referenceGrid(scene: Scene): PhaseGrid | null {
  if (scene.phaseGrid) return scene.phaseGrid;
  if (!scene.map) return null;
  const { widthPx, heightPx, cellPx, originPx } = scene.map;
  return { refWidthPx: widthPx, refHeightPx: heightPx, cellPx, originPx };
}

export function canAddPhase(phases: readonly MapPhase[]): boolean {
  return phases.length < LIMITS.phasesPerScene;
}

/** A phase name as the protocol takes it: one trimmed line, never empty. */
export function cleanPhaseName(name: string, fallback: string): string {
  // Control and text direction characters are refused by the protocol, so they go before trimming.
  const line = name.replace(/[\p{Cc}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, " ").trim();
  const cut = cutText(line, MAX_NAME).trim();
  return cut.length > 0 ? cut : fallback;
}

/** The phase a new image makes, as the change that adds it at the end. */
export function addPhase(scene: Scene, image: { assetId: string; widthPx: number; heightPx: number; name: string; video?: MapVideo }, newId: () => string): { add: MapPhase } | { problem: string } {
  const grid = referenceGrid(scene);
  if (!grid) return { problem: "Add a map image first." };
  const phases = phasesOf(scene);
  if (!canAddPhase(phases)) return { problem: PHASE_WORDS.full };
  const problem = phaseProblem(grid, image);
  if (problem) return { problem };
  return {
    add: {
      id: newId(),
      name: cleanPhaseName(image.name, `Phase ${phases.length + 1}`),
      assetId: image.assetId,
      widthPx: image.widthPx,
      heightPx: image.heightPx,
      ...(image.video ? { video: image.video } : null),
    },
  };
}

/**
 * One phase's new name, or null when nothing changes. A phase that is gone
 * by the time its name saves is sent too: the room refuses it and the DM
 * reads why.
 */
export function renamePhase(scene: Scene, phaseId: string, name: string): PhaseChange | null {
  const was = phasesOf(scene).find((p) => p.id === phaseId)?.name ?? "";
  const next = cleanPhaseName(name, was);
  return next === was ? null : { id: phaseId, set: { name: next } };
}

/** One phase moved up (-1) or down (+1), as the swap with its neighbor there, or null at either end. */
export function movePhase(scene: Scene, phaseId: string, delta: -1 | 1): PhaseChange | null {
  const phases = phasesOf(scene);
  const i = phases.findIndex((p) => p.id === phaseId);
  const other = phases[i + delta];
  if (i < 0 || !other) return null;
  return { swap: delta < 0 ? [other.id, phaseId] : [phaseId, other.id] };
}

/** The phase the map switches to as the one showing is removed: the first one left (removePhase). Undefined for a phase that is not showing, whose going changes nothing on the map. */
export function removingSwitchesTo(phases: readonly MapPhase[], phaseId: string, showing: boolean): MapPhase | undefined {
  return showing ? phases.find((p) => p.id !== phaseId) : undefined;
}

/**
 * One phase removed, with the phase its question said the map switches to,
 * or null when it is the last one: removing the map's only image is
 * removing the map, which the map image's own Remove does.
 */
export function removePhase(scene: Scene, phaseId: string): PhaseChange | null {
  const phases = phasesOf(scene);
  if (phases.length <= 1 || !phases.some((p) => p.id === phaseId)) return null;
  return { id: phaseId, remove: true, to: removingSwitchesTo(phases, phaseId, phaseId === activePhaseId(scene, phases))?.id ?? null };
}
