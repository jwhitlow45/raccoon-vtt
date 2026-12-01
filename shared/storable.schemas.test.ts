import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { z } from "zod";
import { statBlockFields } from "#core/rules/dnd5e/statBlock.ts";
import * as protocol from "./protocol.ts";
import { clientMessageSchema, clientOpSchema, opSchema } from "./protocol.ts";
import { stringSchemas, taking } from "./storableTestutil.ts";

/*
 * Each string schema inside the client and stored schemas, found by walking
 * zod's own definitions, must refuse what jsonb cannot store
 * (shared/storable.ts). A field added later without a text rule fails here
 * by its path, before any room meets it.
 */

/** The pieces the stored-state schema checks an import with (server/rooms/stateSchema.ts), as protocol.ts and core hand them out. */
const STORED_PIECES = [
  "castSchemas", "clockSchemas", "fallSchemas", "trapSchemas", "diceSchemas", "dmToolSchemas", "rollAnswerSchemas", "actorSchemaForImport", "combatUseSchemas",
  "durationRemainingSchema", "effectDueSchema", "effectIdSchema", "areaTriggersSchema", "moveAnyTokenSchema", "pcStatsForImport", "knownFormsSchema",
  "ddbSyncForImport", "fogOpSchema", "handoutSchemas", "mapSchemas", "memorySchemas", "musicRunSchema", "sceneSoundSchema", "soundSchemas",
  "savedEncounterFieldsForImport", "srdIdSchema", "statBlockFields", "textSchemas",
] as const;

const isSchema = (v: unknown): v is z.ZodType => v !== null && typeof v === "object" && "_zod" in v;

function storedPieces(): Array<[string, z.ZodType]> {
  const out: Array<[string, z.ZodType]> = [];
  for (const name of STORED_PIECES) {
    const v = name === "statBlockFields" ? statBlockFields : (protocol as Record<string, unknown>)[name];
    assert.ok(v !== null && typeof v === "object", `${name} is a schema or a set of them`);
    if (isSchema(v)) out.push([name, v]);
    else for (const [k, piece] of Object.entries(v)) if (isSchema(piece)) out.push([`${name}.${k}`, piece]);
  }
  return out;
}

describe("every string a client sends or the room stores refuses what jsonb cannot store", () => {
  for (const [name, root] of [["clientMessageSchema", clientMessageSchema], ["clientOpSchema", clientOpSchema], ["opSchema", opSchema]] as const) {
    test(name, () => {
      assert.ok(stringSchemas(root).length > 1, "the walk finds the strings");
      assert.deepEqual(taking(root), []);
    });
  }
  test("the pieces an imported room's state is checked with", () => {
    const takes = storedPieces().flatMap(([name, root]) => taking(root).map((path) => `${name}${path}`));
    assert.deepEqual(takes, []);
  });
});
