import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EDIT_GONE, EDIT_TOO_MANY, EDIT_TOO_OLD, EDIT_WINDOW_MS } from "#shared/chatEdits.ts";
import type { LogEntry } from "#shared/model.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { EMPTY_COMPOSER, ended, layerKey, replying, topLayer, typed, writtenBy, type EditLayer } from "./composer.ts";
import { answerLine, EDIT_NO_LONGER, EDIT_UNSURE, editing, followed, openEdit, saveOff, sentMessage, stillThere } from "./editSession.ts";
import { pats } from "./testing.ts";

/*
 * Each answer to a Save, against the real store and the room's own rules
 * (features/log/testing.ts), and where the edit is by the time it comes.
 */

/** Pat's room with "I rolled a 51" to everyone in it, or a whisper to Lee, and its edit begun. */
function begun(kind: "chat" | "whisper" = "chat") {
  const p = pats();
  p.show(true);
  p.other(kind === "chat" ? { t: "log.chat", text: "I rolled a 51" } : { t: "log.whisper", to: ["lee"], text: "I rolled a 51" });
  const id = p.log().at(-1)!.id;
  p.edit(id);
  const open = () => openEdit(p.slot.getState().composer);
  return { ...p, id, open, words: () => p.server.state.log.map((l) => l.text), ended: () => p.slot.getState().endedEdit };
}
const said = (p: { toasts: { text: string }[] }) => p.toasts.map((t) => t.text);

describe("Save", () => {
  test("puts the new words in the room for the same people, ends the edit and says so on screen", () => {
    for (const kind of ["chat", "whisper"] as const) {
      const p = begun(kind);
      assert.deepEqual([p.top().kind, p.top().text], ["edit", "I rolled a 51"]);
      p.type("  I rolled a 15 ");
      p.save();
      assert.deepEqual([p.open()!.state, p.open()!.text, p.ended()], ["saving", "  I rolled a 15 ", null], "it stays until the room has answered");
      p.type("I rolled a 20");
      assert.equal(p.open()!.text, "  I rolled a 15 ", "what stands in the field is what was sent");
      assert.equal(p.log().length, 1, "nothing is shown as edited before the room says so");
      p.arrive();
      assert.deepEqual([p.open(), p.ended()], [null, { id: p.id, saved: true }]);
      const line = p.server.state.log.at(-1)!;
      assert.deepEqual([line.text, line.kind, line.to, line.revises], ["I rolled a 15", kind, kind === "chat" ? undefined : ["lee"], p.id]);
      assert.deepEqual([said(p), p.store.store.getState().toasts], [[], []]);
    }
  });

  test("while it waits takes no more words and no second Save", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.type("I rolled a 1");
    p.save();
    p.arrive();
    p.arrive();
    assert.deepEqual(p.words(), ["I rolled a 51", "I rolled a 15"]);
  });

  test("on a room whose words are the same already is taken and writes nothing", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    // A second device of the same member saved them a moment before.
    p.server.external({ t: "log.revise", id: p.id, kind: "chat", text: "I rolled a 15" }, { memberId: "pat", role: "player" });
    p.arrive();
    assert.deepEqual([p.open(), p.words().length], [null, 2]);
  });
});

