import { randomUUID } from "node:crypto";
import { open, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileTypeFromFile } from "file-type";
import type SharpModule from "sharp";
import type { Metadata, OutputInfo, SharpOptions, WebpOptions } from "sharp";
import { BRAND_BYTES, isAvif } from "#shared/imageHeader.ts";
import { pixelLimit, sideLimit, type ImageFormat, type ImageHeader } from "#shared/imagePixels.ts";
import { MODEL_LIMITS } from "#shared/limits.ts";
import { writeDecodeCopy } from "./decodeCopy.ts";
import { AssetError } from "./errors.ts";
import { KINDS, type AssetKind, type Variant, type VariantSpec } from "./kinds.ts";

/**
 * The image pipeline: magic-byte sniffing, then sharp, one job at a time
 * (design section 11.1).
 *
 * libvips can decode dozens of formats, several of them (SVG, PDF, TIFF with
 * exotic codecs, raw camera files) with a long history of parser bugs. Every
 * loader is blocked at boot and only the four formats the server reads are
 * let back in. The pipeline always reads from a file on disk, so only the
 * `File` flavour of each loader is unblocked. A buffer or stream input is
 * refused outright, which keeps a future caller from bypassing the
 * temp-file path (and its size and hash accounting) by accident.
 *
 * GIF is `Nsgif` (libnsgif, the small decoder libvips prefers). The HEIF
 * loader stays blocked, so the server decodes no AVIF or HEIC: an AVIF's
 * decoded size depends on parts of the file that a check made before the
 * decode cannot reliably read. The client draws an AVIF again as WebP
 * before it uploads, and the magic-byte check refuses one that arrives
 * anyway.
 */
const ALLOWED_LOADERS = ["VipsForeignLoadJpegFile", "VipsForeignLoadPngFile", "VipsForeignLoadWebpFile", "VipsForeignLoadNsgifFile"];

let loaded: Promise<typeof SharpModule> | undefined;

/**
 * sharp, configured, loaded on first use rather than when this module is
 * imported. The server's process imports this module for the queue and the
 * sniff, and never loads libvips: only the decoder's child decodes
 * (decoder.ts).
 */
function loadSharp(): Promise<typeof SharpModule> {
  loaded ??= import("sharp").then(({ default: sharp }) => {
    sharp.block({ operation: ["VipsForeignLoad"] });
    sharp.unblock({ operation: ALLOWED_LOADERS });
    // One libvips thread per image and no operation cache: the queue runs
    // one job at a time, and the pixel limits were measured so
    // (shared/imagePixels.ts). More threads would each hold buffers of
    // their own.
    sharp.concurrency(1);
    sharp.cache(false);
    return sharp;
  });
  return loaded;
}

/** Process-wide sharp settings. Safe to call more than once. */
export async function configureSharp(): Promise<void> {
  await loadSharp();
}

/** `file-type` extensions the server reads. APNG is a PNG that the PNG loader reads as its first frame. */
const ALLOWED_TYPES = new Set(["jpg", "png", "apng", "webp", "gif"]);

