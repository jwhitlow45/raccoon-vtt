import assert from "node:assert/strict";
import { test } from "node:test";
import { usesRows } from "../combat/logic.ts";
import { creatureUsesWords, usesWords } from "./usesWords.ts";

const r = (name: string, max: number, used: number) => ({ name, max, used });

test("the folded line of Uses and rest says what is left of two class resources, and how many more there are", () => {
  assert.equal(usesWords(undefined), "No class resources yet");
  assert.equal(usesWords([]), "No class resources yet");
  assert.equal(usesWords([r("Rage", 3, 1)]), "Rage 2/3");
  assert.equal(usesWords([r("Rage", 3, 1), r("Ki", 5, 9), r("Luck", 3, 0), r("Smite", 1, 0)]), "Rage 2/3, Ki 0/5, 2 more");
  assert.equal(usesWords([r("Rage", 3, 1), r("Ki", 5, 9), r("Luck", 3, 0)]), "Rage 2/3, Ki 0/5, 1 more");
});

test("a creature with no character says what its stat block counts: Legendary Actions, then what recharges, then the rest", () => {
  const breath = { kind: "recharge", key: "actions:breath", name: "Fire Breath", min: 5, section: "actions" } as const;
  const mind = { kind: "day", key: "actions:mind", name: "Dominate Mind", max: 2, short: false, section: "actions" } as const;
  const regeneration = { kind: "regeneration", key: "traits:regeneration", name: "Regeneration", amount: 15, stops: [], section: "traits" } as const;
  const words = (uses: readonly object[], actor: object) => creatureUsesWords(usesRows({ form: "list", uses: uses as never, actor: actor as never, ownTurn: false, record: null }));
  const legendary = { actionsMax: 3, actionsUsed: 1, resistMax: 3, resistUsed: 0 };
  assert.equal(words([mind, breath], { legendary }), "Legendary Actions 2/3, Fire Breath ready, 2 more");
  assert.equal(words([breath], { uses: { [breath.key]: { kind: "recharge", name: "Fire Breath", used: 1, max: 1 } } }), "Fire Breath used");
  assert.equal(words([mind], { uses: { [mind.key]: { kind: "day", name: "Dominate Mind", used: 1, max: 2 } } }), "Dominate Mind 1/2");
  assert.equal(words([], { legendary: { ...legendary, actionsMax: 0 } }), "Legendary Resistance 3/3");
  assert.equal(words([regeneration], {}), "Regeneration");
  assert.equal(words([], {}), null);
});
