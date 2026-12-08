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
/** Channels each PNG colour type decodes to: grey, RGB, palette (RGB), grey with alpha, RGBA. */
const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 3, 4: 2, 6: 4 };

/**
 * A grey, RGB or palette PNG with a tRNS chunk decodes with an alpha
 * channel, as libvips reads it: grey to 2 channels, RGB and palette to 4.
 * tRNS comes before the first IDAT, so channels are known once the chunks
 * up to it are read, and left out when the bytes end first.
 */
function png(b: Uint8Array): ImageHeader | null {
  if (b.length < 33 || !PNG_SIGNATURE.every((v, i) => b[i] === v) || !ascii(b, 12, "IHDR")) return null;
  const colourType = b[25]!;
  let channels: number | undefined;
  for (let at = 33; at + 8 <= b.length; at += 12 + u32be(b, at)) {
    if (ascii(b, at + 4, "IDAT")) {
      channels ??= PNG_CHANNELS[colourType];
      break;
    }
    if (ascii(b, at + 4, "tRNS")) channels = colourType === 0 ? 2 : colourType === 2 || colourType === 3 ? 4 : PNG_CHANNELS[colourType];
  }
  return { format: "png", width: u32be(b, 16), height: u32be(b, 20), progressive: b[28] === 1, ...(channels === undefined ? {} : { channels }), bits: b[24] === 16 ? 16 : 8 };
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

/**
 * A JPEG's frame header, and whether its decoder holds the whole image.
 * libvips counts a JPEG as progressive when it has more than one scan,
 * which a sequential frame has when its first scan (SOS) carries fewer
 * components than the frame: such a file decodes at a progressive one's
 * cost. For a sequential frame that fact waits for the first scan, and is
 * left out when the bytes end first.
 */
function jpeg(b: Uint8Array): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let frame: ImageHeader | null = null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) break;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (!frame && isFrame(marker)) {
      frame = { format: "jpeg", width: u16be(b, i + 7), height: u16be(b, i + 5), channels: b[i + 9], bits: 8 };
      if (PROGRESSIVE.has(marker)) return { ...frame, progressive: true };
    }
    if (marker === 0xda) return frame ? { ...frame, progressive: b[i + 4]! < frame.channels! } : null;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Every other segment says its own length, which counts its two length bytes.
    i += 2 + u16be(b, i + 2);
  }
  return frame;
}