/** The first `bytes` of a file, or all of a shorter one. */
async function readStart(path: string, bytes: number): Promise<Uint8Array> {
  const file = await open(path, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await file.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/**
 * Checks the first bytes of the file, never the Content-Type the sender
 * claimed. SVG has no magic bytes (it is XML text), so it can never match.
 * An AVIF has a refusal of its own, whose words say to upload it from the
 * device, which draws it again: it reaches here from a link, an image
 * search or a room import, never from the app's own upload. It is told by
 * the client's own rule (isAvif), since `file-type` names a HEIF that is
 * AVIF only by its compatible brands a HEIC.
 */
export async function sniffImage(path: string): Promise<string> {
  const type = await fileTypeFromFile(path);
  if (type && ALLOWED_TYPES.has(type.ext)) return type.ext;
  throw new AssetError(415, isAvif(await readStart(path, BRAND_BYTES)) ? "unsupported_avif" : "unsupported_type");
}

export type ProcessedVariant = {
  name: Variant;
  /** A temporary file, owned by the caller once this returns. */
  path: string;
  width: number;
  height: number;
  bytes: number;
};

/** Truncated or damaged files are refused instead of half-decoded. */
const FAIL_ON = "warning";

/** The variants' WebP settings, the same however a variant is made, but for a transparent image's effort where its variant says (kinds.ts). A change to them bumps PIPELINE. */
const WEBP = { quality: 82 } as const;

const FORMATS: Readonly<Record<string, ImageFormat>> = { jpeg: "jpeg", png: "png", webp: "webp", gif: "gif" };

/**
 * What the header says, in the terms the limits use. A JPEG is 8 bits a
 * sample. A fact libvips leaves out counts as its costliest value.
 */
export function headerOf(meta: Metadata): ImageHeader | null {
  const format = meta.format ? FORMATS[meta.format] : undefined;
  if (!format || !(meta.width > 0) || !(meta.height > 0)) return null;
  const bits = format === "jpeg" || meta.depth === "uchar" ? 8 : 16;
  return { format, width: meta.width, height: meta.height, progressive: meta.isProgressive, channels: meta.channels, bits };
}

/**
 * Reads the header and refuses an image over its format's pixel limit or
 * side limit (shared/imagePixels.ts) before anything decodes it. Its path
 * is the decode's copy (withDecodeCopy), which holds no metadata for a
 * loader to read, so `metadata()` reads the header alone: measured on
 * every input of the limits' table, it never took more than 11 MiB, and it
 * reads a header with no pixel data behind it. Answers the input options
 * every decode of the image then uses, which hold libvips to the same
 * pixel limit. The size it checks is the first frame's, the only one a
 * variant decodes.
 */
export async function checkPixels(srcPath: string): Promise<SharpOptions> {
  const sharp = await loadSharp();
  const header = headerOf(await sharp(srcPath, { limitInputPixels: false, failOn: FAIL_ON }).metadata());
  if (!header) throw new AssetError(422, "bad_image");
  const limit = pixelLimit(header);
  if (header.width * header.height > limit) {
    throw new AssetError(422, "image_size", { extra: { format: header.format, maxPixels: limit } });
  }
  const side = sideLimit(header);
  if (Math.max(header.width, header.height) > side) {
    throw new AssetError(422, "image_size", { extra: { format: header.format, maxSide: side } });
  }
  return { limitInputPixels: limit, failOn: FAIL_ON };
}

/**
 * Runs `use` on a copy of the image that holds only what its decode reads
 * (decodeCopy.ts), and removes the copy after. Every libvips read of an
 * upload goes through one. The copy is made in the system's temporary
 * directory, which in the decoder's child is its job's own, so a child
 * that dies leaves nothing behind (decoder.ts).
 */
async function withDecodeCopy<T>(srcPath: string, use: (path: string) => Promise<T>): Promise<T> {
  const path = join(tmpdir(), `source-${randomUUID()}`);
  try {
    await writeDecodeCopy(srcPath, path);
    return await use(path);
  } finally {
    // Windows can hold the file a moment after libvips closes it. A copy left here goes with the job's directory (decoder.ts), so a finished decode stands.
    await rm(path, { force: true }).catch(() => undefined);
  }
}

/**
 * Where a job's variant is made before it moves into place. One token a
 * job, so the server can remove what a decoder that died mid-job left
 * behind (decoder.ts).
 */
export function variantTempPath(tmpDir: string, token: string, name: Variant): string {
  return join(tmpDir, `variant-${token}-${name}.webp`);
}

/**
 * Makes every variant of one image as WebP in `tmpDir`. Re-encoding is what
 * neutralizes polyglots: the output holds only decoded pixels, and sharp
 * writes no metadata unless asked, so EXIF (GPS included), comments and any
 * bytes smuggled after the image are gone.
 *
 * `autoOrient()` runs before the resize, so a phone photo with an EXIF
 * rotation keeps its orientation even when the client skipped its own
 * downscale. Variants are made from the original rather than from each
 * other, because JPEG shrink-on-load makes that both sharper and cheap.
 * The header is checked against its format's pixel limit before anything
 * decodes the image. A model's sheet is checked for its shape next, and
 * keeps its alpha as every image does.
 *
 * A variant with a rule for transparent images (kinds.ts) is made last,
 * once the others have shown whether the image is: libwebp writes alpha
 * only when a pixel is less than opaque, so an image is transparent when a
 * variant already made came out with alpha. That reads no more of the image
 * than the variants do, and an image stored with an alpha channel that is
 * opaque throughout keeps the larger size. Such a variant is made without
 * the alpha channel: alpha that the smaller variants averaged away, such as
 * a few pixels just short of opaque, would otherwise make libwebp encode a
 * transparent picture at the larger size. The answer lists the variants in
 * the table's order all the same.
 */
export async function processImage(srcPath: string, kind: AssetKind, tmpDir: string, token: string = randomUUID()): Promise<ProcessedVariant[]> {
  const sharp = await loadSharp();
  const specs = KINDS[kind].variants;
  const out: ProcessedVariant[] = specs.map(({ name }) => ({ name, path: variantTempPath(tmpDir, token, name), width: 0, height: 0, bytes: 0 }));
  try {
    return await withDecodeCopy(srcPath, async (copy) => {
      const input = await checkPixels(copy);
      if (kind === "model") await checkModelSheet(copy, input);
      const meta = await sharp(copy, input).metadata();
      const made: number[] = [];
      const order = [...specs.keys()].sort((a, b) => Number(specs[a]!.transparent !== undefined) - Number(specs[b]!.transparent !== undefined));
      for (const i of order) {
        const spec = specs[i]!;
        const variant = out[i]!;
        const rule = spec.transparent;
        const transparent = rule !== undefined && (await isTransparent(sharp, made.map((j) => out[j]!.path), meta));
        const recipe = rule && transparent ? transparentRecipe(spec, rule, meta) : { maxSide: spec.maxSide, webp: WEBP };
        // Opaque in the variants already made, so made opaque: alpha that only this larger variant would keep goes with the channel.
        const dropAlpha = rule !== undefined && !transparent && meta.hasAlpha;
        const info = await makeVariant(sharp, copy, input, twoSteps(meta), recipe.maxSide, variant.path, recipe.webp, dropAlpha);
        variant.width = info.width;
        variant.height = info.height;
        variant.bytes = info.size;
        made.push(i);
      }
      return out;
    });
  } catch (err) {
    await removeFiles(out.map((v) => v.path));
    if (err instanceof AssetError) throw err;
    throw new AssetError(422, "bad_image", { cause: err });
  }
}

/**
 * Whether the image's pixels can be read at all: a decode of the whole file
 * at its smallest size, through the same copy and limits as a job's. Asked
 * after a job failed in a decoder held to its memory (decoder.ts
 * failureAfter), since a loader can word an allocation it could not make
 * the same as data it could not read: libwebp's "unable to read pixels" is
 * either. Every loader still reads all of a file's pixel data to make a
 * small copy, so a file that failed for its data fails here too, and one
 * read here failed for want of memory.
 */
export async function decodesAtAll(srcPath: string): Promise<boolean> {
  const sharp = await loadSharp();
  try {
    return await withDecodeCopy(srcPath, async (copy) => {
      const input = await checkPixels(copy);
      await sharp(copy, input).resize({ width: 64, height: 64, fit: "inside" }).raw().toBuffer();
      return true;
    });
  } catch {
    return false;
  }
}

/** Whether the image is transparent: a variant already made has alpha, or, with none made yet, its header says it has an alpha channel. */
async function isTransparent(sharp: typeof SharpModule, madePaths: string[], meta: Metadata): Promise<boolean> {
  if (madePaths.length === 0) return meta.hasAlpha;
  for (const path of madePaths) if ((await sharp(path).metadata()).hasAlpha) return true;
  return false;
}

/**
 * A transparent image's variant: within maxSide and within the rule's
 * pixels, whatever its shape, so a long map keeps its length, at the rule's
 * effort.
 *
 * The WebP encoder holds the whole picture, and it encodes the alpha as an
 * image of its own, holding that plane again several times over with the
 * tables its compression searches, more the more the alpha varies.
 * Measured on Linux, a transparent 8,192 px square took 930 to about 2,900
 * MiB over the decoder's idle size. At 6,144 by
 * 6,144 pixels and effort 3, every drawn or painted map measured took 750
 * to 810 MiB, with sizes and quality within a tenth of effort 4's. Effort 3
 * is the highest whose alpha encode skips the search that costs effort 4
 * about 320 MiB more at this size. Lower efforts saved nothing more for the
 * alpha and made larger files, and at effort 1 libwebp refused a detailed
 * 8,192 px map outright.
 */
function transparentRecipe(spec: VariantSpec, rule: NonNullable<VariantSpec["transparent"]>, meta: Metadata): { maxSide: number; webp: WebpOptions } {
  const long = Math.max(meta.width, meta.height);
  const short = Math.min(meta.width, meta.height);
  return { maxSide: Math.min(spec.maxSide, Math.floor(Math.sqrt((rule.maxPixels * long) / short))), webp: { ...WEBP, effort: rule.effort } };
}

/** The EXIF orientations that turn an image by 90, 180 or 270 degrees, mirrored or not. */
const TURNS: ReadonlySet<number> = new Set([3, 4, 5, 6, 7, 8]);

/**
 * Whether the image's variants are made in two steps (makeVariant): it is
 * turned, or its decoder holds the whole image rather than reading it in
 * strips, as the WebP and GIF decoders always do and the JPEG and PNG ones
 * do for a progressive or interlaced image (shared/imagePixels.ts).
 */
function twoSteps(meta: Metadata): boolean {
  return TURNS.has(meta.orientation ?? 1) || meta.format === "webp" || meta.format === "gif" || meta.isProgressive === true;
}

/**
 * One variant, upright and within `maxSide`, as WebP at `path`.
 *
 * In one pass, memory that the reading side holds lasts until the encode
 * ends, and the WebP encoder holds the whole output too. sharp turns an
 * image after it resizes it, and since a turn reads its source out of
 * order, it first copies the whole resized image into memory: a turned
 * map's 8,192 px variant cost one more copy of itself, about 250 MiB with
 * transparency. A decoder that holds the whole image holds it the same way,
 * and a WebP's decoder also holds address space it never fills, which the
 * decoder's memory limit counts all the same (decoder.ts): measured on
 * Linux, a 100 megapixel WebP map took 150 to 200 MiB more in one pass
 * than in two. So such an image is made upright at the variant's size
 * first, as a PNG in the job's temporary directory, and the WebP is encoded
 * from that file once the reading side is gone. The encoder reads the same
 * pixels as in one pass, so the WebP is the same. An image read in strips,
 * unturned or mirrored alone, keeps one pass.
 */
async function makeVariant(
  sharp: typeof SharpModule,
  copy: string,
  input: SharpOptions,
  inTwoSteps: boolean,
  maxSide: number,
  path: string,
  webp: WebpOptions,
  dropAlpha = false,
): Promise<OutputInfo> {
  const resized = sharp(copy, input).autoOrient().resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true });
  const upright = dropAlpha ? resized.removeAlpha() : resized;
  if (!inTwoSteps) return upright.webp(webp).toFile(path);
  const between = join(tmpdir(), `upright-${randomUUID()}.png`);
  try {
    // The file lasts one variant, so a fast deflate matters more than its size.
    await upright.png({ compressionLevel: 1 }).toFile(between);
    // The pipeline's own file, at most maxSide square, so it needs no decode copy of its own.
    return await sharp(between, { limitInputPixels: maxSide * maxSide, failOn: FAIL_ON }).webp(webp).toFile(path);
  } finally {
    // As with the decode's copy, a file that cannot be removed at once goes with the job's directory.
    await rm(between, { force: true }).catch(() => undefined);
  }
}

