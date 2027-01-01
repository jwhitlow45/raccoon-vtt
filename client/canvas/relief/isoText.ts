import type { Label } from "#shared/model.ts";
import { createContext } from "react";
import type { MeasureText } from "#shared/rules/labels.ts";
import { LABEL_INK, labelInkBox, labelShape } from "../../features/builder/labelShape.ts";
import type { Box } from "../../lib/boardText.ts";
import { boardSizes } from "../../lib/boardScale.ts";
import type { Grid } from "#shared/rules/grid.ts";
import { drawnAt, footprint, type ViewToken } from "../../lib/scene.ts";
import { toView, type View } from "../../lib/view.ts";
import type { PillSpec } from "../boardView.ts";
import type { VBox } from "./pieces.ts";
import { placedTextBoxes } from "../textBoxes.ts";
import type { TokenText } from "../useBoardText.ts";
import { pillInkReach } from "../../features/measure/pillPlace.ts";

/** Names place after token text in Isometric. Keeping this one way avoids two labels chasing each other. */
export type IsoNames = { view: View; ground: (x: number, y: number) => number; boxes: readonly Box[]; /** The board's visible width in screen px (boardView.ts boardPxOf), which caps a pill's name. */ boardPx: number | null };
export const IsoNamesContext = createContext<IsoNames | null>(null);

export function tokenLayoutPills(pills: Readonly<Record<string, readonly PillSpec[]>>): PillSpec[] {
  return Object.entries(pills).flatMap(([key, list]) => key.startsWith("area:") || key.startsWith("trap:") ? [] : list);
}

/** Actual frames, rings, models' figures, marks and placed text, in the same view units as standing names. */
export function isoTokenBoxes(tokens: readonly ViewToken[], text: ReadonlyMap<string, TokenText>, scale: number, place: (t: ViewToken) => { x: number; y: number; ring?: Box; figure?: Box }): Box[] {
  // Already where the decor lays out, so the nudge, which `place` has read, is left off.
  const placed = tokens.map((t) => {
    const { nudge: _read, ...rest } = t;
    return { ...rest, ...place(t) };
  });
  // Isometric names clear TokenNode's px/4 stroke. Keep this padding out
  // of the shared layout used by Top-down height pills and light captions.
  const ink = new Map([...text].map(([id, block]) => {
    if (block.plate || !block.label) return [id, block] as const;
    const b = block.label;
    const halo = Math.max(0, ...b.lines.map((line) => line.px / 8));
    return [id, { ...block, label: { ...b, x: b.x - halo, y: b.y - halo, width: b.width + 2 * halo, height: b.height + 2 * halo } }] as const;
  }));
  // A Large or bigger creature's ring is wide enough that a name on its stroke reads as on the creature (LP54-ISO-2), so its
  // box holds the stroke, which TokenNode draws half outside the ellipse. A smaller one's stroke may be touched by a pixel.
  const stroke = (boardSizes(scale).ringPx / 2 + 1) / scale;
  return [
    ...placed.flatMap((t) => {
      const fp = footprint(t);
      const ring = t.ring && Math.min(fp.w, fp.h) >= 2 ? { x0: t.ring.x0 - stroke, y0: t.ring.y0 - stroke, x1: t.ring.x1 + stroke, y1: t.ring.y1 + stroke } : t.ring;
      return [{ x0: t.x, y0: t.y, x1: t.x + fp.w, y1: t.y + fp.h }, ...(ring ? [ring] : []), ...(t.figure ? [t.figure] : [])];
    }),
    ...placedTextBoxes(placed, ink, scale).map((b) => ({ x0: b.x0 / scale, y0: b.y0 / scale, x1: b.x1 / scale, y1: b.y1 / scale })),
  ];
}

