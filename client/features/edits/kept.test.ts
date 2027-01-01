import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Calendar, RoomState } from "#shared/model.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { DM, P1 } from "#shared/testutil.ts";
import { chosen, CLOSED, draftsEdits, EARLIER, endKept, isGone, LOST, mayStillSave, NOT_SENT, onDevice, saveEdit, settleEdit, TOO_LONG_TOGETHER, whyUnsaved, type KeptEdit } from "./kept.ts";
import { madeParts, type MakeOp } from "./parts.ts";
import { Device, MONSTER, NOTES, Server, START, TOKEN, Window } from "./testing.ts";
import { forgetKeptEdits, KEPT_DAYS, MOST_KEPT, placeOfEdits, sweepKeptEdits } from "./device.ts";

/** What a person wrote, from the save to the room or back to them (testing.ts). */

/** The most characters a note holds. */
const MOST = 4000;
const NOT_SAVED = "Not saved: Card notes of Bree. Your version is still here.";
const BOTH_SAVED = "Card notes of Bree had changed meanwhile. Both changes are saved.";
const mineOf = (edits: readonly KeptEdit[], part = "actor.notes") => edits.map((e) => (e.parts as Record<string, { mine: unknown }>)[part]?.mine);
const loose = (w: Window) => w.kept.store.getState().loose.size;
const settle = (w: Window, choice: Parameters<typeof settleEdit>[3], edit = w.unsaved()[0]!) => settleEdit(w.kept, w, edit, choice);

describe("a save that nobody else crosses", () => {
  test("is kept on the device until the room has it, and nothing is said", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    assert.deepEqual(mineOf(w.device.edits()), ["one\ntwo\nthree\nfour"]);
    assert.equal(onDevice(w.kept), 1);
    w.answerAll();
    assert.equal(onDevice(w.kept), 0);
    assert.equal(w.server.notes(), "one\ntwo\nthree\nfour");
    assert.equal(w.device.items.size, 0);
    assert.deepEqual(w.says(), []);
    assert.deepEqual(w.ends.map((e) => [e.kind, e.kind === "saved" && e.joined]), [["saved", false]]);
  });

  test("and what is typed before its answer waits on top of it, shown at once, and goes out as one", () => {
    const w = new Window(new Server());
    w.save("A", START);
    w.save("AB");
    assert.deepEqual([w.shown(), w.waiting.length], ["AB", 1]);
    w.save("ABC");
    assert.deepEqual([w.shown(), w.waiting.length, mineOf(w.device.edits())], ["ABC", 1, ["ABC"]]);
    w.answer();
    assert.deepEqual([w.server.notes(), w.ends.length, w.shown(), w.waiting.length], ["A", 1, "ABC", 1]);
    w.answer();
    assert.deepEqual([w.server.notes(), w.ends.map((e) => e.kind), w.sent.length], ["ABC", ["saved", "saved", "saved"], 2]);
    assert.deepEqual([w.says(), w.device.items.size], [[], 0]);
  });

  test("each part of a character and of a token goes out for itself, and takes a save right after a save", () => {
    for (const [target, part, read] of [
      [NOTES, "actor.notes", (s: RoomState) => s.characters.bree!.actor.notes],
      [NOTES, "actor.dmNotes", (s: RoomState) => s.characters.bree!.actor.dmNotes],
      [TOKEN, "notes", (s: RoomState) => s.tokens.wolf!.notes],
    ] as const) {
      const w = new Window(new Server());
      const texts = [START, "  first \n\n", "", "last\t"];
      for (let i = 1; i < texts.length; i++) w.saves({ [part]: { base: texts[i - 1], mine: texts[i] } }, {}, target);
      w.answerAll();
      assert.equal(read(w.server.state), "last\t", part);
      assert.equal(w.sent.length, 2, part);
      assert.deepEqual(w.says(), [], part);
    }
  });

  test("one that changes nothing sends nothing", () => {
    const w = new Window(new Server());
    w.save(START);
    assert.equal(w.sent.length, 0);
    assert.equal(w.device.items.size, 0);
  });

  test("one of the card's notes and one of the DM's notes on it each end by themselves", () => {
    const w = new Window(new Server());
    w.saves({ "actor.dmNotes": { base: START, mine: "the duke" } });
    w.save("one\ntwo\nthree\nfour");
    assert.equal(w.waiting.length, 2);
    w.answer();
    assert.deepEqual([w.ends.length, w.unsaved().length, w.device.edits().length], [1, 0, 1]);
    w.server.refuses = "this room is full";
    w.answer();
    assert.deepEqual(w.unsaved().map((e) => Object.keys(e.parts)), [["actor.notes"]], "and neither takes the other with it");
    assert.equal(w.server.state.characters.bree!.actor.dmNotes, "the duke");
  });
});

