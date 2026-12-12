import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, statSync } from "node:fs";
import { link, lstat, mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import net from "node:net";
import { join, posix } from "node:path";
import { z } from "zod";
import type { Platform } from "../contract.ts";
import { type ProcessIdentity, stillRunning } from "./processInfo.ts";

/**
 * One supervisor per data folder (docs/design/design-v1-local-app.md 8.1,
 * D-261113-084, 092, 101, 105, 106, D-261211-050).
 *
 * The lock is a socket named by the folder's identity: a named pipe on
 * Windows, which Windows removes when its owner ends, and a Unix socket
 * elsewhere, in a per-user folder no caller's environment can move. A Unix
 * socket outlives a killed owner as a file, so a socket that refuses
 * connections is stale and is replaced, but only by whoever holds the
 * recovery guard: a folder made whole with its owner's record by one
 * rename, which fails while another guard is there. No one but its owner
 * ever renames or removes a guard, so a contender acting on a record it read
 * earlier can never remove a newer owner's guard. A guard whose owner died
 * in the few milliseconds it holds one stays until the DM deletes it.
 *
 * A refusal means stale only because the lock's path never names a socket
 * that is not yet listening. A socket bound at the path would refuse
 * connections until its process called listen, and a process the system
 * paused between the two would look dead to a recovering contender, which
 * would unlink it and take the path, leaving two owners. So each contender
 * listens at a name of its own beside the socket, then links the lock's path
 * to that socket, a step that fails while the path exists. Node unlinks a
 * socket's bound name when its server closes, and that name is only ever the
 * contender's own.
 */

export type LockFailure =
  | { kind: "alreadyRunning" }
  | { kind: "pathTooLong" }
  | { kind: "guardLeft"; path: string }
  | { kind: "guardUnreadable"; path: string };

export type LockOutcome = { ok: true; lock: HeldLock } | { ok: false; error: LockFailure };

/** Points a test can pause at: listening at its own name, or holding the guard or a stale read across another contender's moves. */
export type LockPausePoint = "bound" | "refused" | "guardTaken" | "guardRead" | "listening";

export type LockOptions = {
  platform: Platform;
  self: ProcessIdentity;
  /** How long a busy guard is waited on before the start gives up as already running. */
  waitMs?: number;
  pause?: (point: LockPausePoint) => Promise<void>;
  /**
   * Runs once the socket is ours and answers with our nonce, before the
   * guard goes: the owner record is read and written here (design 8.1).
   * Returning false gives the lock up as already running.
   */
  claim?: () => Promise<boolean>;
  io?: LockIo;
};

// The longest socket path each system takes (sun_path less its terminator).
const SOCKET_PATH_LIMIT: Partial<Record<Platform, number>> = { linux: 107, darwin: 103 };

export type LocationDeps = {
  platform: Platform;
  uid: number;
  home: string;
  /**
   * The per-user folder the lock prefers: /run/user/<uid> on Linux, and on
   * macOS the per-user temp folder, read without trusting $TMPDIR. Tests
   * name another.
   */
  runtimeDir?: () => string | null;
  /** Whether a folder exists, belongs to this user and only they can enter it. */
  ownPrivateDir?: (dir: string) => boolean;
  makeFallbackDir?: (dir: string) => void;
};

function ownPrivateDir(dir: string, uid: number): boolean {
  try {
    const s = lstatSync(dir);
    return s.isDirectory() && s.uid === uid && (s.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function darwinUserTempDir(): string | null {
  try {
    const out = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim();
    return out.length > 0 ? out.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * Where the lock lives. Linux: /run/user/<uid>, the folder logind makes
 * and $XDG_RUNTIME_DIR names, used by its fixed name. macOS: the per-user
 * temp folder a GUI app gets as $TMPDIR. Where neither works, or the path
 * would pass the system's limit, ~/.cache/RaccoonVTT. Never the shared /tmp.
 * Those socket paths join with POSIX separators on any host, so the tests
 * that model Linux and macOS also hold when they run on Windows.
 */
export function lockLocation(hash: string, deps: LocationDeps): { path: string } | { error: "pathTooLong" } {
  const name = `raccoonvtt-${hash}`;
  if (deps.platform === "win32") return { path: `\\\\.\\pipe\\${name}` };
  const limit = SOCKET_PATH_LIMIT[deps.platform] ?? 103;
  const isPrivate = deps.ownPrivateDir ?? ((dir: string) => ownPrivateDir(dir, deps.uid));
  const fits = (dir: string): string | null => {
    const path = posix.join(dir, `${name}.sock`);
    return Buffer.byteLength(path) <= limit ? path : null;
  };
  const preferred = deps.runtimeDir ? deps.runtimeDir() : deps.platform === "linux" ? `/run/user/${deps.uid}` : darwinUserTempDir();
  if (preferred && isPrivate(preferred)) {
    const path = fits(preferred);
    if (path) return { path };
  }
  const fallback = posix.join(deps.home, ".cache", "RaccoonVTT");
  const path = fits(fallback);
  if (!path) return { error: "pathTooLong" };
  (deps.makeFallbackDir ?? ((dir: string) => mkdirSync(dir, { recursive: true, mode: 0o700 })))(fallback);
  if (!isPrivate(fallback)) throw new Error(`${fallback} must belong to this user, with no access for others`);
  return { path };
}

export function guardPath(socketPath: string): string {
  return `${socketPath}.recover`;
}

const GuardRecord = z.object({ pid: z.number().int().positive(), start: z.number().int().nonnegative(), boot: z.string() });
export type GuardRecord = z.infer<typeof GuardRecord>;
export type GuardReading = GuardRecord | "unreadable" | "gone";

/** A socket that listens at a name of its own and answers each connection with its nonce. */
export type Listener = { readonly name: string; close(): Promise<void> };

/** What answers at a path: the line it sends, "refused" for a socket no one listens on, or "gone". */
export type Probe = { answer: string } | "refused" | "gone";

/**
 * How the lock meets the system, one step per call, so a test can run
 * contenders' steps in any order (lock.random.test.ts).
 */
export type LockIo = {
  /** Binds and listens at the name. null when the name is taken. */
  listen(name: string, nonce: string): Promise<Listener | null>;
  probe(path: string): Promise<Probe>;
  /** Gives the listener's socket the path as a second name, in one step. false when the path exists. */
  link(listener: Listener, path: string): Promise<boolean>;
  /** Whether the path names the listener's socket. */
  names(path: string, listener: Listener): Promise<boolean>;
  unlink(path: string): Promise<void>;
  takeGuard(guard: string, self: ProcessIdentity): Promise<boolean>;
  releaseGuard(guard: string): Promise<void>;
  readGuard(guard: string): Promise<GuardReading>;
  stillRunning(record: GuardRecord, platform: Platform): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  now(): number;
};

/** The socket we listen on, named by the lock's path. Each connection gets our nonce, so we can tell our socket from another. */
export class HeldLock {
  readonly path: string;
  private readonly release: () => Promise<void>;

  constructor(path: string, release: () => Promise<void>) {
    this.path = path;
    this.release = release;
  }

  close(): Promise<void> {
    return this.release();
  }
}

function listen(path: string, nonce: string): Promise<Listener | null> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.on("error", () => undefined);
      socket.end(`${nonce}\n`);
    });
    server.once("error", (err: NodeJS.ErrnoException) => {
      // macOS answers EEXIST, not EADDRINUSE, for a bind that races another
      // contender's unlink and bind of the same path. Either way the path is taken.
      if (err.code === "EADDRINUSE" || err.code === "EEXIST") resolve(null);
      else reject(err);
    });
    server.listen(path, () => resolve({ name: path, close: () => new Promise((done) => server.close(() => done())) }));
  });
}

function probe(path: string): Promise<Probe> {
  return new Promise((resolve) => {
    const socket = net.connect(path);
    let data = "";
    let settled = false;
    const done = (value: Probe): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(2000, () => done({ answer: data }));
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      if (data.includes("\n")) done({ answer: data.trim() });
    });
    socket.on("end", () => done({ answer: data.trim() }));
    socket.on("connect", () => undefined);
    socket.on("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      if (err.code === "ECONNREFUSED") done("refused");
      else if (err.code === "ENOENT") done("gone");
      // Anything else (a socket that answered and then broke) is someone there.
      else done({ answer: data.trim() });
    });
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function takeGuard(guard: string, self: ProcessIdentity): Promise<boolean> {
  const staging = `${guard}.${randomBytes(6).toString("hex")}`;
  await mkdir(staging, { mode: 0o700 });
  await writeFile(join(staging, "owner.json"), JSON.stringify({ pid: self.pid, start: self.start, boot: self.boot }));
  try {
    // A rename onto a folder that exists and is not empty fails, so only one contender gets it.
    await rename(staging, guard);
    return true;
  } catch (err) {
    await rm(staging, { recursive: true, force: true });
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOTEMPTY" || code === "EEXIST" || code === "EPERM" || code === "EACCES") return false;
    throw err;
  }
}

/** The owner's own removal: moved aside in one step first, so the path is never an empty folder another rename could take. */
async function releaseGuard(guard: string): Promise<void> {
  const aside = `${guard}.done.${randomBytes(6).toString("hex")}`;
  await rename(guard, aside);
  await rm(aside, { recursive: true, force: true });
}

async function sameFile(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([lstat(a, { bigint: true }), lstat(b, { bigint: true })]);
    return x.dev === y.dev && x.ino === y.ino;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** How a guard is read, so a test can replay a race. */
export type GuardIo = { readRecord: (guard: string) => Promise<string>; exists: (guard: string) => boolean };

const guardIo: GuardIo = {
  readRecord: (guard) => readFile(join(guard, "owner.json"), "utf8"),
  exists: (guard) => {
    try {
      statSync(guard);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw err;
    }
  },
};

/** How many times a guard that is there without its record is read before it counts as unreadable. */
export const GUARD_READS = 3;

/**
 * The guard's owner record. A guard is made whole by one rename, so one
 * found there without its record was swapped between the read and the look:
 * its owner moved it aside, and another contender's took its place. That
 * newer guard is read again at once, a few times at most and never after a
 * wait, and only one that stays without a record is unreadable.
 */
export async function readGuard(guard: string, io: GuardIo = guardIo): Promise<z.infer<typeof GuardRecord> | "unreadable" | "gone"> {
  for (let read = 0; read < GUARD_READS; read++) {
    let text: string;
    try {
      text = await io.readRecord(guard);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return "unreadable";
      let there: boolean;
      try {
        there = io.exists(guard);
      } catch {
        return "unreadable";
      }
      if (!there) return "gone";
      continue;
    }
    try {
      const parsed = GuardRecord.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : "unreadable";
    } catch {
      return "unreadable";
    }
  }
  return "unreadable";
}

const systemIo: LockIo = {
  listen,
  probe,
  async link(listener, path) {
    try {
      await link(listener.name, path);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    }
  },
  names: (path, listener) => sameFile(path, listener.name),
  unlink: (path) =>
    unlink(path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
    }),
  takeGuard,
  releaseGuard,
  readGuard: (guard) => readGuard(guard),
  stillRunning,
  sleep,
  now: () => Date.now(),
};

// Crockford's base32 digits, which have no "o", so a name of our own never spells "sock".
const NAME_DIGITS = "0123456789abcdefghjkmnpqrstvwxyz";

/** A name of a contender's own beside the lock's socket, as long as the socket's, so it fits wherever that does. */
export function ownSocketName(socketPath: string): string {
  const tag = Array.from(randomBytes(4), (b) => NAME_DIGITS[b & 31]).join("");
  return `${socketPath.replace(/\.sock$/, "")}.${tag}`;
}

/** How many names of its own a contender tries, each taken only by a contender listening or killed, before it gives up. */
const OWN_NAME_TRIES = 8;

export async function acquireLock(path: string, opts: LockOptions): Promise<LockOutcome> {
  const io = opts.io ?? systemIo;
  const nonce = randomBytes(16).toString("hex");
  const pause = opts.pause ?? (async () => undefined);
  const claim = opts.claim ?? (async () => true);
  const alreadyRunning: LockOutcome = { ok: false, error: { kind: "alreadyRunning" } };

  // With the path ours: the socket must answer with our own nonce, then the
  // owner record decides. A guard holder lets the guard go only after this.
  const own = async (lock: HeldLock): Promise<LockOutcome> => {
    await pause("listening");
    const answer = await io.probe(path);
    const ours = typeof answer === "object" && answer.answer === nonce;
    const claimed = ours && (await claim());
    return claimed ? { ok: true, lock } : alreadyRunning;
  };

  // Every outcome but ownership lets the lock go, a thrown one included.
  const settle = async (lock: HeldLock, contend: () => Promise<LockOutcome>): Promise<LockOutcome> => {
    let outcome: LockOutcome = alreadyRunning;
    try {
      outcome = await contend();
      return outcome;
    } finally {
      if (!outcome.ok) await lock.close();
    }
  };

  if (opts.platform === "win32") {
    // A pipe vanishes with its owner, so a name in use always has one.
    const pipe = await io.listen(path, nonce);
    if (!pipe) return alreadyRunning;
    const lock = new HeldLock(path, () => pipe.close());
    return settle(lock, () => own(lock));
  }

  let listener: Listener | null = null;
  for (let tries = 0; tries < OWN_NAME_TRIES && !listener; tries++) listener = await io.listen(ownSocketName(path), nonce);
  if (!listener) throw new Error(`no name of its own was free beside ${path}`);
  const mine = listener;
  const lock = new HeldLock(path, async () => {
    // The path goes before the socket stops listening, and only while it names
    // our socket, so no one ever finds it naming us and refusing.
    if (await io.names(path, mine)) await io.unlink(path);
    await mine.close();
  });

  const guard = guardPath(path);
  const deadline = io.now() + (opts.waitMs ?? 5000);
  return settle(lock, async () => {
    await pause("bound");
    for (;;) {
      if (await io.link(mine, path)) return own(lock);
      const first = await io.probe(path);
      if (first === "gone") continue;
      if (first !== "refused") return alreadyRunning;
      await pause("refused");

      if (await io.takeGuard(guard, opts.self)) {
        let outcome: LockOutcome | "again";
        try {
          await pause("guardTaken");
          const again = await io.probe(path);
          if (typeof again === "object") outcome = alreadyRunning;
          else {
            // Only a socket that refuses is stale, and it stays until a guard holder
            // unlinks it. A path that was gone may name a new owner's socket by now.
            if (again === "refused") await io.unlink(path);
            // A failed link means a contender linked first. It owns the lock now.
            outcome = (await io.link(mine, path)) ? await own(lock) : "again";
          }
        } finally {
          // The guard goes on every way out, a thrown one included. One its holder
          // never let go of can block later stale-socket recovery after that
          // holder exits.
          await io.releaseGuard(guard);
        }
        if (outcome === "again") continue;
        return outcome;
      }

      const record = await io.readGuard(guard);
      await pause("guardRead");
      if (record === "gone") continue;
      if (record === "unreadable") return { ok: false, error: { kind: "guardUnreadable", path: guard } };
      if (!(await io.stillRunning(record, opts.platform))) {
        // The record may be one its owner let go of before it exited. Only the
        // same record, still there after its owner is known gone, stays for good.
        const now = await io.readGuard(guard);
        if (typeof now === "object" && now.pid === record.pid && now.start === record.start && now.boot === record.boot) {
          return { ok: false, error: { kind: "guardLeft", path: guard } };
        }
        continue;
      }
      if (io.now() > deadline) return alreadyRunning;
      // Its owner is recovering the socket. Age never frees a guard, so wait for it.
      await io.sleep(100 + Math.floor(Math.random() * 200));
    }
  });
}

/** The DM's own choice, behind a confirmation that no other copy is open (D-261113-106). */
export async function deleteGuardFolder(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}
