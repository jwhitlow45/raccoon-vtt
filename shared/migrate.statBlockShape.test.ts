import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { STAT_BLOCK_SCHEMA_VERSION, type statBlockFields } from "#core/rules/dnd5e/statBlock.ts";
import { treeHash } from "#core/sync.ts";
import { OP_VERSION, SNAPSHOT_VERSION, opMigrations, snapshotMigrations } from "./migrate.ts";
import type { StatBlock } from "./model.ts";

/*
 * The text rules, the image shape and the stat block fields are core's
 * (core/rules/), and every name, note, image and stat block a room stores is
 * checked by them. An edit there that reached a room without a version bump
 * could stop a stored room from loading, or let a page from before it send
 * what the room now refuses. So their source is pinned here, beside
 * OP_VERSION, and a sync that changes it fails until the versions move with it.
 */

/**
 * The files that make the shape, by their paths inside core/, as core's own
 * pin (core/rules/dnd5e/schemaVersion.test.ts) lists them. The whole source
 * counts, comments too, since zod's JSON shape drops every refine and
 * regex flag. statBlockFile.ts is not here: a file's envelope never
 * reaches a room.
 */
const SHAPE_FILES = ["rules/text.ts", "rules/imageBounds.ts", "rules/image.ts", "rules/dnd5e/cr.ts", "rules/dnd5e/statBlock.ts"];

/**
 * One row per shape RaccoonVTT has stored, oldest first. The hash is
 * `treeHash` over SHAPE_FILES, as core/VERSION's is, so `shasum -a 256` over
 * the five files from inside core/, sorted by path, then over its output,
 * checks it by hand. Never edit a row: each holds what rooms were stored with.
 *
 * A sync that changes the hash does all of this in one change, and a row's
 * versions are the ones its own change adds:
 * - core raises STAT_BLOCK_SCHEMA_VERSION in the tag it syncs
 * - OP_VERSION and SNAPSHOT_VERSION step, as named constants, with
 *   migrate.test.ts's pins moved
 * - a migration step for each: the identity where the shape only widens, a
 *   real step where it narrows
 * - a new row here, and model.ts's hand-written types to match
 * - the update note in docs/self-hosting.md (rule 15)
 * - every differential and replay fixture passing as recorded
 *   (opVersion40.differential.test.ts forbids recording again)
 *
 * The rows' checks below are a guardrail for careful work, not a lock: they
 * see that versions rise and name real steps, not that this change made them.
 *
 * These clean text with character classes of their own before it reaches a
 * schema, so they are not copies of the rules. A change to the text rules
 * checks each by hand:
 * - client/features/journal/draft.ts (cleanTitle, cleanBlockText)
 * - client/features/builder/labelEdit.ts (cleanLabelText)
 * - client/features/lights/rules.ts (cleanLabel)
 * - client/features/phases/rules.ts (cleanPhaseName)
 * - client/features/sound/upload/words.ts (soundNameOf)
 * - client/features/handouts/pdf/title.ts (cleanTitle)
 * - shared/ddb/read.ts (name)
 * - shared/ddb/resources.ts (UNSAFE_CHARS)
 * - server/assets/openverse.ts (clean)
 * - server/assets/serpapi.ts (text)
 */
const SHAPES = [{ sha256: "79b1071695a63e222a33d0c0200195a613fe1d85e19d8d05b45f33e956f7da25", opVersion: 70, snapshotVersion: 53, schemaVersion: 1 }];

/**
 * The zod the protocol was last checked with. Apart from SHAPES, since a
 * zod release that changes nothing would otherwise force version bumps.
 */
const ZOD = "4.6.7";

/*
 * model.ts's StatBlock is written by hand. These fail the typecheck when it
 * and core's fields disagree: a type either way, or a key only one side has,
 * which assignability alone lets through when the key is optional.
 */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type CoreStatBlock = z.output<z.ZodObject<typeof statBlockFields>>;
const statBlockIsCores: Same<StatBlock, CoreStatBlock> = true;
const statBlockKeysAreCores: Same<keyof StatBlock, keyof CoreStatBlock> = true;

const coreDir = fileURLToPath(new URL("../core/", import.meta.url));

function shapeHash(): string {
  return treeHash(SHAPE_FILES.map((file) => ({ path: file, content: readFileSync(path.join(coreDir, file)) })));
}

/**
 * Specifiers a file imports as values, read as client/lib/serverImports.test.ts
 * reads them. Only a whole `import type` or `export type` is erased:
 * `import { type A } from` still loads the module.
 */
function valueImports(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/(?:^|[;\n])\s*(?:import|export)(\s+type\b)?[^"';]*?\bfrom\s*["']([^"']+)["']/g)) if (!m[1] && m[2]) found.push(m[2]);
  for (const m of source.matchAll(/(?:^|[;\n])\s*import\s*["']([^"']+)["']/g)) if (m[1]) found.push(m[1]);
  for (const m of source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g)) if (m[1]) found.push(m[1]);
  return found;
}

/** A shape file's imports that name anything but zod or another shape file, whose edits the hash would not see. */
function outsideImports(file: string, source: string): string[] {
  return valueImports(source).filter((specifier) => {
    if (specifier === "zod") return false;
    if (!specifier.startsWith(".")) return true;
    return !SHAPE_FILES.includes(path.posix.join(path.posix.dirname(file), specifier));
  });
}

