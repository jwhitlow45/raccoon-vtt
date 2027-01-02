import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { inlineText, parseMarkdown } from "#core/client/markdown.ts";
import type { SrdMonster } from "#shared/srd/monsters.ts";
import { RULES_TEXT } from "#shared/srd/rules-text.ts";

/*
 * The parser is core's (core/client/markdown.ts), and its own tests are
 * beside it. These run it on the SRD's text, which core does not hold.
 */

const MONSTERS = JSON.parse(readFileSync(new URL("../../shared/srd/monsters.json", import.meta.url), "utf8")) as SrdMonster[];

describe("the SRD's text as Markdown", () => {
  test("a whole stat block", () => {
    const goblin = MONSTERS.find((m) => m.srdId === "goblin-warrior")!;
    const blocks = parseMarkdown(goblin.statBlock);
    assert.equal(blocks[0]?.kind, "heading");
    assert.equal(blocks[0]?.kind === "heading" && inlineText(blocks[0].content), "Goblin Warrior");
    const table = blocks.find((b) => b.kind === "table");
    assert.ok(table && table.kind === "table");
    assert.deepEqual(table.header.map(inlineText), ["", "Score", "Mod", "Save"]);
    assert.equal(table.rows.length, 6);
    assert.deepEqual(table.rows[1]!.map(inlineText), ["Dex", "15", "+2", "+2"]);
    const sections = blocks.filter((b) => b.kind === "heading" && b.level === 3).map((b) => b.kind === "heading" && inlineText(b.content));
    assert.deepEqual(sections, ["Actions", "Bonus Actions"]);
  });

  test("lists in a spellcasting block", () => {
    const dragon = MONSTERS.find((m) => m.srdId === "adult-red-dragon")!;
    const list = parseMarkdown(dragon.statBlock).find((b) => b.kind === "list");
    assert.ok(list && list.kind === "list");
    assert.equal(list.items.length, 2);
    assert.match(inlineText(list.items[0]!), /^At Will: Command/);
  });

  test("every SRD text parses without losing a word", () => {
    const texts = [...MONSTERS.map((m) => m.statBlock), ...Object.values(RULES_TEXT.conditions).map((r) => r.text)];
    for (const text of texts) {
      const rendered = parseMarkdown(text)
        .flatMap((b) =>
          b.kind === "table"
            ? [...b.header, ...b.rows.flat()].map(inlineText)
            : b.kind === "list"
              ? b.items.map(inlineText)
              : b.kind === "quote" || b.kind === "image"
                ? []
                : [inlineText(b.content)],
        )
        .join(" ");
      const words = (s: string) => s.replace(/[*|#\-\\]/g, " ").split(/\s+/).filter(Boolean);
      assert.deepEqual(words(rendered), words(text));
    }
  });
});
