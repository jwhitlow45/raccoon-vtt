import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EDIT_WINDOW_MS } from "#shared/chatEdits.ts";
import type { LogEntry } from "#shared/model.ts";
import { lineNumber } from "#shared/logRings.ts";
import { buttonNames, canEdit, editTurn, foldEdits, withLiveEdits, type EditContext } from "./edits.ts";
import { secretRuns } from "./format.ts";

const START = Date.parse("2026-12-22T20:28:00.000Z");
const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();
const chat = (id: string, minutes: number, text: string, from = "thistle"): LogEntry => ({ id, at: at(minutes), kind: "chat", from, text });
const whisper = (id: string, minutes: number, text: string, to: string[], from = "thistle"): LogEntry => ({ id, at: at(minutes), kind: "whisper", from, to, text });
const edit = (id: string, minutes: number, text: string, of: LogEntry, over: Partial<LogEntry> = {}): LogEntry => ({ id, at: at(minutes), kind: of.kind, from: of.from, ...(of.to ? { to: of.to } : {}), text, revises: of.id, ...over }) as LogEntry;
const texts = (lines: readonly LogEntry[]) => lines.map((l) => `${l.id} ${l.text}`);

describe("an edit and its message are one row", () => {
  const root = chat("1:0", 0, "I rolled a 51");
  const other = chat("2:0", 1, "Nice", "lee");
  const first = edit("3:0", 2, "I rolled a 25", root);
  const second = edit("4:0", 3, "I rolled a 15", root);

  test("at the message's place and time with the newest words, and the earlier ones under it", () => {
    const { lines, edited, into } = foldEdits([root, other, first, second]);
    assert.deepEqual(texts(lines), ["1:0 I rolled a 15", "2:0 Nice"]);
    assert.equal(lines[0]!.at, at(0));
    assert.deepEqual(edited.get("1:0"), {
      at: at(3),
      alone: false,
      earlier: [
        { id: "1:0", at: at(0), text: "I rolled a 51", sent: true },
        { id: "3:0", at: at(2), text: "I rolled a 25", sent: false },
      ],
    });
    assert.deepEqual([...into], [["3:0", "1:0"], ["4:0", "1:0"]]);
    assert.equal(edited.has("2:0"), false);
  });

  test("a log without edits stays as it is", () => {
    assert.deepEqual(foldEdits([root, other], ["2:0"]), { lines: [root, other], edited: new Map(), into: new Map(), seams: ["2:0"] });
  });

  test("a whisper's edit keeps who it is between, whatever order they are named in", () => {
    const psst = whisper("1:0", 0, "Psst", ["morgan", "jake"]);
    const { lines } = foldEdits([psst, edit("2:0", 1, "Hush", psst, { to: ["jake", "morgan"] })]);
    assert.deepEqual(lines, [{ ...psst, text: "Hush" }]);
  });

  const psst = whisper("5:0", 0, "Psst", ["lee"]);
  const claims: [string, LogEntry, LogEntry][] = [
    ["another member's message", root, edit("9:0", 5, "I cheated", root, { from: "lee" })],
    ["a chat, as a whisper", root, edit("9:0", 5, "Only you", root, { kind: "whisper", to: ["lee"] })],
    ["a whisper, as a chat", psst, edit("9:0", 5, "To all", psst, { kind: "chat", to: undefined })],
    ["a whisper to someone else", psst, edit("9:0", 5, "Hey", psst, { to: ["pat"] })],
    ["a whisper to one more", psst, edit("9:0", 5, "Hey", psst, { to: ["lee", "pat"] })],
    ["another edit", first, edit("9:0", 5, "Again", first)],
    ["a chat for some readers only", { ...root, to: ["lee"] }, edit("9:0", 5, "Now all", root)],
  ];
  for (const [what, message, forged] of claims) {
    test(`a line that claims to edit ${what} is a message of its own`, () => {
      const { lines, edited, into } = foldEdits([message, forged].sort((a, b) => lineNumber(a.id) - lineNumber(b.id)));
      assert.ok(lines.some((l) => l.id === message.id && l.text === message.text), "the message keeps its words");
      assert.ok(lines.some((l) => l.id === "9:0"));
      assert.equal(edited.has(message.id) && message.revises === undefined, false);
      assert.equal(into.has("9:0"), false);
    });
  }
});

