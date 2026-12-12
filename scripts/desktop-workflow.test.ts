import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

/*
 * .github/workflows/desktop.yml, which builds the desktop app, tests it on
 * each system, and on a release signs its installers and attaches them
 * (docs/design/design-v1-local-app.md, section 11). Its steps run as GitHub
 * runs them, with stand-ins for gh: a release run is bound to its tag, a
 * dry run never signs or uploads, macOS runs only on release and dry runs,
 * no step that runs pnpm holds a token, every file is taken from the job
 * that made it, and a release is only ever added to.
 */

const read = (file: string) => readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
const workflow = read("desktop.yml");

/** The jobs, in order: the keys under `jobs:`. */
const jobs = [...workflow.split("\njobs:\n")[1]!.matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]!);

/** A job's YAML block, so a check cannot match another job. */
function jobBlock(name: string, text = workflow): string {
  const block = text.split(`\n  ${name}:\n`)[1];
  assert.ok(block, `no job named ${name}`);
  return block.split(/\n {2}[\w-]+:\n/)[0]!;
}

/** A step's script within `text`: the lines of its `run: |` block, or its one-line `run:`, as GitHub hands them to bash. */
function stepScript(step: string, text = workflow): string {
  const lines = text.split("\n");
  const name = lines.findIndex((l) => l.trim() === `- name: ${step}`);
  assert.ok(name >= 0, `no step named "${step}"`);
  const run = lines.findIndex((l, i) => i > name && /^ +run: /.test(l));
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

/** A job's steps, each as its block of YAML, in order. */
function steps(job: string): string[] {
  const block = jobBlock(job);
  const at = block.indexOf("\n    steps:\n");
  assert.ok(at >= 0, `${job} has no steps`);
  return block.slice(at + "\n    steps:\n".length).split(/\n(?= {6}- )/);
}

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function scratch(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "raccoon-desktop-workflow-"));
  made.push(dir);
  return dir;
}

