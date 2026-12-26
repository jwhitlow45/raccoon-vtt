import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, open, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { ClientConfig } from "pg";
import type { Platform } from "../contract.ts";
import { renameRetrying, syncDir, syncFile, writeDurable } from "./durable.ts";
import { rotateIfLarge } from "./logs.ts";
import { loopbackPort } from "./ports.ts";
import { bootId, isAlive, listProcesses, processFacts, processStamp, systemShell, type ListedProcess, type ProcessFacts } from "./processInfo.ts";

/**
 * The bundled PostgreSQL (docs/design/design-v1-local-app.md 2, 6 and 8.1,
 * D-261113-084, 093): a cluster in the data folder, made once by initdb,
 * started and stopped with pg_ctl, listening on 127.0.0.1 only, on a free
 * loopback port picked at each start, so a PostgreSQL already on 5432
 * never matters. No Unix socket, scram-sha-256, one user, `raccoon`.
 */

const run = promisify(execFile);

export const DATABASE = "raccoon";
export const USER = "raccoon";

/** How long one statement of the supervisor's may run: its own are a few rows each. */
export const DB_STATEMENT_MS = 60_000;
/** A restore's statements: dropping or copying a whole database takes as long as the database is big. */
export const RESTORE_STATEMENT_MS = 600_000;

/**
 * Every connection the supervisor opens to its cluster. A connection
 * PostgreSQL has not finished in 30 s fails, and so does a statement it has
 * not answered in `statementMs`: the server ends it (statement_timeout), and
 * should the server not answer at all, the client gives up 10 s later
 * (query_timeout). So no part of a start, and no Quit queued behind one,
 * waits on the database for ever.
 */
export function dbConfig(connectionString: string, statementMs = DB_STATEMENT_MS): ClientConfig {
  return { connectionString, connectionTimeoutMillis: 30_000, statement_timeout: statementMs, query_timeout: statementMs + 10_000 };
}

export class DatabaseFailed extends Error {
  readonly logLine: string;
  constructor(logLine: string) {
    super(`the database did not start: ${logLine}`);
    this.logLine = logLine;
  }
}

/**
 * The environment PostgreSQL's programs get: the caller's, without any PG*
 * variable that could point them elsewhere. On Windows COMSPEC is Windows'
 * own cmd.exe, whatever the caller's says: pg_ctl starts the postmaster
 * through the program COMSPEC names (pg_ctl.c start_postmaster), and the
 * process listing knows that launcher by its program (postmasterKind).
 */
export function pgEnv(extra: Record<string, string> = {}, platform: Platform = process.platform as Platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Windows names are any case, and a second spelling would be a second variable.
    if (!/^PG/i.test(key) && !(platform === "win32" && /^COMSPEC$/i.test(key))) env[key] = value;
  }
  if (platform === "win32") env.COMSPEC = systemShell();
  return { ...env, ...extra };
}

/** What initdb leaves in pg_hba.conf, replaced: the one user, from loopback, by password. */
const HBA = "# Written by RaccoonVTT. Only its own user, from this computer, with a password.\nhost all raccoon 127.0.0.1/32 scram-sha-256\n";

/** Appended to postgresql.conf after initdb. The port is passed at each start instead. */
const CONF = [
  "",
  "# Written by RaccoonVTT (docs/design/design-v1-local-app.md 6).",
  "listen_addresses = '127.0.0.1'",
  "unix_socket_directories = ''",
  "password_encryption = 'scram-sha-256'",
  // llvmjit is pruned from the bundle.
  "jit = off",
  // Sessions' times as the hosted image keeps them. In a zone with summer
  // time, now() plus 180 days would land an hour off a session's 180 days.
  "timezone = 'UTC'",
  "",
].join("\n");

/** How the cluster tells its postmaster from a process that reused its pid (processInfo.ts). Tests stand in for the system here. */
export type ProcessLookup = {
  stamp(pid: number): Promise<number | null>;
  facts(pid: number): Promise<ProcessFacts>;
  /** This boot's id, or "" where the system has none (Windows) or won't say. */
  bootId(): Promise<string>;
  /** This process's user, which a postmaster it may stop runs as too. Null on Windows. */
  uid: number | null;
  /** The processes running now with their command lines (processInfo.ts listProcesses by default). Throws when the listing fails. */
  list?(): Promise<ListedProcess[]>;
};

/**
 * Beside postmaster.pid, the boot the last postmaster this app started ran
 * in, written before it starts. A boot id never moves with the clock, where
 * a boot time does when the clock is stepped.
 */
export const BOOT_RECORD = "raccoonvtt.boot";

export type ClusterOptions = {
  binDir: string;
  pgData: string;
  logFile: string;
  password: string;
  platform: Platform;
  /** Tests only: the port each start tries, in place of a free one the system picks. */
  pickPort?: () => Promise<number>;
  /** Tests only: in place of processInfo.ts's readings. */
  proc?: ProcessLookup;
  /** Tests only: runs between initdb and the app's own settings, where a test cuts the init off. */
  afterInitdb?: () => Promise<void>;
  /** Tests only: the folder renames, where a test stands in for a file another program holds open. */
  renameDir?: (from: string, to: string) => Promise<void>;
  /** Tests only: how long one pg_ctl start may run before it is ended. PG_CTL_START_LIMIT_MS by default. */
  startLimitMs?: number;
  /** Tests only: the signal that ends a pg_ctl start at its limit, for a stand-in that still acts after it is told to end, as a Windows process can. SIGKILL by default. */
  killSignal?: NodeJS.Signals;
  /** Tests only: how long a process listing that failed waits before the next. LIST_RETRY_MS by default. */
  listRetryMs?: number;
  /** Tests only: how long a postmaster may outlive its end before the status says it can't be confirmed. UNSURE_AFTER_MS by default. */
  unsureAfterMs?: number;
  /** Tests only: how often a postmaster still running after pg_ctl stop -m immediate is asked again. IMMEDIATE_AGAIN_MS by default. */
  immediateAgainMs?: number;
  /** Where a program that will not end, and a PostgreSQL that can't be confirmed ended, are reported. */
  log?: (msg: string) => void;
  /**
   * Told true while the cluster can't confirm that no postmaster of this
   * folder runs (proveEnded), and false once it can. The lock stays held
   * meanwhile, and the supervisor's status says so.
   */
  unconfirmed?: (on: boolean) => void;
  /** The path PostgreSQL's programs are given for one of these paths (pgPaths.ts). The path itself by default. */
  pgPath?: (path: string) => string;
};

/**
 * A postmaster.pid found at a start. `stale`: the evidence says nothing of
 * this folder's runs as its pid, so the file can go. `running`: this
 * folder's postmaster. `uncertain`: something runs as its pid that may be
 * this folder's postmaster, so the file stays and the start stops.
 */
