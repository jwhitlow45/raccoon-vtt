import { hpHolder } from "#shared/landings.ts";
import type { ConditionKey, Effect, RoomState, Token } from "#shared/model.ts";
import { anyPlayer, playersToken } from "#shared/project.ts";
import { MAX_DAMAGE_PARTS, type ActorTarget, type DurationInput, type OpOf, type OutcomeDamage } from "#shared/protocol.ts";
import type { Defense } from "#shared/dice/defenses.ts";
import { DAMAGE_TYPES, type DamageType } from "#shared/rules/damage.ts";
import { formatFormula, parseFormula } from "#shared/dice/formula.ts";
import { effectName } from "#shared/logText.ts";
import { nonnegativeDamageParts } from "#shared/rules/typedDamage.ts";
import { capitalized } from "#shared/text.ts";
import { damageSummary, type DamageSummaryLines } from "../damageSummaryLines.ts";
import type { Labels } from "../../../lib/labels.ts";
import { creatureRolls, type DiceView } from "../creature.ts";
import type { Page, Stood } from "./chain.ts";
import { onPageScene, pressed, stateOf } from "./chain.ts";
import { conditionSkip, damageWords, dealtTypes, parseParts, partAmounts, planTargets, rowDamage, worstCase, type OutcomeCondition, type PartAmount, type PlanRow } from "./outcome.ts";
import { rowResult, type Mark, type RowBase } from "./rows.ts";
import { parseDamageOverride } from "./damageInput.ts";
import { askTarget } from "../../rolls/logic.ts";
import { actorOf } from "../../combat/logic.ts";

/** An ask names a creature by its id, so what this device calls it plays no part. */
const NO_LABELS: Labels = new Map();

/**
 * What the outcome does to each row (docs/design/design-v1-roll-options.md 5.4)
 * and the plan Apply freezes from them (5.5), read from the page and the
 * DM's view at the moment of reading.
 */

export type RowOutcome = {
  result: Mark | null;
  /** A failed save turned to a pass by Legendary Resistance. */
  resisted: boolean;
  /** What the row takes: the DM's own amount where typed, else the worked-out one. */
  amount: number;
  /** The worked-out amount, from the parts, the save and the row's defenses, whatever the DM typed over it. Null until nonempty damage is known. */
  computed: number | null;
  /** Why the page leaves the row out, for now or in what it applied (awayWords). It then has no result and takes nothing. */
  away: string | null;
  /** What the amount alone does not say: "Immune to fire: 9 radiant", "Typed 5, worked out 12", else "". */
  words: string;
  summary?: DamageSummaryLines;
  conditions: OutcomeCondition[];
  /** Why a condition does not go on: "Immune to Frightened". */
  skips: string[];
  /** Offered on a failed save of a creature with uses left. */
  legendaryLeft: number;
  /** The row's qualified defenses, for its switches. */
  qualified: { key: string; words: string }[];
  /** Evasion reaches this save: a Dexterity save that halves. */
  evasionApplies: boolean;
  /** Whether the row counts Evasion: the DM's switch, else what the creature's block or stat block says. */
  evasion: boolean;
  /**
   * The damage types its amount carries (outcome.ts dealtTypes), for the
   * Regeneration note (docs/design/design-v1-combat-controls.md 3.4): none when it
   * takes nothing. A plain override keeps the worked-out parts' types,
   * and a typed override supplies its own.
   */
  types: DamageType[];
  /** Incoming parts and the DM's choices, for authoritative application. */
  damage?: OutcomeDamage;
  error?: string;
};

/** How a creature stands, by what an outcome can change of it that its row is worked out from. */
function standing(view: Pick<RoomState, "tokens" | "characters">, target: ActorTarget): Stood {
  const actor = actorOf(view, target);
  const effects = [...new Set(actor?.effects?.map((e) => e.key))];
  const legendary = actor?.legendary ? Math.max(0, actor.legendary.resistMax - actor.legendary.resistUsed) : 0;
  return { ...(effects.length > 0 ? { effects } : {}), ...(actor?.hp ? { hp: actor.hp.cur + actor.hp.temp } : {}), ...(legendary > 0 ? { legendary } : {}) };
}

/** The outcome's damage parts with their amounts, once typed or rolled, or null while a roll waits. */
export function amountsOf(page: Pick<Page, "outcome" | "damage">, fillType?: DamageType): PartAmount[] | null {
  if (page.outcome.damage.trim() === "") return [];
  const parsed = parseParts(page.outcome.damage, fillType);
  if (!parsed.ok) return null;
  return partAmounts(parsed.parts, page.damage?.state === "committed" ? (page.damage.amounts ?? []) : []);
}

/** The DC of the save that ends the conditions: the DM's own, else the page's, null while neither is set. */
export function saveEndsDc(page: Page): number | null {
  return page.outcome.saveEnds ? (page.outcome.saveEnds.dc ?? page.dc) : null;
}

