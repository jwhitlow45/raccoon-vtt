import { hpHolder } from "#shared/landings.ts";
import type { Defense } from "#shared/dice/defenses.ts";
import { d20Formula } from "#shared/dice/formula.ts";
import { LIMITS } from "#shared/limits.ts";
import type { CastAsk, CastEnd, DiceRoll, Effect, LogEntry, RollRequest, RollTest, RoomState } from "#shared/model.ts";
import { sameScene } from "#shared/rules/floors.ts";
import type { ActorTarget, ClientOp, OpOf } from "#shared/protocol.ts";
import type { AdvantageSource } from "#shared/dice/formula.ts";
import { dcOnLine } from "#shared/dice/secret.ts";
import { ANSWERED_MEANWHILE, ASK_CLOSED } from "#shared/permissions.ts";
import type { D20Test } from "#shared/dice/bonus.ts";
import type { Labels } from "../../../lib/labels.ts";
import type { DiceView } from "../creature.ts";
import { askOp, targetKey } from "../../rolls/logic.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { renamed } from "../../../state/ids.ts";
import type { SaveOutcomeFields, SavePageAskFields, SavePageCloseFields } from "#shared/saveOutcomeContract.ts";
import { settleAskAgain } from "./reroll.ts";
import { asSave, cutLabel, testLabel, withExtra } from "../options.ts";
import type { PanelRoll } from "../useDicePanel.ts";
import { rollsOf } from "../logic.ts";
import { overrideRollSources, rollModeTo, type RollModeOverride } from "../rollMode.ts";
import { parseParts } from "./outcome.ts";
import { d20Of, groupRows, listRows, markOf, neverRolled, rowBonus, rowResult, type GroupTest, type HeldRow, type ListWay, type Mark, type RowBase, type RowState, type Way } from "./rows.ts";

/**
 * A group save's page as one state and the steps that move it
 * (docs/design/design-v1-roll-options.md 5.1 to 5.5 and 5.10), pure, so the
 * randomized test drives every order of events through the same code the
 * page runs. A step returns the page after it and the commands to send:
 * the page itself never sends anything on its own, and nothing that rolls
 * or applies is ever sent again unless the DM's own step asks for it.
 */

export type Phase = "setup" | "rolled" | "applying" | "applied";

/**
 * Where a page's rows come from until the roll freezes them (5.1): the
 * tokens a quick tap rolled, the room's selection as it changes (`live`,
 * less the creature acting, `except`), an area's caught creatures, a
 * trap's springing (docs/design/design-v1-traps.md 4.4), whose rows are the
 * creatures it hits, frozen when it went off, and which Apply settles, or
 * a fall card (docs/design/design-v1-floors.md phase 4, 4.4), whose one row
 * is the creature that fell, and which Apply removes. A trap's springing
 * that counts the creatures it hits and names none (`live`), as one past
 * its list's bound, takes the room's selection as a live selection does,
 * and Apply still settles it.
 * `tokenIds` of a live source are its last picks (followSelection), kept in
 * the draft, so a reload, which selects nothing, shows the same rows.
 * An area's `floors` are its own and those an opening joins to it, read as
 * its page starts (start.ts pageSource), where an opening joins any. Its
 * `tokenIds` are the creatures an Apply froze (reopen.ts frozenSource): the
 * page lists those from then on, whom it catches now or not, and stays an
 * area's, with its floors, its spell's slots and its caster's actions.
 */
export type Source =
  | { kind: "selection"; tokenIds: string[]; live?: true; except?: string }
  | { kind: "area"; templateId: string; floors?: string[]; tokenIds?: string[] }
  | { kind: "trap"; trapId: string; due: string; tokenIds: string[]; live?: true }
  | { kind: "fall"; fallId: string; tokenIds: string[] };

/**
 * Creatures in the order every list the page sends names them: by id. The
 * page shows its rows by the DM's own names, ties in the order their source
 * gave them, so a request, a dice line or the lines an outcome writes would
 * otherwise list creatures to players in an order only the DM holds.
 */
export function byCreature<T>(of: (item: T) => { tokenId?: string; characterId?: string }): (a: T, b: T) => number {
  return (a, b) => {
    const [x, y] = [targetKey(of(a)), targetKey(of(b))];
    return x < y ? -1 : x > y ? 1 : 0;
  };
}

/** The name players read in what the page sends them (Fill.publicName). */
export function publicName(fill: Pick<Fill, "name" | "publicName">): string {
  return fill.publicName ?? fill.name;
}

/** The name a server roll's label carries: the real one only on a roll players never see. */
function rollName(page: Pick<Page, "fill" | "secret">): string {
  return page.secret ? page.fill!.name : publicName(page.fill!);
}

/** The label of a save's own roll, a row's first however it is started. Only one that rolls anew says "save again" (reroll.ts). */
function rollLabel(page: Pick<Page, "fill" | "secret">, test: D20Test): string {
  return cutLabel(page.fill ? `${rollName(page)}, ${testLabel(test)}` : testLabel(test));
}

/** As `rollLabel`, for one invocation of the page as `override` has it. */
export function firstLabel(page: Page, test: D20Test, override?: RollModeOverride): string {
  return rollLabel(invocationPage(page, override), test);
}

/** The tokens a page in setup reads its rows from: the selection now for a live source, less the acting creature, or its last picks while nothing is selected. */
export function sourceIds(source: Source, selected: readonly string[], area?: (templateId: string) => string[]): string[] {
  // In id order from every source, so which of a creature's tokens stands for its row (rows.ts groupRows) is the same
  // whether the page reads the selection live, its saved picks or a reload, and never follows the order the room keeps
  // them in or the order they were picked in. The rows still show by name.
  return [...sourceList(source, selected, area)].sort();
}

function sourceList(source: Source, selected: readonly string[], area?: (templateId: string) => string[]): readonly string[] {
  if (source.kind === "area") return source.tokenIds ?? (area ? area(source.templateId) : []);
  if (source.kind === "fall") return source.tokenIds;
  if (!source.live || selected.length === 0) return source.tokenIds;
  return source.kind === "trap" ? selected : selected.filter((id) => id !== source.except);
}

/** A live page in setup keeps its picks as the selection changes, so the draft holds them (W7B-R2-1). The same page when nothing changed. */
export function followSelection(page: Page, selected: readonly string[]): Page {
  const source = page.source;
  if (page.phase !== "setup" || (source.kind !== "selection" && source.kind !== "trap") || !source.live || selected.length === 0) return page;
  const ids = sourceIds(source, selected);
  if (ids.length === source.tokenIds.length && ids.every((id, i) => id === source.tokenIds[i])) return page;
  return { ...page, source: { ...source, tokenIds: ids } };
}

