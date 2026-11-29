import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

/*
 * The app's side of carrying core/, a copy of a raccoon-core tag. core/'s
 * own tests check the copy, and its sync.test.ts skips the .gitignore check
 * in an app, since the .gitignore beside core/ is the app's.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));

describe("the app's plumbing for core/", () => {
  test(".gitignore keeps out the folders a killed core:sync can leave", () => {
    const lines = readFileSync(`${ROOT}.gitignore`, "utf8").split("\n");
    for (const pattern of [".core-sync-*/", ".core-old-*/"]) assert.ok(lines.includes(pattern), `.gitignore does not list ${pattern}`);
    // git's own reading of the patterns, on folders named as core/sync.ts names them.
    const ignored = execFileSync("git", ["check-ignore", ".core-sync-1a2b/core/a.ts", ".core-old-1a2b/a.ts"], { cwd: ROOT, encoding: "utf8" });
    assert.deepEqual(ignored.trim().split("\n"), [".core-sync-1a2b/core/a.ts", ".core-old-1a2b/a.ts"]);
  });

  test("package.json imports core/ as #core/* and syncs it with core's own script", () => {
    const pkg = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as { imports: Record<string, string>; scripts: Record<string, string> };
    assert.equal(pkg.imports["#core/*"], "./core/*");
    // The clone's path and the tag are arguments, so no local path is committed.
    assert.equal(pkg.scripts["core:sync"], "node core/sync.ts");
  });
});
