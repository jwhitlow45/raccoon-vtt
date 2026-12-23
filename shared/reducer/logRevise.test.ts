import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EDIT_GONE, EDIT_TOO_MANY, EDIT_TOO_OLD, EDIT_WINDOW_MS, EDITS_MAX, editMatches, editsOf, inEditWindow, isEditableRoot, newestWords, sameAudience } from "../chatEdits.ts";
import { LIMITS, serializedBytes } from "../limits.ts";
import { DM_LINE_BASE, inLiveLog, MAX_LOG, memberRing, PARTY_LINE_BASE } from "../logRings.ts";
import { CHAT_EDIT_OP_VERSION } from "../migrate.ts";
import type { LogEntry, RoomState, Viewer } from "../model.ts";
import type { Op, OpOf } from "../protocol.ts";
import { applyOp } from "../reducer.ts";
import { AT, DM, member, P1, P2, room } from "../testutil.ts";

/*
 * `log.revise` in the reducer (shared/chatEdits.ts): its steps and their
 * order, what an edit copies from its message, and the one refusal for
 * everything that is not the actor's own.
 */

const START = Date.parse(AT);
const at = (ms: number) => new Date(START + ms).toISOString();
const GONE = { code: "gone", message: EDIT_GONE };

/** dm1 and p1 to p3, dm1 the DM. */
function table(): RoomState {
  return room({ members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2"), p3: member("p3") } });
}

type Revise = Partial<OpOf<"log.revise">>;

/** A room played on: each step's op takes the next number, at `ms` after the first. */
class Play {
  state: RoomState;
  seq = 10;

  constructor(state = table()) {
    this.state = state;
  }

  run(op: Op, who: Viewer, ms = 0, opVersion?: number): ReturnType<typeof applyOp> {
    const result = applyOp(this.state, op, who, { seq: ++this.seq, at: at(ms), ...(opVersion !== undefined ? { opVersion } : {}) });
    if (result.ok) this.state = result.state;
    return result;
  }

  /** The line an op that must land wrote, or null for none. */
  wrote(op: Op, who: Viewer, ms = 0): LogEntry | null {
    const result = this.run(op, who, ms);
    assert.ok(result.ok, result.ok ? "" : `${result.code}: ${result.message}`);
    assert.ok(result.log.length <= 1);
    return result.log[0] ?? null;
  }

  chat(who: Viewer, text = "I rolled a d20 and got 51"): LogEntry {
    return this.wrote({ t: "log.chat", text }, who)!;
  }

  whisper(who: Viewer, to: string[], text = "psst"): LogEntry {
    return this.wrote({ t: "log.whisper", to, text }, who)!;
  }

  /** The op the author's page sends for `message`, with what a case changes. */
  revise(message: LogEntry, text: string, who: Viewer, ms = 0, change: Revise = {}): ReturnType<typeof applyOp> {
    return this.run(reviseOp(message, text, change), who, ms);
  }

  refused(message: LogEntry, text: string, who: Viewer, ms = 0, change: Revise = {}): { code: string; message: string } {
    const before = this.state;
    const result = this.revise(message, text, who, ms, change);
    assert.ok(!result.ok, "the edit was taken");
    assert.equal(this.state, before);
    return { code: result.code, message: result.message };
  }

  /** The line an edit that must land wrote, or null where it was taken and wrote nothing. */
  edited(message: LogEntry, text: string, who: Viewer, ms = 0, change: Revise = {}): LogEntry | null {
    return this.wrote(reviseOp(message, text, change), who, ms);
  }
}

function reviseOp(message: LogEntry, text: string, change: Revise = {}): OpOf<"log.revise"> {
  return { t: "log.revise", id: message.id, kind: message.kind as "chat" | "whisper", ...(message.to ? { to: message.to } : {}), text, ...change };
}

describe("an edit is a new line that copies its message", () => {
  test("a chat's edit is a shared chat from its author naming it, and the message's own line never changes", () => {
    const t = new Play();
    const message = t.chat(P1);
    const edit = t.edited(message, "I rolled a d20 and got 15", P1, 60_000)!;
    assert.deepEqual(edit, { id: `${t.seq}:0`, at: at(60_000), kind: "chat", from: "p1", text: "I rolled a d20 and got 15", revises: message.id });
    assert.deepEqual(t.state.log, [message, edit]);
    assert.equal(newestWords(t.state.log, message), "I rolled a d20 and got 15");
  });

  test("a whisper's edit holds the stored recipients exactly, whatever order the op lists them in", () => {
    const t = new Play();
    const message = t.whisper(P1, ["p2", "dm1"]);
    const edit = t.edited(message, "psst!", P1, 0, { to: ["dm1", "p2", "dm1"] })!;
    assert.deepEqual(edit, { id: `${t.seq}:0`, at: AT, kind: "whisper", from: "p1", to: ["p2", "dm1"], text: "psst!", revises: message.id });
  });

  test("the recipients are those of when the message was sent: one who left is still named, a demoted DM too, and a DM who joined since is not", () => {
    const t = new Play(room({ members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") } }));
    const toDms = t.whisper(P1, ["dm1", "dm2"]);
    const toP2 = t.whisper(P1, ["p2"]);
    const server: Viewer = { memberId: "server", role: "dm" };
    t.wrote({ t: "sys.memberJoin", member: member("dm3", "dm") } as Op, server);
    t.wrote({ t: "sys.memberSetKind", memberId: "dm2", kind: "player" } as Op, server);
    t.wrote({ t: "sys.memberRemove", memberId: "p2" } as Op, server);
    assert.deepEqual(t.edited(toDms, "for you two", P1)!.to, ["dm1", "dm2"]);
    assert.deepEqual(t.edited(toP2, "for you", P1)!.to, ["p2"]);
  });

  test("a second edit names the first message too", () => {
    const t = new Play();
    const message = t.chat(P1);
    const first = t.edited(message, "one", P1)!;
    const second = t.edited(message, "two", P1)!;
    assert.equal(second.revises, message.id);
    assert.deepEqual(t.refused(first, "three", P1), GONE, "an edit is no message of its own");
    assert.deepEqual(editsOf(t.state.log, message), [first, second]);
  });

  test("the longest whisper to the most people still fits a line with its edit's mark", () => {
    const ids = Array.from({ length: 16 }, (_, i) => `019a0000-0000-7000-8000-${String(i).padStart(12, "0")}`);
    const t = new Play(room({ members: Object.fromEntries([...ids, "p1"].map((id) => [id, member(id)])) }));
    const message = t.whisper(P1, ids, "\u4e00".repeat(1_000));
    const edit = t.edited(message, "\u4e8c".repeat(1_000), P1)!;
    assert.equal(edit.text!.length, 1_000);
    assert.equal(edit.revises, message.id);
    assert.ok(serializedBytes(edit) <= LIMITS.apartLineBytes, `${serializedBytes(edit)} bytes`);
  });

  test("a stored edit replays to the same line, at its own time and version", () => {
    const live = new Play();
    const message = live.chat(P1);
    const before = live.state;
    const result = live.revise(message, "fixed", P1, 5_000);
    assert.ok(result.ok);
    const replayed = applyOp(before, reviseOp(message, "fixed"), P1, { seq: live.seq, at: at(5_000), opVersion: CHAT_EDIT_OP_VERSION });
    assert.ok(replayed.ok);
    assert.deepEqual(replayed.log, result.log);
    assert.deepEqual(replayed.state.log, live.state.log);
  });
});

describe("only the author's own message, and one refusal for all the rest", () => {
  test("another player's chat, a whisper between others or to the actor, and an id never written read alike, for a player and a DM", () => {
    const t = new Play();
    const chat = t.chat(P1);
    const between = t.whisper(P1, ["p2"]);
    const toDm = t.whisper(P1, ["dm1"]);
    const p3: Viewer = { memberId: "p3", role: "player" };
    const never: LogEntry = { id: "999999:1", at: AT, kind: "whisper", from: "p1", to: ["p2"] };
    for (const who of [DM, P2, p3]) for (const line of [chat, between, toDm, never]) assert.deepEqual(t.refused(line, "changed", who), GONE, `${who.memberId} on ${line.id}`);
    assert.deepEqual(t.refused({ ...chat, id: "999999:1" }, "changed", P1), GONE);
  });

  test("an event, a DM's own line and a party line's copy are no message, whoever they name as their sender", () => {
    const state = table();
    const line = (id: string, more: Partial<LogEntry>): LogEntry => ({ id, at: AT, kind: "event", from: "p1", ...more }) as LogEntry;
    state.log = [
      line("1:0", { data: { type: "rest", characterId: "c", kind: "short" } as LogEntry["data"] }),
      line(`1:${PARTY_LINE_BASE}`, { to: ["p1"], copyOf: `1:${DM_LINE_BASE}` }),
      line(`1:${DM_LINE_BASE}`, {}),
    ];
    const t = new Play(state);
    for (const e of state.log) for (const kind of ["chat", "whisper"] as const) {
      assert.deepEqual(t.refused(e, "words", P1, 0, { kind, ...(kind === "whisper" ? { to: ["p1"] } : { to: undefined as never }) }), GONE, `${e.id} as a ${kind}`);
    }
  });

  test("a chat only some members read is no message to edit, though its own sender asks (CHAT-ASTRA-01)", () => {
    const state = table();
    const chat = (id: string, more: Partial<LogEntry> = {}): LogEntry => ({ id, at: AT, kind: "chat", from: "p1", text: "for you alone", ...more });
    state.log = [
      chat("1:0", { to: ["p2"] }),
      chat("2:0", { to: ["p1"] }),
      chat("3:0", { to: [] }),
      chat("4:0", { data: { type: "teleport", tokenId: "t", past: "wall" } as LogEntry["data"] }),
      { ...chat("5:0"), kind: "whisper", to: [] },
      { ...chat("6:0"), kind: "whisper" },
      chat(`7:${DM_LINE_BASE}`),
    ];
    for (const e of state.log) assert.equal(isEditableRoot(e), false, e.id);
    const t = new Play(state);
    for (const e of state.log) for (const change of [{}, { to: undefined as never }, { kind: "whisper" as const, to: ["p2"] }]) assert.deepEqual(t.refused(e, "for all to read", P1, 0, change), GONE, e.id);
  });

  test("words for a whisper never land on the author's chat, nor on a whisper to others, though all carry one time (CHAT-PRIV-01, CHAT-ASTRA-10)", () => {
    const t = new Play();
    const chat = t.chat(P1);
    const toP2 = t.whisper(P1, ["p2"]);
    const toBoth = t.whisper(P1, ["p2", "p3"]);
    assert.equal(chat.at, toP2.at);
    const cases: [LogEntry, Revise][] = [
      [chat, { kind: "whisper", to: ["p2"] }],
      [toP2, { kind: "chat", to: undefined as never }],
      [toP2, { to: ["p3"] }],
      [toP2, { to: ["p2", "p3"] }],
      [toP2, { to: ["p2", "p1"] }],
      [toBoth, { to: ["p2"] }],
    ];
    for (const [line, change] of cases) assert.deepEqual(t.refused(line, "for p2 alone", P1, 0, change), GONE, JSON.stringify(change));
  });

  test("a message past its author's live log is gone, a whisper though another's ring still holds the line", () => {
    const t = new Play();
    const chat = t.chat(P1);
    for (let i = 0; i < MAX_LOG - 1; i++) t.chat(P2, `line ${i}`);
    assert.ok(t.edited(chat, "still here", P1));
    assert.deepEqual(t.refused(chat, "too late", P1), GONE);

    const w = new Play();
    const whisper = w.whisper(P1, ["p2"]);
    const { lines } = memberRing("whisper", 4);
    for (let i = 0; i < lines - 1; i++) w.whisper(P1, ["dm1"], `${i}`);
    assert.equal(inLiveLog(w.state, P1, whisper.id), true);
    assert.ok(w.edited(whisper, "in time", P1));
    assert.ok(w.state.log.some((e) => e.id === whisper.id), "p2's ring keeps the line");
    assert.equal(inLiveLog(w.state, P1, whisper.id), false);
    assert.deepEqual(w.refused(whisper, "too late", P1), GONE);
  });
});

describe("the limits, in their order", () => {
  test("exactly 15 minutes passes, either way round, and a millisecond more is too old", () => {
    for (const sign of [1, -1]) {
      const t = new Play();
      const message = t.chat(P1);
      assert.deepEqual(t.refused(message, "late", P1, sign * (EDIT_WINDOW_MS + 1)), { code: "invalid", message: EDIT_TOO_OLD });
      assert.ok(t.edited(message, "just in time", P1, sign * EDIT_WINDOW_MS));
    }
    assert.equal(EDIT_WINDOW_MS, 900_000);
  });

  test("a time that does not parse is too old", () => {
    const state = table();
    const message: LogEntry = { id: "1:0", at: "last night", kind: "chat", from: "p1", text: "hi" };
    state.log = [message];
    assert.deepEqual(new Play(state).refused(message, "hello", P1), { code: "invalid", message: EDIT_TOO_OLD });
    assert.equal(inEditWindow(AT, Number.NaN), false);
  });

  test("five edits, and the sixth is too many", () => {
    const t = new Play();
    const message = t.chat(P1);
    for (let i = 1; i <= EDITS_MAX; i++) assert.ok(t.edited(message, `fix ${i}`, P1));
    assert.deepEqual(t.refused(message, "fix 6", P1), { code: "invalid", message: EDIT_TOO_MANY });
    assert.ok(t.edited(t.chat(P1, "another"), "its own count", P1));
    assert.equal(EDITS_MAX, 5);
  });

  test("the newest words saved again are taken and write nothing, past 15 minutes and on a message edited 5 times too", () => {
    const t = new Play();
    const message = t.chat(P1, "as sent");
    assert.equal(t.edited(message, "as sent", P1), null);
    assert.equal(t.edited(message, "as sent", P1, EDIT_WINDOW_MS * 9), null);
    for (let i = 1; i <= EDITS_MAX; i++) assert.ok(t.edited(message, `fix ${i}`, P1));
    const { log } = t.state;
    assert.equal(t.edited(message, `fix ${EDITS_MAX}`, P1), null, "a Save sent again after a lost answer");
    assert.equal(t.edited(message, `fix ${EDITS_MAX}`, P1, EDIT_WINDOW_MS * 9), null);
    assert.deepEqual(t.state.log, log);
    assert.equal(t.refused(message, "as sent", P1).message, EDIT_TOO_MANY, "older words are new words");
  });

  test("the words of the first message can come back while edits are left", () => {
    const t = new Play();
    const message = t.chat(P1, "as sent");
    t.edited(message, "changed", P1);
    assert.equal(t.edited(message, "as sent", P1)!.text, "as sent");
    assert.equal(newestWords(t.state.log, message), "as sent");
  });

  test("a message that is not the actor's is gone before its words, time or edits are read, and too old comes before too many", () => {
    const t = new Play();
    const message = t.chat(P1, "as sent");
    for (let i = 1; i <= EDITS_MAX; i++) t.edited(message, `fix ${i}`, P1);
    assert.deepEqual(t.refused(message, `fix ${EDITS_MAX}`, P2), GONE);
    assert.deepEqual(t.refused(message, "late", P2, EDIT_WINDOW_MS * 9), GONE);
    assert.equal(t.refused(message, "late", P1, EDIT_WINDOW_MS * 9).message, EDIT_TOO_OLD);
  });
});

describe("which line counts as an edit of a message", () => {
  const chat: LogEntry = { id: "5:0", at: AT, kind: "chat", from: "p1", text: "hi" };
  const whisper: LogEntry = { id: "6:0", at: AT, kind: "whisper", from: "p1", to: ["p2", "p3"], text: "psst" };
  const edit = (of: LogEntry, more: Partial<LogEntry> = {}): LogEntry => ({ ...of, id: "9:0", revises: of.id, ...more });

  test("one of the same kind, sender and recipients as sets, and nothing else that names it", () => {
    assert.ok(editMatches(edit(chat), chat));
    assert.ok(editMatches(edit(whisper), whisper));
    assert.ok(editMatches(edit(whisper, { to: ["p3", "p2", "p3"] }), whisper));
    const none: [string, LogEntry, LogEntry][] = [
      ["another message's", edit(chat, { revises: "4:0" }), chat],
      ["no edit at all", { ...chat, id: "9:0" }, chat],
      ["another sender's", edit(chat, { from: "p2" }), chat],
      ["a chat's for a whisper", edit(chat, { revises: whisper.id }), whisper],
      ["a whisper's for a chat", edit(whisper, { revises: chat.id }), chat],
      ["to fewer", edit(whisper, { to: ["p2"] }), whisper],
      ["to others", edit(whisper, { to: ["p2", "dm1"] }), whisper],
      ["to more", edit(whisper, { to: ["p2", "p3", "dm1"] }), whisper],
      ["a private chat's", edit(chat, { to: ["p2"] }), chat],
      ["numbered with the DM's lines", edit(chat, { id: `9:${DM_LINE_BASE}` }), chat],
      ["of a private chat", edit(chat), { ...chat, to: ["p2"] }],
      ["of an edit", edit(edit(chat), { id: "10:0", revises: "9:0" }), edit(chat)],
      ["from nobody", edit(chat, { from: undefined as never }), { ...chat, from: undefined as never }],
    ];
    for (const [what, line, message] of none) assert.equal(editMatches(line, message), false, what);
  });

  test("a line that only claims a message neither gives it words nor uses up its edits", () => {
    const state = table();
    const forged = Array.from({ length: 6 }, (_, i): LogEntry => edit(chat, { id: `${7 + i}:0`, from: "p2", text: "forged" }));
    state.log = [chat, ...forged];
    assert.equal(newestWords(state.log, chat), "hi");
    const t = new Play(state);
    t.seq = 20;
    assert.equal(t.edited(chat, "hello", P1)!.text, "hello");
  });

  test("two messages go to the same people when their kind and their recipients as sets are the same", () => {
    assert.ok(sameAudience({ kind: "chat" }, { kind: "chat" }));
    assert.ok(sameAudience({ kind: "whisper", to: ["a", "b"] }, { kind: "whisper", to: ["b", "a", "a"] }));
    assert.ok(!sameAudience({ kind: "whisper", to: ["a"] }, { kind: "whisper", to: ["b"] }));
    assert.ok(!sameAudience({ kind: "whisper", to: ["a", "b"] }, { kind: "whisper", to: ["a"] }));
    assert.ok(!sameAudience({ kind: "whisper", to: ["a"] }, { kind: "chat", to: ["a"] }));
  });
});