function gif(b: Uint8Array): ImageHeader | null {
  if (b.length < 10 || !(ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"))) return null;
  return { format: "gif", width: u16le(b, 6), height: u16le(b, 8) };
}

/** Whether the bytes begin as an ISO base media file, such as an AVIF, a HEIC or an MP4, whose first box is `ftyp`. */
export function startsAsIsoMedia(b: Uint8Array): boolean {
  return b.length >= 12 && ascii(b, 4, "ftyp");
}

/** What an AVIF's items say about it, from its `meta` box (ISO/IEC 23008-12). */
export type AvifItems = {
  /**
   * Whether every image item is a coded AV1 image (`av01`) that states its
   * own size in an `ispe` property, the only AVIF the server decodes. An
   * item drawn from others, such as a grid (`grid`) or an overlay (`iovl`),
   * is decoded at a size its own payload sets, which no property bounds.
   * Exif and XMP items are not decoded and do not count.
   */
  coded: boolean;
  /** The largest `ispe` of any item, alpha and other auxiliary images included, or 0 when none has one. */
  width: number;
  height: number;
};

type Box = { type: string; body: number; end: number };

/**
 * The boxes from `from` to `to`, or null when one is malformed or runs past
 * `to`. A box's size counts its own header, and a size of 1 means a 64-bit
 * size follows. A size of 0, to the end of the file, cannot be checked
 * within a prefix, so it counts as malformed.
 */
function boxesIn(b: Uint8Array, from: number, to: number): Box[] | null {
  const out: Box[] = [];
  for (let at = from; at < to; ) {
    if (at + 8 > to) return null;
    let size = u32be(b, at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to || u32be(b, at + 8) !== 0) return null;
      size = u32be(b, at + 12);
      header = 16;
    }
    if (size < header || at + size > to) return null;
    out.push({ type: String.fromCharCode(b[at + 4]!, b[at + 5]!, b[at + 6]!, b[at + 7]!), body: at + header, end: at + size });
    at += size;
  }
  return out;
}

/** Item types that are not images and that no decoder draws: Exif, and XMP as `mime`. */
const NOT_IMAGES = new Set(["Exif", "mime"]);

/**
 * An AVIF's items and the largest size any of them states, or null when
 * its `meta` box does not lie whole within `b` or cannot be read in full.
 * The server refuses such a file, so a caller with only the start of a
 * file counts it the same way.
 */
export function readAvifItems(b: Uint8Array): AvifItems | null {
  if (!startsAsIsoMedia(b) || !(ascii(b, 8, "avif") || ascii(b, 8, "avis"))) return null;
  let meta: Box | undefined;
  for (let at = 0; at < b.length && !meta; ) {
    if (at + 8 > b.length) return null;
    const size = u32be(b, at);
    const large = size === 1 && at + 16 <= b.length;
    const total = large ? u32be(b, at + 8) * 2 ** 32 + u32be(b, at + 12) : size;
    if (total < 8) return null;
    if (ascii(b, at + 4, "meta")) {
      // Null, so refused, when the box runs past the bytes read.
      meta = boxesIn(b, at, Math.min(b.length, at + total))?.[0];
      if (!meta) return null;
    }
    at += total;
  }
  if (!meta || meta.body + 4 > meta.end) return null;
  const children = boxesIn(b, meta.body + 4, meta.end);
  const iinf = children?.find((box) => box.type === "iinf");
  const iprp = children?.find((box) => box.type === "iprp");
  if (!iinf || !iprp) return null;

  const types = new Map<number, string>();
  const countBytes = b[iinf.body] === 0 ? 2 : 4;
  if (iinf.body + 4 + countBytes > iinf.end) return null;
  const count = countBytes === 2 ? u16be(b, iinf.body + 4) : u32be(b, iinf.body + 4);
  const entries = boxesIn(b, iinf.body + 4 + countBytes, iinf.end);
  if (!entries || entries.length !== count || count === 0) return null;
  for (const infe of entries) {
    const version = b[infe.body];
    // Versions 0 and 1 name no item type. Version 3 has a 32-bit item id.
    if (infe.type !== "infe" || (version !== 2 && version !== 3)) return null;
    const idBytes = version === 2 ? 2 : 4;
    const typeAt = infe.body + 4 + idBytes + 2;
    if (typeAt + 4 > infe.end) return null;
    const id = idBytes === 2 ? u16be(b, infe.body + 4) : u32be(b, infe.body + 4);
    if (types.has(id)) return null;
    types.set(id, String.fromCharCode(b[typeAt]!, b[typeAt + 1]!, b[typeAt + 2]!, b[typeAt + 3]!));
  }

  const props = boxesIn(b, iprp.body, iprp.end);
  const ipco = props?.find((box) => box.type === "ipco");
  const properties = ipco ? boxesIn(b, ipco.body, ipco.end) : null;
  if (!props || !properties) return null;
  const sizes = new Map<number, { width: number; height: number }>();
  for (const ipma of props.filter((box) => box.type === "ipma")) {
    const version = b[ipma.body]!;
    const wide = (b[ipma.body + 3]! & 1) === 1;
    let at = ipma.body + 4;
    if (at + 4 > ipma.end) return null;
    const itemCount = u32be(b, at);
    at += 4;
    for (let i = 0; i < itemCount; i++) {
      const idBytes = version < 1 ? 2 : 4;
      if (at + idBytes + 1 > ipma.end) return null;
      const id = idBytes === 2 ? u16be(b, at) : u32be(b, at);
      const associations = b[at + idBytes]!;
      at += idBytes + 1;
      if (at + associations * (wide ? 2 : 1) > ipma.end) return null;
      for (let k = 0; k < associations; k++) {
        const index = wide ? u16be(b, at) & 0x7fff : b[at]! & 0x7f;
        at += wide ? 2 : 1;
        const property = index > 0 ? properties[index - 1] : undefined;
        if (property?.type !== "ispe") continue;
        if (property.body + 12 > property.end) return null;
        const size = { width: u32be(b, property.body + 4), height: u32be(b, property.body + 8) };
        const known = sizes.get(id);
        if (!known || size.width * size.height > known.width * known.height) sizes.set(id, size);
      }
    }
  }

  let coded = true;
  let images = 0;
  for (const [id, type] of types) {
    if (NOT_IMAGES.has(type)) continue;
    images++;
    if (type !== "av01" || !sizes.has(id)) coded = false;
  }
  let largest = { width: 0, height: 0 };
  for (const size of sizes.values()) if (size.width * size.height > largest.width * largest.height) largest = size;
  return { coded: coded && images > 0, ...largest };
}

/** An AVIF's header from its items (readAvifItems): one the server would refuse for them never fits any limit. */
function avif(b: Uint8Array): ImageHeader | null {
  const items = readAvifItems(b);
  return items ? { format: "avif", width: items.width, height: items.height, coded: items.coded } : null;
}

/** The header of a JPEG, PNG, WebP, GIF or AVIF, or null for anything else or a size of zero. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const header = png(bytes) ?? jpeg(bytes) ?? webp(bytes) ?? gif(bytes) ?? avif(bytes);
  return header && header.width > 0 && header.height > 0 ? header : null;
}
