import assert from "node:assert/strict";
import zlib from "node:zlib";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { readImageHeader } from "#shared/imageHeader.ts";
import { PIXEL_LIMITS, SIDE_LIMITS, pixelLimit, pixelsFit, sideLimit, type ImageHeader } from "#shared/imagePixels.ts";
import { AssetError } from "./errors.ts";
import { checkPixels, configureSharp, headerOf, processImage } from "./process.ts";
import { pngChunk, solid, tempDir, writeImage } from "./testImages.ts";

/**
 * Each format's pixel and side limits (shared/imagePixels.ts), on files
 * whose headers claim a size their data does not hold. A header at the
 * limit passes the check. One a row or a pixel over is refused as
 * `image_size` by processImage: had anything decoded it, the missing data
 * would have made it `bad_image`, so the refusal came from the header
 * alone.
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

type Case = {
  name: string;
  limit: number;
  /** The longest side, and whether its decoder reads one more. */
  side: number;
  sayable: boolean;
  ext: string;
  make: (width: number, height: number) => Buffer | Promise<Buffer>;
};

/** A size of exactly `limit` pixels within the side limit, and the same with one row more. */
function sides(limit: number, side: number): { at: [number, number]; over: [number, number] } {
  const width = [10_000, 8_000].find((w) => w <= side && limit % w === 0 && limit / w <= side)!;
  const height = limit / width;
  return { at: [width, height], over: [width, height + 1] };
}

const L = PIXEL_LIMITS;
const S = SIDE_LIMITS;
const CASES: Case[] = [
  { name: "baseline JPEG", limit: L.jpeg, side: S.jpeg, sayable: false, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: false, space: "srgb" }) },
  { name: "baseline CMYK JPEG", limit: L.jpeg, side: S.jpeg, sayable: false, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: false, space: "cmyk" }) },
  { name: "progressive grey JPEG", limit: L.jpegProgressive[1], side: S.jpegProgressive[1], sayable: false, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: true, space: "b-w" }) },
  { name: "progressive JPEG", limit: L.jpegProgressive[3], side: S.jpegProgressive[3], sayable: true, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: true, space: "srgb" }) },
  { name: "progressive CMYK JPEG", limit: L.jpegProgressive[4], side: S.jpegProgressive[4], sayable: true, ext: "jpg", make: (w, h) => jpegSized(w, h, { progressive: true, space: "cmyk" }) },
  { name: "grey PNG", limit: L.png, side: S.png[2], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 0, interlace: 0 }) },
  { name: "RGB PNG", limit: L.png, side: S.png[3], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 2, interlace: 0 }) },
  { name: "RGBA PNG", limit: L.png, side: S.png[4], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 6, interlace: 0 }) },
  { name: "PNG at 16 bits", limit: L.png, side: S.png[6], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 2, interlace: 0 }) },
  { name: "PNG at 16 bits with alpha", limit: L.png, side: S.png[8], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 6, interlace: 0 }) },
  { name: "interlaced grey PNG", limit: L.pngInterlaced[3], side: S.pngInterlaced[3], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 0, interlace: 1 }) },
  { name: "interlaced RGB PNG", limit: L.pngInterlaced[3], side: S.pngInterlaced[3], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 2, interlace: 1 }) },
  { name: "interlaced RGBA PNG", limit: L.pngInterlaced[4], side: S.pngInterlaced[4], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 8, colorType: 6, interlace: 1 }) },
  { name: "interlaced 16-bit grey with alpha PNG", limit: L.pngInterlaced[4], side: S.pngInterlaced[4], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 4, interlace: 1 }) },
  { name: "interlaced 16-bit RGB PNG", limit: L.pngInterlaced[6], side: S.pngInterlaced[6], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 2, interlace: 1 }) },
  { name: "interlaced 16-bit RGBA PNG", limit: L.pngInterlaced[8], side: S.pngInterlaced[8], sayable: true, ext: "png", make: (w, h) => pngHeader(w, h, { bitDepth: 16, colorType: 6, interlace: 1 }) },
  { name: "WebP", limit: L.webp, side: S.webp, sayable: false, ext: "webp", make: (w, h) => webpSized(w, h) },
  { name: "GIF", limit: L.gif, side: S.gif, sayable: true, ext: "gif", make: (w, h) => gifSized(w, h) },
];

