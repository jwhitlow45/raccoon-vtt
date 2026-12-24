import { createContext, type Dispatch, type SetStateAction } from "react";

/**
 * Where a row of actions stands. Over the page (a dialog, a menu, a sheet,
 * the side panel, a card on the map) it ends right, with the main action on
 * the edge. In the page (Home, Join) it does the same in a column up to
 * 480 px, and in a wider one it starts at the left, under the fields, with
 * the main action first.
 *
 * Over is the usual here, as nearly everything in a room lies over the map.
 * Page (components/Field.tsx) says `in`, and Dialog and Popover say `over`
 * again, for one that opens from a page. A screen never says it itself.
 */
export type Stand = "over" | "in";
export const StandContext = createContext<Stand>("over");

/** Where a page's Foot says that it is there, with the place in front of itself (ActionRow.tsx EndsWith). */
export const BeforeFootContext = createContext<Dispatch<SetStateAction<HTMLElement | null>> | null>(null);

/** Whether a Main of a row of two is the one whose turn it is (ActionRow's `turn`), or null outside such a row. */
export const TurnContext = createContext<boolean | null>(null);
