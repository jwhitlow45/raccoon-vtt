import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { SavedEncounterMonster } from "#shared/model.ts";
import { monsterView } from "#shared/statBlock.ts";
import { customMonster } from "#shared/testutil.ts";

/*
 * A saved encounter's line offers In its lair where its block has a lair
 * (tokens/factory.ts lairHelp), lair actions alone included, as the
 * Monsters place card does, since the token keeps the tick and a fight
 * started later reads it (LAIR-TICK-CARRY, D-261026-19). A line already in
 * its lair keeps the box, so it can be taken out.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { MonsterLine } = await import("./EncountersPanel.tsx");

const keeper = monsterView(customMonster("keeper", { name: "Crypt Keeper", legendaryActions: [{ name: "", text: "Lair Actions" }, { name: "Grasping Dead", text: "Hands burst from the floor." }] }));
const warden = monsterView(customMonster("warden", { name: "Bog Warden", traits: [{ name: "Lair Actions", text: "On initiative count 20, the bog rises." }] }));
const tyrant = monsterView(customMonster("tyrant", { name: "Marsh Tyrant", xpInLair: 10_000, legendaryActions: [{ name: "Legendary Action Uses: 3 (4 in Lair)", text: "It acts between turns." }] }));
const lurker = monsterView(customMonster("lurker", { name: "Cave Lurker", traits: [{ name: "Homebody", text: "It never leaves its lair, and it takes no lair actions." }] }));

function line(view: ReturnType<typeof monsterView>, inLair = false): string {
  const saved: SavedEncounterMonster = { monsterId: "m1", count: 1, ...(inLair ? { inLair } : {}) };
  return renderToStaticMarkup(createElement(MonsterLine, { id: "row", line: saved, view, loading: false, room: true, maxCount: 20, onCount: () => {}, onLair: () => {}, onRemove: () => {} }));
}

describe("an encounter's line offers In its lair where its block has a lair, as the place card does (FU33-O1, LAIR-TICK-CARRY)", () => {
  test("lair46: lair actions alone, as a heading's text or a named entry, offer it, saying it joins a fight with In lair on", () => {
    for (const view of [keeper, warden]) {
      for (const ticked of [false, true]) {
        const html = line(view, ticked);
        assert.ok(html.includes("In its lair"), `${view.name}: In its lair`);
        assert.ok(html.includes("Joins a fight with In lair on, a reminder that its lair acts."), `${view.name}: the help`);
        assert.ok(!html.includes("running fight") && !html.includes("changes nothing"), `${view.name}: no older words`);
      }
    }
  });

  test("lair counts or XP offer it with the lair's numbers in its help", () => {
    const html = line(tyrant);
    assert.ok(html.includes("In its lair"));
    assert.ok(html.includes("Uses the lair&#x27;s legendary uses and XP."));
  });

  test("the XP says it is each creature's, whatever their number", () => {
    assert.match(line(tyrant), /CR [^<]* XP each · /);
    assert.match(line(tyrant, true), / · 10,000 XP each · /);
  });

  test("a block with no lair offers none, and a line ticked before it lost its lair keeps the box that takes it out", () => {
    assert.ok(!line(lurker).includes("In its lair"));
    assert.ok(line(lurker, true).includes("Its stat block changes nothing in its lair."));
  });
});
