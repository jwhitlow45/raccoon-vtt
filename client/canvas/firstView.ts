import type { Token } from "#shared/model.ts";
import { clampScale, fitRect, MIN_SCALE, type Camera, type Insets, type Rect, type Size } from "../lib/camera.ts";
import { onMap } from "../lib/fitTarget.ts";
import { DECOR_MIN_PX } from "../lib/tokenView.ts";
import type { ViewBox } from "../lib/view.ts";
import { byFindOrder, grownBy, tokenRect } from "../features/find/findToken.ts";
import { readableCellPx } from "./clearMap.ts";
import type { SeatedToken } from "./relief/stand.ts";

/*
 * The camera a scene opens on where nothing more specific does: not its
 * saved starting view, nor a dialog's one-time frame
 * (canvas/fitSlot.ts). A map that shows whole with its tokens easy to see
 * shows whole. A larger one opens at a readable zoom on the part that
 * matters: a fight's acting creature or the party for a DM, their own
 * token for a player.
 */

/** Room kept round what a fit frames, and the most a zoomed view shows past the target's edge, in screen px. */
const PAD_PX = 24;

/** The share of the readable zoom at which a whole map is still worth more than a closer look (D-261222-068). */
export const WHOLE_LINE = 0.75;

/** A token as a first view centers it: the box it draws in, and in Isometric how high it stands. */
export type Body = Parameters<typeof tokenRect>[0] & SeatedToken;

/**
 * What a first view centers, in cells: the box round every token that
 * counts, and the first of them, for a group too spread out to show whole.
 * `bodies` are those tokens as they stood, the first of them first, and
 * none where it centers a spot. The view keeps them, so no other token in
 * the same box, there or on another floor, ever moves it.
 */
export type FirstFocus = { group: Rect; anchor: Rect; bodies?: readonly Body[] };

/** `zoomed` keeps that side of the line. Left out, the line is tested. */
export type First = FirstFocus & { zoomed?: boolean };

type FocusToken = Body & Pick<Token, "id" | "kind">;

export type FocusInput<T extends FocusToken> = {
  role: "dm" | "player";
  bounds: { w: number; h: number };
  /** What Fit the map frames for this viewer. */
  target: Rect;
  /** The tokens the view may read on the floor shown (canvas/firstSight.ts). */
  tokens: Iterable<T>;
  /** The token whose turn it is, for a DM. Never read for a player, whose first view must not say who acts. */
  actingId: string | null;
  party(token: T): boolean;
  owns(token: T): boolean;
};

/**
 * What a scene opens on, from this device's own copy. With no token to
 * center, it is the target's middle, whose square stands for the anchor.
 */
export function firstFocus<T extends FocusToken>(input: FocusInput<T>): FirstFocus {
  const on = [...input.tokens].filter((t) => onMap(tokenRect(t), input.bounds));
  const dm = input.role === "dm";
  const acting = dm ? on.find((t) => t.id === input.actingId) : undefined;
  if (acting) return focusOnToken(acting);
  const theirs = on.filter((t) => (dm ? input.party(t) : input.owns(t))).sort(byFindOrder);
  const first = theirs[0];
  if (first) return { group: around(theirs.map(tokenRect)), anchor: tokenRect(first), bodies: theirs };
  return middleOf(input.target);
}

/** The middle of a target with no token to center. */
export function middleOf(target: Rect): FirstFocus {
  const { x, y, width, height } = target;
  return { group: target, anchor: { x: x + width / 2 - 0.5, y: y + height / 2 - 0.5, width: 1, height: 1 } };
}

/** One box alone to center. */
export function focusOn(rect: Rect): FirstFocus {
  return { group: rect, anchor: rect };
}

/** One token alone to center. */
export function focusOnToken(token: Body): FirstFocus {
  return { ...focusOn(tokenRect(token)), bodies: [token] };
}

/** The box a focus's group or its anchor (`at`) draws in at a zoom: where its tokens stand, or the ground where it holds none. */
export function focusBox(board: { box(rect: Rect, scale: number): ViewBox; seat?(bodies: readonly Body[], scale: number): ViewBox }, focus: FirstFocus, at: Rect, scale: number): ViewBox {
  const bodies = at === focus.group ? focus.bodies : focus.bodies?.slice(0, 1);
  return board.seat && bodies && bodies.length > 0 ? board.seat(bodies, scale) : board.box(at, scale);
}

