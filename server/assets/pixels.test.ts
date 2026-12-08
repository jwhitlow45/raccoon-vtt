import assert from "node:assert/strict";
import zlib from "node:zlib";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { avifWithItems, box, gridPayload, type TestItem } from "#shared/avifItems.testutil.ts";
import { HEADER_BYTES, readAvifItems, readImageHeader } from "#shared/imageHeader.ts";
import { PIXEL_LIMITS, pixelLimit, pixelsFit, type ImageHeader } from "#shared/imagePixels.ts";
import { AssetError } from "./errors.ts";
import { checkPixels, configureSharp, headerOf, processImage } from "./process.ts";
import { pngChunk, solid, tempDir, writeImage } from "./testImages.ts";

/**
 * Each format's pixel limit (shared/imagePixels.ts), on files whose
 * headers claim a size their data does not hold. A header at the limit
 * passes the check. One a row over is refused as `image_size` by
 * processImage: had anything decoded it, the missing data would have made
 * it `bad_image`, so the refusal came from the header alone.
 */

let dir: string;
let cleanup: () => Promise<void>;

before(async () => {
  ({ dir, cleanup } = await tempDir("rvtt-pixels-"));
  await configureSharp();
});
after(() => cleanup());

const MP = 1_000_000;

/** A PNG with this header and a few bytes of image data. */
function pngHeader(width: number, height: number, opts: { bitDepth: 8 | 16; colorType: 0 | 2 | 4 | 6; interlace: 0 | 1 }): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = opts.bitDepth;
  ihdr[9] = opts.colorType;
  ihdr[12] = opts.interlace;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(Buffer.alloc(64))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A small JPEG with its frame header's size changed. */
async function jpegSized(width: number, height: number, opts: { progressive: boolean; space: "b-w" | "srgb" | "cmyk" }): Promise<Buffer> {
  const bytes = Buffer.from(await solid(16, 16).toColourspace(opts.space).jpeg({ progressive: opts.progressive }).toBuffer());
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) throw new Error("not a marker");
    const marker = bytes[at + 1]!;
    if (marker === 0xc0 || marker === 0xc2) {
      bytes.writeUInt16BE(height, at + 5);
      bytes.writeUInt16BE(width, at + 7);
      return bytes;
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("no frame header");
}

/** A small lossy WebP with its VP8 frame's size changed. */
async function webpSized(width: number, height: number): Promise<Buffer> {
  const bytes = Buffer.from(await solid(16, 16).webp().toBuffer());
  assert.equal(bytes.subarray(12, 16).toString("latin1"), "VP8 ");
  bytes.writeUInt16LE(width, 26);
  bytes.writeUInt16LE(height, 28);
  return bytes;
}

/** A small GIF with its screen and its first frame's size changed. */
async function gifSized(width: number, height: number): Promise<Buffer> {
  const bytes = Buffer.from(await solid(16, 16).gif().toBuffer());
  bytes.writeUInt16LE(width, 6);
  bytes.writeUInt16LE(height, 8);
  const frame = bytes.indexOf(0x2c, 13);
  bytes.writeUInt16LE(width, frame + 5);
  bytes.writeUInt16LE(height, frame + 7);
  return bytes;
}

/** A small AVIF with every `ispe` property, the image's and its alpha's, changed. */
async function avifSized(width: number, height: number, opts: { bitdepth: 8 | 10 | 12; alpha: boolean }): Promise<Buffer> {
  const image = opts.alpha ? sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 10, g: 200, b: 30, alpha: 0.5 } } }) : solid(16, 16);
  const bytes = Buffer.from(await image.avif({ bitdepth: opts.bitdepth, effort: 0 }).toBuffer());
  let patched = 0;
  for (let at = bytes.indexOf("ispe"); at !== -1; at = bytes.indexOf("ispe", at + 4)) {
    bytes.writeUInt32BE(width, at + 8);
    bytes.writeUInt32BE(height, at + 12);
    patched++;
  }
  // An image and its alpha share one property when their sizes match.
  assert.ok(patched >= 1);
  return bytes;
}

