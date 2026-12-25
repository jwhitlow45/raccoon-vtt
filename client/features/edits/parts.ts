import { EDIT_PARTS, type EditOpName, type EditPart } from "#shared/editParts.ts";
import { editHash, editValue, type EditRoom, type EditTarget } from "#shared/edits.ts";
import type { AbilityKey, ClassLevel, StatBlock, StatBlockEntry } from "#shared/model.ts";
import { expectHash } from "#shared/permissions.ts";
import { stableStringify } from "#shared/project.ts";
import { clientOpSchema, type ClientOp, type JournalBlockInput } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { asInputs, CLASS_NAMES, type ResourceInput } from "#shared/rules/classResources.ts";
import { ABILITY_ABBR } from "#shared/rules/skills.ts";
import { levelOf, MAX_LEVEL } from "#shared/rules/spellSlots.ts";
import { hpLine, signed, SIZE_WORDS } from "#shared/statBlock.ts";
import { monsterPatch, placeOf } from "../monsters/draft.ts";
import { joinList, joinText, type ListRule, type Prefer } from "./join.ts";

/**
 * What a page can save as an edit made from an older copy: each long part
 * (shared/editParts.ts), a character's classes and class resources, whose
 * `expect` is older, and a stat block's picture, which goes with its lines
 * and whose newest one wins. For each: how it is read, sent, joined with
 * someone else's change and said in words.
 */
export type SavedPart = EditPart | "classes" | "resources" | "defaultImage";

const TEXTS: ReadonlySet<SavedPart> = new Set<SavedPart>(["notes", "actor.notes", "actor.dmNotes", "rig.note"]);
const isText = (part: SavedPart, value: unknown): value is string => TEXTS.has(part) && typeof value === "string";
const isEntries = (value: unknown): value is StatBlockEntry[] => Array.isArray(value) && value.every((v) => typeof v === "object" && v !== null && "name" in v && "text" in v);

/** The part as the room given holds it, or undefined once the thing is gone. */
export function partNow(room: EditRoom, target: EditTarget, part: SavedPart): unknown {
  if (target.t !== "character.update" || (part !== "classes" && part !== "resources")) return editValue(room, target, part as EditPart);
  const character = ownEntry(room.characters, target.characterId);
  if (!character) return undefined;
  return part === "classes" ? (character.classes ?? []) : asInputs(character.resources ?? []);
}

/** The hash of what the part holds, `value`, as the save's `expect` names it. Undefined for one that says nothing of it. */
export function partHash(room: EditRoom, target: EditTarget, part: SavedPart, value: unknown): string | undefined {
  if (part === "defaultImage") return undefined;
  if (target.t === "character.update" && (part === "classes" || part === "resources")) {
    // Hashed with the counts spent, which are no part of the value.
    const character = ownEntry(room.characters, target.characterId);
    return character && expectHash(character, part);
  }
  return editHash(value);
}

export const samePart = (a: unknown, b: unknown): boolean => stableStringify(a ?? null) === stableStringify(b ?? null);

