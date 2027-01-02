import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORDER_REVEALS, type InitEntry, type LogEntry, type RoomState, type Token, type Viewer } from "#shared/model.ts";
import { tokenOpenness } from "#shared/players.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { encodeTile, fullTileBits } from "#shared/rules/fog.ts";
import { creatureKey } from "#shared/rules/initiative.ts";
import { alreadyFighting } from "#shared/permissions.ts";
import { refusalText } from "../../state/store.ts";
import { actor, apply, character, DM, effect, entry, P1, reveal, room, token } from "#shared/testutil.ts";
import { rowsMoved } from "../../lib/pressAgain.ts";
import { ATTIC, CAVE, tower, TOWER, UPPER } from "../floors/testing.ts";
import { fightCandidates, fightOps } from "../tokens/groupEdit.ts";
import {
  addCandidates,
  answersPrompt,
  concentrationPrompt,
  dropIndex,
  entryBatches,
  entryName,
  expiryNotice,
  groupEntries,
  hasStarted,
  hpView,
  nestedCompanions,
  onAnotherScene,
  orderHelpText,
  portraitDisposition,
  ownCandidates,
  ownsEntry,
  parseInitiative,
  playersSee,
  playerOwnedEntry,
  reorderTie,
  lineTarget,
  openChecks,
  roundHeaderForm,
  rowAc,
  turnFootFits,
  turnOp,
  rollReminder,
  SECRET_ROW,
  secretUntilItsTurn,
  scoreFills,
  sortedEntries,
  stripRows,
  tieRun,
  turnAlert,
  turnMark,
  turnStatus,
  upcoming,
  typedChanges,
  rowNames,
  typeFor,
  valueBoxes,
  type TypedValues,
  changedWords,
  keptWords,
  valuesNotice,
  trackerWords,
  whoseTurn,
  trackerRowKeys,
} from "./logic.ts";

const ids = (entries: readonly InitEntry[]) => entries.map((e) => e.id);

describe("typing initiative values", () => {
  test("whole numbers, with spaces and signs", () => {
    assert.deepEqual(parseInitiative(" 14 "), { ok: true, value: 14 });
    assert.deepEqual(parseInitiative("+3"), { ok: true, value: 3 });
    assert.deepEqual(parseInitiative("-1"), { ok: true, value: -1 });
    assert.deepEqual(parseInitiative("−2"), { ok: true, value: -2 });
    assert.deepEqual(parseInitiative("-0"), { ok: true, value: 0 });
    assert.ok(Object.is((parseInitiative("-0") as { value: number }).value, 0));
  });

  test("an empty box clears the value", () => {
    assert.deepEqual(parseInitiative(""), { ok: true, value: null });
    assert.deepEqual(parseInitiative("   "), { ok: true, value: null });
  });

  test("anything else is refused with a reason", () => {
    for (const text of ["1.5", "abc", "1d20", "14!", "--3", "1000"]) {
      const parsed = parseInitiative(text);
      assert.equal(parsed.ok, false, text);
    }
    assert.deepEqual(parseInitiative("101"), { ok: false, error: "Use a number from -50 to 100." });
    assert.equal(parseInitiative("-51").ok, false);
    assert.deepEqual(parseInitiative("100"), { ok: true, value: 100 });
    assert.deepEqual(parseInitiative("-50"), { ok: true, value: -50 });
  });

  test("several at once: only changed rows go out, and a group shares one value", () => {
    const current: Record<string, number | null> = { a: 12, g1: null, g2: 7, b: 3 };
    const result = typedChanges(
      [
        { key: "a", group: ["a"], entryIds: ["a"], typed: "12" },
        { key: "group:goblin", group: ["g1", "g2"], entryIds: ["g1", "g2"], typed: "7" },
        { key: "b", group: ["b"], entryIds: ["b"], typed: "" },
      ],
      (id) => current[id] ?? null,
    );
    assert.deepEqual(result.values, [
      { entryId: "g1", value: 7, was: null },
      { entryId: "b", value: null, was: 3 },
    ]);
    assert.deepEqual(result.errors, {});
  });

  test("several at once: a bad field is reported and the good ones still go out", () => {
    const result = typedChanges(
      [
        { key: "a", group: ["a"], entryIds: ["a"], typed: "x" },
        { key: "b", group: ["b"], entryIds: ["b"], typed: "9" },
      ],
      () => null,
    );
    assert.deepEqual(result.values, [{ entryId: "b", value: 9, was: null }]);
    assert.deepEqual(Object.keys(result.errors), ["a"]);
  });

  test("several at once: the form holds something as long as Save would send or refuse it, a mixed group typed in and emptied again included", () => {
    const current: Record<string, number | null> = { a: 12, g1: 4, g2: 7, n1: null, n2: null };
    const typed = (texts: Record<string, string>) =>
      typedChanges(
        [["a"], ["g1", "g2"], ["n1", "n2"]].map((entryIds, i) => ({ key: ["a", "group:goblin", "group:new"][i]!, group: entryIds, entryIds, typed: texts[["a", "group:goblin", "group:new"][i]!] ?? null })),
        (id) => current[id] ?? null,
      );
    assert.deepEqual(typed({}), { values: [], errors: {}, unsent: false }, "the empty box of a mixed group nobody typed in clears nothing");
    assert.equal(typed({ "group:goblin": "9" }).unsent, true);
    const emptied = typed({ "group:goblin": "" });
    assert.deepEqual([emptied.values, emptied.unsent], [[{ entryId: "g1", value: null, was: 4 }, { entryId: "g2", value: null, was: 7 }], true]);
    assert.equal(typed({ "group:new": "" }).unsent, false, "a group with no rolls has none to clear");
    assert.equal(typed({ a: "12" }).unsent, false);
    assert.equal(typed({ a: "x" }).unsent, true, "Save refuses it, and it stays typed");
  });
});

describe("what was typed stays with its creature", () => {
  const goblin = (id: string, value: number | null = null, group = "goblin") => entry(id, { value, groupKey: group || undefined });
  const typing = (...list: [ids: string[], text: string][]) => list.reduce<TypedValues>((typed, [ids, text]) => typeFor(typed, ids, text, () => null), {});
  const shown = (entries: InitEntry[], typed: TypedValues, split: string[] = []) => valueBoxes(entries, new Set(split), typed).map((b) => [b.group.join(), b.entryIds.join(), b.typed]);

  test("through a group taken apart, put together, split, and another that joins", () => {
    const both = typing([["g1", "g2"], "9"]);
    assert.deepEqual(shown([goblin("g1"), goblin("g2")], both), [["g1,g2", "g1,g2", "9"]]);
    assert.deepEqual(shown([goblin("g1", null, ""), goblin("g2"), goblin("g3", 4)], both), [["g1", "g1", "9"], ["g2,g3", "g2", "9"]], "one taken out of the group");
    assert.deepEqual(shown([goblin("g1", null, ""), goblin("g3")], both), [["g1", "g1", "9"], ["g3", "g3", null]], "the group's box is empty for one that joins later");
    assert.deepEqual(shown([goblin("g3")], both), [["g3", "g3", null]], "nor where they left the fight");
    assert.deepEqual(shown([goblin("g1"), goblin("g3")], both), [["g1,g3", "g1,g3", "9"]], "one without a number shares the one still typed there");
    assert.deepEqual(shown([goblin("g1"), goblin("g2")], both, ["group:goblin"]), [["g1", "g1", "9"], ["g2", "g2", "9"]]);
    assert.deepEqual(shown([goblin("g1"), goblin("g2")], typing([["g1"], "9"], [["g2"], "11"])), [["g1", "g1", "9"], ["g2", "g2", "11"]], "two typed apart and grouped since");
    const apart = typing([["g1"], "1"], [["g2"], "9"]);
    const equal = typeFor(apart, ["g2"], "1", () => null);
    assert.deepEqual(shown([goblin("g1"), goblin("g2")], equal), [["g1", "g1", "1"], ["g2", "g2", "1"]], "and while their texts read alike, or the next key goes to both");
    assert.deepEqual(shown([goblin("g1"), goblin("g2")], typing([["g2", "g1"], "9"], [["g1", "g2"], "12"])), [["g1,g2", "g1,g2", "12"]], "in whatever order they stood as they were typed for");
    assert.deepEqual(shown([goblin("g1"), goblin("g2", 5)], typing([["g1"], "9"])), [["g1,g2", "g1", "9"]]);
    assert.deepEqual(shown([goblin("x,y"), goblin("z"), goblin("x"), goblin("y,z")], typing([["x,y", "z"], "9"], [["x", "y,z"], "9"])).length, 4, "two boxes whose ids hold commas");
  });

  test("the initiative a creature had is the one from before the first key, and a mistake's words go with its text", () => {
    const first = typeFor({}, ["b"], "1", () => 14);
    assert.deepEqual(typeFor({ b: { ...first.b!, error: "no" } }, ["b"], "12", () => 17), { b: { text: "12", was: 14, box: '["b"]' } });
    assert.deepEqual(typeFor(typeFor({}, ["b"], "1", () => null), ["b"], "12", () => 17), { b: { text: "12", was: null, box: '["b"]' } });
  });
});

