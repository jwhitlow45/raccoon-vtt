import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { actor, castAsk, character, customMonster, DM, effect, int, member, pick, rng, room, scene, token } from "#shared/testutil.ts";
import type { DiceView } from "../creature.ts";
import { applyOp } from "#shared/reducer.ts";
import { clientOpSchema, OUTCOME_TOO_BIG } from "#shared/protocol.ts";
import { apply, mark, markGone, newPage, rowPresent, setAmount, setDc, stateOf, typeTotal, type Page } from "./chain.ts";
import { worstCase } from "./outcome.ts";
import { amountsOf, applyWaits, asPressed, buildPlan, damageTo, OFF_FLOOR_WORDS, openSaveState, pageBound, rowOutcome, rowWords } from "./plan.ts";
import { groupRows, type HeldRow, type RowBase } from "./rows.ts";
import { ATTIC, GROUND, UPPER, thornToken, tower, withOpening } from "#shared/floorLinksTestutil.ts";
import type { RoomState } from "#shared/model.ts";
import { template } from "#shared/testutil.ts";
import { captureChoices, draftOf, restoreChoices } from "./reopen.ts";
import { saveDraftSchema } from "./reopenContract.ts";
import { pageSource } from "./start.ts";
import type { Source } from "./chain.ts";

/** What Apply freezes from the page (docs/design/design-v1-roll-options.md 5.4, 5.5). */

const DICE: DiceView = {
  you: { memberId: "dm1", role: "dm" },
  view: room({ tokens: { g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } }) } }),
  srd: { monsters: [], rolls: {} },
};
const ROWS = groupRows(DICE, ["g1"], { kind: "save", ability: "con" }, false, new Map());

/** Sunburst's page: Blinded on a fail, a Constitution save at each turn's end ending it, at the page's DC. */
function sunburst(dc: number | null, own: number | null = null): Page {
  const page = newPage({
    id: "p",
    sceneId: "s1",
    source: { kind: "selection", tokenIds: ["g1"] },
    test: { kind: "save", ability: "con" },
    dc,
    secret: true,
    spell: true,
    switches: { dcShown: true, resultShown: true },
    outcome: { damage: "", conditions: ["blinded"], saveEnds: { ability: "con", dc: own } },
  });
  return mark({ ...page, phase: "rolled", rows: ROWS }, ROWS[0]!.holder, "fail");
}

describe("the save that ends the conditions", () => {
  test("takes the page's DC as it is when Apply builds the plan, typed after the fill included (W7B-P-4)", () => {
    let page = sunburst(13);
    assert.deepEqual(rowOutcome(page, ROWS[0]!, DICE, []).conditions[0]?.save, { ability: "con", dc: 13, spell: true });
    page = setDc(page, 17);
    const plan = buildPlan(page, DICE, [], { plan: "plan", newId: () => "e1" })!;
    assert.deepEqual(plan.targets[0]?.effects?.[0]?.save, { ability: "con", dc: 17, spell: true });
  });

  test("a DC of its own wins, and with neither Apply waits for one rather than guessing", () => {
    assert.equal(rowOutcome(sunburst(13, 12), ROWS[0]!, DICE, []).conditions[0]?.save?.dc, 12);
    assert.equal(applyWaits(sunburst(null), DICE, []), "Give the save that ends it a DC");
    assert.equal(applyWaits(sunburst(null, 15), DICE, []), null);
  });
});

describe("creatures gone from the group save", () => {
  test("with the DM on another scene, whose tokens the view does not hold, no row reads gone, and back on its scene a deleted creature does (LP7-PC-14)", () => {
    const page = sunburst(13);
    const row = ROWS[0]!;
    const away = markGone(page, false, () => false);
    assert.equal(stateOf(away, row).gone ?? false, false);
    assert.equal(buildPlan(away, DICE, [], { plan: "p", newId: () => "e" })!.targets.length, 1);
    assert.equal(stateOf(markGone(page, true, () => true), row).gone ?? false, false);
    assert.equal(stateOf(markGone(page, true, () => false), row).gone, true);
  });
});