/** A step run as GitHub's default bash runs it, with `tools` as stand-in commands ahead on PATH. */
function runStep(script: string, env: Record<string, string>, tools: Record<string, string> = {}, cwd?: string) {
  const dir = scratch();
  for (const [name, body] of Object.entries(tools)) {
    writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}`);
    chmodSync(path.join(dir, name), 0o755);
  }
  writeFileSync(path.join(dir, "output"), "");
  writeFileSync(path.join(dir, "calls"), "");
  const run = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], {
    encoding: "utf8",
    cwd: cwd ?? dir,
    env: { PATH: `${dir}:${process.env.PATH ?? ""}`, GITHUB_REPOSITORY: "example/raccoon-vtt", GITHUB_OUTPUT: path.join(dir, "output"), CALLS: path.join(dir, "calls"), RUNNER_TEMP: dir, ...env },
  });
  const lines = (file: string) => readFileSync(path.join(dir, file), "utf8").split("\n").filter(Boolean);
  const output = Object.fromEntries(lines("output").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return { status: run.status, out: run.stdout + run.stderr, output, calls: lines("calls"), dir };
}

/** The workflow commands a run printed: lines starting "::". */
const commands = (out: string) => out.split("\n").filter((l) => l.startsWith("::"));

/** Design 11.5's assets for version 1.2.3, in the plan's order. */
const FILES = [
  "raccoon-vtt-1.2.3-windows-x64-setup.exe",
  "latest.yml",
  "raccoon-vtt-1.2.3-macos-arm64.dmg",
  "raccoon-vtt-1.2.3-macos-x64.dmg",
  "raccoon-vtt-1.2.3-linux-x86_64.AppImage",
  "raccoon-vtt_1.2.3_amd64.deb",
  "latest-linux.yml",
  "raccoon-vtt-1.2.3-linux-arm64.AppImage",
  "raccoon-vtt_1.2.3_arm64.deb",
  "latest-linux-arm64.yml",
  "raccoon-vtt-1.2.3-desktop.sha256",
];
const ASSETS = [...FILES, ...FILES.map((f) => `${f}.sigstore.json`), "raccoon-vtt-1.2.3-desktop.intoto.jsonl"];

type Target = { target: string; runner: string; files: string };
type Check = { runner: string; part: string };

function plan(mode: string) {
  const r = runStep(stepScript("The targets and the assets"), { MODE: mode, VERSION: "1.2.3" });
  assert.equal(r.status, 0, r.out);
  return { targets: JSON.parse(r.output.targets!) as Target[], checks: JSON.parse(r.output.checks!) as Check[], assets: r.output.assets!.split(" ") };
}

describe("the kind of run", () => {
  const mode = (env: { TAG?: string; DRY_REF?: string; EVENT?: string }) =>
    runStep(stepScript("The kind of run"), { TAG: "", DRY_REF: "", EVENT: "workflow_dispatch", SHA: "abcdef0123456789abcdef0123456789abcdef01", ...env });

  test("a tag makes a release run of that tag and nothing else, called by image.yml or by hand", () => {
    for (const EVENT of ["push", "workflow_dispatch"]) {
      const r = mode({ TAG: "v1.2.3", EVENT });
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(r.output, { mode: "release", checkout: "refs/tags/v1.2.3" });
    }
  });

  test("a ref with no tag makes a dry run of that ref", () => {
    for (const ref of ["ci/local-app", "refs/heads/ci/local-app", "abcdef0123456789abcdef0123456789abcdef01", "main"]) {
      const r = mode({ DRY_REF: ref });
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(r.output, { mode: "dry", checkout: ref });
    }
  });

  test("a push to a ci/ branch makes a branch run of the pushed commit", () => {
    const r = mode({ EVENT: "push" });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.output, { mode: "branch", checkout: "abcdef0123456789abcdef0123456789abcdef01" });
  });

  test("a run by hand needs exactly one of a tag and a ref", () => {
    const none = mode({});
    assert.equal(none.status, 1, none.out);
    assert.deepEqual(commands(none.out), ["::error::A run by hand needs a tag, for a release run, or a ref, for a dry run."]);
    const both = mode({ TAG: "v1.2.3", DRY_REF: "ci/x" });
    assert.equal(both.status, 1, both.out);
    assert.deepEqual(both.output, {});
  });

  for (const tag of ["1.2.3", "v1.2", "v1.2.3-rc.1", "v1.2.3 ", "main", "v1.2.3\n::warning::injected", "../v1.2.3", "v01.2.3x"]) {
    test(`refuses the tag ${JSON.stringify(tag)} on one escaped error line`, () => {
      const r = mode({ TAG: tag });
      assert.equal(r.status, 1, r.out);
      assert.deepEqual(r.output, {});
      assert.equal(commands(r.out).length, 1, r.out);
      assert.match(commands(r.out)[0]!, /^::error::The tag is '.*', not vX\.Y\.Z\.$/);
    });
  }

  for (const ref of ["-x", "ci/../main", "ci/a b", "ci/x\n::warning::injected", "ci/x;rm", "$(id)", "ci/x`id`"]) {
    test(`refuses the ref ${JSON.stringify(ref)}`, () => {
      const r = mode({ DRY_REF: ref });
      assert.equal(r.status, 1, r.out);
      assert.deepEqual(r.output, {});
      assert.equal(commands(r.out).length, 1, r.out);
    });
  }
});

describe("the commit and its version", () => {
  const source = (version: string, env: Record<string, string>) => {
    const dir = scratch();
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
    return runStep(stepScript("The commit and its version"), env, { git: 'echo abcdef0123456789abcdef0123456789abcdef01' }, dir);
  };

  test("a release run refuses a tag whose package.json says another version", () => {
    assert.equal(source("1.2.3", { MODE: "release", TAG: "v1.2.3" }).status, 0);
    const r = source("1.2.4", { MODE: "release", TAG: "v1.2.3" });
    assert.equal(r.status, 1, r.out);
    assert.deepEqual(commands(r.out), ["::error::package.json at v1.2.3 says the version is 1.2.4."]);
  });

  test("names the version and the commit every later job checks out", () => {
    const r = source("1.2.3", { MODE: "dry", TAG: "" });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.output, { version: "1.2.3", commit: "abcdef0123456789abcdef0123456789abcdef01" });
    assert.equal(source("1.2.3-rc.1\n::warning::x", { MODE: "dry", TAG: "" }).status, 1);
  });

  test("every job that builds or tests checks out the plan's ref and refuses any other commit", () => {
    for (const job of ["checks", "build"]) {
      const list = steps(job);
      const checkout = list.findIndex((s) => s.includes("actions/checkout@"));
      assert.match(list[checkout]!, /\n {10}persist-credentials: false\n {10}ref: \$\{\{ needs\.plan\.outputs\.checkout \}\}$/, job);
      assert.match(list[checkout + 1]!, /^ {6}- name: The commit is the plan's\n {8}env:\n {10}COMMIT: \$\{\{ needs\.plan\.outputs\.commit \}\}\n/, job);
    }
    const script = stepScript("The commit is the plan's", jobBlock("build"));
    assert.equal(script, stepScript("The commit is the plan's", jobBlock("checks")));
    const git = 'echo abcdef0123456789abcdef0123456789abcdef01';
    assert.equal(runStep(script, { COMMIT: "abcdef0123456789abcdef0123456789abcdef01" }, { git }).status, 0);
    const moved = runStep(script, { COMMIT: "1111111111111111111111111111111111111111" }, { git });
    assert.equal(moved.status, 1, moved.out);
  });

  test("the plan job checks out the ref it chose, which a release run names as refs/tags/<tag>", () => {
    assert.match(jobBlock("plan"), /- uses: actions\/checkout@[0-9a-f]{40} # \S+\n {8}with:\n {10}persist-credentials: false\n {10}ref: \$\{\{ steps\.mode\.outputs\.checkout \}\}\n/);
  });
});

describe("the targets", () => {
  test("a release or dry run builds all five targets, each on a native runner, and checks on Windows and macOS", () => {
    for (const mode of ["release", "dry"]) {
      const p = plan(mode);
      assert.deepEqual(p.targets.map((t) => [t.target, t.runner]), [
        ["windows-x64", "windows-2025-vs2026"],
        ["macos-arm64", "macos-15"],
        ["macos-x64", "macos-15-intel"],
        ["linux-x64", "ubuntu-24.04"],
        ["linux-arm64", "ubuntu-24.04-arm"],
      ]);
      assert.deepEqual([...new Set(p.checks.map((c) => c.runner))], ["windows-2025-vs2026", "macos-15"]);
    }
  });

  test("a branch run never runs on macOS: Linux x64 and Windows x64, checked on Windows and Ubuntu", () => {
    const p = plan("branch");
    assert.deepEqual(p.targets.map((t) => t.target), ["windows-x64", "linux-x64"]);
    assert.ok(p.targets.every((t) => !t.runner.startsWith("macos")));
    assert.deepEqual([...new Set(p.checks.map((c) => c.runner))], ["windows-2025-vs2026", "ubuntu-24.04"]);
  });

  test("no job names a macOS runner but through the plan", () => {
    for (const job of jobs) assert.doesNotMatch(jobBlock(job), /runs-on: macos/, job);
    assert.equal(/runs-on: \$\{\{ matrix\.runner \}\}/.test(jobBlock("checks")) && /runs-on: \$\{\{ matrix\.runner \}\}/.test(jobBlock("build")), true);
    assert.match(jobBlock("checks"), /\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.checks\) \}\}\n/);
    assert.match(jobBlock("build"), /\n {8}include: \$\{\{ fromJSON\(needs\.plan\.outputs\.targets\) \}\}\n/);
  });

  test("every desktop check and the app's unit tests are a gate, on Windows too, where only the server's integration suite reports", () => {
    assert.doesNotMatch(jobBlock("build"), /continue-on-error/);
    const [head] = jobBlock("checks").split("\n    steps:\n");
    assert.doesNotMatch(head!, /continue-on-error/, "never the whole job");
    const lenient = steps("checks").filter((s) => s.includes("continue-on-error"));
    assert.deepEqual(lenient.map((s) => s.match(/- name: (.+)/)?.[1]), ["Integration tests on a throwaway cluster"]);
    for (const s of lenient) assert.match(s, /\n {8}continue-on-error: \$\{\{ runner\.os == 'Windows' \}\}\n/);
    // Off Linux the app's units leave desktop/ out, and the desktop units run in a step of their own.
    assert.doesNotMatch(stepScript("Unit tests").split("else")[1]!, /desktop/);
    // Off Linux the step runs pnpm test's patterns but the Linux-only ones, so a folder added there, such as core/, is not missed here.
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: { test: string } };
    const patterns = pkg.scripts.test.replaceAll('\\"', '"').match(/"[^"]*"/g)!.filter((p) => !/^"(?:scripts|e2e|desktop)\//.test(p));
    assert.ok(patterns.includes('"core/**/*.test.ts"'), "core/'s tests run on Windows and macOS too");
    assert.equal(stepScript("Unit tests").split("else")[1]!.split("\n")[1]!.trim(), `node --test ${patterns.join(" ")}`);
    assert.equal(stepScript("Desktop unit tests"), 'node --test "desktop/**/*.test.ts"');
    assert.match(steps("checks").find((s) => s.includes("- name: Desktop unit tests"))!, /runner\.os != 'Linux'/, "Linux runs them in pnpm test");
    assert.deepEqual([...new Set(plan("branch").checks.map((c) => c.runner))], ["windows-2025-vs2026", "ubuntu-24.04"]);
  });

  test("each system checks in two jobs, the unit tests and the rest, and every test step runs in exactly one of them", () => {
    for (const mode of ["release", "dry", "branch"]) {
      const p = plan(mode);
      const runners = [...new Set(p.checks.map((c) => c.runner))];
      assert.deepEqual(p.checks, runners.flatMap((runner) => [{ runner, part: "unit" }, { runner, part: "integration" }]), mode);
    }
    assert.match(jobBlock("checks"), /\n {4}name: checks \(\$\{\{ matrix\.runner \}\}, \$\{\{ matrix\.part \}\}\)\n/);
    const list = steps("checks");
    const after = list.slice(list.findIndex((s) => s.startsWith("      - name: Install\n")) + 1);
    const named = (s: string) => /- name: (.+)/.exec(s)?.[1];
    const inPart = (part: string) => after.filter((s) => s.includes(`matrix.part == '${part}'`)).map(named);
    assert.deepEqual(inPart("unit"), ["Unit tests", "Desktop unit tests"]);
    assert.deepEqual(inPart("integration"), ["Typecheck the shell", "Integration tests on a throwaway cluster", "RaccoonVTT's folder in ProgramData", "Desktop integration tests", "The app the desktop e2e files open"]);
    // The rest follow the app only the integration part builds.
    for (const s of after.filter((s) => !s.includes("matrix.part == "))) assert.match(s, /if: \$\{\{ [^}]*steps\.(app|e2e)\.outcome == /, named(s));
  });

  test("the assets are design 11.5's names, with a signature for each file and one provenance", () => {
    assert.deepEqual(plan("release").assets, ASSETS);
    const files = plan("dry").targets.map((t) => t.files.split(" "));
    assert.deepEqual(files.flat(), FILES.slice(0, -1));
  });

  test("each target gives its digests under an output of its own, and the build job keeps every one", () => {
    const outputs = [.../\n {4}outputs:\n((?: {6}.+\n)+)/.exec(`\n${jobBlock("build")}`)![1]!.matchAll(/^ {6}([\w-]+): \$\{\{ steps\.files\.outputs\.([\w-]+) \}\}$/gm)].map((m) => [m[1], m[2]]);
    const targets = plan("release").targets.map((t) => `sha256-${t.target}`);
    assert.deepEqual(outputs, targets.map((t) => [t, t]));
    assert.match(stepScript("The files and their digests"), /echo "sha256-\$TARGET=\$\{pairs\[\*\]\}" >> "\$GITHUB_OUTPUT"/);
  });
});

describe("the files each build gives", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");

  test("copies the plan's files from electron-builder's desktop/out/dist and names each with its digest", () => {
    const dir = scratch();
    mkdirSync(path.join(dir, "desktop/out/dist"), { recursive: true });
    for (const f of ["raccoon-vtt-1.2.3-windows-x64-setup.exe", "latest.yml", "other.blockmap"]) writeFileSync(path.join(dir, "desktop/out/dist", f), f);
    const r = runStep(stepScript("The files and their digests"), { TARGET: "windows-x64", FILES: "raccoon-vtt-1.2.3-windows-x64-setup.exe latest.yml" }, {}, dir);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.output, { "sha256-windows-x64": `raccoon-vtt-1.2.3-windows-x64-setup.exe=${sha("raccoon-vtt-1.2.3-windows-x64-setup.exe")} latest.yml=${sha("latest.yml")}` });
    assert.deepEqual(readdirSync(path.join(r.dir, "assets")).toSorted(), ["latest.yml", "raccoon-vtt-1.2.3-windows-x64-setup.exe"]);
  });

  test("stops when electron-builder made no such file", () => {
    const dir = scratch();
    mkdirSync(path.join(dir, "desktop/out/dist"), { recursive: true });
    writeFileSync(path.join(dir, "desktop/out/dist/latest.yml"), "x");
    const r = runStep(stepScript("The files and their digests"), { TARGET: "windows-x64", FILES: "raccoon-vtt-1.2.3-windows-x64-setup.exe latest.yml" }, {}, dir);
    assert.equal(r.status, 1, r.out);
    assert.deepEqual(r.output, {});
    assert.deepEqual(commands(r.out), ["::error::electron-builder made no desktop/out/dist/raccoon-vtt-1.2.3-windows-x64-setup.exe."]);
  });
});

/**
 * gh as a stand-in: `release view` prints the names in HELD, one a line, or
 * fails with VIEW_FAILS, and `release upload` succeeds. Every call is logged.
 */
const GH = `printf '%s\\n' "$*" >> "$CALLS"
case "$1 $2" in
  "release view") if [ -n "\${VIEW_FAILS:-}" ]; then echo "$VIEW_FAILS" >&2; exit 1; fi; printf '%s' "$HELD" ;;
  "release upload") ;;
  *) exit 9 ;;
