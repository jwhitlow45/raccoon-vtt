import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isAvif, readImageHeader } from "./imageHeader.ts";
import { PIXEL_LIMITS, pixelLimit, pixelsFit } from "./imagePixels.ts";

/** The header reader on hand-made bytes: what libvips agrees with is checked against it in server/assets/pixels.test.ts. */

/** A JPEG's markers after large EXIF blocks, its first scan carrying `scanComponents` of its 3, or no scan when 0. */
function jpegWithLargeExif(progressive: boolean, scanComponents = 3): Uint8Array {
  const app1 = new Uint8Array(4 + 65_000);
  app1.set([0xff, 0xe1, (65_002 >> 8) & 0xff, 65_002 & 0xff]);
  const sof = [0xff, progressive ? 0xc2 : 0xc0, 0, 17, 8, 0x17, 0x70, 0x1f, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const components = [1, 2, 3].slice(0, scanComponents).flatMap((id) => [id, 0]);
  const sos = scanComponents > 0 ? [0xff, 0xda, 0, 6 + 2 * scanComponents, scanComponents, ...components, 0, 63, 0, 0, 0] : [];
  return new Uint8Array([0xff, 0xd8, ...app1, ...app1, ...sof, ...sos, 0xff, 0xd9]);
}

/** A PNG's signature, IHDR and the chunks given, with no CRCs, which the reader does not check. */
function pngWith(colourType: number, ...chunks: Array<[string, number]>): Uint8Array {
  const ihdr = [0, 0, 0, 13, ...new TextEncoder().encode("IHDR"), 0, 0, 0x1f, 0x40, 0, 0, 0x1d, 0x4c, 8, colourType, 0, 0, 1, 0, 0, 0, 0];
  const rest = chunks.flatMap(([type, length]) => [0, 0, length >> 8, length & 0xff, ...new TextEncoder().encode(type), ...new Uint8Array(length), 0, 0, 0, 0]);
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...ihdr, ...rest]);
}

describe("readImageHeader", () => {
  test("a JPEG's frame header after large EXIF blocks, with whether it is progressive and its channels", () => {
    assert.deepEqual(readImageHeader(jpegWithLargeExif(true, 0)), { format: "jpeg", width: 8064, height: 6000, progressive: true, channels: 3, bits: 8 });
    assert.equal(readImageHeader(jpegWithLargeExif(false))?.progressive, false);
  });

  test("a sequential JPEG whose first scan carries fewer components than its frame decodes as a progressive one, and one cut before its first scan does not say", () => {
    assert.equal(readImageHeader(jpegWithLargeExif(false, 1))?.progressive, true);
    assert.equal(readImageHeader(jpegWithLargeExif(false, 2))?.progressive, true);
    const cut = readImageHeader(jpegWithLargeExif(false, 0));
    assert.deepEqual(cut, { format: "jpeg", width: 8064, height: 6000, channels: 3, bits: 8 });
    assert.equal(pixelLimit(cut!), PIXEL_LIMITS.jpegProgressive[3]);
  });

  test("a grey, RGB or palette PNG with tRNS before its image data has alpha, and one cut before its image data does not say", () => {
    assert.equal(readImageHeader(pngWith(0, ["tRNS", 2], ["IDAT", 4]))?.channels, 2);
    assert.equal(readImageHeader(pngWith(2, ["tRNS", 6], ["IDAT", 4]))?.channels, 4);
    assert.equal(readImageHeader(pngWith(3, ["PLTE", 3], ["tRNS", 1], ["IDAT", 4]))?.channels, 4);
    assert.equal(readImageHeader(pngWith(2, ["IDAT", 4], ["tRNS", 6]))?.channels, 3);
    assert.equal(readImageHeader(pngWith(2, ["gAMA", 4]))?.channels, undefined);
    assert.equal(pixelLimit(readImageHeader(pngWith(2, ["gAMA", 4]))!), PIXEL_LIMITS.pngInterlaced[4]);
  });

  test("anything else, a cut header or a size of zero is null", () => {
    assert.equal(readImageHeader(new Uint8Array()), null);
    assert.equal(readImageHeader(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
    assert.equal(readImageHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])), null);
    const gif = new TextEncoder().encode("GIF89a\0\0\x10\0");
    assert.equal(readImageHeader(gif), null);
  });
});

describe("isAvif", () => {
  /** An ftyp box with this major brand and these compatible ones, then an empty mdat. */
  const ftyp = (major: string, ...compatible: string[]) => {
    const brands = [major, "\0\0\0\0", ...compatible].join("");
    const size = 8 + brands.length;
    return new Uint8Array([0, 0, 0, size, ...new TextEncoder().encode(`ftyp${brands}`), 0, 0, 0, 8, ...new TextEncoder().encode("mdat")]);
  };

  test("an AVIF or an AVIF sequence, by its brand or a compatible one, is one; a HEIC, an MP4 or a PNG is not", () => {
    assert.equal(isAvif(ftyp("avif", "mif1", "miaf")), true);
    assert.equal(isAvif(ftyp("avis", "msf1")), true);
    assert.equal(isAvif(ftyp("mif1", "avif")), true);
    assert.equal(isAvif(ftyp("heic", "mif1")), false);
    assert.equal(isAvif(ftyp("isom", "mp41")), false);
    assert.equal(isAvif(pngWith(6, ["IDAT", 4])), false);
    assert.equal(isAvif(ftyp("avif").subarray(0, 12)), false);
  });

  test("the header reader gives no header for an AVIF, which is drawn again whatever its size", () => {
    assert.equal(readImageHeader(ftyp("avif", "mif1")), null);
  });
});
