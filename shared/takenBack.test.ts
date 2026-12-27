import assert from "node:assert/strict";
import { test } from "node:test";
import type { LogEntry } from "./model.ts";
import { takenBack } from "./takenBack.ts";

const line = (id: string, data: object) => ({ id, data }) as unknown as LogEntry;
const turn = (id: string, from: "undo" | "redo", names: object) => line(id, { type: "correction", from, scope: "play", ...names });
const back = (id: string, about: object, names: object) => line(id, { type: "hp", change: "damage", back: true, ...about, ...names });
const HAG = { tokenId: "hag" };

test("the newest Undo or Redo that names a line says whether what it tells was taken back", () => {
  const undo = turn("6:0", "undo", { ops: [4, 5] });
  const redo = turn("7:0", "redo", { ops: [5] });
  assert.equal(takenBack([], "5:1", HAG), false);
  assert.equal(takenBack([undo], "5:1", HAG), true);
  assert.equal(takenBack([undo, redo], "5:1", HAG), false);
  assert.equal(takenBack([undo, redo], "4:0", HAG), true, "the Redo names another op");
  assert.equal(takenBack([undo, redo, turn("8:0", "undo", { ops: [5] })], "5:1", HAG), true);
  assert.equal(takenBack([turn("6:0", "undo", { lines: ["5:1"] })], "5:1", HAG), true, "a player's copy names their line");
  assert.equal(takenBack([turn("6:0", "undo", { lines: ["5:0"] })], "5:1", HAG), false);
});

test("the HP Log's Undo takes back one creature's change of an op", () => {
  const log = [back("6:0", { tokenId: "hag" }, { ops: [5], of: "5:0" })];
  assert.equal(takenBack(log, "5:1", HAG), true);
  assert.equal(takenBack(log, "5:3", { tokenId: "owl" }), false);
  assert.equal(takenBack([back("6:0", { characterId: "thorn" }, { lines: ["5:1"] })], "5:1", { tokenId: "t1", characterId: "thorn" }), true, "by the token or the character");
});

test("one from before change format 77 names its own line alone, and none names a line after it", () => {
  assert.equal(takenBack([turn("6:0", "undo", {})], "5:1", HAG), false);
  const old = [back("6:0", HAG, { of: "5:0" })];
  assert.deepEqual([takenBack(old, "5:0", HAG), takenBack(old, "5:1", HAG)], [true, false]);
  assert.equal(takenBack([turn("6:0", "undo", { ops: [9] })], "9:0", HAG), false, "as a file made by hand could");
});
