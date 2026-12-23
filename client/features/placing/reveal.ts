import type { Insets, Size } from "../../lib/camera.ts";

/** A box on screen, by its edges. */
export type Box = { x0: number; y0: number; x1: number; y1: number };

/** The room kept round the ring of a cell larger than the clear map, 8 px on each side. */
const POINT_ROOM = 16;

/** The part of a canvas its insets leave clear. */
export function clearBox(viewport: Size, insets: Insets): Box {
  return { x0: insets.left, y0: insets.top, x1: viewport.width - insets.right, y1: viewport.height - insets.bottom };
}

const wide = (b: Box) => b.x1 - b.x0;
const tall = (b: Box) => b.y1 - b.y0;
const fits = (clear: Box, b: Box) => wide(b) <= wide(clear) && tall(b) <= tall(clear);

/**
 * What the placement marker keeps in view and rings, by the room there is
 * (D-261222-148): the box of everything it would place, or where that is
 * larger than the clear map the cell it aims at, or where even that is
 * larger, at the closest zoom on a small phone, a square round its aim.
 */
export function markerFrame(clear: Box, box: Box, aim: Box): { keeps: "box" | "cell" | "point"; ring: Box } {
  if (fits(clear, box)) return { keeps: "box", ring: box };
  if (fits(clear, aim)) return { keeps: "cell", ring: aim };
  const side = Math.max(0, Math.min(wide(aim), tall(aim), wide(clear) - POINT_ROOM, tall(clear) - POINT_ROOM));
  const x = (aim.x0 + aim.x1) / 2;
  const y = (aim.y0 + aim.y1) / 2;
  return { keeps: "point", ring: { x0: x - side / 2, y0: y - side / 2, x1: x + side / 2, y1: y + side / 2 } };
}

/**
 * How far the map pans, in px, so the marker stays in the clear map with a
 * cell of room round it, less where the clear map has less to give. It
 * moves no further than that, and not at all while the marker already
 * stands clear. A cell too large for the clear map is centered on its aim.
 */
export function revealShift(clear: Box, box: Box, aim: Box): { dx: number; dy: number } {
  const { keeps, ring } = markerFrame(clear, box, aim);
  if (keeps === "point") return { dx: (clear.x0 + clear.x1 - ring.x0 - ring.x1) / 2, dy: (clear.y0 + clear.y1 - ring.y0 - ring.y1) / 2 };
  return { dx: axisShift(clear.x0, clear.x1, ring.x0, ring.x1, wide(aim)), dy: axisShift(clear.y0, clear.y1, ring.y0, ring.y1, tall(aim)) };
}

function axisShift(from: number, to: number, start: number, end: number, cell: number): number {
  const margin = Math.min(cell, Math.max(0, (to - from - (end - start)) / 2));
  if (start < from + margin) return from + margin - start;
  if (end > to - margin) return to - margin - end;
  return 0;
}
