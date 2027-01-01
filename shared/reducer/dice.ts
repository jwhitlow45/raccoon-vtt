import { naturalOf } from "../dice/roll.ts";
import { playedCreature, startsSecret } from "../dice/secret.ts";
import { dmCharacters, healRevivesDead, keptRollsMarked, usesStamped } from "../migrate.ts";
import type { DiceRoll, LogEvent } from "../model.ts";
import { ANSWERED_MEANWHILE, SETTLED_MEANWHILE } from "../permissions.ts";
import { coveredToken, partysCharacter, playersToken } from "../players.ts";
import { characterOnLine, initiativeHidden, perPlayerScene, projectEntityForOp, seenMark, stableStringify, type ProjectedEncounter } from "../project.ts";
import type { ActorTarget, OpOf } from "../protocol.ts";
import { initiativeRowOf } from "../rules/initiative.ts";
import { applyDeathSaves, applyHeal, type ActorEvent } from "../rules/hp.ts";
import { resultOf } from "../rules/rolls.ts";
import { hpRevertOf } from "./hpUndo.ts";
import { answerOf, creatureOf, creatureRef, sameCreature, writeTarget } from "./rolls.ts";
import { gone, invalid, type Tx } from "./tx.ts";
import { checkPrompt, markOf, NO_SLOTS_HERE, rechargeLabel, saysWho, spendDie, stamped, withSettled, withUses } from "./uses.ts";
import { keys, sightOf } from "../keys.ts";
import { ownEntry } from "../records.ts";

/**
 * Dice rolled on the server (docs/design/design-v1-dice.md 4.1 and 5.1). The room
 * actor resolves a dice op into `sys.dice`, holding every die it drew, and
 * these branches only copy those results into the state, so the reducer
 * reads no bonus, parses no formula and draws nothing, and replay rebuilds
 * the same state from the stored op. A roll whose result an op applies, a
 * request's answer or a death save, is a branch here, never a second op.
 */
type Sys = OpOf<"sys.dice">;
type Asked<T extends Sys["asked"]["t"]> = Extract<Sys["asked"], { t: T }>;

export function sysDice(tx: Tx, op: Sys): void {
  const asked = op.asked;
  switch (asked.t) {
    case "dice.roll":
      return diceLine(tx, op, asked);
    case "roll.dice":
      return rolledAnswer(tx, op, asked);
    case "actor.deathRoll":
      return deathRoll(tx, op, asked);
    case "actor.rechargeRoll":
      return rechargeRoll(tx, op, asked);
    case "actor.hitDieRoll":
      return hitDieRoll(tx, op, asked);
  }
}

/**
 * A Short Rest's Hit Point Die rolled on the server (docs/design/design-v1-slots.md 3.3, 6):
 * one die spent and its total healed, at least 1 and up to the most, with
 * the HP line its take back reads, as a death save's natural 20 heals. The
 * roll names the character, never a token, and its `hitDie` mark keeps it
 * to the DM and the character's own players (project.ts diceRollReach).
 */
function hitDieRoll(tx: Tx, op: Sys, asked: Asked<"actor.hitDieRoll">): void {
  const result = op.results[0];
  if (!result || op.results.length !== 1) throw invalid("a Hit Point Die rolls once");
  const resolved = tx.resolveActor(asked.target);
  if (!resolved.character) throw invalid(NO_SLOTS_HERE);
  const character = tx.character(resolved.character.id);
  const roll: DiceRoll = { ...result, label: `Hit Point Die (d${asked.die})`, characterId: character.id, hitDie: asked.die };
  tx.addEvent({ type: "dice", tag: asked.tag, batch: op.batch, by: tx.actor.memberId, to: "all", rolls: [roll] });
  spendDie(tx, resolved, character, asked.die, Math.max(1, result.total));
  if (usesStamped(tx.env.opVersion)) tx.write(keys.character(character.id), stamped(tx.character(character.id)));
}

/**
 * One roll's creature on its line: a token with its marks of who saw it, as
 * other token events carry them (project.ts seenMark), and with its
 * character where the token does not say whose it is, or a character as
 * every line names one (project.ts characterOnLine).
 */