export type Leftover = { kind: "none" } | { kind: "stale" } | { kind: "running"; pid: number; stamp: number } | { kind: "uncertain"; pid: number };

/** The words a start stops with when postmaster.pid names a process that may still be this folder's PostgreSQL. */
export function uncertainWords(pid: number): string {
  return `postmaster.pid names process ${pid}, which still runs, and RaccoonVTT can't tell whether it is this folder's PostgreSQL. Restart the computer, then open RaccoonVTT again.`;
}

export class Cluster {
  readonly opts: ClusterOptions;
  port: number | null = null;
  private readonly proc: ProcessLookup;
  /** The postmaster this process started, by pid and a start reading no clock change moves. */
  private started: { pid: number; stamp: number } | null = null;
  private readonly list: () => Promise<ListedProcess[]>;
  /** Whether this process ever ran pg_ctl start, so a stop proves every postmaster it may have launched ended. */
  private launched = false;
  /** Since when the end of PostgreSQL can't be confirmed, when that was last logged, and each process already named in the log. */
  private unsure: { since: number; logged: number; named: Set<number> } | null = null;
  /** The real paths postmasterKind compares programs by, once both have been read. */
  private programsFound: Programs | null = null;
  /**
   * Every postmaster this process started, or saw postmaster.pid name while
   * it ran, by pid and start reading (null where that could not be read),
   * kept until a stop or a proof shows no PostgreSQL of this folder runs,
   * or a later program is seen to have the pid (unlistedKnown).
   * None is ever killed, file or no file, since it may have children
   * (LA-27).
   */
  private readonly known = new Map<number, number | null>();

  constructor(opts: ClusterOptions) {
    this.opts = opts;
    this.proc = opts.proc ?? {
      stamp: (pid) => processStamp(pid, opts.platform),
      facts: (pid) => processFacts(pid, opts.platform),
      bootId: () => bootId(opts.platform),
      uid: process.getuid?.() ?? null,
    };
    // This computer's processes, whatever platform a test has the cluster act as.
    this.list = opts.proc?.list ?? (() => listProcesses());
  }

  program(name: string): string {
    return join(this.pgPath(this.opts.binDir), this.opts.platform === "win32" ? `${name}.exe` : name);
  }

