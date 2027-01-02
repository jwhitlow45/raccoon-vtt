import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Viewer } from "#shared/model.ts";
import { DM, entry, P1, token } from "#shared/testutil.ts";
import { ATTIC, CAVE, playerCopy, TOWER, tower, UPPER } from "../features/floors/testing.ts";
import type { KeptMap, Place } from "../lib/place.ts";
import { createRoomStore } from "./store.ts";
import { FakeClock, FakeOutbox } from "./testing.ts";

/* A store that starts where the page before a reload was (docs/design/design-v1-reload-keeps.md 7): what shows before the room is there, and what its first snapshot leaves. */

const MAP: KeptMap = { floor: UPPER, alone: false, own: null, screen: null, selected: ["imp"], bar: true, multi: false, tool: { id: "fog", choices: null } };
function placeOf(viewer: Viewer, over: Partial<Place> = {}): Place {
  return { v: 1, at: 0, reads: 0, member: viewer.memberId, role: viewer.role, panels: { tab: "journal", panel: "journal", sheetHidden: false }, pages: null, scroll: [], scene: viewer.role === "dm" ? TOWER : null, pick: null, map: MAP, ...over };
}
const state = (over: Partial<RoomState> = {}) => tower({ tokens: { ...tower().tokens, imp: token("imp", { sceneId: UPPER, name: "Imp" }), rat: token("rat", { sceneId: TOWER, name: "Rat" }) }, ...over });

function open(viewer: Viewer, place: Place) {
  const room = createRoomStore({ roomId: "R1", you: viewer, clock: new FakeClock(), random: () => 0.5, clientId: "c1", place });
  room.setOutbox(new FakeOutbox());
  room.setConnection("open");
  const snapshot = (now: RoomState, sceneId: string | null) => room.applySnapshot({ t: "snapshot", seq: 1, state: { ...now, sight: {} }, you: { memberId: viewer.memberId, role: viewer.role, sceneId }, watermark: 0 });
  return { room, snapshot, state: () => room.store.getState() };
}

describe("a DM's page that reloaded", () => {
  test("holds the panel, the selection and the tool before the room is there, and comes back on the floor in one change", () => {
    const s = open(DM, placeOf(DM));
    const { local } = s.state();
    assert.deepEqual([local.tab, local.panel, local.selectedIds, local.selectedId, local.actionBar, local.opening, local.tool], ["journal", "journal", ["imp"], "imp", true, null, "fog"]);
    const seen: unknown[] = [];
    s.room.store.subscribe((now) => now.view && seen.push([now.sceneId, now.local.selectedId, now.local.tool]));
    s.snapshot(state(), TOWER);
    assert.deepEqual(seen[0], [UPPER, "imp", "fog"]);
    assert.deepEqual(s.state().opened, { sceneId: UPPER, to: "floor" }, "the other screens may follow");
  });

  test("the floor comes back as one the app took the DM to, upstairs and down on the main floor alike", () => {
    for (const floor of [UPPER, TOWER]) {
      const s = open(DM, placeOf(DM, { map: { ...MAP, floor, alone: true, selected: [] } }));
      s.snapshot(state(), TOWER);
      assert.deepEqual([s.state().sceneId, s.state().opened], [floor, { sceneId: floor }], "opened for no other screen");
    }
    const s = open(DM, placeOf(DM, { map: { ...MAP, floor: TOWER, selected: [] } }));
    s.snapshot(state(), TOWER);
    assert.deepEqual(s.state().opened, { sceneId: TOWER, to: "floor" });
  });

  test("a scene deleted meanwhile leaves the players' scene with Select and nothing selected, and a floor deleted the main floor", () => {
    const gone = open(DM, placeOf(DM));
    gone.snapshot(state(), CAVE);
    const lowered = open(DM, placeOf(DM));
    const { [UPPER]: _gone, ...scenes } = state().scenes;
    lowered.snapshot(state({ scenes }), TOWER);
    for (const [s, floor] of [[gone, CAVE], [lowered, TOWER]] as const) {
      const { local, sceneId, toasts, opened } = s.state();
      assert.deepEqual([sceneId, local.selectedIds, local.actionBar, local.tool, local.tab], [floor, [], false, "select", "journal"]);
      assert.deepEqual([toasts, opened ?? null], [[], null]);
    }
  });

  test("a selected creature that is gone or on another floor is let go of, and the tool stays", () => {
    const s = open(DM, placeOf(DM, { map: { ...MAP, selected: ["imp", "rat", "ghost"] } }));
    s.snapshot(state(), TOWER);
    assert.deepEqual([s.state().local.selectedIds, s.state().local.selectedId, s.state().local.tool], [["imp"], "imp", "fog"]);
  });

  test("what was dropped stays dropped over the next snapshot", () => {
    const s = open(DM, placeOf(DM));
    s.snapshot(state({ tokens: {} }), TOWER);
    s.snapshot(state(), TOWER);
    assert.deepEqual(s.state().local.selectedIds, []);
  });

  test("a tool opened before the room came, as for one whose code had failed to load, outlives a floor that did not", () => {
    const s = open(DM, placeOf(DM));
    s.room.ui.setTool("grid");
    s.snapshot(state(), CAVE);
    assert.equal(s.state().local.tool, "grid");
  });

  test("a panel this build does not have gives the first one and no sheet, one renamed the one that took its place, and a DM's own panel none to a player", () => {
    const tabs = (viewer: Viewer, tab: string) => {
      const { local } = open(viewer, placeOf(viewer, { panels: { tab, panel: tab, sheetHidden: false } })).state();
      return [local.tab, local.panel];
    };
    assert.deepEqual(tabs(DM, "no-such"), ["tracker", null]);
    assert.deepEqual(tabs(DM, "ambiance"), ["sound", "sound"]);
    assert.deepEqual(tabs(DM, "scenes"), ["scenes", "scenes"]);
    assert.deepEqual(tabs(P1, "scenes"), ["tracker", null]);
  });
});

