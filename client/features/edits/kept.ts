import { createStore, type StoreApi } from "zustand/vanilla";
import { editHash, type EditRoom, type EditTarget } from "#shared/edits.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import type { Op } from "#shared/protocol.ts";
import { CHARACTER_CHANGED, EDIT_CHANGED } from "#shared/limits.ts";
import { ownEntry } from "#shared/records.ts";
import { wellFormedDeep } from "#shared/storable.ts";
import { scopeSlot } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { OpAnswer, OpRefusal, RoomActions, RoomView, UnknownCause } from "../../state/types.ts";
import { MOST_KEPT } from "./device.ts";
import type { Prefer } from "./join.ts";
import { exposed, pageSeen, type PageSeen } from "./readers.ts";
import { joinPart, knownPart, partHash, partNow, partsFit, samePart, saveOp, type SavedPart } from "./parts.ts";

/**
 * What a person wrote and saved, kept on this device from the moment it is
 * sent until the room is known to hold it, for every editor alike. So a save
 * the room refuses, one made with no connection and one whose answer never
 * came are all still there, with the panel closed and after a reload.
 *
 * A save says what it was made from (shared/edits.ts). Where someone else
 * saved the same thing first, the two changes are joined and sent again by
 * themselves where they touch different paragraphs, entries or lines
 * (parts.ts). Where they touch the same one, or the room refused the save
 * for any other reason, the text waits as `unsaved` for its writer, in the
 * field it was typed in and in the dialog Unsaved writing.
 */
export type KeptEdit = {
  readonly id: string;
  /** When it was last saved, in ms since 1970. */
  readonly at: number;
  /** What it is, for its writer: "Card notes of Bree". */
  readonly name: string;
  readonly target: EditTarget;
  readonly parts: KeptParts;
  /** A journal page as its writer saw it (readers.ts), and nothing for anything else. */
  readonly seen?: PageSeen;
  /** `sending` until its answer comes. */
  readonly state: "sending" | "unsaved";
  /** Why the room did not take it, in the room's words, unless a change made meanwhile is the reason. */
  readonly why?: string;
};
/** `base` is what the part held where the edit began, and `mine` what it became here. Once sent, `base` is what the room held then and `mine` what was sent, with whatever was joined to it, so that the two always differ by what this person changed and nothing else. */
export type KeptParts = Readonly<Partial<Record<SavedPart, { readonly base: unknown; readonly mine: unknown }>>>;

/** How a save ended. `joined`: someone else's change is in it too. */
export type SaveEnd = { kind: "saved"; joined: boolean } | { kind: "unsaved"; edit: KeptEdit; refusal?: OpRefusal };

/** Sees to the end itself where it answers true: nothing is said, and an unsaved edit is no longer kept here. "here" says of an unsaved one that its versions stand where it was typed, which tells of it only while they are out of sight (NoteField.tsx). */
export type OnSaveEnd = (end: SaveEnd) => boolean | "here" | void;

export type EditHost = {
  /** `confirmed` is the room as the server last said it, without this page's unanswered ops. */
  room: { getState(): Pick<RoomView, "view" | "toasts"> & { confirmed: EditRoom | null } };
  actions: Pick<RoomActions, "dispatch" | "newId">;
  ui: Pick<RoomUi, "notify" | "dismissToast">;
};

type Values = Partial<Record<SavedPart, unknown>>;
/**
 * What this page alone knows of an edit on its way: the values each
 * unanswered op of it sent, oldest first, none once its answer is lost and
 * only the next snapshot can say whether the room took it.
 */
type Flight = { sends: Values[]; tries: number; joined: boolean; onEnd: OnSaveEnd | undefined; shows: (() => boolean) | undefined };

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

export type KeptEdits = {
  readonly store: StoreApi<{ edits: readonly KeptEdit[]; /** Whether the device keeps them past a reload. */ durable: boolean; open: boolean }>;
  readonly flights: Map<string, Flight>;
  /** The unsaved edits their writer has not been told of yet, by id. */
  readonly untold: Set<string>;
  /** Where the device keeps them, null until the member is known and on a preview, which saves nothing. */
  place: { key: string; storage: Storage } | null;
  timer: ReturnType<typeof setTimeout> | undefined;
};

export function createKeptEdits(): KeptEdits {
  return { store: createStore(() => ({ edits: [], durable: true, open: false })), flights: new Map(), untold: new Set(), place: null, timer: undefined };
}

export const keptEditsSlot = scopeSlot<KeptEdits>(createKeptEdits, (kept) => clearTimeout(kept.timer));

