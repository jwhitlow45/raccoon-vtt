import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { actor, character, member, room, template, token } from "#shared/testutil.ts";

/*
 * A custom area with no spell preset names its caster only as the HP lines'
 * source (docs/design/design-v1-damage-source.md 3.5, D-261222-269): as
 * `caster` it would roll a player's creature's damage in the open, and a
 * DM-hidden area's label with it.
 */

const { areaSaveInput } = await import("./AreaSaveStart.tsx");
const { newPage } = await import("../dice/groupSave/chain.ts");
const { damageTo } = await import("../dice/groupSave/plan.ts");

const view = room({
  members: { dm1: member("dm1", "dm"), p1: member("p1") },
  characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }) },
  tokens: { breeTok: token("breeTok", { kind: "pc", name: "Bree", ownerIds: ["p1"], actor: { ref: "bree" } }), g1: token("g1", { actor: { inline: actor() } }) },
});

describe("an area's group save, with no spell preset", () => {
  test("the fallback fill carries the caster as origin and never as caster", () => {
    const ritual = template("a1", { label: "Secret ritual", casterId: "breeTok", visibility: "dm" });
    const input = areaSaveInput(null, ritual);
    assert.deepEqual(input.fill, { name: "Secret ritual", from: "From Secret ritual: no spell preset, so set the save and the damage.", origin: "breeTok" });
    assert.deepEqual(input.source, { kind: "area", templateId: "a1" });
    assert.equal(areaSaveInput(null, template("a2")).fill?.origin, undefined, "no caster, no origin");
  });

  test("a DM-hidden \"Secret ritual\" cast by a player's creature keeps its damage line the DM's", () => {
    const input = areaSaveInput(null, template("a1", { label: "Secret ritual", casterId: "breeTok", visibility: "dm" }));
    const page = newPage({ id: "p", sceneId: "s1", source: input.source, test: input.test, dc: input.dc, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: {}, fill: input.fill ?? null });
    assert.equal(damageTo(page, view), "dm");
  });

  test("a spell preset's fill passes through as it is", () => {
    const filled = { test: { kind: "save" as const, ability: "dex" as const }, dc: 15, spell: true, fill: { name: "Fireball", from: "From Fireball", caster: "breeTok" }, outcome: {} };
    assert.deepEqual(areaSaveInput(filled, template("a1", { spell: "Fireball", casterId: "breeTok" })), { source: { kind: "area", templateId: "a1" }, ...filled, panel: "areas" });
  });
});