/** Candidates stay in world cells for the stand rule. Their costs use the upright pill's complete viewport-slide reach. */
export function isoNamePill(candidates: readonly PillSpec[], layout: IsoNames, scale: number, allowed: (p: PillSpec) => boolean = () => true, others: readonly PillSpec[] = []): PillSpec {
  const otherBoxes = others.map((p) => pillInkReach({ ...viewPill(p, layout.view, layout.ground), scale, boardPx: layout.boardPx }));
  let best = candidates[0]!;
  let tokenCost = Infinity;
  let otherCost = Infinity;
  const overlap = (box: Box, boxes: readonly Box[]) => boxes.reduce((sum, b) => sum + Math.max(0, Math.min(box.x1, b.x1) - Math.max(box.x0, b.x0)) * Math.max(0, Math.min(box.y1, b.y1) - Math.max(box.y0, b.y0)), 0);
  for (const candidate of candidates) {
    if (!allowed(candidate)) continue;
    const box = pillInkReach({ ...viewPill(candidate, layout.view, layout.ground), scale, boardPx: layout.boardPx });
    const token = overlap(box, layout.boxes);
    const other = overlap(box, otherBoxes);
    // Token text draws over these names. A trap name must not make an area
    // trade a clear token label for a smaller combined overlap.
    if (token < tokenCost || (token === tokenCost && other < otherCost)) {
      best = candidate;
      tokenCost = token;
      otherCost = other;
    }
    if (tokenCost === 0 && otherCost === 0) break;
  }
  // A raised name can sit over a wire whose normal positions all meet a
  // creature. Try a small extra gap along the pointer before accepting an
  // overlap. Keep the anchor on the shape and add at most two view units of gap.
  if (tokenCost > 0) {
    let distance = Infinity;
    const above = [...layout.boxes].sort((a, b) => b.y1 - a.y1);
    const below = [...layout.boxes].sort((a, b) => a.y0 - b.y0);
    for (const candidate of candidates) {
      if (!candidate.above && !candidate.below) continue;
      const box = pillInkReach({ ...viewPill(candidate, layout.view, layout.ground), scale, boardPx: layout.boardPx });
      let shift = 0;
      for (const obstacle of candidate.above ? above : below) {
        if (box.x0 >= obstacle.x1 || box.x1 <= obstacle.x0) continue;
        if (box.y0 >= obstacle.y1 || box.y1 <= obstacle.y0) continue;
        const dy = candidate.above ? obstacle.y0 - box.y1 - 1 / scale : obstacle.y1 - box.y0 + 1 / scale;
        shift += Math.abs(dy);
        box.y0 += dy;
        box.y1 += dy;
      }
      if (shift === 0 || shift > 2 || shift > distance) continue;
      const pushed = { ...candidate, offsetPx: (candidate.offsetPx ?? 0) + shift * scale };
      if (!allowed(pushed)) continue;
      const other = overlap(box, otherBoxes);
      if (shift < distance || other < otherCost) {
        best = pushed;
        distance = shift;
        otherCost = other;
      }
    }
  }
  // A name can still sit on another name (a trap's beside an area's) when
  // the only token-clear spot is that one. Slide it along its pointer,
  // within the same two view units, to the nearest spot that clears the
  // tokens and the other names both (ISO-LABEL-OVERLAP).
  if (otherCost > 0) {
    const obstacles = [...layout.boxes, ...otherBoxes];
    let distance = Infinity;
    for (const candidate of candidates) {
      if (!candidate.above && !candidate.below) continue;
      const box = pillInkReach({ ...viewPill(candidate, layout.view, layout.ground), scale, boardPx: layout.boardPx });
      let shift = 0;
      for (let round = 0; round < obstacles.length + 1; round++) {
        const hit = obstacles.find((o) => overlap(box, [o]) > 0);
        if (!hit) break;
        const dy = candidate.above ? hit.y0 - box.y1 - 1 / scale : hit.y1 - box.y0 + 1 / scale;
        shift += Math.abs(dy);
        box.y0 += dy;
        box.y1 += dy;
      }
      if (shift === 0 || shift > 2 || shift >= distance || overlap(box, obstacles) > 0) continue;
      const pushed = { ...candidate, offsetPx: (candidate.offsetPx ?? 0) + shift * scale };
      if (!allowed(pushed)) continue;
      best = pushed;
      distance = shift;
    }
  }
  return best;
}