describe("an edit whose message is not here", () => {
  const root = chat("1:0", 0, "I rolled a 51");
  const first = edit("3:0", 2, "I rolled a 25", root);
  const second = edit("4:0", 3, "I rolled a 15", root);
  const between = chat("3:1", 2, "Nice", "lee");

  test("stands alone, several of one message as one row at the first one's place", () => {
    const { lines, edited, into } = foldEdits([first, between, second]);
    assert.deepEqual(texts(lines), ["3:0 I rolled a 15", "3:1 Nice"]);
    assert.deepEqual(edited.get("3:0"), { at: at(3), alone: true, earlier: [{ id: "3:0", at: at(2), text: "I rolled a 25", sent: false }] });
    assert.deepEqual([...into], [["4:0", "3:0"]]);
    assert.deepEqual(foldEdits([first]).edited.get("3:0"), { at: at(2), alone: true, earlier: [] });
  });

  test("is never one row with a line of another sender or for other readers that names the same message", () => {
    const psst = whisper("1:0", 0, "Psst", ["lee"]);
    const lines = [edit("3:0", 2, "One", psst), edit("4:0", 3, "Two", psst, { from: "lee", to: ["thistle"] }), edit("5:0", 4, "Three", psst, { to: ["morgan"] }), edit("6:0", 5, "Four", root), edit("7:0", 6, "Five", psst, { to: ["lee", "lee"] })];
    assert.deepEqual(texts(foldEdits(lines).lines), ["3:0 Five", "4:0 Two", "5:0 Three", "6:0 Four"]);
  });

  test("goes into its message once that is loaded", () => {
    const { lines, into } = foldEdits([root, first, between, second]);
    assert.deepEqual(texts(lines), ["1:0 I rolled a 15", "3:1 Nice"]);
    assert.equal(into.get("3:0"), "1:0");
  });
});

test("a page's edge on a line that folds away moves to the next one drawn, so a run of secret rolls still ends there", () => {
  const secret = (id: string): LogEntry => ({ id, at: at(1), kind: "event", data: { type: "dice", by: "lee", rolls: [] } as never });
  const root = chat("1:0", 0, "One");
  const folded = foldEdits([root, secret("2:0"), edit("3:0", 1, "Two", root), secret("4:0"), secret("5:0")], ["3:0"]);
  assert.deepEqual(folded.seams, ["4:0"]);
  assert.deepEqual(secretRuns(folded.lines, folded.seams).map((r) => [r.entry.id, r.times]), [["1:0", 1], ["2:0", 1], ["5:0", 2]]);
});

test("lines read apart from the live log take in its edits of their messages, and nothing else of it", () => {
  const root = chat("1:0", 0, "I rolled a 51");
  const other = chat("2:0", 1, "Nice", "lee");
  const held = [root, other];
  const live = [other, chat("700:0", 30, "Much later", "lee"), edit("701:0", 14, "I rolled a 15", root), edit("702:0", 31, "Of one not here", chat("699:0", 30, "Gone")), edit("703:0", 14, "Not mine", root, { from: "lee" })];
  const { lines, edited } = foldEdits(withLiveEdits(held, live));
  assert.deepEqual(texts(lines), ["1:0 I rolled a 15", "2:0 Nice"]);
  assert.equal(edited.get("1:0")!.earlier.length, 1);
  // Once the archive's own page brings that edit in, it is there once.
  assert.deepEqual(withLiveEdits([...held, live[2]!], live).map((l) => l.id), ["1:0", "2:0", "701:0"]);
  assert.equal(withLiveEdits(held, live.slice(0, 2)), held);
});

