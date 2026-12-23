import { useLayoutEffect, useMemo } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import { ownEntry } from "#shared/records.ts";
import type { Member } from "#shared/model.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { ReloadHold } from "../../state/types.ts";
import { useRoomView } from "../../state/view.ts";
import { chatTargets, composerTarget, messageOp, personName, targetKey } from "./format.ts";

/*
 * What this device is writing in Chat, as plain functions, so every order of
 * presses runs under node --test. It is kept in layers: a message to whoever
 * the "To" picker names, always at the bottom, and over it an answer for each
 * member whose whisper was answered. Each has words and a recipient of its
 * own, and only the top one is drawn, both together. No words ever move from
 * one to another, so what was written for one person can't go to the table.
 */

type Members = Readonly<Record<string, Member | undefined>>;

/** A message to whoever `to` names, the "To" picker's pick (shared/logText.ts targetKey). */
export type MessageLayer = { readonly kind: "message"; readonly text: string; readonly to: string };

/** An answer to a whisper, for that member alone, by id, so nobody who becomes or stops being a DM meanwhile changes who gets it. `name` is the last one this page saw them under, for once they have left. */
export type ReplyLayer = { readonly kind: "reply"; readonly memberId: string; readonly name: string; readonly text: string };

export type ComposerLayer = MessageLayer | ReplyLayer;

export type ComposerState = {
  /** The member it was written as. A page that comes back as another one starts empty (writtenBy). */
  readonly writer: string | null;
  readonly message: MessageLayer;
  /** What stands over the message, the last on top. */
  readonly over: readonly ReplyLayer[];
};

export const EMPTY_COMPOSER: ComposerState = { writer: null, message: { kind: "message", text: "", to: "all" }, over: [] };

/** A layer's own name, which its field carries too: each is a field of its own, so the browser's undo never brings one's words into another. */
export function layerKey(layer: ComposerLayer): string {
  return layer.kind === "message" ? "message" : `reply:${layer.memberId}`;
}

/** The layer that is drawn. */
export function topLayer(state: ComposerState): ComposerLayer {
  return state.over.at(-1) ?? state.message;
}

/** What `me` was writing: nothing, where someone else wrote it, as on a shared device that slept and came back in another member's name. */
export function writtenBy(state: ComposerState, me: string): ComposerState {
  return state.writer === me ? state : { ...EMPTY_COMPOSER, writer: me };
}

function hasWords(layer: ComposerLayer): boolean {
  return layer.text.trim() !== "";
}

/** `text` typed in the field of the layer `key`. */
export function typed(state: ComposerState, key: string, text: string): ComposerState {
  if (key === layerKey(state.message)) return { ...state, message: { ...state.message, text } };
  return { ...state, over: state.over.map((layer) => (layerKey(layer) === key ? { ...layer, text } : layer)) };
}

/** Another pick of who gets the message. */
export function addressed(state: ComposerState, to: string): ComposerState {
  return { ...state, message: { ...state.message, to } };
}

/**
 * An answer to `memberId` on top. One already begun comes back up with its
 * words. An empty answer to someone else goes as this one covers it, so its
 * End reply leads back to what was written before both.
 */
export function replying(state: ComposerState, memberId: string, name: string): ComposerState {
  const begun = state.over.find((layer) => layer.memberId === memberId);
  const rest = state.over.filter((layer) => layer !== begun);
  const covered = rest.at(-1);
  if (covered?.kind === "reply" && !hasWords(covered)) rest.pop();
  return { ...state, over: [...rest, { kind: "reply", memberId, name, text: begun?.text ?? "" }] };
}

/** The answer `key` ends with its words, and what it covered is on top again. */
export function endedReply(state: ComposerState, key: string): ComposerState {
  return { ...state, over: state.over.filter((layer) => layerKey(layer) !== key) };
}

/** The layer `key` went out. It stays for the same recipient, empty, so a quick second line goes where the first did. */
export function sentFrom(state: ComposerState, key: string): ComposerState {
  return typed(state, key, "");
}

