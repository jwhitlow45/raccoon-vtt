import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** What the tests of the workflows read them by, and run their steps with. */

export const readWorkflow = (file: string): string => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");

/** The first `run:` after line `from`: its one line, or a `|` block without its indent, as GitHub hands it to bash. */
export function runAfter(lines: readonly string[], from: number): string {
  const run = lines.findIndex((l, i) => i > from && /^ +run: /.test(l));
  assert.ok(run >= 0, "no run: to read");
  const first = lines[run]!.trim();
  if (first !== "run: |") return first.slice("run: ".length);
  const indent = lines[run + 1]!.length - lines[run + 1]!.trimStart().length;
  const body: string[] = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n").trimEnd();
}

/** The readers of one workflow's text. Each takes another text where a check compares two. */
export function readerOf(workflow: string) {
  /** A job's YAML block, so a check cannot match another job. */
  const jobBlock = (name: string, text = workflow): string => {
    const block = text.split(`\n  ${name}:\n`)[1];
    assert.ok(block, `no job named ${name}`);
    return block.split(/\n {2}[\w-]+:\n/)[0]!;
  };
  /** The `run:` script of the step named `step`. */
  const stepScript = (step: string, text = workflow): string => {
    const lines = text.split("\n");
    const at = lines.findIndex((l) => l.trim() === `- name: ${step}`);
    assert.ok(at >= 0, `no step named "${step}"`);
    return runAfter(lines, at);
  };
  return { jobBlock, stepScript };
}

/** The workflow commands a step printed, such as `::error::`. */
export const commands = (out: string): string[] => out.split("\n").filter((l) => l.startsWith("::"));

/** A value as a workflow command writes it. */
export const escaped = (v: string): string => v.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/**
 * Runs a step's script in bash as a workflow's shell does, in `dir`, with
 * `tools` as stand-ins first on PATH. A stand-in notes a call as a line of
 * $CALLS, and the step writes its outputs to $GITHUB_OUTPUT.
 */
export function runBash(dir: string, script: string, opts: { env: Record<string, string>; tools: Record<string, string>; cwd?: string | undefined; pipefail?: boolean }) {
  for (const [name, body] of Object.entries(opts.tools)) {
    writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}`);
    chmodSync(path.join(dir, name), 0o755);
  }
  writeFileSync(path.join(dir, "output"), "");
  writeFileSync(path.join(dir, "calls"), "");
  const run = spawnSync("bash", ["--noprofile", "--norc", "-e", ...(opts.pipefail ? ["-o", "pipefail"] : []), "-c", script], {
    encoding: "utf8",
    cwd: opts.cwd ?? dir,
    env: { PATH: `${dir}:${process.env.PATH ?? ""}`, GITHUB_REPOSITORY: "example/raccoon-vtt", GITHUB_OUTPUT: path.join(dir, "output"), CALLS: path.join(dir, "calls"), RUNNER_TEMP: dir, ...opts.env },
  });
  const lines = (file: string) => readFileSync(path.join(dir, file), "utf8").split("\n").filter(Boolean);
  return { status: run.status, out: run.stdout + run.stderr, outputs: lines("output"), calls: lines("calls") };
}
