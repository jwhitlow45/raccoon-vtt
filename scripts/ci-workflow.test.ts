import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { SHARDS } from "./ci-scope.ts";
import { plan, SLOW, type Durations } from "./e2e-shard-plan.ts";

/*
 * .github/workflows/ci.yml's pull request rule and its CI passed job, the
 * one check main's ruleset requires. A pull request from this repository's
 * own ci/ branch skips every job, since the push run on that commit runs
 * them. Elsewhere CI passed fails unless every job passed or was skipped by
 * the file's own design.
 */

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

/** The condition, as ci.yml writes it, for a pull request whose commit the push run tests. */
const PUSH_TESTED = "startsWith(github.head_ref, 'ci/') && github.event.pull_request.head.repo.full_name == github.repository";

/** The jobs, in order: the keys under `jobs:`. */
const jobs = [...workflow.split("\njobs:\n")[1]!.matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]!);

/** A job's YAML block, so a check cannot match another job. */
function jobBlock(name: string, text = workflow): string {
  const block = text.split(`\n  ${name}:\n`)[1];
  assert.ok(block, `no job named ${name}`);
  return block.split(/\n {2}[\w-]+:\n/)[0]!;
}

/** The gate step's script: the lines of its `run: |` block, as GitHub hands them to bash. */
function gateScript(): string {
  const lines = jobBlock("ci-passed").split("\n");
  const run = lines.findIndex((l) => l.trim() === "run: |");
  assert.ok(run >= 0, "the CI passed job has no run block");
  const indent = lines[run + 1]!.length - lines[run + 1]!.trimStart().length;
  const body: string[] = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

type Results = { build: string; "typecheck-int": string; "int-clock": string; unit: string; e2e: string; "e2e-macos": string; "lan-webkit": string };

const PASSED: Results = { build: "success", "typecheck-int": "success", "int-clock": "success", unit: "success", e2e: "success", "e2e-macos": "skipped", "lan-webkit": "success" };

/** The gate run with these job results and build outputs, as GitHub's default bash runs a step. */
function gate(results: Results, outputs: { macosFiles?: string; docsOnly?: string; pushTested?: boolean } = {}): { status: number | null; out: string } {
  const run = spawnSync("bash", ["--noprofile", "--norc", "-e", "-c", gateScript()], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      PUSH_TESTED: String(outputs.pushTested ?? false),
      BUILD: results.build,
      TYPECHECK_INT: results["typecheck-int"],
      INT_CLOCK: results["int-clock"],
      UNIT: results.unit,
      E2E: results.e2e,
      E2E_MACOS: results["e2e-macos"],
      LAN_WEBKIT: results["lan-webkit"],
      MACOS_FILES: outputs.macosFiles ?? "0",
      DOCS_ONLY: outputs.docsOnly ?? "false",
    },
  });
  return { status: run.status, out: run.stdout + run.stderr };
}