describe("a Save the room refuses keeps the draft and says why", () => {
  const old = (log: Partial<LogEntry> = {}): LogEntry => ({ id: "1:0", at: new Date(Date.now() - EDIT_WINDOW_MS - 1000).toISOString(), kind: "chat", from: "pat", text: "One", ...log }) as LogEntry;
  const saves = (p: ReturnType<typeof pats>, words: string) => {
    p.show(true);
    p.edit("1:0");
    p.type(words);
    p.save();
    p.arrive();
    const top = p.top();
    assert.ok(top.kind === "edit");
    return [top.state, top.text, top.said];
  };

  test("for a message sent too long ago", () => {
    assert.deepEqual(saves(pats([old()]), "Two"), ["open", "Two", "Messages can be edited for 15 minutes after sending. Send a new message instead."]);
  });

  test("for one edited five times", () => {
    const now = new Date().toISOString();
    const edits = Array.from({ length: 5 }, (_, i) => old({ id: `${i + 2}:0`, at: now, text: `${i}`, revises: "1:0" }));
    assert.deepEqual(saves(pats([old({ at: now }), ...edits]), "Six"), ["open", "Six", "This message has been edited 5 times, the most it can be. Send a new message instead."]);
  });

  test("for one that is gone, and then Save is off", () => {
    const p = pats([old({ at: new Date().toISOString() })]);
    p.show(true);
    p.edit("1:0");
    p.type("Two");
    p.save();
    p.server.state = { ...p.server.state, log: [] };
    p.arrive();
    const top = p.top();
    assert.equal(top.kind === "edit" && top.said, EDIT_NO_LONGER);
  });

  test("for any other reason in the store's own words, once", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.refuses("the room is full");
    assert.deepEqual([p.open()!.state, p.open()!.text, p.open()!.said], ["open", "I rolled a 15", "Not saved. The room is full."]);
    assert.deepEqual([said(p), p.store.store.getState().toasts], [[], []]);
    p.connect();
    p.save();
    p.arrive();
    assert.equal(p.open(), null, "and Save works again");
  });

  test("where the store takes nothing at all", () => {
    assert.equal(answerLine("refused", undefined, false), "That could not be sent.");
    assert.equal(answerLine("refused", { code: "gone", message: EDIT_GONE, text: "x" }, true), EDIT_NO_LONGER);
    assert.match(answerLine("refused", { code: "invalid", message: EDIT_TOO_OLD, text: "x" }, false)!, /^Messages can be edited .* Send a new message instead\.$/);
    assert.match(answerLine("refused", { code: "invalid", message: EDIT_TOO_MANY, text: "x" }, false)!, /5 times.* Send a new message instead\.$/);
  });
});

describe("a Save whose answer was lost", () => {
  test("counts as taken once the room comes back with the words", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.arriveUnanswered();
    p.connect();
    assert.deepEqual([p.open(), p.ended(), said(p)], [null, { id: p.id, saved: true }, []]);
  });

  test("that never arrived goes out again by itself", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.connect();
    p.arrive();
    assert.deepEqual([p.open(), p.words()], [null, ["I rolled a 51", "I rolled a 15"]]);
  });

  test("and grew too old says that it may not have been saved, and a second Save writes one edit", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.later(MAX_OP_AGE_MS + 1);
    p.connect();
    assert.deepEqual([p.open()!.state, p.open()!.said, p.open()!.text], ["unsure", EDIT_UNSURE, "I rolled a 15"]);
    p.save();
    p.arrive();
    assert.deepEqual([p.open(), p.words()], [null, ["I rolled a 51", "I rolled a 15"]]);
  });
});

