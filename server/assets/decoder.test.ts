import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { ImageDecoder, decoderEnv, type DecoderLog } from "./decoder.ts";
import { AssetError } from "./errors.ts";
import { hugeHeaderPng, solid, tempDir, writeImage } from "./testImages.ts";

/**
 * The image decoder's child process (decoder.ts): one job a child, a crash
 * or a hang refusing that image alone, and the next job running in a child
 * of its own.
 */

let dir: string;
let cleanup: () => Promise<void>;

before(async () => {
  ({ dir, cleanup } = await tempDir("rvtt-decoder-"));
});
after(() => cleanup());

const STUB = new URL("./decoderStub.testutil.ts", import.meta.url);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Polls until `check` holds, for a child's exit, which the decoder awaits but a test sees only by its pid. */
async function until(check: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const refusedAs = (status: number, code: string) => (err: unknown) => err instanceof AssetError && err.status === status && err.code === code;

function capture(): { log: DecoderLog; lines: string[] } {
  const lines: string[] = [];
  return { log: (level, msg) => void lines.push(`${level}: ${msg}`), lines };
}

describe("the image decoder's child", () => {
  test("each job runs in a child of its own, which is gone once the job answers", async () => {
    const decoder = new ImageDecoder();
    const src = await writeImage(dir, "token.png", await solid(600, 300).png().toBuffer());
    const pids: number[] = [];
    for (let i = 0; i < 2; i++) {
      const job = decoder.processImage(src, "token", dir);
      await until(() => decoder.pid !== undefined);
      pids.push(decoder.pid!);
      const variants = await job;
      assert.deepEqual(
        variants.map((v) => [v.name, v.width, v.height]),
        [
          ["full", 512, 256],
          ["thumb", 128, 64],
        ],
      );
      assert.equal(decoder.pid, undefined);
      assert.equal(alive(pids[i]!), false, "the child exited before the job answered");
    }
    assert.notEqual(pids[0], pids[1]);
    assert.equal(decoder.started, 2);
  });

  test("on Linux the child raises its own OOM score, so the kernel ends it before the server", async () => {
    const decoder = new ImageDecoder();
    const src = await writeImage(dir, "size.jpg", await solid(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    assert.deepEqual(await decoder.uprightSize(src), { width: 20, height: 40 });
    assert.equal(decoder.oomScoreRaised, process.platform === "linux");
  });

  test("a refusal comes back as the same refusal, with what the client words it from", async () => {
    const decoder = new ImageDecoder();
    const src = await writeImage(dir, "huge.png", hugeHeaderPng(20_000, 20_000));
    await assert.rejects(decoder.processImage(src, "map", dir), (err: unknown) => {
      return refusedAs(422, "image_size")(err) && JSON.stringify((err as AssetError).extra) === JSON.stringify({ format: "png", maxPixels: 100_000_000 });
    });
  });

  test("a child killed in the middle of a real job refuses that image, and the next job succeeds", async () => {
    const { log, lines } = capture();
    const decoder = new ImageDecoder({ log });
    const big = await writeImage(dir, "big.png", await solid(6000, 6000).png({ compressionLevel: 1 }).toBuffer());
    const job = decoder.processImage(big, "map", dir);
    await until(() => decoder.workingPid !== undefined);
    process.kill(decoder.workingPid!, "SIGKILL");
    await assert.rejects(job, refusedAs(422, "bad_image"));
    assert.deepEqual(lines, ["warn: the image decoder ended during a job, which refused the image"]);
    const small = await writeImage(dir, "small.png", await solid(64, 64).png().toBuffer());
    assert.equal((await decoder.processImage(small, "token", dir)).length, 2);
  });

  test("a child killed while libvips holds a temporary file leaves nothing behind: its job's directory goes with it", async () => {
    const scratchDir = join(dir, "scratch");
    await mkdir(scratchDir);
    const decoder = new ImageDecoder({
      scratchDir,
      log: () => undefined,
      // libvips keeps an image over this size on disk while it works, so a small map makes a temporary file.
      spawn: (entryPath, env) => fork(entryPath, [], { execArgv: [], env: { ...env, VIPS_DISC_THRESHOLD: "1m" }, stdio: ["ignore", "inherit", "inherit", "ipc"] }),
    });
    const src = await writeImage(dir, "disc.webp", await solid(2000, 2000).webp({ effort: 0 }).toBuffer());
    const job = decoder.processImage(src, "map", dir);
    const holdsTempFile = () => readdirSync(scratchDir).some((d) => existsSync(join(scratchDir, d)) && readdirSync(join(scratchDir, d)).some((name) => name.startsWith("vips-")));
    await until(() => decoder.workingPid !== undefined && holdsTempFile());
    process.kill(decoder.workingPid!, "SIGKILL");
    await assert.rejects(job, refusedAs(422, "bad_image"));
    assert.deepEqual(await readdir(scratchDir), []);
  });

  test("each job's temporary directory is its own, and is gone once the job answers", async () => {
    const scratchDir = join(dir, "scratch-env");
    await mkdir(scratchDir);
    const decoder = new ImageDecoder({ entry: STUB, scratchDir });
    const env = (await decoder.run({ op: "size", src: "tmp" })) as Record<string, string>;
    assert.equal(dirname(env.TMPDIR!), scratchDir);
    assert.match(basename(env.TMPDIR!), /^decode-/);
    assert.deepEqual([env.TMP, env.TEMP], [env.TMPDIR, env.TMPDIR]);
    assert.deepEqual(await readdir(scratchDir), []);
  });

  test("a child that dies, or exits, fails only its own job", async () => {
    const decoder = new ImageDecoder({ entry: STUB, log: () => undefined });
    await assert.rejects(decoder.run({ op: "size", src: "crash" }), refusedAs(422, "bad_image"));
    assert.equal(await decoder.run({ op: "size", src: "after the crash" }), "after the crash");
    await assert.rejects(decoder.run({ op: "size", src: "exit" }), refusedAs(422, "bad_image"));
    assert.equal(await decoder.run({ op: "size", src: "after the exit" }), "after the exit");
    assert.equal(decoder.started, 4);
  });

  test("a job past its time limit ends its child and refuses the image", { timeout: 15_000 }, async () => {
    const { log, lines } = capture();
    const decoder = new ImageDecoder({ entry: STUB, jobMs: 300, log });
    const job = decoder.run({ op: "size", src: "hang" });
    await until(() => decoder.workingPid !== undefined);
    const pid = decoder.workingPid!;
    const started = Date.now();
    await assert.rejects(job, refusedAs(422, "bad_image"));
    assert.ok(Date.now() - started < 3_000);
    assert.equal(alive(pid), false, "the hung child was ended");
    assert.deepEqual(lines, ["warn: the image decoder ran past its time limit and was ended, which refused the image"]);
    assert.equal(await decoder.run({ op: "size", src: "next" }), "next");
  });

  test("a child that never says it is ready is ended, and its job is busy, since no image was read", { timeout: 15_000 }, async () => {
    const { log, lines } = capture();
    const decoder = new ImageDecoder({ entry: new URL("./decoderSilent.testutil.ts", import.meta.url), startMs: 300, log });
    const job = decoder.run({ op: "size", src: "x" });
    await until(() => decoder.pid !== undefined);
    const pid = decoder.pid!;
    await assert.rejects(job, refusedAs(503, "busy"));
    assert.equal(alive(pid), false);
    assert.deepEqual(lines, ["error: the image decoder did not start in time"]);
  });

  test("a fork that throws makes its job busy, logged, and the next job runs", async () => {
    const { log, lines } = capture();
    let fail = true;
    const decoder = new ImageDecoder({
      entry: STUB,
      log,
      spawn: (entryPath, env) => {
        if (fail) throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" });
        return fork(entryPath, [], { execArgv: [], env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
      },
    });
    await assert.rejects(decoder.run({ op: "size", src: "x" }), refusedAs(503, "busy"));
    assert.deepEqual(lines, ["error: the image decoder could not be started"]);
    fail = false;
    assert.equal(await decoder.run({ op: "size", src: "next" }), "next");
  });

  test("a child that exits before it is ready makes its job busy", async () => {
    const decoder = new ImageDecoder({ entry: new URL("./decoderQuits.testutil.ts", import.meta.url), log: () => undefined });
    await assert.rejects(decoder.run({ op: "size", src: "x" }), refusedAs(503, "busy"));
  });

  test("a refusal from the child keeps its status, code and extra fields", async () => {
    const decoder = new ImageDecoder({ entry: STUB });
    await assert.rejects(decoder.run({ op: "size", src: "refuse" }), (err: unknown) => {
      return refusedAs(422, "image_size")(err) && JSON.stringify((err as AssetError).extra) === '{"format":"gif","maxPixels":7}';
    });
  });

  test("the child inherits none of the server's environment", async () => {
    process.env.DATABASE_URL = "postgres://secret@db/raccoon";
    process.env.NODE_OPTIONS = "--max-old-space-size=8";
    try {
      const decoder = new ImageDecoder({ entry: STUB });
      const names = (await decoder.run({ op: "size", src: "env" })) as string[];
      assert.ok(!names.includes("DATABASE_URL") && !names.includes("NODE_OPTIONS"), names.join(" "));
      assert.deepEqual(decoderEnv("/job", { DATABASE_URL: "x", ROOM_SECRET_KEY: "y", PATH: "/bin", TMPDIR: "/t" }), { PATH: "/bin", TMPDIR: "/job", TMP: "/job", TEMP: "/job" });
    } finally {
      delete process.env.DATABASE_URL;
      delete process.env.NODE_OPTIONS;
    }
  });

  test("one job at a time: a second while one runs is an error, never a second child", { timeout: 15_000 }, async () => {
    const decoder = new ImageDecoder({ entry: STUB, jobMs: 300, log: () => undefined });
    const first = decoder.run({ op: "size", src: "hang" });
    await assert.rejects(decoder.run({ op: "size", src: "x" }), /one job at a time/);
    await assert.rejects(first, refusedAs(422, "bad_image"));
    assert.equal(decoder.started, 1);
  });

  test("close ends a job in flight as busy, ends its child, and refuses every job after", { timeout: 15_000 }, async () => {
    const decoder = new ImageDecoder({ entry: STUB });
    const job = decoder.run({ op: "size", src: "hang" });
    await until(() => decoder.workingPid !== undefined);
    const pid = decoder.workingPid!;
    await decoder.close();
    await assert.rejects(job, refusedAs(503, "busy"));
    assert.equal(alive(pid), false);
    await assert.rejects(decoder.run({ op: "size", src: "x" }), refusedAs(503, "busy"));
  });

  test("the child's entry ships beside this module, as the image and the desktop app copy server/ whole", async () => {
    assert.match(await readFile(new URL("./decoder.child.ts", import.meta.url), "utf8"), /oom_score_adj/);
  });
});