describe("core's stat block shape, pinned beside OP_VERSION", () => {
  test("the five shape files hash to the last row of SHAPES", () => {
    const actual = shapeHash();
    const pinned = SHAPES.at(-1)!.sha256;
    assert.equal(
      actual,
      pinned,
      `core's stat block shape changed (sha256 ${actual}, pinned ${pinned}). ` +
        "Sync it with OP_VERSION and SNAPSHOT_VERSION bumps, a migration step, STAT_BLOCK_SCHEMA_VERSION raised in core, and a new row here, in one change. " +
        "See the comment above SHAPES.",
    );
  });

  test("each row raises every version, and the last stays within today's", () => {
    for (let i = 1; i < SHAPES.length; i++) {
      for (const key of ["opVersion", "snapshotVersion", "schemaVersion"] as const) {
        assert.ok(SHAPES[i]![key] > SHAPES[i - 1]![key], `row ${i} must raise ${key} past ${SHAPES[i - 1]![key]}`);
      }
      assert.notEqual(SHAPES[i]!.sha256, SHAPES[i - 1]!.sha256, `row ${i} holds the hash of the row before it`);
    }
    for (const row of SHAPES) assert.match(row.sha256, /^[0-9a-f]{64}$/);
    const last = SHAPES.at(-1)!;
    assert.ok(last.opVersion <= OP_VERSION, `the last row names opVersion ${last.opVersion}, past OP_VERSION ${OP_VERSION}`);
    assert.ok(last.snapshotVersion <= SNAPSHOT_VERSION, `the last row names snapshotVersion ${last.snapshotVersion}, past SNAPSHOT_VERSION ${SNAPSHOT_VERSION}`);
    assert.ok(last.schemaVersion <= STAT_BLOCK_SCHEMA_VERSION, `the last row names schemaVersion ${last.schemaVersion}, past STAT_BLOCK_SCHEMA_VERSION ${STAT_BLOCK_SCHEMA_VERSION}`);
  });

  test("each row after the first names versions a migration step ends at", () => {
    for (const [i, row] of SHAPES.entries()) {
      if (i === 0) continue;
      assert.ok(opMigrations.some((step) => step.to === row.opVersion), `row ${i} names opVersion ${row.opVersion}, which no step in opMigrations ends at`);
      assert.ok(snapshotMigrations.some((step) => step.to === row.snapshotVersion), `row ${i} names snapshotVersion ${row.snapshotVersion}, which no step in snapshotMigrations ends at`);
    }
  });

  test("the last row names core's STAT_BLOCK_SCHEMA_VERSION", () => {
    assert.equal(SHAPES.at(-1)!.schemaVersion, STAT_BLOCK_SCHEMA_VERSION, `STAT_BLOCK_SCHEMA_VERSION is ${STAT_BLOCK_SCHEMA_VERSION}, but the last row of SHAPES names ${SHAPES.at(-1)!.schemaVersion}`);
  });

  test("model.ts's StatBlock and core's fields agree, which the typecheck holds", () => {
    assert.equal(statBlockIsCores && statBlockKeysAreCores, true);
  });

  test("the guard reads imports however they are written, and leaves type-only ones alone", () => {
    const outside = (source: string) => outsideImports("rules/text.ts", source);
    assert.deepEqual(outside('import { z } from "zod";\nimport { ICON_KEY_RE } from "./imageBounds.ts";\nimport { CR_VALUES } from "./dnd5e/cr.ts";'), []);
    assert.deepEqual(outside('import { ddbSheetUrl } from "./dnd5e/ddbLink.ts";'), ["./dnd5e/ddbLink.ts"]);
    assert.deepEqual(outside('export { ddbSheetUrl } from "./dnd5e/ddbLink.ts";'), ["./dnd5e/ddbLink.ts"]);
    assert.deepEqual(outside('const m = await import("./dnd5e/ddbLink.ts");'), ["./dnd5e/ddbLink.ts"]);
    assert.deepEqual(outside('import "./dnd5e/ddbLink.ts";'), ["./dnd5e/ddbLink.ts"]);
    assert.deepEqual(outside('import { type A } from "./dnd5e/ddbLink.ts";'), ["./dnd5e/ddbLink.ts"]);
    assert.deepEqual(outside('import { x } from "#core/rules/text.ts";'), ["#core/rules/text.ts"]);
    assert.deepEqual(outside('import { x } from "../shared/limits.ts";'), ["../shared/limits.ts"]);
    assert.deepEqual(outside('import type { A } from "./dnd5e/ddbLink.ts";'), []);
  });

  test("each shape file imports only zod or another shape file", () => {
    const offenders = SHAPE_FILES.flatMap((file) => outsideImports(file, readFileSync(path.join(coreDir, file), "utf8")).map((specifier) => `${file}: ${specifier}`));
    assert.deepEqual(offenders, [], "a shape file that imports another file lets an edit there change the shape without changing the hash");
  });
});

describe("zod's version, pinned beside OP_VERSION", () => {
  test("zod resolves to the version the protocol was checked with", () => {
    const { version } = JSON.parse(readFileSync(fileURLToPath(import.meta.resolve("zod/package.json")), "utf8")) as { version: string };
    assert.equal(
      version,
      ZOD,
      `zod is now ${version}, pinned ${ZOD}. A zod change changes how every op and stored room is checked. ` +
        "Move this pin with the protocol, replay and differential suites green, and bump OP_VERSION and SNAPSHOT_VERSION only if they fail.",
    );
  });
});
