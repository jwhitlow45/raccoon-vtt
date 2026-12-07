import { execFileSync, spawn } from "node:child_process";

/**
 * The unit job's step shell (.github/workflows/ci.yml):
 *
 *   shell: node scripts/unit-watch.ts {0}
 *
 * It runs the step's script as GitHub's own bash shell does. If the script
 * still runs at UNIT_DEADLINE, in unix seconds, it prints each test file
 * process still running, with its pid, how long it has run and its path,
 * then ends the step's processes and fails. Node's --test-timeout and
 * --test-force-exit cannot end a file stuck in a synchronous loop, and the
 * runner reports files in order, so a stalled shard would otherwise run to
 * the job's limit and be cancelled naming no file.
 */

const USAGE = "Usage: UNIT_DEADLINE=<unix seconds> node scripts/unit-watch.ts <script>";
const ACTIONS = process.env.GITHUB_ACTIONS === "true";

type Proc = { pid: number; ppid: number; elapsed: string; args: string };

/** Every process, in columns that read the same from Linux's ps and macOS's. */
function processes(): Proc[] {
  return execFileSync("ps", ["-A", "-o", "pid=,ppid=,etime=,args="], { encoding: "utf8" })
    .split("\n")
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), elapsed: m[3]!, args: m[4]!.trim() }] : [];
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

function stalled(step: number): void {
  const tree = treeOf(step, processes());
  // The runner alone: Node 24 starts each file's process with --test-concurrency and the like, which `\b` would match too.
  // Each of the runner's children runs one test file, which its command line names last.
  const runners = new Set(tree.filter((p) => /^(\S*\/)?node --test(\s|$)/.test(p.args)).map((p) => p.pid));
  const files = tree.filter((p) => runners.has(p.ppid));
  const heading = `The step is still running at its deadline. ${files.length > 0 ? "Test files still running:" : "No test file is running. The step's processes:"}`;
  console.log(ACTIONS ? `::error title=Unit shard stalled::${heading}` : heading);
  for (const p of files.length > 0 ? files : tree) console.log(`  pid ${p.pid}, running ${p.elapsed}, ${files.length > 0 ? p.args.split(/\s+/).at(-1) : p.args}`);
  for (const p of tree) {
    try {
      process.kill(p.pid, "SIGKILL");
    } catch {
      // It ended since ps listed it.
    }
  }
  process.exit(1);
}

const script = process.argv[2];
const deadline = Number(process.env.UNIT_DEADLINE);
if (script === undefined || !(deadline > 0)) {
  console.error(USAGE);
  process.exit(2);
}
const child = spawn("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], { stdio: "inherit" });
const timer = setTimeout(() => stalled(child.pid!), Math.max(0, deadline * 1000 - Date.now()));
child.on("exit", (code) => {
  clearTimeout(timer);
  process.exit(code ?? 1);
});
