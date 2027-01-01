import assert from "node:assert/strict";
import { watch } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { after, before, describe, mock, test } from "node:test";
import sharp, { type Sharp } from "sharp";
import { AssetError } from "./errors.ts";
import { KINDS } from "./kinds.ts";
import { ProcessingQueue, configureSharp, decodesAtAll, modelSheetFits, processImage, sniffImage, uprightSize } from "./process.ts";
import { SVG, checkerboardPng, hugeHeaderPng, solid, tempDir, withPngChunk, writeImage } from "./images.testutil.ts";

let dir: string;

/** Runs `run` with the process's temporary directory at `scratch`: os.tmpdir() reads TMPDIR on Linux and macOS, and TMP and TEMP on Windows. */
async function inTempDir<T>(scratch: string, run: () => Promise<T>): Promise<T> {
  const names = ["TMPDIR", "TMP", "TEMP"] as const;
  const prior = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = scratch;
  try {
    return await run();
  } finally {
    names.forEach((name, i) => {
      if (prior[i] === undefined) delete process.env[name];
      else process.env[name] = prior[i];
    });
  }
}
let cleanup: () => Promise<void>;

before(async () => {
  ({ dir, cleanup } = await tempDir());
  await configureSharp();
});
after(() => cleanup());

function rejectsWith(status: number, code: string) {
  return (err: unknown) => err instanceof AssetError && err.status === status && err.code === code;
}

function dims(variants: Array<{ name: string; width: number; height: number }>) {
  return Object.fromEntries(variants.map((v) => [v.name, [v.width, v.height]]));
}

