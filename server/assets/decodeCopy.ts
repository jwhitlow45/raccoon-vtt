import { open, type FileHandle } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { AssetError } from "./errors.ts";

/**
 * A copy of an image that holds only what its decode reads, made before
 * libvips opens it (design section 11.1).
 *
 * Loaders read an image's metadata as they open it, before any size check
 * can run, and keep it in memory while they decode: text, EXIF, XMP,
 * colour profiles, comments and frames past the first, some of it
 * compressed. That memory follows what the file holds, not its pixels, so
 * the pixel limits (shared/imagePixels.ts) cannot bound it. The pipeline
 * itself reads only the first frame's pixels, the palette and
 * transparency, the colour profile and the orientation, so the copy keeps
 * those and leaves the rest out. The variants carry no metadata either
 * way.
 *
 * A colour profile is kept up to ICC_MAX_BYTES, which real profiles are
 * well within, and left out past it: the image then decodes as sRGB. The
 * EXIF block that holds the orientation is kept up to EXIF_MAX_BYTES, the
 * most a JPEG's EXIF segment can hold.
 *
 * The walk reads each part's header and copies or skips its bytes through
 * one read window and one write buffer, so it costs little memory whatever
 * the file holds. It reads
 * no further than the file, which the upload limits already bound, and
 * refuses a file of more than MAX_PARTS parts. A file whose structure does
 * not hold together (a part that runs past the end, a missing end marker,
 * a first part that is not the header) is refused as an image the server
 * cannot read.
 */

export const ICC_MAX_BYTES = 4 * 1024 * 1024;
export const EXIF_MAX_BYTES = 65_533;
/** More parts than any encoder writes: a 32 MiB PNG in 8 KiB data chunks has about 4,000. */
export const MAX_PARTS = 1 << 20;

const BLOCK = 1 << 20;

const bad = () => new AssetError(422, "bad_image");

/**
 * Reads a file through a one-block window, and writes the copy through a
 * one-block buffer, so the walk holds two blocks however long the file,
 * and reads each byte about once however many parts it has. What `bytes`
 * and `window` answer is good until the next read, and a caller that keeps
 * it copies it.
 */
class Walk {
  #in: FileHandle;
  #out: FileHandle;
  readonly size: number;
  #buffer: Buffer;
  #block: Buffer = Buffer.alloc(0);
  #blockStart = 0;
  #parts = 0;
  #pending: Buffer = Buffer.alloc(BLOCK);
  #pendingLength = 0;

  constructor(input: FileHandle, output: FileHandle, size: number) {
    this.#in = input;
    this.#out = output;
    this.size = size;
    this.#buffer = Buffer.alloc(Math.min(BLOCK, size));
  }

