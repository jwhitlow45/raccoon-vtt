import type { Actor, Character, MemberId, RoomState, Token } from "#shared/model.ts";
import { stableStringify } from "#shared/project.ts";
import type { ActorTarget, ClientOp, HpChange } from "#shared/protocol.ts";
import { hpLess, shownLife } from "#shared/rules/hp.ts";
import { rowDamage } from "#shared/rules/typedDamage.ts";
import { displayName } from "../../lib/scene.ts";
import { dispatchGesture } from "../../state/actions.ts";
import type { OpAnswer, OpRefusal, RoomActions } from "../../state/types.ts";
import { tokenAccess, type Role } from "./access.ts";
import { withCrit, type HpMode, type HpParse } from "./hpInput.ts";
import { holderOf } from "../dice/targets.ts";
import { creatureRolls, type DiceView } from "../dice/creature.ts";
import { damageSummary, type DamageSummaryLines, type DamageSummaryContext } from "../dice/damageSummaryLines.ts";
import type { Labels } from "../../lib/labels.ts";

/**
 * One HP entry for several creatures (features section 10: "one entry can
 * apply to a multi-selection"), as plain functions for node --test. Each
 * creature gets its own `actor.hp`, so the shared rules spend its temporary
 * HP first and settle its 0 HP state on their own, exactly as a single entry
 * would.
 */

export type HpTarget = {
  /** Whose HP this is: two tokens of one character share it, and must not take the damage twice. */
  holder: string;
  target: ActorTarget;
  name: string;
  access: "all" | "relative" | "none";
  /** It has no HP to change, whatever the viewer may do, as a spell's effect (shared/rules/hp.ts hpLess). A bar for it alone has no entry, and an entry for a group leaves it out (hpReach). */
  hpLess?: boolean;
  /** At 0 HP and dying or stable: damage here can be a critical hit (design 9.6). */
  atZero: boolean;
  /** Dead in this viewer's copy, for the entry's lines on healing the dead (deadLines). */
  dead: boolean;
  /** Its HP maximum, when this viewer holds its HP. */
  max: number | undefined;
};

type TokenLike = Pick<Token, "id" | "ownerIds" | "actor" | "kind" | "name"> & Partial<Pick<Token, "publicName" | "number" | "nameHidden">>;

/** What this viewer may do to each selected creature's HP, the way the token's own bar decides it. */
export function hpTargets(
  tokens: readonly TokenLike[],
  ctx: {
    role: Role;
    memberId: MemberId | null | undefined;
    characters: Readonly<Record<string, Character | undefined>>;
    playersApplyDamage: boolean;
    labels: Labels;
  },
): HpTarget[] {
  return tokens.map((token) => {
    const character = "ref" in token.actor ? ctx.characters[token.actor.ref] : undefined;
    const access = tokenAccess({
      role: ctx.role,
      memberId: ctx.memberId,
      view: { characters: character ? { [character.id]: character } : {}, meta: { settings: { playersApplyDamage: ctx.playersApplyDamage } } },
      token,
    });
    const actor = "inline" in token.actor ? token.actor.inline : character?.actor;
    // An effect keeps the life it had as a creature, which counts for nothing here.
    const life = shownLife(actor, token);
    const atZero = actor?.hp?.cur === 0 && (life === "dying" || life === "stable");
    return {
      holder: holderOf(token),
      target: { tokenId: token.id },
      name: displayName(token as Token, ctx.labels),
      access: access.hp,
      hpLess: hpLess(actor, token),
      atZero: !!atZero,
      dead: life === "dead",
      max: actor?.hp?.max,
    };
  });
}

/**
 * The creatures that an entry's change goes to, each holder once: those with
 * HP that this viewer may change in some way. The others don't count for
 * anything the entry does or offers, and it names them (leftOut).
 */
export function hpReach(targets: readonly HpTarget[]): HpTarget[] {
  const seen = new Set<string>();
  return targets.filter((t) => !leftOut(t) && !seen.has(t.holder) && seen.add(t.holder));
}

/** Whether an entry leaves this one out. */
export function leftOut(target: Pick<HpTarget, "access" | "hpLess">): boolean {
  return target.access === "none" || target.hpLess === true;
}

/**
 * What an entry for a group says of whom it leaves out and what it may do,
 * a sentence for each reason, and `brief`, all of them in one line for a
 * phone's resting strip, which has room for no more. The brief names whom
 * it leaves out while there is one for each reason, and counts them past it.
 */
