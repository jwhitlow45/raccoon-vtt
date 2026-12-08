import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readImageHeader } from "./imageHeader.ts";

/** The header reader on hand-made bytes: what libvips agrees with is checked against it in server/assets/pixels.test.ts. */

function jpegWithLargeExif(progressive: boolean): Uint8Array {
  const app1 = new Uint8Array(4 + 65_000);
  app1.set([0xff, 0xe1, (65_002 >> 8) & 0xff, 65_002 & 0xff]);
  const sof = [0xff, progressive ? 0xc2 : 0xc0, 0, 17, 8, 0x17, 0x70, 0x1f, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...app1, ...app1, ...sof, 0xff, 0xd9]);
}

describe("readImageHeader", () => {
  test("a JPEG's frame header after large EXIF blocks, with whether it is progressive and its channels", () => {
    assert.deepEqual(readImageHeader(jpegWithLargeExif(true)), { format: "jpeg", width: 8064, height: 6000, progressive: true, channels: 3, bits: 8 });
    assert.equal(readImageHeader(jpegWithLargeExif(false))?.progressive, false);
  });

  test("anything else, a cut header or a size of zero is null", () => {
    assert.equal(readImageHeader(new Uint8Array()), null);
    assert.equal(readImageHeader(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
    assert.equal(readImageHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])), null);
    const gif = new TextEncoder().encode("GIF89a\0\0\x10\0");
    assert.equal(readImageHeader(gif), null);
  });
});
