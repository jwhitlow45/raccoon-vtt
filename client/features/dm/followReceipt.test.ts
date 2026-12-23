import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { Op, ServerMessage } from "#shared/protocol.ts";
import { DM } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../../state/testing.ts";
import { CAVE, TOWER, tower, UPPER } from "../floors/testing.ts";
import { followAtOf, followReceipt, sendFollow, type FollowAt } from "./followReceipt.ts";

/*
 * What Follow me says back: each row's words and which row wins, and the
 * send against the real store and a server of its own, where the words
 * wait for the answer and read only what the server confirmed.
 */

const CO_DM: Viewer = { memberId: "dm2", role: "dm" };

const FOLLOWS = "Players' maps now follow yours.";
const STOPPED = "Players' maps no longer follow yours.";
const BLACK = "Follow me is on. Players see black until you end the blackout.";
const NOWHERE = "Follow me is on. Move players to a scene before their maps can follow.";

/** The tower, its players on Ground floor, with a view and the players' scene of the test's own. */
function roomOf(over: { follow?: boolean; blackout?: boolean; playerSceneId?: string | null } = {}): RoomState {
  const state = tower();
  const { follow = false, blackout = false, playerSceneId = TOWER } = over;
  return { ...state, meta: { ...state.meta, playerSceneId, view: { follow, blackout } } };
}

function tableOf(state: RoomState = roomOf()) {
  const outbox = new FakeOutbox();
  const server = new LocalServer(state, DM, TOWER);
  const room = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  room.setOutbox(outbox);
  const connect = () => {
    room.suspend();
    const hello = room.prepareHello();
    room.setConnection("open");
    room.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom }));
    applyTestHistory(room, hello.resumeFrom - 1);
  };
  connect();
  outbox.sent = [];
  /** The ops sent since the last call. */
  const sent = () => {
    const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
    outbox.sent = [];
    return ops;
  };
  const receive = (msg: ServerMessage) => {
    if (msg.t === "ev") room.applyEv(msg);
  };
  const said: string[] = [];
  const press = (follow: boolean) => sendFollow(room, (text, tone) => void said.push(`${tone}: ${text}`), follow, () => followAtOf(room.store.getState()));
  return { server, room, connect, sent, receive, said, press, deliver: () => server.batch(sent()).forEach(receive), state: () => room.store.getState() };
}

describe("the words (followReceipt)", () => {
  const plain: FollowAt = { follow: true, blackout: false, playersScene: "Crypt", away: false, unreached: null };

  test("off is one line whatever else is so", () => {
    for (const at of [plain, { ...plain, blackout: true, playersScene: null, away: true, unreached: "Cellar" }]) assert.equal(followReceipt(false, at), STOPPED);
  });

  test("on, the first reason that players' maps stay wins: a blackout, no scene, another scene, a floor not reached", () => {
    const all: FollowAt = { follow: true, blackout: true, playersScene: null, away: true, unreached: "Cellar" };
    assert.equal(followReceipt(true, all), BLACK);
    assert.equal(followReceipt(true, { ...all, blackout: false }), NOWHERE);
    assert.equal(followReceipt(true, { ...all, blackout: false, playersScene: "Crypt" }), "Follow me is on. Players' maps follow yours once you look at Crypt.");
    assert.equal(followReceipt(true, { ...plain, unreached: "Cellar" }), "Follow me is on. Players haven't reached Cellar, so their maps stay.");
    assert.equal(followReceipt(true, plain), FOLLOWS);
  });
});

describe("the room as the words read it (followAtOf)", () => {
  const read = (state: RoomState, sceneId: string | null) => followAtOf({ confirmed: state as never, sceneId });

  test("the players' own floor, another floor of their scene, another scene, and no scene on either side", () => {
    const on = roomOf({ follow: true });
    const ground = { follow: true, blackout: false, playersScene: "Tower · Ground floor", away: false, unreached: null };
    assert.deepEqual(read(on, TOWER), ground);
    assert.deepEqual(read(on, UPPER), { ...ground, unreached: "Upper floor" });
    assert.deepEqual(read({ ...on, openFloors: { [UPPER]: { sceneId: UPPER, rev: 0 } } }, UPPER), ground, "a floor they have reached");
    assert.deepEqual(read(on, CAVE), { ...ground, away: true });
    assert.deepEqual(read(on, null), { ...ground, away: true });
    assert.deepEqual(read(roomOf({ playerSceneId: null, blackout: true }), TOWER), { follow: false, blackout: true, playersScene: null, away: true, unreached: null });
  });

  test("without a confirmed room there is nothing to read", () => {
    assert.equal(followAtOf({ sceneId: TOWER }), null);
    assert.equal(followAtOf({ confirmed: null, sceneId: TOWER }), null);
  });
});

