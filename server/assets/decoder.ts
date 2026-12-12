import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiErrorCode } from "#shared/apiErrors.ts";
import { AssetError } from "./errors.ts";
import { KINDS, type AssetKind } from "./kinds.ts";
import { removeFiles, variantTempPath, type ProcessedVariant } from "./process.ts";

/**
 * Every image decode and encode runs in a child process of its own
 * (decoder.child.ts), one job at a time behind the ProcessingQueue, never
 * in the server's process. libvips allocates outside the V8 heap, so a
 * worker thread's resource limits could not cap it, and a decode that ran
 * the container out of memory would end every room with it.
 *
 * The per-format pixel limits (shared/imagePixels.ts) keep every decode
 * the server accepts within its budget. This is the layer under them, for
 * whatever a decoder does that the limits did not foresee: on Linux the
 * child holds its own memory to what the container has left beside the
 * server (decodeMemoryBytes), so an allocation past that fails in the child
 * and refuses the image, and the server ends it at a time limit. Either way
 * that image alone is refused, and the next job has a child of its own.
 *
 * The container itself must never run out of memory because of a decode.
 * The child raises its own OOM score, so the kernel ends it first, but that
 * alone does not keep the server alive: libvips runs threads, and once the
 * last thread of a killed child is exiting, the kernel no longer counts
 * that process as a victim still freeing its memory, though the memory is
 * not yet free. A page any other process in the container needs in that
 * moment has the kernel choose again, and the largest process left is the
 * server. Measured on Linux 6.8 in a 1,536 MiB container, some kills of
 * the child ended the server too, and with it every room's socket.
 *
 * A child starts for each job and exits once it answers. Measured on
 * Linux, a child kept between jobs held the memory its largest job had
 * freed (338 MiB idle after eight maps, against 47 MiB fresh), and that
 * held memory raised the next large job's peak by about 300 MiB over the
 * same job in a fresh process. A start costs 75 to 100 ms on 1.5 cores, a
 * small part of any job.
 *
 * Each job has a temporary directory of its own, which the child's libvips
 * writes its temporary files to, such as an image too large to hold in
 * memory while a map is made. libvips removes them only when it ends
 * cleanly, so the directory is removed once the child is gone, whatever
 * ended it, and any left by a server that stopped mid-job are removed at
 * its next start (service.ts init).
 */

export type DecodeJob = { op: "process"; src: string; kind: AssetKind; tmpDir: string; token: string } | { op: "size"; src: string };

export type DecoderRequest = { job: DecodeJob };

/** A refusal, a decode that ran out of the memory it may have, or an error, as it crosses from the child. */
export type DecodeFailure = { kind: "refusal"; status: number; code: ApiErrorCode; extra?: Record<string, unknown> } | { kind: "memory" } | { kind: "bug"; message: string };

export type DecoderMessage = { t: "ready"; oomScoreRaised: boolean; memoryCapped: boolean } | { t: "done"; value: unknown } | { t: "failed"; failure: DecodeFailure };

/**
 * What libvips and its loaders say when an allocation fails: libvips's own
 * buffers, the WebP saver's frame and picture, a JPEG or PNG decoder's, and
 * libwebp's encode, whose failure libvips words the same whatever its
 * cause. The server never encodes an image past libwebp's other limits, so
 * for it that is memory too.
 */
const OUT_OF_MEMORY = /out of memory|memory error|failed to allocate|unable to allocate|cannot allocate|insufficient memory|unable to encode/i;

function outOfMemory(err: unknown): boolean {
  for (let e = err, depth = 0; e instanceof Error && depth < 8; e = e.cause, depth++) {
    if (OUT_OF_MEMORY.test(e.message)) return true;
  }
  return false;
}

export function failureOf(err: unknown): DecodeFailure {
  if (outOfMemory(err)) return { kind: "memory" };
  if (err instanceof AssetError) return { kind: "refusal", status: err.status, code: err.code, ...(err.extra ? { extra: err.extra } : {}) };
  return { kind: "bug", message: err instanceof Error ? (err.stack ?? err.message) : String(err) };
}

function errorOf(failure: DecodeFailure): Error {
  if (failure.kind === "refusal") return new AssetError(failure.status, failure.code, failure.extra ? { extra: failure.extra } : {});
  // Words that say to make the image smaller, which is what lets it through: image_size with no format or limit.
  if (failure.kind === "memory") return new AssetError(422, "image_size");
  return new Error(`the image decoder failed: ${failure.message}`);
}

