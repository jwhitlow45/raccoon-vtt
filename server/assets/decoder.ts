import { fork } from "node:child_process";
import { createServer } from "node:net";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
 * child holds its own memory to what the container has left beside
 * everything else in it (jobMemoryBytes), so an allocation past that fails
 * in the child and refuses the image, and the server ends it at a time
 * limit. Either way that image alone is refused, and the next job has a
 * child of its own.
 *
 * The container itself must never run out of memory because of a decode.
 * The child raises its own OOM score, so the kernel would end it first,
 * but which process the kernel ends after an out-of-memory kill cannot be
 * relied on. So the child's memory is held below what the container has
 * left, and while a job runs the server reads the container's memory and
 * ends the job before the container reaches its limit for any other
 * reason, such as a second decoder or the server's own growth.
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

/** `vmDataBytes` is the child's private writable memory as its limit was set, which the limit counts from. */
export type DecoderMessage = { t: "ready"; oomScoreRaised: boolean; memoryCapped: boolean; vmDataBytes?: number } | { t: "done"; value: unknown } | { t: "failed"; failure: DecodeFailure };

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

/**
 * A failed job's failure, read once more where the child held its memory:
 * a refusal as unreadable of an image whose pixels can be read at all
 * (`readable`, process.ts decodesAtAll) is memory running out, which a
 * loader, libwebp's for one, can word as data it could not read. The
 * second read runs only on that failure, after the job's memory is freed.
 */
export async function failureAfter(err: unknown, capped: boolean, readable: () => Promise<boolean>): Promise<DecodeFailure> {
  const failure = failureOf(err);
  if (capped && failure.kind === "refusal" && failure.code === "bad_image" && (await readable())) return { kind: "memory" };
  return failure;
}

/**
 * The memory a job had, and the limit and source it was read from, with
 * what a server at rest would leave it (restingJobBytes): the room every
 * limit leaves beside what others under it use (`capacityBytes`, the
 * limit's own where none is set), and, where the decoder runs beside the
 * server, its process's own memory as the job was refused (`processBytes`).
 */
export type JobMemory = { memoryBytes: number; limitBytes: number; source: MemoryReading["source"]; capacityBytes?: number; processBytes?: number };

/**
 * A job refused for want of memory, answered as an image the server cannot
 * read, in words that say to save it smaller (image_size with no format or
 * limit), which is what lets it through. It keeps the memory the job had
 * for the server's own use, such as an import's choice to stop or skip
 * (refusedForLoad). The answer carries only the status and code. Without a
 * reading, off Linux, the job had no memory set.
 */
export class MemoryRefusal extends AssetError {
  readonly job: JobMemory | undefined;
  constructor(job: JobMemory | undefined) {
    super(422, "image_size");
    this.job = job;
  }
}

function errorOf(failure: DecodeFailure, job: JobMemory | undefined): Error {
  if (failure.kind === "refusal") return new AssetError(failure.status, failure.code, failure.extra ? { extra: failure.extra } : {});
  if (failure.kind === "memory") return new MemoryRefusal(job);
  return new Error(`the image decoder failed: ${failure.message}`);
}

