import { page, PageElement, PageInput, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { ClientOp } from "#shared/protocol.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { blockLines } from "../monsters/draft.ts";
import { settleEdit, unsavedText } from "./kept.ts";
import { Server, START, Window } from "./testing.ts";

/** The editors that take a dialog of their own and save through the edits this device keeps, over a room someone else changes while they are open (testing.ts). */

const { createElement } = await import("react");
const { button, clear, draw, words, write } = await import("./drawing.testing.ts");
const { MonsterEditor } = await import("../monsters/MonsterEditor.tsx");
const { JournalEditor } = await import("../journal/JournalEditor.tsx");
const { default: MakerDialog } = await import("../sound/music/MakerDialog.tsx");
const { draftOf, makerSlot, openMaker } = await import("../sound/music/open.ts");

afterEach(clear);
Object.assign(PageElement.prototype, { scrollIntoView() {} });

/** The field its label names, by the label's `for`. */
const field = (label: string) => {
  const id = page.querySelectorAll("label").find((l) => l.textContent === label)?.getAttribute("for");
  return [...page.querySelectorAll("input"), ...page.querySelectorAll("textarea")].find((i) => (id ? i.getAttribute("id") === id : i.getAttribute("aria-label") === label)) as PageInput;
};
const buttonNamed = (label: string) => page.querySelectorAll("button").find((b) => b.getAttribute("aria-label")?.startsWith(label))!;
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
    assert.deepEqual([e.closed(), figures(), w.says(), w.device.items.size], [null, ["In the room15", "Yours17"], [], 1]);
    await pointer(button("Discard yours")!);
    await pointer(button("Discard yours")!, { at: performance.now() + 2_000 });
    await settled();
    assert.deepEqual([w.sent.length, w.server.state.companionBlocks.owl!.ac, e.closed(), w.device.items.size], [1, 15, "cancel", 0]);
  });

  test("of a block refused for another reason says why over the fields", async () => {
    const w = new Window(new Server());
    const e = await editing(w, "block");
    await write(field("AC"), "17");
    await pointer(button("Save")!);
    w.server.refuses = "this room is full";
    w.answerAll();
    await settled();
    assert.deepEqual([e.closed(), alerts(), field("AC").value], [null, ["Not saved. This room is full."], "17"]);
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

describe("a new stat block's editor", () => {
  /** An editor for a new monster of the room or a new block of Bree's, with its name and AC typed in and Save pressed. */
  async function saving(w: Window, which: "monster" | "block") {
    let closed: string | null = null;
    const keeper = which === "block" ? { block: { character: { id: "bree", name: "Bree" }, existing: null } } : {};
    const go = await draw(w, () => createElement(MonsterEditor, { monster: null, initial: emptyStatBlock(), ...keeper, onClose: () => void (closed = "cancel"), onSaved: (id) => void (closed = id) }));
    await write(field("Name"), "Moss Owl");
    await write(field("AC"), "17");
    field("AC").blur();
    await pointer(button("Save")!);
    assert.deepEqual([w.waiting.length, closed], [1, null], "it waits for the answer");
    return { closed: () => closed, go };
  }
  const made = (w: Window, which: "monster" | "block") => Object.values((which === "monster" ? w.server.state.monsters : w.server.state.companionBlocks) ?? {}).filter((m) => m.name === "Moss Owl");

  for (const which of ["monster", "block"] as const) {
    test(`of a ${which} keeps all that was typed as the room refuses it, says why, and saves it once there is room`, async () => {
      const w = new Window(new Server());
      const e = await saving(w, which);
      w.server.refuses = "this room is full";
      w.answerAll();
      await settled();
      assert.deepEqual([e.closed(), alerts(), field("Name").value, field("AC").value], [null, ["Not saved. This room is full."], "Moss Owl", "17"]);
      w.server.refuses = null;
      await pointer(button("Save")!);
      w.answerAll();
      await settled();
      assert.deepEqual([made(w, which).map((m) => [m.id, m.ac]), w.says()], [[[e.closed(), 17]], []]);
    });

    test(`of a ${which} closed before the answer says that it is still saving, and later that it was not`, async () => {
      const w = new Window(new Server());
      const e = await saving(w, which);
      await pointer(button("Cancel")!);
      assert.deepEqual([e.closed(), w.says().splice(0)], ["cancel", ["The stat block is still saving."]]);
      await e.go();
      w.server.refuses = "this room is full";
      w.answerAll();
      assert.deepEqual([w.says().at(-1), w.unsaved()[0]!.why], [unsavedText(w.unsaved()), "Not saved. This room is full."]);
      w.server.refuses = null;
      settleEdit(w.kept, w, w.unsaved()[0]!, "mine");
      w.answerAll();
      assert.deepEqual([made(w, which).map((m) => m.ac), w.unsaved()], [[17], []]);
    });

    test(`of a ${which} whose answer was lost closes where the room has it, and makes no second one`, async () => {
      const w = new Window(new Server());
      const e = await saving(w, which);
      w.loseAnswer();
      await settled();
      assert.deepEqual([made(w, which).length, w.sent.length], [1, 1]);
      assert.equal(e.closed(), made(w, which)[0]!.id);
    });
  }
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
    assert.ok(page.querySelectorAll("p").some((p) => p.textContent.endsWith("Everyone can read this page now. Saving shows them what you wrote.")));
    const now0 = performance.now();
    await pointer(button("Use yours")!, { at: now0 });
    assert.equal(w.sent.length, 0, "nobody has read that yet");
    await pointer(button("Use yours")!, { at: now0 + 600 });
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).title, now(w).access, e.closed()], ["Mine", "all", "saved"]);
  });

  test("on a page shared meanwhile says who would read what was written, and saves it only once that stood there", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), `${START}\nmine`);
    await pointer(button("Save")!);
    w.server.change({ t: "journal.update", pageId: "crypt", patch: { access: "all" } });
    w.answerAll();
    await settled();
    const shows = "Everyone can read this page now. Saving shows them what you wrote.";
    assert.deepEqual([now(w).blocks[0]!.text, e.closed(), alerts()], [START, null, [`Not saved. ${shows}`]]);
    assert.deepEqual(words(), [`This page has changed. Saving keeps those changes and adds yours. ${shows}`]);
    await pointer(button("Save")!);
    assert.deepEqual([w.sent.length, now(w).blocks[0]!.text], [1, START], "nobody has read that yet");
    await new Promise((done) => setTimeout(done, 600));
    await pointer(button("Save")!);
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).blocks[0]!.text, now(w).access, e.closed()], [`${START}\nmine`, "all", "saved"]);
  });

  test("on a page shared meanwhile says so in its field too, and DM only then takes it back with the text", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    const readers = () => [...page.querySelectorAll("input")].filter((i) => (i as PageInput).type === "radio") as PageInput[];
    const reads = () => readers().find((r) => r.checked)?.closest("label")?.textContent;
    await change(w, { access: "all" });
    assert.deepEqual([reads(), words()], ["Everyone", ["This page has changed. Saving keeps those changes and adds yours."]]);
    await write(field("Text 1"), `${START}\nmine`);
    await pointer(readers().find((r) => r.closest("label")?.textContent === "DM only")!);
    assert.deepEqual([reads(), words()], ["DM only", []], "the person has said who reads it");
    await pointer(button("Save")!);
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).blocks[0]!.text, now(w).access, e.closed(), w.sent.length], [`${START}\nmine`, "dm", "saved", 1]);
  });

  test("still asks before it throws the text away as another DM shares the page, which changes nothing of the answer", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Text 1"), `${START}\nmine`);
    await pointer(button("Cancel")!);
    assert.ok(button("Discard"));
    await change(w, { access: "all" });
    assert.ok(button("Discard"));
    await pointer(button("Discard")!, { at: performance.now() + 2_000 });
    assert.equal(e.closed(), "cancel");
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
    assert.deepEqual([now(w).blocks[0]!.text, e.closed(), figures().length, w.device.items.size], ["one\ntheirs\nthree", null, 2, 1]);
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
    assert.deepEqual([e.closed(), alerts(), field("Text 1").value], [null, ["Not saved. What this belongs to is no longer in the room or no longer yours, so it cannot be saved."], "one\nmine\nthree"]);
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

describe("the playlist maker", () => {
  async function editing(w: Window) {
    const slot = w.scope.get(makerSlot);
    openMaker(slot, draftOf(w.server.state.playlists!.night!), null);
    const go = await draw(w, () => createElement(MakerDialog));
    return { open: () => slot.getState().draft !== null, go };
  }
  const change = async (w: Window, fields: Record<string, unknown>) => {
    w.server.change({ t: "playlist.update", id: "night", ...fields } as ClientOp);
    w.hear();
    await settled();
  };
  const now = (w: Window) => w.server.state.playlists!.night!;

  test("keeps the track another DM added beside the one taken out here", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await pointer(buttonNamed("Take Harbor out"));
    await change(w, { sounds: ["harbor", "storm", "tavern"], fade: 0 });
    assert.deepEqual(words(), ["This playlist has changed. Saving keeps those changes and adds yours."]);
    await pointer(button("Save")!);
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).sounds, now(w).fade, e.open()], [["storm", "tavern"], 0, false]);
  });

  test("shows both names of a playlist both renamed, and the tracks by name where they cannot be put together", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Name"), "Midnight");
    await change(w, { name: "Evening" });
    assert.deepEqual(words(), ["This playlist has changed where you changed it: Name. Save shows both versions to choose from."]);
    await pointer(button("Save")!);
    assert.deepEqual([w.sent.length, figures()], [0, ["In the roomEvening", "YoursMidnight"]]);
    await pointer(button("Back to editing")!);
    assert.equal(field("Name").value, "Midnight");
    await pointer(button("Save")!);
    await pointer(button("Use yours")!);
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).name, e.open()], ["Midnight", false]);
  });

  test("plays what the room holds once a change on its way has been put beside its own", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await pointer(buttonNamed("Take Harbor out"));
    await pointer(button("Play")!);
    assert.deepEqual(w.sent.map((op) => op.t), ["playlist.update"]);
    w.server.change({ t: "playlist.update", id: "night", sounds: ["harbor", "storm", "tavern"] });
    w.answerAll();
    await settled();
    assert.deepEqual(now(w).sounds, ["storm", "tavern"]);
    const played = w.sent.at(-1) as { t: string; order: string[] };
    assert.deepEqual([played.t, played.order, e.open()], ["music.play", ["storm", "tavern"], true]);
  });

  test("says why a save was refused and keeps the draft", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Name"), "Midnight");
    await pointer(button("Save")!);
    w.server.refuses = "this room is full";
    w.answerAll();
    await settled();
    assert.deepEqual([e.open(), alerts(), field("Name").value], [true, ["Not saved. This room is full."], "Midnight"]);
  });

  test("drawn afresh by a turn of the device while its save is on its way still closes with it", async () => {
    const w = new Window(new Server());
    const e = await editing(w);
    await write(field("Name"), "Midnight");
    await pointer(button("Save")!);
    await e.go();
    await draw(w, () => createElement(MakerDialog));
    w.answerAll();
    await settled();
    assert.deepEqual([now(w).name, e.open()], ["Midnight", false]);
  });
});
