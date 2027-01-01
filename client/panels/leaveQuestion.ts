import { unsavedChanges } from "../lib/chunkLoad.ts";
import type { ReloadHold, RoomView } from "../state/types.ts";

/** What leaving the room now would cut short or lose. */
export type Leaving = {
  /** A PDF is on its way. */
  pdf: boolean;
  unsavedEncounter: boolean;
  /**
   * The room as this page has it, for the changes made here that the server
   * has not answered. Leaving drops the ones still waiting to go, and they
   * wait on an open connection too, for the send budget or a retry.
   */
  room: Pick<RoomView, "pending" | "idsSettling">;
  /** How many of those this device keeps past the page (features/edits/kept.ts onDevice). */
  kept: number;
  /** The rest of what holds the page's own reload, which would lose the same (state/store.ts reloadHolds). */
  holds: readonly ReloadHold[];
};

/** "a", "a and b", "a, b and c". */
const listed = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/**
 * What Leave room asks first, for what leaving would cut short or lose, or
 * null to leave at once. A chat message half typed asks nothing: it is
 * soon typed again, and asking over every word in the box would teach the
 * hand to press Leave anyway unread. Nor does a hold that leaving the room
 * loses nothing of, as where the DM is, whose scene is saved.
 */
export function leaveQuestion(on: Leaving): string | null {
  const waiting = toAsk(on.holds).filter((h) => typeof h === "object");
  const toDo = waiting.map((h) => h.until);
  const typed = on.holds.includes("typed");
  const unsaved = unsavedChanges(on.room);
  // A PDF holds as an upload too, and has words of its own.
  const upload = !on.pdf && on.holds.includes("upload");
  const facts = [
    // The PDF's own words (docs/design/design-v1-pdf-handouts.md 4.1.6).
    on.pdf && "a PDF is still uploading",
    upload && "a file is still uploading",
    on.unsavedEncounter && "your encounter has changes you haven't saved",
    unsaved > 0 && (unsaved === 1 ? "1 change you made isn't saved yet" : `${unsaved} changes you made aren't saved yet`),
    toDo.length > 0 && `you still have to ${listed(toDo)}`,
    typed && "something you typed or picked isn't sent yet",
  ].filter((fact) => fact !== false);
  if (facts.length === 0) return null;
  const kept = Math.min(on.kept, unsaved);
  const gone = unsaved - kept;
  const goneChange = kept > 0 ? "one of the changes" : "the change";
  const lost = [upload && "the upload", on.unsavedEncounter || gone > 1 ? "the changes" : gone === 1 && goneChange, ...waiting.map((h) => h.loses ?? false), (waiting.some((h) => h.loses === undefined) || typed) && "what you typed or picked"].filter((part) => part !== false);
  // Beside changes that are lost, the words tell the kept ones apart.
  const keptChanges = gone > 0 || on.unsavedEncounter ? `${kept === 1 ? "the change" : `${kept} changes`} to a text or list` : kept === 1 ? "the change" : "the changes";
  const device = [
    kept > 0 && `keeps ${keptChanges} for when you come back`,
    on.pdf && `offers to remove ${lost.length > 0 || kept > 0 ? "the PDF's" : "its"} pages next time`,
  ].filter((part) => part !== false);
  const said = facts.length > 1 ? `${facts.slice(0, -1).join(", ")}, and ${facts.at(-1)}` : facts[0]!;
  const after = lost.length === 0 ? `This device ${listed(device)}.` : `You lose ${listed(lost)}${device.length > 0 ? `, and this device ${listed(device)}` : ""}.`;
  return `${said[0]!.toUpperCase()}${said.slice(1)}. Leave anyway? ${after}`;
}

/** What a person still has to do here that Leave room asks about: no chat message, and nothing that leaving loses nothing of. */
const toAsk = (holds: readonly ReloadHold[]) => holds.filter((h) => typeof h !== "object" || (!h.place && !h.chat));

/**
 * Whether leaving now would lose something that the question, put over
 * `asked`, did not name. What has ended or been saved since is no reason to
 * ask again.
 */
export function losesMore(now: Leaving, asked: Leaving): boolean {
  const gone = (on: Leaving) => unsavedChanges(on.room) - on.kept;
  const name = (h: ReloadHold) => (typeof h === "object" ? h.until : h);
  const named = new Set(asked.holds.map(name));
  return (now.pdf && !asked.pdf) || (now.unsavedEncounter && !asked.unsavedEncounter) || gone(now) > gone(asked) || toAsk(now.holds).some((h) => !named.has(name(h)));
}
