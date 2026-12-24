import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand";
import type { LogEntry, Member, RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { apply, member, room } from "#shared/testutil.ts";
import { addressed as addressedIn, choices, compose, composerOp, EMPTY_COMPOSER, ended, givenBack, goesOn, layerKey, putBack as putBackIn, receiver, renamed, replying, replyLine, returnedLine, sentFrom, setAside, topLayer, typed, unsent, waiting, whatOf, writtenBy, type ChatComposer, type ComposerState } from "./composer.ts";
import { editing } from "./editSession.ts";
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

/** A pick with everyone in the room, unless somebody has come or gone. */
const addressed = (state: ComposerState, key: string, to: string, members = PEOPLE) => addressedIn(state, key, to, members);
const putBack = (state: ComposerState, key: string, members = PEOPLE) => putBackIn(state, key, members);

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
    assert.deepEqual(topLayer(back), { kind: "message", text: "The bridge falls and ", to: "all", readers: null });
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
    assert.deepEqual(topLayer(ended(other, "reply:jake")), { kind: "message", text: "To all", to: "all", readers: null });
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
    const slot = createStore<ChatComposer>(() => ({ composer: draft, focusNext: false, shown: false, endedEdit: null }));
    compose(slot, "thistle", (s) => typed(s, "message", "Hi"));
    assert.deepEqual(slot.getState().composer, { writer: "thistle", message: { kind: "message", text: "Hi", to: "all", readers: null }, over: [] });
  });

  test("focus asked for stays asked for until the field takes it", () => {
    const slot = createStore<ChatComposer>(() => ({ composer: EMPTY_COMPOSER, focusNext: false, shown: false, endedEdit: null }));
    compose(slot, "pat", (s) => replying(s, "morgan", "Morgan"), true);
    compose(slot, "pat", (s) => typed(s, "reply:morgan", "H"));
    assert.equal(slot.getState().focusNext, true);
  });
});

