import { createStore, type StoreApi } from "zustand";
import { ownEntry } from "#shared/records.ts";
import type { Member } from "#shared/model.ts";
import { scopeSlot } from "../../state/scope.ts";
import type { ReloadHold } from "../../state/types.ts";
import { chatTargets, composerTarget, messageOp, personName, targetKey, type ChatTarget } from "./format.ts";

/*
 * What this device is writing in Chat, as plain functions, so every order of
 * presses runs under node --test. It is kept in layers: a message to whoever
 * the "To" picker names, always at the bottom, and over it an answer for each
 * member whose whisper was answered, new words for a message sent before,
 * and whatever the room gave back. Each has words and a recipient of its
 * own, and only the top one is drawn, both together. No words ever move from
 * one to another, so what was written for one person can't go to the table.
 */

type Members = Readonly<Record<string, Member | undefined>>;

/**
 * Words for whoever `to` names, the "To" picker's pick (shared/logText.ts
 * targetKey), and the very people that was as it was picked, by id: null for
 * everyone. A group such as the DM may be other people later, and words
 * never reach one of those without a new pick (`receiver`). They outlast a
 * Send and an emptied field, since Undo can still bring back words from
 * before. Only `handed` changes them.
 */
type Draft = { readonly text: string; readonly to: string; readonly readers: readonly string[] | null };

/** A message to whoever is picked. */
export type MessageLayer = Draft & { readonly kind: "message" };

/** An answer to a whisper, for that member alone, by id, so nobody who becomes or stops being a DM meanwhile changes who gets it. `name` is the last one this page saw them under, for once they have left. */
export type ReplyLayer = { readonly kind: "reply"; readonly memberId: string; readonly name: string; readonly text: string };

/**
 * Words that went out and did not arrive: `what` they were ("your whisper to
 * Lee"), and what is `said` of it. `answers` names who it was a reply to.
 * `wentTo` are the readers they went out with, each of whom can be picked by
 * name, also once Put back has left fewer in `readers`.
 * While it `waits` it is only named, since what is being written stands in
 * the field.
 */
export type ReturnedLayer = Draft & {
  readonly kind: "returned";
  readonly id: number;
  readonly answers: Pick<ReplyLayer, "memberId" | "name"> | null;
  readonly wentTo: Draft["readers"];
  readonly what: string;
  readonly said: string;
  readonly waits: boolean;
};

/** A message as the server wrote it, which an edit of it must still find: its id alone may name another line after a borrowed id or a room brought back. */
export type SentMessage = { readonly id: string; readonly at: string; readonly kind: "chat" | "whisper"; readonly from: string; readonly to?: readonly string[] };

/**
 * New words for `message`, for the very people it went to (editSession.ts).
 * `session` is this edit's own number, so a late answer finds no other. The
 * field began with the words `began`. `sent` are the words of the last Save,
 * and `said` is what came of it: nothing yet while it is "saving", and
 * "unsure" where the connection lost the answer.
 */
export type EditLayer = {
  readonly kind: "edit";
  readonly session: number;
  readonly message: SentMessage;
  readonly began: string;
  readonly text: string;
  readonly state: "open" | "saving" | "unsure";
  readonly sent: string | null;
  readonly said: string | null;
  /** The op of a Save that waits for its answer, which Cancel takes back. */
  readonly op: number | null;
};

export type ComposerLayer = MessageLayer | ReplyLayer | ReturnedLayer | EditLayer;

export type ComposerState = {
  /** The member it was written as. A page that comes back as another one starts empty (writtenBy). */
  readonly writer: string | null;
  readonly message: MessageLayer;
  /** What stands over the message, the last on top. One that waits is under all of it, wherever it is in here. */
  readonly over: readonly (ReplyLayer | ReturnedLayer | EditLayer)[];
};

export const EMPTY_COMPOSER: ComposerState = { writer: null, message: { kind: "message", text: "", to: "all", readers: null }, over: [] };

