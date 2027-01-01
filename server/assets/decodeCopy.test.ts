import assert from "node:assert/strict";
import { open, readFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, mock, test } from "node:test";
import { promiseHooks } from "node:v8";
import zlib from "node:zlib";
import sharp from "sharp";
import { EXIF_MAX_BYTES, ICC_MAX_BYTES, MAX_PARTS, writeDecodeCopy } from "./decodeCopy.ts";
import { AssetError } from "./errors.ts";
import { pngChunk, tempDir, writeImage } from "./images.testutil.ts";

/**
 * The copy of an image that its decode reads (decodeCopy.ts): the parts the
 * pipeline uses are kept and give the same pixels, metadata is left out,
 * and a file whose structure does not hold together is refused.
 */

let dir: string;
let cleanup: () => Promise<void>;
let n = 0;

before(async () => {
  ({ dir, cleanup } = await tempDir("rvtt-decodecopy-"));
});
after(() => cleanup());

const refused = (err: unknown) => err instanceof AssetError && err.status === 422 && err.code === "bad_image";

/** Writes `data` and its copy, and answers the copy's path and bytes. */
async function copyOf(data: Buffer, name = "image"): Promise<{ path: string; bytes: Buffer }> {
  const src = await writeImage(dir, `${name}-${++n}`, data);
  const path = join(dir, `copy-${n}`);
  await writeDecodeCopy(src, path);
  return { path, bytes: await readFile(path) };
}

async function refusesCopy(data: Buffer): Promise<void> {
  const src = await writeImage(dir, `bad-${++n}`, data);
  await assert.rejects(writeDecodeCopy(src, join(dir, `copy-${n}`)), refused);
}