/** The save a failed row's conditions carry, or undefined for none. */
function saveOf(page: Page): NonNullable<Effect["save"]> | undefined {
  const dc = saveEndsDc(page);
  if (!page.outcome.saveEnds || dc === null) return undefined;
  return { ability: page.outcome.saveEnds.ability, dc, ...(page.spell ? { spell: true as const } : {}) };
}

/** The conditions' end as a duration input on one creature (5.4): its own turn, or a row of the fight. */
export function durationFor(page: Page, target: ActorTarget): DurationInput | undefined {
  const { lasts } = page.outcome;
  if (lasts.mode === "none") return undefined;
  const of = lasts.anchor === "own" ? target : { entryId: lasts.anchor };
  return lasts.mode === "rounds" ? { mode: "rounds", rounds: lasts.rounds, of } : { mode: lasts.mode, of };
}

export function rowOutcome(page: Page, row: RowBase, dice: DiceView, amounts: PartAmount[] | null): RowOutcome {
  const state = stateOf(page, row);
  // An outcome changes what it was worked out from: it gives the condition, takes the HP and spends the Legendary Resistance. Once
  // applied, the row says what it did by how the creature stood at the press (LP118-3), whatever became of the creature since (SVT-5).
  const kept = pressed(page) ? page.stood?.[row.holder] : undefined;
  const stood = kept ?? standing(dice.view, row.target);
  const effects = (stood.effects ?? []).map((key) => ({ key }));
  const rolls = kept?.defenses ? { defenses: kept.defenses, evasion: kept.evasion === true } : creatureRolls(dice, row.target, effects);
  const base = rowResult(row, state, page.test, page.dc);
  const legendaryLeft = base === "fail" && page.test.kind === "save" ? (stood.legendary ?? 0) : 0;
  const resisted = legendaryLeft > 0 && state.legendary === true;
  const result: Mark | null = resisted ? "pass" : base;
  const defenses = rolls?.defenses ?? [];
  const qualifiedOn = new Set(state.qualifiedOn ?? []);
  const qualified = defenses
    .filter((d) => d.qualifier !== undefined)
    .map((d) => ({ key: `${d.kind}:${d.of}:${d.qualifier ?? ""}:${d.source}`, words: `${d.kind === "immune" ? "Immune to" : d.kind === "resist" ? "Resists" : "Vulnerable to"} ${d.of} ${d.qualifier}` }));
  const evasionApplies = page.test.kind === "save" && page.test.ability === "dex" && page.outcome.onPass === "half";
  const evasion = state.evasion ?? rolls?.evasion ?? false;
  const away = awayWords(page, row, dice.view);
  const took = pressed(page) && page.took ? (page.took[row.holder] ?? 0) : undefined;
  const out: RowOutcome = { result, resisted, away, amount: 0, computed: null, words: "", conditions: [], skips: [], legendaryLeft, qualified, evasionApplies, evasion, types: [] };
  if (away !== null) return { ...out, result: result === "skip" ? result : null, resisted: false, legendaryLeft: 0, qualified: [], evasionApplies: false };
  if (result === null || result === "skip" || state.gone) return out;
  let types: DamageType[] = [];
  if (amounts) {
    const incoming = incomingDamage(page, state, amounts, result, evasion);
    const dealt = rowDamage(incoming.parts, result, { onPass: page.test.kind === "none" ? "none" : page.outcome.onPass, dexSave: evasionApplies, row: { defenses, qualifiedOn, evasion, effects } });
    if (incoming.parts.length > 0) out.summary = damageSummary(incoming.parts, { result: dealt, defenses, qualifiedOn, ...(result === "pass" ? { saved: page.test.kind === "none" ? "none" as const : page.outcome.onPass } : {}) });
    out.amount = dealt.amount;
    out.computed = amounts.length > 0 && page.outcome.damage.trim() ? dealt.amount : null;
    types = dealtTypes(amounts, dealt.byPart);
    // The amount shows on the row's first line, so words come only when a defense or Evasion changed it.
    out.words = amounts.length > 0 && dealt.notes.length > 0 ? damageWords(amounts, dealt) : "";
    if (amounts.length > 0) out.damage = incoming;
  }
  if (state.amount !== undefined) {
    delete out.damage;
    delete out.summary;
    const parsed = parseDamageOverride(state.amount);
    if (!parsed.ok) {
      out.error = parsed.error;
      out.amount = 0;
      out.words = parsed.error;
    } else if (parsed.parts) {
      const dealt = rowDamage(parsed.parts, "fail", { onPass: "none", dexSave: false, row: { defenses, qualifiedOn, evasion: false, effects } });
      out.summary = damageSummary(parsed.parts, { result: dealt, defenses, qualifiedOn });
      out.amount = dealt.amount;
      out.words = `Typed ${state.amount}: ${damageWords(parsed.parts, dealt)}`;
      types = dealtTypes(parsed.parts, dealt.byPart);
      out.damage = { parts: parsed.parts, ...(state.qualifiedOn?.length ? { qualifiedOn: state.qualifiedOn } : {}) };
    } else {
      out.summary = damageSummary([{ amount: parsed.amount }]);
      out.amount = parsed.amount;
      out.words = out.computed !== null ? `Typed ${parsed.amount}, worked out ${out.computed}` : `Typed ${parsed.amount}`;
    }
  }
  // Only parts that deal damage contribute to the Regeneration note.
  out.types = out.amount > 0 ? types : [];
  // A creature that takes no damage from a fall lands on its feet (SRD 5.2.1, docs/design/design-v1-floors.md phase 4, 4.4), once its damage is known.
  const unhurtFall = page.source.kind === "fall" && amounts !== null && out.amount === 0;
  if (result === "fail" && state.conditions !== "off") {
    for (const key of page.outcome.conditions as ConditionKey[]) {
      if (unhurtFall && key === "prone") {
        out.skips.push(UNHURT_FALL);
        continue;
      }
      const skip = state.conditions === "on" ? null : conditionSkip(key, { defenses, qualifiedOn, effects, hp: stood.hp ?? null }, out.amount);
      if (skip) {
        out.skips.push(skip);
        continue;
      }
      const duration = durationFor(page, row.target);
      const save = saveOf(page);
      out.conditions.push({ key, ...(duration ? { duration } : {}), ...(save ? { save } : {}) });
    }
  }
  // The room works the damage out from the creature as it stood then, which another device can have changed in the same moment (A-SAVE-01).
  // What it took stands, with the breakdown only where that adds up to it. The conditions are those the outcome was sent with.
  if (took !== undefined && took !== out.amount) {
    const { summary: _summary, damage: _damage, ...rest } = out;
    return { ...rest, amount: took, computed: null, words: "", types: took > 0 ? out.types : [] };
  }
  return out;
}

