import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { DM, P1 } from "#shared/testutil.ts";
import { chosen, endKept, mayStillSave, NOT_SENT, onDevice, reread, saveEdit, settleEdit, TOO_LONG_TOGETHER } from "./kept.ts";
import { Device, KEY, MONSTER, NOTES, Server, START, TOKEN, Window } from "./testing.ts";
import { forgetKeptEdits, keyOfEdits, KEPT_DAYS, MOST_KEPT, sweepKeptEdits } from "./device.ts";

/** What a person wrote, from the save to the room or back to them (testing.ts). */

/** The most characters a note holds. */
const MOST = 4000;

describe("a save that nobody else crosses", () => {
  test("is kept on the device until the room has it, and nothing is said", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    assert.match(w.device.getItem(KEY)!, /four/);
    assert.equal(onDevice(w.kept), 1);
    w.answerAll();
    assert.equal(onDevice(w.kept), 0);
    assert.equal(w.server.notes(), "one\ntwo\nthree\nfour");
    assert.equal(w.device.items.size, 0);
    assert.deepEqual(w.says(), []);
    assert.deepEqual(w.ends, [{ kind: "saved", joined: false }]);
  });

  for (const predicts of [true, false]) {
    test(`three in a row go through before the first is answered, with a view that ${predicts ? "shows" : "does not show"} them yet`, () => {
      const w = new Window(new Server());
      w.predicts = predicts;
      w.save("A", START);
      w.save("AB", "A");
      w.save("ABC", "AB");
      assert.equal(w.waiting.length, 3);
      w.answerAll();
      assert.equal(w.server.notes(), "ABC");
      assert.equal(w.sent.length, 3);
      assert.deepEqual([w.says(), w.device.items.size], [[], 0]);
    });
  }

  test("each part of a character and of a token takes a save right after a save", () => {
    for (const [target, part, read] of [
      [NOTES, "actor.notes", (s: RoomState) => s.characters.bree!.actor.notes],
      [NOTES, "actor.dmNotes", (s: RoomState) => s.characters.bree!.actor.dmNotes],
      [TOKEN, "notes", (s: RoomState) => s.tokens.wolf!.notes],
    ] as const) {
      const w = new Window(new Server());
      const texts = [START, "  first \n\n", "", "last\t"];
      for (let i = 1; i < texts.length; i++) w.save(texts[i]!, texts[i - 1]!, target, part);
      w.answerAll();
      assert.equal(read(w.server.state), "last\t", part);
      assert.equal(w.sent.length, 3, part);
      assert.deepEqual(w.says(), [], part);
    }
  });

  test("one that changes nothing sends nothing", () => {
    const w = new Window(new Server());
    w.save(START);
    assert.equal(w.sent.length, 0);
    assert.equal(w.device.items.size, 0);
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
    assert.deepEqual(w.says(), ["Card notes of Bree had changed meanwhile. Both changes are saved."]);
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
    assert.deepEqual(w.says(), ["Not saved: Card notes of Bree. Your version is still here."]);
    assert.match(w.device.getItem(KEY)!, /mine/);
  });

  test("while two saves are out keeps the words of the second, which holds the first's", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.save("one\ntwo\nthree\nfour\nfive");
    w.server.write("theirs\ntwo\nthree");
    w.answerAll();
    assert.equal(w.server.notes(), "theirs\ntwo\nthree\nfour\nfive");
    assert.equal(w.unsaved().length, 0);
    assert.equal(w.says().length, 1);
  });

  test("between two saves, the first of them taken, compares the second with the first", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.save("one\ntwo\nthree\nfour\nfive");
    w.answer();
    w.server.write("one\ntwo\nthree");
    w.answerAll();
    // Someone took "four" out again, so only "five" comes back with it.
    assert.equal(w.server.notes(), "one\ntwo\nthree\nfive");
  });

  test("offers no way that would be too long", () => {
    const w = new Window(new Server());
    const [theirs, mine] = [`one\n${"x".repeat(MOST - 20)}\nthree`, `one\n${"y".repeat(100)}\nthree`];
    w.server.write(theirs);
    w.save(mine);
    w.answerAll();
    const edit = w.unsaved()[0]!;
    const room = w.room.getState().view;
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

  test("that is too long together says so and keeps what was typed", () => {
    const w = new Window(new Server());
    w.server.write(`${"x".repeat(MOST - 20)}\n${START}`);
    w.hear();
    w.save(`${START}\n${"y".repeat(100)}`, START);
    assert.equal(w.sent.length, 0);
    assert.equal(w.unsaved()[0]!.why, TOO_LONG_TOGETHER);
    assert.deepEqual(w.unsaved()[0]!.parts["actor.notes"], { base: START, mine: `${START}\n${"y".repeat(100)}` });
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
    settleEdit(w.kept, w, w.unsaved()[0]!, "mine");
    w.answerAll();
    assert.equal(w.server.notes(), "one\ntwo\nfour");
    assert.deepEqual([w.says(), w.device.items.size], [[], 0]);
  });

  test("since it is no longer theirs to write keeps the text", () => {
    const w = new Window(new Server(), new Device(), P1);
    w.save("one\ntwo\nfour");
    w.server.state = { ...w.server.state, characters: { bree: { ...w.server.state.characters.bree!, ownerIds: [] } } };
    w.answerAll();
    assert.equal(w.unsaved().length, 1);
    assert.ok(w.unsaved()[0]!.why);
  });

  test("since the thing is gone keeps the text, and only letting go of it is left", () => {
    const w = new Window(new Server());
    w.server.state = { ...w.server.state, characters: {} };
    w.predicts = false;
    w.save("one\ntwo\nfour");
    w.answerAll();
    const [edit] = w.unsaved();
    assert.ok(edit);
    for (const choice of ["mine", "theirs", "both"] as const) settleEdit(w.kept, w, edit, choice);
    assert.equal(w.unsaved().length, 1);
    settleEdit(w.kept, w, edit, "discard");
    assert.equal(w.unsaved().length, 0);
  });

  test("a text no op can hold is kept too", () => {
    const w = new Window(new Server());
    w.save("z".repeat(MOST + 1));
    assert.equal(w.unsaved()[0]!.why, NOT_SENT);
  });
});

