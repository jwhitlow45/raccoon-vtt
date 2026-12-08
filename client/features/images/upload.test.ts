import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { HANDOUT_MAX_BYTES, HANDOUT_MAX_SIDE } from "../handouts/downscale.ts";
import { TOKEN_UPLOAD_MAX_BYTES, TOKEN_UPLOAD_MAX_PX } from "./sizing.ts";
import { PickError, prepareImageUpload } from "./upload.ts";

/** A token or handout picked as an AVIF, which the server does not read, is always drawn again on the device. */

const globals = globalThis as Record<string, unknown>;
const prior = { createImageBitmap: globals.createImageBitmap, document: globals.document };
afterEach(() => {
  globals.createImageBitmap = prior.createImageBitmap;
  globals.document = prior.document;
});

const avif = () =>
  new Blob([new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode("ftypavif"), 0, 0, 0, 0, ...new TextEncoder().encode("mif1miaf"), 0, 0, 0, 8, ...new TextEncoder().encode("mdat")])], { type: "image/avif" });

/** A browser that decodes the image at this size, and whose canvas hands back `webpAs` when asked for WebP: Safari gives PNG. */
function browser(width: number, height: number, webpAs = "image/webp") {
  const drawn: Array<{ width: number; height: number; type: string }> = [];
  globals.createImageBitmap = () => Promise.resolve({ width, height, close() {} });
  globals.document = {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {}, imageSmoothingEnabled: false, imageSmoothingQuality: "low" }),
        toBlob(done: (blob: Blob | null) => void, type: string) {
          drawn.push({ width: canvas.width, height: canvas.height, type });
          done(new Blob([new Uint8Array(64)], { type: type === "image/webp" ? webpAs : type }));
        },
      };
      return canvas;
    },
  };
  return drawn;
}

describe("an AVIF token or handout", () => {
  test("is drawn again at its own size when it is already small, and goes up as WebP", async () => {
    const drawn = browser(300, 200);
    const out = await prepareImageUpload(avif(), TOKEN_UPLOAD_MAX_PX, TOKEN_UPLOAD_MAX_BYTES);
    assert.equal(out.type, "image/webp");
    assert.deepEqual(drawn, [{ width: 300, height: 200, type: "image/webp" }]);
  });

  test("is drawn down to the handout's size when it is large", async () => {
    const drawn = browser(6000, 4000);
    const out = await prepareImageUpload(avif(), HANDOUT_MAX_SIDE, HANDOUT_MAX_BYTES);
    assert.equal(out.type, "image/webp");
    assert.deepEqual(drawn, [{ width: 2048, height: 1365, type: "image/webp" }]);
  });

  test("on Safari goes up as the PNG it hands back, which keeps any transparency", async () => {
    browser(300, 200, "image/png");
    assert.equal((await prepareImageUpload(avif(), TOKEN_UPLOAD_MAX_PX, TOKEN_UPLOAD_MAX_BYTES)).type, "image/png");
  });

  test("one the browser decodes but has no canvas to draw on is refused the same way, never sent as it is", async () => {
    browser(300, 200);
    const document = globals.document as { createElement: () => Record<string, unknown> };
    const canvas = document.createElement;
    globals.document = { createElement: () => ({ ...canvas(), getContext: () => null }) };
    await assert.rejects(prepareImageUpload(avif(), TOKEN_UPLOAD_MAX_PX, TOKEN_UPLOAD_MAX_BYTES), (err: unknown) => {
      return err instanceof PickError && err.message === "This browser could not convert that AVIF for upload. Save it as a JPEG, PNG or WebP and try again.";
    });
  });

  test("one the browser cannot decode is refused with words that say what to do, never sent as it is", async () => {
    globals.createImageBitmap = () => Promise.reject(new Error("cannot decode"));
    await assert.rejects(prepareImageUpload(avif(), TOKEN_UPLOAD_MAX_PX, TOKEN_UPLOAD_MAX_BYTES), (err: unknown) => {
      return err instanceof PickError && err.message === "This browser could not convert that AVIF for upload. Save it as a JPEG, PNG or WebP and try again.";
    });
  });
});