function rollCreature(tx: Tx, creature: ActorTarget): Pick<DiceRoll, "tokenId" | "characterId" | "seen" | "seenBy"> {
  if ("characterId" in creature) return characterOnLine(tx.state, tx.character(creature.characterId), undefined, tx.env);
  const token = tx.token(creature.tokenId);
  const covered = dmCharacters(tx.env.opVersion) && "ref" in token.actor && coveredToken(tx.state, token) ? { characterId: token.actor.ref } : {};
  return { tokenId: token.id, ...covered, ...seenMark(tx.state, token, tx.env, "here") };
}

/**
 * The creature an initiative roll names: its character as the row that
 * takes the total reads, so the two never name one creature in two ways. A
 * row by a covered token (players.ts coveredToken) goes by that token. One
 * by the page or an open token of one of the party's goes by the character.
 * A player's roll reads only the rows their copy holds. One that fills no
 * other row stays as rolled, as does every roll stored before version 74.
 */
function asItsRow(tx: Tx, creature: ActorTarget): ActorTarget {
  const { state, env } = tx;
  if (!dmCharacters(env.opVersion)) return creature;
  const played = (tokenId: string | undefined) => {
    const token = tokenId === undefined ? undefined : ownEntry(state.tokens, tokenId);
    return token && "ref" in token.actor ? { token, characterId: token.actor.ref } : undefined;
  };
  const encounter = tx.actor.role === "dm" ? state.encounter : (projectEntityForOp(keys.encounter, state, tx.actor, { sceneId: state.meta.playerSceneId }, env) as ProjectedEncounter | null);
  const row = initiativeRowOf(state, tx.actor, creature, encounter?.entries ?? []);
  const by = "tokenId" in creature ? played(creature.tokenId) : undefined;
  if (!row || (by && row.tokenId === by.token.id)) return creature;
  const on = played(row.tokenId);
  if (on && coveredToken(state, on.token)) return { tokenId: on.token.id };
  const character = by && ownEntry(state.characters, by.characterId);
  return character && coveredToken(state, by.token) && partysCharacter(state, character) ? { characterId: character.id } : creature;
}

/**
 * An open roll no player could read, when no player plays its creature either (players.ts playersToken, so a DM's or a
 * co-DM's creature counts), is marked `unseen` when it is written. A player's own creature keeps its roll unmarked: the
 * mark is bytes in the line that its player's copy lacks, which the player's op may not add (server/rooms/sizeGuard.ts).
 * No device predicts a roll (shared/reads.ts). The guard keeps a projected state, which holds no seenBy list, from stamping one.
 */
function reachedNoPlayer(tx: Tx, roll: DiceRoll): boolean {
  const token = tx.token(roll.tokenId!);
  if (roll.seen || roll.seenBy?.length || playersToken(tx.state, token)) return false;
  return !(perPlayerScene(ownEntry(tx.state.scenes, token.sceneId)) && sightOf(tx.state) !== undefined);
}

/**
 * A free roll: one `dice` line with each roll's result, its label, its
 * creature, its critical range and a creature's save, and a creature's
 * initiative marked as the DM's while players may not know its place in
 * the order.
 */
function diceLine(tx: Tx, op: Sys, asked: Asked<"dice.roll">): void {
  if (op.results.length !== asked.rolls.length) throw invalid("each roll has one result");
  const rolls = asked.rolls.map((roll, i): DiceRoll => {
    const out: DiceRoll = { ...op.results[i]! };
    if (roll.label !== undefined) out.label = roll.label;
    const creature = roll.creature && roll.initiative ? asItsRow(tx, roll.creature) : roll.creature;
    if (creature) Object.assign(out, rollCreature(tx, creature));
    if (roll.critOn !== undefined) out.critOn = roll.critOn;
    if (roll.initiative && creature) {
      out.initiative = true;
      if (initiativeHidden(tx.state, out.tokenId !== undefined ? { tokenId: out.tokenId } : creature, tx.env)) out.hidden = true;
    }
    if (out.hidden === undefined && asked.to === "all" && out.tokenId !== undefined && keptRollsMarked(tx.env.opVersion) && reachedNoPlayer(tx, out)) out.unseen = true;
    if (roll.save !== undefined && roll.creature) out.save = roll.save;
    // A damage roll's type as its roller asked it, which an HP entry filled from the roll sends on (docs/design/design-v1-combat-controls.md 3.4).
    if (roll.type !== undefined) out.type = roll.type;
    return out;
  });
  const line: Extract<LogEvent, { type: "dice" }> = { type: "dice", tag: asked.tag, batch: op.batch, by: tx.actor.memberId, to: asked.to, rolls };
  if (asked.part !== undefined) line.part = asked.part;
  // By its batch, as an HP line keeps its roll: a player's copy of a line can have another id than the DM's.
  const attack = asked.spends === undefined ? undefined : tx.state.log.find((entry) => entry.id === asked.spends)?.data;
  if (attack?.type === "dice" && attack.batch !== undefined) line.spent = attack.batch;
  if (asked.dc !== undefined) line.dc = asked.dc;
  if (asked.ac !== undefined) line.ac = asked.ac;
  tx.addEvent(line);
}

