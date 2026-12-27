import { execFileSync, spawn } from "node:child_process";
import { constants } from "node:os";

/**
 * The unit job's step shell (.github/workflows/ci.yml):
 *
 *   shell: node scripts/unit-watch.ts {0}
 *
 * It runs the step's script as `shell: bash` does (bash --noprofile --norc
 * -eo pipefail), in a process group of its own. If the script still runs
 * at UNIT_DEADLINE, in unix seconds, it prints each test file process still
 * running, with its pid, how long it has run, the processor time it took and
 * its path, then kills the group and fails. A file that took next to no
 * processor time waits on something, and one that took nearly all of it
 * loops. Node's --test-timeout ends neither a file stuck in a synchronous
 * loop nor one that a test left a handle open in, and the runner reports
 * files in order, so a stalled shard would otherwise run to the job's limit
 * and be cancelled naming no file.
 */

const USAGE = "Usage: UNIT_DEADLINE=<unix seconds> node scripts/unit-watch.ts <script>";
const ACTIONS = process.env.GITHUB_ACTIONS === "true";

type Proc = { pid: number; ppid: number; elapsed: string; cpu: string; args: string };

/** Every process, in columns that read the same from Linux's ps and macOS's, each command line whole however long. */
function processes(): Proc[] {
  return execFileSync("ps", ["-ww", "-A", "-o", "pid=,ppid=,etime=,time=,args="], { encoding: "utf8" })
    .split("\n")
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), elapsed: m[3]!, cpu: m[4]!, args: m[5]!.trim() }] : [];
    });
}

/** The process and every one under it. ps need not list a parent before its children, so the set grows until it stops. */
function treeOf(root: number, all: readonly Proc[]): Proc[] {
  const pids = new Set([root]);
  for (let size = 0; size !== pids.size; ) {
    size = pids.size;
    for (const p of all) if (pids.has(p.ppid)) pids.add(p.pid);
  }
  return all.filter((p) => pids.has(p.pid));
}

/** What the step runs at its deadline: the lines to print, and the processes ps listed under it, none when it could not. */
function report(step: number): { lines: string[]; tree: Proc[] } {
  let tree: Proc[];
  try {
    tree = treeOf(step, processes());
  } catch (err) {
    return { lines: [`The step is still running at its deadline. Listing its processes failed: ${(err as Error).message}`], tree: [] };
  }
  // The runner alone: Node 24 starts each file's process with --test-concurrency and the like, which `\b` would match too.
  // Each of the runner's children runs one test file, which its command line names last.
  const runners = new Set(tree.filter((p) => /^(\S*\/)?node --test(\s|$)/.test(p.args)).map((p) => p.pid));
  const files = tree.filter((p) => runners.has(p.ppid));
  if (files.length > 0) return { lines: ["The step is still running at its deadline. Test files still running:", ...files.map((p) => `  pid ${p.pid}, running ${p.elapsed}, processor time ${p.cpu}, ${p.args.split(/\s+/).at(-1)}`)], tree };
  return { lines: ["The step is still running at its deadline. No test file is running. The step's processes:", ...tree.map((p) => `  pid ${p.pid}, running ${p.elapsed}, processor time ${p.cpu}, ${p.args}`)], tree };
}

/** Sends a signal to a process, or to a group by its negative id, and ignores one already gone. */
function signal(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(pid, sig);
  } catch {
    // It ended first.
  }
}

/** A workflow command's message, kept to one line however many it holds (GitHub's escaping). */
const escaped = (text: string) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

function stalled(step: number): void {
  const { lines, tree } = report(step);
  for (const line of lines) console.log(line);
  if (ACTIONS) console.log(`::error title=Unit shard stalled::${escaped(lines.join("\n"))}`);
  // The group holds the whole tree, but a test may start a session of its own, which only the listed pids reach.
  for (const p of tree) signal(p.pid, "SIGKILL");
  signal(-step, "SIGKILL");
  process.exit(1);
}

const script = process.argv[2];
const deadline = Number(process.env.UNIT_DEADLINE);
if (script === undefined || !(deadline > 0)) {
  console.error(USAGE);
  process.exit(2);
}
// A group of its own, so the deadline's kill and a stop signal reach every process the step started, even when ps fails.
const child = spawn("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], { stdio: "inherit", detached: true });
const step = child.pid!;
const timer = setTimeout(() => stalled(step), Math.max(0, deadline * 1000 - Date.now()));
// A cancelled job stops this process, and the step's group, apart from it, would not hear of it.
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => signal(-step, sig));
child.on("exit", (code, sig) => {
  clearTimeout(timer);
  process.exit(code ?? 128 + (sig === null ? 0 : constants.signals[sig]));
});