describe("a number set meanwhile", () => {
  const rows = (...list: [name: string, now: number | null, was?: number | null][]) => list.map(([name, now, was]) => ({ name, now, ...(was !== undefined ? { was } : {}) }));

  test("an open box says what another device did to its creatures, and what Save values does about it", () => {
    const cases: [text: string, rows: ReturnType<typeof rows>, says: string | null][] = [
      ["12", rows(["Bree", 17, null]), "Now 17. Save values puts your 12 in its place."],
      ["12", rows(["Bree", 0, 14]), "Now 0. Save values puts your 12 in its place."],
      ["12", rows(["Bree", null, 14]), "Now empty. Save values puts in your 12."],
      ["", rows(["Bree", 17, 14]), "Now 17. Save values clears it."],
      ["12", rows(["Bree", 14, 14]), null],
      ["12", rows(["Bree", 12, 14]), null],
      ["", rows(["Bree", null, 14]), null],
      ["x", rows(["Bree", 17, 14]), null],
      ["9", rows(["Goblin 1", null, null], ["Goblin 2", 17, null]), "Goblin 2 is 17 now. Save values puts your 9 in its place."],
      ["9", rows(["Goblin 1", 4, 4], ["Goblin 2", null, 4]), "Goblin 2 is empty now. Save values puts in your 9."],
      ["", rows(["Goblin 1", 4, 4], ["Goblin 2", 17, 4]), "Goblin 2 is 17 now. Save values clears it."],
      ["9", rows(["Goblin 1", 17, null], ["Goblin 2", 17, null]), "Now 17. Save values puts your 9 in its place."],
      ["9", rows(["Goblin 1", 17, null], ["Goblin 2", 15, null]), "Goblin 1 is 17 and Goblin 2 is 15 now. Save values puts your 9 in their place."],
      ["", rows(["Goblin 1", 17, 2], ["Goblin 2", 15, 2]), "Goblin 1 is 17 and Goblin 2 is 15 now. Save values clears them."],
      ["9", rows(["Goblin 1", 17, 2], ["Goblin 2", null, 2]), "Goblin 1 and Goblin 2 changed meanwhile. Save values puts your 9 in their place."],
      ["9", rows(["A", 1, 0], ["B", 2, 0], ["C", 3, 0], ["D", 4, 0], ["E", 5, 0]), "A, B, C and 2 more changed meanwhile. Save values puts your 9 in their place."],
      // Nobody typed for one that joined.
      ["9", rows(["Goblin 1", null, null], ["Goblin 2", 17]), null],
    ];
    for (const [text, list, says] of cases) assert.equal(changedWords(text, list), says, JSON.stringify([text, list]));
  });

  test("rows that read alike are told apart by a number, the first that joined first, whatever their order", () => {
    const entries = [entry("3", { label: "Lair action" }), entry("1", { label: "Lair action" }), entry("2", { label: "Trap" })];
    assert.deepEqual([...rowNames(room(), entries, new Map())], [["3", "Lair action 2"], ["1", "Lair action 1"], ["2", "Trap"]]);
  });

  test("the numbers of 2,000 rows of one name come without a sort for each row", () => {
    let sorts = 0;
    const { sort, toSorted } = Array.prototype;
    const entries = Array.from({ length: 2000 }, (_, i) => entry(`e${1e4 + i}`, { label: "Lair action" }));
    Array.prototype.sort = function (by) { sorts++; return sort.call(this, by); };
    Array.prototype.toSorted = function (by) { sorts++; return toSorted.call(this, by); };
    try {
      assert.equal(rowNames(room(), entries, new Map()).get("e11999"), "Lair action 2000");
    } finally {
      Object.assign(Array.prototype, { sort, toSorted });
    }
    assert.ok(sorts < 10, `${sorts} sorts`);
  });

  const v = (entryId: string, value: number | null, now: number | null) => ({ entryId, value, was: null, now });
  const NAMES: Record<string, string> = { b: "Bree", g: "Goblin 2", w: "Wolf", o: "Orc", e: "Elf" };
  const notice = (off: ReturnType<typeof v>[], left: string[] = []) => valuesNotice({ off, left }, (id) => NAMES[id]!);

  test("the notice after Save values says how each row stands, and offers the same numbers again", () => {
    assert.equal(notice([]), null);
    assert.deepEqual(notice([v("b", 12, 17)]), { text: "Bree is at 17 now. You typed 12.", button: "Use 12" });
    assert.deepEqual(notice([v("b", 12, null)]), { text: "Bree has no initiative now. You typed 12.", button: "Use 12" });
    assert.deepEqual(notice([v("b", null, 17)]), { text: "Bree is at 17 now. You cleared the box.", button: "Clear value" });
    assert.deepEqual(notice([v("b", 12, 17), v("g", 9, 15)]), { text: "Bree is at 17 and Goblin 2 at 15 now, not at what you typed.", button: "Use mine" });
    assert.deepEqual(notice([v("b", 12, 17), v("g", 9, 15), v("w", 9, 0)]), { text: "Bree is at 17, Goblin 2 at 15 and Wolf at 0 now, not at what you typed.", button: "Use mine" });
    assert.deepEqual(notice([v("b", 12, 17), v("g", 9, null)]), { text: "Bree and Goblin 2 are not at what you typed.", button: "Use mine" });
    assert.deepEqual(notice([v("b", 1, 2), v("g", 1, 2), v("w", 1, 2), v("o", 1, 2), v("e", 1, 2)]), { text: "Bree, Goblin 2, Wolf and 2 more are not at what you typed.", button: "Use mine" });
    assert.deepEqual(notice([], ["g"]), { text: "Goblin 2 is no longer in the fight." });
    assert.deepEqual(notice([], ["g", "w"]), { text: "Goblin 2 and Wolf are no longer in the fight." });
    assert.deepEqual(notice([v("b", 12, 17)], ["g"]), { text: "Goblin 2 is no longer in the fight. Bree is at 17 now. You typed 12.", button: "Use 12" });
  });

  test("auto initiative's card says it of rows that changed after the press", () => {
    assert.equal(keptWords(rows(["Bree", 17])), "Bree is at 17 now: it changed after you pressed.");
    assert.equal(keptWords(rows(["Bree", null])), "Bree has no initiative now: it changed after you pressed.");
    assert.equal(keptWords(rows(["Bree", 17], ["Wolf", 3])), "Bree is at 17 and Wolf at 3 now: they changed after you pressed.");
    assert.equal(keptWords(rows(["A", 1], ["B", 2], ["C", 3], ["D", 4])), "A, B, C and 1 more are not at these totals: they changed after you pressed.");
  });
});

describe("grouping identical monsters", () => {
  test("rows sharing a groupKey form one group, in table order", () => {
    const entries = [
      entry("pc", { groupKey: undefined }),
      entry("g1", { groupKey: "goblin" }),
      entry("w", { groupKey: "wolf" }),
      entry("g2", { groupKey: "goblin" }),
      entry("x"),
    ];
    assert.deepEqual(groupEntries(entries), [
      { key: "entry:pc", entryIds: ["pc"] },
      { key: "group:goblin", entryIds: ["g1", "g2"] },
      { key: "group:wolf", entryIds: ["w"] },
      { key: "entry:x", entryIds: ["x"] },
    ]);
  });

  test("a player's projection has no group keys, so every row stands alone", () => {
    assert.deepEqual(groupEntries([entry("a"), entry("b")]).map((g) => g.entryIds), [["a"], ["b"]]);
  });

  test("a dragon turtle's row keyed before its SRD id was renamed groups with one added since", () => {
    const entries = [entry("old", { groupKey: "dragon-tur-t-le" }), entry("g1", { groupKey: "goblin" }), entry("new", { groupKey: "dragon-turtle" })];
    assert.deepEqual(groupEntries(entries), [
      { key: "group:dragon-turtle", entryIds: ["old", "new"] },
      { key: "group:goblin", entryIds: ["g1"] },
    ]);
  });
});

describe("dragging ties", () => {
  const table = sortedEntries([
    entry("a", { value: 15, tieOrder: 0 }),
    entry("b", { value: 12, tieOrder: 1 }),
    entry("c", { value: 12, tieOrder: 2 }),
    entry("d", { value: 12, tieOrder: 3 }),
    entry("e", { value: 8, tieOrder: 4 }),
    entry("n1", { value: null, tieOrder: 5 }),
    entry("n2", { value: null, tieOrder: 6 }),
  ]);

  test("a tie run is the rows around one that share its value", () => {
    assert.deepEqual(tieRun(table, 2), { start: 1, end: 4 });
    assert.deepEqual(tieRun(table, 0), { start: 0, end: 1 });
    assert.deepEqual(tieRun(table, 6), { start: 5, end: 7 });
  });

  test("a move within the tie lists only the tie's rows in their new order", () => {
    assert.deepEqual(reorderTie(table, "d", 1), ["d", "b", "c"]);
    assert.deepEqual(reorderTie(table, "b", 3), ["c", "d", "b"]);
    assert.deepEqual(reorderTie(table, "n2", 5), ["n2", "n1"]);
  });

  test("a drag past a different value stops at the edge of the tie", () => {
    assert.deepEqual(reorderTie(table, "d", 0), ["d", "b", "c"]);
    assert.deepEqual(reorderTie(table, "b", 6), ["c", "d", "b"]);
  });

  test("no move, no op", () => {
    assert.equal(reorderTie(table, "c", 2), null);
    assert.equal(reorderTie(table, "a", 3), null);
    assert.equal(reorderTie(table, "missing", 0), null);
  });

  test("the reducer turns the listed order into tieOrder and leaves other ties alone", () => {
    const state = room({
      encounter: { rev: 0, round: 1, activeEntryId: null, entries: table.map((e) => ({ ...e })) },
    });
    const order = reorderTie(table, "d", 1)!;
    const next = apply(state, { t: "encounter.reorder", entryIds: order });
    const sorted = sortedEntries(next.encounter!.entries);
    assert.deepEqual(ids(sorted), ["a", "d", "b", "c", "e", "n1", "n2"]);
    assert.deepEqual(
      sorted.map((e) => e.tieOrder),
      sorted.map((_, i) => i),
    );

    const back = apply(next, { t: "encounter.reorder", entryIds: reorderTie(sorted, "n2", 5)! });
    assert.deepEqual(ids(sortedEntries(back.encounter!.entries)), ["a", "d", "b", "c", "e", "n2", "n1"]);
  });

  test("the drop index counts the other rows above the pointer", () => {
    const mids = [20, 60, 100, 140];
    assert.equal(dropIndex(mids, 0, 10), 0);
    assert.equal(dropIndex(mids, 0, 70), 1);
    assert.equal(dropIndex(mids, 0, 500), 3);
    assert.equal(dropIndex(mids, 3, 50), 1);
    assert.equal(dropIndex(mids, 3, 0), 0);
    assert.equal(dropIndex(mids, 1, 60), 1);
  });

  test("a tied row dragged as far as its tie lets it, onto the last row's middle or the first's, takes that place", () => {
    const mids = [20, 60];
    assert.equal(dropIndex(mids, 0, 60), 1, "down onto the last middle");
    assert.equal(dropIndex(mids, 1, 20), 0, "up onto the first middle");
    assert.equal(dropIndex(mids, 0, 59), 0);
    assert.equal(dropIndex(mids, 1, 21), 1);
  });
});