export type Fill = {
  /** The spell's or action's name: "Fireball". The page and the DM's own secret lines name it. */
  name: string;
  /**
   * The name every string the page sends to players uses, each request's
   * note and the label of a roll made in the open, where it differs from
   * `name`: a trap's name once found, else "Trap" (docs/design/design-v1-traps.md
   * 4.4), so the page never names a trap the players have not found.
   */
  publicName?: string;
  /** What the page cannot know, under the fill line: a trap's DM note. */
  note?: string;
  /** The fill line: "From Fireball: Dexterity save, DC 15, 8d6 fire, half on a pass." */
  from: string;
  /** The recharge action it came from, marked Used on Apply (6.4). */
  recharge?: { holder: string; key: string };
  /** The type a bare number in the damage field takes: "28" from Fireball is fire. */
  damageType?: import("#shared/rules/damage.ts").DamageType;
  /** The token whose action or spell it is, whose own damage a player's creature rolls in the open. */
  caster?: string;
  /**
   * The token acting, for a custom area with no spell preset, where
   * `caster` would change who reads the damage roll (D-261222-269). Only the
   * HP lines' source reads it (docs/design/design-v1-damage-source.md 3.5).
   */
  origin?: string;
};

export type OutcomeForm = {
  /** The damage field as typed or filled. Empty with no damage. */
  damage: string;
  onPass: "half" | "none";
  conditions: string[];
  /** The conditions' end, as DurationFields keeps it, and the save that ends them. */
  lasts: { mode: "none" | "turnStart" | "turnEnd" | "rounds"; rounds: number; anchor: "own" | string };
  /** `dc` null is the page's DC, as a repeated save is against the first one's, read when Apply builds its plan. */
  saveEnds: { ability: "str" | "dex" | "con" | "int" | "wis" | "cha"; dc: number | null } | null;
  /** A spell's slot level, where it scales. */
  slot?: number;
};

export type Settle = "sending" | "committed" | "refused" | "unknown";

/**
 * How a creature stood as Apply was pressed: the keys of its effects, its
 * HP with the temporary ones, its Legendary Resistances left, and the
 * defenses and Evasion that count for the page's damage and conditions. An
 * outcome can change the first three, and a new form, another stat block or
 * the creature's delete the rest (SVT-5). Its row is worked out from them.
 * No `defenses` is a page applied before it kept them, or while the
 * creature's block could not be read.
 */
export type Stood = { effects?: Effect["key"][]; hp?: number; legendary?: number; defenses?: Defense[]; evasion?: true };

export type Page = {
  id: string;
  sceneId: string;
  phase: Phase;
  source: Source;
  fill: Fill | null;
  test: GroupTest;
  dc: number | null;
  secret: boolean;
  spell: boolean;
  switches: { dcShown: boolean; resultShown: boolean };
  /** Frozen at the roll. In setup the rows follow the source, and these are the last read. */
  rows: RowBase[];
  /**
   * The creatures an Apply of this save named, by holder, where the DM never
   * picked them: an area's, a player's ask's, a trap's or a fall's. Start
   * over lists them and nobody else (reopen.ts startedOver, setupRows).
   */
  named?: string[];
  /**
   * The creatures the last Apply did not reach, by holder, as it was pressed
   * (plan.ts asPressed). Its rows go by these while it stands, wherever their
   * tokens are by then. The kept choices hold them too, since a page that Redo
   * locks again has no plan. An editable page reads where each stands now.
   */
  missed?: string[];
  /** How each of the others stood then, kept as `missed` is: an applied row says what the outcome did by these (Stood). */
  stood?: Record<string, Stood>;
  /** What the room then did to each creature's HP, nothing where it names none, kept as `missed` is (landings.ts withTook). Left out until that is known. */
  took?: Record<string, number>;
  /** How many creatures the pressed Apply hurts and what else it does, counted (plan.ts didWords), for its notice, which can come while the panel is closed (lifecycle.ts). A draft from before `hurt` counts them in `did`. */
  hurt?: number;
  did?: string;
  states: Record<string, HeldRow>;
  /** "Monsters roll", once the DM pressed it: the choice for all, which every monster without a way of its own follows (stateOf). */
  monstersRoll?: ListWay;
  outcome: OutcomeForm;
  /** Each server roll the page sent, with the rows it rolled. */
  rolls: { tag: string; holders: string[]; state: Settle; says?: string }[];
  /** What became of each ask for saves. Whether one the server took still waits for answers is the room's to say (openRequests): its `open` is no more than that the room had it. `refs` holds the rows a replacement on its way asks by another token than their last ask named (reroll.ts askAgain), which each takes as its own once the server has it. */
  requests: { rollId: string; holders: string[]; state: "sending" | "open" | "refused"; says?: string; selected?: string[]; replaces?: string[]; dc?: number; refs?: Record<string, ActorTarget> }[];
  /** The DM's one tap on an asked row (5.2). */
  dmRolls: { tag: string; holder: string; state: Settle; says?: string }[];
  /** The damage line. `imported` is the caster's own roll an ask brought (castFill), which the page never sent, and `by` its roller, kept here since the page can let go of its ask. */
  damage: { tag: string; state: Settle; amounts?: (number | undefined)[]; says?: string; imported?: true; by?: string } | null;
  plan: (OpOf<"actor.outcome"> & SaveOutcomeFields) | null;
  apply: "idle" | "sending" | "unknown" | "refused" | "taken";
  applySays?: string;
  rolledAt?: string;
  /** The DM set something on the page itself, such as its DC, its damage or a creature's total, so another start asks before it takes the page's place (start.ts holdsWork). */
  touched?: true;
  /** A quick tap from the Dice panel (4.4): the page rolls as soon as its rows are read, with the choices the tap took. */
  rollNow?: { sources: AdvantageSource[] };
  /** The player's ask for saves the page answers (docs/design/design-v1-player-save-spell.md 3.3), until it reads the ask's end. */
  cast?: PageCast;
  /** Why the page let go of its ask: "Thorn withdrew the ask." Apply then works as a plain group save. */
  castNote?: string;
};

