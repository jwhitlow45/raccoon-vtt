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
 * before (CARRY_MS), and a closed gate empties it.
 */
function Voice(props: { channel: Exclude<Channel, "tool"> }) {
  const announcer = useScoped(announcerSlot);
  const speech = useScoped(speechRootsSlot);
  const top = useSyncExternalStore(speech.subscribe, speech.top, speech.top);
  const status = useModalSlot("status");
  const target = top === null ? null : status !== null && top.contains(status) ? status : top;
  const [said, setSaid] = useState({ key: 0, text: "" });
  const [speaksIn, setSpeaksIn] = useState(target);
  if (speaksIn !== target) {
    setSpeaksIn(target);
    setSaid((was) => ({ key: was.key + 1, text: "" }));
  }
  const last = useRef({ text: "", at: 0 });
  useEffect(
    () =>
      announcer.listen(props.channel, (next) => {
        last.current = { text: next.text, at: Date.now() };
        setSaid((was) => ({ key: was.key + 1, text: next.text }));
      }),
    [announcer, props.channel],
  );
  // In an effect, once the region stands empty in its new place, so the words arrive as a change there.
  useEffect(() => {
    const { text, at } = last.current;
    if (props.channel === "alert" && text !== "" && Date.now() - at < CARRY_MS) setSaid((was) => ({ key: was.key + 1, text }));
  }, [target, props.channel]);
  const region =
    props.channel === "alert" ? (
      <div role="alert" data-rvtt-alert-voice="" style={VISUALLY_HIDDEN}>
        <span key={said.key}>{said.text}</span>
      </div>
    ) : (
      // Its attribute stays the toasts' one, which the e2e runs read it by: toasts speak here with the room's other news.
      <div role="status" data-rvtt-toast-status="" data-rvtt-voice="" style={VISUALLY_HIDDEN}>
        <span key={said.key}>{said.text}</span>
      </div>
    );
  return target ? createPortal(region, target) : region;
}
