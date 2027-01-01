import { createStore, type StoreApi } from "zustand/vanilla";
import type { EditRoom, EditTarget } from "#shared/edits.ts";
import { uuidv7 } from "#shared/ids.ts";
import { CHARACTER_CHANGED, EDIT_CHANGED } from "#shared/limits.ts";
import type { JournalPage, RoomState, Viewer } from "#shared/model.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { canApply } from "#shared/permissions.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { wellFormedDeep } from "#shared/storable.ts";
import { renamed } from "../../state/ids.ts";
import { scopeSlot } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { OpAnswer, OpRefusal, RoomActions, RoomView, UnknownCause } from "../../state/types.ts";
import { dropEntries, entriesOf, FORMAT, MOST_KEPT, type DeviceStorage } from "./device.ts";
import type { Prefer } from "./join.ts";
import { expectOf, fits, joinPart, knownPart, makeOp, partIn, partNow, samePart, saveOp, type MakeOp, type SavedPart } from "./parts.ts";
import { exposed, pageLeft, pageSeen, wider, type Exposure, type PageSeen } from "./readers.ts";

/**
 * What a person wrote and saved, kept on this device from the moment it is
 * sent until the room is known to hold it, for every editor alike. So a save
 * the room refuses, one made with no connection and one whose answer never
 * came are all still there, with the panel closed and after a reload.
 *
 * Each `KeptEdit` is one line of typing on one thing by one window: a load
 * of a page. At most one op of a window is on its way for a thing. What is
 * typed meanwhile goes on top of it, and out as the answer is there. Where
 * someone else saved the same thing first, the two changes are joined and
 * sent again by themselves where that is certain (parts.ts), and else the
 * edit asks its writer: in the field it was typed in and in the dialog
 * Unsaved writing. So does one that the room refused for any other reason.
 *
 * Only the window that made an edit writes its entry on the device. Those of
 * a window that no longer answers are shown here too, and a person's press
 * alone moves one: what they choose is an edit of this window.
 */
export type KeptEdit = {
  readonly id: string;
  /** The window that made it. */
  readonly by: string;
  /** When it was last typed on or sent, in ms since 1970. */
  readonly at: number;
  /** What it is, for its writer: "Card notes of Bree". */
  readonly name: string;
  readonly target: EditTarget;
  readonly parts: KeptParts;
  /** What the op on its way sets, and null once none is and its writer is asked. */
  readonly sent: Values | null;
  /** A journal page as its writer left it with each save that is in this (readers.ts), and empty for anything else. */
  readonly seen: readonly PageSeen[];
  /** The op that makes the thing, for one that is new. `parts` holds all of it. */
  readonly make?: MakeOp;
  /** Why it waits for its writer, unless a change made meanwhile is the reason. */
  readonly why?: string;
};
/** `base` is what the room held where the edit began, and `mine` what it became here, so that the two always differ by what this person changed and nothing else. */
export type KeptParts = Readonly<Partial<Record<SavedPart, { readonly base: unknown; readonly mine: unknown }>>>;
type Values = Readonly<Partial<Record<SavedPart, unknown>>>;
/** A save as an editor makes it. */
export type Written = Pick<KeptEdit, "name" | "target" | "parts" | "make"> & { seen?: PageSeen };

/** How a save ended. `joined`: someone else's change is in it too. `elsewhere`: another window settled it, and nothing typed here is left of it. */
export type SaveEnd = { kind: "saved"; joined: boolean; edit: KeptEdit } | { kind: "unsaved"; edit: KeptEdit; refusal?: OpRefusal } | { kind: "elsewhere" };

export type SaveHow = {
  /** Hears once how the save ended. True where it shows that itself: no message says it then, unless the place it is shown in goes away (leave). */
  onEnd?(end: SaveEnd): boolean | void;
  /** The open editor's draft that is saved. It finds its edit again by this (draftsEdits), drawn afresh or not. */
  draft?: string;
  /** Whether the editor itself shows a change that crossed the save, which is asked about then instead of joined. */
  shows?(): boolean;
};

export type EditHost = {
  /** `confirmed` is the room as the server last said it, without this page's unanswered ops. */
  room: { getState(): Pick<RoomView, "view" | "toasts" | "renamedIds"> & { confirmed: EditRoom | null } };
  actions: Pick<RoomActions, "dispatch" | "takeBack" | "showOver">;
  ui: Pick<RoomUi, "notify" | "dismissToast">;
};

/** What this page alone knows of an edit it made. */
type Own = {
  edit: KeptEdit;
  /** The newest version the device took, null for none. */
  stored: Stored | null;
  /** Its op's number until the answer, null for none and for one too old to be sent. */
  n: number | null;
  tries: number;
  joined: boolean;
  /** `out`: all of it is in the op on its way. */
  saves: (SaveHow & { out: boolean })[];
  /** The drafts whose typing it holds, "" for any without one. */
  drafts: Set<string>;
  /** How many of `seen` came with what is on its way. */
  seenOut: number;
  /** The edits this one was made from and stands for, gone as the device has it. */
  instead: Settled[];
};

/**
 * A version of an edit on the device. Each has an entry of its own, and the
 * newest is the edit: a window writes the next before the last one goes, so
 * another that settles the last one takes away nothing it never saw.
 */
type Stored = { readonly edit: KeptEdit; readonly rev: number; /** The room took what it sent, and this is the rest (leftOf). */ readonly landed?: true };

/** An edit that was settled, up to the version that was seen by then. */
type Settled = { id: string; upTo: number };

/** Where the device keeps a member's edits, and how the member's windows on it reach each other. */
export type Place = { prefix: string; storage: DeviceStorage; post(message: WindowMessage): void };
export type WindowMessage = { t: "who" | "here"; by: string };