  /** The environment this cluster's programs run with (pgEnv), for the platform it runs as. */
  private env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return pgEnv(extra, this.opts.platform);
  }

  /** The path PostgreSQL's programs are given for a path in the data folder or their own. */
  pgPath(path: string): string {
    return this.opts.pgPath?.(path) ?? path;
  }

  /** The major version of the bundled programs, from `postgres --version`. */
  async bundledMajor(): Promise<number> {
    const { stdout } = await run(this.program("postgres"), ["--version"], { env: this.env(), windowsHide: true, timeout: 30_000 });
    const major = Number(/\(PostgreSQL\) (\d+)/.exec(stdout)?.[1]);
    if (!Number.isInteger(major)) throw new Error(`postgres --version said: ${stdout.trim()}`);
    return major;
  }

  /** The major version the cluster on disk was made by, or null when there is none yet. */
  async dataMajor(): Promise<number | null> {
    try {
      const major = Number((await readFile(join(this.opts.pgData, "PG_VERSION"), "utf8")).trim());
      return Number.isInteger(major) ? major : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  /** postgres/ appears only whole, so a folder without one has no cluster yet. */
  needsInit(): boolean {
    return !existsSync(this.opts.pgData);
  }

  /** A folder an earlier start left, renamed beside it, never deleted. */
  private async moveAside(path: string): Promise<void> {
    let aside = `${this.opts.pgData}.incomplete-${Date.now()}`;
    while (existsSync(aside)) aside = `${this.opts.pgData}.incomplete-${Date.now()}-${randomBytes(3).toString("hex")}`;
    await renameRetrying(path, aside, { platform: this.opts.platform, ...(this.opts.renameDir ? { rename: this.opts.renameDir } : {}) });
  }

  /**
   * initdb with the C locale and the builtin C.UTF-8 provider, so neither
   * text order nor messages depend on the computer's locale or ICU. It runs
   * in a staging folder (postgres.init-<random>), which gets the app's own
   * pg_hba.conf and settings, is flushed, and only then is renamed to
   * postgres/: initdb writes PG_VERSION first, so a cut-off init or one cut
   * off before the app's settings would otherwise pass for a cluster, and
   * one on initdb's defaults would listen on a socket and ::1. Folders a
   * cut-off init left are moved aside, never deleted.
   *
   * initdb is never cancelled: on Windows it runs again as a restricted
   * child and waits for it (restricted_token.c), and it starts bootstrap
   * backends, so ending the program it was started as would prove nothing
   * about the rest. It takes seconds, a Quit waits for it, and a slow one
   * shows as stalled (D-261114-043).
   */
  async init(): Promise<void> {
    const parent = dirname(this.opts.pgData);
    const stagingPrefix = `${basename(this.opts.pgData)}.init-`;
    for (const name of await readdir(parent)) if (name.startsWith(stagingPrefix)) await this.moveAside(join(parent, name));
    if (existsSync(this.opts.pgData)) await this.moveAside(this.opts.pgData);
    const staging = join(parent, `${stagingPrefix}${randomBytes(6).toString("hex")}`);
    // Made here, empty, so initdb makes no folder itself. On Windows it would
    // check each parent first, and its check of a junction (pgPaths.ts) reads
    // the target back in the ANSI code page, which fails for the folders a
    // junction stands in for.
    await mkdir(staging, { mode: 0o700 });
    const pwfile = `${this.opts.pgData}-pw-${randomBytes(6).toString("hex")}`;
    await writeFile(pwfile, `${this.opts.password}\n`, { mode: 0o600 });
    try {
      await runToExit(
        this.program("initdb"),
        [
          `--pgdata=${this.pgPath(staging)}`,
          `--username=${USER}`,
          `--pwfile=${this.pgPath(pwfile)}`,
          "--auth=scram-sha-256",
          "--encoding=UTF8",
          "--locale=C",
          "--locale-provider=builtin",
          "--builtin-locale=C.UTF-8",
        ],
        { env: this.env({ LC_ALL: "C" }), ...(this.opts.log ? { log: this.opts.log } : {}) },
      );
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      const line = (e.stderr || e.message).trim().split(/\r?\n/).at(-1) || e.message;
      throw new DatabaseFailed(line);
    } finally {
      await rm(pwfile, { force: true });
    }
    await this.opts.afterInitdb?.();
    await writeFile(join(staging, "pg_hba.conf"), HBA);
    await appendFile(join(staging, "postgresql.conf"), CONF);
    await syncFile(join(staging, "pg_hba.conf"));
    await syncFile(join(staging, "postgresql.conf"));
    await syncDir(staging);
    await renameRetrying(staging, this.opts.pgData, { platform: this.opts.platform, ...(this.opts.renameDir ? { rename: this.opts.renameDir } : {}) });
    await syncDir(parent);
  }

  /**
   * A postmaster.pid left behind, and what runs as its pid. A reused pid is
   * someone else's process and must never be signalled, and the file of a
   * postmaster still running must never go, or a second one could open the
   * same folder. So each answer needs evidence, in this order:
   * - `running`: the program is postgres and it is this folder's: on Linux
   *   its working folder is this one, elsewhere it started when the file says.
   * - `stale`: the boot recorded beside it is not this one, the program is
   *   known and is not postgres, or it runs as another user.
   * - `uncertain`: anything else, a system that refused to say included.
   * Running comes first, so this folder's live postmaster is never taken for
   * a stale one, whatever else is read.
   */
  async leftover(): Promise<Leftover> {
    let lines: string[];
    try {
      lines = (await readFile(join(this.opts.pgData, "postmaster.pid"), "utf8")).split(/\r?\n/);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none" };
      throw err;
    }
    const pid = Number(lines[0]);
    const startedSec = Number(lines[2]);
    if (!isAlive(pid)) return { kind: "stale" };
    let facts: ProcessFacts;
    try {
      facts = await this.proc.facts(pid);
    } catch {
      facts = { exe: null, cwd: null, uid: null, start: null, stamp: null };
    }
    const postgres = facts.exe !== null && /^postgres(\.exe)?$/i.test(basename(facts.exe.replaceAll("\\", "/")));
    // The start reading kept for it comes from the same read as the program it runs (processFacts), so it is the confirmed process's own, and one without a reading is no confirmed postmaster.
    if (postgres && facts.stamp !== null) {
      if (this.opts.platform === "linux") {
        if (facts.cwd !== null && facts.cwd === (await realpath(this.opts.pgData))) return { kind: "running", pid, stamp: facts.stamp };
      } else if (facts.start !== null && Number.isFinite(startedSec) && Math.abs(facts.start / 1000 - startedSec) <= 5) {
        // The file's time is the postmaster's own clock reading as it started, a moment after the system's.
        return { kind: "running", pid, stamp: facts.stamp };
      }
    }
    if (await this.fromEarlierBoot()) return { kind: "stale" };
    if (facts.exe !== null && !postgres) return { kind: "stale" };
    if (facts.uid !== null && this.proc.uid !== null && facts.uid !== this.proc.uid) return { kind: "stale" };
    return isAlive(pid) ? { kind: "uncertain", pid } : { kind: "stale" };
  }

  /**
   * Whether postmaster.pid is from an earlier boot: a boot is recorded beside
   * it and this boot is another. Windows has no boot id, so there the
   * program's name is the evidence.
   */
  private async fromEarlierBoot(): Promise<boolean> {
    let recorded: string;
    try {
      recorded = (await readFile(join(this.opts.pgData, BOOT_RECORD), "utf8")).trim();
    } catch {
      return false;
    }
    let current = "";
    try {
      current = await this.proc.bootId();
    } catch {
      // Unknown: no evidence either way.
    }
    return recorded !== "" && current !== "" && recorded !== current;
  }

  /**
   * Records this boot beside the postmaster about to start. Any postmaster.pid
   * is gone by now, so the next one the folder holds is from the boot
   * recorded. With no id to write, the record goes, since an older one would
   * name a boot this postmaster never ran in.
   */
  private async recordBoot(): Promise<void> {
    let boot = "";
    try {
      boot = await this.proc.bootId();
    } catch {
      // No id: the record goes.
    }
    const file = join(this.opts.pgData, BOOT_RECORD);
    if (boot !== "") {
      await writeDurable(file, `${boot}\n`, { platform: this.opts.platform });
    } else {
      await rm(file, { force: true });
      await syncDir(this.opts.pgData, { platform: this.opts.platform });
    }
  }

  /** Only the lock holder calls this, and only when the supervisor that started it is gone (D-261113-093). */
  async clearLeftover(found: Leftover): Promise<void> {
    if (found.kind === "running") await this.stop();
    else if (found.kind === "stale") await rm(join(this.opts.pgData, "postmaster.pid"), { force: true });
    else if (found.kind === "uncertain") throw new DatabaseFailed(uncertainWords(found.pid));
  }

  /**
   * The pid postmaster.pid names, "absent" with no file, or "unknown" when
   * it can't be read or does not read as a pid, as while an antivirus scan
   * holds it on Windows or as the postmaster is writing it. Unknown is no
   * evidence that the file names no one, so it never permits a kill.
   */
  private async pidFileNames(): Promise<number | "absent" | "unknown"> {
    let text: string;
    try {
      text = await readFile(join(this.opts.pgData, "postmaster.pid"), "utf8");
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "unknown";
    }
    const pid = Number(text.split(/\r?\n/)[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : "unknown";
  }

  /** The pid postmaster.pid names, or null when there is no file or it can't be read. */
  private async pidFilePid(): Promise<number | null> {
    const named = await this.pidFileNames();
    return typeof named === "number" ? named : null;
  }

  /**
   * Keeps a postmaster's identity until PostgreSQL's end is proven (known),
   * from a start reading already taken, so keeping one never waits on the
   * system. A pid already kept keeps its reading, unless a readable one
   * that differs shows a later postmaster on that pid.
   */
  private remember(pid: number, stamp: number | null): void {
    if (!this.known.has(pid) || (stamp !== null && stamp !== this.known.get(pid))) this.known.set(pid, stamp);
  }

  /**
   * Whether a listed process is a remembered postmaster still running as it
   * was remembered: the same start reading, or one that can't be read on
   * either side. A pid with another reading is a later process (LA-27).
   */
  private spares(p: Postmaster): boolean {
    if (!this.known.has(p.pid)) return false;
    const was = this.known.get(p.pid) ?? null;
    return was === null || p.stamp === null || p.stamp === was;
  }

  /**
   * Remembered postmasters the listing did not show that still run as
   * remembered, or that may (LA-33): a listing can miss one, as macOS ps
   * prints "(postgres)" for a process whose arguments it can't read. A pid
   * alive with the reading it had holds the proof, and so does one whose
   * reading can't be read now or wasn't then, as uncertain, since the lock
   * goes only on positive evidence. A pid with another reading is a later
   * process, and so is one with no reading to compare whose program is known
   * and is not postgres. It holds nothing and is forgotten, or it would
   * spare what a pass is to kill for as long as it runs (unlistedRuns). Each
   * one held is named in the log.
   */
  private async unlistedKnown(listed: Postmaster[]): Promise<number> {
    let held = 0;
    for (const [pid, was] of this.known) {
      if (listed.some((p) => p.pid === pid) || !isAlive(pid)) continue;
      const now = await this.proc.stamp(pid).catch(() => null);
      if (was !== null && now !== null ? now !== was : await this.runsOther(pid)) {
        this.known.delete(pid);
        continue;
      }
      held++;
      const how = was !== null && now === was ? "with the start it had" : "and its start can't be read, so it may be";
      this.cantConfirm(`PostgreSQL (pid ${pid}), which this process started or saw named, still runs ${how}, though the listing does not show it`, pid);
    }
    return held;
  }

  /** Whether the program a pid runs is known and is not postgres. macOS ps puts the name in parentheses where it can't read the arguments. */
  private async runsOther(pid: number): Promise<boolean> {
    const exe = await this.proc.facts(pid).then((facts) => facts.exe, () => null);
    return exe !== null && !/^\(?postgres(\.exe)?\)?$/i.test(basename(exe.replaceAll("\\", "/")));
  }

  /**
   * Whether a remembered postmaster the listing missed may still run. Only a
   * signal 0 is asked, since the kills that follow the listing wait on
   * nothing (ASTRA-22), so a pid a later program has by now counts too,
   * until unlistedKnown reads whose it is.
   */
  private unlistedRuns(listed: Postmaster[]): boolean {
    return [...this.known.keys()].some((pid) => !listed.some((p) => p.pid === pid) && isAlive(pid));
  }

  /**
   * pg_ctl start on a free loopback port, three tries, so another program
   * taking the port in between is no failure. A failure reports what this
   * start wrote to the log, never an older run's last line.
   *
   * The postmaster an attempt launches is this start's until its end is
   * proven (D-261114-030, 045). It is known by what it is, exactly the
   * command pg_ctl starts for this folder run by the bundled postgres
   * (postmasterKind), from a process listing, never by a pid a file names.
   * A cancel never ends pg_ctl: the postmasters the listing finds are
   * stopped, and pg_ctl answers when it sees its own end.
   * A postmaster still alive after pg_ctl gave up is waited for until it
   * accepts connections or dies, however long its crash replay takes. Only
   * a pg_ctl past its own wait by 30 s is ended, and then waited for. After
   * any attempt that failed or was cancelled, proveEnded() holds the start
   * until a listing shows no postmaster of this folder.
   */
  async start(signal?: AbortSignal): Promise<number> {
    rotateIfLarge(this.opts.logFile);
    await this.recordBoot();
    let lastError: DatabaseFailed | null = null;
    // One record for the whole start, so a postmaster a cancel asked to stop is never asked again from the start, or killed.
    const asked: Asked = new Map();
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) break;
      const port = await (this.opts.pickPort ?? loopbackPort)();
      const offset = await sizeOf(this.opts.logFile);
      this.launched = true;
      const pgCtl = runToExit(
        this.program("pg_ctl"),
        ["start", "-D", this.pgPath(this.opts.pgData), "-l", this.pgPath(this.opts.logFile), "-w", "-t", String(PG_CTL_WAIT_S), "-o", `-p ${port}`],
        {
          env: this.env(),
          limitMs: this.opts.startLimitMs ?? PG_CTL_START_LIMIT_MS,
          ...(this.opts.killSignal ? { killSignal: this.opts.killSignal } : {}),
          ...(this.opts.log ? { log: this.opts.log } : {}),
        },
      );
      const answered = pgCtl.then(
        () => null,
        (err: unknown) => err,
      );
      const stopping = signal ? this.stopOnCancel(signal, answered, asked) : Promise.resolve();
      const failure = await answered;
      await stopping;
      if (signal?.aborted) break;
      if (failure === null || (await this.becameReady(signal))) {
        this.port = port;
        const pid = await this.pidFilePid();
        const stamp = pid === null ? null : await this.proc.stamp(pid);
        this.started = pid !== null && stamp !== null ? { pid, stamp } : null;
        if (pid !== null) this.remember(pid, stamp);
        return port;
      }
      if (signal?.aborted) break;
      await this.proveEnded(asked);
      const lines = await linesSince(this.opts.logFile, offset);
      if (failure instanceof Ended) {
        lastError = new DatabaseFailed(failure.message);
        break;
      }
      const e = failure as { stderr?: string; message?: string };
      const said = (e.stderr ?? "").trim().split(/\r?\n/).at(-1) || (e.message ?? "").split(/\r?\n/)[0] || "pg_ctl start failed";
      lastError = new DatabaseFailed(lines.at(-1) ?? said);
      // PostgreSQL's last words for a taken port are "could not create any TCP/IP sockets", so every line counts.
      if (!lines.some((line) => /could not bind|address already in use/i.test(line))) break;
    }
    if (signal?.aborted) {
      await this.proveEnded(asked);
      throw new DatabaseFailed("pg_ctl start was cancelled");
    }
    throw lastError ?? new DatabaseFailed("pg_ctl start failed");
  }

  /**
   * On a cancel, stops each postmaster of this folder the listing finds, as
   * soon as it finds one, and keeps looking until pg_ctl has answered, which
   * it does once it sees its postmaster end.
   */
  private async stopOnCancel(signal: AbortSignal, answered: Promise<unknown>, asked: Asked): Promise<void> {
    if (!signal.aborted) await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
      void answered.then(() => resolve());
    });
    let done = false;
    void answered.then(() => (done = true));
    while (signal.aborted && !done) {
      let wait = 250;
      try {
        await this.endPass(asked, "cancel");
      } catch (err) {
        this.cantConfirm(`the process listing failed: ${(err as Error).message}`);
        // A listing that failed is not tried again at once: on Windows each one is a new PowerShell.
        wait = this.opts.listRetryMs ?? LIST_RETRY_MS;
      }
      await Promise.race([answered, sleep(wait)]);
    }
  }

  /**
   * After pg_ctl gave up, the postmaster it launched, if one still runs: its
   * crash replay can outlast any wait. It is waited for until postmaster.pid
   * says it accepts connections (true) or the listing shows no postmaster of
   * this folder (false). A cancel ends the wait, and so does a listing that
   * fails, after which proveEnded() takes over.
   */
  private async becameReady(signal: AbortSignal | undefined): Promise<boolean> {
    let said = false;
    for (;;) {
      if (signal?.aborted) return false;
      let live: Postmaster[];
      try {
        live = await this.postmasters();
      } catch {
        return false;
      }
      if (live.length === 0) return false;
      if (!said) this.opts.log?.(`PostgreSQL (pid ${live.map((p) => p.pid).join(", ")}) still starts after pg_ctl stopped waiting, so the start waits for it`);
      said = true;
      const lines = await readFile(join(this.opts.pgData, "postmaster.pid"), "utf8").then(
        (text) => text.split(/\r?\n/),
        () => [] as string[],
      );
      const named = live.find((p) => p.pid === Number(lines[0]));
      // The listing's own reading, so each poll keeps the identity it has rather than reading it again.
      if (named) this.remember(named.pid, named.stamp);
      // Line 8 of postmaster.pid is its state, "ready" once it accepts connections (PostgreSQL's LOCK_FILE_LINE_PM_STATUS).
      if (named && lines[7]?.trim() === "ready") return true;
      await sleep(250);
    }
  }

  /**
   * The processes running now that may be a postmaster of this data folder,
   * from the process listing, each with whether it is exactly one pg_ctl
   * started (postmasterKind). Throws when the listing fails.
   */
  async postmasters(): Promise<Postmaster[]> {
    const folders = [...new Set([this.pgPath(this.opts.pgData), this.opts.pgData])];
    const programs = await this.programs();
    const found: Postmaster[] = [];
    for (const p of await this.list()) {
      if (p.pid === process.pid) continue;
      const kind = await postmasterKind(p, folders, this.opts.platform, programs);
      if (kind !== null) found.push({ pid: p.pid, exact: kind === "exact", commandLine: p.commandLine, pgCtl: kind === "pgctl", exe: p.exe ?? null, stamp: p.stamp ?? null });
    }
    return found;
  }

  /** The bundled postgres and pg_ctl, and the shell pg_ctl starts postgres through, by real path, read again until all are known. */
  private async programs(): Promise<Programs> {
    if (this.programsFound) return this.programsFound;
    const win = this.opts.platform === "win32";
    const found: Programs = {
      postgres: await realOrNull(join(this.opts.binDir, win ? "postgres.exe" : "postgres")),
      shell: await realOrNull(win ? systemShell() : "/bin/sh"),
      pgCtl: await realOrNull(join(this.opts.binDir, win ? "pg_ctl.exe" : "pg_ctl")),
    };
    if (found.postgres !== null && found.shell !== null && found.pgCtl !== null) this.programsFound = found;
    return found;
  }

  /**
   * One look at the processes. A postmaster of this folder that
   * postmaster.pid names is asked to stop through pg_ctl, fast first, then
   * immediate, and is never killed (LA-27). In immediate mode the postmaster
   * kills each child still there after 5 s and exits only once it has none
   * (postmaster.c, SIGKILL_CHILDREN_AFTER_SECS and PM_NO_CHILDREN), so its
   * own exit proves its children ended, where a kill of it would leave them
   * running and unseen. One still there after both is asked immediate again
   * each minute, a retry and never evidence, and the end stays unconfirmed
   * meanwhile (proveEnded). Nor is a postmaster killed that this process
   * started or saw the file name (known), whether the file is now gone,
   * unreadable or names another: a postmaster whose postmaster.pid is gone
   * or names another ends itself within a minute (RecheckDataDirLockFile).
   * Nor is one killed beside a running postmaster the file names or this
   * process knows, one the listing missed included (unlistedRuns): that is a
   * child it has just forked, which carries its command line until it
   * renames itself, or on Windows the cmd.exe it runs under, which ends with
   * it. Only an exact one that is none of these,
   * while the file can be read and names none that runs, is killed, since it
   * has launched no children yet. Every pid signalled is one the listing has just shown to
   * be exactly this folder's postmaster, never one on the file's word
   * alone. A process that only may be one is never signalled, and the end
   * can't be confirmed while it runs.
   *
   * A pass takes one listing, whose rows carry their start readings, and
   * one read of postmaster.pid, the read after the listing, since no file
   * yet is the evidence that a postmaster has forked no child and must be
   * fresh at the kill. Every kill, the check for a running named postmaster
   * beside it, which postmasters are remembered, and the pg_ctl stop of an
   * exact one use only them, with nothing else waited for in between, so
   * none acts on a process that may have ended and its pid been reused
   * meanwhile (ASTRA-22). A pg_ctl stop, which can take a minute, ends the
   * pass. A loose one the file names is stopped only once leftover()
   * confirms it as it reads the file again, with the same start reading,
   * and then at once. During a proof, remembered postmasters the listing
   * missed are looked for last (unlistedKnown), which forgets a pid a later
   * program has, so the next pass kills what that pid spared in this one. A
   * cancel leaves that to the proof after it. Answers how many it found and
   * when it first signalled one, and throws when the listing fails.
   */
  private async endPass(asked: Asked, during: "cancel" | "proof"): Promise<{ found: number; exact: number; signalled: number | null }> {
    const found = await this.postmasters();
    const named = await this.pidFileNames();
    const namedRow = found.find((p) => p.exact && p.pid === named);
    // A remembered one still running has children as the named one has, though its postmaster.pid is gone or names another.
    const parentRuns = namedRow !== undefined || found.some((p) => p.exact && this.spares(p)) || this.unlistedRuns(found);
    if (named === "unknown" && found.some((p) => p.exact)) this.cantConfirm("postmaster.pid can't be read, so no PostgreSQL process is signalled");
    let signalled: number | null = null;
    type Stop = { pid: number; mode: "fast" | "immediate"; again: boolean; exact: boolean; stamp: number | null };
    /** pg_ctl stop -m fast for a pid the file names, -m immediate once that was asked, again each minute after. */
    const due = ({ pid, exact, stamp }: Postmaster): Stop | null => {
      const tried = asked.get(pid);
      if (tried?.mode === "immediate" && Date.now() - tried.at < (this.opts.immediateAgainMs ?? IMMEDIATE_AGAIN_MS)) return null;
      return { pid, mode: tried === undefined ? "fast" : "immediate", again: tried?.mode === "immediate", exact, stamp };
    };
    let stop: Stop | null = null;
    for (const row of found) {
      const { pid, exact, commandLine, pgCtl } = row;
      if (pgCtl) {
        // During a cancel the pg_ctl start this process runs is one of these, and the proof after it counts any left.
        if (during === "proof") this.cantConfirm(`pg_ctl start (pid ${pid}) for this data folder still runs and may yet start PostgreSQL, so it is waited for and never signalled: ${commandLine}`, pid);
        continue;
      }
      if (!exact) {
        this.cantConfirm(`process ${pid} names this data folder as its PostgreSQL would, but is not exactly what pg_ctl starts, so it is never signalled: ${commandLine}`, pid);
        // Its postmaster spelled in a way the exact form misses would never end: one the file names is stopped, once leftover() confirms it (LA-30).
        if (pid === named) stop = due(row);
        continue;
      }
      signalled ??= Date.now();
      if (pid === named) {
        stop = due(row);
        continue;
      }
      if (named === "unknown" || parentRuns) continue;
      try {
        process.kill(pid, "SIGKILL");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ESRCH") this.opts.log?.(`PostgreSQL (pid ${pid}) could not be ended: ${(err as Error).message}`);
      }
    }
    if (namedRow) this.remember(namedRow.pid, namedRow.stamp);
    if (stop && !stop.exact) {
      // leftover() reads postmaster.pid and the process again, and the pg_ctl stop follows at once.
      const left = await this.leftover().catch(() => null);
      const same = left?.kind === "running" && left.pid === stop.pid && (stop.stamp === null || left.stamp === stop.stamp);
      if (same) this.remember(stop.pid, left.stamp);
      else stop = null;
    }
    if (stop) {
      const { pid, mode } = stop;
      if (stop.again) this.opts.log?.(`PostgreSQL (pid ${pid}) still runs after pg_ctl stop -m immediate, so it is asked again`);
      asked.set(pid, { mode, at: Date.now() });
      await this.pgCtlStop(mode).catch((err: unknown) => this.opts.log?.(`pg_ctl stop -m ${mode} of PostgreSQL (pid ${pid}) failed: ${(err as Error).message.split(/\r?\n/)[0]}`));
    }
    const missed = during === "proof" ? await this.unlistedKnown(found) : 0;
    return { found: found.length + missed, exact: found.filter((p) => p.exact).length + missed, signalled };
  }

  /**
   * Proof, by process identity, that no postmaster of this data folder runs:
   * after a pg_ctl start that failed or was cancelled, and at a stop once
   * this process has launched one. pg_ctl starts the postmaster before
   * postmaster.pid exists, and on Windows a pg_ctl ended at its limit
   * leaves the cmd.exe it started the postmaster through, and the
   * postmaster, running, so neither the file nor pg_ctl's exit is evidence.
   * The listing finds that postmaster as postgres.exe, and the cmd.exe
   * too while it runs. Each postmaster found is stopped (endPass), and the
   * listing is read again until it shows none. No timer ends this: while
   * the listing fails, a postmaster outlives its stop or kill, or a
   * process that only may be one runs, the lock stays held and the status
   * says RaccoonVTT can't confirm PostgreSQL ended (D-261114-045, 046).
   */
  private async proveEnded(asked: Asked = new Map()): Promise<void> {
    // When the first signal went out. A postmaster has outlived its end only
    // when a listing taken 10 s or more after that still shows it, so a slow
    // but clean first pg_ctl stop never reads as one (LA-28).
    let firstSignal: number | null = null;
    for (;;) {
      const listedAt = Date.now();
      let pass: { found: number; exact: number; signalled: number | null };
      try {
        pass = await this.endPass(asked, "proof");
      } catch (err) {
        this.cantConfirm(`the process listing failed: ${(err as Error).message}`);
        await sleep(this.opts.listRetryMs ?? LIST_RETRY_MS);
        continue;
      }
      if (pass.found === 0) {
        this.known.clear();
        if (this.unsure) this.opts.log?.("PostgreSQL is confirmed ended, so the data folder can be let go");
        if (this.unsure) this.opts.unconfirmed?.(false);
        this.unsure = null;
        return;
      }
      if (pass.exact > 0 && firstSignal !== null && listedAt - firstSignal >= (this.opts.unsureAfterMs ?? UNSURE_AFTER_MS)) {
        this.cantConfirm(`${pass.exact} PostgreSQL process${pass.exact === 1 ? "" : "es"} of this data folder still run after being ended`);
      }
      firstSignal ??= pass.signalled;
      await sleep(250);
    }
  }

  /**
   * The end of PostgreSQL can't be confirmed yet: the status says so at
   * once, and the log each minute, and at once for a process (`pid`) it
   * has not named yet.
   */
  private cantConfirm(why: string, pid?: number): void {
    const now = Date.now();
    if (!this.unsure) {
      this.unsure = { since: now, logged: 0, named: new Set() };
      this.opts.unconfirmed?.(true);
    }
    const fresh = pid !== undefined && !this.unsure.named.has(pid);
    if (pid !== undefined) this.unsure.named.add(pid);
    if (fresh || now - this.unsure.logged >= 60_000) {
      this.unsure.logged = now;
      this.opts.log?.(`RaccoonVTT can't confirm PostgreSQL has ended (${why}), so the data folder stays locked while it looks again`);
    }
  }

  /** pg_ctl stop -w: it answers once the postmaster has removed postmaster.pid, the last thing it does as it ends. */
  private async pgCtlStop(mode: "fast" | "immediate" = "fast"): Promise<void> {
    await run(this.program("pg_ctl"), ["stop", "-D", this.pgPath(this.opts.pgData), "-m", mode, "-w", "-t", "60"], { env: this.env(), windowsHide: true, timeout: 90_000 });
  }

  /**
   * A clean, fast shutdown: sessions are ended, and the log closes with a
   * checkpoint. pg_ctl signals whatever pid postmaster.pid names, so it runs
   * only for a postmaster this has checked is one: the one this process
   * started, still running with the start it had then, or one leftover()
   * finds running. A reused pid is never signalled, and nothing running is
   * already the goal.
   */
  async stop(): Promise<void> {
    const pid = await this.pidFilePid();
    const mine = pid !== null && this.started?.pid === pid && (await this.proc.stamp(pid)) === this.started.stamp;
    let failed: unknown = null;
    let unread: unknown = null;
    let target = mine ? pid : null;
    if (!mine) {
      // A postmaster.pid that can't be read stops no PostgreSQL directly, and leaves the end to the proof below.
      try {
        const found = await this.leftover();
        if (found.kind === "running") {
          target = found.pid;
          this.remember(found.pid, found.stamp);
        }
      } catch (err) {
        unread = err;
      }
    }
    if (target !== null) {
      try {
        await this.pgCtlStop();
      } catch (err) {
        failed = err;
      }
    }
    this.started = null;
    this.port = null;
    // pg_ctl stop -w on the postmaster this process started is proof on its
    // own: pg_ctl answers only once that postmaster has removed
    // postmaster.pid, which it does at its very end after its children,
    // and start() proved the end of every attempt that failed. So a process
    // listing that keeps failing never keeps a clean Quit from finishing
    // (LA-26, D-261114-057).
    if (mine && !failed) {
      this.known.clear();
      return;
    }
    // Anything else lets go only once a listing shows no postmaster of this folder.
    if (this.launched) {
      if (failed) this.opts.log?.(`pg_ctl stop failed: ${(failed as Error).message.split(/\r?\n/)[0]}`);
      if (unread) this.opts.log?.(`postmaster.pid can't be read: ${(unread as Error).message}`);
      return this.proveEnded(failed && target !== null ? new Map([[target, { mode: "fast", at: Date.now() }]]) : undefined);
    }
    if (failed) throw failed;
    if (unread) throw unread;
  }

  /**
   * Whether the postmaster this supervisor started still runs, for the
   * watch every 5 s. Its pid alone is enough here: the start time check
   * leftover() makes would cost a PowerShell on Windows each time.
   */
  async running(): Promise<boolean> {
    try {
      const pid = Number((await readFile(join(this.opts.pgData, "postmaster.pid"), "utf8")).split(/\r?\n/)[0]);
      return isAlive(pid);
    } catch {
      return false;
    }
  }

  /** The postmaster's pid while one runs, else null. */
  async postmasterPid(): Promise<number | null> {
    const found = await this.leftover();
    return found.kind === "running" ? found.pid : null;
  }

  url(database = DATABASE): string {
    if (this.port === null) throw new Error("the database is not running");
    return `postgres://${USER}:${encodeURIComponent(this.opts.password)}@127.0.0.1:${this.port}/${database}`;
  }

  /** Runs one of the bundled client programs against this cluster, the password in its environment, never its arguments. */
  async client(name: "pg_dump" | "pg_restore", args: string[]): Promise<{ stdout: string; stderr: string }> {
    if (this.port === null) throw new Error("the database is not running");
    return run(this.program(name), ["--host=127.0.0.1", `--port=${this.port}`, `--username=${USER}`, "--no-password", ...args], {
      env: this.env({ PGPASSWORD: this.opts.password }),
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
  }

  /** pg_restore reading a dump without a server, to check it reads back whole. */
  async readDump(args: string[]): Promise<void> {
    await run(this.program("pg_restore"), args, { env: this.env(), windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  }
}

/**
 * pg_ctl start's own wait for the postmaster to be ready (-t), in seconds.
 * Crash replay can take that long on a slow disk: max_wal_size is a soft
 * limit, so it caps nothing. pg_ctl answers at once when the postmaster
 * dies, so a long wait only waits on one that is alive and replaying, and
 * the window says so meanwhile (a `stalled` part). A short one would stop
 * the replay, and every Try again would replay from the same checkpoint.
 */
export const PG_CTL_WAIT_S = 1800;
/** A pg_ctl start still running this long after its own wait has ended is ended. */
export const PG_CTL_START_LIMIT_MS = (PG_CTL_WAIT_S + 30) * 1000;
/** After a failed run's exit, how long its stderr's last words are waited for. */
const STDERR_DRAIN_MS = 1_000;
/** How long a run that was ended is given to report its exit before that is logged, and how often again after. */
const KILL_WAIT_MS = 10_000;
const KILL_WAIT_AGAIN_MS = 60_000;
/** How long a process listing that failed waits before the next. */
const LIST_RETRY_MS = 10_000;

/** A process the listing may count as a postmaster of this folder, and whether it is exactly one (postmasterKind). */
/** A process the listing found that may be this folder's postmaster, with its start reading from that listing (null where the system won't say). */
export type Postmaster = { pid: number; exact: boolean; commandLine: string; pgCtl: boolean; exe: string | null; stamp: number | null };

/** What each postmaster found has been asked so far, by pid, and when: pg_ctl stop -m fast, then -m immediate, again each minute. */
type Asked = Map<number, { mode: "fast" | "immediate"; at: number }>;
/** How often a postmaster still running after pg_ctl stop -m immediate is asked again. */
const IMMEDIATE_AGAIN_MS = 60_000;
/** How long a postmaster may take to end after it was stopped or killed before the status says its end can't be confirmed. */
const UNSURE_AFTER_MS = 10_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The real paths of the bundled postgres, the shell pg_ctl starts it through, and pg_ctl, null where one can't be read. */
export type Programs = { postgres: string | null; shell: string | null; pgCtl: string | null };

/** A file's real path, every link and alias resolved, or null when it can't be read. */
async function realOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/**
 * How a listed process stands to the PostgreSQL of one of `folders`:
 * - `exact`: pg_ctl's own command for that folder, run by the bundled
 *   postgres. pg_ctl starts it as `exec "E" -D "F" -p N` through /bin/sh,
 *   or through cmd.exe on Windows, where E is the program's real path
 *   (pg_ctl.c start_postmaster, `-D "%s" ` and the `-o` it is given).
 *   Linux keeps the arguments apart, so it needs exactly E, -D, F, -p and N,
 *   with the exe link on the bundled postgres. macOS has the joined line
 *   only, so the whole of it must be that, anchored at both ends, and E is
 *   the bundled postgres by real path. Windows has the program's path and
 *   the command line cmd.exe gives it, which joins the program and its
 *   arguments with a space of its own and keeps the spaces the
 *   redirections leave: `"E"  -D "F" -p N `, as a Windows runner showed. On POSIX the shell pg_ctl execs through is the same
 *   process a moment earlier, so its exact command counts too. On Windows
 *   the cmd.exe it starts the postmaster through, `"COMSPEC" /C ""E" -D "F"
 *   -p N < "nul" >> "log" 2>&1"`, is another process, which may yet start
 *   one, so its exact command, run by Windows' own cmd.exe, is exact too.
 * - `pgctl`: the bundled pg_ctl, by real path, running `start -D F`. On
 *   POSIX pg_ctl forks before it execs /bin/sh, and until the exec the
 *   child is pg_ctl itself (pg_ctl.c start_postmaster). On Windows pg_ctl
 *   never runs a copy of itself (it starts the postmaster through a
 *   restricted cmd.exe), so one listed there is a pg_ctl start for this
 *   folder that is not this process's own, such as one a previous
 *   supervisor left. Either may yet start a postmaster, so it counts as running, and
 *   it is never signalled. It is never `exact`, so it is never the running
 *   named postmaster a fork child is spared beside.
 * - `loose`: anything else whose command line names the folder after
 *   postgres and -D, as a postmaster's would. It may be this folder's
 *   PostgreSQL spelled in a way the exact form misses, so it counts as
 *   running, but it is never signalled, since it may as well be a search
 *   that names the folder or another cluster in a folder whose name starts
 *   with this one's.
 * Programs are compared by real path, never as written: /var against
 * /private/var, an AppImage's mount and App Translocation all give one
 * program two spellings. On Windows pg_ctl writes the folder with forward
 * slashes (canonicalize_path), and paths ignore case.
 */
export async function postmasterKind(
  p: ListedProcess,
  folders: readonly string[],
  platform: Platform,
  programs: Programs,
  real: (path: string) => Promise<string | null> = realOrNull,
): Promise<"exact" | "pgctl" | "loose" | null> {
  const win = platform === "win32";
  const fold = (text: string): string => (win ? text.replaceAll("\\", "/") : text);
  const same = (a: string | null | undefined, b: string | null): boolean => a != null && b !== null && (win ? a.toLowerCase() === b.toLowerCase() : a === b);
  const isPostgres = async (path: string | undefined): Promise<boolean> => path !== undefined && same(await real(path), programs.postgres);
  const isPgCtl = async (path: string | null | undefined): Promise<boolean> => path != null && same(await real(path), programs.pgCtl);
  const line = fold(p.commandLine);
  const trimmed = folders.map((f) => fold(f).replace(/(.)\/+$/, "$1"));
  let shaped = false;
  for (const folder of trimmed) {
    const f = escapeRegExp(folder);
    const sh = `exec "([^"]+)" -D "${f}" -p \\d+ < "/dev/null"(?: >> "[^"]*")? 2>&1`;
    if (platform === "linux" && p.argv) {
      const a = p.argv;
      if (a.length === 5 && a[1] === "-D" && a[2] === folder && a[3] === "-p" && /^\d+$/.test(a[4] ?? "")) {
        shaped = true;
        if (same(p.exe, programs.postgres)) return "exact";
      }
      const launch = a.length === 3 && a[0] === "/bin/sh" && a[1] === "-c" ? new RegExp(`^${sh}$`).exec(a[2] ?? "") : null;
      if (launch) {
        shaped = true;
        if (same(p.exe, programs.shell) && (await isPostgres(launch[1]))) return "exact";
      }
      if (a[1] === "start" && a[2] === "-D" && a[3] === folder) {
        shaped = true;
        if (same(p.exe, programs.pgCtl)) return "pgctl";
      }
    } else if (platform === "darwin") {
      const run = new RegExp(`^(.+) -D ${f} -p \\d+$`).exec(line) ?? new RegExp(`^/bin/sh -c ${sh}$`).exec(line);
      if (run) {
        shaped = true;
        if (await isPostgres(run[1])) return "exact";
      }
      const pgCtl = new RegExp(`^(.+) start -D ${f}(?: |$)`).exec(line);
      if (pgCtl) {
        shaped = true;
        if (await isPgCtl(pgCtl[1])) return "pgctl";
      }
    } else if (win) {
      if (new RegExp(`^"[^"]+" +-D "${f}" -p \\d+ *$`, "i").test(line)) {
        shaped = true;
        if (p.exe != null && same(await real(p.exe), programs.postgres)) return "exact";
      }
      const launch = new RegExp(`^"[^"]+" /C ""([^"]+)" -D "${f}" -p \\d+ < "nul"(?: >> "[^"]*")? 2>&1"$`, "i").exec(line);
      if (launch) {
        shaped = true;
        if (p.exe != null && same(await real(p.exe), programs.shell) && (await isPostgres(launch[1]))) return "exact";
      }
      if (new RegExp(`^(?:"[^"]+"|\\S+) start -D (?:"${f}"|${f})(?: |$)`, "i").test(line)) {
        shaped = true;
        if (await isPgCtl(p.exe)) return "pgctl";
      }
    }
  }
  if (shaped) return "loose";
  const named = trimmed.some((folder) => new RegExp(`(?:^|[/"\\s])postgres(?:\\.exe)?"?\\s+-D\\s+"?${escapeRegExp(folder)}(?:"|\\s|$)`, win ? "i" : "").test(line));
  return named ? "loose" : null;
}

/** A run this ended: it took longer than its limit. */
export class Ended extends Error {}

/**
 * Runs a program to its exit, not to the close of its pipes, failing as
 * execFile does with `stderr` and `code`. On Windows, pg_ctl starts the
 * postmaster through cmd.exe with handle inheritance on
 * (CreateProcessAsUser's bInheritHandles), so the postmaster holds pg_ctl's
 * stdout and stderr pipes for as long as it runs, and execFile, which
 * answers only once every pipe has closed, would wait until PostgreSQL
 * stops. So stdout gets no pipe at all, and stderr is read for a moment
 * after a failed exit and then let go. A run still going after `limitMs`
 * is ended, and answers only once its exit is seen, however long that
 * takes. Windows' TerminateProcess only begins the end, and a kill that
 * fails (an `error` after the spawn) changes nothing but the log. An end
 * not seen in 10 s is logged, and again each minute. Only a program that
 * never started answers at its `error`, since no exit will come. This is
 * the one way the cluster runs a program that changes the data folder
 * (initdb and pg_ctl start). Its exit says only that this program ended:
 * what it launched is proven ended by Cluster.proveEnded().
 */
export function runToExit(
  program: string,
  args: readonly string[],
  opts: { env: NodeJS.ProcessEnv; limitMs?: number; killSignal?: NodeJS.Signals; log?: (msg: string) => void; endWaitMs?: number },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env: opts.env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let closed = false;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-8192);
    });
    child.stderr.once("close", () => (closed = true));
    let settled = false;
    let ended: Ended | null = null;
    let killWait: NodeJS.Timeout | undefined;
    const settle = (err: Error | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      clearInterval(killWait);
      child.stderr.destroy();
      if (err) reject(err);
      else resolve();
    };
    const end = (why: string): void => {
      if (settled || ended) return;
      ended = new Ended(why);
      clearTimeout(limit);
      child.kill(opts.killSignal ?? "SIGKILL");
      const endedAt = Date.now();
      const report = (): void => opts.log?.(`${what} (pid ${child.pid}) has not ended ${Math.round((Date.now() - endedAt) / 1000)} s after it was ended, so the data folder stays locked until it does`);
      killWait = setTimeout(() => {
        report();
        killWait = setInterval(report, KILL_WAIT_AGAIN_MS);
      }, opts.endWaitMs ?? KILL_WAIT_MS);
    };
    const what = `${basename(program)} ${args[0]?.startsWith("-") ? "" : (args[0] ?? "")}`.trim();
    const limitMs = opts.limitMs;
    const limit = limitMs === undefined ? undefined : setTimeout(() => end(`${what} did not finish in ${Math.round(limitMs / 1000)} s`), limitMs);
    child.on("error", (err) => {
      // Before the spawn there is no process and no exit to wait for. After
      // it, an error is a kill that failed, and only the exit says it ended.
      if (child.pid === undefined) return settle(ended ?? err);
      opts.log?.(`${what} (pid ${child.pid}): ${err.message}, so the data folder stays locked until it exits`);
    });
    child.once("exit", (code, signal) => {
      // An exit before the limit is the run's own answer, so the limit can no longer replace its words.
      clearTimeout(limit);
      if (ended) return settle(ended);
      if (code === 0) return settle(null);
      const fail = (): void => settle(Object.assign(new Error(`${basename(program)} ended with ${code ?? signal}`), { stderr, code }));
      if (closed) return fail();
      // A postmaster still holding the pipe would keep it open, so the wait for its close is short.
      const drain = setTimeout(fail, STDERR_DRAIN_MS);
      child.stderr.once("close", () => {
        clearTimeout(drain);
        fail();
      });
    });
  });
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/** The log's lines from `offset` on: the last 256 KiB of them, or of the whole file when it was rotated in between. */
async function linesSince(file: string, offset: number): Promise<string[]> {
  try {
    const handle = await open(file, "r");
    try {
      const { size } = await handle.stat();
      const from = size < offset ? 0 : offset;
      const length = Math.min(size - from, 256 * 1024);
      const buf = Buffer.alloc(length);
      await handle.read(buf, 0, length, size - length);
      return buf
        .toString("utf8")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    } finally {
      await handle.close();
    }
  } catch {
    return [];
  }
}

/** Spawned for a long command whose output is not wanted in memory. */
export function spawnQuiet(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString("utf8")).slice(-8192);
    });
    child.on("error", (err) => resolve({ code: -1, stderr: err.message }));
    child.on("close", (code) => resolve({ code, stderr }));
  });
}