/** A layer's own name, which its field carries too: each is a field of its own, so the browser's undo never brings one's words into another. */
export function layerKey(layer: ComposerLayer): string {
  switch (layer.kind) {
    case "message":
      return "message";
    case "reply":
      return `reply:${layer.memberId}`;
    case "returned":
      return `returned:${layer.id}`;
    case "edit":
      return `edit:${layer.session}`;
  }
}

const waits = (layer: ComposerLayer): layer is ReturnedLayer => layer.kind === "returned" && layer.waits;

/** The layer that is drawn. */
export function topLayer(state: ComposerState): ComposerLayer {
  return state.over.findLast((layer) => !waits(layer)) ?? state.message;
}

/** What came back while something else was being written, the first to come back first. */
export function waiting(state: ComposerState): readonly ReturnedLayer[] {
  return state.over.filter(waits);
}

const memberKey = (memberId: string) => targetKey({ kind: "member", memberId });

/** Who gets a layer's words, by the picker's key. An edit's are its message's own, whoever they were, so it has a key that is nobody's pick. */
export function sentTo(layer: ComposerLayer): string {
  if (layer.kind === "edit") return layerKey(layer);
  return layer.kind === "reply" ? memberKey(layer.memberId) : layer.to;
}

/** The people the picker's key stands for now, by id, or null for everyone. */
function peopleFor(to: string, members: Members, me: string): readonly string[] | null {
  if (to === "all") return null;
  if (to.startsWith("m:")) return [to.slice(2)];
  const op = messageOp({ kind: "dm" }, "", members, me);
  return op?.t === "log.whisper" ? op.to : [];
}

/** Whether `some` are all among `others`, null being everyone. */
function among(some: Draft["readers"], others: Draft["readers"]): boolean {
  return others === null || (some !== null && some.every((id) => others.includes(id)));
}

/** Whether a draft would now reach someone who was not picked for it. */
function widened(draft: Draft, members: Members, me: string): boolean {
  return !among(peopleFor(draft.to, members, me), draft.readers);
}

/**
 * `draft` for whoever `to` names, who are `readers`. Every change of a
 * draft's readers goes through here, and nothing but a person may widen
 * them: somebody `picked` in "To". Put back is a pick as well, but only
 * among those its words were for, so it narrows them. Whatever else would
 * add a reader changes nothing: roles come and go between a pick and a Send,
 * and what is typed next, or what Undo brings back, would reach someone the
 * writer never chose.
 */
function handed<T extends Draft>(draft: T, to: string, readers: Draft["readers"], picked = false): T {
  return picked || among(readers, draft.readers) ? { ...draft, to, readers } : draft;
}

/**
 * Who the picker offers for a layer: everyone it always does, and those it
 * would otherwise lose. That is whoever the words are for or answer, since
 * one DM of two is nobody's pick, and each of the people a draft was for
 * once there is a DM who is none of them.
 */
export function choices(layer: ComposerLayer, members: Record<string, Member | undefined>, me: string): ReturnType<typeof chatTargets> {
  const targets = chatTargets(members, me);
  if (layer.kind === "reply" || layer.kind === "edit") return targets;
  const kept = [
    ...(layer.to.startsWith("m:") ? [layer.to.slice(2)] : []),
    ...(layer.kind === "returned" && layer.answers ? [layer.answers.memberId] : []),
    ...(widened(layer, members, me) ? [...(layer.readers ?? []), ...((layer.kind === "returned" && layer.wentTo) || [])] : []),
  ];
  const missing = [...new Set(kept)].filter((id) => id !== me && ownEntry(members, id) && !targets.some((t) => targetKey(t.target) === memberKey(id)));
  return [...targets, ...missing.map((memberId) => ({ target: { kind: "member" as const, memberId }, label: `${personName(members, memberId, true)} (whisper)` }))];
}

/** Everybody a layer may reach without a new pick, or null for everyone. An edit's are its message's own, and nobody else's words are for those. */
function readersOf(layer: ComposerLayer): Draft["readers"] {
  if (layer.kind === "edit") return [];
  return layer.kind === "reply" ? [layer.memberId] : layer.readers;
}

