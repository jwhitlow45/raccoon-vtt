import type { RefObject } from "react";
import { effectiveZoom } from "../device/layout.ts";
import type { AnchorScroller } from "../dice/headerAnchor.ts";
import { HoldStill } from "./holdStill.ts";

/** Holds a pressed control still in the pane around it, `foot` being the empty box at the content's end that lends it room to scroll (holdStill.ts). */
export function holdInPane(foot: RefObject<HTMLElement | null>): HoldStill<HTMLElement> {
  return new HoldStill<HTMLElement>({
    top: (control) => control.getBoundingClientRect().top,
    scroller: (control) => control.closest<HTMLElement>("[data-pane-body]") as (HTMLElement & AnchorScroller) | null,
    zoom: (scroller) => effectiveZoom(scroller as unknown as HTMLElement),
    spacer: (px) => {
      if (foot.current) foot.current.style.height = `${px}px`;
    },
  });
}
