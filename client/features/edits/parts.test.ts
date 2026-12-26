import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EDIT_PARTS } from "#shared/editParts.ts";
import type { StatBlock } from "#shared/model.ts";
import type { JournalBlockInput } from "#shared/protocol.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { blockParts, joinPart, markedPart, partWords, type SavedPart } from "./parts.ts";

const wolf = (over: Partial<StatBlock> = {}): StatBlock => ({
  ...emptyStatBlock(),
  name: "Dire Wolf",
  ac: 14,
  defaultImage: { icon: "lorc/wolf-head", color: "#336699" },
  actions: [
    { name: "Bite", text: "Melee Attack Roll: +5.\n\nHit: 8 Piercing damage." },
    { name: "Howl", text: "Every wolf in earshot answers." },
  ],
  ...over,
});
const said = (id: string, text: string, secret = false): JournalBlockInput => ({ id, text, ...(secret ? { secret: true } : {}) });

describe("a stat block's lines, saved together", () => {
  test("are the ones the draft changed, each with what it was made from", () => {
    const { defaultImage: _none, ...plain } = wolf();
    assert.deepEqual(blockParts(wolf(), wolf()), {});
    assert.deepEqual(blockParts(wolf(), { ...plain, ac: 15 }), { ac: { base: 14, mine: 15 }, defaultImage: { base: wolf().defaultImage, mine: null } });
    assert.deepEqual(blockParts(wolf(), wolf({ sizeAlt: "small" })), { sizeAlt: { base: null, mine: "small" } });
  });

  test("join by entry, and within an entry by paragraph", () => {
    const { actions } = wolf();
    const bite = (text: string) => [{ name: "Bite", text }, actions[1]];
    assert.deepEqual(joinPart("actions", actions, bite(actions[0]!.text.replace("+5", "+6")), [actions[0], { name: "Howl", text: "Silence." }]), {
      value: [{ name: "Bite", text: "Melee Attack Roll: +6.\n\nHit: 8 Piercing damage." }, { name: "Howl", text: "Silence." }],
    });
    assert.deepEqual(joinPart("actions", actions, bite(actions[0]!.text.replace("+5", "+6")), bite(actions[0]!.text.replace("8", "9"))), { value: bite("Melee Attack Roll: +6.\n\nHit: 9 Piercing damage.") });
    assert.equal(joinPart("actions", actions, bite(actions[0]!.text.replace("+5", "+6")), bite(actions[0]!.text.replace("+5", "+7"))), null);
    assert.equal(joinPart("actions", actions, bite("Changed."), [{ name: "Big Bite", text: "" }, actions[1]]), null, "one side renamed what the other changed");
  });

  test("two entries of one name are never joined by guess", () => {
    const [fire, ice] = [{ name: "Bite", text: "Fire: 1d6." }, { name: "Bite", text: "Ice: 1d6." }];
    const mine = [{ name: "Bite", text: "Fire: 2d6." }, ice];
    assert.equal(joinPart("actions", [fire, ice], [ice], mine), null, "one DM removed the fire, the other changed it");
    assert.deepEqual([joinPart("actions", [fire, ice], [ice], mine, "mine"), joinPart("actions", [fire, ice], [ice], mine, "theirs"), joinPart("actions", [fire, ice], [ice], mine, "both")], [{ value: mine, whole: true }, { value: [ice], whole: true }, null]);
    assert.equal(joinPart("actions", [fire], [fire, ice], [{ ...fire, text: "Fire: 3d6." }]), null, "the second came meanwhile");
  });

  test("an empty value is a choice like any other", () => {
    assert.deepEqual([joinPart("folder", "Crypt", "Vault", null, "mine"), joinPart("folder", "Crypt", null, "Vault", "theirs")], [{ value: null }, { value: null }]);
    assert.deepEqual(joinPart("gear", "Rope", "Rope, torch", null, "mine"), { value: null });
    assert.deepEqual(joinPart("traits", [{ name: "Keen Smell", text: "Yes." }], [{ name: "Keen Smell", text: "No." }], null, "mine"), { value: null });
    assert.deepEqual(joinPart("party", [{ level: 3, count: 4 }], [{ level: 4, count: 4 }], null, "mine"), { value: null });
    assert.equal(joinPart("folder", "Crypt", "Vault", null), null);
  });

  test("of one value have to be chosen from, but for the picture, whose newest one wins", () => {
    assert.equal(joinPart("ac", 14, 15, 16), null);
    assert.equal(joinPart("ac", 14, 15, 16, "both"), null);
    assert.deepEqual(joinPart("ac", 14, 15, 16, "mine"), { value: 16 });
    assert.deepEqual(joinPart("ac", 14, 15, 16, "theirs"), { value: 15 });
    assert.deepEqual(joinPart("defaultImage", null, { icon: "lorc/wolf-head", color: "#336699" }, { icon: "lorc/wolf-howl", color: "#336699" }), { value: { icon: "lorc/wolf-howl", color: "#336699" } });
    const { abilities } = wolf();
    const [strong, wise] = [{ ...abilities, str: { score: 18, save: 4 } }, { ...abilities, wis: { score: 16, save: 3 } }];
    assert.deepEqual(joinPart("abilities", abilities, strong, wise), { value: { ...strong, wis: wise.wis } });
  });
});

