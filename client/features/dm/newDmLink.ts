import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { api, ApiError } from "../../lib/api.ts";
import { askBeforeClose } from "../../lib/useCloseAsks.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomView } from "../../state/view.ts";
import { usePreview } from "./previewContext.ts";

/** What the page's reload for an update waits for, and what Leave room asks about, until the link is saved. */
const HOLD = { until: "save the new DM link", loses: "the link" } as const;
/** The same for a link of a room this tab left by Back. Leaving the room it is in now loses nothing of it, so Leave room asks nothing. */
const HOLD_ELSEWHERE = { until: "go back to your other room and save its new DM link", place: true } as const;

/** What the server answers a replacement with: the new link's path, and a number that is higher for each link of the room. */
export type MadeDmLink = { path: string; revision: number };
/** A replacement of a room's DM link: asked for, refused with why, or made. One that failed keeps the revision the room had `before` it, since the server may have made the link and only its answer was lost, and then the newest revision its words have taken in. */
export type NewDmLink = { at: "asked" } | { at: "refused"; why: string; before?: number } | ({ at: "made" } & MadeDmLink);

/**
 * The DM links this browser tab is replacing or has replaced, by room, each
 * until the DM says it is saved. The server gives a new link out once, and
 * by then it has signed every other DM device out, so one lost here locks
 * the co-DMs out. They are the tab's and not the room page's: the panel may
 * be shut while the server answers, the browser's Back leaves the room
 * without a question, and coming back shows the link again. Kept in memory
 * alone, since each is the key to its room.
 *
 * A link is kept only while the server says that it is its room's link and
 * that this device is a DM there (readDmDevices). Nothing in the app could
 * let go of any other, and it would hold the page's updates for good.
 */
const links = createStore<Readonly<Record<string, NewDmLink>>>(() => ({}));
/** The replacements under way, each with the newest revision another tab told of meanwhile. */
const asked = new Map<string, { link: NewDmLink; newest: number; done: Promise<boolean> }>();
let stopWatching: (() => void) | null = null;

/** Whether losing it now would cost the DM the link. One asked for counts, since the server may have made it already. */
const unsaved = (link: NewDmLink | null | undefined): boolean => link?.at === "asked" || link?.at === "made";

/** The link this tab keeps for a room, whatever has come of it. */
export const newDmLinkOf = (roomId: string): NewDmLink | null => links.getState()[roomId] ?? null;

function put(roomId: string, link: NewDmLink | null): void {
  const { [roomId]: _was, ...others } = links.getState();
  links.setState(link === null ? others : { ...others, [roomId]: link }, true);
  doubts.setState({ [roomId]: null });
  if (!unsaved(link)) {
    locks.get(roomId)?.letGo();
    locks.delete(roomId);
  } else if (!locks.has(roomId)) locks.set(roomId, takeLock(roomId));
  if (Object.values(links.getState()).some(unsaved)) stopWatching ??= watch();
  else {
    stopWatching?.();
    stopWatching = null;
  }
}

/** While a link is unsaved the browser asks before the tab closes, and the tab looks at it again each time it comes to the front: a room that was deleted or replaced its link meanwhile tells only its own pages. */
function watch(): () => void {
  const stopAsking = askBeforeClose();
  const stopLooking = whenShown(lookAtDmLinks);
  return () => {
    stopAsking();
    stopLooking();
  };
}

/** Runs `look` each time this tab comes to the front, until what it returns is called. */
function whenShown(look: () => void): () => void {
  const shown = () => {
    if (!document.hidden) look();
  };
  window.addEventListener("focus", shown);
  document.addEventListener("visibilitychange", shown);
  return () => {
    window.removeEventListener("focus", shown);
    document.removeEventListener("visibilitychange", shown);
  };
}