/**
 * Whether the focus may go on from the field of `from` to that of `next`,
 * so what is typed without a look goes there: only where everybody `next`
 * may reach was among those `from` was for. Who "To" names at this moment
 * is not enough, since somebody `next` was picked for can be a DM again a
 * moment later. Never from or to an edit, which goes back to its message
 * instead.
 */
export function goesOn(from: ComposerLayer, next: ComposerLayer, members: Members, me: string): boolean {
  if (from.kind === "edit" || next.kind === "edit" || (next.kind !== "reply" && widened(next, members, me))) return false;
  return among(readersOf(next), readersOf(from));
}

/** Who gets a draft as its picker stands, or why nobody does until someone is picked. It goes to fewer people than were picked without asking, and never to others. */
export function receiver(layer: MessageLayer | ReturnedLayer, members: Members, me: string): { gone: false; target: ChatTarget; label: string } | { gone: true; label: string; why: string } {
  if (widened(layer, members, me)) return { gone: true, label: "Pick who gets it", why: hasWords(layer) ? "It would reach a new DM now." : "The next whisper would reach a new DM." };
  const to = composerTarget(choices(layer, members, me), layer.to, members);
  return to.gone ? { ...to, why: "Whoever this whisper was for can no longer get it." } : to;
}

/** The line over words that came back: what happened, and why nobody gets them yet where nobody does. */
export function returnedLine(layer: ReturnedLayer, members: Members, me: string): string {
  const to = receiver(layer, members, me);
  if (!to.gone) return layer.said;
  // Who left is said already.
  return widened(layer, members, me) ? `${layer.said} ${to.why} Pick who to send it to.` : `${layer.said} Pick someone else to send it to.`;
}

/** What `me` was writing: nothing, where someone else wrote it, as on a shared device that slept and came back in another member's name. */
export function writtenBy(state: ComposerState, me: string): ComposerState {
  return state.writer === me ? state : { ...EMPTY_COMPOSER, writer: me };
}

function hasWords(layer: ComposerLayer): boolean {
  return layer.text.trim() !== "";
}

/** `text` typed in the field of the layer `key`. An edit on its way takes none, so what stands in its field is what was sent. */
export function typed(state: ComposerState, key: string, text: string): ComposerState {
  if (key === layerKey(state.message)) return { ...state, message: { ...state.message, text } };
  return { ...state, over: state.over.map((layer) => (layerKey(layer) === key && !(layer.kind === "edit" && layer.state === "saving") ? { ...layer, text } : layer)) };
}

/** Another pick of who gets the layer `key`, which has a picker of its own unless it is an answer. */
export function addressed(state: ComposerState, key: string, to: string, members: Members): ComposerState {
  const readers = peopleFor(to, members, state.writer ?? "");
  if (key === layerKey(state.message)) return { ...state, message: handed(state.message, to, readers, true) };
  return { ...state, over: state.over.map((layer) => (layer.kind === "returned" && layerKey(layer) === key ? handed(layer, to, readers, true) : layer)) };
}

/**
 * `layer` on top of all. One it covers goes if it is empty, so that what was
 * written before that is what comes back once this one ends. An edit takes
 * nothing away and is never taken away: it is over in a moment, and the next
 * line then still goes to whoever was being answered.
 */
export function raised(state: ComposerState, layer: ReplyLayer | ReturnedLayer | EditLayer): ComposerState {
  const covered = topLayer(state);
  const gone = layer.kind !== "edit" && (covered.kind === "reply" || covered.kind === "returned") && !hasWords(covered) ? layerKey(covered) : null;
  return { ...state, over: [...state.over.filter((l) => layerKey(l) !== gone && layerKey(l) !== layerKey(layer)), layer] };
}

/** An answer to `memberId` on top. One already begun comes back up with its words. */
export function replying(state: ComposerState, memberId: string, name: string): ComposerState {
  const begun = state.over.find((layer) => layer.kind === "reply" && layer.memberId === memberId);
  return raised(state, { kind: "reply", memberId, name, text: begun?.text ?? "" });
}

