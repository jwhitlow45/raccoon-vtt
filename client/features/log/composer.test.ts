import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand";
import type { Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { apply, member, room } from "#shared/testutil.ts";
import { addressed, choices, compose, composerOp, EMPTY_COMPOSER, ended, givenBack, layerKey, putBack, receiver, renamed, replying, replyLine, returnedLine, sentFrom, setAside, topLayer, typed, unsent, waiting, whatOf, writtenBy, type ChatComposer, type ComposerState } from "./composer.ts";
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
    const back = ended(second.composer, "reply:thistle");
    assert.deepEqual(topLayer(back), { kind: "message", text: "The bridge falls and ", to: "all" });
    assert.equal(holders(send(second.room, back, "morgan").room, "The bridge falls and").length, 5);
  });

  test("a whisper half written comes back with its own recipient", () => {
    const draft = addressed(write(started("morgan"), "Your sister"), "message", "m:lee");
    const over = replying(draft, "thistle", "Thistle");
    assert.equal(setAside(over, PEOPLE, "morgan"), "Your message to Lee is set aside.");
    const back = ended(write(over, "Mine"), "reply:thistle");
    assert.deepEqual(holders(send(table(), back, "morgan").room, "Your sister"), ["lee", "morgan"]);
    const toDms = addressed(write(started("pat"), "Psst"), "message", "dm");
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
    assert.deepEqual(holders(send(sent.room, ended(sent.composer, "reply:thistle"), "morgan").room, "To Pat"), ["morgan", "pat"]);
  });

  test("an empty reply goes as another covers it, so the message under both is what comes back", () => {
    const draft = write(started("morgan"), "To all");
    const other = replying(replying(draft, "pat", "Pat"), "jake", "Jake");
    assert.deepEqual(other.over.map(layerKey), ["reply:jake"]);
    assert.deepEqual(topLayer(ended(other, "reply:jake")), { kind: "message", text: "To all", to: "all" });
    // Nothing is said to wait where nothing has words.
    assert.equal(setAside(replying(started("morgan"), "pat", "Pat"), PEOPLE, "morgan"), null);
    assert.equal(setAside(draft, PEOPLE, "morgan"), null);
  });

  test("typing lands in the field it was typed in, one that is gone included", () => {
    const over = replying(write(started("morgan"), "To all"), "pat", "Pat");
    assert.equal(typed(over, "message", "To all of you").message.text, "To all of you");
    assert.equal(topLayer(typed(over, "message", "To all of you")).text, "");
    const after = ended(over, "reply:pat");
    assert.deepEqual(typed(after, "reply:pat", "late"), after);
  });

  test("only words are sent, trimmed, and an empty message stays where it is", () => {
    assert.equal(composerOp(write(started("pat"), "   "), PEOPLE, "pat"), null);
    assert.deepEqual(composerOp(write(started("pat"), "  hi "), PEOPLE, "pat"), { key: "message", op: { t: "log.chat", text: "hi" } });
    const { morgan: _m, jake: _j, ...noDm } = PEOPLE;
    assert.equal(composerOp(addressed(write(started("pat"), "hi"), "message", "dm"), noDm, "pat"), null, "a whisper nobody can get never turns into chat");
  });
});

describe("what is written belongs to the member who wrote it", () => {
  test("a page that comes back as another member starts empty, whatever comes first", () => {
    const draft = replying(addressed(write(started("pat"), "Only between us"), "message", "m:lee"), "morgan", "Morgan");
    assert.equal(writtenBy(draft, "pat"), draft);
    assert.deepEqual(writtenBy(draft, "thistle"), { ...EMPTY_COMPOSER, writer: "thistle" });
    const slot = createStore<ChatComposer>(() => ({ composer: draft, focusNext: false, shown: false }));
    compose(slot, "thistle", (s) => typed(s, "message", "Hi"));
    assert.deepEqual(slot.getState().composer, { writer: "thistle", message: { kind: "message", text: "Hi", to: "all" }, over: [] });
  });

  test("focus asked for stays asked for until the field takes it", () => {
    const slot = createStore<ChatComposer>(() => ({ composer: EMPTY_COMPOSER, focusNext: false, shown: false }));
    compose(slot, "pat", (s) => replying(s, "morgan", "Morgan"), true);
    compose(slot, "pat", (s) => typed(s, "reply:morgan", "H"));
    assert.equal(slot.getState().focusNext, true);
  });
});

