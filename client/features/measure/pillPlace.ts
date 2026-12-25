import { measurePill } from "../../canvas/measureText.ts";
import { boardSizes, screenPx } from "../../lib/boardScale.ts";
import type { Box } from "../../lib/boardText.ts";
import { theme } from "../../lib/theme.ts";
import { pillLines } from "./readout.ts";

/*
 * A pill's size and place on the map, apart from its drawing (Pill.tsx), so
 * what judges a pill's box without drawing it, such as the isometric
 * view's stand rule for a ghost's name tag, reads the very box Top-down
 * draws.
 */

/** A pill's text wraps or is cut past this width on screen, or past what the visible board holds (`pillTextCap`). */
const PILL_MAX_PX = 240;
export const LEADING = 1.15;
const POINTER_PX = 6;
export const POINTER_WIDTH_PX = 10;
export const PILL_STROKE_PX = 1.5;
/** Room kept between a pill and the edge of the map the bars leave clear, when it slides back into view. */
const EDGE_PX = 4;
/** Which way a pill's pointer points, down from a pill over its point. */
export type Pointer = "up" | "down" | "none";
/** Room between the pills of a stack. */
const STACK_GAP_PX = 4;

export type PillProps = {
  x: number;
  y: number;
  scale: number;
  color: string;
  /**
   * The board's visible width in screen px (`boardPxOf`, canvas/boardView.ts),
   * which caps a name so the pill, its padding and its edge room fit
   * inside it at every interface size. Required so the compiler finds every
   * place that sizes a pill, and a drawn pill and the box that keeps off it
   * read one cap. `null` where no board is known (a unit test of another
   * part): today's cap.
   */
  boardPx: number | null;
  /** A reading that is never cut: a distance, or a movement over two lines. */
  value?: string;
  /** A name. Alone it wraps onto two lines, then is cut. Before a value it is cut on its own, or left out. */
  name?: string | null;
  /**
   * "screen" keeps one size on screen at any zoom, for the readouts of a
   * ruler or a move in progress. "map" grows and shrinks with the map
   * within the board's text bounds (lib/boardScale.ts), like token names.
   * Both follow the interface size.
   */
  size: "screen" | "map";
  /** A name alone wraps onto two lines, or is cut on one when this is 1, for a smaller pill in a crowd. */
  maxLines?: 1 | 2;
  /** A value that does not fit beside the whole name goes under it instead of cutting the name (a stairs end's "Not reached yet"). */
  stack?: boolean;
  /** The value goes under the name even where both fit one line, for a narrower pill where the wide one has no room (a hole's name on a phone). */
  stacked?: boolean;
  small?: boolean;
  /** Screen px between the point and the pill: down and right of it by default, along the pointer for `above` and `below`. */
  offsetPx?: number;
  above?: boolean;
  below?: boolean;
  /** A pointed pill's body sits to this side of its point, the pointer at the body's near end, so it can hang beside a corner instead of across it. */
  side?: "left" | "right";
  /**
   * False keeps a pointed pill on its own side at the view's top and
   * bottom, as in Isometric. There a pan lays out nothing, and only that
   * side was judged: against the tokens' names (canvas/relief/isoText.ts
   * isoNamePill), and against ground a player has not seen
   * (canvas/markStand.ts `pillStands`).
   */
  flip?: boolean;
};

/**
 * The widest a pill's text runs: `PILL_MAX_PX`, or less where the visible
 * board cannot hold that and the pill's padding, outline and the room kept
 * at each edge when it slides (`EDGE_PX`). The least is two text
 * heights, for a board too narrow to be real.
 */
export function pillTextCap(boardPx: number | null, padding: number, fontSize: number): number {
  const cap = screenPx(PILL_MAX_PX);
  if (boardPx === null) return cap;
  return Math.max(2 * fontSize, Math.min(cap, boardPx - 2 * padding - PILL_STROKE_PX - 2 * EDGE_PX));
}

/**
 * A pill's text and size on screen, which its drawing and its box both use.
 * A screen-size pill's text, padding and pointer scale with the interface
 * size (`screenPx`), so the box token labels keep off
 * (canvas/useBoardText.ts) is the box drawn at every interface size.
 */