describe("a save whose answer never comes", () => {
  test("is let go once the room is seen to hold it", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.loseAnswer();
    assert.deepEqual([w.unsaved().length, w.device.items.size, w.says()], [0, 0, []]);
  });

  test("and which the room does not hold is asked about, never sent again by itself", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    w.server.refuses = "";
    w.waiting.shift()!.onAnswer!("unknown", undefined, "snapshot");
    assert.equal(w.unsaved().length, 1);
    assert.equal(w.sent.length, 1);
  });

  test("and which was too old to send waits for the snapshot", () => {
    const w = new Window(new Server());
    w.save("one\ntwo\nthree\nfour");
    const { onAnswer } = w.waiting.shift()!;
    onAnswer!("unknown", undefined, "expired");
    assert.deepEqual(w.says(), []);
    const late = Date.now() + 20_000;
    const now = Date.now;
    Date.now = () => late;
    try {
      w.open();
    } finally {
      Date.now = now;
    }
    assert.equal(w.unsaved().length, 1);
    assert.equal(w.says().length, 1);
    w.open();
    assert.equal(w.says().length, 1);
  });

  test("and whoever waits for that save hears its end from the snapshot too", () => {
    for (const landed of [true, false]) {
      const w = new Window(new Server());
      w.save("one\ntwo\nthree\nfour");
      w.waiting.shift()!.onAnswer!("unknown", undefined, "expired");
      assert.equal(w.ends.length, 0);
      if (landed) w.server.write("one\ntwo\nthree\nfour");
      w.hear();
      w.open();
      assert.deepEqual([w.ends.map((e) => e.kind), w.unsaved().length], [[landed ? "saved" : "unsaved"], landed ? 0 : 1]);
    }
  });
});

describe("a stat block's lines", () => {
  const bite = (text: string) => [{ name: "Bite", text }];

  test("go in one save, and one that meets another's change waits with all of them", () => {
    const w = new Window(new Server());
    const save = () => saveEdit(w.kept, w, { name: "Dire Wolf", target: MONSTER, parts: { ac: { base: 14, mine: 16 }, actions: { base: bite(START), mine: bite("one\nmine\nthree") }, defaultImage: { base: null, mine: { icon: "lorc/wolf-head", color: "#336699" } } } });
    w.server.change({ t: "monster.update", monsterId: "m1", patch: { actions: bite("ONE\ntwo\nthree"), cr: "3" } });
    save();
    w.answerAll();
    const block = w.server.state.monsters.m1!;
    assert.deepEqual([block.ac, block.cr, block.actions, block.defaultImage], [16, "3", bite("ONE\nmine\nthree"), { icon: "lorc/wolf-head", color: "#336699" }]);
    assert.equal(w.sent.length, 2);
    assert.deepEqual(w.says(), ["Dire Wolf had changed meanwhile. Both changes are saved."]);

    const again = new Window(new Server());
    again.server.change({ t: "monster.update", monsterId: "m1", patch: { ac: 15 } });
    saveEdit(again.kept, again, { name: "Dire Wolf", target: MONSTER, parts: { ac: { base: 14, mine: 16 }, actions: { base: bite(START), mine: bite("mine") } } });
    again.answerAll();
    assert.equal(again.server.state.monsters.m1!.ac, 15);
    settleEdit(again.kept, again, again.unsaved()[0]!, "both");
    assert.equal(again.unsaved().length, 1, "a number cannot be both");
    settleEdit(again.kept, again, again.unsaved()[0]!, "theirs");
    again.answerAll();
    assert.deepEqual([again.server.state.monsters.m1!.ac, again.server.state.monsters.m1!.actions], [15, bite("mine")], "the line nobody else changed is saved either way");
  });
});

