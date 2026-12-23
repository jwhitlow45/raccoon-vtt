import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, PcRoll, PcStats } from "#shared/model.ts";
import { readDdbCharacter } from "#shared/ddb/read.ts";
import { actor, character } from "#shared/testutil.ts";
import { newRoll, openDraft } from "../pcstats/draft.ts";
import { ON_ITS_SHEET, setupOpen, setupSteps, setupSummary, type SetupShown, type SetupStepId } from "./setupSteps.ts";

const ALL: SetupShown = { classResources: true, spellSlots: true, hitDice: true, ddb: true };
const made = (over: Partial<Character> = {}) => character("c", over);
const rolls = (...names: string[]): PcRoll[] => names.map((name, i) => ({ ...newRoll("weapon", `r${i}`), name }));
const block = (...names: string[]): PcStats => ({ ...openDraft({}).draft.stats, rolls: rolls(...names) });
const FIGHTER: Character["classes"] = [{ id: "fighter", level: 3 }];
const uses = (name: string) => ({ id: name, name, max: 2, used: 0, reset: "short" as const });
const linked = (over: Partial<Character> = {}) => made({ actor: actor({ sheetUrl: "https://example.com/sheet" }), ...over });

const step = (c: Character, id: SetupStepId, shown = ALL) => setupSteps(c, shown).find((s) => s.id === id)!;
const open = (c: Character, shown = ALL) => setupOpen(setupSteps(c, shown));

describe("a new character's first steps", () => {
  test("four open steps in the order each helps the next, with nothing filled in for anyone", () => {
    const steps = setupSteps(made(), ALL);
    assert.deepEqual(
      steps.map((s) => [s.title, s.button]),
      [
        ["Classes", "Add your classes"],
        ["Stat block", "Add a stat block"],
        ["Attacks", null],
        ["Class resources", "Add a class resource"],
      ],
    );
    assert.ok(steps.every((s) => s.done === null));
    assert.equal(setupSummary(steps), "0 of 4 done");
    assert.ok(setupOpen(steps));
  });

  test("Attacks waits for the stat block and says so, since a weapon saved with no block would bring scores nobody gave", () => {
    assert.deepEqual([step(made(), "attacks").button, step(made(), "attacks").help], [null, "Weapons and spells you roll on your turn. Add the stat block first."]);
    const now = step(made({ stats: block() }), "attacks");
    assert.deepEqual([now.done, now.button, now.help], [null, "Add a weapon", "Weapons and spells you roll on your turn."]);
  });

  test("a done step has no button and reads what the character holds", () => {
    const c = made({ level: 4, classes: [{ id: "fighter", level: 3 }, { id: "wizard", level: 1 }], stats: block("Longsword", "Fire Bolt", "Dagger", "Longbow"), resources: [uses("Second Wind"), uses("Action Surge")] });
    assert.deepEqual(
      setupSteps(c, ALL).map((s) => [s.done, s.button]),
      [
        ["Fighter 3, Wizard 1", null],
        ["Level 4, PB +2", null],
        ["Longsword, Fire Bolt and 2 more", null],
        ["Second Wind, Action Surge", null],
      ],
    );
  });

  test("three names are read whole, since one more would take the last one's place", () => {
    assert.equal(step(made({ stats: block("Longsword", "Fire Bolt", "Dagger") }), "attacks").done, "Longsword, Fire Bolt, Dagger");
  });

  test("a stat block under a shape reads as the character's own, and a shape alone is no stat block", () => {
    const wolf = { actor: actor({ srdId: "wolf", wildShape: true }), level: 3 };
    assert.equal(step(made({ ...wolf, stats: block() }), "statBlock").done, "Level 3, PB +2");
    assert.equal(step(made(wolf), "statBlock").done, null);
  });

  test("the steps stay until classes, stat block and attacks are done, and class resources never keep them", () => {
    assert.equal(open(made({ classes: FIGHTER })), true);
    assert.equal(open(made({ classes: FIGHTER, stats: block() })), true);
    assert.equal(open(made({ stats: block("Longsword") })), true);
    assert.equal(open(made({ classes: FIGHTER, stats: block("Longsword") })), false, "a Rogue 1 has no class resource to add");
  });

  test("a roll that hits and harms no one is no attack: a Bard with only Bardic Inspiration still needs one", () => {
    const inspiration: PcRoll = { ...newRoll("other", "bi"), name: "Bardic Inspiration", dice: [{ formula: "1d6" }] };
    const bard = (...more: PcRoll[]) => made({ classes: [{ id: "bard", level: 1 }], stats: { ...block(), rolls: [inspiration, ...more] } });
    assert.deepEqual([step(bard(), "attacks").done, step(bard(), "attacks").button, open(bard())], [null, "Add a weapon", true]);
    const breath: PcRoll = { ...newRoll("other", "bw"), name: "Breath Weapon", dice: [{ formula: "1d10" }], save: { ability: "dex" } };
    const slam: PcRoll = { ...newRoll("other", "sl"), name: "Slam", attack: { prof: true, bonus: 0 } };
    assert.deepEqual([step(bard(breath), "attacks").done, open(bard(breath))], ["Breath Weapon", false], "one with a save, and only it is named");
    assert.equal(step(bard(slam, breath), "attacks").done, "Slam, Breath Weapon");
    assert.equal(step(bard({ ...newRoll("spell", "cw"), name: "Cure Wounds" }), "attacks").done, "Cure Wounds");
  });

  test("a D&D Beyond import whose weapon is not equipped there brings in no attack, and one with a save does", () => {
    const imported = (race: unknown[]) => {
      let n = 0;
      const read = readDdbCharacter(
        {
          name: "Lute",
          stats: [1, 2, 3, 4, 5, 6].map((id) => ({ id, value: 10 })),
          classes: [{ level: 1, definition: { name: "Bard" } }],
          inventory: [{ equipped: false, definition: { id: 1, name: "Rapier", filterType: "Weapon", damage: { diceString: "1d8" } } }],
          actions: { race, class: [{ name: "Bardic Inspiration", dice: { diceString: "1d6" } }], feat: [] },
        },
        () => `r${++n}`,
      );
      assert.ok(read);
      return read.stats as PcStats;
    };
    const bard = (stats: PcStats) => made({ classes: [{ id: "bard", level: 1 }], stats });
    const plain = imported([]);
    assert.deepEqual(plain.rolls.map((r) => r.name), ["Bardic Inspiration"]);
    assert.deepEqual([step(bard(plain), "attacks").done, open(bard(plain))], [null, true]);
    assert.equal(step(bard(imported([{ name: "Breath Weapon", dice: { diceString: "1d10" }, saveStatId: 2 }])), "attacks").done, "Breath Weapon");
    assert.equal(step(linked({ stats: plain }), "attacks").done, ON_ITS_SHEET, "never the die's name");
  });

  test("an empty list is as good as none", () => {
    const c = made({ classes: [], resources: [], stats: block() });
    assert.equal(setupSummary(setupSteps(c, ALL)), "1 of 4 done");
  });
});