/** Asserts processImage refuses `src` from its header as image_size, with `extra`, for a token and a map. */
async function refusedForSize(src: string, extra: Record<string, unknown>): Promise<void> {
  for (const kind of ["token", "map"] as const) {
    await assert.rejects(processImage(src, kind, dir), (err: unknown) => {
      assert.ok(err instanceof AssetError, String(err));
      assert.equal(err.status, 422);
      assert.equal(err.code, "image_size", `${kind}: ${String(err.cause)}`);
      assert.deepEqual(err.extra, extra);
      return true;
    });
  }
}

describe("each format's side limit, read from the header before any decode", () => {
  for (const c of CASES) {
    const format = c.ext === "jpg" ? "jpeg" : c.ext;
    if (!c.sayable) {
      test(`${c.name}: ${c.side.toLocaleString("en-US")} px, the most its decoder reads, passes the check`, async () => {
        const height = Math.floor(c.limit / c.side);
        const src = await writeImage(dir, `${c.name}-side.${c.ext}`, await c.make(c.side, height));
        assert.deepEqual(await checkPixels(src), { limitInputPixels: c.limit, failOn: "warning" });
      });
      continue;
    }
    test(`${c.name}: ${c.side.toLocaleString("en-US")} px wide or tall passes the check, a pixel more is refused as image_size`, async () => {
      const height = Math.floor(c.limit / (c.side + 1));
      for (const [width, tall] of [[c.side, false], [c.side, true]] as const) {
        const atSide = await writeImage(dir, `${c.name}-side-${tall}.${c.ext}`, await (tall ? c.make(height, width) : c.make(width, height)));
        assert.deepEqual(await checkPixels(atSide), { limitInputPixels: c.limit, failOn: "warning" });
        const over = await writeImage(dir, `${c.name}-side-over-${tall}.${c.ext}`, await (tall ? c.make(height, width + 1) : c.make(width + 1, height)));
        await refusedForSize(over, { format, maxSide: c.side });
      }
    });
  }
});

describe("each format's pixel limit, read from the header before any decode", () => {
  for (const c of CASES) {
    test(`${c.name}: ${c.limit / MP} MP passes the check, a row more is refused as image_size`, async () => {
      const { at, over } = sides(c.limit, c.side);
      assert.equal(at[0] * at[1], c.limit);
      const atLimit = await writeImage(dir, `${c.name}-at.${c.ext}`, await c.make(...at));
      assert.deepEqual(await checkPixels(atLimit), { limitInputPixels: c.limit, failOn: "warning" });
      const overLimit = await writeImage(dir, `${c.name}-over.${c.ext}`, await c.make(...over));
      await refusedForSize(overLimit, { format: c.ext === "jpg" ? "jpeg" : c.ext, maxPixels: c.limit });
    });
  }

  test("a header at the limit goes on to the decode, which the missing data then fails as bad_image", async () => {
    const src = await writeImage(dir, "decoded.jpg", await jpegSized(...sides(L.jpeg, S.jpeg).at, { progressive: false, space: "srgb" }));
    await assert.rejects(processImage(src, "token", dir), (err: unknown) => err instanceof AssetError && err.code === "bad_image");
  });

  test("a phone's 48 MP JPEG passes", async () => {
    const src = await writeImage(dir, "phone-48mp.jpg", await jpegSized(8064, 6048, { progressive: false, space: "srgb" }));
    assert.deepEqual(await checkPixels(src), { limitInputPixels: L.jpeg, failOn: "warning" });
  });
});

