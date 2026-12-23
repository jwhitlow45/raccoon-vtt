import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FakeClock } from "../../state/testing.ts";
import { Announcer, SETTLE_MS, type Channel, type Item } from "./service.ts";

function heard(a: Announcer, channel: Channel = "room"): string[] {
  const out: string[] = [];
  a.listen(channel, (s) => out.push(s.text));
  return out;
}

const move = (token: string, where: string, seq: number): Item => ({ key: `move:${token}:${seq}`, text: `${token} moved to ${where}.`, channel: "room", kind: "move", settle: token, where });
const line = (id: string, text = `Line ${id}.`): Item => ({ key: `line:${id}`, text, channel: "room", kind: "line" });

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
    clock.advance(SETTLE_MS);
    assert.deepEqual(said, ["Goblin moved to I5."]);
  });

  test("D5 to E5 to D5, each settled, says three lines, and a walk back before it settles says nothing", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.baseline(new Map([["Goblin", "C5"]]));
    for (const [i, cell] of ["D5", "E5", "D5"].entries()) {
      a.say([move("Goblin", cell, i)]);
      clock.advance(SETTLE_MS + 10);
    }
    assert.deepEqual(said, ["Goblin moved to D5.", "Goblin moved to E5.", "Goblin moved to D5."]);
    a.say([move("Goblin", "F5", 9)]);
    clock.advance(100);
    a.say([move("Goblin", "D5", 10)]);
    clock.advance(SETTLE_MS + 10);
    assert.equal(said.length, 3, "a walk that ended where it began was said");
  });

  test("one flush names three lines, then how many more the Log holds, and more than three moves are counted", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const said = heard(a);
    a.say(["1", "2", "3", "4", "5", "6"].map((id) => line(id)));
    assert.deepEqual(said, ["Line 1. Line 2. Line 3. And 3 more in the Log."]);
    a.baseline(new Map());
    a.say(["a", "b", "c", "d", "e"].map((t, i) => move(t, "A1", i)));
    clock.advance(SETTLE_MS);
    assert.deepEqual(said.slice(1), ["5 tokens moved."]);
    a.say(["f", "g"].map((t, i) => move(t, "A1", i)));
    clock.advance(SETTLE_MS);
    assert.deepEqual(said.slice(2), ["f moved to A1. g moved to A1."]);
  });

  test("an occurrence is said once however often it is offered", () => {
    const a = new Announcer(new FakeClock());
    const said = heard(a);
    a.say([line("1")]);
    a.say([line("1"), line("2")]);
    assert.deepEqual(said, ["Line 1.", "Line 2."]);
  });

  test("a closed gate says nothing and empties the regions, and noMoves keeps everything but moves", () => {
    const clock = new FakeClock();
    const a = new Announcer(clock);
    const room = heard(a);
    const alert = heard(a, "alert");
    a.say([line("1")]);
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

  test("toasts and lines of one flush are one utterance, lines first", () => {
    const a = new Announcer(new FakeClock());
    const said = heard(a);
    a.say([{ key: "toast:1", text: "Undid moving Thorn.", channel: "room", kind: "toast" }, line("1")]);
    assert.deepEqual(said, ["Line 1. Undid moving Thorn."]);
  });
});