describe("the DM's own amount and the outcome's size", () => {
  test("an amount the DM types wins over the worked-out one, which the row keeps to go back to (ASTRA-13)", () => {
    const page = { ...sunburst(13), outcome: { ...sunburst(13).outcome, damage: "12" } };
    const holder = ROWS[0]!.holder;
    assert.deepEqual([rowOutcome(page, ROWS[0]!, DICE, [{ amount: 12 }]).amount, rowOutcome(page, ROWS[0]!, DICE, [{ amount: 12 }]).computed], [12, 12]);
    const typed = setAmount(page, holder, 5);
    assert.deepEqual([rowOutcome(typed, ROWS[0]!, DICE, [{ amount: 12 }]).amount, rowOutcome(typed, ROWS[0]!, DICE, [{ amount: 12 }]).computed], [5, 12]);
    assert.equal(buildPlan(typed, DICE, [{ amount: 12 }], { plan: "p", newId: () => "e" })!.targets[0]!.amount, 5);
    assert.equal(rowOutcome(setAmount(typed, holder, null), ROWS[0]!, DICE, [{ amount: 12 }]).amount, 12);
  });

  test("a No save page, in setup until its Apply, takes the DM's own amount for one creature, the others the worked-out one (ASTRA-13, round 2)", () => {
    const tokens = { g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } }), g2: token("g2", { kind: "monster", name: "Hobgoblin", actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } }) };
    const dice: DiceView = { ...DICE, view: room({ tokens }) };
    const rows = groupRows(dice, ["g1", "g2"], { kind: "none" }, false, new Map());
    const setup: Page = { ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: ["g1", "g2"] }, test: { kind: "none" }, dc: null, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "10" } }), rows };
    assert.equal(setup.phase, "setup");
    const typed = setAmount(setup, rows[0]!.holder, 4);
    const plan = buildPlan(typed, dice, [{ amount: 10 }], { plan: "p", newId: () => "e" })!;
    assert.equal(plan.targets[0]!.amount, 4);
    assert.deepEqual(plan.targets[1]!.damage?.parts, [{ amount: 10 }]);
  });

  test("the bound counts each condition's end and save, so 100 creatures with three conditions that last and end on a save are refused before any roll (ASTRA-14)", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => `0192f0a8-6c1e-7a4b-9c3d-${String(i).padStart(12, "0")}`);
    const tokens = Object.fromEntries(hundred.map((id) => [id, token(id, { kind: "monster", name: "Cultist", actor: { inline: actor() } })]));
    const dice: DiceView = { ...DICE, view: room({ tokens }) };
    const rows = groupRows(dice, hundred, { kind: "save", ability: "wis" }, false, new Map());
    const page: Page = {
      ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: hundred }, test: { kind: "save", ability: "wis" }, dc: 15, secret: true, spell: true, switches: { dcShown: true, resultShown: true } }),
      fill: { name: "Hypnotic Pattern", from: "" },
      outcome: { damage: "", onPass: "none", conditions: ["charmed", "incapacitated", "prone"], lasts: { mode: "turnEnd", rounds: 10, anchor: "own" }, saveEnds: { ability: "wis", dc: null } },
    };
    assert.equal(worstCase(rows.map((r) => r.target), page.outcome.conditions.map((key) => ({ key: key as "charmed" })), "Hypnotic Pattern"), null, "the keys alone fit, which is what let it through");
    assert.equal(pageBound(page, rows), OUTCOME_TOO_BIG);
    assert.equal(pageBound({ ...page, outcome: { ...page.outcome, conditions: ["charmed", "incapacitated"] } }, rows), null, "two fit, as Hypnotic Pattern needs");
  });
});

