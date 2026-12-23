import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { speechRootsSlot } from "../../lib/modalDialog.ts";
import { useModalSlot } from "../../pages/modalSlot.tsx";
import { useScoped } from "../../state/scope.ts";
import { usePreview } from "../dm/previewContext.ts";
import { announcerSlot, type Channel } from "./service.ts";
import { useAnnounceHost } from "./useAnnouncer.ts";

/**
 * The room's spoken updates (fresh-eyes announce A1, A9): the reader of the
 * room store and the two voices that speak from the innermost open modal.
 * Mounted beside the Room page, above its gates, so the reader's baseline
 * lasts through a blackout. "View as a player" runs no reader: its words
 * would be the DM's, said into the preview (D-261222-029). Its own toasts
 * still speak in its own room voice, as they did before.
 */
export function Announcements() {
  const preview = usePreview();
  if (preview !== null) return <Voice channel="room" />;
  return <Host />;
}

function Host() {
  useAnnounceHost();
  return (
    <>
      <Voice channel="room" />
      <Voice channel="alert" />
    </>
  );
}

/**
 * How long after an alert was said a move of its region says it again in
 * the new place. What drops a character often opens or closes a modal in
 * the same moment: a fall ends concentration, whose card held the alerts
 * open over the screen, and a very short sheet comes back with the room
 * after a blackout. The region the words were just put in then goes before
 * a screen reader reads it. Short, so a modal the reader closes themselves
 * does not repeat what they heard in it.
 */
const CARRY_MS = 250;

/**
 * One channel's hidden live region, polite for the room and assertive for
 * the alert. One node per utterance, so words that repeat are said again.
 * Behind a modal the room is inert and its regions are not heard, so the
 * region renders inside the topmost open modal: a dialog's own root, or the
 * very short sheet's status place (pages/modalSlot.tsx). A new place starts
 * empty, so a move says nothing again, but for an alert said a moment
 * before (CARRY_MS) and for room news no reader could hear, because its
 * place closed in the very moment that brought the words. A closed gate
 * empties it, and so does the time words stand (service.ts KEPT_MS).
 */
function Voice(props: { channel: Exclude<Channel, "tool"> }) {
  const announcer = useScoped(announcerSlot);
  const speech = useScoped(speechRootsSlot);
  const top = useSyncExternalStore(speech.subscribe, speech.top, speech.top);
  const status = useModalSlot("status");
  const target = top === null ? null : status !== null && top.contains(status) ? status : top;
  const [said, setSaid] = useState({ key: 0, text: "", n: 0 });
  const [speaksIn, setSpeaksIn] = useState(target);
  if (speaksIn !== target) {
    setSpeaksIn(target);
    setSaid((was) => ({ ...was, key: was.key + 1, text: "" }));
  }
  const last = useRef({ text: "", at: 0, n: 0 });
  /** The newest message the region has held while it could be heard. */
  const placed = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      announcer.listen(props.channel, (next) => {
        last.current = { text: next.text, at: Date.now(), n: next.n };
        setSaid((was) => ({ key: was.key + 1, text: next.text, n: next.n }));
      }),
    [announcer, props.channel],
  );
  useEffect(() => {
    // A dialog that closes in the render that brought it words takes them with it: by now it is gone or closed, and another place is topmost.
    if (said.text !== "" && box.current?.isConnected && speech.top() === top) placed.current = said.n;
  }, [said, speech, top]);
  // In an effect, once the region stands empty in its new place, so the words arrive as a change there.
  useEffect(() => {
    const { text, at, n } = last.current;
    if (text === "") return;
    const words = props.channel === "alert" ? (Date.now() - at < CARRY_MS ? text : "") : placed.current === n ? "" : announcer.again();
    if (words !== "") setSaid((was) => ({ key: was.key + 1, text: words, n }));
  }, [target, props.channel, announcer]);
  const region =
    props.channel === "alert" ? (
      // Not role="alert": the region stands empty in each dialog that opens, and some readers say "alert" when such an element arrives. These two make the words as urgent.
      <div ref={box} aria-live="assertive" aria-atomic="true" data-rvtt-alert-voice="" style={VISUALLY_HIDDEN}>
        <span key={said.key}>{said.text}</span>
      </div>
    ) : (
      // Its attribute stays the toasts' one, which the e2e runs read it by: toasts speak here with the room's other news.
      <div ref={box} role="status" data-rvtt-toast-status="" data-rvtt-voice="" style={VISUALLY_HIDDEN}>
        <span key={said.key}>{said.text}</span>
      </div>
    );
  return target ? createPortal(region, target) : region;
}
