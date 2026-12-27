import type { ReactNode } from "react";

/**
 * What a button gave way to, such as the invite it made: it stands in the
 * button's place in the room search too, so a search for the button lands
 * here rather than nowhere. The focus goes to all of it and to none of its
 * controls, since a landing may press what it lands on (features/search/route.ts landOn).
 */
export function StandIn(props: { search: string | undefined; children: ReactNode }) {
  return (
    <div data-search={props.search} tabIndex={-1} style={{ minWidth: 0 }}>
      {props.children}
    </div>
  );
}