/** The types each creature's damage carries, and a secret page's quiet (docs/design/design-v1-combat-controls.md 3.4 and 8). */
describe("the plan's damage types and its quiet", () => {
  const hp = { cur: 30, max: 30, temp: 0 };
  const tokens = {
    g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor({ hp }) } }),
    imp: token("imp", { kind: "monster", name: "Lurker", actor: { inline: actor({ hp, monsterId: "lurker" }) } }),
    tough: token("tough", { kind: "monster", name: "Ogre", actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 20 } }) } }),
    stone: token("stone", { kind: "monster", name: "Statue", actor: { inline: actor({ hp, effects: [effect("e1", { key: "petrified" })] }) } }),
  };
  const dice: DiceView = { ...DICE, view: room({ tokens, monsters: { lurker: customMonster("lurker", { immunities: "Fire" }) } }) };
  const ids = Object.keys(tokens);
  const rows = groupRows(dice, ids, { kind: "save", ability: "dex" }, false, new Map());
  function page(damage: string, result: "fail" | "pass", secret = true): Page {
    const base: Page = {
      ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: ids }, test: { kind: "save", ability: "dex" }, dc: 15, secret, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage, onPass: "half" } }),
      phase: "rolled",
      rows,
    };
    return rows.reduce((p, r) => mark(p, r.holder, result), base);
  }
  const typesOf = (p: Page, amounts: { amount: number; type?: "fire" | "radiant" }[]) => {
    const plan = buildPlan(p, dice, amounts, { plan: "plan", newId: () => "e" })!;
    const result = applyOp(dice.view, plan, dice.you, { seq: 1, at: "2026-10-29T00:00:00Z" });
    assert.ok(result.ok);
    return Object.fromEntries(plan.targets.flatMap((t) => {
      const id = "tokenId" in t.target ? t.target.tokenId : "";
      const actor = result.state.tokens[id]?.actor;
      const types = actor && "inline" in actor ? actor.inline.hurt : undefined;
      return types?.length ? [[id, types]] : [];
    }));
  };

  test("mixed damage sends each type taken, immunity drops one, and temporary HP still counts, since the types go with the hit", () => {
    const flame = [
      { amount: 10, type: "fire" as const },
      { amount: 6, type: "radiant" as const },
    ];
    assert.deepEqual(typesOf(page("10 fire + 6 radiant", "fail"), flame), { g1: ["fire", "radiant"], imp: ["radiant"], tough: ["fire", "radiant"], stone: ["fire", "radiant"] });
    assert.deepEqual(rowOutcome(page("10 fire + 6 radiant", "fail"), rows[1]!, dice, flame).types, ["radiant"], "the preview agrees with the server");
  });

  test("a part rounded to 0 adds nothing, and a creature that takes nothing sends no types at all", () => {
    const thin = [
      { amount: 1, type: "fire" as const },
      { amount: 3, type: "radiant" as const },
    ];
    // Halved on a pass: fire 1 becomes 0, radiant 3 becomes 1. Petrified halves again: radiant 1 becomes 0.
    assert.deepEqual(typesOf(page("1 fire + 3 radiant", "pass"), thin), { g1: ["radiant"], imp: ["radiant"], tough: ["radiant"] }, "the statue takes 0 and records no types");
    const fire = [{ amount: 8, type: "fire" as const }];
    const only = buildPlan(page("8 fire", "fail"), dice, fire, { plan: "plan", newId: () => "e" })!;
    assert.deepEqual(only.targets.find((t) => "tokenId" in t.target && t.target.tokenId === "imp")?.damage?.parts, fire, "the server decides immunity even when the preview is zero");
    const lurker = rowOutcome(page("8 fire", "fail"), rows[1]!, dice, fire);
    assert.deepEqual([lurker.amount, lurker.types], [0, []]);
    assert.deepEqual(rowOutcome(page("12", "fail"), rows[0]!, dice, [{ amount: 12 }]).types, [], "untyped damage names none");
  });

  test("an amount the DM typed keeps the worked-out types, and a typed 0 sends none", () => {
    const fire = [{ amount: 8, type: "fire" as const }];
    const holder = rows[0]!.holder;
    assert.deepEqual(rowOutcome(setAmount(page("8 fire", "fail"), holder, 5), rows[0]!, dice, fire).types, ["fire"]);
    assert.deepEqual(rowOutcome(setAmount(page("8 fire", "fail"), holder, 0), rows[0]!, dice, fire).types, []);
    assert.equal(typesOf(setAmount(page("8 fire", "fail"), holder, 0), fire).g1, undefined, "no amount, so no target for it either");
  });

  test("secret saves make the outcome quiet, so a Legendary Resistance's line reaches only the DM and owners, and open saves do not", () => {
    const fire = [{ amount: 8, type: "fire" as const }];
    assert.equal(buildPlan(page("8 fire", "fail", true), dice, fire, { plan: "plan", newId: () => "e" })!.quiet, true);
    assert.equal("quiet" in buildPlan(page("8 fire", "fail", false), dice, fire, { plan: "plan", newId: () => "e" })!, false);
  });

  test("the page's bound counts every type its damage field names, on every row", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => `0192f0a8-6c1e-7a4b-9c3d-${String(i).padStart(12, "0")}`);
    const many: DiceView = { ...DICE, view: room({ tokens: Object.fromEntries(hundred.map((id) => [id, token(id, { kind: "monster", name: "Cultist", actor: { inline: actor() } })])) }) };
    const cultists = groupRows(many, hundred, { kind: "save", ability: "wis" }, false, new Map());
    const at = (damage: string): Page => ({
      ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: hundred }, test: { kind: "save", ability: "wis" }, dc: 15, secret: true, spell: true, switches: { dcShown: true, resultShown: true } }),
      fill: { name: "Prismatic Storm", from: "" },
      outcome: { damage, onPass: "none", conditions: ["charmed", "incapacitated"], lasts: { mode: "turnEnd", rounds: 10, anchor: "own" }, saveEnds: { ability: "wis", dc: null } },
    });
    assert.equal(pageBound(at("1d6 fire"), cultists.slice(0, 80)), null);
    const every = "1 acid + 1 bludgeoning + 1 cold + 1 fire + 1 force + 1 lightning + 1 necrotic + 1 piercing + 1 poison + 1 psychic + 1 radiant + 1 slashing + 1 thunder";
    assert.equal(pageBound(at(every), cultists), OUTCOME_TOO_BIG);
  });
});

