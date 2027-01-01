import { rollsCritical } from "./dice/roll.ts";
import { linesOfRoll } from "./landings.ts";
import type { LogEntry } from "./model.ts";

/**
 * One critical hit doubles one damage roll
 * (docs/design/design-v1-one-roll-once.md 14). A damage line keeps the
 * `batch` of the attack it spent, which only a DM and its roller are told,
 * and everything here reads a log as its viewer holds it, so the page asks
 * it of its confirmed log and the room of the sender's own.
 */

/**
 * The attack on a line, by its `batch`, where its die hits critically and
 * its damage is still to be rolled apart, or null. An attack made for
 * several creatures at once rolls its own damage, a critical hit's too. A
 * save, an initiative roll and one against a DC are no attacks, and neither
 * is damage, whose d20 can show a 20 as well: its type, its critical rule or
 * the attack it spent says so. A check or a Death Save looks like an attack
 * here, and the page names neither, since it knows its rows.
 */
export function criticalAttack(line: LogEntry | null | undefined): string | null {
  const data = line?.data;
  if (data?.type !== "dice" || data.rolls.length !== 1 || (data.part ?? 0) !== 0 || data.dc !== undefined || data.spent !== undefined) return null;
  const roll = data.rolls[0]!;
  if (roll.save !== undefined || roll.initiative || roll.type !== undefined || roll.crit !== undefined) return null;
  return rollsCritical(roll) ? (data.batch ?? null) : null;
}

/** Whether a damage line of the log spent the critical hit of the attack with this `batch`. */
export function criticalSpent(log: readonly LogEntry[], batch: string): boolean {
  return linesOfRoll(log, batch).damage.length > 0;
}

/** The refusals of a damage roll whose critical hit was spent, and of one whose attack is not in its sender's log. Nothing was drawn. A page knows a refusal by its words. */
export const CRITICAL_SPENT = "Damage was already rolled for that critical hit, so nothing was rolled.";
export const ATTACK_TOO_OLD = "That attack is too old to check, so nothing was rolled.";
