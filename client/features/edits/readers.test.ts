import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DM } from "#shared/testutil.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { saveEdit, settleEdit, type KeptParts } from "./kept.ts";
import { exposed, pageSeen } from "./readers.ts";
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
const why = (w: Window) => exposed(w.room.getState().view!, w.unsaved()[0]!);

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
