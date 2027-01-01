import { memo, useEffect, useMemo, useState } from "react";
import { Group, Shape } from "react-konva";
import { sightOf } from "#shared/keys.ts";
import type { Scene } from "#shared/model.ts";
import { fogSeam } from "../../canvas/fogSeam.ts";
import { useIsoGround } from "../../canvas/relief/context.ts";
import { RasterCanvas } from "../../lib/rasterCanvas.ts";
import { useRoomView } from "../../state/view.ts";
import { NOT_SEEN, PARTY_PALETTE, SightRaster, VEIL_PALETTE, type Palette, type Rgba } from "./sightRaster.ts";
import type { SightMode } from "./sightMode.ts";

/** How far past the scene's edge the overlay reaches, in cells, as the fog's frame does. */
const FRAME_CELLS = 10_000;

/**
 * The most tiles written in one frame. A move changes a handful and a door
 * a few dozen, but a snapshot, a light level or vision turned on can change
 * every one of a 200 x 200 scene's 169. Writing those at once measured
 * about 4 ms with Chrome's CPU slowed four times, the phone budget of
 * docs/design/design-v1-maps-vision.md 4.3.6, so the rest wait for the next
 * frames, a few dozen at a time. Those tiles show their old levels for a
 * frame or two, which only shades the map: the server has already decided
 * which creatures players get.
 */
const TILES_PER_FRAME = 48;

function css(rgba: readonly number[]): string {
  return `rgba(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${(rgba[3] ?? 0) / 255})`;
}

/** Opaque unseen pixels can overlap the frame in an isolated surface, then receive their tint once. */
export function sightPaint(mode: SightMode, isometric: boolean): { palette: Palette; opacity: number } {
  const palette = mode === "party" ? PARTY_PALETTE : VEIL_PALETTE;
  if (!isometric) return { palette, opacity: 1 };
  const opacity = palette[NOT_SEEN][3] / 255;
  const normalize = (c: Rgba): Rgba => [c[0], c[1], c[2], Math.round(c[3] / opacity)];
  return { palette: [normalize(palette[0]), normalize(palette[1]), normalize(palette[2]), normalize(palette[3])], opacity };
}

/**
 * The party's sight on the overlay layer, below the fog image (section
 * 4.3.7): one image of the scene at one pixel per sub-cell, drawn with
 * smoothing on so its edges are soft. Smoothing is safe here, as it is not
 * for the fog: the server has already withheld every creature out of
 * sight, and the opaque, unsmoothed fog still guards unexplored ground.
 *
 * It redraws when the sight tiles in the view change and when the camera
 * moves. Its only animation frames are the few that finish a change too
 * large for one (TILES_PER_FRAME), and then it stops.
 */
export const SightOverlay = memo(function SightOverlay(props: { scene: Pick<Scene, "id" | "bounds">; mode: SightMode }) {
  const { scene, mode } = props;
  const sight = useRoomView((s) => (s.floorView ? sightOf(s.floorView) : undefined));
  const isometric = useIsoGround() !== null;
  const paint = useMemo(() => sightPaint(mode, isometric), [mode, isometric]);
  const drawn = useMemo(() => new RasterCanvas(new SightRaster(scene.bounds, paint.palette)), [scene.id, scene.bounds.w, scene.bounds.h, paint]);
  // Counts the frames spent finishing a large change, each one an update that writes the next tiles.
  const [frame, setFrame] = useState(0);
  const version = useMemo(() => drawn.copy(drawn.raster.update(sight, scene.id, TILES_PER_FRAME)), [drawn, sight, scene.id, frame]);
  useEffect(() => {
    // Changed tiles still wait for a later frame.
    if (!drawn.raster.behind) return;
    const id = requestAnimationFrame(() => setFrame((f) => f + 1));
    return () => cancelAnimationFrame(id);
  }, [drawn, version]);

  const w = scene.bounds.w;
  const h = scene.bounds.h;
  return <SightSurface drawn={drawn} palette={paint.palette} w={w} h={h} version={version} isometric={isometric} opacity={paint.opacity} />;
});

/** The frame and raster share one drawing surface. */
export function SightSurface({ drawn, palette, w, h, version, isometric, opacity }: { drawn: Pick<RasterCanvas<SightRaster>, "canvas" | "ok">; palette: Palette; w: number; h: number; version: number; isometric: boolean; opacity: number }) {
  const unseen = css(palette[NOT_SEEN]);
  return (
    <Group listening={false} isolated={isometric} opacity={opacity}>
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        // Not read by Konva: a changed value is what makes react-konva redraw the layer.
        sightVersion={version}
        selfRectFunc={() => ({ x: -FRAME_CELLS, y: -FRAME_CELLS, width: w + FRAME_CELLS * 2, height: h + FRAME_CELLS * 2 })}
        sceneFunc={(ctx) => {
          const g = ctx._context;
          g.save();
          // Slanted edges overlap inside the opaque unseen frame. The isolated group applies translucency once, as FogShape does.
          const { hole, clip } = fogSeam(g.getTransform(), w, h);
          // Past the scene's edge nothing is in sight, as fail-closed fog treats it.
          g.fillStyle = unseen;
          g.beginPath();
          g.rect(-FRAME_CELLS, -FRAME_CELLS, w + FRAME_CELLS * 2, h + FRAME_CELLS * 2);
          g.rect(hole.x, hole.y, hole.w, hole.h);
          g.fill("evenodd");
          if (clip) {
            g.beginPath();
            g.rect(clip.x, clip.y, clip.w, clip.h);
            g.clip();
          }
          if (drawn.ok) {
            g.imageSmoothingEnabled = true;
            g.drawImage(drawn.canvas, 0, 0, w, h);
          } else {
            g.fillRect(0, 0, w, h);
          }
          g.restore();
        }}
      />
    </Group>
  );
}