export const DECODER = {
  /**
   * One job's limit, from when the child has it. The slowest job an honest
   * upload makes, a 100 MP photo as a map, encoding its 8192 px variant,
   * took 15.5 s on the machine measured, whose cores are fast. This leaves
   * room for a server core several times slower. A decoder that loops
   * holds the queue no longer than this.
   */
  jobMs: 120_000,
  /** How long a child may take to load Node and libvips, which a busy machine slows. */
  startMs: 15_000,
  /** How long a child that answered may take to exit on its own before it is ended. */
  exitMs: 2_000,
  /**
   * What a job's memory leaves the rest of the container, beside the server
   * as it is when the job starts. The job's limit counts the child's
   * writable memory, which the kernel cannot reclaim, so this covers what
   * else it cannot: the child's own before its job (46 MiB measured with
   * libvips loaded), the image's health check, a Node process of about 30
   * MiB every 30 s, the kernel's own memory for them, and about 100 MiB for
   * the server to grow while the job runs. Code and other file pages, about
   * 150 MiB across the processes, the kernel reclaims when it must.
   */
  headroomBytes: 200 * 1024 * 1024,
} as const;

/**
 * The memory the server's container may use: its cgroup's limit, v2 or v1,
 * or the machine's memory where none is set.
 */
export function memoryLimitBytes(read: (path: string) => string = (path) => readFileSync(path, "utf8")): number {
  const machine = totalmem();
  for (const path of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    let text: string;
    try {
      text = read(path).trim();
    } catch {
      continue;
    }
    // v2 writes "max" for no limit, and v1 a number past any machine's memory.
    return /^\d+$/.test(text) ? Math.min(Number(text), machine) : machine;
  }
  return machine;
}

/**
 * A job's memory: what the container has left beside the server's own
 * process as it is now, less the headroom. The child holds its private
 * writable memory to this over what it holds before its job, which is
 * more than its resident memory can grow, so the container cannot run out
 * because of a decode. With the server at the size measured with every
 * room full (server/rooms/previews.memory.itest.ts), this still leaves the
 * decode its budget (shared/imagePixels.ts).
 */
export function decodeMemoryBytes(limitBytes: number, serverBytes: number, headroomBytes: number = DECODER.headroomBytes): number {
  return Math.max(0, Math.floor(limitBytes - serverBytes - headroomBytes));
}

/** The child's environment variable that carries its job's memory, in bytes. */
export const DECODE_MEMORY_ENV = "DECODE_MEMORY_BYTES";

/** The part of a ChildProcess the decoder uses, so a test can stand in for one. */
export type DecoderChild = {
  readonly pid?: number | undefined;
  send(message: DecoderRequest, callback: (err: Error | null) => void): boolean;
  kill(signal: NodeJS.Signals): boolean;
  on(event: "message", listener: (message: DecoderMessage) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
};

export type DecoderLog = (level: "warn" | "error", msg: string, extra?: Record<string, unknown>) => void;

export type DecoderOptions = {
  /** The child's module, for tests that need one that crashes or hangs. */
  entry?: URL;
  /** Starts a child with its environment, for tests that drive its events by hand. */
  spawn?: (entryPath: string, env: NodeJS.ProcessEnv) => DecoderChild;
  /** Where each job's temporary directory is made: the system's by default. */
  scratchDir?: string;
  jobMs?: number;
  startMs?: number;
  exitMs?: number;
  /** Each job's memory in bytes, asked as the job starts: decodeMemoryBytes by default. */
  memoryBytes?: () => number;
  log?: DecoderLog;
};

const ENTRY = new URL("./decoder.child.ts", import.meta.url);

/**
 * What the child inherits: what Windows needs to start a process, and
 * PATH. None of the server's secrets, which a decoder has no use for, and
 * no NODE_OPTIONS. Its temporary directory is its job's own.
 *
 * glibc's allocator is held to one pool (MALLOC_ARENA_MAX). With a pool
 * for each thread, memory libvips freed after one variant often stayed in
 * another thread's pool, so the next variant took more, and one job's
 * peak varied from run to run: measured on Linux, a wide PNG made as a map
 * peaked anywhere from 490 to 680 MiB, and at 300 MiB every time with one
 * pool. The decoder runs one libvips thread, so the pool costs it no
 * speed worth measuring. Other platforms ignore the variable.
 */
const KEPT_ENV = ["PATH", "SystemRoot", "windir"];

export function decoderEnv(scratch: string, from: NodeJS.ProcessEnv = process.env, memoryBytes?: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of KEPT_ENV) if (from[name] !== undefined) env[name] = from[name];
  if (memoryBytes !== undefined) env[DECODE_MEMORY_ENV] = String(memoryBytes);
  // TMPDIR on Linux and macOS, TMP and TEMP on Windows.
  return { ...env, TMPDIR: scratch, TMP: scratch, TEMP: scratch, MALLOC_ARENA_MAX: "1" };
}