/**
 * A request's answer rolled on the server (5.1): the result's total and the
 * choice, the dice kept on the target and its line, and the result by
 * `resultOf`, so a condition that fails the save records Fail with the
 * total kept. With `change`, the DM's Allow, the new answer keeps the ask as
 * `changed`, the pending ask clears, and `previous` keeps the old answer.
 */
function rolledAnswer(tx: Tx, op: Sys, asked: Asked<"roll.dice">): void {
  const request = ownEntry(tx.state.rolls, asked.rollId);
  if (!request) throw gone("roll request");
  const index = request.targets.findIndex((t) => sameCreature(t, asked.target));
  const current = request.targets[index];
  if (!current) throw gone("roll target");
  const result = op.results[0];
  if (!result || op.results.length !== 1) throw invalid("an answer rolls once");
  const answered = current.total !== undefined || current.result !== undefined;
  const next = creatureOf(current);
  if (asked.change !== undefined) {
    const ask = current.change;
    if (!ask || ask.id !== asked.change || ask.on !== current.tag || !current.dice) throw invalid(SETTLED_MEANWHILE);
    if (current.choice !== undefined) next.choice = current.choice;
    next.changed = ask;
    next.previous = answerOf(current);
  } else {
    if ((tx.actor.role === "player" || asked.unanswered) && answered) throw invalid(ANSWERED_MEANWHILE);
    if (request.test.choices.length > 1) next.choice = asked.choice ?? 0;
    // A reopened target keeps the answer the reopen cleared, so its next answer still reads as a change.
    const previous = answered ? answerOf(current) : current.previous;
    if (previous) next.previous = previous;
  }
  next.total = result.total;
  next.dice = result;
  if (op.typedBonus) next.typedBonus = true;
  next.tag = asked.tag;
  next.by = tx.actor.memberId;
  const verdict = resultOf(next, request.dc);
  if (verdict !== undefined) next.result = verdict;
  writeTarget(tx, request, index, next);
  const line: Extract<LogEvent, { type: "roll" }> = { type: "roll", test: request.test, ...creatureRef(next) };
  if (next.choice !== undefined) line.choice = next.choice;
  line.total = result.total;
  if (next.result !== undefined) line.result = next.result;
  if (request.dc !== undefined) {
    line.dc = request.dc;
    if (request.dcShown) line.dcShown = true;
  }
  if (request.resultShown) line.resultShown = true;
  line.dice = result;
  if (next.typedBonus) line.typedBonus = true;
  line.tag = asked.tag;
  if (next.changed) line.changed = next.changed;
  tx.addEvent(line);
}

/**
 * Who reads a creature's death save or recharge roll, which sends no choice
 * of Secret: a DM's roll for a monster is secret and every other roll open,
 * as a roll's Secret starts (docs/design/design-v1-dice.md 17). A character
 * whose token hides its name rolls in secret as a monster does, and its own
 * players, fixed as it is rolled, read it open all the same.
 */
function creatureAudience(tx: Tx, target: ActorTarget): Pick<Extract<LogEvent, { type: "dice" }>, "to" | "openTo"> {
  const { state } = tx;
  if (!startsSecret(state, tx.actor.role === "dm", [target], tx.env.opVersion)) return { to: "all" };
  const token = "tokenId" in target && playedCreature(state, target) ? tx.token(target.tokenId) : undefined;
  const character = token && "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
  const players = (character?.ownerIds ?? []).filter((id) => ownEntry(state.members, id)?.kind === "player");
  return players.length > 0 ? { to: "dm", openTo: players } : { to: "dm" };
}

