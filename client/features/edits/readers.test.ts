import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DM } from "#shared/testutil.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { askWords, saveEdit, settleEdit, whyUnsaved, type Choice, type KeptParts } from "./kept.ts";
import { pageSeen } from "./readers.ts";
import { PAGE, Server, START, Window } from "./testing.ts";

/** What a DM wrote on a page for DMs alone is never shown to players by a save that nobody was asked about (readers.ts). */

const start = { id: "block1block1", text: START };
const secret = { id: "block2block2", text: "Behind the altar.", secret: true as const };
const crypt = (w: Window) => w.server.state.journal.crypt!;
const other = (w: Window, patch: object) => w.server.change({ t: "journal.update", pageId: "crypt", patch } as ClientOp);
const reveal = (w: Window) => w.server.change({ t: "journal.reveal", pageId: "crypt", blockId: secret.id, revealed: true } as ClientOp);

/** Saves the page as an editor opened on it now would. */
function save(w: Window, parts: KeptParts) {
  saveEdit(w.kept, w, { name: "Journal page The crypt", target: PAGE, parts, seen: pageSeen(w.room.getState().view!.journal.crypt!) }, { onEnd: (end) => void w.ends.push(end) });
}
const blocks = (mine: readonly object[]) => ({ blocks: { base: [start, secret], mine } });
const written = blocks([{ ...start, text: `${START}\nmine` }, secret]);
const why = (w: Window) => whyUnsaved(w.room.getState().view!, w.unsaved()[0]!);
/** What stands beside the choice where both changed the same thing, after the line that says so. */
const beside = (w: Window) => askWords(w.room.getState().view!, w.unsaved()[0]!).replace(/^The room's version .* whichever you use\. /, "");
const choose = (w: Window, choice: Choice, drawn = w.room.getState().view!) => settleEdit(w.kept, w, w.unsaved()[0]!, choice, {}, drawn);
const shared = (access: unknown = "all") => {
  const w = new Window(new Server());
  other(w, { access });
  w.hear();
  return w;
};
/** What a player reads of the page. */
const reads = (w: Window) => (crypt(w).access === "dm" ? [] : [crypt(w).title, ...crypt(w).blocks.filter((b) => b.secret?.revealed !== false).map((b) => b.text)]);

describe("a page's save that crosses a change of who reads it", () => {
  test("waits for its writer where the page was shared, and goes out once they say so", () => {
    for (const [access, words] of [
      ["all", "Everyone can read this page now. Saving shows them what you wrote."],
      [{ member: DM.memberId }, `${new Server().state.members[DM.memberId]?.name ?? "One player"} can read this page now. Saving shows them what you wrote.`],
    ] as const) {
      const w = new Window(new Server());
      save(w, written);
      other(w, { access });
      w.answerAll();
      assert.equal(crypt(w).blocks[0]!.text, START, "nothing of it is on the page");
      assert.equal(why(w), words);
      settleEdit(w.kept, w, w.unsaved()[0]!, "mine");
      w.answerAll();
      assert.deepEqual([crypt(w).blocks[0]!.text, crypt(w).access, w.unsaved().length], [`${START}\nmine`, access, 0]);
    }
  });

  test("waits also where only its title was written, and where the room had the news before the press", () => {
    const w = new Window(new Server());
    save(w, { title: { base: "The crypt", mine: "Dana is the traitor" } });
    other(w, { access: "all" });
    w.answerAll();
    assert.deepEqual([crypt(w).title, w.unsaved().length], ["The crypt", 1]);

    const late = new Window(new Server());
    const seen = pageSeen(crypt(late));
    other(late, { access: "all" });
    late.hear();
    saveEdit(late.kept, late, { name: "Journal page The crypt", target: PAGE, parts: written, seen });
    assert.deepEqual([late.sent.length, late.unsaved().length], [0, 1]);
  });

  test("waits where a secret it changed was revealed, and not for another secret", () => {
    const page = (text: string) => blocks([{ ...start, text }, secret]);
    for (const [parts, access, waits] of [
      [blocks([start, { ...secret, text: "Behind the altar. Dana hid it." }]), "all", true],
      [blocks([start, { ...secret, text: "Behind the altar. Dana hid it." }]), "dm", false],
      [page(`${START}\nmine`), "all", false],
    ] as const) {
      const w = new Window(new Server());
      other(w, { access });
      w.hear();
      save(w, parts);
      reveal(w);
      w.answerAll();
      assert.equal(w.unsaved().length, waits ? 1 : 0);
      if (waits) assert.equal(why(w), "A secret you changed has been revealed. Saving shows the players what you wrote.");
    }
  });

  test("waits where it shares a page whose text someone else changed for fewer readers", () => {
    const w = new Window(new Server());
    save(w, { access: { base: "dm", mine: "all" } });
    other(w, { blocks: [{ ...start, text: `${START}\ntheirs, for DMs` }, secret] });
    w.answerAll();
    assert.deepEqual([crypt(w).access, why(w)], ["dm", "This page has changed. Saving shows it to everyone as it is now."]);
    settleEdit(w.kept, w, w.unsaved()[0]!, "mine");
    w.answerAll();
    assert.deepEqual([crypt(w).access, w.unsaved().length], ["all", 0]);
  });

  test("waits as well where someone else named or filed the page they share, which readers see", () => {
    for (const patch of [{ title: "The traitor's crypt" }, { folder: "Traitors" }]) {
      const w = new Window(new Server());
      save(w, { access: { base: "dm", mine: "all" } });
      other(w, patch);
      w.answerAll();
      assert.deepEqual([crypt(w).access, why(w)], ["dm", "This page has changed. Saving shows it to everyone as it is now."]);
    }
  });

  test("is joined by itself where fewer people read the page now, or the other changed only a secret that stays hidden", () => {
    const w = new Window(new Server());
    other(w, { access: "all" });
    w.hear();
    save(w, written);
    other(w, { access: "dm" });
    w.answerAll();
    assert.deepEqual([crypt(w).blocks[0]!.text, crypt(w).access, w.unsaved().length], [`${START}\nmine`, "dm", 0]);

    const shares = new Window(new Server());
    save(shares, { access: { base: "dm", mine: "all" } });
    other(shares, { blocks: [start, { ...secret, text: "Under the altar." }] });
    shares.answerAll();
    assert.deepEqual([crypt(shares).access, shares.sent.length, shares.unsaved().length], ["all", 1, 0]);
  });
});

describe("who may read a text is part of what its writer saved", () => {
  const PRIVATE = "Dana is the traitor";

  test("however often it is sent again, and though the room agreed for a moment", () => {
    const w = shared();
    save(w, { title: { base: "The crypt", mine: PRIVATE }, access: { base: "all", mine: "dm" } });
    other(w, { access: "dm" });
    w.answer();
    assert.equal(w.waiting.length, 1, "the room is as they want it, and the title goes out alone");
    other(w, { access: "all" });
    w.answerAll();
    assert.deepEqual([reads(w).includes(PRIVATE), why(w)], [false, "Everyone can read this page now. Saving shows them what you wrote."]);
  });

  test("and what a later save says of it goes for what was saved before", () => {
    const w = shared();
    save(w, { title: { base: "The crypt", mine: PRIVATE } });
    save(w, { access: { base: "all", mine: "dm" } });
    other(w, { access: { member: "p1" } });
    other(w, { access: "dm" });
    w.answer();
    other(w, { access: "all" });
    w.answerAll();
    assert.deepEqual([reads(w).includes(PRIVATE), w.unsaved().length], [false, 1]);
    // And where they share it themselves, nobody has to ask them.
    const open = new Window(new Server());
    save(open, written);
    save(open, { access: { base: "dm", mine: "all" } });
    other(open, { access: "all" });
    open.answerAll();
    assert.deepEqual([crypt(open).blocks[0]!.text, open.unsaved().length], [`${START}\nmine`, 0]);
  });

  test("whichever version of something else they choose, and the words name the button that would show it", () => {
    for (const [choice, rest] of [["mine", {}], ["theirs", {}], ["theirs", { access: { base: "dm", mine: "dm" } }]] as const) {
      const w = new Window(new Server());
      save(w, { ...written, title: { base: "The crypt", mine: PRIVATE }, ...rest });
      other(w, { access: "all", title: "The cellar" });
      w.answerAll();
      assert.deepEqual([why(w), beside(w)], [null, "Everyone can read this page now. Saving shows them what you wrote."]);
      choose(w, choice);
      w.answerAll();
      assert.deepEqual([crypt(w).title, crypt(w).blocks[0]!.text, w.unsaved().length], [choice === "mine" ? PRIVATE : "The cellar", `${START}\nmine`, 0]);
    }
    const w = shared();
    save(w, { ...written, access: { base: "all", mine: "dm" } });
    other(w, { access: { member: DM.memberId } });
    w.answerAll();
    const name = w.server.state.members[DM.memberId]?.name ?? "One player";
    assert.equal(beside(w), `${name} can read this page now. Saving with Use the room's shows them what you wrote.`);
  });

  test("and a choice of something else opens no secret that another DM made of it", () => {
    for (const choice of ["mine", "theirs"] as const) {
      const w = shared();
      save(w, { blocks: { base: [start, secret], mine: [{ ...start, text: "ONE\ntwo\nthree" }, secret] }, title: { base: "The crypt", mine: "Mine" } });
      other(w, { title: "Theirs", blocks: [{ ...start, text: `one\ntwo\n${PRIVATE}`, secret: true }, secret] });
      w.answerAll();
      choose(w, choice);
      w.answerAll();
      assert.deepEqual([crypt(w).blocks[0], reads(w)], [{ id: start.id, text: `ONE\ntwo\n${PRIVATE}`, secret: { revealed: false } }, [choice === "mine" ? "Mine" : "Theirs"]]);
    }
  });

  test("nor does opening a secret show what another DM wrote in it since, unless the words by that button say so", () => {
    const w = shared();
    save(w, blocks([start, { id: secret.id, text: secret.text }]));
    other(w, { blocks: [start, { ...secret, text: `${secret.text}\n${PRIVATE}` }] });
    w.answerAll();
    assert.deepEqual([why(w), beside(w)], [null, "A secret you opened has changed. Saving with Use yours shows it to everyone as it is now."]);
    const drawn = w.room.getState().view!;
    // It changes again on the way to the room, and once more as they press.
    choose(w, "mine");
    other(w, { blocks: [start, { ...secret, text: `${secret.text}\n${PRIVATE}\nand Bree` }] });
    w.answerAll();
    assert.deepEqual([reads(w), w.unsaved().length], [["The crypt", START], 1]);
    choose(w, "mine", drawn);
    w.answerAll();
    assert.deepEqual([reads(w).join().includes("Bree"), w.unsaved().length], [false, 1]);
    choose(w, "mine");
    w.answerAll();
    assert.deepEqual([reads(w).at(-1), w.unsaved().length], [`${secret.text}\n${PRIVATE}\nand Bree`, 0]);
  });

  test("and a press agrees to what was on the screen, not to what the room says since", () => {
    for (const [after, patch] of [
      ["shared", { access: "all" }],
      ["changed there", { blocks: [{ ...start, text: "one\nnewer\nthree" }, secret] }],
    ] as const) {
      const w = new Window(new Server());
      save(w, blocks([{ ...start, text: "one\nmine\nthree" }, secret]));
      other(w, { blocks: [{ ...start, text: "one\ntheirs\nthree" }, secret] });
      w.answerAll();
      const drawn = w.room.getState().view!;
      other(w, patch);
      w.hear();
      choose(w, "mine", drawn);
      w.answerAll();
      assert.deepEqual([crypt(w).blocks[0]!.text.includes("mine"), w.unsaved().length], [false, 1], after);
      choose(w, "mine");
      w.answerAll();
      assert.deepEqual([crypt(w).blocks[0]!.text, w.unsaved().length], ["one\nmine\nthree", 0], after);
    }
  });
});

test("a page's save right after a save goes through, whatever the first one did to its readers and secrets", () => {
  const w = new Window(new Server());
  other(w, { access: "all" });
  reveal(w);
  w.hear();
  const open = { id: secret.id, text: secret.text };
  const fresh = { id: "block3block3", text: "New.", secret: true as const };
  save(w, { ...blocks([start, open, fresh]), access: { base: "all", mine: "dm" } });
  save(w, { blocks: { base: [start, open, fresh], mine: [start, open, { ...fresh, text: "Newer." }] } });
  save(w, { access: { base: "dm", mine: "all" } });
  w.answerAll();
  assert.deepEqual([w.says(), w.unsaved().length], [[], 0]);
  assert.deepEqual([crypt(w).access, crypt(w).blocks[2]], ["all", { id: "block3block3", text: "Newer.", secret: { revealed: false } }]);
});
