import { useEffect, useRef, useState } from "react";
import { newestWords } from "#shared/chatEdits.ts";
import type { LogEntry } from "#shared/model.ts";
import { useScoped } from "../../state/scope.ts";
import type { ToastAction } from "../../state/types.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { CHAT_PANEL } from "../panels.ts";
import { chatComposerSlot, compose, replying } from "./composer.ts";
import { personName } from "./format.ts";
import { editedWhispersTo, latestLogId, newWhispersTo, unreadCount, whisperToastText } from "./unread.ts";
import { waitingWhispersSlot, whispersWait } from "./waiting.ts";

const EMPTY_LOG: LogEntry[] = [];

/** The last entry this member saw in Chat on this device, so a reload keeps what is unread. */
function seenKey(roomId: string, memberId: string): string {
  return `rvtt.logSeen.${roomId}.${memberId}`;
}

function readSeen(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSeen(key: string, id: string | null): void {
  if (id === null) return;
  try {
    localStorage.setItem(key, id);
  } catch {
    // Storage blocked: the count still works for this page load.
  }
}

/**
 * Chat's unread count for the Room page's buttons, and a toast for each
 * whisper to this member that arrives while Chat is not showing
 * (unread.ts), with Reply for an answer to whoever sent it, and to nobody
 * else. "View as a player" sends nothing, so there it has none. While Chat
 * shows, a whisper waits in Chat instead until it has been in view
 * (waiting.ts), so it is told in one place and never in both.
 * `logVisible` is whether Chat is on screen now: a phone's Chat sheet, or
 * the side panel's Chat tab.
 */
export function useLogUnread(logVisible: boolean): number {
  // What the server wrote, and never this device's own message on its way: that borrows an id a whisper may come in under, which a cursor past it would then skip. A view as a player has no other log than its own.
  const log = useRoomView((s) => (s.confirmed ?? s.view)?.log ?? EMPTY_LOG);
  const loaded = useRoomView((s) => s.view !== null);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const roomId = useRoomView((s) => s.roomId);
  const members = useRoomView((s) => s.view?.members);
  const ui = useRoomUi();
  const slot = useScoped(chatComposerSlot);
  const waits = useScoped(waitingWhispersSlot);
  const preview = usePreview() !== null;
  const latest = latestLogId(log);
  const key = me ? seenKey(roomId, me) : null;
  const [seen, setSeen] = useState<{ key: string; id: string | null } | null>(null);
  /** The newest entry already checked for whispers. Undefined until the first snapshot. */
  const checked = useRef<string | null | undefined>(undefined);

  // The first look with the state loaded: everything before it counts as
  // seen, unless this device remembers reading less.
  useEffect(() => {
    if (!loaded || !key || seen?.key === key) return;
    setSeen({ key, id: readSeen(key) ?? latest });
    checked.current = latest;
  }, [loaded, key, seen, latest]);

  useEffect(() => {
    if (!logVisible || !key || !seen || seen.id === latest) return;
    setSeen({ key, id: latest });
    writeSeen(key, latest);
  }, [logVisible, key, seen, latest]);

  // Only a new log toasts, never Chat closing or a member's rename, so
  // the rest is read through a ref.
  const now = useRef({ me, logVisible, members, ui, slot, preview });
  now.current = { me, logVisible, members, ui, slot, preview };
  useEffect(() => {
    const { me, logVisible, members = {}, ui, slot, preview } = now.current;
    if (!me || checked.current === undefined) return;
    const fresh = newWhispersTo(log, checked.current, me);
    // A toast still up says what its whisper says now, with Chat open too.
    for (const entry of editedWhispersTo(log, checked.current, me)) ui.rewordToast(entry.id, whisperToastText(entry, members));
    checked.current = latestLogId(log);
    if (logVisible) return whispersWait(waits, me, fresh);
    const replyTo = (from: string): ToastAction => {
      const name = personName(members, from);
      return {
        label: "Reply",
        name: `Reply to ${name}`,
        mark: `reply:${from}`,
        yields: true,
        run() {
          // This page may have come back as another member since, to whom nobody whispered.
          if (now.current.me !== me) return;
          compose(slot, me, (s) => replying(s, from, name), true);
          ui.openPanel(CHAT_PANEL);
        },
      };
    };
    // One that comes with its edit, as after a while offline, has the newest words at once.
    for (const entry of fresh) ui.notify(whisperToastText({ ...entry, text: newestWords(log, entry) }, members), "info", undefined, preview || entry.from === undefined ? undefined : replyTo(entry.from), entry.id);
  }, [log]);

  return seen && me && !logVisible ? unreadCount(log, seen.id, me) : 0;
}