describe("a page loaded again", () => {
  /** The device after a window wrote with no connection and was closed. */
  function closedOffline(server: Server): Device {
    const w = new Window(server);
    w.save("one\nmine\nthree");
    const held = JSON.parse(w.device.getItem(KEY)!) as { at: number }[];
    w.device.setItem(KEY, JSON.stringify(held.map((e) => ({ ...e, at: e.at - 60_000 }))));
    return w.device;
  }

  test("tells of what never reached the room, and saves it when asked", () => {
    const server = new Server();
    const w = new Window(server, closedOffline(server));
    assert.deepEqual(w.says(), ["Not saved: Card notes of Bree. Your version is still here."]);
    assert.equal(w.sent.length, 0);
    settleEdit(w.kept, w, w.unsaved()[0]!, "mine");
    w.answerAll();
    assert.equal(server.notes(), "one\nmine\nthree");
    assert.equal(w.device.items.size, 0);
  });

  test("offers both where someone changed the same line since", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\ntheirs\nthree");
    for (const [choice, notes] of [
      ["theirs", "one\ntheirs\nthree"],
      ["both", "one\ntheirs\nmine\nthree"],
      ["mine", "one\nmine\nthree"],
    ] as const) {
      const again = new Device();
      again.items.set(KEY, device.getItem(KEY)!);
      const w = new Window(server, again);
      const before = server.state;
      settleEdit(w.kept, w, w.unsaved()[0]!, choice);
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
      settleEdit(w.kept, w, w.unsaved()[0]!, choice);
      w.answerAll();
      assert.deepEqual([server.notes(), w.unsaved().length], [notes, 0], choice);
    }
  });

  test("a choice crossed by a third change is never a word lost", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\ntheirs\nthree");
    const w = new Window(server, device);
    settleEdit(w.kept, w, w.unsaved()[0]!, "mine");
    server.write("one\na third\nthree");
    w.answerAll();
    assert.equal(server.notes(), "one\na third\nthree");
    assert.deepEqual(w.unsaved()[0]!.parts["actor.notes"], { base: "one\ntheirs\nthree", mine: "one\nmine\nthree" });
  });

  test("says nothing of what the room holds by now", () => {
    const server = new Server();
    const device = closedOffline(server);
    server.write("one\nmine\nthree\nand more");
    const w = new Window(server, device);
    assert.deepEqual([w.unsaved().length, w.says(), device.items.size], [0, [], 0]);
  });

  test("leaves a save just made in another window to that window", () => {
    const server = new Server();
    const device = new Device();
    const first = new Window(server, device);
    first.save("one\nmine\nthree");
    const second = new Window(server, device);
    assert.deepEqual([second.unsaved().length, second.says()], [0, []]);
    clearTimeout(second.kept.timer);
    first.answerAll();
    assert.equal(device.items.size, 0);
  });

  test("reads nothing it does not know", () => {
    for (const raw of ["{", "7", "[null, 3, {}]", JSON.stringify([{ id: "a", at: 1, name: "x", state: "unsaved", target: { t: "room.delete" }, parts: { x: { base: 1, mine: 2 } } }])]) {
      const device = new Device();
      device.items.set(KEY, raw);
      assert.deepEqual(new Window(new Server(), device).unsaved(), [], raw);
    }
  });
});

