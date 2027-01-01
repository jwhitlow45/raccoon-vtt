/** An image held as RGBA bytes, one pixel a fog sub-cell (FogRaster, SightRaster). */
type Raster = { readonly width: number; readonly height: number; readonly rgba: Uint8ClampedArray<ArrayBuffer> };

/** Past this many changed places, one copy of the region around them is cheaper than one copy each. */
const COPY_ONCE_FROM = 8;

/**
 * A raster and the offscreen canvas it is copied into, which the board
 * draws as one image. Only the places the raster rewrote are copied, which
 * matters on vision scenes, where the party's sight and exploration change
 * on most moves.
 */
export class RasterCanvas<R extends Raster> {
  readonly raster: R;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly image: ImageData | null;
  private version = 0;

  constructor(raster: R) {
    this.raster = raster;
    this.canvas = document.createElement("canvas");
    this.canvas.width = raster.width;
    this.canvas.height = raster.height;
    this.ctx = this.canvas.getContext("2d");
    this.image = this.ctx ? new ImageData(raster.rgba, raster.width, raster.height) : null;
    if (this.ctx && this.image) this.ctx.putImageData(this.image, 0, 0);
  }

  /** Whether the canvas could be made. Out of memory there is no 2D context, and each board then draws the ground as hidden or not seen. */
  get ok(): boolean {
    return this.ctx !== null;
  }

  /** Copies the places the raster just rewrote, and returns a count of the copies that had any, so a Konva node redraws exactly then. */
  copy(dirty: readonly { x: number; y: number; w: number; h: number }[]): number {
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