const CHANNEL = "raccoon.dmLink";
/** Said where a kept link was, once another tab of this browser has replaced it. */
const REPLACED_ELSEWHERE = "The DM link was replaced again in another tab. The one made here no longer works.";
/** Said where a link was asked for in vain, once another tab was handed a newer one. It gives no advice: replacing that one would end a link the DM may have saved. */
const MADE_ELSEWHERE = "The DM link was replaced in another tab. That one is the room's now.";
/** Said where a link was asked for and the answer was lost, once the server names a newer one that no other tab was handed. */
const LOST = "The DM link was replaced, but the new one did not reach this page. The old one no longer works. Replace it again for a new link.";
/** Said where a kept link was, once the server counts from before it. */
const RESTORED = "The server went back to an earlier copy of this room. The DM link made here no longer works.";

/** What one tab tells the others of a room: the revision of its new link, or none where a tab took or let go of the room's lock. Never the link. */
type Word = { room: string; revision?: number };
let tabs: BroadcastChannel | null | undefined;

/**
 * The browser's other tabs. They share its sign-in, which a replacement
 * leaves signed in, so a message is the quickest way for one of them to
 * learn that the link it keeps may have ended. Two tabs can replace at the
 * same moment, and then the answers and these messages come in any order, so
 * only word of a higher revision puts a link in doubt.
 */
function otherTabs(): BroadcastChannel | null {
  if (tabs !== undefined) return tabs;
  tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  if (tabs) {
    tabs.onmessage = ({ data }: MessageEvent<Word>) => {
      if (data.revision !== undefined) heard(data.room, data.revision);
      void lookForDmLink(data.room);
    };
    // Node, where the unit tests load this file, keeps a process alive while a channel is open.
    (tabs as { unref?: () => void }).unref?.();
  }
  return tabs;
}

/** The revision a link here goes by: its own, or the newest that the words in its place have taken in. Words that hold whatever comes later have none. */
const revisionOf = (link: NewDmLink | null): number | undefined => (link?.at === "made" ? link.revision : link?.at === "refused" ? link.before : undefined);

/** The links that may have ended, by room, each marked so until the server has said. Every new doubt is an object of its own, so an answer from before it can't settle it. */
const doubts = createStore<Readonly<Record<string, object | null>>>(() => ({}));
const doubt = (roomId: string, on = true): void => doubts.setState({ [roomId]: on && newDmLinkOf(roomId)?.at === "made" ? {} : null });
/** Whether this tab's link of a room may have ended, and the server is still to say. */
export const isDmLinkInDoubt = (roomId: string): boolean => (doubts.getState()[roomId] ?? null) !== null;

/** Another tab was handed a link of this revision, which only such a tab says. That a link here has ended is the server's to say, since its word may be older than a restored database. In place of words it may come after the device list, which named the same link. */
function heard(roomId: string, revision: number): void {
  const under = asked.get(roomId);
  if (under) under.newest = Math.max(under.newest, revision);
  const link = newDmLinkOf(roomId);
  const own = revisionOf(link) ?? Infinity;
  if (link?.at === "made" && own < revision) {
    doubt(roomId);
    look(roomId);
  }
  if (link?.at === "refused" && (own < revision || (own === revision && link.why === LOST))) put(roomId, { at: "refused", why: MADE_ELSEWHERE, before: revision });
}

/**
 * The browser's lock for a room's new link. A tab shares it from the confirm
 * until the link is saved. Signing this device out needs it alone, so it
 * can't happen under a link that any tab keeps, also one the browser has put
 * to sleep, which would answer no message. A tab that closes or crashes
 * loses it. A page over plain HTTP has no locks, and another tab can sign
 * the device out there.
 */
const lockOf = (roomId: string) => `${CHANNEL}.${roomId}`;
const locks = new Map<string, { held: Promise<void>; letGo(): void }>();
const browserLocks = (): LockManager | null => ("locks" in navigator ? navigator.locks : null);

function takeLock(roomId: string): { held: Promise<void>; letGo(): void } {
  const manager = browserLocks();
  if (!manager) return { held: Promise.resolve(), letGo() {} };
  let letGo = () => {};
  const until = new Promise<void>((done) => (letGo = done));
  const changed = () => {
    otherTabs()?.postMessage({ room: roomId } satisfies Word);
    void lookForDmLink(roomId);
  };
  const held = new Promise<void>((granted) => {
    manager
      .request(lockOf(roomId), { mode: "shared" }, () => {
        granted();
        changed();
        return until;
      })
      // A browser that refuses the lock is as one without.
      .then(changed, () => granted());
  });
  return { held, letGo };
}

