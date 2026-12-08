import type { ImageHeader } from "./imagePixels.ts";

/**
 * What an image's own first bytes say about it: its format, its size, and
 * the facts the server's pixel limits go by (imagePixels.ts), read before
 * anything decodes a pixel. A map's upload reads it to draw a map the
 * server would refuse again as one it takes (client/features/scenes/upload.ts).
 * The server reads the header with its own decoder and has the last word,
 * so a fact this cannot read is left out, and the limits take it at its
 * costliest.
 */

/** How much of a file to read for its header: a JPEG's frame header can follow a large EXIF or ICC block. */
export const HEADER_BYTES = 2 * 1024 * 1024;

function u16be(b: Uint8Array, i: number): number {
  return (b[i]! << 8) | b[i + 1]!;
}
function u32be(b: Uint8Array, i: number): number {
  return ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!);
}
function u16le(b: Uint8Array, i: number): number {
  return b[i]! | (b[i + 1]! << 8);
}
function u24le(b: Uint8Array, i: number): number {
  return b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
}
function ascii(b: Uint8Array, i: number, text: string): boolean {
  for (let k = 0; k < text.length; k++) if (b[i + k] !== text.charCodeAt(k)) return false;
  return true;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Channels each PNG colour type decodes to: grey, RGB, palette (RGB, or RGBA with tRNS), grey with alpha, RGBA. */
const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 3, 4: 2, 6: 4 };

function png(b: Uint8Array): ImageHeader | null {
  if (b.length < 33 || !PNG_SIGNATURE.every((v, i) => b[i] === v) || !ascii(b, 12, "IHDR")) return null;
  const colourType = b[25]!;
  let channels = PNG_CHANNELS[colourType];
  // A palette with transparency decodes to RGBA. tRNS comes before the first IDAT.
  for (let at = 33; colourType === 3 && at + 8 <= b.length; at += 12 + u32be(b, at)) {
    if (ascii(b, at + 4, "IDAT")) break;
    if (ascii(b, at + 4, "tRNS")) channels = 4;
  }
  return { format: "png", width: u32be(b, 16), height: u32be(b, 20), progressive: b[28] === 1, channels, bits: b[24] === 16 ? 16 : 8 };
}

function webp(b: Uint8Array): ImageHeader | null {
  if (b.length < 30 || !ascii(b, 0, "RIFF") || !ascii(b, 8, "WEBP")) return null;
  if (ascii(b, 12, "VP8 ")) return { format: "webp", width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  if (ascii(b, 12, "VP8L")) {
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, "VP8X")) return { format: "webp", width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  return null;
}

/** JPEG start-of-frame markers, which carry the size: C0 to CF except C4 (tables), C8 (reserved) and CC (arithmetic tables). */
function isFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/** Progressive frames: C2, C6, CA and CE. */
const PROGRESSIVE = new Set([0xc2, 0xc6, 0xca, 0xce]);

function jpeg(b: Uint8Array): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (isFrame(marker)) return { format: "jpeg", width: u16be(b, i + 7), height: u16be(b, i + 5), progressive: PROGRESSIVE.has(marker), channels: b[i + 9], bits: 8 };
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Every other segment says its own length, which counts its two length bytes.
    i += 2 + u16be(b, i + 2);
  }
  return null;
}

function gif(b: Uint8Array): ImageHeader | null {
  if (b.length < 10 || !(ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"))) return null;
  return { format: "gif", width: u16le(b, 6), height: u16le(b, 8) };
}

/**
 * An AVIF's size from its first `ispe` property, and its bit depth from its
 * first `pixi`, read by their four-letter names in the boxes of its header.
 */
function avif(b: Uint8Array): ImageHeader | null {
  if (b.length < 16 || !ascii(b, 4, "ftyp") || !(ascii(b, 8, "avif") || ascii(b, 8, "avis"))) return null;
  const end = Math.min(b.length, 64 * 1024);
  let size: { width: number; height: number } | null = null;
  let bits: number | undefined;
  for (let at = 0; at + 16 <= end; at++) {
    if (!size && ascii(b, at, "ispe")) size = { width: u32be(b, at + 8), height: u32be(b, at + 12) };
    if (bits === undefined && ascii(b, at, "pixi") && b[at + 8]! > 0) bits = b[at + 9];
  }
  return size ? { format: "avif", ...size, ...(bits === undefined ? {} : { bits }) } : null;
}

/** The header of a JPEG, PNG, WebP, GIF or AVIF, or null for anything else or a size of zero. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const header = png(bytes) ?? jpeg(bytes) ?? webp(bytes) ?? gif(bytes) ?? avif(bytes);
  return header && header.width > 0 && header.height > 0 ? header : null;
}
