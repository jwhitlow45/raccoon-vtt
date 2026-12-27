import type { Effect, Encounter, InitEntry, LogEntry, OrderReveal, RoomState, Token } from "#shared/model.ts";
import type { ActorTarget, ClientOp, EntryInput } from "#shared/protocol.ts";
import { MAX_ENTRIES_PER_OP } from "#shared/protocol.ts";
import { compareLogIds } from "#shared/keys.ts";
import { anyPlayer, playersToken, rollsInitiative, tokenOpenness } from "#shared/players.ts";
import type { ProjectedActor } from "#shared/project.ts";
import { orderShown } from "#shared/project.ts";
import { sameCreature, takenBack } from "#shared/takenBack.ts";
import { hpLess } from "#shared/rules/hp.ts";
import { actsOnCharacterTurn } from "#shared/reducer/companions.ts";
import { advantageHint, compareEntries, creatureKey, rowCharacter, rowGroup } from "#shared/rules/initiative.ts";
import { displayName } from "../../lib/scene.ts";
import { withheldFromEveryPlayer } from "../vision/union.ts";
import type { Labels } from "../../lib/labels.ts";

/**
 * The initiative tracker's decisions, kept free of React and the DOM so they
 * run under plain Node tests. Everything here reads the client's view, which
 * for a player is the projection (design section 7.3): hidden rows, hidden
 * names and secret HP are already gone, so these helpers only decide how to
 * show what arrived.
 */

/** The bounds `encounter.setValue` accepts (shared/protocol.ts). */
export const MIN_VALUE = -50;
export const MAX_VALUE = 100;

export function sortedEntries(entries: readonly InitEntry[]): InitEntry[] {
  return [...entries].sort(compareEntries);
}

// ---------------------------------------------------------------- typing values

export type ParsedValue = { ok: true; value: number | null } | { ok: false; error: string };

/**
 * One typed initiative result: whatever the physical die or the D&D Beyond
 * app said. The app's own rolls happen on the server (autoRoll.ts for
 * monsters) and never pass through this parser. An empty box clears the value.
 * iOS keyboards and pasted text can carry a typographic minus sign, so it
 * counts as a plain one.
 */
export function parseInitiative(text: string): ParsedValue {
  const t = text.trim().replace(/−/g, "-");
  if (t === "") return { ok: true, value: null };
  if (!/^[+-]?\d{1,3}$/.test(t)) return { ok: false, error: "Type a whole number, like 14." };
  const n = Number(t);
  if (n < MIN_VALUE || n > MAX_VALUE) return { ok: false, error: `Use a number from ${MIN_VALUE} to ${MAX_VALUE}.` };
  // Number("-0") is -0, which JSON would send as 0 anyway.
  return { ok: true, value: n === 0 ? 0 : n };
}

/** The text a value box starts with. */
export function valueText(value: number | null): string {
  return value === null ? "" : String(value);
}

// ---------------------------------------------------------------- groups

export type EntryGroup = { key: string; entryIds: string[] };

/**
 * Rows the DM can type one value for: identical monsters share a `groupKey`
 * (the SRD id, or the base name, read through `rowGroup`), and every other
 * row stands alone. Groups keep the table's order, by their first row.
 */