describe("a save someone else crosses", () => {
  test("in another paragraph is joined and saved again by itself, and it says so", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree, mine");
    w.server.write("one, theirs\ntwo\nthree");
    w.answerAll();
    assert.equal(w.server.notes(), "one, theirs\ntwo\nthree, mine");
    assert.equal(w.sent.length, 2);
    assert.deepEqual(w.says(), [BOTH_SAVED]);
    assert.equal(w.device.items.size, 0);
  });

  test("known before it is sent is joined at once", () => {
    const w = new Window(new Server());
    w.server.write("one, theirs\ntwo\nthree");
    w.hear();
    w.save("one\ntwo\nthree, mine", START);
    w.answerAll();
    assert.equal(w.server.notes(), "one, theirs\ntwo\nthree, mine");
    assert.equal(w.sent.length, 1);
    assert.equal(w.says().length, 1);
  });

  test("in the same paragraph replaces nothing, and both versions stay", () => {
    const w = new Window(new Server());
    w.save("one\nmine\nthree");
    w.server.write("one\ntheirs\nthree");
    w.answerAll();
    assert.equal(w.server.notes(), "one\ntheirs\nthree");
    assert.deepEqual(w.unsaved().map((e) => e.parts), [{ "actor.notes": { base: START, mine: "one\nmine\nthree" } }]);
    assert.deepEqual(w.says(), [NOT_SAVED]);
    assert.deepEqual(mineOf(w.device.edits()), ["one\nmine\nthree"]);
  });

  test("with more typed on top is one question of all of it", () => {
    const w = new Window(new Server());
    w.save("one\nmine\nthree");
    w.save("one\nmine\nthree\nfour");
    w.server.write("one\ntheirs\nthree");
    w.answerAll();
    assert.deepEqual([mineOf(w.unsaved()), w.sent.length, w.ends.map((e) => e.kind)], [["one\nmine\nthree\nfour"], 1, ["unsaved", "unsaved"]]);
  });

  test("after the first of two saves was taken compares the second with the first", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.save("one\ntwo\nthree\nfour\nfive");
    w.answer();
    w.server.write("one\ntwo\nthree");
    w.answerAll();
    // Someone took "four" out again, so only "five" comes back with it.
    assert.equal(w.server.notes(), "one\ntwo\nthree\nfive");
  });

  test("while another is out and which nobody can join is asked about at once, and the one out goes on", () => {
    const w = new Window(new Server());
    w.save("one\nmine\nthree");
    // From a field that was opened before.
    w.save("one\nother\nthree", START);
    assert.deepEqual([mineOf(w.unsaved()), w.waiting.length, w.says()], [["one\nother\nthree"], 1, [NOT_SAVED]]);
    w.answerAll();
    assert.deepEqual([w.server.notes(), mineOf(w.unsaved())], ["one\nmine\nthree", ["one\nother\nthree"]]);
  });

  test("offers no way that would be too long", () => {
    const w = new Window(new Server());
    const [theirs, mine] = [`one\n${"x".repeat(MOST - 20)}\nthree`, `one\n${"y".repeat(100)}\nthree`];
    w.server.write(theirs);
    w.save(mine);
    w.answerAll();
    const edit = w.unsaved()[0]!;
    const room = w.room.getState().view!;
    assert.deepEqual([chosen(room, edit, "both"), chosen(room, edit, "theirs"), chosen(room, edit, "mine")], [null, {}, { "actor.notes": { base: theirs, mine } }]);
  });

  test("over and over is asked about in the end", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree, mine");
    for (let i = 0; i < 20 && w.waiting.length > 0; i++) {
      w.server.write(`one ${i}\ntwo\nthree`);
      w.answer();
    }
    assert.equal(w.sent.length, 6);
    assert.equal(w.unsaved().length, 1);
    assert.deepEqual(w.unsaved()[0]!.parts["actor.notes"], { base: "one 4\ntwo\nthree", mine: "one 4\ntwo\nthree, mine" }, "their own change and nothing else");
  });

  test("that is too long together says so and keeps what was typed, also on top of a save on its way", () => {
    for (const first of [false, true]) {
      const w = new Window(new Server());
      if (first) w.saves({ "actor.notes": { base: START, mine: `${"x".repeat(MOST - 20)}\n${START}` } });
      else {
        w.server.write(`${"x".repeat(MOST - 20)}\n${START}`);
        w.hear();
      }
      w.save(`${START}\n${"y".repeat(100)}`, START);
      assert.equal(w.sent.length, first ? 1 : 0);
      assert.equal(w.unsaved()[0]!.why, TOO_LONG_TOGETHER);
      assert.deepEqual(w.unsaved()[0]!.parts["actor.notes"], { base: START, mine: `${START}\n${"y".repeat(100)}` });
    }
  });
});

describe("a save the room does not take", () => {
  test("for another reason keeps the text and the reason", () => {
    const w = new Window(new Server());
    w.server.refuses = "the room is full";
    w.save("one\ntwo\nfour");
    w.answerAll();
    assert.equal(w.unsaved()[0]!.why, "Not saved. The room is full.");
    w.server.refuses = null;
    settle(w, "mine");
    w.answerAll();
    assert.equal(w.server.notes(), "one\ntwo\nfour");
    assert.deepEqual([w.says(), w.device.items.size], [[], 0]);
  });

  test("since it is no longer theirs to write keeps the text", () => {
    const w = new Window(new Server(), new Device(), P1);
    w.save("one\ntwo\nfour");
    w.server.change({ t: "character.update", characterId: "bree", patch: { ownerIds: [] } });
    w.answerAll();
    assert.equal(w.unsaved().length, 1);
    assert.ok(w.unsaved()[0]!.why);
  });

  test("since the thing is gone keeps the text, and only letting go of it is left", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nfour");
    w.server.state = { ...w.server.state, characters: {} };
    w.answerAll();
    const [edit] = w.unsaved();
    assert.ok(edit);
    for (const choice of ["mine", "theirs", "both"] as const) settle(w, choice);
    assert.equal(w.unsaved().length, 1);
    settle(w, "discard");
    assert.deepEqual([w.unsaved().length, w.device.items.size], [0, 0]);
  });

  test("and so is a line that had nothing in it before", () => {
    const w = new Window(new Server());
    w.server.state = { ...w.server.state, monsters: {} };
    w.hear();
    w.saves({ sizeAlt: { base: null, mine: "small" } }, {}, MONSTER);
    assert.deepEqual([w.sent, w.unsaved().map((e) => e.parts.sizeAlt?.mine), isGone(w.room.getState().view!, w.unsaved()[0]!)], [[], ["small"], true]);
  });

  test("a text no op can hold is kept too", () => {
    const w = new Window(new Server());
    w.save("z".repeat(MOST + 1));
    assert.equal(w.unsaved()[0]!.why, NOT_SENT);
  });

  test("and typed on in the same editor is one question, but another editor's stays beside it", () => {
    const w = new Window(new Server());
    w.server.refuses = "the room is full";
    w.save("one\ntwo\nfour", START, { draft: "a" });
    w.answerAll();
    w.save("one\ntwo\nfour\nfive", START, { draft: "a" });
    assert.deepEqual([w.unsaved().length, draftsEdits(w.kept, "a").asks], [0, null]);
    w.answerAll();
    assert.deepEqual([mineOf(w.unsaved()), mineOf(w.device.edits())], [["one\ntwo\nfour\nfive"], ["one\ntwo\nfour\nfive"]]);
    w.save("one\ntwo\nsix", START, { draft: "b" });
    w.answerAll();
    assert.deepEqual(mineOf(w.unsaved()), ["one\ntwo\nfour\nfive", "one\ntwo\nsix"]);
    assert.deepEqual(mineOf([draftsEdits(w.kept, "a").asks!, draftsEdits(w.kept, "b").asks!]), ["one\ntwo\nfour\nfive", "one\ntwo\nsix"]);
  });

  test("and typed on in an editor whose save went on top of a choice keeps what was chosen", () => {
    const w = new Window(new Server());
    w.server.refuses = "the room is full";
    w.save("one\ntwo\nfour", START);
    w.answerAll();
    settle(w, "mine");
    w.save("ONE\ntwo\nfour", "one\ntwo\nfour", { draft: "a" });
    w.answerAll();
    w.save("ONE!\ntwo\nthree", START, { draft: "a" });
    w.answerAll();
    assert.deepEqual(mineOf(w.unsaved()), ["ONE\ntwo\nfour", "ONE!\ntwo\nthree"]);
  });
});

