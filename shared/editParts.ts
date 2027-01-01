/**
 * The parts of the ops that save an edit: texts a person writes, lists of
 * many entries, and all that goes in one save with them, such as a page's
 * title and who can read it. A save replaces a part whole, so one made from
 * an older copy would drop what someone else wrote since. For each part it
 * sends, a save may say in `expect` what the part held when the edit began
 * (shared/edits.ts), and the server refuses it once the part holds something
 * else.
 *
 * A switch, number or name that is saved by itself is left out: there the
 * newest one wins. So is a stat block's picture.
 */
const BLOCK_LINES = [
  "name",
  "size",
  "sizeAlt",
  "type",
  "alignment",
  "ac",
  "initiative",
  "hp",
  "speed",
  "abilities",
  "skills",
  "vulnerabilities",
  "resistances",
  "immunities",
  "gear",
  "senses",
  "passivePerception",
  "languages",
  "cr",
  "xp",
  "xpInLair",
  "traits",
  "actions",
  "bonusActions",
  "reactions",
  "legendaryActions",
] as const;

/**
 * Each part is the path of its field in the op's patch. A character's other
 * parts are EXPECT_PARTS (shared/protocol.ts). Two of a page's are no field:
 * `readers` is who may read what stands on it (shared/edits.ts readersOf),
 * so what a DM wrote for DMs alone is never saved into a page that someone
 * else has shown to players since. `shown` is what they read there (shownOf),
 * which a save that shares the page sends, so it shares nothing that its
 * sender has not seen.
 */
export const EDIT_PARTS = {
  "journal.update": ["title", "folder", "access", "blocks", "readers", "shown"],
  "token.update": ["notes", "actor.notes", "actor.dmNotes"],
  "character.update": ["actor.notes", "actor.dmNotes"],
  "monster.update": BLOCK_LINES,
  "companionBlock.update": BLOCK_LINES,
  "savedEncounter.update": ["name", "monsters", "party"],
  "playlist.update": ["name", "sounds", "shuffle", "repeat", "fade"],
  "trap.update": ["rig.note"],
  "clock.update": ["calendar"],
} as const;

export type EditOpName = keyof typeof EDIT_PARTS;
export type EditPart<T extends EditOpName = EditOpName> = (typeof EDIT_PARTS)[T][number];

/**
 * Whether an op sends every part its `expect` names. A part named without
 * being sent would ask about a text the sender does not write: a player
 * could learn from the answer whether a guess at the DM's note is right. A
 * journal page's op is the DMs' own, who hold every page whole, so it may
 * name what it does not send. The clock's is not asked, for the same reason:
 * a date alone names the calendar it was typed in.
 */
export function sendsWhatItExpects(op: { t: EditOpName; patch?: object; expect?: object }): boolean {
  if (op.t === "journal.update") return true;
  const parts: readonly string[] = EDIT_PARTS[op.t];
  return Object.keys(op.expect ?? {}).every((part) => !parts.includes(part) || sentPart(op, part) !== undefined);
}

/** The part as the op sends it, undefined when it does not. A playlist's fields and the clock's lie on the op itself. */
export function sentPart(op: { t: EditOpName; patch?: object }, part: string): unknown {
  let at: unknown = op.patch ?? op;
  for (const key of part.split(".")) {
    if (typeof at !== "object" || at === null) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}