export function groupNotes(targets: readonly HpTarget[]): { notes: string[]; brief: string | null } {
  const names = (of: readonly HpTarget[]) => of.map((t) => t.name).join(", ");
  const theirs = targets.filter((t) => !t.hpLess && t.access === "none");
  const none = targets.filter((t) => t.hpLess);
  const some = groupAccess(targets) === "relative" && targets.some((t) => !t.hpLess && t.access === "all");
  const notes = [
    ...(theirs.length > 0 ? [`Leaves out ${names(theirs)}: you cannot change their HP.`] : []),
    ...(none.length > 0 ? [`Leaves out ${names(none)}: no HP.`] : []),
    ...(some ? ["Damage and healing only, since some of them are not yours."] : []),
  ];
  if (notes.length <= 1) return { notes, brief: notes[0] ?? null };
  const named = theirs.length <= 1 && none.length <= 1;
  const left = [
    ...(theirs.length > 0 ? [named ? `${names(theirs)} (not yours)` : `${theirs.length} not yours`] : []),
    ...(none.length > 0 ? [named ? `${names(none)} (no HP)` : `${none.length} with no HP`] : []),
  ];
  return { notes, brief: [`Leaves out ${left.join(" and ")}.`, ...(some ? ["Damage and healing only."] : [])].join(" ") };
}

/** What one entry may do to all it reaches: everything only when every creature allows it, damage and healing when some allow only that. */
export function groupAccess(targets: readonly HpTarget[]): "all" | "relative" | "none" {
  const open = hpReach(targets);
  if (open.length === 0) return "none";
  return open.every((t) => t.access === "all") ? "all" : "relative";
}

/**
 * The roll whose total a change applies: its first line in this viewer's
 * log, for the HP line's source (docs/design/design-v1-damage-source.md
 * 3.5), and the landings of it on a creature that whoever presses was told
 * of, none on a first press. The room refuses a hit beside any other one
 * (docs/design/design-v1-one-roll-once.md 1.4).
 */
export type RollCited = { line: string; landed(holder: string): string[] };

/**
 * One `actor.hp` per creature the entry reaches (hpReach). A critical hit counts only where it means something: at 0 HP.
 * Typed parts remain incoming damage. Each creature's defenses are applied by the server.
 * Temporary HP and Set cite no roll.
 */
export function hpOps(targets: readonly HpTarget[], change: HpChange, crit: boolean, roll?: RollCited): ClientOp[] {
  return hpSends(targets, change, crit, roll).map((send) => send.op);
}

function hpSends(targets: readonly HpTarget[], change: HpChange, crit: boolean, roll?: RollCited): { holder: string; op: ClientOp }[] {
  const relative = change.kind === "damage" || change.kind === "heal";
  const sends: { holder: string; op: ClientOp }[] = [];
  for (const t of hpReach(targets)) {
    if (t.access === "relative" && !relative) continue;
    sends.push({ holder: t.holder, op: { t: "actor.hp", target: t.target, change: withCrit(change, crit && t.atZero), ...(roll !== undefined && relative ? { roll: roll.line, landed: roll.landed(t.holder) } : {}) } });
  }
  return sends;
}

/** What became of an entry's change to each creature it went to. One the store would not queue counts as refused. */
export type HpAnswers = ReadonlyMap<string, { answer: OpAnswer; refusal?: OpRefusal | undefined }>;

/**
 * Sends one entry's ops as one gesture, so one undo takes the whole entry
 * back from every creature it reached, not from the last of them alone
 * (docs/design/design-v1-dm-tools.md 3.5). Returns the numbers of the ops
 * it queued. `roll` cites the roll a chip filled the amount from, `quiet`
 * leaves a refusal to the caller's own words, and `done` is told once every
 * answer is in, and never where nothing was queued.
 */
export function sendHpEntry(actions: Pick<RoomActions, "dispatch" | "newId">, targets: readonly HpTarget[], change: HpChange, crit: boolean, opts: { roll?: RollCited; quiet?: true; done?(answers: HpAnswers): void } = {}): number[] {
  const sends = hpSends(targets, change, crit, opts.roll);
  const answers = new Map<string, { answer: OpAnswer; refusal?: OpRefusal | undefined }>();
  let out = false;
  const finish = () => {
    if (out && answers.size === sends.length) opts.done?.(answers);
  };
  let next = 0;
  const dispatch: RoomActions["dispatch"] = (op, how) => {
    const { holder } = sends[next++]!;
    const n = actions.dispatch(op, {
      ...how,
      ...(opts.quiet ? { quiet: true } : {}),
      onAnswer: (answer, refusal) => {
        answers.set(holder, { answer, refusal });
        finish();
      },
    });
    if (n === null) answers.set(holder, { answer: "refused" });
    return n;
  };
  const queued = dispatchGesture({ newId: () => actions.newId(), dispatch }, sends.map((send) => send.op));
  out = queued.length > 0;
  finish();
  return queued;
}