describe("an answer changes its own edit alone", () => {
  test("one cancelled and another begun: the second keeps its words", () => {
    const p = begun();
    p.other({ t: "log.chat", text: "And a 7" });
    const second = p.log().at(-1)!.id;
    p.type("I rolled a 15");
    p.save();
    p.change((s) => ({ ...s, over: [] }));
    p.edit(second);
    p.type("And an 8");
    const mine = p.open();
    p.arrive();
    assert.equal(p.open(), mine);
    assert.deepEqual([said(p), p.ended()], [[], null]);
  });

  test("begun again on the very same message too", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.change((s) => ({ ...s, over: [] }));
    p.edit(p.id);
    p.type("I rolled a 16");
    p.arrive();
    assert.deepEqual([p.open()!.text, p.open()!.state], ["I rolled a 16", "open"]);
  });

  test("a refusal after Cancel is said in a toast, and nothing else is", () => {
    const p = begun();
    p.type("I rolled a 15");
    p.save();
    p.change((s) => ({ ...s, over: [] }));
    p.refuses("the room is full");
    assert.deepEqual([p.open(), said(p)], [null, ["Not saved. The room is full."]]);
    const lost = begun();
    lost.type("I rolled a 15");
    lost.save();
    lost.change((s) => ({ ...s, over: [] }));
    lost.later(MAX_OP_AGE_MS + 1);
    lost.connect();
    assert.deepEqual(said(lost), []);
  });

  test("with a reply over it, or Chat closed, one that is taken ends it with no word and no focus, and any other is said in a toast that opens Chat", () => {
    const away: ((p: ReturnType<typeof begun>) => void)[] = [(p) => p.change((s) => replying(s, "lee", "Lee")), (p) => p.show(false)];
    for (const leave of away) {
      const p = begun();
      p.type("I rolled a 15");
      p.save();
      leave(p);
      const top = p.top();
      p.arrive();
      assert.deepEqual([p.open(), p.ended(), said(p)], [null, null, []]);
      if (top.kind === "reply") assert.equal(p.top(), top, "the reply is untouched");
      const q = begun();
      q.type("I rolled a 15");
      q.save();
      leave(q);
      q.refuses("the room is full");
      assert.deepEqual([q.open()!.said, q.toasts.map((t) => [t.text, t.action?.name])], ["Not saved. The room is full.", [["Not saved. The room is full.", "Show your edit"]]]);
      q.toasts[0]!.action!.run();
      assert.deepEqual(q.opened, ["log"]);
      const shown = q.top();
      assert.deepEqual([shown.kind, shown.text], ["edit", "I rolled a 15"], "what Show opened on");
    }
  });

  test("Show in that toast changes nothing written since: not for an edit cancelled or begun anew, nor on another member's page", () => {
    const later: ((p: ReturnType<typeof begun>) => void)[] = [
      (p) => p.change((s) => ended(s, layerKey(p.open()!))),
      (p) => {
        p.change((s) => ended(s, layerKey(p.open()!)));
        p.edit(p.id);
        p.change((s) => replying(s, "lee", "Lee"));
      },
      (p) => p.becomes("morgan"),
    ];
    for (const then of later) {
      const p = begun();
      p.type("I rolled a 15");
      p.save();
      p.change((s) => replying(s, "lee", "Lee"));
      p.refuses("the room is full");
      then(p);
      const { composer } = p.slot.getState();
      p.toasts[0]!.action!.run();
      assert.deepEqual(p.slot.getState().composer, composer);
      assert.deepEqual(p.opened, ["log"]);
    }
  });

  test("another member on the page hears nothing of it", () => {
    const p = begun("whisper");
    p.type("I rolled a 15");
    p.save();
    p.becomes("morgan");
    const before = p.slot.getState();
    p.refuses("the room is full");
    assert.deepEqual([p.slot.getState(), said(p)], [before, []]);
  });
});