function incomingDamage(page: Page, state: ReturnType<typeof stateOf>, parts: PartAmount[], result: "pass" | "fail", evasion: boolean): OutcomeDamage {
  return {
    parts: nonnegativeDamageParts(parts),
    save: { result, onPass: page.test.kind === "none" ? "none" : page.outcome.onPass, dex: page.test.kind === "save" && page.test.ability === "dex", evasion },
    ...(state.qualifiedOn?.length ? { qualifiedOn: state.qualifiedOn } : {}),
  };
}

/** Why a fall's row gains no Prone: it took no damage. */
export const UNHURT_FALL = "No damage from the fall, so not Prone";

/** The bound and the sent plan include the same ask, trap or fall card that Apply settles. */
/**
 * What the outcome settles beside its targets. A fall card's names the
 * creatures `settled` takes off it (FLR4INT-ASTRA-05), every token the
 * page started with by default, rows and their creatures' other tokens
 * alike (FLR4INT-ASTRA-08), which is the widest the op can be. A trap's
 * names them as a fall card's does where its occurrence names creatures
 * (docs/design/design-v1-traps.md 6.2), since the server settles such an
 * occurrence only per creature. A live page's picks and an occurrence
 * that names no one settle it whole, with none.
 */
function closingOf(page: Page, settled: readonly string[] = namesCreatures(page) ? page.source.tokenIds : []): Pick<OpOf<"actor.outcome">, "cast" | "trap" | "fall"> {
  if (page.cast) return { cast: page.cast.ask.id };
  if (page.source.kind === "fall") return { fall: { fallId: page.source.fallId, tokenIds: [...settled] } };
  if (page.source.kind !== "trap") return {};
  return { trap: { trapId: page.source.trapId, due: page.source.due, ...(namesCreatures(page) ? { tokenIds: [...settled] } : {}) } };
}

/** Whether the page's source names the creatures its Apply settles one by one: a fall card's, and a trap's that is not a live pick page and names any. */
function namesCreatures(page: Page): page is Page & { source: { tokenIds: string[] } } {
  if (page.source.kind === "fall") return true;
  return page.source.kind === "trap" && !page.source.live && page.source.tokenIds.length > 0;
}

/**
 * Whether the page's whole outcome fits one `actor.outcome` (5.5), sized
 * as Apply would send it: each row's conditions with their end and the
 * save that ends them, at the widest DC, so a plan that passes here never
 * meets the op's bound after the rolls and requests went. `beside` is what
 * it names as the room stands now (landings.ts namedBeside). Null when it
 * fits.
 */