const MiB = 1024 * 1024;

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
   * What a job's memory leaves the rest of the container, beside what the
   * kernel could not reclaim in it as the job starts (memoryReader). The
   * child's limit counts its private writable memory from what it holds
   * once libvips is loaded (decoder.child.ts), so this covers what is
   * charged beside the job's own growth: the child's resident memory then
   * (about 47 MiB, measured with libvips loaded), the image's health
   * check, a Node process of about 30 MiB every 30 s, the kernel's memory
   * for them, and the server's and the kernel's growth while the job runs,
   * which the watchdog below holds clear of the limit.
   */
  headroomBytes: 200 * MiB,
  /**
   * How often the container's memory is read while a job runs, and how
   * close to the limit it may come. Past the margin the job's child is
   * ended and the upload is answered busy, to be asked again: the server or
   * something else beside the job grew into the headroom, which the image is
   * not to blame for. Measured on Linux in the 1,536 MiB container, the
   * fastest rise beside a decode was the health check's Node process
   * starting, 48 MiB within 50 ms, and a burst of 40 sockets taking a large
   * room's snapshot without reading it added 72 MiB over seconds. A child
   * holding 1.3 GiB gave it back 16 ms after it was killed. So a rise seen
   * at one reading is answered before the next could add the margin. Each
   * reading is two small files, a fraction of a millisecond.
   */
  watchMs: 50,
  watchMarginBytes: 64 * MiB,
  /**
   * How long a job waits for the container's decode slot while another
   * process holds it (decodeSlot), before it is answered busy.
   */
  slotWaitMs: 30_000,
  /**
   * The least memory a job starts with. With less the container, or the
   * machine where no cgroup sets a limit, is too full for the server's own
   * work, and the upload is answered busy rather than refused as an image
   * too large to read.
   */
  minimumJobBytes: 64 * MiB,
  /**
   * The most a server at rest holds in its container beside a job: the
   * server with no room loaded, measured at 148 to 151 MiB of what the
   * kernel could not reclaim in the 1,536 MiB container, rounded up. A job
   * refused for memory with at least what such a server leaves, beside the
   * import and what others under a shared limit use (restingJobBytes),
   * would be refused again however quiet the server was. Rounded up, a
   * refusal counts as one a quieter server could pass less often. The
   * server's own share is an estimate: one that has grown since it started
   * can leave a job less than it assumes, and then an image no quiet server
   * could read still stops the import until the server restarts.
   */
  restingBytes: 200 * MiB,
  /**
   * The least an import holds beside a server at rest: an admin import's
   * own Node process, about 50 MiB as the decoder's child is once loaded,
   * rounded up. The site's import runs in the server, whose own memory
   * cannot be told from its rooms', so this is its share too. An admin
   * import's process is measured as an image is refused (processBytes), and
   * counts for more when it has grown with a large backup.
   */
  importBytes: 56 * MiB,
} as const;

export type ReadText = (path: string) => string;
const readText: ReadText = (path) => readFileSync(path, "utf8");

/**
 * The memory limit that binds this process, and what the kernel could not
 * reclaim under it: all it charges there less the file pages it can drop
 * when it must. Shared memory and pages still being written are not among
 * those, since without swap they have nowhere to go.
 *
 * Under cgroups, `capacityBytes` is the most the process's own cgroup could
 * hold under every limit that holds it, each limit less what others under
 * it use now, such as a pod's other containers under the pod's limit. Their
 * use is kept when a server at rest is reckoned (restingJobBytes), since
 * the server cannot know their rest, as it cannot know the machine's.
 */
export type MemoryReading = { limitBytes: number; usedBytes: number; source: "cgroup" | "machine"; capacityBytes?: number };

/** A cgroup's memory files, and the limit set there. */
export type MemoryCgroup = { dir: string; version: 1 | 2; limitBytes: number };

/** v1 writes a number past any machine's memory for no limit, v2 writes "max". */
const NO_LIMIT = 2 ** 60;

function limitIn(read: ReadText, path: string): number | null {
  try {
    const text = read(path).trim();
    return /^\d+$/.test(text) && Number(text) < NO_LIMIT ? Number(text) : null;
  } catch {
    return null;
  }
}

/**
 * The cgroups whose memory limits hold this process: its own cgroup and
 * each ancestor the mount shows that sets one, from the path
 * /proc/self/cgroup names. A container with a cgroup namespace of its own
 * sees its cgroup as the root, but one run in the host's, a systemd unit's
 * MemoryMax or a pod's limit set it on a cgroup above the process's own.
 * Which binds is the one with the least room left, which a reading finds
 * (memoryReader): a larger limit shared with siblings can be the nearer to
 * full. cgroup v2 first, then v1's memory controller. Empty where none
 * sets one.
 */
export function memoryCgroups(read: ReadText = readText): MemoryCgroup[] {
  return cgroupChain(read)?.limited ?? [];
}

/** The cgroups that set limits on this process (memoryCgroups), and its own cgroup in the same hierarchy, which may set none. */
type CgroupChain = { own: { dir: string; version: 1 | 2 }; limited: MemoryCgroup[] };

