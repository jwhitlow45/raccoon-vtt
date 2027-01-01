import { createContext, useContext } from "react";
import type { RoomViewStore } from "../../state/view.ts";

/**
 * "Viewing as Pat" as the previewed page sees it: its height, in window
 * pixels, and how the page tells it where to go (`place`), centered left
 * of the lane the token bar and the alerts column share, or null for its
 * own place, spanning under the top bar (docs/design/design-v1-bar-dock.md 1.3).
 * The notice stays in PlayerPreview, outside the previewed page, so a
 * blackout and the ended screen keep its Exit.
 */
export type PreviewNotice = {
  height: number;
  place(box: { left: number; width: number } | null): void;
  /**
   * A place inside the previewed page's sheet, upright or very short, while
   * it shows, or null (docs/design/design-v1-layout-hierarchy.md 4.2). A very
   * short one is modal over the preview, and an upright one reaches up to
   * the notice, so the notice renders first in it, above the sheet's
   * content, and its Exit stays one tap away.
   */
  slot(el: HTMLElement | null): void;
};

/**
 * What the preview around a page is of: one player ("Ana"), what every
 * player sees ("the party") or what a table display shows ("the TV").
 * `memberId` is the player's, or the party's or TV's preview id
 * (shared/protocol.ts PREVIEW_IDS), which no member holds.
 */
export type PreviewOf = { kind: "member" | "party" | "tv"; memberId: string; name: string };

/** Why a control of the page is off in every preview, whosever view it is of. */
export const NOT_IN_PREVIEW = "Not available in a preview.";

/**
 * Set while the Room page draws a "view as a player" preview, or the party's or the TV's. Room actions
 * are already refused inside it, but a few controls reach past the room,
 * such as leaving the room or the DM's HTTP tools, and they check this to
 * stay out of the preview.
 */
export const PreviewContext = createContext<PreviewValue | null>(null);

export type PreviewValue = PreviewOf & {
  notice?: PreviewNotice;
  /** The DM's own room, behind the preview, for what concerns the whole page rather than the player's view of it, such as a reload (state/roomReload.ts). */
  dmRoom?: RoomViewStore;
  /** Under View as the TV, the dialogs that were open before it: every later one is over it and takes the keys (features/display/previewKeys.ts). */
  under?: ReadonlySet<Element>;
};

export function usePreview(): PreviewValue | null {
  return useContext(PreviewContext);
}
