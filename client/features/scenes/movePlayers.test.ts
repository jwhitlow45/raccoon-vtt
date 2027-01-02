import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Scene } from "#shared/model.ts";
import { PRESS_CHANGED, pressValue } from "#shared/presses.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, room as roomOf, scene as sceneOf } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { moveWords, SCENE_GONE } from "../../pages/chipMenus.ts";
import { Server, Window } from "../edits/testing.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { OnAnswer, OpRefusal } from "../../state/types.ts";
import { moveQuestion, movePlayers, movingPlayersTo, revealingPlayersTo, type ConfirmedRoom, type MoveAnswer, type MoveRoom } from "./movePlayers.ts";

/** The one move helper behind the Scenes list's Move players and the DM menu's moves (docs/design/design-v1-qol.md 4, C2's move and 6). */

const fogged: Scene = sceneOf("crypt", { fogEnabled: true });
const open: Scene = sceneOf("hall");
const room: MoveRoom = { viewingId: "start", sight: undefined, serverSound: "on", confirmed: () => null, pressedOn: () => ({}) };
/** The answer to a move that found the players there already. */
const IDLE: Parameters<OnAnswer> = ["taken", undefined, undefined, { idle: true }];

/** What was sent, each move's seed apart: it is another one each time. */
function unseeded(sent: readonly Sent[]): ClientOp[] {
  return sent.map(({ op }) => {
    if (op.t !== "room.setPlayerScene" || !op.sound) return op;
    assert.match(op.sound.seed, /^[A-Za-z0-9_-]{16}$/);
    assert.notEqual(op.sound.seed, op.sound.run);
    return { ...op, sound: { ...op.sound, seed: "seed" } };
  });
}
const SOUND = { sound: { run: "id1", seed: "seed" } };

const LATE = PRESS_CHANGED["room.setPlayerScene"];

type Sent = { op: ClientOp; group?: string; quiet?: boolean; onAnswer?: OnAnswer };

/** Room actions that keep what was sent, numbered from 1, with a hook to answer each, and `refuseAt` the numbers the store would not queue. */
function fakeActions(refuseAt: readonly number[] = []) {
  const sent: Sent[] = [];
  let ids = 0;
  let n = 0;
  return {
    sent,
    newId: () => `id${++ids}`,
    dispatch(op: ClientOp, opts?: { group?: string; quiet?: boolean; onAnswer?: OnAnswer }): number | null {
      n++;
      if (refuseAt.includes(n)) return null;
      sent.push({ op, ...opts });
      return n;
    },
  };
}

const refusal: OpRefusal = { code: "invalid", message: LATE, text: LATE };

async function settled(answer: Promise<MoveAnswer>): Promise<MoveAnswer | "waiting"> {
  return Promise.race([answer, new Promise<"waiting">((r) => setTimeout(() => r("waiting"), 5))]);
}