function cgroupChain(read: ReadText): CgroupChain | null {
  let lines: string[];
  try {
    lines = read("/proc/self/cgroup").split("\n");
  } catch {
    return null;
  }
  const hierarchies: { version: 1 | 2; root: string; file: string; path: string }[] = [];
  for (const line of lines) {
    const m = /^\d+:([^:]*):(\/.*)$/.exec(line.trim());
    if (!m) continue;
    if (m[1] === "") hierarchies.push({ version: 2, root: "/sys/fs/cgroup", file: "memory.max", path: m[2]! });
    else if (m[1]!.split(",").includes("memory")) hierarchies.push({ version: 1, root: "/sys/fs/cgroup/memory", file: "memory.limit_in_bytes", path: m[2]! });
  }
  hierarchies.sort((a, b) => b.version - a.version);
  for (const { version, root, file, path } of hierarchies) {
    const parts = path.split("/").filter((part) => part !== "" && part !== "..");
    const limited: MemoryCgroup[] = [];
    for (let depth = parts.length; depth >= 0; depth--) {
      const dir = [root, ...parts.slice(0, depth)].join("/");
      const limitBytes = limitIn(read, `${dir}/${file}`);
      if (limitBytes !== null) limited.push({ dir, version, limitBytes });
    }
    if (limited.length > 0) return { own: { dir: [root, ...parts].join("/"), version }, limited };
  }
  return null;
}

function statOf(text: string): (key: string) => number {
  const values = new Map<string, number>();
  for (const line of text.split("\n")) {
    const [key, value] = line.split(" ");
    if (key && value !== undefined) values.set(key, Number(value));
  }
  return (key) => values.get(key) ?? 0;
}

/** What the kernel could not reclaim in the cgroup now. One it cannot read counts as full, so nothing starts or runs on a guess. */
export function cgroupUsedBytes(cgroup: MemoryCgroup, read: ReadText = readText): number {
  try {
    if (cgroup.version === 2) {
      const current = Number(read(`${cgroup.dir}/memory.current`).trim());
      const stat = statOf(read(`${cgroup.dir}/memory.stat`));
      const droppable = stat("file") - stat("shmem") - stat("file_dirty") - stat("file_writeback");
      if (!Number.isFinite(current)) return cgroup.limitBytes;
      return current - Math.max(0, droppable);
    }
    const usage = Number(read(`${cgroup.dir}/memory.usage_in_bytes`).trim());
    const stat = statOf(read(`${cgroup.dir}/memory.stat`));
    const droppable = stat("total_cache") - stat("total_shmem") - stat("total_dirty") - stat("total_writeback");
    if (!Number.isFinite(usage)) return cgroup.limitBytes;
    return usage - Math.max(0, droppable);
  } catch {
    return cgroup.limitBytes;
  }
}

/** The machine's memory, where no cgroup sets a limit: all of it, and what is not available. */
function machineReading(read: ReadText): MemoryReading | null {
  try {
    const info = read("/proc/meminfo");
    const kib = (key: string) => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, "m").exec(info)?.[1]);
    const total = kib("MemTotal");
    const available = kib("MemAvailable");
    if (!(total > 0) || !(available >= 0)) return null;
    return { limitBytes: total * 1024, usedBytes: Math.max(0, total - available) * 1024, source: "machine" };
  } catch {
    return null;
  }
}

/**
 * Reads the memory a job's limit and its watchdog go by, on Linux: of the
 * cgroups that hold this process (memoryCgroups, found once), the one with
 * the least room left as it is read, or the machine's where none sets a
 * limit below the machine's memory. Null on other systems, whose decoder
 * holds no limit.
 */
export function memoryReader(read: ReadText = readText, platform: NodeJS.Platform = process.platform): () => MemoryReading | null {
  if (platform !== "linux") return () => null;
  let chain: CgroupChain | null | undefined;
  return () => {
    if (chain === undefined) {
      const machine = machineReading(read);
      const found = cgroupChain(read);
      // A cgroup's limit past the machine's memory binds nothing: the machine's does.
      const limited = found?.limited.filter((cgroup) => machine === null || cgroup.limitBytes < machine.limitBytes) ?? [];
      chain = found && limited.length > 0 ? { own: found.own, limited } : null;
    }
    if (chain === null) return machineReading(read);
    const { own } = chain;
    const readings = chain.limited.map((cgroup) => ({ cgroup, usedBytes: cgroupUsedBytes(cgroup, read) }));
    let least = readings[0]!;
    for (const reading of readings) {
      if (reading.cgroup.limitBytes - reading.usedBytes < least.cgroup.limitBytes - least.usedBytes) least = reading;
    }
    // A limit of 0 makes an own cgroup that cannot be read count as holding nothing, so all an ancestor holds counts
    // as others', and a refusal under it as the image's, as one under the machine's memory is.
    const ownUsed = readings.find(({ cgroup }) => cgroup.dir === own.dir)?.usedBytes ?? cgroupUsedBytes({ ...own, limitBytes: 0 }, read);
    const others = (cgroup: MemoryCgroup, usedBytes: number) => (cgroup.dir === own.dir ? 0 : Math.max(0, usedBytes - ownUsed));
    const capacityBytes = Math.min(...readings.map(({ cgroup, usedBytes }) => cgroup.limitBytes - others(cgroup, usedBytes)));
    return { limitBytes: least.cgroup.limitBytes, usedBytes: least.usedBytes, source: "cgroup", capacityBytes };
  };
}

