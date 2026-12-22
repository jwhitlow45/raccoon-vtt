import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { describeEvent, displayLog, mergeLog, rollText, trimmedOff, type LogNames } from "./logText.ts";
import type { LogEntry, LogEvent, RollTest } from "./model.ts";
import type { TokenLabel } from "./numbering.ts";
import { character, room, token } from "./testutil.ts";

const DEX: RollTest = { kind: "save", choices: [{ ability: "dex" }] };
const GRAPPLE: RollTest = { kind: "check", choices: [{ ability: "str", skill: "athletics" }, { ability: "dex", skill: "acrobatics" }] };

test("FU23A-OPUS-9c: private turn-end lines precede the next turn without changing paging ids", () => {
  const line = (id: string, data: LogEvent): LogEntry => ({ id, at: "2026-10-29T00:00:00Z", kind: "event", data });
  const previous = line("1:0", { type: "turn", entryId: "old", round: 1 });
  const turn = line("2:0", { type: "turn", entryId: "next", round: 1 });
  const start = line("2:1", { type: "area", templateId: "a", tokenId: "next", trigger: "turnStart", area: "Fire" });
  const end = line("2:100000", { type: "area", templateId: "hidden", tokenId: "old", trigger: "turnEnd", area: "Secret", hidden: true });
  const save = line("2:100001", { type: "saveEnds", effectId: "fx", key: "poisoned", tokenId: "old", ability: "con", dc: 15 });
  const later = line("3:100000", { type: "area", templateId: "a", tokenId: "old", trigger: "turnEnd", area: "Fire" });
  const stored = [previous, turn, start, end, save, later];
  assert.deepEqual(displayLog(stored), [previous, end, save, turn, start, later]);
  assert.deepEqual(stored, [previous, turn, start, end, save, later], "storage order remains untouched");
  assert.deepEqual(displayLog([previous, turn, start]), [previous, turn, start], "a player's view gains no extra line");
  assert.deepEqual(displayLog([end, save]), [end, save], "a partial archive page retains its lines");
});

describe("roll lines (docs/design/design-v1-dm-tools.md 3.3)", () => {
  test("read the total, the test and what the viewer's line kept of the DC and the result", () => {
    assert.equal(rollText({ type: "roll", test: DEX, total: 17, dc: 15, dcShown: true, resultShown: true, result: "pass" }, "Thorn"), "Thorn rolled 17 on a Dexterity saving throw against DC 15: pass.");
    assert.equal(rollText({ type: "roll", test: DEX, total: 17 }, "Thorn"), "Thorn rolled 17 on a Dexterity saving throw.");
    assert.equal(rollText({ type: "roll", test: GRAPPLE, choice: 1, total: 12, result: "fail" }, "Thorn"), "Thorn rolled 12 on a Dexterity (Acrobatics) check: fail.");
    assert.equal(rollText({ type: "roll", test: DEX, result: "fail" }, "Thorn"), "Thorn failed a Dexterity saving throw.");
    assert.equal(rollText({ type: "roll", test: DEX, noRoll: true }, "Thorn"), "Thorn failed a Dexterity saving throw without rolling.");
    assert.equal(rollText({ type: "roll", test: DEX, noRoll: true, result: "fail", dc: 12 }, "Thorn"), "Thorn failed a Dexterity saving throw against DC 12 without rolling.");
    assert.equal(rollText({ type: "roll", test: DEX, noRoll: true, result: "pass" }, "Thorn"), "Thorn passed a Dexterity saving throw.");
    assert.equal(rollText({ type: "roll", test: GRAPPLE, result: "pass", dc: 12 }, "Vex"), "Vex passed a Strength (Athletics) or Dexterity (Acrobatics) check against DC 12.");
  });

  test("the panel and the export render a roll line through describeEvent with the viewer's names", () => {
    const state = room({ characters: { c1: character("c1", { name: "Thorn" }) }, tokens: { t1: token("t1", { name: "Owl" }) } });
    const names: LogNames = state;
    const line: LogEvent = { type: "roll", test: DEX, characterId: "c1", total: 9 };
    assert.equal(describeEvent(line, names), "Thorn rolled 9 on a Dexterity saving throw.");
    assert.equal(describeEvent({ ...line, characterId: "gone" }, names), "A creature rolled 9 on a Dexterity saving throw.");
  });
});

describe("teleport lines (docs/design/design-v1-maps-vision.md 4.1)", () => {
  test("name what stopped the walk, or nothing past what the player could not see (docs/design/design-v1-map-discovery.md 6)", () => {
    const names: LogNames = room({ tokens: { t1: token("t1", { name: "Thorn" }) } });
    assert.equal(describeEvent({ type: "teleport", tokenId: "t1", past: "wall" }, names), "Thorn teleported past a wall.");
    assert.equal(describeEvent({ type: "teleport", tokenId: "t1", past: "ledge" }, names), "Thorn teleported past a ledge.");
    assert.equal(describeEvent({ type: "teleport", tokenId: "t1", past: "unknown" }, names), "Thorn teleported past something they could not see.");
  });
});

