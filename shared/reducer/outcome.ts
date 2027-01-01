import type { OpOf } from "../protocol.ts";
import { actorHp, effectAdd, effectRemove, keptRoll } from "./actors.ts";
import { ASK_CLOSED } from "../permissions.ts";
import { closeCast } from "./casts.ts";
import { settleTrapOutcome } from "./traps.ts";
import { settleFallOutcome } from "./falls.ts";
import { combatUses, hpSources, resistPasses } from "../migrate.ts";
import type { SourceRef } from "../model.ts";
import { Refuse, invalid, type Tx } from "./tx.ts";
import { closeWithOutcome } from "./rolls.ts";
import { actorUse, addUseLine } from "./uses.ts";
import { prepareSaveOutcome, writeSaveOutcome } from "./saveOutcomes.ts";
import { tracksSaveOutcomes } from "../saveOutcomes.ts";
import { saveRechargeSpendSchema } from "../saveOutcomeContract.ts";
import { ownEntry } from "../records.ts";

/** The refusal of a Legendary Resistance a creature has no use of left. */
export const NO_RESISTANCE_LEFT = "it has no Legendary Resistance left";

/**
 * A group save's outcome (docs/design/design-v1-roll-options.md 5.5 and 8), as one
 * op the server applies whole or not at all, so one undo takes it all back
 * and nothing is ever half applied. Each creature in its order: the
 * Legendary Resistance it spends, the effects it loses (a save-ends effect a
 * resisted save ends), its damage by `actor.hp`'s rules, concentration
 * prompts included, then the conditions it gains as `actor.effects` adds
 * them. Any refusal refuses the whole. An outcome that resolves a player's
 * ask for saves closes it first (docs/design/design-v1-player-save-spell.md 5.3),
 * so two DM devices that opened one ask apply it once.
 */
export function actorOutcome(tx: Tx, op: OpOf<"actor.outcome">): void {
  const tracked = prepareSaveOutcome(tx, op);
  const save = { origin: originOf(tx, op), batch: keptRoll(tx, op.roll) };
  if (tracksSaveOutcomes(tx.env.opVersion) && op.recharge !== undefined) {
    if (tx.actor.role !== "dm") throw new Refuse("forbidden", "only the DM can apply a save recharge");
    if (!saveRechargeSpendSchema.safeParse(op.recharge).success) throw invalid("the save recharge is invalid");
  }
  if (op.cast !== undefined) {
    const ask = ownEntry(tx.state.casts, op.cast);
    if (!ask) throw new Refuse("gone", ASK_CLOSED);
    closeCast(tx, ask, "done");
  }
  if (op.closes !== undefined) closeWithOutcome(tx, op.closes);
  // A trap's group save takes the creatures it settles off its occurrence in the same op, so each one's damage applies at
  // most once (docs/design/design-v1-traps.md 6.2).
  if (op.trap !== undefined) settleTrapOutcome(tx, op.trap, op.targets);
  // A fall's group save takes the creatures it settles off its card in the same op, so each one's damage applies at most once
  // (docs/design/design-v1-floors.md phase 4, 4.4).
  if (op.fall !== undefined) settleFallOutcome(tx, op.fall, op.targets);
  if (tracksSaveOutcomes(tx.env.opVersion) && op.recharge !== undefined) actorUse(tx, { t: "actor.use", ...op.recharge });
  const holders = new Set<string>();
  for (const item of op.targets) {
    const resolved = tx.resolveActor(item.target);
    const holder = `${resolved.holder}:${resolved.id}`;
    if (holders.has(holder)) throw invalid("a creature is listed twice");
    holders.add(holder);
    if (item.resist) {
      const legendary = resolved.actor.legendary;
      if (!legendary || legendary.resistUsed >= legendary.resistMax) throw invalid(NO_RESISTANCE_LEFT);
      tx.putActor(resolved, { ...resolved.actor, legendary: { ...legendary, resistUsed: legendary.resistUsed + 1 } });
      // Its use line, which a stored op from before combat uses never wrote: one more line would move every later id of the op.
      if (combatUses(tx.env.opVersion)) {
        addUseLine(tx, resolved, { type: "use", what: "resist", left: legendary.resistMax - legendary.resistUsed - 1, max: legendary.resistMax, ...(op.quiet ? { hidden: true as const } : {}) });
      }
    }
    for (const effectId of item.remove ?? []) effectRemove(tx, { t: "actor.effect.remove", target: item.target, effectId });
    if (item.amount !== undefined) actorHp(tx, { t: "actor.hp", target: item.target, change: { kind: "damage", amount: item.amount, ...(item.types ? { types: item.types } : {}) } }, undefined, save);
    if (item.damage) actorHp(tx, { t: "actor.hp", target: item.target, change: { kind: "damage", amount: item.damage.parts.reduce((sum, part) => sum + part.amount, 0), parts: item.damage.parts } }, item.damage, save);
    for (const effect of item.effects ?? []) effectAdd(tx, { t: "actor.effect.add", target: item.target, effect });
  }
  if (op.check !== undefined && resistPasses(tx.env.opVersion)) tx.passCheck(op.check);
  if (tracked) writeSaveOutcome(tx, op.page!.id, tracked);
}

/**
 * The creature acting in a group save, which its HP lines name as their
 * source (docs/design/design-v1-damage-source.md 3.3, D-261222-188): the
 * outcome's `origin` as sent while it resolves, else the caster of the
 * player's ask it resolves while that token exists, read before the ask
 * closes. Traps, falls and areas with no caster name none.
 */
function originOf(tx: Tx, op: OpOf<"actor.outcome">): SourceRef | undefined {
  if (!hpSources(tx.env.opVersion)) return undefined;
  if (op.origin !== undefined && tx.tryResolveActor(op.origin)) return op.origin;
  const ask = op.cast === undefined ? undefined : ownEntry(tx.state.casts, op.cast);
  return ask && ownEntry(tx.state.tokens, ask.caster) ? { tokenId: ask.caster } : undefined;
}