/**
 * This process's own anonymous resident memory, on Linux, or null: what
 * stays charged to its cgroup while it lives, whatever the kernel reclaims.
 */
export function processMemoryBytes(read: ReadText = readText): number | null {
  try {
    const kib = /^RssAnon:\s+(\d+) kB$/m.exec(read("/proc/self/status"))?.[1];
    return kib === undefined ? null : Number(kib) * 1024;
  } catch {
    return null;
  }
}

/**
 * A job's memory: what the binding limit leaves beside what the kernel
 * could not reclaim as the job starts, less the headroom. The child holds
 * its private writable memory to this over what it holds once libvips is
 * loaded (decoder.child.ts), about 410 MiB measured, of which about 47 is
 * resident: the rest is V8's reserved code range (255 MiB) and 8 MiB of
 * stack for each thread, address space that holds compiled code and stack
 * frames, which the decoder's few lines of JavaScript and libvips's
 * threads keep to a few MiB whatever the image. So its resident memory can
 * grow by this and no more, and the container keeps the headroom for the
 * rest. With every room full (server/rooms/previews.memory.itest.ts), this
 * still leaves a decode its budget (shared/imagePixels.ts).
 */
export function jobMemoryBytes(reading: MemoryReading, headroomBytes: number = DECODER.headroomBytes): number {
  return Math.max(0, Math.floor(reading.limitBytes - reading.usedBytes - headroomBytes));
}

/**
 * A job's memory on a server at rest (DECODER.restingBytes) beside the
 * import, the larger of its least share (DECODER.importBytes) and its
 * process as measured, under every limit less what others under it use.
 */
export function restingJobBytes(job: Pick<JobMemory, "limitBytes" | "capacityBytes" | "processBytes">): number {
  const usedBytes = DECODER.restingBytes + Math.max(DECODER.importBytes, job.processBytes ?? 0);
  return jobMemoryBytes({ limitBytes: job.capacityBytes ?? job.limitBytes, usedBytes, source: "cgroup" });
}

/**
 * Whether a refusal is for want of memory a quieter server could give: a
 * job held under a cgroup's limit with less than a server at rest gives
 * one. A job refused with as much, or one under the machine's memory,
 * which other programs share and whose rest the server cannot know, or
 * with no limit read at all, would be refused again, so it is the image's.
 */
export function refusedForLoad(err: unknown): boolean {
  if (!(err instanceof MemoryRefusal) || err.job?.source !== "cgroup") return false;
  return err.job.memoryBytes < restingJobBytes(err.job);
}

/** How often a job asks again for the decode slot another process holds. */
const SLOT_POLL_MS = 100;

/**
 * Holds a decode slot until the answer is called, or answers null while
 * another process holds it. Every process that decodes for one asset
 * folder takes that folder's slot first (decodeSlotName): the server, and
 * an admin import run beside it in its container (scripts/admin.ts), which
 * share the folder and the container's memory. A job's memory is what the container has
 * left as it starts (jobMemoryBytes), which counts a decode already running
 * only as far as it has grown so far, and a decode's memory rose by up to
 * 300 MiB within a tenth of a second, measured on Linux, faster than the
 * watchdog reads. So two decodes never run at once.
 *
 * The slot is an abstract Unix socket's name. The kernel frees it when its
 * holder ends, however it ends, so no lock is ever left behind, and each
 * container has names of its own, in its own network namespace, which is
 * what keeps other programs from the slot (decodeSlotName). Linux
 * only: elsewhere the decoder holds no memory limit, and each server's
 * queue alone holds one job at a time. A socket that cannot be made for any
 * other reason leaves the decode unguarded rather than stopped.
 *
 * The socket is only a name: it takes no connection, and closes any that
 * reaches it, so nothing keeps a holder's file descriptors or keeps an
 * admin import running once it is done. An error after it listens, such as
 * a refused connection, is the socket's own and never the decode's.
 */
