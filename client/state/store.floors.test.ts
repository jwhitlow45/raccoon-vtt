import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keys } from "#shared/keys.ts";
import type { RoomState, Token, Viewer } from "#shared/model.ts";
import { PREVIEW_IDS, type Change, type ClientOp, type EphEventOut } from "#shared/protocol.ts";
import { apply, DM, entry, P1, P2, token } from "#shared/testutil.ts";
import { setFollowTurn } from "../features/encounter/followTurn.ts";
import { ATTIC, CAVE, playerCopy, TOWER, tower, UPPER } from "../features/floors/testing.ts";
import { OwnView } from "../canvas/ownView.ts";
import { NO_INSETS } from "../lib/camera.ts";
import { TOP_DOWN } from "../lib/view.ts";
import { sceneGate, settleSelection, type SelectionOn } from "../lib/scene.ts";
import { createRoomStore } from "./store.ts";
import { FakeClock, FakeOutbox } from "./testing.ts";

/*
 * The store on a scene of several floors (docs/design/design-v1-floors.md
 * 7.3, 8.2, 10): the floor shown apart from the scene projected, the
 * board's cut, the follow of each role, events kept per floor, and
 * prediction through the scene projected. The snapshots stand in for the
 * server's projections (FLR-B): a DM's copy holds every floor of the scene,
 * a player's only the floors they hold.
 */

const dmCopy = (state: RoomState) => ({ ...state, sight: {} });

function storeOf(viewer: Viewer, state: unknown, sceneId: string | null, role: "dm" | "player" | "display" = viewer.role, options: { display?: true } = {}) {
  const clock = new FakeClock();
  const outbox = new FakeOutbox();
  const room = createRoomStore({ roomId: "R1", you: viewer, clock, random: () => 0.5, clientId: "c1", ...options });
  room.setOutbox(outbox);
  room.setConnection("open");
  room.applySnapshot({ t: "snapshot", seq: 1, state, you: { memberId: viewer.memberId, role, sceneId }, watermark: 0 });
  let seq = 1;
  const ev = (changes: Change[]) => room.applyEv({ t: "ev", seq: ++seq, changes });
  return { room, outbox, clock, ev, state: () => room.store.getState() };
}

const tokenAt = (state: RoomState, id: string, over: Partial<Token>): Change => ({ key: keys.token(id), value: { ...state.tokens[id]!, ...over } });