/** A room that keeps changing under one save is asked about after this many. */
const MOST_TRIES = 5;
/** A page that finds a save on its way that is not its own gives the other window this long to hear the answer. */
const OTHERS_ANSWER_MS = 8_000;

export const TOO_LONG_TOGETHER = "Together with what was changed meanwhile it is too long. Once the room's version is shorter it can be saved.";
export const NOT_SENT = "That could not be sent. Check it and try again.";

function parsed(raw: string | null): KeptEdit[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(list)) return [];
    return list.filter((e: Partial<KeptEdit> | null): e is KeptEdit => {
      const t = e?.target?.t;
      return !!e && typeof e.id === "string" && typeof e.name === "string" && typeof e.at === "number" && typeof t === "string" && typeof e.parts === "object" && e.parts !== null && Object.keys(e.parts).every((part) => knownPart(t, part));
    });
  } catch {
    return [];
  }
}

/** Changes the list as the device holds it now, since another window of this member may have written it too. */
function change(kept: KeptEdits, next: (edits: readonly KeptEdit[]) => readonly KeptEdit[]): void {
  const { place, store } = kept;
  const now = store.getState();
  let edits = next(now.edits);
  let durable = false;
  if (place) {
    try {
      const held = parsed(place.storage.getItem(place.key));
      // What only this page holds goes with it, once the device takes it again.
      edits = next(now.durable ? held : [...held.filter((e) => !now.edits.some((own) => own.id === e.id)), ...now.edits]);
      if (edits.length === 0) place.storage.removeItem(place.key);
      else {
        const text = JSON.stringify(edits);
        if (text.length > MOST_KEPT) throw new Error("more than this device keeps");
        place.storage.setItem(place.key, text);
      }
      durable = true;
    } catch {
      // Storage is blocked or full: the page holds them all the same, and holds its own reload for them (Unsaved.tsx).
      edits = next(now.edits);
    }
  }
  store.setState({ edits, durable: durable || edits.length === 0 });
}

function put(kept: KeptEdits, edit: KeptEdit): void {
  change(kept, (edits) => (edits.some((e) => e.id === edit.id) ? edits.map((e) => (e.id === edit.id ? edit : e)) : [...edits, edit]));
}

export function forget(kept: KeptEdits, id: string): void {
  kept.flights.delete(id);
  change(kept, (edits) => edits.filter((e) => e.id !== id));
}

const find = (kept: KeptEdits, id: string) => kept.store.getState().edits.find((e) => e.id === id);
const partsOf = (parts: KeptParts) => Object.entries(parts) as [SavedPart, { base: unknown; mine: unknown }][];

/**
 * What is left to send of an edit for a room that may hold something else
 * by now: nothing once the room holds it, and null where only its writer
 * can say, since both changed the same thing or the thing is gone.
 */
export function leftOf(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">, nowOf: (part: SavedPart) => unknown = (part) => partNow(room, edit.target, part)): Values | null {
  const values: Values = {};
  for (const [part, { base, mine }] of partsOf(edit.parts)) {
    const now = nowOf(part);
    const joined = now === undefined ? null : joinPart(part, base, now, mine);
    if (joined === null) return null;
    if (!samePart(joined.value, now)) values[part] = joined.value;
  }
  return values;
}

const nothing = (values: Values | null): boolean => values !== null && Object.keys(values).length === 0;

/**
 * Saves an edit: `parts` holds what each part was when it began and what it
 * is now. What someone else changed in the room since is joined first.
 * Where `shows` answers true, the editor itself shows a change that crossed
 * the save on its way, and the save ends there instead of being joined.
 */
export function saveEdit(kept: KeptEdits, host: EditHost, written: Pick<KeptEdit, "name" | "target" | "parts" | "seen">, onEnd?: OnSaveEnd, shows?: () => boolean): void {
  // As the store sends it and the room holds it, or the two would never compare equal.
  const edit = wellFormedDeep(written);
  const room = host.room.getState().view;
  // An earlier save of the same thing that still waits: this one follows it, and one answer settles both.
  const before = kept.store.getState().edits.find((e) => kept.flights.has(e.id) && samePart(e.target, edit.target));
  // The view may not show an unanswered save, and what the room will hold then is what that save sent.
  const sent: Values = Object.assign({}, ...(before ? kept.flights.get(before.id)!.sends : []));
  const nowOf = (part: SavedPart) => (part in sent ? sent[part] : room ? partNow(room, edit.target, part) : undefined);
  const values = room ? leftOf(room, edit, nowOf) : null;
  const fresh: KeptEdit = { ...edit, id: before?.id ?? host.actions.newId(), at: Date.now(), state: "sending" };
  // An earlier save still on its way goes on by itself, and this one is for its writer to choose about.
  if (values === null) return ask(kept, host, before ? { ...fresh, id: host.actions.newId() } : fresh, undefined, onEnd);
  if (nothing(values)) return void onEnd?.({ kind: "saved", joined: false });
  if (exposed(room!, edit) !== null) return ask(kept, host, before ? { ...fresh, id: host.actions.newId() } : fresh, undefined, onEnd);
  const flight = kept.flights.get(fresh.id) ?? { sends: [], tries: 0, joined: false, onEnd, shows };
  flight.onEnd = onEnd;
  flight.joined ||= partsOf(edit.parts).some(([part, { base }]) => !samePart(base, nowOf(part)));
  kept.flights.set(fresh.id, flight);
  const typed: KeptParts = { ...before?.parts, ...edit.parts };
  send(kept, host, { ...fresh, parts: { ...before?.parts, ...asSent(values, (part) => (before?.parts[part] ? before.parts[part].base : nowOf(part))) } }, typed, values, nowOf);
}