export function decodeSlot(name: string): Promise<(() => void) | null> {
  if (process.platform !== "linux") return Promise.resolve(() => undefined);
  return new Promise((resolve) => {
    const holder = createServer((socket) => socket.destroy());
    holder.maxConnections = 0;
    holder.once("error", (err: NodeJS.ErrnoException) => resolve(err.code === "EADDRINUSE" ? null : () => undefined));
    holder.listen({ path: `\0${name}` }, () => {
      holder.on("error", () => undefined);
      holder.unref();
      resolve(() => holder.close());
    });
  });
}

/**
 * The decode slot's name for an asset folder, under the server's secret
 * key: the processes that share a folder share a container and its key
 * (the server, and scripts/admin.ts, which loads the same configuration),
 * so they share one slot, while servers with another folder or key, and
 * test runs, each with a folder of its own, never wait on each other. The
 * key keeps slots apart, not hidden: any process in the same network
 * namespace can read a bound abstract socket's name (/proc/net/unix), and
 * an abstract socket has no owner or permissions, so such a process could
 * hold the slot and make every decode wait. The container's own network
 * namespace is what keeps other programs out. An abstract socket's name
 * holds at most 107 bytes, so the folder goes in as a hash.
 */
export function decodeSlotName(assetDir: string, secretKey: Buffer): string {
  return `raccoon-vtt-decode-${createHmac("sha256", secretKey).update(assetDir).digest("hex").slice(0, 32)}`;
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
  /** The container's memory, read as each job starts and through it: memoryReader by default. */
  memory?: () => MemoryReading | null;
  /**
   * This process's own memory (processMemoryBytes), read as a job is
   * refused for memory, where the process runs beside the server, as an
   * admin import does: a server at rest still holds it beside the next job
   * (restingJobBytes). None in the server, whose own memory holds its rooms.
   */
  processMemory?: () => number | null;
  /** The watchdog's interval, for tests that drive it. */
  watchMs?: number;
  /** The decode slot every process decoding for the same asset folder shares (decodeSlotName). None: this decoder's queue alone. */
  slotName?: string;
  /** Takes the decode slot, or answers null while another process holds it, for tests that drive it: decodeSlot(slotName) by default. */
  slot?: () => Promise<(() => void) | null>;
  slotWaitMs?: number;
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

const memoryLog = (reading: MemoryReading) => ({ usedMiB: Math.round(reading.usedBytes / MiB), limitMiB: Math.round(reading.limitBytes / MiB) });

export class ImageDecoder {
  readonly jobMs: number;
  readonly startMs: number;
  readonly exitMs: number;
  readonly scratchDir: string;
  #entryPath: string;
  #spawn: (entryPath: string, env: NodeJS.ProcessEnv) => DecoderChild;
  #log: DecoderLog;
  #memory: () => MemoryReading | null;
  #processMemory: (() => number | null) | undefined;
  readonly watchMs: number;
  #current: { child: DecoderChild; gone: Promise<void>; end: (err: Error) => void; working: boolean } | null = null;
  #closed = false;
  #running = false;
  #slot: () => Promise<(() => void) | null>;
  readonly slotWaitMs: number;
  /** The decode slot's name (decodeSlotName), shared by every decoder for one asset folder, or none for a decoder alone. */
  readonly slotName: string | undefined;
  #warnedOom = false;
  #warnedMemory = false;
  #warnedNoLimit = false;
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
    this.#memory = opts.memory ?? memoryReader();
    this.#processMemory = opts.processMemory;
    this.watchMs = opts.watchMs ?? DECODER.watchMs;
    this.slotName = opts.slotName;
    const slotName = opts.slotName;
    this.#slot = opts.slot ?? (slotName === undefined ? async () => () => undefined : () => decodeSlot(slotName));
    this.slotWaitMs = opts.slotWaitMs ?? DECODER.slotWaitMs;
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
    if (this.#running) throw new Error("the image decoder runs one job at a time");
    this.#running = true;
    try {
      const release = await this.#takeSlot();
      try {
        return await this.#runInScratch(job);
      } finally {
        release();
      }
    } finally {
      this.#running = false;
    }
  }

  /** Waits for the container's decode slot (decodeSlot), and answers busy if another process holds it past slotWaitMs. */
  async #takeSlot(): Promise<() => void> {
    const deadline = Date.now() + this.slotWaitMs;
    for (;;) {
      const release = await this.#slot();
      if (release) return release;
      if (this.#closed || Date.now() >= deadline) {
        this.#log("warn", "another process in the container was decoding an image, so the upload was asked to try again");
        throw busy();
      }
      await new Promise((resolve) => setTimeout(resolve, SLOT_POLL_MS));
    }
  }

  async #runInScratch(job: DecodeJob): Promise<unknown> {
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
    const reading = this.#memory();
    const memoryBytes = reading ? jobMemoryBytes(reading) : undefined;
    if (reading?.source === "machine" && !this.#warnedNoLimit) {
      this.#warnedNoLimit = true;
      this.#log("warn", "no cgroup sets a memory limit for the server, so the image decoder holds its memory to what the machine has available");
    }
    if (reading && memoryBytes !== undefined && memoryBytes < DECODER.minimumJobBytes) {
      const short = reading.source === "cgroup" ? "the container" : "the machine";
      this.#log("warn", `${short} had too little memory left to start an image's decode, so the upload was asked to try again`, memoryLog(reading));
      throw busy();
    }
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
      let vmDataBytes: number | undefined;
      // Under a cgroup's limit, the container's memory is read through the job, from the child's start. Past the
      // margin, the job ends as busy: what grew is the server or something beside it, not this image.
      const watch =
        reading?.source === "cgroup"
          ? setInterval(() => {
              const now = this.#memory();
              if (now && now.usedBytes >= now.limitBytes - DECODER.watchMarginBytes) {
                this.#log("warn", "the container's memory came near its limit while an image was decoded, so the decode was ended and the upload asked to try again", memoryLog(now));
                end(busy());
              }
            }, this.watchMs)
          : undefined;
      watch?.unref();
      const settle = (finish: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(watch);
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
          vmDataBytes = message.vmDataBytes;
          // Every reading is Linux's: elsewhere the child holds no limit, and nothing is said.
          if (reading && !message.oomScoreRaised && !this.#warnedOom) {
            this.#warnedOom = true;
            this.#log("warn", "the image decoder could not raise its OOM score, so the kernel may end the server first when memory runs out");
          }
          if (reading && !message.memoryCapped) {
            // Under a cgroup's limit an unheld decode could take the container to it, so no job runs without one.
            if (reading.source === "cgroup") {
              this.#log("error", "the image decoder could not hold its memory to its job's (is prlimit installed?), so the decode was ended and the upload asked to try again");
              end(busy());
              return;
            }
            if (!this.#warnedMemory) {
              this.#warnedMemory = true;
              this.#log("warn", "the image decoder could not hold its memory to its job's (is prlimit installed?), so a decode may run the machine out of memory");
            }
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
            this.#log("warn", "the image decoder ran out of the memory its job may have, which refused the image", {
              ...(memoryBytes === undefined ? {} : { memoryMiB: Math.round(memoryBytes / MiB) }),
              ...(vmDataBytes === undefined ? {} : { vmDataMiB: Math.round(vmDataBytes / MiB) }),
            });
          }
          settle(() => reject(errorOf(message.failure, message.failure.kind === "memory" && reading && memoryBytes !== undefined ? this.#jobMemory(reading, memoryBytes) : undefined)));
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

  /** A refused job's memory, with this process's own read now, as the job is refused, since an import grows as it reads its backup. */
  #jobMemory(reading: MemoryReading, memoryBytes: number): JobMemory {
    const processBytes = this.#processMemory?.() ?? undefined;
    return {
      memoryBytes,
      limitBytes: reading.limitBytes,
      source: reading.source,
      ...(reading.capacityBytes === undefined ? {} : { capacityBytes: reading.capacityBytes }),
      ...(processBytes === undefined ? {} : { processBytes }),
    };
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