describe("a move of the players", () => {
  test("asks first where the scene warns, sending nothing, and goes once confirmed", () => {
    const actions = fakeActions();
    const question = moveQuestion(open, room);
    assert.ok(question?.startsWith("Fog is off here"));
    assert.deepEqual(movePlayers(actions, open, room), { t: "ask", warning: question });
    assert.equal(actions.sent.length, 0);
    assert.equal(movePlayers(actions, open, room, { confirmed: true }).t, "sent");
    assert.deepEqual(unseeded(actions.sent), [{ t: "room.setPlayerScene", sceneId: "hall", ...SOUND }]);
  });

  test("reads the scene on screen from its sight, and another scene by what to check", () => {
    assert.equal(moveQuestion(fogged, room), null, "fog on and no party vision: nothing to say");
    const lookedAt = moveQuestion({ ...fogged, vision: { on: true, light: "dark" } }, { ...room, viewingId: "crypt" });
    assert.match(lookedAt ?? "", /No party creature on this scene can see/);
    const elsewhere = moveQuestion({ ...fogged, vision: { on: true, light: "dark" } }, room);
    assert.match(elsewhere ?? "", /only what their characters on this scene see/);
  });

  test("sends one op with what it was pressed on and a run and a seed for the scene's sound, and nothing once it is answered", async () => {
    for (const end of [["taken"], IDLE, ["refused", refusal], ["unknown", undefined, "snapshot"]] as Parameters<OnAnswer>[]) {
      const actions = fakeActions();
      const step = movePlayers(actions, fogged, { ...room, confirmed: () => held("crypt", { crypt: "Crypt" }), pressedOn: (sceneId) => ({ expect: `${sceneId} as drawn` }) });
      if (step.t !== "sent") return assert.fail("sent");
      assert.equal(await settled(step.answer), "waiting");
      actions.sent[0]!.onAnswer!(...end);
      assert.deepEqual(await step.answer, end[0] === "refused" ? { t: "refused", refusal } : { t: "taken" });
      assert.deepEqual(unseeded(actions.sent), [{ t: "room.setPlayerScene", sceneId: "crypt", expect: "crypt as drawn", ...SOUND }]);
      assert.ok(actions.sent.every((s) => s.group === undefined && s.quiet === undefined));
    }
  });

  test("goes without a sound only once the server said that its sound switch is off", () => {
    for (const [serverSound, goes] of [["on", true], ["unknown", true], ["failed", true], ["off", false]] as const) {
      const actions = fakeActions();
      movePlayers(actions, fogged, { ...room, serverSound });
      assert.deepEqual(unseeded(actions.sent), [{ t: "room.setPlayerScene", sceneId: "crypt", ...(goes ? SOUND : {}) }], serverSound);
    }
  });

  test("a move the store would not queue is refused at once", async () => {
    const actions = fakeActions([1]);
    const step = movePlayers(actions, fogged, room);
    assert.equal(step.t, "sent");
    if (step.t !== "sent") return;
    assert.deepEqual(await step.answer, { t: "refused", refusal: undefined });
    assert.deepEqual(actions.sent, []);
  });
});

describe("a reveal (Show players <scene>)", () => {
  test("is one op that moves the players, lifts the blackout and brings the scene's sound", () => {
    const actions = fakeActions();
    movePlayers(actions, fogged, { ...room, pressedOn: () => ({ expect: "drawn" }) }, { reveal: true });
    assert.deepEqual(unseeded(actions.sent), [{ t: "room.setPlayerScene", sceneId: "crypt", lift: true, expect: "drawn", ...SOUND }]);
  });

  test("asks first as a move does, and is quiet when the caller says the refusal in place", () => {
    const actions = fakeActions();
    assert.equal(movePlayers(actions, open, room, { reveal: true }).t, "ask");
    assert.equal(actions.sent.length, 0);
    movePlayers(actions, open, room, { reveal: true, confirmed: true, quiet: true });
    assert.deepEqual(actions.sent.map((s) => [s.op.t, s.quiet]), [["room.setPlayerScene", true]]);
  });

  test("with its answer lost is done only where the players are there and see it", async () => {
    for (const [blackout, expected] of [[false, { t: "taken" }], [true, { t: "notShown" }]] as const) {
      for (const reveal of [true, false]) {
        const actions = fakeActions();
        const snapshot: ConfirmedRoom = { meta: { playerSceneId: "crypt", view: { blackout } }, scenes: { crypt: { name: "Crypt" } } };
        const step = movePlayers(actions, fogged, { ...room, confirmed: () => snapshot }, { reveal });
        if (step.t !== "sent") return assert.fail("sent");
        actions.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
        assert.deepEqual(await step.answer, reveal ? expected : { t: "taken" }, "a plain move leaves the blackout to whoever set it");
      }
    }
  });
});

/** A snapshot's room with the players on `on`, holding the scenes named. */
function held(on: string | null, scenes: Record<string, string>): ConfirmedRoom {
  return { meta: { playerSceneId: on }, scenes: Object.fromEntries(Object.entries(scenes).map(([id, name]) => [id, { name }])) };
}

describe("a lost move between floors (docs/design/design-v1-floors.md 18.6)", () => {
  test("names the players' place in full, or says another floor within the move's scene", async () => {
    const floors = (on: string): ConfirmedRoom => ({
      meta: { playerSceneId: on },
      scenes: {
        g: { name: "Tower", floor: { of: "g", level: 0, name: "Ground floor" } },
        u: { name: "Tower", floor: { of: "g", level: 1, name: "Upper floor" } },
        crypt: { name: "Crypt" },
      },
    });
    for (const [snapshot, expected] of [
      [floors("u"), "another floor"],
      [floors("crypt"), "Crypt"],
    ] as const) {
      const actions = fakeActions();
      const step = movePlayers(actions, { ...fogged, id: "g" }, { ...room, confirmed: () => snapshot });
      if (step.t !== "sent") return assert.fail("sent");
      actions.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
      assert.deepEqual(await step.answer, { t: "notMoved", sceneGone: false, playersOn: expected });
    }
  });
});

