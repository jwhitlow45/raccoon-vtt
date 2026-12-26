import { EDIT_PARTS, type EditOpName, type EditPart } from "#shared/editParts.ts";
import { editExpect, editHash, editValue, type EditRoom, type EditTarget } from "#shared/edits.ts";
import type { AbilityKey, ClassLevel, JournalPage, PartyGroup, RoomState, SavedEncounterMonster, StatBlock, StatBlockEntry } from "#shared/model.ts";
import { expectHash } from "#shared/permissions.ts";
import { stableStringify } from "#shared/project.ts";
import { clientOpSchema, type ClientOp, type JournalBlockInput, type SavedEncounterPatch } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { asInputs, CLASS_NAMES, type ResourceInput } from "#shared/rules/classResources.ts";
import { ABILITY_ABBR } from "#shared/rules/skills.ts";
import { levelOf, MAX_LEVEL } from "#shared/rules/spellSlots.ts";
import type { Fade, Repeat } from "#shared/sound.ts";
import { hpLine, signed, SIZE_WORDS } from "#shared/statBlock.ts";
import { monsterPatch, placeOf } from "../monsters/draft.ts";
import { FADE_WORDS } from "../sound/music/words.ts";
import { REPEAT_CHOICES } from "../sound/panel/words.ts";
import { joinList, joinText, markedLines, type ListRule, type Prefer } from "./join.ts";

/**
 * What a page can save as an edit made from an older copy: each long part
 * (shared/editParts.ts), a character's classes and class resources, whose
 * `expect` is older, a stat block's picture, which goes with its lines and
 * whose newest one wins, and the short fields that go in one save with a
 * long part. The room takes the newest of those, so their writer is asked
 * only where this page knows of the other change. For each: how it is read,
 * sent, joined with someone else's change and said in words.
 */
export type SavedPart = Exclude<EditPart, "readers"> | ShortPart | "classes" | "resources" | "defaultImage";

const SHORT_PARTS = {
  "journal.update": ["title", "folder", "access"],
  "savedEncounter.update": ["name"],
  "playlist.update": ["name", "shuffle", "repeat", "fade"],
} as const;
type ShortPart = (typeof SHORT_PARTS)[keyof typeof SHORT_PARTS][number];

const inTable = (table: Readonly<Record<string, readonly string[]>>, t: string, part: string): boolean => Object.hasOwn(table, t) && table[t]!.includes(part);

const TEXTS: ReadonlySet<SavedPart> = new Set<SavedPart>(["notes", "actor.notes", "actor.dmNotes", "rig.note"]);
const isText = (part: SavedPart, value: unknown): value is string => TEXTS.has(part) && typeof value === "string";
const isEntries = (value: unknown): value is StatBlockEntry[] => Array.isArray(value) && value.every((v) => typeof v === "object" && v !== null && "name" in v && "text" in v);

/** The part as the room given holds it, or undefined once the thing is gone. */
export function partNow(room: EditRoom, target: EditTarget, part: SavedPart): unknown {
  if (inTable(SHORT_PARTS, target.t, part)) return shortNow(room, target, part as ShortPart);
  if (target.t !== "character.update" || (part !== "classes" && part !== "resources")) return editValue(room, target, part as EditPart);
  const character = ownEntry(room.characters, target.characterId);
  if (!character) return undefined;
  return part === "classes" ? (character.classes ?? []) : asInputs(character.resources ?? []);
}

function shortNow(room: EditRoom, target: EditTarget, part: ShortPart): unknown {
  if (target.t === "playlist.update") {
    const playlist = ownEntry(room.playlists, target.id);
    return playlist && (part === "shuffle" ? playlist.shuffle === true : playlist[part as "name" | "repeat" | "fade"]);
  }
  if (target.t === "savedEncounter.update") return ownEntry(room.savedEncounters, target.encounterId)?.name;
  const page = target.t === "journal.update" ? ownEntry(room.journal, target.pageId) : undefined;
  return page && (page[part as "title" | "folder" | "access"] ?? null);
}

/** The parts a save changes, each with what it was and what it becomes. */
type Parts = Readonly<Partial<Record<SavedPart, { readonly base: unknown; readonly mine: unknown }>>>;