describe("trap lines (docs/design/design-v1-traps.md 6.3)", () => {
  test("name a character with two tokens once (LP53)", () => {
    const rook = (id: string) => token(id, { name: "Rook", kind: "pc", actor: { ref: "c1" } });
    const names: LogNames = room({ characters: { c1: character("c1", { name: "Rook" }) }, tokens: { r1: rook("r1"), r2: rook("r2"), snik: token("snik", { name: "Snik" }) } });
    const trap: LogEvent = { type: "trap", trapId: "t1", sceneId: "s1", name: "Ember Plate", how: "enter", by: ["r1", "r2", "snik"], hits: 3, did: [] };
    assert.equal(describeEvent(trap, names), "Ember Plate went off: Rook and Snik.");
    assert.equal(describeEvent({ ...trap, how: "hand", by: ["r2", "snik", "r1"] }, names), "The DM set off Ember Plate: Rook and Snik.");
    assert.equal(describeEvent({ type: "trapSeen", by: ["r1", "r2"], message: "Click." }, names), "Rook: Click.");
  });
});

describe("merged log order and trimmed lines", () => {
  const line = (id: string, type: "chat" | "trap" | "trapSeen"): LogEntry =>
    type === "chat"
      ? { id, at: "", kind: "chat", text: id }
      : { id, at: "", kind: "event", data: type === "trap" ? { type, trapId: "t1", sceneId: "s1", name: "Pit", how: "enter", by: [], hits: 0, did: [] } : { type, by: [], message: "Click." } };

  test("merges trap and room lines in display order and keeps every line an update trims", () => {
    // A trap went off at 1:0, ten chat lines followed, then the room log's own ring moved its start to 12:0.
    const trapLog = [line("1:900000", "trap")];
    const trapSeen = [line("1:0", "trapSeen")];
    const mainLog = [line("12:0", "chat"), line("13:0", "chat")];
    const shown = mergeLog(mergeLog(trapLog, trapSeen), mainLog);
    assert.equal(shown[0]!.id, "1:0", "the merged log starts with the trap's line");
    // The next update trims 12:0 off the front of the room log, and the trap lines stay where they were.
    const next = [line("13:0", "chat"), line("14:0", "chat")];
    assert.deepEqual(trimmedOff(shown, next).map((e) => e.id), ["1:0", "1:900000", "12:0"]);
  });
});


describe("clock lines (docs/design/design-v1-calendar.md 4.7)", () => {
  const read = (data: Extract<LogEvent, { type: "clock" }>) => describeEvent(data, room());

  test("read each change from the date it stored, with the step's span", () => {
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", by: 8 * 3_600 }), "8 hours pass. It is now Day 4, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", by: 3_600 }), "1 hour passes. It is now Day 4, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", by: 2 * 86_400 + 3 * 3_600 }), "2 days and 3 hours pass. It is now Day 4, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", by: 86_400 }), "1 day passes. It is now Day 4, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", by: 30 }), "Less than a minute passes. It is now Day 4, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", by: 8 * 3_600, why: "longRest" }), "8 hours pass in a Long Rest. It is now Day 4, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Tuesday, Deepwinter 3, 1204 AF, 6:00 AM", why: "set" }), "The DM sets the date and time: Tuesday, Deepwinter 3, 1204 AF, 6:00 AM.");
    assert.equal(read({ type: "clock", date: "Day 1, 8:00 AM", why: "start" }), "The DM starts the clock: Day 1, 8:00 AM.");
  });

  test("Undo and Redo name no step, only the date after", () => {
    assert.equal(read({ type: "clock", date: "Day 3, 10:00 PM", from: "undo" }), "The DM undid a clock change. It is now Day 3, 10:00 PM.");
    assert.equal(read({ type: "clock", date: "Day 4, 6:00 AM", from: "redo" }), "The DM redid a clock change. It is now Day 4, 6:00 AM.");
  });

  test("a month renamed later leaves the line as it was written", () => {
    // The line holds its date as text: no calendar is read when it is shown, so a rename cannot reach it.
    const line = { type: "clock" as const, date: "Deepwinter 3, 1204 AF, 6:00 AM", why: "set" as const };
    const renamed = room({ clock: { id: "c1", rev: 2, t: 0, shown: true, calendar: { kind: "months", months: [{ name: "Thaw", days: 30 }] } } });
    assert.equal(describeEvent(line, renamed), "The DM sets the date and time: Deepwinter 3, 1204 AF, 6:00 AM.");
  });
});

