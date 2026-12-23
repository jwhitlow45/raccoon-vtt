import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand";
import type { Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { apply, member, room } from "#shared/testutil.ts";
import { addressed, compose, composerOp, EMPTY_COMPOSER, endedReply, layerKey, renamed, replying, replyLine, sentFrom, setAside, topLayer, typed, unsent, writtenBy, type ChatComposer, type ComposerState } from "./composer.ts";
import { whisperHeading } from "./format.ts";

/*
 * What the composer sends goes through the room's own rules here, and is
 * read back as every member's device would hold it, so a reply that reached
 * one more person than its line named would fail.
 */

const person = (id: string, name: string, kind: Member["kind"]): Member => ({ ...member(id, kind), name });

/** Two DMs, Morgan and Jake, and the players Pat, Lee and Thistle. */
const PEOPLE: Record<string, Member> = Object.fromEntries(
  [person("morgan", "Morgan", "dm"), person("jake", "Jake", "dm"), person("pat", "Pat", "player"), person("lee", "Lee", "player"), person("thistle", "Thistle", "player")].map((m) => [m.id, m]),
);

const table = (): RoomState => room({ members: structuredClone(PEOPLE) });
const viewer = (state: RoomState, id: string): Viewer => ({ memberId: id, role: state.members[id]!.kind === "dm" ? "dm" : "player" });
const holders = (state: RoomState, text: string): string[] =>
  Object.keys(state.members)
    .filter((id) => projectState(state, viewer(state, id), { sceneId: "s1" }).log.some((e) => e.text === text))
    .sort();
const write = (state: ComposerState, text: string) => typed(state, layerKey(topLayer(state)), text);
const lineOf = (state: ComposerState, members: Record<string, Member>) => {
  const top = topLayer(state);
  assert.ok(top.kind === "reply");
  return replyLine(top, members);
};
/** Sends what is on top as `me`, and gives the room and the composer after it. */
const send = (state: RoomState, composer: ComposerState, me: string) => {
  const out = composerOp(composer, state.members, me);
  assert.ok(out, "there is something to send");
  return { room: apply(state, out.op, viewer(state, me)), composer: sentFrom(composer, out.key) };
};
const started = (me: string) => writtenBy(EMPTY_COMPOSER, me);

describe("a reply reaches the one member it names", () => {
  const asked = apply(table(), { t: "log.whisper", to: ["pat"], text: "Is he lying?" }, viewer(table(), "morgan"));

  test("a player's answer to one DM of two never reaches the other", () => {
    const reply = write(replying(started("pat"), "morgan", "Morgan"), "He is");
    assert.deepEqual(lineOf(reply, asked.members), { gone: false, text: "Replying to Morgan. Only Morgan gets it." });
    const after = send(asked, reply, "pat").room;
    assert.deepEqual(holders(after, "He is"), ["morgan", "pat"]);
    assert.equal(whisperHeading(after.log.at(-1)!, after.members, "pat"), "Whisper to Morgan");
  });

  const changes: [string, (members: Record<string, Member>) => void][] = [
    ["a DM joins", (m) => void (m.robin = person("robin", "Robin", "dm"))],
    ["a player is made a DM", (m) => void (m.lee!.kind = "dm")],
    ["the one who whispered is made a player", (m) => void (m.morgan!.kind = "player")],
  ];
  for (const [what, change] of changes) {
    test(`the same when, before Send, ${what}`, () => {
      const reply = write(replying(started("pat"), "morgan", "Morgan"), "He is");
      const changed = structuredClone(asked);
      change(changed.members);
      assert.deepEqual(holders(send(changed, reply, "pat").room, "He is"), ["morgan", "pat"]);
    });
  }

  test("one who left can't be answered: Send is off, the words stay, and the line says who it was", () => {
    const reply = write(replying(started("pat"), "morgan", "Morgan"), "He is");
    const { morgan: _gone, ...left } = PEOPLE;
    assert.equal(composerOp(reply, left, "pat"), null);
    assert.deepEqual(lineOf(reply, left), { gone: true, text: "Replying to Morgan (not available). They left the room, so nobody can get this reply." });
    assert.equal(topLayer(reply).text, "He is");
  });

  test("the name on the line follows the room, and stays the last one seen once they leave", () => {
    const reply = replying(started("pat"), "morgan", "Morgan");
    const now = { ...PEOPLE, morgan: person("morgan", "Mo", "dm") };
    assert.equal(lineOf(reply, now).text, "Replying to Mo. Only Mo gets it.");
    const seen = renamed(reply, now);
    const { morgan: _gone, ...left } = now;
    assert.match(lineOf(seen, left).text, /^Replying to Mo \(not available\)\./);
    assert.equal(renamed(seen, left), seen, "nothing to keep, nothing changed");
  });

  test("two people of one name are told apart on the line", () => {
    const alike = { a1: person("a1", "Alex", "player"), a2: person("a2", "Alex", "player"), pat: PEOPLE.pat! };
    assert.equal(lineOf(replying(started("pat"), "a2", "Alex 2"), alike).text, "Replying to Alex 2. Only Alex 2 gets it.");
  });
});

describe("words never move from one recipient to another", () => {
  test("a reply over a message half written to everyone starts empty, reaches its one member, and gives the message back", () => {
    const draft = write(started("morgan"), "The bridge falls and ");
    const over = replying(draft, "thistle", "Thistle");
    assert.equal(topLayer(over).text, "");
    assert.equal(setAside(over, PEOPLE, "morgan"), "Your message to Everyone is set aside.");
    const sent = send(table(), write(over, "Only you see it"), "morgan");
    assert.deepEqual(holders(sent.room, "Only you see it"), ["morgan", "thistle"]);
    // The reply stays open and empty, so a second line goes to the same one.
    assert.equal(topLayer(sent.composer).kind, "reply");
    const second = send(sent.room, write(sent.composer, "And run"), "morgan");
    assert.deepEqual(holders(second.room, "And run"), ["morgan", "thistle"]);
    const back = endedReply(second.composer, "reply:thistle");
    assert.deepEqual(topLayer(back), { kind: "message", text: "The bridge falls and ", to: "all" });
    assert.equal(holders(send(second.room, back, "morgan").room, "The bridge falls and").length, 5);
  });

  test("a whisper half written comes back with its own recipient", () => {
    const draft = addressed(write(started("morgan"), "Your sister"), "m:lee");
    const over = replying(draft, "thistle", "Thistle");
    assert.equal(setAside(over, PEOPLE, "morgan"), "Your message to Lee is set aside.");
    const back = endedReply(write(over, "Mine"), "reply:thistle");
    assert.deepEqual(holders(send(table(), back, "morgan").room, "Your sister"), ["lee", "morgan"]);
    const toDms = addressed(write(started("pat"), "Psst"), "dm");
    assert.equal(setAside(replying(toDms, "morgan", "Morgan"), PEOPLE, "pat"), "Your message to the DM is set aside.");
    const { lee: _gone, ...left } = PEOPLE;
    assert.equal(setAside(over, left, "morgan"), "Your message to someone who left is set aside.");
  });

  test("each reply keeps its own words, and one asked for again comes back up with them", () => {
    const one = write(replying(started("morgan"), "thistle", "Thistle"), "To Thistle");
    const two = write(replying(one, "pat", "Pat"), "To Pat");
    assert.equal(setAside(two, PEOPLE, "morgan"), "Your reply to Thistle is set aside.");
    const again = replying(two, "thistle", "Thistle");
    assert.equal(topLayer(again).text, "To Thistle");
    assert.equal(again.over.length, 2, "one reply for each member");
    const sent = send(table(), again, "morgan");
    assert.deepEqual(holders(sent.room, "To Thistle"), ["morgan", "thistle"]);
    assert.deepEqual(holders(send(sent.room, endedReply(sent.composer, "reply:thistle"), "morgan").room, "To Pat"), ["morgan", "pat"]);
  });

  test("an empty reply goes as another covers it, so the message under both is what comes back", () => {
    const draft = write(started("morgan"), "To all");
    const other = replying(replying(draft, "pat", "Pat"), "jake", "Jake");
    assert.deepEqual(other.over.map((r) => r.memberId), ["jake"]);
    assert.deepEqual(topLayer(endedReply(other, "reply:jake")), { kind: "message", text: "To all", to: "all" });
    // Nothing is said to wait where nothing has words.
    assert.equal(setAside(replying(started("morgan"), "pat", "Pat"), PEOPLE, "morgan"), null);
    assert.equal(setAside(draft, PEOPLE, "morgan"), null);
  });

  test("typing lands in the field it was typed in, one that is gone included", () => {
    const over = replying(write(started("morgan"), "To all"), "pat", "Pat");
    assert.equal(typed(over, "message", "To all of you").message.text, "To all of you");
    assert.equal(topLayer(typed(over, "message", "To all of you")).text, "");
    const ended = endedReply(over, "reply:pat");
    assert.deepEqual(typed(ended, "reply:pat", "late"), ended);
  });

  test("only words are sent, trimmed, and an empty message stays where it is", () => {
    assert.equal(composerOp(write(started("pat"), "   "), PEOPLE, "pat"), null);
    assert.deepEqual(composerOp(write(started("pat"), "  hi "), PEOPLE, "pat"), { key: "message", op: { t: "log.chat", text: "hi" } });
    const { morgan: _m, jake: _j, ...noDm } = PEOPLE;
    assert.equal(composerOp(addressed(write(started("pat"), "hi"), "dm"), noDm, "pat"), null, "a whisper nobody can get never turns into chat");
  });
});

describe("what is written belongs to the member who wrote it", () => {
  test("a page that comes back as another member starts empty, whatever comes first", () => {
    const draft = replying(addressed(write(started("pat"), "Only between us"), "m:lee"), "morgan", "Morgan");
    assert.equal(writtenBy(draft, "pat"), draft);
    assert.deepEqual(writtenBy(draft, "thistle"), { ...EMPTY_COMPOSER, writer: "thistle" });
    const slot = createStore<ChatComposer>(() => ({ composer: draft, focusNext: false }));
    compose(slot, "thistle", (s) => typed(s, "message", "Hi"));
    assert.deepEqual(slot.getState().composer, { writer: "thistle", message: { kind: "message", text: "Hi", to: "all" }, over: [] });
  });

  test("focus asked for stays asked for until the field takes it", () => {
    const slot = createStore<ChatComposer>(() => ({ composer: EMPTY_COMPOSER, focusNext: false }));
    compose(slot, "pat", (s) => replying(s, "morgan", "Morgan"), true);
    compose(slot, "pat", (s) => typed(s, "reply:morgan", "H"));
    assert.equal(slot.getState().focusNext, true);
  });
});

test("what a reload would lose: words anywhere, even set aside, or a reply still open", () => {
  const draft = write(started("pat"), "To all");
  assert.equal(unsent(started("pat")), null);
  assert.equal(unsent(write(started("pat"), "  ")), null);
  assert.equal(unsent(draft), "words");
  assert.equal(unsent(replying(draft, "morgan", "Morgan")), "words");
  assert.equal(unsent(replying(started("pat"), "morgan", "Morgan")), "reply");
});