export type KeptEdits = {
  /** This window's own edits and those of closed ones, and which of them the device does not have as they are, or lacks what they need to be read there again as they are. */
  readonly store: StoreApi<{ edits: readonly KeptEdit[]; loose: ReadonlySet<string>; open: boolean }>;
  readonly me: string;
  readonly own: Map<string, Own>;
  /** The device's edits of other windows, and the windows that gave no answer. */
  others: readonly Stored[];
  readonly closed: Set<string>;
  /** The versions of closed windows whose writer has chosen, but whose op may still undo what they chose (mayLand). */
  readonly chosen: Map<string, number>;
  readonly awaited: Set<string>;
  readonly told: Set<string>;
  /** The edits that ask where they were typed, of which no message told. */
  readonly untold: Set<string>;
  /** Null until the member is known and on a preview, which saves nothing. */
  place: Place | null;
  timer: ReturnType<typeof setTimeout> | undefined;
};

export function createKeptEdits(): KeptEdits {
  return { store: createStore(() => ({ edits: [], loose: new Set<string>(), open: false })), me: uuidv7(), own: new Map(), others: [], closed: new Set(), chosen: new Map(), awaited: new Set(), told: new Set(), untold: new Set(), place: null, timer: undefined };
}

export const keptEditsSlot = scopeSlot<KeptEdits>(createKeptEdits, (kept) => clearTimeout(kept.timer));

/** A room that keeps changing under one save is asked about after this many. */
const MOST_TRIES = 5;
/** A window that says nothing for this long is closed. */
const ANSWER_MS = 2_000;

export const TOO_LONG_TOGETHER = "Together with what was changed meanwhile it is too long. Once the room's version is shorter it can be saved.";
export const NOT_SENT = "That could not be sent. Check it and try again.";
export const LOST = "The connection dropped before the room answered. The room does not hold this now.";
export const CLOSED = "The page was closed before the room answered. The room does not hold this now.";
export const EARLIER = "In another window you chose what becomes of an earlier version of this. This is what you typed after it.";

const partsOf = (parts: KeptParts) => Object.entries(parts) as [SavedPart, { base: unknown; mine: unknown }][];
const partsFrom = (list: readonly (readonly [SavedPart, { base: unknown; mine: unknown }])[]): KeptParts => Object.fromEntries(list);
const valuesOf = (parts: KeptParts): Values => Object.fromEntries(partsOf(parts).map(([part, { mine }]) => [part, mine]));
const isEmpty = (parts: object): boolean => Object.keys(parts).length === 0;

// ------------------------------------------------------------ the device

const nameOf = (place: Place, id: string, rev: number | "" = ""): string => `${place.prefix}${FORMAT}${id}.${rev}`;
/**
 * The mark beside a version of another window's edit that the room took what
 * it sent. What was typed on top is all that is left of it then, and a room
 * that changed again shows that no more. It goes with the versions.
 */
const landedOf = (place: Place, { edit, rev }: Stored): string => nameOf(place, `${edit.id}.landed`, rev);
const revOf = (name: string): number => Number(name.slice(name.lastIndexOf(".") + 1));

function parsed(text: string | null): KeptEdit | null {
  try {
    const e = JSON.parse(text ?? "null") as Partial<KeptEdit> | null;
    const t = e?.target?.t;
    const known = !!e && [e.id, e.by, e.name, t].every((v) => typeof v === "string") && typeof e.at === "number" && Array.isArray(e.seen) && typeof e.sent === "object" && typeof e.parts === "object" && e.parts !== null;
    return known && Object.keys(e.parts!).every((part) => knownPart(t!, part)) ? (e as KeptEdit) : null;
  } catch {
    return null;
  }
}

/** Kept as long as what it is of. Whether the device has it. */
function markLanded({ place }: KeptEdits, theirs: Stored): boolean {
  try {
    if (!place || place.storage.getItem(landedOf(place, theirs)) !== null) return true;
    const { id, at } = theirs.edit;
    place.storage.setItem(landedOf(place, theirs), JSON.stringify({ at }));
    // Settled by another window in that moment, nothing would take it away.
    if (place.storage.getItem(nameOf(place, id, theirs.rev)) === null) place.storage.removeItem(landedOf(place, theirs));
    return true;
  } catch {
    // Storage is blocked or full, and the next note goes there again.
    return false;
  }
}

/**
 * Has the device know what this page found out about what is kept there, and
 * drops what is not needed. With every write and look, so what a full device
 * did not take goes there once it can. Until then only this page has the
 * edits it gives as they are.
 */
function note(kept: KeptEdits, host: EditHost): ReadonlySet<string> {
  const unmarked = kept.others.filter((e) => e.landed && !isEmpty(e.edit.parts) && !markLanded(kept, e));
  return new Set([...unmarked, ...noteIds(kept, host.room.getState().renamedIds)].map((e) => e.edit.id));
}

function store(kept: KeptEdits, own: Own): void {
  const { place } = kept;
  const { edit, stored } = own;
  if (!place) return;
  try {
    const [versions, text] = [nameOf(place, edit.id), JSON.stringify(edit)];
    const rest = entriesOf(place.storage, place.prefix).reduce((n, key) => n + (key.startsWith(versions) ? 0 : (place.storage.getItem(key) ?? "").length), 0);
    if (rest + text.length > MOST_KEPT) return;
    const next = { edit, rev: (stored?.rev ?? 0) + 1 };
    place.storage.setItem(nameOf(place, edit.id, next.rev), text);
    // One that another window settled by now is not put back, and this page hears of that in `look`.
    if (settledElsewhere(kept, own)) return place.storage.removeItem(nameOf(place, edit.id, next.rev));
    own.stored = next;
    if (stored) place.storage.removeItem(nameOf(place, edit.id, stored.rev));
  } catch {
    // Storage is blocked or full: the page holds it all the same, and holds its own reload for it (Unsaved.tsx).
  }
}

/** Whether another window settled it, or the device forgot it, since it was stored. */
function settledElsewhere({ place }: KeptEdits, { stored }: Pick<Own, "stored">): boolean {
  try {
    return place !== null && stored !== null && place.storage.getItem(nameOf(place, stored.edit.id, stored.rev)) === null;
  } catch {
    return false;
  }
}

const settledNow = (kept: KeptEdits, id: string): Settled => ({ id, upTo: kept.others.find((e) => e.edit.id === id)?.rev ?? Infinity });