describe("pixelLimit and sideLimit", () => {
  const HEADERS = [
    { format: "jpeg", progressive: false, channels: 3 },
    { format: "jpeg", progressive: true, channels: 3 },
    { format: "png", progressive: false, channels: 3, bits: 8 },
    { format: "png", progressive: true, channels: 4, bits: 16 },
    { format: "webp" },
    { format: "gif" },
  ] as const;

  test("each pixel limit holds to the row, within the side limit", () => {
    for (const header of HEADERS) {
      const limit = pixelLimit(header);
      const width = 8_000;
      const fits = (height: number) => pixelsFit({ ...header, width, height });
      assert.equal(fits(limit / width), true, `${JSON.stringify(header)} at ${limit}`);
      assert.equal(fits(limit / width + 1), false, `${JSON.stringify(header)} a row over ${limit}`);
    }
  });

  test("each side limit holds to the pixel, wide or tall", () => {
    for (const header of HEADERS) {
      const side = sideLimit(header);
      assert.equal(pixelsFit({ ...header, width: side, height: 1 }), true, `${JSON.stringify(header)} at ${side}`);
      assert.equal(pixelsFit({ ...header, width: side + 1, height: 1 }), false, `${JSON.stringify(header)} at ${side + 1} wide`);
      assert.equal(pixelsFit({ ...header, width: 1, height: side + 1 }), false, `${JSON.stringify(header)} at ${side + 1} tall`);
    }
  });

  test("a side fact the header did not give counts as its costliest value", () => {
    assert.equal(sideLimit({ format: "jpeg" }), S.jpegProgressive[4]);
    assert.equal(sideLimit({ format: "png" }), S.pngInterlaced[8]);
    assert.equal(sideLimit({ format: "png", progressive: false }), S.png[8]);
    assert.equal(sideLimit({ format: "png", progressive: false, channels: 3 }), S.png[6]);
    assert.equal(sideLimit({ format: "png", progressive: false, channels: 2, bits: 8 }), S.png[2]);
  });

  test("no side limit is under the 8,192 px a map's redraw makes, so a redrawn map always fits", () => {
    for (const format of ["jpeg", "png", "webp", "gif"] as const) {
      for (const progressive of [false, true]) {
        for (const channels of [1, 2, 3, 4]) {
          for (const bits of [8, 16]) assert.ok(sideLimit({ format, progressive, channels, bits }) >= 8_192, `${format} ${progressive} ${channels} ${bits}`);
        }
      }
    }
  });

  test("a fact the header did not give counts as its costliest value", () => {
    assert.equal(pixelLimit({ format: "jpeg" }), L.jpegProgressive[4]);
    assert.equal(pixelLimit({ format: "jpeg", progressive: true }), L.jpegProgressive[4]);
    assert.equal(pixelLimit({ format: "png" }), L.pngInterlaced[8]);
    assert.equal(pixelLimit({ format: "png", progressive: true, channels: 3 }), L.pngInterlaced[6]);
    assert.equal(pixelLimit({ format: "png", progressive: true, channels: 3, bits: 8 }), L.pngInterlaced[3]);
  });

  test("no limit is over the 100 MP the server has always taken, and none is zero", () => {
    for (const format of ["jpeg", "png", "webp", "gif"] as const) {
      for (const progressive of [false, true]) {
        for (const channels of [1, 2, 3, 4]) {
          for (const bits of [8, 10, 12, 16]) {
            const limit = pixelLimit({ format, progressive, channels, bits });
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
    ["lossless WebP with alpha", "webp", () => rgba().webp({ lossless: true }).toBuffer()],
    ["animated WebP", "webp", () => twoFrames().webp().toBuffer()],
    ["GIF", "gif", () => solid(48, 32).gif().toBuffer()],
    ["animated GIF", "gif", () => twoFrames().gif().toBuffer()],
  ];

  for (const [name, ext, make] of SAMPLES) {
    test(`${name}: the same size, and the same limit or a lower one`, async () => {
      const path = await writeImage(dir, `sample-${name}.${ext}`, await make());
      const server = headerOf(await sharp(path).metadata());
      const client = readImageHeader(new Uint8Array(await readFile(path)));
      assert.ok(server && client, `${JSON.stringify(server)} ${JSON.stringify(client)}`);
      assert.deepEqual([client.format, client.width, client.height], [server.format, server.width, server.height]);
      assert.ok(pixelLimit(client) <= pixelLimit(server), `${pixelLimit(client)} over ${pixelLimit(server)}`);
      // The client is stricter only where the bytes it reads end before a fact. Every sample's facts lie within them.
      assert.equal(pixelLimit(client), pixelLimit(server));
      // A WebP's alpha decides whether a map's picker draws it down first (client/features/images/sizing.ts redrawsForTransparency).
      if (client.format === "webp") assert.equal(client.channels, server.channels);
    });
  }
});