describe("a move whose answer a snapshot lost (a reconnect, or the resync a co-DM's delete of the DM's scene sends)", () => {
  test("reads where the snapshot has the players: not moved, the scene deleted or not and where they are, or taken where they are on it", async () => {
    for (const [snapshot, expected] of [
      [held("start", { start: "Battle mat" }), { t: "notMoved", sceneGone: true, playersOn: "Battle mat" }],
      [held("start", { start: "Battle mat", crypt: "Crypt" }), { t: "notMoved", sceneGone: false, playersOn: "Battle mat" }],
      [held(null, { crypt: "Crypt" }), { t: "notMoved", sceneGone: false, playersOn: null }],
      [held("crypt", { crypt: "Crypt" }), { t: "taken" }],
    ] as const) {
      const actions = fakeActions();
      const step = movePlayers(actions, fogged, { ...room, confirmed: () => snapshot });
      if (step.t !== "sent") return assert.fail("sent");
      actions.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
      assert.deepEqual(await step.answer, expected);
    }
  });

  test("reads the snapshot only once the answer is lost, and a move too old to send, or one with no snapshot to read, stays unknown", async () => {
    let reads = 0;
    const gone = () => (reads++, held("start", { start: "Battle mat" }));
    const actions = fakeActions();
    const step = movePlayers(actions, fogged, { ...room, confirmed: gone });
    if (step.t !== "sent") return assert.fail("sent");
    const atPress = reads;
    // Dropped while the store prepared its hello, before any new snapshot: the view may still lack a move that did commit.
    actions.sent[0]!.onAnswer!("unknown", undefined, "expired");
    assert.deepEqual(await step.answer, { t: "unknown" });
    assert.equal(reads, atPress);

    const none = fakeActions();
    const unread = movePlayers(none, fogged, { ...room, confirmed: () => null });
    if (unread.t !== "sent") return assert.fail("sent");
    none.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
    assert.deepEqual(await unread.answer, { t: "unknown" });
  });
});

describe("who hears that the players came", () => {
  const refused: Parameters<OnAnswer> = ["refused", refusal];
  const lost: Parameters<OnAnswer> = ["unknown", undefined, "snapshot"];
  for (const [what, end, there, on] of [
    ["taken", ["taken"], true, null],
    ["taken that found them there", IDLE, true, null],
    ["refused", refused, false, null],
    ["lost, with the players there", lost, true, held("crypt", { crypt: "Crypt" })],
    ["lost, with the players there in the dark", lost, true, { ...held("crypt", { crypt: "Crypt" }), meta: { playerSceneId: "crypt", view: { blackout: true } } }],
    ["lost, with them elsewhere", lost, false, held("start", { start: "Battle mat", crypt: "Crypt" })],
    ["too old to send", ["unknown", undefined, "expired"], false, held("crypt", { crypt: "Crypt" })],
    ["never sent", null, false, null],
  ] as const) {
    test(`is told of the press before the move goes out, and once of a move ${what}`, () => {
      for (const reveal of [false, true]) {
        const actions = fakeActions(end === null ? [1] : []);
        const heard: string[] = [];
        const pressed = (sceneId: string) => {
          heard.push(`${sceneId} pressed, ${actions.sent.length} sent`);
          return (is: boolean) => void heard.push(is ? "there" : "not there");
        };
        movePlayers(actions, fogged, { ...room, confirmed: () => on, pressed }, { reveal });
        if (end !== null) actions.sent[0]!.onAnswer!(...(end as Parameters<OnAnswer>));
        assert.deepEqual(heard, ["crypt pressed, 0 sent", there ? "there" : "not there"]);
      }
    });
  }

  test("is told nothing of a move that only asked", () => {
    const pressed = () => assert.fail("no move went out");
    assert.equal(movePlayers(fakeActions(), open, { ...room, pressed }).t, "ask");
  });

  test("hears a refusal that comes late through the store, once the players are back where they were", () => {
    const state = roomOf({ scenes: { s1: sceneOf("s1", { name: "Battle mat", fogEnabled: true }), crypt: fogged } });
    const server = new LocalServer(state, DM, "crypt");
    const outbox = new FakeOutbox();
    const store = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
    store.setOutbox(outbox);
    store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom, sceneId: "crypt" }));
    const heard: [boolean, string | null | undefined][] = [];
    const live: MoveRoom = { ...room, viewingId: "crypt", serverSound: "off", confirmed: () => store.store.getState().confirmed, pressed: () => (there) => void heard.push([there, store.store.getState().view?.meta.playerSceneId]) };
    server.external({ t: "scene.delete", sceneId: "crypt" }, DM);
    movePlayers({ dispatch: store.dispatch, newId: () => "g1" }, fogged, live, { quiet: true });
    assert.equal(store.store.getState().view?.meta.playerSceneId, "crypt", "predicted at the press");
    assert.deepEqual(heard, [], "nothing heard while the answer is out");
    const sent = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
    for (const msg of server.batch(sent)) if (msg.t === "ev") store.applyEv(msg);
    assert.deepEqual(heard, [[false, "s1"]]);
  });
});

