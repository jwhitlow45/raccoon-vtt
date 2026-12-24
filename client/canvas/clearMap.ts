import { cameraAt, clampScale, viewToScreen, type Camera, type Insets, type Point, type Size } from "../lib/camera.ts";
import type { ViewBox, ViewPoint } from "../lib/view.ts";
import type { Box } from "./barDock.ts";

/*
 * The part of the map no panel, card or token window covers, and where a
 * camera move puts its target in it. Every move the app makes for the
 * viewer reads this one rule, so a token lands in the same place whether
 * Find my token, an Outliner row or the turn brought it there.
 */

/**
 * One thing drawn over the map, in the canvas's screen px. An `edge` cover
 * takes that side from its box on. One with no edge floats, and gives up
 * the side that leaves the most map. `fills` stands for a sheet or an
 * overlay over the whole screen, which leaves nothing to frame in.
 */
export type Cover = { box: Box; edge: "top" | "right" | "bottom" | "left" | null; fills?: boolean };

/** How wide a cell draws, in screen px, for its token to be easy to see, at an interface size. A chosen value, not one read from the labels. */
export function readableCellPx(ui: number): number {
  return 33 * ui;
}

/** The least clear map worth framing in, in readable cells. */
export const CLEAR_MIN_CELLS = { w: 4, h: 3 };

const roomOf = (viewport: Size, clear: Insets) => ({ w: viewport.width - clear.left - clear.right, h: viewport.height - clear.top - clear.bottom });

/** Whether the clear map holds under the least worth framing in. */
export function underFloor(viewport: Size, clear: Insets, ui: number): boolean {
  const { w, h } = roomOf(viewport, clear);
  const cell = readableCellPx(ui);
  return w < CLEAR_MIN_CELLS.w * cell || h < CLEAR_MIN_CELLS.h * cell;
}

/**
 * What the bars and every cover leave, however little that is: the raw step
 * before clearMap drops any cover. The turn card reads it to see whether
 * open it would leave almost no map (features/encounter/InitiativeStrip.tsx),
 * where the dropped answer would leave the card itself out.
 *
 * The floating covers choose their sides together. Each on its own, a token
 * window beside the alerts column would take the left, as the larger part
 * is at its right, and leave the map under those very cards.
 */
export function clearBeforeFloor(viewport: Size, bars: Insets, covers: readonly Cover[], ui: number, shows?: Size): Insets {
  const sided = covers.reduce((clear, { box, edge }) => (edge === null ? clear : without(viewport, clear, box, edge)), bars);
  return mostOf(viewport, sided, covers.flatMap(({ box, edge }) => (edge === null ? [box] : [])), (clear) => worth(viewport, clear, ui, shows));
}

/** What a part of the map is good for: 2 to frame in, 1 to show what the move is for and little round it, 0 for neither. */
function worth(viewport: Size, clear: Insets, ui: number, shows: Size | undefined): 0 | 1 | 2 {
  if (!underFloor(viewport, clear, ui)) return 2;
  const { w, h } = roomOf(viewport, clear);
  return shows && w >= shows.width && h >= shows.height ? 1 : 0;
}

/** In the order a tie goes to. */
const SIDES = ["right", "bottom", "left", "top"] as const;

/** The most map that is clear of every box: the one worth more, then the larger. */
function mostOf(viewport: Size, clear: Insets, boxes: readonly Box[], worthOf: (clear: Insets) => number): Insets {
  const [box, ...rest] = boxes.filter((b) => meets(viewport, clear, b));
  if (!box) return clear;
  const found = SIDES.map((side) => mostOf(viewport, without(viewport, clear, box, side), rest, worthOf));
  const area = (after: Insets) => {
    const { w, h } = roomOf(viewport, after);
    return Math.max(0, w) * Math.max(0, h);
  };
  return found.reduce((best, after) => {
    const more = worthOf(after) - worthOf(best) || area(after) - area(best);
    return more > 0 ? after : best;
  });
}

function meets(viewport: Size, clear: Insets, box: Box): boolean {
  return box.left < viewport.width - clear.right && box.left + box.width > clear.left && box.top < viewport.height - clear.bottom && box.top + box.height > clear.top;
}