/** Whether another tab of this browser keeps a new link, by room, as this tab last looked. */
const elsewhere = createStore<Readonly<Record<string, boolean>>>(() => ({}));

/** Looks whether another tab keeps a new link of the room, and hears from then on when that changes. */
export async function lookForDmLink(roomId: string): Promise<void> {
  otherTabs();
  const held = (await browserLocks()?.query())?.held ?? [];
  elsewhere.setState({ [roomId]: !unsaved(newDmLinkOf(roomId)) && held.some((lock) => lock.name === lockOf(roomId)) });
}

/** Signs this device out by `go`, unless a tab of the browser keeps a new link of the room. A replacement confirmed meanwhile waits for it, and the server then refuses that one. */
export async function signOutUnlessDmLink(roomId: string, go: () => Promise<void>): Promise<void> {
  const manager = browserLocks();
  if (!manager) return go();
  await manager.request(lockOf(roomId), { ifAvailable: true }, (lock) => (lock ? go() : lookForDmLink(roomId)));
}

/** How long to wait before the list is asked for again, each time it is answered that this browser is not signed in. Another tab that claims DM renews the sign-in, and a request made before the answer to that is in goes out with the old one. */
const RENEWAL_MS = [250, 500, 1_000, 2_000, 4_000];
const isCode = (err: unknown, codes: readonly (string | undefined)[]): boolean => err instanceof ApiError && codes.includes(err.code);

/** What stands in the place of a link, or of the words there, if the room's link has this revision, or if this device is no DM there and sees none (null). Undefined where that speaks against nothing. A server older than this page names none. */
function instead(link: NewDmLink | null, revision: number | null | undefined): NewDmLink | null | undefined {
  const own = revisionOf(link);
  if (link === null || link.at === "asked" || revision === undefined) return undefined;
  if (revision === null) return null;
  if (own === undefined || own === revision) return undefined;
  if (link.at === "made") return { at: "refused", why: own < revision ? REPLACED_ELSEWHERE : RESTORED };
  return own < revision ? { at: "refused", why: LOST, before: revision } : null;
}

/**
 * The room's DM devices. The answer names the revision of its DM link too,
 * so a link this tab keeps goes here where another has taken its place, and
 * where the server no longer takes this device for a DM of the room. The
 * words that stand in place of a link follow it too.
 *
 * A link that works and is lost locks people out, and one shown after its
 * end costs a press. So an answer speaks only about what stood here when it
 * was asked for, and ends that only once a second one, asked for after it,
 * says the same. Until then the link is in doubt and marked so, as it is while
 * this browser is not signed in. Where the list can't be read, all stays.
 */
export async function readDmDevices(roomId: string): ReturnType<typeof api.listDmDevices> {
  let waits = 0;
  let against: NewDmLink | null = null;
  for (;;) {
    const was = newDmLinkOf(roomId);
    const inDoubt = doubts.getState()[roomId];
    let list: Awaited<ReturnType<typeof api.listDmDevices>> | null = null;
    let no: unknown = null;
    try {
      list = await api.listDmDevices(roomId);
    } catch (err) {
      no = err;
    }
    if (isCode(no, ["no_session"])) {
      doubt(roomId);
      const wait = RENEWAL_MS[waits++];
      if (wait === undefined) throw no;
      await new Promise<void>((done) => setTimeout(done, wait));
      continue;
    }
    const now = newDmLinkOf(roomId);
    if (now !== was && now !== null && now.at !== "asked") continue;
    const gone = isCode(no, ["no_access", "dm_only", "room_not_found"]);
    const next = now === was && (list || gone) ? instead(was, list ? list.revision : null) : undefined;
    if (next !== undefined && against !== was) {
      against = was;
      doubt(roomId);
      continue;
    }
    if (next !== undefined) put(roomId, next);
    // Word of a newer link may have come since this was asked for.
    else if (list && doubts.getState()[roomId] === inDoubt) doubt(roomId, false);
    if (list) return list;
    throw no;
  }
}

const look = (roomId: string): void => void readDmDevices(roomId).catch(() => undefined);

