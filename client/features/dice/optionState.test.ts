import assert from "node:assert/strict";
import { test } from "node:test";
import { keepsBonus, madeBefore, withBonus, withoutBonuses } from "./optionState.ts";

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

test("of two rolls the log says which came first once both stand in it, and until then the time in their tags", () => {
  const at = (tag: string, seq?: number) => ({ tag, receipt: seq === undefined ? { state: "sending" } : { state: "committed", lines: [{ id: `${seq}:0` }, { id: `${seq}:1` }] } });
  assert.equal(madeBefore(at("a", 9), at("b", 12)), true);
  assert.equal(madeBefore(at("b", 9), at("a", 12)), true, "one that another device made, its clock behind");
  assert.equal(madeBefore(at("b", 12), at("a", 9)), false);
  assert.equal(madeBefore(at("a", 12), at("b")), true, "one still on its way is the newer one");
  assert.equal(madeBefore(at("b"), at("a", 12)), false);
  assert.equal(madeBefore({ tag: "a", receipt: null }, at("b")), true);
});