/** Pixels that vary, so coded data holds every byte value. */
function noise(width: number, height: number, channels: 3 | 4, seed = 1): Buffer {
  const out = Buffer.alloc(width * height * channels);
  let x = seed;
  for (let i = 0; i < out.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

const rawImage = (width: number, height: number, channels: 3 | 4, pageHeight?: number) =>
  sharp(noise(width, height, channels), { raw: { width, height, channels, ...(pageHeight ? { pageHeight } : {}) } });

/** The decoded pixels of a file's first frame. */
const pixels = async (path: string) => sharp(path).raw().toBuffer();

async function samePixels(data: Buffer, copy: string): Promise<void> {
  const src = await writeImage(dir, `orig-${++n}`, data);
  assert.ok((await pixels(src)).equals(await pixels(copy)), "the copy decodes to the same pixels");
}

function pngChunks(png: Buffer): string[] {
  const types: string[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) types.push(png.toString("latin1", at + 4, at + 8));
  return types;
}

/** A PNG with `extra` chunks put in before its first IDAT. */
function pngWith(png: Buffer, extra: Buffer[], where: "before" | "after" = "before"): Buffer {
  const types = pngChunks(png);
  let at = 8;
  for (const type of types) {
    if (where === "before" ? type === "IDAT" : type === "IEND") break;
    at += 12 + png.readUInt32BE(at);
  }
  return Buffer.concat([png.subarray(0, at), ...extra, png.subarray(at)]);
}

const textChunk = (type: "tEXt" | "zTXt" | "iTXt", i: number) => {
  const text = Buffer.alloc(1024, 0x41 + (i % 26));
  if (type === "tEXt") return pngChunk(type, Buffer.concat([Buffer.from(`Note${i}\0`), text]));
  if (type === "zTXt") return pngChunk(type, Buffer.concat([Buffer.from(`Note${i}\0\0`), zlib.deflateSync(text)]));
  return pngChunk(type, Buffer.concat([Buffer.from(`Note${i}\0\x01\0\0\0`), zlib.deflateSync(text)]));
};

/** The sRGB profile sharp embeds, its header's size set to `size` and padded with zeros. */
async function profileOf(size?: number): Promise<Buffer> {
  const { icc } = await sharp(await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).withIccProfile("srgb").png().toBuffer()).metadata();
  const out = Buffer.alloc(Math.max(size ?? 0, icc!.length));
  icc!.copy(out);
  out.writeUInt32BE(out.length, 0);
  return out;
}

const iccpChunk = (profile: Buffer) => pngChunk("iCCP", Buffer.concat([Buffer.from("icc\0\0"), zlib.deflateSync(profile)]));

describe("a PNG's copy", () => {
  test("leaves out its text chunks, compressed or not, before and after the pixels, and keeps its pixels", async () => {
    const png = await rawImage(40, 30, 4).png().toBuffer();
    const texts = (["tEXt", "zTXt", "iTXt"] as const).flatMap((type) => Array.from({ length: 100 }, (_, i) => textChunk(type, i)));
    const data = pngWith(pngWith(png, texts), texts.slice(0, 30), "after");
    const { path, bytes } = await copyOf(data);
    assert.deepEqual([...new Set(pngChunks(bytes))], ["IHDR", "IDAT", "IEND"]);
    assert.equal((await sharp(path).metadata()).comments, undefined);
    await samePixels(data, path);
  });

  test("keeps the palette, transparency and colour chunks, and leaves out the rest", async () => {
    const png = await rawImage(32, 32, 4).png({ palette: true, colours: 16 }).toBuffer();
    const extra = [pngChunk("gAMA", Buffer.from([0, 0, 0xb1, 0x8f])), pngChunk("pHYs", Buffer.alloc(9, 1)), pngChunk("sPLT", Buffer.from("p\0\x08\x01\x02\x03\x04\0\x01"))];
    const data = pngWith(png, extra);
    const { path, bytes } = await copyOf(data);
    assert.deepEqual([...new Set(pngChunks(bytes))], ["IHDR", "PLTE", "tRNS", "gAMA", "IDAT", "IEND"]);
    await samePixels(data, path);
  });

  test("keeps one colour profile within the limit, and none past it", async () => {
    const png = await rawImage(16, 16, 3).png().toBuffer();
    const profile = await profileOf();
    const kept = await copyOf(pngWith(png, [iccpChunk(profile), iccpChunk(profile)]));
    assert.deepEqual(pngChunks(kept.bytes), ["IHDR", "iCCP", "IDAT", "IEND"]);
    assert.ok((await sharp(kept.path).metadata()).icc?.equals(profile));
    const over = await copyOf(pngWith(png, [iccpChunk(await profileOf(ICC_MAX_BYTES + 1))]));
    assert.deepEqual(pngChunks(over.bytes), ["IHDR", "IDAT", "IEND"]);
    // Only the first is looked at, as a decoder reads only the first: one after a profile past the limit is not kept either.
    const second = await copyOf(pngWith(png, [iccpChunk(await profileOf(ICC_MAX_BYTES + 1)), iccpChunk(profile)]));
    assert.deepEqual(pngChunks(second.bytes), ["IHDR", "IDAT", "IEND"]);
  });

  test("keeps the EXIF chunk that holds its orientation, within the limit", async () => {
    const data = await rawImage(40, 20, 3).withMetadata({ orientation: 6 }).png().toBuffer();
    const { path } = await copyOf(data);
    assert.equal((await sharp(path).metadata()).orientation, 6);
    const exif = Buffer.concat([Buffer.from("MM\0*\0\0\0\x08\0\0"), Buffer.alloc(EXIF_MAX_BYTES)]);
    const over = await copyOf(pngWith(await rawImage(8, 8, 3).png().toBuffer(), [pngChunk("eXIf", exif)]));
    assert.deepEqual(pngChunks(over.bytes), ["IHDR", "IDAT", "IEND"]);
  });

  test("is refused when its chunks do not hold together", async () => {
    const png = await rawImage(16, 16, 3).png().toBuffer();
    await refusesCopy(png.subarray(0, png.length - 12)); // no IEND
    await refusesCopy(png.subarray(0, 40)); // a chunk running past the end
    await refusesCopy(Buffer.concat([png.subarray(0, 8), pngChunk("tEXt", Buffer.from("a\0b")), png.subarray(8)])); // not IHDR first
    const badType = Buffer.from(png);
    badType.write("ID@T", png.indexOf("IDAT", 8, "latin1"), "latin1");
    await refusesCopy(badType);
  });

  test("is refused past the most chunks a file may have", async () => {
    const png = await rawImage(4, 4, 3).png().toBuffer();
    const empty = pngChunk("zzZz", Buffer.alloc(0));
    await refusesCopy(pngWith(png, Array.from({ length: MAX_PARTS }, () => empty)));
  });
});

function jpegMarkers(jpeg: Buffer): number[] {
  const markers: number[] = [];
  let at = 2;
  while (at < jpeg.length) {
    const marker = jpeg[at + 1]!;
    markers.push(marker);
    if (marker === 0xd9) break;
    at += 2 + jpeg.readUInt16BE(at + 2);
    if (marker === 0xda) {
      while (!(jpeg[at] === 0xff && jpeg[at + 1] !== 0 && !(jpeg[at + 1]! >= 0xd0 && jpeg[at + 1]! <= 0xd7))) at++;
    }
  }
  return markers;
}

const segment = (marker: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
const withSegments = (jpeg: Buffer, segments: Buffer[]) => Buffer.concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)]);

