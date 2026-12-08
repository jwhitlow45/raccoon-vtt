import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { FromWorker, ToWorker } from "./messages.ts";
import { MAX_MAP_UPLOAD_BYTES } from "./limits.ts";
import { base64, pngHeader, uvttFile } from "./synthetic.ts";
import { summaryLight } from "./summary.ts";

// The worker's module listens on its scope once, when first imported, so every test here asks the one stand-in.
let receive: ((event: { data: ToWorker }) => void) | undefined;
let answer: ((message: FromWorker) => void) | undefined;
let priorSelf: PropertyDescriptor | undefined;

before(async () => {
  priorSelf = Object.getOwnPropertyDescriptor(globalThis, "self");
  Object.defineProperty(globalThis, "self", { configurable: true, value: {
    addEventListener(_type: string, listener: typeof receive) { receive = listener; },
    postMessage(message: FromWorker) { if (message.t !== "progress") answer?.(message); },
  } });
  await import("./worker.ts");
});

after(() => {
  if (priorSelf) Object.defineProperty(globalThis, "self", priorSelf);
  else Reflect.deleteProperty(globalThis, "self");
});

const ask = (message: ToWorker): Promise<FromWorker> => new Promise((resolve) => {
  answer = resolve;
  assert.ok(receive);
  receive({ data: message });
});

test("FU38-B: the worker sends the file's environment so every conversion can propose its light", async () => {
  {
    for (const ambient of ["ffffffff", "ff202020"]) {
      const raw = { ...uvttFile({ lights: [{ at: { x: 5, y: 5 }, range: 4 }] }), environment: { baked_lighting: false, ambient_light: ambient } };
      const read = await ask({ t: "read", file: new File([JSON.stringify(raw)], "lamplit.dd2vtt"), device: "computer", target: "scene", options: { objects: true, portals: "window", feetPerCell: 5 } });
      assert.equal(read.t, "read");
      if (read.t !== "read") return;
      assert.deepEqual(read.info.environment, { baked: false, ambient });
      assert.equal(summaryLight(read)?.lights ?? 0, ambient === "ffffffff" ? 0 : 1);
      const phase = await ask({ t: "read", file: new File([JSON.stringify(raw)], "phase.dd2vtt"), device: "computer", target: "phase", options: { objects: true, portals: "window", feetPerCell: 5 } });
      assert.equal(phase.t, "read");
      if (phase.t === "read") assert.equal(summaryLight(phase)?.lights, undefined, "a phase imports no lights");
    }
  }
});

/** An interlaced PNG's header and an empty IDAT, which is all the worker reads before it plans the image. */
function interlacedPng(width: number, height: number, colourType: 2 | 6): Uint8Array {
  const bytes = new Uint8Array([...pngHeader(width, height), 0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 0]);
  bytes[25] = colourType;
  bytes[28] = 1;
  return bytes;
}

test("a map drawn again where the browser encodes no WebP keeps PNG when it may have transparency and the PNG fits, else JPEG", async () => {
  const asked: string[] = [];
  let pngBytes = 16;
  // Safari: asked for WebP, a canvas hands back a PNG.
  class SafariCanvas {
    getContext() {
      return { drawImage() {}, imageSmoothingEnabled: false, imageSmoothingQuality: "low" };
    }
    convertToBlob({ type }: { type: string }): Promise<Blob> {
      asked.push(type);
      const png = type === "image/webp" || type === "image/png";
      return Promise.resolve(new Blob([new Uint8Array(png ? pngBytes : 16)], { type: png ? "image/png" : type }));
    }
  }
  const globals = globalThis as Record<string, unknown>;
  const prior = { OffscreenCanvas: globals.OffscreenCanvas, createImageBitmap: globals.createImageBitmap };
  globals.OffscreenCanvas = SafariCanvas;
  globals.createImageBitmap = () => Promise.resolve({ close() {} });
  try {
    // Each is interlaced and over its limit, so it is drawn again: RGBA at 60 MP over 55, RGB at 81 MP over 80.
    // The RGBA map's PNG is the one Safari handed back for WebP, so no second encode. Over the upload limit, it gives way to JPEG.
    for (const [colourType, side, png, expected, encodes] of [
      [6, { x: 80, y: 75 }, 16, "image/png", ["image/webp"]],
      [2, { x: 90, y: 90 }, 16, "image/jpeg", ["image/webp", "image/jpeg"]],
      [6, { x: 80, y: 75 }, MAX_MAP_UPLOAD_BYTES + 1, "image/jpeg", ["image/webp", "image/jpeg"]],
    ] as const) {
      asked.length = 0;
      pngBytes = png;
      const raw = uvttFile({ size: side, ppg: 100, image: base64(interlacedPng(side.x * 100, side.y * 100, colourType)) });
      const read = await ask({ t: "read", file: new File([JSON.stringify(raw)], "map.dd2vtt"), device: "computer", target: "scene", options: { objects: true, portals: "window", feetPerCell: 5 } });
      assert.equal(read.t, "read", JSON.stringify(read));
      if (read.t === "read") assert.equal(read.info.resize, true);
      const image = await ask({ t: "image" });
      assert.equal(image.t, "image", JSON.stringify(image));
      if (image.t === "image") assert.equal(image.image.blob.type, expected);
      assert.deepEqual(asked, encodes);
    }
  } finally {
    globals.OffscreenCanvas = prior.OffscreenCanvas;
    globals.createImageBitmap = prior.createImageBitmap;
  }
});