export function groupEntries(entries: readonly InitEntry[]): EntryGroup[] {
  const byKey = new Map<string, EntryGroup>();
  const out: EntryGroup[] = [];
  for (const entry of entries) {
    const shared = rowGroup(entry);
    const key = shared !== undefined ? `group:${shared}` : `entry:${entry.id}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, entryIds: [] };
      byKey.set(key, group);
      out.push(group);
    }
    group.entryIds.push(entry.id);
  }
  return out;
}

/** One input of the "enter several values" form: a single row, or a whole group sharing one value. */
export type ValueField = { key: string; entryIds: string[]; text: string };

export type ValueChanges = { values: { entryId: string; value: number | null }[]; errors: Record<string, string> };

/**
 * What one `encounter.setValues` should carry for the form: every row whose
 * value the form changes, and an error per field that does not parse. Rows
 * that already hold the typed value are left out, so saving an untouched
 * form sends nothing.
 */
export function valueChanges(fields: readonly ValueField[], current: (entryId: string) => number | null): ValueChanges {
  const values: ValueChanges["values"] = [];
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const parsed = parseInitiative(field.text);
    if (!parsed.ok) {
      errors[field.key] = parsed.error;
      continue;
    }
    for (const entryId of field.entryIds) {
      if (current(entryId) !== parsed.value) values.push({ entryId, value: parsed.value });
    }
  }
  return { values, errors };
}

/**
 * What the form's Save would do now, only the boxes typed in counting, by
 * the texts typed so far. `unsent` is whether closing the form instead
 * would lose something: a change, or a text Save refuses. A group whose
 * rows hold different values shows an empty box, so one typed in and
 * emptied again looks untouched and still clears every row.
 */
export function typedChanges(fields: readonly ValueField[], texts: Readonly<Record<string, string>>, current: (entryId: string) => number | null): ValueChanges & { unsent: boolean } {
  const changes = valueChanges(fields.filter((f) => texts[f.key] !== undefined), current);
  return { ...changes, unsent: changes.values.length > 0 || Object.keys(changes.errors).length > 0 };
}

// ---------------------------------------------------------------- tie order

/** The run of rows around `index` that share its value: the only rows a drag may reorder. `end` is exclusive. */
export function tieRun(entries: readonly InitEntry[], index: number): { start: number; end: number } {
  const value = entries[index]?.value;
  let start = index;
  let end = index + 1;
  while (start > 0 && entries[start - 1]!.value === value) start--;
  while (end < entries.length && entries[end]!.value === value) end++;
  return { start, end };
}

/**
 * Moves a row within its tie and returns the ids `encounter.reorder` needs,
 * or null when nothing moves. In 2024 the DM decides ties, and the order is
 * value first, so a row can never be dragged past a different value.
 *
 * Only the tie's own rows are sent: the reducer gives the listed rows the
 * lowest tieOrders in the given order, and every other row keeps its order
 * behind them, which leaves every other tie exactly as it was.
 */
export function reorderTie(entries: readonly InitEntry[], entryId: string, toIndex: number): string[] | null {
  const from = entries.findIndex((e) => e.id === entryId);
  if (from < 0) return null;
  const { start, end } = tieRun(entries, from);
  const to = Math.min(end - 1, Math.max(start, toIndex));
  if (to === from) return null;
  const ids = entries.slice(start, end).map((e) => e.id);
  ids.splice(from - start, 1);
  ids.splice(to - start, 0, entryId);
  return ids;
}

/**
 * Where a dragged row lands: the number of other rows whose middle is above
 * the pointer. `mids` are the rows' vertical centers, measured when the drag
 * began, in table order. A row below the dragged one counts once the
 * pointer reaches its middle, as one above it does once the pointer leaves
 * it: the drag stops at the last middle of its tie, and with both counted
 * only past their middles a row dragged down never took the last place.
 */
export function dropIndex(mids: readonly number[], from: number, y: number): number {
  let index = 0;
  for (let i = 0; i < mids.length; i++) {
    if (i !== from && (i < from ? mids[i]! < y : mids[i]! <= y)) index++;
  }
  return index;
}

// ---------------------------------------------------------------- whose row

/** The view as tracker helpers read it. Players' views are projections, so most fields can be missing. */
export type TrackerView = Pick<RoomState, "tokens" | "characters">;

/** The view as whoever asks who answers for a creature reads it: with the roster, which tells a player from a DM. */
export type AnswerView = TrackerView & Pick<RoomState, "members">;

/**
 * Whether the viewer owns the creature behind a row, through its token or
 * its character, the same rule the server applies to End Turn
 * (shared/permissions.ts). An owner's projection carries the owner lists.
 */
export function ownsEntry(view: TrackerView, memberId: string, entry: Pick<InitEntry, "tokenId" | "characterId">): boolean {
  if (entry.tokenId !== undefined) {
    const token = view.tokens[entry.tokenId];
    if (!token) return false;
    if ((token.ownerIds ?? []).includes(memberId)) return true;
    const ref = "ref" in token.actor ? token.actor.ref : undefined;
    return ref !== undefined && (view.characters[ref]?.ownerIds ?? []).includes(memberId);
  }
  if (entry.characterId !== undefined) return (view.characters[entry.characterId]?.ownerIds ?? []).includes(memberId);
  return false;
}

/**
 * Whether any player owns the creature, directly or through its character.
 * The DM answers for the rest, one a DM owns included (anyPlayer).
 */
export function playerOwnedEntry(view: AnswerView, target: { tokenId?: string; characterId?: string }): boolean {
  if (target.tokenId !== undefined) {
    const token = view.tokens[target.tokenId];
    return token !== undefined && playersToken(view, token);
  }
  return target.characterId !== undefined && anyPlayer(view, view.characters[target.characterId]?.ownerIds);
}

/** The actor behind a row as this viewer received it: owners and the DM get it whole, others a public cut. */
export function entryActor(view: TrackerView, entry: Pick<InitEntry, "tokenId" | "characterId">): ProjectedActor | undefined {
  if (entry.tokenId !== undefined) {
    const token = view.tokens[entry.tokenId];
    if (!token) return undefined;
    if ("inline" in token.actor) return token.actor.inline as ProjectedActor;
    return view.characters[token.actor.ref]?.actor as ProjectedActor | undefined;
  }
  if (entry.characterId !== undefined) return view.characters[entry.characterId]?.actor as ProjectedActor | undefined;
  return undefined;
}

export function entryName(view: TrackerView, entry: Pick<InitEntry, "tokenId" | "characterId" | "label">, labels: Labels): string {
  if (entry.tokenId !== undefined) {
    const token = view.tokens[entry.tokenId];
    if (token) return displayName(token, labels);
    // A DM's view holds one scene's tokens, so a row can point at a creature on another one.
    return entry.label ?? "Creature on another scene";
  }
  if (entry.characterId !== undefined) {
    const character = view.characters[entry.characterId];
    if (character) return character.name;
  }
  return entry.label ?? "Unknown creature";
}

/**
 * Whether this view cannot place the row's creature: its token stands on a
 * scene the view does not hold, and the DM gave the row no label, so its
 * name is the placeholder entryName gives. Its picture is then the "?" of
 * an unknown creature: initials of the placeholder ("CO") read as a name,
 * the same for every such row.
 */
export function onAnotherScene(view: TrackerView, entry: Pick<InitEntry, "tokenId" | "label">): boolean {
  return entry.tokenId !== undefined && view.tokens[entry.tokenId] === undefined && entry.label === undefined;
}

/**
 * Which disposition a row's picture rings itself with: its token's, or an
 * ally's for a character with no token here, as party members are. The "?"
 * of an unknown creature (onAnotherScene) takes the neutral ring (OP-10),
 * since nothing in this view says whose side it is on, and the ally ring
 * called it a friend.
 */
export function portraitDisposition(token: Pick<Token, "disposition"> | undefined, unknown: boolean): Token["disposition"] {
  if (unknown) return "neutral";
  return token?.disposition ?? "ally";
}

export function isDefeated(actor: Pick<ProjectedActor, "life"> | undefined): boolean {
  return actor?.life === "dead";
}

// ---------------------------------------------------------------- what a row shows

export type HpView =
  | { kind: "none" }
  | { kind: "exact"; cur: number; max: number; temp: number }
  | { kind: "bar"; fraction: number }
  | { kind: "label"; label: string };

/**
 * A row's HP from whatever the projection sent: numbers for the DM, owners
 * and visible party HP, a rounded bar or a label for monsters set that way,
 * and nothing when the creature's HP is hidden.
 */
export function hpView(actor: ProjectedActor | undefined): HpView {
  const hp = actor?.hp;
  if (hp && Number.isFinite(hp.cur) && Number.isFinite(hp.max) && hp.max > 0) {
    return { kind: "exact", cur: hp.cur, max: hp.max, temp: hp.temp ?? 0 };
  }
  if (typeof actor?.hpBar === "number" && Number.isFinite(actor.hpBar)) {
    return { kind: "bar", fraction: Math.min(1, Math.max(0, actor.hpBar)) };
  }
  if (actor?.hpLabel) return { kind: "label", label: actor.hpLabel };
  if (actor?.life === "dead") return { kind: "label", label: "Dead" };
  if (actor?.life === "dying" || actor?.life === "stable") return { kind: "label", label: "Dying" };
  return { kind: "none" };
}

/**
 * The AC a row shows in its shield (docs/design/design-v1-combat-flow.md 3.3):
 * whatever AC this viewer's copy holds, which is every creature's for the
 * DM and a player's own creatures' for them, since the projection sends no
 * other. None for an AC of 0, a dead creature (a corpse's AC answers
 * nothing, and the map's badge hides on the dead too), or a creature with
 * no HP to show, such as an effect (hpLess).
 */
export function rowAc(actor: ProjectedActor | undefined, token?: Pick<Token, "kind"> & { companion?: unknown }): number | null {
  const ac = actor?.ac;
  if (typeof ac !== "number" || !(ac > 0)) return null;
  if (actor?.life === "dead" || hpLess(actor, token)) return null;
  return ac;
}

/**
 * Whether the DM's row says players do not see it yet: the room's order
 * setting keeps its place from them until its first turn
 * (docs/design/design-v1-combat-flow.md 11). The DM's view holds only the scene the
 * DM looks at, so a row whose token stands elsewhere cannot be told and
 * says nothing.
 */
export function secretUntilItsTurn(view: RoomState, entry: InitEntry): boolean {
  if (entry.tokenId !== undefined && !view.tokens[entry.tokenId]) return false;
  return !orderShown(view, entry);
}

/** The tag's words, and its tooltip. */
export const SECRET_ROW = {
  label: "Turn not shown",
  help: "Players do not see this row yet, except a player it is lent to. It joins their order when its first turn comes, if they can see the creature then (Room settings, Initiative order players see).",
} as const;

/**
 * The roll reminder next to a row (design 9.4): the DM's hand-set reminder,
 * or else what the creature's effects say. Invisible rolls with advantage,
 * Surprised or Incapacitated with disadvantage.
 */
export function rollReminder(entry: Pick<InitEntry, "advantage">, effects: readonly Effect[] | undefined): "adv" | "dis" | undefined {
  return entry.advantage ?? advantageHint([...(effects ?? [])]);
}

// ---------------------------------------------------------------- turns

/**
 * Whether the fight's first turn has started. A player's view can lack the
 * active row (design 7.3), so the projection says it outright, and the DM's
 * full view answers from the active row.
 */
export function hasStarted(encounter: Pick<Encounter, "activeEntryId" | "started">): boolean {
  return encounter.started ?? encounter.activeEntryId !== null;
}

/**
 * Whose turn it is, as far as this viewer may know: `name` for the strip's
 * short label, `line` for the tracker's heading. Before Start nobody acts,
 * and after it a row the viewer cannot see is "another creature".
 */
export function whoseTurn(input: { dm: boolean; started: boolean; activeName: string | null; yours: boolean }): { name: string; line: string } {
  const { activeName } = input;
  if (activeName !== null) return { name: activeName, line: input.yours ? "Your turn" : `${activeName}'s turn` };
  if (!input.started) return { name: "Not started", line: input.dm ? "Press Start for the first turn" : "The fight has not started yet" };
  return { name: "Another creature", line: "Another creature's turn" };
}

/**
 * The turn chip's and band's accessible name, and its description. A name
 * holds no instruction to use another control, so before the first turn the
 * DM's "Press Start" is the description and the name says "Not started": a
 * name holding "Start" answered for Start itself.
 */
export function trackerWords(input: { round: number; line: string; onFloor: string; dm: boolean; started: boolean }): { name: string; hint: string | undefined } {
  const instructs = input.dm && !input.started;
  return {
    name: `Initiative, round ${input.round}. ${instructs ? "Not started" : input.line}${input.onFloor}. Open the tracker.`,
    hint: instructs ? `${input.line}.` : undefined,
  };
}

/** How the tracker's round header shows (docs/design/design-v1-combat-flow.md 3.1): full and sticky, one compact sticky row, or full and scrolling with the list. */
export type RoundHeaderForm = "full" | "compact" | "static";

/** The compact header's one row: the buttons' touch height. */
export const COMPACT_HEADER_PX = 44;

/** What the header's form is measured from, in the scroller's pixels, borders included. */
export type RoundHeaderRoom = {
  /** The scroller's whole height with its padding: `clientHeight`. */
  scroller: number;
  /** The header in full, as it sticks: the pane's top padding it takes back, its rows and its bottom border. */
  fullHeader: number;
  /** The header as one compact row, measured the same way. */
  compactHeader: number;
  /** A standard row, one with no companions under it and its options closed, with the gap to the next row. */
  row: number;
  /** The header's row, as wide in every form. */
  width: number;
  /** The least width the compact row needs to show "Round N" and its clock whole beside its buttons, measured while it last showed: 0 before it has. */
  compactNeed: number;
};

/** Standard rows a sticky header leaves room for under it. With two, any scroll offset shows one whole row. */
export const ROWS_UNDER_HEADER = 2;

/**
 * The header's form (docs/design/design-v1-combat-flow.md 3.1): full and sticky
 * while the scroller holds the full header and two standard rows, one
 * compact sticky row while it holds the compact header and two rows, and
 * otherwise full and scrolling with the list, so a short panel still
 * shows its rows. The compact row never cuts the round: where its one
 * line has no room for "Round N" and its clock beside the buttons, the
 * header shows in full and scrolls with the list (FU30-ROUND-COMPACT).
 *
 * Two rows are enough because a stuck header hides at most the part of
 * one row above it: the next row starts within one row interval of the
 * header's bottom and ends within two. A taller row, with companions
 * under it, may not fit whole, and focus reaches its controls through
 * their scroll margin.
 */
export function roundHeaderForm(room: RoundHeaderRoom): RoundHeaderForm {
  const rows = ROWS_UNDER_HEADER * room.row;
  if (room.scroller >= room.fullHeader + rows) return "full";
  if (room.scroller >= room.compactHeader + rows && room.compactNeed <= room.width) return "compact";
  return "static";
}

/** What the round and what the turn buttons ask for at least in the foot under the order, and the gap between them. */
export const TURN_FOOT = { words: 90, buttons: 190, gap: 8 } as const;

/** What the foot under the order needs over itself to stay in view (components/kinds/ActionRow.tsx Foot), and its own padding and edge. */
const OVER_FOOT_PX = 200;
const FOOT_FRAME_PX = 25;
/** The round with its clock under it and whose turn it is, the most its words take, and one line of buttons with the gap over it. */
const FOOT_WORDS_PX = 72;
const FOOT_LINE_PX = 52;

/**
 * Whether the turn controls fit in a foot under the order on a phone. The
 * foot is measured at its highest, with the clock on a line of its own, so
 * a turn whose time is up never sends Next off the screen. Where the round
 * and the buttons don't share a line, the round stands over them.
 */
export function turnFootFits(pane: { height: number; width: number; under: number }): boolean {
  const oneLine = pane.width >= TURN_FOOT.words + TURN_FOOT.gap + TURN_FOOT.buttons;
  return pane.height >= OVER_FOOT_PX + FOOT_FRAME_PX + pane.under + FOOT_WORDS_PX + (oneLine ? 0 : FOOT_LINE_PX);
}

export type TurnPress = Extract<ClientOp, { t: "encounter.next" | "encounter.prev" }>;

/**
 * Next, Start, End Turn or Previous, naming the turn the press ends by its
 * row and round (features section 10). The server moves a turn only for the
 * press that names it, so a player's End Turn and the DM's Next at the same
 * moment, or two DM devices, never skip a creature. A press while this
 * device still waits on one of the same kind names that one's turn again,
 * so the two move one. Once the first is answered, turnPress.ts keeps a
 * double tap from moving another. No device predicts a turn change
 * (shared/reads.ts TURN_OPS), so the screen still shows the turn the
 * waiting press moves from. A press of the other kind names that turn
 * too, and the server takes it as over once the first lands. The turn
 * controls show busy and send nothing while one waits, so only the N key
 * can send such a press.
 */
export function turnOp(t: TurnPress["t"], room: { view: { encounter: Pick<Encounter, "activeEntryId" | "round"> | null } | null; pending: readonly { op: ClientOp }[] }): TurnPress {
  const last = room.pending.findLast((p): p is { op: TurnPress } => p.op.t === "encounter.next" || p.op.t === "encounter.prev");
  if (last && last.op.t === t && last.op.from !== undefined) return { t, from: last.op.from };
  const encounter = room.view?.encounter;
  return { t, from: { entry: encounter?.activeEntryId ?? null, round: encounter?.round ?? 1 } };
}

export type TurnStatus = "yours" | "none";

/**
 * Whether the viewer's creature is acting now.
 *
 * There is no "up next" for players. Their view lacks hidden rows and rows
 * under fog (design 7.3), so a guess from it can name them while a fogged
 * goblin acts first. The server could say for sure, but then a missing
 * banner, where the visible order says "you", would tell the player that
 * something unseen acts in between, a turn before it acts. A banner that
 * is sometimes wrong and one that gives away an ambush are both worse than
 * none.
 */
export function turnStatus(input: { entries: readonly InitEntry[]; activeEntryId: string | null; mine(entry: InitEntry): boolean }): TurnStatus {
  const active = input.activeEntryId === null ? undefined : input.entries.find((e) => e.id === input.activeEntryId);
  return active && input.mine(active) ? "yours" : "none";
}

/** Which turn the status was computed for, so a banner fires once per turn. */
export type TurnMark = { key: string; status: TurnStatus };

export function turnMark(encounter: { round: number; activeEntryId: string | null } | null, status: TurnStatus): TurnMark {
  return { key: encounter ? `${encounter.round}:${encounter.activeEntryId ?? ""}` : "", status };
}

/**
 * The banner to show when the turn changes. The first look after the page
 * opens shows the banner quietly: the browser would refuse a sound without
 * a tap anyway, and a reload is not news.
 */
export function turnAlert(prev: TurnMark | null, next: TurnMark): { kind: "yours"; loud: boolean } | null {
  if (next.status === "none") return null;
  if (prev && prev.key === next.key && prev.status === next.status) return null;
  return { kind: next.status, loud: prev !== null };
}

/**
 * The strip's rows: the active one and the few after it, in turn order and
 * passing over defeated rows the way `next` would. With no active row the
 * DM sees who starts, and a player sees nobody, since a hidden creature may
 * be acting.
 */
export function upcoming(input: {
  entries: readonly InitEntry[];
  activeEntryId: string | null;
  count: number;
  fromTop: boolean;
  skip(entry: InitEntry): boolean;
}): { current: InitEntry | null; next: InitEntry[] } {
  const { entries, count } = input;
  const index = input.activeEntryId === null ? -1 : entries.findIndex((e) => e.id === input.activeEntryId);
  const current = index >= 0 ? entries[index]! : null;
  if (!current && !input.fromTop) return { current: null, next: [] };
  const next: InitEntry[] = [];
  for (let step = 1; step <= entries.length && next.length < count; step++) {
    const entry = entries[(index + step + entries.length) % entries.length]!;
    if (entry === current) break;
    if (input.skip(entry)) continue;
    next.push(entry);
  }
  return { current, next };
}

/**
 * The initiative strip's rows for this viewer (features section 10): the
 * acting row, and for the DM alone the next few. A player's order leaves
 * out hidden and fogged creatures, so who comes next could be wrong there,
 * and it is never shown (see turnStatus).
 */
export function stripRows(input: {
  dm: boolean;
  entries: readonly InitEntry[];
  activeEntryId: string | null;
  count: number;
  skip(entry: InitEntry): boolean;
}): { current: InitEntry | null; next: InitEntry[] } {
  return upcoming({ entries: input.entries, activeEntryId: input.activeEntryId, count: input.dm ? input.count : 0, fromTop: input.dm, skip: input.skip });
}

// ---------------------------------------------------------------- adding rows

export type AddMode = "selected" | "scene" | "visible";

/**
 * A fight's rows as every way into a fight reads them: who has a row, and
 * on the DM's copy the creature each stands for (`creature`, D-261128-044),
 * which the copy cannot work out for a token on another scene or floor.
 */
export type FightCreatures = { readonly entries: readonly (Pick<InitEntry, "tokenId" | "characterId"> & { readonly creature?: string })[] };

/** A token's or a row's creature, as the copy reads it (rules/initiative.ts creatureKey). */
export type CreatureOf = (entry: Pick<InitEntry, "tokenId" | "characterId">) => string | undefined;

/**
 * The creatures with a row: each row's own `creature` where the DM's
 * projection gives one, and its key from the copy, which is all a player's
 * rows and a row still on its way have: a player's copy holds a row only
 * with its creature. Both are kept, so a list that keys tokens by their ids
 * alone (groupEdit.ts fightCandidates' default) still leaves out a row's
 * own token.
 */
export function fightingCreatures(fight: FightCreatures | null | undefined, creatureOf: CreatureOf): Set<string> {
  const out = new Set<string>();
  for (const row of fight?.entries ?? []) {
    if (row.creature !== undefined) out.add(row.creature);
    const own = creatureOf(row);
    if (own !== undefined) out.add(own);
  }
  return out;
}

/**
 * One token for each creature not in the fight (D-261128-039, 040): a
 * creature with a row is not offered, and of a creature's tokens offered
 * together the first every player can see stands for it, so its row hides
 * no creature players see. Among those, and where players see none, one
 * that stands more openly for it comes first (`openness`, shared/players.ts
 * tokenOpenness), so a character does not join as its disguise, and then
 * the list's order decides. The list keeps its order.
 */
export function oncePerCreature<T extends Pick<Token, "id">>(tokens: readonly T[], fighting: ReadonlySet<string>, creatureOf: CreatureOf, seen: (token: T) => boolean, openness: (token: T) => number): T[] {
  const worth = (token: T) => (seen(token) ? 3 : 0) + openness(token);
  const chosen = new Map<string, T>();
  for (const token of tokens) {
    const creature = creatureOf({ tokenId: token.id }) ?? `token:${token.id}`;
    if (fighting.has(creature)) continue;
    const first = chosen.get(creature);
    if (first === undefined || worth(token) > worth(first)) chosen.set(creature, token);
  }
  return tokens.filter((token) => chosen.get(creatureOf({ tokenId: token.id }) ?? `token:${token.id}`) === token);
}

/** Whether every player can see the token where it stands: not hidden, nor withheld from all of them (the Visible mode's rule). */
export function playersSee(view: RoomState, token: Token): boolean {
  return token.visibility !== "dm" && !withheldFromEveryPlayer(view, token);
}

function tokenOrder(labels: Labels): (a: Token, b: Token) => number {
  return (a, b) => {
    const an = displayName(a, labels);
    const bn = displayName(b, labels);
    if (an !== bn) return an < bn ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  };
}

/**
 * Tokens the DM can add from the scene on screen. Objects (chests, doors)
 * and the dead are left out of the whole-scene modes, and either can still
 * be added by selecting it. "Visible" means what players can see: not
 * hidden, and not withheld where it stands by the rule projections use,
 * which reads the DM's fog and the party's explored ground merged, and on a
 * vision scene the party's sight (design 13.4 and 13.6). The DM's view
 * holds both layers and the sight tiles of the scene on screen, so a fog
 * check alone would leave out every monster the party sees in explored
 * ground. On a per-player scene it is what any player sees, the union
 * (docs/design/design-v1-per-player-vision.md decision 14, vision/union.ts).
 * A creature with a row in `fight` is left out, by any of its tokens, here
 * or on another scene or floor: the view's fight, or one whose start still
 * waits for its answer (state/store.ts fightAhead). A creature shown by
 * two tokens is offered once (oncePerCreature), so "Everyone here" counts
 * creatures.
 *
 * `floors` is the floor on screen, or for a fight on every floor the set of
 * the scene's floors (docs/design/design-v1-floors.md phase 4, 9.4), each
 * creature then judged visible by its own floor's fog, sight and vision.
 */
export function addCandidates(view: RoomState, floors: string | ReadonlySet<string> | null, mode: AddMode, selectedId: string | null, labels: Labels, fight: FightCreatures | null = view.encounter): Token[] {
  if (floors === null) return [];
  const on = typeof floors === "string" ? (sceneId: string) => sceneId === floors : (sceneId: string) => floors.has(sceneId);
  const out: Token[] = [];
  for (const token of Object.values(view.tokens)) {
    if (!token || !on(token.sceneId)) continue;
    // A companion that acts on its character's turn takes no row of its own, which the server refuses anyway (docs/design/design-v1-combat-flow.md 3.6.7).
    if (actsOnCharacterTurn(token)) continue;
    if (mode === "selected") {
      if (token.id === selectedId) out.push(token);
      continue;
    }
    if (token.kind === "object" || isDefeated(entryActor(view, { tokenId: token.id }))) continue;
    if (mode === "visible" && !playersSee(view, token)) continue;
    out.push(token);
  }
  const creatureOf: CreatureOf = (entry) => creatureKey(view, entry);
  return oncePerCreature(out.sort(tokenOrder(labels)), fightingCreatures(fight, creatureOf), creatureOf, (token) => playersSee(view, token), (token) => tokenOpenness(view, token));
}

/**
 * A player's own creatures on their scene that are not in the fight yet,
 * each once: a character with a row by another token, or shown by two
 * here, gets no second button. One the DM hid is left out, since the
 * server takes no hidden row from a player, and a button for it always
 * failed.
 */
export function ownCandidates(view: Pick<RoomState, "members" | "tokens" | "characters" | "encounter">, memberId: string, sceneId: string | null, labels: Labels): Token[] {
  if (sceneId === null) return [];
  const own = Object.values(view.tokens)
    .filter((t) => t && t.sceneId === sceneId && t.kind !== "object" && t.visibility !== "dm" && !actsOnCharacterTurn(t) && ownsEntry(view, memberId, { tokenId: t.id }))
    .sort(tokenOrder(labels));
  const creatureOf: CreatureOf = (entry) => creatureKey(view, entry);
  return oncePerCreature(own, fightingCreatures(view.encounter, creatureOf), creatureOf, () => true, (token) => tokenOpenness(view, token));
}

const REST_ON_THEIR_TURN = "Other creatures join the list on their first turn, if you can see them.";

/**
 * What a player's order may leave out, by "Initiative order players see"
 * (D-261222-430). The setting alone picks the words, so they stand in every
 * running fight and read the same with a hidden creature in it as with
 * none: words that came or changed with the rows would say there is one.
 */
export function orderHelpText(reveal: OrderReveal): string {
  switch (reveal) {
    case "party":
      return `The party shows from the start. ${REST_ON_THEIR_TURN}`;
    case "allies":
      return `The party and its allies show from the start. ${REST_ON_THEIR_TURN}`;
    case "all":
      return "Creatures you can't see stay off the list.";
  }
}

/**
 * The companions listed under a row (docs/design/design-v1-combat-flow.md 3.6.7):
 * those in this viewer's copy that act on the row's character's turn,
 * listed under it, by name. The row's character is `rowCharacter`'s, the
 * one the server's Reaction reset reads, so a row naming one player's
 * token and another's character nests its token's character's companions
 * only. A companion on another scene, or one the viewer cannot see, is not
 * in the copy, so it is not nested.
 */
export function nestedCompanions(view: Pick<RoomState, "tokens">, entry: Pick<InitEntry, "tokenId" | "characterId">, labels: Labels): Token[] {
  const characterId = rowCharacter(view, entry);
  if (characterId === undefined) return [];
  return Object.values(view.tokens)
    .filter((t): t is Token => !!t && t.companion?.turn === "shared" && t.companion.of === characterId)
    .sort(tokenOrder(labels));
}

/** New rows for tokens, cut into batches the op schema accepts. The reducer fills groups, hidden flags and scores. */
export function entryBatches(tokens: readonly Token[], newId: () => string): EntryInput[][] {
  const inputs: EntryInput[] = tokens.map((t) => ({ id: newId(), tokenId: t.id }));
  const batches: EntryInput[][] = [];
  for (let i = 0; i < inputs.length; i += MAX_ENTRIES_PER_OP) batches.push(inputs.slice(i, i + MAX_ENTRIES_PER_OP));
  return batches;
}

/** The score of a row's creature that waits for no typed roll (shared/players.ts rollsInitiative), or null. A row by a character's page waits for one. */
export function rowScore(view: AnswerView, entry: Pick<InitEntry, "tokenId" | "characterId">, me: string): number | null {
  const token = entry.tokenId !== undefined ? view.tokens[entry.tokenId] : undefined;
  if (!token || rollsInitiative(view, token, me)) return null;
  return entryActor(view, entry)?.initScore ?? null;
}

/**
 * Monster rows still waiting for a value that have a 2024 initiative score
 * (10 + DEX modifier), for rooms that use scores instead of rolls. The same
 * rule `encounter.add` applies (shared/rules/initiative.ts scoredValue), for
 * rows added before the setting was turned on.
 */
export function scoreFills(view: AnswerView, entries: readonly InitEntry[]): { entryId: string; value: number }[] {
  const out: { entryId: string; value: number }[] = [];
  for (const entry of entries) {
    if (entry.value !== null) continue;
    const score = rowScore(view, entry, "");
    if (score !== null) out.push({ entryId: entry.id, value: Math.min(MAX_VALUE, Math.max(MIN_VALUE, score)) });
  }
  return out;
}

// ---------------------------------------------------------------- log events

/** The creature a log line is about, as its event names it: a token, a character, or a token beside the character it plays. */
export type LineAbout = { tokenId: string; characterId?: string } | { tokenId?: undefined; characterId: string };

/**
 * The creature a line is about as this view reaches it: by its token while
 * the view holds it, else by the character the line names beside it, which
 * outlives the token and reaches a DM on another scene.
 */
export function lineTarget(view: TrackerView, about: LineAbout): ActorTarget {
  if (about.tokenId === undefined) return { characterId: about.characterId };
  const { tokenId, characterId } = about;
  return characterId !== undefined && !view.tokens[tokenId] && view.characters[characterId] ? { characterId } : { tokenId };
}

function aboutOf(data: { tokenId?: string; characterId?: string }): LineAbout | null {
  const { tokenId, characterId } = data;
  if (tokenId !== undefined) return { tokenId, ...(characterId !== undefined ? { characterId } : {}) };
  return characterId !== undefined ? { characterId } : null;
}

export type ConcentrationPrompt = {
  logId: string;
  about: LineAbout;
  /** Missing when the viewer may not see the creature's exact HP (design 7.3). */
  dc?: number;
  /** Whose device offers it, on the DM's lines alone (shared/model.ts LogEvent). */
  asks?: "pc" | "dm";
};

/**
 * A check nobody on this device answered yet. It stays with the device
 * while an Undo or an end leaves nothing to ask (`idle`), since a Redo or
 * another Undo brings it back.
 */
export type HeldCheck = ConcentrationPrompt & { idle?: true };

/** A concentration check the log asks for: damage to a concentrating creature that is still in the room, not the notice that it ended. */
export function concentrationPrompt(entry: LogEntry): ConcentrationPrompt | null {
  const data = entry.data;
  if (entry.kind !== "event" || data?.type !== "concentration" || data.ended || data.gone) return null;
  const about = aboutOf(data);
  return about ? { logId: entry.id, about, ...(data.dc !== undefined ? { dc: data.dc } : {}), ...(data.asks !== undefined ? { asks: data.asks } : {}) } : null;
}

/**
 * Who answers a concentration check: the creature's player, or the DM when
 * none has it in their copy. The DM goes by what the line says, since their
 * own copy holds one scene's tokens (shared/project.ts playerAnswers). A
 * line from before change format 74 says nothing, so there the view decides.
 */
export function answersPrompt(view: AnswerView, you: { memberId: string; role: "dm" | "player" }, prompt: Pick<ConcentrationPrompt, "about" | "asks">): boolean {
  const target = lineTarget(view, prompt.about);
  if (you.role === "dm") return prompt.asks !== undefined ? prompt.asks === "dm" : !playerOwnedEntry(view, target);
  return ownsEntry(view, you.memberId, target);
}

/** What the line says of a creature's concentration: that one began, or that one ended, by a check, a fall to 0 HP, its time or a hand that took it off. */
function concentrationTurn(data: LogEntry["data"], about: LineAbout): { ended: boolean; spell: string | undefined } | null {
  if ((data?.type !== "concentration" && data?.type !== "effect") || !sameCreature(about, data)) return null;
  const { spell } = data;
  if (data.type === "concentration") return data.ended ? { ended: true, spell } : null;
  if (data.key !== "concentrating") return null;
  if (data.action === "add") return { ended: false, spell };
  return data.action === "remove" || data.action === "expire" ? { ended: true, spell } : null;
}

/** What a device holds while its concentration cards wait: its scene, the creatures and characters in its copy, and its log. */
export type HeldRoom = { sceneId: string | null; view: TrackerView; log: readonly LogEntry[] };

/**
 * Whether a check is still to answer. Not once an Undo took back its damage
 * (shared/takenBack.ts), nor once its creature stopped concentrating on what
 * it was for, whoever ended that. A creature may concentrate on several
 * things, and a Previous brings one back with no line, so the check stands
 * while the creature has more of them than began since and are left.
 *
 * The DM's copy lacks the creatures of other scenes, so there a check waits
 * until the log says that the concentration ended or the creature is gone,
 * or until the DM shows the creature's scene and reads the creature itself.
 * A check whose own line has left the log can't say that, so it goes with a
 * creature that `was` on the DM's scene and no longer is.
 */
function stillAsks({ about, logId }: ConcentrationPrompt, role: "dm" | "player", now: HeldRoom, was: HeldRoom): boolean {
  const { view, log } = now;
  if (takenBack(log, logId, about)) return false;
  const begun: (string | undefined)[] = [];
  let ended = false;
  for (const { id, data } of log) {
    const turn = compareLogIds(id, logId) > 0 ? concentrationTurn(data, about) : null;
    if (!turn || takenBack(log, id, about)) continue;
    const at = turn.ended ? begun.indexOf(turn.spell) : -1;
    if (!turn.ended) begun.push(turn.spell);
    else if (at >= 0) begun.splice(at, 1);
    else ended = true;
  }
  const held = entryActor(view, lineTarget(view, about));
  if (held) return held.effects.filter((e) => e.key === "concentrating").length > begun.length;
  const { tokenId } = about;
  if (role !== "dm" || tokenId === undefined) return false;
  const own = log.find((entry) => entry.id === logId);
  if (!own && was.sceneId === now.sceneId && was.view.tokens[tokenId]) return false;
  return (!own || concentrationPrompt(own) !== null) && !ended;
}

/** The checks a device holds, each as it stands now. One that asks nothing goes once its line has left the log, since no Undo or Redo reaches it then. */
export function heldChecks(checks: readonly HeldCheck[], role: "dm" | "player", now: HeldRoom, was: HeldRoom): HeldCheck[] {
  return checks.flatMap((check) => {
    const { idle, ...prompt } = check;
    if (stillAsks(prompt, role, now, was)) return [idle ? prompt : check];
    if (!now.log.some((entry) => entry.id === check.logId)) return [];
    return [idle ? check : { ...prompt, idle: true }];
  });
}

/** The held checks still to answer. */
export function openChecks(checks: readonly HeldCheck[]): HeldCheck[] {
  return checks.filter((check) => !check.idle);
}

export type ExpiryNotice = { logId: string; about: LineAbout; key: Effect["key"]; spell?: string };

export function expiryNotice(entry: LogEntry): ExpiryNotice | null {
  const data = entry.data;
  if (entry.kind !== "event" || data?.type !== "effect" || data.action !== "expire") return null;
  const about = aboutOf(data);
  return about ? { logId: entry.id, about, key: data.key, ...(data.spell !== undefined ? { spell: data.spell } : {}) } : null;
}

/**
 * What the tracker's guard over its rows reads (components/rowsInPlace.ts
 * `usePressGuard`), `pulledUp` counting the rows that moved up as the
 * options over them shut. Remove brings another creature's row under the
 * finger. A new order of the same creatures starts nothing, since Move up
 * and Move down pressed several times in a row by keys follow their
 * creature. The count stands first: after the rows, each one that joins at
 * the end would push it on, and the guard would take that for a move.
 */
export function trackerRowKeys(ids: readonly string[], pulledUp: number): string[] {
  return [`pulled up ${pulledUp}`, ...[...ids].sort()];
}