describe("a JPEG's copy", () => {
  test("leaves out comments, XMP and other application segments, and keeps its pixels and orientation", async () => {
    const jpeg = await rawImage(64, 48, 3).withMetadata({ orientation: 6 }).jpeg({ progressive: true }).toBuffer();
    const extra = [
      segment(0xfe, Buffer.from("a comment")),
      segment(0xe1, Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>")),
      segment(0xed, Buffer.from("Photoshop 3.0\0")),
      segment(0xe9, Buffer.alloc(100)),
    ];
    const data = withSegments(jpeg, extra);
    const { path, bytes } = await copyOf(data);
    const markers = jpegMarkers(bytes);
    const app = (m: number) => m >= 0xe0 && m <= 0xef;
    // The EXIF and profile segments sharp wrote are kept, and only those.
    assert.deepEqual(jpegMarkers(jpeg).filter(app), [0xe1, 0xe2]);
    assert.deepEqual(markers.filter(app), [0xe1, 0xe2]);
    assert.ok(!markers.includes(0xfe));
    assert.ok(markers.filter((m) => m === 0xda).length > 1, "every scan is kept");
    assert.equal((await sharp(path).metadata()).orientation, 6);
    await samePixels(data, path);
  });

  test("keeps the Adobe segment that says how a CMYK image's colours are coded", async () => {
    const data = await rawImage(32, 32, 3).toColourspace("cmyk").jpeg().toBuffer();
    const { path, bytes } = await copyOf(data);
    assert.ok(jpegMarkers(bytes).includes(0xee));
    await samePixels(data, path);
  });

  test("keeps a colour profile within the limit whole, and leaves one past it out whole", async () => {
    const data = await rawImage(32, 32, 3).withIccProfile("p3").jpeg().toBuffer();
    const kept = await copyOf(data);
    assert.ok((await sharp(kept.path).metadata()).icc?.equals((await sharp(data).metadata()).icc!));
    const profile = await profileOf(ICC_MAX_BYTES + 1);
    const count = Math.ceil(profile.length / 65_519);
    const segments = Array.from({ length: count }, (_, i) =>
      segment(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\0"), Buffer.from([i + 1, count]), profile.subarray(i * 65_519, (i + 1) * 65_519)])),
    );
    const plain = await rawImage(32, 32, 3).jpeg().toBuffer();
    const over = await copyOf(withSegments(plain, segments));
    assert.ok(!jpegMarkers(over.bytes).includes(0xe2));
    assert.equal((await sharp(over.path).metadata()).icc, undefined);
  });

  test("is refused when its segments do not hold together", async () => {
    const jpeg = await rawImage(32, 32, 3).jpeg().toBuffer();
    await refusesCopy(jpeg.subarray(0, jpeg.length - 2)); // no end marker
    await refusesCopy(jpeg.subarray(0, 30)); // a segment running past the end
    await refusesCopy(Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0x00]), jpeg.subarray(2)])); // no marker where one belongs
  });
});

function riffChunks(webp: Buffer): string[] {
  const types: string[] = [];
  for (let at = 12; at + 8 <= webp.length; at += 8 + webp.readUInt32LE(at + 4) + (webp.readUInt32LE(at + 4) & 1)) types.push(webp.toString("latin1", at, at + 4));
  return types;
}

