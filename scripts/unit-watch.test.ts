import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

/*
 * scripts/unit-watch.ts, the unit job's step shell, run on a step of its
 * own in a folder of its own, as GitHub runs it: a file stuck in a
 * synchronous wait, or kept running by a handle that a test left open, is
 * named by the deadline and its process ended.
 */

const WATCH = fileURLToPath(new URL("./unit-watch.ts", import.meta.url));

/**
 * Sends SIGKILL to a process group by its leader's pid, and ignores one already gone. A pid file read before the step
 * wrote it gives 0 (NaN when garbled), and kill(-0) is this runner's own group, kill(-1) every process it may signal.
 */
function killGroup(pid: number | undefined): void {
  if (pid === undefined || !(pid > 1)) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Gone already.
  }
}

type Run = { seconds: number; env?: Record<string, string>; during?: (watcher: ChildProcess) => Promise<void> };

/**
 * The watcher run on `step` as the step's script, with the deadline `seconds` from now: its exit code and all it
 * printed. It runs in a group of its own and the step in another, as the watcher makes it, both killed whole once it
 * ends, whatever happened, so a watcher that failed before ending the step leaves nothing running.
 */
async function watch(dir: string, step: string, { seconds, env = {}, during }: Run): Promise<{ code: number | null; output: string }> {
  const stepPid = path.join(dir, "step.pid");
  rmSync(stepPid, { force: true });
  writeFileSync(path.join(dir, "step.sh"), `echo $$ > step.pid\n${step}\n`);
  // No NODE_TEST_CONTEXT, which would tell the step's runner it runs inside this one.
  const child = spawn(process.execPath, [WATCH, path.join(dir, "step.sh")], {
    cwd: dir,
    env: { PATH: process.env.PATH, UNIT_DEADLINE: String(Math.floor(Date.now() / 1000) + seconds), ...env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  let output = "";
  child.stdout.on("data", (c: Buffer) => (output += c.toString()));
  child.stderr.on("data", (c: Buffer) => (output += c.toString()));
  try {
    const closed = new Promise<{ code: number | null; output: string }>((resolve) => {
      const timer = setTimeout(() => resolve({ code: null, output }), (seconds + 60) * 1000);
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({ code, output });
      });
    });
    await during?.(child);
    return await closed;
  } finally {
    killGroup(child.pid);
    if (existsSync(stepPid)) killGroup(Number(readFileSync(stepPid, "utf8")));
  }
}

/** The pid a step wrote to `file`, once it has: a step's own start, which no deadline here waits on. */
async function written(dir: string, file: string): Promise<number> {
  for (const until = Date.now() + 30_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 50))) {
    const text = existsSync(path.join(dir, file)) ? readFileSync(path.join(dir, file), "utf8").trim() : "";
    if (text !== "") return Number(text);
  }
  throw new Error(`${file} was never written`);
}

/** A step that runs `sleep 300` in the foreground, which writes its pid to sleeping.pid first. */
const SLEEP = "bash -c 'echo $$ > sleeping.pid; exec sleep 300'";

/**
 * Whether the process is gone within a few seconds, which its reaping by the system may take once it is killed. A pid
 * that names no process (NaN from a garbled file, 0 or 1) would read as ended, or as this runner's group, so it fails.
 */
async function ended(pid: number): Promise<boolean> {
  assert.ok(pid > 1, `${pid} names no process to watch`);
  for (const until = Date.now() + 5_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 50))) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
  }
  return false;
}