describe("a row in words", () => {
  const page = (): Page => ({ ...sunburst(13), states: {}, outcome: { ...sunburst(13).outcome, damage: "12", conditions: [] } });
  const holder = ROWS[0]!.holder;
  const words = (p: Page, asking = false) => rowWords(p, ROWS[0]!, rowOutcome(p, ROWS[0]!, DICE, [{ amount: 12 }]), asking);

  test("an asked row says how its answer came and its pass or fail against the DC beside it, never a bare number (W7B-P-11)", () => {
    const asked: Page = { ...page(), states: { [holder]: { way: "ask", asked: { rollId: "r1", dc: 13 }, answer: { tokenId: "g1", tag: "a1", total: 8 } } } };
    assert.deepEqual(words(asked), { how: "Asked: typed 8", verdict: "Fail vs DC 13", notes: [] });
    const rolled: Page = { ...page(), states: { [holder]: { way: "server", rolled: { formula: "1d20+2", faces: [12], total: 14, tokenId: "g1" } } } };
    assert.deepEqual(words(rolled), { how: "Rolled 14 (1d20+2: 12)", verdict: "Pass vs DC 13", notes: [] });
    const waiting: Page = { ...page(), states: { [holder]: { way: "ask", asked: { rollId: "r1", dc: 15 } } } };
    assert.deepEqual(words(waiting, true), { how: "Asked, waiting, asked against DC 15", verdict: null, notes: [] });
    assert.equal(words(waiting).how, "Asked, no answer, asked against DC 15", "its request has closed (LP123A-A-1)");
  });

  test("the DM's own mark shows in the control alone, a computed one as words a DC change judges again (W7B-P-12)", () => {
    const typed = typeTotal({ ...page(), states: { [holder]: { way: "type" } } }, holder, 11);
    assert.equal(words(typed).verdict, "Fail vs DC 13");
    assert.equal(words(setDc(typed, 10)).verdict, "Pass vs DC 10");
    assert.equal(words(mark(typed, holder, "pass")).verdict, null, "the mark is the DM's, so no verdict beside it");
  });

  test("the notes say only what the amount does not: a condition gained, a typed amount", () => {
    const fails: Page = { ...sunburst(13), states: { [holder]: { way: "type", typed: 5 } } };
    assert.deepEqual(words(fails).notes, ["Gains Blinded"]);
    assert.deepEqual(words(setAmount(fails, holder, 3)).notes, ["Typed 3", "Gains Blinded"]);
    const withDamage = { ...fails, outcome: { ...fails.outcome, damage: "12" } };
    assert.deepEqual(words(setAmount(withDamage, holder, 3)).notes, ["Typed 3, worked out 12", "Gains Blinded"]);
  });
});

describe("the damage line's readers", () => {
  test("a player's creature's own spell rolls its damage in the open, and a monster's under the switch (W7B-P-20)", () => {
    const view = room({
      characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }) },
      members: { p1: member("p1") },
      tokens: { breeTok: token("breeTok", { kind: "pc", name: "Bree", ownerIds: ["p1"], actor: { ref: "bree" } }), g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor() } }) },
    });
    const base = { ...sunburst(13), secret: true };
    assert.equal(damageTo({ ...base, fill: { name: "Fireball", from: "", caster: "breeTok" } }, view), "all");
    assert.equal(damageTo({ ...base, fill: { name: "Fire Breath", from: "", caster: "g1" } }, view), "dm");
    assert.equal(damageTo({ ...base, secret: false, fill: null }, view), "all");
  });
});

describe("the outcome names the creature acting (docs/design/design-v1-damage-source.md 3.5)", () => {
  const view = room({ tokens: { g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } }), dragon: token("dragon", { name: "Young Red Dragon" }) } });
  const dice: DiceView = { ...DICE, view };
  function rolled(fill: Page["fill"]): Page {
    const base: Page = {
      ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: ["g1"] }, test: { kind: "save", ability: "dex" }, dc: 15, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "14", onPass: "half" }, fill }),
      phase: "rolled",
      rows: groupRows(dice, ["g1"], { kind: "save", ability: "dex" }, false, new Map()),
    };
    return mark(base, base.rows[0]!.holder, "fail");
  }
  const originOf = (page: Page) => {
    const plan = buildPlan(page, dice, [{ amount: 14 }], { plan: "plan", newId: () => "e" })!;
    return clientOpSchema.parse(plan).t === "actor.outcome" ? plan.origin : null;
  };

  test("a stat block action's or a placed area's caster, a custom area's origin, and none without either", () => {
    assert.deepEqual(originOf(rolled({ name: "Fire Breath", from: "", caster: "dragon" })), { tokenId: "dragon" });
    assert.deepEqual(originOf(rolled({ name: "Secret ritual", from: "", origin: "dragon" })), { tokenId: "dragon" });
    assert.equal(originOf(rolled({ name: "Trap", from: "" })), undefined);
    assert.equal(originOf(rolled(null)), undefined);
  });

  test("kept through Undo, Apply again and a reload's draft", () => {
    const page = rolled({ name: "Secret ritual", from: "", origin: "dragon" });
    assert.equal(captureChoices(page).fill?.origin, "dragon");
    assert.deepEqual(originOf({ ...restoreChoices("p2", captureChoices(page)), phase: "rolled" }), { tokenId: "dragon" });
    assert.equal(saveDraftSchema.parse(draftOf({ page, reopen: null })).page.fill?.origin, "dragon");
  });
});

