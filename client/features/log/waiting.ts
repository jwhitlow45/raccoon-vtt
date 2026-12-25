import { createStore, type StoreApi } from "zustand";
import type { LogEntry, Member } from "#shared/model.ts";
import { scopeSlot } from "../../state/scope.ts";
import { personName } from "./format.ts";
import { newWhispersTo } from "./unread.ts";

/**
 * Whispers to this page's member that came while Chat was on screen, where
 * no notice tells of them (useLogUnread.ts), and that have not been in its
 * view yet: the reader was further up, or at a message being edited. Chat
 * names them over its field until they have been.
 *
 * Only their ids and whose page it was. The sender and the words are read
 * from this member's own log each time, so another member who takes over
 * the page is told of none.
 */
export type WaitingWhispers = { readonly me: string | null; readonly ids: readonly string[] };

const NONE: WaitingWhispers = { me: null, ids: [] };
const NO_LINES: readonly LogEntry[] = [];

export const waitingWhispersSlot = scopeSlot<StoreApi<WaitingWhispers>>(() => createStore(() => NONE));

export function whispersWait(slot: StoreApi<WaitingWhispers>, me: string, fresh: readonly LogEntry[]): void {
  if (fresh.length === 0) return;
  slot.setState((s) => ({ me, ids: [...(s.me === me ? s.ids : []), ...fresh.map((e) => e.id)] }));
}

export function whispersSeen(slot: StoreApi<WaitingWhispers>, seen: ReadonlySet<string>): void {
  if (seen.size > 0) slot.setState((s) => ({ me: s.me, ids: s.ids.filter((id) => !seen.has(id)) }));
}

/** The lines of those that wait for `me`, oldest first. */
export function waitingFor(log: readonly LogEntry[], waits: WaitingWhispers, me: string): readonly LogEntry[] {
  if (waits.me !== me || waits.ids.length === 0) return NO_LINES;
  const ids = new Set(waits.ids);
  return newWhispersTo(log, null, me).filter((e) => ids.has(e.id));
}

/** What the button to them reads: the sender as the whisper's own row names them, never its words. */
export function waitingText(waiting: readonly LogEntry[], members: Readonly<Record<string, Member | undefined>>): string {
  return waiting.length === 1 ? `Whisper from ${personName(members, waiting[0]!.from)}` : `${waiting.length} whispers`;
}

/** Which of them a look at the list found out of its view, whether the oldest is above it, and what a screen reader hears. */
export type OutOfView = { readonly ids: readonly string[]; readonly up: boolean; readonly said: string };

export const ALL_SEEN: OutOfView = { ids: [], up: false, said: "" };

/** The button's name, with the way its arrow points. */
export function waitingPlace(waiting: readonly LogEntry[], members: Readonly<Record<string, Member | undefined>>, up: boolean): string {
  return `${waitingText(waiting, members)}, further ${up ? "up" : "down"}`;
}

/** After a look that found `left` out of view. It is said once as a whisper comes, not as another is read or the reader moves past it. */
export function outOfView(was: OutOfView, left: readonly LogEntry[], up: boolean, members: Readonly<Record<string, Member | undefined>>): OutOfView {
  if (left.length === 0) return ALL_SEEN;
  const ids = left.map((e) => e.id);
  const came = ids.some((id) => !was.ids.includes(id));
  if (!came && ids.length === was.ids.length && up === was.up) return was;
  return { ids, up, said: came ? `${waitingPlace(left, members, up)}.` : ids.length === was.ids.length ? was.said : "" };
}