describe("the message must stay itself", () => {
  const line = { id: "5:0", at: "2026-12-22T20:28:00.000Z", kind: "whisper", from: "pat", to: ["lee", "morgan"], text: "Psst" } as LogEntry;
  const message = sentMessage(line)!;
  const edit = (over: Partial<EditLayer> = {}): EditLayer => ({ kind: "edit", session: 1, message, began: "Psst", text: "Hush", state: "open", sent: null, said: null, op: null, ...over });

  const others: [string, LogEntry][] = [
    ["of another time", { ...line, at: "2026-12-22T20:28:00.001Z" }],
    ["of another sender", { ...line, from: "lee" }],
    ["for everyone", { id: line.id, at: line.at, kind: "chat", from: "pat", text: "Psst" }],
    ["for fewer people", { ...line, to: ["lee"] }],
    ["for more people", { ...line, to: ["lee", "morgan", "jake"] }],
    ["that is an edit itself", { ...line, revises: "4:0" }],
  ];
  for (const [what, now] of others) {
    test(`a line of its id ${what} is not it, and Save is off`, () => {
      assert.equal(stillThere([now], message), null);
      assert.equal(saveOff(edit(), [now], true), "gone");
    });
  }

  test("the same people in another order are the same", () => {
    assert.equal(saveOff(edit(), [{ ...line, to: ["morgan", "lee"] }], true), null);
  });

  test("Save is off without words, with the old ones, offline and while one waits", () => {
    assert.equal(saveOff(edit({ text: "  " }), [line], true), "words");
    assert.equal(saveOff(edit({ text: " Psst " }), [line], true), "words");
    assert.equal(saveOff(edit(), [line], false), "offline");
    assert.equal(saveOff(edit({ state: "saving" }), [line], true), "saving");
    assert.equal(saveOff(edit(), [], false), "gone", "what will not come back is said first");
    const lines = { ...line, text: "One\ntwo" };
    assert.equal(saveOff(edit({ text: "One two" }), [lines], true), "words", "a break shown as a space is no change");
    assert.equal(saveOff(edit({ text: "One two!" }), [lines], true), null);
  });

  test("a line without a sender of its own to edit has none", () => {
    assert.equal(sentMessage({ ...line, revises: "4:0" }), null);
    assert.equal(sentMessage({ ...line, kind: "chat" }), null, "a chat for some readers only");
  });
});

describe("one edit at a time", () => {
  const log = [
    { id: "1:0", at: "2026-12-22T20:28:00.000Z", kind: "chat", from: "pat", text: "One\r\ntwo" },
    { id: "2:0", at: "2026-12-22T20:28:00.000Z", kind: "chat", from: "pat", text: "Three" },
    { id: "3:0", at: "2026-12-22T20:29:00.000Z", kind: "chat", from: "pat", text: "Four", revises: "2:0" },
  ] as LogEntry[];
  const start = writtenBy(EMPTY_COMPOSER, "pat");

  test("starts with the newest words, in one line", () => {
    assert.equal(topLayer(editing(start, log[0]!, log)).text, "One two");
    assert.equal(topLayer(editing(start, log[1]!, log)).text, "Four");
    assert.equal(editing(start, log[2]!, log), start, "an edit has none of its own");
  });

  test("asked for again under a reply, it comes back up with its words, whichever message was pressed", () => {
    const one = editing(start, log[0]!, log);
    const over = replying(typed(one, layerKey(topLayer(one)), "One, two"), "lee", "Lee");
    for (const pressed of [log[0]!, log[1]!]) {
      const back = editing(over, pressed, log);
      assert.equal(topLayer(back).text, "One, two");
      assert.equal(topLayer(ended(back, layerKey(topLayer(back)))).kind, "reply", "Cancel goes back to the reply");
    }
  });

  test("not typed in yet follows what another device made of the message, and a Save would not bring the old words back", () => {
    const one = editing(start, log[1]!, log.slice(0, 2));
    assert.equal(topLayer(one).text, "Three");
    assert.equal(topLayer(followed(one, log).state).text, "Four");
    const own = typed(one, layerKey(topLayer(one)), "Mine");
    assert.equal(followed(own, log).state, own);
    assert.equal(followed(one, []).state, one, "gone: the draft stays");
  });

  test("whose answer was lost ends once the words are there, or goes on where more was typed", () => {
    const one = editing(start, log[1]!, log.slice(0, 2));
    const unsure = { ...one, over: [{ ...(topLayer(one) as EditLayer), text: "Four", sent: "Four", state: "unsure" as const, said: EDIT_UNSURE }] };
    assert.equal(followed(unsure, log.slice(0, 2)).state, unsure);
    assert.deepEqual(followed(unsure, log), { state: { ...one, over: [] }, saved: true });
    const more = typed(unsure, layerKey(topLayer(unsure)), "Four!");
    const after = followed(more, log);
    assert.deepEqual([after.saved, openEdit(after.state)!.state, openEdit(after.state)!.said, openEdit(after.state)!.text], [false, "open", null, "Four!"]);
  });
});