describe("the Dice panel's row for the open group save", () => {
  test("says all answered while the damage is still owed, never ready while Apply waits for it (LP7-PC-13)", () => {
    const answered = sunburst(13);
    const owed = { ...answered, outcome: { ...answered.outcome, damage: "8d6 fire" } };
    assert.equal(applyWaits(owed, DICE, null), "Type the damage, or roll it");
    assert.equal(openSaveState(owed, 0), "all answered");
    assert.equal(openSaveState({ ...owed, damage: { state: "committed", tag: "d", amounts: [28] } }, 0), "ready to apply");
    assert.equal(openSaveState(answered, 0), "ready to apply", "no damage to owe");
    assert.equal(openSaveState(owed, 2), "2 waiting");
    assert.equal(openSaveState({ ...owed, phase: "setup" }, 0), "set up");
    assert.equal(openSaveState({ ...owed, phase: "applied" }, 0), "applied");
  });
});

describe("a player's ask for saves (docs/design/design-v1-player-save-spell.md 3.3)", () => {
  test("the plan carries the ask it answers, so the outcome closes it in the same op", () => {
    const page: Page = { ...sunburst(13), cast: { ask: castAsk("k1", { area: undefined, targets: ["g1"] }), who: "Thorn" } };
    const plan = buildPlan(page, DICE, [], { plan: "plan-1", newId: () => "e1" })!;
    assert.equal(plan.cast, "k1");
    assert.equal(buildPlan({ ...page, cast: undefined } as Page, DICE, [], { plan: "plan-2", newId: () => "e2" })!.cast, undefined, "a plain group save closes none");
  });

  test("Apply sends the ask the page holds then, never one it let go", () => {
    const page: Page = { ...sunburst(13), cast: { ask: castAsk("k1", { area: undefined, targets: ["g1"] }), who: "Thorn" } };
    const plan = buildPlan(page, DICE, [], { plan: "plan-1", newId: () => "e1" })!;
    const { cast: _held, ...free } = page;
    const sent = apply(free, plan, {}).send.find((c) => c.kind === "outcome");
    assert.ok(sent && sent.kind === "outcome");
    assert.equal(sent.op.cast, undefined, "withdrawn meanwhile: a plain outcome");
    const blocked = apply({ ...page, cast: { ...page.cast!, blocked: "Resolved on another device." } }, plan, {});
    assert.deepEqual([blocked.send, blocked.error], [[], "Resolved on another device."]);
  });
});

test("reapplication excludes deleted, moved, and reassigned creatures and builds fresh effect ids", () => {
  const page = sunburst(13);
  const first = buildPlan(page, DICE, [], { plan: "first", newId: () => "first-effect" })!;
  const second = buildPlan(page, DICE, [], { plan: "second", newId: () => "second-effect" })!;
  assert.equal(first.targets[0]?.effects?.[0]?.id, "first-effect");
  assert.equal(second.targets[0]?.effects?.[0]?.id, "second-effect");
  for (const change of [
    (view: typeof DICE.view) => { delete view.tokens.g1; },
    (view: typeof DICE.view) => { view.tokens.g1!.sceneId = "other"; },
    (view: typeof DICE.view) => { view.tokens.g1!.actor = { ref: "new-character" }; },
  ]) {
    const view = structuredClone(DICE.view); change(view);
    assert.equal(buildPlan(page, { ...DICE, view }, [], { plan: "replacement", newId: () => "new" }), null);
  }
});