/**
 * se-6 in the store, frame by frame (CI's search.e2e.ts se-6): the DM looks
 * at Doomed hall and presses Show players or Move players here as a co-DM
 * deletes it. The server refuses the move, but its delete resynced the
 * DM's socket first, and a socket without a snapshot is sent no refusal.
 * Whether the DM's hello reaches the server before the refusal commits
 * (the refusal comes after the snapshot) or after it (the snapshot settles
 * the move with no answer) is the network's timing, so every order runs.
 */
describe("a move the server refuses while it resyncs the DM's socket", () => {
  const doomed = sceneOf("doomed", { name: "Doomed hall", fogEnabled: true });

  function play(order: { deleted: boolean; reveal: boolean; helloFirst: boolean; deleteSeen: boolean }) {
    const state = roomOf({ scenes: { s1: sceneOf("s1", { name: "Battle mat", fogEnabled: true }), doomed } });
    state.meta.view.blackout = true;
    const server = new LocalServer(state, DM, "doomed");
    const outbox = new FakeOutbox();
    const store = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
    store.setOutbox(outbox);
    store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom, sceneId: "doomed" }));
    const take = () => {
      const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
      outbox.sent = [];
      return ops;
    };
    const dmRoom: MoveRoom = { viewingId: "doomed", sight: undefined, serverSound: "off", confirmed: () => store.store.getState().confirmed, pressedOn: (sceneId) => ({ expect: pressValue(store.store.getState().view!, { t: "room.setPlayerScene", sceneId })! }) };
    const actions = { dispatch: store.dispatch, newId: () => "g1" };
    // The co-DM's delete: its frames to the DM's page wait behind the press.
    const deleteEv = order.deleted ? server.external({ t: "scene.delete", sceneId: "doomed" }, DM) : null;
    const step = movePlayers(actions, doomed, dmRoom, { reveal: order.reveal, quiet: true, confirmed: true });
    if (step.t !== "sent") throw new Error("not sent");
    let answer: MoveAnswer | null = null;
    void step.answer.then((a) => (answer = a));
    const sent = take();
    const hello = () => {
      if (order.deleteSeen && deleteEv) store.applyEv(deleteEv);
      store.suspend();
      // As the room actor does, a DM whose scene was deleted lands on the players' scene.
      if (!server.state.scenes[server.dmSceneId ?? ""]) server.dmSceneId = server.state.meta.playerSceneId;
      store.applySnapshot(server.hello({ resumeFrom: store.prepareHello().resumeFrom, sceneId: "doomed" }));
    };
    if (order.helloFirst) {
      hello();
      // The server takes the press as first sent, and the resend after the snapshot as the duplicate it is.
      for (const msg of server.batch(sent)) if (msg.t === "ev") store.applyEv(msg);
      for (const msg of server.batch(take())) if (msg.t === "ev") store.applyEv(msg);
    } else {
      // Committed before the hello: its answers go to a socket with no snapshot, which is sent none.
      server.batch(sent);
      hello();
      take();
    }
    return { answer: () => answer, store };
  }

  test("the DM hears the players were not moved, or that they were, in every order", async () => {
    for (const deleted of [true, false])
      for (const reveal of [true, false])
        for (const helloFirst of [true, false])
          for (const deleteSeen of [true, false]) {
            const order = { deleted, reveal, helloFirst, deleteSeen };
            const t = play(order);
            await new Promise((r) => setTimeout(r, 0));
            const answer = t.answer();
            assert.ok(answer, `settled: ${JSON.stringify(order)}`);
            const meta = t.store.store.getState().confirmed?.meta;
            if (deleted) {
              assert.deepEqual(moveWords(answer), { t: "refused", words: `Players not moved. ${SCENE_GONE}` }, `said not moved: ${JSON.stringify(order)}`);
              assert.equal(meta?.playerSceneId, "s1", "nobody moved");
              assert.equal(meta?.view.blackout, true, "the blackout stays on");
            } else {
              assert.deepEqual(moveWords(answer), { t: "taken" }, `taken: ${JSON.stringify(order)}`);
              assert.equal(meta?.playerSceneId, "doomed");
            }
          }
  });
});