type Case = { name: string; limit: number; ext: string; make: (width: number, height: number) => Buffer | Promise<Buffer> };

/** A size of exactly `limit` pixels whose sides each format can hold, and the same with one row more. */
function sides(limit: number): { at: [number, number]; over: [number, number] } {
  const width = limit % 10_000 === 0 && limit / 10_000 <= 10_000 ? 10_000 : limit / 4_000;
  const height = limit / width;
  return { at: [width, height], over: [width, height + 1] };
}

const L = PIXEL_LIMITS;
const CASES: Case[] = [
  { name: "baseline JPEG", limit: L.jpeg, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: false, space: "srgb" }) },
  { name: "baseline CMYK JPEG", limit: L.jpeg, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: false, space: "cmyk" }) },
  { name: "progressive grey JPEG", limit: L.jpegProgressive[1], ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: true, space: "b-w" }) },
  { name: "progressive JPEG", limit: L.jpegProgressive[3], ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: true, space: "srgb" }) },
  { name: "progressive CMYK JPEG", limit: L.jpegProgressive[4], ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: true, space: "cmyk" }) },
  { name: "PNG at 16 bits with alpha", limit: L.png, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 6, interlace: 0 }) },
  { name: "interlaced grey PNG", limit: L.pngInterlaced[3], ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 0, interlace: 1 }) },
  { name: "interlaced RGB PNG", limit: L.pngInterlaced[3], ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 2, interlace: 1 }) },
  { name: "interlaced RGBA PNG", limit: L.pngInterlaced[4], ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 6, interlace: 1 }) },
  { name: "interlaced 16-bit grey with alpha PNG", limit: L.pngInterlaced[4], ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 4, interlace: 1 }) },
  { name: "interlaced 16-bit RGB PNG", limit: L.pngInterlaced[6], ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 2, interlace: 1 }) },
  { name: "interlaced 16-bit RGBA PNG", limit: L.pngInterlaced[8], ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 6, interlace: 1 }) },
  { name: "WebP", limit: L.webp, ext: "webp", make: (w, h) => webpSized(w, h) },
  { name: "GIF", limit: L.gif, ext: "gif", make: (w, h) => gifSized(w, h) },
  { name: "8-bit AVIF", limit: L.avif, ext: "avif", make: (w, h) => avifSized(w, h, { bitdepth: 8, alpha: false }) },
  { name: "8-bit AVIF with alpha", limit: L.avif, ext: "avif", make: (w, h) => avifSized(w, h, { bitdepth: 8, alpha: true }) },
  { name: "10-bit AVIF", limit: L.avif, ext: "avif", make: (w, h) => avifSized(w, h, { bitdepth: 10, alpha: false }) },
  { name: "12-bit AVIF with alpha", limit: L.avif, ext: "avif", make: (w, h) => avifSized(w, h, { bitdepth: 12, alpha: true }) },
];

describe("each format's pixel limit, read from the header before any decode", () => {
  for (const c of CASES) {
    test(`${c.name}: ${c.limit / MP} MP passes the check, a row more is refused as image_size`, async () => {
      const { at, over } = sides(c.limit);
      assert.equal(at[0] * at[1], c.limit);
      const atLimit = await writeImage(dir, `${c.name}-at.${c.ext}`, await c.make(...at));
      assert.deepEqual(await checkPixels(atLimit), { limitInputPixels: c.limit, failOn: "warning" });
      const overLimit = await writeImage(dir, `${c.name}-over.${c.ext}`, await c.make(...over));
      for (const kind of ["token", "map"] as const) {
        await assert.rejects(processImage(overLimit, kind, dir), (err: unknown) => {
          assert.ok(err instanceof AssetError, String(err));
          assert.equal(err.status, 422);
          assert.equal(err.code, "image_size", `${kind}: ${String(err.cause)}`);
          assert.deepEqual(err.extra, { format: c.ext === "jpg" ? "jpeg" : c.ext, maxPixels: c.limit });
          return true;
        });
      }
    });
  }

  test("a header at the limit goes on to the decode, which the missing data then fails as bad_image", async () => {
    const src = await writeImage(dir, "decoded.avif", await avifSized(...sides(L.avif).at, { bitdepth: 8, alpha: false }));
    await assert.rejects(processImage(src, "token", dir), (err: unknown) => err instanceof AssetError && err.code === "bad_image");
  });

  test("a phone's 48 MP JPEG passes", async () => {
    const src = await writeImage(dir, "phone-48mp.jpg", await jpegSized(8064, 6048, { progressive: false, space: "srgb" }));
    assert.deepEqual(await checkPixels(src), { limitInputPixels: L.jpeg, failOn: "warning" });
  });
});

