import type { Character, PcRoll } from "#shared/model.ts";
import { classText } from "../slots/logic.ts";
import { setupSheetShown } from "./characterPage.ts";
import { pcBlockSummary } from "./creatureKind.ts";

/*
 * What a new character still needs before a fight, in the order each part
 * helps the next: its classes, its stat block, its attacks and its class
 * resources. The one list of these steps, which any surface that offers them
 * draws from. A step only opens the editor that fills it in. It never fills
 * in a class, a score, HP or a roll nobody gave.
 */

export type SetupStepId = "classes" | "statBlock" | "attacks" | "resources";

/** Marks a step's button and the same one further down the page as one action (`data-rvtt-action`), which the check of control names asks of two buttons with one name. */
export const setupAction = (step: SetupStepId, characterId: string): string => `setup-${step}:${characterId}`;

/** The parts this device shows, of those the steps belong to or name. */
export type SetupShown = { classResources: boolean; spellSlots: boolean; hitDice: boolean; ddb: boolean };

export type SetupStep = {
  id: SetupStepId;
  title: string;
  /** What fills it in, and what it is for. */
  help: string;
  /** What the character holds for it, or null while it is open. */
  done: string | null;
  /** The button that opens its editor, or null for a done step and for one that waits for another. */
  button: string | null;
  /** The list stays on show while this step is open. */
  holds: boolean;
};

/** What a step reads on a character whose numbers live on the sheet it links to, where nothing needs typing here. */
export const ON_ITS_SHEET = "On its sheet";

const MOST_NAMES = 3;

/** "Longsword, Fire Bolt and 2 more". */
function namesLine(names: readonly string[]): string {
  if (names.length <= MOST_NAMES) return names.join(", ");
  return `${names.slice(0, MOST_NAMES - 1).join(", ")} and ${names.length - MOST_NAMES + 1} more`;
}

type Setup = Pick<Character, "classes" | "level" | "stats" | "resources" | "actor">;

/** The block's own level line, which a shape taken over it would hide. */
function blockLine(character: Setup): string {
  const { srdId: _shape, ...actor } = character.actor;
  return pcBlockSummary({ ...character, actor });
}

/** A roll to hit or harm someone with. Another roll may be one too, as a pasted Breath Weapon is with its save, or none, as Bardic Inspiration's die. */
const isAttack = (r: PcRoll): boolean => r.kind !== "other" || r.attack !== undefined || r.save !== undefined;

export function setupSteps(character: Setup, shown: SetupShown): SetupStep[] {
  const { classes = [], stats, resources = [] } = character;
  const attacks = stats?.rolls.filter(isAttack) ?? [];
  const elsewhere = character.actor.sheetUrl ? ON_ITS_SHEET : null;
  const steps: SetupStep[] = [];
  const step = (s: SetupStep) => void steps.push(s.done === null ? s : { ...s, button: null });
  if (setupSheetShown({ kind: "classes" }, shown)) {
    step({
      id: "classes",
      title: "Classes",
      help: "Spell slots, Hit Point Dice and class resources come from them.",
      done: classes.length > 0 ? classes.map((c) => classText(c)).join(", ") : null,
      button: "Add your classes",
      holds: true,
    });
  }
  step({
    id: "statBlock",
    title: "Stat block",
    help: `Scores, saves and skills. Fill it from ${shown.ddb ? "D&D Beyond or " : ""}pasted text, or type it.`,
    done: stats ? blockLine(character) : elsewhere,
    button: "Add a stat block",
    holds: true,
  });
  step({
    id: "attacks",
    title: "Attacks",
    // A weapon saved into a block that is not there yet would save six scores of 10 with it, and every check would then roll a +0 nobody gave.
    help: `Weapons and spells you roll on your turn.${stats ? "" : " Add the stat block first."}`,
    done: attacks.length > 0 ? namesLine(attacks.map((r) => r.name)) : elsewhere,
    button: stats ? "Add a weapon" : null,
    holds: true,
  });
  if (setupSheetShown({ kind: "resource", mode: { kind: "add" } }, shown)) {
    step({
      id: "resources",
      title: "Class resources",
      help: "Rage, Second Wind and the like, picked by your classes and level.",
      done: resources.length > 0 ? namesLine(resources.map((r) => r.name)) : null,
      button: "Add a class resource",
      // Some classes have none at their level, so this step alone never keeps the list.
      holds: false,
    });
  }
  return steps;
}

/** Whether the steps still show: one that holds the list is open. */
export function setupOpen(steps: readonly SetupStep[]): boolean {
  return steps.some((s) => s.holds && s.done === null);
}

/** "1 of 4 done". */
export function setupSummary(steps: readonly SetupStep[]): string {
  return `${steps.filter((s) => s.done !== null).length} of ${steps.length} done`;
}
