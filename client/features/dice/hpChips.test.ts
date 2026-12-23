import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { diceLine, member, P1, P2, room, token } from "#shared/testutil.ts";
import { NOTHING_YET, rollApplied, type Applies } from "./apply.ts";
import { keyedChips } from "./hpChips.ts";
import { chipKey, rollChip, rollKey, tagKey } from "./targets.ts";

/*
 * One roll is one key whichever of its lines a device holds
 * (D-261222-049): by its tag where the device was sent it, else by its
 * roller and batch, or by its line's id where it has neither. The copies
 * here are the ones the server sends.
 */

const line = (id: string, n: number, tokenId: string, batch?: string): LogEntry =>
  diceLine(id, "tag", [{ formula: "1d6", faces: [n], total: n, label: "Scimitar damage, Slashing", type: "slashing", tokenId, seen: true }], { by: "p1", ...(batch ? { batch } : {}) });

/** The line as a member who neither rolled it nor runs the game gets it. */
const untagged = (entry: LogEntry): LogEntry => {
  const data = { ...entry.data } as { tag?: string };
  delete data.tag;
  return { ...entry, data } as LogEntry;
};

/** Pat's roll of three lines, the first for a creature that is `hidden` from him or not. */
function table(hidden: boolean): RoomState {
  return room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    tokens: { g1: token("g1", { x: 1, visibility: hidden ? "dm" : "all" }), g2: token("g2", { x: 2 }), g3: token("g3", { x: 3 }) },
    log: [line("9:0", 6, "g1", "b1"), line("9:1", 5, "g2", "b1"), line("9:2", 4, "g3", "b1")],
  });
}
const pats = (state: RoomState) => projectState(state, P1, { sceneId: "s1" }).log as LogEntry[];
const anas = (state: RoomState) => projectState(state, P2, { sceneId: "s1" }).log as LogEntry[];
const chipOf = (log: readonly LogEntry[], me: string) => keyedChips(log, me, "damage", { applied: new Set(), nameOf: () => "Pat" })[0]!;

describe("a roll's key", () => {
  test("three lines in the DM's copy, and in the player's with the first hidden and shown again: one key, each copy's own amount", () => {
    const full = table(false).log as LogEntry[];
    const copies = [full, pats(table(false)), pats(table(true)), pats(table(false))];
    assert.deepEqual(copies.map((log) => log.length), [3, 3, 2, 3], "the case under test: the hidden creature's line leaves Pat's copy");
    assert.deepEqual(copies.map((log) => chipOf(log, "p1").amount), [15, 15, 9, 15]);
    assert.deepEqual(new Set(copies.map((log) => chipKey(chipOf(log, "p1")))), new Set([tagKey("p1", "tag")]));
    assert.deepEqual(new Set(copies.map((log) => chipKey(rollChip(log)!))), new Set([tagKey("p1", "tag")]), "the row's chip and Use name one roll alike");
    assert.equal(chipKey(chipOf(full, "dm1")), tagKey("p1", "tag"), "and the DM's Use of it");
  });

  test("another player's copy, which has no tag: the roller and batch, with the first line hidden and shown", () => {
    const copies = [anas(table(false)), anas(table(true))];
    assert.deepEqual(copies.map((log) => log.length), [3, 2]);
    assert.ok(!JSON.stringify(copies).includes('"tag":'), "the case under test: only the roller and the DM are sent a tag");
    for (const log of copies) assert.deepEqual([chipKey(chipOf(log, "p2")), chipKey(rollChip(log)!)], ["p1|b1", "p1|b1"]);
  });

  test("a line with neither a tag nor a batch is keyed by its id", () => {
    const log = [untagged(line("9:0", 6, "g1")), untagged(line("9:1", 5, "g2"))];
    assert.equal(chipKey(chipOf(log, "p1")), "9:1");
    assert.equal(rollKey(log[0]!), "9:0");
    assert.equal(chipKey(rollChip([log[0]!])!), "9:0");
  });

  test("two rollers never share a key, though one tag and one batch name both", () => {
    const other = diceLine("9:4", "tag", [{ formula: "1d6", faces: [2], total: 2, label: "Dagger damage" }], { by: "p2", batch: "b1" });
    assert.notEqual(rollKey(other), rollKey(line("9:0", 6, "g1", "b1")));
    assert.notEqual(rollKey(untagged(other)), rollKey(untagged(line("9:0", 6, "g1", "b1"))));
  });

  test("a tag is words its roller's device chose: one that names something every object has finds an empty record", () => {
    const applies = createStore<Applies>(() => ({ rolls: {} }));
    for (const tag of ["constructor", "__proto__", "toString"]) {
      const chosen = diceLine("9:0", tag, [{ formula: "1d6", faces: [2], total: 2, label: "Dagger damage" }], { batch: "b1" });
      assert.deepEqual(rollApplied(applies, rollKey(chosen)), NOTHING_YET);
    }
  });
});
