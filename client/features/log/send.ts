import type { StoreApi } from "zustand";
import type { LogEntry, Member } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { lineNumber } from "#shared/logRings.ts";
import type { DispatchOptions } from "../../state/store.ts";
import type { OpRefusal, ToastAction } from "../../state/types.ts";
import { CHAT_PANEL } from "../panels.ts";
import { compose, composerOp, givenBack, sentFrom, sentTo, topLayer, whatOf, writtenBy, type ChatComposer, type ComposerLayer, type EditLayer, type ReturnedLayer } from "./composer.ts";

/*
 * Send in Chat, and what became of it. The field empties at the press, and
 * the answer comes later, sometimes hours later from a device without a
 * connection. By then the one it was for may have left the room, and the
 * room refuses it. A refusal of that kind is told nowhere else (state/store.ts
 * isRace), so the words come back from here with what happened.
 */

export type SendHost = {
  readonly slot: StoreApi<ChatComposer>;
  /** The page's member now, and the room as the server last had it. */
  now(): { me: string | null; members: Record<string, Member | undefined>; log: readonly LogEntry[]; seq: number };
  dispatch(op: ClientOp, opts: DispatchOptions): number | null;
  notify(text: string, action: ToastAction): void;
  openChat(id: string): void;
};

/** Each page's own, so an answer that comes late can only bring back the words it is about. */
let lastId = 0;

type Sent = Omit<ReturnedLayer, "kind" | "wentTo" | "waits" | "said">;

function capital(text: string): string {
  return text[0]!.toUpperCase() + text.slice(1);
}

/** Why the room did not take it. `gone` means that one of the `many` it was for is no longer a member. */
export function refusedText(what: string, many: number, refusal: Pick<OpRefusal, "code" | "text"> | undefined): string {
  const why = refusal?.code === "gone" ? (many > 1 ? "One of them left the room." : "They left the room.") : (refusal?.text.replace(/^Not saved\.\s*/, "") ?? "");
  return `${capital(what)} was not sent. ${why}`.trimEnd();
}

/** The connection dropped its answer, and nothing in Chat says that it arrived. */
export function unsureText(what: string): string {
  return `${capital(what)} may not have been sent. Look for it in Chat before you send it again.`;
}

/** Whether the room wrote these words for these people after `since`. */
function arrived(log: readonly LogEntry[], op: ReturnType<typeof composerOp> & object, me: string, since: number): boolean {
  const to = op.op.t === "log.whisper" ? [...op.op.to].sort().join() : "";
  return log.some((e) => e.from === me && e.text === op.op.text && [...(e.to ?? [])].sort().join() === to && lineNumber(e.id) > since);
}

/** Who the words are an answer to, once more when they had come back before. */
function answers(layer: Exclude<ComposerLayer, EditLayer>): Sent["answers"] {
  if (layer.kind === "message") return null;
  return layer.kind === "reply" ? { memberId: layer.memberId, name: layer.name } : layer.answers;
}

/** Sends what `me` has in the field, and empties it. False where it did not go out, and the words are still there. */
export function sendChat(host: SendHost, me: string): boolean {
  const { members, seq } = host.now();
  const composer = writtenBy(host.slot.getState().composer, me);
  const out = composerOp(composer, members, me);
  const layer = topLayer(composer);
  if (!out || layer.kind === "edit") return false;
  const sent: Sent = { id: ++lastId, text: out.op.text, to: sentTo(layer), readers: layer.kind === "reply" ? [layer.memberId] : layer.readers, answers: answers(layer), what: whatOf(layer, members, me) };
  const back = (said: string) => {
    // This page is another member's by now, who must not read them.
    const now = host.now();
    if (now.me !== me) return;
    const { shown } = host.slot.getState();
    compose(host.slot, me, (state) => givenBack(state, { ...sent, said }, now.members));
    if (!shown) host.notify(`${said} The words are back in Chat.`, { label: "Show", name: `Show ${sent.what}`, run: () => host.openChat(CHAT_PANEL) });
  };
  const n = host.dispatch(out.op, {
    quiet: true,
    onAnswer: (answer, refusal) => {
      if (answer === "refused") back(refusedText(sent.what, out.op.t === "log.whisper" ? out.op.to.length : 0, refusal));
      else if (answer === "unknown" && !arrived(host.now().log, out, me, seq)) back(unsureText(sent.what));
    },
  });
  if (n === null) return false;
  compose(host.slot, me, (state) => sentFrom(state, out.key));
  return true;
}
