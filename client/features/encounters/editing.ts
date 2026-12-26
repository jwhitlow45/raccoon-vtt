import type { SavedEncounter, SavedEncounterMonster } from "#shared/model.ts";
import { stableStringify } from "#shared/project.ts";
import type { PendingOp } from "../../state/types.ts";
import { draftOf, emptyDraft, encounterPatch, type Draft } from "./draft.ts";

/*
 * An encounter open in the editor while the room's copy of it can change:
 * another DM saves it, this DM saves it on a second device, or an Undo
 * takes a save back. The server replaces each field of a save whole, and
 * refuses one whose monsters or party were changed from an older copy
 * (shared/edits.ts), so a change that crosses it on its way stands and is
 * shown here first. The editor keeps the copy its draft was taken from
 * (`base`) and compares with that.
 *
 * - A field nobody changed here follows the room's copy.
 * - A changed field keeps this DM's value, and only changed fields are sent.
 * - Where both sides changed a field, saving replaces the room's, and the
 *   words name every monster it takes out before and after.
 *
 * `base` moves only with the server's confirmed copy, so a refused save
 * leaves the draft as unsaved changes.
 */

type Field = keyof Draft;
const FIELDS: readonly Field[] = ["name", "monsters", "party"];

/** Some of one monster, whether in its lair or out. */
type Some = { monster: SavedEncounterMonster; n: number };

export type Editing = {
  draft: Draft;
  /** The room's confirmed copy, which each unchanged field of the draft equals. Null for an encounter the room has never confirmed. */
  base: Draft | null;
  /** The room deleted the copy the draft was taken from. */
  gone: boolean;
  /** What this device sent and has no answer for, oldest first. */
  sent: readonly Partial<Draft>[];
  /** Fields changed both here and elsewhere, which a save would replace. */
  clashes: readonly Field[];
  /** Fields nobody changed here that took a value saved elsewhere while the draft held other changes. */
  joined: readonly Field[];
  /**
   * The most of each monster in the lists that went since the last press on
   * Save: one this editor showed and a change elsewhere replaced, or one
   * saved elsewhere that this DM's own save replaced.
   */
  was: readonly SavedEncounterMonster[];
};

function same(a: unknown, b: unknown): boolean {
  return stableStringify(a ?? null) === stableStringify(b ?? null);
}

function monsterKey(m: SavedEncounterMonster): string {
  return "srdId" in m ? `srd:${m.srdId}` : `room:${m.monsterId}`;
}

function tally(monsters: readonly SavedEncounterMonster[]): Map<string, Some> {
  const out = new Map<string, Some>();
  for (const m of monsters) out.set(monsterKey(m), { monster: m, n: (out.get(monsterKey(m))?.n ?? 0) + m.count });
  return out;
}

/** What `from` holds that `to` does not, by monster. */
function missing(from: readonly SavedEncounterMonster[], to: readonly SavedEncounterMonster[]): Some[] {
  const left = tally(to);
  return [...tally(from)].map(([key, some]) => ({ ...some, n: some.n - (left.get(key)?.n ?? 0) })).filter((some) => some.n > 0);
}

/** The larger count of each monster in two lists. */
function mostOf(a: readonly SavedEncounterMonster[], b: readonly SavedEncounterMonster[]): SavedEncounterMonster[] {
  const most = tally(a);
  for (const [key, some] of tally(b)) if (some.n > (most.get(key)?.n ?? 0)) most.set(key, some);
  return [...most.values()].map(({ monster, n }) => ({ ...monster, count: n }));
}

/** The saves of one encounter this device still waits on, as the fields each sent. */
export function sentSaves(pending: readonly Pick<PendingOp, "op" | "over">[] | undefined, id: string | null): Partial<Draft>[] {
  const out: Partial<Draft>[] = [];
  for (const op of (pending ?? []).flatMap((p) => (p.over ? [p.op, p.over] : [p.op]))) {
    if (op.t === "savedEncounter.create" && op.encounter.id === id) out.push(draftOf({ ...op.encounter, rev: 0 }));
    if (op.t === "savedEncounter.update" && op.encounterId === id) out.push(op.patch);
  }
  return out;
}

/** The encounter once every save still out lands. Null for one the room does not have and is not about to. */
export function savedAs(e: Pick<Editing, "base" | "gone" | "sent">): Draft | null {
  if (e.gone) return null;
  return e.sent.reduce<Draft | null>((at, patch) => ({ ...(at ?? emptyDraft()), ...patch }), e.base);
}