/** The op that saves these parts, with what each was made from. */
export function saveOp(room: EditRoom, target: EditTarget, parts: Partial<Record<SavedPart, unknown>>, expect: Partial<Record<SavedPart, string>>): ClientOp {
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

/** Whether the room can store these values, by the rules of the op that sends them. A person's text may be too long together with someone else's. */
export function partsFit(room: EditRoom, target: EditTarget, values: Partial<Record<SavedPart, unknown>>): boolean {
  return clientOpSchema.safeParse(saveOp(room, target, values, {})).success;
}

/** The lines of a stat block a draft of it changed, with what each was made from. */
export function blockParts(base: StatBlock, draft: StatBlock): Partial<Record<SavedPart, { base: unknown; mine: unknown }>> {
  return Object.fromEntries(Object.entries(monsterPatch(base, draft)).map(([line, mine]) => [line, { base: base[line as keyof StatBlock] ?? null, mine }]));
}

/** Every line of a stat block as its editor opened it, as the room holds it now, and as a draft has it. */
export function blockNow(base: StatBlock, now: StatBlock, draft: StatBlock): { part: SavedPart; base: unknown; now: unknown; mine: unknown }[] {
  const lines = Object.keys({ ...base, ...now }).filter((line): line is keyof StatBlock & SavedPart => knownPart("monster.update", line));
  return lines.map((part) => ({ part, base: base[part] ?? null, now: now[part] ?? null, mine: draft[part] ?? null }));
}

/** Items named by what they are, the second of a name by its place among them. */
function numbered<T>(list: readonly T[], name: (item: T) => string): Map<T, string> {
  const seen = new Map<string, number>();
  const out = new Map<T, string>();
  for (const item of list) {
    const n = seen.get(name(item)) ?? 0;
    seen.set(name(item), n + 1);
    out.set(item, `${name(item)}#${n}`);
  }
  return out;
}

function joinNamed<T>(base: readonly T[], theirs: readonly T[], mine: readonly T[], name: (item: T) => string, prefer: Prefer | undefined, join?: ListRule<T>["join"]): T[] | null {
  const keys = new Map([...numbered(base, name), ...numbered(theirs, name), ...numbered(mine, name)]);
  return joinList<T>(base, theirs, mine, { key: (item) => keys.get(item)!, same: samePart, ...(join ? { join } : {}) }, prefer);
}

/**
 * Someone else's change and this page's, joined, or null where both changed
 * the same paragraph, entry, class or line. `prefer` then says what stands
 * there, and it is null still where no two values can stand at once.
 */
export function joinPart(part: SavedPart, base: unknown, theirs: unknown, mine: unknown, prefer?: Prefer): { value: unknown } | null {
  if (samePart(mine, base) || samePart(mine, theirs)) return { value: theirs };
  if (samePart(theirs, base) || part === "defaultImage") return { value: mine };
  const joined = join(part, base, theirs, mine, prefer) ?? (prefer === "mine" ? mine : prefer === "theirs" ? theirs : null);
  return joined === null ? null : { value: joined };
}

function join(part: SavedPart, base: unknown, theirs: unknown, mine: unknown, prefer: Prefer | undefined): unknown {
  const all = <T>(is: (value: unknown) => value is T): [T, T, T] | null => (is(base) && is(theirs) && is(mine) ? [base, theirs, mine] : null);
  const texts = all((value): value is string => isText(part, value));
  if (texts) return joinText(...texts, prefer);
  if (part === "classes") {
    const joined = joinNamed(base as ClassLevel[], theirs as ClassLevel[], mine as ClassLevel[], (c) => c.id, prefer);
    return joined && levelOf(joined) <= MAX_LEVEL ? joined : null;
  }
  if (part === "resources") return joinNamed(base as ResourceInput[], theirs as ResourceInput[], mine as ResourceInput[], (r) => r.id, prefer);
  if (part === "abilities") {
    const rows = (value: unknown) => Object.entries(value as StatBlock["abilities"]);
    const joined = joinNamed(rows(base), rows(theirs), rows(mine), ([key]) => key, prefer);
    return joined && Object.fromEntries(joined);
  }
  if (part === "blocks") return joinList(base as JournalBlockInput[], theirs as JournalBlockInput[], mine as JournalBlockInput[], BLOCKS(prefer), prefer);
  const entries = all(isEntries);
  if (!entries) return null;
  return joinNamed<StatBlockEntry>(...entries, (e) => e.name, prefer, (b, t, m) => {
    const text = joinText(b.text, t.text, m.text, prefer);
    return text === null ? null : { ...t, text };
  });
}

/** A journal page's blocks. A block both changed is secret where either has it secret, so a text written as secret is never in the open. */
const BLOCKS = (prefer: Prefer | undefined): ListRule<JournalBlockInput> => ({
  key: (b) => b.id,
  same: samePart,
  join: (b, t, m) => {
    const text = joinText(b.text, t.text, m.text, prefer);
    return text === null ? null : { id: t.id, text, ...(t.secret || m.secret ? { secret: true } : {}) };
  },
});

/** Whether an op's parts are ones a page can keep, for what comes back from the device's storage. */
export function knownPart(t: string, part: string): part is SavedPart {
  if (t === "character.update" && (part === "classes" || part === "resources")) return true;
  if ((t === "monster.update" || t === "companionBlock.update") && part === "defaultImage") return true;
  return Object.hasOwn(EDIT_PARTS, t) && (EDIT_PARTS[t as EditOpName] as readonly string[]).includes(part);
}

const BACK: Record<ResourceInput["reset"], string> = {
  long: "back on a Long Rest",
  short: "back on a Short or Long Rest",
  shortOne: "one back on a Short Rest, all on a Long Rest",
};

/** What a part is called beside others of the same save: a stat block's line, and nothing for a part saved alone. */
export function partName(target: EditTarget, part: SavedPart): string | null {
  return target.t === "monster.update" || target.t === "companionBlock.update" ? placeOf([part]) : null;
}

/** A part's value as a person reads it, an item to a line. */
export function partWords(part: SavedPart, value: unknown): string {
  if (value === null || value === undefined) return "";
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