describe("an AVIF, decoded only when every image item is coded and states its size", () => {
  /** The refusal before any decode: a decode of these files, whose media is zeros, would fail as bad_image. */
  async function refusedBeforeDecode(name: string, bytes: Uint8Array): Promise<void> {
    const src = await writeImage(dir, `${name}.avif`, Buffer.from(bytes));
    await assert.rejects(checkPixels(src), (err: unknown) => err instanceof AssetError && err.status === 422 && err.code === "image_layout");
    for (const kind of ["token", "map"] as const) {
      await assert.rejects(processImage(src, kind, dir), (err: unknown) => err instanceof AssetError && err.code === "image_layout", `${name} as ${kind}`);
    }
  }

  test("a grid or an overlay whose ispe says 1000 by 1000 over a 16,384 px canvas is refused as image_layout", async () => {
    const tile: TestItem = { id: 2, type: "av01", size: [1024, 1024] };
    for (const type of ["grid", "iovl"]) {
      await refusedBeforeDecode(type, avifWithItems([{ id: 1, type, size: [1000, 1000], from: Array<number>(256).fill(2) }, tile], gridPayload(16, 16, 16_384, 16_384)));
    }
  });

  test("so is an image whose alpha is a grid", async () => {
    await refusedBeforeDecode("alpha-grid", avifWithItems([
      { id: 1, type: "av01", size: [2000, 1500] },
      { id: 2, type: "grid", size: [2000, 1500], from: [3, 3], alphaOf: 1 },
      { id: 3, type: "av01", size: [1000, 1500] },
    ]));
  });

  test("so is one whose meta box is cut short, or lies past the first bytes read", async () => {
    const real = Buffer.from(await solid(48, 32).avif({ effort: 0 }).toBuffer());
    const metaAt = real.indexOf("meta") - 4;
    await refusedBeforeDecode("cut-meta", real.subarray(0, metaAt + real.readUInt32BE(metaAt) - 1));
    const ftyp = real.subarray(0, real.readUInt32BE(0));
    await refusedBeforeDecode("late-meta", Buffer.concat([ftyp, box("free", new Uint8Array(HEADER_BYTES)), real.subarray(ftyp.length)]));
  });

  test("a coded AVIF is priced by its largest item, which can be its alpha, not by libvips' primary size", async () => {
    const real = Buffer.from(await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 10, g: 200, b: 30, alpha: 0.5 } } }).avif({ effort: 0 }).toBuffer());
    const meta = await sharp(await writeImage(dir, "alpha.avif", real)).metadata();
    assert.deepEqual(headerOf(meta, readAvifItems(real)!), { format: "avif", width: 16, height: 16, coded: true });
    assert.deepEqual(headerOf(meta, { coded: true, width: 4000, height: 3000 }), { format: "avif", width: 4000, height: 3000, coded: true });
    assert.equal(headerOf(meta), null, "an AVIF without its items read");
  });
});