/** The room's creatures as it last told this page of them, without what the page shows ahead of its answers. */
export type RoomCreatures = Pick<RoomState, "tokens" | "characters">;

/** What holds a target's HP: a creature's own token, or its character. */
function holderIn(room: RoomCreatures, target: ActorTarget): { rev: number; actor: Actor } | undefined {
  const token = "tokenId" in target ? room.tokens[target.tokenId] : undefined;
  if (token && "inline" in token.actor) return { rev: token.rev, actor: token.actor.inline };
  const id = "characterId" in target ? target.characterId : token && "ref" in token.actor ? token.actor.ref : undefined;
  return id === undefined ? undefined : room.characters[id];
}

/**
 * What an entry says once the room has taken every change it sent and left
 * every creature as it was, such as healing at full HP. Such a change makes
 * no step for Undo, so without the words the next Undo would take back what
 * came before it unawares. `before` is the room at the press and `after` at
 * the last answer. A creature written to more than once between the two was
 * changed by somebody else as well, so what this entry did to it is not
 * known, and nothing is said. Nor is it where this viewer lacks a creature's
 * HP, which the words must not give away.
 */
export function unchangedWords(targets: readonly HpTarget[], change: HpChange, before: RoomCreatures, after: RoomCreatures): string | null {
  if (change.kind === "damage") return null;
  const reached = hpReach(targets);
  const stood = reached.flatMap((t) => {
    const [was, is] = [holderIn(before, t.target), holderIn(after, t.target)];
    return was?.actor.hp !== undefined && is !== undefined && is.rev - was.rev <= 1 && vitalsOf(was.actor) === vitalsOf(is.actor) ? [was.actor] : [];
  });
  if (stood.length === 0 || stood.length < reached.length) return null;
  const who = reached.length === 1 ? reached[0]!.name : "each of them";
  if (change.kind === "heal" && stood.some((a) => a.life === "dead")) return `Nothing changed: ${reached.length === 1 ? `${who} is dead` : "healing did nothing for any of them"}.`;
  return `Nothing changed: ${who} ${change.kind === "heal" ? "was at full HP" : `had that ${change.kind === "temp" ? "Temporary HP" : "HP"} already`}.`;
}

/** All that an HP entry can change. A shape's Temporary HP stop being the shape's once the same number is set, which Undo takes back. */
const vitalsOf = (actor: Actor): string => stableStringify([actor.hp, actor.life, actor.unshaped]);

/** Only the viewer's permitted defenses explain the preview. The server calculates the hit from the full actor. */
export function damagePreview(targets: readonly HpTarget[], change: HpChange, dice: DiceView | null): DamageSummaryLines | null {
  if (change.kind !== "damage") return null;
  const parts = change.parts ?? [{ amount: change.amount }];
  const previews: (DamageSummaryContext & { name: string })[] = [];
  for (const target of hpReach(targets)) {
    const rolls = dice && change.parts ? creatureRolls(dice, target.target) : null;
    previews.push({
      name: target.name,
      ...(rolls ? {
        defenses: rolls.defenses,
        result: rowDamage(parts, "fail", { onPass: "none", dexSave: false, row: { defenses: rolls.defenses, qualifiedOn: new Set(), evasion: false, effects: [] } }),
      } : {}),
    });
  }
  return damageSummary(parts, previews.length === 1 ? previews[0] : { targets: previews });
}

/** What an entry will send, as its lines judge it: a heal, damage, a set (with the current HP it names, once typed) or temporary HP. */
export type EntryOperation = { kind: HpChange["kind"]; cur?: number };

/**
 * Why an entry under `relative` access (players who may only deal damage
 * and heal) cannot send what was typed, such as `=12` or `t5`, shown as
 * soon as it parses rather than after a press. Null when it may go.
 */
export function entryRefusal(access: "all" | "relative", change: Pick<HpChange, "kind">, count: number): string | null {
  if (access === "all" || change.kind === "damage" || change.kind === "heal") return null;
  return count > 1 ? "You can only deal damage to or heal these creatures." : "You can only deal damage to or heal this creature.";
}

/**
 * The operation an entry's lines judge: the typed change once it parses, and
 * `way`, what Apply would do, until then, so a pick of Heal says at once what
 * healing does to the dead. What the viewer may not send adds no line, so a
 * refused `=12` never promises to bring back the dead.
 */
