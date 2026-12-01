import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { z } from "zod";
import * as protocol from "./protocol.ts";
import { clientMessageSchema, clientOpSchema, opSchema } from "./protocol.ts";

/*
 * Each string schema inside the client and stored schemas, found by walking
 * zod's own definitions, must refuse what jsonb cannot store
 * (shared/storable.ts). A field added later without a text rule fails here
 * by its path, before any room meets it.
 */

type Def = { type: string; [k: string]: unknown };
const defOf = (s: unknown): Def => (s as { _zod: { def: Def } })._zod.def;

/** Every string schema inside `root`, with the path of object keys that reaches it. */
function strings(root: z.ZodType): Array<{ path: string; schema: z.ZodType }> {
  const out: Array<{ path: string; schema: z.ZodType }> = [];
  const seen = new Set<unknown>();
  const visit = (s: unknown, path: string): void => {
    if (seen.has(s)) return;
    seen.add(s);
    const d = defOf(s);
    const child = (c: unknown, p = path): void => {
      if (c) visit(c, p);
    };
    switch (d.type) {
      case "string":
        out.push({ path, schema: s as z.ZodType });
        return;
      case "object":
        for (const [k, v] of Object.entries(d.shape as Record<string, unknown>)) child(v, `${path}.${k}`);
        child(d.catchall);
        return;
      case "array":
        return child(d.element, `${path}[]`);
      case "union":
        for (const o of d.options as unknown[]) child(o);
        return;
      case "intersection":
        child(d.left);
        child(d.right);
        return;
      case "tuple":
        for (const i of d.items as unknown[]) child(i, `${path}[]`);
        child(d.rest, `${path}[]`);
        return;
      case "record":
        child(d.keyType, `${path}{key}`);
        child(d.valueType, `${path}{}`);
        return;
      case "pipe":
        child(d.in);
        child(d.out);
        return;
      case "lazy":
        return child((d.getter as () => unknown)());
      case "optional":
      case "nullable":
      case "default":
      case "prefault":
      case "catch":
      case "readonly":
      case "nonoptional":
        return child(d.innerType);
      default:
        return;
    }
  };
  visit(root, "");
  return out;
}

/** Strings of the lengths an id, a key or a bounded text takes, each ending in a character jsonb cannot store. */
const probes = [1, 2, 3, 8, 12, 16, 24, 32, 40, 43, 64, 80, 120, 200].flatMap((n) => ["\ud800", "\udc00", "\u0000"].map((bad) => "a".repeat(n - 1) + bad));

/** The pieces the stored-state schema checks an import with (server/rooms/stateSchema.ts), as protocol.ts hands them out. */
const STORED_PIECES = [
  "castSchemas", "clockSchemas", "fallSchemas", "trapSchemas", "diceSchemas", "dmToolSchemas", "rollAnswerSchemas", "actorSchemaForImport", "combatUseSchemas",
  "durationRemainingSchema", "effectDueSchema", "effectIdSchema", "areaTriggersSchema", "moveAnyTokenSchema", "pcStatsForImport", "knownFormsSchema",
  "ddbSyncForImport", "fogOpSchema", "handoutSchemas", "mapSchemas", "memorySchemas", "musicRunSchema", "sceneSoundSchema", "soundSchemas",
  "savedEncounterFieldsForImport", "srdIdSchema", "statBlockFieldsForImport", "textSchemas",
] as const;

const isSchema = (v: unknown): v is z.ZodType => v !== null && typeof v === "object" && "_zod" in v;

function storedPieces(): Array<[string, z.ZodType]> {
  const out: Array<[string, z.ZodType]> = [];
  for (const name of STORED_PIECES) {
    const v = (protocol as Record<string, unknown>)[name];
    assert.ok(v !== null && typeof v === "object", `${name} is a schema or a set of them`);
    if (isSchema(v)) out.push([name, v]);
    else for (const [k, piece] of Object.entries(v)) if (isSchema(piece)) out.push([`${name}.${k}`, piece]);
  }
  return out;
}

describe("every string a client sends or the room stores refuses what jsonb cannot store", () => {
  const taking = (root: z.ZodType): string[] => [...new Set(strings(root).filter(({ schema }) => probes.some((p) => schema.safeParse(p).success)).map(({ path }) => path))];
  for (const [name, root] of [["clientMessageSchema", clientMessageSchema], ["clientOpSchema", clientOpSchema], ["opSchema", opSchema]] as const) {
    test(name, () => {
      assert.ok(strings(root).length > 1, "the walk finds the strings");
      assert.deepEqual(taking(root), []);
    });
  }
  test("the pieces an imported room's state is checked with", () => {
    const takes = storedPieces().flatMap(([name, root]) => taking(root).map((path) => `${name}${path}`));
    assert.deepEqual(takes, []);
  });
});