describe("a DM's floors", () => {
  test("a snapshot shows the scene's main floor, and a switch shows another floor with nothing sent and the scene projected kept", () => {
    const state = tower({ tokens: { ...tower().tokens, imp: token("imp", { sceneId: UPPER, name: "Imp" }) } });
    const s = storeOf(DM, dmCopy(state), TOWER);
    assert.deepEqual([s.state().sceneId, s.state().projectedSceneId], [TOWER, TOWER]);
    assert.deepEqual(Object.keys(s.state().floorView!.tokens).sort(), ["bree", "thorn"], "the board's cut holds the floor shown");
    assert.deepEqual(Object.keys(s.state().view!.tokens).sort(), ["bree", "imp", "thorn"], "the view keeps every floor");
    s.outbox.sent = [];
    s.room.showFloor(UPPER);
    assert.deepEqual([s.state().sceneId, s.state().projectedSceneId], [UPPER, TOWER]);
    assert.deepEqual(Object.keys(s.state().floorView!.tokens), ["imp"]);
    assert.deepEqual(s.state().floorShift, { n: 1, tokenId: null, byItself: false });
    assert.deepEqual(s.outbox.sent, [], "a switch of floors sends nothing");
    s.room.showFloor(ATTIC, ["imp"]);
    assert.deepEqual(s.state().floorShift, { n: 2, tokenId: null, byItself: false, to: ["imp"] }, "a press on a creature says whom it is for");
    s.room.showFloor(TOWER, "floor");
    assert.deepEqual(s.state().floorShift, { n: 3, tokenId: null, byItself: false, to: "floor" }, "a pick of a floor that it is for the floor");
    s.room.showFloor(UPPER);
    assert.deepEqual(s.state().floorShift, { n: 4, tokenId: null, byItself: false }, "and nothing is left of it for the next one");
    s.room.showFloor(CAVE);
    assert.equal(s.state().sceneId, UPPER, "another scene is no floor to show: the socket asks for it");
  });

  test("a reconnect keeps the floor shown while the snapshot holds it, and a deleted floor falls back to the main floor", () => {
    const s = storeOf(DM, dmCopy(tower()), TOWER);
    s.room.showFloor(ATTIC);
    s.room.applySnapshot({ t: "snapshot", seq: 9, state: dmCopy(tower()), you: { memberId: "dm1", role: "dm", sceneId: TOWER }, watermark: 0 });
    assert.equal(s.state().sceneId, ATTIC);
    s.ev([{ key: keys.scene(ATTIC), deleted: true }]);
    assert.equal(s.state().sceneId, TOWER);
  });

  test("a switch to a floor of another scene shows that floor once its scene's snapshot lands", () => {
    const keep = tower();
    const s = storeOf(DM, dmCopy(keep), CAVE);
    assert.equal(s.state().sceneId, CAVE);
    s.room.wantFloor({ floor: UPPER });
    s.room.trackScene({ t: "request", sceneId: TOWER });
    s.room.applySnapshot({ t: "snapshot", seq: 5, state: dmCopy(keep), you: { memberId: "dm1", role: "dm", sceneId: TOWER }, watermark: 0 });
    assert.deepEqual([s.state().sceneId, s.state().projectedSceneId], [UPPER, TOWER]);
  });

  test("a Move to floor of the selected token follows it, and another token's does not", () => {
    const state = tower();
    const s = storeOf(DM, dmCopy(state), TOWER);
    s.room.ui.select("thorn");
    s.ev([tokenAt(state, "bree", { sceneId: ATTIC })]);
    assert.equal(s.state().sceneId, TOWER, "Bree is not selected");
    s.ev([tokenAt(state, "thorn", { sceneId: UPPER })]);
    assert.equal(s.state().sceneId, UPPER);
    assert.deepEqual(s.state().floorShift, { n: 1, tokenId: "thorn", byItself: true }, "the status says Thorn is on Upper floor");
  });

  test("Camera follows the turn shows the floor of whoever acts, in the same change as the turn", () => {
    const state = tower({ encounter: { rev: 0, round: 1, activeEntryId: "e-bree", entries: [entry("e-bree", { tokenId: "bree", value: 20 }), entry("e-imp", { tokenId: "imp", value: 10 })] } });
    state.tokens.imp = token("imp", { sceneId: UPPER, name: "Imp" });
    try {
      setFollowTurn(true);
      const s = storeOf(DM, dmCopy(state), TOWER);
      s.ev([{ key: keys.encounter, value: { ...state.encounter!, activeEntryId: "e-imp" } }]);
      assert.equal(s.state().sceneId, UPPER);
      assert.equal(s.state().floorShift?.byItself, true);
      setFollowTurn(false);
      s.room.showFloor(TOWER);
      assert.equal(s.state().floorShift?.byItself, false, "their own press");
      s.ev([{ key: keys.encounter, value: { ...state.encounter!, activeEntryId: "e-bree", rev: 1 } }]);
      s.ev([{ key: keys.encounter, value: { ...state.encounter!, activeEntryId: "e-imp", rev: 2 } }]);
      assert.equal(s.state().sceneId, TOWER, "with the setting off, the DM stays where they are");
    } finally {
      setFollowTurn(false);
    }
  });

  test("a floor removed in the turn of a creature on it is a switch by itself where the turn passes to another floor, which keeps the DM's own view back, and a fall back to the main floor is none", () => {
    /** The floor looked at goes, with whoever acts there, and the turn passes to this creature's. */
    const removed = (to: string) => {
      const state = tower({ openFloors: { [UPPER]: { sceneId: UPPER, rev: 0 }, [ATTIC]: { sceneId: ATTIC, rev: 0 } }, encounter: { rev: 0, round: 1, activeEntryId: "e-bat", entries: [entry("e-bat", { tokenId: "bat", value: 20 }), entry("e-imp", { tokenId: "imp", value: 10 })] } });
      state.tokens.bat = token("bat", { sceneId: ATTIC, name: "Bat" });
      state.tokens.imp = token("imp", { sceneId: to, name: "Imp", visibility: "dm" });
      const s = storeOf(DM, dmCopy(state), TOWER);
      s.room.showFloor(ATTIC);
      const before = s.state().floorShift;
      const { encounter, tokens } = apply(state, { t: "scene.delete", sceneId: ATTIC });
      assert.deepEqual([encounter?.activeEntryId, tokens.bat], ["e-imp", undefined], "the removal passes the turn");
      s.ev([{ key: keys.scene(ATTIC), deleted: true }, { key: keys.token("bat"), deleted: true }, { key: keys.encounter, value: encounter! }]);
      const now = s.state();
      // The map as the DM left it in the attic, and then the switch as the board takes it (canvas/Stage.tsx).
      const camera = { x: -100, y: -100, scale: 40 };
      const own = new OwnView();
      own.moves("hand", ATTIC, null, camera);
      const shift = now.floorShift === before ? null : now.floorShift!;
      own.toFloor(now.sceneId!, { floor: ATTIC, camera }, shift, { openly: () => false, seen: () => false });
      const goes = own.read({ floor: now.sceneId!, live: { camera, viewport: { width: 800, height: 600 }, view: TOP_DOWN }, clear: () => NO_INSETS, zooms: (zoom) => zoom }).floor;
      return { floor: now.sceneId, shift: shift && { tokenId: shift.tokenId, byItself: shift.byItself }, goes };
    };
    try {
      setFollowTurn(true);
      assert.deepEqual(removed(UPPER), { floor: UPPER, shift: { tokenId: null, byItself: true }, goes: ATTIC });
      assert.deepEqual(removed(TOWER), { floor: TOWER, shift: null, goes: TOWER });
      setFollowTurn(false);
      assert.deepEqual(removed(UPPER), { floor: TOWER, shift: null, goes: TOWER }, "with the setting off");
    } finally {
      setFollowTurn(false);
    }
  });

  test("a pending numbered create on Ground stays predicted after the DM switches to Upper: prediction reads the scene projected (FLR32-OPUS-04)", () => {
    const s = storeOf(DM, dmCopy(tower()), TOWER);
    const { rev: _rev, fogExemptAuto: _auto, ...made } = token("gob", { sceneId: TOWER, name: "Goblin" });
    const create = { t: "token.create", token: made } as ClientOp;
    s.room.dispatch(create);
    assert.ok(s.state().view!.tokens.gob, "predicted on Ground");
    s.room.showFloor(UPPER);
    // A second create while Upper shows replays the queue again, so the replay must read the scene projected, not the floor shown.
    const { rev: _rev2, fogExemptAuto: _auto2, ...second } = token("gob2", { sceneId: TOWER, name: "Goblin" });
    s.room.dispatch({ t: "token.create", token: second } as ClientOp);
    assert.ok(s.state().view!.tokens.gob, "still predicted on Upper");
    assert.ok(s.state().view!.tokens.gob2, "and the second too");
    assert.equal(s.state().floorView!.tokens.gob, undefined, "and the board on Upper draws none of it");
    assert.deepEqual(s.state().busy, {});
  });
});

