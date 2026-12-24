import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LogEntry, Member, RoomState } from "#shared/model.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { member, room } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { RoomScope } from "../../state/scope.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { ToastAction } from "../../state/types.ts";
import { addressed, chatComposerSlot, compose, layerKey, replying, topLayer, typed, waiting, type ComposerState } from "./composer.ts";
import { refusedText, sendChat, type SendHost } from "./send.ts";

/*
 * Send against the real store and the room's own rules, with the answer
 * held back as a slow or missing connection holds it.
 */

const person = (id: string, name: string, kind: Member["kind"]): Member => ({ ...member(id, kind), name });

function pats() {
  const state: RoomState = room({ members: { morgan: person("morgan", "Morgan", "dm"), jake: person("jake", "Jake", "dm"), pat: person("pat", "Pat", "player"), lee: person("lee", "Lee", "player") } });
  const server = new LocalServer(state, { memberId: "pat", role: "player" });
  const clock = new FakeClock();
  const outbox = new FakeOutbox();
  const store = createRoomStore({ roomId: "R1", you: { memberId: "pat", role: "player" }, clock, random: () => 0.5, clientId: "c1" });
  store.setOutbox(outbox);
  const connect = () => {
    store.suspend();
    const hello = store.prepareHello();
    store.setConnection("open");
    store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom }));
    applyTestHistory(store, hello.resumeFrom - 1);
  };
  connect();
  outbox.sent = [];
  /** The ops sent since the last call. */
  const wire = () => {
    const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
    outbox.sent = [];
    return ops;
  };
  const scope = new RoomScope();
  const slot = scope.get(chatComposerSlot);
  const toasts: { text: string; action: ToastAction }[] = [];
  let me = "pat";
  const opened: string[] = [];
  const host: SendHost = {
    slot,
    now: () => {
      const s = store.store.getState();
      return { me, members: s.view!.members, log: s.confirmed!.log as LogEntry[], seq: s.seq };
    },
    dispatch: (op, opts) => store.dispatch(op, opts),
    notify: (text, action) => void toasts.push({ text, action }),
    openChat: (id) => void opened.push(id),
  };
  const change = (f: (s: ComposerState) => ComposerState) => compose(slot, "pat", f);
  return {
    server,
    toasts,
    opened,
    store,
    show: (shown: boolean) => slot.setState({ shown }),
    change,
    type: (text: string) => change((s) => typed(s, layerKey(topLayer(s)), text, store.store.getState().view!.members)),
    to: (key: string) => change((s) => addressed(s, layerKey(topLayer(s)), key, store.store.getState().view!.members)),
    send: () => sendChat(host, "pat"),
    top: () => topLayer(slot.getState().composer),
    waiting: () => waiting(slot.getState().composer).map((l) => l.text),
    leaves(id: string) {
      const { [id]: _gone, ...members } = server.state.members;
      server.state = { ...server.state, members };
    },
    /** What was sent reaches the room, and its answer comes back. */
    arrive() {
      for (const msg of server.batch(wire())) if (msg.t === "ev") store.applyEv(msg);
    },
    /** It reaches the room, and the connection drops before the answer. */
    arriveUnanswered: () => void server.batch(wire()),
    /** It reaches the room, which has some other reason not to take it. */
    refuses: (message: string) => store.applyEv({ t: "ev", seq: store.store.getState().seq, changes: [], rejects: wire().map(({ n }) => ({ n, code: "quota", message })) }),
    connect,
    later: (ms: number) => clock.advance(ms),
    becomes: (id: string) => (me = id),
  };
}