/** Looks at every new link this tab keeps, of a room it has left too, and at the words in place of one. */
export function lookAtDmLinks(): void {
  for (const [roomId, link] of Object.entries(links.getState())) if (link.at !== "asked") look(roomId);
}

/**
 * Replaces a room's DM link by `ask`, which gives the new path. The link is
 * held from here on, and not from its answer. While one is asked for, a
 * second press waits for the same answer, from a panel opened anew too, or
 * two links would be made and the later answer could bring the older one.
 * An answer to a link let go meanwhile is dropped, unless the DM asks for
 * one again before it comes: then it is the new link. Gives whether the
 * server made one.
 */
export function replaceDmLink(roomId: string, ask: () => Promise<MadeDmLink>, why: (err: unknown) => string): Promise<boolean> {
  const going = asked.get(roomId);
  if (going) {
    if (!newDmLinkOf(roomId)) put(roomId, going.link);
    return going.done;
  }
  const under = { link: { at: "asked" } as NewDmLink, newest: 0, done: Promise.resolve(false) };
  asked.set(roomId, under);
  // Open before the request goes, so a newer link made meanwhile is heard of.
  otherTabs();
  put(roomId, under.link);
  const answer = (link: NewDmLink) => {
    if (newDmLinkOf(roomId) === under.link) put(roomId, link);
  };
  const replace = async () => {
    let before: number | undefined;
    try {
      await locks.get(roomId)?.held;
      before = (await readDmDevices(roomId)).revision;
      const made = await ask();
      otherTabs()?.postMessage({ room: roomId, revision: made.revision } satisfies Word);
      answer({ at: "made", ...made });
      if (made.revision < under.newest) doubt(roomId);
      return true;
    } catch (err) {
      if (before === undefined) answer({ at: "refused", why: why(err) });
      else answer(before < under.newest ? { at: "refused", why: MADE_ELSEWHERE, before: under.newest } : { at: "refused", why: why(err), before });
      return false;
    } finally {
      asked.delete(roomId);
      // Word of what the server did, of a link whose answer was lost too, may have come to this page before the answer.
      look(roomId);
    }
  };
  under.done = replace();
  return under.done;
}

/** Lets a room's link go: it is saved, given up, or of no more use here. */
export const forgetDmLink = (roomId: string): void => put(roomId, null);

export const useNewDmLink = (roomId: string): NewDmLink | null => useStore(links, (s) => s[roomId] ?? null);
export const useUnsavedDmLink = (roomId: string): boolean => unsaved(useNewDmLink(roomId));
export const useDmLinkInDoubt = (roomId: string): boolean => useStore(doubts, (s) => (s[roomId] ?? null) !== null);

/** Whether another tab of this browser keeps a new link of the room that is not saved yet. A tab closed outside the room says nothing as it goes, so this looks again as the page comes to the front. */
export function useDmLinkElsewhere(roomId: string): boolean {
  useEffect(() => whenShown(() => void lookForDmLink(roomId)), [roomId]);
  return useStore(elsewhere, (s) => s[roomId] ?? false);
}

/** Holds the page's reload for an update until every new link this tab keeps is saved, this room's or another's. Mounted once by the Room page, since the panel that shows the link may be shut, and by a table display's page, which the tab may show next. It looks at the links whenever the room's access may have changed: a DM who was signed out or made a player, or whose room is gone, can neither see nor save one. In a preview the viewer is a player only to look at, and the link is the DM's behind it. */
export function NewDmLinkHold(): null {
  const roomId = useRoomView((s) => s.roomId);
  const own = usePreview() === null;
  const held = useUnsavedDmLink(roomId) && own;
  const ofAnother = useStore(links, (s) => Object.entries(s).some(([id, link]) => id !== roomId && unsaved(link))) && own;
  const accessVersion = useRoomView((s) => s.accessVersion);
  const ended = useRoomView((s) => s.ended !== null);
  useEffect(() => {
    if (own) lookAtDmLinks();
  }, [own, accessVersion, ended]);
  useReloadHold(held, HOLD);
  useReloadHold(ofAnother, HOLD_ELSEWHERE);
  return null;
}
