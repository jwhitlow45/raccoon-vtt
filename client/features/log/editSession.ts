import type { StoreApi } from "zustand";
import { EDIT_TOO_MANY, EDIT_TOO_OLD, isEditableRoot, newestWords, sameAudience } from "#shared/chatEdits.ts";
import type { LogEntry } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { DispatchOptions } from "../../state/store.ts";
import { SEND_FAILED } from "../../state/store.ts";
import type { OpAnswer, OpRefusal, ToastAction } from "../../state/types.ts";
import { CHAT_PANEL } from "../panels.ts";
import { compose, ended, layerKey, raised, topLayer, writtenBy, type ChatComposer, type ComposerState, type EditLayer, type SentMessage } from "./composer.ts";

/*
 * One edit of a message sent before, from its Edit to the answer to its Save.
 * The answer can come late, with Chat closed, a reply over the edit or the
 * edit long cancelled, so it finds its own edit by its number and changes
 * nothing else.
 */

/** Counts for the whole page and never starts over, so an answer to an edit of another room or another member's page finds none here. */
let lastSession = 0;

const NEW_ONE = "Send a new message instead.";
export const EDIT_NO_LONGER = `This message can no longer be edited. ${NEW_ONE}`;
export const EDIT_UNSURE = "This edit may not have been saved. Check the message, then save again.";

/** The edit there is, on top or under a reply, or null. One at a time. */
export function openEdit(state: ComposerState): EditLayer | null {
  return state.over.find((layer) => layer.kind === "edit") ?? null;
}

/** What an edit keeps of its message, or null for a line that is none. */
export function sentMessage(line: LogEntry): SentMessage | null {
  if (!isEditableRoot(line) || line.from === undefined || line.kind === "event") return null;
  return { id: line.id, at: line.at, kind: line.kind, from: line.from, ...(line.kind === "whisper" ? { to: line.to! } : {}) };
}

/** The message as the server has it now, where it is still the very one: a line of that id with another time, sender or readers is a different message, and words written for one person must never reach another's. */
export function stillThere(log: readonly LogEntry[], message: SentMessage): LogEntry | null {
  const line = log.find((l) => l.id === message.id);
  return line && isEditableRoot(line) && line.at === message.at && line.from === message.from && sameAudience(line, { kind: message.kind, ...(message.to ? { to: [...message.to] } : {}) }) ? line : null;
}

/** The one line a field holds: a break, which only a backup or a script can write, is a space there. */
function fieldWords(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ");
}

/** Edit pressed on `line`: its newest words in a field over what is being written. The edit already open comes back up instead, whichever message was pressed. */
export function editing(state: ComposerState, line: LogEntry, log: readonly LogEntry[]): ComposerState {
  const open = openEdit(state);
  if (open) return raised(state, open);
  const message = sentMessage(line);
  if (!message) return state;
  const words = fieldWords(newestWords(log, line));
  return raised(state, { kind: "edit", session: ++lastSession, message, began: words, text: words, state: "open", sent: null, said: null, op: null });
}

function patched(state: ComposerState, session: number, patch: Partial<EditLayer>): ComposerState {
  return { ...state, over: state.over.map((layer) => (layer.kind === "edit" && layer.session === session ? { ...layer, ...patch } : layer)) };
}

/** Why Save is off, or null while it is on: "words" where there are none or no new ones, "offline", "gone" where the message is no longer the one the edit began on, and "saving". */
export function saveOff(edit: EditLayer, log: readonly LogEntry[], online: boolean): "gone" | "offline" | "words" | "saving" | null {
  if (edit.state === "saving") return "saving";
  const line = stillThere(log, edit.message);
  if (!line) return "gone";
  if (!online) return "offline";
  const words = edit.text.trim();
  return words === "" || words === newestWords(log, line) || edit.text === fieldWords(newestWords(log, line)) ? "words" : null;
}

/** What the answer to a Save says, or null where the words are in the room. `landed` is whether the message reads them now. */
export function answerLine(answer: OpAnswer, refusal: Pick<OpRefusal, "code" | "message" | "text"> | undefined, landed: boolean): string | null {
  if (answer === "taken" || (answer === "unknown" && landed)) return null;
  if (answer === "unknown") return EDIT_UNSURE;
  if (refusal?.code === "gone") return EDIT_NO_LONGER;
  if (refusal?.message === EDIT_TOO_OLD || refusal?.message === EDIT_TOO_MANY) return `${refusal.message} ${NEW_ONE}`;
  return refusal?.text ?? SEND_FAILED;
}

