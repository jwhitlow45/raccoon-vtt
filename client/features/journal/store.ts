import { useMemo, useState, useSyncExternalStore } from "react";
import { createStore } from "zustand/vanilla";
import type { JournalPage } from "#shared/model.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { markSeen, parseSeen, seenKey, unreadPageIds, type SeenPages } from "./unread.ts";

/**
 * The page the Journal panel shows, per Room page (state/scope.ts), so a
 * tap on a map pin can open its page in the panel (features/pins), and
 * "view as a player" keeps its own.
 */
export const journalSlot = scopeSlot(() => createStore<{ pageId: string | null }>(() => ({ pageId: null })));

/*
 * Which pages this device has read, shared by the panel's buttons and the
 * panel itself so a page read in one clears the dot in the other at once.
 * Local storage can be blocked or full, and a dot that comes back after a
 * reload is a small loss, so every read and write may fail.
 */
const seenCache = new Map<string, SeenPages>();
const listeners = new Set<() => void>();

function readSeen(key: string): SeenPages {
  let seen = seenCache.get(key);
  if (seen) return seen;
  try {
    seen = parseSeen(localStorage.getItem(key));
  } catch {
    seen = {};
  }
  seenCache.set(key, seen);
  return seen;
}

function writeSeen(key: string, seen: SeenPages): void {
  seenCache.set(key, seen);
  try {
    localStorage.setItem(key, JSON.stringify(seen));
  } catch {
    // Remembered for this page load only.
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: Readonly<Record<string, JournalPage>> = {};
const NONE: SeenPages = {};

/**
 * What a preview remembers of the Journal, for as long as it is open
 * (docs/design/design-v1-audience-previews.md 7): the pages read in it, none
 * as it opens, and the folders once one is folded in it. Kept apart from
 * this device's own, or the next look would show as read what its player
 * has not opened, and the DM's Journal would fold with it.
 */
const lookSlot = scopeSlot(() => createStore<{ seen: SeenPages; collapsed: ReadonlySet<string> | null }>(() => ({ seen: NONE, collapsed: null })));

/** The pages a player has read, by this device or within this preview: as drawn, as they are now, and a way to keep more. A DM has none. */
function useSeen(): { player: boolean; seen: SeenPages; now(): SeenPages; keep(seen: SeenPages): void } {
  const roomId = useRoomView((s) => s.roomId);
  const you = useRoomView((s) => s.you);
  const preview = usePreview() !== null;
  const look = useScoped(lookSlot);
  const key = you && you.role === "player" ? seenKey(roomId, you.memberId) : null;
  const now = () => (key === null ? NONE : preview ? look.getState().seen : readSeen(key));
  const seen = useSyncExternalStore(preview ? look.subscribe : subscribe, now);
  return { player: key !== null, seen, now, keep: (next) => (key === null ? undefined : preview ? look.setState({ seen: next }) : writeSeen(key, next)) };
}

/**
 * A player's unread pages and a way to mark one read. A DM writes the pages
 * and has nothing to catch up on, so a DM's set is always empty.
 */
export function useJournalSeen(): { unread: ReadonlySet<string>; seen: SeenPages; markRead(page: JournalPage): void } {
  const pages = useRoomView((s) => s.view?.journal ?? EMPTY);
  const { player, seen, now, keep } = useSeen();
  const unread = useMemo(() => (player ? unreadPageIds(pages, seen) : new Set<string>()), [player, pages, seen]);
  return {
    unread,
    seen,
    markRead(page) {
      if (!player) return;
      const before = now();
      const next = markSeen(before, page, pages);
      if (JSON.stringify(next) !== JSON.stringify(before)) keep(next);
    },
  };
}

/**
 * How many pages a player has not read, for the Journal's button. It reads
 * the count alone, so the Room page that shows it draws nothing when a page
 * changes and the count stays the same, as a DM's always does.
 */
export function useJournalUnread(): number {
  const { player, seen } = useSeen();
  const [count] = useState(unreadCounter);
  return useRoomView((s) => (player ? count(s.view?.journal ?? EMPTY, seen) : 0));
}

/** The unread count, worked out again only when the pages or the pages read change, since the store asks on every change. */
export function unreadCounter(): (pages: Readonly<Record<string, JournalPage>>, seen: SeenPages) => number {
  let last: { pages: Readonly<Record<string, JournalPage>>; seen: SeenPages; n: number } | null = null;
  return (pages, seen) => {
    if (last !== null && last.pages === pages && last.seen === seen) return last.n;
    last = { pages, seen, n: unreadPageIds(pages, seen).size };
    return last.n;
  };
}

/** Folded folders in the Journal, remembered per room on this device only, as the Scenes panel remembers its own. */
function collapsedKey(roomId: string): string {
  return `rvtt.journalFoldersCollapsed.${roomId}`;
}

/** The Journal's folded folders and a way to fold or open one. A preview opens as this device's Journal is folded, and folds only its own. */
export function useCollapsedFolders(): { collapsed: ReadonlySet<string>; toggle(folder: string): void } {
  const roomId = useRoomView((s) => s.roomId);
  const preview = usePreview() !== null;
  const look = useScoped(lookSlot);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => look.getState().collapsed ?? readCollapsedFolders(roomId));
  return {
    collapsed,
    toggle(folder) {
      const next = new Set(collapsed);
      if (!next.delete(folder)) next.add(folder);
      setCollapsed(next);
      if (preview) look.setState({ collapsed: next });
      else writeCollapsedFolders(roomId, next);
    },
  };
}

function readCollapsedFolders(roomId: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(collapsedKey(roomId)) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function writeCollapsedFolders(roomId: string, folders: ReadonlySet<string>): void {
  try {
    localStorage.setItem(collapsedKey(roomId), JSON.stringify([...folders]));
  } catch {
    // Remembered for this page load only.
  }
}
