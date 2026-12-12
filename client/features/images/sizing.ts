import { pixelsFit, TRANSPARENT_MAP_PIXELS, type ImageHeader } from "#shared/imagePixels.ts";
import { MAX_MAP_SIDE, MAX_SOURCE_PIXELS, MAX_SOURCE_SIDE, PHONE_CANVAS_PIXELS, type Device } from "../uvtt/limits.ts";

/**
 * Size math for the client-side downscale before an upload (design section
 * 11.1). Pure, so it is tested without a browser.
 */

/** Token images: the server keeps 512 px, so 1024 px leaves it room to resample well. */
export const TOKEN_UPLOAD_MAX_PX = 1024;
/** The server's body limit for token uploads (design 10.7). */
export const TOKEN_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The size to draw an image at so its long side is at most `maxPx`, keeping
 * the aspect ratio and never enlarging. Null when it already fits, so the
 * original bytes can go up untouched.
 */
export function fitWithin(width: number, height: number, maxPx: number): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  const long = Math.max(width, height);
  if (long <= maxPx) return null;
  const scale = maxPx / long;
  return {
    width: Math.max(1, Math.min(maxPx, Math.round(width * scale))),
    height: Math.max(1, Math.min(maxPx, Math.round(height * scale))),
  };
}

/**
 * What to re-encode as. Photos stay JPEG. Anything that may have
 * transparency (PNG, WebP, GIF, AVIF) asks for WebP, which keeps the alpha
 * that cut-out token art depends on. A browser that cannot encode WebP
 * (Safari) hands back PNG instead, which keeps the alpha too.
 */
export function outputType(inputType: string): "image/jpeg" | "image/webp" {
  return /^image\/(jpeg|jpg|pjpeg)$/i.test(inputType) ? "image/jpeg" : "image/webp";
}

/** Keep the re-encoded file only when it actually came out smaller. */
export function smaller<T extends { size: number }>(original: T, encoded: T | null): T {
  return encoded && encoded.size > 0 && encoded.size < original.size ? encoded : original;
}

/**
 * A pasted map over this is re-encoded on a computer before it uploads
 * (docs/design/design-v1-paste.md 5). A paste hands over PNG: a painted 4096 px
 * map comes to about 15 MB that way, against a few MB as the file it was.
 */
export const PASTED_MAP_REENCODE_BYTES = 8 * 1024 * 1024;

/** Whether a pasted map is re-encoded first. A phone uploads the original, sparing its memory. */
export function reencodesPastedMap(bytes: number, device: Device): boolean {
  return device === "computer" && bytes > PASTED_MAP_REENCODE_BYTES;
}

/**
 * The re-encoded map, kept only when it is WebP and smaller. Safari's
 * `toBlob` hands back PNG when asked for WebP, which would gain nothing.
 */
export function keepsReencoded<T extends { size: number; type: string }>(original: T, encoded: T | null): T {
  return encoded && encoded.type === "image/webp" ? smaller(original, encoded) : original;
}

/**
 * Whether an image may have transparency, which a JPEG would lose. A
 * header that does not say, or no header, counts as yes.
 */
export function mayHaveAlpha(header: ImageHeader | null): boolean {
  return !header || (header.format !== "jpeg" && (header.channels === undefined || header.channels === 2 || header.channels === 4));
}

/**
 * Whether this device can draw a map of this size again, at its own size
 * or the server's 8,192 px if smaller: a phone or an iPad draws no canvas
 * past PHONE_CANVAS_PIXELS, and no browser past MAX_SOURCE_PIXELS.
 */
export function canRedrawMap(width: number, height: number, device: Device): boolean {
  if (!(width > 0) || !(height > 0) || width > MAX_SOURCE_SIDE || height > MAX_SOURCE_SIDE || width * height > MAX_SOURCE_PIXELS) return false;
  const target = fitWithin(width, height, MAX_MAP_SIDE) ?? { width, height };
  return device === "computer" || (width * height <= PHONE_CANVAS_PIXELS && target.width * target.height <= PHONE_CANVAS_PIXELS);
}

