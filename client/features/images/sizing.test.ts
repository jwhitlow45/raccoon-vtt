import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { api } from "../../lib/api.ts";
import { imageErrorMessage, isQuotaError } from "./errors.ts";
import { PIXEL_LIMITS, TRANSPARENT_MAP_PIXELS } from "#shared/imagePixels.ts";
import {
  PASTED_MAP_REENCODE_BYTES,
  TOKEN_UPLOAD_MAX_PX,
  canRedrawMap,
  encodeRedrawn,
  fitWithin,
  keepsReencoded,
  mapRedraw,
  outputType,
  redrawsForPixels,
  redrawsForTransparency,
  reencodesPastedMap,
  smaller,
  transparentMapSize,
} from "./sizing.ts";
import { isThumbnailUrl } from "#shared/searchThumbnails.ts";
import { checkImageFile, checkImageUrl, PickError } from "./upload.ts";

describe("downscale size math", () => {
  test("the long side becomes 1024 and the aspect ratio holds", () => {
    assert.deepEqual(fitWithin(4032, 3024, TOKEN_UPLOAD_MAX_PX), { width: 1024, height: 768 });
    assert.deepEqual(fitWithin(3024, 4032, TOKEN_UPLOAD_MAX_PX), { width: 768, height: 1024 });
    assert.deepEqual(fitWithin(5000, 5000, TOKEN_UPLOAD_MAX_PX), { width: 1024, height: 1024 });
  });

  test("an image that already fits is left alone, never enlarged", () => {
    assert.equal(fitWithin(1024, 600, TOKEN_UPLOAD_MAX_PX), null);
    assert.equal(fitWithin(300, 300, TOKEN_UPLOAD_MAX_PX), null);
  });

  test("extreme shapes keep at least one pixel", () => {
    assert.deepEqual(fitWithin(100_000, 10, TOKEN_UPLOAD_MAX_PX), { width: 1024, height: 1 });
    assert.deepEqual(fitWithin(1025, 1, TOKEN_UPLOAD_MAX_PX), { width: 1024, height: 1 });
  });

  test("unreadable sizes do nothing", () => {
    assert.equal(fitWithin(0, 100, 1024), null);
    assert.equal(fitWithin(Number.NaN, 2000, 1024), null);
    assert.equal(fitWithin(2000, Number.POSITIVE_INFINITY, 1024), null);
  });

  test("photos stay JPEG, anything that may have alpha asks for WebP", () => {
    assert.equal(outputType("image/jpeg"), "image/jpeg");
    assert.equal(outputType("image/png"), "image/webp");
    assert.equal(outputType("image/webp"), "image/webp");
    assert.equal(outputType("image/gif"), "image/webp");
  });

  test("the smaller file wins", () => {
    assert.equal(smaller({ size: 10 }, { size: 5 }).size, 5);
    assert.equal(smaller({ size: 10 }, { size: 50 }).size, 10);
    assert.equal(smaller({ size: 10 }, null).size, 10);
    assert.equal(smaller({ size: 10 }, { size: 0 }).size, 10);
  });
});