describe("a save whose answer never comes", () => {
  test("is let go once the room is seen to hold it", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.loseAnswer();
    assert.deepEqual([w.unsaved().length, w.device.items.size, w.says()], [0, 0, []]);
  });

  test("and what was typed on top of it goes out then, compared with what the room took", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.save("one\ntwo\nthree\nfour\nfive");
    w.loseAnswer();
    w.answerAll();
    assert.deepEqual([w.server.notes(), w.says(), w.device.items.size], ["one\ntwo\nthree\nfour\nfive", [], 0]);
  });

  test("and which the room does not hold is asked about, never sent again by itself, in words that claim no more than is known", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.lands();
    w.server.write(START);
    w.drop();
    w.connect();
    assert.deepEqual([w.unsaved().map((e) => e.why), w.sent.length, w.waiting.length], [[LOST], 1, 0]);
  });

  test("and which was too old to send waits for the snapshot, and whoever waits for it hears its end from there", () => {
    for (const landed of [true, false]) {
      const w = new Window(new Server());
      w.save("one\ntwo\nthree\nfour");
      w.expire();
      if (landed) w.server.write("one\ntwo\nthree\nfour");
      assert.deepEqual([w.ends.length, w.says().includes(NOT_SAVED)], [0, false]);
      w.look();
      assert.equal(w.unsaved().length, 0, "the room as it was before says nothing of it");
      w.connect();
      assert.deepEqual([w.ends.map((e) => e.kind), w.unsaved().length], [[landed ? "saved" : "unsaved"], landed ? 0 : 1]);
      const said = w.says().length;
      w.drop();
      w.connect();
      assert.equal(w.says().length, said, "and is told of once");
    }
  });

  test("and which the page no longer shows, as it hears of the room anew, is joined by what is typed by then", () => {
    for (const [typed, held] of [
      ["zero\none\ntwo\nthree", ["zero\none\ntwo\nthree\nfour"]],
      ["one\ntwo\nother", ["one\ntwo\nmine", "one\ntwo\nother"]],
    ] as const) {
      const w = new Window(new Server());
      w.save(held.length > 1 ? held[0] : "one\ntwo\nthree\nfour");
      w.expire();
      w.greets();
      assert.equal(w.shown(), START);
      w.save(typed);
      assert.deepEqual(mineOf(w.device.edits()), held);
      w.connect();
      assert.deepEqual([mineOf(w.unsaved()), w.waiting.length], [held, 0]);
    }
  });

  test("and which was not sent yet goes out as the connection comes back", () => {
    const w = new Window(new Server());
    w.drop();
    w.save("one\ntwo\nthree\nfour");
    w.save("one\ntwo\nthree\nfour\nfive");
    assert.equal(w.shown(), "one\ntwo\nthree\nfour\nfive");
    w.connect();
    w.answerAll();
    assert.deepEqual([w.server.notes(), w.says()], ["one\ntwo\nthree\nfour\nfive", []]);
  });
});

describe("a stat block's lines", () => {
  const bite = (text: string) => [{ name: "Bite", text }];

  test("go in one save, and one that meets another's change waits with all of them", () => {
    const w = new Window(new Server());
    w.server.change({ t: "monster.update", monsterId: "m1", patch: { actions: bite("ONE\ntwo\nthree"), cr: "3" } });
    w.saves({ ac: { base: 14, mine: 16 }, actions: { base: bite(START), mine: bite("one\nmine\nthree") }, defaultImage: { base: null, mine: { icon: "lorc/wolf-head", color: "#336699" } } }, {}, MONSTER as never, "Dire Wolf");
    w.answerAll();
    const block = w.server.state.monsters.m1!;
    assert.deepEqual([block.ac, block.cr, block.actions, block.defaultImage], [16, "3", bite("ONE\nmine\nthree"), { icon: "lorc/wolf-head", color: "#336699" }]);
    assert.equal(w.sent.length, 2);
    assert.deepEqual(w.says(), ["Dire Wolf had changed meanwhile. Both changes are saved."]);

    const again = new Window(new Server());
    again.server.change({ t: "monster.update", monsterId: "m1", patch: { ac: 15 } });
    again.saves({ ac: { base: 14, mine: 16 }, actions: { base: bite(START), mine: bite("mine") } }, {}, MONSTER as never, "Dire Wolf");
    again.answerAll();
    assert.equal(again.server.state.monsters.m1!.ac, 15);
    settle(again, "both");
    assert.equal(again.unsaved().length, 1, "a number cannot be both");
    settle(again, "theirs");
    again.answerAll();
    assert.deepEqual([again.server.state.monsters.m1!.ac, again.server.state.monsters.m1!.actions], [15, bite("mine")], "the line nobody else changed is saved either way");
  });
});