describe("the scene's sound beside another DM's music", () => {
  const play = (sound: string): ClientOp => ({ t: "music.play", soundId: sound, order: [sound], run: `run-${sound}`, repeat: "one", fade: 0 });
  const stop: ClientOp = { t: "music.stop" };

  /** A, whose page has the Tavern with a shuffled playlist of its own and the players elsewhere. */
  function table() {
    const server = new Server();
    const tavern = sceneOf("tavern", { name: "Tavern", fogEnabled: true, sound: { music: { playlistId: "night", repeat: "all", fade: 5, shuffle: true }, loops: [] } });
    server.state = { ...server.state, scenes: { s1: sceneOf("s1"), tavern }, meta: { ...server.state.meta, playerSceneId: "s1" } };
    const w = new Window(server);
    const plays = () => server.state.playing?.music;
    const go = () => {
      const pressedOn = (sceneId: string) => ({ expect: pressValue(w.room.getState().view!, { t: "room.setPlayerScene", sceneId })! });
      const step = movePlayers(w.actions, tavern, { ...room, confirmed: () => w.room.getState().confirmed, pressedOn });
      if (step.t !== "sent") throw new Error("not sent");
      return step.answer;
    };
    return { server, w, plays, go };
  }

  test("a track picked once the players are there stays, however late the first DM hears that they moved", () => {
    const { server, w, plays, go } = table();
    void go();
    w.lands();
    assert.equal(plays()?.playlistId, "night", "the scene's sound plays as the move lands");
    server.change(play("tavern"));
    w.hear();
    assert.deepEqual([w.waiting, w.sent.length, plays()?.run], [[], 1, "run-tavern"]);
  });

  test("music that stopped since a move whose answer was lost stays stopped", async () => {
    const { server, w, plays, go } = table();
    const answer = go();
    w.lands();
    w.drop();
    server.change(stop);
    w.connect();
    assert.deepEqual(await answer, { t: "taken" });
    w.answerAll();
    assert.deepEqual([plays() ?? null, server.state.meta.playerSceneId], [null, "tavern"]);
  });

  test("a move pressed with no connection brings its sound with it, and none where another DM brought the players there since", async () => {
    for (const moved of [false, true]) {
      const { server, w, plays, go } = table();
      w.away(60 * 60_000);
      const answer = go();
      if (moved) server.change({ t: "room.setPlayerScene", sceneId: "tavern" });
      server.change(play("storm"));
      w.connect();
      w.answerAll();
      assert.equal((await answer).t, "taken", "they are there, whoever moved them");
      assert.deepEqual([plays()?.playlistId, plays()?.run === "run-storm"], moved ? [undefined, true] : ["night", false]);
    }
  });
});

describe("the move waiting on the server", () => {
  test("is the first move of the players among the pending ops, and a reveal the first that lifts the blackout", () => {
    const show = { op: { t: "room.setPlayerScene", sceneId: "hall", lift: true } } as const;
    assert.deepEqual([revealingPlayersTo([]), revealingPlayersTo([{ op: { t: "room.setPlayerScene", sceneId: "crypt" } }, show]), movingPlayersTo([show])], [null, "hall", "hall"]);
    assert.equal(movingPlayersTo([]), null);
    assert.equal(movingPlayersTo([{ op: { t: "view.follow", follow: true } }]), null);
    assert.equal(movingPlayersTo([{ op: { t: "view.follow", follow: true } }, { op: { t: "room.setPlayerScene", sceneId: "crypt" } }]), "crypt");
  });
});