describe("a whisper goes to nobody it was not written for", () => {
  const { jake: _gone, ...fewer } = PEOPLE;
  const more = { ...PEOPLE, lee: person("lee", "Lee", "dm") };
  const swapped = { ...fewer, lee: person("lee", "Lee", "dm") };
  const psst = (state: ComposerState) => write(state, "Lee cheats");
  const toDm = (members = PEOPLE) => addressed(started("pat"), "message", "dm", members);
  const back = givenBack(toDm(), { id: 1, text: "Lee cheats", to: "dm", readers: ["morgan", "jake"], answers: null, what: "your whisper to the DM", said: "Not sent." }, PEOPLE);
  /** Put back while Morgan is the only DM, over a message to both. */
  const sentAgain = () => putBack(givenBack(write(toDm(), "Newer"), { id: 1, text: "Psst", to: "dm", readers: ["morgan", "jake"], answers: null, what: "your whisper to the DM", said: "Not sent." }, fewer), "returned:1", fewer);
  const drafts: [string, ComposerState][] = [
    ["picked, then written", psst(toDm())],
    ["written, then picked", addressed(psst(started("pat")), "message", "dm")],
    ["that came back", back],
  ];
  const op = (state: ComposerState, members: Record<string, Member>) => composerOp(state, members, "pat")?.op ?? null;

  for (const [what, draft] of drafts) {
    test(`${what}: emptied or sent, its field is still for those people, so words that Undo brings back wait too`, () => {
      const key = layerKey(topLayer(draft));
      const emptied = typed(draft, key, "");
      const next = sentFrom(typed(draft, key, "Hello"), key);
      for (const field of [emptied, next]) {
        const top = topLayer(field);
        assert.ok(top.kind !== "reply" && top.kind !== "edit" && top.text === "");
        assert.deepEqual(receiver(top, more, "pat"), { gone: true, label: "Pick who gets it", why: "The next whisper would reach a new DM." }, "said before anything is typed");
        assert.equal(op(write(field, "Lee cheats"), more), null);
        assert.ok(op(write(field, "Lee cheats"), PEOPLE), "for the same people they go");
        assert.ok(op(write(field, "Lee cheats"), fewer), "and for fewer");
        const picked = addressed(field, layerKey(top), "dm", fewer);
        assert.equal(op(write(picked, "Lee cheats"), swapped), null, "somebody picked over the empty field, and another DM named after that");
        assert.deepEqual(op(write(addressed(field, layerKey(top), "dm", more), "Lee cheats"), more), { t: "log.whisper", to: ["morgan", "jake", "lee"], text: "Lee cheats" });
      }
    });

    test(`${what}: a DM named since holds it back, with why, until somebody is picked again`, () => {
      assert.deepEqual(op(draft, PEOPLE), { t: "log.whisper", to: ["morgan", "jake"], text: "Lee cheats" });
      for (const members of [more, swapped]) {
        assert.equal(op(draft, members), null);
        const top = topLayer(draft);
        assert.ok(top.kind === "message" || top.kind === "returned");
        assert.deepEqual(receiver(top, members, "pat"), { gone: true, label: "Pick who gets it", why: "It would reach a new DM now." });
        if (top.kind === "returned") assert.equal(returnedLine(top, members, "pat"), "Not sent. It would reach a new DM now. Pick who to send it to.");
        const again = addressed(draft, layerKey(top), "dm", members);
        assert.deepEqual(op(again, members), { t: "log.whisper", to: Object.values(members).filter((m) => m.kind === "dm").map((m) => m.id), text: "Lee cheats" });
      }
    });

    test(`${what}: for fewer DMs it goes without asking, and one who comes back may read it still`, () => {
      assert.deepEqual(op(draft, fewer), { t: "log.whisper", to: ["morgan"], text: "Lee cheats" });
      assert.ok(op(typed(draft, layerKey(topLayer(draft)), "Lee cheats!"), PEOPLE), "more words change nothing in whom it is for");
    });

    test(`${what}: each of those it was for can be picked by name, so a DM named since need not read it`, () => {
      const names = (members: Record<string, Member>) => choices(topLayer(draft), members, "pat").map((t) => t.label);
      assert.deepEqual(names(PEOPLE), ["Everyone", "The DM (whisper)", "Lee (whisper)", "Thistle (whisper)"]);
      assert.deepEqual(names(swapped), ["Everyone", "The DM (whisper)", "Thistle (whisper)", "Morgan (whisper)"]);
      assert.deepEqual(op(addressed(draft, layerKey(topLayer(draft)), "m:morgan", swapped), swapped), { t: "log.whisper", to: ["morgan"], text: "Lee cheats" });
    });

    test(`${what}: picked again, it is held to those people, and a DM named after that holds it back once more`, () => {
      const again = addressed(draft, layerKey(topLayer(draft)), "dm", fewer);
      assert.deepEqual(op(again, fewer), { t: "log.whisper", to: ["morgan"], text: "Lee cheats" });
      assert.equal(op(again, swapped), null);
      assert.equal(op(again, PEOPLE), null, "Jake, who had left as it was picked");
    });
  }

  test("an evening with the same DMs asks nothing: one who leaves and comes back is no one new", () => {
    let state = toDm();
    for (const members of [PEOPLE, fewer, PEOPLE, fewer, PEOPLE]) {
      const sent = composerOp(write(state, "Psst"), members, "pat")!;
      assert.deepEqual(sent.op, { t: "log.whisper", to: members === PEOPLE ? ["morgan", "jake"] : ["morgan"], text: "Psst" });
      state = sentFrom(write(state, "Psst"), sent.key);
    }
  });

  test("the one DM, by name next to the group, is told from it", () => {
    const one = { pat: PEOPLE.pat!, dm: person("dm", "The DM", "dm") };
    const named = addressed(started("pat"), "message", "m:dm", one);
    assert.deepEqual(choices(named.message, one, "pat").map((t) => t.label), ["Everyone", "The DM (whisper)", "The DM 2 (whisper)"]);
  });

  test("words for everyone are never held back", () => {
    const all = write(started("pat"), "Hi");
    const crowd = { ...swapped, robin: person("robin", "Robin", "dm") };
    assert.deepEqual(op(all, crowd), { t: "log.chat", text: "Hi" });
    assert.deepEqual(op(write(sentFrom(all, "message"), "Again"), crowd), { t: "log.chat", text: "Again" });
  });

  test("words for one person stay theirs as they become a DM, and they can still be picked", () => {
    const lee = psst(addressed(started("pat"), "message", "m:lee"));
    assert.deepEqual(op(lee, more), { t: "log.whisper", to: ["lee"], text: "Lee cheats" });
    assert.ok(choices(topLayer(lee), more, "pat").some((t) => t.label === "Lee (whisper)"));
  });

  test("words that come back take no field once they would be held back, but wait", () => {
    const state = givenBack(toDm(), { id: 1, text: "He lies", to: "dm", readers: ["morgan", "jake"], answers: null, what: "your whisper to the DM", said: "Not sent." }, more);
    assert.deepEqual([topLayer(state).kind, waiting(state).length], ["message", 1]);
    assert.equal(op(putBack(state, "returned:1"), more), null, "put back, they still ask who for");
  });

  test("focus goes on from field to field only where the next one can reach nobody else, whoever is a DM right now", () => {
    const on = (a: ComposerState, b: ComposerState, members: Record<string, Member>) => goesOn(topLayer(a), topLayer(b), members, "pat");
    const morgan = replying(started("pat"), "morgan", "Morgan");
    assert.equal(on(toDm(), morgan, PEOPLE), true, "to fewer");
    assert.equal(on(morgan, toDm(), fewer), false, "Morgan is the only DM, but it is for Jake too, who may be one again");
    assert.equal(on(morgan, addressed(started("pat"), "message", "dm", fewer), fewer), true);
    assert.equal(on(toDm(), back, PEOPLE), true);
    assert.equal(on(toDm(), back, more), false, "held back");
    assert.equal(on(started("pat"), started("pat"), PEOPLE), true, "for everyone, both");
    assert.equal(on(toDm(), started("pat"), PEOPLE), false, "a whisper's field never hands on to everyone's");
    assert.equal(on(sentAgain(), sentFrom(sentAgain(), "returned:1"), fewer), false, "words for Morgan alone, sent from over a message to both");
  });
});