export function pageBound(page: Page, rows: readonly RowBase[], beside: Pick<OpOf<"actor.outcome">, "roll" | "landed" | "closes"> = {}): string | null {
  const ends = page.outcome.saveEnds;
  const save = ends ? { ability: ends.ability, dc: 50, ...(page.spell ? { spell: true as const } : {}) } : undefined;
  const conditions = page.outcome.conditions as ConditionKey[];
  // Every type the damage field names, which each row's damage may carry.
  const parsed = page.outcome.damage.trim() ? parseParts(page.outcome.damage, page.fill?.damageType) : null;
  if (parsed?.ok && parsed.parts.length > MAX_DAMAGE_PARTS) return `Use at most ${MAX_DAMAGE_PARTS} damage parts.`;
  if (parsed?.ok && parsed.parts.reduce((sum, part) => sum + ("amount" in part ? part.amount : 0), 0) > 100_000) return "That number is too large.";
  for (const row of rows) {
    const state = stateOf(page, row);
    if (state.gone || state.mark === "skip" || state.amount === undefined) continue;
    const override = parseDamageOverride(state.amount);
    if (!override.ok) return `${row.name}: ${override.error}`;
  }
  const named = new Set(parsed?.ok ? parsed.parts.flatMap((p) => (p.type ? [p.type] : [])) : []);
  const types = DAMAGE_TYPES.filter((t) => named.has(t));
  return worstCase(
    rows.map((r) => r.target),
    (target) => {
      const duration = durationFor(page, target);
      return conditions.map((key) => ({ key, ...(duration ? { duration } : {}), ...(save ? { save } : {}) }));
    },
    page.fill?.name,
    {
      ...(types.length > 0 ? { types } : {}), quiet: page.secret,
      ...closingOf(page),
      ...beside,
      damage: (target) => {
        const row = rows.find((r) => r.target === target)!;
        const state = stateOf(page, row);
        if (state.amount !== undefined) {
          const override = parseDamageOverride(state.amount);
          return override.ok && override.parts ? { parts: override.parts, ...(state.qualifiedOn?.length ? { qualifiedOn: state.qualifiedOn } : {}) } : undefined;
        }
        if (!parsed?.ok) return undefined;
        // A die total can need six digits. The bound measures bytes, before that total is known.
        return incomingDamage(page, state, parsed.parts.map((p) => ({ amount: "amount" in p ? p.amount : 100_000, ...(p.type ? { type: p.type } : {}) })), "fail", false);
      },
    },
  );
}

/**
 * The tokens a row reaches its creature by on the page's scene: its own
 * first, and for a fall card each other token of the same holder the card
 * names, as when the row's token moved to another scene and the creature's
 * other one stayed (FLR4CARDS-ROWTOKEN). A token that now shows another
 * creature is none of them.
 */
function reachable(page: Page, row: RowBase, view: Pick<RoomState, "tokens" | "scenes">): Token[] {
  // By id, so which of the creature's tokens the outcome names is not the order the server listed the card's in.
  const others = page.source.kind === "fall" ? page.source.tokenIds.filter((id) => id !== row.tokenId).sort() : [];
  return [row.tokenId, ...others].flatMap((id) => {
    const token = view.tokens[id];
    return token && hpHolder(token) === row.holder && onPageScene(page, token, view) ? [token] : [];
  });
}

/** The one of them Apply lands on, or null where the page reaches none. */
const reachedBy = (page: Page, row: RowBase, view: Pick<RoomState, "tokens" | "scenes">): Token | null => reachable(page, row, view)[0] ?? null;

/** The row on another token of its creature. An ask already out, or on its way, keeps the token it named, which its answer comes back under. */
function onToken(page: Page, row: RowBase, tokenId: string): RowBase {
  if (tokenId === row.tokenId) return row;
  const asked = page.states[row.holder]?.asked || page.requests.some((r) => r.state === "sending" && r.holders.includes(row.holder));
  return { ...row, tokenId, target: { tokenId }, ...(row.askRef && "tokenId" in row.askRef && !asked ? { askRef: { tokenId } } : {}) };
}

/**
 * Whom a new ask names for a row now, by the rules the server takes one by
 * (shared/reducer/rolls.ts rollAsk), or null where it would refuse. The
 * last ask may have named a character or a token that is gone since, that no
 * player plays any more or that left the players' scene (US-12, US-14). A
 * character a player owns is asked as itself, whatever became of its
 * tokens. Any other creature is asked by a token it has now, on a fall card
 * the first one that a player plays, since the DM lends each on its own
 * (US-18).
 */
export function askNow(page: Page, row: RowBase, view: RoomState): ActorTarget | null {
  if (!row.askRef) return null;
  if ("characterId" in row.askRef) {
    const character = view.characters[row.askRef.characterId];
    if (character && anyPlayer(view, character.ownerIds)) return row.askRef;
  }
  const here = reachable(page, row, view);
  const own = view.tokens[row.tokenId];
  const tokens = here.length === 0 && own && hpHolder(own) === row.holder ? [own] : here;
  for (const token of tokens) {
    const asked = askTarget(view, token, NO_LABELS);
    if (asked && !asked.blocked) return asked.ref;
  }
  return null;
}