/**
 * Whether a map is drawn again before it uploads because the server would
 * refuse its pixels in its format (shared/imagePixels.ts), such as a large
 * interlaced PNG or progressive JPEG: drawn at its own size, or the
 * server's 8,192 px if smaller, as a WebP, whose limit any such size is
 * within. A map this device cannot draw goes up as it is, and the server's
 * refusal says what to do. An AVIF is always drawn again, apart from this
 * (scenes/upload.ts).
 */
export function redrawsForPixels(header: ImageHeader | null, device: Device): boolean {
  return header !== null && !pixelsFit(header) && canRedrawMap(header.width, header.height, device);
}

/**
 * Whether a map is drawn down before it uploads to the most pixels the
 * server keeps a map with transparency at (TRANSPARENT_MAP_PIXELS): a WebP
 * whose header says it has alpha, past those pixels. The server keeps no
 * more of such a map, and a WebP's decoder holds the whole picture and
 * more while it reads one: measured on Linux, the server's job for a 100
 * megapixel WebP map with soft-edged transparency needed about 1,070 MiB by
 * the measure its decoder's memory limit counts, and about 850 for the
 * same map drawn down here first, which a busy server still has. A PNG or
 * GIF is read in strips or held to fewer pixels, and goes up as it is. A
 * map this device cannot draw goes up as it is too.
 */
export function redrawsForTransparency(header: ImageHeader | null, device: Device): boolean {
  return (
    header !== null &&
    header.format === "webp" &&
    header.channels === 4 &&
    header.width * header.height > TRANSPARENT_MAP_PIXELS &&
    canRedrawMap(header.width, header.height, device)
  );
}

/**
 * The size a map drawn down for its transparency is drawn at: within the
 * pixels the server keeps such a map at, and within its 8,192 px a side,
 * shaped as the server shapes it (server/assets/process.ts
 * transparentRecipe), with both sides rounded down, so the server keeps
 * the upload at the size it arrives and draws nothing again.
 */
export function transparentMapSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (width * height <= TRANSPARENT_MAP_PIXELS && long <= MAX_MAP_SIDE) return { width, height };
  const side = Math.min(MAX_MAP_SIDE, Math.floor(Math.sqrt((TRANSPARENT_MAP_PIXELS * long) / short)));
  const other = Math.max(1, Math.floor((short * side) / long));
  return width >= height ? { width: side, height: other } : { width: other, height: side };
}

/**
 * Whether a map is drawn again before it uploads (scenes/upload.ts
 * fitPixels), and how: `transparent` for one drawn down to the pixels the
 * server keeps a map with transparency at (redrawsForTransparency), and
 * `jpeg` false for one drawn down for that alone, which goes up as it was
 * rather than as a JPEG that would lose its transparency. Every AVIF is
 * drawn again, since the server reads none. Null for a map that goes up as
 * it is.
 */
export function mapRedraw(header: ImageHeader | null, device: Device, avif: boolean): { transparent: boolean; jpeg: boolean } | null {
  if (avif) return { transparent: false, jpeg: true };
  const transparent = redrawsForTransparency(header, device);
  const forPixels = redrawsForPixels(header, device);
  if (!transparent && !forPixels) return null;
  return { transparent, jpeg: forPixels };
}

/**
 * Encodes an image drawn again for upload, given a way to encode the
 * canvas as a type: WebP where the browser can, which keeps alpha. Safari
 * hands back PNG when asked for WebP. That PNG is kept when the image may
 * have transparency and it is within `maxBytes`, and otherwise JPEG is
 * tried, which loses the alpha but keeps the upload, unless `jpeg` is
 * false. Null when nothing came out within `maxBytes`, or only a JPEG
 * would have.
 */
export async function encodeRedrawn(encode: (type: string) => Promise<Blob | null>, alpha: boolean, maxBytes: number, jpeg = true): Promise<Blob | null> {
  const fits = (blob: Blob | null, type: string): boolean => blob !== null && blob.type === type && blob.size > 0 && blob.size <= maxBytes;
  const first = await encode("image/webp");
  if (fits(first, "image/webp")) return first;
  if (alpha) {
    const png = first?.type === "image/png" ? first : await encode("image/png");
    if (fits(png, "image/png")) return png;
  }
  if (!jpeg) return null;
  const jpg = await encode("image/jpeg");
  return fits(jpg, "image/jpeg") ? jpg : null;
}
