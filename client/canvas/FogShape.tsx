import { memo, useMemo } from "react";
import { Group, Shape } from "react-konva";
import { FOG_SUBCELLS, type FogTile, type RoomState } from "#shared/model.ts";
import { FogRaster } from "../lib/fogTiles.ts";
import { RasterCanvas } from "../lib/rasterCanvas.ts";
import { boardTheme } from "../lib/theme.ts";
import { useRoomView } from "../state/view.ts";
import { fogSeam } from "./fogSeam.ts";
import { useIsoGround } from "./relief/context.ts";

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const FOG_RGB = hexToRgb(boardTheme.color.fog);
/** How far past the scene's edge the fog frame reaches, in cells. Far enough for any zoom. */
const FRAME_CELLS = 10_000;

/**
 * The committed fog as one image node (design section 13.3).
 *
 * The bitmap is drawn into an offscreen canvas at one pixel per sub-cell (4
 * per cell), rewritten only where tiles changed, then stretched over the
 * scene with smoothing off, so every pixel of a fogged sub-cell stays
 * fully opaque at any zoom. Everything
 * outside the scene's bounds is fogged too: a map's margin past the first
 * grid line has no tiles, and fail-closed means no tile, no view.
 *
 * Players see it opaque. The DM sees the same fog at half opacity, and
 * fainter still while lining up the grid, which needs the map's own lines
 * in view. `translucent` is only ever set for a DM, so nothing here can
 * thin a player's fog.
 *
 * The frame and the image meet at the scene's edge without leaving a
 * partly covered pixel between them (fogSeam.ts). On Isometric's turned
 * ground they overlap by a pixel there, so the DM's translucent fog draws
 * as one image first (Konva's isolated group) and is tinted once.
 */
export const FogShape = memo(function FogShape(props: {
  sceneId: string;
  bounds: { w: number; h: number };
  tiles: RoomState["fogTiles"];
  translucent: boolean;
}) {
  const { sceneId, bounds, tiles, translucent } = props;
  const aligning = useRoomView((s) => s.local.tool === "grid");
  const isometric = useIsoGround() !== null;
  const canvas = useMemo(() => new RasterCanvas(new FogRaster(bounds, FOG_RGB)), [sceneId, bounds.w, bounds.h]);
  const version = useMemo(() => canvas.copy(canvas.raster.update(tiles as Record<string, FogTile | undefined>, sceneId)), [canvas, tiles, sceneId]);

  const w = canvas.canvas.width / FOG_SUBCELLS;
  const h = canvas.canvas.height / FOG_SUBCELLS;
  return (
    <Group listening={false} opacity={translucent ? (aligning ? 0.2 : 0.5) : 1} isolated={translucent && isometric}>
      <Shape
        listening={false}
        perfectDrawEnabled={false}
        // Not read by Konva: a changed value is what makes react-konva redraw the layer.
        fogVersion={version}
        // The isolated group's image covers what this says the shape paints.
        selfRectFunc={() => ({ x: -FRAME_CELLS, y: -FRAME_CELLS, width: w + FRAME_CELLS * 2, height: h + FRAME_CELLS * 2 })}
        sceneFunc={(ctx) => {
          const native = ctx._context;
          native.save();
          native.fillStyle = boardTheme.color.fog;
          const { hole, clip } = fogSeam(native.getTransform(), w, h);
          native.beginPath();
          native.rect(-FRAME_CELLS, -FRAME_CELLS, w + FRAME_CELLS * 2, h + FRAME_CELLS * 2);
          native.rect(hole.x, hole.y, hole.w, hole.h);
          native.fill("evenodd");
          if (clip) {
            native.beginPath();
            native.rect(clip.x, clip.y, clip.w, clip.h);
            native.clip();
          }
          if (canvas.ok) {
            native.imageSmoothingEnabled = false;
            native.drawImage(canvas.canvas, 0, 0, w, h);
          } else {
            // No 2D context (out of memory): fog everything rather than show the map.
            native.fillRect(0, 0, w, h);
          }
          native.restore();
        }}
      />
    </Group>
  );
});