/**
 * Whether an image is a model's sheet as the client draws it
 * (docs/design/design-v1-token-models.md 4.3, D-261127-188): 4 by 2 square
 * frames, so 2:1, at one of the widths whose frames, mobile copy and
 * thumbnail all keep whole-pixel edges.
 */
export function modelSheetFits(width: number, height: number): boolean {
  return (MODEL_LIMITS.sheetWidthsPx as readonly number[]).includes(width) && height * MODEL_LIMITS.sheetColumns === width * MODEL_LIMITS.sheetRows;
}

/**
 * Refuses a sheet of any other shape, before a variant is made. The size is
 * read as drawn, after the EXIF turn `autoOrient` applies to every variant,
 * so a tag that would turn a sheet on its side is refused rather than
 * stored as frames the board would cut wrong.
 */
async function checkModelSheet(srcPath: string, input: SharpOptions): Promise<void> {
  const sharp = await loadSharp();
  const { autoOrient } = await sharp(srcPath, input).metadata();
  if (!modelSheetFits(autoOrient.width, autoOrient.height)) throw new AssetError(422, "bad_model_sheet");
}

/**
 * An image's size as drawn, turned upright as `autoOrient()` turns it, from
 * its header alone, for an imported image's credit (openverse.ts).
 */
export async function uprightSize(srcPath: string): Promise<{ width: number; height: number }> {
  const sharp = await loadSharp();
  const meta = await withDecodeCopy(srcPath, (copy) => sharp(copy, { limitInputPixels: false }).metadata()).catch((err: unknown) => {
    throw err instanceof AssetError ? err : new AssetError(422, "bad_image", { cause: err });
  });
  const width = meta.autoOrient?.width ?? meta.width;
  const height = meta.autoOrient?.height ?? meta.height;
  if (!width || !height) throw new AssetError(422, "bad_image");
  return { width, height };
}

