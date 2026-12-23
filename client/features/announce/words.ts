import type { LogNames } from "#shared/logText.ts";
import type { LifeState, RoomState } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import { labelsOf } from "../../state/labels.ts";
import type { You } from "../../state/types.ts";

/** "Goblin 2 moved to D6." with what is left of this device's own turn, "Thorn moved to F5. 5 ft left." */
export function moveText(name: string, where: string, left?: string | null): string {
  return `${name} moved to ${where}.${left ? ` ${left}.` : ""}`;
}

/** An `elevation` change alone: "Thorn is now 10 ft up.", "Thorn is back on the ground." */
export function heightText(name: string, elevation: number): string {
  if (elevation > 0) return `${name} is now ${elevation} ft up.`;
  if (elevation < 0) return `${name} is now ${-elevation} ft down.`;
  return `${name} is back on the ground.`;
}

export function moreLinesText(n: number): string {
  return `And ${n} more in the Log.`;
}

export function manyMovesText(n: number): string {
  return `${n} tokens moved.`;
}

/**
 * The lasting notice for the owner whose character is not on their feet
 * (FE-10): its bold first sentence, then the rest. `row` is whether the
 * character has a row in the encounter this device holds, which alone gets
 * the Death save card at its turn start.
 */
export function noticeWords(name: string, life: Exclude<LifeState, "alive">, row: boolean): { lead: string; rest: string } {
  switch (life) {
    case "dying":
      return {
        lead: `${name} is dying.`,
        rest: `${name} has 0 HP and is unconscious.${row ? ` You roll a death save at the start of each of ${name}'s turns.` : ""} Healing brings ${name} back.`,
      };
    case "stable":
      return { lead: `${name} is stable.`, rest: `${name} has 0 HP and is unconscious, with no more death saves. Healing brings ${name} back.` };
    case "dead":
      return { lead: `${name} is dead.`, rest: "Talk with your DM about what happens next." };
  }
}

/**
 * Where focus lands on the map's focus target: the scene, how its columns
 * and rows run, and where the list of what is on it opens. `key` is the
 * Outliner's key where this device names keys, else null.
 */
export function mapDescription(scene: string, frame: string, outliner: { key: string | null } | null): string {
  const where = outliner ? ` The Outliner${outliner.key ? ` (${outliner.key})` : ""} lists what is on it.` : "";
  return `${scene}. ${frame}${where}`;
}

/**
 * The names the announcer reads lines with, made as the Log makes its own
 * (panels/LogPanel.tsx): the state's records, the device's label map, the
 * trap names and the player's own kept names, so a spoken line is the
 * Log's very line (names.md N5, N7). The viewer goes with them, so an HP
 * line never names a source a player's Log leaves out as out of their view.
 */
export function announceNames(state: RoomState & { meta: ProjectedState["meta"] }, you: You | null, known: ReadonlyMap<string, string>): LogNames {
  return {
    members: state.members ?? {},
    tokens: state.tokens ?? {},
    characters: state.characters ?? {},
    handouts: state.handouts ?? {},
    encounter: state.encounter ?? null,
    tokenLabels: labelsOf({ view: state, you }),
    traps: state.traps ?? {},
    known,
    ...(you ? { viewer: { memberId: you.memberId, role: you.role } } : {}),
  };
}