/** What a save says it was made from: each long part as this room holds it, who reads a page, and with `shares` what they read there. */
export function expectOf(room: EditRoom, target: EditTarget, parts: Parts, shares: boolean): Expect {
  const expect: Expect = target.t === "journal.update" ? editExpect(room, target, shares ? ["readers", "shown"] : ["readers"]) : {};
  for (const [part, { base }] of Object.entries(parts) as [SavedPart, { base: unknown }][]) {
    if (part === "defaultImage" || inTable(SHORT_PARTS, target.t, part)) continue;
    // Hashed with the counts spent, which are no part of the value.
    const character = target.t === "character.update" && (part === "classes" || part === "resources") ? ownEntry(room.characters, target.characterId) : undefined;
    expect[part] = character ? expectHash(character, part as "classes" | "resources") : editHash(base);
  }
  return expect;
}
type Expect = Partial<Record<SavedPart | "readers" | "shown", string>>;

export const samePart = (a: unknown, b: unknown): boolean => stableStringify(a ?? null) === stableStringify(b ?? null);

/** The op that saves these parts, with what each was made from. */
export function saveOp(room: EditRoom, target: EditTarget, parts: Partial<Record<SavedPart, unknown>>, expect: Expect): ClientOp {
  const patch: Record<string, unknown> = {};
  for (const [part, value] of Object.entries(parts)) {
    const [outer, inner] = part.split(".") as [string, string | undefined];
    const sent = value === "" && (part === "notes" || part === "rig.note") ? null : value;
    if (inner === undefined) patch[outer] = sent;
    else patch[outer] = { ...(patch[outer] as object | undefined), [inner]: sent };
  }
  // The level goes with the classes, whose sum it is.
  const classes = parts.classes as ClassLevel[] | undefined;
  if (classes && classes.length > 0 && target.t === "character.update" && ownEntry(room.characters, target.characterId)?.level !== levelOf(classes)) patch.level = levelOf(classes);
  return { ...target, ...(target.t === "playlist.update" ? patch : { patch }), ...(Object.keys(expect).length > 0 ? { expect } : {}) } as ClientOp;
}

/** The ops that make a thing: where each holds it, and the op that edits it later. */
const MAKES = {
  "journal.create": { in: "page", edits: "journal.update", id: "pageId" },
  "monster.create": { in: "monster", edits: "monster.update", id: "monsterId" },
  "companionBlock.create": { in: "block", edits: "companionBlock.update", id: "blockId" },
  "savedEncounter.create": { in: "encounter", edits: "savedEncounter.update", id: "encounterId" },
  "playlist.create": { in: null, edits: "playlist.update", id: "id" },
} as const;
export type MakeOp = Extract<ClientOp, { t: keyof typeof MAKES }>;
const madeIn = (make: MakeOp): Readonly<Record<string, unknown>> => {
  const { in: key } = MAKES[make.t];
  return (key === null ? make : (make as unknown as Record<string, unknown>)[key]) as Readonly<Record<string, unknown>>;
};

/** The id of the thing a save of it names, which nothing else in the target is. */
export const idOf = ({ t: _t, ...id }: EditTarget): string => Object.values(id)[0]!;

/** A new thing as an edit of nothing. */
export function madeParts(make: MakeOp): { target: EditTarget; parts: Parts } {
  const { edits, id } = MAKES[make.t];
  const thing = madeIn(make);
  return { target: { t: edits, [id]: thing.id } as unknown as EditTarget, parts: Object.fromEntries(Object.entries(thing).flatMap(([part, mine]) => (knownPart(edits, part) ? [[part, { base: null, mine }]] : []))) };
}

/** The op that makes the thing with what its writer changed of it since. */
export function makeOp(make: MakeOp, parts: Partial<Record<SavedPart, unknown>>): ClientOp {
  const { in: key } = MAKES[make.t];
  // Cleared or off is left out of a new thing.
  const thing = Object.fromEntries(Object.entries({ ...madeIn(make), ...parts }).filter(([, value]) => value !== null && value !== false));
  return (key === null ? thing : { t: make.t, [key]: thing }) as ClientOp;
}

/** Whether the room can store what an op sets. A person's text may be too long together with someone else's. */
export const fits = (op: ClientOp): boolean => clientOpSchema.safeParse(op).success;

/** The lines of a stat block a draft of it changed, with what each was made from. */
export function blockParts(base: StatBlock, draft: StatBlock): Partial<Record<SavedPart, { base: unknown; mine: unknown }>> {
  return Object.fromEntries(Object.entries(monsterPatch(base, draft)).map(([line, mine]) => [line, { base: base[line as keyof StatBlock] ?? null, mine }]));
}