export function openEncounter(copy: SavedEncounter | undefined, sent: readonly Partial<Draft>[]): Editing {
  const base = copy ? draftOf(copy) : null;
  return { draft: savedAs({ base, gone: false, sent }) ?? emptyDraft(), base, gone: false, sent, clashes: [], joined: [], was: [] };
}

/** Whether Save has anything to send. */
export function hasChanges(e: Editing): boolean {
  const at = savedAs(e);
  if (at) return encounterPatch(at, e.draft) !== null;
  return e.draft.monsters.length > 0 || e.draft.name.trim() !== "" || e.draft.party !== null;
}

export function saveLabel(e: Editing): "Save" | "Saved" {
  return savedAs(e) !== null && !hasChanges(e) ? "Saved" : "Save";
}

function changedHere(e: Editing, base: Draft, field: Field): boolean {
  const patch = encounterPatch(base, e.draft);
  return patch !== null && field in patch;
}

/**
 * Drops what is no longer so: a clash where the draft equals the room's
 * copy again, and what joined a draft with no changes left. One sentence
 * promises to keep all that joined, so a change here to any of it ends the
 * promise.
 */
function settled(e: Editing): Editing {
  const { base } = e;
  if (base === null) return e;
  const clashes = e.clashes.filter((field) => changedHere(e, base, field));
  const unsaved = e.sent.length > 0 || encounterPatch(base, e.draft) !== null;
  const kept = unsaved && !e.joined.some((field) => changedHere(e, base, field));
  return { ...e, clashes, joined: kept ? e.joined : [] };
}

export function editDraft(e: Editing, draft: Draft): Editing {
  return settled({ ...e, draft });
}

/** A press on Save sends the draft, so what the words said of the time before it has been read. */
export function savePressed(e: Editing): Editing {
  return { ...e, was: [] };
}

/** The editing after the room's confirmed copy or this device's unanswered saves moved, and the same object when neither did. */
export function followRoom(e: Editing, copy: SavedEncounter | undefined, sent: readonly Partial<Draft>[]): Editing {
  const answered = !same(e.sent, sent);
  if (!copy) {
    const gone = e.base !== null;
    return gone === e.gone && !answered ? e : settled({ ...e, gone, sent });
  }
  const room = draftOf(copy);
  // A create carries every field, and its encounter is in the room, so it landed.
  const base = e.base ?? { ...room, ...e.sent[0] };
  const moved = FIELDS.filter((field) => !same(room[field], base[field]));
  if (moved.length === 0 && e.base !== null && !e.gone && !answered) return e;

  const next = { ...e, base: room, gone: false, sent };
  for (const field of moved) {
    const clashed = e.clashes.includes(field);
    const landed = e.sent.some((patch) => field in patch && same(patch[field], room[field]));
    const mine = e.sent.some((patch) => field in patch) || changedHere(e, base, field);
    if (field === "monsters" && (landed ? clashed : !mine)) next.was = mostOf(e.was, base.monsters);
    if (landed) next.clashes = next.clashes.filter((f) => f !== field);
    else if (!mine) {
      next.draft = { ...next.draft, [field]: room[field] };
      next.joined = [...next.joined, field];
    } else if (!clashed) next.clashes = [...next.clashes, field];
  }
  return settled(next);
}

function listed(some: readonly Some[], nameOf: (m: SavedEncounterMonster) => string): string {
  return some.map(({ monster, n }) => `${nameOf(monster)} ×${n}`).join(", ");
}

/**
 * What the editor says of changes made elsewhere, or null for nothing to
 * say. The words never say where, since this DM's own Undo setup makes one
 * too, from the Menu open beside the editor. An unchanged draft that only
 * gained monsters says nothing: its list shows them.
 */
export function elsewhereWords(e: Editing, nameOf: (m: SavedEncounterMonster) => string): string | null {
  const parts: string[] = [];
  const { base, clashes, draft } = e;
  if (base === null || e.gone) return null;
  const dropped = missing(e.was, base.monsters);
  if (dropped.length > 0) parts.push(`No longer in it: ${listed(dropped, nameOf)}.`);
  if (clashes.includes("name")) parts.push(`Its saved name is "${base.name}".`);
  if (clashes.includes("monsters")) {
    const short = missing(base.monsters, draft.monsters);
    parts.push(short.length > 0 ? `Saved but not in your list: ${listed(short, nameOf)}.` : "Its saved monsters are different.");
  }
  if (clashes.includes("party")) parts.push("Its saved party is different.");
  if (clashes.length > 0) parts.push("Saving replaces that with yours.");
  else if (e.joined.length > 0 && hasChanges(e)) parts.push("Saving keeps those changes and adds yours.");
  return parts.length > 0 ? ["This encounter has changed.", ...parts].join(" ") : null;
}
