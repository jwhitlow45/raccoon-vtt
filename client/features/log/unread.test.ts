import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LogEntry, Member } from "#shared/model.ts";
import { badgeText, latestLogId, newWhispersTo, unreadCount, whisperToastText } from "./unread.ts";

const at = "2026-10-13T19:00:00.000Z";
const log: LogEntry[] = [
  { id: "10:0", at, kind: "chat", from: "dm", text: "Welcome" },
  { id: "11:0", at, kind: "event", data: { k: "join", memberId: "pia" } as never },
  { id: "12:0", at, kind: "chat", from: "pia", text: "Hi" },
  { id: "12:1", at, kind: "whisper", from: "dm", to: ["pia"], text: "You hear a  noise\nbehind the door." },
  { id: "13:0", at, kind: "whisper", from: "dm", to: ["quin"], text: "Not for Pia" },
];
const members = { dm: { id: "dm", name: "Dana" } as Member };

describe("unread messages in Chat", () => {
  test("count chat and whispers from others since the last one seen, never events or your own", () => {
    assert.equal(unreadCount(log, null, "pia"), 3);
    assert.equal(unreadCount(log, "11:0", "pia"), 2);
    assert.equal(unreadCount(log, latestLogId(log), "pia"), 0);
  });

  test("a whisper to you is new once, and only yours", () => {
    assert.deepEqual(newWhispersTo(log, "12:0", "pia").map((e) => e.id), ["12:1"]);
    assert.deepEqual(newWhispersTo(log, "12:1", "pia"), []);
    assert.deepEqual(newWhispersTo(log, null, "dm"), []);
  });

  test("an edit is no news: its message was, and its row says that it changed", () => {
    const edits: LogEntry[] = [
      { id: "14:0", at, kind: "chat", from: "dm", text: "Welcome back", revises: "10:0" },
      { id: "15:0", at, kind: "whisper", from: "dm", to: ["pia"], text: "You hear nothing.", revises: "12:1" },
    ];
    assert.equal(unreadCount([...log, ...edits], "13:0", "pia"), 0);
    assert.deepEqual(newWhispersTo([...log, ...edits], "12:0", "pia").map((e) => e.id), ["12:1"]);
  });

  test("the toast names the sender and shows the start of the message", () => {
    assert.equal(whisperToastText(log[3]!, members), "Dana whispers: You hear a noise behind the door.");
    const long = { ...log[3]!, text: "x".repeat(200) };
    assert.equal(whisperToastText(long, members).length, "Dana whispers: ".length + 80);
  });

  test("the toast tells two people of one name apart", () => {
    const alike = { ...members, dana: { id: "dana", name: "Dana" } as Member };
    assert.equal(whisperToastText({ ...log[3]!, from: "dm", text: "Psst" }, alike), "Dana 2 whispers: Psst");
    assert.equal(whisperToastText({ ...log[3]!, from: "dana", text: "Psst" }, alike), "Dana whispers: Psst");
  });

  test("a cut preview never ends inside an emoji", () => {
    const text = `${"x".repeat(78)}😀tail`;
    const shown = whisperToastText({ ...log[3]!, text }, members);
    assert.equal(shown, `Dana whispers: ${"x".repeat(78)}…`);
    assert.ok(shown.isWellFormed());
  });

  test("the badge is a small count", () => {
    assert.equal(badgeText(0), null);
    assert.equal(badgeText(3), "3");
    assert.equal(badgeText(12), "9+");
  });
});