describe("CI passed", () => {
  test("passes when every job passed and e2e-macos had no files to run", () => {
    const r = gate(PASSED);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /e2e-macos had nothing to run/);
  });

  test("passes when e2e-macos ran its files and passed", () => {
    assert.equal(gate({ ...PASSED, "e2e-macos": "success" }, { macosFiles: "2" }).status, 0);
  });

  test("passes a docs-only push, which skips e2e-macos even with files listed", () => {
    assert.equal(gate(PASSED, { macosFiles: "2", docsOnly: "true" }).status, 0);
  });

  test("passes a docs-only push, which skips the integration tests on the real clock, and fails any other that skips them", () => {
    assert.equal(gate({ ...PASSED, "int-clock": "skipped" }, { docsOnly: "true" }).status, 0);
    const r = gate({ ...PASSED, "int-clock": "skipped" });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error::Not every job passed: int-clock \(skipped\)\.$/m);
  });

  test("passes a docs-only push, which skips the LAN file in WebKit, and fails any other that skips it", () => {
    assert.equal(gate({ ...PASSED, "lan-webkit": "skipped" }, { docsOnly: "true" }).status, 0);
    const r = gate({ ...PASSED, "lan-webkit": "skipped" });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error::Not every job passed: lan-webkit \(skipped\)\.$/m);
    // A docs-only skip counts only when the build that decided it passed.
    const broken = gate({ ...PASSED, build: "failure", "lan-webkit": "skipped" }, { docsOnly: "true" });
    assert.equal(broken.status, 1, broken.out);
    assert.match(broken.out, / lan-webkit \(skipped\)/);
  });

  test("fails when e2e-macos was skipped though it had files to run", () => {
    const r = gate(PASSED, { macosFiles: "2" });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error::Not every job passed: e2e-macos \(skipped\)\.$/m);
  });

  test("fails a failed build and names every job it took down, e2e-macos's skip included", () => {
    const r = gate({ ...PASSED, build: "failure", "int-clock": "skipped", e2e: "skipped", "lan-webkit": "skipped" });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error::Not every job passed: build \(failure\) int-clock \(skipped\) e2e \(skipped\) e2e-macos \(skipped\) lan-webkit \(skipped\)\.$/m);
  });

  for (const job of ["build", "typecheck-int", "int-clock", "unit", "e2e", "e2e-macos", "lan-webkit"] as const) {
    for (const result of ["failure", "cancelled", "skipped"]) {
      if (job === "e2e-macos" && result === "skipped") continue;
      test(`fails when ${job} ended ${result}`, () => {
        const r = gate({ ...PASSED, [job]: result }, { macosFiles: job === "e2e-macos" ? "1" : "0" });
        assert.equal(r.status, 1, r.out);
        assert.ok(r.out.includes(` ${job} (${result})`), r.out);
      });
    }
  }

  test("passes a pull request from this repository's ci/ branch, where every job skipped", () => {
    const skipped = { build: "skipped", "typecheck-int": "skipped", "int-clock": "skipped", unit: "skipped", e2e: "skipped", "e2e-macos": "skipped", "lan-webkit": "skipped" };
    const r = gate(skipped, { macosFiles: "", docsOnly: "", pushTested: true });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /push run/);
    assert.equal(gate(skipped, { macosFiles: "", docsOnly: "" }).status, 1);
  });
});

describe("ci.yml's jobs", () => {
  test("CI passed is the last job and needs every other one, whatever they ended in", () => {
    assert.equal(jobs.at(-1), "ci-passed");
    const block = jobBlock("ci-passed");
    assert.deepEqual(/\n {4}needs: \[(.+)\]\n/.exec(block)?.[1]?.split(", "), jobs.slice(0, -1));
    assert.match(block, /\n {4}if: \$\{\{ always\(\) \}\}\n/);
    assert.match(block, /\n {4}permissions: \{\}\n/);
  });

  test("CI passed reads every job's result and checks each one", () => {
    const block = jobBlock("ci-passed");
    const script = gateScript();
    for (const job of jobs.slice(0, -1)) {
      const variable = job.toUpperCase().replaceAll("-", "_");
      assert.ok(block.includes(`${variable}: \${{ needs.${job}.result }}`), `${job}'s result`);
      assert.ok(script.includes(`"${job}=$${variable}"`), `${job} in the check`);
    }
  });

  test("CI passed takes another name in a pull request the push run tests, so main's required check is only ever the push run's", () => {
    const block = `\n${jobBlock("ci-passed")}`;
    assert.ok(block.includes(`\n    name: \${{ ${PUSH_TESTED} && 'Tested by the push run' || 'CI passed' }}\n`), block);
    assert.ok(block.includes(`PUSH_TESTED: \${{ ${PUSH_TESTED} }}\n`), block);
  });

  test("the jobs that start a run skip in a pull request the push run tests, and the rest wait on the build", () => {
    assert.ok(jobBlock("build").startsWith(`    if: \${{ !(${PUSH_TESTED}) }}\n`));
    assert.ok(jobBlock("unit").startsWith(`    if: \${{ !(${PUSH_TESTED}) }}\n`));
    assert.match(jobBlock("typecheck-int"), new RegExp(`^ {4}needs: build\\n {4}if: \\$\\{\\{ !cancelled\\(\\) && !\\(${PUSH_TESTED.replace(/[()|.]/g, "\\$&")}\\) \\}\\}\\n`));
    for (const job of jobs.filter((j) => !["build", "unit", "typecheck-int", "ci-passed"].includes(j))) {
      const block = jobBlock(job);
      assert.match(block, /^ {4}needs: build\n/, `${job} needs the build`);
      assert.doesNotMatch(/^ {4}if: (.*)$/m.exec(block)?.[1] ?? "", /always\(\)|cancelled\(\)/, `${job} would run without the build`);
    }
  });
});

