import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { avifWithItems, box, ftyp, gridPayload, infe, meta, type TestItem } from "./avifItems.testutil.ts";
import { readAvifItems, readImageHeader } from "./imageHeader.ts";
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

describe("readAvifItems", () => {
  const coded: TestItem[] = [{ id: 1, type: "av01", size: [2000, 1500] }];
  const withAlpha: TestItem[] = [...coded, { id: 2, type: "av01", size: [2000, 1500], alphaOf: 1 }];

  test("coded items, with alpha, Exif and XMP, are read, and priced by the largest", () => {
    assert.deepEqual(readAvifItems(avifWithItems(coded)), { coded: true, width: 2000, height: 1500 });
    assert.deepEqual(readAvifItems(avifWithItems(withAlpha)), { coded: true, width: 2000, height: 1500 });
    const metadata: TestItem[] = [...coded, { id: 2, type: "Exif" }, { id: 3, type: "mime" }];
    assert.deepEqual(readAvifItems(avifWithItems(metadata)), { coded: true, width: 2000, height: 1500 });
    const largerAlpha: TestItem[] = [coded[0]!, { id: 2, type: "av01", size: [4000, 3000], alphaOf: 1 }];
    assert.deepEqual(readAvifItems(avifWithItems(largerAlpha)), { coded: true, width: 4000, height: 3000 });
    const header = readImageHeader(avifWithItems(coded));
    assert.deepEqual(header, { format: "avif", width: 2000, height: 1500, coded: true });
    assert.equal(pixelsFit(header!), true);
  });

  test("a grid or an overlay whose ispe says 1000 by 1000 over a 16,384 px canvas is not coded, and fits no limit", () => {
    const tile: TestItem = { id: 2, type: "av01", size: [1024, 1024] };
    for (const type of ["grid", "iovl"]) {
      const bytes = avifWithItems([{ id: 1, type, size: [1000, 1000], from: Array<number>(256).fill(2) }, tile], gridPayload(16, 16, 16_384, 16_384));
      assert.deepEqual(readAvifItems(bytes), { coded: false, width: 1024, height: 1024 }, type);
      assert.equal(pixelsFit(readImageHeader(bytes)!), false, type);
    }
  });

  test("an alpha drawn from other items, or any other derived or unknown item, is not coded", () => {
    const alphaGrid: TestItem[] = [coded[0]!, { id: 2, type: "grid", size: [2000, 1500], from: [3, 3], alphaOf: 1 }, { id: 3, type: "av01", size: [1000, 1500] }];
    assert.equal(readAvifItems(avifWithItems(alphaGrid))?.coded, false);
    for (const type of ["iden", "tmap", "unci", "hvc1", "uri "]) {
      assert.equal(readAvifItems(avifWithItems([...coded, { id: 2, type, size: [10, 10] }]))?.coded, false, type);
    }
    assert.equal(readAvifItems(avifWithItems([{ id: 1, type: "av01" }]))?.coded, false, "no ispe");
    assert.equal(readAvifItems(avifWithItems([{ id: 1, type: "Exif" }]))?.coded, false, "no image");
  });

  test("a meta box not read whole, or not read in full, is null", () => {
    const whole = avifWithItems(withAlpha);
    const metaEnd = ftyp().length + meta(withAlpha).length;
    for (const cut of [ftyp().length + 4, ftyp().length + 40, metaEnd - 1]) {
      assert.equal(readAvifItems(whole.subarray(0, cut)), null, `cut at ${cut}`);
      assert.equal(readImageHeader(whole.subarray(0, cut)), null, `cut at ${cut}`);
    }
    assert.notEqual(readAvifItems(whole.subarray(0, metaEnd)), null);
    // An mdat before the meta box, larger than the bytes read.
    const late = Uint8Array.from([...ftyp(), 0, 0x30, 0, 0, ...new TextEncoder().encode("mdat"), ...new Uint8Array(64), ...meta(coded)]);
    assert.equal(readAvifItems(late), null);
    // Entries that do not say their type, or fewer than the count says.
    assert.equal(readAvifItems(Uint8Array.from([...ftyp(), ...meta(coded, [infe(1, "av01", 1)])])), null);
    const short = Uint8Array.from([...ftyp(), ...meta(coded)]);
    const iinf = Buffer.from(short).indexOf("iinf");
    short[iinf + 9] = 2;
    assert.equal(readAvifItems(short), null);
    // Another brand, and a box whose size runs past its parent's.
    assert.equal(readAvifItems(Uint8Array.from([...ftyp("heic"), ...meta(coded)])), null);
    const broken = Uint8Array.from([...ftyp(), ...meta(coded)]);
    broken[ftyp().length + 12 + 3] = 0xff;
    assert.equal(readAvifItems(broken), null);
    assert.equal(readAvifItems(box("ftyp")), null);
  });
});
