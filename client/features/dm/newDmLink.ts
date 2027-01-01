import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { askBeforeClose } from "../../lib/useCloseAsks.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useIsDisplay, useRoomView } from "../../state/view.ts";
import { usePreview } from "./previewContext.ts";

/** What the page's reload for an update waits for, and what Leave room asks about, until the link is saved. */
const HOLD = { until: "save the new DM link", loses: "the link" } as const;
/** The same for a link of a room this tab left by Back. Leaving the room it is in now loses nothing of it, so Leave room asks nothing. */
const HOLD_ELSEWHERE = { until: "go back to your other room and save its new DM link", place: true } as const;

/** A replacement of a room's DM link: asked for, refused with why, or made, by its path. */
export type NewDmLink = { at: "asked" } | { at: "refused"; why: string } | { at: "made"; path: string };

/**
 * The DM links this browser tab is replacing or has replaced, by room, each
 * until the DM says it is saved. The server gives a new link out once, and
 * by then it has signed every other DM device out, so one lost here locks
 * the co-DMs out. They are the tab's and not the room page's: the panel may
 * be shut while the server answers, the browser's Back leaves the room
 * without a question, and coming back shows the link again. Kept in memory
 * alone, since each is the key to its room.
 */
const links = createStore<Readonly<Record<string, NewDmLink>>>(() => ({}));
const asked = new Map<string, { request: NewDmLink; done: Promise<boolean> }>();
let stopAsking: (() => void) | null = null;

/** Whether losing it now would cost the DM the link. One asked for counts, since the server may have made it already. */
const unsaved = (link: NewDmLink | null | undefined): boolean => link?.at === "asked" || link?.at === "made";

function put(roomId: string, link: NewDmLink | null): void {
  const { [roomId]: _was, ...others } = links.getState();
  links.setState(link === null ? others : { ...others, [roomId]: link }, true);
  if (Object.values(links.getState()).some(unsaved)) stopAsking ??= askBeforeClose();
  else {
    stopAsking?.();
    stopAsking = null;
  }
}

const CHANNEL = "raccoon.dmLink";
/** Said where a kept link was, once another tab of this browser has replaced it. */
const REPLACED_ELSEWHERE = "The DM link was replaced again in another tab. The one made here no longer works.";

let tabs: BroadcastChannel | null | undefined;

/**
 * The browser's other tabs. They share its sign-in, which a replacement
 * leaves signed in, so nothing else would tell one of them that the link it
 * keeps has ended. What they are told is the room, never the link.
 */
function otherTabs(): BroadcastChannel | null {
  if (tabs !== undefined) return tabs;
  tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  if (tabs) {
    tabs.onmessage = (e: MessageEvent<unknown>) => {
      // One still asked for here stays: its answer is the newer link.
      if (typeof e.data === "string" && links.getState()[e.data]?.at === "made") put(e.data, { at: "refused", why: REPLACED_ELSEWHERE });
    };
    // Node, where the unit tests load this file, keeps a process alive while a channel is open.
    (tabs as { unref?: () => void }).unref?.();
  }
  return tabs;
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
export function replaceDmLink(roomId: string, ask: () => Promise<string>, why: (err: unknown) => string): Promise<boolean> {
  const under = asked.get(roomId);
  if (under) {
    if (!links.getState()[roomId]) put(roomId, under.request);
    return under.done;
  }
  const request: NewDmLink = { at: "asked" };
  const others = otherTabs();
  put(roomId, request);
  const answer = (link: NewDmLink) => {
    if (links.getState()[roomId] === request) put(roomId, link);
    return link.at === "made";
  };
  const done = ask()
    .then((path) => {
      others?.postMessage(roomId);
      return answer({ at: "made", path });
    }, (err: unknown) => answer({ at: "refused", why: why(err) }))
    .finally(() => asked.delete(roomId));
  asked.set(roomId, { request, done });
  return done;
}

/** Lets a room's link go: it is saved, given up, or of no more use here. */
export const forgetDmLink = (roomId: string): void => put(roomId, null);

export const useNewDmLink = (roomId: string): NewDmLink | null => useStore(links, (s) => s[roomId] ?? null);
export const useUnsavedDmLink = (roomId: string): boolean => unsaved(useNewDmLink(roomId));

/** Holds the page's reload for an update until every new link this tab keeps is saved, this room's or another's. Mounted once by the Room page, since the panel that shows the link may be shut, and by a table display's page, which the tab may show next. Lets it go once this DM is made a player, who can neither see nor save it. In a preview the viewer is a player only to look at, and the link is the DM's behind it. */
export function NewDmLinkHold(): null {
  const roomId = useRoomView((s) => s.roomId);
  const own = usePreview() === null;
  const held = useUnsavedDmLink(roomId) && own;
  const elsewhere = useStore(links, (s) => Object.entries(s).some(([id, link]) => id !== roomId && unsaved(link))) && own;
  // A display's store has the player's role too, and nobody was made a player there.
  const display = useIsDisplay();
  const player = useRoomView((s) => s.you?.role === "player") && own && !display;
  useEffect(() => {
    if (player) forgetDmLink(roomId);
  }, [player, roomId]);
  useReloadHold(held, HOLD);
  useReloadHold(elsewhere, HOLD_ELSEWHERE);
  return null;
}