/**
 * The ask a page holds: the ask as the DM's view had it at Open, and its
 * caster's name then, for the page's words. `blocked` is why Apply waits
 * for good: the ask was resolved elsewhere, or closed with an end the page
 * cannot read. `closing` is the phase a Close the ask left, while the
 * close is on its way or unknown. `says` is why the caster's roll was not
 * taken (castFill).
 */
export type PageCast = { ask: CastAsk; who: string; blocked?: string; closing?: "setup" | "rolled"; says?: string };

export type Command =
  | { kind: "dice"; tag: string; rolls: PanelRoll[]; to: "all" | "dm"; dc?: number }
  | { kind: "op"; op: ClientOp | (OpOf<"roll.ask"> & SavePageAskFields) | (OpOf<"roll.close"> & SavePageCloseFields) }
  | { kind: "outcome"; op: OpOf<"actor.outcome"> & SaveOutcomeFields };

export type Step = { page: Page; send: Command[]; error?: string };

/** Whether the page's Apply was pressed, so that its rows say what that one did, whatever became of their creatures since. */
export function pressed(page: Pick<Page, "phase">): boolean {
  return page.phase === "applying" || page.phase === "applied";
}

const EMPTY_OUTCOME: OutcomeForm = { damage: "", onPass: "half", conditions: [], lasts: { mode: "none", rounds: 10, anchor: "own" }, saveEnds: null };

export function newPage(input: {
  id: string;
  sceneId: string;
  source: Source;
  test: GroupTest;
  dc: number | null;
  secret: boolean;
  spell: boolean;
  switches: Page["switches"];
  fill?: Fill | null;
  outcome?: Partial<OutcomeForm>;
  rollNow?: { sources: AdvantageSource[] };
  cast?: PageCast;
  damage?: Page["damage"];
  monstersRoll?: ListWay;
  named?: string[];
}): Page {
  return {
    ...(input.named ? { named: input.named } : {}),
    ...(input.monstersRoll ? { monstersRoll: input.monstersRoll } : {}),
    ...(input.rollNow ? { rollNow: input.rollNow } : {}),
    ...(input.cast ? { cast: input.cast } : {}),
    id: input.id,
    sceneId: input.sceneId,
    phase: "setup",
    source: input.source,
    fill: input.fill ?? null,
    test: input.test,
    dc: input.dc,
    secret: input.secret,
    spell: input.spell,
    switches: input.switches,
    rows: [],
    states: {},
    outcome: { ...EMPTY_OUTCOME, ...input.outcome },
    rolls: [],
    requests: [],
    dmRolls: [],
    damage: input.damage ?? null,
    plan: null,
    apply: "idle",
  };
}

/**
 * A page's rows in setup: its source's creatures as they stand now. Of the
 * creatures an Apply named it leaves out a token that shows another one by
 * now, and one off the floors its area reaches, which would be asked or
 * rolled for and then left out of the plan.
 */
export function setupRows(dice: DiceView, page: Page, tokenIds: readonly string[], labels: Labels): RowBase[] {
  const rows = groupRows(dice, tokenIds, page.test, page.spell, labels);
  const named = page.named;
  if (!named) return rows;
  return rows.filter((row) => {
    const token = dice.view.tokens[row.tokenId];
    return named.includes(row.holder) && (page.source.kind !== "area" || (token !== undefined && onPageScene(page, token, dice.view)));
  });
}

/**
 * A row's state as it reads now: what the page keeps of it, with its way
 * and its mark in force. It is for reading alone. Put back into the page it
 * would turn what is worked out into what the DM did.
 */
export function stateOf(page: Page, row: RowBase): RowState {
  const { mark: _mark, played: _played, ...held } = page.states[row.holder] ?? {};
  const mark = markOf(row, page.states[row.holder]);
  return { ...held, way: wayOf(page, row), ...(mark ? { mark } : {}) };
}

/**
 * How a row rolls: by the way picked in its own dots, else by its automatic
 * fail or its player's ask, else by the choice for all, else by its usual
 * way. In setup a picked way counts only while the row still offers it, as
 * Fails does until the DM asks for another ability. The dead and objects,
 * which start on Skip, have the way they roll by once the DM takes them in,
 * as the living do, but for Ask: a player is asked for a dead creature only
 * once the DM picks it.
 */
function wayOf(page: Page, row: RowBase): Way {
  const own = page.states[row.holder]?.way;
  if (own && (page.phase !== "setup" || row.ways.includes(own))) return own;
  if (row.ways.includes("fails")) return "fails";
  if (row.ways.includes("ask") && !row.skip) return "ask";
  const all = page.monstersRoll;
  if (all && row.ways.includes(all) && (all === "type" || rollsForAll(page, row))) return all;
  return row.ways.find((way) => way !== "ask" || !row.skip)!;
}

/** Whether the server can roll a row as the choice for all says: its bonus is known or typed, or no creature that takes part has one (rows.ts listRows). */
function rollsForAll(page: Page, row: RowBase): boolean {
  return rowBonus(row, page.states[row.holder] ?? {}) !== null || !listRows(page.rows, page.states).some((r) => r.bonus !== null);
}

/**
 * "Monsters roll", pressed, also on the way it already has: every monster
 * follows it from now on, those that join later too, so the ways picked one
 * by one are taken back. A creature a player plays is no monster and keeps
 * its own, also while it is out of the list, or its player would be asked
 * for a roll the DM had taken over. So does one with no stat block that the
 * DM set to the server already, which without a typed bonus would go back to
 * Type.
 */
export function chooseForAll(page: Page, way: ListWay): Page {
  const rows = new Map(page.rows.map((r) => [r.holder, r]));
  const states = Object.fromEntries(
    Object.entries(page.states).map(([holder, held]) => {
      const row = rows.get(holder);
      const played = row ? row.ways.includes("ask") : held.played === true;
      if (played || (row?.bonus === null && held.way === "server" && way === "server")) return [holder, held];
      const { way: _own, played: _played, ...rest } = held;
      return [holder, rest];
    }),
  );
  return { ...page, monstersRoll: way, states };
}

/** Every row's result now. */
export function results(page: Page): Map<string, Mark | null> {
  const out = new Map<string, Mark | null>();
  for (const row of page.rows) out.set(row.holder, rowResult(row, stateOf(page, row), page.test, page.dc));
  return out;
}

/** Adds to what the page keeps of a row, and to nothing that is worked out (rows.ts HeldRow). */
export const withState = (page: Page, holder: string, patch: Partial<HeldRow>): Page => ({ ...page, states: { ...page.states, [holder]: { ...page.states[holder], ...patch } } });

