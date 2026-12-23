import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FakeClock } from "../../state/testing.ts";
import { Announcer, KEPT_MS, SETTLE_MS, TOGETHER_MS, type Channel, type Item } from "./service.ts";

function heard(a: Announcer, channel: Channel = "room"): string[] {
  const out: string[] = [];
  a.listen(channel, (s) => out.push(s.text));
  return out;
}

const move = (token: string, where: string, seq: number): Item => ({ key: `move:${token}:${seq}`, text: `${token} moved to ${where}.`, channel: "room", kind: "move", settle: token, where });
const line = (id: string, text = `Line ${id}.`): Item => ({ key: `line:${id}`, text, channel: "room", kind: "line" });
const toast = (id: string, text: string): Item => ({ key: `toast:${id}`, text, channel: "room", kind: "toast" });

describe("the announcer", () => {
  test("five arrow presses say one line, half a second after the last lands", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.baseline(new Map([["Goblin", "D5"]]));
    for (let i = 0; i < 5; i++) {
      a.say([move("Goblin", `${String.fromCharCode(69 + i)}5`, i)]);
      clock.advance(200);
    }
    assert.deepEqual(said, []);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.deepEqual(said, ["Goblin moved to I5."]);
  });

  test("D5 to E5 to D5, each settled, says three lines, and a walk back before it settles says nothing", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.baseline(new Map([["Goblin", "C5"]]));
    for (const [i, cell] of ["D5", "E5", "D5"].entries()) {
      a.say([move("Goblin", cell, i)]);
      clock.advance(SETTLE_MS + TOGETHER_MS);
    }
    assert.deepEqual(said, ["Goblin moved to D5.", "Goblin moved to E5.", "Goblin moved to D5."]);
    a.say([move("Goblin", "F5", 9)]);
    clock.advance(100);
    a.say([move("Goblin", "D5", 10)]);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.equal(said.length, 3, "a walk that ended where it began was said");
  });

  test("one flush names three lines, then how many more the Log holds, and more than three moves are counted", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say(["1", "2", "3", "4", "5", "6"].map((id) => line(id)));
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Line 1. Line 2. Line 3. And 3 more in the Log."]);
    a.baseline(new Map());
    a.say(["a", "b", "c", "d", "e"].map((t, i) => move(t, "A1", i)));
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.deepEqual(said.slice(1), ["", "5 tokens moved."]);
    a.say(["f", "g"].map((t, i) => move(t, "A1", i)));
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.deepEqual(said.slice(3), ["f moved to A1. g moved to A1."]);
  });

  test("what explains a move is asked as that move is said, and said last in the same message", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    const asked: number[] = [];
    const why = () => {
      asked.push(clock.now());
      return "Goblin is in Wolf's space.";
    };
    const stop = a.follow("Goblin", why);
    assert.equal(a.awaits("Goblin"), false);
    a.say([move("Goblin", "D7", 1), move("Elk", "A1", 2)]);
    clock.advance(SETTLE_MS);
    assert.equal(a.awaits("Goblin"), true);
    a.say([toast("1", "Saved."), line("9")]);
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Line 9. Saved. Goblin moved to D7. Elk moved to A1. Goblin is in Wolf's space."]);
    assert.deepEqual(asked, [SETTLE_MS + TOGETHER_MS]);
    assert.equal(a.awaits("Goblin"), false);
    // A move that ends where it was last said, one the switch keeps quiet and another token's bring no question.
    a.say([move("Goblin", "D7", 3)]);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    a.gate("noMoves");
    a.say([move("Goblin", "D8", 4)]);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    a.gate("all");
    a.say([move("Elk", "A2", 5)]);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.equal(asked.length, 1);
    // Taking back an old one leaves the newer.
    const last = a.follow("Goblin", () => "Goblin is in Elk's space.");
    stop();
    a.say([move("Goblin", "D9", 6)]);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.deepEqual([asked.length, said.at(-1)], [1, "Goblin moved to D9. Goblin is in Elk's space."]);
    last();
    a.say([move("Goblin", "E9", 7)]);
    clock.advance(SETTLE_MS + TOGETHER_MS);
    assert.deepEqual([asked.length, said.at(-1)], [1, "Goblin moved to E9."]);
  });

  test("an occurrence is said once however often it is offered", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say([line("1")]);
    clock.advance(TOGETHER_MS);
    a.say([line("1"), line("2")]);
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Line 1.", "Line 2."]);
  });

  test("a closed gate says nothing and empties the regions, and noMoves keeps everything but moves", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const room = heard(a);
    const alert = heard(a, "alert");
    a.say([line("1")]);
    clock.advance(TOGETHER_MS);
    a.gate("none");
    assert.deepEqual(room, ["Line 1.", ""], "the room region kept its words through a closed gate");
    assert.deepEqual(alert, [""]);
    a.say([line("2"), { key: "notice:x", text: "Thistle is dying.", channel: "alert", kind: "notice" }]);
    a.gate("noMoves");
    a.say([move("Goblin", "D5", 1), line("3")]);
    clock.advance(SETTLE_MS * 2);
    assert.deepEqual(room, ["Line 1.", "", "Line 3."]);
    assert.deepEqual(alert, [""]);
  });

  test("said words leave their region after a toast's time, and each message starts it again", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const room = heard(a);
    const alert = heard(a, "alert");
    a.say([line("1"), { key: "notice:x", text: "Thistle is dying.", channel: "alert", kind: "notice" }]);
    clock.advance(KEPT_MS - TOGETHER_MS);
    assert.deepEqual(alert, ["Thistle is dying."]);
    a.say([line("2")]);
    clock.advance(TOGETHER_MS);
    assert.deepEqual(alert, ["Thistle is dying.", ""]);
    clock.advance(KEPT_MS - 1);
    assert.deepEqual(room, ["Line 1.", "Line 2."], "the first message's end took the second's words");
    clock.advance(1);
    assert.deepEqual(room, ["Line 1.", "Line 2.", ""]);
    assert.equal(KEPT_MS, 5_000, "a toast's own time");
    assert.equal(a.again(), "", "words already gone followed the region");
  });

  test("a withdrawn toast leaves the region at once, with other news said beside it, which is not said again, and one still waiting is said", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say([toast("1", "Not saved.")]);
    a.withdraw(new Set(["toast:1"]));
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Not saved."]);
    a.withdraw(new Set(["toast:9"]));
    assert.equal(said.length, 1);
    a.withdraw(new Set(["toast:1"]));
    assert.deepEqual(said, ["Not saved.", ""]);
    a.say([toast("2", "Moved."), line("3")]);
    clock.advance(TOGETHER_MS);
    a.withdraw(new Set(["toast:2"]));
    assert.deepEqual(said.slice(2), ["Line 3. Moved.", ""]);
    clock.advance(SETTLE_MS + KEPT_MS);
    assert.equal(said.length, 4, "what was left of the message was read out again");
    assert.equal(a.again(), "");
  });

  test("a move still waiting is dropped by a baseline and by a gate that drops moves", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say([move("Goblin", "D5", 1)]);
    a.baseline(new Map([["Goblin", "D5"]]));
    clock.advance(SETTLE_MS * 2);
    a.say([move("Goblin", "E5", 2)]);
    a.gate("noMoves");
    a.gate("all");
    clock.advance(SETTLE_MS * 2);
    assert.deepEqual(said, []);
  });

  test("a line and the toast that comes just after it are one message, lines first, and the wait does not start again", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say([toast("1", "Undid moving Thorn.")]);
    clock.advance(TOGETHER_MS - 1);
    a.say([line("1")]);
    assert.deepEqual(said, []);
    clock.advance(1);
    assert.deepEqual(said, ["Line 1. Undid moving Thorn."]);
  });

  test("an alert waits for nothing", () => {
    const a = new Announcer(new FakeClock());
    const said = heard(a, "alert");
    a.say([{ key: "notice:x", text: "Thistle is dying.", channel: "alert", kind: "notice" }]);
    assert.deepEqual(said, ["Thistle is dying."]);
  });

  test("a line is said as it reads when it is said, and not at all once it no longer reads", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    let words: string | null = "Goblin takes 7 damage, 3/10 left.";
    a.say([{ ...line("1", words), read: () => words }]);
    words = "Goblin takes damage.";
    clock.advance(TOGETHER_MS);
    a.say([{ ...line("2"), read: () => words }]);
    words = null;
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Goblin takes damage."]);
    assert.equal(a.again(), "", "the last message is still offered once its line is gone");
  });

  test("a snapshot drops the lines still waiting and keeps a toast, and a closed gate drops both", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say([line("1"), toast("1", "Players moved to Cave.")]);
    a.baseline(new Map());
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Players moved to Cave."]);
    a.say([line("2"), toast("2", "Undid moving Thorn.")]);
    a.gate("none");
    a.gate("all");
    clock.advance(TOGETHER_MS);
    assert.deepEqual(said, ["Players moved to Cave.", ""]);
  });

  test("a line that reads another way once it was said leaves the region, and is not read out again", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    let words: string | null = "Goblin takes 7 damage, 3/10 left.";
    a.say([{ ...line("1"), read: () => words }, line("2")]);
    clock.advance(TOGETHER_MS);
    a.recheck();
    assert.deepEqual(said, ["Goblin takes 7 damage, 3/10 left. Line 2."], "an update that changes nothing took the words");
    words = "Goblin takes damage.";
    a.recheck();
    a.recheck();
    clock.advance(SETTLE_MS + KEPT_MS);
    assert.deepEqual(said.slice(1), [""]);
  });

  test("words that say nothing leave the message before them in the region, still checked", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    let held: string | null = "Goblin takes 7 damage.";
    a.say([{ ...line("1"), read: () => held }]);
    clock.advance(TOGETHER_MS);
    a.say([{ ...line("2"), read: () => null }]);
    clock.advance(TOGETHER_MS);
    held = null;
    a.recheck();
    assert.deepEqual(said, ["Goblin takes 7 damage.", ""]);
  });

  test("the last message, for a region that moved before it held it, is offered whole or, once any of it may no longer be said, not at all", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    a.baseline(new Map([["Goblin", "D5"]]));
    a.say([move("Goblin", "E5", 1)]);
    clock.advance(SETTLE_MS);
    a.say([line("1"), toast("1", "Undid moving Thorn.")]);
    clock.advance(TOGETHER_MS);
    assert.equal(a.again(), "Line 1. Undid moving Thorn. Goblin moved to E5.");
    a.stand(new Map([["Goblin", null]]));
    assert.equal(a.again(), "");
    a.say([line("2")]);
    clock.advance(TOGETHER_MS);
    a.baseline(new Map());
    assert.equal(a.again(), "", "a line from before a snapshot is still offered");
    a.say([line("3")]);
    clock.advance(TOGETHER_MS);
    a.gate("none");
    assert.equal(a.again(), "");
  });
});