describe("turn banners", () => {
  const rows = [entry("a"), entry("me"), entry("dead"), entry("b")];
  const mine = (e: InitEntry) => e.id === "me";

  test("your turn when the active row is yours", () => {
    assert.equal(turnStatus({ entries: rows, activeEntryId: "me", mine }), "yours");
  });

  test("never up next: the visible order cannot know about a fogged or hidden row in between", () => {
    // In the player's view "me" follows "a", but a goblin under fog may act between them.
    assert.equal(turnStatus({ entries: rows, activeEntryId: "a", mine }), "none");
    assert.equal(turnStatus({ entries: [entry("me"), entry("a"), entry("b")], activeEntryId: "b", mine }), "none");
  });

  test("nothing when someone else acts, or nobody is active", () => {
    assert.equal(turnStatus({ entries: rows, activeEntryId: "b", mine }), "none");
    assert.equal(turnStatus({ entries: rows, activeEntryId: null, mine }), "none");
    assert.equal(turnStatus({ entries: rows, activeEntryId: "gone", mine }), "none");
  });

  test("a banner fires once per turn, quietly on the first look", () => {
    const enc = (activeEntryId: string, round = 1) => ({ round, activeEntryId });
    const first = turnMark(enc("me"), "yours");
    assert.deepEqual(turnAlert(null, first), { kind: "yours", loud: false });
    assert.equal(turnAlert(first, turnMark(enc("me"), "yours")), null);
    assert.deepEqual(turnAlert(turnMark(enc("b"), "none"), turnMark(enc("me"), "yours")), { kind: "yours", loud: true });
    assert.equal(turnAlert(first, turnMark(enc("b"), "none")), null);

    // The same creature's turn in the next round is a new turn.
    assert.deepEqual(turnAlert(first, turnMark(enc("me", 2), "yours")), { kind: "yours", loud: true });
  });
});

describe("whose turn the strip and the tracker name", () => {
  test("a player's projection says whether the fight started, and the DM's view answers from the active row", () => {
    assert.equal(hasStarted({ activeEntryId: null, started: false }), false);
    assert.equal(hasStarted({ activeEntryId: null, started: true }), true);
    assert.equal(hasStarted({ activeEntryId: null }), false);
    assert.equal(hasStarted({ activeEntryId: "a" }), true);
  });

  test("before Start a player reads not started, never another creature's turn", () => {
    assert.deepEqual(whoseTurn({ dm: false, started: false, activeName: null, yours: false }), { name: "Not started", line: "The fight has not started yet" });
    assert.deepEqual(whoseTurn({ dm: true, started: false, activeName: null, yours: false }), { name: "Not started", line: "Press Start for the first turn" });
    assert.deepEqual(whoseTurn({ dm: false, started: true, activeName: null, yours: false }), { name: "Another creature", line: "Another creature's turn" });
    assert.deepEqual(whoseTurn({ dm: false, started: true, activeName: "Thorn", yours: true }), { name: "Thorn", line: "Your turn" });
    assert.deepEqual(whoseTurn({ dm: true, started: true, activeName: "Goblin 2", yours: false }), { name: "Goblin 2", line: "Goblin 2's turn" });
  });
});

describe("the strip", () => {
  const rows = [entry("a"), entry("b"), entry("dead"), entry("c"), entry("d")];
  const skip = (e: InitEntry) => e.id === "dead";

  test("the active row, then the next few in turn order, wrapping and skipping the defeated", () => {
    const r = upcoming({ entries: rows, activeEntryId: "b", count: 3, fromTop: false, skip });
    assert.equal(r.current?.id, "b");
    assert.deepEqual(ids(r.next), ["c", "d", "a"]);
  });

  test("never lists the active row twice", () => {
    const r = upcoming({ entries: rows.slice(0, 2), activeEntryId: "a", count: 5, fromTop: false, skip });
    assert.deepEqual(ids(r.next), ["b"]);
  });

  test("with no active row, the DM sees who starts and a player sees nobody", () => {
    assert.deepEqual(ids(upcoming({ entries: rows, activeEntryId: null, count: 2, fromTop: true, skip }).next), ["a", "b"]);
    const player = upcoming({ entries: rows, activeEntryId: null, count: 2, fromTop: false, skip });
    assert.equal(player.current, null);
    assert.deepEqual(player.next, []);
  });
});

describe("whose row it is", () => {
  function state(): RoomState {
    const s = room();
    s.characters.c1 = character("c1", { ownerIds: ["p1"], name: "Thorn" });
    s.tokens.pc = token("pc", { kind: "pc", name: "Thorn", actor: { ref: "c1" } });
    s.tokens.familiar = token("familiar", { kind: "npc", name: "Owl", ownerIds: ["p1"] });
    s.tokens.gob = token("gob", { name: "Goblin", number: 2 });
    return s;
  }

  test("through the token, its character, or a character row", () => {
    const s = state();
    assert.equal(ownsEntry(s, "p1", { tokenId: "pc" }), true);
    assert.equal(ownsEntry(s, "p1", { tokenId: "familiar" }), true);
    assert.equal(ownsEntry(s, "p1", { characterId: "c1" }), true);
    assert.equal(ownsEntry(s, "p2", { tokenId: "pc" }), false);
    assert.equal(ownsEntry(s, "p1", { tokenId: "gob" }), false);
    assert.equal(ownsEntry(s, "p1", { tokenId: "missing" }), false);
  });

  test("names come from the view, with numbers for duplicates", () => {
    const s = state();
    assert.equal(entryName(s, { tokenId: "gob" }, new Map()), "Goblin 2");
    assert.equal(entryName(s, { characterId: "c1" }, new Map()), "Thorn");
    assert.equal(entryName(s, { tokenId: "elsewhere" }, new Map()), "Creature on another scene");
    assert.equal(entryName(s, { label: "Lair action" }, new Map()), "Lair action");
  });

  test("a row whose token this view does not hold, and that has no label, is on another scene", () => {
    const s = state();
    assert.equal(onAnotherScene(s, { tokenId: "elsewhere" }), true);
    assert.equal(onAnotherScene(s, { tokenId: "gob" }), false);
    assert.equal(onAnotherScene(s, { tokenId: "elsewhere", label: "Hidden archer" }), false, "the DM's label names it");
    assert.equal(onAnotherScene(s, { label: "Lair action" }), false);
  });

  test("an unknown creature's picture takes the neutral ring, never the ally's (OP-10)", () => {
    const s = state();
    assert.equal(portraitDisposition(s.tokens.elsewhere, onAnotherScene(s, { tokenId: "elsewhere" })), "neutral");
    assert.equal(portraitDisposition(s.tokens.gob, onAnotherScene(s, { tokenId: "gob" })), s.tokens.gob!.disposition);
    assert.equal(portraitDisposition(undefined, onAnotherScene(s, {})), "ally", "a party member with no token here is an ally");
  });

  test("a player adds only their own creatures that are not in the fight", () => {
    const s = state();
    s.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e1", { tokenId: "familiar" })] };
    assert.deepEqual(ownCandidates(s, "p1", "s1", new Map()).map((t) => t.id), ["pc"]);
    assert.deepEqual(ownCandidates(s, "p2", "s1", new Map()), []);
    // The dead take no turn, and the dying roll their death saves on theirs (LP103).
    const actor = s.characters.c1!.actor as { life: string };
    actor.life = "dying";
    assert.equal(ownCandidates(s, "p1", "s1", new Map()).length, 1);
    actor.life = "dead";
    assert.deepEqual(ownCandidates(s, "p1", "s1", new Map()), []);
  });
});