esac
`;

describe("a release is only ever added to", () => {
  const holds = (mode: string, held: readonly string[] | { fails: string }) =>
    runStep(stepScript("What the release holds"), { MODE: mode, TAG: "v1.2.3", ASSETS: ASSETS.join(" "), ...("fails" in held ? { VIEW_FAILS: held.fails, HELD: "" } : { HELD: held.join("\n") }) }, { gh: GH });

  test("a release with none of the desktop assets needs them all", () => {
    const r = holds("release", ["raccoon-vtt-1.2.3.tar.gz", "raccoon-vtt-1.2.3.intoto.jsonl", "latest.yml.bak"]);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.calls, ["release view v1.2.3 --repo example/raccoon-vtt --json assets --jq .assets[].name"]);
    assert.deepEqual(r.output, { needed: "true" });
  });

  test("a release with every desktop asset is left as it is, and nothing is built", () => {
    const r = holds("release", ["notes.txt", ...ASSETS]);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.output, { needed: "false" });
    for (const job of ["checks", "build"]) assert.match(jobBlock(job), /^ {4}needs: plan\n {4}if: needs\.plan\.outputs\.needed == 'true'\n/, job);
  });

  for (const some of [["latest.yml"], [ASSETS[3]!, ASSETS.at(-1)!], ASSETS.slice(0, -1)]) {
    test(`a release with only ${some.length === 1 ? some[0] : `${some.length} of them`} is refused`, () => {
      const r = holds("release", some);
      assert.equal(r.status, 1, r.out);
      assert.deepEqual(r.output, {});
      assert.ok(commands(r.out)[0]!.startsWith(`::error::The GitHub Release v1.2.3 already has ${some.join(" ")}, but not every desktop asset.`), r.out);
    });
  }

  test("a release GitHub cannot show is an error, its text escaped onto the one error line", () => {
    const r = holds("release", { fails: "release not found\n::warning::injected" });
    assert.equal(r.status, 1, r.out);
    assert.deepEqual(commands(r.out), ["::error::Could not read the GitHub Release v1.2.3: release not found%0A::warning::injected"]);
  });

  test("a dry or branch run asks GitHub nothing", () => {
    for (const mode of ["dry", "branch"]) {
      const r = holds(mode, { fails: "should not be asked" });
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(r.calls, []);
      assert.deepEqual(r.output, { needed: "true" });
    }
  });

  /** The upload step, with every asset in its folder as the take step leaves them. */
  const upload = (held: readonly string[] | { fails: string }) => {
    const temp = scratch();
    mkdirSync(path.join(temp, "assets"));
    for (const a of ASSETS) writeFileSync(path.join(temp, "assets", a), a);
    return runStep(stepScript("Upload to the GitHub Release"), { RUNNER_TEMP: temp, TAG: "v1.2.3", ASSETS: ASSETS.join(" "), ...("fails" in held ? { VIEW_FAILS: held.fails, HELD: "" } : { HELD: held.join("\n") }) }, { gh: GH });
  };

  test("the upload attaches all of them to a release that has none, never replacing one", () => {
    const r = upload(["raccoon-vtt-1.2.3.tar.gz"]);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.calls.slice(1), [`release upload v1.2.3 --repo example/raccoon-vtt ${ASSETS.join(" ")}`]);
    assert.doesNotMatch(r.calls.join("\n"), /clobber/);
    assert.doesNotMatch(stepScript("Upload to the GitHub Release"), /clobber/);
  });

  test("the upload leaves a release that another run completed meanwhile, and refuses one that holds some", () => {
    const done = upload(ASSETS);
    assert.equal(done.status, 0, done.out);
    assert.deepEqual(done.calls.filter((c) => c.startsWith("release upload")), []);
    const some = upload([ASSETS[5]!]);
    assert.equal(some.status, 1, some.out);
    assert.deepEqual(some.calls.filter((c) => c.startsWith("release upload")), []);
    assert.match(some.out, /already has raccoon-vtt_1\.2\.3_amd64\.deb, but not every desktop asset/);
    const unread = upload({ fails: "connection refused" });
    assert.equal(unread.status, 1, unread.out);
    assert.deepEqual(unread.calls.filter((c) => c.startsWith("release upload")), []);
  });

  test("the plan and the upload read what the release holds the same way", () => {
    const reading = (step: string) => {
      const script = stepScript(step);
      return script.slice(script.indexOf("read -ra assets"), script.indexOf('if [ "${#present[@]}" -eq "${#assets[@]}" ]'));
    };
    assert.match(reading("What the release holds"), /gh release view "\$TAG"[\s\S]*grep -Fxq/);
    assert.equal(reading("Upload to the GitHub Release"), reading("What the release holds"));
  });
});

describe("a dry run never signs or uploads", () => {
  test("sign and upload run only for a release run, which only a tag starts", () => {
    for (const job of ["sign", "upload"]) assert.match(jobBlock(job), /\n {4}if: inputs\.tag != '' && needs\.plan\.outputs\.mode == 'release'\n/, job);
    assert.match(jobBlock("sign"), /^ {4}needs: \[plan, checks, build, checksums\]\n/);
    assert.match(jobBlock("upload"), /^ {4}needs: \[plan, build, checksums, sign\]\n/);
  });

  test("a branch run keeps nothing, and a dry run keeps its installers as the run's artifacts only", () => {
    const keep = steps("build").find((s) => s.includes("- name: Keep the files for the jobs after"))!;
    assert.match(keep, /\n {8}if: needs\.plan\.outputs\.mode != 'branch'\n/);
    assert.match(jobBlock("checksums"), /\n {4}if: needs\.plan\.outputs\.mode != 'branch'\n/);
    for (const job of ["plan", "checks", "build", "checksums", "sign"]) assert.doesNotMatch(jobBlock(job), /gh release (upload|create|edit|delete)/, job);
  });
});

describe("tokens and permissions", () => {
  test("each job holds only the permissions it uses, under none at the top", () => {
    assert.match(workflow, /\npermissions: \{\}\n/);
    const permissions = (job: string) => /\n {4}permissions:\n((?: {6}[\w-]+: \w+\n)+)/.exec(`\n${jobBlock(job)}`)?.[1]?.trim().split(/\n\s*/);
    assert.deepEqual(jobs, ["plan", "checks", "build", "checksums", "sign", "upload"]);
    assert.deepEqual(permissions("plan"), ["contents: read"]);
    assert.deepEqual(permissions("checks"), ["contents: read"]);
    assert.deepEqual(permissions("build"), ["contents: read"]);
    assert.match(jobBlock("checksums"), /\n {4}permissions: \{\}\n/);
    assert.deepEqual(permissions("sign"), ["id-token: write", "attestations: write"]);
    assert.deepEqual(permissions("upload"), ["contents: write"]);
  });

  test("no step that runs pnpm or the repository's code holds a token, and the one fetch that does runs before any install", () => {
    for (const job of ["checks", "build"]) {
      const list = steps(job);
      const token = (s: string) => /GH_TOKEN|GITHUB_TOKEN|github\.token|secrets\./.test(s);
      const withToken = list.filter(token);
      assert.equal(withToken.length, 1, `${job}: one step holds a token`);
      // A step's block ends with the comments on the step after it.
      assert.match(withToken[0]!.replace(/(\n {6}#.*)+$/, ""), /^ {6}- name: Fetch Node and PostgreSQL\n {8}env:\n {10}GH_TOKEN: \$\{\{ github\.token \}\}\n {8}run: node desktop\/scripts\/fetch-runtime\.ts$/, job);
      const fetch = list.indexOf(withToken[0]!);
      const firstPnpm = list.findIndex((s) => /\bpnpm\b/.test(s.replace(/^ *#.*$/gm, "")) && !s.includes("pnpm/action-setup@"));
      assert.ok(fetch < firstPnpm, `${job}: the fetch runs before pnpm`);
      assert.doesNotMatch(jobBlock(job).split("\n    steps:\n")[0]!, /GH_TOKEN|github\.token|secrets\./, `${job}: no token in the job's environment`);
    }
    for (const job of jobs) {
      for (const s of steps(job).filter((s) => s.includes("actions/checkout@"))) assert.match(s, /\n {10}persist-credentials: false\n/, job);
    }
    assert.doesNotMatch(workflow, /secrets\./);
  });

  test("only GitHub's own actions run in the plan and after the builds, and every action is pinned by its full SHA", () => {
    for (const job of ["plan", "checksums", "sign", "upload"]) {
      for (const [, uses] of jobBlock(job).matchAll(/uses: (\S+)/g)) assert.match(uses!, /^actions\/[\w-]+@[0-9a-f]{40}$/, `${job}: ${uses}`);
    }
    const pins = new Map<string, string>();
    for (const file of ["ci.yml", "release-assets.yml", "image.yml"]) {
      for (const [, action, sha] of read(file).matchAll(/uses: ([\w./-]+)@([0-9a-f]{40}) # \S+/g)) pins.set(action!, sha!);
    }
    const uses = [...workflow.matchAll(/^\s+(?:- )?uses: (.+)$/gm)].map((m) => m[1]!);
    assert.ok(uses.length > 0);
    for (const line of uses) {
      const m = /^([\w./-]+)@([0-9a-f]{40}) # v\d+(\.\d+)*$/.exec(line);
      assert.ok(m, `not pinned by SHA: ${line}`);
      if (pins.has(m[1]!)) assert.equal(m[2], pins.get(m[1]!), `${m[1]} is pinned as in the other workflows`);
    }
  });

  test("each job that sets pnpm up installs packageManager's pnpm from the pinned lock, after the pinned Node and the fetch, so no runner switches pnpm versions", () => {
    // pnpm/action-setup starts from its own pnpm and switches through @pnpm/exe, which has no macOS x64 binary.
    assert.doesNotMatch(workflow, /uses: pnpm\/action-setup@/);
    const repo = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
    const lock = repo(".github/pnpm/package-lock.json") as { packages: Record<string, { version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> }> };
    const pinned = lock.packages["node_modules/pnpm"]!;
    assert.deepEqual(Object.keys(lock.packages), ["", "node_modules/pnpm"], "the pnpm package alone, which runs on Node and has no native binary");
    for (const file of ["package.json", "desktop/package.json"]) assert.equal(repo(file).packageManager, `pnpm@${pinned.version}`, file);
    assert.deepEqual(repo(".github/pnpm/package.json").dependencies, { pnpm: pinned.version });
    assert.deepEqual(lock.packages[""]!.dependencies, { pnpm: pinned.version });
    assert.equal(pinned.resolved, `https://registry.npmjs.org/pnpm/-/pnpm-${pinned.version}.tgz`);
    assert.match(pinned.integrity!, /^sha512-[A-Za-z0-9+/]{86}==$/);

    const code = (s: string) => s.replace(/^ *#.*$/gm, "");
    const withPnpm = jobs.filter((job) => steps(job).some((s) => /\bpnpm\b/.test(code(s))));
    assert.deepEqual(withPnpm, ["checks", "build"]);
    const setups = new Set<string>();
    for (const job of withPnpm) {
      const list = steps(job);
      const setup = list.findIndex((s) => s.startsWith("      - name: Set up pnpm\n"));
      const node = list.findIndex((s) => s.includes("actions/setup-node@"));
      const fetch = list.findIndex((s) => s.startsWith("      - name: Fetch Node and PostgreSQL\n"));
      const firstUse = list.findIndex((s, i) => i !== setup && /\bpnpm\b/.test(code(s)));
      assert.ok(node >= 0 && node < fetch && fetch < setup && setup < firstUse, `${job}: Node, the fetch, then pnpm, then its first use`);
      assert.match(list[node]!, /node-version: \$\{\{ env\.NODE_VERSION \}\}/, job);
      assert.doesNotMatch(list[node]!, /cache: pnpm/, `${job}: setup-node's pnpm cache would need pnpm first`);
      setups.add(code(list[setup]!));
    }
    assert.equal(setups.size, 1, "every job sets pnpm up the same way");
  });

  test("Set up pnpm puts the pinned pnpm on the PATH only when both package.json files ask for its version", () => {
    const script = stepScript("Set up pnpm");
    assert.match(script, /npm ci --prefix "\$dir" --ignore-scripts/);
    const repo = (version: string, desktop = version) => {
      const dir = scratch();
      mkdirSync(path.join(dir, ".github", "pnpm"), { recursive: true });
      mkdirSync(path.join(dir, "desktop"));
      for (const file of ["package.json", "package-lock.json"]) writeFileSync(path.join(dir, ".github", "pnpm", file), "{}");
      writeFileSync(path.join(dir, "package.json"), JSON.stringify({ packageManager: `pnpm@${version}` }));
      writeFileSync(path.join(dir, "desktop", "package.json"), JSON.stringify({ packageManager: `pnpm@${desktop}` }));
      return dir;
    };
    // npm ci as a stand-in: it checks the lock was copied, and installs a pnpm that prints 11.23.0.
    const npm = `[ "$1 $2" = "ci --prefix" ] && [ -f "$3/package-lock.json" ] || exit 9\nmkdir -p "$3/node_modules/.bin"\nprintf '#!/bin/sh\\necho 11.23.0\\n' > "$3/node_modules/.bin/pnpm"\nchmod +x "$3/node_modules/.bin/pnpm"\n`;
    const setUp = (cwd: string) => {
      const github = path.join(scratch(), "path");
      writeFileSync(github, "");
      const r = runStep(script, { GITHUB_PATH: github }, { npm }, cwd);
      return { ...r, path: readFileSync(github, "utf8").trim() };
    };
    const good = setUp(repo("11.23.0"));
    assert.equal(good.status, 0, good.out);
    assert.equal(good.path, path.join(good.dir, "pnpm", "node_modules", ".bin"));
    for (const [root, desktop] of [["11.25.0", "11.23.0"], ["11.23.0", "11.25.0"]] as const) {
      const bad = setUp(repo(root, desktop));
      assert.notEqual(bad.status, 0, `${root} and ${desktop}`);
      assert.equal(bad.path, "", "nothing on the PATH");
      assert.match(commands(bad.out).join("\n"), /^::error::(desktop\/)?package\.json asks for pnpm@11\.25\.0, and \.github\/pnpm\/package-lock\.json installs pnpm@11\.23\.0\.$/);
    }
  });

  test("each Windows job makes RaccoonVTT's folder in ProgramData as the installer does, by Windows PowerShell 5.1, before the tests and the smoke test that need it", () => {
    const make = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File desktop/build/programdata.ps1";
    for (const [job, before] of [
      ["checks", "Desktop integration tests"],
      ["build", "Smoke test the supervisor"],
    ] as const) {
      const list = steps(job);
      const at = list.findIndex((s) => s.includes("- name: RaccoonVTT's folder in ProgramData"));
      const need = list.findIndex((s) => s.includes(`- name: ${before}`));
      assert.ok(at >= 0 && need > at, `${job} makes the folder before ${before}`);
      assert.match(list[at]!, /if: \$\{\{ runner\.os == 'Windows'|if: runner\.os == 'Windows'/, `${job}: Windows only`);
      assert.ok(list[at]!.includes(`run: ${make}`), `${job}: ${list[at]}`);
    }
  });

  test("the package manager never runs in the plan, or after the builds", () => {
    for (const job of ["plan", "checksums", "sign", "upload"]) assert.doesNotMatch(jobBlock(job).replace(/^ *#.*$/gm, ""), /\bpnpm\b|setup-node|\bnode (desktop|scripts)\//, job);
  });
});

describe("the packaging steps", () => {
  const desktopBuild = JSON.parse(readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")).scripts as Record<string, string>;
  test("desktop's own build makes the shell and the window, so each job builds the window once, before it packs", () => {
    assert.match(desktopBuild.build ?? "", /\bbuild:shell\b.*\bbuild:window\b/);
    assert.match(desktopBuild["build:window"] ?? "", /window\/vite\.config\.ts/);
    for (const step of ["The app the desktop e2e files open", "Package"]) {
      const script = stepScript(step);
      const lines = script.split("\n");
      assert.equal(lines.filter((l) => l.includes("vite")).length, 0, `${step} runs vite only through desktop's build`);
      assert.equal(lines.filter((l) => l.trim() === "pnpm --dir desktop run build").length, 1, `${step} builds desktop once`);
      const build = lines.findIndex((l) => l.trim() === "pnpm --dir desktop run build");
      const pack = lines.findIndex((l) => l.trim().startsWith("node desktop/build/pack.ts"));
      assert.ok(build >= 0 && pack > build, `${step} builds before it packs`);
    }
  });
});

describe("Windows", () => {
  test("every job that can run on Windows turns off CRLF checkouts before it checks out", () => {
    for (const job of jobs) {
      const block = jobBlock(job);
      if (!/runs-on: \$\{\{ matrix\.runner \}\}/.test(block) && !/runs-on: windows/.test(block)) continue;
      const list = steps(job);
      const checkout = list.findIndex((s) => s.includes("actions/checkout@"));
      assert.ok(checkout > 0, `${job} checks out`);
      const lf = list.findIndex((s) => /^ {6}- name: Check out with LF line endings\n {8}run: git config --global core\.autocrlf false$/.test(s));
      assert.ok(lf >= 0 && lf < checkout, `${job} sets core.autocrlf false before actions/checkout`);
    }
    assert.ok(plan("branch").checks.some((c) => c.runner.startsWith("windows")), "the check covers a job that runs on Windows");
  });

  test("bash runs every step of the jobs that run on Windows, but the network profile's", () => {
    for (const job of ["checks", "build"]) assert.match(jobBlock(job), /\n {4}defaults:\n {6}run:\n {8}shell: bash\n/, job);
    assert.match(jobBlock("build"), /- name: A private network\n {8}if: runner\.os == 'Windows'\n {8}shell: pwsh\n/);
  });
});

describe("the branch run", () => {
  test("starts on a ci/ branch push that touches the desktop app, the server or the packages, and on no other event", () => {
    const on = workflow.split("\non:\n")[1]!.split("\npermissions:")[0]!;
    assert.deepEqual([...on.matchAll(/^ {2}([\w_]+):$/gm)].map((m) => m[1]), ["workflow_call", "workflow_dispatch", "push"]);
    const push = on.split("\n  push:\n")[1]!;
    assert.match(push, /^ {4}branches: \["ci\/\*\*"\]\n {4}paths:\n/);
    assert.doesNotMatch(push, /tags:/);
    assert.deepEqual([...push.matchAll(/^ {6}- (.+)$/gm)].map((m) => m[1]), ["desktop/**", ".github/workflows/desktop.yml", ".github/pnpm/**", "server/**", "shared/**", "core/**", "db/**", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]);
  });

  test("a run by hand takes a tag or a ref, and a call from another workflow a tag", () => {
    assert.match(workflow, /\n {2}workflow_call:\n {4}inputs:\n {6}tag:\n(?: {8}.+\n)* {8}required: true\n/);
    assert.match(workflow, /\n {2}workflow_dispatch:\n {4}inputs:\n {6}tag:\n(?: {8}.+\n)* {6}ref:\n/);
  });
});

describe("each asset comes from the job that made it", () => {
  /** The `take` and `built` helpers of a job's "Take each job's files" step. */
  const helpers = (job: string) => {
    const s = stepScript("Take each job's files", jobBlock(job));
    return s.slice(0, s.indexOf("mkdir -p"));
  };

  test("the checksums, sign and upload jobs share one way of taking files", () => {
    assert.match(helpers("checksums"), /\ntake\(\) \{\n[\s\S]*\nbuilt\(\) \{\n/);
    assert.equal(helpers("sign"), helpers("checksums"));
    assert.equal(helpers("upload"), helpers("checksums"));
    const loop = (job: string) => /\nmkdir -p "\$RUNNER_TEMP\/assets"\nfor target in [\s\S]*?\ndone/.exec(stepScript("Take each job's files", jobBlock(job)))?.[0];
    assert.ok(loop("checksums")?.includes("for target in windows-x64 macos-arm64 macos-x64 linux-x64 linux-arm64; do"));
    assert.equal(loop("sign"), loop("checksums"));
    assert.equal(loop("upload"), loop("checksums"));
    assert.deepEqual(["windows-x64", "macos-arm64", "macos-x64", "linux-x64", "linux-arm64"], plan("release").targets.map((t) => t.target));
  });

  test("each job downloads every artifact into a folder of its own, never merged", () => {
    assert.doesNotMatch(workflow, /merge-multiple|pattern:/);
    const downloads = (job: string) => [...jobBlock(job).matchAll(/- uses: actions\/download-artifact@[0-9a-f]{40} # \S+\n {8}with:\n {10}name: (desktop-[\w-]+)\n {10}path: \$\{\{ runner\.temp \}\}\/from\/([\w-]+)\n/g)].map((m) => [m[1]!, m[2]!]);
    const builds = ["windows-x64", "macos-arm64", "macos-x64", "linux-x64", "linux-arm64"].map((t) => [`desktop-${t}`, t]);
    assert.deepEqual(downloads("checksums"), builds);
    assert.deepEqual(downloads("sign"), [...builds, ["desktop-checksums", "checksums"]]);
    assert.deepEqual(downloads("upload"), [...builds, ["desktop-checksums", "checksums"], ["desktop-signatures", "signatures"]]);
    for (const job of ["checksums", "sign", "upload"]) {
      assert.equal(downloads(job).length, jobBlock(job).split("actions/download-artifact@").length - 1, job);
      assert.match(jobBlock(job), /\n {10}DIGESTS: \$\{\{ toJSON\(needs\.build\.outputs\) \}\}\n/, job);
    }
    for (const job of ["sign", "upload"]) assert.match(jobBlock(job), /\n {10}CHECKSUMS_SHA256: \$\{\{ needs\.checksums\.outputs\.sha256 \}\}\n/, job);
  });

  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  /** The plan's targets for 1.2.3, and every build's files laid out as the downloads leave them, each holding its own name. */
  function layout() {
    const temp = scratch();
    const targets = plan("release").targets;
    const digests: Record<string, string> = {};
    for (const t of targets) {
      mkdirSync(path.join(temp, "from", t.target), { recursive: true });
      for (const f of t.files.split(" ")) writeFileSync(path.join(temp, "from", t.target, f), f);
      digests[`sha256-${t.target}`] = t.files.split(" ").map((f) => `${f}=${sha(f)}`).join(" ");
    }
    return { temp, targets, digests };
  }
  const take = (job: string, temp: string, targets: Target[], digests: Record<string, string>, extra: Record<string, string> = {}) =>
    runStep(stepScript("Take each job's files", jobBlock(job)), { RUNNER_TEMP: temp, VERSION: "1.2.3", TARGETS: JSON.stringify(targets), DIGESTS: JSON.stringify(digests), ...extra });

  test("the checksums job takes every build's files, each checked against its own job's digest", () => {
    const { temp, targets, digests } = layout();
    const r = take("checksums", temp, targets, digests);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(readdirSync(path.join(temp, "assets")).toSorted(), FILES.slice(0, -1).toSorted());
  });

  /** [what is wrong, how to lay it out or change the digests, the error] */
  const refused: [string, (l: ReturnType<typeof layout>) => void, RegExp][] = [
    ["a file another job placed beside a build's", ({ temp }) => writeFileSync(path.join(temp, "from/linux-x64/raccoon-vtt-1.2.3-windows-x64-setup.exe"), "x"), /desktop-linux-x64 artifact must hold raccoon-vtt-1\.2\.3-linux-x86_64\.AppImage raccoon-vtt_1\.2\.3_amd64\.deb latest-linux\.yml, and nothing else/],
    ["a hidden file", ({ temp }) => writeFileSync(path.join(temp, "from/macos-x64/.npmrc"), "x"), /desktop-macos-x64 artifact must hold/],
    ["a missing file", ({ temp }) => rmSync(path.join(temp, "from/linux-arm64/latest-linux-arm64.yml")), /desktop-linux-arm64 artifact must hold/],
    ["a missing artifact", ({ temp }) => rmSync(path.join(temp, "from/macos-arm64"), { recursive: true }), /desktop-macos-arm64 artifact must hold/],
    ["a file under another name", ({ temp }) => { rmSync(path.join(temp, "from/windows-x64/latest.yml")); writeFileSync(path.join(temp, "from/windows-x64/latest.yaml"), "x"); }, /desktop-windows-x64 artifact's latest\.yml is missing/],
    ["a replaced file", ({ temp }) => writeFileSync(path.join(temp, "from/linux-x64/raccoon-vtt_1.2.3_amd64.deb"), "replaced"), new RegExp(`raccoon-vtt_1\\.2\\.3_amd64\\.deb is not the file the job that made it gave: its sha256 is ${sha("replaced")}\\.`)],
    ["a build that gave no digests", ({ digests }) => delete digests["sha256-macos-x64"], /raccoon-vtt-1\.2\.3-macos-x64\.dmg is not the file the job that made it gave/],
    ["a build whose digests name another target's file", ({ digests }) => (digests["sha256-macos-x64"] = `raccoon-vtt-1.2.3-macos-arm64.dmg=${sha("raccoon-vtt-1.2.3-macos-arm64.dmg")}`), /raccoon-vtt-1\.2\.3-macos-x64\.dmg is not the file the job that made it gave/],
    ["a file that is a symlink", ({ temp }) => { rmSync(path.join(temp, "from/windows-x64/latest.yml")); symlinkSync(path.join(temp, "from/linux-x64/latest-linux.yml"), path.join(temp, "from/windows-x64/latest.yml")); }, /desktop-windows-x64 artifact's latest\.yml is missing or not a regular file/],
    ["an artifact folder that is a symlink", ({ temp }) => { rmSync(path.join(temp, "from/linux-arm64"), { recursive: true }); symlinkSync(path.join(temp, "from/linux-x64"), path.join(temp, "from/linux-arm64")); }, /desktop-linux-arm64 artifact must hold/],
  ];
  for (const [what, lay, error] of refused) {
    for (const job of ["checksums", "sign", "upload"]) {
      test(`the ${job} job refuses ${what}, on one error line`, () => {
        const l = layout();
        lay(l);
        const r = take(job, l.temp, l.targets, l.digests, { CHECKSUMS_SHA256: "", ASSETS: ASSETS.join(" ") });
        assert.equal(r.status, 1, r.out);
        assert.equal(commands(r.out).length, 1, r.out);
        assert.match(commands(r.out)[0]!, error);
      });
    }
  }

  test("sign and upload take the checksum list only as the checksums job made it", () => {
    for (const job of ["sign", "upload"]) {
      const l = layout();
      mkdirSync(path.join(l.temp, "from/checksums"));
      writeFileSync(path.join(l.temp, "from/checksums/raccoon-vtt-1.2.3-desktop.sha256"), "list\n");
      const wrong = take(job, l.temp, l.targets, l.digests, { CHECKSUMS_SHA256: sha("other\n"), ASSETS: ASSETS.join(" ") });
      assert.equal(wrong.status, 1, wrong.out);
      assert.deepEqual(commands(wrong.out), [`::error::raccoon-vtt-1.2.3-desktop.sha256 is not the file the job that made it gave: its sha256 is ${sha("list\n")}.`]);
      const none = take(job, l.temp, l.targets, l.digests, { CHECKSUMS_SHA256: "", ASSETS: ASSETS.join(" ") });
      assert.equal(none.status, 1, none.out);
    }
  });

  test("the sign job takes the builds' files and the list, and the upload job those and the signatures, exactly the release's assets", () => {
    const l = layout();
    mkdirSync(path.join(l.temp, "from/checksums"));
    writeFileSync(path.join(l.temp, "from/checksums/raccoon-vtt-1.2.3-desktop.sha256"), "list\n");
    const signed = take("sign", l.temp, l.targets, l.digests, { CHECKSUMS_SHA256: sha("list\n") });
    assert.equal(signed.status, 0, signed.out);
    assert.deepEqual(readdirSync(path.join(l.temp, "assets")).toSorted(), FILES.toSorted());

    const u = layout();
    mkdirSync(path.join(u.temp, "from/checksums"));
    writeFileSync(path.join(u.temp, "from/checksums/raccoon-vtt-1.2.3-desktop.sha256"), "list\n");
    mkdirSync(path.join(u.temp, "from/signatures"));
    const signatures = ASSETS.filter((a) => !FILES.includes(a));
    for (const f of signatures) writeFileSync(path.join(u.temp, "from/signatures", f), `signature of ${f}`);
    const env = { CHECKSUMS_SHA256: sha("list\n"), ASSETS: ASSETS.join(" "), SIGNATURES: signatures.map((f) => `${f}=${sha(`signature of ${f}`)}`).join(" ") };
    const uploaded = take("upload", u.temp, u.targets, u.digests, env);
    assert.equal(uploaded.status, 0, uploaded.out);
    assert.deepEqual(readdirSync(path.join(u.temp, "assets")).toSorted(), ASSETS.toSorted());

    rmSync(path.join(u.temp, "assets"), { recursive: true });
    writeFileSync(path.join(u.temp, "from/signatures/raccoon-vtt-1.2.3-desktop.sha256"), "not a signature");
    const extra = take("upload", u.temp, u.targets, u.digests, env);
    assert.equal(extra.status, 1, extra.out);
    assert.match(commands(extra.out)[0]!, /desktop-signatures artifact must hold/);
    rmSync(path.join(u.temp, "from/signatures/raccoon-vtt-1.2.3-desktop.sha256"));
    rmSync(path.join(u.temp, "from/signatures/latest.yml.sigstore.json"));
    rmSync(path.join(u.temp, "assets"), { recursive: true });
    const missing = take("upload", u.temp, u.targets, u.digests, env);
    assert.equal(missing.status, 1, missing.out);
  });

  /** The upload job's layout with every signature in place, each holding its own text, and the digests the sign job gave. */
  function signedLayout() {
    const u = layout();
    mkdirSync(path.join(u.temp, "from/checksums"));
    writeFileSync(path.join(u.temp, "from/checksums/raccoon-vtt-1.2.3-desktop.sha256"), "list\n");
    mkdirSync(path.join(u.temp, "from/signatures"));
    const signatures = ASSETS.filter((a) => !FILES.includes(a));
    for (const f of signatures) writeFileSync(path.join(u.temp, "from/signatures", f), `signature of ${f}`);
    const given = Object.fromEntries(signatures.map((f) => [f, sha(`signature of ${f}`)]));
    const env = (g: Record<string, string>) => ({ CHECKSUMS_SHA256: sha("list\n"), ASSETS: ASSETS.join(" "), SIGNATURES: Object.entries(g).map(([f, d]) => `${f}=${d}`).join(" ") });
    return { ...u, given, env };
  }

  test("the upload job takes each signature and the provenance only as the sign job made it", () => {
    const cases: [string, (l: ReturnType<typeof signedLayout>) => void, RegExp][] = [
      ["a replaced bundle", ({ temp }) => writeFileSync(path.join(temp, "from/signatures/latest.yml.sigstore.json"), "s"), new RegExp(`latest\\.yml\\.sigstore\\.json is not the file the job that made it gave: its sha256 is ${sha("s")}\\.`)],
      ["a replaced provenance", ({ temp }) => writeFileSync(path.join(temp, "from/signatures/raccoon-vtt-1.2.3-desktop.intoto.jsonl"), "{}"), /raccoon-vtt-1\.2\.3-desktop\.intoto\.jsonl is not the file the job that made it gave/],
      ["a bundle the sign job gave no digest for", ({ given }) => delete given["raccoon-vtt-1.2.3-desktop.sha256.sigstore.json"], /raccoon-vtt-1\.2\.3-desktop\.sha256\.sigstore\.json is not the file the job that made it gave/],
      ["a digest given for another bundle", ({ given }) => (given["latest.yml.sigstore.json"] = given["latest-mac.yml.sigstore.json"] ?? "x"), /latest\.yml\.sigstore\.json is not the file the job that made it gave/],
      ["no digests at all", ({ given }) => { for (const k of Object.keys(given)) delete given[k]; }, /is not the file the job that made it gave/],
    ];
    for (const [what, change, error] of cases) {
      const l = signedLayout();
      change(l);
      const r = take("upload", l.temp, l.targets, l.digests, l.env(l.given));
      assert.equal(r.status, 1, `${what}: ${r.out}`);
      assert.equal(commands(r.out).length, 1, r.out);
      assert.match(commands(r.out)[0]!, error, what);
    }
    const whole = signedLayout();
    assert.equal(take("upload", whole.temp, whole.targets, whole.digests, whole.env(whole.given)).status, 0);
  });

  test("the sign job gives every signature's and the provenance's digest on", () => {
    const temp = scratch();
    mkdirSync(path.join(temp, "signatures"));
    for (const f of ["a.exe.sigstore.json", "raccoon-vtt-1.2.3-desktop.intoto.jsonl"]) writeFileSync(path.join(temp, "signatures", f), f);
    const r = runStep(stepScript("The signatures' digests", jobBlock("sign")), { RUNNER_TEMP: temp });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.output, { sha256: `a.exe.sigstore.json=${sha("a.exe.sigstore.json")} raccoon-vtt-1.2.3-desktop.intoto.jsonl=${sha("raccoon-vtt-1.2.3-desktop.intoto.jsonl")}` });
    const sign = jobBlock("sign");
    assert.match(sign, /\n {4}outputs:\n {6}signatures: \$\{\{ steps\.signed\.outputs\.sha256 \}\}\n/);
    assert.ok(sign.indexOf("- name: The provenance as a release asset") < sign.indexOf("- name: The signatures' digests"), "the digests cover the provenance too");
    assert.match(jobBlock("upload"), /\n {10}SIGNATURES: \$\{\{ needs\.sign\.outputs\.signatures \}\}\n/);
  });

  test("the checksum list names every build file with its SHA-256, and gives its own digest on", () => {
    const temp = scratch();
    mkdirSync(path.join(temp, "assets"));
    for (const f of FILES.slice(0, -1)) writeFileSync(path.join(temp, "assets", f), f);
    const r = runStep(stepScript("The checksum list"), { RUNNER_TEMP: temp, VERSION: "1.2.3" });
    assert.equal(r.status, 0, r.out);
    const list = readFileSync(path.join(temp, "assets/raccoon-vtt-1.2.3-desktop.sha256"), "utf8");
    assert.deepEqual(list.trim().split("\n").map((l) => l.split("  ")).toSorted((a, b) => a[1]!.localeCompare(b[1]!)), FILES.slice(0, -1).map((f) => [sha(f), f]).toSorted((a, b) => a[1]!.localeCompare(b[1]!)));
    assert.deepEqual(r.output, { sha256: sha(list) });
  });

  test("the sign job signs every taken file into a folder of its own, and attests exactly those files", () => {
    const sign = jobBlock("sign");
    assert.ok(sign.indexOf("- name: Take each job's files") < sign.indexOf("- name: Sign each file"));
    assert.match(stepScript("Sign each file"), /cd "\$RUNNER_TEMP\/assets"\nfor file in \*; do\n/);
    assert.match(stepScript("Sign each file"), /--bundle "\$RUNNER_TEMP\/signatures\/\$file\.sigstore\.json" "\$file"/);
    assert.match(sign, /\n {10}subject-path: \$\{\{ runner\.temp \}\}\/assets\/\*\n {10}predicate-type: https:\/\/slsa\.dev\/provenance\/v1\n {10}predicate-path: \$\{\{ runner\.temp \}\}\/provenance\.json\n/);
    assert.match(stepScript("The provenance as a release asset"), /"\$RUNNER_TEMP\/signatures\/raccoon-vtt-\$VERSION-desktop\.intoto\.jsonl"$/);
  });
});

describe("shared with the other release workflows", () => {
  test("Cosign is the same checksum-pinned download as image.yml's", () => {
    assert.equal(stepScript("Install Cosign"), stepScript("Install Cosign", read("image.yml")));
  });

  test("the provenance predicate is release-assets.yml's, naming this workflow as the builder", () => {
    const ours = stepScript("The provenance predicate");
    assert.ok(ours.includes(".github/workflows/desktop.yml@"));
    assert.equal(ours.replace("desktop.yml@", "release-assets.yml@"), stepScript("The provenance predicate", read("release-assets.yml")));
    assert.match(jobBlock("sign"), /\n {10}COMMIT: \$\{\{ needs\.plan\.outputs\.commit \}\}\n/);
  });
});

describe("Dependabot", () => {
  test("updates the desktop app's own packages, with the root's cooldown", () => {
    const config = readFileSync(new URL("../.github/dependabot.yml", import.meta.url), "utf8");
    const entries = config.split(/\n {2}- package-ecosystem: /).slice(1);
    const desktop = entries.find((e) => e.startsWith("npm\n    directory: /desktop\n"));
    assert.ok(desktop, "an npm entry for /desktop");
    const root = entries.find((e) => e.startsWith("npm\n    directory: /\n"))!;
    const cooldown = (e: string) => /\n {4}cooldown:\n {6}default-days: (\d+)\n/.exec(e)?.[1];
    assert.equal(cooldown(desktop), cooldown(root));
    assert.equal(cooldown(desktop), "14");
  });
});

describe("image.yml's call", () => {
  test("runs this workflow with the tag once image.yml's release job made the release", () => {
    assert.ok(existsSync(new URL("../.github/workflows/desktop.yml", import.meta.url)));
    const caller = jobBlock("desktop", read("image.yml"));
    assert.match(caller, /^(?: {4}#.*\n)* {4}needs: release\n {4}if: github\.event_name == 'push' && github\.ref_type == 'tag' && needs\.release\.result == 'success'\n/);
    assert.match(caller, /\n {4}permissions:\n {6}contents: write\n {6}id-token: write\n {6}attestations: write\n/);
    assert.match(caller, /\n {4}uses: \.\/\.github\/workflows\/desktop\.yml\n {4}with:\n {6}tag: \$\{\{ github\.ref_name \}\}\n?$/);
  });
});

describe("the browsers for the smoke tests", () => {
  const packagesLimit = () => Number(/- name: System packages for the browsers\n {8}if: runner\.os == 'Linux'\n {8}timeout-minutes: (\d+)\n/.exec(workflow)?.[1]);

  test("the Linux system packages install as root with their own limit per try and one retry, and the step its own limit", () => {
    const script = stepScript("System packages for the browsers");
    assert.match(script, /for attempt in 1 2; do\n[\s\S]*sudo env "PATH=\$PATH" timeout --kill-after=20s "\$limit" node_modules\/\.bin\/playwright-core install-deps chromium webkit && exit 0/);
    assert.match(script, /while dpkg_busy && \[ "\$waited" -lt 300 \]/, "waiting for dpkg's lock first");
    assert.match(workflow, /- name: System packages for the browsers\n {8}if: runner\.os == 'Linux'\n {8}timeout-minutes: \d+\n/);
  });

  test("the first try fails fast, and the step's limit holds both tries, their kill delays, the two waits for dpkg's lock and the repair", () => {
    const tries = [...stepScript("System packages for the browsers").matchAll(/limit=(\d+)m\n/g)].map((m) => Number(m[1]));
    assert.deepEqual(tries, [8, 43]);
    // The slowest crawl seen moved 3.3 MB a minute, and each try fetches a 14 MB package list before the 138 MB of packages.
    assert.ok((tries[0]! + tries[1]!) * 3.3 - 2 * 14 >= 138, "the two tries bring the packages in at the slowest crawl seen");
    assert.ok(packagesLimit() >= tries[0]! + tries[1]! + 2 * (20 / 60) + 2 * 5 + 2, `${packagesLimit()} minutes`);
  });

  /**
   * The system packages' step run with stand-ins: sudo runs what it is given, fuser finds dpkg's lock free, dpkg logs
   * its calls, and timeout logs its own and ends try N with the Nth code of TRIES (124 for a limit run out). The mirror
   * list is the test's own file, or none, as on the arm64 runners. `refuse` names a command sudo fails on.
   */
  function systemPackages(tries: string, mirrors: string | null, refuse = "") {
    const list = path.join(scratch(), "apt-mirrors.txt");
    if (mirrors !== null) writeFileSync(list, mirrors);
    const script = stepScript("System packages for the browsers");
    assert.ok(script.includes("mirrors=/etc/apt/apt-mirrors.txt\n"));
    const r = runStep(script.replace("mirrors=/etc/apt/apt-mirrors.txt\n", `mirrors=${list}\n`), { TRIES: tries, REFUSE: refuse }, {
      sudo: 'if [ "$1" = "$REFUSE" ]; then echo "sudo: $1 refused" >&2; exit 1; fi\nexec "$@"',
      fuser: "exit 1",
      dpkg: 'printf \'dpkg %s\\n\' "$*" >> "$CALLS"',
      timeout: 'printf \'timeout %s\\n\' "$*" >> "$CALLS"\nset -- $TRIES\nshift $(($(grep -c "^timeout " "$CALLS") - 1))\nexit "$1"',
    });
    return { ...r, mirrors: mirrors === null ? null : readFileSync(list, "utf8"), left: readdirSync(path.dirname(list)) };
  }
  const RUNNER_MIRRORS = "http://us-west-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n";
  const TRY = (limit: string) => `timeout --kill-after=20s ${limit} node_modules/.bin/playwright-core install-deps chromium webkit`;

  test("a first try that passes leaves the mirrors and dpkg as they are", () => {
    const r = systemPackages("0", RUNNER_MIRRORS);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.calls, [TRY("8m")]);
    assert.equal(r.mirrors, RUNNER_MIRRORS);
    assert.deepEqual(commands(r.out), []);
  });

  test("a first try that runs out repairs dpkg and retries for longer without the runner's own mirror", () => {
    for (const first of ["124", "100"]) {
      const r = systemPackages(`${first} 0`, RUNNER_MIRRORS);
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(r.calls, [TRY("8m"), "dpkg --configure -a", TRY("43m")]);
      assert.equal(r.mirrors, "https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n");
      assert.deepEqual(commands(r.out), ["::warning::The system packages' install try 1 failed or took over 8m.", "::notice::The retry leaves out the mirror http://us-west-2.ec2.archive.ubuntu.com/ubuntu/."]);
    }
  });

  test("a second failure fails the step, after both tries", () => {
    const r = systemPackages("124 124", RUNNER_MIRRORS);
    assert.equal(r.status, 1, r.out);
    assert.deepEqual(r.calls, [TRY("8m"), "dpkg --configure -a", TRY("43m")]);
    assert.equal(commands(r.out).at(-1), "::warning::The system packages' install try 2 failed or took over 43m.");
  });

  test("a mirror list that cannot be changed is kept with a warning, and the retry still runs", () => {
    const r = systemPackages("124 0", RUNNER_MIRRORS, "mv");
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(r.calls, [TRY("8m"), "dpkg --configure -a", TRY("43m")]);
    assert.equal(r.mirrors, RUNNER_MIRRORS);
    assert.deepEqual(r.left, ["apt-mirrors.txt"], "and no half-made list is left beside it");
    assert.deepEqual(commands(r.out), ["::warning::The system packages' install try 1 failed or took over 8m.", "::warning::The mirror list could not be changed, so the retry keeps http://us-west-2.ec2.archive.ubuntu.com/ubuntu/."]);
  });

  test("the retry keeps a mirror list of one, and runs on a runner with none", () => {
    const one = systemPackages("124 0", "https://archive.ubuntu.com/ubuntu/\tpriority:1\n");
    assert.equal(one.status, 0, one.out);
    assert.equal(one.mirrors, "https://archive.ubuntu.com/ubuntu/\tpriority:1\n");
    const none = systemPackages("124 0", null);
    assert.equal(none.status, 0, none.out);
    assert.deepEqual(none.calls, [TRY("8m"), "dpkg --configure -a", TRY("43m")]);
    assert.ok(!commands(none.out).some((c) => c.startsWith("::notice::")), none.out);
    assert.doesNotMatch(none.out, /No such file|expression expected/, "and reads no list that is not there");
  });

  test("the browsers install without root, each try with its own limit, and the step its own limit", () => {
    const script = stepScript("Browsers for the smoke tests");
    assert.match(script, /for attempt in 1 2; do\n\s+timeout --kill-after=20s 8m pnpm exec playwright-core install chromium webkit && exit 0/);
    assert.ok(!script.includes("--with-deps"));
    assert.match(script, /exit 1\n\s*else\n\s+pnpm exec playwright-core install chromium webkit/);
    assert.match(workflow, /- name: Browsers for the smoke tests\n {8}timeout-minutes: 18\n/);
  });

  test("the build job's limit holds both steps at their worst, and the checks job's has room over the slower part's slowest run", () => {
    const limit = (job: string) => Number(new RegExp(`\\n {2}${job}:\\n[\\s\\S]*?\\n {4}timeout-minutes: (\\d+)\\n`).exec(workflow)?.[1]);
    assert.ok(limit("build") >= packagesLimit() + 18 + 20, `build ${limit("build")} minutes`);
    assert.ok(limit("checks") >= 1.5 * 49, `checks ${limit("checks")} minutes, 1.5 times the unit part's slowest, 49`);
  });
});