/** One row's own way, as the DM picks it for that creature alone. */
export function pickWay(page: Page, row: RowBase, way: Way): Page {
  const { played: _played, ...held } = page.states[row.holder] ?? {};
  return { ...page, states: { ...page.states, [row.holder]: { ...held, way, ...(row.ways.includes("ask") ? { played: true } : {}) } } };
}

function rowOf(page: Page, holder: string): RowBase | undefined {
  return page.rows.find((r) => r.holder === holder);
}

/** The words of the roll button: "Roll 4 saves and ask 2 players". `away` holds the creatures the page does not reach (plan.ts awayWords). */
export function rollWords(page: Page, away: ReadonlySet<string> = new Set()): string {
  if (page.test.kind === "none") return "No roll";
  const ways = page.rows.filter((r) => !away.has(r.holder)).map((r) => stateOf(page, r)).filter((s) => s.mark !== "skip");
  const server = ways.filter((s) => s.way === "server").length;
  const ask = ways.filter((s) => s.way === "ask").length;
  const noun = page.test.kind === "save" ? "save" : "check";
  const parts: string[] = [];
  if (server > 0) parts.push(`Roll ${server} ${noun}${server === 1 ? "" : "s"}`);
  if (ask > 0) parts.push(`${parts.length > 0 ? "ask" : "Ask"} ${ask} player${ask === 1 ? "" : "s"}`);
  return parts.length > 0 ? parts.join(" and ") : "Freeze the rows";
}

function rollTestOf(test: Exclude<GroupTest, { kind: "none" }>): RollTest {
  if (test.kind === "save") return { kind: "save", choices: [{ ability: test.ability }] };
  return { kind: "check", choices: [test.skill ? { ability: test.ability, skill: test.skill } : { ability: test.ability }] };
}

/** A server row's roll: its bonus and preset, its label naming the roll, its creature for who may see it. */
export type ServerRoll = { holder: string; target: ActorTarget; bonus: number; sources: AdvantageSource[]; extra: string[] };

/**
 * The roll (5.1): one tap freezes the rows and sends every server roll
 * in one tag and every request at once, 50 targets a request, after
 * checking the room's open requests leave room for them all. `taken` holds
 * the panel choices for this invocation. Ordinary taps consume them before
 * this step. Menu picks read them without consuming them. The rows of the
 * creatures in `away` freeze with the others and roll nothing.
 */
export function roll(page: Page, input: { rows: RowBase[]; away?: ReadonlySet<string>; server: readonly ServerRoll[]; tag: string; requestIds: () => string; openRequests: number; taken: readonly AdvantageSource[]; at: string; override?: RollModeOverride }): Step {
  if (page.phase !== "setup") return { page, send: [] };
  const { rollNow: _now, ...rest } = page;
  const read: Page = { ...rest, rows: input.rows };
  // The rows freeze with their ways, so nothing that is worked out in setup turns them once they rolled.
  const states = { ...page.states, ...Object.fromEntries(input.rows.map((r) => [r.holder, { ...page.states[r.holder], way: stateOf(read, r).way }])) };
  let next: Page = { ...read, states, phase: "rolled", rolledAt: input.at };
  if (page.test.kind === "none") return { page: next, send: [] };
  const envelopePage = invocationPage(page, input.override);
  const test = page.test;
  const live = input.rows.filter((r) => stateOf(next, r).mark !== "skip" && !input.away?.has(r.holder));
  const asked = live.filter((r) => stateOf(next, r).way === "ask" && r.askRef).sort(byCreature((r) => r.askRef!));
  const requestsNeeded = Math.ceil(asked.length / LIMITS.rollTargets);
  const room = LIMITS.openRollsPerRoom - input.openRequests;
  if (requestsNeeded > room) return { page, send: [], error: `Close ${requestsNeeded - room} request${requestsNeeded - room === 1 ? "" : "s"} first.` };
  // A server row with no stat block rolls only once its bonus is typed, never with a +0 no one gave.
  const untyped = live.find((r) => stateOf(next, r).way === "server" && !input.server.some((s) => s.holder === r.holder));
  if (untyped) return { page, send: [], error: `Type ${untyped.name}'s bonus, or pick Type.` };
  const send: Command[] = [];
  const serverRows = input.server.filter((s) => live.some((r) => r.holder === s.holder && stateOf(next, r).way === "server")).sort(byCreature((s) => s.target));
  if (serverRows.length > 0) {
    const d20 = d20Of(test, page.spell)!;
    const label = rollLabel(envelopePage, d20);
    const rolls = serverRows.map((s): PanelRoll => asSave({ formula: withExtra(d20Formula(s.bonus), s.extra), label, creature: s.target, sources: overrideRollSources(s.sources, input.taken, input.override) }, d20));
    send.push({ kind: "dice", tag: input.tag, rolls, ...diceEnvelope(envelopePage) });
    next = { ...next, rolls: [...next.rolls, { tag: input.tag, holders: serverRows.map((s) => s.holder), state: "sending" }] };
    for (const s of serverRows) next = withState(next, s.holder, { batch: { tag: input.tag, part: 0 } });
  }
  for (let i = 0; i < asked.length; i += LIMITS.rollTargets) {
    const chunk = asked.slice(i, i + LIMITS.rollTargets);
    const rollId = input.requestIds();
    const made = askOp(
      {
        test: rollTestOf(test),
        ...(page.dc !== null ? { dc: page.dc } : {}),
        dcShown: page.switches.dcShown,
        resultShown: page.switches.resultShown,
        ...(page.spell && test.kind === "save" ? { spell: true as const } : {}),
        ...(page.fill ? { note: publicName(page.fill) } : {}),
        targets: chunk.map((r) => r.askRef!),
      },
      rollId,
      0,
    );
    if (!made.ok) return { page, send: [], error: made.error };
    send.push({ kind: "op", op: { ...made.op, reason: "savePage" } });
    next = { ...next, requests: [...next.requests, { rollId, holders: chunk.map((r) => r.holder), state: "sending" }] };
    for (const r of chunk) next = withState(next, r.holder, { asked: { rollId, ...(page.dc !== null ? { dc: page.dc } : {}) } });
  }
  return { page: next, send };
}

