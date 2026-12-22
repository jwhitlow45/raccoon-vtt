import assert from "node:assert/strict";
import { test } from "node:test";
import { effectDirty } from "./effectDirty.ts";

const values = { level: 1, counter: 3 as number | null, spell: "Bless" };
const save = { on: true, ability: "wis", dc: 12, spell: false };
const form = { mode: "keep", rounds: 10 };
const quiet = { touched: new Set<string>(), values, base: values, save, baseSave: save, durationEdited: false, form, baseForm: form };

test("nothing touched is not unsaved, whatever another device changed", () => {
  assert.equal(effectDirty({ ...quiet, base: { ...values, spell: "Web", counter: null } }), false);
});

test("a cleared Counter is unsaved, though it reads as null like an untouched field", () => {
  assert.equal(effectDirty({ ...quiet, touched: new Set(["counter"]), values: { ...values, counter: null } }), true);
});

test("a field changed and changed back is not unsaved", () => {
  assert.equal(effectDirty({ ...quiet, touched: new Set(["spell"]), values: { ...values, spell: "Bless" } }), false);
  assert.equal(effectDirty({ ...quiet, touched: new Set(["spell"]), values: { ...values, spell: "Haste" } }), true);
});

test("a touched field that now equals what another device set is not unsaved", () => {
  assert.equal(effectDirty({ ...quiet, touched: new Set(["spell"]), values: { ...values, spell: "Web" }, base: { ...values, spell: "Web" } }), false);
});

test("each save field counts on its own", () => {
  assert.equal(effectDirty({ ...quiet, touched: new Set(["save.spell"]), save: { ...save, spell: true } }), true);
  assert.equal(effectDirty({ ...quiet, touched: new Set(["save.spell"]), save: { ...save, dc: 18 }, baseSave: { ...save, dc: 18 } }), false);
  assert.equal(effectDirty({ ...quiet, save: { ...save, dc: 18 } }), false, "an untouched DC another device changed");
});

test("Duration counts once edited and differs from the form it opens on", () => {
  assert.equal(effectDirty({ ...quiet, durationEdited: true, form: { ...form, mode: "none" } }), true);
  assert.equal(effectDirty({ ...quiet, durationEdited: true }), false);
  assert.equal(effectDirty({ ...quiet, form: { ...form, mode: "none" } }), false);
});