/** Why a row that is asked offers no new ask (askNow). */
export const ASK_REFUSED = "No player can be asked for this creature now";

/**
 * The page with each row on the token it reaches the creature by, the one
 * Apply lands on. A fall card's row can outlive its own token, and a bonus or
 * a roll that still looked that one up found no creature (US-06). A row whose
 * roll is on its way keeps its token, since the roll's line names it
 * (chain.ts rollSettled).
 */
export function seated(page: Page, view: Pick<RoomState, "tokens" | "scenes">): Page {
  const rows = page.rows.map((row) => {
    const token = reachedBy(page, row, view);
    return !token || page.rolls.some((r) => r.state === "sending" && r.holders.includes(row.holder)) ? row : onToken(page, row, token.id);
  });
  return rows.some((row, i) => row !== page.rows[i]) ? { ...page, rows } : page;
}

/** An applied row's words where the Apply did not reach its creature. */
export const MISSED_WORDS = "This save did not reach it, so it took nothing";

/**
 * What a creature sets against the page's damage and conditions. Its other
 * defenses are left out, since a kept page holds these for up to a hundred
 * creatures and some stat blocks list a dozen.
 */
function against(page: Page, row: RowBase, dice: DiceView, amounts: PartAmount[] | null): Pick<Stood, "defenses" | "evasion"> {
  const rolls = creatureRolls(dice, row.target);
  if (!rolls) return {};
  const typed = stateOf(page, row).amount;
  const override = typed === undefined ? null : parseDamageOverride(typed);
  const parts = [...(amounts ?? []), ...(override?.ok ? (override.parts ?? []) : [])];
  const counts = new Set<Defense["of"] | undefined>(["all", ...parts.map((part) => part.type), ...(page.outcome.conditions as ConditionKey[])]);
  return { defenses: rolls.defenses.filter((d) => counts.has(d.of)), ...(rolls.evasion ? { evasion: true as const } : {}) };
}

/** The page as an Apply pressed now leaves it, with the creatures it does not reach and how the others stand. It reads them where the plan does (buildPlan), so the two agree. */
export function asPressed(page: Page, dice: DiceView): Page {
  const { view } = dice;
  const { missed: _missed, took: _took, ...rest } = page;
  const amounts = amountsOf(page, page.fill?.damageType);
  const missed: string[] = [];
  const stood: Record<string, Stood> = {};
  for (const row of page.rows) {
    const token = reachedBy(page, row, view);
    if (token) stood[row.holder] = { ...standing(view, { tokenId: token.id }), ...against(page, onToken(page, row, token.id), dice, amounts) };
    else missed.push(row.holder);
  }
  return { ...rest, stood, ...(missed.length > 0 ? { missed } : {}) };
}

/**
 * Why a row takes nothing though its token is still in the view: the page
 * does not reach it where it stands now (reachedBy), so the plan leaves it
 * out. The page then neither rolls for it nor counts it, until it is back.
 * Once applied, a row says what its creature took wherever it went, and one
 * that the Apply left out says so even where it is back.
 */
export function awayWords(page: Page, row: RowBase, view: Pick<RoomState, "tokens" | "scenes">): string | null {
  if (pressed(page)) return page.missed?.includes(row.holder) ? MISSED_WORDS : null;
  const own = view.tokens[row.tokenId];
  if (!own || reachedBy(page, row, view)) return null;
  if (hpHolder(own) !== row.holder) return "Its token shows another creature now, so it takes nothing";
  return page.source.kind === "area" ? "Off the floors this area reaches, so it takes nothing" : "On another scene, so it takes nothing";
}

/** Why an area's page whose creatures all moved off the floors it reaches cannot apply. */
export const OFF_FLOOR_WORDS = "Its creatures have moved off this page's floor. Discard this page and start it again from its source.";

/**
 * Why any other page, a trap's, a fall card's or a selection's, cannot apply
 * once its creatures all moved to another scene: it covers every floor of
 * its own (onPageScene), so a trap is never settled with no one hit.
 */
export const OFF_SCENE_WORDS = "Its creatures have moved to another scene. Discard this page and start it again from its source.";

/** Why a page that started over from its Apply's own creatures lists none of them: they were deleted, or their tokens stand for other creatures now. */
export const NAMED_GONE_WORDS = "Its creatures are gone. Discard this page and start it again from its source.";

/**
 * What a page with no rows says in place of its count. One that keeps the
 * creatures its Apply named takes nobody from the map, so it never asks
 * for a selection.
 */
export function nobodyWords(page: Page, dice: DiceView): string {
  const named = page.named;
  if (!named) return "Select the creatures it hits, or place an area from it.";
  const { source } = page;
  const away = source.kind === "area" && source.tokenIds?.some((id) => {
    const token = dice.view.tokens[id];
    return token !== undefined && named.includes(hpHolder(token));
  });
  return away ? OFF_FLOOR_WORDS : NAMED_GONE_WORDS;
}

