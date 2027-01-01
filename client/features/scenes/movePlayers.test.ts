import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Scene } from "#shared/model.ts";
import { PRESS_CHANGED, pressValue } from "#shared/presses.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { MusicRun, Playlist, Sound } from "#shared/sound.ts";
import { DM, room as roomOf, scene as sceneOf } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { moveWords, SCENE_GONE } from "../../pages/chipMenus.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { OnAnswer, OpRefusal } from "../../state/types.ts";
import { moveQuestion, movePlayers, movingPlayersTo, revealingPlayersTo, type ConfirmedRoom, type MoveAnswer, type MoveRoom } from "./movePlayers.ts";

/** The one move helper behind the Scenes list's Move players and the DM menu's moves (docs/design/design-v1-qol.md 4, C2's move and 6). */

const sounds: Record<string, Sound> = { m1: { id: "m1", rev: 0, name: "Harbor", assetId: "file-m1", ms: 60_000, use: "music" } };
const playlists: Record<string, Playlist> = { night: { id: "night", rev: 0, name: "Night", sounds: ["m1"], repeat: "all", fade: 5 } };
const fogged: Scene = sceneOf("crypt", { fogEnabled: true });
const open: Scene = sceneOf("hall");
const withSound: Scene = { ...fogged, sound: { music: { playlistId: "night", repeat: "all", fade: 5 }, loops: [] } };
const room: MoveRoom = { viewingId: "start", sight: undefined, serverSound: "on", playlists, sounds, confirmed: () => null, serverNow: () => 0, pressedOn: () => ({}) };
/** The answer to a move that found the players there already. */
const IDLE: Parameters<OnAnswer> = ["taken", undefined, undefined, { idle: true }];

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
    assert.deepEqual(actions.sent.map((s) => s.op), [{ t: "room.setPlayerScene", sceneId: "hall" }]);
  });

  test("reads the scene on screen from its sight, and another scene by what to check", () => {
    assert.equal(moveQuestion(fogged, room), null, "fog on and no party vision: nothing to say");
    const lookedAt = moveQuestion({ ...fogged, vision: { on: true, light: "dark" } }, { ...room, viewingId: "crypt" });
    assert.match(lookedAt ?? "", /No party creature on this scene can see/);
    const elsewhere = moveQuestion({ ...fogged, vision: { on: true, light: "dark" } }, room);
    assert.match(elsewhere ?? "", /only what their characters on this scene see/);
  });

  test("sends the move alone with what it was pressed on, and the scene's own sound once the room says it changed something", async () => {
    const actions = fakeActions();
    const step = movePlayers(actions, withSound, { ...room, pressedOn: (sceneId) => ({ expect: `${sceneId} as drawn` }) });
    assert.equal(step.t, "sent");
    assert.deepEqual(actions.sent.map((s) => s.op), [{ t: "room.setPlayerScene", sceneId: "crypt", expect: "crypt as drawn" }]);
    if (step.t !== "sent") return;
    assert.equal(await settled(step.answer), "waiting");
    actions.sent[0]!.onAnswer!("taken");
    assert.deepEqual(await step.answer, { t: "taken" });
    assert.deepEqual(actions.sent.slice(1).map((s) => s.op), [{ t: "sound.scene", sceneId: "crypt", run: "id1", order: ["m1"], onMove: true }]);
    assert.ok(actions.sent.every((s) => s.group === undefined && s.quiet === undefined));
  });

  test("sends no sound for a move that is refused, finds the players there, or whose answer is lost with them elsewhere or unread", async () => {
    for (const [what, end, on, expected] of [
      ["refused", ["refused", refusal], null, { t: "refused", refusal }],
      ["there already", IDLE, null, { t: "taken" }],
      ["lost, elsewhere", ["unknown", undefined, "snapshot"], held("start", { crypt: "Crypt" }), { t: "notMoved", sceneGone: false, playersOn: null }],
      ["too old to send", ["unknown", undefined, "expired"], held("crypt", { crypt: "Crypt" }), { t: "unknown" }],
    ] as const) {
      const actions = fakeActions();
      const step = movePlayers(actions, withSound, { ...room, confirmed: () => on });
      if (step.t !== "sent") return assert.fail("sent");
      actions.sent[0]!.onAnswer!(...(end as Parameters<OnAnswer>));
      assert.deepEqual(await step.answer, expected, what);
      assert.deepEqual(actions.sent.map((s) => s.op.t), ["room.setPlayerScene"], what);
    }
  });

  test("whose answer is lost with the players there plays the scene's sound, as the move that brought them", async () => {
    const actions = fakeActions();
    movePlayers(actions, withSound, { ...room, confirmed: () => held("crypt", { crypt: "Crypt" }) });
    actions.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
    assert.deepEqual(actions.sent.map((s) => s.op.t), ["room.setPlayerScene", "sound.scene"]);
  });

  test("whose answer is lost leaves the sound as somebody changed it since, and a track that went on or ended by itself is no change", async () => {
    // Harbor runs for 60 s from 0, and the answer comes at 50 s.
    const run = (over: Partial<MusicRun> = {}): MusicRun => ({ run: "r1", order: ["m1", "m2"], index: 0, repeat: "all", fade: 0, now: { soundId: "m1", at: 0 }, ...over });
    const last: Partial<MusicRun> = { order: ["m1"], repeat: "off" };
    const wind = { soundId: "wind", at: 0, volume: 50 };
    for (const [what, before, after, sounds] of [
      ["nothing plays", null, null, 1],
      ["nothing plays any more or yet", null, { music: null, loops: {} }, 1],
      ["the same", { music: run(), loops: { l1: wind } }, { music: run(), loops: { l1: wind } }, 1],
      ["its next track is known", { music: run(), loops: {} }, { music: run({ next: { soundId: "m2", at: 60_000 } }), loops: {} }, 1],
      ["it went on", { music: run(), loops: {} }, { music: run({ index: 1, now: { soundId: "m2", at: 40_000 } }), loops: {} }, 1],
      ["it plays on, though it is over by this page's clock", { music: run({ ...last, now: { soundId: "m1", at: -10_001 } }), loops: {} }, { music: run({ ...last, now: { soundId: "m1", at: -10_001 } }), loops: {} }, 1],
      ["it ended", { music: run({ ...last, now: { soundId: "m1", at: -20_000 } }), loops: {} }, { music: null, loops: {} }, 1],
      ["other music", { music: run(), loops: {} }, { music: run({ run: "r2" }), loops: {} }, 0],
      ["the first music", null, { music: run(), loops: {} }, 0],
      ["music stopped", { music: run(), loops: {} }, { music: null, loops: {} }, 0],
      ["music stopped before its end", { music: run(last), loops: {} }, { music: null, loops: {} }, 0],
      ["paused music stopped, past where it would have ended", { music: run({ ...last, now: { soundId: "m1", at: -20_000 }, paused: 5 }), loops: {} }, { music: null, loops: {} }, 0],
      ["music paused", { music: run(), loops: {} }, { music: run({ paused: 5 }), loops: {} }, 0],
      ["the queue changed", { music: run(), loops: {} }, { music: run({ order: ["m1"] }), loops: {} }, 0],
      ["a background sound begun", { music: null, loops: {} }, { music: null, loops: { l2: wind } }, 0],
      ["a background sound stopped", { music: null, loops: { l1: wind } }, { music: null, loops: {} }, 0],
      ["a background sound turned down", { music: null, loops: { l1: wind } }, { music: null, loops: { l1: { ...wind, volume: 10 } } }, 0],
    ] as const) {
      const actions = fakeActions();
      let playing: ConfirmedRoom["playing"] = before;
      const step = movePlayers(actions, withSound, { ...room, serverNow: () => 50_000, confirmed: () => ({ ...held("crypt", { crypt: "Crypt" }), playing }) });
      if (step.t !== "sent") return assert.fail("sent");
      playing = after;
      actions.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
      assert.deepEqual(await step.answer, { t: "taken" }, what);
      assert.equal(actions.sent.length - 1, sounds, what);
    }
  });

  test("that lands after another DM's pick plays the scene's sound, as the later of the two", () => {
    const actions = fakeActions();
    let playing: ConfirmedRoom["playing"] = null;
    movePlayers(actions, withSound, { ...room, confirmed: () => ({ ...held("crypt", { crypt: "Crypt" }), playing }) });
    playing = { music: { run: "r2", repeat: "all", fade: 5, now: { soundId: "m1", at: 0 } }, loops: {} };
    actions.sent[0]!.onAnswer!("taken");
    assert.deepEqual(actions.sent.map((s) => s.op.t), ["room.setPlayerScene", "sound.scene"]);
  });

  test("a move the store would not queue is refused at once, with no sound", async () => {
    const actions = fakeActions([1]);
    const step = movePlayers(actions, withSound, room);
    assert.equal(step.t, "sent");
    if (step.t !== "sent") return;
    assert.deepEqual(await step.answer, { t: "refused", refusal: undefined });
    assert.deepEqual(actions.sent, []);
  });
});