export function pillGeometry(props: Omit<PillProps, "x" | "y" | "color">): { lines: string[]; fontSize: number; padding: number; width: number; height: number; pointer: number } {
  const designPx = props.small ? 12 : 15;
  const fontSize = props.size === "screen" ? screenPx(designPx) : props.small ? boardSizes(props.scale).pillPx : Math.max(screenPx(designPx), boardSizes(props.scale).pillPx);
  const padding = Math.round(((props.small ? 4 : 6) * fontSize) / designPx);
  const lines = pillLines({ value: props.value, name: props.name, px: fontSize, maxWidth: pillTextCap(props.boardPx, padding, fontSize), maxLines: props.maxLines, stack: props.stack, stacked: props.stacked }, (t, px) => measurePill(t, px, theme.font.body));
  const width = Math.max(0, ...lines.map((l) => measurePill(l, fontSize, theme.font.body))) + 2 * padding;
  const height = lines.length * fontSize * LEADING + 2 * padding;
  return { lines, fontSize, padding, width, height, pointer: screenPx(POINTER_PX) };
}

/** A box `w` by `h` cells with its top-left corner at `x`, `y`, slid back inside `view` where it would cross its edge. */
function slideIn(x: number, y: number, w: number, h: number, scale: number, view: Box | null): { x: number; y: number } {
  if (!view) return { x, y };
  const edge = EDGE_PX / scale;
  return { x: Math.max(view.x0 + edge, Math.min(x, view.x1 - edge - w)), y: Math.max(view.y0 + edge, Math.min(y, view.y1 - edge - h)) };
}

/**
 * The left edge, in cells, of a pointed pill `w` wide over or under `point`:
 * centered on it, or beside it as far as the pointer reaches toward
 * `side`, slid back inside `view` as a plain pill is, but never so far
 * that the point leaves the straight part of the body's edge between its
 * rounded corners (`corner` wide), where the pointer can reach.
 * Only across: sliding up or down would part the pointer from its point,
 * so a pill that crosses the top or bottom flips over its point instead
 * (`pillPlace`).
 */
function slideAlong(point: number, w: number, corner: number, scale: number, view: Box | null, side?: "left" | "right"): number {
  const start = side === "left" ? point - w + corner : side === "right" ? point - corner : point - w / 2;
  if (!view) return start;
  const edge = EDGE_PX / scale;
  const inView = Math.max(view.x0 + edge, Math.min(start, view.x1 - edge - w));
  return Math.max(point - w + corner, Math.min(inView, point - corner));
}

/**
 * Where a pill sits, in cells: its box, and the point its Label is drawn at.
 * By default its top-left corner sits `offsetPx` below and right of the
 * point, and slides back inside `view` if it would cross its edge.
 * With `above`, it sits over the point with a small pointer down to it,
 * for naming a shape from its top edge, and with `below` under it with the
 * pointer up, each `offsetPx` off the point along its pointer. A pointed
 * pill is centered on its point, and near the edge of `view` slides along
 * it as a plain pill does, its pointer moving along the body's edge to
 * stay on the point (docs/design/design-v1-polish.md R4), so a trap's name at the
 * screen's edge reads whole and still marks its trap. One that would cross
 * the view's top or bottom, and so lie under a bar, flips to its point's
 * other side, where that one fits, and `pointer` says which way it then
 * points. `lean` is how far
 * the pointer's tip stands from the body's middle, in screen px, and its
 * Label is drawn at the body's middle.
 */