export function entryOperation(access: "all" | "relative", way: HpMode, preview: HpParse | null): EntryOperation {
  if (!preview?.ok) return { kind: access === "relative" && way !== "heal" ? "damage" : way };
  const { change } = preview;
  if (entryRefusal(access, change, 1) !== null) return { kind: "damage" };
  return { kind: change.kind, ...(change.kind === "set" && change.cur !== undefined ? { cur: change.cur } : {}) };
}

/**
 * What an HP entry has to say about the dead among its targets
 * (docs/design/design-v1-combat-flow.md 3.5), for one creature or a group alike,
 * worded in full by deadLines and briefly by the bar's resting strip. It
 * follows what will be sent, so `+5` typed while Damage is picked counts as
 * a heal.
 * With healing bringing back the dead (`revives`), a heal, or a set of a
 * current HP above 0, counts the dead it will bring back: those whose
 * maximum is above 0, or unknown to this viewer, since a maximum of 0
 * leaves them at 0. The strip says it in the same words, and there they
 * take the place of "Set HP to 7", so they say the HP that a set gives.
 * Off, a heal or a set says the dead stay dead before anything is sent.
 * Damage and temporary HP add nothing (null).
 */
export type DeadCase =
  | { kind: "heal"; name: string; dm: boolean }
  | { kind: "set"; name: string }
  | { kind: "healMany"; count: number }
  | { kind: "setMany"; count: number }
  | { kind: "back"; words: string };

export function deadCase(targets: readonly HpTarget[], operation: EntryOperation, ctx: { revives: boolean; dm: boolean }): DeadCase | null {
  const reached = hpReach(targets);
  const dead = reached.filter((t) => t.dead);
  if (dead.length === 0) return null;
  const one = reached.length === 1 ? dead[0] : undefined;
  if (ctx.revives) {
    const healing = operation.kind === "heal" || (operation.kind === "set" && operation.cur !== undefined && operation.cur > 0);
    if (!healing) return null;
    const back = dead.filter((t) => t.max === undefined || t.max > 0);
    return back.length === 0 ? null : { kind: "back", words: `Brings back ${back.length === 1 ? "1 dead creature" : `${back.length} dead creatures`}${hpAfterSet(back, operation.cur)}.` };
  }
  if (operation.kind === "heal") return one ? { kind: "heal", name: one.name, dm: ctx.dm } : { kind: "healMany", count: dead.length };
  if (operation.kind === "set") return one ? { kind: "set", name: one.name } : { kind: "setMany", count: dead.length };
  return null;
}

/** The HP that a set to `cur` gives these creatures, each no more than its maximum. */
function hpAfterSet(targets: readonly HpTarget[], cur: number | undefined): string {
  if (cur === undefined) return "";
  const after = targets.map((t) => Math.min(cur, t.max ?? cur));
  const most = Math.max(...after);
  return ` with ${after.every((hp) => hp === most) ? "" : "up to "}${most} HP${targets.length > 1 ? " each" : ""}`;
}

/**
 * The lines an HP entry adds about the dead among its targets, worded in
 * full from deadCase. `healingSaid` leaves out what deadHealLine says on the
 * same card already.
 */
export function deadLines(targets: readonly HpTarget[], operation: EntryOperation, ctx: { revives: boolean; dm: boolean; healingSaid?: boolean }): string[] {
  const dead = deadCase(targets, operation, ctx);
  if (!dead) return [];
  if (ctx.healingSaid) return dead.kind === "set" ? [`${dead.name} stays dead at the new HP.`] : [];
  switch (dead.kind) {
    case "back":
      return [dead.words];
    case "heal":
      return [`Healing does nothing while ${dead.name} is dead.${dead.dm ? ` Revive ${dead.name} first.` : ""}`];
    case "healMany":
      return [`Healing does nothing to the ${dead.count} dead among them.`];
    case "set":
      return [`${dead.name} stays dead at the new HP. Only Revive brings ${dead.name} back.`];
    case "setMany":
      return [`The ${dead.count} dead among them stay dead at the new HP. Only Revive brings them back.`];
  }
}

/**
 * The line a dead creature's bar shows under its vitals to a player who may
 * heal it (docs/design/design-v1-combat-flow.md 3.5). The DM gets Revive's line
 * instead.
 */
export function deadHealLine(name: string, revives: boolean): string {
  return revives ? `Healing brings ${name} back.` : `Healing does nothing while ${name} is dead. Only the DM's Revive brings ${name} back.`;
}
