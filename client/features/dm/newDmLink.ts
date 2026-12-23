import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { useCloseAsks } from "../../lib/useCloseAsks.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";

/** What the page's reload for an update waits for, and what Leave room asks about, while the link is unsaved. */
const HOLD = { until: "save the new DM link", loses: "the link" } as const;

/**
 * The path of a DM link this page has just made, until the DM says it is
 * saved, or null. The server gives a new link out once, and by then it has
 * signed every other DM device out, so a link lost here locks the co-DMs
 * out. It is the room page's and not its panel's: Back, the panel's close,
 * another tab and a turn of the screen all take the panel's own state with
 * them. Kept in memory alone, since it is the key to the room.
 */
export const newDmLinkSlot = scopeSlot(() => createStore<{ path: string | null }>(() => ({ path: null })));

/** Keeps an unsaved link from going with the page: an update waits for it, and the browser asks before the tab closes. Mounted once by the Room page, since the panel that shows the link may be shut. Lets it go once this DM is made a player, who can neither see nor save it. */
export function NewDmLinkHold(): null {
  const made = useScoped(newDmLinkSlot);
  const unsaved = useStore(made, (s) => s.path !== null);
  const player = useRoomView((s) => s.you?.role === "player");
  useEffect(() => {
    if (player) made.setState({ path: null });
  }, [player, made]);
  useReloadHold(unsaved, HOLD);
  useCloseAsks(unsaved);
  return null;
}