describe("a group save across an opening (docs/design/design-v1-floors.md phase 4, 9.2, D-261119-110)", () => {
  const IDS = { plan: "0192f0a8-6c1e-7a4b-9c3d-00000000000a", newId: () => "0192f0a8-6c1e-7a4b-9c3d-00000000000b" };
  const goblin = (id: string, sceneId: string) => token(id, { kind: "monster", name: "Goblin", sceneId, x: 6, y: 6, actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } });
  /** The tower with Upper floor reached, its opening at 6, 6, a fireball `a1` over the hole upstairs and a goblin below it. */
  function view(opening = true): RoomState {
    const s = tower({ tokens: { thorn: thornToken({ sceneId: UPPER, x: 2, y: 2 }), below: goblin("below", GROUND) }, templates: { a1: template("a1", { sceneId: UPPER, origin: { x: 7, y: 7, z: 0 } }) }, openFloors: { [UPPER]: { sceneId: UPPER, rev: 1 } } });
    return opening ? withOpening(s) : s;
  }
  const dice = (v: RoomState): DiceView => ({ you: { memberId: "dm1", role: "dm" }, view: v, srd: { monsters: [], rolls: {} } });
  function rolled(v: RoomState, source: Source, more: Partial<Page> = {}): Page {
    const rows = groupRows(dice(v), ["below"], { kind: "save", ability: "dex" }, false, new Map());
    const page = newPage({ id: "p", sceneId: UPPER, source, test: { kind: "save", ability: "dex" }, dc: 15, secret: true, spell: true, switches: { dcShown: true, resultShown: true }, outcome: { damage: "28 fire", conditions: [] } });
    return mark({ ...page, phase: "rolled", rows, ...more }, rows[0]!.holder, "fail");
  }
  const area: Source = { kind: "area", templateId: "a1" };

  test("an area's page holds its floor and the floor its opening joins, read as it starts, and other pages keep theirs", () => {
    assert.deepEqual(pageSource(area, view(), UPPER), { kind: "area", templateId: "a1", floors: [UPPER, GROUND] });
    assert.deepEqual(pageSource(area, view(false), UPPER), area, "no opening, one floor");
    assert.deepEqual(pageSource(area, view(), ATTIC), area);
    const trap: Source = { kind: "trap", trapId: "t1", due: "1:0", tokenIds: ["below"] };
    assert.equal(pageSource(trap, view(), UPPER), trap, "a trap's page keeps its one floor");
    assert.equal(pageSource(area, null, UPPER), area);
  });

  test("a fireball's page over a hole damages the goblin below", () => {
    const v = view();
    const page = rolled(v, pageSource(area, v, UPPER));
    assert.equal(applyWaits(page, dice(v), [{ amount: 28, type: "fire" }]), null);
    assert.deepEqual(buildPlan(page, dice(v), [{ amount: 28, type: "fire" }], IDS)?.targets.map((t) => [t.target, t.damage?.parts[0]?.amount]), [[{ tokenId: "below" }, 28]]);
    const oneFloor = rolled(v, area);
    assert.equal(buildPlan(oneFloor, dice(v), [{ amount: 28, type: "fire" }], IDS), null, "a page of its own floor alone would apply nothing below");
  });

  test("a player's cast over the hole damages its target below, by its area or by its targets", () => {
    const v = view();
    const ask = castAsk("k1", { sceneId: UPPER, area: "a1" });
    const byArea = rolled(v, pageSource(area, v, UPPER), { cast: { ask, who: "Thorn" } });
    assert.deepEqual(buildPlan(byArea, dice(v), [{ amount: 28, type: "fire" }], IDS)?.targets.map((t) => t.target), [{ tokenId: "below" }]);
    const targeted = castAsk("k2", { sceneId: UPPER, area: undefined, targets: ["below"] });
    const byTargets = rolled(v, pageSource({ kind: "selection", tokenIds: ["below"] }, v, UPPER), { cast: { ask: targeted, who: "Thorn" } });
    assert.deepEqual(buildPlan(byTargets, dice(v), [{ amount: 28, type: "fire" }], IDS)?.targets.map((t) => t.target), [{ tokenId: "below" }]);
  });

  test("with no row left on the page's floors it is refused as empty, never applied to no one", () => {
    const v = view();
    const page = rolled(v, pageSource(area, v, UPPER));
    const moved: RoomState = { ...v, tokens: { ...v.tokens, below: { ...v.tokens.below!, sceneId: ATTIC } } };
    assert.equal(applyWaits(page, dice(moved), [{ amount: 28, type: "fire" }]), OFF_FLOOR_WORDS);
    assert.equal(buildPlan(page, dice(moved), [{ amount: 28, type: "fire" }], IDS), null);
  });

  test("its floors stay with the page through a reload's draft", () => {
    const v = view();
    const page = rolled(v, pageSource(area, v, UPPER));
    const read = saveDraftSchema.parse(draftOf({ page, reopen: null }));
    assert.deepEqual(read.page.source, { kind: "area", templateId: "a1", floors: [UPPER, GROUND] });
  });
});