describe("processImage variants", () => {
  test("a large map gets full, mobile and thumb within 8192, 4096 and 512", async () => {
    const src = await writeImage(dir, "map.jpg", await solid(9000, 4500).jpeg().toBuffer());
    const variants = await processImage(src, "map", dir);
    assert.deepEqual(dims(variants), { full: [8192, 4096], mobile: [4096, 2048], thumb: [512, 256] });
    for (const v of variants) {
      const head = await readFile(v.path);
      assert.equal(head.subarray(0, 4).toString("latin1"), "RIFF");
      assert.equal(head.subarray(8, 12).toString("latin1"), "WEBP");
      assert.equal(v.bytes, head.length);
    }
  });

  test("a transparent map's full variant holds at most 6144 by 6144 pixels' worth at effort 3, whatever its shape, and the answer keeps the table's order", async () => {
    const rule = KINDS.map.variants[0]!.transparent!;
    assert.deepEqual(rule, { maxPixels: 6144 * 6144, effort: 3 });
    const seeThrough = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 60, g: 90, b: 70, alpha: 0.5 } } }).png().toBuffer();
    const cases: Array<[number, number, Record<string, [number, number]>]> = [
      [6200, 6200, { full: [6144, 6144], mobile: [4096, 4096], thumb: [512, 512] }],
      // As many pixels as 6144 square, at the 8192 px longest side.
      [9600, 5400, { full: [8192, 4608], mobile: [4096, 2304], thumb: [512, 288] }],
      // A long map keeps its length: its pixels are far under the rule.
      [12000, 1000, { full: [8192, 683], mobile: [4096, 341], thumb: [512, 43] }],
    ];
    for (const [width, height, expected] of cases) {
      const src = await writeImage(dir, `see-through-${width}x${height}.png`, await seeThrough(width, height));
      const variants = await processImage(src, "map", dir);
      assert.deepEqual(variants.map((v) => v.name), ["full", "mobile", "thumb"]);
      assert.deepEqual(dims(variants), expected, `${width} x ${height}`);
      assert.ok(variants[0]!.width * variants[0]!.height <= rule.maxPixels);
      const full = await onePass(src, Math.max(...expected.full!), rule.effort);
      assert.ok((await readFile(variants[0]!.path)).equals(full.data), `${width} x ${height}: the WebP one pass makes at effort ${rule.effort}`);
      for (const v of variants.slice(1)) assert.ok((await readFile(v.path)).equals((await onePass(src, Math.max(v.width, v.height))).data), `${width} x ${height} ${v.name}: the default effort`);
    }
  });

  test("an opaque map keeps 8192 at the default effort, and so does one whose alpha channel is opaque throughout", async () => {
    const opaque = { r: 60, g: 90, b: 70 };
    const images = {
      rgb: sharp({ create: { width: 6200, height: 6200, channels: 3, background: opaque } }).png(),
      "alpha, opaque throughout": sharp({ create: { width: 6200, height: 6200, channels: 4, background: { ...opaque, alpha: 1 } } }).png(),
    };
    for (const [label, image] of Object.entries(images)) {
      const src = await writeImage(dir, `opaque-${label.length}.png`, await image.toBuffer());
      const variants = await processImage(src, "map", dir);
      assert.deepEqual(dims(variants), { full: [6200, 6200], mobile: [4096, 4096], thumb: [512, 512] }, label);
      assert.ok((await readFile(variants[0]!.path)).equals((await onePass(src, 8192)).data), `${label}: the WebP one pass makes at the default effort`);
    }
  });

  test("alpha just short of opaque that the smaller variants average away leaves the full variant opaque at 8192, and alpha they keep makes it transparent", async () => {
    // Every tenth pixel of one row at 254: the mobile and thumb downscales round it back to opaque, and 8192 of 10,000 would keep it.
    const sparse = (width: number, height: number, at: (x: number, y: number) => boolean) => {
      const px = Buffer.alloc(width * height * 4, 255);
      for (let i = 0; i < width * height; i++) {
        px[i * 4] = (i * 7) & 255;
        px[i * 4 + 1] = 90;
        px[i * 4 + 2] = 128;
        if (at(i % width, Math.floor(i / width))) px[i * 4 + 3] = 254;
      }
      return sharp(px, { raw: { width, height, channels: 4 } }).png().toBuffer();
    };
    const hasAlpha = async (path: string) => (await sharp(path).metadata()).hasAlpha;
    const averaged = await writeImage(dir, "sparse-254.png", await sparse(10_000, 20, (x, y) => y === 10 && x % 10 === 0));
    const flat = await processImage(averaged, "map", dir);
    assert.deepEqual(dims(flat), { full: [8192, 16], mobile: [4096, 8], thumb: [512, 1] });
    assert.deepEqual(await Promise.all(flat.map((v) => hasAlpha(v.path))), [false, false, false]);
    // The reviewer's case: a tenth of a 2,048 px map's pixels at 254. Its mobile copy is not shrunk and keeps them, so it is transparent.
    let seed = 42;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const kept = await writeImage(dir, "sparse-254-kept.png", await sparse(2048, 2048, () => random() < 0.1));
    const cut = await processImage(kept, "map", dir);
    assert.deepEqual(await Promise.all(cut.map((v) => hasAlpha(v.path))), [true, true, false]);
    assert.ok((await readFile(cut[0]!.path)).equals((await onePass(kept, 8192, 3)).data), "transparent: the WebP one pass makes at effort 3");
  });

  test("an image's pixels read at all at the smallest size, and a damaged or headless file's do not", async () => {
    const good = await solid(3000, 2000).webp().toBuffer();
    assert.equal(await decodesAtAll(await writeImage(dir, "reads.webp", good)), true);
    const png = await solid(600, 400).png().toBuffer();
    assert.equal(await decodesAtAll(await writeImage(dir, "cut.png", png.subarray(0, Math.floor(png.length / 2)))), false, "cut off halfway");
    const damaged = Buffer.from(png);
    for (let i = Math.floor(png.length * 0.4); i < Math.floor(png.length * 0.6); i++) damaged[i]! ^= 0x5a;
    assert.equal(await decodesAtAll(await writeImage(dir, "damaged.png", damaged)), false, "its pixel data damaged, its chunks in place");
    assert.equal(await decodesAtAll(await writeImage(dir, "cut.webp", good.subarray(0, Math.floor(good.length * 0.6)))), false);
    assert.equal(await decodesAtAll(await writeImage(dir, "not.png", Buffer.from("not an image at all"))), false);
  });

  test("a token gets full within 512 and thumb within 128", async () => {
    const src = await writeImage(dir, "token.png", await solid(1000, 500).png().toBuffer());
    assert.deepEqual(dims(await processImage(src, "token", dir)), { full: [512, 256], thumb: [128, 64] });
  });

  test("a handout gets full within 2048 and thumb within 512, never enlarged", async () => {
    const big = await writeImage(dir, "handout.webp", await solid(3000, 1500).webp().toBuffer());
    assert.deepEqual(dims(await processImage(big, "handout", dir)), { full: [2048, 1024], thumb: [512, 256] });
    const small = await writeImage(dir, "small.png", await solid(300, 200).png().toBuffer());
    assert.deepEqual(dims(await processImage(small, "handout", dir)), { full: [300, 200], thumb: [300, 200] });
  });

  test("a scene thumbnail gets only full, within 320", async () => {
    const src = await writeImage(dir, "scene.webp", await solid(640, 400).webp().toBuffer());
    assert.deepEqual(dims(await processImage(src, "thumb", dir)), { full: [320, 200] });
  });

  test("GIF is accepted", async () => {
    const gif = await writeImage(dir, "a.gif", await solid(64, 32).gif().toBuffer());
    assert.equal(await sniffImage(gif), "gif");
    assert.deepEqual(dims(await processImage(gif, "token", dir)), { full: [64, 32], thumb: [64, 32] });
  });

  test("EXIF orientation is applied before resizing", async () => {
    // Stored 40 x 20 with orientation 6 (rotate 90 degrees clockwise), so it displays 20 x 40.
    const src = await writeImage(dir, "phone.jpg", await solid(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    assert.deepEqual(dims(await processImage(src, "token", dir)), { full: [20, 40], thumb: [20, 40] });
  });

  test("metadata such as EXIF is not carried into the output", async () => {
    const src = await writeImage(
      dir,
      "exif.jpg",
      await solid(40, 20).jpeg().withExif({ IFD0: { Copyright: "SECRET-EXIF-MARKER" } }).toBuffer(),
    );
    assert.ok((await readFile(src)).includes("SECRET-EXIF-MARKER"));
    for (const v of await processImage(src, "token", dir)) {
      assert.ok(!(await readFile(v.path)).includes("SECRET-EXIF-MARKER"));
    }
  });
});

