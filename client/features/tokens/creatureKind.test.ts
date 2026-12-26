import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, CompanionBlock, CustomMonster, PcStats } from "#shared/model.ts";
import { loadMonsters } from "#shared/srd/monsters.ts";
import { statBlockFromSrd } from "#shared/statBlock.ts";
import { characterKind, kindLine, kindLineText, knownFormsWords, linkedBlockSummary, pcBlockSummary, sizeText, tokenKind } from "./creatureKind.ts";

const MEDIUM = sizeText("medium", { w: 1, h: 1 }, 5);

/** A character's actor as the kind line reads it: only whether it is in a shape. */
function thorn(level: number | undefined, shape?: { srdId: string; wild: boolean }, block = false): Pick<Character, "level" | "actor" | "stats"> {
  const actor = { srdId: shape?.srdId, ...(shape?.wild ? { wildShape: true as const } : {}) } as Character["actor"];
  // The summary asks only whether there is a block, never what is in it.
  return { ...(level !== undefined ? { level } : {}), actor, ...(block ? { stats: {} as PcStats } : {}) };
}

describe("the kind line (docs/design/design-v1-look-pass.md 2.11)", () => {
  test("the size reads as today: its name and feet, a custom size its two sides", () => {
    assert.equal(MEDIUM, "Medium (5 ft)");
    assert.equal(sizeText("large", { w: 2, h: 2 }, 5), "Large (10 ft)");
    assert.equal(sizeText("custom", { w: 2, h: 3 }, 5), "Custom (10 by 15 ft)");
    assert.equal(sizeText("small", { w: 1, h: 1 }, 10), "Small (10 ft)", "the room's feet per square");
  });

  test("a player character with a level, and with none", () => {
    assert.equal(kindLineText(kindLine(characterKind(thorn(5)), MEDIUM)), "Level 5 character · Medium (5 ft)");
    assert.equal(kindLineText(kindLine(characterKind(thorn(undefined)), MEDIUM)), "Character · Medium (5 ft)");
  });

  test("a character in Wild Shape, and in another shape, named from the SRD id with no load", () => {
    const large = sizeText("large", { w: 2, h: 2 }, 5);
    assert.equal(kindLineText(kindLine(characterKind(thorn(5, { srdId: "brown-bear", wild: true })), large)), "Level 5 character in Wild Shape as Brown Bear · Large (10 ft)");
    assert.equal(kindLineText(kindLine(characterKind(thorn(5, { srdId: "brown-bear", wild: false })), large)), "Level 5 character in the shape of Brown Bear · Large (10 ft)");
    assert.equal(kindLineText(kindLine(characterKind(thorn(undefined, { srdId: "giant-wolf-spider", wild: false })), MEDIUM)), "Character in the shape of Giant Wolf Spider · Medium (5 ft)");
  });

  test("a companion names its character in a part of its own", () => {
    const line = kindLine({ kind: "companion", of: "Thorn" }, MEDIUM);
    assert.equal(kindLineText(line), "Companion of Thorn · Medium (5 ft)");
    assert.equal(line.kind, "Companion of Thorn", "exactly the words the tracker's row uses");
    assert.equal(line.companionOf, "Thorn");
    assert.equal(kindLine({ kind: "monster" }, MEDIUM).companionOf, undefined, "nothing else names a character");
  });

  test("a monster or NPC with its CR where the viewer's copy holds it, else without", () => {
    const small = sizeText("small", { w: 1, h: 1 }, 5);
    assert.equal(kindLineText(kindLine({ kind: "monster", cr: "1/4" }, small)), "Monster, CR 1/4 · Small (5 ft)");
    assert.equal(kindLineText(kindLine({ kind: "npc", cr: "2" }, MEDIUM)), "NPC, CR 2 · Medium (5 ft)");
    assert.equal(kindLineText(kindLine({ kind: "monster" }, small)), "Monster · Small (5 ft)");
    assert.equal(kindLineText(kindLine({ kind: "npc", cr: "" }, MEDIUM)), "NPC · Medium (5 ft)", "an empty CR is none");
  });

  test("an object", () => {
    assert.equal(kindLineText(kindLine({ kind: "object" }, MEDIUM)), "Object · Medium (5 ft)");
  });
});

