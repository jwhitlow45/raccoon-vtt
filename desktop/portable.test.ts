import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { slashed } from "../scripts/source-paths.ts";

/**
 * Two ways code once worked on macOS and Linux and broke on Windows
 * (design 11.1), which CI's Linux jobs never see:
 * - A file URL's `.pathname` is `/C:/...` there, which no Windows API reads
 *   as a path. `fileURLToPath` gives `C:\...`. It broke desktop/ first,
 *   then the app's own tests that walk the repository's folders.
 * - pnpm, npm and npx are .cmd shims there, which Node starts only through
 *   a shell, so a call that names one needs `shell` for Windows.
 */
const ROOT = fileURLToPath(new URL("..", import.meta.url));
/**
 * The repository's own source. Windows runs all of it but scripts/ and
 * e2e/, which are Linux CI tooling and may start pnpm as Linux does. A
 * `.pathname` is refused there too: `fileURLToPath` costs nothing on Linux.
 */
const SOURCE_DIRS = ["client", "core", "desktop", "e2e", "scripts", "server", "shared"];
const LINUX_ONLY = new Set(["e2e", "scripts"]);
const SKIPPED_DIRS = new Set(["node_modules", "out", "dist"]);
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
/** This file quotes both patterns as test data. */
const SELF = "desktop/portable.test.ts";

const URL_PATHNAME = /import\.meta\.url\s*\)\s*\.pathname/g;
const SHIM_CALL = /\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*["'](?:pnpm|npm|npx|yarn|corepack)["']/g;

/** The whole call from its opening parenthesis, by counting parentheses. */
function callText(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

/** What in `source` breaks on Windows, one line per finding. `shims: false` leaves package manager calls alone. */
export function windowsProblems(source: string, { shims = true } = {}): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(URL_PATHNAME)) found.push(`a file URL's .pathname at ${m.index}`);
  if (!shims) return found;
  for (const m of source.matchAll(SHIM_CALL)) {
    const call = callText(source, m.index + m[0].indexOf("("));
    if (!/\bshell\s*:/.test(call)) found.push(`a package manager started without a shell at ${m.index}`);
  }
  return found;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith(".")) sourceFiles(join(dir, entry.name), out);
    } else if (entry.isFile() && SOURCE.test(entry.name)) out.push(join(dir, entry.name));
  }
  return out;
}

test("the scan finds a file URL's pathname and a package manager started without a shell", () => {
  assert.equal(windowsProblems(`const DESKTOP = new URL("..", import.meta.url).pathname;`).length, 1);
  assert.equal(windowsProblems(`outDir: new URL("../out/window", import.meta.url) .pathname,`).length, 1);
  assert.equal(windowsProblems(`execFileSync("pnpm", ["exec", "vite"], { cwd: ROOT, stdio: "pipe" });`).length, 1);
  assert.equal(windowsProblems(`spawn('npx', ["tsc"])`).length, 1);
  assert.deepEqual(windowsProblems(`const DESKTOP = fileURLToPath(new URL("..", import.meta.url));`), []);
  assert.deepEqual(windowsProblems(`basename(new URL(pin.url).pathname)`), []);
  assert.deepEqual(windowsProblems(`spawnSync("pnpm", ["install"], { cwd: out, shell: process.platform === "win32" });`), []);
  assert.deepEqual(windowsProblems(`execFileSync(process.execPath, [vite, "build"]);`), []);
  assert.deepEqual(windowsProblems(`spawn('npx', ["tsc"])`, { shims: false }), []);
  assert.equal(windowsProblems(`const here = new URL(import.meta.url).pathname;`, { shims: false }).length, 1);
});

test("no source reads a file URL's pathname, and nothing Windows runs starts a package manager without a shell", () => {
  const offenders: string[] = [];
  const rootFiles = readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isFile() && SOURCE.test(e.name)).map((e) => join(ROOT, e.name));
  const files = [...rootFiles, ...SOURCE_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir)))];
  assert.ok(files.length > 1000, `the scan read ${files.length} files`);
  for (const file of files) {
    const rel = slashed(relative(ROOT, file));
    if (rel === SELF) continue;
    const shims = !LINUX_ONLY.has(rel.split("/")[0]!);
    for (const problem of windowsProblems(readFileSync(file, "utf8"), { shims })) offenders.push(`${rel}: ${problem}`);
  }
  assert.deepEqual(offenders, []);
});