/** The smallest box that holds them all. */
export function around<R extends Rect>(rects: readonly R[]): R {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y } as R;
}

/**
 * The camera a fit frames a box with. Isometric's heights stand only from a
 * zoom on (docs/design/design-v1-isometric-view.md ISO-D12), so the box is
 * fitted flat first, as it stands at the smallest zoom, then again as it
 * stands at the zoom that fit gives.
 *
 * The usual 24 px round the scene give way where they alone would keep the
 * creatures' names, initials and HP bars and the traps' names off the map
 * (DECOR_MIN_PX). On a phone held sideways the turn band takes just those
 * 48 px as a fight starts.
 */
export function fitCamera(viewport: Size, clear: Insets, box: (scale: number) => ViewBox): Camera {
  const flat = fitRect(viewport, box(MIN_SCALE), PAD_PX, clear, DECOR_MIN_PX);
  return fitRect(viewport, box(flat.scale), PAD_PX, clear, DECOR_MIN_PX);
}

/**
 * The first view of a scene: its camera, the side of the line it is on, and
 * the box it centered (`at`), which a change of the bars alone leaves where
 * it stands while it shows.
 *
 * `box` is a rectangle's box in the view shown at a zoom, raised to the
 * highest drawn ground in it, and `seat` that of the focus's tokens as they
 * stand. The two differ in Isometric alone, for a creature that flies.
 */
export function firstCamera(a: {
  viewport: Size;
  /** The clear map (canvas/clearMap.ts). */
  clear: Insets;
  box(rect: Rect, scale: number): ViewBox;
  seat?(bodies: readonly Body[], scale: number): ViewBox;
  target: Rect;
  /** The whole scene. */
  whole: Rect;
  first: First;
  /** The interface size. */
  ui: number;
  iso: boolean;
}): { cam: Camera; zoomed: boolean; at: Rect } {
  const { viewport, clear, target, first } = a;
  // A diamond's points lie a cell's diagonal apart.
  const readable = readableCellPx(a.ui) / (a.iso ? Math.SQRT2 : 1);
  const fit = fitCamera(viewport, clear, (scale) => a.box(target, scale));
  const most = Math.max(2 * readable, fitCamera(viewport, clear, (scale) => a.box(a.whole, scale)).scale);
  const zoomed = first.zoomed ?? fit.scale < WHOLE_LINE * readable;
  const scale = clampScale(Math.min(zoomed ? Math.max(fit.scale, readable) : fit.scale, most));

  const w = viewport.width - clear.left - clear.right;
  const h = viewport.height - clear.top - clear.bottom;
  const group = focusBox(a, first, first.group, scale);
  const [near, far] = [a.box(first.group, scale), a.box(grownBy(first.group, 1), scale)];
  const holds = (group.width + far.width - near.width) * scale <= w && (group.height + far.height - near.height) * scale <= h;
  const at = holds ? first.group : first.anchor;
  if (!zoomed && scale === fit.scale) return { cam: fit, zoomed, at };

  const held = holds ? group : focusBox(a, first, first.anchor, scale);
  const box = a.box(target, scale);
  // A creature in the air can stand over the map's far edge, and still counts as inside it.
  const top = Math.min(box.y, held.y);
  const cam = {
    x: along(clear.left, w, box.x, box.width, held.x + held.width / 2, scale),
    y: along(clear.top, h, top, box.y + box.height - top, held.y + held.height / 2, scale),
    scale,
  };
  return { cam, zoomed, at };
}

/**
 * Where view 0 stands on one axis of the clear map, `from` px from the
 * canvas's edge and `room` px long: `middle` in its middle, but no more
 * than PAD_PX past the target's edge, and the whole target in its middle
 * where it fits.
 */
function along(from: number, room: number, start: number, length: number, middle: number, scale: number): number {
  const center = from + room / 2;
  if (length * scale <= room) return center - (start + length / 2) * scale;
  const least = from + room - PAD_PX - (start + length) * scale;
  const most = from + PAD_PX - start * scale;
  return Math.min(most, Math.max(least, center - middle * scale));
}
