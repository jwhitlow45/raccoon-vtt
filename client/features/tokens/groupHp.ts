import type { Character, MemberId, Token } from "#shared/model.ts";
import type { ActorTarget, ClientOp, HpChange } from "#shared/protocol.ts";
import { rowDamage } from "#shared/rules/typedDamage.ts";
import { displayName } from "../../lib/scene.ts";
import { dispatchGesture } from "../../state/actions.ts";
import type { OnAnswer, RoomActions } from "../../state/types.ts";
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
    const atZero = actor?.hp?.cur === 0 && (actor.life === "dying" || actor.life === "stable");
    return {
      holder: holderOf(token),
      target: { tokenId: token.id },
      name: displayName(token as Token, ctx.labels),
      access: access.hp,
      atZero: !!atZero,
      dead: actor?.life === "dead",
      max: actor?.hp?.max,
    };
  });
}

/**
 * What one entry may do to all of them: everything only when every creature
 * allows it, damage and healing when some allow only that. Creatures this
 * viewer cannot touch at all are left out, and the entry says so.
 */
export function groupAccess(targets: readonly HpTarget[]): "all" | "relative" | "none" {
  const open = targets.filter((t) => t.access !== "none");
  if (open.length === 0) return "none";
  return open.every((t) => t.access === "all") ? "all" : "relative";
}

/**
 * One `actor.hp` per creature this viewer may change, each holder once. A critical hit counts only where it means something: at 0 HP.
 * Typed parts remain incoming damage. Each creature's defenses are applied by the server.
 * `roll` is the first line of the roll whose total this applies, for the HP line's source
 * (docs/design/design-v1-damage-source.md 3.5). Temporary HP and Set cite nothing.
 */
export function hpOps(targets: readonly HpTarget[], change: HpChange, crit: boolean, roll?: string): ClientOp[] {
  const relative = change.kind === "damage" || change.kind === "heal";
  const seen = new Set<string>();
  const ops: ClientOp[] = [];
  for (const t of targets) {
    if (t.access === "none" || (t.access === "relative" && !relative) || seen.has(t.holder)) continue;
    seen.add(t.holder);
    ops.push({ t: "actor.hp", target: t.target, change: withCrit(change, crit && t.atZero), ...(roll !== undefined && relative ? { roll } : {}) });
  }
  return ops;
}

/**
 * Sends one entry's ops as one gesture, so one undo takes the whole entry
 * back from every creature it reached, not from the last of them alone
 * (docs/design/design-v1-dm-tools.md 3.5). Returns the numbers of the ops
 * it queued, and `answer` goes with each, so a control that applies at
 * once, as a DM's Apply to chip (QOL audit Q2), can show busy until the
 * server answers and say a refusal where it was pressed. `roll` cites the
 * roll a chip filled the amount from (hpOps).
 */
export function sendHpEntry(
  actions: Pick<RoomActions, "dispatch" | "newId">,
  targets: readonly HpTarget[],
  change: HpChange,
  crit: boolean,
  answer?: { onAnswer: OnAnswer; quiet?: boolean },
  roll?: string,
): number[] {
  const answered: Pick<RoomActions, "dispatch" | "newId"> = answer ? { newId: () => actions.newId(), dispatch: (op, opts) => actions.dispatch(op, { ...opts, ...answer }) } : actions;
  return dispatchGesture(answered, hpOps(targets, change, crit, roll));
}