describe("words the room did not take", () => {
  const lost = (text = "Psst", to = "m:lee", id = 1) => ({ id, text, to, readers: ["lee"], answers: null, what: "your whisper to Lee", said: "Your whisper to Lee was not sent. They left the room." });
  const back = (state: ComposerState, words: Parameters<typeof givenBack>[1], members = PEOPLE) => givenBack(state, words, members);
  const to = (state: ComposerState, key: string, members = PEOPLE) => addressed(state, layerKey(topLayer(state)), key, members);

  test("come back to the field where nothing else was typed and the same people would get it, with a picker of their own", () => {
    const after = back(to(started("pat"), "m:lee"), lost());
    assert.deepEqual(topLayer(after), { kind: "returned", ...lost(), wentTo: ["lee"], waits: false });
    const { lee: _gone, ...left } = PEOPLE;
    assert.equal(composerOp(after, left, "pat"), null, "nobody to send it to");
    assert.deepEqual(composerOp(to(after, "m:thistle"), left, "pat")?.op, { t: "log.whisper", to: ["thistle"], text: "Psst" }, "until someone is picked");
    assert.deepEqual(topLayer(ended(after, "returned:1")), { kind: "message", text: "", to: "m:lee", readers: ["lee"] });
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

  test("sent again, their field goes: the message takes over who gets the next line where it was for everyone, unless it holds words of its own", () => {
    const alone = sentFrom(to(putBack(back(started("pat"), lost()), "returned:1"), "m:thistle"), "returned:1");
    assert.deepEqual([alone.over, topLayer(alone)], [[], { kind: "message", text: "", to: "m:thistle", readers: ["thistle"] }], "from everyone to one member");
    const over = to(putBack(back(write(started("pat"), "To all"), lost()), "returned:1"), "m:thistle");
    assert.deepEqual(topLayer(sentFrom(over, "returned:1")), { kind: "message", text: "To all", to: "all", readers: null });
  });

  test("sent again, they hand the message under them to nobody it was not for", () => {
    const thistle = to(putBack(back(to(started("pat"), "m:thistle"), lost()), "returned:1"), "m:lee");
    assert.deepEqual(topLayer(sentFrom(thistle, "returned:1")), { kind: "message", text: "", to: "m:thistle", readers: ["thistle"] });
    const everyone = to(back(to(started("pat"), "m:lee"), lost()), "all");
    assert.deepEqual(topLayer(sentFrom(everyone, "returned:1")), { kind: "message", text: "", to: "m:lee", readers: ["lee"] });
  });

  const one = { ...PEOPLE, jake: person("jake", "Jake", "player") };
  const both = { id: 1, text: "Psst", to: "dm", readers: ["morgan", "jake"], answers: null, what: "your whisper to the DM", said: "Not sent." };

  test("for the DMs of before, they come back by themselves to no newer pick of the DM, and once put back reach only those who still are", () => {
    const picked = to(to(to(started("pat"), "dm"), "all"), "dm", one);
    const state = back(picked, both, one);
    assert.deepEqual([topLayer(state), waiting(state).length], [topLayer(picked), 1], "Jake was picked for them and not for the field");
    assert.equal(composerOp(write(state, "Jake cheats"), PEOPLE, "pat"), null);
    const asked = putBack(state, "returned:1", one);
    assert.deepEqual(composerOp(asked, one, "pat")?.op, { t: "log.whisper", to: ["morgan"], text: "Psst" });
    assert.equal(composerOp(asked, PEOPLE, "pat"), null, "Jake is a DM again, and was none as they were put back");
    assert.deepEqual(choices(topLayer(asked), PEOPLE, "pat").map((t) => t.label).slice(-2), ["Morgan (whisper)", "Jake (whisper)"]);
    assert.equal(topLayer(back(to(started("pat"), "dm"), both, one)).kind, "returned", "with the same people picked for both they come back, whoever is a DM now");
    // Put back while neither of them is a DM and Lee is, they can still go to one of them by name once both are again.
    const lee = { ...one, morgan: person("morgan", "Morgan", "player"), lee: person("lee", "Lee", "dm") };
    const none = putBack(back(started("pat"), both, lee), "returned:1", lee);
    assert.equal(composerOp(none, PEOPLE, "pat"), null);
    assert.deepEqual(choices(topLayer(none), PEOPLE, "pat").map((t) => t.label).slice(-2), ["Morgan (whisper)", "Jake (whisper)"]);
    assert.deepEqual(composerOp(to(none, "m:morgan"), PEOPLE, "pat")?.op, { t: "log.whisper", to: ["morgan"], text: "Psst" });
  });

  test("sent again, they never widen a newer pick of the same group", () => {
    const picked = to(to(to(started("pat"), "dm"), "all"), "dm", one);
    const state = sentFrom(putBack(back(picked, both, one), "returned:1", one), "returned:1");
    assert.equal(composerOp(write(state, "Jake cheats"), PEOPLE, "pat"), null, "Jake is a DM again, and nobody picked him since");
    assert.deepEqual(composerOp(write(state, "Jake cheats"), one, "pat")?.op, { t: "log.whisper", to: ["morgan"], text: "Jake cheats" });
  });

  test("an answer to one DM of two can still go to that one alone, and is an answer again after it", () => {
    const reply = back(replying(started("pat"), "morgan", "Morgan"), { id: 1, text: "He lies", to: "m:morgan", readers: ["morgan"], answers: { memberId: "morgan", name: "Morgan" }, what: "your reply to Morgan", said: "Not sent." });
    const top = topLayer(reply);
    assert.deepEqual(choices(top, PEOPLE, "pat").map((t) => t.label), ["Everyone", "The DM (whisper)", "Lee (whisper)", "Thistle (whisper)", "Morgan (whisper)"]);
    assert.deepEqual(composerOp(reply, PEOPLE, "pat")?.op, { t: "log.whisper", to: ["morgan"], text: "He lies" });
    assert.deepEqual(topLayer(sentFrom(reply, "returned:1")), { kind: "reply", memberId: "morgan", name: "Morgan", text: "" });
    const lee = to(reply, "m:lee");
    assert.ok(choices(topLayer(lee), PEOPLE, "pat").some((t) => t.label === "Morgan (whisper)"), "picked away from by mistake");
    assert.deepEqual(topLayer(sentFrom(lee, "returned:1")), { kind: "message", text: "", to: "m:lee", readers: ["lee"] });
    const { morgan: _gone, ...left } = PEOPLE;
    assert.equal(composerOp(reply, left, "pat"), null);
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

describe("an edit among what else is being written", () => {
  const sent: LogEntry = { id: "5:0", at: "2026-12-22T20:28:00.000Z", kind: "whisper", from: "pat", to: ["morgan"], text: "He is" };
  const edit = (state: ComposerState) => editing(state, sent, [sent]);

  test("keeps the reply under it, empty or not, so the next line never goes to everyone", () => {
    for (const reply of [replying(started("pat"), "morgan", "Morgan"), write(replying(started("pat"), "morgan", "Morgan"), "And")]) {
      const during = edit(reply);
      assert.equal(topLayer(during).kind, "edit");
      assert.equal(topLayer(ended(during, layerKey(topLayer(during)))), topLayer(reply));
    }
  });

  test("covers a message with its recipient, and stays under a reply until that ends", () => {
    const draft = addressed(write(started("pat"), "Your sister"), "message", "m:lee");
    const during = write(edit(draft), "He isn't");
    assert.equal(setAside(during, PEOPLE, "pat"), "Your message to Lee is set aside.");
    const over = replying(during, "thistle", "Thistle");
    assert.equal(topLayer(over).text, "");
    assert.equal(setAside(over, PEOPLE, "pat"), "Your edit is set aside.");
    const after = send(table(), write(over, "Yes"), "pat");
    assert.deepEqual(holders(after.room, "Yes"), ["pat", "thistle"]);
    const back = ended(after.composer, "reply:thistle");
    assert.equal(topLayer(back).text, "He isn't");
    assert.deepEqual(topLayer(ended(back, layerKey(topLayer(back)))), { kind: "message", text: "Your sister", to: "m:lee", readers: ["lee"] });
  });

  test("has nothing to Send, and nothing that comes back covers it, without words too", () => {
    const words = { id: 1, text: "Psst", to: "m:morgan", readers: ["morgan"], answers: null, what: "your reply to Morgan", said: "Not sent." };
    for (const text of ["He isn't", ""]) {
      const during = write(edit(started("pat")), text);
      assert.equal(composerOp(during, PEOPLE, "pat"), null);
      const after = givenBack(during, words, PEOPLE);
      assert.equal(topLayer(after), topLayer(during));
      assert.deepEqual(waiting(after).map((l) => l.text), ["Psst"]);
    }
  });

  test("holds a reload, without words too", () => {
    assert.equal(unsent(write(edit(started("pat")), "")), "edit");
    assert.equal(unsent(edit(write(started("pat"), "Hi"))), "words");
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
