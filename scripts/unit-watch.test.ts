import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

/*
 * scripts/unit-watch.ts, the unit job's step shell, run on a step of its
 * own in a folder of its own, as GitHub runs it: a file stuck in a
 * synchronous loop is named by the deadline and its process ended.
 */

const WATCH = fileURLToPath(new URL("./unit-watch.ts", import.meta.url));

/** The watcher run on `step` as the step's script, with the deadline `seconds` from now: its exit code and all it printed. */
function watch(dir: string, step: string, seconds: number): Promise<{ code: number | null; output: string }> {
  writeFileSync(path.join(dir, "step.sh"), `${step}\n`);
  // No NODE_TEST_CONTEXT, which would tell the step's runner it runs inside this one.
  const child = spawn(process.execPath, [WATCH, path.join(dir, "step.sh")], {
    cwd: dir,
    env: { PATH: process.env.PATH, UNIT_DEADLINE: String(Math.floor(Date.now() / 1000) + seconds) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (c: Buffer) => (output += c.toString()));
  child.stderr.on("data", (c: Buffer) => (output += c.toString()));
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ code: null, output });
    }, 60_000);
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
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
    writeFileSync(path.join(dir, "stuck.test.ts"), 'import { test } from "node:test";\ntest("spins", () => {\n  for (;;);\n});\n');
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("a file stuck in a synchronous loop at the deadline is named with its pid and how long it ran, then ended, and the step fails", async () => {
    // Long enough for the runner to start the file on a busy machine.
    const { code, output } = await watch(dir, "node --test --test-timeout=180000 --test-force-exit quick.test.ts stuck.test.ts", 6);
    const named = /^ {2}pid (\d+), running (?:\d+:)?\d\d:\d\d, stuck\.test\.ts$/m.exec(output);
    assert.ok(named, output);
    const pid = Number(named[1]);
    const gone = await ended(pid);
    // A spinning process left behind would hold a core for good.
    if (!gone) process.kill(pid, "SIGKILL");
    assert.equal(gone, true, "the stuck file's process was ended");
    assert.equal(code, 1, output);
    assert.match(output, /^The step is still running at its deadline\. Test files still running:$/m);
    assert.doesNotMatch(output, /quick\.test\.ts$/m, "a file that finished is not named");
  });

  test("a step that ends before its deadline ends the watcher with its own exit code", async () => {
    assert.equal((await watch(dir, "node --test quick.test.ts", 60)).code, 0);
    assert.equal((await watch(dir, "exit 3", 60)).code, 3);
  });
});