describe("a map the server would refuse for its pixels", () => {
  test("is drawn again when it is over its format's limit, and only then", () => {
    assert.equal(redrawsForPixels({ format: "gif", width: 8000, height: 7000 }, "computer"), true);
    assert.equal(redrawsForPixels({ format: "gif", width: 7000, height: 7000 }, "computer"), false);
    assert.equal(redrawsForPixels({ format: "png", width: 9000, height: 9000, progressive: true, channels: 4, bits: 8 }, "computer"), true);
    assert.equal(redrawsForPixels({ format: "png", width: 9000, height: 9000, progressive: false, channels: 4, bits: 16 }, "computer"), false);
    assert.equal(redrawsForPixels({ format: "jpeg", width: 8064, height: 6048, progressive: false, channels: 3, bits: 8 }, "computer"), false);
    assert.equal(redrawsForPixels(null, "computer"), false);
  });

  test("is drawn again when it is wider or taller than its format's side limit, and only then", () => {
    const deepWide = { format: "png", width: 24_000, height: 1_000, progressive: false, channels: 4, bits: 16 } as const;
    assert.equal(redrawsForPixels(deepWide, "computer"), true);
    assert.equal(redrawsForPixels({ ...deepWide, width: 1_000, height: 24_000 }, "computer"), true);
    assert.equal(redrawsForPixels({ ...deepWide, width: 20_480 }, "computer"), false);
    // A long 8-bit map within its side goes up as it is.
    assert.equal(redrawsForPixels({ format: "png", width: 30_000, height: 3_000, progressive: false, channels: 3, bits: 8 }, "computer"), false);
    assert.equal(redrawsForPixels({ format: "jpeg", width: 30_000, height: 3_000, progressive: false, channels: 3, bits: 8 }, "computer"), false);
    assert.equal(redrawsForPixels({ format: "gif", width: 14_337, height: 100 }, "computer"), true);
  });

  test("a Dungeondraft-style PNG or WebP export up to the server's 100 megapixels goes up as it is", () => {
    for (const format of ["png", "webp"] as const) {
      assert.equal(redrawsForPixels({ format, width: 10_000, height: 10_000, progressive: false, channels: 4, bits: 8 }, "computer"), false);
    }
    assert.equal(PIXEL_LIMITS.png, 100_000_000);
    assert.equal(PIXEL_LIMITS.webp, 100_000_000);
  });

  test("a phone or an iPad draws again only within the iOS canvas limit, and a browser only within its own", () => {
    assert.equal(canRedrawMap(4000, 4000, "phone"), true);
    assert.equal(canRedrawMap(5000, 5000, "iPad"), false);
    assert.equal(canRedrawMap(40_000, 2000, "computer"), false);
    // Every limit under 100 MP is over the iOS canvas limit, so a phone draws no map again for its pixels.
    const deep = { format: "png", width: 6000, height: 5000, progressive: true, channels: 4, bits: 16 } as const;
    assert.equal(redrawsForPixels(deep, "computer"), true);
    assert.equal(redrawsForPixels(deep, "phone"), false);
  });
});

describe("a WebP map with transparency past what the server keeps", () => {
  test("is drawn down when its header says it has alpha and it has more pixels than the server keeps such a map at, and only then", () => {
    const webp = { format: "webp", width: 10_000, height: 10_000, channels: 4 } as const;
    assert.equal(redrawsForTransparency(webp, "computer"), true);
    assert.equal(redrawsForTransparency({ ...webp, channels: 3 }, "computer"), false, "an opaque WebP keeps its pixels");
    assert.equal(redrawsForTransparency({ ...webp, format: "png", progressive: false, bits: 8 }, "computer"), false, "a PNG is read in strips");
    assert.equal(redrawsForTransparency({ ...webp, width: 6144, height: 6144 }, "computer"), false);
    assert.equal(redrawsForTransparency({ ...webp, width: 6145, height: 6144 }, "computer"), true);
    assert.equal(redrawsForTransparency(webp, "phone"), false, "a phone cannot draw it, so it goes up as it is");
    assert.equal(redrawsForTransparency(null, "computer"), false);
  });

  test("drawn down for its transparency alone, it is never made a JPEG, which would lose that transparency", () => {
    const webp = { format: "webp", width: 10_000, height: 10_000, channels: 4 } as const;
    assert.deepEqual(mapRedraw(webp, "computer", false), { transparent: true, jpeg: false });
    // Past what the server reads in its format as well, it is drawn again whatever comes of it, so a JPEG is better than a refusal.
    assert.deepEqual(mapRedraw({ ...webp, width: 16_000, height: 9_000 }, "computer", false), { transparent: true, jpeg: true });
    const deep = { format: "png", width: 6000, height: 5000, progressive: true, channels: 4, bits: 16 } as const;
    assert.deepEqual(mapRedraw(deep, "computer", false), { transparent: false, jpeg: true });
    assert.deepEqual(mapRedraw(null, "phone", true), { transparent: false, jpeg: true }, "every AVIF");
    assert.equal(mapRedraw({ ...webp, channels: 3 }, "computer", false), null);
    assert.equal(mapRedraw(webp, "phone", false), null);
  });

  test("is drawn at the size the server would keep it at, which the server then keeps as it arrives", () => {
    assert.deepEqual(transparentMapSize(10_000, 10_000), { width: 6144, height: 6144 });
    assert.deepEqual(transparentMapSize(9600, 5400), { width: 8192, height: 4608 });
    assert.deepEqual(transparentMapSize(5400, 9600), { width: 4608, height: 8192 });
    assert.deepEqual(transparentMapSize(6000, 6000), { width: 6000, height: 6000 });
    for (const [w, h] of [[10_000, 10_000], [9600, 5400], [12_000, 1000], [7001, 6999], [16_383, 6103], [8000, 8000], [6281, 6144]] as const) {
      const size = transparentMapSize(w, h);
      const long = Math.max(size.width, size.height);
      assert.ok(size.width * size.height <= TRANSPARENT_MAP_PIXELS && long <= 8192, `${w}x${h}: ${JSON.stringify(size)}`);
      // The server's own box for it (server/assets/process.ts transparentRecipe) holds it, so nothing is drawn again there.
      const box = Math.min(8192, Math.floor(Math.sqrt((TRANSPARENT_MAP_PIXELS * long) / Math.min(size.width, size.height))));
      assert.ok(long <= box, `${w}x${h}: ${long} over the server's ${box}`);
      // Its shape kept to within the pixel each side is rounded down by.
      assert.ok(Math.abs(Math.min(size.width, size.height) - (Math.min(w, h) * long) / Math.max(w, h)) < 1, `${w}x${h} keeps its shape`);
    }
  });
});