  /** Counts one part, and refuses a file of too many. */
  part(): void {
    if (++this.#parts > MAX_PARTS) throw bad();
  }

  /** `length` bytes at `position`, all within the file, or a refusal. */
  async bytes(position: number, length: number): Promise<Buffer> {
    if (position < 0 || length < 0 || position + length > this.size) throw bad();
    if (position >= this.#blockStart && position + length <= this.#blockStart + this.#block.length) {
      return this.#block.subarray(position - this.#blockStart, position - this.#blockStart + length);
    }
    if (length > BLOCK) {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await this.#in.read(buffer, 0, length, position);
      if (bytesRead < length) throw bad();
      return buffer;
    }
    const want = Math.min(BLOCK, this.size - position);
    const { bytesRead } = await this.#in.read(this.#buffer, 0, want, position);
    if (bytesRead < length) throw bad();
    this.#block = this.#buffer.subarray(0, bytesRead);
    this.#blockStart = position;
    return this.#block.subarray(0, length);
  }

  async byte(position: number): Promise<number> {
    return (await this.bytes(position, 1))[0]!;
  }

  /**
   * The file's bytes from `position` to the end of the window, read anew
   * only when `position` is outside it, so a search that goes on from where
   * it stopped never reads the same block twice. Empty at the end of the
   * file.
   */
  async window(position: number): Promise<Buffer> {
    if (position >= this.#blockStart && position < this.#blockStart + this.#block.length) return this.#block.subarray(position - this.#blockStart);
    return position >= this.size ? Buffer.alloc(0) : this.bytes(position, Math.min(BLOCK, this.size - position));
  }

  /** How many bytes the copy holds so far. */
  written = 0;

  /** Adds `data` to the copy. Small writes are gathered, as a file may have a million parts. */
  async write(data: Buffer): Promise<void> {
    if (data.length === 0) return;
    if (this.#pendingLength + data.length > this.#pending.length) await this.flush();
    if (data.length >= this.#pending.length) await this.#out.write(data);
    else {
      data.copy(this.#pending, this.#pendingLength);
      this.#pendingLength += data.length;
    }
    this.written += data.length;
  }

  /** Writes what has been gathered. */
  async flush(): Promise<void> {
    if (this.#pendingLength === 0) return;
    await this.#out.write(this.#pending, 0, this.#pendingLength);
    this.#pendingLength = 0;
  }

  /** Writes over bytes the copy already holds, at `position`. */
  async patch(position: number, data: Buffer): Promise<void> {
    await this.flush();
    await this.#out.write(data, 0, data.length, position);
  }

  /** Copies the file's bytes from `start` to `end` into the copy. */
  async copy(start: number, end: number): Promise<void> {
    for (let at = start; at < end; at += BLOCK) await this.write(await this.bytes(at, Math.min(BLOCK, end - at)));
  }
}

/**
 * Writes the copy of `srcPath` to `destPath`. The source is a JPEG, PNG,
 * WebP or GIF, as the upload's magic bytes said (process.ts sniffImage).
 */
export async function writeDecodeCopy(srcPath: string, destPath: string): Promise<void> {
  const input = await open(srcPath, "r");
  try {
    const output = await open(destPath, "w");
    try {
      const walk = new Walk(input, output, (await input.stat()).size);
      const magic = await walk.bytes(0, Math.min(12, walk.size));
      if (magic.subarray(0, 8).equals(PNG_SIGNATURE)) await copyPng(walk);
      else if (magic[0] === 0xff && magic[1] === 0xd8) await copyJpeg(walk);
      else if (magic.toString("latin1", 0, 4) === "RIFF" && magic.toString("latin1", 8, 12) === "WEBP") await copyWebp(walk);
      else if (magic.toString("latin1", 0, 6) === "GIF87a" || magic.toString("latin1", 0, 6) === "GIF89a") await copyGif(walk);
      else throw bad();
      await walk.flush();
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

// ---------------------------------------------------------------- PNG

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The header, the palette and transparency, the pixels, the end, and the colour chunks a decoder may apply. */
const PNG_KEPT = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND", "gAMA", "cHRM", "sRGB"]);

/**
 * Keeps the chunks in PNG_KEPT, the first colour profile (iCCP), if it
 * comes before the pixels and inflates within ICC_MAX_BYTES, and the first
 * EXIF chunk, if it is within EXIF_MAX_BYTES. Only the first of each is
 * looked at, as a decoder reads only the first, so a file of many profiles
 * costs one inflate.
 * Text chunks, which may be compressed, and every other chunk are left
 * out, and so is anything after IEND.
 */
async function copyPng(walk: Walk): Promise<void> {
  await walk.write(PNG_SIGNATURE);
  let at = 8;
  let first = true;
  let seenPixels = false;
  let seenIcc = false;
  let seenExif = false;
  for (;;) {
    walk.part();
    const head = await walk.bytes(at, 8);
    const length = head.readUInt32BE(0);
    const type = head.toString("latin1", 4, 8);
    if (length > 0x7fffffff || !/^[A-Za-z]{4}$/.test(type)) throw bad();
    const end = at + 12 + length;
    if (end > walk.size) throw bad();
    if (first && (type !== "IHDR" || length !== 13)) throw bad();
    first = false;
    let keep = PNG_KEPT.has(type);
    if (type === "iCCP" && !seenIcc) {
      seenIcc = true;
      keep = !seenPixels && length <= ICC_MAX_BYTES && iccInflatesWithin(await walk.bytes(at + 8, length));
    } else if (type === "eXIf" && !seenExif) {
      seenExif = true;
      keep = length <= EXIF_MAX_BYTES;
    }
    if (keep) await walk.copy(at, end);
    if (type === "IDAT") seenPixels = true;
    if (type === "IEND") return;
    at = end;
  }
}

/** Whether an iCCP chunk's profile inflates to at most ICC_MAX_BYTES: a name of 1 to 79 bytes, a zero, method 0, then the zlib data. */
function iccInflatesWithin(data: Buffer): boolean {
  const nul = data.indexOf(0);
  if (nul < 1 || nul > 79 || data[nul + 1] !== 0) return false;
  try {
    inflateSync(data.subarray(nul + 2), { maxOutputLength: ICC_MAX_BYTES });
    return true;
  } catch {
    return false;
  }
}

// --------------------------------------------------------------- JPEG

const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const COM = 0xfe;
const SOS = 0xda;
const EOI = 0xd9;
const ICC_HEAD = Buffer.from("ICC_PROFILE\0", "latin1");

/**
 * Keeps every segment the decoder reads (frame, tables, scans and their
 * data, restart intervals) and, of the application segments, the first
 * JFIF and Adobe ones, which say how the colours are coded, the first EXIF
 * one, and the colour profile's segments if together they are within
 * ICC_MAX_BYTES. Comments, XMP and every other application segment are
 * left out, and so is anything after the end marker.
 */
async function copyJpeg(walk: Walk): Promise<void> {
  await walk.write(Buffer.from([0xff, 0xd8]));
  let at = 2;
  let keptJfif = false;
  let keptAdobe = false;
  let keptExif = false;
  // A profile's segments are held until the first scan, so that one over the limit is left out whole: part of one is refused as damaged.
  let icc: Buffer[] | null = [];
  let iccBytes = 0;
  for (;;) {
    walk.part();
    if ((await walk.byte(at)) !== 0xff) throw bad();
    at = await lastFill(walk, at);
    const marker = await walk.byte(at + 1);
    if (marker === EOI) {
      await walk.write(Buffer.from([0xff, EOI]));
      return;
    }
    if (marker === 0x00 || marker === 0xd8) throw bad();
    if (standalone(marker)) {
      // A restart or TEM marker has no length. Outside a scan the decoder passes over it.
      await walk.write(Buffer.from([0xff, marker]));
      at += 2;
      continue;
    }
    const length = (await walk.bytes(at + 2, 2)).readUInt16BE(0);
    if (length < 2) throw bad();
    const end = at + 2 + length;
    if (end > walk.size) throw bad();
    const body = (size: number) => walk.bytes(at + 4, Math.min(size, length - 2));
    const startsWith = async (text: string) => (await body(text.length)).toString("latin1") === text;
    if (marker === SOS && icc) {
      for (const segment of icc) await walk.write(segment);
      icc = null;
    }
    if (marker >= APP0 && marker <= 0xef) {
      if (marker === APP0 && !keptJfif && (await startsWith("JFIF\0"))) {
        keptJfif = true;
        await walk.copy(at, end);
      } else if (marker === APP14 && !keptAdobe && (await startsWith("Adobe"))) {
        keptAdobe = true;
        await walk.copy(at, end);
      } else if (marker === APP1 && !keptExif && (await startsWith("Exif\0\0"))) {
        keptExif = true;
        await walk.copy(at, end);
      } else if (marker === APP2 && icc && (await body(ICC_HEAD.length)).equals(ICC_HEAD)) {
        iccBytes += length - 2;
        if (iccBytes > ICC_MAX_BYTES) icc = null;
        else icc.push(Buffer.from(await walk.bytes(at, 2 + length)));
      }
    } else if (marker !== COM) {
      await walk.copy(at, end);
    }
    at = end;
    if (marker === SOS) at = await copyScanData(walk, at);
  }
}

/** Where the run of 0xFF that starts at `at` ends. The run is fill bytes before a marker, searched a window at a time. */
async function lastFill(walk: Walk, at: number): Promise<number> {
  for (;;) {
    const window = await walk.window(at + 1);
    if (window.length === 0) throw bad();
    let i = 0;
    while (i < window.length && window[i] === 0xff) i++;
    at += i;
    if (i < window.length) return at;
  }
}

/** A marker with no length after it: a restart marker, or TEM. */
function standalone(marker: number): boolean {
  return (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01;
}

/**
 * Copies a scan's coded data, which runs to the next marker: a 0xFF, any
 * fill 0xFF bytes after it, then anything but a zero (a coded 0xFF) or a
 * restart marker, both of which belong to the data. Answers where that
 * marker's last 0xFF is, as fill bytes before a marker are left out of the
 * copy. Read, searched and written a window at a time, as coded data holds
 * a 0xFF every few hundred bytes.
 */
async function copyScanData(walk: Walk, start: number): Promise<number> {
  let at = start;
  // Where a run of 0xFF began that the last window ended in, or -1. The run is written once the byte after it shows it is data.
  let run = -1;
  for (;;) {
    const window = await walk.window(at);
    if (window.length === 0) throw bad();
    let i = run < 0 ? window.indexOf(0xff) : 0;
    while (i >= 0 && i < window.length) {
      if (run < 0) run = at + i++;
      while (i < window.length && window[i] === 0xff) i++;
      if (i === window.length) break;
      const code = window[i]!;
      if (code !== 0x00 && !(code >= 0xd0 && code <= 0xd7)) {
        await walk.write(window.subarray(0, Math.max(0, run - at)));
        return at + i - 1;
      }
      if (run < at) await writeFill(walk, at - run);
      run = -1;
      i = window.indexOf(0xff, i + 1);
    }
    await walk.write(window.subarray(0, run < 0 ? window.length : Math.max(0, run - at)));
    at += window.length;
  }
}

const FILL = Buffer.alloc(4096, 0xff);

/** Writes `count` 0xFF bytes: a run of them from windows already gone. */
async function writeFill(walk: Walk, count: number): Promise<void> {
  for (let left = count; left > 0; left -= FILL.length) await walk.write(FILL.subarray(0, Math.min(left, FILL.length)));
}

// --------------------------------------------------------------- WebP

const VP8X_ICC = 0x20;
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

/**
 * Keeps the image's own chunks (VP8X, ALPH, VP8, VP8L, ANIM and the first
 * frame of an animation, the only one a variant reads), the colour profile
 * if it is within ICC_MAX_BYTES and the EXIF chunk if it is within
 * EXIF_MAX_BYTES, the first of each only. XMP, later frames and unknown
 * chunks are left out, and VP8X's flags are set to what the copy holds.
 */
async function copyWebp(walk: Walk): Promise<void> {
  // A RIFF size past the file's end fails at the first chunk read past it.
  const riffEnd = 8 + (await walk.bytes(4, 4)).readUInt32LE(0);
  // The RIFF size and VP8X's flags are written once the copy's chunks are known.
  await walk.write(Buffer.from("RIFF\0\0\0\0WEBP", "latin1"));
  let vp8xAt = -1;
  let vp8xFlags = 0;
  let seenIcc = false;
  let seenExif = false;
  let keptIcc = false;
  let keptExif = false;
  let keptFrame = false;
  let first: string | null = null;
  for (let at = 12; at < riffEnd; ) {
    walk.part();
    const head = await walk.bytes(at, 8);
    const fourcc = head.toString("latin1", 0, 4);
    const size = head.readUInt32LE(4);
    const end = at + 8 + size + (size & 1);
    if (at + 8 + size > riffEnd) throw bad();
    first ??= fourcc;
    if (first !== "VP8X" && first !== "VP8 " && first !== "VP8L") throw bad();
    let keep = false;
    if (first !== "VP8X") {
      // A simple file is its one coded image.
      await walk.copy(at, Math.min(end, riffEnd));
      break;
    } else if (fourcc === "VP8X") {
      if (vp8xAt >= 0 || size < 10) throw bad();
      vp8xAt = walk.written;
      vp8xFlags = (await walk.bytes(at + 8, 1))[0]!;
      keep = true;
    } else if (fourcc === "ICCP" && !seenIcc) {
      keep = keptIcc = size <= ICC_MAX_BYTES;
      seenIcc = true;
    } else if (fourcc === "EXIF" && !seenExif) {
      keep = keptExif = size <= EXIF_MAX_BYTES;
      seenExif = true;
    } else if (fourcc === "ANMF") {
      keep = !keptFrame;
      keptFrame = true;
    } else {
      keep = fourcc === "ALPH" || fourcc === "VP8 " || fourcc === "VP8L" || fourcc === "ANIM";
    }
    if (keep) await walk.copy(at, Math.min(end, riffEnd));
    at = end;
  }
  const riffSize = Buffer.alloc(4);
  riffSize.writeUInt32LE(walk.written - 8);
  await walk.patch(4, riffSize);
  if (vp8xAt >= 0) {
    const flags = (vp8xFlags & ~(VP8X_ICC | VP8X_EXIF | VP8X_XMP)) | (keptIcc ? VP8X_ICC : 0) | (keptExif ? VP8X_EXIF : 0);
    await walk.patch(vp8xAt + 8, Buffer.from([flags]));
  }
}

// ---------------------------------------------------------------- GIF

/**
 * Keeps the header, the global palette and the first frame with the
 * graphic control block before it, which holds its transparency. Comments,
 * application blocks and every later frame are left out.
 */
async function copyGif(walk: Walk): Promise<void> {
  const screen = await walk.bytes(0, 13);
  let at = 13 + paletteBytes(screen[10]!);
  await walk.copy(0, at);
  let control: Buffer | null = null;
  for (;;) {
    walk.part();
    const introducer = await walk.byte(at);
    if (introducer === 0x21) {
      const label = await walk.byte(at + 1);
      const end = await skipSubBlocks(walk, at + 2);
      // A graphic control block is 4 bytes of data. Only those are kept, however many sub-blocks the file puts after them.
      if (label === 0xf9) control = (await walk.byte(at + 2)) >= 4 ? Buffer.concat([Buffer.from([0x21, 0xf9, 4]), await walk.bytes(at + 3, 4), Buffer.from([0])]) : null;
      at = end;
    } else if (introducer === 0x2c) {
      const descriptor = await walk.bytes(at, 10);
      const end = await skipSubBlocks(walk, at + 10 + paletteBytes(descriptor[9]!) + 1);
      if (control) await walk.write(control);
      await walk.copy(at, end);
      await walk.write(Buffer.from([0x3b]));
      return;
    } else {
      throw bad();
    }
  }
}

/** The size of the colour table a packed flags byte announces. */
function paletteBytes(flags: number): number {
  return flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0;
}

/** Where a run of data sub-blocks starting at `start` ends, past its zero terminator. Read a window at a time, since a run may hold millions. */
async function skipSubBlocks(walk: Walk, start: number): Promise<number> {
  let at = start;
  for (;;) {
    const window = await walk.window(at);
    if (window.length === 0) throw bad();
    let i = 0;
    while (i < window.length) {
      const size = window[i]!;
      if (size === 0) return at + i + 1;
      i += 1 + size;
    }
    at += i;
  }
}