test("Apply's words name what a row with no result waits for: the DC, an answer on its way, or the DM's own type, roll, ask or mark (LP117-7)", () => {
  const rows = ["a", "b", "c", "d"].map((id): RowBase => ({ ...ROWS[0]!, holder: `token:${id}`, name: id, tokenId: id, target: { tokenId: id } }));
  const says = (dc: number | null, ...states: HeldRow[]) => applyWaits({ ...sunburst(dc), outcome: { ...sunburst(dc).outcome, saveEnds: null }, rows: rows.slice(0, states.length), states: Object.fromEntries(states.map((state, i) => [rows[i]!.holder, state])) }, DICE, []);
  const rolled = { way: "type", typed: 12 } as const;
  assert.equal(says(null, rolled, { way: "ask", asked: { rollId: "r" } }), "Type the DC, or mark them");
  assert.equal(says(null, { ...rolled, mark: "fail" }), null, "marked, it needs none");
  assert.equal(says(13, rolled), null);
  assert.equal(says(13, rolled, { way: "ask", asked: { rollId: "r" } }, { way: "server" }), "2 still waiting: mark them or wait");
  assert.equal(says(13, { way: "server" }), "1 still waiting: roll or mark them");
  assert.equal(says(13, { way: "type" }, { way: "server" }, { way: "ask" }), "3 still waiting: type, roll, ask or mark them");
  assert.equal(says(13, { way: "server", status: "notRolled", batch: { tag: "t", part: 0 } }), "1 still waiting: type, roll or mark them");
  assert.equal(openSaveState({ ...sunburst(null), phase: "rolled" }, 2), "waiting for its DC");
});

test("whoever moved, left or came back before and after the press, an applied page's rows take what its plan holds and no more (UNO-1)", () => {
  const seen = { missed: 0, back: 0 };
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    const ids = ["a", "b", "c", "d"];
    const sceneIds = { s1: scene("s1"), s2: scene("s2") };
    /** Each token here, on the other scene, or not in the view at all. */
    const table = (): RoomState => room({ scenes: sceneIds, tokens: Object.fromEntries(ids.flatMap((id) => { const at = pick(r, ["s1", "s1", "s2", null]); return at ? [[id, token(id, { name: id, sceneId: at, actor: { inline: actor({ hp: { cur: 30, max: 30, temp: 0 } }) } })]] : []; })) });
    const everyone = room({ scenes: sceneIds, tokens: Object.fromEntries(ids.map((id) => [id, token(id, { name: id })])) });
    const test = { kind: "save", ability: "dex" } as const;
    let page: Page = { ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: ids }, test, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "9", onPass: "none", conditions: [] } }), phase: "rolled", rows: groupRows({ ...DICE, view: everyone }, ids, test, false, new Map()) };
    for (const id of ids) page = mark(page, `token:${id}`, pick(r, ["fail", "fail", "pass", "skip"] as const));
    const now = table();
    const stood = markGone(page, true, (row) => rowPresent(page, now, row));
    const plan = buildPlan(stood, { ...DICE, view: now }, [{ amount: 9 }], { plan: "plan", newId: () => "e" });
    if (!plan) continue;
    let applied: Page = { ...asPressed(stood, { ...DICE, view: now }), phase: "applied", apply: "taken" };
    if (seed % 2) applied = { ...restoreChoices("p", captureChoices(applied)), phase: "applied", apply: "taken" };
    seen.missed += applied.missed?.length ?? 0;
    const later = table();
    assert.equal(markGone(applied, true, (row) => rowPresent(applied, later, row)), applied, "a creature gone since took what it took (SVT-5)");
    const hit = plan.targets.filter((x) => x.damage?.save?.result === "fail").map((x) => ("tokenId" in x.target ? x.target.tokenId : ""));
    for (const row of applied.rows) {
      const outcome = rowOutcome(applied, row, { ...DICE, view: later }, [{ amount: 9 }]);
      const failed = outcome.result === "fail";
      assert.equal(failed, hit.includes(row.tokenId), `seed ${seed}, ${row.name}: its result`);
      assert.equal(outcome.amount, failed ? 9 : 0, `seed ${seed}, ${row.name}: what it took`);
      if (applied.missed?.includes(row.holder) && later.tokens[row.tokenId]?.sceneId === "s1") seen.back++;
    }
  }
  assert.ok(seen.missed > 100 && seen.back > 50, JSON.stringify(seen));
});