describe("pixelLimit", () => {
  const at = (header: Omit<ImageHeader, "width" | "height">, pixels: number) => pixelsFit({ ...header, width: pixels, height: 1 });

  test("each limit holds to the pixel", () => {
    for (const header of [
      { format: "jpeg", progressive: false, channels: 3 },
      { format: "jpeg", progressive: true, channels: 3 },
      { format: "png", progressive: true, channels: 4, bits: 16 },
      { format: "webp" },
      { format: "gif" },
      { format: "avif", coded: true },
    ] as const) {
      const limit = pixelLimit(header);
      assert.equal(at(header, limit), true, `${JSON.stringify(header)} at ${limit}`);
      assert.equal(at(header, limit + 1), false, `${JSON.stringify(header)} at ${limit + 1}`);
    }
  });

  test("a fact the header did not give counts as its costliest value", () => {
    assert.equal(pixelLimit({ format: "jpeg" }), L.jpegProgressive[4]);
    assert.equal(pixelLimit({ format: "jpeg", progressive: true }), L.jpegProgressive[4]);
    assert.equal(pixelLimit({ format: "png" }), L.pngInterlaced[8]);
    assert.equal(pixelLimit({ format: "png", progressive: true, channels: 3 }), L.pngInterlaced[6]);
    assert.equal(pixelLimit({ format: "png", progressive: true, channels: 3, bits: 8 }), L.pngInterlaced[3]);
  });

  test("an AVIF not known to be coded fits no limit", () => {
    assert.equal(pixelLimit({ format: "avif" }), 0);
    assert.equal(pixelLimit({ format: "avif", coded: false }), 0);
    assert.equal(pixelsFit({ format: "avif", width: 1, height: 1 }), false);
  });

  test("no limit is over the 100 MP the server has always taken, and none is zero", () => {
    for (const format of ["jpeg", "png", "webp", "gif", "avif"] as const) {
      for (const progressive of [false, true]) {
        for (const channels of [1, 2, 3, 4]) {
          for (const bits of [8, 10, 12, 16]) {
            const limit = pixelLimit({ format, progressive, channels, bits, coded: true });
            assert.ok(limit > 0 && limit <= 100 * MP, `${format} ${progressive} ${channels} ${bits}: ${limit}`);
          }
        }
      }
    }
  });

  test("an empty or broken size never fits", () => {
    for (const [width, height] of [
      [0, 10],
      [10, 0],
      [Number.NaN, 10],
      [-5, -5],
    ]) {
      assert.equal(pixelsFit({ format: "webp", width: width!, height: height! }), false);
    }
  });
});

/** A PNG with a tRNS chunk put in before its first IDAT, as an encoder writes one for a single transparent colour. */
async function withTrns(png: Buffer, trns: Buffer): Promise<Buffer> {
  const idat = png.indexOf("IDAT") - 4;
  return Buffer.concat([png.subarray(0, idat), pngChunk("tRNS", trns), png.subarray(idat)]);
}

/**
 * A 16 by 16 sequential (SOF0) JPEG of three flat components, its scans
 * one for all components, or one for each. Each block is coded as a DC of
 * zero and an end of block, one bit each, by tables of one code apiece.
 */