describe("a character with a sheet elsewhere", () => {
  test("its stat block and attacks are on that sheet, so nothing asks to type them again", () => {
    for (const id of ["statBlock", "attacks"] as const) assert.deepEqual([step(linked(), id).done, step(linked(), id).button], [ON_ITS_SHEET, null], id);
    assert.equal(open(linked()), true, "its classes still count its spell slots here");
    assert.equal(open(linked({ classes: FIGHTER })), false);
  });

  test("a block kept here reads as itself, and its attacks as the sheet's until one is added", () => {
    const c = linked({ level: 3, stats: block() });
    assert.deepEqual([step(c, "statBlock").done, step(c, "attacks").done], ["Level 3, PB +2", ON_ITS_SHEET]);
    assert.equal(step(linked({ stats: block("Longsword") }), "attacks").done, "Longsword");
  });

  test("an emptied link is none", () => {
    assert.equal(step(made({ actor: actor({ sheetUrl: "" }) }), "statBlock").done, null);
  });
});

describe("the parts a device hides", () => {
  test("Classes shows while Spell slots or Hit Point Dice does, and neither holds the group once both hide", () => {
    assert.ok(step(made(), "classes", { ...ALL, spellSlots: false }));
    assert.ok(step(made(), "classes", { ...ALL, hitDice: false }));
    const none = { ...ALL, spellSlots: false, hitDice: false };
    const steps = setupSteps(made({ stats: block() }), none);
    assert.deepEqual(steps.map((s) => s.id), ["statBlock", "attacks", "resources"]);
    assert.equal(setupSummary(steps), "1 of 3 done");
    assert.equal(open(made({ stats: block("Longsword") }), none), false);
  });

  test("Class resources leaves with its part", () => {
    assert.deepEqual(setupSteps(made(), { ...ALL, classResources: false }).map((s) => s.id), ["classes", "statBlock", "attacks"]);
  });

  test("D&D Beyond is named only where it shows", () => {
    assert.equal(step(made(), "statBlock").help, "Scores, saves and skills. Fill it from D&D Beyond or pasted text, or type it.");
    assert.equal(step(made(), "statBlock", { ...ALL, ddb: false }).help, "Scores, saves and skills. Fill it from pasted text, or type it.");
  });
});
