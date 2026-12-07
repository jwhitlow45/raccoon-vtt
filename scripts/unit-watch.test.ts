import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

/*
 * scripts/unit-watch.ts, the unit job's step shell, run on a step of its
 * own in a folder of its own, as GitHub runs it: a file stuck in a
 * synchronous wait is named by the deadline and its process ended.
 */

const WATCH = fileURLToPath(new URL("./unit-watch.ts", import.meta.url));

/** Sends SIGKILL to a process group by its leader's pid, and ignores one already gone. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Gone already.
  }
}

/**
 * The watcher run on `step` as the step's script, with the deadline `seconds` from now: its exit code and all it
 * printed. It runs in a group of its own, killed whole once it ends, whatever happened, so a watcher that failed
 * before ending the step leaves nothing running.
 */
async function watch(dir: string, step: string, seconds: number, env: Record<string, string> = {}): Promise<{ code: number | null; output: string }> {
  writeFileSync(path.join(dir, "step.sh"), `${step}\n`);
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
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ code: null, output }), (seconds + 60) * 1000);
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve({ code, output });
      });
    });
  } finally {
    killGroup(child.pid);
  }
}

/** Whether the process is gone within a few seconds, which its reaping by the system may take once it is killed. */
async function ended(pid: number): Promise<boolean> {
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

  test("a file stuck in a synchronous wait at the deadline is named alone with its pid and how long it ran, it and what it started are ended, and the step fails", async () => {
    // Far longer than the runner takes to start both files and finish one, even on a loaded machine.
    const { code, output } = await watch(dir, "node --test --test-timeout=180000 --test-force-exit quick.test.ts stuck.test.ts", 20);
    const named = output.match(/^ {2}pid .*$/gm) ?? [];
    assert.equal(named.length, 1, `the stuck file alone, not a finished file or a process the file started: ${output}`);
    const file = /^ {2}pid (\d+), running (?:\d+:)?\d\d:\d\d, stuck\.test\.ts$/.exec(named[0]!);
    assert.ok(file, output);
    for (const pid of [file[1]!, readFileSync(path.join(dir, "helper.pid"), "utf8"), readFileSync(path.join(dir, "sleep.pid"), "utf8")]) assert.equal(await ended(Number(pid)), true, `process ${pid} was ended`);
    assert.equal(code, 1, output);
    assert.match(output, /^The step is still running at its deadline\. Test files still running:$/m);
  });

  test("a step that ends before its deadline ends the watcher with its own exit code", async () => {
    assert.equal((await watch(dir, "node --test quick.test.ts", 60)).code, 0);
    assert.equal((await watch(dir, "exit 3", 60)).code, 3);
  });
});