/**
 * Words when every row still in play has its creature where the page does
 * not apply (onPageScene). buildPlan leaves such rows out, so the plan would be empty, and a
 * trap's springing would still be settled with no damage and no saves. A page
 * restored from a draft started before pages took their source's floor reads this way.
 */
export function offFloorWords(page: Page, dice: DiceView): string | null {
  // A player's ask closes without a plan (Close the ask), so words that stop Apply would strand it.
  if (page.cast) return null;
  const live = page.rows.filter((r) => !stateOf(page, r).gone && stateOf(page, r).mark !== "skip");
  let elsewhere = false;
  for (const row of live) {
    // A row whose own token is gone, but whose holder has another the card names on the page, is reached as buildPlan reaches it.
    if (reachedBy(page, row, dice.view)) return null;
    const own = dice.view.tokens[row.tokenId];
    if (!own || hpHolder(own) !== row.holder) continue;
    elsewhere = true;
  }
  if (!elsewhere) return null;
  return page.source.kind === "area" ? OFF_FLOOR_WORDS : OFF_SCENE_WORDS;
}

/** Why Apply waits, in its words, or null when it may go (5.5). */
export function applyWaits(page: Page, dice: DiceView, amounts: PartAmount[] | null): string | null {
  if (page.apply === "sending") return "Applying…";
  // A DM's tap whose row has its answer, the player's or its own landed meanwhile, holds nothing up.
  const tapWaits = page.dmRolls.some((r) => r.state === "sending" && !page.states[r.holder]?.answer);
  if (page.rolls.some((r) => r.state === "sending") || tapWaits) return "Rolling…";
  if (page.damage?.state === "sending") return "Rolling…";
  if (page.requests.some(request => request.state === "sending")) return "Asking…";
  if (amounts === null) return "Type the damage, or roll it";
  if (amounts.length > MAX_DAMAGE_PARTS) return `Use at most ${MAX_DAMAGE_PARTS} damage parts.`;
  if (amounts.reduce((sum, part) => sum + Math.max(0, part.amount), 0) > 100_000) return "That number is too large.";
  if (page.outcome.saveEnds && page.outcome.conditions.length > 0 && saveEndsDc(page) === null) return "Give the save that ends it a DC";
  const stranded = offFloorWords(page, dice);
  if (stranded) return stranded;
  const live = page.rows.filter((r) => !stateOf(page, r).gone);
  for (const row of live) {
    const error = rowOutcome(page, row, dice, amounts).error;
    if (error) return `${row.name}: ${error}`;
  }
  const waiting = live.filter((r) => { const { result, away } = rowOutcome(page, r, dice, amounts); return result === null && away === null; });
  return waiting.length > 0 ? waitingWords(page, waiting) : null;
}

/**
 * What the rows with no result wait for. With no DC no total can settle, so
 * the DC comes first. An answer on its way comes by itself. Any other row
 * waits for the DM alone, so the words name what its row offers.
 */
function waitingWords(page: Page, waiting: readonly RowBase[]): string {
  if (page.dc === null) return "Type the DC, or mark them";
  const states = waiting.map((r) => stateOf(page, r));
  const count = `${waiting.length} still waiting:`;
  if (states.some((s) => s.asked || s.answer)) return `${count} mark them or wait`;
  const ways = [
    ...(states.some((s) => s.way === "type" || s.status) ? ["type"] : []),
    ...(states.some((s) => s.way === "server") ? ["roll"] : []),
    ...(states.some((s) => s.way === "ask") ? ["ask"] : []),
  ];
  return `${count} ${[...ways, "mark"].join(", ").replace(/, (?=\w+$)/, " or ")} them`;
}

/**
 * The Dice panel's row for the open group save, after its title (5.1):
 * "set up", "2 waiting", "waiting for its DC", "all answered" while its damage is still to be
 * typed or rolled, so it never says ready while Apply waits, "ready to
 * apply", and "applied".
 */
export function openSaveState(page: Pick<Page, "phase" | "outcome" | "damage" | "fill" | "dc">, waiting: number): string {
  if (page.phase === "applied") return "applied";
  if (page.phase === "setup") return "set up";
  if (waiting > 0) return page.dc === null ? "waiting for its DC" : `${waiting} waiting`;
  return amountsOf(page, page.fill?.damageType) === null ? "all answered" : "ready to apply";
}

/** How many creatures an outcome hurts. */
export function hurtBy(outcomes: readonly RowOutcome[]): number {
  return outcomes.filter((o) => o.amount > 0).length;
}

