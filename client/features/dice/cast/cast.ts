import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import type { AreaTemplate, CastAsk, LogEntry, RoomState, Token, Viewer } from "#shared/model.ts";
import { ASKS_WAITING } from "#shared/permissions.ts";
import { actsAs } from "#shared/players.ts";
import type { ActorTarget, CastInput, ClientOp } from "#shared/protocol.ts";
import { labelDamageType } from "#shared/reducer/casts.ts";
import type { NamedRoll } from "#shared/dice/bonus.ts";
import { damageTypeName } from "#shared/rules/damage.ts";
import { AREA_SPELLS, type AreaSpell } from "#shared/srd/area-spells.ts";
import { ABILITY_NAMES } from "#shared/rules/skills.ts";
import { scopeSlot } from "../../../state/scope.ts";
import type { OnAnswer, OnRemint } from "../../../state/types.ts";
import type { AreaCreature } from "../../areas/caster.ts";
import { areaTitle } from "../../areas/labels.ts";
import { rollsOf } from "../logic.ts";
import { creatureKey, cutLabel, sameSpell } from "../options.ts";
import { ReceiptTracker, type ReceiptState } from "../useReceipt.ts";
import type { RollModeOverride } from "../rollMode.ts";
import type { PanelRoll } from "../useDicePanel.ts";
import type { FillInput } from "../groupSave/fills.ts";
import { parseParts } from "../groupSave/outcome.ts";
import type { CastBlock, OptionState, SlotOffer } from "../optionState.ts";

/**
 * A player's ask for saves (docs/design/design-v1-player-save-spell.md 3.1 and
 * 3.2): what the block reads from the player's own view, the op it sends,
 * and the sends it keeps until each settles. The block rolls the damage
 * first, on the same socket, so the server copies that roll into the ask.
 * Plain functions over a small store, so the send's rules are tested
 * without React.
 */

/** The caster: the picked creature's token on this scene, the character's own for a character. */
export function casterToken(view: Pick<RoomState, "tokens">, creature: ActorTarget, sceneId: string | null): Token | undefined {
  if (sceneId === null) return undefined;
  if ("tokenId" in creature) {
    const token = view.tokens[creature.tokenId];
    return token?.sceneId === sceneId ? token : undefined;
  }
  return Object.values(view.tokens).find((t) => t.sceneId === sceneId && "ref" in t.actor && t.actor.ref === creature.characterId);
}

/** A targets ask's targets: the selected tokens this view holds on the scene, less the caster, in the order selected. */
export function selectionTargets(view: Pick<RoomState, "tokens">, selected: readonly string[], casterId: string | undefined, sceneId: string | null): string[] {
  return [...new Set(selected)].filter((id) => id !== casterId && view.tokens[id]?.sceneId === sceneId);
}

/** The name an area's ask goes by: its spell's, else its label, else its shape's. */
export function areaSpellName(t: Pick<AreaTemplate, "spell" | "label" | "shape" | "size">): string {
  return t.spell ?? t.label ?? areaTitle(t);
}

/**
 * The block an area's Ask for saves opens (3.1): on the area's caster when
 * it is one of the player's creatures here, else on the creature the panel
 * has picked when it stands here, else on their first creature here. Null
 * with none of theirs on this scene, the From control's case.
 */
export function areaAskSpec(input: {
  creatures: readonly Pick<AreaCreature, "tokenId" | "characterId">[];
  view: Pick<RoomState, "members" | "tokens" | "characters">;
  me: string;
  template: Pick<AreaTemplate, "id" | "casterId" | "spell" | "label" | "shape" | "size">;
  picked: string | null;
}): CastBlock | null {
  const keyOf = (c: Pick<AreaCreature, "tokenId" | "characterId">) => (c.characterId !== undefined ? `c:${c.characterId}` : creatureKey(input.view, { tokenId: c.tokenId }));
  const pick = input.creatures.find((c) => c.tokenId === input.template.casterId) ?? input.creatures.find((c) => keyOf(c) === input.picked) ?? input.creatures[0];
  if (!pick) return null;
  // As playerCreatures names it: as its token acts (shared/players.ts actsAs) where the player plays its character, else by the token the DM lent, which the server lets them roll for.
  const owns = pick.characterId !== undefined && (input.view.characters[pick.characterId]?.ownerIds ?? []).includes(input.me);
  const token = input.view.tokens[pick.tokenId];
  const creature: ActorTarget = owns && token ? actsAs(input.view, token) : { tokenId: pick.tokenId };
  return { key: keyOf(pick), creature, spell: areaSpellName(input.template), area: input.template.id };
}