const riffChunk = (fourcc: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};

const appended = (webp: Buffer, chunks: Buffer[]) => {
  const out = Buffer.concat([webp, ...chunks]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
};

describe("a WebP's copy", () => {
  test("leaves out XMP and unknown chunks, keeps EXIF and the profile, and says so in its flags", async () => {
    const webp = await rawImage(40, 20, 4).withMetadata({ orientation: 6 }).withIccProfile("p3").webp({ lossless: true }).toBuffer();
    const secondExif = riffChunk("EXIF", Buffer.from("MM\0*\0\0\0\x08\0\0"));
    const data = appended(webp, [riffChunk("XMP ", Buffer.from("<x:xmpmeta/>")), riffChunk("ZZZZ", Buffer.alloc(9)), secondExif]);
    data[20] = data[20]! | 0x04;
    const { path, bytes } = await copyOf(data);
    assert.deepEqual(riffChunks(bytes), ["VP8X", "ICCP", "VP8L", "EXIF"]);
    assert.equal(bytes[20]! & 0x2c, 0x28);
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
    const meta = await sharp(path).metadata();
    assert.equal(meta.orientation, 6);
    assert.ok(meta.icc);
    await samePixels(data, path);
  });

  test("keeps only the first frame of an animation", async () => {
    const data = await rawImage(8, 18, 4, 6).webp({ loop: 0, lossless: true }).toBuffer();
    const { path, bytes } = await copyOf(data);
    assert.equal(riffChunks(bytes).filter((c) => c === "ANMF").length, 1);
    assert.equal((await sharp(path, { animated: true }).metadata()).pages, 1);
    await samePixels(data, path);
  });

  test("is refused when its chunks do not hold together", async () => {
    const webp = await rawImage(16, 16, 3).webp().toBuffer();
    await refusesCopy(webp.subarray(0, webp.length - 4)); // the file ends before the RIFF says
    const lying = Buffer.from(webp);
    lying.writeUInt32LE(webp.length, 16); // a chunk running past the end
    await refusesCopy(lying);
  });
});

function gifBlocks(gif: Buffer): string[] {
  const blocks: string[] = [];
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + table(gif[10]!);
  const skip = (from: number) => {
    let i = from;
    while (gif[i] !== 0) i += 1 + gif[i]!;
    return i + 1;
  };
  for (;;) {
    if (gif[at] === 0x21) {
      blocks.push(`ext ${gif[at + 1]!.toString(16)}`);
      at = skip(at + 2);
    } else if (gif[at] === 0x2c) {
      blocks.push("image");
      at = skip(at + 10 + table(gif[at + 9]!) + 1);
    } else {
      blocks.push(gif[at] === 0x3b ? "end" : "?");
      return blocks;
    }
  }
}

describe("a GIF's copy", () => {
  test("keeps the first frame with its transparency, and leaves out comments, application blocks and later frames", async () => {
    const gif = await rawImage(8, 18, 4, 6).gif({ loop: 0 }).toBuffer();
    const comment = Buffer.concat([Buffer.from([0x21, 0xfe, 5]), Buffer.from("hello"), Buffer.from([0])]);
    const data = Buffer.concat([gif.subarray(0, gif.length - 1), comment, gif.subarray(gif.length - 1)]);
    assert.ok(gifBlocks(data).includes("ext fe") && gifBlocks(data).includes("ext ff"));
    const { path, bytes } = await copyOf(data);
    assert.deepEqual(gifBlocks(bytes), ["ext f9", "image", "end"]);
    assert.equal((await sharp(path, { animated: true }).metadata()).pages, 1);
    await samePixels(data, path);
  });

  test("is refused when its blocks do not hold together", async () => {
    const gif = await rawImage(16, 16, 3).gif().toBuffer();
    await refusesCopy(gif.subarray(0, gif.length - 6)); // the image's data runs past the end
    const screen = 13 + (gif[10]! & 0x80 ? 3 * 2 ** ((gif[10]! & 7) + 1) : 0);
    await refusesCopy(Buffer.concat([gif.subarray(0, screen), Buffer.from([0x99]), gif.subarray(screen)])); // a block of no known kind
  });
});

const BLOCK = 1 << 20;

/** Runs `work` counting the reads and writes of every open file, which here are the copy's source and the copy. */
async function counting(work: () => Promise<unknown>): Promise<{ reads: number; writes: number }> {
  const probe = await open(join(dir, "probe"), "w");
  const proto = Object.getPrototypeOf(probe) as FileHandle;
  await probe.close();
  const read = mock.method(proto, "read");
  const write = mock.method(proto, "write");
  try {
    await work();
    return { reads: read.mock.callCount(), writes: write.mock.callCount() };
  } finally {
    read.mock.restore();
    write.mock.restore();
  }
}

/** Copies `data`, checking the copy reads and writes each block about once, and answers it. */
async function copiedOnce(data: Buffer, name: string): Promise<{ path: string; bytes: Buffer }> {
  let copy!: { path: string; bytes: Buffer };
  const { reads, writes } = await counting(async () => {
    copy = await copyOf(data, name);
  });
  const blocks = Math.ceil(data.length / BLOCK);
  assert.ok(reads <= blocks + 6, `${name}: ${reads} reads of ${data.length} bytes`);
  assert.ok(writes <= blocks + 6, `${name}: ${writes} writes of ${data.length} bytes`);
  return copy;
}

/** `jpeg` with comments after its start, so that its byte at `from` sits at `to`. The copy leaves comments out. */
function moved(jpeg: Buffer, from: number, to: number): Buffer {
  const comments: Buffer[] = [];
  for (let left = to - from; left > 0; ) {
    let size = Math.min(left, 65_537);
    if (left - size > 0 && left - size < 4) size -= 4;
    comments.push(segment(0xfe, Buffer.alloc(size - 4)));
    left -= size;
  }
  const out = Buffer.concat([jpeg.subarray(0, 2), ...comments, jpeg.subarray(2)]);
  assert.equal(out.length, jpeg.length + to - from);
  return out;
}

/**
 * How many calls `work` awaits, counted by the promises it makes against
 * those one awaited call makes here, which the engine decides. Walking a
 * part costs a few awaited calls, so a copy's cost is the count of them: a
 * number of milliseconds, even one measured beside it, can be exceeded on a
 * slow or busy machine with nothing wrong in the copy.
 */
async function awaitedCalls(work: () => Promise<unknown>): Promise<number> {
  const promisesOf = async (body: () => Promise<unknown>) => {
    let made = 0;
    const stop = promiseHooks.onInit(() => void made++);
    try {
      await body();
    } finally {
      stop();
    }
    return made;
  };
  const block = Buffer.alloc(BLOCK);
  const slice = async (at: number) => block.subarray(at % BLOCK, (at % BLOCK) + 8);
  const calls = 1000;
  const perCall = (await promisesOf(async () => {
    for (let i = 0; i < calls; i++) await slice(i * 12);
  })) / calls;
  return (await promisesOf(work)) / perCall;
}

describe("a copy of a file over a block", () => {
  test("of each format reads and writes each block about once, across the blocks' edges, and keeps its pixels", async () => {
    const files: Array<[string, Buffer]> = [
      ["jpeg", await rawImage(2000, 1600, 3).jpeg({ quality: 95 }).toBuffer()],
      ["progressive jpeg", await rawImage(2000, 1600, 3).jpeg({ quality: 95, progressive: true }).toBuffer()],
      ["png", await rawImage(900, 900, 4).png({ compressionLevel: 1 }).toBuffer()],
      ["webp", await rawImage(800, 800, 4).webp({ lossless: true, effort: 0 }).toBuffer()],
      ["gif", await rawImage(1500, 1500, 3).gif({ effort: 1 }).toBuffer()],
    ];
    for (const [name, data] of files) {
      assert.ok(data.length > 2 * BLOCK, `${name} is ${data.length} bytes`);
      const { path } = await copiedOnce(data, name);
      await samePixels(data, path);
    }
  });

  test("keeps a 0xFF that ends a block once, whether a marker or a coded 0xFF follows it", async () => {
    const jpeg = await rawImage(64, 64, 3).jpeg().toBuffer();
    const { bytes } = await copyOf(jpeg, "edge");
    const sos = jpeg.indexOf(Buffer.from([0xff, 0xda]));
    const data = sos + 2 + jpeg.readUInt16BE(sos + 2);
    for (const at of [jpeg.indexOf(Buffer.from([0xff, 0x00]), data), jpeg.length - 2]) {
      assert.ok(at >= data);
      // The file's first block ends where the 0xFF is moved to.
      assert.ok((await copiedOnce(moved(jpeg, at, BLOCK - 1), "edge")).bytes.equals(bytes), `0xFF at ${at}`);
    }
  });

  test("whose parts are many and small costs a few awaited calls a part", { timeout: 60_000 }, async () => {
    const parts = 250_000;
    // Coded data that is all coded 0xFF bytes, for a scan to search through.
    const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), sos, Buffer.alloc(2 * BLOCK, Buffer.from([0xff, 0x00])), Buffer.from([0xff, 0xd9])]);
    // A GIF of empty comment blocks before its image.
    const gif = await rawImage(4, 4, 3).gif().toBuffer();
    const screen = 13 + (gif[10]! & 0x80 ? 3 * 2 ** ((gif[10]! & 7) + 1) : 0);
    const comments = Buffer.alloc(3 * parts, Buffer.from([0x21, 0xfe, 0]));
    // A PNG of empty IDAT chunks, each kept.
    const png = await rawImage(4, 4, 3).png().toBuffer();
    const idat = png.indexOf("IDAT", 8, "latin1") - 4;
    const empties = Buffer.alloc(12 * parts, pngChunk("IDAT", Buffer.alloc(0)));
    // Coded data is searched a window at a time, never a coded 0xFF at a time: its million cost about a hundred awaited calls.
    const scanned = await awaitedCalls(async () => assert.ok((await copiedOnce(jpeg, "coded 0xFF")).bytes.equals(jpeg)));
    assert.ok(scanned < BLOCK / 1000, `${Math.round(scanned)} awaited calls for ${BLOCK} coded 0xFF bytes`);
    for (const [name, data] of [
      ["gif comments", Buffer.concat([gif.subarray(0, screen), comments, gif.subarray(screen)])],
      ["png empty chunks", Buffer.concat([png.subarray(0, idat), empties, png.subarray(idat)])],
    ] as const) {
      const calls = await awaitedCalls(() => copiedOnce(data, name));
      assert.ok(calls < 8 * parts, `${name}: ${Math.round(calls)} awaited calls for ${parts} parts`);
    }
  });

  test("whose fill bytes run for megabytes awaits about as many calls as a copy of as many coded bytes", { timeout: 60_000 }, async () => {
    const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]);
    const fill = Buffer.alloc(16 * BLOCK, 0xff);
    const plain = Buffer.concat([Buffer.from([0xff, 0xd8]), sos, Buffer.alloc(32 * BLOCK, 1), Buffer.from([0xff, 0xd9])]);
    const coded = await awaitedCalls(() => copiedOnce(plain, "coded"));
    // Fill between two segments, and in a scan before the end.
    const filled = await awaitedCalls(() => copiedOnce(Buffer.concat([Buffer.from([0xff, 0xd8]), fill, sos, Buffer.from([1]), fill, Buffer.from([0xff, 0xd9])]), "fill"));
    assert.ok(filled < 2 * coded, `${Math.round(filled)} awaited calls, and ${Math.round(coded)} for as many coded bytes`);
  });

  test("is refused when the file reads short of what its parts say", async () => {
    // A profile chunk over a block is read whole, not through the window.
    const png = await rawImage(8, 8, 3).png().toBuffer();
    const iccp = pngChunk("iCCP", Buffer.concat([Buffer.from("icc\0\0"), noise(BLOCK + 1000, 1, 3).subarray(0, BLOCK + 1000)]));
    const src = await writeImage(dir, "short-read.png", pngWith(png, [iccp]));
    const probe = await open(join(dir, "probe"), "w");
    const proto = Object.getPrototypeOf(probe) as FileHandle & { read: (...args: unknown[]) => Promise<{ bytesRead: number }> };
    await probe.close();
    const original = proto.read;
    const short = mock.method(proto, "read", function (this: FileHandle, buffer: Buffer, offset: number, length: number, position: number) {
      return original.call(this, buffer, offset, Math.min(length, BLOCK), position);
    });
    try {
      await assert.rejects(writeDecodeCopy(src, join(dir, "short-read-copy")), refused);
    } finally {
      short.mock.restore();
    }
  });
});