describe("the unit job", () => {
  test("runs Node's own shards of the files pnpm test runs, one per matrix entry, under a limit below the old 30 minutes", () => {
    const block = jobBlock("unit");
    const shards = /\n {8}shard: \[(.+)\]\n/.exec(block)?.[1]?.split(", ");
    assert.deepEqual(shards, ["1", "2", "3", "4", "5"]);
    // Node 24 reads an option after the patterns as one more pattern, so every shard would run the whole suite.
    const run = /\n {8}run: (node --test .+)\n/.exec(block)?.[1];
    assert.ok(run, block);
    const words = run.replace(/\$\{\{ (.+?) \}\}/g, "<$1>").match(/"[^"]*"|\S+/g)!;
    // It ends every file in process.exit(), where Node can wait for V8's workers without end (nodejs/node issues 64274 and 67596). scripts/unit-watch.ts names a file that a test left a handle open in.
    assert.ok(!words.includes("--test-force-exit"), "a forced exit can hang a file whose tests have all passed");
    // The timeout names a test that never ends.
    assert.deepEqual(words.slice(0, 4), ["node", "--test", "--test-timeout=180000", "--test-shard=<matrix.shard>/<strategy.job-total>"]);
    const patterns = words.slice(4);
    assert.ok(patterns.length > 0 && patterns.every((w) => w.startsWith('"')), "only quoted patterns follow the flag");
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: { test: string } };
    assert.equal(`node --test ${patterns.join(" ")}`, pkg.scripts.test.replaceAll('\\"', '"'), "the patterns of pnpm test");
    assert.match(block, /\n {4}strategy:\n {6}fail-fast: false\n/);
    assert.ok(Number(/timeout-minutes: (\d+)/.exec(block)?.[1]) <= 20, "a real limit, not a raised one");
  });

  test("CI passed reads the one result that every shard feeds", () => {
    assert.ok(jobBlock("ci-passed").includes("UNIT: ${{ needs.unit.result }}"));
  });

  test("a shard still running 3 minutes inside the job's limit names each test file still running and fails (scripts/unit-watch.ts)", () => {
    const block = jobBlock("unit");
    const limit = Number(/timeout-minutes: (\d+)/.exec(block)?.[1]);
    // The first step, so the minutes count from near the job's start.
    const deadline = `\n      - name: Deadline for the shard\n        run: echo "UNIT_DEADLINE=$(( $(date +%s) + (${limit} - 3) * 60 ))" >> "$GITHUB_ENV"\n`;
    assert.match(block.split(deadline)[0]!, /\n {4}steps:(\n {6}#.*)*$/, "the deadline is the first step");
    assert.match(block, /\n {6}- name: Unit tests, shard .+\n {8}shell: node scripts\/unit-watch\.ts \{0\}\n {8}run: node --test /);
  });
});

describe("the lan-webkit job", () => {
  /** The limit of the step that installs WebKit's system packages. */
  const packagesLimit = () => Number(/- name: WebKit's system packages\n {8}timeout-minutes: (\d+)\n/.exec(jobBlock("lan-webkit"))?.[1]);

  /** A step's `run:` script within one job of ci.yml, or of `text`, as GitHub hands it to bash. */
  function stepIn(job: string, name: string, text = workflow): string {
    const lines = jobBlock(job, text).split("\n");
    const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
    assert.ok(at >= 0, `${job} has no step named "${name}"`);
    const run = lines.findIndex((l, i) => i > at && /^ +run: /.test(l));
    const first = lines[run]!.trim();
    if (first !== "run: |") return first.slice("run: ".length);
    const indent = lines[run + 1]!.length - lines[run + 1]!.trimStart().length;
    const body: string[] = [];
    for (const line of lines.slice(run + 1)) {
      if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
      body.push(line.slice(indent));
    }
    return body.join("\n");
  }

  test("runs e2e/local-lan.e2e.ts after the build in Chromium and WebKit, skipped only for a docs-only push", () => {
    const block = jobBlock("lan-webkit");
    assert.match(block, /^ {4}needs: build\n {4}if: \$\{\{ needs\.build\.outputs\.docs-only != 'true' \}\}\n/);
    assert.match(block, /\n {6}E2E_BROWSERS: chromium,webkit\n/);
    assert.equal(stepIn("lan-webkit", "e2e/local-lan.e2e.ts in Chromium and WebKit"), 'node scripts/e2e-shard.ts 1 1 --only local-lan --deadline "$E2E_DEADLINE"');
  });

  test("installs WebKit's system packages as root, then WebKit, before the run, and sets fonts as the e2e shards do", () => {
    const block = jobBlock("lan-webkit");
    const packages = stepIn("lan-webkit", "WebKit's system packages");
    assert.ok(packages.includes('sudo env "PATH=$PATH" timeout --kill-after=20s "$limit" node_modules/.bin/playwright-core install-deps webkit && exit 0'), "each try has its own limit, from root so the kill reaches apt");
    // desktop.yml's step for its browsers, whose tests run it: a first try that fails fast, then a retry without the runner's own mirror.
    const desktop = readFileSync(new URL("../.github/workflows/desktop.yml", import.meta.url), "utf8");
    assert.equal(packages, stepIn("build", "System packages for the browsers", desktop).replace("install-deps chromium webkit", "install-deps webkit"));
    assert.equal(packagesLimit(), Number(/- name: System packages for the browsers\n {8}if: runner\.os == 'Linux'\n {8}timeout-minutes: (\d+)\n/.exec(desktop)?.[1]), "and its limit");
    assert.match(packages, /for attempt in 1 2; do/, "and one retry");
    assert.match(packages, /while dpkg_busy && \[ "\$waited" -lt 300 \]/, "that waits for dpkg's lock first");
    assert.ok(packages.trimEnd().endsWith("exit 1"), "a second failure fails the step");
    assert.ok(packagesLimit() > 0, "a hung step is stopped by its own limit");
    const browser = stepIn("lan-webkit", "WebKit");
    assert.ok(browser.includes("timeout --kill-after=20s 6m pnpm exec playwright-core install webkit && exit 0"), "the browser has its own limit per try");
    assert.ok(!browser.includes("--with-deps"), "and no root");
    assert.match(block, /- name: WebKit\n {8}timeout-minutes: 13\n/);
    assert.ok(block.indexOf("- run: pnpm install --frozen-lockfile") < block.indexOf("- name: WebKit's system packages"));
    assert.ok(block.indexOf("- name: WebKit's system packages") < block.indexOf("- name: WebKit\n"));
    assert.ok(block.indexOf("- name: WebKit\n") < block.indexOf("- name: e2e/local-lan.e2e.ts in Chromium and WebKit"));
    assert.equal(stepIn("lan-webkit", "Roboto as the system font"), stepIn("e2e", "Roboto as the system font"));
    assert.ok(block.includes("name: dist\n          path: dist\n"), "the job runs the build's bundle");
  });

  test("its limit holds both install steps at their worst, and the run", () => {
    const block = jobBlock("lan-webkit");
    const limit = Number(/\n {4}timeout-minutes: (\d+)\n/.exec(`\n${block}`)?.[1]);
    assert.ok(limit >= packagesLimit() + 13 + 20, `${limit} minutes`);
  });

  test("reports inside its own limit, as the e2e shards do", () => {
    const block = jobBlock("lan-webkit");
    const limit = /\n {4}timeout-minutes: (\d+)\n/.exec(`\n${block}`)?.[1];
    assert.equal(stepIn("lan-webkit", "Deadline for the shard"), `echo "E2E_DEADLINE=$(( $(date +%s) + (${limit} - 5) * 60 ))" >> "$GITHUB_ENV"`);
  });
});

describe("the browser the e2e jobs run", () => {
  const nightly = readFileSync(new URL("../.github/workflows/nightly-chrome.yml", import.meta.url), "utf8");

  /** The `run:` script of the step named `name` in a job of ci.yml. */
  function stepRun(job: string, name: string): string {
    const lines = jobBlock(job).split("\n");
    const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
    assert.ok(at >= 0, `${job} has no step named "${name}"`);
    const run = lines.findIndex((l, i) => i > at && /^ +run: \|$/.test(l));
    const indent = lines[run + 1]!.length - lines[run + 1]!.trimStart().length;
    const body: string[] = [];
    for (const line of lines.slice(run + 1)) {
      if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
      body.push(line.slice(indent));
    }
    return body.join("\n");
  }

  test("pins one Chrome for Testing version with a checksum for each platform's zip", () => {
    assert.match(workflow, /\n {2}CHROME_VERSION: \d+\.\d+\.\d+\.\d+\n/);
    assert.match(workflow, /\n {2}CHROME_LINUX64_SHA256: [0-9a-f]{64}\n/);
    assert.match(workflow, /\n {2}CHROME_MAC_ARM64_SHA256: [0-9a-f]{64}\n/);
  });

  test("every job that runs e2e files downloads the pin, checks it, and hands its path to the harness before the run", () => {
    for (const job of jobs.filter((j) => jobBlock(j).includes("run: node scripts/e2e-shard.ts"))) {
      const block = jobBlock(job);
      const script = stepRun(job, "Chrome for Testing");
      const mac = job === "e2e-macos";
      assert.ok(script.includes(`/$CHROME_VERSION/${mac ? "mac-arm64" : "linux64"}/`), `${job} downloads the pinned version for its platform`);
      assert.ok(script.includes(mac ? '"$CHROME_MAC_ARM64_SHA256  ' : '"$CHROME_LINUX64_SHA256  '), `${job} checks the zip against the pinned checksum`);
      assert.match(script, /sha256sum -c|shasum -a 256 -c/);
      assert.match(script, /E2E_CHROME_PATH=.* >> "\$GITHUB_ENV"/);
      assert.ok(block.indexOf("- name: Chrome for Testing") < block.indexOf("run: node scripts/e2e-shard.ts"), `${job} sets the browser up before the run`);
      assert.doesNotMatch(block, /google-chrome --version/, `${job} no longer reports the image's Chrome`);
    }
  });

  test("the Linux jobs download the pin with the same step", () => {
    assert.equal(stepRun("lan-webkit", "Chrome for Testing"), stepRun("e2e", "Chrome for Testing"));
  });

  test("the nightly run is the e2e shards on the image's Chrome, unpinned, and gates nothing", () => {
    assert.match(nightly, /\non:\n {2}schedule:\n {4}- cron: "[^"]+"\n {2}workflow_dispatch:\n/);
    assert.match(nightly, /\npermissions:\n {2}contents: read\n/);
    const code = nightly.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    assert.doesNotMatch(code, /E2E_CHROME_PATH|Chrome for Testing|CHROME_VERSION|secrets\./);
    assert.ok(nightly.includes("- run: google-chrome --version\n"), "the nightly log names the image's Chrome");
    const shards = /\n {8}shard: \[(.+)\]\n/.exec(nightly)?.[1]?.split(", ");
    assert.deepEqual(shards, Array.from({ length: SHARDS }, (_, i) => String(i + 1)), "the same shards as ci.yml");
    assert.ok(!jobBlock("ci-passed").includes("nightly"), "CI passed does not wait on the nightly run");
    const fonts = (text: string) => /- name: Roboto as the system font\n {8}run: \|\n([\s\S]*?)\n {6}\S/.exec(text)?.[1];
    assert.ok(fonts(nightly), "the nightly run sets the fonts");
    assert.equal(fonts(nightly), fonts(workflow), "the fonts step of the e2e job, word for word");
  });
});

describe("the e2e shards' time", () => {
  const nightly = readFileSync(new URL("../.github/workflows/nightly-chrome.yml", import.meta.url), "utf8");
  const limitOf = (text: string) => Number(/\n {4}timeout-minutes: (\d+)\n/.exec(`\n${jobBlock("e2e", text)}`)?.[1]);

  test("both workflows report 5 minutes inside the same limit", () => {
    for (const text of [workflow, nightly]) {
      assert.equal(limitOf(text), limitOf(workflow));
      assert.ok(jobBlock("e2e", text).includes(`run: echo "E2E_DEADLINE=$(( $(date +%s) + (${limitOf(text)} - 5) * 60 ))" >> "$GITHUB_ENV"`));
    }
  });

  // A shard leaves out a file its deadline can't hold at SLOW times the recorded seconds (e2e-shard-plan.ts runLimit), and the first file goes first.
  test("the deadline holds the fullest shard at the slow pace, after the slowest setup", () => {
    const SETUP = 6 * 60;
    const durations = JSON.parse(readFileSync(new URL("../e2e/durations.json", import.meta.url), "utf8")) as Durations;
    const macos = JSON.parse(readFileSync(new URL("../e2e/macos-only.json", import.meta.url), "utf8")) as { files: Record<string, string> };
    const files = readdirSync(new URL("../e2e", import.meta.url)).flatMap((f) => (f.endsWith(".e2e.ts") && !Object.hasOwn(macos.files, f.slice(0, -7)) ? [f.slice(0, -7)] : []));
    const fullest = Math.max(...plan(files, durations, SHARDS).map((s) => s.seconds));
    const deadline = (limitOf(workflow) - 5) * 60;
    assert.ok(SETUP + SLOW * fullest <= deadline, `the fullest shard plans ${fullest} s, so it needs ${SETUP + SLOW * fullest} s of the ${deadline} s its job has: raise the e2e job's limit in both workflows, or split the files`);
  });
});

describe("the accessibility sweep", () => {
  const sweep = readFileSync(new URL("../e2e/a11y.e2e.ts", import.meta.url), "utf8");
  const durations = JSON.parse(readFileSync(new URL("../e2e/durations.json", import.meta.url), "utf8")) as { seconds: Record<string, number> };

  test("runs in the e2e shards, which take every e2e file, unless the push changes only docs", () => {
    const run = jobBlock("e2e").split("\n").find((l) => l.includes("run: node scripts/e2e-shard.ts"));
    assert.ok(run, "the e2e job runs the shard script");
    assert.match(run, /needs\.build\.outputs\.docs-only == 'true' && '--only guide' \|\| ''/, "only a docs-only push narrows the files");
    assert.equal(run.includes("--only a11y"), false);
  });

  test("is skipped nowhere and fails in CI, and has a time in the shard plan", () => {
    assert.equal(/skip:/.test(sweep), false, "no skip option");
    assert.equal(/process\.env\.CI\s*\?/.test(sweep), false, "no choice made by CI");
    assert.match(sweep, /const REPORT_ONLY = process\.env\.A11Y_REPORT === "1" && !process\.env\.CI;/, "report-only never holds in CI");
    assert.ok(Number.isFinite(durations.seconds.a11y), "e2e/durations.json holds the file's time");
  });
});

describe("artifact retention", () => {
  // The account's artifact storage is shared with other repositories, so a failure's logs stay only as long as a week's reading needs.
  test("the failure logs of the e2e jobs are kept five days, and the build output three", () => {
    const days = (job: string, name: string) => {
      const step = jobBlock(job).split("actions/upload-artifact@")[1]?.split(/\n {6}- /)[0] ?? "";
      assert.match(step, new RegExp(`name: ${name}`), `${job} uploads ${name}`);
      return step.match(/retention-days: (\d+)/)?.[1];
    };
    assert.equal(days("e2e", "e2e-shard-"), "5");
    assert.equal(days("e2e-macos", "e2e-macos"), "5");
    assert.equal(days("lan-webkit", "lan-webkit"), "5");
    assert.equal(days("build", "dist"), "3");
  });
});