/** A request's answer from the server: taken, or refused, as another DM's request takes the last open place. */
export function askAnswered(page: Page, rollId: string, answer: { ok: true } | { ok: false; message: string }): Page {
  const request = page.requests.find((r) => r.rollId === rollId);
  if (!request || request.state !== "sending") return page;
  if (request.selected) return settleAskAgain(page, rollId, answer);
  if (answer.ok) return { ...page, requests: page.requests.map((r) => (r.rollId === rollId ? { ...r, state: "open" } : r)) };
  let next: Page = { ...page, requests: page.requests.map((r) => (r.rollId === rollId ? { ...r, state: "refused", says: answer.message } : r)) };
  for (const holder of request.holders) {
    const s = next.states[holder];
    if (!s) continue;
    const { asked: _asked, ...rest } = s;
    next = { ...next, states: { ...next.states, [holder]: { ...rest, status: "notAsked", says: `Not asked: ${answer.message}` } } };
  }
  return next;
}

/**
 * The requests as the view holds them: each asked row copies its answer as
 * it arrives, kept once its request is closed elsewhere. A target the
 * request holds unanswered again, after Reopen, has no answer here either,
 * so its row waits, and the DM's one tap on it may go again (dmRoll).
 *
 * A request counts while the view holds it and a row still names it, one
 * that an explicit Undo brought back too, whose new answers the page must
 * take before Ask again retires it. The answers of a page whose Apply was
 * pressed stay as its plan read them, and its requests close with it.
 */
export function syncRequests(page: Page, rolls: OpenRolls, key: (t: { tokenId?: string; characterId?: string }) => string): Page {
  if (pressed(page)) return page;
  let next = page;
  for (const request of page.requests) {
    if (request.state === "refused") continue;
    const live = rolls[request.rollId];
    if (!live) continue;
    if (request.state === "sending") next = askAnswered(next, request.rollId, { ok: true });
    for (const holder of request.holders) {
      // Read from `next`: a replacement taken just above can have turned the row to the target it named (US-13).
      const row = rowOf(next, holder);
      if (!row?.askRef) continue;
      const target = live.targets.find((t) => key(t) === key(row.askRef as { tokenId?: string; characterId?: string }));
      const s = next.states[holder];
      if (!target || !s || s.asked?.rollId !== request.rollId) continue;
      const answered = target.total !== undefined || target.result !== undefined || target.mark !== undefined || target.noRoll === true;
      const dc = live.dc;
      const same = s.answer && JSON.stringify(s.answer) === JSON.stringify(target);
      if (!answered && !s.answer) continue;
      if (same && s.asked?.dc === dc) continue;
      const asked = { rollId: request.rollId, ...(dc !== undefined ? { dc } : {}) };
      if (answered) {
        next = withState(next, holder, { answer: target, asked });
        continue;
      }
      const { answer: _old, ...rest } = s;
      next = { ...next, states: { ...next.states, [holder]: { ...rest, asked } } };
    }
  }
  return next;
}

/**
 * A server roll's receipt (doc 1 1.2): committed fills each row its line
 * holds, by its creature. A row its lines do not hold was in a part
 * refused ("Not rolled", Roll them) or never settled ("This may have
 * happened"). Nothing rolls again on its own.
 */
export function rollSettled(page: Page, tag: string, settled: { state: "committed"; lines: readonly LogEntry[]; refused?: string } | { state: "refused"; says: string } | { state: "unknown" }, key: (t: { tokenId?: string; characterId?: string }) => string): Page {
  const sent = page.rolls.find((r) => r.tag === tag);
  if (!sent || sent.state !== "sending") return page;
  let next: Page = { ...page, rolls: page.rolls.map((r) => (r.tag === tag ? { ...r, state: settled.state, ...(settled.state === "refused" ? { says: settled.says } : {}) } : r)) };
  const found = new Map<string, DiceRoll>();
  if (settled.state === "committed") {
    for (const line of settled.lines) {
      if (line.data?.type !== "dice") continue;
      for (const r of line.data.rolls) found.set(key(r), r);
    }
  }
  for (const holder of sent.holders) {
    const row = rowOf(next, holder);
    if (!row || next.states[holder]?.batch?.tag !== tag) continue;
    const hit = found.get(key(row.target)) ?? (row.askRef ? found.get(key(row.askRef)) : undefined);
    if (hit) next = withState(next, holder, { rolled: hit, status: undefined, says: undefined });
    else if (settled.state === "unknown") next = withState(next, holder, { status: "unknown", says: "This may have happened. Check Chat." });
    else {
      const says = settled.state === "refused" ? settled.says : (settled.refused ?? "Not rolled.");
      next = withState(next, holder, { status: "notRolled", says: `Not rolled: ${says}` });
    }
  }
  return next;
}

/**
 * Where the page's server rolls go and the DC their line carries: in the
 * open only with "Players see the DC" on, since the page itself judges each
 * total against its DC (dcOnLine).
 */
function diceEnvelope(page: Page): { to: "all" | "dm"; dc?: number } {
  const to = page.secret ? "dm" : "all";
  const dc = dcOnLine(to, page.dc ?? undefined, page.switches.dcShown);
  return dc === undefined ? { to } : { to, dc };
}

/** Visibility and public labels belong to this invocation, never the stored switch. */
function invocationPage(page: Page, override?: RollModeOverride): Page {
  const baseline = page.secret ? "dm" : "all";
  return { ...page, secret: rollModeTo(baseline, baseline, override) === "dm" };
}

/** Roll them again (5.10): only the DM's own step, under a new tag, for rows whose roll was refused or never settled, or that never had one (rows.ts neverRolled). */
export function rollAgain(page: Page, input: { holders: readonly string[]; server: readonly ServerRoll[]; tag: string; override?: RollModeOverride }): Step {
  if (page.phase !== "rolled" || page.test.kind === "none") return { page, send: [] };
  const again = input.server.filter((s) => input.holders.includes(s.holder) && (() => {
    const row = rowOf(page, s.holder);
    if (!row) return false;
    const st = stateOf(page, row);
    return st.status === "notRolled" || st.status === "unknown" || (st.way === "server" && neverRolled(st));
  })()).sort(byCreature((s) => s.target));
  if (again.length === 0) return { page, send: [] };
  const envelopePage = invocationPage(page, input.override);
  const d20 = d20Of(page.test, page.spell)!;
  const label = rollLabel(envelopePage, d20);
  let next: Page = { ...page, rolls: [...page.rolls, { tag: input.tag, holders: again.map((s) => s.holder), state: "sending" }] };
  for (const s of again) next = withState(next, s.holder, { status: undefined, says: undefined, batch: { tag: input.tag, part: 0 } });
  const rolls = again.map((s): PanelRoll => asSave({ formula: withExtra(d20Formula(s.bonus), s.extra), label, creature: s.target, sources: overrideRollSources(s.sources, [], input.override) }, d20));
  return { page: next, send: [{ kind: "dice", tag: input.tag, rolls, ...diceEnvelope(envelopePage) }] };
}

