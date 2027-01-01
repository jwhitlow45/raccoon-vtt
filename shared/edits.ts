import { EDIT_PARTS, sentPart, type EditOpName, type EditPart } from "./editParts.ts";
import type { Actor, JournalAccess, JournalBlock, JournalPage, RoomState, StatBlock, Token } from "./model.ts";
import { hash128, stableStringify } from "./project.ts";
import type { Op, OpOf } from "./protocol.ts";
import { ownEntry } from "./records.ts";

/**
 * What a part of a stored thing holds (shared/editParts.ts), and its
 * hash as a save sends it in `expect`. The server reads the part from the
 * room, and a page from its own view, which holds its unanswered saves too.
 * Both read it here, as stored, so a save made right after another one from
 * the same page is never stale.
 */
export type EditRoom = Pick<RoomState, "journal" | "tokens" | "characters" | "monsters" | "companionBlocks" | "savedEncounters" | "playlists" | "traps" | "clock">;

/** What an op edits: the op itself, or as much of it as names the thing. */
export type EditTarget =
  | Pick<OpOf<"journal.update">, "t" | "pageId">
  | Pick<OpOf<"token.update">, "t" | "tokenId">
  | Pick<OpOf<"character.update">, "t" | "characterId">
  | Pick<OpOf<"monster.update">, "t" | "monsterId">
  | Pick<OpOf<"companionBlock.update">, "t" | "blockId">
  | Pick<OpOf<"savedEncounter.update">, "t" | "encounterId">
  | Pick<OpOf<"playlist.update">, "t" | "id">
  | Pick<OpOf<"trap.update">, "t" | "trapId">
  /** The clock the edit was begun on, where the op names it: another one that runs since is another thing. */
  | Pick<OpOf<"clock.update">, "t" | "clock">;

/** The parts that are one text. A cleared one is stored as absent or as an empty text, by its field. */
const TEXT_PARTS: ReadonlySet<EditPart> = new Set<EditPart>(["notes", "actor.notes", "actor.dmNotes", "rig.note"]);

/** A part's stored value, or undefined once the thing is gone. A text that was never written reads as an empty one, and any other absent part as null. */
export function editValue(room: EditRoom, target: EditTarget, part: EditPart): unknown {
  switch (target.t) {
    case "journal.update": {
      const page = ownEntry(room.journal, target.pageId);
      if (part === "readers") return page && readersOf(page);
      if (part === "shown") return page && shownOf(page);
      return page && (part === "blocks" ? blocksAsSent(page.blocks) : (page[part as "title" | "folder" | "access"] ?? null));
    }
    case "token.update": {
      const token = ownEntry(room.tokens, target.tokenId);
      if (!token) return undefined;
      return part === "notes" ? (token.notes ?? "") : actorNote(actorOf(room, token), part);
    }
    case "character.update":
      return actorNote(ownEntry(room.characters, target.characterId)?.actor, part);
    case "monster.update":
      return line(ownEntry(room.monsters, target.monsterId), part);
    case "companionBlock.update":
      return line(ownEntry(room.companionBlocks, target.blockId), part);
    case "savedEncounter.update": {
      const saved = ownEntry(room.savedEncounters, target.encounterId);
      return saved && (saved[part as "name" | "monsters" | "party"] ?? null);
    }
    case "playlist.update": {
      const playlist = ownEntry(room.playlists, target.id);
      return playlist && (part === "shuffle" ? playlist.shuffle === true : playlist[part as "name" | "sounds" | "repeat" | "fade"]);
    }
    case "trap.update": {
      const trap = ownEntry(room.traps, target.trapId);
      return trap && (trap.rig?.note ?? "");
    }
    case "clock.update":
      return room.clock && (target.clock === undefined || target.clock === room.clock.id) ? room.clock.calendar : undefined;
  }
}

/** Who may read a page, and which of its secrets are shown to them. */
export type Readers = { access: JournalAccess; revealed: readonly string[] };

export function readersOf(page: Pick<JournalPage, "access" | "blocks">): Readers {
  return { access: page.access, revealed: page.blocks.flatMap((b) => (b.secret?.revealed ? [b.id] : [])) };
}

/** What a page's readers read on it, whoever they are: all but its hidden secrets. */
export function shownOf(page: Pick<JournalPage, "title" | "folder" | "blocks">): unknown {
  return { title: page.title, folder: page.folder ?? null, blocks: page.blocks.filter((b) => b.secret?.revealed !== false).map((b) => ({ id: b.id, text: b.text })) };
}

/** What a Reveal says it was pressed on: the secret's text, and who would read it. */
export function revealExpect(page: JournalPage, blockId: string): NonNullable<OpOf<"journal.reveal">["expect"]> {
  return { text: editHash(page.blocks.find((b) => b.id === blockId)?.text), access: editHash(page.access) };
}

/** Whether the secret still says what a Reveal was pressed on, to the same readers. A page that is gone is the reducer's to say. */
export function revealFits(room: Pick<EditRoom, "journal">, op: OpOf<"journal.reveal">): boolean {
  const page = ownEntry(room.journal, op.pageId);
  if (!page || !op.expect) return true;
  const now = revealExpect(page, op.blockId);
  return (["text", "access"] as const).every((part) => op.expect![part] === undefined || op.expect![part] === now[part]);
}

/** A page's blocks as an op sends them. Whether a secret is revealed is left out, since a save keeps it as it is: readersOf has it. */
function blocksAsSent(blocks: readonly JournalBlock[]): unknown {
  return blocks.map((b) => ({ id: b.id, text: b.text, ...(b.secret ? { secret: true } : {}) }));
}

function actorOf(room: EditRoom, token: Token): Actor | undefined {
  return "inline" in token.actor ? token.actor.inline : ownEntry(room.characters, token.actor.ref)?.actor;
}

function actorNote(actor: Actor | undefined, part: EditPart): string | undefined {
  return actor && ((part === "actor.dmNotes" ? actor.dmNotes : actor.notes) ?? "");
}

function line(block: StatBlock | undefined, part: EditPart): unknown {
  return block && (block[part as keyof StatBlock] ?? null);
}

/** A part's value as editValue reads it once an op that sent `sent` is stored: a cleared text is an empty one. */
export function asStored(part: EditPart, sent: unknown): unknown {
  return sent ?? (TEXT_PARTS.has(part) ? "" : null);
}

/** A part's hash as `expect` holds it. */
export function editHash(value: unknown): string {
  return hash128(stableStringify(value ?? null)).slice(0, 12);
}

/** The `expect` of the parts named, as the room given holds them. */
export function editExpect<P extends EditPart>(room: EditRoom, target: EditTarget, parts: Iterable<P>): { [K in P]?: string } {
  const out: { [K in P]?: string } = {};
  for (const part of parts) out[part] = editHash(editValue(room, target, part));
  return out;
}

export function savesEdit(op: Op): op is OpOf<EditOpName> {
  return Object.hasOwn(EDIT_PARTS, op.t);
}

/**
 * Whether every part the op says it was made from still holds that.
 * A part that already holds what the op sends is no loss, whoever wrote it.
 * A thing that is gone is the reducer's to say.
 */
export function editFits(room: EditRoom, op: OpOf<EditOpName>): boolean {
  const expect = op.expect as Partial<Record<EditPart, string>> | undefined;
  if (expect === undefined) return true;
  return (EDIT_PARTS[op.t] as readonly EditPart[]).every((part) => {
    const hash = expect[part];
    if (hash === undefined) return true;
    const held = editValue(room, op, part);
    return held === undefined || editHash(held) === hash || editHash(asStored(part, sentPart(op, part))) === editHash(held);
  });
}