/**
 * A death save rolled on the server (docs/design/design-v1-roll-options.md 4.3):
 * its `dice` line, then the save counted from the creature as it stands
 * now, so no later write can overwrite newer counts. 10 or more is a
 * success and less a failure, a natural 1 two failures, and a natural 20
 * regains 1 HP (SRD 5.2.1). A creature no longer dying gets the line and no
 * change. It is secret or open as a roll's Secret starts
 * (creatureAudience). A natural
 * 20's HP line says who applied it (saysWho) unless the roll is open and
 * names the creature just as that line does, its marks of who saw it
 * included, so whoever reads the one reads the other. A character rolled
 * for by its token is not such a case: its HP line reaches every player,
 * the roll only those who see the token.
 */
function deathRoll(tx: Tx, op: Sys, asked: Asked<"actor.deathRoll">): void {
  const result = op.results[0];
  if (!result || op.results.length !== 1) throw invalid("a death save rolls once");
  const resolved = tx.resolveActor(asked.target);
  // A roll of an open death save settles it, from whichever surface (docs/design/design-v1-combat-controls.md 2.3).
  if (asked.record !== undefined) checkPrompt(tx, resolved, asked.record, "deathSave");
  const roll: DiceRoll = { ...result, label: "Death save", ...rollCreature(tx, asked.target) };
  const audience = creatureAudience(tx, asked.target);
  tx.addEvent({ type: "dice", tag: asked.tag, batch: op.batch, by: tx.actor.memberId, ...audience, rolls: [roll] });
  const actor = resolved.actor;
  if (actor.life !== "dying") return;
  const natural = naturalOf(result);
  const success = natural !== 1 && result.total >= 10;
  const settled = (next: typeof actor) =>
    asked.record === undefined ? next : withSettled(next, "deathSave", { state: "done", total: result.total, outcome: natural === 20 ? "regain" : natural === 1 ? "twoFailures" : success ? "success" : "failure" });
  if (natural === 20) {
    const healed = applyHeal(actor, 1, healRevivesDead(tx.state.meta.settings, tx.env.opVersion));
    if (healed.actor === actor) return;
    tx.putActor(resolved, settled(healed.actor));
    const left = { ...healed.actor.hp };
    const revert = hpRevertOf(actor, healed.actor, tx.state.encounter?.entries ?? []);
    const events = healed.events.map((e): ActorEvent => (e.type === "hp" ? { ...e, left, revert } : e));
    const rolledFor = rollCreature(tx, asked.target);
    tx.addActorEvents(resolved, audience.to === "all" && stableStringify(rolledFor) === stableStringify(tx.about(resolved)) ? events : saysWho(tx, events));
    return;
  }
  const counted = applyDeathSaves(actor, Math.min(3, actor.deathSaves.ok + (success ? 1 : 0)), Math.min(3, actor.deathSaves.fail + (success ? 0 : natural === 1 ? 2 : 1)));
  tx.putActor(resolved, settled(counted.actor));
  tx.addActorEvents(resolved, counted.events);
}

/**
 * A recharge roll on the server (docs/design/design-v1-combat-controls.md 3.1):
 * one `dice` line, "Fire Breath recharge", secret or open as a roll's Secret
 * starts (creatureAudience). `min` or more makes the ability ready, its mark
 * gone. With `record` it settles that turn's prompt for the key with its
 * total, so two devices rolling at once count one roll.
 */
function rechargeRoll(tx: Tx, op: Sys, asked: Asked<"actor.rechargeRoll">): void {
  const result = op.results[0];
  if (!result || op.results.length !== 1) throw invalid("a recharge rolls once");
  const resolved = tx.resolveActor(asked.target);
  const due = `recharge:${asked.key}` as const;
  if (asked.record !== undefined) checkPrompt(tx, resolved, asked.record, due);
  const roll: DiceRoll = { ...result, label: rechargeLabel(asked.name), ...rollCreature(tx, asked.target) };
  tx.addEvent({ type: "dice", tag: asked.tag, batch: op.batch, by: tx.actor.memberId, ...creatureAudience(tx, asked.target), rolls: [roll] });
  const actor = resolved.actor;
  const ready = result.total >= asked.min;
  let next = actor;
  if (ready && markOf(actor, asked.key)?.kind === "recharge") {
    const uses = { ...actor.uses };
    delete uses[asked.key];
    next = withUses(actor, uses);
  }
  if (asked.record !== undefined) next = withSettled(next, due, { state: "done", total: result.total, outcome: ready ? "ready" : "used" });
  if (next !== actor) tx.putActor(resolved, next);
}
