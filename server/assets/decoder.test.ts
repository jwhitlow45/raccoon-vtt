import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { totalmem } from "node:os";
import { DECODER, ImageDecoder, decodeMemoryBytes, decoderEnv, failureOf, memoryLimitBytes, type DecoderChild, type DecoderLog, type DecoderMessage, type DecoderRequest } from "./decoder.ts";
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

  test("on Linux the child raises its own OOM score, so the kernel ends it before the server, and holds its memory to its job's", async () => {
    const decoder = new ImageDecoder();
    const src = await writeImage(dir, "size.jpg", await solid(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    assert.deepEqual(await decoder.uprightSize(src), { width: 20, height: 40 });
    assert.equal(decoder.oomScoreRaised, process.platform === "linux");
    assert.equal(decoder.memoryCapped, process.platform === "linux");
  });

  test("on Linux a decode past its job's memory fails in the child alone, refused in words that say to make the image smaller, and the next job with more succeeds", { skip: process.platform !== "linux" }, async () => {
    const { log, lines } = capture();
    // Enough for the decode and the threads libvips starts for it, each of whose stacks counts whole, and short of the encode.
    let memory = 128 * 1024 * 1024;
    const decoder = new ImageDecoder({ log, memoryBytes: () => memory });
    // Its map variant alone holds 192 MB as it is encoded.
    const big = await writeImage(dir, "capped.png", await solid(8000, 8000).png({ compressionLevel: 1 }).toBuffer());
    const job = decoder.processImage(big, "map", dir);
    await until(() => decoder.workingPid !== undefined);
    const limits = await readFile(`/proc/${decoder.workingPid}/limits`, "utf8");
    const data = /^Max data size\s+(\d+)\s+(\d+)/m.exec(limits);
    assert.ok(data && data[1] === data[2], `soft and hard data limits are one: ${limits}`);
    assert.match(limits, /^Max core file size\s+0\s+0/m);
    await assert.rejects(job, (err: unknown) => refusedAs(422, "image_size")(err) && (err as AssetError).extra === undefined);
    assert.deepEqual(lines, ["warn: the image decoder ran out of the memory its job may have, which refused the image"]);
    memory = 1024 * 1024 * 1024;
    assert.equal((await decoder.processImage(big, "map", dir)).length, 3);
  });

  test("on Linux a child that could not raise its OOM score or hold its memory is logged once each, and its jobs still run", async () => {
    const { log, lines } = capture();
    const decoder = new ImageDecoder({
      log,
      spawn: () => {
        // Says it is ready with neither, then answers its job and exits.
        const child = Object.assign(new EventEmitter(), {
          pid: 1,
          send(request: DecoderRequest, callback: (err: Error | null) => void) {
            queueMicrotask(() => callback(null));
            queueMicrotask(() => child.emit("message", { t: "done", value: request.job.src } satisfies DecoderMessage));
            queueMicrotask(() => child.emit("exit", 0, null));
            return true;
          },
          kill: () => true,
        });
        queueMicrotask(() => child.emit("message", { t: "ready", oomScoreRaised: false, memoryCapped: false } satisfies DecoderMessage));
        return child as unknown as DecoderChild;
      },
    });
    assert.equal(await decoder.run({ op: "size", src: "a" }), "a");
    assert.equal(await decoder.run({ op: "size", src: "b" }), "b");
    const linux = [
      "warn: the image decoder could not raise its OOM score, so the kernel may end the server first when memory runs out",
      "warn: the image decoder could not hold its memory to its budget (is prlimit installed?), so a decode may run the container out of memory",
    ];
    assert.deepEqual(lines, process.platform === "linux" ? linux : []);
  });

  test("a job's memory is what the container has left beside the server, less the headroom, and never below nothing", () => {
    const MiB = 1024 * 1024;
    assert.equal(decodeMemoryBytes(1536 * MiB, 250 * MiB), (1536 - 250) * MiB - DECODER.headroomBytes);
    assert.equal(decodeMemoryBytes(1536 * MiB, 1500 * MiB), 0);
    assert.equal(decodeMemoryBytes(1536 * MiB, 250 * MiB, 100 * MiB), 1186 * MiB);
  });

  test("the container's limit comes from its cgroup, v2 or v1, and the machine's memory where none is set or it is larger", () => {
    const files = (entries: Record<string, string>) => (path: string) => {
      const text = entries[path];
      if (text === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return text;
    };
    const machine = totalmem();
    assert.equal(memoryLimitBytes(files({ "/sys/fs/cgroup/memory.max": "1610612736\n" })), Math.min(1610612736, machine));
    assert.equal(memoryLimitBytes(files({ "/sys/fs/cgroup/memory.max": "max\n", "/sys/fs/cgroup/memory/memory.limit_in_bytes": "1610612736\n" })), machine);
    assert.equal(memoryLimitBytes(files({ "/sys/fs/cgroup/memory/memory.limit_in_bytes": "1610612736\n" })), Math.min(1610612736, machine));
    assert.equal(memoryLimitBytes(files({ "/sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712\n" })), machine);
    assert.equal(memoryLimitBytes(files({})), machine);
    assert.equal(memoryLimitBytes(files({ "/sys/fs/cgroup/memory.max": `${machine * 4}` })), machine);
  });

  test("a decode that ran out of memory is told by what libvips says, through the refusal that wraps it", () => {
    const wrapped = (message: string) => new AssetError(422, "bad_image", { cause: new Error(message) });
    const messages = [
      "vips_tracked: out of memory -- size == 512MB",
      "webpsave: failed to allocate 108000000 bytes",
      "webpsave: picture memory error\nwbuffer_write: write failed",
      "webpsave: unable to encode\nwbuffer_write: write failed",
      "VipsJpeg: Insufficient memory (case 4)",
    ];
    for (const message of messages) {
      assert.deepEqual(failureOf(wrapped(message)), { kind: "memory" }, message);
    }
    assert.deepEqual(failureOf(wrapped("VipsJpeg: Premature end of input file")), { kind: "refusal", status: 422, code: "bad_image" });
    assert.deepEqual(failureOf(new AssetError(422, "image_size", { extra: { format: "png", maxPixels: 7 } })), { kind: "refusal", status: 422, code: "image_size", extra: { format: "png", maxPixels: 7 } });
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

  test("a child killed while it holds a temporary file leaves nothing behind: its job's directory goes with it", async () => {
    const scratchDir = join(dir, "scratch");
    await mkdir(scratchDir);
    let held: string[] = [];
    const decoder = new ImageDecoder({
      entry: STUB,
      scratchDir,
      log: () => undefined,
      // Ended once the stand-in says it holds its file, which it keeps open until then, as libvips keeps one while it works.
      spawn: (entryPath, env) => {
        const child = fork(entryPath, [], { execArgv: [], env, stdio: ["ignore", "pipe", "inherit", "ipc"] });
        child.stdout!.once("data", () => {
          held = readdirSync(env.TMPDIR!);
          child.kill("SIGKILL");
        });
        return child;
      },
    });
    await assert.rejects(decoder.run({ op: "size", src: "hold" }), refusedAs(422, "bad_image"));
    assert.deepEqual(held, ["vips-held.v"]);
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
      assert.deepEqual(decoderEnv("/job", { DATABASE_URL: "x", ROOM_SECRET_KEY: "y", PATH: "/bin", TMPDIR: "/t", MALLOC_ARENA_MAX: "8", DECODE_MEMORY_BYTES: "1" }), {
        PATH: "/bin",
        TMPDIR: "/job",
        TMP: "/job",
        TEMP: "/job",
        MALLOC_ARENA_MAX: "1",
      });
      assert.equal(decoderEnv("/job", { PATH: "/bin" }, 123_456).DECODE_MEMORY_BYTES, "123456");
      assert.ok(names.includes("MALLOC_ARENA_MAX"), names.join(" "));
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
    const child = await readFile(new URL("./decoder.child.ts", import.meta.url), "utf8");
    assert.match(child, /oom_score_adj/);
    assert.match(child, /prlimit/);
  });
});