/** Every line of a stat block as its editor opened it, as the room holds it now, and as a draft has it. */
export function blockNow(base: StatBlock, now: StatBlock, draft: StatBlock): { part: SavedPart; base: unknown; now: unknown; mine: unknown }[] {
  const lines = Object.keys({ ...base, ...now }).filter((line): line is keyof StatBlock & SavedPart => knownPart("monster.update", line));
  return lines.map((part) => ({ part, base: base[part] ?? null, now: now[part] ?? null, mine: draft[part] ?? null }));
}

/** The parts of a page's edit: `patch` as its Save sends it, with what the page held as the editor opened it. */
export function pageParts(base: JournalPage, patch: Readonly<Record<string, unknown>>): Partial<Record<SavedPart, { base: unknown; mine: unknown }>> {
  return Object.fromEntries(Object.entries(patch).map(([part, mine]) => [part, { base: pagePart(base, part as SavedPart), mine }]));
}

const pagePart = (page: JournalPage, part: SavedPart): unknown => partNow({ journal: { [page.id]: page } } as unknown as EditRoom, { t: "journal.update", pageId: page.id }, part);

/** Every part of a page as its editor opened it, as the room holds it now, and as a draft has it. */
export function pageNow(base: JournalPage, now: JournalPage, draft: Readonly<Record<"title" | "folder" | "access" | "blocks", unknown>>): { part: SavedPart; base: unknown; now: unknown; mine: unknown }[] {
  return (["title", "folder", "access", "blocks"] as const).map((part) => ({ part, base: pagePart(base, part), now: pagePart(now, part), mine: draft[part] }));
}

/** The parts of a saved encounter's edit: `patch` as its Save sends it, with what the encounter held. */
export function encounterParts(saved: { name: string; monsters: unknown; party?: unknown }, patch: SavedEncounterPatch): Partial<Record<SavedPart, { base: unknown; mine: unknown }>> {
  return Object.fromEntries((["name", "monsters", "party"] as const).filter((part) => patch[part] !== undefined).map((part) => [part, { base: saved[part] ?? null, mine: patch[part] }]));
}

type PlaylistFields = { name: string; sounds: readonly string[]; shuffle?: boolean; repeat: Repeat; fade: Fade };
const PLAYLIST_PARTS = ["name", "sounds", "shuffle", "repeat", "fade"] as const;
const playlistPart = (of: PlaylistFields, part: (typeof PLAYLIST_PARTS)[number]): unknown => (part === "shuffle" ? of.shuffle === true : of[part]);

/** The parts of a playlist's edit: what its Save changes, with what the playlist held as the maker opened it. */
export function playlistParts(base: PlaylistFields, changed: Partial<PlaylistFields>): Partial<Record<SavedPart, { base: unknown; mine: unknown }>> {
  return Object.fromEntries(PLAYLIST_PARTS.filter((part) => changed[part] !== undefined).map((part) => [part, { base: playlistPart(base, part), mine: changed[part] }]));
}

/** Every part of a playlist as its maker opened it, as the room holds it now, and as Save would leave it. */
export function playlistNow(base: PlaylistFields, now: PlaylistFields, changed: Partial<PlaylistFields>): { part: SavedPart; base: unknown; now: unknown; mine: unknown }[] {
  return PLAYLIST_PARTS.map((part) => ({ part, base: playlistPart(base, part), now: playlistPart(now, part), mine: changed[part] ?? playlistPart(base, part) }));
}

/** Two changes of a list whose items have names. A name that stands in it twice names neither, so such a list is never joined by guess. */
function joinNamed<T>(base: unknown, theirs: unknown, mine: unknown, name: (item: T) => string, prefer: Prefer | undefined, join?: ListRule<T>["join"]): Joined {
  return asValue(joinList<T>(base as T[], theirs as T[], mine as T[], { key: name, same: samePart, ...(join ? { join } : {}) }, prefer));
}

/** Tagged, since a chosen value may be null itself: a cleared line, no folder, the room's own party. `whole`: two lists that could not be joined, so the one chosen stands with none of the other's changes. */
type Joined = { value: unknown; whole?: true } | null;
const asValue = (value: unknown): Joined => (value === null ? null : { value });