/**
 * The open edit against the log as the server has it. Once the message reads
 * the words of a Save whose answer was lost, that Save is over: the edit ends,
 * unless other words were typed since. One not typed in yet follows the
 * message, which another device of this member may just have edited, or its
 * Save would bring the old words back.
 */
export function followed(state: ComposerState, log: readonly LogEntry[]): { state: ComposerState; saved: boolean } {
  const edit = openEdit(state);
  const line = edit && edit.state !== "saving" ? stillThere(log, edit.message) : null;
  if (!edit || !line) return { state, saved: false };
  const newest = newestWords(log, line);
  if (edit.state === "unsure" && newest === edit.sent) {
    if (edit.text.trim() === edit.sent) return { state: ended(state, layerKey(edit)), saved: true };
    return { state: patched(state, edit.session, { state: "open", began: fieldWords(newest), said: null }), saved: false };
  }
  const words = fieldWords(newest);
  if (edit.state !== "open" || edit.text !== edit.began || words === edit.began) return { state, saved: false };
  return { state: patched(state, edit.session, { began: words, text: words }), saved: false };
}

export type SaveHost = {
  readonly slot: StoreApi<ChatComposer>;
  /** The page's member now, the log as the server last had it, and whether the room can be reached. */
  now(): { me: string | null; log: readonly LogEntry[]; online: boolean };
  dispatch(op: ClientOp, opts: DispatchOptions): number | null;
  notify(text: string, action?: ToastAction): void;
  openChat(id: string): void;
};

/** Ends `edit` for its message to be found again, where that is what the reader is looking at. */
export function endEdit(slot: StoreApi<ChatComposer>, me: string, edit: EditLayer, saved: boolean): void {
  const { shown, composer } = slot.getState();
  const onScreen = shown && topLayer(composer) === openEdit(composer);
  compose(slot, me, (state) => ended(state, layerKey(edit)));
  if (onScreen) slot.setState({ endedEdit: { id: edit.message.id, saved } });
}

/** Save on the edit on top, as `me`. The edit stays until the room has answered. */
export function saveEdit(host: SaveHost, me: string): void {
  const composer = writtenBy(host.slot.getState().composer, me);
  const edit = topLayer(composer);
  const { me: now, log, online } = host.now();
  if (now !== me || edit.kind !== "edit" || saveOff(edit, log, online) !== null) return;
  const { session, message } = edit;
  const words = edit.text.trim();
  const settle = (patch: Partial<EditLayer>) => compose(host.slot, me, (state) => patched(state, session, patch));
  /** Chat with this edit on top of whatever covers it, where it is still open. Another member's page by then keeps what it writes. */
  const show = () => {
    const onTop = (state: ComposerState) => {
      const open = openEdit(state);
      return open?.session === session ? raised(state, open) : state;
    };
    if (host.now().me === me) compose(host.slot, me, onTop);
    host.openChat(CHAT_PANEL);
  };
  settle({ state: "saving", sent: words, said: null });
  const op: ClientOp = { t: "log.revise", id: message.id, kind: message.kind, ...(message.to ? { to: [...message.to] } : {}), text: words };
  const n = host.dispatch(op, {
    quiet: true,
    onAnswer(answer, refusal) {
      const now = host.now();
      // Another member's page by now, who wrote nothing.
      if (now.me !== me) return;
      const line = stillThere(now.log, message);
      const said = answerLine(answer, refusal, line !== null && newestWords(now.log, line) === words);
      const { composer: written, shown } = host.slot.getState();
      const mine = openEdit(written);
      if (mine?.session !== session) {
        // Cancelled meanwhile. The row shows what came of it, but for a refusal.
        if (answer === "refused" && said !== null) host.notify(said);
        return;
      }
      if (said === null) return endEdit(host.slot, me, mine, true);
      const onScreen = shown && topLayer(written) === mine;
      settle({ state: answer === "unknown" ? "unsure" : "open", said });
      if (!onScreen) host.notify(said, { label: "Show", name: "Show your edit", run: show });
    },
  });
  settle(n === null ? { state: "open", said: SEND_FAILED } : { op: n });
}

/** Cancel, and Escape in the field: the edit ends, and a Save that is not on its way to the room never goes out. */
export function cancelEdit(slot: StoreApi<ChatComposer>, me: string, edit: EditLayer, takeBack: ((n: number) => void) | undefined): void {
  if (edit.state === "saving" && edit.op !== null) takeBack?.(edit.op);
  endEdit(slot, me, edit, false);
}