/**
 * The DM's one tap on a waiting asked row (5.2): `roll.dice` with
 * `unanswered`, so an answer that came first stands. Only a tap still on
 * its way holds another back. A settled one never does, whatever order its
 * receipt, a Reopen or the page's coming and going arrive in: the server
 * refuses a second answer by `unanswered` itself, so a row waiting on its
 * request can always be rolled once more.
 */
export function dmRoll(page: Page, holder: string, op: OpOf<"roll.dice">): Step {
  const s = page.states[holder];
  if (page.phase !== "rolled" || !s?.asked || s.answer || page.dmRolls.some((r) => r.holder === holder && r.state === "sending")) return { page, send: [] };
  return { page: { ...page, dmRolls: [...page.dmRolls, { tag: op.tag, holder, state: "sending" }] }, send: [{ kind: "op", op }] };
}

export function dmRollSettled(page: Page, tag: string, state: Settle, says?: string): Page {
  if (!page.dmRolls.some((r) => r.tag === tag && r.state === "sending")) return page;
  return { ...page, dmRolls: page.dmRolls.map((r) => (r.tag === tag ? { ...r, state, ...(says ? { says } : {}) } : r)) };
}

/** A receipt as the page reads it (doc 1 1.2): committed with its lines and any part refused, refused with its words, or unknown. */
export type Settled = { state: "committed"; lines: readonly LogEntry[]; refused?: string } | { state: "refused"; says: string; message?: string } | { state: "unknown" };

/** A damage line's amounts by part: each part with dice takes the next rolled total, a typed part none. */
export function damageAmounts(page: Page, lines: readonly LogEntry[]): (number | undefined)[] {
  const parsed = parseParts(page.outcome.damage, page.fill?.damageType);
  if (!parsed.ok) return [];
  const rolled = rollsOf(lines);
  let i = 0;
  return parsed.parts.map((p) => ("formula" in p ? rolled[i++]?.total : undefined));
}

/**
 * Whatever the page sent under this tag, settled by its receipt: a server
 * roll, the damage line, the DM's one tap on an asked row, or the plan. The
 * page applies each to the newest page, so two receipts that land together
 * both stay settled, and a reload settles what it sent before.
 */
export function settleTag(page: Page, tag: string, settled: Settled, key: (t: { tokenId?: string; characterId?: string }) => string): Page {
  if (page.rolls.some((r) => r.tag === tag)) return rollSettled(page, tag, settled, key);
  if (page.damage?.tag === tag) {
    return damageSettled(page, tag, settled.state === "committed" ? { state: "committed", amounts: damageAmounts(page, settled.lines) } : settled.state === "refused" ? { state: "refused", says: settled.says } : { state: "unknown" });
  }
  if (page.dmRolls.some((r) => r.tag === tag)) {
    const says = settled.state === "refused" ? (settled.message === ANSWERED_MEANWHILE ? "Answered before your roll." : settled.says) : undefined;
    return dmRollSettled(page, tag, settled.state, says);
  }
  if (page.plan?.plan === tag) {
    if (settled.state === "refused" && settled.message === ASK_CLOSED && page.cast) return applySettled(page, { state: "refused", says: closedMeanwhile(page.cast) });
    return applySettled(page, settled.state === "committed" ? { state: "committed" } : settled);
  }
  return page;
}

/** The tags the page waits on a receipt for: its rolls, its damage line, the DM's taps and the plan, as Watchers mounts one each. */
export function waitingTags(page: Page): string[] {
  const out = [...page.rolls.filter((r) => r.state === "sending").map((r) => r.tag), ...page.dmRolls.filter((r) => r.state === "sending").map((r) => r.tag)];
  if (page.damage?.state === "sending") out.push(page.damage.tag);
  if (page.plan && (page.apply === "sending" || page.apply === "unknown")) out.push(page.plan.plan);
  return out;
}

export function mark(page: Page, holder: string, value: Mark | null): Page {
  if (pressed(page)) return page;
  const row = rowOf(page, holder);
  const s = page.states[holder];
  if (!row && !s) return page;
  const { mark: _mark, ...rest } = s ?? {};
  return { ...page, states: { ...page.states, [holder]: value ? { ...rest, mark: value } : row?.skip ? { ...rest, mark: null } : rest } };
}

export function typeTotal(page: Page, holder: string, total: number | null): Page {
  if (pressed(page)) return page;
  const s = page.states[holder];
  if (!s && !rowOf(page, holder)) return page;
  const { typed: _typed, ...rest } = s ?? {};
  return { ...page, states: { ...page.states, [holder]: total === null ? rest : { ...rest, typed: total } } };
}

/** A row's damage as the DM types it (5.4), which wins over what the outcome works out. Null goes back to the worked-out amount. */
export function setAmount(page: Page, holder: string, amount: number | string | null): Page {
  if (pressed(page)) return page;
  const s = page.states[holder];
  if (!s && !rowOf(page, holder)) return page;
  const { amount: _amount, ...rest } = s ?? {};
  return { ...page, states: { ...page.states, [holder]: amount === null || (typeof amount === "string" && amount.trim() === "") ? rest : { ...rest, amount } } };
}

/** A changed DC judges every total again at once and never a mark (5.3). */
export function setDc(page: Page, dc: number | null): Page {
  if (pressed(page)) return page;
  return { ...page, dc };
}

/** The damage line (5.4): rolled once on the server, Roll again replacing it until Apply. */
export function damageSent(page: Page, tag: string): Page {
  if (pressed(page)) return page;
  return { ...page, damage: { tag, state: "sending" } };
}

export function damageSettled(page: Page, tag: string, settled: { state: "committed"; amounts: (number | undefined)[] } | { state: "refused"; says: string } | { state: "unknown" }): Page {
  if (page.damage?.tag !== tag || page.damage.state !== "sending") return page;
  return { ...page, damage: { tag, state: settled.state, ...(settled.state === "committed" ? { amounts: settled.amounts } : {}), ...(settled.state === "refused" ? { says: settled.says } : {}) } };
}