/** Only the viewer's permitted defenses explain the preview. The server calculates the hit from the full actor. */
export function damagePreview(targets: readonly HpTarget[], change: HpChange, dice: DiceView | null): DamageSummaryLines | null {
  if (change.kind !== "damage") return null;
  const parts = change.parts ?? [{ amount: change.amount }];
  const seen = new Set<string>();
  const previews: (DamageSummaryContext & { name: string })[] = [];
  for (const target of targets) {
    if (target.access === "none" || seen.has(target.holder)) continue;
    seen.add(target.holder);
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

/**
 * What an entry will send, as its lines judge it: a heal, damage, a set
 * (with the current HP it names) or temporary HP. `any` is a bare number,
 * which each of the entry's buttons may still send as its own, and one that
 * Enter heals with is a `heal`. `sets` says Set HP is one of those buttons.
 */
export type EntryOperation = { kind: HpChange["kind"] | "any"; cur?: number; sets?: boolean };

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
 * The operation an entry's lines judge. `said` is what the typed text says it
 * does, null for a bare number, typed or rolled. For one of those, `heals`
 * says that Enter heals with it, and `sets` that a Set HP button stands
 * under it. Nothing typed, nothing that parses and nothing the viewer may
 * send add no line, so a refused `=12` never promises to bring back the dead.
 */
export function entryOperation(access: "all" | "relative", said: HpMode | null, preview: HpParse | null, bare: { heals?: boolean; sets?: boolean } = {}): EntryOperation {
  if (!preview?.ok || entryRefusal(access, preview.change, 1) !== null) return { kind: "damage" };
  if (said === null) return { kind: bare.heals ? "heal" : "any", ...(bare.sets && access === "all" ? { sets: true } : {}) };
  const { change } = preview;
  return { kind: change.kind, ...(change.kind === "set" && change.cur !== undefined ? { cur: change.cur } : {}) };
}

/**
 * What an HP entry has to say about the dead among its targets
 * (docs/design/design-v1-combat-flow.md 3.5), for one creature or a group alike,
 * worded in full by deadLines and briefly by the bar's resting strip. It
 * follows what will be sent, so `+5` counts as a heal. A bare number goes
 * out by whichever button is pressed, so it says what healing would do, and
 * Set HP where that button stands (`sets`).
 * With healing bringing back the dead (`revives`), a heal, or a set of a
 * current HP above 0, counts the dead it will bring back: those whose
 * maximum is above 0, or unknown to this viewer, since a maximum of 0
 * leaves them at 0. Off, a heal or a set says the dead stay dead before
 * anything is sent. Damage and temporary HP add nothing (null).
 */
export type DeadCase =
  | { kind: "heal"; name: string; dm: boolean; sets?: boolean }
  | { kind: "set"; name: string }
  | { kind: "healMany"; count: number; sets?: boolean }
  | { kind: "setMany"; count: number }
  | { kind: "back"; count: number }
  | { kind: "wouldBack"; count: number; sets?: boolean };

export function deadCase(targets: readonly HpTarget[], operation: EntryOperation, ctx: { revives: boolean; dm: boolean }): DeadCase | null {
  const seen = new Set<string>();
  const reached: HpTarget[] = [];
  for (const t of targets) {
    if (t.access === "none" || seen.has(t.holder)) continue;
    seen.add(t.holder);
    reached.push(t);
  }
  const dead = reached.filter((t) => t.dead);
  if (dead.length === 0) return null;
  const one = reached.length === 1 ? dead[0] : undefined;
  const sets = operation.sets ? { sets: true } : {};
  if (ctx.revives) {
    const healing = operation.kind === "heal" || operation.kind === "any" || (operation.kind === "set" && operation.cur !== undefined && operation.cur > 0);
    if (!healing) return null;
    const back = dead.filter((t) => t.max === undefined || t.max > 0).length;
    if (back === 0) return null;
    return operation.kind === "any" || operation.sets ? { kind: "wouldBack", count: back, ...sets } : { kind: "back", count: back };
  }
  if (operation.kind === "heal" || operation.kind === "any") return one ? { kind: "heal", name: one.name, dm: ctx.dm, ...sets } : { kind: "healMany", count: dead.length, ...sets };
  if (operation.kind === "set") return one ? { kind: "set", name: one.name } : { kind: "setMany", count: dead.length };
  return null;
}

/**
 * The lines an HP entry adds about the dead among its targets, worded in
 * full from deadCase. `healingSaid` leaves out what deadHealLine says on the
 * same card already.
 */
export function deadLines(targets: readonly HpTarget[], operation: EntryOperation, ctx: { revives: boolean; dm: boolean; healingSaid?: boolean }): string[] {
  const dead = deadCase(targets, operation, ctx);
  if (!dead) return [];
  if (ctx.healingSaid) {
    if (dead.kind === "set") return [`${dead.name} stays dead at the new HP.`];
    return dead.kind === "heal" && dead.sets ? [`Set HP leaves ${dead.name} dead at the new HP.`] : [];
  }
  switch (dead.kind) {
    case "back":
      return [dead.count === 1 ? "Brings back 1 dead creature." : `Brings back ${dead.count} dead creatures.`];
    case "wouldBack":
      return [`${dead.sets ? "Heal or Set HP" : "Healing"} brings back ${dead.count === 1 ? "1 dead creature" : `${dead.count} dead creatures`}.`];
    case "heal":
      return [`Healing does nothing while ${dead.name} is dead${dead.sets ? `, and Set HP leaves ${dead.name} dead at the new HP` : ""}.${dead.dm ? ` Revive ${dead.name} first.` : ""}`];
    case "healMany":
      return [`Healing does nothing to the ${dead.count} dead among them${dead.sets ? ", and Set HP leaves them dead at the new HP" : ""}.`];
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