describe("a token's kind, from the viewer's copy", () => {
  test("a companion is one first, whatever its kind, while the copy holds its character", () => {
    assert.deepEqual(tokenKind({ token: { kind: "npc", companion: { of: "c1" } }, companionOf: "Thorn", cr: "1/4" }), { kind: "companion", of: "Thorn" });
    assert.deepEqual(tokenKind({ token: { kind: "object", companion: { of: "c1" } }, companionOf: "Thorn" }), { kind: "companion", of: "Thorn" });
    assert.deepEqual(tokenKind({ token: { kind: "npc", companion: { of: "c1" } }, cr: "1/4" }), { kind: "npc", cr: "1/4" }, "without its character, its own kind");
  });

  test("a player character's token reads its character, else says only Character", () => {
    assert.deepEqual(tokenKind({ token: { kind: "pc" }, character: thorn(5) }), { kind: "character", level: 5 });
    assert.deepEqual(tokenKind({ token: { kind: "pc" } }), { kind: "character" });
  });

  test("a monster, an NPC and an object", () => {
    assert.deepEqual(tokenKind({ token: { kind: "monster" }, cr: "10" }), { kind: "monster", cr: "10" });
    assert.deepEqual(tokenKind({ token: { kind: "npc" } }), { kind: "npc" });
    assert.deepEqual(tokenKind({ token: { kind: "object" }, cr: "1" }), { kind: "object" });
  });
});

test("a character's known forms are counted beside Take a shape", () => {
  assert.equal(knownFormsWords(0), null);
  assert.equal(knownFormsWords(1), "Knows 1 form.");
  assert.equal(knownFormsWords(4), "Knows 4 forms.");
});

describe("the folded Stat block names its source (3.3)", () => {
  test("a character with a block: its level and Proficiency Bonus, or that its level is not set", () => {
    assert.equal(pcBlockSummary(thorn(5, undefined, true)), "Level 5, PB +3");
    assert.equal(pcBlockSummary(thorn(1, undefined, true)), "Level 1, PB +2");
    assert.equal(pcBlockSummary(thorn(17, undefined, true)), "Level 17, PB +6");
    assert.equal(pcBlockSummary(thorn(undefined, undefined, true)), "Level not set");
  });

  test("a character with no block, as today", () => {
    assert.equal(pcBlockSummary(thorn(5)), "None yet");
    assert.equal(pcBlockSummary({ ...thorn(5), knownForms: ["wolf", "brown-bear", "cat", "ape"] } as never), "None yet", "known forms are never counted (D-261024-26)");
  });

  test("known forms do not follow the block's words", () => {
    const forms = ["wolf", "brown-bear", "cat", "ape"];
    assert.equal(pcBlockSummary({ ...thorn(5, undefined, true), knownForms: forms } as never), "Level 5, PB +3");
    assert.equal(pcBlockSummary({ ...thorn(undefined, undefined, true), knownForms: forms } as never), "Level not set");
  });

  test("a character in a shape names it, with or without a block", () => {
    assert.equal(pcBlockSummary(thorn(5, { srdId: "brown-bear", wild: true }, true)), "Wild Shape: Brown Bear");
    assert.equal(pcBlockSummary({ ...thorn(5, { srdId: "brown-bear", wild: true }), knownForms: ["wolf", "cat", "ape"] } as never), "Wild Shape: Brown Bear");
    assert.equal(pcBlockSummary(thorn(5, { srdId: "brown-bear", wild: false }, true)), "Shape: Brown Bear");
  });

  test("a companion's or a monster's linked block: its CR and its attacks, or its name with neither", async () => {
    const owlbear = statBlockFromSrd((await loadMonsters()).find((m) => m.srdId === "owlbear")!);
    assert.equal(linkedBlockSummary({ kind: "room", monster: { ...owlbear, id: "m1" } as CustomMonster }, null), "CR 3, 1 attack");
    assert.equal(linkedBlockSummary({ kind: "block", block: { ...owlbear, id: "b1", actions: [] } as unknown as CompanionBlock }, null), "CR 3");
    assert.equal(linkedBlockSummary({ kind: "block", block: { ...owlbear, id: "b2", name: "Pip", cr: "", actions: [] } as unknown as CompanionBlock }, null), "Pip");
  });

  test("an SRD block reads its own numbers once the page has the SRD, and the token's CR, or its name, while it loads or after it failed", async () => {
    const srd = await loadMonsters();
    assert.equal(linkedBlockSummary({ kind: "srd", srdId: "wolf" }, srd, "5"), "CR 1/4, 1 attack");
    assert.equal(linkedBlockSummary({ kind: "srd", srdId: "goblin-boss" }, srd), "CR 1, 2 attacks");
    assert.equal(linkedBlockSummary({ kind: "srd", srdId: "wolf" }, null, "1/4"), "CR 1/4");
    assert.equal(linkedBlockSummary({ kind: "srd", srdId: "giant-wolf-spider" }, null), "Giant Wolf Spider");
    assert.equal(linkedBlockSummary({ kind: "srd", srdId: "no-such-beast" }, srd), "No Such Beast", "an id the SRD lacks");
  });

  test("a link with no block to fold has no summary", () => {
    assert.equal(linkedBlockSummary({ kind: "none" }, null), undefined);
    assert.equal(linkedBlockSummary({ kind: "deleted", monsterId: "m1" }, null), undefined);
  });
});