describe("the room's calendar and a date of it", () => {
  const CLOCK = { t: "clock.update", clock: "c1" } as const;
  const months = (name: string): Calendar => ({ kind: "months", months: [{ name, days: 30 }] });
  const [was, mine, next] = [months("Frost"), months("Rime"), months("Gale")];
  const date = (at: number, calendar: Calendar) => ({ at, claim: `claim${at}`, calendar });
  const clocked = () => {
    const server = new Server();
    server.state = { ...server.state, clock: { id: "c1", rev: 1, t: 0, shown: true, calendar: was } };
    return new Window(server);
  };

  test("typed again before the answer, go out after it with no question: the last date, of the calendar that went first", () => {
    const w = clocked();
    w.saves({ calendar: { base: was, mine }, at: { base: was, mine: date(60, mine) } }, {}, CLOCK, "Calendar");
    w.saves({ at: { base: mine, mine: date(120, mine) } }, {}, CLOCK, "Calendar");
    w.saves({ at: { base: mine, mine: date(180, mine) } }, {}, CLOCK, "Calendar");
    assert.equal(w.waiting.length, 1);
    w.answerAll();
    assert.deepEqual(w.sent.map((op) => [(op as { calendar?: Calendar }).calendar, (op as { at?: number }).at]), [[mine, 60], [undefined, 180]]);
    assert.deepEqual([w.server.state.clock!.t, w.unsaved(), w.ends.map((e) => e.kind)], [180, [], ["saved", "saved", "saved"]]);
  });

  test("a date on its way goes on as the calendar under it is changed by the same hand", () => {
    const w = clocked();
    w.saves({ at: { base: was, mine: date(60, was) } }, {}, CLOCK, "Calendar");
    w.saves({ calendar: { base: was, mine } }, {}, CLOCK, "Calendar");
    w.saves({ calendar: { base: mine, mine: next } }, {}, CLOCK, "Calendar");
    w.answerAll();
    assert.deepEqual([w.server.state.clock!.t, w.server.state.clock!.calendar, w.sent.length, w.unsaved()], [60, next, 2, []]);
  });
});

describe("a new thing", () => {
  const owl = { t: "monster.create", monster: { ...emptyStatBlock(), id: "0198f000-0000-7000-8000-000000000001", name: "Moss Owl", ac: 17 } } as MakeOp;
  const makes = (w: Window, make = owl) => saveEdit(w.kept, w, { name: "Moss Owl", ...madeParts(make), make }, { onEnd: (end) => void w.ends.push(end) });
  const made = (w: Window) => Object.values(w.server.state.monsters).filter((m) => m.name === "Moss Owl");

  test("is kept until the room has it, and what is changed of it meanwhile goes on top", () => {
    const w = new Window(new Server());
    makes(w);
    assert.equal(w.device.edits().length, 1);
    const id = Object.values(w.room.getState().view!.monsters).find((m) => m.name === "Moss Owl")!.id;
    w.saves({ ac: { base: 17, mine: 12 } }, {}, { t: "monster.update", monsterId: id } as never, "Moss Owl");
    assert.deepEqual([w.waiting.length, w.room.getState().view!.monsters[id]!.ac], [1, 12]);
    w.answerAll();
    assert.deepEqual([made(w).map((m) => m.ac), w.sent.map((op) => op.t), w.says(), w.device.items.size], [[12], ["monster.create", "monster.update"], [], 0]);
  });

  test("the room refuses is there to save again with all that was changed of it since, also after a reload", () => {
    const w = new Window(new Server());
    w.server.refuses = "this room is full";
    makes(w);
    const id = Object.values(w.room.getState().view!.monsters).find((m) => m.name === "Moss Owl")!.id;
    w.saves({ ac: { base: 17, mine: 12 } }, {}, { t: "monster.update", monsterId: id } as never, "Moss Owl");
    w.answerAll();
    assert.deepEqual([w.unsaved().map((e) => e.why), w.says()], [["Not saved. This room is full."], ["Not saved: Moss Owl. Your version is still here."]]);
    w.server.refuses = null;
    const again = w.reload();
    assert.ok(mayStillSave(again.room.getState().view!, DM, again.unsaved()[0]!));
    settle(again, "mine");
    again.answerAll();
    assert.deepEqual([made(again).map((m) => m.ac), again.device.items.size, again.says()], [[12], 0, []]);
  });

  test("sent again under another number shows what is typed on top of it, and is taken back with its edit", () => {
    const server = new Server();
    const w = new Window(server);
    const names = () => Object.values(w.room.getState().view!.monsters).map((m) => m.name).sort();
    makes(w);
    server.refusesIds = true;
    w.lands();
    // The refusal comes, and the room's time, which the op waits for, does not yet.
    w.online = false;
    w.hear();
    w.online = true;
    w.saves({ name: { base: "Moss Owl", mine: "Mire Owl" } }, {}, draftsEdits(w.kept, "").out!.target, "Moss Owl");
    assert.deepEqual(names(), ["Dire Wolf", "Mire Owl"]);
    // As another window that settles it does.
    w.device.items.clear();
    w.look();
    assert.deepEqual([names(), w.unsaved()], [["Dire Wolf"], []]);
    server.refusesIds = false;
    w.clock.advance(60_000);
    w.answerAll();
    assert.deepEqual([made(w), w.sent.map((op) => op.t)], [[], ["monster.create", "none"]]);
  });

  test("whose answer was lost is made once", () => {
    const w = new Window(new Server());
    makes(w);
    w.loseAnswer();
    assert.deepEqual([made(w).length, w.unsaved().length, w.device.items.size], [1, 0, 0]);
  });
});

