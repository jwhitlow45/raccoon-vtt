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
 * The phase an image is for that was picked while the scene stood as
 * `before`: the one that showed then, whichever shows by now. Undefined
 * for a map with no list, and null where that phase is gone.
 *
 * A map that had no list then has its first phase under the scene's id. A
 * page from before change format 80 starts a list with an id of its own,
 * and there the phase is the one with the map's image, and its video where
 * it has one. Two animated phases can share a still, and two alike in both
 * leave it open which one it was.
 */
export function phasePickedFor(before: Scene, now: Scene): string | undefined | null {
  if (!now.phases) return before.phaseId === undefined || (before.phaseId === now.id && now.map) ? undefined : null;
  const id = before.phaseId ?? now.id;
  if (now.phases.some((p) => p.id === id)) return id;
  if (before.phaseId !== undefined) return null;
  const its = now.phases.filter((p) => p.assetId === before.map?.assetId && p.video?.assetId === before.map?.video?.assetId);
  return its.length === 1 ? its[0]!.id : null;
}

/** Why an image was not put on the map, for its upload's row. The room's own refusal says it shorter (PHASE_WORDS). */
export const PICKED_PHASE_GONE = "The phase it was picked for was removed, so no image was replaced. The new one is in the Library.";

/** What came of an image for a phase that does not show, where the map looks as it did. */
export function hiddenPhaseLanded(phase: string, shows: string): string {
  return `${phase} has its new image. The map still shows ${shows}.`;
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