/** How many creatures an outcome gives each condition and has use Legendary Resistance, or did once it is `done`. */
function countedWords(outcomes: readonly RowOutcome[], conditions: readonly string[], done: boolean): string[] {
  const parts: string[] = [];
  for (const key of conditions) {
    const n = outcomes.filter((o) => o.conditions.some((c) => c.key === key)).length;
    if (n > 0) parts.push(`${n} ${done ? "gained " : ""}${capitalized(key)}`);
  }
  const resisted = outcomes.filter((o) => o.resisted).length;
  if (resisted > 0) parts.push(`${resisted} ${done ? "used" : "use"} Legendary Resistance`);
  return parts;
}

/** "Apply: 5 take damage, 3 Frightened". */
export function applyWords(outcomes: readonly RowOutcome[], conditions: readonly string[]): string {
  const hurt = hurtBy(outcomes);
  const words = [...(hurt > 0 ? [`${hurt} ${hurt === 1 ? "takes" : "take"} damage`] : []), ...countedWords(outcomes, conditions, false)];
  return words.length > 0 ? `Apply: ${words.join(", ")}` : NOTHING_TO_APPLY;
}

/** "3 gained Frightened", for the notice once that Apply is taken. How many it hurt is the room's to say (landings.ts withTook). */
export function didWords(outcomes: readonly RowOutcome[], conditions: readonly string[]): string {
  return countedWords(outcomes, conditions, true).join(", ");
}

/** Apply's words when nothing would change, which a page holding a player's ask reads as Close the ask, and a trap's or a fall's as SETTLE_WORDS. */
export const NOTHING_TO_APPLY = "Nothing to apply";

/** Apply's words on a trap's page where it changes no creature, as when everyone passes against a net: it still settles the springing, as a fall's page still settles its card. */
export const SETTLE_WORDS = "Settle: it changes no one";

/**
 * The plan (5.5): each creature once, only those still present, never a
 * skipped row, with its amount, its conditions with ids from `newId`, and
 * each Legendary Resistance used. Null when nothing would change, but for
 * a trap's springing or a fall card, which still has to be settled: its
 * plan names no creature (docs/design/design-v1-traps.md 4.4,
 * docs/design/design-v1-floors.md phase 4, 4.4).
 */
export function buildPlan(page: Page, dice: DiceView, amounts: PartAmount[] | null, ids: { plan: string; newId: () => string }): OpOf<"actor.outcome"> | null {
  if (amounts && (amounts.length > MAX_DAMAGE_PARTS || amounts.reduce((sum, part) => sum + Math.max(0, part.amount), 0) > 100_000)) return null;
  if (pageBound(page, page.rows) !== null) return null;
  if (offFloorWords(page, dice) !== null) return null;
  const rows: PlanRow[] = [];
  const seen = new Set<string>();
  // The creatures a fall card's or a trap's outcome takes off it: each row it reached, skipped ones too, since the DM chose that.
  const settled: string[] = [];
  const settledHolders = new Set<string>();
  for (const listed of page.rows) {
    if (seen.has(listed.holder)) continue;
    seen.add(listed.holder);
    // A retained choice never transfers to another creature that now uses the
    // token. Deleted or moved creatures are excluded from the new plan.
    const token = reachedBy(page, listed, dice.view);
    if (!token) continue;
    const row = onToken(page, listed, token.id);
    const state = stateOf(page, row);
    if (state.gone) continue;
    settled.push(row.tokenId);
    settledHolders.add(row.holder);
    if (state.mark === "skip") continue;
    const outcome = rowOutcome(page, row, dice, amounts);
    if (outcome.error) return null;
    if (outcome.result === null || outcome.result === "skip") continue;
    rows.push({ target: row.target, amount: outcome.amount, conditions: outcome.conditions, resist: outcome.resisted, types: outcome.types, ...(outcome.damage ? { damage: outcome.damage } : {}) });
  }
  // A row stands for its creature, so a card's other tokens of a creature it settled, as two riders that
  // show one character, leave the card with it where the page reaches them. Left on, the card would apply
  // that creature's fall again (FLR4INT-ASTRA-08), and a trap's occurrence its damage. The server takes off
  // the ones on another scene with their creature too (settleFallOutcome, settleTrapOutcome, FLR4-SOL-22).
  if (namesCreatures(page)) {
    for (const id of [...page.source.tokenIds].sort()) {
      const token = dice.view.tokens[id];
      if (token && !settled.includes(id) && settledHolders.has(hpHolder(token)) && onPageScene(page, token, dice.view)) settled.push(id);
    }
  }
  const targets = planTargets(rows, ids.newId);
  // The outcome closes the player's ask it answers in the same op (docs/design/design-v1-player-save-spell.md 3.3).
  // A trap's springing is settled by the outcome that applies it, in the same op (docs/design/design-v1-traps.md 4.4).
  const closing = closingOf(page, settled);
  // A fall card is settled as a springing is, even where no one is hurt (docs/design/design-v1-floors.md phase 4, 4.4), but
  // only for a creature the page reached: one it no longer reaches stays on the card, as on a trap's that names creatures.
  const settles = closing.trap !== undefined ? closing.trap.tokenIds === undefined || settled.length > 0 : closing.fall !== undefined && settled.length > 0;
  if (targets.length === 0 && !settles) return null;
  // Saves rolled in secret keep a Legendary Resistance's use line from players (docs/design/design-v1-combat-controls.md 8).
  // The creature acting is the HP lines' source (docs/design/design-v1-damage-source.md 3.5): a stat block action's or a placed area's caster.
  const origin = page.fill?.origin ?? page.fill?.caster;
  return {
    t: "actor.outcome",
    plan: ids.plan,
    ...(page.fill ? { label: page.fill.name } : {}),
    ...closing,
    targets,
    ...(page.secret ? { quiet: true as const } : {}),
    ...(origin !== undefined ? { origin: { tokenId: origin } } : {}),
  };
}

