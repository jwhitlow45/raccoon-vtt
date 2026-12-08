import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileTypeFromFile } from "file-type";
import type SharpModule from "sharp";
import type { Metadata, SharpOptions } from "sharp";
import { HEADER_BYTES, readAvifItems, startsAsIsoMedia, type AvifItems } from "#shared/imageHeader.ts";
import { pixelLimit, type ImageFormat, type ImageHeader } from "#shared/imagePixels.ts";
import { MODEL_LIMITS } from "#shared/limits.ts";
import { AssetError } from "./errors.ts";
import { KINDS, type AssetKind, type Variant } from "./kinds.ts";

/**
 * The image pipeline: magic-byte sniffing, then sharp, one job at a time
 * (design section 11.1).
 *
 * libvips can decode dozens of formats, several of them (SVG, PDF, TIFF with
 * exotic codecs, raw camera files) with a long history of parser bugs. Every
 * loader is blocked at boot and only the five formats the app accepts are let
 * back in. The pipeline always reads from a file on disk, so only the `File`
 * flavour of each loader is unblocked. A buffer or stream input is refused
 * outright, which keeps a future caller from bypassing the temp-file path
 * (and its size and hash accounting) by accident.
 *
 * GIF is `Nsgif` (libnsgif, the small decoder libvips prefers). AVIF comes
 * through the HEIF loader. The prebuilt libvips in sharp has no HEVC decoder,
 * so HEIC still fails there, and the magic-byte check refuses it first anyway.
 */
const ALLOWED_LOADERS = [
  "VipsForeignLoadJpegFile",
  "VipsForeignLoadPngFile",
  "VipsForeignLoadWebpFile",
  "VipsForeignLoadNsgifFile",
  "VipsForeignLoadHeifFile",
];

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

/** `file-type` extensions the app accepts. APNG is a PNG that the PNG loader reads as its first frame. */
const ALLOWED_TYPES = new Set(["jpg", "png", "apng", "webp", "gif", "avif"]);

/**
 * Checks the first bytes of the file, never the Content-Type the sender
 * claimed. SVG has no magic bytes (it is XML text), so it can never match.
 */
export async function sniffImage(path: string): Promise<string> {
  const type = await fileTypeFromFile(path);
  if (!type || !ALLOWED_TYPES.has(type.ext)) {
    throw new AssetError(415, "unsupported_type");
  }
  return type.ext;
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

const FORMATS: Readonly<Record<string, ImageFormat>> = { jpeg: "jpeg", png: "png", webp: "webp", gif: "gif", heif: "avif" };

/**
 * What the header says, in the terms the limits use. A JPEG is 8 bits a
 * sample. A fact libvips leaves out counts as its costliest value. An
 * AVIF's size is its largest item's, alpha included, from its items as
 * readAvifItems read them, which libvips' size, the primary item's, is
 * one of.
 */
export function headerOf(meta: Metadata, avif?: AvifItems): ImageHeader | null {
  const format = meta.format ? FORMATS[meta.format] : undefined;
  if (!format || !(meta.width > 0) || !(meta.height > 0)) return null;
  if (format === "avif") return avif ? { format, width: avif.width, height: avif.height, coded: avif.coded } : null;
  const bits = format === "jpeg" || meta.depth === "uchar" ? 8 : 16;
  return { format, width: meta.width, height: meta.height, progressive: meta.isProgressive, channels: meta.channels, bits };
}

/** The file's first HEADER_BYTES, or all of a smaller file. */
async function readHead(srcPath: string): Promise<Uint8Array> {
  const file = await open(srcPath, "r");
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await file.read(buffer, 0, HEADER_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/**
 * Reads the header and refuses an image over its format's pixel limit
 * (shared/imagePixels.ts) before anything decodes it. `metadata()` reads
 * the header alone: measured on every input of the limits' table, it never
 * took more than 11 MiB, and it reads a header with no pixel data behind
 * it. Answers the input options every decode of the image then uses, which
 * hold libvips to the same limit. The size it checks is the first frame's,
 * the only one a variant decodes.
 *
 * An AVIF's items are read from its own boxes first, before libheif reads
 * them, and one with an item drawn from others, or whose items cannot be
 * read in full from the file's first HEADER_BYTES, is refused as
 * `image_layout`.
 */
export async function checkPixels(srcPath: string): Promise<SharpOptions> {
  const sharp = await loadSharp();
  const head = await readHead(srcPath);
  const avif = startsAsIsoMedia(head) ? readAvifItems(head) : undefined;
  if (avif === null || avif?.coded === false) throw new AssetError(422, "image_layout");
  const header = headerOf(await sharp(srcPath, { limitInputPixels: false, failOn: FAIL_ON }).metadata(), avif);
  if (!header) throw new AssetError(422, "bad_image");
  const limit = pixelLimit(header);
  if (header.width * header.height > limit) {
    throw new AssetError(422, "image_size", { extra: { format: header.format, maxPixels: limit } });
  }
  return { limitInputPixels: limit, failOn: FAIL_ON };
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
 */
export async function processImage(srcPath: string, kind: AssetKind, tmpDir: string, token: string = randomUUID()): Promise<ProcessedVariant[]> {
  const sharp = await loadSharp();
  const out: ProcessedVariant[] = [];
  try {
    const input = await checkPixels(srcPath);
    if (kind === "model") await checkModelSheet(srcPath, input);
    for (const { name, maxSide } of KINDS[kind].variants) {
      const path = variantTempPath(tmpDir, token, name);
      out.push({ name, path, width: 0, height: 0, bytes: 0 });
      const info = await sharp(srcPath, input)
        .autoOrient()
        .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(path);
      const last = out[out.length - 1]!;
      last.width = info.width;
      last.height = info.height;
      last.bytes = info.size;
    }
    return out;
  } catch (err) {
    await removeFiles(out.map((v) => v.path));
    if (err instanceof AssetError) throw err;
    throw new AssetError(422, "bad_image", { cause: err });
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
  const meta = await sharp(srcPath, { limitInputPixels: false })
    .metadata()
    .catch((err: unknown) => {
      throw new AssetError(422, "bad_image", { cause: err });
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
