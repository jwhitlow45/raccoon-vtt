import type { ReactNode } from "react";

/**
 * The table display's one main landmark, around its map, the pills over it
 * and its menu, so a screen reader's landmark list reaches the map as in the room
 * (pages/Room.tsx). Everything in it stands out of the flow, so the element
 * has no size and no style, and nothing moves.
 */
export function DisplayMain(props: { children: ReactNode }) {
  return <main>{props.children}</main>;
}