/**
 * Someone else's change and this page's, joined, or null where both changed
 * the same paragraph, entry, class or line. `prefer` then says what stands
 * there, and it is null still where no two values can stand at once.
 */
export function joinPart(part: SavedPart, base: unknown, theirs: unknown, mine: unknown, prefer?: Prefer): Joined {
  if (samePart(mine, base) || samePart(mine, theirs)) return { value: theirs };
  if (samePart(theirs, base) || part === "defaultImage") return { value: mine };
  const joined = join(part, base, theirs, mine, prefer);
  if (joined !== null || prefer === undefined || prefer === "both") return joined;
  const value = prefer === "mine" ? mine : theirs;
  return [base, theirs, mine].every(Array.isArray) ? { value, whole: true } : { value };
}

function join(part: SavedPart, base: unknown, theirs: unknown, mine: unknown, prefer: Prefer | undefined): Joined {
  // Nothing of it was there, so the two made it apart.
  if (base === null) return null;
  const all = (is: (value: unknown) => boolean): boolean => is(base) && is(theirs) && is(mine);
  if (all((value) => isText(part, value))) return asValue(joinText(base as string, theirs as string, mine as string, prefer));
  if (part === "classes") {
    const joined = joinNamed<ClassLevel>(base, theirs, mine, (c) => c.id, prefer);
    return joined && levelOf(joined.value as ClassLevel[]) <= MAX_LEVEL ? joined : null;
  }
  if (part === "resources") return joinNamed<ResourceInput>(base, theirs, mine, (r) => r.id, prefer);
  if (part === "abilities") {
    const rows = (value: unknown) => Object.entries(value as StatBlock["abilities"]).sort(([a], [b]) => (a < b ? -1 : 1));
    const joined = joinNamed<[string, unknown]>(rows(base), rows(theirs), rows(mine), ([key]) => key, prefer);
    return joined && { value: Object.fromEntries(joined.value as [string, unknown][]) };
  }
  if (part === "sounds") return joinNamed<string>(base, theirs, mine, (id) => id, prefer);
  if (part === "monsters") return joinNamed<SavedEncounterMonster>(base, theirs, mine, (m) => ("srdId" in m ? `srd:${m.srdId}` : `room:${m.monsterId}`), prefer);
  if (part === "blocks") return asValue(joinList(base as JournalBlockInput[], theirs as JournalBlockInput[], mine as JournalBlockInput[], BLOCKS(prefer), prefer));
  if (!all(isEntries)) return null;
  return joinNamed<StatBlockEntry>(base, theirs, mine, (e) => e.name, prefer, (b, t, m) => {
    const text = joinText(b.text, t.text, m.text, prefer);
    return text === null ? null : { ...t, text };
  });
}

/** A journal page's blocks. A text one of them wrote as secret is in the open only where the other, who opened it, saw that text and chose so. A choice of another place opens none. */
const BLOCKS = (prefer: Prefer | undefined): ListRule<JournalBlockInput> => ({
  key: (b) => b.id,
  same: samePart,
  join: (b, t, m) => {
    const text = joinText(b.text, t.text, m.text, prefer);
    const opens = b.secret && t.secret !== m.secret && (t.secret ? t : m).text !== b.text;
    if (text === null || (opens && prefer === undefined)) return null;
    return { id: t.id, text, ...((prefer === "mine" && m.secret !== b.secret ? m.secret : t.secret || m.secret) ? { secret: true } : {}) };
  },
});

/** Whether an op's parts are ones a page can keep, for what comes back from the device's storage. */
export function knownPart(t: string, part: string): part is SavedPart {
  if (t === "character.update" && (part === "classes" || part === "resources")) return true;
  if ((t === "monster.update" || t === "companionBlock.update") && part === "defaultImage") return true;
  return inTable(EDIT_PARTS, t, part) || inTable(SHORT_PARTS, t, part);
}

const BACK: Record<ResourceInput["reset"], string> = {
  long: "back on a Long Rest",
  short: "back on a Short or Long Rest",
  shortOne: "one back on a Short Rest, all on a Long Rest",
};

const NAMES: Partial<Record<SavedPart, string>> = {
  blocks: "Text",
  title: "Title",
  folder: "Folder",
  access: "Who can read it",
  name: "Name",
  sounds: "Tracks",
  shuffle: "Shuffle",
  repeat: "Repeat",
  fade: "Crossfade",
  monsters: "Monsters",
  party: "Party",
};

