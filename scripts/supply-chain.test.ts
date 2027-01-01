import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { readWorkflow } from "./workflowTestutil.ts";

const root = new URL("../", import.meta.url);
const workflows = () => readdirSync(new URL(".github/workflows/", root)).filter((f) => f.endsWith(".yml"));

test("CI's PostgreSQL services use docker-compose.yml's pinned digest", () => {
  const compose = readFileSync(new URL("docker-compose.yml", root), "utf8");
  const pinned = /image:\s+(?:&[\w-]+\s+)?postgres:[^\s@]+@(sha256:[0-9a-f]{64})/.exec(compose)?.[1];
  assert.ok(pinned, "docker-compose.yml must pin a PostgreSQL image digest");
  const images = workflows().flatMap((file) => [...readWorkflow(file).matchAll(/^\s+image: (postgres:\S+)$/gm)].map((m) => [file, m[1]!] as const));
  assert.ok(images.some(([file]) => file === "ci.yml"), "CI must declare PostgreSQL service images");
  for (const [file, image] of images) {
    assert.equal(image.split("@")[1], pinned, `update ${file}'s PostgreSQL service images after a Compose image bump`);
  }
});

test("every workflow runs the Node version the desktop app is pinned to", () => {
  const pinned = (JSON.parse(readFileSync(new URL("desktop/pins.json", root), "utf8")) as { node: { version: string } }).node.version;
  const versions = workflows().flatMap((file) => [...readWorkflow(file).matchAll(/^ +NODE_VERSION: (\S+)$/gm)].map((m) => [file, m[1]!] as const));
  assert.ok(versions.length > 0, "the workflows name a Node version");
  for (const [file, version] of versions) assert.equal(version, pinned, `${file}'s NODE_VERSION and desktop/pins.json differ`);
});

test("the changelog's newest released heading matches package.json, after any Unreleased section", () => {
  const { version } = JSON.parse(readFileSync(new URL("package.json", root), "utf8")) as { version: string };
  const changelog = readFileSync(new URL("CHANGELOG.md", root), "utf8");
  const released = /^## v(\d+\.\d+\.\d+)(?:[ \t]|$)/m.exec(changelog)?.[1];
  assert.equal(released, version, "regenerate CHANGELOG.md with git-cliff --tag after bumping the version");
});