/** The clear map once a box takes one of its sides. */
function without(viewport: Size, clear: Insets, box: Box, side: (typeof SIDES)[number]): Insets {
  const reach = { right: viewport.width - box.left, bottom: viewport.height - box.top, left: box.left + box.width, top: box.top + box.height }[side];
  return { ...clear, [side]: Math.max(clear[side], reach) };
}

/**
 * The clear map, as insets from the canvas's edges, or "wait" while a cover
 * fills the screen. The bars always count whole. Where the covers leave
 * under CLEAR_MIN_CELLS, they drop from the last back until enough is left,
 * so a move frames under a card rather than in a sliver beside it. A move
 * for one thing gives its size as `shows`, in canvas px, and there a part
 * that holds it is enough: a token in the middle of the strip a small
 * phone's sheet leaves shows, and one framed under that sheet does not.
 */
export function clearMap(viewport: Size, bars: Insets, covers: readonly Cover[], ui: number, shows?: Size): Insets | "wait" {
  if (covers.some((c) => c.fills)) return "wait";
  for (let kept = covers.length; kept > 0; kept--) {
    const clear = clearBeforeFloor(viewport, bars, covers.slice(0, kept), ui, shows);
    if (worth(viewport, clear, ui, shows) > 0) return clear;
  }
  return bars;
}

/** What a move frames, in view units on the board as it draws. */
export type Target = {
  /** The box it draws in. */
  body: ViewBox;
  /** That box with the room kept round it. */
  grown: ViewBox;
  /** Where its middle draws, which in Isometric is its ring's, at its own height. */
  middle: ViewPoint;
  /** How wide one cell draws at a scale of 1. */
  cell: number;
};

/**
 * - `showIfHidden`: nothing moves while the target shows. Otherwise its
 *   middle goes to the clear map's middle at the zoom it has.
 * - `shift`: the shortest pan that shows it with its room. The caller
 *   bounds it as a pan is (lib/camera.ts keepInView).
 *
 * A target that is centered and zoomed too goes through
 * features/find/findToken.ts findOnBoard, since its zoom decides whether
 * the heights under it stand.
 */
export type How = "showIfHidden" | "shift";

/** The point in the middle of the clear map. */
export function clearMiddle(viewport: Size, clear: Insets): Point {
  const { w, h } = roomOf(viewport, clear);
  return { x: clear.left + w / 2, y: clear.top + h / 2 };
}

/**
 * The closest zoom at which a target and its room fit the clear map with
 * its middle in the middle of it. The box counts grown evenly round that
 * middle, so a ring raised over its box's middle, or down in a pit, still
 * leaves all of it in view.
 */
export function fitScale(viewport: Size, clear: Insets, { grown, middle }: Pick<Target, "grown" | "middle">, paddingPx = 0): number {
  const { w, h } = roomOf(viewport, clear);
  const hw = Math.max(middle.x - grown.x, grown.x + grown.width - middle.x, 1e-6);
  const hh = Math.max(middle.y - grown.y, grown.y + grown.height - middle.y, 1e-6);
  return clampScale(Math.min(Math.max(1, w - paddingPx * 2) / (2 * hw), Math.max(1, h - paddingPx * 2) / (2 * hh)));
}

/**
 * Rule Z: the zoom a found target gets. It goes in only until a cell is
 * easy to see, keeps a zoom already closer than that, and never passes the
 * one at which the target and its room still fit the clear map. In a part
 * under the least worth framing in, that room gives way before the target
 * gets hard to see.
 */
export function ruleZ(viewport: Size, clear: Insets, target: Target, current: number, ui: number): number {
  const fit = fitScale(viewport, clear, target);
  const whole = underFloor(viewport, clear, ui) ? fitScale(viewport, clear, { grown: target.body, middle: target.middle }) : fit;
  return Math.max(Math.min(readableCellPx(ui) / target.cell, whole), Math.min(fit, current));
}

/** One cell that is easy to see, in canvas px: what a found token or a spot on the map needs of the clear map. */
export function readableCell(ui: number): Size {
  const px = readableCellPx(ui);
  return { width: px, height: px };
}

/** How large a target draws at a zoom, in canvas px, for a move that keeps that zoom. */
export function drawnSize({ body }: Pick<Target, "body">, scale: number): Size {
  return { width: body.width * scale, height: body.height * scale };
}