const asSent = (values: Values, base: (part: SavedPart) => unknown): KeptParts => Object.fromEntries(Object.entries(values).map(([part, mine]) => [part, { base: base(part as SavedPart), mine }]));

/** `typed` is what stays with its writer where the op can't even go out. */
function send(kept: KeptEdits, host: EditHost, edit: KeptEdit, typed: KeptParts, values: Values, nowOf: (part: SavedPart) => unknown): void {
  const view = host.room.getState().view!;
  const flight = kept.flights.get(edit.id)!;
  flight.sends.push(values);
  const page = edit.target.t === "journal.update" ? ownEntry(view.journal, edit.target.pageId) : undefined;
  const seen = page && pageSeen(page, nowOf);
  put(kept, seen ? { ...edit, seen } : edit);
  // A page shared with more people names its text too, which someone may have added to for fewer.
  const expect: Partial<Record<SavedPart | "readers", string>> = seen ? { readers: editHash(seen.readers), ...("access" in values ? { blocks: seen.blocks } : {}) } : {};
  for (const part of Object.keys(values) as SavedPart[]) {
    const hash = partHash(view, edit.target, part, nowOf(part));
    if (hash !== undefined) expect[part] = hash;
  }
  const n = host.actions.dispatch(saveOp(view, edit.target, values, expect), { quiet: true, onAnswer: (answer, refusal, unknown) => answered(kept, host, edit.id, values, answer, refusal, unknown) });
  if (n !== null) return;
  flight.sends = flight.sends.filter((s) => s !== values);
  if (flight.sends.length === 0) ask(kept, host, { ...edit, parts: typed }, flight.joined ? TOO_LONG_TOGETHER : NOT_SENT, flight.onEnd);
}

function answered(kept: KeptEdits, host: EditHost, id: string, sent: Values, answer: OpAnswer, refusal: OpRefusal | undefined, unknown: UnknownCause | undefined): void {
  const flight = kept.flights.get(id);
  const edit = find(kept, id);
  if (!flight || !edit) return;
  flight.sends = flight.sends.filter((s) => s !== sent);
  if (flight.sends.length > 0) {
    // A later save of it is out, made over this one, and its answer settles both.
    if (answer === "taken") put(kept, { ...edit, parts: { ...edit.parts, ...Object.fromEntries(Object.entries(sent).map(([part, value]) => [part, { base: value, mine: edit.parts[part as SavedPart]!.mine }])) } });
    return;
  }
  if (answer === "taken") return end(kept, host, edit, flight.onEnd);
  const stale = answer === "refused" && (refusal?.message === EDIT_CHANGED || refusal?.message === CHARACTER_CHANGED);
  if (stale && flight.shows?.()) return ask(kept, host, edit, undefined, flight.onEnd);
  if (answer === "refused" && !stale) return ask(kept, host, edit, refusal?.text ?? NOT_SENT, flight.onEnd, refusal);
  // Dropped for its age ahead of a snapshot, which alone says whether the room took it (openKept).
  if (unknown === "expired") return;
  const room = host.room.getState().confirmed;
  if (!room) return ask(kept, host, edit, undefined, flight.onEnd);
  const values = leftOf(room, edit);
  if (nothing(values)) return end(kept, host, edit, flight.onEnd);
  if (values !== null && exposed(room, edit) !== null) return ask(kept, host, edit, undefined, flight.onEnd);
  // Only a refusal says that nothing of it is in the room. After an answer that was lost, an Undo may have taken it back since.
  if (values === null || !stale || (flight.tries += 1) > MOST_TRIES) return ask(kept, host, edit, undefined, flight.onEnd);
  flight.joined = flight.joined || partsOf(edit.parts).some(([part, { base }]) => !samePart(base, partNow(room, edit.target, part)));
  const nowOf = (part: SavedPart) => partNow(room, edit.target, part);
  send(kept, host, { ...edit, parts: asSent(values, nowOf) }, edit.parts, values, nowOf);
}

