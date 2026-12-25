import { EDIT_PARTS, type EditOpName, type EditPart } from "#shared/editParts.ts";
import { editHash, editValue, type EditRoom, type EditTarget } from "#shared/edits.ts";
import type { AbilityKey, ClassLevel, StatBlock, StatBlockEntry } from "#shared/model.ts";
import { expectHash } from "#shared/permissions.ts";
import { stableStringify } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { asInputs, CLASS_NAMES, type ResourceInput } from "#shared/rules/classResources.ts";
import { ABILITY_ABBR } from "#shared/rules/skills.ts";
import { levelOf, MAX_LEVEL } from "#shared/rules/spellSlots.ts";
import { hpLine, signed } from "#shared/statBlock.ts";
import { joinList, joinText, type ListRule, type Prefer } from "./join.ts";

/**
 * What a page can save as an edit made from an older copy: each long part
 * (shared/editParts.ts), and a character's classes and class resources,
 * whose `expect` is older. For each: how it is read, sent, joined with
 * someone else's change and said in words.
 */
export type SavedPart = EditPart | "classes" | "resources";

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

/** The hash of what the part holds, `value`, as the save's `expect` names it. */
export function partHash(room: EditRoom, target: EditTarget, part: SavedPart, value: unknown): string | undefined {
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
  if (samePart(theirs, base)) return { value: mine };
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
  const entries = all(isEntries);
  if (!entries) return null;
  return joinNamed<StatBlockEntry>(...entries, (e) => e.name, prefer, (b, t, m) => {
    const text = joinText(b.text, t.text, m.text, prefer);
    return text === null ? null : { ...t, text };
  });
}

/** Whether an op's parts are ones a page can keep, for what comes back from the device's storage. */
export function knownPart(t: string, part: string): part is SavedPart {
  if (t === "character.update" && (part === "classes" || part === "resources")) return true;
  return Object.hasOwn(EDIT_PARTS, t) && (EDIT_PARTS[t as EditOpName] as readonly string[]).includes(part);
}

const BACK: Record<ResourceInput["reset"], string> = {
  long: "back on a Long Rest",
  short: "back on a Short or Long Rest",
  shortOne: "one back on a Short Rest, all on a Long Rest",
};

/** A part's value as a person reads it, an item to a line. */
export function partWords(part: SavedPart, value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (part === "classes") return (value as ClassLevel[]).map((c) => `${c.id === "other" ? `Other class, d${c.die},` : CLASS_NAMES[c.id]} ${c.level}`).join("\n");
  if (part === "resources") return (value as ResourceInput[]).map((r) => `${r.name}, ${r.max}, ${BACK[r.reset]}`).join("\n");
  if (part === "abilities") return Object.entries(value as StatBlock["abilities"]).map(([key, { score, save }]) => `${ABILITY_ABBR[key as AbilityKey]} ${score}, save ${signed(save)}`).join("\n");
  if (part === "hp") return hpLine(value as StatBlock["hp"]);
  if (isEntries(value)) return value.map((e) => (e.text ? `${e.name}. ${e.text}` : e.name)).join("\n");
  return "";
}