describe("a journal page's blocks", () => {
  const page = [said("a", "The cellar is dark."), said("b", "The duke sleeps here.")];
  const join = (theirs: JournalBlockInput[], mine: JournalBlockInput[], prefer?: "both") => joinPart("blocks", page, theirs, mine, prefer)?.value;

  test("join by block", () => {
    assert.deepEqual(join([page[0]!, said("b", "The duke hides here."), said("c", "New.")], [said("a", "The cellar is cold."), page[1]!]), [said("a", "The cellar is cold."), said("b", "The duke hides here."), said("c", "New.")]);
    const two = [said("a", "The cellar is wet."), page[1]!];
    assert.equal(join(two, [said("a", "The cellar is cold."), page[1]!]), undefined);
    assert.deepEqual(join(two, [said("a", "The cellar is cold."), page[1]!], "both"), [said("a", "The cellar is wet.\nThe cellar is cold."), page[1]]);
  });

  test("a block either has made secret stays secret whatever the other wrote in it", () => {
    const more = [said("a", "The cellar is dark.\nIt smells."), page[1]!];
    const hidden = [said("a", "The cellar is dark.", true), page[1]!];
    assert.deepEqual(join(more, hidden), [said("a", "The cellar is dark.\nIt smells.", true), page[1]]);
    assert.deepEqual(join(hidden, more), [said("a", "The cellar is dark.\nIt smells.", true), page[1]]);
    const secret = [said("a", "The cellar is dark.", true)];
    const [opened, written] = [[said("a", "The cellar is dark.")], [said("a", "The cellar is dark.\nThe key is here.", true)]];
    for (const [theirs, mine] of [[opened, written], [written, opened]] as const) assert.equal(joinPart("blocks", secret, theirs, mine), null, "opened by one as the other wrote in it");
    assert.deepEqual(joinPart("blocks", secret, opened, written, "theirs")?.value, written, "no choice opens it for whoever wrote it as secret");
    assert.deepEqual(joinPart("blocks", secret, written, opened, "mine")?.value, [said("a", "The cellar is dark.\nThe key is here.")], "and whoever opened it has seen the text by then");
  });
});

test("the versions mark what was written, a page block by block, and stand without marks where they are too long to compare", () => {
  const long = Array.from({ length: 15_204 }, (_, i) => String(i % 10)).join("\n");
  assert.deepEqual(markedPart("blocks", [said("a", "One."), said("b", "Two.", true)], [said("b", "Two.\nMore.", true), said("a", "One."), said("c", "Two.")]), {
    marked: true,
    lines: [
      { line: "Secret: Two.", changed: false },
      { line: "More.", changed: true },
      { line: "One.", changed: false },
      { line: "Two.", changed: true },
    ],
  });
  const page = markedPart("blocks", [said("a", long), said("b", "Two.")], [said("a", `x${long}y`), said("b", "Two!")]);
  assert.deepEqual([page.marked, page.lines.length, page.lines.some((l) => l.changed)], [false, 15_205, false]);
});

test("every part has words, and none of them is a value's raw form", () => {
  const block = wolf({ sizeAlt: "small", hp: { average: 22, formula: "3d10 + 6" } });
  const words = (part: SavedPart, value: unknown) => partWords(part, value);
  for (const part of EDIT_PARTS["monster.update"]) assert.doesNotMatch(words(part, block[part as keyof StatBlock] ?? null), /\[object|undefined|null|NaN/, part);
  assert.equal(words("abilities", block.abilities).split("\n")[0], "STR 10, save +0");
  assert.equal(words("hp", block.hp), "22 (3d10 + 6)");
  assert.equal(words("sizeAlt", "small"), "Small");
  assert.equal(words("blocks", [said("a", "Open."), said("b", "Hidden.", true)]), "Open.\nSecret: Hidden.");
  assert.equal(words("xp", null), "");
});