export async function removeFiles(paths: string[]): Promise<void> {
  await Promise.all(paths.map((p) => unlink(p).catch(() => undefined)));
}

/**
 * One sharp job at a time, at most `maxJobs` waiting or running. Live
 * uploads go ahead of background work (room imports), so an import of a
 * hundred images delays a phone's token upload by one job at most.
 *
 * A full queue answers 503 with Retry-After. The client keeps retrying for a
 * minute, so a burst at the start of a session just waits its turn.
 */
export class ProcessingQueue {
  readonly maxJobs: number;
  #running = false;
  #waiting: Array<{ start: () => void; background: boolean }> = [];

  constructor(maxJobs = 8) {
    this.maxJobs = maxJobs;
  }

  get size(): number {
    return this.#waiting.length + (this.#running ? 1 : 0);
  }

  run<T>(job: () => Promise<T>, opts: { background?: boolean } = {}): Promise<T> {
    if (this.size >= this.maxJobs) {
      return Promise.reject(new AssetError(503, "busy", { retryAfter: 5 }));
    }
    const background = opts.background ?? false;
    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
        this.#running = true;
        job()
          .then(resolve, reject)
          .finally(() => {
            this.#running = false;
            this.#next();
          });
      };
      const entry = { start, background };
      if (background) {
        this.#waiting.push(entry);
      } else {
        const firstBackground = this.#waiting.findIndex((w) => w.background);
        if (firstBackground === -1) this.#waiting.push(entry);
        else this.#waiting.splice(firstBackground, 0, entry);
      }
      if (!this.#running) this.#next();
    });
  }

  #next(): void {
    if (this.#running) return;
    const entry = this.#waiting.shift();
    entry?.start();
  }
}
