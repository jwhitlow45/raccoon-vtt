import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { creatureName, describeEvent } from "#shared/logText.ts";
import type { LogEvent, SourceRef } from "#shared/model.ts";
import { character, DM, P1, P2, room, scene, token } from "#shared/testutil.ts";
import { captureView, viewNames } from "./logHistory.ts";

/*
 * The names a session's file reads creatures by (viewNames): the DM's from
 * the whole room with the table's numbers (shared/numbering.ts), and a
 * player's from their copy, which carries them already.
 */

function numberedRoom() {
  return room({
    scenes: { s1: scene("s1", { numbers: { names: { Goblin: [1, 2] } } }), s2: scene("s2", { order: 1 }) },
    tokens: {
      orc: token("orc", { name: "Orc", nameHidden: true, publicName: "Goblin", met: 1, number: 2 }),
      old: token("old", { name: "Kobold", number: 7 }),
    },
  });
}

describe("the names a session's file reads with", () => {
  test("the DM reads the table's numbers, a disguise after its name, and no number the table did not give", () => {
    const names = viewNames(captureView({ state: numberedRoom(), through: 1 }, "R", DM));
    assert.equal(creatureName(names, { tokenId: "orc" }), "Orc (as Goblin 2)");
    assert.equal(creatureName(names, { tokenId: "old" }), "Kobold");
  });

  test("a player reads the name players read with its number", () => {
    const names = viewNames(captureView({ state: numberedRoom(), through: 1 }, "R", P1));
    assert.equal(creatureName(names, { tokenId: "orc" }), "Goblin 2");
    assert.equal(creatureName(names, { tokenId: "old" }), "Kobold");
  });

  test("an HP line's source reads by the name its token shows a player, and by the character's to its owner and the DM", () => {
    const state = room({
      characters: { strahd: character("strahd", { name: "Count Strahd", ownerIds: ["p2"] }) },
      tokens: { npc: token("npc", { name: "Count Strahd", nameHidden: true, publicName: "Hooded Stranger", actor: { ref: "strahd" } }), orc: token("orc", { name: "Orc" }) },
    });
    const line = (viewer: typeof DM, ref: SourceRef, rolled: boolean) => {
      const data: LogEvent = { type: "hp", change: "damage", tokenId: "orc", amount: 9, source: { by: "dm1", dm: true, ...(rolled ? { rolled: true } : {}), creatures: [ref] } };
      return describeEvent(data, viewNames(captureView({ state, through: 1 }, "R", viewer)), viewer.role === "dm");
    };
    assert.equal(line(P1, { tokenId: "npc" }, true), "Orc takes 9 damage from a roll for Hooded Stranger.");
    assert.equal(line(P1, { tokenId: "npc" }, false), "Orc takes 9 damage from Hooded Stranger.");
    assert.equal(line(P1, { characterId: "strahd" }, true), "The DM applied 9 damage to Orc.", "the page says nothing of the token that hides its name");
    for (const viewer of [DM, P2]) assert.equal(line(viewer, { characterId: "strahd" }, true), "Orc takes 9 damage from a roll for Count Strahd.");
    const named = (viewer: typeof DM) => creatureName(viewNames(captureView({ state, through: 1 }, "R", viewer)), { characterId: "strahd" });
    assert.deepEqual([P1, P2, DM].map(named), ["Count Strahd", "Count Strahd", "Count Strahd"], "a line about the character itself, which Bree plays");
  });
});