/** Raw RGBA pixels with no symmetry, alpha included, so any wrong turn or mirror shows. */
function lopsided(width: number, height: number): Buffer {
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      raw[i] = (x * 255) / width;
      raw[i + 1] = (y * 255) / height;
      raw[i + 2] = ((x >> 4) + 3 * (y >> 4)) % 5 === 0 ? 220 : 30;
      raw[i + 3] = x < width / 8 ? 0 : 255 - ((y * 128) / height + (x % 7) * 9);
    }
  }
  return raw;
}

/**
 * Stores upright pixels as an image whose EXIF orientation draws them
 * upright again, by the EXIF rules written out here rather than by sharp:
 * the drawn pixel (x, y) is the stored pixel `source` answers.
 */
function storedFor(upright: Buffer, width: number, height: number, orientation: number): { raw: Buffer; width: number; height: number } {
  const [sw, sh] = orientation >= 5 ? [height, width] : [width, height];
  const source = (x: number, y: number): [number, number] => {
    switch (orientation) {
      case 2:
        return [sw - 1 - x, y];
      case 3:
        return [sw - 1 - x, sh - 1 - y];
      case 4:
        return [x, sh - 1 - y];
      case 5:
        return [y, x];
      case 6:
        return [y, sh - 1 - x];
      case 7:
        return [sw - 1 - y, sh - 1 - x];
      case 8:
        return [sw - 1 - y, x];
      default:
        return [x, y];
    }
  };
  const raw = Buffer.alloc(upright.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [sx, sy] = source(x, y);
      upright.copy(raw, (sy * sw + sx) * 4, (y * width + x) * 4, (y * width + x) * 4 + 4);
    }
  }
  return { raw, width: sw, height: sh };
}

const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const IMAGE_KINDS = ["map", "token", "handout", "thumb"] as const;

/** What one pass of autoOrient, resize and encode makes of `src` in a box `side` square, at the default effort or the one given. */
function onePass(src: string, side: number, effort?: number) {
  return sharp(src, { limitInputPixels: 100_000_000, failOn: "warning" })
    .autoOrient()
    .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82, ...(effort === undefined ? {} : { effort }) })
    .toBuffer({ resolveWithObject: true });
}