describe("the send, against the store (sendFollow)", () => {
  test("nothing is said at the press, and the answer says it once", () => {
    const t = tableOf();
    t.press(true);
    assert.equal(t.state().view?.meta.view.follow, true, "the control shows it at once");
    assert.deepEqual(t.said, []);
    t.deliver();
    assert.deepEqual(t.said, [`info: ${FOLLOWS}`]);
    t.press(false);
    t.deliver();
    assert.deepEqual(t.said.slice(1), [`info: ${STOPPED}`]);
  });

  test("players on no scene, with a blackout and without one", () => {
    for (const [blackout, words] of [[true, BLACK], [false, NOWHERE]] as const) {
      const t = tableOf(roomOf({ playerSceneId: null, blackout }));
      t.press(true);
      t.deliver();
      assert.deepEqual(t.said, [`info: ${words}`]);
    }
  });

  test("the scene in view when the answer comes is the one read", () => {
    const t = tableOf();
    t.press(true);
    t.room.showFloor(UPPER);
    t.deliver();
    assert.deepEqual(t.said, ["info: Follow me is on. Players haven't reached Upper floor, so their maps stay."]);
  });

  test("a blackout still waiting for its answer, then refused, is never named", () => {
    const t = tableOf();
    t.press(true);
    t.room.dispatch({ t: "view.blackout", blackout: true }, { quiet: true });
    const [follow, blackout] = t.sent();
    assert.equal(t.state().view?.meta.view.blackout, true, "the view shows the blackout already");
    t.server.batch([follow!]).forEach(t.receive);
    assert.deepEqual(t.said, [`info: ${FOLLOWS}`]);
    t.receive({ t: "ev", seq: t.server.seq, changes: [], rejects: [{ n: blackout!.n, code: "forbidden", message: "no" }] });
    assert.equal(t.state().view?.meta.view.blackout, false);
    assert.deepEqual(t.said, [`info: ${FOLLOWS}`]);
  });

  test("a blackout another DM set while the answer was out is named", () => {
    const t = tableOf();
    t.press(true);
    t.receive(t.server.external({ t: "view.blackout", blackout: true } as Op, CO_DM)!);
    t.deliver();
    assert.deepEqual(t.said, [`info: ${BLACK}`]);
  });

  test("on then off at once says only that they no longer follow, answered together or one by one", () => {
    for (const together of [true, false]) {
      const t = tableOf();
      t.press(true);
      t.press(false);
      if (together) t.deliver();
      else for (const op of t.sent()) t.server.batch([op]).forEach(t.receive);
      assert.deepEqual(t.said, [`info: ${STOPPED}`]);
    }
  });

  test("turned back by another DM in the frame that brings the answer, it says nothing", () => {
    const t = tableOf();
    t.press(true);
    const ops = t.sent();
    const [mine] = t.server.batch(ops);
    const theirs = t.server.external({ t: "view.follow", follow: false } as Op, CO_DM)!;
    assert.ok(mine?.t === "ev");
    t.receive({ ...theirs, acks: mine.acks! });
    assert.equal(t.state().view?.meta.view.follow, false);
    assert.deepEqual(t.said, []);
  });

  test("a refusal, and an answer lost with the connection, say nothing here", () => {
    const refused = tableOf();
    refused.press(true);
    const [op] = refused.sent();
    refused.receive({ t: "ev", seq: refused.server.seq, changes: [], rejects: [{ n: op!.n, code: "forbidden", message: "no" }] });
    assert.deepEqual(refused.said, []);

    const lost = tableOf();
    lost.press(true);
    lost.server.batch(lost.sent());
    lost.connect();
    assert.equal(lost.state().view?.meta.view.follow, true, "the snapshot holds it");
    assert.deepEqual(lost.state().pending, []);
    assert.deepEqual(lost.said, []);
  });

  test("each room keeps its own last send", () => {
    const one = tableOf();
    const two = tableOf();
    one.press(true);
    two.press(false);
    two.press(true);
    two.deliver();
    one.deliver();
    assert.deepEqual([one.said, two.said], [[`info: ${FOLLOWS}`], [`info: ${FOLLOWS}`]]);
  });
});
