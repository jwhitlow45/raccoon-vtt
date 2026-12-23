import { memo, useMemo } from "react";
import { Group, Shape } from "react-konva";
import { viewMapsOf } from "#shared/keys.ts";
import { FOG_SUBCELLS, type FogTile, type RoomState } from "#shared/model.ts";
import { withExploredByAny } from "../features/vision/exploredFog.ts";
import { FogRaster } from "../lib/fogTiles.ts";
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

/** Past this many changed places, one copy of the region around them is cheaper than one copy each, as for the fog image (FogShape.tsx). */
const COPY_ONCE_FROM = 8;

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
 * Where the ground is fully hidden, one pixel a sub-cell. It is the fog's
 * own raster with nothing on the soft edge, which lies on revealed ground.
 */
class HiddenMask {
  readonly raster: FogRaster;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly image: ImageData | null;
  private version = 0;

  constructor(bounds: { w: number; h: number }) {
    this.raster = new FogRaster(bounds, [255, 255, 255], 0);
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.raster.width;
    this.canvas.height = this.raster.height;
    this.ctx = this.canvas.getContext("2d");
    this.image = this.ctx ? new ImageData(this.raster.rgba, this.raster.width, this.raster.height) : null;
    if (this.ctx && this.image) this.ctx.putImageData(this.image, 0, 0);
  }

  get ok(): boolean {
    return this.ctx !== null;
  }

  update(tiles: Record<string, FogTile | undefined>, sceneId: string): number {
    const dirty = this.raster.update(tiles, sceneId);
    if (dirty.length === 0) return this.version;
    if (this.ctx && this.image) {
      if (dirty.length < COPY_ONCE_FROM) {
        for (const r of dirty) this.ctx.putImageData(this.image, 0, 0, r.x, r.y, r.w, r.h);
      } else {
        const x0 = Math.min(...dirty.map((r) => r.x));
        const y0 = Math.min(...dirty.map((r) => r.y));
        const x1 = Math.max(...dirty.map((r) => r.x + r.w));
        const y1 = Math.max(...dirty.map((r) => r.y + r.h));
        this.ctx.putImageData(this.image, 0, 0, x0, y0, x1 - x0, y1 - y0);
      }
    }
    return ++this.version;
  }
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
  const mask = useMemo(() => new HiddenMask(bounds), [sceneId, bounds.w, bounds.h]);
  const version = useMemo(() => mask.update(known, sceneId), [mask, known, sceneId]);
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