describe("adding tokens", () => {
  function scene(): RoomState {
    const s = room();
    s.tokens.a = token("a", { name: "Goblin", number: 1, x: 1, y: 1 });
    s.tokens.b = token("b", { name: "Goblin", number: 2, x: 30, y: 20 });
    s.tokens.hidden = token("hidden", { name: "Assassin", visibility: "dm", x: 1, y: 2 });
    s.tokens.chest = token("chest", { name: "Chest", kind: "object", x: 2, y: 2 });
    s.tokens.exempt = token("exempt", { name: "Giant", fogExempt: true, x: 30, y: 21 });
    s.tokens.other = token("other", { name: "Rat", sceneId: "s2" });
    s.tokens.dead = token("dead", { name: "Goblin", number: 3, actor: { inline: actor({ life: "dead" }) } });
    return s;
  }

  test("every creature on the scene, but not objects, the dead, other scenes or rows already in", () => {
    const s = scene();
    s.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e", { tokenId: "a" })] };
    assert.deepEqual(addCandidates(s, "s1", "scene", null, new Map()).map((t) => t.id), ["hidden", "exempt", "b"]);
  });

  test("visible only leaves out hidden tokens and tokens withheld under the fog", () => {
    const s = scene();
    s.scenes.s1!.fogEnabled = true;
    // Reveal the top-left tile only: a, hidden and chest stand in it, b and the giant in the dark.
    s.fogTiles["s1:0,0"] = { sceneId: "s1", tx: 0, ty: 0, rev: 0, bits: encodeTile(fullTileBits()) };
    assert.deepEqual(addCandidates(s, "s1", "visible", null, new Map()).map((t) => t.id), ["exempt", "a"]);
    s.scenes.s1!.fogEnabled = false;
    assert.deepEqual(addCandidates(s, "s1", "visible", null, new Map()).map((t) => t.id), ["exempt", "a", "b"]);
  });

  test("visible only reads the fog players get, explored ground included, and the party's sight on a vision scene", () => {
    const s = scene();
    s.scenes.s1!.fogEnabled = true;
    // The DM's own fog reveals nothing, and the party explored the top-left tile.
    s.exploredTiles = { "s1:0,0": { sceneId: "s1", tx: 0, ty: 0, rev: 0, bits: encodeTile(fullTileBits()) } };
    assert.deepEqual(addCandidates(s, "s1", "visible", null, new Map()).map((t) => t.id), ["exempt", "a"]);

    // A dark scene with party vision: Thorn's torch lights the goblin beside it, and the other one stands in the dark.
    s.scenes.s1!.vision = { on: true, light: "dark" };
    s.tokens.pc = token("pc", { kind: "pc", name: "Thorn", ownerIds: ["p1"], x: 3, y: 1, light: { bright: 20, dim: 20 } });
    const dmView = projectState(s, DM, { sceneId: "s1" }) as unknown as RoomState;
    assert.deepEqual(addCandidates(dmView, "s1", "visible", null, new Map()).map((t) => t.id), ["exempt", "a", "pc"]);
  });

  test("on every floor, the creatures of each floor of the scene, each judged visible by its own floor's fog (docs/design/design-v1-floors.md phase 4, 9.4)", () => {
    const s = tower();
    const fogged = (id: string) => (s.scenes[id] = { ...s.scenes[id]!, fogEnabled: true });
    // Upper floor's fog is lifted over its top-left tile, where the goblin stands. The Attic's covers the orc.
    fogged(UPPER);
    fogged(ATTIC);
    s.fogTiles[`${UPPER}:0,0`] = { sceneId: UPPER, tx: 0, ty: 0, rev: 0, bits: encodeTile(fullTileBits()) };
    s.tokens.gob = token("gob", { name: "Goblin", sceneId: UPPER, x: 1, y: 1 });
    s.tokens.orc = token("orc", { name: "Orc", sceneId: ATTIC, x: 1, y: 1 });
    s.tokens.spy = token("spy", { name: "Spy", sceneId: ATTIC, visibility: "dm" });
    s.tokens.rat = token("rat", { name: "Rat", sceneId: CAVE });
    const every = new Set([TOWER, UPPER, ATTIC]);
    const ids = (floors: string | ReadonlySet<string>, mode: "scene" | "visible") => addCandidates(s, floors, mode, null, new Map()).map((t) => t.id);
    assert.deepEqual(ids(every, "scene"), ["bree", "gob", "orc", "spy", "thorn"]);
    assert.deepEqual(ids(every, "visible"), ["bree", "gob", "thorn"]);
    assert.deepEqual(ids(TOWER, "scene"), ["bree", "thorn"]);
    assert.deepEqual(ids(new Set([UPPER]), "visible"), ["gob"]);
    // The selection is offered from any floor in the set, and only there.
    assert.deepEqual(addCandidates(s, every, "selected", "orc", new Map()).map((t) => t.id), ["orc"]);
    assert.deepEqual(addCandidates(s, TOWER, "selected", "orc", new Map()), []);
  });

  test("the selected token, even an object or a dead one", () => {
    const s = scene();
    assert.deepEqual(addCandidates(s, "s1", "selected", "chest", new Map()).map((t) => t.id), ["chest"]);
    assert.deepEqual(addCandidates(s, "s1", "selected", "dead", new Map()).map((t) => t.id), ["dead"]);
    assert.deepEqual(addCandidates(s, "s1", "selected", null, new Map()), []);
  });

  test("large additions are cut into batches the op accepts", () => {
    let n = 0;
    const tokens = Array.from({ length: 205 }, (_, i) => token(`t${i}`));
    const batches = entryBatches(tokens, () => `id${n++}`);
    assert.deepEqual(batches.map((b) => b.length), [100, 100, 5]);
    assert.deepEqual(batches[0]![0], { id: "id0", tokenId: "t0" });
  });

  test("initiative scores fill monster rows that have no value yet", () => {
    const s = scene();
    s.tokens.a!.actor = { inline: actor({ initScore: 12 }) };
    s.tokens.b!.actor = { inline: actor({ initScore: 12 }) };
    s.characters.c1 = character("c1", { actor: actor({ initScore: 15 }) });
    s.tokens.pc = token("pc", { kind: "pc", actor: { ref: "c1" } });
    s.characters.c2 = character("c2", { ownerIds: [], actor: actor({ initScore: 14 }) });
    s.tokens.harbor = token("harbor", { kind: "pc", actor: { ref: "c2" } });
    s.characters.c3 = character("c3", { ownerIds: [], party: true, actor: actor({ initScore: 16 }) });
    s.tokens.ally = token("ally", { kind: "pc", actor: { ref: "c3" } });
    s.tokens.hood = token("hood", { kind: "pc", nameHidden: true, actor: { ref: "c3" } });
    s.tokens.mask = token("mask", { kind: "pc", nameHidden: true, actor: { ref: "c1" } });
    const entries = [
      entry("ea", { tokenId: "a", value: null }),
      entry("eb", { tokenId: "b", value: 9 }),
      entry("epc", { tokenId: "pc", value: null }),
      entry("eharbor", { tokenId: "harbor", value: null }),
      entry("eally", { tokenId: "ally", value: null }),
      entry("ehood", { tokenId: "hood", value: null }),
      entry("emask", { tokenId: "mask", value: null }),
      entry("ehidden", { tokenId: "hidden", value: null }),
    ];
    assert.deepEqual(scoreFills(s, entries), [{ entryId: "ea", value: 12, was: null }, { entryId: "eharbor", value: 14, was: null }, { entryId: "ehood", value: 16, was: null }], "a character of the DM's own as any NPC, one nobody plays under a hidden name, and never one a player rolls for");
  });
});

describe("what a row shows", () => {
  test("HP as the projection sent it", () => {
    assert.deepEqual(hpView({ life: "alive", effects: [], hp: { cur: 5, max: 10, temp: 2 } }), { kind: "exact", cur: 5, max: 10, temp: 2 });
    assert.deepEqual(hpView({ life: "alive", effects: [], hpBar: 0.45 }), { kind: "bar", fraction: 0.45 });
    assert.deepEqual(hpView({ life: "alive", effects: [], hpLabel: "Bloodied" }), { kind: "label", label: "Bloodied" });
    assert.deepEqual(hpView({ life: "alive", effects: [] }), { kind: "none" });
    assert.deepEqual(hpView({ life: "dead", effects: [] }), { kind: "label", label: "Dead" });
    assert.deepEqual(hpView(undefined), { kind: "none" });
  });

  test("roll reminders from effects, unless the DM set one by hand", () => {
    assert.equal(rollReminder({}, [effect("1", { key: "invisible" })]), "adv");
    assert.equal(rollReminder({}, [effect("1", { key: "surprised" })]), "dis");
    assert.equal(rollReminder({}, [effect("1", { key: "stunned" })]), "dis");
    assert.equal(rollReminder({}, [effect("1", { key: "invisible" }), effect("2", { key: "surprised" })]), undefined);
    assert.equal(rollReminder({ advantage: "adv" }, [effect("1", { key: "surprised" })]), "adv");
    assert.equal(rollReminder({}, undefined), undefined);
  });
});