// ------------------------------------------------------------ a row in words (5.8)

export type RowWords = {
  /** How its total came: "Asked: typed 8", "Rolled 14 (1d20+2: 12)", "Fails: Stunned", or null before any. An ask without an answer waits while it is open, and has none once it closed, as with Apply. */
  how: string | null;
  /** Its pass or fail where the DM did not mark it, with why: "Fail vs DC 13", "Pass: Legendary Resistance". */
  verdict: string | null;
  /** What the outcome does that the amount does not say. */
  notes: string[];
};

function rolledText(total: number, dice: { formula: string; faces: number[]; mode?: import("#shared/dice/formula.ts").AdvantageMode; cancelled?: true }): string {
  const parsed = parseFormula(dice.formula);
  const formula = parsed.ok ? formatFormula(parsed.formula, dice.mode) : dice.formula;
  return `${total} (${formula}: ${dice.faces.join(", ")})${dice.cancelled ? ", normal: Advantage and Disadvantage cancelled" : ""}`;
}

/**
 * A row's details in words (W7B-P-11, W7B-P-12): how its total came, its
 * computed pass or fail apart from the DM's own mark, which the Fail, Pass
 * and Skip control alone shows, so a later DC change re-judges only what
 * reads as computed, and what the outcome does beyond its amount. `asking`:
 * the row's ask is open, or on its way.
 */
export function rowWords(page: Page, row: RowBase, outcome: RowOutcome, asking: boolean): RowWords {
  const s = stateOf(page, row);
  const a = s.answer;
  const against = s.asked?.dc !== undefined && page.dc !== null && s.asked.dc !== page.dc ? `, asked against DC ${s.asked.dc}` : "";
  let how: string | null = null;
  if (s.asked || a) {
    if (!a) how = `Asked, ${asking ? "waiting" : "no answer"}${against}`;
    else if (a.dice) how = `Asked: rolled ${rolledText(a.total ?? a.dice.total, a.dice)}${against}`;
    else if (a.total !== undefined) how = `Asked: typed ${a.total}${against}`;
    else if (a.noRoll) how = "Asked: failed without rolling";
    else if (a.mark) how = "Asked: marked on the request";
    else how = `Asked${against}`;
  } else if (s.way === "fails" && row.fails) how = `Fails: ${effectName(row.fails)}`;
  else if (s.rolled) how = `Rolled ${rolledText(s.rolled.total, s.rolled)}`;
  else if (s.typed !== undefined) how = `Typed ${s.typed}`;

  let verdict: string | null = null;
  const r = outcome.result;
  if (!s.mark && (r === "fail" || r === "pass") && page.test.kind !== "none") {
    const word = r === "fail" ? "Fail" : "Pass";
    const fails = a?.dice?.fails ?? s.rolled?.fails;
    if (outcome.resisted) verdict = "Pass: Legendary Resistance";
    else if (a?.mark) verdict = `${word}: the DM's mark on the request`;
    else if (fails) verdict = `Fail: ${effectName(fails)}`;
    else if (a?.noRoll) verdict = "Fail";
    else if (s.way === "fails" && row.fails && !a) verdict = "Fail";
    else verdict = page.dc !== null ? `${word} vs DC ${page.dc}` : word;
  }

  const notes: string[] = outcome.away ? [outcome.away] : [];
  if (outcome.words) notes.push(outcome.words);
  notes.push(...outcome.skips);
  if (outcome.conditions.length > 0) notes.push(`Gains ${outcome.conditions.map((c) => effectName(c.key)).join(" and ")}`);
  return { how, verdict, notes };
}

/**
 * Who reads the damage line: the switch hides a monster's damage, and a
 * spell or action of a creature a player plays rolls in the open, as that
 * player's own damage roll would (W7B-P-20).
 */
export function damageTo(page: Page, view: Pick<RoomState, "tokens" | "members" | "characters">): "all" | "dm" {
  const caster = page.fill?.caster ? view.tokens[page.fill.caster] : undefined;
  if (caster && playersToken(view, caster)) return "all";
  return page.secret ? "dm" : "all";
}