function sequentialJpeg(scans: "one" | "each"): Buffer {
  const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
  const table = (classAndId: number) => [classAndId, 1, ...new Array<number>(15).fill(0), 0];
  const scan = (components: number[]) => [
    ...segment(0xda, [components.length, ...components.flatMap((id) => [id, 0x00]), 0, 63, 0]),
    // Four blocks a component, two bits each.
    ...new Array<number>(components.length).fill(0),
  ];
  return Buffer.from([
    0xff, 0xd8,
    ...segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
    ...segment(0xc0, [8, 0, 16, 0, 16, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...segment(0xc4, [...table(0x00), ...table(0x10)]),
    ...(scans === "one" ? scan([1, 2, 3]) : [...scan([1]), ...scan([2]), ...scan([3])]),
    0xff, 0xd9,
  ]);
}

describe("the client's header reader (shared/imageHeader.ts) against the server's", () => {
  const rgba = () => sharp({ create: { width: 48, height: 32, channels: 4, background: { r: 10, g: 200, b: 30, alpha: 0.5 } } });
  const twoFrames = () => sharp({ create: { width: 48, height: 64, channels: 4, background: { r: 10, g: 200, b: 30, alpha: 0.5 }, pageHeight: 32 } });
  const SAMPLES: Array<[string, string, () => Promise<Buffer>]> = [
    ["baseline JPEG", "jpg", () => solid(48, 32).jpeg().toBuffer()],
    ["progressive JPEG", "jpg", () => solid(48, 32).jpeg({ progressive: true }).toBuffer()],
    ["progressive grey JPEG", "jpg", () => solid(48, 32).toColourspace("b-w").jpeg({ progressive: true }).toBuffer()],
    ["progressive CMYK JPEG", "jpg", () => solid(48, 32).toColourspace("cmyk").jpeg({ progressive: true }).toBuffer()],
    ["PNG", "png", () => solid(48, 32).png().toBuffer()],
    ["interlaced PNG", "png", () => solid(48, 32).png({ progressive: true }).toBuffer()],
    ["interlaced RGBA PNG", "png", () => rgba().png({ progressive: true }).toBuffer()],
    ["interlaced grey PNG", "png", () => solid(48, 32).toColourspace("b-w").png({ progressive: true }).toBuffer()],
    ["interlaced 16-bit PNG", "png", () => solid(48, 32).toColourspace("rgb16").png({ progressive: true }).toBuffer()],
    ["interlaced 16-bit RGBA PNG", "png", () => rgba().toColourspace("rgb16").png({ progressive: true }).toBuffer()],
    ["interlaced palette PNG", "png", () => solid(48, 32).png({ progressive: true, palette: true }).toBuffer()],
    ["interlaced palette PNG with transparency", "png", () => rgba().png({ progressive: true, palette: true }).toBuffer()],
    ["interlaced RGB PNG with tRNS", "png", async () => withTrns(await solid(48, 32).png({ progressive: true }).toBuffer(), Buffer.alloc(6))],
    ["interlaced grey PNG with tRNS", "png", async () => withTrns(await solid(48, 32).toColourspace("b-w").png({ progressive: true }).toBuffer(), Buffer.alloc(2))],
    ["sequential JPEG in one scan", "jpg", async () => sequentialJpeg("one")],
    ["sequential JPEG with a scan for each component", "jpg", async () => sequentialJpeg("each")],
    ["lossy WebP", "webp", () => solid(48, 32).webp().toBuffer()],
    ["lossless WebP", "webp", () => solid(48, 32).webp({ lossless: true }).toBuffer()],
    ["WebP with alpha", "webp", () => rgba().webp().toBuffer()],
    ["animated WebP", "webp", () => twoFrames().webp().toBuffer()],
    ["GIF", "gif", () => solid(48, 32).gif().toBuffer()],
    ["animated GIF", "gif", () => twoFrames().gif().toBuffer()],
    ["8-bit AVIF", "avif", () => solid(48, 32).avif({ effort: 0 }).toBuffer()],
    ["8-bit AVIF with alpha", "avif", () => rgba().avif({ effort: 0 }).toBuffer()],
    ["10-bit AVIF", "avif", () => solid(48, 32).avif({ effort: 0, bitdepth: 10 }).toBuffer()],
    ["12-bit AVIF with alpha", "avif", () => rgba().avif({ effort: 0, bitdepth: 12 }).toBuffer()],
  ];

  for (const [name, ext, make] of SAMPLES) {
    test(`${name}: the same size, and the same limit or a lower one`, async () => {
      const path = await writeImage(dir, `sample-${name}.${ext}`, await make());
      const bytes = new Uint8Array(await readFile(path));
      const server = headerOf(await sharp(path).metadata(), readAvifItems(bytes) ?? undefined);
      const client = readImageHeader(bytes);
      assert.ok(server && client, `${JSON.stringify(server)} ${JSON.stringify(client)}`);
      assert.deepEqual([client.format, client.width, client.height], [server.format, server.width, server.height]);
      assert.ok(pixelLimit(client) <= pixelLimit(server), `${pixelLimit(client)} over ${pixelLimit(server)}`);
      // The client is stricter only where the bytes it reads end before a fact. Every sample's facts lie within them.
      assert.equal(pixelLimit(client), pixelLimit(server));
    });
  }
});