/** The room holds it. */
function end(kept: KeptEdits, host: EditHost, edit: KeptEdit, onEnd: OnSaveEnd | undefined): void {
  const joined = kept.flights.get(edit.id)?.joined === true;
  forget(kept, edit.id);
  if (onEnd?.({ kind: "saved", joined }) || !joined) return;
  host.ui.notify(joinedText(edit.name));
}

/** Leaves it for its writer, who is told. */
function ask(kept: KeptEdits, host: EditHost, edit: KeptEdit, why: string | undefined, onEnd: OnSaveEnd | undefined, refusal?: OpRefusal): void {
  const { why: _was, ...rest } = edit;
  const unsaved: KeptEdit = { ...rest, state: "unsaved", ...(why === undefined ? {} : { why }) };
  kept.flights.delete(edit.id);
  // A preview sends nothing and says so itself, but what waits for the answer hears of it there too.
  const seen = onEnd?.({ kind: "unsaved", edit: unsaved, ...(refusal ? { refusal } : {}) });
  if (seen === true || !kept.place) return forget(kept, edit.id);
  if (seen === "here") kept.untold.add(edit.id);
  put(kept, unsaved);
  if (seen !== "here") tell(kept, host, [unsaved]);
}

export const joinedText = (name: string): string => `${name} had changed meanwhile. Both changes are saved.`;
export const unsavedText = (edits: readonly KeptEdit[]): string => (edits.length === 1 ? `Not saved: ${edits[0]!.name}. Your version is still here.` : `${edits.length} things you wrote are not saved. They are still here.`);

function tell(kept: KeptEdits, host: EditHost, edits: readonly KeptEdit[]): void {
  host.ui.notify(unsavedText(edits), "error", undefined, { label: "Show", name: "Show your unsaved writing", mark: MARK, run: () => kept.store.setState({ open: true }) });
}

const MARK = "unsaved-writing";

/** Whether an edit's versions, where it was typed, are on the screen now. While they are not its writer is told of it once, and once they are the words go, which would cover the choice on a phone. */
export function inSight(kept: KeptEdits, host: EditHost, edit: KeptEdit, seen: boolean): void {
  const untold = kept.untold.delete(edit.id);
  if (seen) hush(host, edit);
  else if (untold && find(kept, edit.id)) tell(kept, host, [edit]);
}

/** Takes back the words that tell of this edit, and of all with `all`. */
function hush(host: EditHost, edit: KeptEdit, all = false): void {
  for (const toast of host.room.getState().toasts) if (toast.action?.mark === MARK && (all || toast.text === unsavedText([edit]))) host.ui.dismissToast(toast.id);
}

/**
 * The seat it was all written from is gone: the device keeps nothing of it
 * any more, and this page alone still has it, to be copied (Unsaved.tsx
 * LastWords).
 */
export function endKept(kept: KeptEdits, host: Pick<EditHost, "room">): void {
  try {
    if (kept.place) kept.place.storage.removeItem(kept.place.key);
  } catch {
    // Storage that is blocked keeps nothing.
  }
  kept.place = null;
  kept.flights.clear();
  clearTimeout(kept.timer);
  const room = host.room.getState().confirmed;
  const left = kept.store.getState().edits.filter((edit) => !room || !nothing(leftOf(room, edit)));
  kept.store.setState({ edits: left.map((edit) => ({ ...edit, state: "unsaved" })), durable: true, open: false });
}

/** How many unanswered ops of this page the device keeps, so that leaving the room loses nothing of them. */
export const onDevice = (kept: KeptEdits): number => (kept.store.getState().durable ? [...kept.flights.values()].reduce((n, flight) => n + flight.sends.length, 0) : 0);

/** Whether the person may still save it, as this page knows the room. One made a player, or whose character went to someone else, may only copy it. */
export function mayStillSave(room: EditRoom, you: Viewer | null, edit: Pick<KeptEdit, "target" | "parts">): boolean {
  if (!you) return false;
  const values: Values = Object.fromEntries(partsOf(edit.parts).map(([part, { mine }]) => [part, mine]));
  return canApply(saveOp(room, edit.target, values, {}) as Op, you, room as RoomState, { canUseAsset: () => true }).ok;
}