describe("log prompts", () => {
  const event = (id: string, data: LogEntry["data"]): LogEntry => ({ id, at: "2026-10-12T20:00:00.000Z", kind: "event", ...(data ? { data } : {}) });

  test("a concentration check, but not the notice that concentration ended", () => {
    assert.deepEqual(concentrationPrompt(event("1:0", { type: "concentration", characterId: "c1", dc: 12 })), {
      logId: "1:0",
      about: { characterId: "c1" },
      dc: 12,
    });
    assert.deepEqual(concentrationPrompt(event("2:0", { type: "concentration", tokenId: "t1" })), { logId: "2:0", about: { tokenId: "t1" } });
    assert.deepEqual(concentrationPrompt(event("2:1", { type: "concentration", tokenId: "t1", characterId: "c1", dc: 10 })), { logId: "2:1", about: { tokenId: "t1", characterId: "c1" }, dc: 10 });
    assert.equal(concentrationPrompt(event("3:0", { type: "concentration", characterId: "c1", ended: true, spell: "Bless" })), null);
    assert.equal(concentrationPrompt(event("4:0", { type: "encounter", action: "start" })), null);
  });

  test("the owner answers, or the DM for creatures no player owns", () => {
    const s = room();
    s.characters.c1 = character("c1", { ownerIds: ["p1"] });
    s.tokens.gob = token("gob");
    const pc = { logId: "1", about: { characterId: "c1" } };
    const monster = { logId: "2", about: { tokenId: "gob" } };
    assert.equal(answersPrompt(s, { memberId: "p1", role: "player" }, pc), true);
    assert.equal(answersPrompt(s, { memberId: "p2", role: "player" }, pc), false);
    assert.equal(answersPrompt(s, DM, pc), false);
    assert.equal(answersPrompt(s, DM, monster), true);
    assert.equal(answersPrompt(s, { memberId: "p1", role: "player" }, monster), false);
  });

  test("a creature owned by a DM, or by a member who left, is the DM's to answer for", () => {
    const s = room();
    s.characters.c1 = character("c1", { ownerIds: [] });
    s.tokens.hood = token("hood", { kind: "pc", actor: { ref: "c1" }, ownerIds: ["dm1"] });
    const prompt = { logId: "1", about: { tokenId: "hood", characterId: "c1" } };
    assert.equal(answersPrompt(s, DM, prompt), true, "a token a DM owns");
    s.tokens.hood.ownerIds = [];
    s.characters.c1.ownerIds = ["gone"];
    assert.equal(answersPrompt(s, DM, prompt), true, "a character of a member who left");
    s.characters.c1.ownerIds = ["dm1", "p1"];
    assert.equal(answersPrompt(s, DM, prompt), false, "a player beside the DM");
    assert.equal(playerOwnedEntry(s, { characterId: "c1" }), true);
    s.characters.c1.ownerIds = ["dm1"];
    assert.equal(playerOwnedEntry(s, { characterId: "c1" }), false);
  });

  test("one of a borrower and the DM answers for a creature lent by its token, whichever scenes the token, the players and the DM are on", () => {
    const korvath = character("korvath", { ownerIds: [], actor: actor({ effects: [effect("conc", { key: "concentrating" })] }) });
    const creatures: Record<string, Partial<Token>> = {
      "a character of the DM's own": { actor: { ref: "korvath" } },
      "a creature of its own": { actor: { inline: korvath.actor } },
    };
    const borrower = { memberId: "p2", role: "player" } as const;
    for (const [what, over] of Object.entries(creatures)) {
      for (const [stands, dmViews, answers] of [["s1", "s1", "p2"], ["s1", "s2", "p2"], ["s2", "s2", "dm1"], ["s2", "s1", "dm1"]] as const) {
        const state = room({ characters: { korvath }, tokens: { lent: token("lent", { kind: "npc", sceneId: stands, ownerIds: ["p2"], ...over }) } });
        const hurt = apply(state, { t: "actor.hp", target: { tokenId: "lent" }, change: { kind: "damage", amount: 4 } }, DM);
        const asked = [DM, borrower, P1].filter((who) => {
          const view = projectState(hurt, who, { sceneId: dmViews }) as unknown as RoomState;
          return view.log.some((line) => {
            const prompt = concentrationPrompt(line);
            return prompt !== null && answersPrompt(view, who, prompt);
          });
        });
        assert.deepEqual(asked.map((who) => who.memberId), [answers], `${what} on ${stands}, the DM views ${dmViews}`);
        for (const who of [borrower, P1]) assert.equal(JSON.stringify(projectState(hurt, who, { sceneId: null }).log).includes('"asks"'), false, "a player's copy does not say");
      }
    }
  });

  test("a check for a borrowed creature on another scene waits until its concentration ends, the creature is gone or the DM shows the scene", () => {
    const lent = token("lent", { kind: "npc", sceneId: "s2", ownerIds: ["p2"], actor: { inline: actor({ hp: { cur: 40, max: 40, temp: 0 }, effects: [effect("conc", { key: "concentrating" })] }) } });
    const hurt = apply(room({ tokens: { lent } }), { t: "actor.hp", target: { tokenId: "lent" }, change: { kind: "damage", amount: 4 } }, DM);
    const held = (state: RoomState, sceneId: string) => projectState(state, DM, { sceneId }) as unknown as RoomState;
    const away = held(hurt, "s1");
    assert.equal(away.tokens.lent, undefined);
    const prompts = away.log.flatMap((line) => concentrationPrompt(line) ?? []);
    assert.equal(prompts.length, 1);
    const open = (view: RoomState, who: Viewer = DM) => openChecks([prompts[0]!.logId], view, view.log, who).filter((p) => p.logId === prompts[0]!.logId).length;
    assert.equal(open(away), 1, "the card stays");
    assert.equal(open(held(hurt, "s2")), 1, "and on its scene");
    assert.equal(open(away, { memberId: "p2", role: "player" }), 0, "a player answers for what their copy holds");
    const target = { tokenId: "lent" };
    const after = (op: ClientOp) => apply(hurt, op, DM, 9);
    const ends: ClientOp[] = [{ t: "actor.effect.remove", target, effectId: "conc" }, { t: "actor.hp", target, change: { kind: "damage", amount: 90 } }, { t: "token.delete", tokenId: "lent" }];
    for (const op of ends) for (const sceneId of ["s1", "s2"]) assert.equal(open(held(after(op), sceneId)), 0, `${op.t}, the DM on ${sceneId}`);
    const going = after({ t: "token.delete", tokenId: "lent" });
    assert.deepEqual(held(going, "s1").log.flatMap((line) => concentrationPrompt(line) ?? []), [], "a check for a creature that is gone asks nobody");
    assert.equal(open(held(after({ t: "actor.hp", target, change: { kind: "damage", amount: 1 } }), "s1")), 1, "another hit ends nothing");
    assert.equal(open(held(after({ t: "token.update", ...target, patch: { sceneId: "s1" } }), "s2")), 1, "nor does its move to another scene");
    assert.equal(open({ ...away, log: [] }), 0, "a check goes with its line");
  });

  test("a character's check outlives its token, and goes with the character", () => {
    const thorn = character("thorn", { ownerIds: [], actor: actor({ effects: [effect("conc", { key: "concentrating" })] }) });
    const before = room({ characters: { thorn }, tokens: { hood: token("hood", { kind: "npc", sceneId: "s2", actor: { ref: "thorn" } }) } });
    const hurt = apply(before, { t: "actor.hp", target: { tokenId: "hood" }, change: { kind: "damage", amount: 4 } }, DM);
    const deleted = apply(hurt, { t: "token.delete", tokenId: "hood" }, DM, 9);
    for (const sceneId of ["s1", "s2"]) {
      const held = (state: RoomState) => projectState(state, DM, { sceneId }) as unknown as RoomState;
      const asked = ({ log }: RoomState) => log.flatMap((line) => concentrationPrompt(line) ?? []);
      const open = (view: RoomState) => openChecks(held(hurt).log.map((line) => line.id), view, view.log, DM).length;
      // The device may first read the line once the token is gone.
      const together = held(deleted);
      assert.equal(asked(together).length, 1, `together, the DM on ${sceneId}`);
      assert.equal(open(together), 1);
      const gone = held(apply(deleted, { t: "character.delete", characterId: "thorn" }, DM, 10));
      assert.deepEqual(asked(gone), []);
      assert.equal(open(gone), 0, "the character deleted too");
    }
  });

  test("the DM answers a check its players do not read, and one while the players' screens are paused", () => {
    const thorn = (over: object) => room({ characters: { thorn: character("thorn", { ownerIds: [], actor: actor({ effects: [effect("conc", { key: "concentrating", ...over })] }) }) }, tokens: { lent: token("lent", { kind: "npc", ownerIds: ["p2"], actor: { ref: "thorn" } }) } });
    const lit = thorn({});
    const paused = { ...lit, meta: { ...lit.meta, view: { ...lit.meta.view, blackout: true } } };
    for (const [state, asks] of [[lit, "pc"], [thorn({ hiddenFromPlayers: true }), "dm"], [paused, "dm"]] as const) {
      const hurt = apply(state, { t: "actor.hp", target: { tokenId: "lent" }, change: { kind: "damage", amount: 4 } }, DM);
      assert.deepEqual(hurt.log.flatMap((line) => concentrationPrompt(line)?.asks ?? []), [asks]);
    }
  });

  test("a line about a token and its character reads by the character where the view lacks the token", () => {
    const s = room();
    s.characters.c1 = character("c1", { ownerIds: ["p1"], actor: actor({ effects: [effect("conc", { key: "concentrating" })] }) });
    s.tokens.hood = token("hood", { kind: "pc", actor: { ref: "c1" }, nameHidden: true });
    const about = { tokenId: "hood", characterId: "c1" };
    assert.deepEqual(lineTarget(s, about), { tokenId: "hood" });
    const away = { ...s, tokens: {} };
    assert.deepEqual(lineTarget(away, about), { characterId: "c1" });
    assert.equal(answersPrompt(away, { memberId: "p1", role: "player" }, { about }), true, "its player, once the token is deleted");
    assert.equal(answersPrompt(away, { memberId: "p2", role: "player" }, { about }), false);
    away.characters = { c1: { ...s.characters.c1, ownerIds: [] } };
    assert.equal(answersPrompt(away, DM, { about }), true, "the DM, on another scene");
    assert.deepEqual(lineTarget(away, { tokenId: "hood" }), { tokenId: "hood" }, "a token the line gives no character of");
    assert.deepEqual(lineTarget({ ...away, characters: {} }, about), { tokenId: "hood" }, "a character the view does not hold");
  });

  test("expired effects become notices", () => {
    assert.deepEqual(expiryNotice(event("5:1", { type: "effect", tokenId: "t1", key: "blessed", action: "expire" })), {
      logId: "5:1",
      about: { tokenId: "t1" },
      key: "blessed",
    });
    assert.equal(expiryNotice(event("5:2", { type: "effect", tokenId: "t1", key: "blessed", action: "add" })), null);
  });
});

describe("the initiative strip's rows", () => {
  test("the DM sees who acts and who comes next, and a player only who acts", () => {
    const entries = sortedEntries([entry("a", { value: 20 }), entry("b", { value: 15, tieOrder: 1 }), entry("c", { value: 10, tieOrder: 2 })]);
    const skip = () => false;
    const dm = stripRows({ dm: true, entries, activeEntryId: "a", count: 3, skip });
    assert.deepEqual([dm.current?.id, ids(dm.next)], ["a", ["b", "c"]]);
    const player = stripRows({ dm: false, entries, activeEntryId: "a", count: 3, skip });
    assert.deepEqual([player.current?.id, ids(player.next)], ["a", []]);
    // Before Start, or while a creature the player cannot see acts, a player's strip names nobody.
    assert.deepEqual(stripRows({ dm: false, entries, activeEntryId: null, count: 3, skip }), { current: null, next: [] });
    assert.deepEqual(ids(stripRows({ dm: true, entries, activeEntryId: null, count: 2, skip }).next), ["a", "b"]);
  });
});

