import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createConnection } from "node:net";
import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { DECODE_MEMORY_ENV, DECODER, ImageDecoder, MemoryRefusal, cgroupUsedBytes, decodeSlot, decodeSlotName, decoderEnv, failureAfter, failureOf, jobMemoryBytes, memoryCgroups, memoryReader, processMemoryBytes, refusedForLoad, restingJobBytes, type DecoderChild, type DecoderLog, type DecoderMessage, type DecoderRequest, type JobMemory } from "./decoder.ts";
import type pg from "pg";
import sharp from "sharp";
import { loadConfig } from "../config.ts";
import { AssetError } from "./errors.ts";
import { AssetService } from "./service.ts";
import { hugeHeaderPng, solid, tempDir, writeImage } from "./images.testutil.ts";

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

/**
 * No memory reading, as off Linux, for tests whose log lines are not about memory: on a Linux machine with no cgroup limit,
 * such as CI's, the decoder would log that once beside the test's own lines.
 */
const noReading = () => null;

const MiB = 1024 * 1024;

type FakeChild = { killed: boolean; sent: number };

/**
 * A stand-in for the child, for jobs driven by their messages alone: it says it is ready with `ready`, then answers its
 * job with the job's source and exits, or never answers ("hang"), or answers after 30 ms ("late"). Each is listed in
 * `spawned` with whether it was killed and how many jobs it was sent.
 */