/**
 * A 16 by 16 sequential JPEG of three flat components with a restart after
 * every MCU, as a camera writes one. Each block is coded as a DC of zero and
 * an end of block, one bit each, so an MCU is six bits, padded with ones.
 * `fill` puts that many fill bytes before each restart marker and before
 * the end, and `between` puts a TEM marker and a restart marker, neither of
 * which has a length, between the segments before the scan.
 */
function restartJpeg(fill = 0, between = false): Buffer {
  const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
  const table = (classAndId: number) => [classAndId, 1, ...new Array<number>(15).fill(0), 0];
  const fills = new Array<number>(fill).fill(0xff);
  const mcus = [0, 1, 2, 3].flatMap((i) => [0x03, ...(i < 3 ? [...fills, 0xff, 0xd0 + i] : [])]);
  return Buffer.from([
    0xff, 0xd8,
    ...segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
    ...segment(0xc0, [8, 0, 16, 0, 16, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...segment(0xc4, [...table(0x00), ...table(0x10)]),
    ...segment(0xdd, [0, 1]),
    ...(between ? [0xff, 0x01, 0xff, 0xd7] : []),
    ...segment(0xda, [3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 63, 0]),
    ...mcus,
    ...fills,
    0xff, 0xd9,
  ]);
}

describe("a JPEG's copy, restart markers", () => {
  test("keeps restart markers in the coded data, with fill bytes before them or none, and TEM and restart markers between segments", async () => {
    for (const [fill, between] of [[0, false], [1, false], [3, true]] as const) {
      const data = restartJpeg(fill, between);
      const src = await writeImage(dir, `restart-${fill}.jpg`, data);
      // libvips reads each as it is, warning of nothing.
      const original = await sharp(src, { failOn: "warning" }).raw().toBuffer();
      const { path, bytes } = await copyOf(data, `restart-${fill}`);
      assert.ok((await sharp(path, { failOn: "warning" }).raw().toBuffer()).equals(original), `fill ${fill}`);
      for (const rst of [0xd0, 0xd1, 0xd2]) assert.ok(bytes.includes(Buffer.from([0xff, rst])), `fill ${fill}: RST${rst - 0xd0}`);
      assert.equal(bytes.includes(Buffer.from([0xff, 0x01])), between);
      assert.equal(bytes.includes(Buffer.from([0xff, 0xd7])), between);
    }
  });
});

describe("a JPEG's copy, fill bytes at a block's edge", () => {
  test("is the same wherever the edge falls in a run of fill bytes, before a restart marker or the end", async () => {
    const data = restartJpeg(3);
    const { bytes } = await copyOf(data, "fill");
    for (const run of [data.indexOf(Buffer.from([0xff, 0xff, 0xff, 0xff, 0xd0])), data.length - 5]) {
      assert.ok(run > 0);
      for (const before of [1, 2, 3, 4]) {
        assert.ok((await copiedOnce(moved(data, run, BLOCK - before), "fill")).bytes.equals(bytes), `run at ${run}, ${before} before the edge`);
      }
    }
  });
});

describe("a GIF's copy, its control block", () => {
  test("of a GIF keeps only the four bytes of its graphic control block, however many sub-blocks follow them", async () => {
    const gif = await rawImage(8, 8, 4).gif().toBuffer();
    const control = gif.indexOf(Buffer.from([0x21, 0xf9, 4]));
    assert.ok(control > 0);
    const padded = Buffer.concat([gif.subarray(0, control + 7), Buffer.from([200]), Buffer.alloc(200, 7), gif.subarray(control + 7)]);
    const { path, bytes } = await copyOf(padded, "control");
    const at = bytes.indexOf(Buffer.from([0x21, 0xf9]));
    assert.ok(bytes.subarray(at, at + 8).equals(gif.subarray(control, control + 8)), "the block, its four bytes and its end");
    assert.equal(bytes[at + 8], 0x2c);
    await samePixels(gif, path);
  });
});

describe("a copy, more of each format", () => {
  test("of a JPEG keeps a colour profile spread over several segments", async () => {
    const profile = await profileOf(200_000);
    const count = Math.ceil(profile.length / 65_519);
    assert.ok(count > 1);
    const segments = Array.from({ length: count }, (_, i) =>
      segment(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\0"), Buffer.from([i + 1, count]), profile.subarray(i * 65_519, (i + 1) * 65_519)])),
    );
    const { path, bytes } = await copyOf(withSegments(await rawImage(32, 32, 3).jpeg().toBuffer(), segments));
    assert.equal(jpegMarkers(bytes).filter((m) => m === 0xe2).length, count);
    assert.ok((await sharp(path).metadata()).icc?.equals(profile));
  });

  test("of an APNG keeps its default image and leaves out the animation", async () => {
    const png = await rawImage(16, 8, 4).png().toBuffer();
    const frame = await rawImage(16, 8, 4).png().toBuffer();
    const frameData = frame.subarray(frame.indexOf("IDAT", 8, "latin1") + 4, frame.indexOf("IEND", 8, "latin1") - 8);
    const be = (...values: number[]) => Buffer.concat(values.map((v) => Buffer.from([v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255])));
    const fctl = (sequence: number) => pngChunk("fcTL", Buffer.concat([be(sequence, 16, 8, 0, 0), Buffer.from([0, 1, 0, 10, 0, 0])]));
    const animation = [pngChunk("acTL", be(2, 0)), fctl(0)];
    const later = [fctl(1), pngChunk("fdAT", Buffer.concat([be(2), frameData]))];
    const data = pngWith(pngWith(png, animation), later, "after");
    const { path, bytes } = await copyOf(data, "apng");
    assert.deepEqual([...new Set(pngChunks(bytes))], ["IHDR", "IDAT", "IEND"]);
    await samePixels(data, path);
  });

  test("of a lossy WebP with transparency keeps its alpha chunk", async () => {
    const data = await rawImage(40, 30, 4).webp({ quality: 80 }).toBuffer();
    const { path, bytes } = await copyOf(data, "lossy-alpha");
    assert.deepEqual(riffChunks(bytes), ["VP8X", "ALPH", "VP8 "]);
    await samePixels(data, path);
  });

  test("of an interlaced GIF, and of one whose first frame has a palette of its own", async () => {
    const interlaced = await rawImage(40, 30, 3).gif({ progressive: true }).toBuffer();
    await samePixels(interlaced, (await copyOf(interlaced, "interlaced")).path);
    // The second frame of an animation sharp writes has its own palette: made the first, after the screen and its global one.
    const anim = await rawImage(8, 18, 4, 6).gif({ loop: 0, reuse: false }).toBuffer();
    const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
    const starts: number[] = [];
    let at = 13 + table(anim[10]!);
    while (anim[at] !== 0x3b) {
      starts.push(at);
      const image = anim[at] === 0x2c;
      at = image ? at + 10 + table(anim[at + 9]!) + 1 : at + 2;
      while (anim[at] !== 0) at += 1 + anim[at]!;
      at++;
    }
    const second = starts.filter((s) => anim[s] === 0x2c)[1]!;
    const control = starts[starts.indexOf(second) - 1]!;
    assert.ok(anim[second + 9]! & 0x80, "the frame has its own palette");
    const local = Buffer.concat([anim.subarray(0, 13 + table(anim[10]!)), anim.subarray(control, starts[starts.indexOf(second) + 1] ?? anim.length - 1), Buffer.from([0x3b])]);
    const { path, bytes } = await copyOf(local, "local-palette");
    assert.deepEqual(gifBlocks(bytes), ["ext f9", "image", "end"]);
    await samePixels(local, path);
  });
});