describe("an image its EXIF turns", () => {
  test("is drawn as the same picture stored upright, for each orientation, as PNG and as WebP, in every kind", async () => {
    // 120 x 80 fits every variant of these kinds, so nothing is resized and the pixels must match exactly.
    const [width, height] = [120, 80];
    const upright = lopsided(width, height);
    // `exact` keeps the colour under clear pixels, which the encoder would otherwise change by where they lie.
    const encoders = { png: (img: Sharp) => img.png(), webp: (img: Sharp) => img.webp({ lossless: true, exact: true }) };
    for (const [format, encode] of Object.entries(encoders)) {
      const reference = await writeImage(dir, `upright.${format}`, await encode(sharp(upright, { raw: { width, height, channels: 4 } })).toBuffer());
      for (const kind of IMAGE_KINDS) {
        const expected = await processImage(reference, kind, dir);
        for (const orientation of ORIENTATIONS) {
          const stored = storedFor(upright, width, height, orientation);
          const image = encode(sharp(stored.raw, { raw: { width: stored.width, height: stored.height, channels: 4 } }).withMetadata({ orientation }));
          const src = await writeImage(dir, `turned-${orientation}.${format}`, await image.toBuffer());
          const variants = await processImage(src, kind, dir);
          const label = `${format} ${kind} orientation ${orientation}`;
          assert.deepEqual(dims(variants), dims(expected), label);
          for (const [i, v] of variants.entries()) {
            const pixels = await sharp(v.path).raw().toBuffer();
            assert.ok(pixels.equals(await sharp(expected[i]!.path).raw().toBuffer()), `${label} ${v.name}: the same pixels`);
          }
        }
      }
    }
  });

  test("resized or not, each variant of a map is the WebP one pass makes, byte for byte, for each orientation and format", async () => {
    // A map's full and mobile variants keep 600 x 340, and its thumbnail is resized. Every format but JPEG keeps the clear strip, so its full variant takes the transparent rule's effort.
    const [width, height] = [600, 340];
    const sides = Object.fromEntries(KINDS.map.variants.map((v) => [v.name, v.maxSide]));
    const transparentEffort = KINDS.map.variants[0]!.transparent!.effort;
    const pixels = () => sharp(lopsided(width, height), { raw: { width, height, channels: 4 } });
    const formats = {
      "8-bit png": (img: Sharp) => img.png(),
      "16-bit png": (img: Sharp) => img.toColourspace("rgb16").png(),
      "interlaced png": (img: Sharp) => img.png({ progressive: true }),
      "lossy webp": (img: Sharp) => img.webp({ quality: 90 }),
      jpeg: (img: Sharp) => img.jpeg({ quality: 90 }),
      "progressive jpeg": (img: Sharp) => img.jpeg({ quality: 90, progressive: true }),
      gif: (img: Sharp) => img.gif(),
    };
    for (const [format, encode] of Object.entries(formats)) {
      for (const orientation of ORIENTATIONS) {
        const src = await writeImage(dir, `resized-${orientation}`, await encode(pixels().withMetadata({ orientation })).toBuffer());
        for (const v of await processImage(src, "map", dir)) {
          const expected = await onePass(src, sides[v.name]!, v.name === "full" && !format.endsWith("jpeg") ? transparentEffort : undefined);
          const label = `${format} ${v.name} orientation ${orientation}`;
          assert.deepEqual([v.width, v.height], [expected.info.width, expected.info.height], label);
          assert.ok((await readFile(v.path)).equals(expected.data), `${label}: the same WebP`);
        }
      }
    }
  });

  test("a turned square image that fills its box is read back whole", async () => {
    // The upright file is held to the variant's own box, so a token's 512 x 512 full is exactly at that bound.
    const square = sharp(lopsided(600, 600), { raw: { width: 600, height: 600, channels: 4 } }).withMetadata({ orientation: 6 });
    const src = await writeImage(dir, "square-turned.png", await square.png().toBuffer());
    const variants = await processImage(src, "token", dir);
    assert.deepEqual(dims(variants), { full: [512, 512], thumb: [128, 128] });
    for (const v of variants) assert.ok((await readFile(v.path)).equals((await onePass(src, v.width)).data), v.name);
  });

  test("a model's sheet turned upright by its EXIF is the WebP one pass makes", async () => {
    for (const orientation of [5, 6, 7, 8]) {
      const { data, info } = await modelSheet(1024).raw().toBuffer({ resolveWithObject: true });
      const stored = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).rotate(90);
      const src = await writeImage(dir, `sheet-turned-${orientation}.png`, await stored.withMetadata({ orientation }).png().toBuffer());
      const variants = await processImage(src, "model", dir);
      assert.deepEqual(dims(variants), { full: [1024, 512], mobile: [1024, 512], thumb: [512, 256] }, `orientation ${orientation}`);
      for (const v of variants) {
        assert.ok((await readFile(v.path)).equals((await onePass(src, v.width)).data), `orientation ${orientation} ${v.name}`);
      }
    }
  });

  test("a turn, or a decoder that holds the whole image, makes it upright in a file of its own, removed after, and an image read in strips takes one pass", { timeout: 60_000 }, async (t) => {
    // What the job's temporary directory held while a map was made: the decode's copy, and for a turned image or one its decoder holds whole an upright file for each variant.
    const seen = async (orientation?: number, encode: (img: Sharp) => Sharp = (img) => img.png()) => {
      const scratch = await mkdtemp(join(dir, `watch-${orientation ?? "none"}-`));
      const names = new Set<string>();
      const marks = new Map<string, () => void>();
      // Some platforms also report the watched directory itself.
      const watcher = watch(scratch, { signal: t.signal }, (_event, name) => {
        if (!name) return;
        const heard = marks.get(name);
        if (heard) heard();
        else if (!scratch.endsWith(name)) names.add(name.replace(/-[0-9a-f-]{36}/, ""));
      });
      // Writes a mark until the watcher reports it. A watcher can start late on a busy machine and never reports what came before, so one write could go unseen.
      const caughtUp = async (mark: string) => {
        let heard = false;
        marks.set(mark, () => (heard = true));
        while (!heard) {
          await writeFile(join(scratch, mark), "");
          await delay(10, undefined, { signal: t.signal });
        }
        await rm(join(scratch, mark));
      };
      try {
        await caughtUp("watcher-started");
        await inTempDir(scratch, async () => {
          const pixels = sharp(lopsided(700, 400), { raw: { width: 700, height: 400, channels: 4 } });
          const image = orientation === undefined ? pixels : pixels.withMetadata({ orientation });
          await processImage(await writeImage(dir, `watched-${orientation ?? "none"}`, await encode(image).toBuffer()), "map", dir);
        });
        // Events can arrive long after the change, but in order: once this mark is reported, so is everything before it.
        await caughtUp("watcher-caught-up");
      } finally {
        watcher.close();
      }
      assert.deepEqual(await readdir(scratch), [], `orientation ${orientation}: nothing left`);
      return [...names].sort();
    };
    for (const orientation of [undefined, 1, 2]) assert.deepEqual(await seen(orientation), ["source"], `orientation ${orientation ?? "none"}`);
    for (const orientation of [3, 4, 5, 6, 7, 8]) assert.deepEqual(await seen(orientation), ["source", "upright.png"], `orientation ${orientation}`);
    assert.deepEqual(await seen(undefined, (img) => img.jpeg()), ["source"], "baseline jpeg");
    const whole = {
      webp: (img: Sharp) => img.webp(),
      gif: (img: Sharp) => img.gif(),
      "progressive jpeg": (img: Sharp) => img.jpeg({ progressive: true }),
      "interlaced png": (img: Sharp) => img.png({ progressive: true }),
    };
    for (const [format, encode] of Object.entries(whole)) assert.deepEqual(await seen(undefined, encode), ["source", "upright.png"], format);
  });
});