describe("a page loaded again", () => {
  /** The device after a window wrote with no connection and was closed. */
  function closedOffline(server: Server): Device {
    const w = new Window(server);
    w.drop();
    w.save("one\nmine\nthree");
    w.close();
    return w.device;
  }
  function openedOn(server: Server, device: Device): Window {
    const w = new Window(server, device);
    w.waited();
    return w;
  }

  test("tells of what never reached the room, and saves it when asked", () => {
    const server = new Server();
    const w = openedOn(server, closedOffline(server));
    assert.deepEqual(w.says(), [NOT_SAVED]);
    assert.equal(w.sent.length, 0);
    settle(w, "mine");
    w.answerAll();
    assert.equal(server.notes(), "one\nmine\nthree");
    assert.deepEqual([w.says(), w.device.items.size], [[], 0]);
  });

  test("offers both where someone changed the same line since", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\ntheirs\nthree");
    const before = server.state;
    const held = [...device.items];
    for (const [choice, notes] of [
      ["theirs", "one\ntheirs\nthree"],
      ["both", "one\ntheirs\nmine\nthree"],
      ["mine", "one\nmine\nthree"],
    ] as const) {
      const again = new Device();
      for (const [key, text] of held) again.items.set(key, text);
      const w = openedOn(server, again);
      settle(w, choice);
      w.answerAll();
      assert.equal(server.notes(), notes, choice);
      assert.deepEqual([w.says(), again.items.size], [[], 0], choice);
      server.state = before;
    }
  });

  test("a choice is about the line both changed, and what else either changed stays", () => {
    for (const [choice, notes] of [
      ["mine", "ONE\nmine\nthree\nfour"],
      ["theirs", "ONE\ntheirs\nthree\nfour"],
      ["both", "ONE\ntheirs\nmine\nthree\nfour"],
      ["discard", "ONE\ntheirs\nthree"],
    ] as const) {
      const server = new Server();
      const w = new Window(server);
      server.write("ONE\ntheirs\nthree");
      w.save("one\nmine\nthree\nfour");
      w.answerAll();
      settle(w, choice);
      w.answerAll();
      assert.deepEqual([server.notes(), w.unsaved().length], [notes, 0], choice);
    }
  });

  test("a choice crossed by a third change is never a word lost", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\ntheirs\nthree");
    const w = openedOn(server, device);
    settle(w, "mine");
    server.write("one\na third\nthree");
    w.answerAll();
    assert.equal(server.notes(), "one\na third\nthree");
    assert.deepEqual(w.unsaved().map((e) => e.parts["actor.notes"]), [{ base: "one\ntheirs\nthree", mine: "one\nmine\nthree" }]);
  });

  test("a choice made while another save of the same thing is out goes on top of it", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\ntheirs\nthree");
    const w = openedOn(server, device);
    w.save("one\ntheirs\nthree\nfour");
    settle(w, "both");
    assert.equal(w.waiting.length, 1);
    w.answerAll();
    assert.deepEqual([server.notes(), w.device.items.size, w.says()], ["one\ntheirs\nmine\nthree\nfour", 0, []]);
  });

  test("a press in the moment another window settled it makes nothing twice", () => {
    const server = new Server();
    const device = new Device();
    const closing = new Window(server, device);
    closing.drop();
    const make = { t: "monster.create", monster: { ...emptyStatBlock(), id: closing.store.newId(), name: "Moss Owl" } } as MakeOp;
    saveEdit(closing.kept, closing, { name: "Moss Owl", ...madeParts(make), make });
    closing.close();
    // By now the room takes the id no more, so each window would make it under one of its own.
    const [one, other] = [openedOn(server, device), openedOn(server, device)];
    for (const w of [one, other]) assert.equal(w.unsaved().length, 1);
    settle(one, "mine");
    settle(other, "mine");
    assert.deepEqual([one.sent.length, other.sent.length, other.unsaved()], [1, 0, []]);
    one.answerAll();
    assert.deepEqual([Object.values(server.state.monsters).filter((m) => m.name === "Moss Owl").length, device.items.size], [1, 0]);
  });

  test("a choice the device can't store leaves the question there until the room has it", () => {
    const server = new Server();
    const device = closedOffline(server);
    const w = openedOn(server, device);
    device.full = true;
    settle(w, "mine");
    assert.deepEqual([w.unsaved().length, loose(w), device.edits().length], [0, 1, 1]);
    assert.equal(w.reload().unsaved().length, 1);

    const kept = openedOn(server, device);
    settle(kept, "mine");
    kept.answerAll();
    assert.deepEqual([server.notes(), device.items.size], ["one\nmine\nthree", 0]);
  });

  test("a choice made of what the device could not store leaves no copy of it there", () => {
    const w = new Window(new Server());
    w.device.full = true;
    w.save("one\ntwo\nmine");
    w.save("one\ntwo\nmine too", START);
    assert.deepEqual([w.unsaved().length, loose(w)], [1, 2]);
    w.device.full = false;
    settle(w, "mine");
    assert.deepEqual(mineOf(w.device.edits()), ["one\ntwo\nmine too"]);
    w.answerAll();
    assert.deepEqual([w.server.notes(), w.device.items.size], ["one\ntwo\nmine too", 0]);
  });

  test("says nothing of what the room holds by now", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\nmine\nthree\nand more");
    const w = openedOn(server, device);
    assert.deepEqual([w.unsaved().length, w.says(), device.items.size], [0, [], 0]);
  });

  test("lets go of what it told of as the room comes to hold it", () => {
    const server = new Server();
    const w = openedOn(server, closedOffline(server));
    assert.equal(w.says().length, 1);
    server.write("one\nmine\nthree");
    w.hear();
    assert.deepEqual([w.unsaved().length, w.says(), w.device.items.size], [0, [], 0]);
  });

  test("compares what was typed on top with what the room took before the page closed", () => {
    const server = new Server();
    const first = new Window(server);
    first.save("one\ntwo\nthree\nfour");
    first.save("one\ntwo\nthree\nfour\nfive");
    first.lands();
    server.write("one\ntwo\nthree");
    server.write("one\ntwo\nthree\nfour");
    const w = first.reload();
    assert.deepEqual(w.unsaved().map((e) => e.parts["actor.notes"]), [{ base: "one\ntwo\nthree\nfour", mine: "one\ntwo\nthree\nfour\nfive" }]);
    assert.equal(whyUnsaved(w.room.getState().view!, w.unsaved()[0]!), CLOSED);
  });

  test("reads nothing it does not know, and leaves it alone", () => {
    const prefix = placeOfEdits("r1", DM.memberId);
    const at = Date.now();
    for (const [key, raw] of [
      ["v1.a", "{"],
      ["v1.a", "7"],
      ["v1.a", "null"],
      ["v1.a", JSON.stringify({ id: "a", by: "b", at, name: "x", sent: null, seen: [], target: { t: "room.delete" }, parts: { x: { base: 1, mine: 2 } } })],
      ["v2.a", JSON.stringify({ id: "a", by: "b", at, name: "x", sent: null, seen: [], target: NOTES, parts: { "actor.notes": { base: START, mine: "mine" } } })],
    ] as const) {
      const device = new Device();
      device.items.set(prefix + key, raw);
      const w = openedOn(new Server(), device);
      assert.deepEqual([w.unsaved(), device.getItem(prefix + key)], [[], raw], raw);
    }
  });
});