describe("an image drawn again for upload", () => {
  /** A browser's encoder: `gives` maps a requested type to what comes back, Safari's PNG for WebP among them. */
  function encoder(gives: Record<string, { type: string; size: number } | null>) {
    const asked: string[] = [];
    const encode = (type: string) => {
      asked.push(type);
      const out = gives[type];
      return Promise.resolve(out ? new Blob([new Uint8Array(out.size)], { type: out.type }) : null);
    };
    return { asked, encode };
  }

  test("is WebP where the browser encodes it", async () => {
    const { asked, encode } = encoder({ "image/webp": { type: "image/webp", size: 10 } });
    assert.equal((await encodeRedrawn(encode, true, 100))?.type, "image/webp");
    assert.deepEqual(asked, ["image/webp"]);
  });

  test("on Safari, the PNG it hands back when it may have transparency and fits, else JPEG", async () => {
    const safari = { "image/webp": { type: "image/png", size: 50 }, "image/png": { type: "image/png", size: 50 }, "image/jpeg": { type: "image/jpeg", size: 20 } };
    let e = encoder(safari);
    assert.equal((await encodeRedrawn(e.encode, true, 100))?.type, "image/png");
    assert.deepEqual(e.asked, ["image/webp"]);
    e = encoder(safari);
    assert.equal((await encodeRedrawn(e.encode, false, 100))?.type, "image/jpeg");
    assert.deepEqual(e.asked, ["image/webp", "image/jpeg"]);
  });

  test("a PNG over the limit gives way to JPEG, and nothing within it gives null", async () => {
    const e = encoder({ "image/webp": { type: "image/png", size: 500 }, "image/jpeg": { type: "image/jpeg", size: 60 } });
    assert.equal((await encodeRedrawn(e.encode, true, 100))?.type, "image/jpeg");
    assert.deepEqual(e.asked, ["image/webp", "image/jpeg"]);
    assert.equal(await encodeRedrawn(encoder({ "image/webp": { type: "image/png", size: 500 }, "image/jpeg": { type: "image/jpeg", size: 200 } }).encode, true, 100), null);
    assert.equal(await encodeRedrawn(encoder({}).encode, true, 100), null);
  });

  test("with JPEG ruled out, a PNG over the limit gives null, and JPEG is never asked for", async () => {
    const e = encoder({ "image/webp": { type: "image/png", size: 500 }, "image/png": { type: "image/png", size: 500 }, "image/jpeg": { type: "image/jpeg", size: 60 } });
    assert.equal(await encodeRedrawn(e.encode, true, 100, false), null);
    assert.deepEqual(e.asked, ["image/webp"]);
    const fits = encoder({ "image/webp": { type: "image/png", size: 50 } });
    assert.equal((await encodeRedrawn(fits.encode, true, 100, false))?.type, "image/png");
    const webp = encoder({ "image/webp": { type: "image/webp", size: 50 } });
    assert.equal((await encodeRedrawn(webp.encode, true, 100, false))?.type, "image/webp");
  });
});

