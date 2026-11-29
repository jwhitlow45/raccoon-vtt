import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readVersion } from "#core/sync.ts";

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

  test("core/ holds the VERSION its hash test needs, so deleting that file cannot turn the test off", () => {
    // core/integrity.test.ts skips without VERSION, as raccoon-core's own source has none, so the app checks the file is there.
    const version = readVersion(`${ROOT}core`);
    assert.ok(version, "core/VERSION is missing. Restore it with `git checkout -- core/VERSION`, or move core/ away and run `node <path-to-raccoon-core>/core/sync.ts <path-to-raccoon-core> <tag>` here, since core:sync runs the copy's own script and refuses a core/ without VERSION");
    assert.match(version.tag, /^v\d+\.\d+\.\d+$/);
    assert.match(version.commit, /^[0-9a-f]{40}$/);
    assert.match(version.sha256, /^[0-9a-f]{64}$/);
  });

  test("package.json imports core/ as #core/* and syncs it with core's own script", () => {
    const pkg = JSON.parse(readFileSync(`${ROOT}package.json`, "utf8")) as { imports: Record<string, string>; scripts: Record<string, string> };
    assert.equal(pkg.imports["#core/*"], "./core/*");
    // The clone's path and the tag are arguments, so no local path is committed.
    assert.equal(pkg.scripts["core:sync"], "node core/sync.ts");
  });
});