describe("a player's floors (7.3)", () => {
  const opened = () => tower({ openFloors: { [UPPER]: { sceneId: UPPER, rev: 0 } } });

  test("the device follows their character, a pick holds until Back, and Back returns to the creature", () => {
    const state = opened();
    const s = storeOf(P1, playerCopy(state, [TOWER, UPPER]), TOWER);
    assert.deepEqual([s.state().sceneId, s.state().floorFollow], [TOWER, { sceneId: TOWER, tokenId: "thorn" }]);
    s.room.showFloor(UPPER);
    assert.equal(s.state().sceneId, UPPER, "a pick");
    assert.deepEqual(s.state().floorFollow, { sceneId: TOWER, tokenId: "thorn" }, "the notice's Back goes to Thorn");
    s.ev([tokenAt(state, "bree", { x: 9 })]);
    assert.equal(s.state().sceneId, UPPER, "an unrelated change keeps the pick");
    s.room.showFloor(null);
    assert.equal(s.state().sceneId, TOWER);
    s.room.showFloor(ATTIC);
    assert.equal(s.state().sceneId, TOWER, "a floor not held is no pick");
  });

  test("a pick drops when the followed creature changes floor, and the status says so", () => {
    const state = opened();
    const s = storeOf(P1, playerCopy(state, [TOWER, UPPER]), TOWER);
    s.room.showFloor(UPPER);
    s.ev([tokenAt(state, "thorn", { sceneId: UPPER })]);
    assert.equal(s.state().sceneId, UPPER);
    // Picked Ground while Thorn stands on Upper: his move down drops the pick, with no switch to say.
    s.room.showFloor(TOWER);
    const n = s.state().floorShift!.n;
    s.ev([tokenAt(state, "thorn", { sceneId: TOWER })]);
    assert.deepEqual([s.state().sceneId, s.state().floorShift?.n], [TOWER, n]);
    // Followed without a pick: Thorn moves, the device goes with him and says "Thorn is on Upper floor."
    s.ev([tokenAt(state, "thorn", { sceneId: UPPER })]);
    assert.deepEqual([s.state().sceneId, s.state().floorShift], [UPPER, { n: n + 1, tokenId: "thorn", byItself: true }]);
    s.room.showFloor(TOWER);
    assert.equal(s.state().sceneId, TOWER, "a pick again, which the next move ends");
  });

  test("a pick drops when the player's turn starts, and their creature's floor shows", () => {
    const state = opened();
    state.encounter = { rev: 0, round: 1, activeEntryId: "e-bree", entries: [entry("e-thorn", { tokenId: "thorn", value: 10 }), entry("e-bree", { tokenId: "bree", value: 20 })] };
    const s = storeOf(P1, playerCopy(state, [TOWER, UPPER]), TOWER);
    s.room.showFloor(UPPER);
    s.ev([{ key: keys.encounter, value: { ...state.encounter, rev: 1, round: 1, activeEntryId: "e-thorn" } }]);
    assert.equal(s.state().sceneId, TOWER);
  });

  test("a selected creature they own is the one followed", () => {
    const state = opened();
    state.tokens.owl = token("owl", { sceneId: UPPER, name: "Owl", kind: "npc", ownerIds: ["p1"] });
    const s = storeOf(P1, playerCopy(state, [TOWER, UPPER]), TOWER);
    assert.equal(s.state().sceneId, TOWER, "their character first");
    s.room.ui.select("owl");
    assert.deepEqual(s.state().floorFollow, { sceneId: UPPER, tokenId: "owl" });
    assert.equal(s.state().sceneId, UPPER);
  });

  test("a selected companion moved upstairs takes the device with it, and Room's gate keeps it selected, so the device stays there (FLRBUILD-ASTRA-04)", () => {
    const state = opened();
    state.tokens.owl = token("owl", { sceneId: TOWER, name: "Owl", kind: "npc", ownerIds: ["p1"], x: 3 });
    const s = storeOf(P1, playerCopy(state, [TOWER, UPPER]), TOWER);
    // What Room's effect does after each render that changes the gate.
    let on: SelectionOn | null = null;
    const settle = () => {
      const now = s.state();
      on = settleSelection(on, sceneGate({ view: now.view, sceneId: now.sceneId, role: "player" }), now, s.room.ui);
    };
    settle();
    s.room.ui.select("owl");
    settle();
    s.ev([tokenAt(state, "owl", { sceneId: UPPER })]);
    assert.equal(s.state().sceneId, UPPER, "the device follows the owl");
    settle();
    assert.deepEqual(s.state().local.selectedIds, ["owl"], "the switch of floors keeps the owl selected");
    s.ev([tokenAt(state, "bree", { x: 9 })]);
    settle();
    assert.deepEqual([s.state().sceneId, s.state().floorFollow?.tokenId], [UPPER, "owl"], "and the device stays upstairs with it, not back down to Thorn");
  });

  test("players started straight on Upper anchor there, never on a main floor they do not hold, and a blackout anchors nowhere (FLR32-ASTRA-04, ASTRA-07)", () => {
    const state = tower({ meta: { ...tower().meta, playerSceneId: UPPER } });
    const copy = playerCopy(state, [UPPER]);
    const s = storeOf(P2, copy, UPPER);
    assert.deepEqual([s.state().projectedSceneId, s.state().sceneId], [UPPER, UPPER]);
    assert.equal(s.state().view!.scenes[TOWER], undefined);
    // A blackout snapshot, then an unrelated change: the anchor stays null, though meta keeps the start floor.
    const dark = { ...copy, meta: { ...copy.meta, view: { follow: false, blackout: true } } };
    s.room.applySnapshot({ t: "snapshot", seq: 7, state: dark, you: { memberId: "p2", role: "player", sceneId: null }, watermark: 0 });
    assert.equal(s.state().projectedSceneId, null);
    s.ev([{ key: keys.member("p2"), value: { ...copy.members.p2!, name: "Bree's player" } }]);
    assert.deepEqual([s.state().projectedSceneId, s.state().sceneId], [null, null]);
    s.ev([{ key: keys.meta, value: { ...copy.meta, view: { follow: false, blackout: false } } }]);
    assert.equal(s.state().projectedSceneId, UPPER, "the blackout's end anchors on the start floor again");
  });

  test("a Look here on a floor they hold shows it, and the event lands on its own floor", () => {
    const s = storeOf(P1, playerCopy(opened(), [TOWER, UPPER]), TOWER);
    s.room.receiveEph("dm1", UPPER, { k: "focus", x: 4, y: 4, zoom: 40 });
    assert.equal(s.state().sceneId, UPPER);
    assert.equal(s.state().ephemeral.focus?.zoom, 40);
    s.room.receiveEph("dm1", ATTIC, { k: "focus", x: 1, y: 1, zoom: 20 });
    assert.equal(s.state().sceneId, UPPER, "a floor they do not hold sends nothing their way, and one that slipped through moves nothing");
  });
});

