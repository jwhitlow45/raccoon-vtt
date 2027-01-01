import { memo, useMemo } from "react";
import { Group, Shape } from "react-konva";
import { viewMapsOf } from "#shared/keys.ts";
import { FOG_SUBCELLS, type RoomState } from "#shared/model.ts";
import { withExploredByAny } from "../features/vision/exploredFog.ts";
import { FogRaster } from "../lib/fogTiles.ts";
import { RasterCanvas } from "../lib/rasterCanvas.ts";
import { useRoomView } from "../state/view.ts";
import type { Affine } from "./fogSeam.ts";
import { useIsoGround } from "./relief/context.ts";

/**
 * The stripes over hidden ground, in CSS pixels at every zoom. The DM's
 * tint (FogShape.tsx) lies over them and halves them, and on black, where
 * the tint alone shows nothing, they still read 2.15 to 1. They lean from
 * upper left to lower right, across difficult ground's and the trap zones'
 * hatch, so the two never read as one pattern.
 */
export const STRIPE = { width: 1.5, spacing: 14, color: "rgba(255, 255, 255, 0.5)" } as const;

/** The stripe tile's side in device pixels, a whole number so that the tiles meet without a seam. */
export function stripeTilePx(ratio: number): number {
  return Math.max(1, Math.round(STRIPE.spacing * ratio));
}

/**
 * Where the tiles start on the canvas, for a scene drawn by `t`: at the
 * scene's corner, so the stripes move with the ground in a pan, and on a
 * whole device pixel, so every stripe is drawn alike and Isometric's kept
 * picture scrolls by exact pixels (relief/kept.ts). Within one tile of the
 * canvas's corner, since the pattern repeats.
 */
export function stripeStart(t: Pick<Affine, "e" | "f">, tilePx: number): { x: number; y: number } {
  const within = (v: number) => ((Math.round(v) % tilePx) + tilePx) % tilePx;
  return { x: within(t.e), y: within(t.f) };
}

/** One pattern for each pixel ratio, kept for the page. */
const patterns = new Map<number, CanvasPattern>();

function stripePattern(ratio: number): CanvasPattern | null {
  const made = patterns.get(ratio);
  if (made) return made;
  const size = stripeTilePx(ratio);
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  const g = tile.getContext("2d");
  if (!g) return null;
  g.strokeStyle = STRIPE.color;
  g.lineWidth = STRIPE.width * ratio;
  g.beginPath();
  // The tile's own diagonal, and the two beside it, whose edges reach into the other corners.
  for (const x of [-size, 0, size]) {
    g.moveTo(x - size, -size);
    g.lineTo(x + 2 * size, 2 * size);
  }
  g.stroke();
  const pattern = g.createPattern(tile, "repeat");
  if (pattern) patterns.set(ratio, pattern);
  return pattern;
}

/**
 * Draws the stripes where `mask` has ink, on a canvas with nothing on it
 * yet: the second draw keeps only what the first one covers, everywhere on
 * the canvas, so anything drawn before it would go.
 */
export function paintStripes(g: CanvasRenderingContext2D, mask: CanvasImageSource, w: number, h: number, pattern: CanvasPattern, ratio: number): void {
  const start = stripeStart(g.getTransform(), stripeTilePx(ratio));
  g.save();
  // The fog image's own sub-cells, to the pixel.
  g.imageSmoothingEnabled = false;
  g.drawImage(mask, 0, 0, w, h);
  g.setTransform(1, 0, 0, 1, start.x, start.y);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = pattern;
  g.fillRect(-start.x, -start.y, g.canvas.width, g.canvas.height);
  g.restore();
}

/**
 * Thin stripes over the ground no player has, for the DM alone: on dark art
 * the tint by itself leaves hidden and shown ground looking the same.
 * `tiles` is the fog the DM's board draws. On a per-player scene the tint
 * covers what a player explored alone, so the stripes read that layer
 * beside it and leave the ground clear. A board mounts them only for a DM's
 * fog, so a player's page, the TV and a preview hold no node that could
 * draw them. They add nothing to the fog, which draws as it always has.
 *
 * It stands first in its layer: in Top-down the tokens' own, which is
 * empty then, so the stripes lie under every creature and need no canvas of
 * their own. Isometric's ground is one layer with the map already on it, so
 * there the stripes draw in a group of their own first, as the DM's fog
 * does.
 *
 * A pan works nothing out: it repeats one image draw and one fill. Lining
 * up the grid needs the map's own lines in view, so it draws no stripes.
 */
export const FogStripes = memo(function FogStripes(props: { sceneId: string; bounds: { w: number; h: number }; tiles: RoomState["fogTiles"] }) {
  const { sceneId, bounds, tiles } = props;
  const aligning = useRoomView((s) => s.local.tool === "grid");
  const isometric = useIsoGround() !== null;
  const exploredAny = useRoomView((s) => (s.floorView ? viewMapsOf(s.floorView).exploredAny : undefined));
  const known = withExploredByAny(tiles, exploredAny);
  // Where the ground is fully hidden: the fog's own raster with nothing on the soft edge, which lies on revealed ground.
  const mask = useMemo(() => new RasterCanvas(new FogRaster(bounds, [255, 255, 255], 0)), [sceneId, bounds.w, bounds.h]);
  const version = useMemo(() => mask.copy(mask.raster.update(known, sceneId)), [mask, known, sceneId]);
  if (aligning) return null;

  const w = mask.canvas.width / FOG_SUBCELLS;
  const h = mask.canvas.height / FOG_SUBCELLS;
  return (
    <Group listening={false} isolated={isometric}>
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        // Not read by Konva: a changed value is what makes react-konva redraw the layer.
        stripesVersion={version}
        // The isolated group's image covers what this says the shape paints.
        selfRectFunc={() => ({ x: 0, y: 0, width: w, height: h })}
        sceneFunc={(ctx) => {
          const ratio = ctx.getCanvas().getPixelRatio();
          const pattern = stripePattern(ratio);
          // Without a 2D context (out of memory) the tint alone marks the fog.
          if (mask.ok && pattern) paintStripes(ctx._context, mask.canvas, w, h, pattern, ratio);
        }}
      />
    </Group>
  );
});