/**
 * Opening a block (3.1): one at a time, and the panel's pick pinned to its
 * creature, so selecting targets never moves it. `sent` is a send of the
 * same block that has not settled well, which the block shows again, so it
 * offers Ask again rather than a second roll.
 *
 * Each opening takes the next stamp from the option store's count, so the
 * Dice panel's folds tell a reopened block of the same spell from the one
 * before it and open its group again (docs/design/design-v1-dice-pass.md 6.4).
 * The count comes from the caller's state, which is why every opener
 * passes it.
 */
export function openedBlock(state: Pick<OptionState, "openings">, spec: CastBlock, sent?: string): Pick<OptionState, "cast" | "picked" | "openings"> {
  const { sent: _old, opened: _stamp, ...rest } = spec;
  const opened = state.openings + 1;
  return { cast: sent !== undefined ? { ...rest, opened, sent } : { ...rest, opened }, picked: spec.key, openings: opened };
}

/** The send a reopened block takes back: one for the same creature and the same area, or the same row, still sending, refused or unknown. */
export function pendingSend(input: { spec: Pick<CastBlock, "key" | "spell" | "roll" | "area">; sends: Readonly<Record<string, CastSend>>; casts: Readonly<Record<string, unknown>>; state: (id: string) => ReceiptState | null }): CastSend | undefined {
  const { spec } = input;
  const same = (s: CastSend) => s.key === spec.key && (spec.area !== undefined ? s.area === spec.area : s.area === undefined && (spec.roll !== undefined && s.roll !== undefined ? s.roll === spec.roll : sameSpell(s.spell, spec.spell)));
  return Object.values(input.sends).find((s) => {
    if (!same(s)) return false;
    const phase = phaseOf(input.state(s.id), input.casts[s.id] !== undefined);
    return phase === "sending" || phase === "refused" || phase === "unknown";
  });
}

// The panel's folds find a cast's row by its spell's name too, so the rule lives with the options (options.ts).
export { sameSpell };

/**
 * The block's casting level (3.1): every leveled spell gets one, from its
 * own level to 9. Where the row has a stepper (pcSlots scales its damage)
 * it is the row's, and `own` is false. Elsewhere the block shows its own,
 * as for Hold Person. A cantrip and a save action have none.
 */
export function blockLevel(input: { level: number | undefined; rowSlot: number | null; picked: number | undefined; start?: number | null }): { min: number; value: number; own: boolean } | null {
  if (input.level === undefined || input.level < 1) return null;
  if (input.rowSlot !== null) return { min: input.level, value: input.rowSlot, own: false };
  // Where Pact Magic is the only pool that covers the spell, it starts at the Pact level (docs/design/design-v1-slots.md 3.2, D-261127-401).
  return { min: input.level, value: Math.max(input.level, Math.min(9, input.picked ?? input.start ?? input.level)), own: true };
}

/** A slot offer's key in the roll options' store: the creature's and the spell's, so another ask from that spell replaces it. */
export function offerKey(creature: string, spell: string): string {
  return `${creature}|${spell.toLowerCase()}`;
}

/**
 * The offers after an ask is sent (D-261127-279, 362): the spell's offer set
 * at the casting level sent where some pool of the character can cast it
 * there (`pools`, slots/logic.ts offerPools), else taken away, since an
 * ask from that spell ends the last one's offer either way.
 */
export function offersAfterSend(offers: Readonly<Record<string, SlotOffer>>, input: { key: string; spell: string; characterId: string | undefined; level: number | undefined; pools: number }): Record<string, SlotOffer> {
  const id = offerKey(input.key, input.spell);
  const { [id]: _old, ...rest } = offers;
  if (input.characterId === undefined || input.level === undefined || input.pools === 0) return rest;
  return { ...rest, [id]: { key: input.key, spell: input.spell, characterId: input.characterId, level: input.level } };
}