/** What a part is called beside others of the same save, as its editor names it, and nothing for a part saved alone. */
export function partName(target: EditTarget, part: SavedPart): string | null {
  if (target.t === "monster.update" || target.t === "companionBlock.update") return placeOf([part]);
  return Object.hasOwn(SHORT_PARTS, target.t) ? (NAMES[part] ?? null) : null;
}

/** What the room calls the things a part names by their ids. */
type Named = Pick<RoomState, "members" | "monsters" | "sounds">;

/** An SRD monster's id is its name in small letters, and the list that has the name may not be loaded here. */
function monsterName(m: SavedEncounterMonster, room: Named | null | undefined): string {
  if ("monsterId" in m) return ownEntry(room?.monsters ?? {}, m.monsterId)?.name ?? "of a monster no longer in the room";
  return m.srdId.replace(/(^|-)([a-z])/g, (_, dash: string, letter: string) => (dash ? " " : "") + letter.toUpperCase());
}

/** A part's value as a person reads it, an item to a line. */
export function partWords(part: SavedPart, value: unknown, room?: Named | null): string {
  if (part === "folder" && value === null) return "No folder";
  if (part === "party") return value ? (value as PartyGroup[]).map((g) => `${g.count} at level ${g.level}`).join("\n") : "The room's characters";
  if (value === null || value === undefined) return "";
  if (part === "shuffle") return value ? "On" : "Off";
  if (part === "repeat") return REPEAT_CHOICES[value as Repeat];
  if (part === "fade") return FADE_WORDS[value as Fade];
  if (part === "access") return typeof value === "object" ? (ownEntry(room?.members ?? {}, (value as { member: string }).member)?.name ?? "One player") : value === "all" ? "Everyone" : "DM only";
  if (part === "sounds") return (value as string[]).map((id) => ownEntry(room?.sounds ?? {}, id)?.name ?? "A track no longer in the room").join("\n");
  if (part === "monsters") return (value as SavedEncounterMonster[]).map((m) => `${m.count} ${monsterName(m, room)}${m.inLair ? ", in its lair" : ""}`).join("\n");
  if (part === "size" || part === "sizeAlt") return SIZE_WORDS[value as StatBlock["size"]];
  if (part === "defaultImage") return "Another picture";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (part === "classes") return (value as ClassLevel[]).map((c) => `${c.id === "other" ? `Other class, d${c.die},` : CLASS_NAMES[c.id]} ${c.level}`).join("\n");
  if (part === "resources") return (value as ResourceInput[]).map((r) => `${r.name}, ${r.max}, ${BACK[r.reset]}`).join("\n");
  if (part === "abilities") return Object.entries(value as StatBlock["abilities"]).map(([key, { score, save }]) => `${ABILITY_ABBR[key as AbilityKey]} ${score}, save ${signed(save)}`).join("\n");
  if (part === "hp") return hpLine(value as StatBlock["hp"]);
  if (part === "blocks") return (value as JournalBlockInput[]).map((b) => (b.secret ? `Secret: ${b.text}` : b.text)).join("\n");
  if (isEntries(value)) return value.map((e) => (e.text ? `${e.name}. ${e.text}` : e.name)).join("\n");
  return "";
}

/** A line of a part as words, and whether the change wrote it. */
export type MarkedLine = { line: string; changed: boolean };

/** A part's value in words with the lines the change wrote marked, a page's block by block. `marked` is false where it is too long to compare. */
export function markedPart(part: SavedPart, base: unknown, value: unknown, room?: Named | null): { lines: MarkedLine[]; marked: boolean } {
  const blocks = part === "blocks" ? (value as JournalBlockInput[]) : null;
  const was = new Map(blocks ? ((base ?? []) as JournalBlockInput[]).map((b) => [b.id, b]) : []);
  const pairs = blocks ? blocks.map((b) => [was.has(b.id) ? partWords(part, [was.get(b.id)]) : "", partWords(part, [b])] as const) : [[partWords(part, base, room), partWords(part, value, room)] as const];
  const compared = pairs.map(([from, to]) => markedLines(from, to));
  const marked = compared.every((lines) => lines !== null);
  return { marked, lines: marked ? compared.flat() : pairs.flatMap(([, to]) => to.split("\n").map((line) => ({ line, changed: false }))) };
}