export function pillPlace(props: Omit<PillProps, "color">, view: Box | null): { box: Box; x: number; y: number; lean: number; pointer: Pointer } {
  const g = pillGeometry(props);
  const s = 1 / props.scale;
  const w = g.width * s;
  const h = g.height * s;
  const tip = g.pointer * s;
  const off = (props.offsetPx ?? 0) * s;
  if (props.above || props.below) {
    const x0 = slideAlong(props.x, w, Math.min(theme.radius.sm * s, w / 2), props.scale, view, props.side);
    const over = { x0, y0: props.y - off - h - tip, x1: x0 + w, y1: props.y - off };
    const under = { x0, y0: props.y + off, x1: x0 + w, y1: props.y + off + h + tip };
    const crosses = (b: Box) => view !== null && (b.y0 < view.y0 || b.y1 > view.y1);
    const above = !!props.above !== (props.flip !== false && crosses(props.above ? over : under) && !crosses(props.above ? under : over));
    const middle = x0 + w / 2;
    return { box: above ? over : under, x: middle, y: above ? over.y1 : under.y0, lean: (props.x - middle) * props.scale, pointer: above ? "down" : "up" };
  }
  const at = slideIn(props.x + off, props.y + off, w, h, props.scale, view);
  return { box: { x0: at.x, y0: at.y, x1: at.x + w, y1: at.y + h }, x: at.x, y: at.y, lean: 0, pointer: "none" };
}

/**
 * The room a pill can take wherever the view slides it, in cells, for what
 * keeps off it without following the camera: token labels
 * (canvas/useBoardText.ts) and area names (features/areas/TemplateLayer.tsx),
 * which are laid out by zoom and never by pan, so a pan reshuffles nothing.
 * A pointed pill's box spans every place slideAlong can put its body, from
 * the body ending a corner past its point to the body starting a corner
 * before it. Away from the view's edges that is wider than the pill as
 * drawn, a price paid only beside a pointed pill. The side it flips to at
 * the view's top or bottom is left out, or every name would keep a second
 * room clear for the sake of the few beside a bar. Given a `view`, it is the
 * room on the side the pill stands on there. A plain pill's is its box with
 * no view.
 */
export function pillReach(props: Omit<PillProps, "color">, view: Box | null = null): Box {
  if (!props.above && !props.below) return pillPlace(props, null).box;
  const { box } = pillPlace(props, view);
  const w = box.x1 - box.x0;
  const corner = Math.min(theme.radius.sm / props.scale, w / 2);
  return { ...box, x0: props.x - w + corner, x1: props.x + w - corner };
}

/** The full reach including the centered outline, for collisions with drawn text. */
export function pillInkReach(props: Omit<PillProps, "color">): Box {
  const b = pillReach(props);
  const halo = PILL_STROKE_PX / 2 / props.scale;
  return { x0: b.x0 - halo, y0: b.y0 - halo, x1: b.x1 + halo, y1: b.y1 + halo };
}

/** One pill of a stack: its words and look. The stack places it. */
export type StackPill = Omit<PillProps, "x" | "y" | "scale" | "offsetPx" | "above" | "below" | "boardPx">;

/**
 * Where a stack of readouts sits (docs/design/design-v1-look-pass-2.md 2.11), such
 * as a drag's label with "Ends in Goblin 2's space" and "Crosses Hidden Pit"
 * under it, each under the one before with a small gap. The stack is placed
 * as one box, as wide as its widest pill and as tall as all of them and
 * their gaps, `offsetPx` below and right of the point, and slides back
 * inside `view` as one, so at an edge no warning leaves the screen or lands
 * on the label. In cells, as pillPlace's: the stack's box, and each pill's
 * top-left corner. A pill with no words takes no room.
 */
export function pillStackPlace(input: { x: number; y: number; scale: number; boardPx: number | null; offsetPx?: number; pills: readonly StackPill[] }, view: Box | null): { box: Box; places: { x: number; y: number }[] } {
  const s = 1 / input.scale;
  const gap = screenPx(STACK_GAP_PX) * s;
  const geometry = input.pills.map((p) => pillGeometry({ ...p, scale: input.scale, boardPx: input.boardPx }));
  const tops: number[] = [];
  let h = 0;
  let any = false;
  for (const g of geometry) {
    const top = any ? h + gap : 0;
    tops.push(top);
    if (g.lines.length === 0) continue;
    h = top + g.height * s;
    any = true;
  }
  const w = Math.max(0, ...geometry.map((g) => (g.lines.length > 0 ? g.width : 0))) * s;
  const off = (input.offsetPx ?? 0) * s;
  const at = slideIn(input.x + off, input.y + off, w, h, input.scale, view);
  return { box: { x0: at.x, y0: at.y, x1: at.x + w, y1: at.y + h }, places: tops.map((t) => ({ x: at.x, y: at.y + t })) };
}