test("once applied, a row says what the save did, whatever that changed of the creature it was worked out from, and whatever became of the creature since (LP118-3, SVT-5)", () => {
  const seen = { alike: 0, live: 0, became: 0, words: new Set<string>() };
  for (let seed = 1; seed <= 600; seed++) {
    const r = rng(seed);
    const ids = ["a", "b", "c"];
    const some = <T,>(of: readonly T[]) => of.filter(() => int(r, 0, 2) === 0);
    const view = room({
      monsters: { drake: customMonster("drake", { resistances: "Cold; slashing from nonmagical attacks", immunities: "Poison, Thunder; Prone", traits: [{ name: "Evasion", text: "It takes half." }] }) },
      tokens: Object.fromEntries(ids.map((id) => [id, token(id, {
        name: id,
        actor: { inline: actor({
          ...(int(r, 0, 1) ? { monsterId: "drake" } : {}),
          hp: { cur: int(r, 1, 30), max: 30, temp: pick(r, [0, 0, 5]) },
          effects: some(["prone", "petrified", "raging", "stunned"] as const).map((key) => effect(`${id}-${key}`, { key })),
          ...(int(r, 0, 1) ? { legendary: { actionsMax: 0, actionsUsed: 0, resistMax: 2, resistUsed: int(r, 0, 2) } } : {}),
        }) },
      })])),
    });
    const dice = { ...DICE, view };
    const save = { kind: "save", ability: "dex" } as const;
    const damage = pick(r, ["", "18 fire", "11 slashing + 9 cold", "40"]);
    let page: Page = {
      ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds: ids }, test: save, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage, onPass: pick(r, ["half", "none"] as const), conditions: some(["prone", "petrified", "stunned", "unconscious"] as const) } }),
      phase: "rolled",
      rows: groupRows(dice, ids, save, false, new Map()),
    };
    page = { ...page, states: Object.fromEntries(page.rows.map((row) => [row.holder, { way: "type" as const, typed: pick(r, [4, 9, 18]), legendary: int(r, 0, 1) === 1, ...(int(r, 0, 3) === 0 ? { conditions: pick(r, ["on", "off"] as const) } : {}), ...(int(r, 0, 3) === 0 ? { amount: pick(r, [7, "12 thunder + 3 fire"]) } : {}) }])) };
    const amounts = amountsOf(page)!;
    let n = 0;
    const plan = buildPlan(page, dice, amounts, { plan: "0192f0a8-6c1e-7a4b-9c3d-00000000000a", newId: () => `0192f0a8-6c1e-7a4b-9c3d-0000000001${String(n++).padStart(2, "0")}` });
    if (!plan) continue;
    const result = applyOp(view, clientOpSchema.parse(plan), DM, { seq: 1, at: "2026-12-27T00:00:00.000Z" });
    assert.ok(result.ok, `seed ${seed}`);
    const after = { ...dice, view: result.state };
    // The qualified defenses are for a row's switches, which an applied one does not show.
    const reads = (p: Page, d: DiceView) => p.rows.map((row) => { const { qualified: _switches, ...outcome } = rowOutcome(p, row, d, amounts); return { ...outcome, said: rowWords(p, row, { ...outcome, qualified: [] }, false) }; });
    const before = reads(page, dice);
    const pressed = asPressed(page, dice);
    const done: Page = { ...pressed, phase: "applied", apply: "taken", plan };
    // As a reload keeps it, and as Redo locks it again from the kept choices.
    const kept = saveDraftSchema.parse(JSON.parse(JSON.stringify(draftOf({ page: done, reopen: null })))).page;
    const redone: Page = { ...restoreChoices("p", JSON.parse(JSON.stringify(captureChoices(pressed)))), phase: "applied", apply: "taken" };
    // Then the room goes on: another stat block, this one edited, or the creature deleted.
    const edited = { ...after, view: { ...after.view, monsters: { drake: customMonster("drake", { vulnerabilities: "Cold, Fire, Slashing", immunities: "Prone" }), ghost: customMonster("ghost", { immunities: "Fire, Cold, Slashing" }) } } };
    const shaped = { ...edited, view: { ...edited.view, tokens: Object.fromEntries(Object.entries(edited.view.tokens).map(([id, t]) => [id, "inline" in t.actor ? { ...t, actor: { inline: { ...t.actor.inline, monsterId: "ghost" } } } : t])) } };
    const deleted = { ...after, view: { ...after.view, tokens: {} } };
    for (const applied of [{ ...done, phase: "applying" as const }, done, kept, redone]) for (const now of [after, edited, shaped, deleted]) assert.deepEqual(reads(applied, now), before, `seed ${seed}`);
    const asLive = { ...done, stood: Object.fromEntries(Object.entries(done.stood!).map(([holder, { defenses: _d, evasion: _e, ...rest }]) => [holder, rest])) };
    for (const now of [edited, shaped, deleted]) if (JSON.stringify(reads(asLive, now)) !== JSON.stringify(before)) seen.became++;
    // Undone, it is worked out from the creature as it stands again.
    assert.deepEqual(reads(restoreChoices("p", captureChoices(pressed)), dice), before, `seed ${seed}: undone`);
    const { stood: _stood, ...live } = done;
    for (const [i, row] of reads(live, after).entries()) if (JSON.stringify(row) === JSON.stringify(before[i])) seen.alike++; else seen.live++;
    for (const row of before) for (const note of row.said.notes) seen.words.add(note.replace(/ (Prone|Petrified|Stunned|Unconscious).*/, ""));
  }
  assert.ok(seen.live > 300 && seen.became > 300, JSON.stringify(seen));
  for (const words of ["Gains", "Already", "Drops to 0 HP", "Immune to"]) assert.ok(seen.words.has(words), `${words}: ${[...seen.words].join(", ")}`);
});
