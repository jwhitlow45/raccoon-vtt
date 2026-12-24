import { useLayoutEffect, useMemo } from "react";
import { useStore } from "zustand";
import type { LogEntry } from "#shared/model.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { chatComposerSlot, COMPOSER_WAITS, EMPTY_COMPOSER, renamed, unsent } from "./composer.ts";
import { endEdit, followed, openEdit } from "./editSession.ts";

const EMPTY_LOG: LogEntry[] = [];

/**
 * Beside the room's page, so it goes on with Chat closed: it lets go of
 * another member's words, keeps the names of those answered, keeps an open
 * edit with its message, and holds the page's own reload for what it would
 * lose.
 */
export function ChatHold(): null {
  const slot = useScoped(chatComposerSlot);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const members = useRoomView((s) => s.view?.members);
  const log = useRoomView((s) => (s.confirmed ?? s.view)?.log ?? EMPTY_LOG);
  const composer = useStore(slot, (s) => s.composer);
  useLayoutEffect(() => {
    if (me === null) return;
    if (composer !== EMPTY_COMPOSER && composer.writer !== me) return slot.setState({ composer: EMPTY_COMPOSER, focusNext: false });
    const named = members ? renamed(composer, members) : composer;
    const { state, saved } = followed(named, log);
    if (saved) endEdit(slot, me, openEdit(composer)!, true);
    else if (state !== composer) slot.setState({ composer: state });
  }, [slot, me, members, log, composer]);
  const waits = useMemo(() => unsent(composer), [composer]);
  useReloadHold(waits !== null, COMPOSER_WAITS[waits ?? "words"]);
  return null;
}