describe("two windows of one person", () => {
  test("neither shows nor drops what the other keeps while both live", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    server.refuses = "no";
    a.save("one\ntwo\na");
    b.save("one\ntwo\nb");
    a.answerAll();
    b.answerAll();
    for (const w of [a, b]) {
      w.shows();
      w.waited();
    }
    assert.deepEqual([mineOf(a.unsaved()), mineOf(b.unsaved()), device.edits().length], [["one\ntwo\na"], ["one\ntwo\nb"], 2]);
    settle(b, "discard");
    a.look();
    assert.deepEqual([a.unsaved().length, device.edits().length, b.says()], [1, 1, []]);
  });

  test("one that closed is told of in the other once, and one that was only asleep takes its own back", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    server.refuses = "no";
    a.save("one\ntwo\na");
    a.answerAll();
    a.frozen = true;
    b.shows();
    assert.deepEqual(b.says(), []);
    b.waited();
    assert.deepEqual([mineOf(b.unsaved()), b.says()], [["one\ntwo\na"], [NOT_SAVED]]);
    a.frozen = false;
    a.shows();
    assert.deepEqual([b.unsaved(), b.says(), a.unsaved().length], [[], [], 1]);
    a.close();
    b.shows();
    b.waited();
    assert.deepEqual([b.unsaved().length, b.says()], [1, []]);
  });

  test("one that wakes sends nothing of what was thrown away in the other", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    a.drop();
    a.save("one\ntwo\na");
    a.frozen = true;
    b.shows();
    b.waited();
    settle(b, "discard");
    a.frozen = false;
    a.look();
    assert.equal(a.shown(), START, "the page shows it no more, before any connection too");
    a.connect();
    a.answerAll();
    assert.deepEqual([server.notes(), a.sent.map((op) => (op as { t: string }).t), a.shown(), a.unsaved(), a.ends], [START, ["none"], START, [], [{ kind: "elsewhere" }]]);
  });

  test("a choice made of an earlier version leaves the one that came after it", () => {
    for (const choice of ["discard", "mine", "theirs"] as const) {
      const server = new Server();
      const device = new Device();
      const [a, b] = [new Window(server, device), new Window(server, device)];
      a.drop();
      a.save("one\ntwo\nfirst");
      a.frozen = true;
      b.shows();
      b.waited();
      server.write("one\ntwo\ntheirs");
      b.hear();
      const drawn = b.unsaved()[0]!;
      a.save("one\ntwo\nfirst and more");
      b.look();
      settleEdit(b.kept, b, drawn, choice);
      assert.deepEqual([mineOf(b.unsaved()), mineOf(device.edits()), b.sent.length], [["one\ntwo\nfirst and more"], ["one\ntwo\nfirst and more"], 0], choice);
    }
  });

  test("one that wakes keeps the newer words that the device never took", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    a.drop();
    a.save("one\ntwo\nthree\nfour");
    device.full = true;
    a.save("one\ntwo\nthree\nfour\nfive");
    device.full = false;
    a.frozen = true;
    b.shows();
    b.waited();
    assert.deepEqual(mineOf(b.unsaved()), ["one\ntwo\nthree\nfour"]);
    settle(b, "mine");
    b.answerAll();
    a.frozen = false;
    // Whatever else it stores first, it does not put back what was settled.
    a.saves({ notes: { base: START, mine: "awake" } }, {}, TOKEN, "Token notes of Wolf");
    a.connect();
    a.answerAll();
    assert.deepEqual([server.notes(), a.unsaved().map((e) => e.parts["actor.notes"])], ["one\ntwo\nthree\nfour", [{ base: "one\ntwo\nthree\nfour", mine: "one\ntwo\nthree\nfour\nfive" }]]);
    assert.equal(whyUnsaved(a.room.getState().view!, a.unsaved()[0]!), EARLIER);
    settle(a, "mine");
    a.answerAll();
    assert.deepEqual([server.notes(), device.items.size], ["one\ntwo\nthree\nfour\nfive", 0]);
  });

  test("one that shows the text by an op whose edit was settled elsewhere keeps a copy until the room has it", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    a.save("one\ntwo\nthree\nfour");
    a.frozen = true;
    b.shows();
    b.waited();
    settle(b, "mine");
    [a.frozen, b.frozen] = [false, true];
    a.shows();
    a.waited();
    assert.deepEqual([a.shown(), mineOf(a.unsaved())], ["one\ntwo\nthree\nfour", ["one\ntwo\nthree\nfour"]]);
    settle(a, "mine");
    assert.deepEqual(mineOf(device.edits()), ["one\ntwo\nthree\nfour"]);
    a.answerAll();
    assert.deepEqual([server.notes(), device.items.size], ["one\ntwo\nthree\nfour", 0]);
  });

  test("and what it typed on before it heard of the choice made in the other stays", () => {
    for (const choice of ["discard", "mine"] as const) {
      const server = new Server();
      const device = new Device();
      const [a, b] = [new Window(server, device), new Window(server, device)];
      a.save("one\ntwo\nthree\nfour");
      a.frozen = true;
      b.shows();
      b.waited();
      a.frozen = false;
      a.save("one\ntwo\nthree\nfour\nfive");
      settle(b, choice);
      b.answerAll();
      assert.deepEqual(mineOf(device.edits()), ["one\ntwo\nthree\nfour\nfive"]);
      a.answerAll();
      assert.deepEqual([server.notes(), device.items.size], ["one\ntwo\nthree\nfour\nfive", 0]);
    }
  });

  test("and what it writes in the very moment of that choice stays, whichever comes first", () => {
    const typed = "one\ntwo\nthree\nfour\nfive";
    // The one that wakes writes as the other takes the settled version away, or has just written as the other settles.
    for (const hook of ["removes", "written"] as const) {
      const server = new Server();
      const device = new Device();
      const [a, b] = [new Window(server, device), new Window(server, device)];
      a.drop();
      a.save("one\ntwo\nthree\nfour");
      a.frozen = true;
      b.shows();
      b.waited();
      const [types, chooses] = [() => ((a.frozen = false), a.save(typed)), () => settle(b, "discard")];
      device[hook] = hook === "removes" ? types : chooses;
      if (hook === "removes") chooses();
      else types();
      a.look();
      assert.deepEqual([mineOf(device.edits()), loose(a)], [[typed], 0], hook);
      if (hook === "written") settle(a, "mine");
      a.connect();
      a.answerAll();
      assert.deepEqual([server.notes(), device.items.size], [hook === "removes" ? typed : "one\ntwo\nthree\nfive", 0], hook);
    }
  });

  test("one that ended with two versions on the device leaves the newer, and that is the last to go", () => {
    const device = new Device();
    const [a, b] = [new Window(new Server(), device), new Window(new Server(), device)];
    a.drop();
    a.save("first");
    const first = [...device.items][0]!;
    a.save("second");
    device.items.set(...first);
    a.close();
    b.shows();
    b.waited();
    assert.deepEqual(mineOf(b.unsaved()), ["second"]);
    let then: unknown;
    device.removes = () => (then = mineOf(device.edits()));
    settle(b, "discard");
    assert.deepEqual([then, mineOf(device.edits()), device.items.size], [["second"], [], 0]);
    b.look();
    assert.deepEqual(b.unsaved(), []);
  });

  test("one that sleeps on a correction of what it sent keeps the correction, which the other shows only once that has landed", (t) => {
    for (const later of ["it lands", "it is too old to come"] as const) {
      const server = new Server();
      const device = new Device();
      const [a, b] = [new Window(server, device), new Window(server, device)];
      a.save("one\ntwo\nthree\nDana is the traitor");
      a.save(START);
      a.frozen = true;
      b.shows();
      b.waited();
      assert.deepEqual([b.unsaved(), b.says(), mineOf(device.edits())], [[], [], [START]], "the room is as they want it");
      if (later === "it lands") {
        a.lands();
        b.hear();
        assert.deepEqual([server.notes(), mineOf(b.unsaved()), b.says()], ["one\ntwo\nthree\nDana is the traitor", [START], [NOT_SAVED]]);
        settle(b, "mine");
        b.answerAll();
      } else {
        t.mock.timers.enable({ apis: ["Date"], now: Date.now() + MAX_OP_AGE_MS + 1 });
        b.look();
        t.mock.timers.reset();
      }
      assert.deepEqual([server.notes(), b.unsaved(), device.items.size], [START, [], 0], later);
    }
  });

  test("and goes on showing it whatever becomes of the room, read again and after a reload", () => {
    for (const later of ["looks again", "looks again on a full device", "reloads", "reloads once the device has room again"] as const) {
      const server = new Server();
      const device = new Device();
      const [a, b] = [new Window(server, device), new Window(server, device)];
      a.save("one\ntwo");
      a.save(START);
      a.frozen = true;
      b.shows();
      b.waited();
      a.lands();
      device.full = later.includes("device");
      b.hear();
      const loose = () => b.kept.store.getState().loose.size;
      assert.equal(loose(), device.full ? 1 : 0, "a full device lacks the mark, and the page says that it is only there");
      device.full = false;
      assert.deepEqual(mineOf(b.unsaved()), [START]);
      if (later.endsWith("room again")) {
        b.look();
        assert.equal(loose(), 0);
      }
      server.write("one\nTWO");
      b.hear();
      const now = later.startsWith("reloads") ? b.reload() : b;
      now.look();
      assert.deepEqual(mineOf(now.unsaved()), [START], later);
      settle(now, "mine");
      now.answerAll();
      assert.deepEqual([server.notes(), now.unsaved(), device.items.size], ["one\nTWO\nthree", [], 0], later);
    }
  });

  test("and also where the room changes again before the page knows that the window closed", () => {
    const server = new Server();
    const a = new Window(server);
    a.save("one\ntwo");
    a.save(START);
    a.lands();
    a.close();
    const b = new Window(server, a.device);
    server.write("one\nTWO");
    b.hear();
    b.look();
    assert.deepEqual(b.unsaved(), [], "that window may only sleep");
    b.waited();
    assert.deepEqual(mineOf(b.unsaved()), [START]);
    settle(b, "mine");
    b.answerAll();
    assert.deepEqual([server.notes(), b.unsaved(), b.device.items.size], ["one\nTWO\nthree", [], 0]);
  });

  test("and keeps it too where a choice of something else leaves it as the room has it", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    const wolf = (parts: KeptEdit["parts"]) => a.saves(parts, {}, MONSTER, "Stat block Dire Wolf");
    wolf({ ac: { base: 14, mine: 18 } });
    wolf({ ac: { base: 18, mine: 14 }, name: { base: "Dire Wolf", mine: "Mine" } });
    a.frozen = true;
    server.change({ t: "monster.update", monsterId: "m1", patch: { name: "Theirs" } } as ClientOp);
    b.hear();
    b.shows();
    b.waited();
    settle(b, "mine");
    b.answerAll();
    assert.deepEqual([server.state.monsters.m1!.name, server.state.monsters.m1!.ac, b.unsaved()], ["Mine", 14, []]);
    a.lands();
    b.hear();
    assert.deepEqual([server.state.monsters.m1!.ac, mineOf(b.unsaved(), "ac")], [18, [14]]);
    settle(b, "mine");
    b.answerAll();
    assert.deepEqual([server.state.monsters.m1!.name, server.state.monsters.m1!.ac, device.items.size], ["Mine", 14, 0]);
  });

  test("a device that takes nothing leaves it on the page, which says so of each, and takes it once it can", () => {
    const server = new Server();
    const w = new Window(server);
    server.refuses = "no";
    w.save("one\ntwo\na");
    w.answerAll();
    w.device.full = true;
    w.saves({ notes: { base: START, mine: "b" } }, {}, TOKEN, "Token notes of Wolf");
    w.answerAll();
    const { edits, loose: only } = w.kept.store.getState();
    assert.deepEqual(edits.map((e) => [e.name, only.has(e.id)]), [["Card notes of Bree", false], ["Token notes of Wolf", true]]);
    w.device.full = false;
    w.look();
    assert.deepEqual([loose(w), w.device.edits().length], [0, 2]);
  });
});

