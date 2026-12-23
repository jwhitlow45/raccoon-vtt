import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, RoomState, Token } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { actor, character, DM, member, room, scene, token } from "#shared/testutil.ts";
import { UndoTable } from "./undoTesting.ts";

/*
 * "Players see HP as" on a token an undo or a redo puts back (undoDm.ts
 * dmPoseRestore): as it was, but in words where it did nothing as the step
 * was made and counts now, since another DM changed its character meanwhile.
 * And the starting score of a row an undo or a redo puts back.
 */

const DM2 = { memberId: "dm2", role: "dm" as const };
const hood = (over: Partial<Token> = {}) => token("hood", { kind: "pc", name: "Korvath", actor: { ref: "korvath" }, hpVisibility: "exact", ...over });

function table(korvath: Partial<Character>, tokens: Token[]): UndoTable {
  return new UndoTable(
    room({
      members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1") },
      scenes: { s1: scene("s1"), s2: scene("s2") },
      characters: { korvath: character("korvath", { name: "Korvath", ownerIds: [], ...korvath }) },
      tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
    }) as RoomState,
  );
}
const remove: Op = { t: "token.delete", tokenId: "hood" };
const party = (on: boolean): Op => ({ t: "character.update", characterId: "korvath", patch: { party: on } });
const name = (nameHidden: boolean): Op => ({ t: "token.update", tokenId: "hood", patch: { nameHidden } });
const play = (t: UndoTable, who: typeof DM2 | typeof DM, ...ops: Op[]) => ops.forEach((op) => assert.equal(t.play(who, op), "ok", op.t));
/** What each kind of step is undone from: a deletion is play, a change of a token's name and a character's deletion are setup. */
const setup = "setup" as const;
const seen = (t: UndoTable) => t.state.tokens.hood?.hpVisibility;

describe("a deleted token an undo puts back", () => {
  test("comes back in words when its character left the party since", () => {
    const t = table({ party: true }, [hood()]);
    play(t, DM, remove);
    play(t, DM2, party(false));
    assert.equal(t.undo(DM), "ok");
    assert.equal(seen(t), "label");
  });

  test("keeps the setting where nothing changed, where its character stays in the party, and where it counted all along", () => {
    for (const [what, start, meanwhile] of [
      ["the party's", { party: true }, []],
      ["the DM's own", {}, []],
      ["the DM's own, in the party for a while", {}, [party(true), party(false)]],
    ] as [string, Partial<Character>, Op[]][]) {
      const t = table(start, [hood()]);
      play(t, DM, remove);
      play(t, DM2, ...meanwhile);
      assert.equal(t.undo(DM), "ok");
      assert.equal(seen(t), "exact", what);
    }
  });

  test("keeps it on one that hid its name, whoever its character is by now", () => {
    const t = table({ party: true }, [hood({ nameHidden: true })]);
    play(t, DM, remove);
    play(t, DM2, party(false));
    assert.equal(t.undo(DM), "ok");
    assert.equal(seen(t), "exact");
  });

  test("comes back with its deleted character as they were", () => {
    const t = table({ party: true }, [hood()]);
    play(t, DM, { t: "character.delete", characterId: "korvath" });
    assert.equal(t.state.tokens.hood, undefined);
    assert.equal(t.undo(DM, setup), "ok");
    assert.equal(seen(t), "exact");
  });
});

describe("a name shown and hidden again by undo and redo", () => {
  test("gives back what each state held", () => {
    const t = table({ party: true }, [hood({ nameHidden: true })]);
    play(t, DM, name(false));
    assert.equal(t.undo(DM, setup), "ok");
    assert.deepEqual([t.state.tokens.hood!.nameHidden, seen(t)], [true, "exact"], "the DM's pick for the hidden name");
    assert.equal(t.redo(DM, setup), "ok");
    assert.deepEqual([t.state.tokens.hood!.nameHidden, seen(t)], [false, "exact"]);
  });

  test("a hide taken back and made again ends in words", () => {
    const t = table({ party: true }, [hood()]);
    play(t, DM, name(true));
    assert.equal(seen(t), "label");
    assert.equal(t.undo(DM, setup), "ok");
    assert.equal(seen(t), "exact");
    assert.equal(t.redo(DM, setup), "ok");
    assert.equal(seen(t), "label");
  });
});

test("an undo and a redo of a fight's start, an added row and a removed one give back the score each took", () => {
  const cases: [string, Partial<Character>, Partial<Token>, number | null][] = [
    ["the DM's own", {}, {}, 13],
    ["an ally nobody plays, its name hidden", { party: true }, { nameHidden: true }, 13],
    ["a player's hero, its name hidden", { ownerIds: ["p1"] }, { nameHidden: true }, null],
  ];
  const row = { id: "row", tokenId: "hood" };
  const lair = { id: "lair", label: "Lair", value: 20 };
  const start = (...entries: object[]) => ({ t: "encounter.start", entries }) as Op;
  for (const [what, whose, over, score] of cases) {
    for (const [how, before, op, after] of [
      ["started", [], start(row), score],
      ["added", [start(lair)], { t: "encounter.add", entries: [row] } as Op, score],
      ["removed", [start(lair, row)], { t: "encounter.remove", entryIds: ["row"] } as Op, undefined],
    ] as [string, Op[], Op, number | null | undefined][]) {
      const t = table({ actor: actor({ initScore: 13 }), ...whose }, [hood(over)]);
      t.state = { ...t.state, meta: { ...t.state.meta, settings: { ...t.state.meta.settings, monsterInitScore: true } } };
      const value = () => t.state.encounter?.entries.find((e) => e.id === "row")?.value;
      play(t, DM, ...before, op);
      assert.equal(value(), after, `${what}, ${how}`);
      assert.equal(t.undo(DM), "ok");
      assert.equal(value(), how === "removed" ? score : undefined, `${what}, ${how} and undone`);
      assert.equal(t.redo(DM), "ok");
      assert.equal(value(), after, `${what}, ${how} again`);
    }
  }
});

test("a move of a token whose setting the DM picked since keeps the pick on its undo", () => {
  const t = table({ party: true }, [hood({ nameHidden: false, x: 1, y: 1 })]);
  play(t, DM, { t: "token.move", tokenId: "hood", x: 4, y: 4 });
  play(t, DM2, name(true), { t: "token.update", tokenId: "hood", patch: { hpVisibility: "bar" } });
  assert.equal(t.undo(DM), "ok");
  assert.deepEqual([t.state.tokens.hood!.x, seen(t)], [1, "bar"]);
});