/** Half a pixel of rounding still shows. */
const SLACK_PX = 0.5;

type Span = { from: number; to: number };

/** The camera that brings `target` into the clear map at the zoom it has, as `how` asks. */
export function frameCamera(viewport: Size, clear: Insets, target: Target, current: Camera, how: How): Camera {
  const across: Span = { from: clear.left, to: viewport.width - clear.right };
  const down: Span = { from: clear.top, to: viewport.height - clear.bottom };
  const body = onScreen(current, target.body);
  const grown = onScreen(current, target.grown);
  if (how === "showIfHidden") return shows(across, body.x, grown.x) && shows(down, body.y, grown.y) ? current : cameraAt(clearMiddle(viewport, clear), target.middle, current.scale);
  const dx = shiftOf(across, body.x, grown.x);
  const dy = shiftOf(down, body.y, grown.y);
  return dx === 0 && dy === 0 ? current : { x: current.x + dx, y: current.y + dy, scale: current.scale };
}

function onScreen(cam: Camera, box: ViewBox): { x: Span; y: Span } {
  const a = viewToScreen(cam, { x: box.x, y: box.y } as ViewPoint);
  const b = viewToScreen(cam, { x: box.x + box.width, y: box.y + box.height } as ViewPoint);
  return { x: { from: a.x, to: b.x }, y: { from: a.y, to: b.y } };
}

/**
 * Whether a target shows along one axis: with its room, or where the clear
 * map has no place for that, whole on its own. At a close zoom the room
 * alone can be wider than a phone, and a token in plain view would jump to
 * the middle on every turn.
 */
function shows(free: Span, body: Span, grown: Span): boolean {
  const need = grown.to - grown.from <= free.to - free.from ? grown : body;
  return need.from >= free.from - SLACK_PX && need.to <= free.to + SLACK_PX;
}

/** How far one axis moves so the target shows with its room, less of it where the clear map has less to give. Where the body itself is larger, that room is negative, which centers it. */
function shiftOf(free: Span, body: Span, grown: Span): number {
  const spare = free.to - free.from - (body.to - body.from);
  const before = Math.min(body.from - grown.from, spare / 2);
  const after = Math.min(grown.to - body.to, spare / 2);
  if (body.from - before < free.from) return free.from + before - body.from;
  if (body.to + after > free.to) return free.to - after - body.to;
  return 0;
}

/**
 * The camera that shows, in the clear map, every target that showed between
 * the bars: the shortest pan where they fit at the zoom the map has, else
 * zoomed out until they do with their room, never past `minScale`. Their
 * own boxes decide (D-261223-114): the room round them is no reason to zoom.
 * A viewer looking at a part of the map with none keeps it, and so does one
 * who sees them all.
 */
export function gather(viewport: Size, bars: Insets, clear: Insets, targets: readonly Target[], current: Camera, minScale: number): Camera {
  const showed = targets.filter(({ middle }) => {
    const p = viewToScreen(current, middle);
    return p.x >= bars.left && p.x <= viewport.width - bars.right && p.y >= bars.top && p.y <= viewport.height - bars.bottom;
  });
  if (showed.length === 0) return current;
  const body = around(showed.map((t) => t.body));
  const drawn = onScreen(current, body);
  const across: Span = { from: clear.left, to: viewport.width - clear.right };
  const down: Span = { from: clear.top, to: viewport.height - clear.bottom };
  if (shows(across, drawn.x, drawn.x) && shows(down, drawn.y, drawn.y)) return current;
  const grown = around(showed.map((t) => t.grown));
  const middle = { x: grown.x + grown.width / 2, y: grown.y + grown.height / 2 } as ViewPoint;
  const { w, h } = roomOf(viewport, clear);
  if (current.scale <= Math.min(w / body.width, h / body.height)) return frameCamera(viewport, clear, { body, grown, middle, cell: 1 }, current, "shift");
  return cameraAt(clearMiddle(viewport, clear), middle, Math.min(current.scale, Math.max(minScale, Math.min(w / grown.width, h / grown.height))));
}

function around(boxes: readonly ViewBox[]): ViewBox {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y } as ViewBox;
}