describe("whose it is, and how long this device keeps it", () => {
  const TEXT = "the duke is in the cellar";
  function refused(server = new Server(), device = new Device()): Window {
    const w = new Window(server, device);
    server.refuses = "no";
    w.saves({ "actor.dmNotes": { base: START, mine: TEXT } });
    w.answerAll();
    server.refuses = null;
    return w;
  }

  test("whoever joins the room on the same device as someone else is shown none of it, and the first finds it again", () => {
    const { server, device } = refused();
    const player = new Window(server, device, P1);
    player.waited();
    assert.deepEqual([player.unsaved(), player.says()], [[], []]);
    player.save("mine", START);
    player.answerAll();
    for (const w of device.windows) w.close();
    const again = new Window(server, device);
    again.waited();
    assert.equal(again.unsaved().length, 1);
  });

  test("it ends with the seat: the device keeps none of it, and the page that was cut off still has it to copy", () => {
    const w = refused();
    w.save("one\ntwo\nthree, landed");
    w.server.write("one\ntwo\nthree, landed");
    w.hear();
    assert.equal(w.device.edits().length, 2);
    endKept(w.kept, w);
    assert.equal(w.device.items.size, 0);
    assert.deepEqual(w.unsaved().map((e) => e.parts), [{ "actor.dmNotes": { base: START, mine: TEXT } }], "what the room held before the cut is no loss");
  });

  test("Forget and a deleted room clear every member's, and no other room's", () => {
    const { device } = refused();
    device.items.set(`${placeOfEdits("r1", "p1")}v1.a`, "{}");
    device.items.set(`${placeOfEdits("r1", "p1")}v7.a`, "{}");
    device.items.set(`${placeOfEdits("r12", "dm1")}v1.a`, "{}");
    device.items.set("rvtt.theme", "dark");
    forgetKeptEdits("r1", device);
    assert.deepEqual([...device.items.keys()], [`${placeOfEdits("r12", "dm1")}v1.a`, "rvtt.theme"]);
  });

  test("what nobody settles ends after its days, in rooms never opened again and in formats never read again too", () => {
    const device = new Device();
    const day = 86_400_000;
    const now = Date.now();
    const keys = [`${placeOfEdits("r1", "dm1")}v1.a`, `${placeOfEdits("r2", "dm1")}v9.b`] as const;
    for (const key of keys) {
      device.items.set(key, JSON.stringify({ at: now }));
      device.items.set(`${key}.old`, JSON.stringify({ at: now - 2 * day }));
    }
    device.items.set(`${keys[0]}.unread`, "what?");
    sweepKeptEdits(now + (KEPT_DAYS - 3) * day, device);
    assert.equal(device.items.size, 4);
    sweepKeptEdits(now + (KEPT_DAYS - 1) * day, device);
    assert.deepEqual([...device.items.keys()], [...keys]);
  });

  test("a device that is full, or holds all it may of one member's, still sends the save", () => {
    for (const fill of [(w: Window) => void (w.device.full = true), (w: Window) => void w.device.items.set(`${placeOfEdits("r1", DM.memberId)}v2.old`, "x".repeat(MOST_KEPT))]) {
      const w = new Window(new Server());
      fill(w);
      w.save("one\ntwo\nthree, mine");
      assert.equal(loose(w), 1);
      assert.equal(onDevice(w.kept), 0);
      w.answerAll();
      assert.deepEqual([w.server.notes(), loose(w)], ["one\ntwo\nthree, mine", 0]);
    }
  });

  test("the version before counts for nothing beside the next, and stays where that finds no room", () => {
    const w = new Window(new Server());
    w.drop();
    w.device.items.set(`${placeOfEdits("r1", DM.memberId)}v2.old`, "x".repeat(MOST_KEPT - 14_000));
    w.save("a".repeat(MOST));
    w.save("b".repeat(MOST));
    assert.deepEqual([loose(w), mineOf(w.device.edits())], [0, ["b".repeat(MOST)]]);
    w.device.full = true;
    w.save("c");
    assert.deepEqual([loose(w), mineOf(w.device.edits())], [1, ["b".repeat(MOST)]]);
  });

  test("who may no longer change it can copy it, and it is never sent again by itself", () => {
    const { server, device } = refused(new Server(), new Device());
    for (const w of device.windows) w.close();
    const words = [...device.items];
    const player = new Window(server, device, { memberId: "dm1", role: "player" });
    player.waited();
    assert.deepEqual([player.unsaved().length, player.sent, [...device.items]], [1, [], words]);
    const [edit] = player.unsaved();
    const room = server.state;
    assert.deepEqual([mayStillSave(room, player.who, edit!), mayStillSave(room, null, edit!), mayStillSave(room, { memberId: "dm1", role: "dm" }, edit!)], [false, false, true]);
    // The owner of the card may write its notes, until it is someone else's.
    const notes = { target: NOTES, parts: { "actor.notes": { base: START, mine: "mine" } } } as const;
    assert.equal(mayStillSave(room, P1, notes), true);
    server.change({ t: "character.update", characterId: "bree", patch: { ownerIds: ["p2"] } });
    assert.equal(mayStillSave(server.state, P1, notes), false);
  });

  test("a save sent as someone's rights end is refused once and stays theirs", () => {
    const server = new Server();
    const w = new Window(server, new Device(), P1);
    w.save("one\ntwo\nmine", START);
    server.change({ t: "character.update", characterId: "bree", patch: { ownerIds: ["p2"], actor: { notes: "ONE\ntwo\nthree" } } } as ClientOp);
    w.answerAll();
    assert.deepEqual([w.sent.length, w.unsaved().length, server.notes()], [1, 1, "ONE\ntwo\nthree"]);
  });
});