describe("events kept per floor (8.2)", () => {
  test("a ping on Upper waits on Upper while the board shows Ground, and a switch clears none", () => {
    const s = storeOf(DM, dmCopy(tower()), TOWER);
    s.room.receiveEph("p1", UPPER, { k: "ping", x: 2, y: 2 });
    s.room.receiveEph("p1", TOWER, { k: "ruler", id: "r1", points: [{ x: 1, y: 1 }], shared: true });
    assert.deepEqual([s.state().ephemeral.pings.length, Object.keys(s.state().ephemeral.rulers)], [0, ["p1|r1"]]);
    s.room.showFloor(UPPER);
    assert.deepEqual([s.state().ephemeral.pings.length, Object.keys(s.state().ephemeral.rulers)], [1, []]);
    s.room.showFloor(TOWER);
    assert.deepEqual(Object.keys(s.state().ephemeral.rulers), ["p1|r1"], "Ground's ruler is still there");
    // This device's own ping lands on the floor shown.
    s.room.recordLocalEph({ k: "ping", x: 3, y: 3 });
    s.room.showFloor(UPPER);
    assert.equal(s.state().ephemeral.pings.length, 1, "Upper keeps its one ping");
  });

  test("this device's own ruler stands on one floor: carried up the stairs and cleared there, it is off the floor it left, and another member's stays", () => {
    const s = storeOf(DM, dmCopy(tower()), TOWER);
    const held = () => Object.entries(s.state().ephemeralFloors).flatMap(([floor, eph]) => [...Object.keys(eph.rulers), ...Object.keys(eph.aoes)].map((id) => `${floor} ${id}`)).sort();
    const ruler: EphEventOut = { k: "ruler", id: "r1", points: [{ x: 1, y: 1 }] };
    s.room.receiveEph("p1", TOWER, { ...ruler, shared: true });
    s.room.recordLocalEph(ruler);
    s.room.recordLocalEph({ k: "aoe", id: "a1", shape: "circle", x: 1, y: 1, sizeFt: 20, rot: 0 } as never);
    s.room.showFloor(UPPER);
    s.room.recordLocalEph({ ...ruler, id: "r2" });
    assert.deepEqual(held(), [`${TOWER} dm1|a1`, `${TOWER} dm1|r1`, `${TOWER} p1|r1`, `${UPPER} dm1|r2`], "another ruler is no reason for the first to go");
    s.room.recordLocalEph(ruler);
    assert.deepEqual(held(), [`${TOWER} dm1|a1`, `${TOWER} p1|r1`, `${UPPER} dm1|r1`, `${UPPER} dm1|r2`]);
    s.room.recordLocalEph({ k: "rulerEnd", id: "r1" });
    s.room.recordLocalEph({ k: "aoeEnd", id: "a1" });
    assert.deepEqual(held(), [`${TOWER} p1|r1`, `${UPPER} dm1|r2`]);
  });

  test("events time out on every floor, and nothing stays of a floor no longer held", () => {
    const s = storeOf(DM, dmCopy(tower()), TOWER);
    s.room.receiveEph("p1", UPPER, { k: "ping", x: 2, y: 2 });
    s.clock.advance(3_000);
    assert.deepEqual(s.state().ephemeralFloors, {});
    s.room.receiveEph("p1", ATTIC, { k: "ruler", id: "r2", points: [{ x: 1, y: 1 }], shared: true });
    s.ev([{ key: keys.scene(ATTIC), deleted: true }]);
    assert.deepEqual(Object.keys(s.state().ephemeralFloors), []);
  });
});