function remove(kept: KeptEdits, { id, upTo }: Settled): void {
  kept.own.delete(id);
  kept.others = kept.others.filter((e) => e.edit.id !== id);
  // A window that wakes may have typed on since. What it wrote then was not settled here.
  if (kept.place) dropVersions(kept.place.storage, nameOf(kept.place, id), upTo);
}

/** The oldest first, so that what another window meets of it at any moment is its newest version. */
function dropVersions(storage: DeviceStorage, versions: string, upTo: number): void {
  try {
    const gone = entriesOf(storage, versions).filter((name) => revOf(name) <= upTo);
    for (const name of gone.sort((a, b) => revOf(a) - revOf(b))) storage.removeItem(name);
  } catch {
    // Storage that is blocked keeps nothing.
  }
}

/** Stores what the device does not have yet, and shows it all as it is by now. The words that told of what asks no more go. */
function publish(kept: KeptEdits, host: EditHost): void {
  // One that an earlier one stands for is gone by its turn.
  for (const o of kept.own.values()) {
    if (o.stored?.edit !== o.edit) store(kept, o);
    if (o.stored?.edit === o.edit) for (const edit of o.instead.splice(0)) remove(kept, edit);
  }
  const unnoted = note(kept, host);
  const left = [...kept.own.values()];
  const replaced = new Set(left.flatMap((o) => o.instead.map((e) => e.id)));
  const room = host.room.getState().confirmed;
  const waits = ({ edit: e, rev }: Stored) => room !== null && mayLand(room, e) && (kept.chosen.get(e.id) === rev || holds(room, e));
  const theirs = kept.others.filter((e) => kept.closed.has(e.edit.by) && !waits(e)).map(({ edit: e }) => (e.sent ? { ...e, sent: null, why: CLOSED } : e));
  const edits = [...left.map((o) => o.edit), ...theirs].filter((e) => !replaced.has(e.id));
  const asked = unsavedOf(kept.store.getState().edits);
  const loose = [...left.filter((o) => o.stored?.edit !== o.edit).map((o) => o.edit.id), ...theirs.filter((e) => unnoted.has(e.id)).map((e) => e.id)];
  kept.store.setState({ edits, loose: new Set(loose) });
  for (const edit of asked) if (!edits.some((e) => e.id === edit.id && e.sent === null)) hush(kept, host, edit);
}

// ------------------------------------------------------------ against the room