describe("spell slot and Hit Point Die lines (docs/design/design-v1-slots.md 7)", () => {
  const names = room({ characters: { bree: character("bree", { name: "Bree" }), thorn: character("thorn", { name: "Thorn" }) }, members: { ...room().members, kim: { id: "kim", rev: 0, name: "Kim", color: "#ff0000", kind: "player", createdAt: "2026-01-01T00:00:00.000Z" } } });
  const use = (line: Partial<Extract<LogEvent, { type: "use" }>>): LogEvent => ({ type: "use", what: "slot", characterId: "bree", ...line }) as LogEvent;
  test("each reads its counts", () => {
    assert.equal(describeEvent(use({ level: 3, left: 2, max: 3 }), names), "Bree used a level 3 spell slot (2 of 3 left).");
    assert.equal(describeEvent(use({ what: "pact", level: 3, left: 1, max: 2 }), names), "Bree used a Pact Magic slot (1 of 2 left).");
    assert.equal(describeEvent(use({ level: 3, left: 3, max: 3, back: true }), names), "Bree: a level 3 spell slot is back (3 of 3).");
    assert.equal(describeEvent(use({ what: "hitDie", die: 10, left: 2, max: 5, characterId: "thorn" }), names), "Thorn spent a d10 Hit Point Die (2 of 5 left).");
    assert.equal(describeEvent(use({ what: "hitDie", die: 10, left: 3, max: 5, back: true, characterId: "thorn" }), names), "Thorn: a d10 Hit Point Die is back (3 of 5).");
  });
  test("the DM's log marks them hidden from players, and the roll reads its die", () => {
    assert.equal(describeEvent(use({ level: 1, left: 0, max: 2, hidden: true }), names, true), "Bree used a level 1 spell slot (0 of 2 left) (hidden from players).");
    const roll: LogEvent = { type: "dice", tag: "t", batch: "b", by: "kim", to: "all", rolls: [{ formula: "1d10+2", faces: [7], total: 9, label: "Hit Point Die (d10)", characterId: "bree", hitDie: 10 }] };
    assert.equal(describeEvent(roll, names), "Kim rolled for Bree, Hit Point Die (d10): 1d10+2 (7) = 9.");
  });
});

describe("creature names follow the device's label map (the Names contract)", () => {
  // fe-p5's fight: three Goblin Warriors the party has not met, whose board badges and tracker rows read (1), (2) and (3).
  const warrior = (id: string) => token(id, { name: "Goblin Warrior" });
  const state = () =>
    room({
      tokens: { w1: warrior("w1"), w2: warrior("w2"), orc: token("orc", { name: "Orc", nameHidden: true, publicName: "Goblin" }) },
      encounter: { id: "e1", round: 1, turn: 1, entries: [{ id: "r1", tokenId: "w1", value: 12, tieOrder: 0 }, { id: "r2", tokenId: "w2", value: 9, tieOrder: 1 }] } as never,
    });
  const dmLabels = new Map<string, TokenLabel>([
    ["w1", { name: "Goblin Warrior", preview: 1 }],
    ["w2", { name: "Goblin Warrior", preview: 2 }],
    ["orc", { name: "Orc", preview: 2, as: "Goblin" }],
  ]);
  const damage: LogEvent = { type: "hp", tokenId: "w1", change: "damage", amount: 7, left: { cur: 3, max: 10, temp: 0 } };

  test("a DM's line names an unmet creature with its bracketed preview, as its badge and row do", () => {
    const names: LogNames = { ...state(), tokenLabels: dmLabels };
    assert.equal(describeEvent(damage, names, true), "Goblin Warrior (1) takes 7 damage, 3/10 left.");
    assert.equal(describeEvent({ type: "turn", entryId: "r2", round: 1 }, names, true), "Round 1: Goblin Warrior (2)'s turn.");
    assert.equal(describeEvent({ type: "life", tokenId: "orc", life: "dead" }, names, true), "Orc (as Goblin (2)) is dead.");
  });

  test("the line takes the label when read, so it reads the table's number once the party meets the creature", () => {
    const names: LogNames = { ...state(), tokenLabels: new Map([["w1", { name: "Goblin Warrior", number: 1 }]]) };
    assert.equal(describeEvent(damage, names, true), "Goblin Warrior 1 takes 7 damage, 3/10 left.");
  });

  test("without a label map, or for a token missing from it, the line reads the table's number alone, as the server writes it", () => {
    const met = room({ tokens: { w1: token("w1", { name: "Goblin Warrior", number: 2 }) } });
    assert.equal(describeEvent(damage, met, true), "Goblin Warrior 2 takes 7 damage, 3/10 left.");
    assert.equal(describeEvent(damage, { ...met, tokenLabels: new Map() }, true), "Goblin Warrior 2 takes 7 damage, 3/10 left.");
    assert.equal(describeEvent(damage, state(), true), "Goblin Warrior takes 7 damage, 3/10 left.");
  });

  test("a creature the view does not hold keeps its fallbacks, whatever the map says", () => {
    const names: LogNames = { ...room(), tokenLabels: dmLabels };
    assert.equal(describeEvent(damage, names, true), "A creature takes 7 damage, 3/10 left.");
  });
});