describe("two windows of one person", () => {
  test("neither drops what the other keeps", () => {
    const server = new Server();
    const device = new Device();
    const [a, b] = [new Window(server, device), new Window(server, device)];
    server.refuses = "no";
    a.save("one\ntwo\na");
    b.save("one\ntwo\nb");
    a.answerAll();
    b.answerAll();
    reread(a.kept);
    assert.equal(a.unsaved().length, 2);
    settleEdit(b.kept, b, b.unsaved()[0]!, "discard");
    reread(a.kept);
    assert.equal(a.unsaved().length, 1);
  });

  test("a device that takes nothing keeps it on the page, and takes it all once it can", () => {
    const server = new Server();
    const w = new Window(server);
    w.device.items.set(KEY, JSON.stringify([{ id: "old", at: 1, name: "Old", state: "unsaved", target: TOKEN, parts: { notes: { base: "x", mine: "y" } } }]));
    w.device.full = true;
    server.refuses = "no";
    w.save("one\ntwo\na");
    w.answerAll();
    assert.equal(w.kept.store.getState().durable, false);
    assert.equal(w.unsaved().at(-1)?.name, "Card notes of Bree");
    w.device.full = false;
    reread(w.kept);
    assert.equal(w.kept.store.getState().durable, true);
    assert.deepEqual(w.unsaved().map((e) => e.name), ["Old", "Card notes of Bree"]);
  });
});

describe("whose it is, and how long this device keeps it", () => {
  const TEXT = "the duke is in the cellar";
  function refused(server = new Server(), device = new Device()): Window {
    const w = new Window(server, device);
    server.refuses = "no";
    w.save(TEXT, START, NOTES, "actor.dmNotes");
    w.answerAll();
    server.refuses = null;
    return w;
  }

  test("whoever joins the room on the same device as someone else is shown none of it, and the first finds it again", () => {
    const { server, device } = refused();
    const player = new Window(server, device, P1);
    assert.deepEqual([player.unsaved(), player.says()], [[], []]);
    player.save("mine", START);
    player.answerAll();
    assert.equal(new Window(server, device).unsaved().length, 1);
  });

  test("it ends with the seat: the device keeps none of it, and the page that was cut off still has it to copy", () => {
    const w = refused();
    w.save("one\ntwo\nthree, landed");
    w.server.change({ t: "character.update", characterId: "bree", patch: { actor: { notes: "one\ntwo\nthree, landed" } } });
    w.room.setState({ confirmed: w.server.state });
    assert.match(w.device.getItem(KEY)!, /landed/);
    endKept(w.kept, w);
    assert.equal(w.device.items.size, 0);
    assert.deepEqual(w.unsaved().map((e) => e.parts), [{ "actor.dmNotes": { base: START, mine: TEXT } }], "what the room held before the cut is no loss");
  });

  test("Forget and a deleted room clear every member's, and no other room's", () => {
    const { device } = refused();
    device.setItem(keyOfEdits("r1", "p1"), "[]");
    device.setItem(keyOfEdits("r12", "dm1"), "[]");
    device.setItem("rvtt.theme", "dark");
    forgetKeptEdits("r1", device);
    assert.deepEqual([...device.items.keys()], [keyOfEdits("r12", "dm1"), "rvtt.theme"]);
  });

  test("what nobody settles ends after its days, in rooms never opened again too", () => {
    const { device } = refused();
    const edit = JSON.parse(device.getItem(KEY)!)[0] as { at: number };
    const day = 86_400_000;
    device.setItem(KEY, JSON.stringify([{ ...edit, at: edit.at - 2 * day }, edit]));
    device.setItem(keyOfEdits("r2", "dm1"), JSON.stringify([{ ...edit, at: edit.at - 2 * day }]));
    sweepKeptEdits(edit.at + (KEPT_DAYS - 3) * day, device);
    assert.equal(device.items.size, 2);
    sweepKeptEdits(edit.at + (KEPT_DAYS - 1) * day, device);
    assert.deepEqual([...device.items.entries()], [[KEY, JSON.stringify([edit])]]);
  });

  test("a device that is full, or holds all it may of one member's, still sends the save", () => {
    for (const fill of [(w: Window) => void (w.device.full = true), (w: Window) => w.device.setItem(KEY, JSON.stringify([{ id: "old", at: Date.now(), name: "x".repeat(MOST_KEPT), state: "unsaved", target: TOKEN, parts: { notes: { base: "x", mine: "y" } } }]))]) {
      const w = new Window(new Server());
      fill(w);
      w.save("one\ntwo\nthree, mine");
      assert.equal(w.kept.store.getState().durable, false);
      assert.equal(onDevice(w.kept), 0);
      w.answerAll();
      assert.equal(w.server.notes(), "one\ntwo\nthree, mine");
    }
  });

  test("who may no longer change it can copy it, and it is never sent again by itself", () => {
    const { server, device } = refused(new Server(), new Device());
    const words = device.getItem(KEY)!;
    const player = new Window(server, device, { memberId: "dm1", role: "player" });
    assert.equal(player.unsaved().length, 1);
    player.open();
    assert.deepEqual([player.sent, device.getItem(KEY)], [[], words]);
    const [edit] = player.unsaved();
    const room = player.room.getState().view;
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
    server.change({ t: "character.update", characterId: "bree", patch: { ownerIds: ["p2"], actor: { notes: "ONE\ntwo\nthree" } } });
    w.answerAll();
    assert.deepEqual([w.sent.length, w.unsaved().length, server.notes()], [1, 1, "ONE\ntwo\nthree"]);
  });
});