/** The offers less one: after its Use, or its Dismiss. */
export function offerGone(offers: Readonly<Record<string, SlotOffer>>, key: string, spell: string): Record<string, SlotOffer> {
  const { [offerKey(key, spell)]: _gone, ...rest } = offers;
  return rest;
}

/** A spell's level: its row's for a spell on the stat block, else its area preset's. */
export function spellLevel(named: Pick<NamedRoll, "section" | "level"> | null, spell: string): number | undefined {
  if (named) return named.section === "spells" ? named.level : undefined;
  return AREA_SPELLS.find((p) => sameSpell(p.name, spell))?.level;
}

/** The area preset of a spell's name, whose area a targets ask may place instead (3.1). */
export function areaPresetOf(spell: string): AreaSpell | undefined {
  return AREA_SPELLS.find((p) => sameSpell(p.name, spell));
}

/**
 * The damage a fill's field names, as the caster's own rolls: an SRD
 * preset cast by a creature with no stat block, whose block has no row to
 * roll it from. Each part with dice under its type, labelled as a row's
 * Damage labels it.
 */
export function fillRolls(spell: string, damage: string, creature: ActorTarget): PanelRoll[] {
  const parsed = parseParts(damage);
  if (!parsed.ok) return [];
  // Each roll names its type, as a row's Damage does, for the HP entry's types (docs/design/design-v1-combat-controls.md 3.4).
  return parsed.parts.flatMap((p) => ("formula" in p ? [{ formula: p.formula, label: cutLabel(`${spell} damage${p.type ? `, ${damageTypeName(p.type)}` : ""}`), creature, ...(p.type ? { type: p.type } : {}) }] : []));
}

/** The block's first line, from the player's own fill: "Dexterity save, DC 15, against Fireball at level 4". */
export function fillLine(fill: Pick<FillInput, "test" | "dc"> | null, spell: string, slot: number | undefined): string {
  const against = `${spell}${slot !== undefined ? ` at level ${slot}` : ""}`;
  if (!fill) return `Against ${against}. The DM sets the save and the DC.`;
  if (fill.test.kind === "none") return `No save, against ${against}`;
  const ability = ABILITY_NAMES[fill.test.ability];
  const what = fill.test.kind === "save" ? `${ability} save` : `${ability} check`;
  return fill.dc === null ? `${what} against ${against}. The DM sets the DC.` : `${what}, DC ${fill.dc}, against ${against}`;
}

/** The damage a send rolls as words: "9d6 Fire", "9d6 Fire + 2d8 Radiant". */
export function rollWords(rolls: readonly PanelRoll[]): string {
  return rolls
    .map((r) => {
      const type = labelDamageType(r.label);
      return `${r.formula}${type ? ` ${damageTypeName(type)}` : ""}`;
    })
    .join(" + ");
}

/**
 * The block's send buttons (3.1): with damage, "Roll 9d6 Fire and ask" and
 * "Ask, the DM rolls". With none, one "Ask the DM", and for a preset with
 * no save "Ask the DM to apply".
 */
export function sendWords(input: { rolls: readonly PanelRoll[]; save: boolean }): { first: string; dmRolls: string | null } {
  if (input.rolls.length > 0) return { first: `Roll ${rollWords(input.rolls)} and ask`, dmRolls: "Ask, the DM rolls" };
  return { first: input.save ? "Ask the DM" : "Ask the DM to apply", dmRolls: null };
}

/**
 * Target names in reading order: by name, a trailing number counted as a
 * number, so "Mook 1, Mook 10, Mook 32" and not the order a box drag
 * picked them in.
 */