const isThere = (room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">): boolean => partsOf(edit.parts).every(([part]) => partNow(room, edit.target, part) !== undefined);

/**
 * An edit as it joins a room that may hold something else by now: for each
 * part what the room holds and what it becomes, less those the room holds
 * already. Null where only its writer can say, since both changed the same
 * thing or the thing is gone. `prefer` is what its writer said.
 */
function joinedWith(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts" | "make">, prefer?: Prefer): KeptParts | null {
  const out: [SavedPart, { base: unknown; mine: unknown }][] = [];
  if (edit.make && !isThere(room, edit)) return edit.parts;
  for (const [part] of partsOf(edit.parts)) {
    const { now, joined } = partIn(room, edit, part, prefer);
    if (joined === null) return null;
    if (!samePart(joined.value, now)) out.push([part, { base: now, mine: joined.value }]);
  }
  return partsFrom(out);
}

/** Whether nothing of an edit is missing in the room. */
function holds(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts" | "make">): boolean {
  const left = joinedWith(room, edit);
  return left !== null && isEmpty(left);
}

/** Whether the room took what an edit sent. */
function arrived(room: EditRoom, edit: KeptEdit): boolean {
  const { parts, sent } = edit;
  return sent !== null && holds(room, { ...edit, parts: partsFrom(partsOf(parts).flatMap(([part, { base }]) => (part in sent ? [[part, { base, mine: sent[part] }]] : []))) });
}

/**
 * Whether what a closed window sent may reach the room yet: that window may
 * only sleep, and its op goes for so long. An op under what was typed since
 * would put back what its writer corrected, so the correction is kept until
 * it is there, also while the room looks as they want it.
 */
const mayLand = (room: EditRoom, edit: KeptEdit): boolean => edit.sent !== null && Date.now() - edit.at <= MAX_OP_AGE_MS && !arrived(room, edit);

const opOf = (room: EditRoom, edit: Pick<KeptEdit, "target" | "make">, parts: KeptParts): ClientOp =>
  edit.make ? makeOp(edit.make, valuesOf(parts)) : saveOp(room, edit.target, valuesOf(parts), expectOf(room, edit.target, parts, !!parts.access && wider(parts.access.base as never, parts.access.mine as never)));

/** What was typed on top of what an edit sent. A date is made from the calendar, which may be in what was sent. */
function onTop({ parts, sent }: KeptEdit): KeptParts {
  const top = partsOf(parts).filter(([part, { mine }]) => !(part in sent! && samePart(sent![part], mine)));
  const from = (part: SavedPart): SavedPart => (part === "at" ? "calendar" : part);
  return partsFrom(top.map(([part, { base, mine }]) => [part, { base: from(part) in sent! ? sent![from(part)] : base, mine }]));
}

/** An edit without what the room took of it, which made the thing if it was new. */
const restOf = ({ make: _made, ...edit }: KeptEdit, seenOut = 0): KeptEdit => ({ ...edit, parts: onTop(edit), sent: null, seen: edit.seen.slice(seenOut) });

/** Another window's edit once the room took what that window sent, which asks for the rest. */
const leftOf = ({ edit, rev }: Stored): Stored => ({ edit: { ...restOf(edit), why: CLOSED }, rev, landed: true });

/** The things an editor saves whole are one thing each. The texts and lists of a character, a token or a trap are typed and saved apart, so each is a thing of its own. */
const APART: ReadonlySet<string> = new Set(["character.update", "token.update", "trap.update"]);
const sameThing = (a: Pick<KeptEdit, "target" | "parts">, b: Pick<KeptEdit, "target" | "parts">): boolean => samePart(a.target, b.target) && (!APART.has(a.target.t) || samePart(Object.keys(a.parts), Object.keys(b.parts)));

// ------------------------------------------------------------ a save, from the press to the room

/**
 * Saves what an editor wrote: `parts` holds what each part was when it began
 * and what it is now. It joins what the page shows by now, and goes out, or
 * on top of what is on its way for the same thing. `instead` are the edits
 * it is the answer to.
 */
export function saveEdit(kept: KeptEdits, host: EditHost, written: Written, how: SaveHow = {}, instead: readonly string[] = []): void {
  // As the store sends it and the room holds it, or the two would never compare equal.
  const { seen: saw, ...edit } = wellFormedDeep(idsNow(idsBy(kept, host), written));
  const seen = pageLeft(saw ? [saw] : [], edit.parts);
  const room = host.room.getState().view;
  const mine = [...kept.own.values()];
  // An edit that asks in this very editor was there to be read as the person typed on.
  const typedOver = mine.filter((o) => how.draft !== undefined && o.edit.sent === null && samePart([...o.drafts], [how.draft]));
  const fresh: Own = {
    edit: { ...edit, id: uuidv7(), by: kept.me, at: Date.now(), sent: null, seen },
    stored: null,
    n: null,
    tries: 0,
    joined: false,
    saves: [{ ...how, out: true }],
    drafts: new Set([how.draft ?? ""]),
    seenOut: 0,
    instead: [...instead, ...typedOver.map((o) => o.edit.id)].map((id) => settledNow(kept, id)),
  };
  const out = mine.find((o) => o.edit.sent !== null && sameThing(o.edit, edit));
  if (!out) return go(kept, host, fresh, room);
  const joined = room && joinedWith(room, edit);
  if (!room || !joined || exposed(room, fresh.edit, joined).length > 0) return ask(kept, host, fresh);
  // The page may not show yet what is on its way, so this joins what that edit holds and not what the page shows.
  const over: [SavedPart, { base: unknown; mine: unknown }][] = [];
  for (const [part, { base, mine: typed }] of partsOf(joined)) {
    const was = out.edit.parts[part];
    // Of two dates the same person typed, the last one goes.
    const all = was && part !== "at" ? joinPart(part, base, was.mine, typed) : { value: typed };
    if (all === null) return ask(kept, host, fresh);
    over.push([part, { base: was ? was.base : base, mine: all.value }]);
  }
  const parts: KeptParts = { ...out.edit.parts, ...partsFrom(over) };
  const typed: KeptEdit = { ...out.edit, at: fresh.edit.at, name: edit.name, parts, seen: [...pageLeft(out.edit.seen, edit.parts), ...seen] };
  const top = onTop(typed);
  const moved = differs(room, edit);
  if (!isEmpty(top) && !fits(opOf(room, { target: edit.target }, top))) return ask(kept, host, fresh, moved ? TOO_LONG_TOGETHER : NOT_SENT);
  out.edit = typed;
  out.joined ||= moved;
  out.saves.push({ ...how, out: isEmpty(top) });
  for (const draft of fresh.drafts) out.drafts.add(draft);
  out.instead.push(...fresh.instead);
  publish(kept, host);
  showTop(host, out);
}

/** The page shows what is typed on top of the op on its way too. */
function showTop(host: EditHost, { edit, n }: Own): void {
  const room = host.room.getState().view;
  const top = onTop(edit);
  if (n !== null && room) host.actions.showOver?.(n, isEmpty(top) ? null : opOf(room, { target: edit.target }, top));
}

const differs = (room: EditRoom, edit: Pick<KeptEdit, "target" | "parts">): boolean => partsOf(edit.parts).some(([part, { base }]) => !samePart(base, partNow(room, edit.target, part)));

/** Sends what an edit still changes in this room, or asks its writer. */
function go(kept: KeptEdits, host: EditHost, own: Own, room: EditRoom | null): void {
  const { edit } = own;
  kept.own.set(edit.id, own);
  let parts = room && joinedWith(room, edit);
  // The page may show it by an op on its way that no edit answers for any more (settled). The room has it once it says so.
  const { confirmed } = host.room.getState();
  if (confirmed && parts && isEmpty(parts)) parts = joinedWith((room = confirmed), edit);
  if (!room || !parts || exposed(room, edit, parts).length > 0) return ask(kept, host, own);
  if (isEmpty(parts)) return saved(kept, host, own);
  own.joined ||= !edit.make && differs(room, edit);
  const op = opOf(room, edit, parts);
  if (!fits(op)) return ask(kept, host, own, own.joined ? TOO_LONG_TOGETHER : NOT_SENT);
  own.edit = { ...edit, at: Date.now(), parts, sent: valuesOf(parts) };
  own.saves = own.saves.map((save) => ({ ...save, out: true }));
  own.seenOut = edit.seen.length;
  // On the device before it goes.
  publish(kept, host);
  const n = host.actions.dispatch(op, {
    quiet: true,
    onAnswer: (answer, refusal, unknown) => answered(kept, host, own, answer, refusal, unknown),
    // A page that wakes hears of its connection before it hears what became of its edits meanwhile.
    stands: () => !settledElsewhere(kept, own),
  });
  if (n === null) {
    own.edit = edit;
    return ask(kept, host, own, NOT_SENT);
  }
  if (own.edit.sent) own.n = n;
}

function answered(kept: KeptEdits, host: EditHost, own: Own, answer: OpAnswer, refusal: OpRefusal | undefined, unknown: UnknownCause | undefined): void {
  if (kept.own.get(own.edit.id) !== own || own.edit.sent === null) return;
  own.n = null;
  const room = host.room.getState().confirmed;
  if (answer === "taken") return taken(kept, host, own, room);
  if (answer === "unknown") {
    // One dropped for its age waits for the snapshot, which alone says whether the room took it (openKept).
    if (unknown !== "expired") unheard(kept, host, own, room);
    return;
  }
  const stale = refusal?.message === EDIT_CHANGED || refusal?.message === CHARACTER_CHANGED;
  const again = stale && !own.saves.some((save) => save.shows?.()) && (own.tries += 1) <= MOST_TRIES;
  if (!again) return ask(kept, host, own, stale ? undefined : (refusal?.text ?? NOT_SENT), stale ? undefined : refusal);
  own.edit = { ...own.edit, sent: null };
  go(kept, host, own, room);
}

/** The room has what was sent. What was typed on top of it goes out now. */
function taken(kept: KeptEdits, host: EditHost, own: Own, room: EditRoom | null): void {
  const rest = restOf(own.edit, own.seenOut);
  if (isEmpty(rest.parts)) return saved(kept, host, own);
  const done = own.saves.filter((save) => save.out);
  own.saves = own.saves.filter((save) => !save.out);
  own.edit = rest;
  tellSaved(host, own, done);
  own.joined = false;
  own.tries = 0;
  go(kept, host, own, room);
}

/** The answer never came, and the room as it is now says whether it took what was sent. */
function unheard(kept: KeptEdits, host: EditHost, own: Own, room: EditRoom | null): void {
  if (room && arrived(room, own.edit)) taken(kept, host, own, room);
  else ask(kept, host, own, LOST);
}

function saved(kept: KeptEdits, host: EditHost, own: Own): void {
  for (const edit of [settledNow(kept, own.edit.id), ...own.instead.splice(0)]) remove(kept, edit);
  publish(kept, host);
  tellSaved(host, own, own.saves.splice(0));
}

function tellSaved(host: EditHost, own: Own, saves: readonly SaveHow[]): void {
  const said = saves.map((save) => save.onEnd?.({ kind: "saved", joined: own.joined, edit: own.edit }));
  if (own.joined && !said.includes(true)) host.ui.notify(joinedText(own.edit.name));
}

/** Leaves it for its writer, who is told. */
function ask(kept: KeptEdits, host: EditHost, own: Own, why?: string, refusal?: OpRefusal): void {
  const { why: _was, ...edit } = own.edit;
  own.edit = { ...edit, sent: null, ...(why === undefined ? {} : { why }) };
  own.tries = 0;
  // A preview sends nothing and says so itself, but what waits for the answer hears of it there too.
  if (kept.place) kept.own.set(edit.id, own);
  else kept.own.delete(edit.id);
  publish(kept, host);
  const said = own.saves.splice(0).map((save) => save.onEnd?.({ kind: "unsaved", edit: own.edit, ...(refusal ? { refusal } : {}) }));
  if (said.includes(true)) kept.untold.add(edit.id);
  else if (kept.place) tell(kept, host, [own.edit]);
}

/** Whether a write went through. A full device throws. */
function takes(write: () => void): boolean {
  try {
    write();
    return true;
  } catch {
    return false;
  }
}

const NO_IDS: ReadonlyMap<string, string> = new Map();
const idNotes = (place: Place): string => `${place.prefix}id.`;

/**
 * Notes on the device the new id of each thing that something kept there
 * names by its old one, and drops the notes that nothing needs any more. A
 * window writes its own edits alone, so those of the others go on naming the
 * old id, and a page loaded since knows of none it was given (idsBy). Gives
 * the others' edits that name one the device could not take.
 */
function noteIds({ place, others }: KeptEdits, given = NO_IDS): Stored[] {
  if (!place) return [];
  const { storage } = place;
  const notes = idNotes(place);
  const named = (old: string) => entriesOf(storage, place.prefix).some((name) => name !== notes + old && storage.getItem(name)?.includes(old));
  try {
    // Another page's note stays, or the two would answer each other for ever. The id it gives has one of its own where that changed too.
    const missing = [...given].filter(([old]) => storage.getItem(notes + old) === null && named(old));
    const full = missing.filter(([old, now]) => !takes(() => storage.setItem(notes + old, JSON.stringify({ at: Date.now(), now }))));
    // One may be there for another's sake alone, so each that goes may be the last to need the next.
    for (let idle; (idle = entriesOf(storage, notes).find((name) => !named(name.slice(notes.length)))); ) storage.removeItem(idle);
    // By the ids they have here, since what the device has may name one further back.
    return full.length === 0 ? [] : others.filter(({ edit }) => full.some(([, now]) => JSON.stringify(edit).includes(now)));
  } catch {
    // Storage that is blocked keeps nothing.
    return [...others];
  }
}

/** The id each new thing has by now, by those it had: as this page was given it (RoomView `renamedIds`) and as the device has it noted. */
function idsBy({ place }: KeptEdits, host: EditHost): ReadonlyMap<string, string> {
  const ids = new Map<string, string>();
  try {
    for (const name of place ? entriesOf(place.storage, idNotes(place)) : []) {
      const { now } = JSON.parse(place!.storage.getItem(name)!) as { now?: unknown };
      if (typeof now === "string") ids.set(name.slice(idNotes(place!).length), now);
    }
  } catch {
    // Storage that is blocked keeps nothing.
  }
  for (const [old, now] of host.room.getState().renamedIds ?? []) ids.set(old, now);
  // Two pages may each have given it one.
  const last = (id: string, left = ids.size): string => (ids.has(id) && left > 0 ? last(ids.get(id)!, left - 1) : id);
  return new Map([...ids.keys()].map((old) => [old, last(old)]));
}

/**
 * An edit under the ids things have by now: a new monster is named by its
 * own edit and by those of encounters. What the room held and what was sent
 * stay as they were, so a fresh id that the room does not have yet is a
 * change like any other.
 */
function idsNow<E extends { parts: KeptParts; sent?: Values | null }>(ids: ReadonlyMap<string, string>, edit: E): E {
  const now = renamed(edit, ids);
  if (now === edit) return edit;
  const parts = partsFrom(partsOf(now.parts).map(([part, { mine }]) => [part, { base: edit.parts[part]!.base, mine }]));
  const out = { ...now, parts, ...(edit.sent === undefined ? {} : { sent: edit.sent }) };
  // The same one where only those name an old id, or each look would write it again, and two windows would answer each other for ever.
  return samePart(out, edit) ? edit : out;
}
/** All that this page holds, under the ids things have by now. */
function renameAll(kept: KeptEdits, ids: ReadonlyMap<string, string>): void {
  for (const own of kept.own.values()) own.edit = idsNow(ids, own.edit);
  kept.others = kept.others.map((e) => ({ ...e, edit: idsNow(ids, e.edit) }));
}

/** With each change of the room: its new ids go onto the device before any op goes out under them, and what asks may be there by now. */
export function heardRoom(kept: KeptEdits, host: EditHost, now: Pick<RoomView, "confirmed" | "renamedIds">, was: Pick<RoomView, "confirmed" | "renamedIds">): void {
  if (now.renamedIds !== was.renamedIds) {
    renameAll(kept, idsBy(kept, host));
    publish(kept, host);
  }
  if (now.confirmed !== was.confirmed) judge(kept, host);
  if (now.renamedIds?.size && (now.renamedIds !== was.renamedIds || now.confirmed?.savedEncounters !== was.confirmed?.savedEncounters)) nameAnew(kept, host);
}

/** An encounter the room took ahead of its new monster's fresh id names one that is not there, and this page alone knows which it is. */
function nameAnew(kept: KeptEdits, host: EditHost): void {
  const { view, confirmed, renamedIds } = host.room.getState();
  if (!kept.place || !renamedIds) return;
  for (const { id, name, monsters } of Object.values(confirmed?.savedEncounters ?? {})) {
    const mine = renamed(monsters, renamedIds);
    const target = { t: "savedEncounter.update", encounterId: id } as const;
    // A save on its way may name it already.
    const shown = view?.savedEncounters[id];
    const asks = [...kept.own.values()].some((o) => o.edit.sent === null && samePart(o.edit.target, target));
    if (mine !== monsters && shown && !asks && !samePart(shown.monsters, mine)) saveEdit(kept, host, { name: `Encounter ${name}`, target, parts: { monsters: { base: monsters, mine } } });
  }
}

// ------------------------------------------------------------ what its writer hears

const joinedText = (name: string): string => `${name} had changed meanwhile. Both changes are saved.`;
export const unsavedText = (edits: readonly KeptEdit[]): string => (edits.length === 1 ? `Not saved: ${edits[0]!.name}. Your version is still here.` : `${edits.length} things you wrote are not saved. They are still here.`);

const MARK = "unsaved-writing";

function tell(kept: KeptEdits, host: EditHost, edits: readonly KeptEdit[]): void {
  host.ui.notify(unsavedText(edits), "error", undefined, { label: "Show", name: "Show your unsaved writing", mark: MARK, run: () => kept.store.setState({ open: true }) });
}

/** Takes back the words that tell of this edit, and of all once none is left. */
function hush(kept: KeptEdits, host: EditHost, edit: KeptEdit): void {
  const none = unsavedOf(kept.store.getState().edits).length === 0;
  for (const toast of host.room.getState().toasts) if (toast.action?.mark === MARK && (none || toast.text === unsavedText([edit]))) host.ui.dismissToast(toast.id);
}

/** Whether an edit's versions, where it was typed, are on the screen now. While they are not its writer is told of it once, and once they are the words go, which would cover the choice on a phone. */
export function inSight(kept: KeptEdits, host: EditHost, id: string, seen: boolean): void {
  const untold = kept.untold.delete(id);
  const edit = kept.store.getState().edits.find((e) => e.id === id);
  if (!edit) return;
  if (seen) hush(kept, host, edit);
  else if (untold) tell(kept, host, [edit]);
}

/** The edits that hold this draft of an open editor: one on its way, and one that asks. */
export function draftsEdits(kept: KeptEdits, draft: string): { out: KeptEdit | null; asks: KeptEdit | null } {
  const edits = [...kept.own.values()].filter((o) => o.drafts.has(draft)).map((o) => o.edit);
  return { out: edits.find((e) => e.sent !== null) ?? null, asks: edits.findLast((e) => e.sent === null) ?? null };
}

// ------------------------------------------------------------ the member's other windows

/** Reads what the device holds by now, since another window may have written or settled something. */
export function look(kept: KeptEdits, host: EditHost): void {
  const { place } = kept;
  if (!place) return;
  for (const own of [...kept.own.values()]) if (settledElsewhere(kept, own)) settled(kept, host, own);
  try {
    const newest = new Map<string, Stored>();
    for (const name of entriesOf(place.storage, place.prefix + FORMAT)) {
      const [edit, rev] = [parsed(place.storage.getItem(name)), revOf(name)];
      if (edit && edit.by !== kept.me && rev > (newest.get(edit.id)?.rev ?? 0)) newest.set(edit.id, { edit, rev });
    }
    // What this page saw land stays so too where the device could not take the mark.
    const landed = (e: Stored) => e.edit.sent !== null && (place.storage.getItem(landedOf(place, e)) !== null || kept.others.some((was) => was.edit.id === e.edit.id && was.rev === e.rev && was.landed));
    kept.others = [...newest.values()].map((e) => (landed(e) ? leftOf(e) : e));
    renameAll(kept, idsBy(kept, host));
  } catch {
    // Storage that is blocked keeps nothing.
  }
  publish(kept, host);
  judge(kept, host);
}

/** Lets go of each edit that asks and that the room holds by now, and tells of those that another window left. */
function judge(kept: KeptEdits, host: EditHost): void {
  const room = host.room.getState().confirmed;
  if (!room) return;
  if (kept.others.length > 0) {
    kept.others = kept.others.map((e) => {
      if (!arrived(room, e.edit)) return e;
      // Also of a window that may only sleep: the room may have changed again by the time it is known to be closed, and only then is any of this shown.
      kept.chosen.delete(e.edit.id);
      return leftOf(e);
    });
    publish(kept, host);
  }
  for (const { edit, rev } of kept.others) if (kept.chosen.get(edit.id) === rev && !mayLand(room, edit)) drop(kept, host, edit);
  for (const edit of unsavedOf(kept.store.getState().edits)) if (holds(room, edit)) drop(kept, host, edit);
  const found = kept.store.getState().edits.filter((e) => e.by !== kept.me && !kept.told.has(e.id));
  for (const { id } of found) kept.told.add(id);
  if (found.length > 0) tell(kept, host, found);
}

function drop(kept: KeptEdits, host: EditHost, edit: KeptEdit): void {
  remove(kept, settledNow(kept, edit.id));
  publish(kept, host);
}

/** Another window settled an edit of this one. What was typed here and the device never took is an edit of its own. */
function settled(kept: KeptEdits, host: EditHost, own: Own): void {
  const { edit, stored, n, saves } = own;
  drop(kept, host, edit);
  if (n !== null) {
    host.actions.showOver?.(n, null);
    host.actions.takeBack?.(n);
  }
  const newer = partsOf(edit.parts).filter(([part, { mine }]) => !samePart(stored!.edit.parts[part]?.mine, mine));
  if (newer.length === 0) for (const save of saves) save.onEnd?.({ kind: "elsewhere" });
  else ask(kept, host, { ...own, edit: { ...edit, id: uuidv7(), parts: partsFrom(newer.map(([part, { base, mine }]) => [part, { base: stored!.edit.parts[part]?.mine ?? base, mine }])) }, stored: null, n: null, instead: [] }, EARLIER);
}

/**
 * With each snapshot: takes up what the device keeps of the member's, and
 * asks which of their windows live. Null for no member and for a preview.
 */
export function openKept(kept: KeptEdits, host: EditHost, place: Place | null): void {
  kept.place = place;
  const room = host.room.getState().confirmed;
  if (!place || !room) return;
  for (const own of [...kept.own.values()]) if (own.edit.sent !== null && own.n === null && !settledElsewhere(kept, own)) unheard(kept, host, own, room);
  look(kept, host);
  askWho(kept, host);
}

/** Asks which of the member's windows live, with each snapshot and as the page comes back into view. */
export function askWho(kept: KeptEdits, host: EditHost): void {
  const { place } = kept;
  if (!place) return;
  for (const { edit } of kept.others) kept.awaited.add(edit.by);
  place.post({ t: "who", by: kept.me });
  clearTimeout(kept.timer);
  if (kept.awaited.size > 0) kept.timer = setTimeout(() => silence(kept, host), ANSWER_MS);
}

/** The windows that have not answered by now are closed. One that only slept is told apart as it wakes and asks itself, and the worst until then is a needless question. */
export function silence(kept: KeptEdits, host: EditHost): void {
  for (const by of kept.awaited) kept.closed.add(by);
  kept.awaited.clear();
  look(kept, host);
}

export function hear(kept: KeptEdits, host: EditHost, { t, by }: WindowMessage): void {
  if (t === "who") kept.place?.post({ t: "here", by: kept.me });
  kept.awaited.delete(by);
  if (kept.closed.delete(by)) publish(kept, host);
}

/**
 * The seat it was all written from is gone: the device keeps nothing of it
 * any more, and this page alone still has it, to be copied (Unsaved.tsx
 * LastWords).
 */
export function endKept(kept: KeptEdits, host: Pick<EditHost, "room">): void {
  if (kept.place) dropEntries(kept.place.storage, kept.place.prefix);
  kept.place = null;
  kept.own.clear();
  clearTimeout(kept.timer);
  const room = host.room.getState().confirmed;
  kept.store.setState(({ edits }) => ({ edits: edits.filter((edit) => !room || !holds(room, edit)).map((edit) => ({ ...edit, sent: null })), loose: new Set(), open: false }));
}

// ------------------------------------------------------------ its writer's choice

/** The edits that ask their writer: all but this window's own on their way. */
export const unsavedOf = (edits: readonly KeptEdit[]): KeptEdit[] => edits.filter((e) => e.sent === null);

/** How many unanswered ops of this page the device keeps, so that leaving the room loses nothing of them. */
export const onDevice = (kept: KeptEdits): number => [...kept.own.values()].filter((o) => o.n !== null && o.stored?.edit === o.edit).length;

/** Whether the person may still save it, as this page knows the room. One made a player, or whose character went to someone else, may only copy it. */
export function mayStillSave(room: EditRoom, you: Viewer | null, edit: Pick<KeptEdit, "target" | "parts" | "make">): boolean {
  const op = edit.make ? makeOp(edit.make, valuesOf(edit.parts)) : saveOp(room, edit.target, valuesOf(edit.parts), {});
  return you !== null && canApply(op as Op, you, room as RoomState, { canUseAsset: () => true }).ok;
}

export const GONE = "What this belongs to is no longer in the room or no longer yours, so it cannot be saved.";
const CROSSED = "The room's version changed as yours was being saved.";

/** Whether the thing an edit changes has left the room as this page has it: deleted, or gone to somebody else with all that is for its owner alone. */
export function isGone(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts" | "make">): boolean {
  return !edit.make && partsOf(edit.parts).some(([part]) => partNow(room, edit.target, part) === undefined);
}

type Named = EditRoom & Pick<RoomState, "members">;
const inWords = (shown: readonly Exposure[], saving = "Saving"): string[] => shown.map(({ now, shows }) => `${now} ${saving} ${shows}`);

/** Why the room does not have an edit that asks, for its writer, and what saving it would show to players. Null where they meet: the two versions say it (Versions.tsx). */
export function whyUnsaved(room: Named, edit: KeptEdit): string | null {
  if (isGone(room, edit)) return GONE;
  const parts = joinedWith(room, edit);
  if (parts === null) return null;
  const shows = inWords(exposed(room, edit, parts));
  return [edit.why ?? (shows.length > 0 ? "" : CROSSED), ...shows].filter((words) => words !== "").join(" ");
}

/** What saving a page would show to players that nobody meant for them, for its editor to say before Save. Null where its writer has to choose first, and is told then. */
export function pageWouldShow(page: JournalPage, members: RoomState["members"], parts: KeptParts, seen: PageSeen): string | null {
  const room = { journal: { [page.id]: page }, members } as unknown as Named;
  const edit = { target: { t: "journal.update", pageId: page.id } as const, parts, seen: pageLeft([seen], parts) };
  const joined = joinedWith(room, edit);
  return joined && inWords(exposed(room, edit, joined)).join(" ");
}

/**
 * What its writer chose. Where both changed the same thing, their version
 * stands with `mine`, the room's with `theirs`, and one after the other with
 * `both`. All else either of them changed is kept, whichever it is. `discard`
 * alone lets their version go whole.
 */
export type Choice = Prefer | "discard";
/** The buttons that choose, as they are drawn. */
export const CHOICES = { both: "Keep both", mine: "Use yours", theirs: "Use the room's" } as const satisfies Record<Prefer, string>;

/** What a choice makes of the room, or null where the thing is gone, or the two cannot both stand or are too long together. */
export function chosen(room: EditRoom, edit: Pick<KeptEdit, "target" | "parts" | "make">, prefer: Prefer): KeptParts | null {
  const parts = joinedWith(room, edit, prefer);
  return parts && (isEmpty(parts) || fits(opOf(room, edit, parts))) ? parts : null;
}

/** What its writer can choose where both changed the same thing, each with what it makes of the room. One that would leave the room as it is is none: that is a discard. */
export const choicesOf = (room: EditRoom, edit: Pick<KeptEdit, "target" | "parts" | "make">): [Prefer, KeptParts][] =>
  (Object.keys(CHOICES) as Prefer[]).flatMap((prefer) => {
    const parts = chosen(room, edit, prefer);
    return parts && !(prefer === "theirs" && isEmpty(parts)) ? [[prefer, parts]] : [];
  });

/** What each choice would show to players that nobody meant for them, and which of the buttons do. */
function choicesShow(room: Named, edit: KeptEdit): string {
  const ways = choicesOf(room, edit);
  const said = new Map<string, { shown: Exposure; on: string[] }>();
  for (const [prefer, parts] of ways) {
    for (const shown of exposed(room, edit, parts)) {
      const [key] = inWords([shown]) as [string];
      said.set(key, { shown, on: [...(said.get(key)?.on ?? []), CHOICES[prefer]] });
    }
  }
  return [...said.values()].flatMap(({ shown, on }) => inWords([shown], on.length === ways.length && on.includes(CHOICES.mine) ? "Saving" : `Saving with ${on.join(" or ")}`)).join(" ");
}

const CHANGED = "The room's version changed too, in the same place. Changes in other places are kept whichever you use.";
/** A name twice in the list, so nothing says which entry a change is of. */
const CHANGED_WHOLE = "The room's version changed too, and the two could not be compared entry by entry. The one you use replaces the other.";
/** Two calendars are never joined, since a renamed month and a new one look alike. */
export const CHANGED_CALENDAR = "The room's version changed too. The one you use replaces the other.";
/** Of a date where no two calendars meet. Where they do, the date goes the way of the one it was typed with. */
export const CHANGED_UNDER_DATE = "The calendar changed after you typed this date, so it can be another day now.";

/** All that stands over the buttons of an edit that asks (Versions.tsx): why it asks, and what any of the buttons would show to players. */
export function askWords(room: Named, edit: KeptEdit): string {
  const own = edit.why === NOT_SENT || choicesOf(room, edit).some(([prefer]) => prefer === "mine");
  const why = own ? whyUnsaved(room, edit) : TOO_LONG_TOGETHER;
  if (own && why !== null) return why;
  const whole = partsOf(edit.parts).some(([part]) => partIn(room, edit, part, "mine").joined?.whole === true);
  const calendars = edit.parts.calendar && partIn(room, edit, "calendar").joined === null;
  const met = edit.target.t === "clock.update" ? (calendars ? CHANGED_CALENDAR : CHANGED_UNDER_DATE) : whole ? CHANGED_WHOLE : CHANGED;
  return `${why ?? met} ${choicesShow(room, edit)}`.trim();
}

/**
 * Settles an edit that asks. A choice is made of what stood on the screen:
 * `drawn` is the room as the two versions and the words beside them showed
 * it. It is saved as anything typed is, so what the room says since is joined
 * or asked about again, and the question goes once its answer is safe.
 */
export function settleEdit(kept: KeptEdits, host: EditHost, edit: KeptEdit, choice: Choice, how: SaveHow = {}, drawn?: EditRoom): void {
  const theirs = kept.others.find((e) => e.edit.id === edit.id);
  // The press was made in the moment another window settled it or wrote on.
  if (settledElsewhere(kept, { stored: theirs ?? kept.own.get(edit.id)?.stored ?? null })) return look(kept, host);
  // Or this page read what it wrote on, and the press was for the words that stood there before.
  const now = theirs?.edit ?? kept.own.get(edit.id)?.edit;
  if (!now || !samePart(now.parts, edit.parts)) return;
  if (choice === "discard") return drop(kept, host, edit);
  const { view, confirmed } = host.room.getState();
  const room = drawn ?? view;
  const shown = room && chosen(room, edit, choice);
  if (!shown) return;
  // As in `go`: what this page shows may still be on its way.
  const parts = isEmpty(shown) && confirmed ? (chosen(confirmed, edit, choice) ?? edit.parts) : shown;
  // A correction that this leaves as the room has it waits for the op it corrects.
  const waits = !!theirs && !!confirmed && mayLand(confirmed, theirs.edit) && Object.keys(onTop(theirs.edit)).some((part) => part in theirs.edit.sent! && !(part in parts));
  if (waits) kept.chosen.set(edit.id, theirs.rev);
  if (isEmpty(parts)) {
    if (waits) publish(kept, host);
    else drop(kept, host, edit);
    return void how.onEnd?.({ kind: "saved", joined: false, edit });
  }
  const page = edit.target.t === "journal.update" ? ownEntry(room.journal, edit.target.pageId) : undefined;
  saveEdit(kept, host, { name: edit.name, target: edit.target, parts, ...(edit.make ? { make: edit.make } : {}), ...(page ? { seen: pageSeen(page) } : {}) }, how, waits ? [] : [edit.id]);
}
