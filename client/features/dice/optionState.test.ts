import assert from "node:assert/strict";
import { test } from "node:test";
import { keepsBonus, withBonus, withoutBonuses } from "./optionState.ts";

const DEX_SAVE = `c:thorn|${JSON.stringify({ kind: "save", ability: "dex" })}`;
const WIS_SAVE = `c:thorn|${JSON.stringify({ kind: "save", ability: "wis" })}`;

test("a typed bonus belongs to one roll of one creature, and stands while another creature is in view", () => {
  let s = withBonus({ bonus: {} }, DEX_SAVE, "+3");
  s = withBonus(s, "c:thornton|initiative", "-1");
  assert.equal(s.bonus[DEX_SAVE], "+3");
  assert.equal(s.bonus[WIS_SAVE], undefined, "a Wisdom save asks for its own");
  assert.equal(keepsBonus(s, "c:thorn"), true);
  assert.equal(keepsBonus(s, "c:bree"), false);
  assert.deepEqual(withBonus(s, DEX_SAVE, " ").bonus, { "c:thornton|initiative": "-1" }, "an emptied field forgets its roll's");
});

test("Clear the bonuses forgets one creature's, and none whose key only starts the same", () => {
  const s = { bonus: { [DEX_SAVE]: "+3", "c:thorn|initiative": "+2", "c:thornton|initiative": "-1" } };
  assert.deepEqual(withoutBonuses(s, "c:thorn").bonus, { "c:thornton|initiative": "-1" });
  assert.equal(keepsBonus(withoutBonuses(s, "c:thorn"), "c:thorn"), false);
});
