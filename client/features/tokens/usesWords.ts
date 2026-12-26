import type { Character, ClassResource } from "#shared/model.ts";
import { dayLeft, LEGENDARY_ACTIONS, LEGENDARY_RESISTANCE, type UseRow } from "../combat/logic.ts";
import { left } from "../resources/logic.ts";
import { dieRows } from "../slots/logic.ts";

/** The first two parts whole, and how many more there are. */
function firstTwo(parts: readonly string[]): string {
  return [...parts.slice(0, 2), ...(parts.length > 2 ? [`${parts.length - 2} more`] : [])].join(", ");
}

/** What is left of the first two class resources, for the folded line of Uses and rest: "Rage 2/3, Ki 4/5, 1 more". */
export function usesWords(resources: readonly Pick<ClassResource, "name" | "max" | "used">[] | undefined): string {
  if (!resources || resources.length === 0) return "No class resources yet";
  return firstTwo(resources.map((r) => `${r.name} ${left(r)}/${r.max}`));
}

/**
 * A character's folded line of Uses and rest: its level and what is left of
 * its Hit Dice, "Level 5, 2 of 5 Hit Dice". With no classes, or the dice
 * hidden on this device, its class resources stand in their place.
 */
export function characterUsesWords(character: Pick<Character, "level" | "classes" | "spent" | "resources">, shown: { hitDice: boolean; classResources: boolean }): string | undefined {
  const dice = shown.hitDice ? dieRows(character) : [];
  const sum = (key: "left" | "max") => dice.reduce((n, row) => n + row[key], 0);
  const spent = dice.length > 0 ? `${sum("left")} of ${sum("max")} Hit Dice` : shown.classResources && (character.resources?.length ?? 0) > 0 ? usesWords(character.resources) : "";
  const parts = [character.level !== undefined ? `Level ${character.level}` : "", spent].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  return shown.classResources ? usesWords(character.resources) : undefined;
}

/** What changes most in a fight comes first: Legendary Actions, then what recharges. */
const ROW_ORDER = (row: UseRow): number => (row.kind === "legendary" ? 0 : row.kind === "ability" ? (row.use.kind === "recharge" ? 1 : 2) : row.kind === "resist" ? 3 : 4);

function rowWords(row: UseRow): string | null {
  switch (row.kind) {
    case "legendary":
      return `${LEGENDARY_ACTIONS} ${row.left}/${row.max}`;
    case "resist":
      return `${LEGENDARY_RESISTANCE} ${row.left}/${row.max}`;
    case "ability":
      return row.use.kind === "day" ? `${row.use.name} ${dayLeft(row.use, row.mark)}/${row.use.max}` : `${row.use.name} ${row.mark ? "used" : "ready"}`;
    case "other":
      return `${row.mark.name} used`;
    case "regeneration":
      return "Regeneration";
    case "skipped":
      return null;
  }
}

/** The same for a creature with no character, from its stat block: "Legendary Actions 2/3, Fire Breath ready, 1 more". Null with nothing to say. */
export function creatureUsesWords(rows: readonly UseRow[]): string | null {
  const words = [...rows].sort((a, b) => ROW_ORDER(a) - ROW_ORDER(b)).flatMap((row) => rowWords(row) ?? []);
  return words.length === 0 ? null : firstTwo(words);
}