describe("the unit job's watcher", () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), "unit-watch-"));
    writeFileSync(path.join(dir, "quick.test.ts"), 'import { test } from "node:test";\ntest("passes", () => {});\n');
    writeFileSync(path.join(dir, "open.test.ts"), 'import { test } from "node:test";\ntest("leaves a timer", () => void setInterval(() => {}, 1e6));\n');
    // A wait no timer can end, as a synchronous loop's, without holding a core while it lasts. Before it, the file starts
    // a process whose command line begins as the runner's does, with a child of its own, as a test's helper may.
    const helper = "const sleep = require('node:child_process').spawn('sleep', ['300'], { stdio: 'ignore' }); require('node:fs').writeFileSync('sleep.pid', String(sleep.pid)); setInterval(() => {}, 1e6);";
    writeFileSync(
      path.join(dir, "stuck.test.ts"),
      [
        'import { spawn } from "node:child_process";',
        'import { writeFileSync } from "node:fs";',
        'import { test } from "node:test";',
        'test("waits", () => {',
        `  const helper = spawn(process.execPath, ["--test-reporter=tap", "-e", ${JSON.stringify(helper)}], { stdio: "ignore", env: { PATH: process.env.PATH } });`,
        '  writeFileSync("helper.pid", String(helper.pid));',
        "  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);",
        "});",
        "",
      ].join("\n"),
    );
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("a file stuck in a synchronous wait at the deadline and one with a handle left open are named alone, each with its pid, how long it ran and its processor time, they and what they started are ended, and the step fails", async () => {
    // Far longer than the runner takes to start the files and finish one, even on a loaded machine.
    const { code, output } = await watch(dir, "node --test --test-timeout=180000 open.test.ts quick.test.ts stuck.test.ts", { seconds: 20, env: { GITHUB_ACTIONS: "true" } });
    const named = output.match(/^ {2}pid .*$/gm) ?? [];
    // Linux's ps gives the processor time as 00:00:03, macOS's as 0:03.21.
    const files = named.map((line) => /^ {2}pid (\d+), running (?:\d+:)?\d\d:\d\d, processor time ((?:\d+:)?\d+:\d\d(?:\.\d+)?), (\w+\.test\.ts)$/.exec(line));
    assert.deepEqual(files.map((file) => file?.[3]).sort(), ["open.test.ts", "stuck.test.ts"], `these two alone, not a finished file or a process a file started: ${output}`);
    for (const file of files) {
      const took = file![2]!.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
      assert.ok(took < 10, `a file that waits took ${took} s of processor time, not the 20 it ran`);
    }
    for (const pid of [...files.map((file) => Number(file![1])), await written(dir, "helper.pid"), await written(dir, "sleep.pid")]) assert.equal(await ended(pid), true, `process ${pid} was ended`);
    assert.equal(code, 1, output);
    assert.match(output, /^The step is still running at its deadline\. Test files still running:$/m);
    // The run's error annotation names the files too, its lines kept to one.
    assert.match(output, /^::error title=Unit shard stalled::The step is still running at its deadline\. Test files still running:(%0A {2}pid \d+, running [\d:]+, processor time [\d:.]+, (open|stuck)\.test\.ts){2}$/m);
  });

  test("when ps cannot list the step's processes, the watcher says so and still kills them all at the deadline", async () => {
    // A PATH with bash and sleep but no ps.
    const bin = path.join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    for (const name of ["bash", "sleep"]) {
      const from = (process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, name)).find((f) => existsSync(f));
      assert.ok(from, `${name} is on PATH`);
      if (!existsSync(path.join(bin, name))) symlinkSync(from, path.join(bin, name));
    }
    rmSync(path.join(dir, "sleeping.pid"), { force: true });
    // The step's start, a shell and a sleep, takes milliseconds.
    const { code, output } = await watch(dir, SLEEP, { seconds: 10, env: { PATH: bin } });
    assert.equal(code, 1, output);
    assert.match(output, /^The step is still running at its deadline\. Listing its processes failed: /m);
    assert.equal(await ended(await written(dir, "sleeping.pid")), true, "the step's sleep was ended");
  });

  test("a stop signal reaches the step's processes, and the watcher exits as the step does", async () => {
    rmSync(path.join(dir, "sleeping.pid"), { force: true });
    let sleeping = 0;
    const { code, output } = await watch(dir, SLEEP, {
      seconds: 60,
      during: async (watcher) => {
        sleeping = await written(dir, "sleeping.pid");
        watcher.kill("SIGTERM");
      },
    });
    assert.equal(code, 143, output);
    assert.equal(await ended(sleeping), true, "the step's sleep was ended");
  });

  test("a step that ends before its deadline ends the watcher with its own exit code", async () => {
    assert.equal((await watch(dir, "node --test quick.test.ts", { seconds: 60 })).code, 0);
    assert.equal((await watch(dir, "exit 3", { seconds: 60 })).code, 3);
  });
});

describe("the cleanup's group kill", () => {
  test("signals a group only by a pid that names one: never 0, 1, a negative or NaN, as an empty or garbled pid file gives", (t) => {
    // Mocked, so a guard that lets one through records it rather than killing this runner's group.
    const kill = t.mock.method(process, "kill", () => true);
    for (const pid of [undefined, 0, Number.NaN, 1, -5, Number("")]) killGroup(pid);
    assert.deepEqual(kill.mock.calls.map((c) => c.arguments), []);
    killGroup(12345);
    assert.deepEqual(kill.mock.calls.map((c) => c.arguments), [[-12345, "SIGKILL"]]);
  });
});

describe("the check that a process ended", () => {
  test("refuses a pid that names none, which would read as ended or as this runner's group", async () => {
    for (const pid of [Number(""), Number.NaN, 0, 1]) await assert.rejects(ended(pid), /names no process to watch/, String(pid));
  });
});
