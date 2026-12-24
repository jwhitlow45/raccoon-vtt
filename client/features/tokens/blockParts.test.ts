import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { blockParts, namesWords } from "./blockParts.ts";

type Srd = { name: string; statBlock: string };
const MONSTERS = JSON.parse(readFileSync(new URL("../../../shared/srd/monsters.json", import.meta.url), "utf8")) as Srd[];
const words = (text: string) => text.split(/\s+/).filter((w) => w !== "" && w !== "###").sort();

describe("a monster's block in parts", () => {
  test("every SRD block with actions splits, and each word of it stands in just one part or in the ability boxes", () => {
    assert.ok(MONSTERS.length > 300);
    for (const m of MONSTERS) {
      const parts = blockParts(m.statBlock);
      // The Shrieker Fungus has a reaction alone.
      assert.equal(parts !== null, m.statBlock.includes("\n### Actions\n"), m.name);
      if (!parts) continue;
      const { title, actions, abilities, traits } = parts;
      const table = m.statBlock.split("\n").filter((line) => line.startsWith("|"));
      const text = m.statBlock.split("\n").filter((line) => !line.startsWith("|") && line !== "### Actions" && line !== "### Traits");
      assert.equal(table.length, 8, m.name);
      assert.equal(abilities.boxes.length, 6, m.name);
      assert.deepEqual(words([title, abilities.before, abilities.after, traits ?? "", actions].join("\n")), words(text.join("\n")), m.name);
      assert.match(abilities.value, /^AC \d+, CR [\d/]+$/, m.name);
      assert.ok(parts.actionNames.length > 0, m.name);
      assert.equal(traits !== null, m.statBlock.includes("\n### Traits\n"), m.name);
    }
  });

  test("the dragon: its attacks by name, its uses in brackets left out, and everything after Actions with them", () => {
    const parts = blockParts(MONSTERS.find((m) => m.name === "Adult Red Dragon")!.statBlock)!;
    assert.deepEqual(parts.actionNames.slice(0, 4), ["Multiattack", "Rend", "Fire Breath", "Spellcasting"]);
    assert.match(parts.actions, /### Legendary Actions/);
    assert.match(parts.title, /^## Adult Red Dragon\n\n\*Huge Dragon/);
    assert.equal(parts.abilities.value, "AC 19, CR 17");
    assert.deepEqual(parts.traitNames, ["Legendary Resistance"]);
    assert.match(parts.abilities.after, /^\*\*Skills\*\* Perception \+13[\s\S]*\*\*CR\*\* 17/);
  });

  test("a block with no actions, or with its parts in another order, is left whole", () => {
    const dragon = MONSTERS.find((m) => m.name === "Adult Red Dragon")!.statBlock;
    assert.equal(blockParts(dragon.replace("### Actions", "### Doings")), null);
    assert.equal(blockParts(dragon.replace("### Traits", "### Reactions")), null, "a part before Actions that is not Traits would be lost");
    assert.equal(blockParts(dragon.replace("### Actions", "### Reactions\n\n### Actions")), null, "a part between Traits and Actions would read as a trait");
    assert.equal(blockParts("A creature with no table."), null);
  });

  test("a folded part names two and counts the rest", () => {
    assert.equal(namesWords(["Bite"]), "Bite");
    assert.equal(namesWords(["Bite", "Claw"]), "Bite, Claw");
    assert.equal(namesWords(["Bite", "Claw", "Tail"]), "Bite, Claw, 1 more");
    assert.equal(namesWords(["Bite", "Claw", "Tail", "Roar"]), "Bite, Claw, 2 more");
  });
});