describe("a message the room refuses", () => {
  test("because whoever it was for has left comes back under them, says so, and is not sent again by itself", () => {
    const p = pats();
    p.show(true);
    p.change((s) => replying(s, "lee", "Lee"));
    p.type("Take the ring");
    assert.equal(p.send(), true);
    assert.equal(p.top().text, "");
    p.leaves("lee");
    p.arrive();
    assert.deepEqual(p.top(), { kind: "returned", id: (p.top() as { id: number }).id, text: "Take the ring", to: "m:lee", readers: ["lee"], answers: { memberId: "lee", name: "Lee" }, what: "your reply to Lee", said: "Your reply to Lee was not sent. They left the room.", waits: false });
    assert.deepEqual([p.toasts.length, p.store.store.getState().toasts.length], [0, 0], "Chat says it");
    p.arrive();
    assert.ok(!p.server.state.log.some((e) => e.text === "Take the ring"));
  });

  test("covers nothing typed since, and is said in a toast that opens Chat where Chat is closed", () => {
    const p = pats();
    p.to("m:lee");
    p.type("Take the ring");
    p.send();
    p.to("all");
    p.type("Good evening");
    p.leaves("lee");
    p.arrive();
    assert.deepEqual([p.top().text, p.waiting()], ["Good evening", ["Take the ring"]]);
    assert.deepEqual(p.toasts.map((t) => [t.text, t.action.name]), [["Your whisper to Lee was not sent. They left the room. The words are back in Chat.", "Show your whisper to Lee"]]);
    p.toasts[0]!.action.run();
    assert.deepEqual(p.opened, ["log"]);
  });

  test("for both DMs, once one has gone, says so, and goes to the one left when sent again", () => {
    const p = pats();
    p.show(true);
    p.to("dm");
    p.type("We split up");
    p.send();
    p.leaves("jake");
    p.arrive();
    const top = p.top();
    assert.equal(top.kind === "returned" && top.said, "Your whisper to the DM was not sent. One of them left the room.");
    // The room says who is left in the same answer or the next one. Here a new connection does.
    p.connect();
    assert.equal(p.send(), true, "for fewer people than it was written for");
    p.arrive();
    assert.deepEqual(p.server.state.log.at(-1)!.to, ["morgan"]);
  });

  test("for both DMs, never reaches one named meanwhile by pressing Send again", () => {
    const p = pats();
    p.show(true);
    p.to("dm");
    p.type("Lee cheats");
    p.send();
    p.leaves("jake");
    p.server.state = { ...p.server.state, members: { ...p.server.state.members, lee: person("lee", "Lee", "dm") } };
    p.arrive();
    p.connect();
    assert.equal(p.send(), false);
    p.to("m:morgan");
    p.send();
    p.arrive();
    assert.deepEqual(p.server.state.log.at(-1)!.to, ["morgan"]);
    // The next line goes to Morgan too, who is one DM of two and not the DM.
    p.type("Again");
    assert.equal(p.send(), true);
    p.arrive();
    assert.deepEqual([p.server.state.log.at(-1)!.text, p.server.state.log.at(-1)!.to], ["Again", ["morgan"]]);
  });

  test("for both DMs, picked again for the one left, never reaches one named after that", () => {
    const p = pats();
    p.show(true);
    p.to("dm");
    p.type("Lee cheats");
    p.send();
    p.leaves("jake");
    p.arrive();
    p.connect();
    p.to("dm");
    p.server.state = { ...p.server.state, members: { ...p.server.state.members, lee: person("lee", "Lee", "dm") } };
    p.connect();
    assert.equal(p.send(), false);
    p.to("dm");
    assert.equal(p.send(), true);
    p.arrive();
    assert.deepEqual([...p.server.state.log.at(-1)!.to!].sort(), ["lee", "morgan"]);
  });

  test("never comes back to another member on the same page", () => {
    const p = pats();
    p.to("m:lee");
    p.type("Take the ring");
    p.send();
    p.leaves("lee");
    p.becomes("morgan");
    p.arrive();
    assert.deepEqual([p.top().text, p.waiting(), p.toasts], ["", [], []]);
  });

  test("for any other reason says that reason, once", () => {
    const p = pats();
    p.type("Good evening");
    p.send();
    p.refuses("the room is full");
    assert.deepEqual([p.top().text, p.toasts.map((t) => t.text), p.store.store.getState().toasts], ["Good evening", ["Your message to Everyone was not sent. The room is full. The words are back in Chat."], []]);
    assert.equal(refusedText("your message to Everyone", 0, { code: "quota", text: "Not saved. The room is full." }), "Your message to Everyone was not sent. The room is full.");
    assert.equal(refusedText("your message to Everyone", 0, { code: "invalid", text: "Not saved." }), "Your message to Everyone was not sent.");
  });
});

describe("a message whose answer never came", () => {
  test("that arrived stays sent", () => {
    const p = pats();
    p.type("Good evening");
    p.send();
    p.arriveUnanswered();
    p.connect();
    assert.deepEqual([p.top().text, p.waiting(), p.toasts], ["", [], []]);
  });

  test("too old to send comes back, and says that it may have arrived", () => {
    const p = pats();
    p.show(true);
    p.type("Good evening");
    p.send();
    p.later(MAX_OP_AGE_MS + 1);
    p.connect();
    const top = p.top();
    assert.deepEqual([top.text, top.kind === "returned" && top.said], ["Good evening", "Your message to Everyone may not have been sent. Look for it in Chat before you send it again."]);
    p.arrive();
    assert.equal(p.server.state.log.length, 0);
  });

  test("that was sent earlier in the same words does not count as this one", () => {
    const p = pats();
    p.show(true);
    p.type("Yes");
    p.send();
    p.arrive();
    p.type("Yes");
    p.send();
    p.later(MAX_OP_AGE_MS + 1);
    p.connect();
    assert.equal(p.top().text, "Yes");
  });
});

test("a send the store can't take leaves the words in the field", () => {
  const p = pats();
  p.type("Good evening");
  const host = { slot: new RoomScope().get(chatComposerSlot), now: () => ({ me: "pat", members: p.server.state.members, log: [], seq: 0 }), dispatch: () => null, notify() {}, openChat() {} };
  compose(host.slot, "pat", (s) => typed(s, "message", "Good evening", p.server.state.members));
  assert.equal(sendChat(host, "pat"), false);
  assert.equal(topLayer(host.slot.getState().composer).text, "Good evening");
});
