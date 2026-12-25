import { page, PageElement, PageInput, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { ClientOp } from "#shared/protocol.ts";
import { blockLines } from "../monsters/draft.ts";
import { unsavedText } from "./kept.ts";
import { Server, START, Window } from "./testing.ts";

/** The editors that take a dialog of their own and save through the edits this device keeps, over a room someone else changes while they are open (testing.ts). */

const { createElement } = await import("react");
const { button, clear, draw, words, write } = await import("./drawing.testing.ts");
const { MonsterEditor } = await import("../monsters/MonsterEditor.tsx");

afterEach(clear);
Object.assign(PageElement.prototype, { scrollIntoView() {} });

/** The field its label names, by the label's `for`. */
const field = (label: string) => {
  const id = page.querySelectorAll("label").find((l) => l.textContent === label)?.getAttribute("for");
  return page.querySelectorAll("input").find((i) => (id ? i.getAttribute("id") === id : i.getAttribute("aria-label") === label)) as PageInput;
};
const alerts = () => page.querySelectorAll('[role="alert"]').map((e) => e.textContent).filter((t) => t !== "");
const figures = () => page.querySelectorAll("figure").map((f) => f.textContent);

describe("a stat block's editor", () => {
  /** The room's Dire Wolf or Bree's Owl in its editor, and whether the editor is still open. */
  async function editing(w: Window, which: "monster" | "block") {
    const { monsters, companionBlocks } = w.server.state;
    const [m1, owl] = [monsters.m1!, companionBlocks.owl!];
    let closed: "cancel" | "saved" | null = null;
    const base = which === "monster" ? { monster: m1, initial: blockLines(m1 as never) } : { monster: null, initial: blockLines(owl), block: { character: { id: "bree", name: "Bree" }, existing: owl } };
    const go = await draw(w, () => createElement(MonsterEditor, { ...base, onClose: () => void (closed = "cancel"), onSaved: () => void (closed = "saved") }));
    return { closed: () => closed, go };
  }
  const change = async (w: Window, patch: Record<string, unknown>, which: "monster" | "block") => {
    w.server.change((which === "monster" ? { t: "monster.update", monsterId: "m1", patch } : { t: "companionBlock.update", blockId: "owl", patch }) as ClientOp);
    w.hear();
    await settled();
  };
  const NAME = { monster: "This monster", block: "This stat block" };

  for (const which of ["monster", "block"] as const) {
    const now = (w: Window) => (which === "monster" ? w.server.state.monsters.m1! : w.server.state.companionBlocks.owl!);

    test(`of a ${which} says that another line was changed, and saves both`, async () => {
      const w = new Window(new Server());
      const e = await editing(w, which);
      await write(field("AC"), "17");
      field("AC").blur();
      await settled();
      assert.deepEqual(words(), []);
      await change(w, { languages: "Sylvan" }, which);
      assert.deepEqual(words(), [`${NAME[which]} has changed. Saving keeps those changes and adds yours.`]);
      await pointer(button("Save")!);
      assert.deepEqual(w.sent.map((op) => (op as { patch?: object }).patch), [{ ac: 17 }]);
      w.answerAll();
      await settled();
      assert.deepEqual([now(w).ac, now(w).languages, e.closed()], [17, "Sylvan", "saved"]);
    });

    test(`of a ${which} shows both versions of a line both changed, goes back to the fields and saves the choice`, async () => {
      const w = new Window(new Server());
      const e = await editing(w, which);
      await write(field("AC"), "17");
      field("AC").blur();
      await change(w, { ac: 15, languages: "Sylvan" }, which);
      assert.deepEqual(words(), [`${NAME[which]} has changed where you changed it: AC. Save shows both versions to choose from.`]);
      await pointer(button("Save")!);
      assert.deepEqual([w.sent.length, e.closed(), figures()], [0, null, ["In the room15", "Yours17"]]);
      await pointer(button("Back to editing")!);
      assert.equal(field("AC").value, "17", "the fields hold what was typed");
      await pointer(button("Save")!);
      await pointer(button("Use yours")!);
      w.answerAll();
      await settled();
      assert.deepEqual([now(w).ac, now(w).languages, e.closed(), w.says()], [17, "Sylvan", "saved", []]);
    });
  }

  test("of a block met by a change on its way stays open with both versions", async () => {
    const w = new Window(new Server());
    const e = await editing(w, "block");
    await write(field("AC"), "17");
    await pointer(button("Save")!);
    assert.equal(w.waiting.length, 1);
    w.server.change({ t: "companionBlock.update", blockId: "owl", patch: { ac: 15 } });
    w.answerAll();
    await settled();
    assert.deepEqual([e.closed(), figures(), w.says(), w.device.items.size], [null, ["In the room15", "Yours17"], [], 0]);
    await pointer(button("Discard yours")!);
    await pointer(button("Discard yours")!, { at: performance.now() + 2_000 });
    await settled();
    assert.deepEqual([w.sent.length, w.server.state.companionBlocks.owl!.ac, e.closed()], [1, 15, "cancel"]);
  });

  test("of a block refused for another reason says why over the fields", async () => {
    const w = new Window(new Server());
    const e = await editing(w, "block");
    await write(field("AC"), "17");
    await pointer(button("Save")!);
    w.server.refuses = "this room is full";
    w.answerAll();
    await settled();
    assert.deepEqual([e.closed(), alerts(), field("AC").value], [null, ["Not saved.This room is full."], "17"]);
  });

  test("closed before the refusal leaves the lines with its writer", async () => {
    for (const which of ["monster", "block"] as const) {
      const w = new Window(new Server());
      const e = await editing(w, which);
      await write(field("AC"), "17");
      await pointer(button("Save")!);
      if (which === "block") {
        assert.equal(e.closed(), null, "it waits for the answer");
        await pointer(button("Cancel")!);
        assert.deepEqual(w.says().splice(0), ["The stat block is still saving."]);
      }
      assert.ok(e.closed());
      await e.go();
      await change(w, {}, which);
      w.server.change((which === "monster" ? { t: "monster.update", monsterId: "m1", patch: { ac: 15 } } : { t: "companionBlock.update", blockId: "owl", patch: { ac: 15 } }) as ClientOp);
      w.answerAll();
      assert.equal(w.unsaved().length, 1);
      assert.deepEqual(w.unsaved()[0]!.parts, { ac: { base: which === "monster" ? 14 : 11, mine: 17 } });
      assert.equal(w.says().at(-1), unsavedText(w.unsaved()));
    }
  });
});