/** The room's open requests by id, as its confirmed state or its view holds them. */
export type OpenRolls = Readonly<Record<string, RollRequest | undefined>>;

/** The page's requests that still wait for answers: those the room has open, and one on its way, which can come to be. */
export function openRequests(page: Pick<Page, "requests">, rolls: OpenRolls): string[] {
  return page.requests.filter((r) => r.state === "sending" || (r.state === "open" && rolls[r.rollId] !== undefined)).map((r) => r.rollId);
}

/**
 * Apply (5.5): the frozen plan, which closes the page's open requests in
 * the same op (docs/design/design-v1-one-roll-once.md 1.6), so a refused one
 * closes none. The plan's id is its receipt's tag. Refused leaves the rows
 * as they were, and Apply builds a new plan next time.
 */
export function apply(page: Page, plan: OpOf<"actor.outcome"> & SaveOutcomeFields, rolls: OpenRolls): Step {
  if (page.phase !== "rolled" && !(page.phase === "setup" && page.test.kind === "none")) return { page, send: [] };
  if (page.apply === "sending" || page.apply === "unknown" || page.apply === "taken") return { page, send: [] };
  // An ask resolved elsewhere, or closed with an end the page cannot read, is never applied (docs/design/design-v1-player-save-spell.md 3.3).
  if (page.cast?.blocked) return { page, send: [], error: page.cast.blocked };
  // The plan closes the ask the page holds now, and only that one, so a page that let its ask go closes none.
  const { cast: _built, ...built } = plan;
  const rest = { ...built, targets: [...built.targets].sort(byCreature((t) => t.target)), ...(built.fall ? { fall: { ...built.fall, tokenIds: [...built.fall.tokenIds].sort() } } : {}) };
  const closes = openRequests(page, rolls);
  const op: OpOf<"actor.outcome"> & SaveOutcomeFields = { ...rest, ...(page.cast ? { cast: page.cast.ask.id } : {}), ...(closes.length > 0 ? { closes } : {}) };
  return { page: { ...page, phase: "applying", plan: op, apply: "sending" }, send: [{ kind: "outcome", op }] };
}

/**
 * The page once the store sent its plan with version 7 conditions under
 * fresh sealed ids (client/state/store.ts OnRemint), as a plan made before
 * the page held a key is: the plan keeps them, so a saved draft
 * (lifecycle.ts) and an Apply again send what went. The plan's own id and
 * its page's never change, so the receipt still answers an Apply again.
 */
export function planResealed(page: Page, plan: string, ids: ReadonlyMap<string, string>): Page {
  if (!page.plan || page.plan.plan !== plan) return page;
  const next = renamed(page.plan, ids);
  return next === page.plan ? page : { ...page, plan: next };
}

export function applySettled(page: Page, settled: { state: "committed" } | { state: "refused"; says: string } | { state: "unknown" }): Page {
  if (page.phase !== "applying" || (page.apply !== "sending" && page.apply !== "unknown")) return page;
  if (settled.state === "committed") return { ...page, phase: "applied", apply: "taken" };
  if (settled.state === "refused") return { ...page, phase: "rolled", apply: "refused", applySays: settled.says, plan: null };
  return { ...page, apply: "unknown" };
}

/** When a UUIDv7 was made: its first 48 bits are its millisecond time (shared/ids.ts). */
function madeAt(id: string): number {
  return parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}

/**
 * Whether Apply again is offered (5.5): only while the plan is younger than
 * a pending op may be (doc 1 1.2), so a resend always falls inside the 24
 * hours the server answers a duplicate tag from its receipt.
 */
export function mayApplyAgain(page: Page, now: number): boolean {
  return page.phase === "applying" && page.apply === "unknown" && page.plan !== null && now - madeAt(page.plan.plan) < MAX_OP_AGE_MS;
}

/** Apply again (5.5): only from unknown, the same frozen plan under the same tag, which the server applies at most once. */
export function applyAgain(page: Page, now: number = Date.now()): Step {
  if (!mayApplyAgain(page, now)) return { page, send: [] };
  return { page: { ...page, apply: "sending" }, send: [{ kind: "outcome", op: page.plan! }] };
}

// ------------------------------------------------------------ a player's ask (docs/design/design-v1-player-save-spell.md 3.3)

/** Apply's refusal when the ask closed before the outcome landed: "Thorn's ask was closed meanwhile." */
export function closedMeanwhile(cast: Pick<PageCast, "who">): string {
  return `${cast.who}'s ask was closed meanwhile.`;
}

export const RESOLVED_ELSEWHERE = "Resolved on another device.";
export const CLOSED_UNREAD = "This ask was closed. Check Chat.";

/**
 * Close the ask: where Apply would change nothing (Hold Person, and every
 * creature passed), the page's open requests close, then the ask closes as
 * done, and the page settles as Applied does. From an unknown close it
 * sends the same close again, which the server refuses as closed if the
 * first one landed, so the ask never closes twice.
 */
export function closeTheAsk(page: Page, rolls: OpenRolls): Step {
  const cast = page.cast;
  if (!cast) return { page, send: [] };
  if (cast.blocked) return { page, send: [], error: cast.blocked };
  const again = page.phase === "applying" && page.apply === "unknown" && cast.closing !== undefined;
  if (!again && (pressed(page) || page.apply === "sending" || page.apply === "unknown")) return { page, send: [] };
  if (!again && page.phase === "setup" && page.test.kind !== "none") return { page, send: [] };
  const send: Command[] = [...closing(page, rolls), { kind: "op", op: { t: "cast.close", castId: cast.ask.id, end: "done" } }];
  const from = again ? cast.closing! : (page.phase as "setup" | "rolled");
  return { page: { ...page, phase: "applying", apply: "sending", plan: null, cast: { ...cast, closing: from } }, send };
}

/** The close's answer: taken settles the page as Applied, refused goes back with the words, unknown waits for the view or Close the ask again. */
export function closeSettled(page: Page, settled: { state: "taken" } | { state: "refused"; says: string; message?: string } | { state: "unknown" }): Page {
  const cast = page.cast;
  if (!cast?.closing || page.phase !== "applying" || (page.apply !== "sending" && page.apply !== "unknown")) return page;
  if (settled.state === "taken") return { ...page, phase: "applied", apply: "taken" };
  if (settled.state === "refused") {
    const { closing, ...kept } = cast;
    return { ...page, phase: closing, apply: "refused", applySays: settled.message === ASK_CLOSED ? closedMeanwhile(cast) : settled.says, cast: kept };
  }
  return { ...page, apply: "unknown" };
}