describe("words the room did not take", () => {
  const lost = (text = "Psst", to = "m:lee", id = 1) => ({ id, text, to, readers: ["lee"], answers: null, what: "your whisper to Lee", said: "Your whisper to Lee was not sent. They left the room." });
  const back = (state: ComposerState, words: Parameters<typeof givenBack>[1], members = PEOPLE) => givenBack(state, words, members, "pat");
  const to = (state: ComposerState, key: string) => addressed(state, layerKey(topLayer(state)), key);

  test("come back to the field where nothing else was typed and the same people would get it, with a picker of their own", () => {
    const after = back(to(started("pat"), "m:lee"), lost());
    assert.deepEqual(topLayer(after), { kind: "returned", ...lost(), picked: false, waits: false });
    const { lee: _gone, ...left } = PEOPLE;
    assert.equal(composerOp(after, left, "pat"), null, "nobody to send it to");
    assert.deepEqual(composerOp(to(after, "m:thistle"), left, "pat")?.op, { t: "log.whisper", to: ["thistle"], text: "Psst" }, "until someone is picked");
    assert.deepEqual(topLayer(ended(after, "returned:1")), { kind: "message", text: "", to: "m:lee" });
  });

  test("wait, named, under newer words and under a field for anyone else, and come up only once asked for", () => {
    for (const newer of [write(to(started("pat"), "m:lee"), "Newer"), started("pat"), replying(started("pat"), "thistle", "Thistle")]) {
      const after = back(newer, lost());
      assert.equal(topLayer(after), topLayer(newer));
      assert.deepEqual(waiting(after).map((l) => l.text), ["Psst"]);
      assert.equal(setAside(after, PEOPLE, "pat"), null, "they are named with what happened, not as set aside");
      assert.equal(unsent(after), "words");
      const asked = putBack(after, "returned:1");
      assert.equal(topLayer(asked).text, "Psst");
      assert.deepEqual(waiting(asked), []);
    }
    const covered = putBack(back(write(started("pat"), "Newer"), lost()), "returned:1");
    assert.equal(setAside(covered, PEOPLE, "pat"), "Your message to Everyone is set aside.");
    assert.equal(topLayer(ended(covered, "returned:1")).text, "Newer");
  });

  test("several come back in the order they went out", () => {
    let state = back(to(started("pat"), "m:lee"), lost("One", "m:lee", 1));
    state = back(back(state, lost("Two", "m:lee", 2)), lost("Three", "m:lee", 3));
    assert.equal(topLayer(state).text, "One");
    assert.deepEqual(waiting(state).map((l) => l.text), ["Two", "Three"]);
    assert.equal(putBack(state, "returned:9"), state);
  });

  test("sent again, their field goes: the message takes over who gets the next line, unless it holds words of its own", () => {
    const alone = sentFrom(to(back(to(started("pat"), "m:lee"), lost()), "m:thistle"), "returned:1");
    assert.deepEqual([alone.over, topLayer(alone)], [[], { kind: "message", text: "", to: "m:thistle" }]);
    const over = to(putBack(back(write(started("pat"), "To all"), lost()), "returned:1"), "m:thistle");
    assert.deepEqual(topLayer(sentFrom(over, "returned:1")), { kind: "message", text: "To all", to: "all" });
  });

  test("an answer to one DM of two can still go to that one alone, and is an answer again after it", () => {
    const reply = back(replying(started("pat"), "morgan", "Morgan"), { id: 1, text: "He lies", to: "m:morgan", readers: ["morgan"], answers: { memberId: "morgan", name: "Morgan" }, what: "your reply to Morgan", said: "Not sent." });
    const top = topLayer(reply);
    assert.deepEqual(choices(top, PEOPLE, "pat").map((t) => t.label), ["Everyone", "The DM (whisper)", "Lee (whisper)", "Thistle (whisper)", "Morgan (whisper)"]);
    assert.deepEqual(composerOp(reply, PEOPLE, "pat")?.op, { t: "log.whisper", to: ["morgan"], text: "He lies" });
    assert.deepEqual(topLayer(sentFrom(reply, "returned:1")), { kind: "reply", memberId: "morgan", name: "Morgan", text: "" });
    const lee = to(reply, "m:lee");
    assert.ok(choices(topLayer(lee), PEOPLE, "pat").some((t) => t.label === "Morgan (whisper)"), "picked away from by mistake");
    assert.deepEqual(topLayer(sentFrom(lee, "returned:1")), { kind: "message", text: "", to: "m:lee" });
    const { morgan: _gone, ...left } = PEOPLE;
    assert.equal(composerOp(reply, left, "pat"), null);
  });

  describe("for the DM, once that is other people", () => {
    const words = { id: 1, text: "He lies", to: "dm", readers: ["morgan", "jake"], answers: null, what: "your whisper to the DM", said: "Not sent." };
    const { jake: _gone, ...left } = PEOPLE;
    const swapped = { ...left, lee: person("lee", "Lee", "dm") };
    const roles: [string, Record<string, Member>, string][] = [
      ["one more", { ...PEOPLE, lee: person("lee", "Lee", "dm") }, "It would reach a new DM now."],
      ["one gone and another named", swapped, "It would reach a new DM now."],
      ["one fewer", left, "It would reach fewer people now."],
    ];
    for (const [what, members, why] of roles) {
      test(`${what}: they go to nobody until someone is picked, the DM as it is now included`, () => {
        const state = back(to(started("pat"), "dm"), words);
        assert.deepEqual(composerOp(state, PEOPLE, "pat")?.op, { t: "log.whisper", to: ["morgan", "jake"], text: "He lies" }, "the same DMs");
        assert.ok(composerOp(back(to(started("pat"), "dm"), { ...words, readers: ["jake", "morgan"] }), PEOPLE, "pat"), "and in another order");
        assert.equal(composerOp(state, members, "pat"), null);
        const top = topLayer(state);
        assert.ok(top.kind === "returned");
        assert.equal(returnedLine(top, receiver(top, members, "pat")), `Not sent. ${why} Pick who to send it to.`);
        const dms = Object.values(members).filter((m) => m.kind === "dm").map((m) => m.id);
        assert.deepEqual(composerOp(to(state, "dm"), members, "pat")?.op, { t: "log.whisper", to: dms, text: "He lies" });
      });
    }

    test("those still here can be picked one by one, so a new DM need not read it", () => {
      const state = back(to(started("pat"), "dm"), words);
      assert.ok(choices(topLayer(state), swapped, "pat").some((t) => t.label === "Morgan (whisper)"));
      assert.deepEqual(composerOp(to(state, "m:morgan"), swapped, "pat")?.op, { t: "log.whisper", to: ["morgan"], text: "He lies" });
    });

    test("they take no field that is for the DM there is now, but wait", () => {
      const state = back(to(started("pat"), "dm"), words, swapped);
      assert.deepEqual([topLayer(state).kind, waiting(state).length], ["message", 1]);
      assert.equal(composerOp(putBack(state, "returned:1"), swapped, "pat"), null, "put back, they still ask who for");
    });

    test("a message still being written goes to whoever is the DM as it is sent", () => {
      assert.deepEqual(composerOp(write(to(started("pat"), "dm"), "Hi"), swapped, "pat")?.op, { t: "log.whisper", to: ["morgan", "lee"], text: "Hi" });
    });
  });

  test("for one DM of two, who is still here, they are named by who they are for", () => {
    const words = { id: 1, text: "He lies", to: "m:morgan", readers: ["morgan"], answers: { memberId: "morgan", name: "Morgan" }, what: "your reply to Morgan", said: "Not sent." };
    const state = back(replying(started("pat"), "morgan", "Morgan"), words);
    assert.equal(setAside(replying(state, "lee", "Lee"), PEOPLE, "pat"), "Your message to Morgan is set aside.");
    const top = topLayer(state);
    assert.ok(top.kind === "returned");
    assert.equal(whatOf(top, PEOPLE, "pat"), "your whisper to Morgan", "for once they are sent again and fail again");
    const { morgan: _gone, ...left } = PEOPLE;
    assert.equal(whatOf(top, left, "pat"), "your whisper to someone who left");
  });

  test("a reload loses nothing in an emptied field of theirs", () => {
    assert.equal(unsent(typed(back(to(started("pat"), "m:lee"), lost()), "returned:1", "")), null);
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