describe("a table display follows the party (7.3, D-261102-491)", () => {
  const displayCopy = (state: RoomState, partyFloors: string[]) => {
    const copy = playerCopy(state, [TOWER, UPPER, ATTIC]);
    return { ...copy, meta: { ...copy.meta, partyFloors } };
  };
  const TV: Viewer = { memberId: "tv1", role: "player" };

  test("the floor with the most party members, the one shown last on a tie, else the lowest, and the start floor with none", () => {
    const state = tower();
    const s = storeOf(TV, displayCopy(state, [UPPER]), TOWER, "display");
    assert.equal(s.state().sceneId, UPPER);
    s.ev([{ key: keys.meta, value: { ...displayCopy(state, [TOWER, UPPER]).meta } }]);
    assert.equal(s.state().sceneId, UPPER, "a tie keeps the floor shown");
    s.ev([{ key: keys.meta, value: { ...displayCopy(state, [ATTIC, TOWER]).meta } }]);
    assert.equal(s.state().sceneId, TOWER, "the lowest of them");
    s.ev([{ key: keys.meta, value: { ...displayCopy(state, []).meta } }]);
    assert.equal(s.state().sceneId, TOWER, "the start floor");
    s.room.showFloor(ATTIC);
    assert.equal(s.state().sceneId, TOWER, "a display picks nothing");
  });

  test("following the DM, it shows the DM's floor while it holds it", () => {
    const s = storeOf(TV, displayCopy(tower(), [TOWER]), TOWER, "display");
    s.room.receiveEph("dm1", ATTIC, { k: "view", x: 4, y: 4, w: 10, h: 8 });
    assert.equal(s.state().sceneId, TOWER, "Fit the map keeps the party's floor");
    s.room.followDm(true);
    assert.equal(s.state().sceneId, ATTIC);
    assert.equal(s.state().ephemeral.view?.w, 10);
    s.room.followDm(false);
    assert.equal(s.state().sceneId, TOWER);
  });

  test("View as the TV's store does the same, though the server answers it as a player, also after a reconnect (docs/design/design-v1-audience-previews.md 6)", () => {
    const view: Viewer = { memberId: PREVIEW_IDS.tv, role: "player" };
    const s = storeOf(view, displayCopy(tower(), [UPPER]), TOWER, "player", { display: true });
    assert.equal(s.state().sceneId, UPPER);
    s.room.applySnapshot({ t: "snapshot", seq: 9, state: displayCopy(tower(), [ATTIC, UPPER]), you: { ...view, sceneId: TOWER }, watermark: 0 });
    assert.equal(s.state().sceneId, UPPER, "a tie keeps the floor shown");
    s.room.applySnapshot({ t: "snapshot", seq: 12, state: displayCopy(tower(), [ATTIC]), you: { ...view, sceneId: TOWER }, watermark: 0 });
    assert.equal(s.state().sceneId, ATTIC);
    s.room.showFloor(TOWER);
    assert.equal(s.state().sceneId, ATTIC, "a TV picks nothing");
  });

  test("View as the party's store shows the start floor, as a player without a character does", () => {
    const view: Viewer = { memberId: PREVIEW_IDS.party, role: "player" };
    const s = storeOf(view, displayCopy(tower(), [UPPER]), TOWER);
    assert.equal(s.state().sceneId, TOWER);
    s.room.showFloor(UPPER);
    assert.equal(s.state().sceneId, UPPER, "and can look at another floor they hold");
  });
});