/**
 * What the token label layout (useBoardText.ts) reads in the isometric view,
 * all in view units (docs/design/design-v1-isometric-view.md 5.4): where each
 * token's decor lays out, and the pills and map labels the labels keep off,
 * each where the board draws it. A pan moves none of these, so a pan lays
 * out nothing.
 */

/**
 * Where a token's decor lays out: a standee's frame, where its art stands,
 * with the ring under it, or for a creature lying flat a box its size on
 * its footprint's middle at the drawn ground under it (relief/standee.ts,
 * 5.2). A standee standing as its 3D model carries its figure's drawn box
 * (`figure`), which reaches past the frame as the model is wide, tall or
 * low, so names keep off the figure (D-261127-701).
 */
export function decorPlace(view: View, g: Grid, t: ViewToken, standee: { frame: VBox; ring: VBox; figure?: VBox } | undefined, ground = 0): { x: number; y: number; ring?: VBox; figure?: VBox } {
  if (standee) return { x: standee.frame.x0, y: standee.frame.y0, ring: standee.ring, ...(standee.figure ? { figure: standee.figure } : {}) };
  const fp = footprint(t);
  // On the drawn ground under it (`ground`, cells), where the ground stage lays its picture, at its drawn spot (docs/design/design-v1-snap-off.md 6.2).
  const at = drawnAt(g, t);
  const c = toView(view, { x: at.x + fp.w / 2, y: at.y + fp.h / 2 }, ground);
  return { x: c.x - fp.w / 2, y: c.y - fp.h / 2 };
}

/**
 * The box a map label's ink can touch as the board draws it, `ground` the
 * drawn ground of a cell in cells. One that stands (by the stand rule over
 * its ink, labelShape.ts labelStands) is a block on its anchor at the drawn
 * ground there, its text centered on the block's middle with LABEL_INK's
 * reach round it. One lying flat draws on the ground stage, each part
 * lifted with the cell it lies on, so its box holds its ink box seen at the
 * lowest and the highest ground under it, and every part between.
 */
export function mapLabelInk(label: Pick<Label, "x" | "y" | "text" | "size">, view: View, upright: boolean, ground: (x: number, y: number) => number, measure: MeasureText): Box {
  const k = label.size;
  if (upright) {
    const { box } = labelShape(label, view, { measure, upright: true, ground: ground(label.x, label.y) });
    const middle = box.y + box.height / 2;
    return { x0: box.x - LABEL_INK.side * k, y0: middle - LABEL_INK.above * k, x1: box.x + box.width + LABEL_INK.side * k, y1: middle + LABEL_INK.below * k };
  }
  const ink = labelInkBox(label, measure);
  let low = Infinity;
  let high = -Infinity;
  for (let y = Math.floor(ink.y0); y < Math.ceil(ink.y1); y++) {
    for (let x = Math.floor(ink.x0); x < Math.ceil(ink.x1); x++) {
      const g = ground(x + 0.5, y + 0.5);
      low = Math.min(low, g);
      high = Math.max(high, g);
    }
  }
  const corners = [low, high].flatMap((z) => [toView(view, { x: ink.x0, y: ink.y0 }, z), toView(view, { x: ink.x1, y: ink.y0 }, z), toView(view, { x: ink.x1, y: ink.y1 }, z), toView(view, { x: ink.x0, y: ink.y1 }, z)]);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** A published pill where the board stands it: on its point at the drawn ground there, and on its own side of it beside a bar too, as IsoParts.tsx MarkPill draws it. */
export function viewPill(spec: PillSpec, view: View, ground: (x: number, y: number) => number): PillSpec {
  const v = toView(view, spec, ground(spec.x, spec.y));
  return { ...spec, x: v.x, y: v.y, flip: false };
}

/** A box of view units in the label layout's pixels at a zoom (useBoardText.ts `within`). */
export function pixelsOf(box: Box, scale: number): Box {
  return { x0: box.x0 * scale, y0: box.y0 * scale, x1: box.x1 * scale, y1: box.y1 * scale };
}