/**
 * Words the room did not take come back for the recipient they had, and are
 * never sent again by themselves. They go into the field only where nothing
 * else has been typed there and the very same people were picked for it:
 * anywhere else they would cover newer words, or what is typed next would
 * reach someone the last pick was not for. There they wait until they are
 * asked for.
 */
export function givenBack(state: ComposerState, words: Omit<ReturnedLayer, "kind" | "wentTo" | "waits">, members: Members): ComposerState {
  const top = topLayer(state);
  const same = sentTo(top) === words.to && among(words.readers, readersOf(top)) && among(readersOf(top), words.readers);
  const free = !hasWords(top) && same && !widened(words, members, state.writer ?? "");
  const layer: ReturnedLayer = { kind: "returned", ...words, wentTo: words.readers, waits: !free };
  return free ? raised(state, layer) : { ...state, over: [...state.over, layer] };
}

/** What came back and waits, asked for: on top, with what was being written set aside, and for those of its readers whom its "To" names now. */
export function putBack(state: ComposerState, key: string, members: Members): ComposerState {
  const layer = waiting(state).find((l) => layerKey(l) === key);
  if (!layer) return state;
  const now = peopleFor(layer.to, members, state.writer ?? "");
  return raised(state, handed({ ...layer, waits: false }, layer.to, layer.readers?.filter((id) => now?.includes(id)) ?? null));
}

/** The layer `key` ends with its words, and what it covered is on top again. */
export function ended(state: ComposerState, key: string): ComposerState {
  return { ...state, over: state.over.filter((layer) => layerKey(layer) !== key) };
}

/**
 * The layer `key` went out. It stays for the same recipient, empty, so a
 * quick second line goes where the first did. What had come back is an
 * answer again where it was one, and otherwise ends. A message without words
 * under it takes over its recipient where that means fewer people, as from
 * everyone to one member, so the second line is not public. Any other keeps
 * its own.
 */
export function sentFrom(state: ComposerState, key: string): ComposerState {
  const layer = state.over.find((l) => layerKey(l) === key);
  if (layer?.kind !== "returned") return typed(state, key, "");
  const rest = ended(state, key);
  if (layer.answers && layer.to === memberKey(layer.answers.memberId)) return replying(rest, layer.answers.memberId, layer.answers.name);
  const next = topLayer(rest);
  return next.kind === "message" && !hasWords(next) && next.to !== layer.to ? { ...rest, message: handed(next, layer.to, layer.readers) } : rest;
}

/** The names of those answered as the room has them now. One who left keeps the last. */
export function renamed(state: ComposerState, members: Members): ComposerState {
  const over = state.over.map((layer) => (layer.kind === "reply" && replyName(layer, members) !== layer.name ? { ...layer, name: replyName(layer, members) } : layer));
  return over.every((layer, i) => layer === state.over[i]) ? state : { ...state, over };
}

/** What Send makes of the layer on top, with its key, or null where it has no words or nobody can get them. An edit has Save instead (editSession.ts). */
export function composerOp(state: ComposerState, members: Members, me: string): { key: string; op: NonNullable<ReturnType<typeof messageOp>> } | null {
  const layer = topLayer(state);
  const text = layer.text.trim();
  if (text === "" || layer.kind === "edit") return null;
  if (layer.kind === "reply") {
    const op = messageOp({ kind: "member", memberId: layer.memberId }, text, members, me);
    return op && { key: layerKey(layer), op };
  }
  const to = receiver(layer, members, me);
  const op = to.gone ? null : messageOp(to.target, text, members, me);
  return op && { key: layerKey(layer), op };
}

/** Who an answer is for, as the room names them now, or as this page last did once they have left. */
export function replyName(layer: ReplyLayer, members: Members): string {
  return ownEntry(members, layer.memberId) ? personName(members, layer.memberId) : layer.name;
}

