import { theme } from "./theme.ts";

/** How long something wears its ring, so a press that draws no focus ring still shows where its answer is. */
export const RING_MS = 1_500;

/**
 * The ring, as an animation that ends by itself, so nothing restores a
 * style React may have changed meanwhile. The color is the focus ring's,
 * read now: a keyframe's own var() is not read alike in every browser.
 */
export function ring(el: HTMLElement): void {
  if (typeof el.animate !== "function" || typeof getComputedStyle !== "function") return;
  const style = getComputedStyle(el);
  const color = ["--rvtt-focus", "--rvtt-accent", "--rvtt-base-accent"].map((name) => style.getPropertyValue(name).trim()).find((v) => v !== "") ?? theme.color.crest;
  const frame = { outline: `2px solid ${color}`, outlineOffset: "2px" };
  el.animate([frame, frame], { duration: RING_MS });
}