describe("a player's page that reloaded", () => {
  const FLOORS = [TOWER, UPPER, ATTIC];
  const fight = (active: string, round = 1) => ({ rev: 0, entries: [entry("e-thorn", { tokenId: "thorn" }), entry("e-imp", { tokenId: "imp" })], activeEntryId: active, round });
  const picked = (over: Partial<Place> = {}) => placeOf(P1, { pick: { sceneId: UPPER, followed: TOWER, turn: null }, map: { ...MAP, selected: [] }, ...over });
  const shown = (place: Place, now: RoomState, held: readonly string[] = FLOORS) => {
    const s = open(P1, place);
    s.snapshot(playerCopy(now, held), TOWER);
    return s;
  };

  test("the floor picked comes back as a pick, which ends as their creature changes floor", () => {
    const s = shown(picked(), state());
    assert.deepEqual([s.state().sceneId, s.state().floorFollow?.sceneId], [UPPER, TOWER]);
    const moved = state();
    moved.tokens.thorn = { ...moved.tokens.thorn!, sceneId: ATTIC };
    s.snapshot(playerCopy(moved, FLOORS), TOWER);
    assert.equal(s.state().sceneId, ATTIC);
  });

  test("a floor closed, their creature on another floor, and their own turn begun meanwhile each end it", () => {
    assert.equal(shown(picked(), state(), [TOWER]).state().sceneId, TOWER);
    const moved = state();
    moved.tokens.thorn = { ...moved.tokens.thorn!, sceneId: ATTIC };
    assert.equal(shown(picked(), moved).state().sceneId, ATTIC);
    const during = (row: string, round: number) => picked({ pick: { sceneId: UPPER, followed: TOWER, turn: { row, round } } });
    const on = (place: Place, active: string, round: number) => shown(place, state({ encounter: fight(active, round) })).state().sceneId;
    assert.equal(on(during("e-imp", 1), "e-thorn", 1), TOWER, "begun meanwhile");
    assert.equal(on(during("e-thorn", 1), "e-thorn", 2), TOWER, "a round later");
    assert.equal(on(picked(), "e-thorn", 1), TOWER, "a fight that began meanwhile");
    assert.equal(on(during("e-thorn", 1), "e-thorn", 1), UPPER, "the turn they picked in still runs");
    assert.equal(on(during("e-thorn", 1), "e-imp", 1), UPPER, "another's turn");
  });

  test("with no pick the page follows their creature, and the map's part goes with the floor it was for", () => {
    const place = placeOf(P1, { map: { ...MAP, floor: TOWER, selected: ["rat"] } });
    assert.deepEqual([shown(place, state()).state().sceneId, shown(place, state()).state().local.selectedIds], [TOWER, ["rat"]]);
    const moved = state();
    moved.tokens.thorn = { ...moved.tokens.thorn!, sceneId: UPPER };
    const s = shown(place, moved);
    assert.deepEqual([s.state().sceneId, s.state().local.selectedIds, s.state().local.tool], [UPPER, [], "select"]);
  });

  test("a creature of theirs that was selected and went to another floor meanwhile takes the page nowhere", () => {
    const now = state();
    now.tokens.owl = token("owl", { sceneId: ATTIC, kind: "npc", name: "Owl", ownerIds: ["p1"] });
    const s = shown(placeOf(P1, { map: { ...MAP, selected: ["owl"] } }), now);
    assert.deepEqual([s.state().sceneId, s.state().floorFollow, s.state().local.selectedIds], [TOWER, { sceneId: TOWER, tokenId: "thorn" }, []]);
  });

  test("a blackout leaves the panel alone, and nothing of the map comes back after it", () => {
    const s = open(P1, placeOf(P1, { map: { ...MAP, floor: TOWER, selected: ["thorn"] } }));
    const dark = state();
    dark.meta = { ...dark.meta, view: { ...dark.meta.view, blackout: true } } as RoomState["meta"];
    s.snapshot({ ...playerCopy(dark, []), tokens: {} }, null);
    s.snapshot(playerCopy(state(), [TOWER]), TOWER);
    const { local, sceneId } = s.state();
    assert.deepEqual([sceneId, local.tab, local.selectedIds, local.tool], [TOWER, "journal", [], "select"]);
  });
});