describe("the turn a press ends", () => {
  const at = (activeEntryId: string | null, ...pending: ClientOp[]) => ({
    view: { encounter: { rev: 0, round: 2, activeEntryId, entries: [] } },
    pending: pending.map((op) => ({ op })),
  });
  const turn = (entry: string | null, round = 2) => ({ entry, round });

  test("names the turn on screen by row and round, or none before the first", () => {
    assert.deepEqual(turnOp("encounter.next", at("a")), { t: "encounter.next", from: turn("a") });
    assert.deepEqual(turnOp("encounter.prev", at("b")), { t: "encounter.prev", from: turn("b") });
    assert.deepEqual(turnOp("encounter.next", at(null)), { t: "encounter.next", from: turn(null) });
    assert.deepEqual(turnOp("encounter.next", { view: { encounter: null }, pending: [] }), { t: "encounter.next", from: turn(null, 1) });
    assert.deepEqual(turnOp("encounter.next", { view: null, pending: [] }), { t: "encounter.next", from: turn(null, 1) });
  });

  test("a second press while the first waits repeats it, so a double tap moves the turn once", () => {
    // The first press already shows the goblin's turn on this device.
    assert.deepEqual(turnOp("encounter.next", at("goblin", { t: "encounter.next", from: turn("ayla") })), { t: "encounter.next", from: turn("ayla") });
    assert.deepEqual(turnOp("encounter.prev", at("ayla", { t: "encounter.prev", from: turn("goblin") })), { t: "encounter.prev", from: turn("goblin") });
    // A lone combatant's next turn has the same row, so the round tells the press apart.
    assert.deepEqual(turnOp("encounter.next", at("solo", { t: "encounter.next", from: turn("solo", 1) })), { t: "encounter.next", from: turn("solo", 1) });
    // Other ops in between do not part the two presses.
    assert.deepEqual(turnOp("encounter.next", at("goblin", { t: "encounter.next", from: turn("ayla") }, { t: "token.move", tokenId: "t", x: 1, y: 1 })), { t: "encounter.next", from: turn("ayla") });
  });

  test("a press of the other kind is a change of mind, so it ends the turn on screen", () => {
    assert.deepEqual(turnOp("encounter.prev", at("goblin", { t: "encounter.next", from: turn("ayla") })), { t: "encounter.prev", from: turn("goblin") });
    assert.deepEqual(turnOp("encounter.next", at("ayla", { t: "encounter.next", from: turn("ayla") }, { t: "encounter.prev", from: turn("goblin") })), { t: "encounter.next", from: turn("ayla") });
    // A press stored before the field, or sent by an older page, names no turn to repeat.
    assert.deepEqual(turnOp("encounter.next", at("goblin", { t: "encounter.next" })), { t: "encounter.next", from: turn("goblin") });
  });
});

describe("a player's own row acting out of their view", () => {
  test("shows them neither End Turn nor Your turn", () => {
    for (const hide of ["row", "scene"] as const) {
      const state = room({
        characters: { c1: character("c1", { ownerIds: ["p1"] }) },
        tokens: { pc: token("pc", { kind: "pc", actor: { ref: "c1" } }), g1: token("g1") },
        encounter: { rev: 0, round: 1, activeEntryId: "e-pc", entries: [entry("e-pc", { tokenId: "pc", value: 15, hidden: hide === "row" }), entry("e-g1", { tokenId: "g1", value: 10 })] },
      });
      if (hide === "scene") state.tokens.pc!.sceneId = "s2";
      const view = projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState;
      const encounter = view.encounter!;
      assert.equal(encounter.activeEntryId, null, hide);
      assert.equal(turnStatus({ entries: encounter.entries, activeEntryId: encounter.activeEntryId, mine: (e) => ownsEntry(view, "p1", e) }), "none", hide);
      // The press the page would send names no turn of the player's, so the server's answer moves nothing.
      assert.deepEqual(turnOp("encounter.next", { view, pending: [] }).from, { entry: null, round: 1 });
    }
  });
});

describe("a hidden creature revealed on its turn", () => {
  test("players read another creature's turn while it stands in the fog, and its name once it walks into view", () => {
    let state = room({
      characters: { c1: character("c1", { ownerIds: ["p1"] }) },
      tokens: { pc: token("pc", { kind: "pc", actor: { ref: "c1" }, x: 1, y: 1 }), lurker: token("lurker", { name: "Lurker", x: 20, y: 20, visibility: "dm" }) },
    });
    state.scenes.s1!.fogEnabled = true;
    reveal(state, "s1", { x: 0, y: 0, w: 6, h: 6 });
    const line = () => {
      const view = projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState;
      const encounter = view.encounter!;
      const active = encounter.entries.find((e) => e.id === encounter.activeEntryId);
      return whoseTurn({ dm: false, started: hasStarted(encounter), activeName: active ? entryName(view, active, new Map()) : null, yours: false }).line;
    };
    state = apply(state, { t: "encounter.start", entries: [{ id: "e-pc", tokenId: "pc", value: 20 }, { id: "e-l", tokenId: "lurker", value: 10 }] });
    state = apply(state, { t: "encounter.next" }, DM, 2);
    state = apply(state, { t: "encounter.next" }, DM, 3);
    assert.equal(state.tokens.lurker!.visibility, "all", "revealed");
    assert.equal(line(), "Another creature's turn");
    state = apply(state, { t: "token.move", tokenId: "lurker", x: 3, y: 3 }, DM, 4);
    assert.equal(line(), "Lurker's turn");
  });
});

describe("the turn controls' foot on a phone", () => {
  test("stands under the order while 200 px of the page stay over it at its highest, and where the round goes over the buttons it needs a line more", () => {
    // 200 over it, 25 for its frame, 16 under it, 72 for the round, its clock and whose turn it is.
    assert.equal(turnFootFits({ height: 313, width: 288, under: 16 }), true);
    assert.equal(turnFootFits({ height: 312, width: 288, under: 16 }), false);
    assert.equal(turnFootFits({ height: 313, width: 288, under: 34 }), false, "a home bar's strip counts");
    // Two lines: 52 more.
    assert.equal(turnFootFits({ height: 365, width: 287, under: 16 }), true);
    assert.equal(turnFootFits({ height: 364, width: 287, under: 16 }), false);
  });
});

describe("the round header's form (docs/design/design-v1-combat-flow.md 3.1)", () => {
  // The sheet's header: 56 px in full, 49 compact (4 px of pane padding, the 44 px row and its border), over 58 px rows.
  const sheet = { fullHeader: 56, compactHeader: 49, row: 58, width: 300, compactNeed: 0 };

  test("full and sticky from the full header and two standard rows, compact from the compact header and two, and scrolling with the list below that", () => {
    const forms = [0, 120, 164, 165, 171, 172, 223, 400].map((px) => [px, roundHeaderForm({ ...sheet, scroller: px })]);
    assert.deepEqual(forms, [
      [0, "static"],
      [120, "static"],
      [164, "static"],
      [165, "compact"],
      [171, "compact"],
      [172, "full"],
      [223, "full"],
      [400, "full"],
    ]);
  });

  test("the compact form never cuts the round: where its row needs more than the header's width, the header shows in full and scrolls with the list (FU30-ROUND-COMPACT)", () => {
    // 320 x 568 at 130%: "Round 1", Previous and Next need 214 px of the row's 212.
    const narrow = { ...sheet, width: 212, compactNeed: 214.3 };
    assert.deepEqual([164, 165, 171, 172].map((px) => roundHeaderForm({ ...narrow, scroller: px })), ["static", "static", "static", "full"]);
    assert.equal(roundHeaderForm({ ...narrow, compactNeed: 212, scroller: 165 }), "compact", "a row just wide enough");
    assert.equal(roundHeaderForm({ ...narrow, compactNeed: 0, scroller: 165 }), "compact", "before the compact row has shown");
  });

  test("the side panel's taller header and padding ask for more room, and taller standard rows for more again", () => {
    const side = { fullHeader: 68, compactHeader: 61, row: 58, width: 300, compactNeed: 0 };
    assert.equal(roundHeaderForm({ ...side, scroller: 176 }), "static");
    assert.equal(roundHeaderForm({ ...side, scroller: 177 }), "compact");
    assert.equal(roundHeaderForm({ ...side, scroller: 184 }), "full");
    assert.equal(roundHeaderForm({ ...sheet, row: 70, scroller: 196 }), "full");
    assert.equal(roundHeaderForm({ ...sheet, row: 70, scroller: 195 }), "compact");
  });

  test("at the least room each form needs, every scroll offset across a whole row interval shows a whole standard row under the stuck header (SOL-05)", () => {
    for (const row of [58, 66]) {
      for (const gap of [0, 8]) {
        const room = { ...sheet, row: row + gap };
        for (const [scroller, header] of [
          [room.fullHeader + 2 * room.row, room.fullHeader],
          [room.compactHeader + 2 * room.row, room.compactHeader],
        ] as const) {
          assert.notEqual(roundHeaderForm({ ...room, scroller }), "static");
          // Rows from the list's top at i * (row + gap), scrolled by `offset`, seen between the header's bottom and the scroller's.
          for (let offset = 0; offset <= room.row; offset += 0.5) {
            const whole = Array.from({ length: 12 }, (_, i) => i * room.row - offset).some((top) => top >= 0 && top + row <= scroller - header);
            assert.ok(whole, `no whole row at offset ${offset} with ${row} px rows and a ${gap} px gap in ${scroller} px under ${header}`);
          }
        }
      }
    }
  });
});

describe("the AC a row shows (docs/design/design-v1-combat-flow.md 3.3)", () => {
  test("whatever AC the viewer's copy holds, above 0, alive, and with HP to show", () => {
    assert.equal(rowAc(actor({ ac: 15 })), 15);
    assert.equal(rowAc({ life: "alive", effects: [], hpLabel: "Healthy" }), null, "a player's copy of a monster holds no AC");
    assert.equal(rowAc(actor({ ac: 0 })), null);
    assert.equal(rowAc(actor({ ac: 15, life: "dead" })), null, "a corpse's AC answers nothing");
    assert.equal(rowAc(actor({ ac: 15, hp: { cur: 0, max: 0, temp: 0 } })), null, "a creature at max HP 0");
    assert.equal(rowAc(actor({ ac: 13 }), { kind: "object", companion: { of: "c1", turn: "none" } }), null, "an effect");
    assert.equal(rowAc(actor({ ac: 13 }), { kind: "npc", companion: { of: "c1", turn: "shared" } }), 13, "a creature companion");
    assert.equal(rowAc(undefined), null);
  });
});