/**
 * A reload loses a close's answer, which has no receipt to read, so a
 * close on its way reads as unknown: the view then settles it, or the DM
 * closes it again.
 */
export function restoredPage(page: Page): Page {
  return page.cast?.closing && page.phase === "applying" && page.apply === "sending" ? { ...page, apply: "unknown" } : page;
}

/**
 * The page's ask as the view holds it (3.3). While it waits nothing
 * changes, and an ask the DM's undo brought back frees Apply again. Once
 * it is gone the page reads its end from the closing line: a withdrawal or
 * a dismissal lets the ask go and Apply works as a plain group save, a
 * resolve elsewhere or an end the page cannot read (its line pruned while
 * the device was away) disables Apply with the reason, and Discard is the
 * way out. A close or an Apply of this page's own still on its way is
 * left to its answer, and an unknown close of its own that the view shows
 * done settles the page as Applied.
 */
export function castSeen(page: Page, seen: { present: true } | { present: false; end: CastEnd | null }): Page {
  const cast = page.cast;
  if (!cast || page.phase === "applied") return page;
  if (seen.present) {
    if (!cast.blocked) return page;
    const { blocked: _blocked, ...free } = cast;
    return { ...page, cast: free };
  }
  const closing = cast.closing;
  // An Apply or a close of the page's own on its way settles by its answer. Only an unknown close is the view's to settle.
  if (page.phase === "applying" && (closing === undefined || page.apply === "sending")) return page;
  if (seen.end === "withdrawn" || seen.end === "dismissed") {
    const { cast: _cast, ...rest } = page;
    const back: Partial<Page> = closing !== undefined ? { phase: closing, apply: "idle" } : {};
    return { ...rest, ...back, castNote: seen.end === "withdrawn" ? `${cast.who} withdrew the ask.` : "Another DM set it aside." };
  }
  if (closing !== undefined) return { ...page, phase: "applied", apply: "taken" };
  const blocked = seen.end === "done" ? RESOLVED_ELSEWHERE : CLOSED_UNREAD;
  return cast.blocked === blocked ? page : { ...page, cast: { ...cast, blocked } };
}

/** The end of an ask as the view's log reads it: its closing line's, or null when that line is gone. */
export function castEndOf(log: readonly LogEntry[], castId: string): CastEnd | null {
  for (let i = log.length - 1; i >= 0; i--) {
    const data = log[i]!.data;
    if (data?.type === "cast" && data.castId === castId && data.end !== undefined) return data.end;
  }
  return null;
}

/** Closes the page's open requests, where nothing else does it. */
function closing(page: Page, rolls: OpenRolls): Command[] {
  const open = openRequests(page, rolls);
  return open.length > 0 ? [{ kind: "op", op: { t: "roll.close", rollIds: open, reason: "savePage" } }] : [];
}

/** Discard (5.1): closes the requests the page opened, if open, and nothing else. */
export function discard(page: Page, rolls: OpenRolls): Command[] {
  return page.phase === "applying" ? [] : closing(page, rolls);
}

/**
 * A new group save in place of this one (5.1): the old one's requests close
 * as Discard closes them, so no player is left asked and no open place is
 * spent. A page Applying is never replaced, since its outcome may still land.
 */
export function replace(old: Page | null, rolls: OpenRolls): { ok: true; send: Command[] } | { ok: false; error: string } {
  if (!old) return { ok: true, send: [] };
  if (old.phase === "applying") return { ok: false, error: APPLYING };
  return { ok: true, send: discard(old, rolls) };
}

export const APPLYING = "The open group save is applying. Wait for it to finish.";

/**
 * Whether the view holds the page's scene: the DM holds every floor of the scene on screen, so a page on
 * another floor of it reads its creatures as the shown one does. Only a page on a different scene is out of reach.
 */
export function holdsPageScene(state: Pick<RoomState, "scenes">, viewing: string | null, page: Pick<Page, "sceneId">): boolean {
  return viewing !== null && sameScene(state, viewing, page.sceneId);
}

/**
 * Whether a creature is where the page applies. An area's page is on its
 * source's floor and each floor an opening joined to it as it started
 * (start.ts pageSource, docs/design/design-v1-floors.md phase 4, 9.2), where
 * the area reaches, and a creature that moved off them leaves its plan. A
 * selection holds the creatures the DM picked, which a tracker row can take
 * from several floors of one scene. A trap's and a fall card's rows are the
 * creatures it hit or that fell, fixed when it went off, so one that has
 * climbed to another floor since still takes it (FLR4INT-ASTRA-05). The
 * server takes targets on any floor, so for these only another scene drops
 * one.
 */
export function onPageScene(page: Pick<Page, "source" | "sceneId">, token: { sceneId: string }, view: Pick<RoomState, "scenes">): boolean {
  const source = page.source;
  if (source.kind !== "area") return sameScene(view, token.sceneId, page.sceneId);
  return token.sceneId === page.sceneId || (source.floors !== undefined && source.floors.includes(token.sceneId));
}

/**
 * Whether a row's creature is still in `view`: by its own token, or on a fall
 * card by any other token of its holder the card names, since the row's
 * token may have moved to another scene while the creature's other one
 * stayed (plan.ts reachedBy, FLR4CARDS-ROWTOKEN).
 */
export function rowPresent(page: Pick<Page, "source">, view: Pick<RoomState, "tokens">, row: RowBase): boolean {
  if (view.tokens[row.tokenId] !== undefined) return true;
  if (page.source.kind !== "fall") return false;
  return page.source.tokenIds.some((id) => {
    const t = view.tokens[id];
    return t !== undefined && hpHolder(t) === row.holder;
  });
}

/**
 * Creatures the view no longer holds: after the roll their rows hold, and Apply leaves them out.
 * The view holds only the scene on screen (with its floors), so with the DM on another scene a missing token says
 * nothing about whether it was deleted, and every row keeps what it had (`held` false).
 * So does a page whose Apply was pressed: a creature deleted since took what it took (SVT-5).
 */
export function markGone(page: Page, held: boolean, present: (row: RowBase) => boolean): Page {
  if (!held || pressed(page)) return page;
  let next = page;
  for (const row of page.rows) {
    const gone = !present(row);
    const s = next.states[row.holder];
    if ((s?.gone ?? false) === gone) continue;
    next = withState(next, row.holder, { gone });
  }
  return next;
}