describe("a pasted map's re-encode", () => {
  test("only a pasted map over 8 MB, and only on a computer", () => {
    assert.equal(PASTED_MAP_REENCODE_BYTES, 8 * 1024 * 1024);
    assert.equal(reencodesPastedMap(PASTED_MAP_REENCODE_BYTES + 1, "computer"), true);
    assert.equal(reencodesPastedMap(PASTED_MAP_REENCODE_BYTES, "computer"), false, "8 MB itself goes up as it is");
    assert.equal(reencodesPastedMap(20 * 1024 * 1024, "phone"), false, "a phone uploads the original");
    assert.equal(reencodesPastedMap(20 * 1024 * 1024, "iPad"), false);
  });

  test("the copy is kept only when it is WebP and smaller", () => {
    const original = { size: 15_000_000, type: "image/png" };
    assert.equal(keepsReencoded(original, { size: 3_000_000, type: "image/webp" }).size, 3_000_000);
    assert.equal(keepsReencoded(original, { size: 9_000_000, type: "image/png" }), original, "Safari's PNG in place of WebP");
    assert.equal(keepsReencoded(original, { size: 16_000_000, type: "image/webp" }), original);
    assert.equal(keepsReencoded(original, null), original);
  });
});

describe("what the picker accepts", () => {
  test("images only, and never SVG", () => {
    checkImageFile(new Blob(["x"], { type: "image/png" }));
    assert.throws(() => checkImageFile(new Blob(["x"], { type: "image/svg+xml" })), PickError);
    assert.throws(() => checkImageFile(new Blob(["x"], { type: "text/plain" })), PickError);
  });

  test("https links only", () => {
    assert.equal(checkImageUrl(" https://example.com/goblin.png "), "https://example.com/goblin.png");
    assert.throws(() => checkImageUrl("http://example.com/a.png"), /https/);
    assert.throws(() => checkImageUrl("goblin.png"), /https/);
    assert.throws(() => checkImageUrl(`https://example.com/${"a".repeat(3000)}`), /too long/);
  });

  test("thumbnails only from the search thumbnail hosts", () => {
    assert.equal(isThumbnailUrl("https://serpapi.com/searches/abc/images/1.jpeg"), true);
    assert.equal(isThumbnailUrl("https://encrypted-tbn0.gstatic.com/images?q=tbn:abc"), true);
    assert.equal(isThumbnailUrl("https://encrypted-tbn9.gstatic.com/images?q=tbn:abc"), false);
    assert.equal(isThumbnailUrl("https://www.gstatic.com/images?q=tbn:abc"), false);
    assert.equal(isThumbnailUrl("https://evil.example/serpapi.com.jpeg"), false);
    assert.equal(isThumbnailUrl("http://serpapi.com/a.jpeg"), false);
    assert.equal(isThumbnailUrl("nonsense"), false);
  });
});

describe("refusals in plain words", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
    globalThis.fetch = async () =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  }

  test("each search quota names itself and points at the other ways", async () => {
    for (const [code, words] of [
      ["quota_member", /your 20 image searches in this room/i],
      ["quota_room", /this room/i],
      ["quota_ip", /this network/i],
      ["quota_global", /server's image searches/i],
    ] as const) {
      answer(429, { error: code });
      const err = await api.imageSearch("ABCD2345", "goblin").catch((e: unknown) => e);
      assert.equal(isQuotaError(err), true, code);
      assert.match(imageErrorMessage(err), words);
      assert.match(imageErrorMessage(err), /upload, paste or use an image link/);
    }
  });

  test("upload refusals", async () => {
    answer(413, { error: "too_large" });
    const err = await api.uploadAsset("ABCD2345", "token", new Blob(["x"], { type: "image/png" })).catch((e: unknown) => e);
    assert.match(imageErrorMessage(err), /up to 10 MB/);
    assert.equal(isQuotaError(err), false);
  });

  test("an unknown code falls back to the status's own words", async () => {
    answer(400, { error: "something_new" });
    const err = await api.importAsset("ABCD2345", { url: "https://example.com/a.png", kind: "token" }).catch((e: unknown) => e);
    assert.equal(imageErrorMessage(err), "That request was not valid.");
  });
});
