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
const { JournalEditor } = await import("../journal/JournalEditor.tsx");

afterEach(clear);
Object.assign(PageElement.prototype, { scrollIntoView() {} });

/** The field its label names, by the label's `for`. */
const field = (label: string) => {
  const id = page.querySelectorAll("label").find((l) => l.textContent === label)?.getAttribute("for");
  return [...page.querySelectorAll("input"), ...page.querySelectorAll("textarea")].find((i) => (id ? i.getAttribute("id") === id : i.getAttribute("aria-label") === label)) as PageInput;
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

describe("a journal page's editor", () => {
  async function editing(w: Window) {
    let closed: "cancel" | "saved" | null = null;
    const opened = w.server.state.journal.crypt!;
    const go = await draw(w, () => createElement(JournalEditor, { page: opened, folders: [], onClose: () => void (closed = "cancel"), onSaved: () => void (closed = "saved") }));
    return { closed: () => closed, go };
  }
  const change = async (w: Window, patch: Record<string, unknown>) => {
    w.server.change({ t: "journal.update", pageId: "crypt", patch } as ClientOp);
    w.hear();
    await settled();
  };
  const now = (w: Window) => w.server.state.journal.crypt!;
  const secret = { id: "block2block2", text: "Behind the altar.", secret: true as const };
  const start = { id: "block1block1", text: START };

  test("says that another paragraph and the folder were changed, and saves all of it", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), START.replace("one", "ONE"));
    assert.deepEqual(words(), []);
    await change(w, { folder: "Act 1", blocks: [{ ...start, text: START.replace("three", "THREE") }, secret, { id: "block3block3", text: "A third block." }] });
    assert.deepEqual(words(), ["This page has changed. Saving keeps those changes and adds yours."]);
    assert.equal(field("Text 1").value, START.replace("one", "ONE"), "nothing moves under the hand");
    await pointer(button("Save")!);
    assert.deepEqual(w.sent.map((op) => Object.keys((op as { patch: object }).patch)), [["blocks"]]);
    w.answerAll();
    await settled();
    assert.deepEqual(now(w).blocks.map((b) => b.text), ["ONE\ntwo\nTHREE", "Behind the altar.", "A third block."]);
    assert.deepEqual([now(w).folder, now(w).blocks[1]!.secret, e.closed()], ["Act 1", { revealed: false }, "saved"]);
  });

  test("shows both versions of a paragraph both changed, and Back to editing finds what was typed", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), "one\nmine\nthree");
    await write(field("Title"), "The old crypt");
    await change(w, { blocks: [{ ...start, text: "one\ntheirs\nthree" }, secret] });
    assert.deepEqual(words(), ["This page has changed where you changed it: Text. Save shows both versions to choose from."]);
    await pointer(button("Save")!);
    assert.deepEqual([w.sent.length, e.closed(), figures()], [0, null, ["In the roomonetheirsthreeSecret: Behind the altar.", "YoursoneminethreeSecret: Behind the altar."]]);
    await pointer(button("Back to editing")!);
    assert.deepEqual([field("Text 1").value, field("Title").value], ["one\nmine\nthree", "The old crypt"]);
    await pointer(button("Save")!);
    await pointer(button("Keep both")!);
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).title, now(w).blocks[0]!.text, e.closed()], ["The old crypt", "one\ntheirs\nmine\nthree", "saved"]);
  });

  test("asks about a title and a reader both changed, though the room would take the newest", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Title"), "Mine");
    await change(w, { title: "Theirs", access: "all" });
    assert.deepEqual(words(), ["This page has changed where you changed it: Title. Save shows both versions to choose from."]);
    await pointer(button("Save")!);
    assert.deepEqual([w.sent.length, figures()], [0, ["In the roomTheirs", "YoursMine"]]);
    await pointer(button("Use yours")!);
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).title, now(w).access, e.closed()], ["Mine", "all", "saved"]);
  });

  test("met by a change on its way stays open with both versions", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), "one\nmine\nthree");
    await pointer(button("Save")!);
    assert.equal(w.waiting.length, 1);
    w.server.change({ t: "journal.update", pageId: "crypt", patch: { blocks: [{ ...start, text: "one\ntheirs\nthree" }, secret] } });
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).blocks[0]!.text, e.closed(), figures().length, w.device.items.size], ["one\ntheirs\nthree", null, 2, 0]);
  });

  test("of a page deleted meanwhile keeps the text and says so", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), "one\nmine\nthree");
    w.server.change({ t: "journal.delete", pageId: "crypt" });
    w.hear();
    await settled();
    await pointer(button("Save")!);
    w.answerAll();
    await settled();
    assert.deepEqual([e.closed(), alerts(), field("Text 1").value], [null, ["Not saved. The page was deleted, or the player it is for left the room, while you edited. Your text is still here."], "one\nmine\nthree"]);
  });

  test("closed before the refusal leaves the page's text with its writer", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), "one\nmine\nthree");
    await pointer(button("Save")!);
    await pointer(button("Close")!);
    assert.deepEqual([w.says().splice(0).length, e.closed()], [1, "cancel"]);
    await e.go();
    w.server.change({ t: "journal.update", pageId: "crypt", patch: { blocks: [{ ...start, text: "one\ntheirs\nthree" }, secret] } });
    w.answerAll();
    assert.equal(w.unsaved().length, 1);
    assert.deepEqual([w.unsaved()[0]!.name, w.says().at(-1)], ["Journal page The crypt", unsavedText(w.unsaved())]);
  });
});
