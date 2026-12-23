import type { Insets, Point, Size } from "../lib/camera.ts";
import { groundAtMiddle, type Live } from "../lib/view.ts";
import { barCover, largerEach, NO_SIDES } from "./barDock.ts";

/** The least the map keeps on each side for a sheet to count as beside it, in px. A sheet that leaves less stands over the map. */
const BESIDE_MIN_PX = 44;

/**
 * What a panel's open sheet covers of the map, as one inset from the
 * canvas's edges in the canvas's px: a phone's half height sheet its foot,
 * a sideways phone's its right. A sheet over the whole map covers nothing
 * here, since it gives way before the map is used. Pure, over the boxes
 * openSheetBox reads.
 */
export function sheetCover(viewport: Size, bars: Insets, box: { left: number; top: number; width: number; height: number } | null): Insets {
  if (!box) return NO_SIDES;
  const cover = barCover(viewport, bars, { box, laneLeft: 0, freeRight: Infinity });
  const wide = viewport.width - Math.max(bars.left, cover.left) - Math.max(bars.right, cover.right);
  const tall = viewport.height - Math.max(bars.top, cover.top) - Math.max(bars.bottom, cover.bottom);
  return wide < BESIDE_MIN_PX || tall < BESIDE_MIN_PX ? NO_SIDES : cover;
}

/**
 * The ground in the middle of the map in view, where a placement with no
 * tap lands: of the part the bars and an open sheet leave clear, so nothing
 * goes down under a panel that covers it (D-261222-142). A phone's fitted
 * map can lie wholly behind its half height sheet, and the nearest ground to
 * a middle off the scene is the scene's edge. There it is the middle between
 * the bars, which shows once the sheet that placed has closed
 * (D-261222-880).
 */
export function middleInView(live: Live, bars: Insets, cover: Insets, bounds: { w: number; h: number }): Point {
  const onScene = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= bounds.w && p.y <= bounds.h;
  const clear = groundAtMiddle(live, largerEach(bars, cover));
  if (onScene(clear)) return clear;
  const between = groundAtMiddle(live, bars);
  return onScene(between) ? between : clear;
}

/** The box of this Room's open sheet from the map's corner, or null: the sheet whose parent, the Room page's own box, holds this map too. */
export function openSheetBox(map: HTMLElement | null): { left: number; top: number; width: number; height: number } | null {
  if (!map) return null;
  const sheet = [...document.querySelectorAll<HTMLElement>("dialog[data-rvtt-sheet][open]")].find((el) => el.parentElement?.contains(map));
  if (!sheet) return null;
  const at = sheet.getBoundingClientRect();
  const from = map.getBoundingClientRect();
  return { left: at.left - from.left, top: at.top - from.top, width: at.width, height: at.height };
}