function forkChild(entryPath: string, env: NodeJS.ProcessEnv): DecoderChild {
  return fork(entryPath, [], {
    // None of the server's own flags: --watch in development, a test runner's.
    execArgv: [],
    env,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    windowsHide: true,
  });
}

/** One structured line, as the server's logger writes them, for a decoder that has none of its own. */
function consoleLog(level: "warn" | "error", msg: string, extra: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level: level === "error" ? 50 : 40, time: Date.now(), msg, ...extra });
  if (level === "error") console.error(line);
  else console.warn(line);
}

const busy = () => new AssetError(503, "busy", { retryAfter: 5 });

export class ImageDecoder {
  readonly jobMs: number;
  readonly startMs: number;
  readonly exitMs: number;
  readonly scratchDir: string;
  #entryPath: string;
  #spawn: (entryPath: string, env: NodeJS.ProcessEnv) => DecoderChild;
  #log: DecoderLog;
  #memoryBytes: () => number;
  #current: { child: DecoderChild; gone: Promise<void>; end: (err: Error) => void; working: boolean } | null = null;
  #closed = false;
  #warnedOom = false;
  #warnedMemory = false;
  /** Children started so far. */
  started = 0;
  /** Whether the last child to start raised its OOM score, as it said when it was ready. */
  oomScoreRaised: boolean | undefined;
  /** Whether the last child to start held its memory to its job's, as it said when it was ready. */
  memoryCapped: boolean | undefined;

  constructor(opts: DecoderOptions = {}) {
    this.jobMs = opts.jobMs ?? DECODER.jobMs;
    this.startMs = opts.startMs ?? DECODER.startMs;
    this.exitMs = opts.exitMs ?? DECODER.exitMs;
    this.scratchDir = opts.scratchDir ?? tmpdir();
    this.#entryPath = fileURLToPath(opts.entry ?? ENTRY);
    this.#spawn = opts.spawn ?? forkChild;
    this.#log = opts.log ?? consoleLog;
    this.#memoryBytes = opts.memoryBytes ?? (() => decodeMemoryBytes(memoryLimitBytes(), process.memoryUsage().rss));
  }

  /** The pid of the child of the job in flight, from its start, or undefined between jobs. */
  get pid(): number | undefined {
    return this.#current?.child.pid;
  }

  /** The same pid once the child is ready and has the job. */
  get workingPid(): number | undefined {
    return this.#current?.working ? this.#current.child.pid : undefined;
  }

  /** A failed job's variants are removed here too, since a child that died or was ended never removed its own. */
  async processImage(src: string, kind: AssetKind, tmpDir: string): Promise<ProcessedVariant[]> {
    const token = randomUUID();
    try {
      return (await this.run({ op: "process", src, kind, tmpDir, token })) as ProcessedVariant[];
    } catch (err) {
      await removeFiles(KINDS[kind].variants.map(({ name }) => variantTempPath(tmpDir, token, name)));
      throw err;
    }
  }

  /** The image's size as drawn, after the EXIF turn every variant gets, from its header alone. */
  uprightSize(src: string): Promise<{ width: number; height: number }> {
    return this.run({ op: "size", src }) as Promise<{ width: number; height: number }>;
  }