/** The names of those answered as the room has them now. One who left keeps the last. */
export function renamed(state: ComposerState, members: Members): ComposerState {
  if (state.over.every((layer) => replyName(layer, members) === layer.name)) return state;
  return { ...state, over: state.over.map((layer) => ({ ...layer, name: replyName(layer, members) })) };
}

/** What Send makes of the layer on top, with its key, or null where it has no words or nobody can get them. */
export function composerOp(state: ComposerState, members: Members, me: string): { key: string; op: NonNullable<ReturnType<typeof messageOp>> } | null {
  const layer = topLayer(state);
  const text = layer.text.trim();
  if (text === "") return null;
  if (layer.kind === "message") {
    const to = composerTarget(chatTargets(members, me), layer.to, members);
    const op = to.gone ? null : messageOp(to.target, text, members, me);
    return op && { key: layerKey(layer), op };
  }
  const op = messageOp({ kind: "member", memberId: layer.memberId }, text, members, me);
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
  const under = [state.message, ...state.over].slice(0, -1).findLast(hasWords);
  if (!under) return null;
  if (under.kind === "reply") return `Your reply to ${replyName(under, members)} is set aside.`;
  return `Your message to ${recipientName(under.to, members, me)} is set aside.`;
}

function recipientName(to: string, members: Members, me: string): string {
  const known = chatTargets(members, me).find((t) => targetKey(t.target) === to)?.target;
  if (known?.kind === "all") return "Everyone";
  if (known?.kind === "member") return personName(members, known.memberId);
  // The picker says what is wrong once the message is back on screen.
  return known?.kind === "dm" || to === "dm" ? "the DM" : "someone who left";
}

/** What of it a reload would lose: words not sent, or an answer still open, whose next line would go to everyone after it. */
export function unsent(state: ComposerState): "words" | "reply" | null {
  if ([state.message, ...state.over].some(hasWords)) return "words";
  return state.over.length > 0 ? "reply" : null;
}

export type ChatComposer = {
  readonly composer: ComposerState;
  /** Its field takes focus once Chat shows it. */
  readonly focusNext: boolean;
};

/**
 * What this page is writing in Chat. With the room page and not with the
 * panel, so closing Chat, another tab, a blackout or a turn of the phone
 * changes nothing in it. Only Send, End reply, or leaving or reloading the
 * room takes words out, and none are stored on the device.
 */
export const chatComposerSlot = scopeSlot<StoreApi<ChatComposer>>(() => createStore(() => ({ composer: EMPTY_COMPOSER, focusNext: false })));

/** Changes what `me` is writing, and with `focus` puts focus in its field once that shows. */
export function compose(slot: StoreApi<ChatComposer>, me: string, change: (state: ComposerState) => ComposerState, focus = false): void {
  slot.setState((s) => ({ composer: change(writtenBy(s.composer, me)), focusNext: focus || s.focusNext }));
}

/** What the notice of a waiting update says of it (state/types.ts ReloadHeld). */
export const COMPOSER_WAITS = {
  words: { until: "send or clear your message in Chat", chat: true },
  reply: { until: "end your reply in Chat", chat: true },
} as const satisfies Record<string, ReloadHold>;

/** Beside the room's page, so it goes on with Chat closed: it lets go of another member's words, keeps the names of those answered, and holds the page's own reload for what it would lose. */
export function ChatHold(): null {
  const slot = useScoped(chatComposerSlot);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const members = useRoomView((s) => s.view?.members);
  const composer = useStore(slot, (s) => s.composer);
  useLayoutEffect(() => {
    if (me !== null && composer !== EMPTY_COMPOSER && composer.writer !== me) slot.setState({ composer: EMPTY_COMPOSER, focusNext: false });
    else if (members && renamed(composer, members) !== composer) slot.setState({ composer: renamed(composer, members) });
  }, [slot, me, members, composer]);
  const waits = useMemo(() => (composer.writer === me ? unsent(composer) : null), [composer, me]);
  useReloadHold(waits !== null, COMPOSER_WAITS[waits ?? "words"]);
  return null;
}