/**
 * Many random runs of two people's windows on one note, the first of them on
 * two devices' worth of pages loaded again: saves with and without a word of
 * the other's change, answers that come, that are lost, and that come late.
 * Everyone only ever adds words, so whatever was joined, refused or sent
 * again, each word saved is in the room at the end or waits as unsaved for
 * the one who wrote it. And whoever chooses Keep both for all that waits
 * finds every word in the room.
 */
describe("two people write one note, through random sequences (process rule: state machines)", () => {
  function seeded(seed: number): () => number {
    let x = seed;
    return () => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x >>> 0) / 0x1_0000_0000;
    };
  }

  function run(seed: number): { unsaved: number; joined: number } {
    const random = seeded(seed * 7919);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const server = new Server();
    const devices = [new Device(), new Device()];
    const windows = devices.map((device, i) => {
      const w = new Window(server, device, i === 0 ? DM : P1);
      w.predicts = random() < 0.8;
      return w;
    });
    // What each person's field was opened on, as in NoteField: the note of a moment ago, for a while.
    const base = windows.map((w) => w.shown());
    const words: string[] = [];
    const trace: string[] = [];
    let joined = 0;
    const fail = (message: string): never => assert.fail(`seed ${seed}: ${message}\n${trace.join("\n")}\nroom: ${JSON.stringify(server.notes())}`);
    for (let step = 0; step < 40; step++) {
      const i = random() < 0.5 ? 0 : 1;
      const w = windows[i]!;
      const event = pick(["open", "save", "save", "answer", "answer", "answer", "lose", "hear", "reload"] as const);
      trace.push(`${step} ${i} ${event}`);
      if (event === "open") base[i] = w.shown();
      else if (event === "save") {
        const word = `w${words.length}`;
        words.push(word);
        const lines = base[i]!.split("\n");
        const at = Math.floor(random() * lines.length);
        if (random() < 0.7) lines[at] += ` ${word}`;
        else lines.splice(at, 0, word);
        w.save(lines.join("\n"), base[i]);
        // The field shows the note again, however the save ended.
        base[i] = w.shown();
      } else if (event === "answer" && w.waiting.length > 0) w.answer();
      else if (event === "lose" && w.waiting.length > 0) w.loseAnswer();
      else if (event === "hear") w.hear();
      else if (event === "reload" && w.waiting.length === 0) {
        joined += w.ends.filter((e) => e.kind === "saved" && e.joined).length;
        windows[i] = new Window(server, devices[i], w.who);
        base[i] = windows[i]!.shown();
      }
    }
    for (const w of windows) w.answerAll();
    for (const w of windows) w.hear();
    const has = (text: unknown, word: string) => String(text).split(/\s+/).includes(word);
    const waiting = windows.flatMap((w) => w.unsaved().map((edit) => edit.parts["actor.notes"]!.mine));
    for (const word of words) if (!has(server.notes(), word) && !waiting.some((text) => has(text, word))) fail(`${word} is lost. Unsaved: ${JSON.stringify(waiting)}`);
    for (const w of windows)
      for (let edit = w.unsaved()[0]; edit; edit = w.unsaved()[0]) {
        const was = server.notes();
        settleEdit(w.kept, w, edit, "both");
        w.answerAll();
        for (const other of windows) other.hear();
        trace.push(`chosen ${JSON.stringify(edit.parts["actor.notes"])} over ${JSON.stringify(was)} gives ${JSON.stringify(server.notes())}`);
      }
    for (const word of words) if (!has(server.notes(), word)) fail(`${word} is lost once all is chosen`);
    joined += windows.flatMap((w) => w.ends).filter((e) => e.kind === "saved" && e.joined).length;
    return { unsaved: waiting.length, joined };
  }

  test("3000 random runs", () => {
    let [unsaved, joined] = [0, 0];
    for (let seed = 1; seed <= 3000; seed++) {
      const seen = run(seed);
      unsaved += seen.unsaved;
      joined += seen.joined;
    }
    assert.ok(unsaved > 300 && joined > 300, `${unsaved} waited for their writer, ${joined} were joined`);
  });
});