  /**
   * Runs one job in a new child and answers once that child is gone, so no
   * two children ever hold memory at once. The ProcessingQueue sends one
   * job at a time. A child that dies or runs past the limit fails its job
   * as an image the server could not read. One that never starts fails it
   * as busy, since the image was never looked at. That includes a fork
   * that throws, as Node's does for most errors starting a process, such
   * as ENOMEM when memory runs short.
   */
  async run(job: DecodeJob): Promise<unknown> {
    if (this.#closed) throw busy();
    if (this.#current) throw new Error("the image decoder runs one job at a time");
    // Made and removed at once, so the child starts in the turn its job is asked for and the job answers with its directory gone.
    // libvips leaves the directory empty unless its child was ended, so each is a call or two.
    let scratch: string;
    try {
      scratch = mkdtempSync(join(this.scratchDir, "decode-"));
    } catch (err) {
      this.#log("error", "the image decoder's temporary directory could not be made", { err: err instanceof Error ? err.message : String(err) });
      throw busy();
    }
    try {
      return await this.#runIn(job, scratch);
    } finally {
      try {
        rmSync(scratch, { recursive: true, force: true });
      } catch {
        // Windows can hold an ended process's file open for a moment, so the removal is tried again, off the event loop.
        await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((err: unknown) => {
          this.#log("warn", "the image decoder's temporary directory could not be removed", { err: err instanceof Error ? err.message : String(err) });
        });
      }
    }
  }

  async #runIn(job: DecodeJob, scratch: string): Promise<unknown> {
    this.started++;
    const memoryBytes = this.#memoryBytes();
    let child: DecoderChild;
    try {
      child = this.#spawn(this.#entryPath, decoderEnv(scratch, process.env, memoryBytes));
    } catch (err) {
      this.#log("error", "the image decoder could not be started", { err: err instanceof Error ? err.message : String(err) });
      throw busy();
    }
    let exited = false;
    const gone = new Promise<void>((resolve) => {
      child.once("exit", () => {
        exited = true;
        resolve();
      });
      // Every error, not only the first: one with no listener would end the server. A child that could not be spawned has no process to exit.
      child.on("error", (err) => {
        this.#log("error", "the image decoder could not be started or signalled", { err: err.message });
        if (child.pid === undefined) {
          exited = true;
          resolve();
        }
      });
    });
    let end!: (err: Error) => void;
    const answer = new Promise<unknown>((resolve, reject) => {
      let settled = false;
      let ready = false;
      let timer: NodeJS.Timeout | undefined;
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        finish();
      };
      // Whatever ends a job early ends its child too: one that hangs, or never said it was ready, holds no memory after.
      end = (err) => {
        settle(() => reject(err));
        if (!exited) child.kill("SIGKILL");
      };
      timer = setTimeout(() => {
        this.#log("error", "the image decoder did not start in time", { startMs: this.startMs });
        end(busy());
      }, this.startMs);
      child.on("message", (message: DecoderMessage) => {
        if (settled) return;
        if (message.t === "ready") {
          if (ready) return;
          ready = true;
          this.oomScoreRaised = message.oomScoreRaised;
          this.memoryCapped = message.memoryCapped;
          if (process.platform === "linux" && !message.oomScoreRaised && !this.#warnedOom) {
            this.#warnedOom = true;
            this.#log("warn", "the image decoder could not raise its OOM score, so the kernel may end the server first when memory runs out");
          }
          if (process.platform === "linux" && !message.memoryCapped && !this.#warnedMemory) {
            this.#warnedMemory = true;
            this.#log("warn", "the image decoder could not hold its memory to its budget (is prlimit installed?), so a decode may run the container out of memory");
          }
          clearTimeout(timer);
          timer = setTimeout(() => {
            this.#log("warn", "the image decoder ran past its time limit and was ended, which refused the image", { jobMs: this.jobMs });
            end(new AssetError(422, "bad_image"));
          }, this.jobMs);
          if (this.#current) this.#current.working = true;
          child.send({ job }, (err) => {
            if (err) end(new AssetError(422, "bad_image", { cause: err }));
          });
        } else if (!ready) {
          end(new Error("the image decoder answered before it was ready"));
        } else if (message.t === "done") {
          settle(() => resolve(message.value));
        } else {
          if (message.failure.kind === "memory") {
            this.#log("warn", "the image decoder ran out of the memory its job may have, which refused the image", { memoryMiB: Math.round(memoryBytes / 1048576) });
          }
          settle(() => reject(errorOf(message.failure)));
        }
      });
      void gone.then(() => {
        if (settled) return;
        if (ready) this.#log("warn", "the image decoder ended during a job, which refused the image");
        else this.#log("error", "the image decoder ended before it was ready");
        end(ready ? new AssetError(422, "bad_image") : busy());
      });
    });
    this.#current = { child, gone, end: (err) => end(err), working: false };
    try {
      return await answer;
    } finally {
      if (!exited) await this.#ended(child, gone);
      this.#current = null;
    }
  }

  /** Ends a job in flight as busy, as the server is stopping, and refuses every job after. */
  async close(): Promise<void> {
    this.#closed = true;
    const current = this.#current;
    if (!current) return;
    current.end(busy());
    await current.gone;
  }

  /** A child that answered exits on its own. One that did not, or lingers, is ended. */
  async #ended(child: DecoderChild, gone: Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const lingered = new Promise<"linger">((resolve) => (timer = setTimeout(() => resolve("linger"), this.exitMs)));
    if ((await Promise.race([gone, lingered])) === "linger") {
      child.kill("SIGKILL");
      await gone;
    }
    clearTimeout(timer);
  }
}