describe("companions in the tracker (docs/design/design-v1-combat-flow.md 3.6.7)", () => {
  /** Bree (p1) with a spirit listed under her, a weapon not listed, and an owl with its own turn, and Cy's (p2) character. */
  function party(): RoomState {
    const state = room({ characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }), cy: character("cy", { name: "Cy", ownerIds: ["p2"] }) } });
    state.tokens.bt = token("bt", { kind: "pc", name: "Bree", actor: { ref: "bree" }, ownerIds: ["p1"], x: 1, y: 1 });
    state.tokens.ws = token("ws", { kind: "npc", name: "Wildfire Spirit", ownerIds: ["p1"], companion: { of: "bree", turn: "shared" }, x: 2, y: 1 });
    state.tokens.ash = token("ash", { kind: "npc", name: "Ash Imp", ownerIds: ["p1"], companion: { of: "bree", turn: "shared" }, x: 3, y: 1 });
    state.tokens.sw = token("sw", { kind: "object", name: "Spiritual Weapon", ownerIds: ["p1"], companion: { of: "bree", turn: "none" }, x: 4, y: 1 });
    state.tokens.owl = token("owl", { kind: "npc", name: "Owl", ownerIds: ["p1"], companion: { of: "bree", turn: "own" }, x: 5, y: 1 });
    state.tokens.far = token("far", { kind: "npc", name: "Far Spirit", sceneId: "s2", ownerIds: ["p1"], companion: { of: "bree", turn: "shared" } });
    state.tokens.cyc = token("cyc", { kind: "npc", name: "Cy's hawk", ownerIds: ["p2"], companion: { of: "cy", turn: "shared" }, x: 6, y: 1 });
    return state;
  }

  test("Everyone here, Visible to players, Selected token, Join the fight and the group's Add to the fight leave out companions on their character's turn", () => {
    const state = party();
    for (const mode of ["scene", "visible"] as const) {
      const ids = addCandidates(state, "s1", mode, null, new Map()).map((t) => t.id);
      assert.ok(ids.includes("owl"), mode);
      for (const id of ["ws", "ash", "sw", "cyc"]) assert.ok(!ids.includes(id), `${mode} ${id}`);
    }
    assert.deepEqual(addCandidates(state, "s1", "selected", "ws", new Map()), []);
    assert.deepEqual(addCandidates(state, "s1", "selected", "owl", new Map()).map((t) => t.id), ["owl"]);
    assert.deepEqual(ownCandidates(state, "p1", "s1", new Map()).map((t) => t.id).sort(), ["bt", "owl"]);
    const all = Object.values(state.tokens);
    assert.deepEqual(fightCandidates(all, null).map((t) => t.id).sort(), ["bt", "owl"]);
    const ops = fightOps(all, null, () => "n");
    assert.ok(ops.every((op) => op.t !== "encounter.start" || op.entries.every((e) => !["ws", "ash", "sw", "cyc", "far"].includes(e.tokenId ?? ""))));
  });

  test("a row nests the shared companions of its token's character, by name, only those in the view", () => {
    const state = party();
    // The DM's view holds the tokens of the scene in view, so the spirit left on s2 is not in it.
    const dm = projectState(state, DM, { sceneId: "s1" }) as unknown as RoomState;
    assert.deepEqual(nestedCompanions(dm, { tokenId: "bt" }, new Map()).map((t) => t.id), ["ash", "ws"], "by name and shared only");
    assert.deepEqual(nestedCompanions(dm, { characterId: "bree" }, new Map()).map((t) => t.id), ["ash", "ws"], "a row with no token, by its character");
    assert.deepEqual(nestedCompanions(dm, { tokenId: "bt", characterId: "cy" }, new Map()).map((t) => t.id), ["ash", "ws"], "a mixed row nests its token's character's only");
    assert.deepEqual(nestedCompanions(dm, { tokenId: "owl" }, new Map()), [], "a token with its own actor has no character");
    assert.deepEqual(nestedCompanions(dm, { tokenId: "gone" }, new Map()), []);
    const p2 = projectState(state, { memberId: "p2", role: "player" }, { sceneId: "s1" }) as unknown as RoomState;
    assert.deepEqual(nestedCompanions(p2, { tokenId: "bt" }, new Map()).map((t) => t.id), ["ash", "ws"], "another player sees a party member's companions nested");
    state.tokens.ws = { ...state.tokens.ws!, visibility: "dm" };
    const hidden = projectState(state, { memberId: "p2", role: "player" }, { sceneId: "s1" }) as unknown as RoomState;
    assert.deepEqual(nestedCompanions(hidden, { tokenId: "bt" }, new Map()).map((t) => t.id), ["ash"], "one they cannot see is not nested");
  });
});

describe("what a player's order may leave out", () => {
  test("each choice of Initiative order players see has its own words, with no count and nothing about what is hidden now", () => {
    assert.equal(orderHelpText("party"), "The party shows from the start. Other creatures join the list on their first turn, if you can see them.");
    assert.equal(orderHelpText("allies"), "The party and its allies show from the start. Other creatures join the list on their first turn, if you can see them.");
    assert.equal(orderHelpText("all"), "Creatures you can't see stay off the list.");
    for (const reveal of ORDER_REVEALS) assert.doesNotMatch(orderHelpText(reveal), /\d|[\u2014;]/, reveal);
  });
});

describe("the DM's tag on a row players do not see yet (docs/design/design-v1-combat-flow.md 11)", () => {
  function fight(): RoomState {
    const state = room();
    state.meta.settings.playersSeeOrder = "party";
    state.tokens.pc1 = token("pc1", { kind: "pc", ownerIds: ["p1"] });
    state.tokens.gob = token("gob");
    state.tokens.guard = token("guard", { kind: "npc", disposition: "ally" });
    state.tokens.away = token("away", { sceneId: "s2" });
    state.encounter = {
      rev: 0,
      round: 1,
      activeEntryId: null,
      entries: [entry("r-pc", { tokenId: "pc1", value: 20 }), entry("r-gob", { tokenId: "gob", value: 15, tieOrder: 1 }), entry("r-guard", { tokenId: "guard", value: 12, tieOrder: 2 }), entry("r-lair", { label: "Lair", value: 10, tieOrder: 3 })],
    };
    return state;
  }
  const tagged = (state: RoomState) => state.encounter!.entries.filter((e) => secretUntilItsTurn(state, e)).map((e) => e.id);

  test("shows on every row the setting keeps from players, and leaves each as its turn comes", () => {
    let state = fight();
    assert.deepEqual(tagged(state), ["r-gob", "r-guard", "r-lair"]);
    state = apply(state, { t: "encounter.next" }, DM, 1);
    state = apply(state, { t: "encounter.next" }, DM, 2);
    assert.deepEqual(tagged(state), ["r-guard", "r-lair"], "the goblin acting, and after it");
    state = apply(state, { t: "encounter.next" }, DM, 3);
    assert.deepEqual(tagged(state), ["r-lair"]);
  });

  test("follows the choice, says nothing for a row whose token is on another scene, and reads in plain words", () => {
    const state = fight();
    state.meta.settings.playersSeeOrder = "allies";
    assert.deepEqual(tagged(state), ["r-gob", "r-lair"]);
    state.meta.settings.playersSeeOrder = "all";
    assert.deepEqual(tagged(state), []);
    delete state.meta.settings.playersSeeOrder;
    assert.deepEqual(tagged(state), [], "a room from before the setting shows players every row");
    const dmView = projectState({ ...fight(), encounter: { ...fight().encounter!, entries: [entry("r-away", { tokenId: "away" })] } }, DM, { sceneId: "s1" }) as unknown as RoomState;
    assert.equal(secretUntilItsTurn(dmView, dmView.encounter!.entries[0]!), false);
    // Never that its turn shows it: a creature under fog stays unseen through its turn. The tag stands alone on a phone, which shows no tooltip.
    assert.equal(SECRET_ROW.label, "Turn not shown");
    assert.match(SECRET_ROW.help, /yet, .*first turn comes, if they can see the creature then/);
    assert.doesNotMatch(`${SECRET_ROW.label} ${SECRET_ROW.help}`, /[—;]/);
  });
});