/** A sheet of 8 square frames on a clear ground, each with an opaque figure in its middle, made from `create` alone. */
function modelSheet(width: number) {
  const frame = width / 4;
  const figures = Array.from({ length: 8 }, (_, i) => ({
    input: { create: { width: frame / 2, height: (frame * 3) / 4, channels: 4 as const, background: { r: 20 * i, g: 120, b: 200, alpha: 1 } } },
    left: (i % 4) * frame + frame / 4,
    top: Math.floor(i / 4) * frame + frame / 8,
  }));
  return sharp({ create: { width, height: width / 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(figures);
}

/** A clear image of any size, for the shapes a sheet may not have. */
const clear = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });

describe("a 3D model's sheet (docs/design/design-v1-token-models.md 4.3)", () => {
  test("a 2048 wide sheet keeps its size, with mobile and thumbnail copies of 1024 and 512, each WebP at quality 82 with its alpha", async () => {
    const src = await writeImage(dir, "sheet.png", await modelSheet(2048).png().toBuffer());
    const variants = await processImage(src, "model", dir);
    assert.deepEqual(dims(variants), { full: [2048, 1024], mobile: [1024, 512], thumb: [512, 256] });
    for (const v of variants) {
      const bytes = await readFile(v.path);
      const expected = await sharp(src, { limitInputPixels: 100_000_000, failOn: "warning" })
        .autoOrient()
        .resize({ width: v.width, height: v.width, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      assert.ok(bytes.equals(expected), `${v.name}: the pipeline's quality 82 WebP`);
      assert.equal((await sharp(v.path).metadata()).hasAlpha, true, v.name);
      const { data, info } = await sharp(v.path).raw().toBuffer({ resolveWithObject: true });
      const alphaAt = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3];
      const frame = info.width / 4;
      assert.equal(alphaAt(1, 1), 0, `${v.name}: the clear ground stays clear`);
      assert.equal(alphaAt(Math.floor(frame / 2), Math.floor(frame / 2)), 255, `${v.name}: the figure stays opaque`);
      assert.equal(alphaAt(Math.floor(frame * 3.5), Math.floor(frame * 1.5)), 255, `${v.name}: the last frame's figure`);
    }
  });

  test("1024 and 512 wide sheets are taken as they are, never enlarged", async () => {
    const mid = await writeImage(dir, "sheet-1024.png", await modelSheet(1024).png().toBuffer());
    assert.deepEqual(dims(await processImage(mid, "model", dir)), { full: [1024, 512], mobile: [1024, 512], thumb: [512, 256] });
    const small = await writeImage(dir, "sheet-512.webp", await modelSheet(512).webp().toBuffer());
    assert.deepEqual(dims(await processImage(small, "model", dir)), { full: [512, 256], mobile: [512, 256], thumb: [512, 256] });
  });

  test("any other shape is 422 bad_model_sheet, before a variant is made", async () => {
    for (const [width, height] of [
      [2000, 1000],
      [1536, 512],
      [2048, 1025],
      [2048, 2048],
      [1024, 2048],
      [4096, 2048],
      [256, 128],
      [768, 384],
    ] as const) {
      const src = await writeImage(dir, `bad-${width}x${height}.png`, await clear(width, height).png().toBuffer());
      await assert.rejects(processImage(src, "model", dir), rejectsWith(422, "bad_model_sheet"), `${width} x ${height}`);
    }
  });

  test("the shape is read as drawn: a sheet an EXIF tag turns on its side is refused, and one it turns upright is taken", async () => {
    // Stored 2048 x 1024 with orientation 6 (turned 90 degrees clockwise), so it draws 1024 x 2048.
    const sideways = await writeImage(dir, "sideways.jpg", await solid(2048, 1024).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    await assert.rejects(processImage(sideways, "model", dir), rejectsWith(422, "bad_model_sheet"));
    const upright = await writeImage(dir, "upright.jpg", await solid(1024, 2048).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    assert.deepEqual(dims(await processImage(upright, "model", dir)), { full: [2048, 1024], mobile: [1024, 512], thumb: [512, 256] });
  });

  test("an image that cannot be read is bad_image as before, and other kinds take any shape", async () => {
    const png = await modelSheet(512).png().toBuffer();
    const garbage = await writeImage(dir, "sheet-garbage.png", Buffer.concat([png.subarray(0, 40), Buffer.alloc(500, 7)]));
    await assert.rejects(processImage(garbage, "model", dir), rejectsWith(422, "bad_image"));
    const odd = await writeImage(dir, "odd-token.png", await clear(2000, 1000).png().toBuffer());
    assert.deepEqual(dims(await processImage(odd, "token", dir)), { full: [512, 256], thumb: [128, 64] });
  });

  test("modelSheetFits takes exactly 2:1 at 512, 1024 and 2048 wide", () => {
    assert.deepEqual([512, 1024, 2048].map((w) => modelSheetFits(w, w / 2)), [true, true, true]);
    for (const [w, h] of [
      [2048, 1023],
      [2047, 1024],
      [1024, 1024],
      [256, 128],
      [4096, 2048],
      [0, 0],
      [Number.NaN, Number.NaN],
    ]) {
      assert.equal(modelSheetFits(w!, h!), false, `${w} x ${h}`);
    }
  });
});

describe("refusals", () => {
  test("SVG is refused by the magic-byte check and by sharp itself", async () => {
    const src = await writeImage(dir, "x.svg", SVG);
    await assert.rejects(sniffImage(src), rejectsWith(415, "unsupported_type"));
    await assert.rejects(processImage(src, "token", dir), rejectsWith(422, "bad_image"));
  });

  test("an AVIF is refused by the magic-byte check with words of its own, and libheif's loader stays blocked", async () => {
    const src = await writeImage(dir, "x.avif", await solid(64, 32).avif({ effort: 0 }).toBuffer());
    await assert.rejects(sniffImage(src), rejectsWith(415, "unsupported_avif"));
    await assert.rejects(sharp(src).metadata(), /unsupported image format|blocked/i);
    await assert.rejects(processImage(src, "token", dir), rejectsWith(422, "bad_image"));
  });

  test("a HEIF that names AVIF only among its compatible brands is refused as an AVIF, and a HEIC is not", async () => {
    /** An ftyp box with this major brand and these compatible ones, then an empty mdat. */
    const ftyp = (major: string, ...compatible: string[]) => {
      const brands = Buffer.from([major, "\0\0\0\0", ...compatible].join(""), "latin1");
      return Buffer.concat([Buffer.from([0, 0, 0, 8 + brands.length]), Buffer.from("ftyp"), brands, Buffer.from([0, 0, 0, 8]), Buffer.from("mdat")]);
    };
    const avif = await writeImage(dir, "compatible.avif", ftyp("mif1", "mif1", "avif", "miaf"));
    await assert.rejects(sniffImage(avif), rejectsWith(415, "unsupported_avif"));
    const heic = await writeImage(dir, "photo.heic", ftyp("heic", "mif1", "heic"));
    await assert.rejects(sniffImage(heic), rejectsWith(415, "unsupported_type"));
  });

  test("a format outside the four, such as TIFF, is refused by both layers", async () => {
    const src = await writeImage(dir, "x.tiff", await solid(32, 32).tiff().toBuffer());
    await assert.rejects(sniffImage(src), rejectsWith(415, "unsupported_type"));
    await assert.rejects(processImage(src, "token", dir), rejectsWith(422, "bad_image"));
  });

  test("a truncated JPEG is refused instead of half-decoded", async () => {
    const jpg = await solid(256, 256).jpeg().toBuffer();
    const src = await writeImage(dir, "cut.jpg", jpg.subarray(0, jpg.length >> 1));
    assert.equal(await sniffImage(src), "jpg");
    await assert.rejects(processImage(src, "token", dir), rejectsWith(422, "bad_image"));
  });

  test("a PNG header followed by garbage is refused", async () => {
    const png = await solid(256, 256).png().toBuffer();
    const src = await writeImage(dir, "garbage.png", Buffer.concat([png.subarray(0, 40), Buffer.alloc(500, 7)]));
    assert.equal(await sniffImage(src), "png");
    await assert.rejects(processImage(src, "token", dir), rejectsWith(422, "bad_image"));
  });

  test("an image over 100 million pixels is refused before decoding, with its format's limit", async () => {
    const src = await writeImage(dir, "bomb.png", hugeHeaderPng(20_000, 20_000));
    await assert.rejects(processImage(src, "map", dir), (err: unknown) => {
      return rejectsWith(422, "image_size")(err) && (err as AssetError).extra?.maxPixels === 100_000_000 && (err as AssetError).extra?.format === "png";
    });
  });

  test("only file input is decoded: buffer loaders stay blocked", async () => {
    const png = await solid(8, 8).png().toBuffer();
    await assert.rejects(sharp(png).metadata(), /unsupported image format/);
  });

  test("an HTML page is not an image", async () => {
    const src = await writeImage(dir, "page.png", Buffer.from("<!doctype html><script>alert(1)</script>"));
    await assert.rejects(sniffImage(src), rejectsWith(415, "unsupported_type"));
  });
});

describe("the decode's copy", () => {
  test("every libvips read goes through it, so a PNG whose chunks do not hold together is refused before libvips reads it", async () => {
    // libvips itself reads this one: it stops at the last row and never looks for the end chunk.
    const png = await solid(64, 32).png().toBuffer();
    const src = await writeImage(dir, "no-end.png", png.subarray(0, png.length - 12));
    for (const kind of ["token", "map", "model"] as const) await assert.rejects(processImage(src, kind, dir), rejectsWith(422, "bad_image"), kind);
    await assert.rejects(uprightSize(src), rejectsWith(422, "bad_image"));
  });

  test("is made in the temporary directory, which in the decoder's child is its job's own, and leaves nothing there", async () => {
    const scratch = await mkdtemp(join(dir, "scratch-"));
    await inTempDir(scratch, async () => {
      const src = await writeImage(dir, "copied.png", await solid(64, 32).png().toBuffer());
      await processImage(src, "token", dir);
      assert.deepEqual(await uprightSize(src), { width: 64, height: 32 });
      const bad = await writeImage(dir, "copied-bad.png", Buffer.from(await solid(8, 8).png().toBuffer()).subarray(0, 40));
      await assert.rejects(processImage(bad, "token", dir), rejectsWith(422, "bad_image"));
    });
    assert.deepEqual(await readdir(scratch), []);
  });
});

describe("the decode's copy, removed", () => {
  test("a copy that cannot be removed at once leaves a finished decode standing", async () => {
    // As Windows can hold a file a moment after it is closed. The job's own directory goes after it.
    const fsPromises = createRequire(import.meta.url)("node:fs/promises") as typeof import("node:fs/promises");
    const busy = mock.method(fsPromises, "rm", async () => {
      throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
    });
    syncBuiltinESMExports();
    // The mocked removal leaves each copy behind, so they go in the test's own directory, not the machine's.
    try {
      await inTempDir(await mkdtemp(join(dir, "scratch-")), async () => {
        const src = await writeImage(dir, "busy.png", await solid(64, 32).png().toBuffer());
        assert.equal((await processImage(src, "token", dir)).length, 2);
        assert.deepEqual(await uprightSize(src), { width: 64, height: 32 });
        assert.ok(busy.mock.callCount() >= 2, "the removal was tried");
      });
    } finally {
      busy.mock.restore();
      syncBuiltinESMExports();
    }
  });
});

describe("polyglots", () => {
  test("markup hidden in a PNG text chunk and after IEND does not survive re-encoding", async () => {
    const payload = Buffer.from("<html><script>alert(document.cookie)</script></html>");
    const png = await solid(64, 32).png().toBuffer();
    const poly = Buffer.concat([withPngChunk(png, "tEXt", Buffer.concat([Buffer.from("Comment\0"), payload])), payload]);
    const src = await writeImage(dir, "poly.png", poly);
    assert.equal(await sniffImage(src), "png");
    const variants = await processImage(src, "token", dir);
    for (const v of variants) {
      const out = await readFile(v.path);
      assert.ok(!out.includes("<script>"));
      assert.equal(out.subarray(8, 12).toString("latin1"), "WEBP");
    }
  });

  test("variants can be much larger than the upload", async () => {
    const png = await checkerboardPng(1024);
    const src = await writeImage(dir, "checker.png", png);
    const variants = await processImage(src, "map", dir);
    const total = variants.reduce((sum, v) => sum + v.bytes, 0);
    assert.ok(total > png.length * 10, `variants ${total} vs upload ${png.length}`);
  });
});

describe("ProcessingQueue", () => {
  test("runs one job at a time in order", async () => {
    const queue = new ProcessingQueue(8);
    let running = 0;
    let peak = 0;
    const order: number[] = [];
    const job = (n: number) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      order.push(n);
      running--;
      return n;
    };
    const results = await Promise.all([1, 2, 3, 4].map((n) => queue.run(job(n))));
    assert.deepEqual(results, [1, 2, 3, 4]);
    assert.deepEqual(order, [1, 2, 3, 4]);
    assert.equal(peak, 1);
  });

  test("answers 503 with Retry-After beyond its size", async () => {
    const queue = new ProcessingQueue(2);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = queue.run(() => gate);
    const second = queue.run(async () => undefined);
    await assert.rejects(queue.run(async () => undefined), (err: unknown) => {
      return err instanceof AssetError && err.status === 503 && err.retryAfter !== undefined;
    });
    release();
    await Promise.all([first, second]);
    assert.equal(queue.size, 0);
  });

  test("live jobs go ahead of queued background jobs", async () => {
    const queue = new ProcessingQueue(8);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    const head = queue.run(() => gate);
    const bg1 = queue.run(async () => void order.push("bg1"), { background: true });
    const bg2 = queue.run(async () => void order.push("bg2"), { background: true });
    const live = queue.run(async () => void order.push("live"));
    release();
    await Promise.all([head, bg1, bg2, live]);
    assert.deepEqual(order, ["live", "bg1", "bg2"]);
  });

  test("a failed job does not stall the queue", async () => {
    const queue = new ProcessingQueue(8);
    const failing = queue.run(async () => {
      throw new Error("boom");
    });
    const next = queue.run(async () => "ok");
    await assert.rejects(failing, /boom/);
    assert.equal(await next, "ok");
  });
});
