import { useEffect } from "react";
import { ReloadButton } from "../components/LoadBoundary.tsx";
import { Notice } from "../components/Notice.tsx";
import { theme } from "../lib/theme.ts";
import { announcerSlot } from "../features/announce/service.ts";
import { useLayoutSize } from "../features/device/layout.ts";
import { SHORT_LANDSCAPE_MAX } from "../features/encounter/band.ts";
import { useRoomReload } from "../state/roomReload.ts";
import { useScoped } from "../state/scope.ts";
import type { ReloadHeld } from "../state/types.ts";
import { useRoomView } from "../state/view.ts";
import { useLasting } from "./lasting.ts";
import { inModal, useModalSlot } from "./modalSlot.tsx";

/** What the notice says for what holds the page. */
export function updateWaits(held: ReloadHeld): string {
  const until = held === "upload" ? "your upload is done" : held === "typed" ? "you send or clear what you typed" : `you ${held.until}`;
  return `RaccoonVTT was updated. This page reloads once ${until}.`;
}

/**
 * The lasting notice of a page that waits to reload for an update, since a
 * form on it has something in it or an upload runs (state/reloadHold.ts),
 * with Reload now for a person who would rather not wait. It goes as the
 * wait ends, and the reload's own note takes its place. Unsaved changes, a
 * press or a drag, and View as a player hold the reload too, but the first
 * two are over in a moment and the last covers the page, so none shows it.
 *
 * It says itself to a screen reader once, through the announcer, however
 * often what holds the page comes and goes (D-261223-151), so the box is no
 * live region.
 */
export function UpdateNotice() {
  const held = useRoomView((s) => (s.updateWaiting === true && s.viewingAs !== true ? (s.reloadHeld ?? null) : null));
  const room = useRoomReload();
  const announcer = useScoped(announcerSlot);
  const slot = useModalSlot("quiet");
  const compact = useLayoutSize().height < SHORT_LANDSCAPE_MAX;
  useLasting(held !== null);
  useEffect(() => {
    if (held) announcer.say([{ key: "update-waits", text: updateWaits(held), channel: "room", kind: "notice" }]);
  }, [announcer, held]);
  if (!held) return null;
  return inModal(
    <Notice float compact={compact} wraps style={{ pointerEvents: "auto", width: "100%", maxWidth: theme.layout.notice }} action={<ReloadButton {...room} label="Reload now" waits />}>
      {updateWaits(held)}
    </Notice>,
    slot,
  );
}