/** The line over an answer's field: who gets it, or that nobody can. */
export function replyLine(layer: ReplyLayer, members: Members): { gone: boolean; text: string } {
  const name = replyName(layer, members);
  if (!ownEntry(members, layer.memberId)) return { gone: true, text: `Replying to ${name} (not available). They left the room, so nobody can get this reply.` };
  return { gone: false, text: `Replying to ${name}. Only ${name} gets it.` };
}

/** What comes back once the layer on top ends, by who it is for: the nearest one under it that has words, or null with none. */
export function setAside(state: ComposerState, members: Members, me: string): string | null {
  const under = [state.message, ...state.over.filter((layer) => !waits(layer))].slice(0, -1).findLast((layer) => layer.kind === "edit" || hasWords(layer));
  if (!under) return null;
  if (under.kind === "edit") return "Your edit is set aside.";
  if (under.kind === "reply") return `Your reply to ${replyName(under, members)} is set aside.`;
  return `Your message to ${recipientName(under, members, me)} is set aside.`;
}

/** What a layer's words are, as a sentence names them once they are out of the field: "your whisper to Lee". */
export function whatOf(layer: Exclude<ComposerLayer, EditLayer>, members: Members, me: string): string {
  if (layer.kind === "reply") return `your reply to ${replyName(layer, members)}`;
  return `your ${layer.to === "all" ? "message" : "whisper"} to ${recipientName(layer, members, me)}`;
}

function recipientName(layer: MessageLayer | ReturnedLayer, members: Members, me: string): string {
  const { to } = layer;
  const known = choices(layer, members, me).find((t) => targetKey(t.target) === to)?.target;
  if (known?.kind === "all") return "Everyone";
  if (known?.kind === "member") return personName(members, known.memberId);
  // The picker says what is wrong once the message is back on screen.
  return known?.kind === "dm" || to === "dm" ? "the DM" : "someone who left";
}

/** What of it a reload would lose: words not sent or given back, an edit begun, or an answer still open, whose next line would go to everyone after it. */
export function unsent(state: ComposerState): "words" | "edit" | "reply" | null {
  if ([state.message, ...state.over].some((layer) => layer.kind !== "edit" && hasWords(layer))) return "words";
  if (state.over.some((layer) => layer.kind === "edit")) return "edit";
  return state.over.some((layer) => layer.kind === "reply") ? "reply" : null;
}

export type ChatComposer = {
  readonly composer: ComposerState;
  /** Its field takes focus once Chat shows it. */
  readonly focusNext: boolean;
  /** Whether Chat is on screen, so what is said of it can be read there. */
  readonly shown: boolean;
  /** The message whose edit has just ended on screen, for Chat to put focus on, and whether by a Save that was taken. */
  readonly endedEdit: { readonly id: string; readonly saved: boolean } | null;
};

/**
 * What this page is writing in Chat. With the room page and not with the
 * panel, so closing Chat, another tab, a blackout or a turn of the phone
 * changes nothing in it. Only Send, End reply, Discard, an edit's Save or
 * Cancel, or leaving or reloading the room takes words out, and none are
 * stored on the device.
 */
export const chatComposerSlot = scopeSlot<StoreApi<ChatComposer>>(() => createStore(() => ({ composer: EMPTY_COMPOSER, focusNext: false, shown: false, endedEdit: null })));

/** Changes what `me` is writing, and with `focus` puts focus in its field once that shows. */
export function compose(slot: StoreApi<ChatComposer>, me: string, change: (state: ComposerState) => ComposerState, focus = false): void {
  slot.setState((s) => ({ composer: change(writtenBy(s.composer, me)), focusNext: focus || s.focusNext }));
}

/** What the notice of a waiting update says of it (state/types.ts ReloadHeld). */
export const COMPOSER_WAITS = {
  words: { until: "send or clear your message in Chat", chat: true },
  edit: { until: "save or cancel your edit in Chat", chat: true },
  reply: { until: "end your reply in Chat", chat: true },
} as const satisfies Record<string, ReloadHold>;