export function byName(names: readonly string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** The words a targets line starts with: "Targets (2): Goblin 1, Goblin 2". */
export function targetsLine(names: readonly string[]): string {
  return names.length === 0 ? "Select the creatures it targets on the map." : `Targets (${names.length}): ${byName(names).join(", ")}`;
}

/** The refusal of a selection past what one ask names, before anything rolls, so no target is dropped unseen. */
export const TOO_MANY_TARGETS = `An ask names at most ${LIMITS.rollTargets} targets. Select fewer.`;

/** The refusal of a send with no target, on the disabled button. */
export const SELECT_TARGETS = "Select the creatures it targets";

/**
 * Why the block cannot send now, else null (3.1): no connection or a
 * preview, no caster token on this scene, a targets ask with none, or
 * three asks waiting, counted as the server counts them.
 */
export function sendBlocked(input: { blocked: string | null; casterName: string; caster: Token | undefined; targets: number | null; waiting: number }): string | null {
  if (input.blocked) return input.blocked;
  if (!input.caster) return `${input.casterName} is not on this scene.`;
  if (input.targets === 0) return SELECT_TARGETS;
  if (input.targets !== null && input.targets > LIMITS.rollTargets) return TOO_MANY_TARGETS;
  if (input.waiting >= LIMITS.castsPerMember) return ASKS_WAITING;
  return null;
}

/**
 * The asks that count against the viewer's cap, as the server counts them:
 * their own whose caster exists and they own now. Their view holds exactly
 * the asks whose caster they own, the projection's rule, whether or not the
 * caster's token is on the scene they see, so this counts their own there.
 */
export function waitingCount(view: Pick<RoomState, "casts">, you: Pick<Viewer, "memberId">): number {
  return Object.values(view.casts).filter((ask) => ask.by === you.memberId).length;
}

/** The ask an open block sends, less its id and its damage roll, which the send adds. */
export function askInput(input: { caster: string; sceneId: string; spell: string; slot?: number | undefined; area?: string | undefined; targets: readonly string[]; roll?: string | undefined }): Omit<CastInput, "id" | "damage"> {
  const out: Omit<CastInput, "id" | "damage"> = { caster: input.caster, sceneId: input.sceneId, spell: cutLabel(input.spell) };
  if (input.slot !== undefined) out.slot = input.slot;
  if (input.area !== undefined) out.area = input.area;
  else {
    // The block refuses a selection past the limit before anything goes (sendBlocked), so nothing is cut here unseen.
    out.targets = [...input.targets];
    if (input.roll !== undefined) out.roll = input.roll;
  }
  return out;
}

/** What a committed roll rolled, by type: "Rolled 31 Fire", "Rolled 31 Fire + 9 Radiant". Null without a line. */
export function rolledText(lines: readonly LogEntry[]): string | null {
  const rolls = rollsOf(lines);
  if (rolls.length === 0) return null;
  const secret = lines.some((line) => line.data?.type === "dice" && line.data.to === "dm");
  return `Rolled ${rolls.map((r) => `${r.total.toLocaleString("en-US")}${labelDamageType(r.label) ? ` ${damageTypeName(labelDamageType(r.label)!)}` : ""}`).join(" + ")}${secret ? ", Secret" : ""}`;
}

// ------------------------------------------------------------ sends

/** An ask this page sent, kept until it settles: its id is its receipt tag, and `ask` is what Ask again sends anew. */
export type CastSend = {
  id: string;
  /** The creature's key, whose row or block shows it. */
  key: string;
  spell: string;
  /** The row's named roll, or the area, as the block was opened for. */
  roll?: string;
  area?: string;
  ask: Omit<CastInput, "id" | "damage">;
  /** The caster's damage roll it named, which Ask again names again, never rolling it twice (3.1). */
  damage?: { tag: string; parts: number };
};

export type CastSends = { sends: Record<string, CastSend>; withdrawing: Record<string, true> };

/** One Room page's unsettled asks (client/state/scope.ts). */
export const castSendsSlot = scopeSlot(() => createStore<CastSends>(() => ({ sends: {}, withdrawing: {} })));

/**
 * The asks' receipts by ask id, in a tracker of their own: the rolls'
 * tracker toasts a settled tag no surface shows, and an ask is no roll
 * (useRollToasts).
 */
export const castReceiptsSlot = scopeSlot(() => new ReceiptTracker());

/** Where a send stands: waiting for its answer, asked (in the view), refused, unknown, or settled and gone from the view. */
export type CastPhase = "sending" | "asked" | "refused" | "unknown" | "closed";

export function phaseOf(state: ReceiptState | null, inView: boolean): CastPhase {
  if (inView) return "asked";
  if (state === null || state.state === "sending" || state.state === "checking") return "sending";
  if (state.state === "refused") return "refused";
  if (state.state === "unknown") return "unknown";
  return "closed";
}

/** The words a refused or unknown send shows, doc 1's for an unknown (8.7). */
export function sendSays(state: ReceiptState | null): string | null {
  if (state?.state === "refused") return state.text || state.message;
  if (state?.state === "unknown") return "This may have happened. Check Chat.";
  return null;
}

/** What a send needs from the room, apart from React. */
export type CastEnv = {
  store: StoreApi<CastSends>;
  tracker: Pick<ReceiptTracker, "sending" | "answer" | "forget" | "state" | "lookup">;
  connected(): boolean;
  dispatch(op: ClientOp, opts: { quiet: true; onAnswer: OnAnswer; onRemint?: OnRemint }): number | null;
  /** Rolls the damage as a Dice panel roll: its tag and how many batches it went in, or null for nothing sent. */
  rollDamage(rolls: PanelRoll[], override?: RollModeOverride): { tag: string; parts: number } | null;
  newId(): string;
  /** A send took a fresh id on the way (OnRemint): what shows it, such as the open block, follows it. */
  renamed?(from: string, to: string): void;
  view(): Pick<RoomState, "casts"> | null;
  /** The unsettled sends, kept for a reload (castDraft). */
  save(sends: readonly CastSend[]): void;
  notify(text: string): void;
};

/** A send still waits for its answer, so a second tap on its block does nothing. */
function unsettled(env: CastEnv, send: CastSend): boolean {
  return phaseOf(env.tracker.state(send.id), env.view()?.casts[send.id] !== undefined) === "sending";
}

function persist(env: CastEnv): void {
  const sends = env.store.getState().sends;
  const view = env.view();
  env.save(Object.values(sends).filter((s) => view?.casts[s.id] === undefined && env.tracker.state(s.id)?.state !== "committed"));
}

/** The send of a block, for its creature and spell, that still waits, if any. */
export function busySend(env: CastEnv, key: string, spell: string): CastSend | undefined {
  return Object.values(env.store.getState().sends).find((s) => s.key === key && s.spell === spell && unsettled(env, s));
}

/**
 * One tap of the block's send (3.1): with `rolls`, the damage first as a
 * Dice panel roll, then the ask naming it, on the same socket and in that
 * order. Nothing goes while the block's last send still waits, or without
 * a connection. Returns the ask's id, or null for nothing asked.
 */
export function askFor(env: CastEnv, input: { key: string; spell: string; roll?: string; area?: string; ask: Omit<CastInput, "id" | "damage">; rolls: PanelRoll[] | null; override?: RollModeOverride }): string | null {
  if (busySend(env, input.key, input.spell) || !env.connected()) return null;
  let damage: CastSend["damage"];
  if (input.rolls && input.rolls.length > 0) {
    const rolled = env.rollDamage(input.rolls.map((r) => ({ ...r, modeEligible: false })), input.override);
    if (!rolled) return null;
    damage = rolled;
  }
  return send(env, { key: input.key, spell: input.spell, ask: input.ask, ...(input.roll !== undefined ? { roll: input.roll } : {}), ...(input.area !== undefined ? { area: input.area } : {}), ...(damage ? { damage } : {}) });
}

/**
 * A refused or unknown send asked again (3.1): a new ask, naming the same
 * roll and never rolling it again. `ask` is the block's ask as it stands
 * now, where the block is open, else the one first sent.
 */
export function askAgain(env: CastEnv, id: string, ask?: Omit<CastInput, "id" | "damage">): string | null {
  const old = env.store.getState().sends[id];
  if (!old || !env.connected()) return null;
  const phase = phaseOf(env.tracker.state(id), env.view()?.casts[id] !== undefined);
  if (phase !== "refused" && phase !== "unknown") return null;
  const next = send(env, { ...old, ask: ask ?? old.ask });
  if (next !== null) forgetSend(env, id);
  return next;
}

function send(env: CastEnv, base: Omit<CastSend, "id">): string | null {
  // The ask's id is its receipt tag. The store may give it a fresh one on the way (docs/design/design-v1-player-limits.md
  // 3.4), and the send, its receipt and what shows it move to that one, so its answer finds them.
  let id = env.newId();
  const record: CastSend = { ...base, id };
  const op: ClientOp = { t: "cast.ask", cast: { ...base.ask, id, ...(base.damage ? { damage: base.damage } : {}) } };
  env.tracker.sending(id, 0);
  env.store.setState((s) => ({ sends: { ...s.sends, [id]: record } }));
  const onRemint: OnRemint = (ids) => {
    const was = id;
    const next = ids.get(was);
    if (next === undefined) return;
    id = next;
    env.tracker.forget(was, 0);
    env.tracker.sending(next, 0);
    env.store.setState((s) => {
      const { [was]: kept, ...sends } = s.sends;
      return kept ? { sends: { ...sends, [next]: { ...kept, id: next } } } : {};
    });
    env.renamed?.(was, next);
    persist(env);
  };
  const n = env.dispatch(op, {
    quiet: true,
    onAnswer: (answer, refusal, cause) => {
      env.tracker.answer(id, 0, answer, refusal, cause);
      if (answer === "taken") env.notify(`Asked the DM for saves against ${base.spell}.`);
      persist(env);
    },
    onRemint,
  });
  if (n === null) {
    // A roll that went without its ask is kept, so Ask again names it rather than rolling again.
    if (base.damage) env.tracker.answer(id, 0, "refused", { code: "invalid", message: "The ask did not go. Ask again.", text: "The ask did not go. Ask again." });
    else {
      env.tracker.forget(id, 0);
      env.store.setState((s) => {
        const { [id]: _gone, ...sends } = s.sends;
        return { sends };
      });
      return null;
    }
  }
  persist(env);
  return id;
}

/** Drops a settled send the person closed: a refusal or an unknown they read. */
export function forgetSend(env: CastEnv, id: string): void {
  env.store.setState((s) => {
    const { [id]: _gone, ...sends } = s.sends;
    return { sends };
  });
  persist(env);
}

/**
 * The open block follows its send when the send changes outside it, as in
 * the list above the card while its group is folded or another creature
 * is picked (3.2): `to` is the retry's id, or null for a Close, which lets
 * the block go. A block on another send stays as it is.
 */
export function followSend(options: Pick<StoreApi<Pick<OptionState, "cast">>, "setState">, from: string, to: string | null): void {
  options.setState((s) => (s.cast?.sent !== from ? {} : to === null ? { cast: null } : { cast: { ...s.cast, sent: to } }));
}

/** Ask again in the list above the card, the open block moved to the retry, so unfolding shows it rather than offering a second ask. */
export function retryFromList(env: CastEnv, options: Pick<StoreApi<Pick<OptionState, "cast">>, "setState">, id: string, seen?: (retryId: string) => void): string | null {
  const next = askAgain(env, id);
  if (next !== null) {
    followSend(options, id, next);
    // Called here, before any render, so the retry is never first seen in the view.
    seen?.(next);
  }
  return next;
}

/**
 * Whether the open block is done (3.2): its ask waits in the view, or
 * settled and went, or its send is gone from this page's sends, closed or
 * asked again where the block could not follow, so it never offers a
 * second ask for the same spell.
 */
export function blockDone(cast: CastBlock | null, sends: Readonly<Record<string, CastSend>>, phase: CastPhase | null): boolean {
  if (!cast || cast.sent === undefined) return false;
  return phase === "asked" || phase === "closed" || sends[cast.sent] === undefined;
}

/** A player's Withdraw (3.2): closes the ask, busy until it leaves the view or is refused. */
export function withdrawAsk(env: CastEnv, askId: string): number | null {
  if (env.store.getState().withdrawing[askId] || !env.connected()) return null;
  env.store.setState((s) => ({ withdrawing: { ...s.withdrawing, [askId]: true } }));
  const done = () =>
    env.store.setState((s) => {
      const { [askId]: _gone, ...withdrawing } = s.withdrawing;
      return { withdrawing };
    });
  const n = env.dispatch({ t: "cast.close", castId: askId, end: "withdrawn" }, {
    quiet: true,
    onAnswer: (answer, refusal) => {
      done();
      if (answer === "refused") env.notify(refusal?.text ?? refusal?.message ?? "Not withdrawn.");
    },
  });
  if (n === null) done();
  return n;
}

/** A line leading the options (3.2): an ask in the view, a send that waits for its answer, or one refused or unknown, which keeps Ask again. */
export type WaitingLine = { id: string; spell: string; caster: string; phase: "asked" | "sending" | "refused" | "unknown" };

/**
 * Every ask of the player's that leads the Dice panel's options, with or
 * without a creature to pick and whatever rows it has: the asks in their
 * view (the projection holds only those whose caster they own), the sends
 * still waiting for an answer, and the sends refused or unknown that the
 * person has not closed, oldest first. `held` is the send an open block
 * shows in place, left out here.
 */
export function waitingLines(view: Pick<RoomState, "casts">, sends: Readonly<Record<string, CastSend>>, state: (id: string) => ReceiptState | null, held: string | null = null): WaitingLine[] {
  const out: WaitingLine[] = Object.values(view.casts)
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    .map((ask: CastAsk) => ({ id: ask.id, spell: ask.spell, caster: ask.caster, phase: "asked" }));
  for (const send of Object.values(sends)) {
    if (view.casts[send.id] !== undefined || send.id === held) continue;
    const phase = phaseOf(state(send.id), false);
    if (phase === "sending" || phase === "refused" || phase === "unknown") out.push({ id: send.id, spell: send.spell, caster: send.ask.caster, phase });
  }
  return out;
}

/**
 * Brings back the sends a reload left unsettled (3.2) and settles each by
 * its receipt, looked up once. Nothing is sent again: an unknown stays
 * unknown until the person acts.
 */
export function restoreSends(env: CastEnv, sends: readonly CastSend[]): void {
  if (sends.length === 0) return;
  env.store.setState((s) => ({ sends: { ...Object.fromEntries(sends.map((x) => [x.id, x])), ...s.sends } }));
  for (const send of sends) void env.tracker.lookup(send.id).then(() => persist(env));
}

// ------------------------------------------------------------ the session draft

/** By member as well as room: the tab may come back as another member, who must not read the first one's questions. */
const draftKey = (roomId: string, memberId: string) => `rvtt.castAsk.${roomId}.${memberId}`;
/** Where the sends were kept before the key named the member. Nothing in them says whose they are, so they are removed unread. */
const unnamedKey = (roomId: string) => `rvtt.castAsk.${roomId}`;

/** The unsettled sends a reload settles, kept in session storage as the group save keeps its draft. */
export function readCastDraft(roomId: string, memberId: string, storage: Pick<Storage, "getItem" | "removeItem"> | undefined = sessionStore()): CastSend[] {
  try {
    storage?.removeItem(unnamedKey(roomId));
    const raw = storage?.getItem(draftKey(roomId, memberId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s): s is CastSend => typeof s === "object" && s !== null && typeof (s as CastSend).id === "string" && typeof (s as CastSend).key === "string" && typeof (s as CastSend).ask === "object") : [];
  } catch {
    return [];
  }
}

export function writeCastDraft(roomId: string, memberId: string, sends: readonly CastSend[], storage: Pick<Storage, "setItem" | "removeItem"> | undefined = sessionStore()): void {
  try {
    if (sends.length === 0) storage?.removeItem(draftKey(roomId, memberId));
    else storage?.setItem(draftKey(roomId, memberId), JSON.stringify(sends));
  } catch {
    // A full or blocked storage loses only the reload's settling, never the ask.
  }
}

function sessionStore(): Storage | undefined {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------ closing toasts

/** The toast when an ask's closing line arrives (3.2): the same for an Apply and a close with nothing to apply. */
export function closedText(line: { spell: string; end?: "done" | "dismissed" | "withdrawn" }): string | null {
  if (line.end === "done") return `The DM resolved ${line.spell}.`;
  if (line.end === "dismissed") return `The DM set ${line.spell} aside.`;
  return null;
}