describe("a reveal (Show players <scene>)", () => {
  test("is one op that moves the players and lifts the blackout, and the sound after it", () => {
    const actions = fakeActions();
    movePlayers(actions, withSound, { ...room, pressedOn: () => ({ expect: "drawn" }) }, { reveal: true });
    assert.deepEqual(actions.sent.map((s) => s.op), [{ t: "room.setPlayerScene", sceneId: "crypt", lift: true, expect: "drawn" }]);
    actions.sent[0]!.onAnswer!("taken");
    assert.deepEqual(actions.sent.slice(1).map((s) => s.op.t), ["sound.scene"]);
  });

  test("asks first as a move does, and is quiet when the caller says the refusal in place", () => {
    const actions = fakeActions();
    assert.equal(movePlayers(actions, open, room, { reveal: true }).t, "ask");
    assert.equal(actions.sent.length, 0);
    movePlayers(actions, open, room, { reveal: true, confirmed: true, quiet: true });
    assert.deepEqual(actions.sent.map((s) => [s.op.t, s.quiet]), [["room.setPlayerScene", true]]);
  });

  test("with its answer lost is done only where the players are there and see it", async () => {
    for (const [blackout, expected, sounds] of [[false, { t: "taken" }, 1], [true, { t: "notShown" }, 0]] as const) {
      for (const reveal of [true, false]) {
        const actions = fakeActions();
        const snapshot: ConfirmedRoom = { meta: { playerSceneId: "crypt", view: { blackout } }, scenes: { crypt: { name: "Crypt" } } };
        const step = movePlayers(actions, withSound, { ...room, confirmed: () => snapshot }, { reveal });
        if (step.t !== "sent") return assert.fail("sent");
        actions.sent[0]!.onAnswer!("unknown", undefined, "snapshot");
        assert.deepEqual(await step.answer, reveal ? expected : { t: "taken" }, "a plain move leaves the blackout to whoever set it");
        assert.equal(actions.sent.length - 1, reveal ? sounds : 1);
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
    const dmRoom: MoveRoom = { viewingId: "doomed", sight: undefined, serverSound: "off", playlists: {}, sounds: {}, confirmed: () => store.store.getState().confirmed, serverNow: () => 0, pressedOn: (sceneId) => ({ expect: pressValue(store.store.getState().view!, { t: "room.setPlayerScene", sceneId })! }) };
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

describe("the move waiting on the server", () => {
  test("is the first move of the players among the pending ops, and a reveal the first that lifts the blackout", () => {
    const show = { op: { t: "room.setPlayerScene", sceneId: "hall", lift: true } } as const;
    assert.deepEqual([revealingPlayersTo([]), revealingPlayersTo([{ op: { t: "room.setPlayerScene", sceneId: "crypt" } }, show]), movingPlayersTo([show])], [null, "hall", "hall"]);
    assert.equal(movingPlayersTo([]), null);
    assert.equal(movingPlayersTo([{ op: { t: "view.follow", follow: true } }]), null);
    assert.equal(movingPlayersTo([{ op: { t: "view.follow", follow: true } }, { op: { t: "room.setPlayerScene", sceneId: "crypt" } }]), "crypt");
  });
});
