import type { Insets, Point } from "../lib/camera.ts";
import { groundAtMiddle, type Live } from "../lib/view.ts";
import { scopeSlot } from "../state/scope.ts";
import type { Box } from "./barDock.ts";
import type { Cover } from "./clearMap.ts";

/*
 * What stands over this Room's map, for canvas/clearMap.ts. Everything is
 * read as it is drawn when a move asks, never as it was last published: a
 * pick that closes a sheet and moves the map in one press must not frame
 * beside the sheet that has gone.
 */

/** A drawn box in the page's px, as getBoundingClientRect gives it. */
export type Drawn = Pick<DOMRect, "left" | "top" | "width" | "height">;

/**
 * The covers whose parts are drawn far from the canvas, each left here by
 * the component that draws it. Per Room page (state/scope.ts): a view as a
 * player has a column and a roll card of its own.
 *
 * - `cards`: the boxes of the alerts column's cards (columnCards), or none
 *   while it is folded or hidden.
 * - `footCard`: a player's roll card standing at a narrow screen's foot.
 * - `head`: a table display's round, turn and date, over the map's top.
 */
export const coversSlot = scopeSlot(() => ({
  cards: null as (() => readonly Drawn[]) | null,
  footCard: null as (() => Drawn | null) | null,
  head: null as (() => Drawn) | null,
}));

/** Leaves a reader in the slot, and takes it out again only while it is still the one there. */
export function leaveReader<K extends "cards" | "footCard" | "head">(slot: ReturnType<typeof coversSlot.create>, key: K, read: NonNullable<ReturnType<typeof coversSlot.create>[K]>): () => void {
  slot[key] = read as (typeof slot)[K];
  return () => {
    if (slot[key] === read) slot[key] = null;
  };
}

/** The part of `box` that shows in `clip`, or null where none does. */
export function shownPart(box: Drawn, clip: Drawn): Drawn | null {
  const left = Math.max(box.left, clip.left);
  const top = Math.max(box.top, clip.top);
  const width = Math.min(box.left + box.width, clip.left + clip.width) - left;
  const height = Math.min(box.top + box.height, clip.top + clip.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

/** This Room's open sheet as it is drawn, the one whose parent, the Room page's own box, holds this map too, and the buttons in the dock's row that rides on it. The row's own box is as wide as the sheet, and the map shows between them. */
function openSheet(map: HTMLElement): { sheet: Drawn; row: Drawn[] } | null {
  const el = [...document.querySelectorAll<HTMLElement>("dialog[data-rvtt-sheet][open]")].find((s) => s.parentElement?.contains(map));
  if (!el) return null;
  const dock = [...(el.parentElement?.children ?? [])].find((c) => c.hasAttribute("data-rvtt-dock"));
  return { sheet: el.getBoundingClientRect(), row: [...(dock?.children ?? [])].map((c) => c.getBoundingClientRect()) };
}

/**
 * The covers over a map, in the canvas's px and in the order clearMap
 * counts them: a table display's turn and date, a panel's open sheet, the token's name and the alerts'
 * button in the row that rides on it, a player's roll card at the foot, the
 * token window or strip, then the alerts column's cards. `sheet` leaves the
 * open sheet and its row out where it is false.
 */
export function coversOver(map: HTMLElement | null, readers: ReturnType<typeof coversSlot.create>, bar: Cover | null, sheet = true): Cover[] {
  const window = bar ? [{ ...bar, of: "window" as const }] : [];
  if (!map) return window;
  const canvas = map.getBoundingClientRect();
  const at = (d: Drawn): Box => ({ left: d.left - canvas.left, top: d.top - canvas.top, width: d.width, height: d.height });
  const open = sheet ? openSheet(map) : null;
  const card = readers.footCard?.() ?? null;
  const head = readers.head?.() ?? null;
  return [
    ...(head && head.height > 0 ? [{ box: at(head), edge: "top" as const }] : []),
    ...(open ? [sheetCover(canvas.width, at(open.sheet)), ...open.row.filter((r) => r.width > 0 && r.height > 0).map((r) => ({ box: at(r), edge: null }))].map((c) => ({ ...c, of: "sheet" as const })) : []),
    ...(card && card.height > 0 ? [{ box: at(card), edge: "bottom" as const }] : []),
    ...window,
    ...(readers.cards?.() ?? []).map((c) => ({ box: at(c), edge: null })),
  ];
}

/** Which of a token's window and an open sheet a fit counted, by the covers it kept. */
export type Counted = { window: boolean; sheet: boolean };

export function countedIn(covers: readonly Cover[]): Counted {
  const has = (of: Cover["of"]) => covers.some((c) => c.of === of);
  return { window: has("window"), sheet: has("sheet") };
}

/** A sheet as a cover: a sideways phone's stands against the right edge alone, and any other at the foot. */
export function sheetCover(canvasWidth: number, sheet: Box): Cover {
  return { box: sheet, edge: sheet.left > 0.5 && sheet.left + sheet.width >= canvasWidth - 0.5 ? "right" : "bottom" };
}

/**
 * The ground in the middle of the map in view, where a placement with no
 * tap lands: of the clear map, so nothing goes down under a panel that
 * covers it (D-261222-142). A phone's fitted map can lie wholly behind its
 * half height sheet, and the nearest ground to a middle off the scene is
 * the scene's edge. There it is the middle between the bars, which shows
 * once the sheet that placed has closed (D-261222-880).
 */
export function middleInView(live: Live, bars: Insets, clear: Insets, bounds: { w: number; h: number }): Point {
  const onScene = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= bounds.w && p.y <= bounds.h;
  const middle = groundAtMiddle(live, clear);
  if (onScene(middle)) return middle;
  const between = groundAtMiddle(live, bars);
  return onScene(between) ? between : middle;
}