describe("which messages offer Edit", () => {
  const mine = chat("5:0", 0, "Yes");
  const log = [chat("4:0", 0, "No", "lee"), mine, whisper("6:0", 1, "Psst", ["lee"])];
  const ctx = (over: Partial<EditContext> = {}): EditContext => ({ me: "thistle", log, confirmed: 6, now: START + 60_000, preview: false, open: null, ...over });

  test("one's own chat and whispers, and nobody else's", () => {
    assert.deepEqual(log.filter((l) => canEdit(l, ctx())).map((l) => l.id), ["5:0", "6:0"]);
    assert.deepEqual(log.filter((l) => canEdit(l, ctx({ me: "lee" }))).map((l) => l.id), ["4:0"]);
  });

  test("not one the server has yet to number, since its id may turn out another line's", () => {
    assert.equal(canEdit(mine, ctx({ confirmed: 5 })), true);
    assert.equal(canEdit(mine, ctx({ confirmed: 4 })), false);
  });

  test("not past 15 minutes, by the server's time, and up to the last moment of them", () => {
    assert.equal(canEdit(mine, ctx({ now: START + EDIT_WINDOW_MS })), true);
    assert.equal(canEdit(mine, ctx({ now: START + EDIT_WINDOW_MS + 1 })), false);
    assert.equal(canEdit(mine, ctx({ now: START - EDIT_WINDOW_MS - 1 })), false);
  });

  test("not after five edits", () => {
    const edits = Array.from({ length: 5 }, (_, i) => edit(`${7 + i}:0`, 2, `${i}`, mine));
    assert.equal(canEdit(mine, ctx({ log: [...log, ...edits.slice(0, 4)] })), true);
    assert.equal(canEdit(mine, ctx({ log: [...log, ...edits] })), false);
    assert.equal(canEdit(mine, ctx({ log: [...log, ...edits.map((e) => ({ ...e, from: "lee" }))] })), true, "lines that only claim to be its edits do not count");
  });

  test("not once it has left the live log, nor an edit, a chat for some only, or an event", () => {
    assert.equal(canEdit(mine, ctx({ log: log.slice(0, 1) })), false);
    for (const line of [edit("6:1", 1, "Hm", mine), { ...mine, id: "6:2", to: ["lee"] }, { ...mine, id: "6:3", kind: "event" } as LogEntry]) assert.equal(canEdit(line, ctx({ log: [...log, line] })), false);
  });

  test("not in View as a player, an open edit included", () => {
    assert.equal(canEdit(mine, ctx({ preview: true })), false);
    assert.equal(canEdit(mine, ctx({ preview: true, open: "5:0" })), false);
  });

  test("while one is being edited it alone does, for as long as that takes", () => {
    const late = ctx({ open: "5:0", now: START + 3 * EDIT_WINDOW_MS });
    assert.deepEqual(log.filter((l) => canEdit(l, late)).map((l) => l.id), ["5:0"]);
    assert.deepEqual(log.filter((l) => canEdit(l, ctx({ open: "5:0" }))).map((l) => l.id), ["5:0"]);
  });

  test("the list is drawn again when the first of them ends, and then it offers none", () => {
    const wait = editTurn(log, ctx())!;
    assert.equal(wait, EDIT_WINDOW_MS - 60_000 + 1);
    assert.equal(canEdit(mine, ctx({ now: START + 60_000 + wait })), false);
    assert.equal(canEdit(mine, ctx({ now: START + 60_000 + wait - 1 })), true);
    assert.equal(editTurn(log, ctx({ now: START + 60_000 + wait })), 60_000, "then the next one's turn");
    assert.equal(editTurn([log[0]!], ctx()), null);
  });

  test("and when one whose time is ahead of the page's clock starts to offer it", () => {
    const now = START - EDIT_WINDOW_MS - 5_000;
    assert.equal(canEdit(mine, ctx({ now })), false);
    assert.equal(editTurn(log, ctx({ now })), 5_000);
    assert.equal(canEdit(mine, ctx({ now: now + 4_999 })), false);
    assert.equal(canEdit(mine, ctx({ now: now + 5_000 })), true);
    assert.equal(editTurn(log, ctx({ now: now + 5_000 })), 60_000, "then the next one starts, before this one ends");
    assert.equal(editTurn([mine], ctx({ now: now + 5_000 })), 2 * EDIT_WINDOW_MS + 1);
    assert.equal(editTurn([{ ...mine, at: "never" }], ctx({ now })), null);
    assert.equal(editTurn(log, ctx({ now, preview: true })), null);
  });
});

describe("what the buttons are called", () => {
  const time = (iso: string) => `20:${new Date(iso).getUTCMinutes()}`;
  const name = (id: string | undefined) => ({ thistle: "Thistle", lee: "Lee" })[id!] ?? "Someone";

  test("each names its message, by when it was sent and its first words", () => {
    const root = chat("1:0", 0, "I rolled a d20\nand got 51");
    const folded = foldEdits([root, edit("2:0", 3, "I rolled a d20\nand got 15", root), whisper("3:0", 4, "Psst", ["lee"])]);
    const names = buttonNames(folded, () => true, time, name);
    assert.deepEqual(names.get("1:0"), { edited: "Edited at 20:31, Thistle: I rolled a d20 and got 15", edit: "Edit your message from 20:28: I rolled a d20 and got 15" });
    assert.deepEqual(names.get("3:0"), { edit: "Edit your whisper from 20:32: Psst" });
    assert.equal(buttonNames(folded, () => false, time, name).size, 1);
  });

  test("a long one is cut at 40 characters, never inside an emoji", () => {
    const long = `${"x".repeat(39)}😀 and more`;
    const cut = buttonNames({ lines: [chat("1:0", 0, long)], edited: new Map() }, () => true, time, name).get("1:0")!.edit!;
    assert.equal(cut, `Edit your message from 20:28: ${"x".repeat(39)}…`);
    const exact = "y".repeat(40);
    assert.match(buttonNames({ lines: [chat("1:0", 0, exact)], edited: new Map() }, () => true, time, name).get("1:0")!.edit!, /y{40}$/);
  });

  test("two that would read alike are numbered, oldest first", () => {
    const [a, b, c] = [chat("1:0", 0, "Yes"), chat("2:0", 0, "Yes"), chat("3:0", 1, "Yes")];
    const names = buttonNames(foldEdits([a, b, c]), () => true, time, name);
    assert.deepEqual([...names.values()].map((n) => n.edit), ["Edit your message from 20:28: Yes", "Edit your message from 20:28, 2: Yes", "Edit your message from 20:29: Yes"]);
    const both = buttonNames(foldEdits([a, b, edit("4:0", 2, "No", a), edit("5:0", 2, "No", b)]), () => false, time, name);
    assert.deepEqual([...both.values()].map((n) => n.edited), ["Edited at 20:30, Thistle: No", "Edited at 20:30, Thistle, 2: No"]);
  });

  test("an edit alone with nothing before it has no earlier words to open", () => {
    assert.equal(buttonNames(foldEdits([edit("3:0", 2, "Hm", chat("1:0", 0, "Hum"))]), () => false, time, name).size, 0);
  });
});
