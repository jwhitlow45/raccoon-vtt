import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLIENT = path.join(ROOT, "client");

/**
 * Whether a specifier in a client file reaches server code: server/, or
 * core/server/, which the client typecheck leaves out (its Node-only
 * pieces, such as the argon2 password hashing, must never enter the
 * bundle).
 */
function reachesServer(file: string, specifier: string): boolean {
  if (specifier.startsWith("#server/") || specifier.startsWith("#core/server/")) return true;
  if (!specifier.startsWith(".")) return false;
  const rel = path.relative(ROOT, path.resolve(path.dirname(file), specifier)).split(path.sep).join("/");
  return rel.startsWith("server/") || rel.startsWith("core/server/");
}

/**
 * Specifiers a file imports as values. Only a whole `import type` or
 * `export type` is erased, as in desktop/contract.test.ts: `import { type A }
 * from` still loads the module.
 */
function valueImports(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/(?:^|[;\n])\s*(?:import|export)(\s+type\b)?[^"';]*?\bfrom\s*["']([^"']+)["']/g)) if (!m[1] && m[2]) found.push(m[2]);
  for (const m of source.matchAll(/(?:^|[;\n])\s*import\s*["']([^"']+)["']/g)) if (m[1]) found.push(m[1]);
  for (const m of source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g)) if (m[1]) found.push(m[1]);
  return found;
}

test("the reader finds server imports however they are written, and leaves type-only ones and other folders alone", () => {
  const file = path.join(CLIENT, "features", "x", "a.ts");
  const server = (source: string) => valueImports(source).filter((s) => reachesServer(file, s));
  assert.deepEqual(server('import { hash } from "#core/server/passwords.ts";'), ["#core/server/passwords.ts"]);
  assert.deepEqual(server('import { x } from "#server/config.ts";'), ["#server/config.ts"]);
  assert.deepEqual(server('import { x } from "../../../core/server/tokens.ts";'), ["../../../core/server/tokens.ts"]);
  assert.deepEqual(server('import { x } from "../../../server/main.ts";'), ["../../../server/main.ts"]);
  assert.deepEqual(server('const m = await import("#core/server/tokens.ts");'), ["#core/server/tokens.ts"]);
  assert.deepEqual(server('import "#server/main.ts";'), ["#server/main.ts"]);
  assert.deepEqual(server('import { type A } from "#server/x.ts";'), ["#server/x.ts"]);
  assert.deepEqual(server('import type { A } from "#server/x.ts";'), []);
  assert.deepEqual(server('import { ddbSheetUrl } from "#core/rules/dnd5e/ddbLink.ts";\nimport { m } from "#core/client/markdown.ts";'), []);
  assert.deepEqual(server('import { x } from "../server/y.ts";'), [], "client/features/server/ is the client's own folder");
});

test("client code that ships imports no server code, core/server/ included, as values", () => {
  const offenders: string[] = [];
  for (const rel of readdirSync(CLIENT, { recursive: true }) as string[]) {
    // Tests never ship: Vite bundles only what the app imports. A testutil may use server code too, so nothing that ships may import one.
    if (!/\.tsx?$/.test(rel) || /\.(?:test|itest|e2e|testutil)\.tsx?$/.test(rel)) continue;
    const file = path.join(CLIENT, rel);
    for (const specifier of valueImports(readFileSync(file, "utf8"))) if (reachesServer(file, specifier) || /\.testutil\.tsx?$/.test(specifier)) offenders.push(`client/${rel.split(path.sep).join("/")}: ${specifier}`);
  }
  assert.deepEqual(offenders, []);
});
