import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { EditPart } from "#shared/editParts.ts";
import { editExpect, editValue, type EditTarget } from "#shared/edits.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { canApply, CHANGED_SINCE } from "#shared/permissions.ts";
import type { Op } from "#shared/protocol.ts";
import { actor, character, DM, room } from "#shared/testutil.ts";
import { UndoTable } from "./undoTesting.ts";

/**
 * Undo and redo of saves that say what they were made from (shared/edits.ts),
 * with a second DM who writes in between: an undo never puts an older text
 * over a newer one, and a save made after an undo is judged by the text the
 * undo left.
 */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const block = (text: string) => [{ id: "abcdefghijkl", text }];

const EDITS: { name: string; target: EditTarget; part: EditPart; value(text: string): unknown; op(text: string, expect: object): Op }[] = [
  {
    name: "a page",
    target: { t: "journal.update", pageId: "page" },
    part: "blocks",
    value: block,
    op: (text, expect) => ({ t: "journal.update", pageId: "page", patch: { blocks: block(text) }, expect }),
  },
  {
    name: "a card's notes",
    target: { t: "character.update", characterId: "bree" },
    part: "actor.notes",
    value: (text) => text,
    op: (text, expect) => ({ t: "character.update", characterId: "bree", patch: { actor: { notes: text } }, expect }),
  },
];

const start = (): RoomState =>
  room({
    characters: { bree: character("bree", { name: "Bree", actor: actor({ notes: "one" }) }) },
    journal: { page: { id: "page", rev: 0, title: "The cellar", access: "all", blocks: block("one") } },
  });

for (const edit of EDITS) {
  describe(`undo and redo of a save of ${edit.name}`, () => {
    /** A window: what it opened with, and its save, judged as the room judges one that arrives. */
    const open = (t: UndoTable) => ({ expect: editExpect(t.state, edit.target, [edit.part]) });
    const save = (t: UndoTable, who: Viewer, text: string, window = open(t)): string => {
      const op = edit.op(text, window.expect);
      const allowed = canApply(op, who, t.state, { canUseAsset: () => true });
      return allowed.ok ? t.play(who, op) : allowed.message;
    };
    const holds = (t: UndoTable, text: string) => assert.deepEqual(editValue(t.state, edit.target, edit.part), edit.value(text));

    test("the text comes back, and goes again with redo", () => {
      const t = new UndoTable(start());
      assert.equal(save(t, DM, "two"), "ok");
      assert.equal(t.undo(DM, "setup"), "ok");
      holds(t, "one");
      assert.equal(t.redo(DM, "setup"), "ok");
      holds(t, "two");
    });

    test("another DM wrote since: undo is refused and their text stays", () => {
      const t = new UndoTable(start());
      save(t, DM, "two");
      assert.equal(save(t, DM2, "three"), "ok");
      assert.equal(t.undo(DM, "setup"), CHANGED_SINCE);
      holds(t, "three");
      assert.equal(t.undo(DM2, "setup"), "ok");
      holds(t, "two");
    });

    test("another DM wrote after an undo: redo is refused and their text stays", () => {
      const t = new UndoTable(start());
      save(t, DM, "two");
      t.undo(DM, "setup");
      assert.equal(save(t, DM2, "three"), "ok");
      assert.equal(t.redo(DM, "setup"), CHANGED_SINCE);
      holds(t, "three");
    });

    test("a window opened before another DM's undo is stale, and one opened after it is not", () => {
      const t = new UndoTable(start());
      save(t, DM2, "two");
      const before = open(t);
      t.undo(DM2, "setup");
      assert.notEqual(save(t, DM, "three", before), "ok");
      holds(t, "one");
      assert.equal(save(t, DM, "three"), "ok");
      holds(t, "three");
    });

    test("a window whose text an undo and a redo brought back is not stale", () => {
      const t = new UndoTable(start());
      save(t, DM2, "two");
      const window = open(t);
      t.undo(DM2, "setup");
      t.redo(DM2, "setup");
      assert.equal(save(t, DM, "three", window), "ok");
      assert.equal(t.undo(DM, "setup"), "ok");
      holds(t, "two");
    });
  });
}