function answering(ready: { oomScoreRaised: boolean; memoryCapped: boolean }, spawned: FakeChild[] = [], how: "now" | "hang" | "late" = "now") {
  return (): DecoderChild => {
    const seen: FakeChild = { killed: false, sent: 0 };
    spawned.push(seen);
    const child = Object.assign(new EventEmitter(), {
      pid: 1,
      send(request: DecoderRequest, callback: (err: Error | null) => void) {
        seen.sent++;
        queueMicrotask(() => callback(null));
        if (how === "hang") return true;
        const answer = () => {
          child.emit("message", { t: "done", value: request.job.src } satisfies DecoderMessage);
          child.emit("exit", 0, null);
        };
        if (how === "late") setTimeout(answer, 30);
        else queueMicrotask(answer);
        return true;
      },
      kill() {
        if (!seen.killed) queueMicrotask(() => child.emit("exit", null, "SIGKILL"));
        seen.killed = true;
        return true;
      },
    });
    queueMicrotask(() => child.emit("message", { t: "ready", ...ready } satisfies DecoderMessage));
    return child as unknown as DecoderChild;
  };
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
    let memory = 128 * MiB;
    const decoder = new ImageDecoder({ log, memory: () => ({ limitBytes: memory + DECODER.headroomBytes, usedBytes: 0, source: "cgroup" }) });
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
    memory = 1024 * MiB;
    assert.equal((await decoder.processImage(big, "map", dir)).length, 3);
  });

  test("on Linux a WebP whose decode ran out of its job's memory is refused as too big, though libwebp words it as unreadable", { skip: process.platform !== "linux" }, async () => {
    const { log } = capture();
    // Measured in the server's image: a 6,000 px soft-edged WebP held to 224 to 384 MiB failed in libwebp, as pixels it could not read.
    const decoder = new ImageDecoder({ log, memory: () => ({ limitBytes: 288 * MiB + DECODER.headroomBytes, usedBytes: 0, source: "cgroup" }) });
    const n = 64;
    const raw = Buffer.alloc(n * n * 4);
    for (let i = 0; i < n * n; i++) {
      const fromCentre = Math.hypot((i % n) - n / 2, Math.floor(i / n) - n / 2) / (n / 2);
      raw.set([(i % n) * 4, Math.floor(i / n) * 4, 120, Math.max(0, Math.min(255, Math.round(510 * (1.1 - fromCentre))))], i * 4);
    }
    const soft = await sharp(raw, { raw: { width: n, height: n, channels: 4 } }).resize(6000, 6000).webp({ quality: 80, effort: 0 }).toBuffer();
    const src = await writeImage(dir, "held.webp", soft);
    await assert.rejects(decoder.processImage(src, "map", dir), (err: unknown) => refusedAs(422, "image_size")(err) && (err as AssetError).extra === undefined);
  });

  test("a child that could not raise its OOM score or hold its memory, where no cgroup sets a limit, is logged once each, and its jobs still run", async () => {
    const { log, lines } = capture();
    const decoder = new ImageDecoder({ log, memory: () => ({ limitBytes: 8 * 1024 * MiB, usedBytes: 2 * 1024 * MiB, source: "machine" }), spawn: answering({ oomScoreRaised: false, memoryCapped: false }) });
    assert.equal(await decoder.run({ op: "size", src: "a" }), "a");
    assert.equal(await decoder.run({ op: "size", src: "b" }), "b");
    assert.deepEqual(lines, [
      "warn: no cgroup sets a memory limit for the server, so the image decoder holds its memory to what the machine has available",
      "warn: the image decoder could not raise its OOM score, so the kernel may end the server first when memory runs out",
      "warn: the image decoder could not hold its memory to its job's (is prlimit installed?), so a decode may run the machine out of memory",
    ]);
  });

  test("under a cgroup's limit a child that could not hold its memory is ended and its job answered busy, logged each time", async () => {
    const { log, lines } = capture();
    const spawned: FakeChild[] = [];
    const decoder = new ImageDecoder({ log, memory: () => ({ limitBytes: 1536 * MiB, usedBytes: 200 * MiB, source: "cgroup" }), spawn: answering({ oomScoreRaised: true, memoryCapped: false }, spawned) });
    await assert.rejects(decoder.run({ op: "size", src: "a" }), refusedAs(503, "busy"));
    await assert.rejects(decoder.run({ op: "size", src: "b" }), refusedAs(503, "busy"));
    assert.deepEqual(spawned.map((c) => [c.killed, c.sent]), [[true, 0], [true, 0]], "each was ended before it had its job");
    const line = "error: the image decoder could not hold its memory to its job's (is prlimit installed?), so the decode was ended and the upload asked to try again";
    assert.deepEqual(lines, [line, line]);
  });

  test("with too little memory left in the container a job is answered busy without a child", async () => {
    const { log, lines } = capture();
    const spawned: FakeChild[] = [];
    const used = 1536 * MiB - DECODER.headroomBytes - DECODER.minimumJobBytes + 1;
    const decoder = new ImageDecoder({ log, memory: () => ({ limitBytes: 1536 * MiB, usedBytes: used, source: "cgroup" }), spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned) });
    await assert.rejects(decoder.run({ op: "size", src: "a" }), refusedAs(503, "busy"));
    assert.equal(spawned.length, 0);
    assert.deepEqual(lines, ["warn: the container had too little memory left to start an image's decode, so the upload was asked to try again"]);
    const enough = new ImageDecoder({ log, memory: () => ({ limitBytes: 1536 * MiB, usedBytes: used - 1, source: "cgroup" }), spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned) });
    assert.equal(await enough.run({ op: "size", src: "b" }), "b");
  });

  test("on a machine of its own, with too little of the machine's memory available, a job is answered busy without a child too", async () => {
    const { log, lines } = capture();
    const spawned: FakeChild[] = [];
    const total = 8 * 1024 * MiB;
    const used = total - DECODER.headroomBytes - DECODER.minimumJobBytes + 1;
    const decoder = new ImageDecoder({ log, memory: () => ({ limitBytes: total, usedBytes: used, source: "machine" }), spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned) });
    await assert.rejects(decoder.run({ op: "size", src: "a" }), refusedAs(503, "busy"));
    assert.equal(spawned.length, 0);
    assert.deepEqual(lines, [
      "warn: no cgroup sets a memory limit for the server, so the image decoder holds its memory to what the machine has available",
      "warn: the machine had too little memory left to start an image's decode, so the upload was asked to try again",
    ]);
    const enough = new ImageDecoder({ log: () => undefined, memory: () => ({ limitBytes: total, usedBytes: used - 1, source: "machine" }), spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned) });
    assert.equal(await enough.run({ op: "size", src: "b" }), "b");
  });

  test("the child is given what the container leaves beside what the kernel could not reclaim, less the headroom", async () => {
    const seen: (string | undefined)[] = [];
    const child = answering({ oomScoreRaised: true, memoryCapped: true });
    const decoder = new ImageDecoder({
      memory: () => ({ limitBytes: 1536 * MiB, usedBytes: 300 * MiB, source: "cgroup" }),
      spawn: (_path, env) => {
        seen.push(env[DECODE_MEMORY_ENV]);
        return child();
      },
    });
    await decoder.run({ op: "size", src: "a" });
    assert.deepEqual(seen, [String(1536 * MiB - 300 * MiB - DECODER.headroomBytes)]);
  });

  test("a job's memory is what the limit leaves beside what the kernel could not reclaim, less the headroom, and never below nothing", () => {
    const reading = (usedMiB: number) => ({ limitBytes: 1536 * MiB, usedBytes: usedMiB * MiB, source: "cgroup" as const });
    assert.equal(jobMemoryBytes(reading(250)), (1536 - 250) * MiB - DECODER.headroomBytes);
    assert.equal(jobMemoryBytes(reading(1500)), 0);
    assert.equal(jobMemoryBytes(reading(250), 100 * MiB), 1186 * MiB);
  });

  test("while a job runs, the container's memory coming within the margin of its limit ends the child and answers busy", async () => {
    const { log, lines } = capture();
    const spawned: FakeChild[] = [];
    let used = 400 * MiB;
    const decoder = new ImageDecoder({ log, watchMs: 5, memory: () => ({ limitBytes: 1536 * MiB, usedBytes: used, source: "cgroup" }), spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned, "hang") });
    const job = decoder.run({ op: "size", src: "a" });
    await until(() => spawned[0]?.sent === 1);
    // Up to the margin's edge the job runs on.
    used = 1536 * MiB - DECODER.watchMarginBytes - 1;
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(spawned[0]!.killed, false);
    used = 1536 * MiB - DECODER.watchMarginBytes;
    await assert.rejects(job, refusedAs(503, "busy"));
    assert.equal(spawned[0]!.killed, true);
    assert.deepEqual(lines, ["warn: the container's memory came near its limit while an image was decoded, so the decode was ended and the upload asked to try again"]);
  });

  test("a job waits for the container's decode slot while another process holds it, and is answered busy past the wait", async () => {
    const { log, lines } = capture();
    const spawned: FakeChild[] = [];
    const held = new ImageDecoder({ log, slot: async () => null, slotWaitMs: 150, spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned) });
    await assert.rejects(held.run({ op: "size", src: "a" }), refusedAs(503, "busy"));
    assert.equal(spawned.length, 0, "no child while another process decodes");
    assert.deepEqual(lines, ["warn: another process in the container was decoding an image, so the upload was asked to try again"]);
    // Freed on the third ask, the job runs, and gives the slot back once its child is gone.
    let asks = 0;
    const events: string[] = [];
    const freed = new ImageDecoder({
      slot: async () => (++asks < 3 ? null : () => void events.push("released")),
      spawn: () => {
        events.push("spawned");
        return answering({ oomScoreRaised: true, memoryCapped: true })();
      },
    });
    assert.equal(await freed.run({ op: "size", src: "b" }), "b");
    assert.deepEqual([asks, events], [3, ["spawned", "released"]]);
  });

  test("every asset service for one asset folder and key shares its decode slot, whatever its temporary folder, and another folder or key has its own", async () => {
    const key = randomBytes(32).toString("base64");
    const config = (assetDir: string, secret = key) => loadConfig({ DATABASE_URL: "postgres://unused", ASSET_DIR: assetDir, ROOM_SECRET_KEY: secret });
    const server = new AssetService({ pool: {} as pg.Pool, config: config(join(dir, "assets")) });
    // As scripts/admin.ts makes it for an import: the same folder and configuration, a temporary folder of its own.
    const admin = new AssetService({ pool: {} as pg.Pool, config: config(join(dir, "assets")), tmpDir: join(dir, "assets", "tmp", "cli-1") });
    const other = new AssetService({ pool: {} as pg.Pool, config: config(join(dir, "other")) });
    const otherKey = new AssetService({ pool: {} as pg.Pool, config: config(join(dir, "assets"), randomBytes(32).toString("base64")) });
    try {
      assert.equal(server.decoder.slotName, decodeSlotName(join(dir, "assets"), server.config.roomSecretKey));
      assert.equal(admin.decoder.slotName, server.decoder.slotName);
      assert.notEqual(other.decoder.slotName, server.decoder.slotName);
      assert.notEqual(otherKey.decoder.slotName, server.decoder.slotName, "another key gives another slot");
      assert.notEqual(decodeSlotName(join(dir, "assets"), Buffer.alloc(32)), decodeSlotName(join(dir, "assets"), Buffer.alloc(32, 1)));
      assert.ok(Buffer.byteLength(`\0${server.decoder.slotName}`) <= 107, "an abstract socket's name holds at most 107 bytes");
    } finally {
      await Promise.all([server, admin, other, otherKey].map((s) => s.close()));
    }
  });

  test("on Linux the decode slot takes no connection: one is closed at once, and its holder's process ends on its own once it lets the slot go", { skip: process.platform !== "linux" }, async () => {
    const name = `raccoon-vtt-test-connect-${process.pid}`;
    const within = <T>(ms: number, what: string, promise: Promise<T>) =>
      Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} after ${ms} ms`)), ms))]);
    // As an admin import holds it: a process of its own, which ends once its work is done and nothing else holds it open.
    const script = [
      `import { decodeSlot } from ${JSON.stringify(new URL("./decoder.ts", import.meta.url).href)};`,
      `const release = await decodeSlot(${JSON.stringify(name)});`,
      `process.send("held");`,
      `process.once("message", () => { release(); process.disconnect(); });`,
    ].join("\n");
    const holder = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
    const exited = new Promise((resolve) => holder.once("exit", (code) => resolve(code)));
    try {
      await within(10_000, "the slot was not held", new Promise((resolve) => holder.once("message", resolve)));
      const client = createConnection({ path: `\0${name}` });
      client.on("error", () => undefined);
      await within(2_000, "the connection was still open", new Promise((resolve) => client.once("close", resolve)));
      holder.send("release");
      assert.equal(await within(3_000, "the holder was still running", exited), 0);
    } finally {
      holder.kill("SIGKILL");
    }
  });

  test("on Linux the decode slot is held by one at a time and freed by its release or its holder's end", { skip: process.platform !== "linux" }, async () => {
    const name = `raccoon-vtt-test-${process.pid}`;
    const first = await decodeSlot(name);
    assert.ok(first);
    assert.equal(await decodeSlot(name), null);
    first();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const again = await decodeSlot(name);
    assert.ok(again);
    again();
    // A holder killed outright leaves nothing behind.
    const holder = spawn(process.execPath, ["-e", `require("node:net").createServer().listen({ path: "\\0${name}" }, () => process.send("held"))`], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
    await new Promise((resolve) => holder.once("message", resolve));
    assert.equal(await decodeSlot(name), null);
    holder.kill("SIGKILL");
    await new Promise((resolve) => holder.once("exit", resolve));
    const after = await decodeSlot(name);
    assert.ok(after);
    after();
  });

  test("the watch ends with its job: a finished job's memory is read no more", async () => {
    let reads = 0;
    const decoder = new ImageDecoder({ watchMs: 5, memory: () => (reads++, { limitBytes: 1536 * MiB, usedBytes: 400 * MiB, source: "cgroup" }), spawn: answering({ oomScoreRaised: true, memoryCapped: true }, [], "late") });
    assert.equal(await decoder.run({ op: "size", src: "a" }), "a");
    assert.ok(reads > 1, "read through the job");
    const done = reads;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(reads, done);
  });

  test("where no cgroup sets a limit, nothing watches the job", async () => {
    let reads = 0;
    const spawned: FakeChild[] = [];
    const decoder = new ImageDecoder({
      watchMs: 5,
      memory: () => (reads++, { limitBytes: 8 * 1024 * MiB, usedBytes: 2 * 1024 * MiB, source: "machine" }),
      spawn: answering({ oomScoreRaised: true, memoryCapped: true }, spawned, "late"),
    });
    await decoder.run({ op: "size", src: "a" });
    assert.equal(reads, 1, "read once, as the job started");
  });

  test("the cgroups that hold the process are its own and each ancestor its mount shows that sets a limit, v2 then v1, and none where none is set", () => {
    const files = (entries: Record<string, string>) => (path: string) => {
      const text = entries[path];
      if (text === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      return text;
    };
    // Its own cgroup namespace: the process's cgroup is the mount's root.
    assert.deepEqual(memoryCgroups(files({ "/proc/self/cgroup": "0::/\n", "/sys/fs/cgroup/memory.max": "1610612736\n" })), [{ dir: "/sys/fs/cgroup", version: 2, limitBytes: 1610612736 }]);
    // The host's namespace: a unit's limit above the container's holds it too.
    const host = {
      "/proc/self/cgroup": "0::/system.slice/docker-abc.scope\n",
      "/sys/fs/cgroup/system.slice/docker-abc.scope/memory.max": "1610612736\n",
      "/sys/fs/cgroup/system.slice/memory.max": "1073741824\n",
    };
    assert.deepEqual(memoryCgroups(files(host)), [
      { dir: "/sys/fs/cgroup/system.slice/docker-abc.scope", version: 2, limitBytes: 1610612736 },
      { dir: "/sys/fs/cgroup/system.slice", version: 2, limitBytes: 1073741824 },
    ]);
    assert.deepEqual(memoryCgroups(files({ ...host, "/sys/fs/cgroup/system.slice/memory.max": "max\n" })), [{ dir: "/sys/fs/cgroup/system.slice/docker-abc.scope", version: 2, limitBytes: 1610612736 }]);
    // cgroup v1's memory controller, and its number for no limit.
    const v1 = { "/proc/self/cgroup": "12:cpu,cpuacct:/docker/abc\n9:memory:/docker/abc\n0::/\n", "/sys/fs/cgroup/memory/memory.limit_in_bytes": "1610612736\n" };
    assert.deepEqual(memoryCgroups(files(v1)), [{ dir: "/sys/fs/cgroup/memory", version: 1, limitBytes: 1610612736 }]);
    assert.deepEqual(memoryCgroups(files({ ...v1, "/sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712\n" })), []);
    assert.deepEqual(memoryCgroups(files({ "/proc/self/cgroup": "0::/\n", "/sys/fs/cgroup/memory.max": "max\n" })), []);
    assert.deepEqual(memoryCgroups(files({})), []);
  });

  test("what the kernel could not reclaim is all it charges less the file pages it can drop, and one it cannot read is full", () => {
    const files = (entries: Record<string, string>) => (path: string) => {
      const text = entries[path];
      if (text === undefined) throw new Error(`ENOENT: ${path}`);
      return text;
    };
    const v2 = { dir: "/sys/fs/cgroup", version: 2 as const, limitBytes: 1536 * MiB };
    const stat2 = "anon 600\nfile 500\nkernel 30\nshmem 40\nfile_dirty 20\nfile_writeback 10\n";
    assert.equal(cgroupUsedBytes(v2, files({ "/sys/fs/cgroup/memory.current": "1100\n", "/sys/fs/cgroup/memory.stat": stat2 })), 1100 - (500 - 40 - 20 - 10));
    const v1 = { dir: "/sys/fs/cgroup/memory", version: 1 as const, limitBytes: 1536 * MiB };
    const stat1 = "cache 9\ntotal_cache 500\ntotal_shmem 40\ntotal_dirty 20\ntotal_writeback 10\n";
    assert.equal(cgroupUsedBytes(v1, files({ "/sys/fs/cgroup/memory/memory.usage_in_bytes": "1100\n", "/sys/fs/cgroup/memory/memory.stat": stat1 })), 1100 - 430);
    assert.equal(cgroupUsedBytes(v2, files({})), 1536 * MiB);
  });

  test("the reader goes by the binding cgroup on Linux, by the machine where none binds, and reads nothing elsewhere", () => {
    const meminfo = "MemTotal:        8000000 kB\nMemFree:  100 kB\nMemAvailable:    6000000 kB\n";
    const entries: Record<string, string> = {
      "/proc/self/cgroup": "0::/\n",
      "/sys/fs/cgroup/memory.max": `${1536 * MiB}\n`,
      "/sys/fs/cgroup/memory.current": `${400 * MiB}\n`,
      "/sys/fs/cgroup/memory.stat": `file ${100 * MiB}\nshmem 0\n`,
      "/proc/meminfo": meminfo,
    };
    const read = (path: string) => {
      const text = entries[path];
      if (text === undefined) throw new Error(`ENOENT: ${path}`);
      return text;
    };
    assert.deepEqual(memoryReader(read, "linux")(), { limitBytes: 1536 * MiB, usedBytes: 300 * MiB, source: "cgroup", capacityBytes: 1536 * MiB });
    entries["/sys/fs/cgroup/memory.max"] = "max\n";
    assert.deepEqual(memoryReader(read, "linux")(), { limitBytes: 8000000 * 1024, usedBytes: 2000000 * 1024, source: "machine" });
    entries["/sys/fs/cgroup/memory.max"] = `${16 * 1024 * MiB}\n`;
    assert.equal(memoryReader(read, "linux")()?.source, "machine", "a limit past the machine's memory binds nothing");
    assert.equal(memoryReader(read, "darwin")(), null);
  });

  test("of several cgroups that hold the process, each reading goes by the one with the least room left, which can be the larger limit", () => {
    const entries: Record<string, string> = {
      "/proc/self/cgroup": "0::/kubepods/pod1/abc\n",
      "/proc/meminfo": "MemTotal:        8000000 kB\nMemAvailable:    6000000 kB\n",
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.max": `${1536 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.current": `${400 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.stat": "file 0\n",
      "/sys/fs/cgroup/kubepods/pod1/memory.max": `${2048 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/memory.current": `${1800 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/memory.stat": "file 0\n",
    };
    const paths: string[] = [];
    const read = (path: string) => {
      paths.push(path);
      const text = entries[path];
      if (text === undefined) throw new Error(`ENOENT: ${path}`);
      return text;
    };
    const reader = memoryReader(read, "linux");
    // The pod's siblings fill its larger limit: 248 MiB left there, 1,136 in the container's own. Beside the siblings'
    // 1,400 MiB, the container could hold at most 648.
    assert.deepEqual(reader(), { limitBytes: 2048 * MiB, usedBytes: 1800 * MiB, source: "cgroup", capacityBytes: 648 * MiB });
    // Read again each time: the siblings gone, the container's own is the nearer to full, and its whole limit is its own.
    entries["/sys/fs/cgroup/kubepods/pod1/memory.current"] = `${500 * MiB}\n`;
    assert.deepEqual(reader(), { limitBytes: 1536 * MiB, usedBytes: 400 * MiB, source: "cgroup", capacityBytes: 1536 * MiB });
    // The cgroups and their limits are found once, its own and its three ancestors', and each reading reads only what the kernel charges.
    assert.equal(paths.filter((path) => path === "/proc/self/cgroup" || path.endsWith("/memory.max")).length, 1 + 4);
    assert.deepEqual(paths.slice(-4), [
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.current",
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.stat",
      "/sys/fs/cgroup/kubepods/pod1/memory.current",
      "/sys/fs/cgroup/kubepods/pod1/memory.stat",
    ]);
  });

  test("under an ancestor's limit alone, what others there use is kept from the most the process's own cgroup could hold", () => {
    const entries: Record<string, string> = {
      "/proc/self/cgroup": "0::/kubepods/pod1/abc\n",
      "/proc/meminfo": "MemTotal:        8000000 kB\nMemAvailable:    6000000 kB\n",
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.max": "max\n",
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.current": `${200 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/abc/memory.stat": "file 0\n",
      "/sys/fs/cgroup/kubepods/pod1/memory.max": `${2048 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/memory.current": `${1000 * MiB}\n`,
      "/sys/fs/cgroup/kubepods/pod1/memory.stat": "file 0\n",
    };
    const read = (path: string) => {
      const text = entries[path];
      if (text === undefined) throw new Error(`ENOENT: ${path}`);
      return text;
    };
    // An idle server's 200 MiB, and 800 of the pod's other containers under its 2,048.
    assert.deepEqual(memoryReader(read, "linux")(), { limitBytes: 2048 * MiB, usedBytes: 1000 * MiB, source: "cgroup", capacityBytes: 1248 * MiB });
    // Its own cgroup unread, all the pod holds counts as others'.
    delete entries["/sys/fs/cgroup/kubepods/pod1/abc/memory.current"];
    assert.equal(memoryReader(read, "linux")()?.capacityBytes, 1048 * MiB);
  });

  test("a process reads its own anonymous memory, which its cgroup is charged while it lives, or nothing", () => {
    const status = (text: string) => () => text;
    assert.equal(processMemoryBytes(status("Name:\tnode\nVmRSS:\t  120000 kB\nRssAnon:\t   90112 kB\nRssFile:\t   29888 kB\n")), 90112 * 1024);
    assert.equal(processMemoryBytes(status("Name:\tnode\n")), null);
    assert.equal(
      processMemoryBytes(() => {
        throw new Error("ENOENT");
      }),
      null,
    );
    if (process.platform === "linux") assert.ok(processMemoryBytes()! > 10 * MiB, "this process's own, read from the kernel");
    else assert.equal(processMemoryBytes(), null);
  });

  test("a job refused for memory keeps the memory it had for the server, and answers only image_size", async () => {
    // A child that says it is ready and answers its job as out of memory.
    const outOfMemory = (): DecoderChild => {
      const child = Object.assign(new EventEmitter(), {
        pid: 1,
        send(_request: DecoderRequest, callback: (err: Error | null) => void) {
          queueMicrotask(() => callback(null));
          queueMicrotask(() => {
            child.emit("message", { t: "failed", failure: { kind: "memory" } } satisfies DecoderMessage);
            child.emit("exit", 0, null);
          });
          return true;
        },
        kill: () => true,
      });
      queueMicrotask(() => child.emit("message", { t: "ready", oomScoreRaised: true, memoryCapped: true } satisfies DecoderMessage));
      return child as unknown as DecoderChild;
    };
    const reading = { limitBytes: 1536 * MiB, usedBytes: 400 * MiB, source: "cgroup" as const };
    const held = new ImageDecoder({ log: () => undefined, memory: () => reading, spawn: outOfMemory });
    const err = await held.run({ op: "size", src: "a" }).then(
      () => assert.fail("refused"),
      (e: unknown) => e,
    );
    assert.ok(err instanceof MemoryRefusal);
    assert.deepEqual(err.job, { memoryBytes: jobMemoryBytes(reading), limitBytes: 1536 * MiB, source: "cgroup" });
    assert.ok(refusedAs(422, "image_size")(err) && err.extra === undefined, "the answer says only to save it smaller");
    const unheld = new ImageDecoder({ log: () => undefined, memory: noReading, spawn: outOfMemory });
    const bare = await unheld.run({ op: "size", src: "b" }).then(
      () => assert.fail("refused"),
      (e: unknown) => e,
    );
    assert.ok(bare instanceof MemoryRefusal && bare.job === undefined, "with no reading, no memory was set");
    // Beside the server, the process's own memory is read as the job is refused, after the child started, and kept
    // with the most the limits leave the process's cgroup.
    let own = 100 * MiB;
    let ownReads = 0;
    const processMemory = () => (ownReads++, own);
    const beside = new ImageDecoder({
      log: () => undefined,
      memory: () => ({ ...reading, capacityBytes: 1248 * MiB }),
      processMemory,
      spawn: () => {
        own = 150 * MiB;
        return outOfMemory();
      },
    });
    const measured = await beside.run({ op: "size", src: "c" }).then(
      () => assert.fail("refused"),
      (e: unknown) => e,
    );
    assert.ok(measured instanceof MemoryRefusal);
    assert.deepEqual(measured.job, { memoryBytes: jobMemoryBytes(reading), limitBytes: 1536 * MiB, source: "cgroup", capacityBytes: 1248 * MiB, processBytes: 150 * MiB });
    assert.ok(refusedAs(422, "image_size")(measured) && measured.extra === undefined, "the answer carries none of it");
    await new ImageDecoder({ log: () => undefined, memory: () => reading, processMemory, spawn: answering({ oomScoreRaised: true, memoryCapped: true }) }).run({ op: "size", src: "d" });
    assert.equal(ownReads, 1, "a job that answers reads nothing of the process");
  });

  test("a memory refusal is the server's load only under a cgroup, with less than a server at rest gives a job beside the import and others under its limits", () => {
    const limitBytes = 1536 * MiB;
    // 1,536 less the 200 MiB a server at rest holds, the 56 an import holds at least, and the 200 MiB headroom.
    assert.equal(restingJobBytes({ limitBytes }), 1080 * MiB);
    const refusal = (memoryBytes: number, source: "cgroup" | "machine" = "cgroup", more: Partial<JobMemory> = {}) => new MemoryRefusal({ memoryBytes, limitBytes, source, ...more });
    assert.equal(refusedForLoad(refusal(1080 * MiB - 1)), true, "a quieter server gives more");
    assert.equal(refusedForLoad(refusal(1080 * MiB)), false, "at rest it had as much, so it would be refused again");
    assert.equal(refusedForLoad(refusal(500 * MiB, "machine")), false, "a machine's rest is not the server's to know");
    assert.equal(refusedForLoad(new MemoryRefusal(undefined)), false, "no limit was read");
    assert.equal(refusedForLoad(new AssetError(422, "image_size")), false, "only the decoder's own refusal carries its memory");
    assert.equal(refusedForLoad(new AssetError(422, "image_size", { extra: { format: "png", maxPixels: 100_000_000 } })), false);
    // An admin import's process grown to 150 MiB with its backup leaves a server at rest's job that much less, while
    // one under its least share leaves the line where it was.
    const grown = { processBytes: 150 * MiB };
    assert.equal(restingJobBytes({ limitBytes, ...grown }), 986 * MiB);
    assert.equal(refusedForLoad(refusal(986 * MiB - 1, "cgroup", grown)), true);
    assert.equal(refusedForLoad(refusal(986 * MiB, "cgroup", grown)), false, "at rest beside this import it had as much");
    assert.equal(restingJobBytes({ limitBytes, processBytes: 40 * MiB }), 1080 * MiB);
    // Under a pod's 2,048 MiB with 800 held by its other containers, an idle server's job had 848 MiB. The others'
    // use stays at rest, so a server at rest gives 792, and the image would be refused again.
    const ancestor = { limitBytes: 2048 * MiB, capacityBytes: 1248 * MiB };
    assert.equal(restingJobBytes(ancestor), 792 * MiB);
    assert.equal(refusedForLoad(new MemoryRefusal({ memoryBytes: 848 * MiB, source: "cgroup", ...ancestor })), false);
    assert.equal(refusedForLoad(new MemoryRefusal({ memoryBytes: 792 * MiB - 1, source: "cgroup", ...ancestor })), true);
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

  test("in a held child, an unreadable refusal of an image that reads at all is memory, and nothing else is read again", async () => {
    let reads = 0;
    const readable = (answer: boolean) => async () => (reads++, answer);
    const unread = new AssetError(422, "bad_image", { cause: new Error("webp2vips: unable to read pixels") });
    assert.deepEqual(await failureAfter(unread, true, readable(true)), { kind: "memory" });
    assert.deepEqual(await failureAfter(unread, true, readable(false)), { kind: "refusal", status: 422, code: "bad_image" });
    assert.equal(reads, 2);
    // No limit held, a refusal of another kind, or memory already: taken as they are, without a second read.
    assert.deepEqual(await failureAfter(unread, false, readable(true)), { kind: "refusal", status: 422, code: "bad_image" });
    assert.equal((await failureAfter(new AssetError(422, "bad_model_sheet"), true, readable(true))).kind, "refusal");
    assert.deepEqual(await failureAfter(new AssetError(422, "bad_image", { cause: new Error("vips_tracked: out of memory") }), true, readable(false)), { kind: "memory" });
    assert.equal(reads, 2);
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
    const decoder = new ImageDecoder({ log, memory: noReading });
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
    const decoder = new ImageDecoder({ entry: STUB, jobMs: 300, log, memory: noReading });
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
    const decoder = new ImageDecoder({ entry: new URL("./decoderSilent.testutil.ts", import.meta.url), startMs: 300, log, memory: noReading });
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
      memory: noReading,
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

  test("the image's build refuses a base image without prlimit, since the server runs no decode without a limit", async () => {
    const dockerfile = await readFile(new URL("../../Dockerfile", import.meta.url), "utf8");
    const runtime = dockerfile.slice(dockerfile.lastIndexOf("\nFROM "));
    // A line of the runtime stage's one RUN, which fails the build when the command does.
    assert.match(runtime, /^ && prlimit --version \\$/m);
  });
});
