import assert from "node:assert/strict";
import { test } from "node:test";
import type { DurationForm } from "./durations.ts";
import { effectDirty } from "./effectDirty.ts";

const values = { level: 1, counter: 3 as number | null, spell: "Bless" };
const save = { on: true, ability: "wis", dc: 12, spell: false };
const form: DurationForm = { mode: "keep", rounds: 10, anchorKey: "self", length: "", unit: "hours" };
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

test("settings of a save that is off on both sides are not unsaved, since Save sends nothing for them", () => {
  const off = { on: false, ability: "wis", dc: null, spell: false };
  const touched = new Set(["save.on", "save.dc", "save.ability", "save.spell"]);
  assert.equal(effectDirty({ ...quiet, touched, save: { on: false, ability: "dex", dc: 15, spell: true }, baseSave: off }), false);
  // Turning a save off is still a change, and so is a save left on with a setting of the user's own.
  assert.equal(effectDirty({ ...quiet, touched, save: off, baseSave: save }), true);
  assert.equal(effectDirty({ ...quiet, touched, save: { ...off, on: true, dc: 15 }, baseSave: off }), true);
});

test("Duration fields the chosen mode does not use are not unsaved", () => {
  const edited = { ...quiet, durationEdited: true };
  const left: DurationForm = { mode: "keep", rounds: 3, anchorKey: "other", length: "5", unit: "days" };
  assert.equal(effectDirty({ ...edited, form: left }), false, "back on Keep current duration");
  for (const mode of ["none", "keep"] as const) assert.equal(effectDirty({ ...edited, form: { ...left, mode }, baseForm: { ...form, mode } }), false, mode);
  // What the mode does use still counts, a half-typed length included.
  const on = (mode: DurationForm["mode"], patch: Partial<DurationForm>) => effectDirty({ ...edited, form: { ...form, mode, ...patch }, baseForm: { ...form, mode } });
  assert.equal(on("rounds", { rounds: 3 }), true);
  assert.equal(on("rounds", { anchorKey: "other" }), true);
  assert.equal(on("turnEnd", { anchorKey: "other" }), true);
  assert.equal(on("turnEnd", { rounds: 3 }), false);
  assert.equal(on("spanOther", { length: "5" }), true);
  assert.equal(on("spanOther", { unit: "days" }), true);
  assert.equal(on("spanOther", { rounds: 3 }), false);
});