export const GONE = "What this belongs to is no longer in the room, so it cannot be saved.";

/** Whether the thing an edit changes has left the room. */
export function isGone(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">): boolean {
  return partsOf(edit.parts).some(([part]) => partNow(room, edit.target, part) === undefined);
}

/** Whether the room holds something else than the edit was made from, or nothing of it any more. */
export function movedOn(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">): boolean {
  return isGone(room, edit) || partsOf(edit.parts).some(([part, { base }]) => !samePart(partNow(room, edit.target, part), base));
}

/** Whether the room and the edit changed the same thing, so that only its writer can say what stands there. */
export function meets(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">): boolean {
  return partsOf(edit.parts).some(([part, { base, mine }]) => {
    const now = partNow(room, edit.target, part);
    return now !== undefined && joinPart(part, base, now, mine) === null;
  });
}

/** The unsaved edits, oldest first. */
export const unsavedOf = (edits: readonly KeptEdit[]): KeptEdit[] => edits.filter((e) => e.state === "unsaved");

/**
 * What its writer chose. Where both changed the same thing, their version
 * stands with `mine`, the room's with `theirs`, and one after the other with
 * `both`. All else either of them changed is kept, whichever it is. `discard`
 * alone lets their version go whole.
 */
export type Choice = Prefer | "discard";

/** The room's value of a part and the one a choice makes of it, or null where the thing is gone, or the two cannot both stand or are too long together. */
export function chosen(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">, prefer: Prefer): Partial<Record<SavedPart, { base: unknown; mine: unknown }>> | null {
  const out: Partial<Record<SavedPart, { base: unknown; mine: unknown }>> = {};
  for (const [part, { base, mine }] of partsOf(edit.parts)) {
    const now = partNow(room, edit.target, part);
    const joined = now === undefined ? null : joinPart(part, base, now, mine, prefer);
    if (joined === null) return null;
    if (!samePart(joined.value, now)) out[part] = { base: now, mine: joined.value };
  }
  const values: Values = Object.fromEntries(partsOf(out).map(([part, { mine }]) => [part, mine]));
  return nothing(values) || partsFit(room, edit.target, values) ? out : null;
}

export function settleEdit(kept: KeptEdits, host: EditHost, edit: KeptEdit, choice: Choice, onEnd?: OnSaveEnd): void {
  const room = host.room.getState().view;
  const parts = choice === "discard" ? {} : room && chosen(room, edit, choice);
  if (!parts) return;
  forget(kept, edit.id);
  hush(host, edit, unsavedOf(kept.store.getState().edits).length === 0);
  // The words beside the choice say who would read it (Versions.tsx), so it is made for the page as it is.
  const page = edit.target.t === "journal.update" ? ownEntry(room!.journal, edit.target.pageId) : undefined;
  if (Object.keys(parts).length > 0) saveEdit(kept, host, { name: edit.name, target: edit.target, parts, ...(page ? { seen: pageSeen(page) } : {}) }, onEnd);
  else onEnd?.({ kind: "saved", joined: false });
}

/**
 * Takes over what this device kept from before the page was loaded, once
 * the room is there to compare it with, and tells of what is not in it.
 * Again with each snapshot, for what was too old to send.
 */
export function openKept(kept: KeptEdits, host: EditHost, place: KeptEdits["place"]): void {
  const opened = kept.place?.key !== place?.key;
  kept.place = place;
  if (!place) return;
  reread(kept);
  const room = host.room.getState().confirmed;
  if (!room) return;
  const now = Date.now();
  const found: KeptEdit[] = [];
  let wait = 0;
  for (const edit of kept.store.getState().edits) {
    const flight = kept.flights.get(edit.id);
    if (flight && flight.sends.length > 0) continue;
    if (nothing(leftOf(room, edit))) end(kept, host, edit, flight?.onEnd);
    else if (flight) ask(kept, host, edit, undefined, flight.onEnd);
    else if (edit.state === "sending" && now - edit.at < OTHERS_ANSWER_MS) wait = Math.max(wait, OTHERS_ANSWER_MS - (now - edit.at));
    else {
      const unsaved: KeptEdit = { ...edit, state: "unsaved" };
      if (edit.state === "sending") put(kept, unsaved);
      // Told once, not again with each new connection.
      if (opened || edit.state === "sending") found.push(unsaved);
    }
  }
  if (found.length > 0) tell(kept, host, found);
  clearTimeout(kept.timer);
  if (wait > 0) kept.timer = setTimeout(() => openKept(kept, host, place), wait);
}

/** Another window of this member kept or settled something. */
export function reread(kept: KeptEdits): void {
  change(kept, (edits) => edits);
}
