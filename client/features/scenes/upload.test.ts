import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { AvifNotConverted, MapTooLarge, uploadErrorText, uploadMap } from "./upload.ts";
import { ApiError } from "../../lib/api.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("map upload", () => {
  test("sends the file as it is, with its name for the grid hint, and reads the hint back", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "a1", kind: "map", width: 3000, height: 2000, variants: ["full", "mobile", "thumb"], cellPx: 100 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const bytes = new Uint8Array(5000);
    const file = new File([bytes], "crypt_30x20.jpg", { type: "image/jpeg" });
    const asset = await uploadMap("ROOM1234", file);
    assert.deepEqual(asset, { id: "a1", width: 3000, height: 2000, cellPx: 100 });
    assert.equal(calls.length, 1);
    const call = calls[0]!;
    assert.equal(call.url, "/api/rooms/ROOM1234/assets?kind=map&name=crypt_30x20.jpg");
    assert.equal(call.init.method, "PUT");
    // Full size: the very bytes picked, no canvas re-encode.
    assert.equal((call.init.body as Blob).size, 5000);
    assert.equal((call.init.headers as Record<string, string>)["content-type"], "image/jpeg");
  });

  test("reads the hex hint back beside the squares one", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ id: "a1", kind: "map", width: 1435, height: 869, variants: ["full"], hexCellPx: { rows: 70 } }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const asset = await uploadMap("ROOM1234", new File([new Uint8Array(10)], "crypt_20x14.jpg", { type: "image/jpeg" }));
    assert.deepEqual(asset, { id: "a1", width: 1435, height: 869, cellPx: undefined, hexCellPx: { rows: 70 } });
  });

  test("a file with no type still goes up as an image", async () => {
    let type = "";
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      type = (init.headers as Record<string, string>)["content-type"] ?? "";
      return new Response(JSON.stringify({ id: "a2", kind: "map", width: 10, height: 10, variants: ["full"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const asset = await uploadMap("ROOM1234", new File([new Uint8Array(10)], "map"));
    assert.equal(type, "image/jpeg");
    assert.equal(asset.cellPx, undefined);
  });

  test("a map over 32 MB is refused before a byte goes up", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const big = new File([new Uint8Array(32 * 1024 * 1024 + 1)], "huge.png", { type: "image/png" });
    const err = await uploadMap("ROOM1234", big).catch((e: unknown) => e);
    assert.ok(err instanceof MapTooLarge);
    assert.equal(uploadErrorText(err), "That image is too large. Maps can be up to 32 MB.");
    assert.equal(calls, 0);
  });

  test("refusals read as plain sentences", () => {
    assert.match(uploadErrorText(new ApiError(415, "x", "unsupported_type", null)), /not an image/);
    assert.match(uploadErrorText(new ApiError(413, "x", "too_large", null)), /32 MB/);
    assert.equal(uploadErrorText(new ApiError(403, "You do not have access to that.", undefined, null)), "You do not have access to that.");
  });
});

describe("an AVIF map, which the server does not read", () => {
  const globals = globalThis as Record<string, unknown>;
  const prior = { createImageBitmap: globals.createImageBitmap, document: globals.document };
  afterEach(() => {
    globals.createImageBitmap = prior.createImageBitmap;
    globals.document = prior.document;
  });

  /** The first bytes of an AVIF: its ftyp box, all the upload reads before it draws the map. */
  const avifFile = () =>
    new File([new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypavif"), 0, 0, 0, 0, ...new TextEncoder().encode("mif1miaf"), 0, 0, 0, 8, ...new TextEncoder().encode("mdat")])], "small.avif", { type: "image/avif" });

  /** A browser that decodes the map at this size and encodes a canvas as asked, recording what it drew. */
  function browser(width: number, height: number) {
    const drawn: Array<{ width: number; height: number; type: string }> = [];
    globals.createImageBitmap = () => Promise.resolve({ width, height, close() {} });
    globals.document = {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage() {}, imageSmoothingQuality: "low" }),
          toBlob(done: (blob: Blob | null) => void, type: string) {
            drawn.push({ width: canvas.width, height: canvas.height, type });
            done(new Blob([new Uint8Array(64)], { type }));
          },
        };
        return canvas;
      },
    };
    return drawn;
  }

  test("is drawn again at its own size and goes up as WebP, though it is far under every pixel limit", async () => {
    const drawn = browser(1200, 800);
    let sent: Blob | undefined;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent = init.body as Blob;
      return new Response(JSON.stringify({ id: "a3", kind: "map", width: 1200, height: 800, variants: ["full"] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    await uploadMap("ROOM1234", avifFile());
    assert.deepEqual(drawn, [{ width: 1200, height: 800, type: "image/webp" }]);
    assert.equal(sent?.type, "image/webp");
  });

  test("one this browser cannot draw again is refused before a byte goes up, with words that say what to do", async () => {
    globals.createImageBitmap = () => Promise.reject(new Error("cannot decode"));
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const err = await uploadMap("ROOM1234", avifFile()).catch((e: unknown) => e);
    assert.ok(err instanceof AvifNotConverted);
    assert.equal(uploadErrorText(err), "This browser could not convert that AVIF for upload. Save it as a JPEG, PNG or WebP and try again.");
    assert.equal(uploadErrorText(new ApiError(415, "x", "unsupported_avif", null)), uploadErrorText(err));
    assert.equal(calls, 0);
  });
});