describe("one Initiative row a creature (LP52B-INIT-ROWS, D-261128-039, 040)", () => {
  /** Shade, a player character, with Shade A on s2 and Shade B here on s1, beside a goblin. */
  function shade(): RoomState {
    const s = room();
    s.characters.shade = character("shade", { name: "Shade", ownerIds: ["p1"] });
    s.tokens.sa = token("sa", { name: "Shade", kind: "pc", ownerIds: ["p1"], actor: { ref: "shade" }, sceneId: "s2" });
    s.tokens.sb = token("sb", { name: "Shade", kind: "pc", ownerIds: ["p1"], actor: { ref: "shade" }, x: 5, y: 5 });
    s.tokens.gob = token("gob", { name: "Goblin", x: 1, y: 1 });
    return s;
  }
  const ids = (tokens: readonly { id: string }[]) => tokens.map((t) => t.id);

  test("a creature shown by two tokens is offered once, by the token every player can see, else the first in order", () => {
    const s = shade();
    s.tokens.sa = { ...s.tokens.sa!, sceneId: "s1", x: 9, y: 9 };
    assert.deepEqual(ids(addCandidates(s, "s1", "scene", null, new Map())), ["gob", "sa"], "Everyone here (2): the first of Shade's two");
    s.tokens.sa = { ...s.tokens.sa, visibility: "dm" };
    assert.deepEqual(ids(addCandidates(s, "s1", "scene", null, new Map())), ["gob", "sb"], "Shade A is hidden, so Shade B stands for her");
    assert.deepEqual(ids(addCandidates(s, "s1", "visible", null, new Map())), ["gob", "sb"]);
    assert.deepEqual(ids(ownCandidates(s, "p1", "s1", new Map())), ["sb"], "Shade's player gets one Add Shade, for the token the server takes");
    s.tokens.sb = { ...s.tokens.sb!, visibility: "dm" };
    const owned = projectState(s, P1, { sceneId: "s1" }) as unknown as RoomState;
    assert.equal(owned.tokens.sb?.visibility, "dm", "a player's copy holds their own hidden creature");
    assert.deepEqual(ownCandidates(owned, "p1", "s1", new Map()), [], "with both hidden none is offered, since the server takes no hidden row from a player");
    s.tokens.sb = { ...s.tokens.sb, visibility: "all" };
    const both = [s.tokens.sa, s.tokens.sb!, s.tokens.gob!];
    assert.deepEqual(ids(fightCandidates(both, null, (e) => creatureKey(s, e))), ["sb", "gob"], "the group's Add to the fight");
    const ops = fightOps(both, null, () => "n", undefined, (e) => creatureKey(s, e));
    assert.deepEqual(ops, [{ t: "encounter.start", entries: [{ id: "n", tokenId: "sb" }, { id: "n", tokenId: "gob" }] }]);
  });

  test("of a creature's two selected tokens the one players see joins, before one under the fog that shows more openly whose it is", () => {
    const s = shade();
    s.scenes.s1!.fogEnabled = true;
    s.fogTiles["s1:0,0"] = { sceneId: "s1", tx: 0, ty: 0, rev: 0, bits: encodeTile(fullTileBits()) };
    s.characters.shade = { ...s.characters.shade!, ownerIds: [] };
    s.tokens.sa = { ...s.tokens.sa!, sceneId: "s1", ownerIds: [], x: 40, y: 40 };
    s.tokens.sb = { ...s.tokens.sb!, ownerIds: [], nameHidden: true, publicName: "Masked guard" };
    const both = [s.tokens.sa, s.tokens.sb];
    const creatureOf = (e: Parameters<typeof creatureKey>[1]) => creatureKey(s, e);
    const openness = (t: { id: string }) => tokenOpenness(s, s.tokens[t.id]!);
    const seen = (t: { id: string }) => playersSee(s, s.tokens[t.id]!);
    assert.deepEqual([seen(s.tokens.sa), seen(s.tokens.sb)], [false, true]);
    assert.deepEqual(ids(fightCandidates(both, null, creatureOf, openness, seen)), ["sb"]);
    assert.deepEqual(fightOps(both, null, () => "n", undefined, creatureOf, openness, seen), [{ t: "encounter.start", entries: [{ id: "n", tokenId: "sb" }] }]);
    assert.deepEqual(ids(addCandidates(s, "s1", "scene", null, new Map())).filter((id) => id !== "gob"), ["sb"], "as Everyone here picks");
    s.scenes.s1!.fogEnabled = false;
    assert.deepEqual(ids(fightCandidates(both, null, creatureOf, openness, seen)), ["sa"], "with both in view the one that shows its name");
  });

  test("a creature with an open token and one that hides its name joins by the open one, unless players see only the other", () => {
    const s = shade();
    s.tokens.sa = { ...s.tokens.sa!, sceneId: "s1", x: 9, y: 9, nameHidden: true, publicName: "Masked guard" };
    const offered = () => [
      ids(addCandidates(s, "s1", "scene", null, new Map())),
      ids(ownCandidates(projectState(s, P1, { sceneId: "s1" }) as unknown as RoomState, "p1", "s1", new Map())),
      ids(fightCandidates([s.tokens.sa!, s.tokens.sb!], null, (e) => creatureKey(s, e), (t) => tokenOpenness(s, s.tokens[t.id]!))),
    ];
    assert.deepEqual(offered(), [["gob", "sb"], ["sb"], ["sb"]]);
    s.tokens.sb = { ...s.tokens.sb!, visibility: "dm" };
    assert.deepEqual(offered(), [["gob", "sa"], ["sa"], ["sa"]]);
    // Out of the party neither says whose it is, and the one that shows a name of its own joins.
    s.tokens.sb = { ...s.tokens.sb, visibility: "all" };
    s.characters.shade = { ...s.characters.shade!, ownerIds: [] };
    assert.deepEqual([offered()[0], offered()[2]], [["gob", "sb"], ["sb"]]);
  });

  test("with Shade A's row, Shade B is offered nowhere: on Shade B's scene, after a reload and on another floor", () => {
    const s = shade();
    s.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-sa", { tokenId: "sa" })] };
    // The DM's copy of s1 lacks Shade A, so only the row's projected creature says she is in the fight.
    const dm = projectState(s, DM, { sceneId: "s1" }) as unknown as RoomState;
    assert.equal(dm.tokens.sa, undefined);
    for (const mode of ["scene", "visible"] as const) assert.deepEqual(ids(addCandidates(dm, "s1", mode, null, new Map())), ["gob"], mode);
    assert.deepEqual(addCandidates(dm, "s1", "selected", "sb", new Map()), [], "nor as the selected token");
    const view = (e: Parameters<typeof creatureKey>[1]) => creatureKey(dm, e);
    assert.deepEqual(ids(fightCandidates([dm.tokens.sb!, dm.tokens.gob!], dm.encounter, view)), ["gob"]);
    // A row still on its way names no creature and is read off the copy, as the store's fightAhead hands it on.
    assert.deepEqual(ids(fightCandidates([dm.tokens.sb!, dm.tokens.gob!], { entries: [{ tokenId: "sb" }] }, view)), ["gob"]);
    // Rows read by their token alone, as before, would offer Shade B again.
    assert.deepEqual(ids(fightCandidates([dm.tokens.sb!, dm.tokens.gob!], dm.encounter, (e) => creatureKey({ tokens: {} }, e))), ["sb", "gob"]);

    // Upper floor holds Shade A and the DM shows the Ground floor: the copy holds both floors, and Shade is still one creature.
    const t = tower();
    t.characters.shade = s.characters.shade!;
    t.tokens.sa = { ...s.tokens.sa!, sceneId: UPPER };
    t.tokens.sb = { ...s.tokens.sb!, sceneId: TOWER };
    t.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-sa", { tokenId: "sa" })] };
    const ground = projectState(t, DM, { sceneId: TOWER }) as unknown as RoomState;
    assert.deepEqual(ids(addCandidates(ground, TOWER, "scene", null, new Map())), ["bree", "thorn"]);
    assert.deepEqual(ids(addCandidates(ground, new Set([TOWER, UPPER, ATTIC]), "scene", null, new Map())), ["bree", "thorn"]);
  });

  test("a character row counts as its creature, and a player's own copy reads its rows off the tokens it holds", () => {
    const s = shade();
    s.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-shade", { characterId: "shade" })] };
    assert.deepEqual(ids(addCandidates(s, "s1", "scene", null, new Map())), ["gob"]);
    s.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-sb", { tokenId: "sb" })] };
    const mine = projectState(s, P1, { sceneId: "s1" }) as unknown as RoomState;
    assert.ok(mine.encounter!.entries.every((e) => !("creature" in e)));
    assert.deepEqual(ownCandidates(mine, "p1", "s1", new Map()), [], "Add Shade goes once Shade has a row");
  });

  test("the server's refusal reads as its toast word for word, with no Not saved. before it (D-261128-045)", () => {
    const s = shade();
    assert.equal(refusalText("forbidden", alreadyFighting(s, "character:shade", false)), "Shade is already in the fight.");
    assert.equal(refusalText("forbidden", alreadyFighting(s, "token:gob", false)), "That creature is already in the fight.");
    assert.equal(refusalText("forbidden", alreadyFighting(s, "character:shade", true)), "Shade is already in the fight, so no one was added. Press again to add the rest.");
  });

  test("after a refused batch the second press offers the rest: the row the refusal named is in the copy by then", () => {
    const s = shade();
    // A stale device sent Shade B with the goblin after Shade A's row, and the server refused both. The copy now holds the row.
    s.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e-sa", { tokenId: "sa" })] };
    const dm = projectState(s, DM, { sceneId: "s1" }) as unknown as RoomState;
    const again = fightOps([dm.tokens.sb!, dm.tokens.gob!], dm.encounter, () => "n2", undefined, (e) => creatureKey(dm, e));
    assert.deepEqual(again, [{ t: "encounter.add", entries: [{ id: "n2", tokenId: "gob" }] }]);
  });
});

describe("the turn chip's words", () => {
  test("before the first turn the DM's instruction is the description, never the name", () => {
    assert.deepEqual(trackerWords({ round: 1, line: "Press Start for the first turn", onFloor: "", dm: true, started: false }), {
      name: "Initiative, round 1. Not started. Open the tracker.",
      hint: "Press Start for the first turn.",
    });
  });

  test("otherwise the name holds the line and there is no description", () => {
    assert.deepEqual(trackerWords({ round: 1, line: "The fight has not started yet", onFloor: "", dm: false, started: false }), {
      name: "Initiative, round 1. The fight has not started yet. Open the tracker.",
      hint: undefined,
    });
    assert.deepEqual(trackerWords({ round: 3, line: "Vex's turn", onFloor: " on Attic", dm: true, started: true }), {
      name: "Initiative, round 3. Vex's turn on Attic. Open the tracker.",
      hint: undefined,
    });
  });
});

describe("which changes of the tracker's rows hold back a press", () => {
  const moved = (was: string[], now: string[]) => rowsMoved(was, now);

  test("a creature that joins at the end holds none back", () => {
    assert.equal(moved(trackerRowKeys(["a", "b"], 0), trackerRowKeys(["a", "b", "c"], 0)), false);
  });

  test("nor does a new order of the same creatures", () => {
    assert.equal(moved(trackerRowKeys(["a", "b"], 2), trackerRowKeys(["b", "a"], 2)), false);
  });

  test("a creature that leaves does, and so does a row pulled up as options over it shut", () => {
    assert.equal(moved(trackerRowKeys(["a", "b"], 0), trackerRowKeys(["b"], 0)), true);
    assert.equal(moved(trackerRowKeys(["a", "b"], 0), trackerRowKeys(["a", "b"], 1)), true);
  });
});
