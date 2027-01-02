import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { JournalPage, RoomState, Viewer } from "#shared/model.ts";
import { DM, entry, member, P1, scene, token } from "#shared/testutil.ts";
import { fitSlot } from "../canvas/fitSlot.ts";
import { ATTIC, CAVE, playerCopy, TOWER, tower, UPPER } from "../features/floors/testing.ts";
import { journalSlot } from "../features/journal/store.ts";
import { panelScrollSlot } from "../features/panels.ts";
import { characterPageSlot } from "../features/tokens/characterPage.ts";
import { parsePlace, type CanvasPlace, type KeptMap, type Opening, type Place } from "../lib/place.ts";
import { RoomScope } from "../state/scope.ts";
import { createRoomStore } from "../state/store.ts";
import { FakeClock, FakeOutbox } from "../state/testing.ts";
import { keepPlace, putPlaceBack, WRITE_EVERY_MS, type PageEnv } from "./placeKeeper.ts";

/* When a page writes where the person is, and what of it a page that opens keeps (docs/design/design-v1-reload-keeps.md 1, 4.1 and 7). */

const KEY = "rvtt.place.R1";
const items = new Map<string, string>();
const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
beforeEach(() => {
  items.clear();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) } });
});
afterEach(() => {
  if (before) Object.defineProperty(globalThis, "sessionStorage", before);
  else Reflect.deleteProperty(globalThis, "sessionStorage");
});

/** A page whose events the test makes. */
class FakePage implements PageEnv {
  t = 1_800_000_000_000;
  shows = true;
  private readonly heard: Record<"going" | "visibility" | "tick", Set<() => void>> = { going: new Set(), visibility: new Set(), tick: new Set() };
  private readonly later: (() => void)[] = [];
  private add(kind: "going" | "visibility" | "tick", run: () => void): () => void {
    this.heard[kind].add(run);
    return () => this.heard[kind].delete(run);
  }
  now = () => this.t;
  visible = () => this.shows;
  onGoing = (run: () => void) => this.add("going", run);
  onVisibility = (run: () => void) => this.add("visibility", run);
  every = (ms: number, run: () => void) => (assert.equal(ms, WRITE_EVERY_MS), this.add("tick", run));
  soon = (run: () => void) => void this.later.push(run);
  private fire(kind: "going" | "visibility" | "tick"): void {
    for (const run of [...this.heard[kind]]) run();
  }
  goes = () => this.fire("going");
  tick = () => ((this.t += WRITE_EVERY_MS), this.fire("tick"));
  show(on: boolean): void {
    this.shows = on;
    this.fire("visibility");
  }
  settle(): void {
    for (const run of this.later.splice(0)) run();
  }
  get listening(): number {
    return Object.values(this.heard).reduce((n, s) => n + s.size, 0);
  }
}

const state = (over: Partial<RoomState> = {}) =>
  tower({
    tokens: { ...tower().tokens, imp: token("imp", { sceneId: UPPER, name: "Imp" }), rat: token("rat", { sceneId: CAVE, name: "Rat" }) },
    journal: { page1: { id: "page1" } as JournalPage },
    ...over,
  });

function open(viewer: Viewer, opening: Opening = { place: null, reads: 0 }) {
  const page = new FakePage();
  const room = createRoomStore({ roomId: "R1", you: viewer, clock: new FakeClock(), random: () => 0.5, clientId: "c1", place: opening.place });
  room.setOutbox(new FakeOutbox());
  const scope = new RoomScope();
  if (opening.place) putPlaceBack(scope, opening.place);
  const stop = keepPlace({ store: room.store, scope, ui: room.ui, opening, page });
  const snapshot = (now: RoomState, sceneId: string | null) => room.applySnapshot({ t: "snapshot", seq: 1, state: { ...now, sight: {} }, you: { memberId: viewer.memberId, role: viewer.role, sceneId }, watermark: 0 });
  const stored = (): Place | null => parsePlace(items.get(KEY) ?? null, viewer, page.t);
  const toasts = () => room.store.getState().toasts.map((t) => t.text);
  return { page, room, scope, stop, snapshot, stored, toasts };
}

const MAP: KeptMap = { floor: CAVE, alone: false, own: null, screen: null, selected: ["rat"], bar: true, multi: false, tool: null };
const dms = (over: Partial<Place> = {}): Place => ({ v: 1, at: 0, reads: 0, member: DM.memberId, role: "dm", panels: null, pages: { journal: "page1", character: "thorn" }, scroll: [{ panel: "token", at: { top: 300, left: 0, end: false, page: null, subject: "rat" } }], scene: CAVE, pick: null, map: MAP, ...over });

describe("writing the record", () => {
  test("as the page goes, as it is hidden, and every five seconds while it shows, but not before the room is there", () => {
    const s = open(DM);
    s.page.goes();
    s.page.tick();
    assert.equal(items.size, 0, "before the room");
    s.snapshot(state(), TOWER);
    assert.equal(items.size, 0);
    s.page.tick();
    assert.equal(s.stored()?.at, s.page.t);
    s.page.t += 1;
    s.page.show(false);
    assert.equal(s.stored()?.at, s.page.t);
    s.page.tick();
    assert.equal(s.stored()?.at, s.page.t - WRITE_EVERY_MS, "a hidden page has no place of its own to add");
    s.page.goes();
    assert.equal(s.stored()?.at, s.page.t, "and is there until it goes");
  });

  test("what it writes: a DM's scene by its main floor, the floor, the panels, the pages by id and what is selected there", () => {
    const s = open(DM);
    s.snapshot(state(), TOWER);
    s.room.showFloor(UPPER);
    s.room.ui.openPanel("token");
    s.room.ui.tap("imp");
    s.scope.get(journalSlot).setState({ pageId: "page1" });
    s.scope.get(panelScrollSlot).set("token", { top: 40, left: 0, end: false, page: null, subject: "imp" });
    s.scope.get(panelScrollSlot).set("dice", { top: 9, left: 0, end: false, page: null, subject: null });
    s.page.goes();
    const { at: _at, ...kept } = s.stored()!;
    assert.deepEqual(kept, {
      v: 1,
      reads: 0,
      member: DM.memberId,
      role: "dm",
      panels: { tab: "token", panel: "token", sheetHidden: false },
      pages: { journal: "page1" },
      scroll: [{ panel: "token", at: { top: 40, left: 0, end: false, page: null, subject: "imp" } }],
      scene: TOWER,
      pick: null,
      map: { floor: UPPER, alone: false, own: null, screen: null, selected: ["imp"], bar: true, multi: false, tool: null },
    });
  });

  test("no name goes into it, not even by the page a panel is scrolled on", () => {
    const s = open(DM);
    s.snapshot(state(), TOWER);
    s.room.ui.openPanel("encounters");
    s.scope.get(panelScrollSlot).set("encounters", { top: 40, left: 0, end: false, page: "Encounters\nThe traitor's den", subject: null });
    s.page.goes();
    assert.deepEqual(s.stored()?.scroll, []);
    for (const name of ["Imp", "Tower", "Thorn", "Upper", "traitor"]) assert.equal(items.get(KEY)!.includes(name), false, name);
  });

  test("the map as its canvas has it, and while that has no camera, as it was to open", () => {
    const own = { x: 4, y: 5, zoom: 60 };
    const waits: CanvasPlace = { floor: CAVE, alone: true, own, screen: null };
    const s = open(DM, { place: dms({ map: { ...MAP, ...waits } }), reads: 1 });
    s.snapshot(state(), CAVE);
    const map = () => (s.page.goes(), s.stored()?.map);
    const at = () => {
      const { floor, alone, own: hand, screen } = map()!;
      return { floor, alone, own: hand, screen };
    };
    assert.deepEqual(at(), waits);
    const slot = s.scope.get(fitSlot);
    slot.placeOnOpen = null;
    slot.place = () => null;
    assert.deepEqual(at(), { floor: CAVE, alone: true, own: null, screen: null }, "the floor is still one the app took the DM to");
    const now: CanvasPlace = { floor: CAVE, alone: false, own: "fit", screen: own };
    slot.place = () => now;
    assert.deepEqual(at(), now);
    slot.place = () => ({ ...now, floor: ATTIC });
    assert.equal(at().own, null, "one of the floor before is not this one's");
  });

  test("a player's pick of a floor with the turn that runs, no scene, and no pick on the floor they follow", () => {
    const s = open(P1);
    const fight = state({ encounter: { rev: 0, entries: [entry("e1", { tokenId: "bree" })], activeEntryId: "e1", round: 3 } });
    s.snapshot(playerCopy(fight, [TOWER, UPPER]), TOWER);
    s.page.goes();
    assert.deepEqual([(JSON.parse(items.get(KEY)!) as Place).scene, s.stored()?.pick], [null, null]);
    s.room.showFloor(UPPER);
    s.page.goes();
    assert.deepEqual([s.stored()?.scene, s.stored()?.pick, s.stored()?.map?.floor], [null, { sceneId: UPPER, followed: TOWER, turn: { row: "e1", round: 3 } }, UPPER]);
  });

  test("a page that goes before its room came leaves what it was to open on, as of when it was written, and its timer writes nothing", () => {
    const kept = dms({ at: 1_800_000_000_000 - 1000, reads: 1 });
    const s = open(DM, { place: kept, reads: 2 });
    s.page.tick();
    assert.equal(items.size, 0);
    s.page.goes();
    assert.deepEqual(JSON.parse(items.get(KEY)!), { ...kept, reads: 0 });
    items.clear();
    s.room.setEnded({ kind: "revoked", code: 4001 });
    s.page.goes();
    assert.equal(items.size, 0, "but not once the seat is lost");
  });

  test("the timer keeps the count of readings, and one write in order ends it for good", () => {
    const s = open(DM, { place: dms(), reads: 2 });
    s.snapshot(state(), CAVE);
    const reads = () => (JSON.parse(items.get(KEY)!) as Place).reads;
    s.page.tick();
    s.page.show(true);
    assert.equal(reads(), 2);
    s.page.show(false);
    s.page.show(true);
    s.page.tick();
    assert.equal(reads(), 0);
  });
});

describe("where there is no record", () => {
  test("a preview drops it as it opens, nothing is written until it closes, and then again", () => {
    const s = open(DM);
    s.snapshot(state(), TOWER);
    s.page.tick();
    s.room.ui.setViewingAs(true);
    assert.equal(items.size, 0);
    s.page.tick();
    s.page.show(false);
    s.page.goes();
    assert.equal(items.size, 0);
    s.page.show(true);
    s.room.ui.setViewingAs(false);
    s.page.tick();
    assert.ok(s.stored());
  });

  test("a room that ended for this page drops it, and the page writes no other as it goes", () => {
    for (const kind of ["revoked", "denied", "deleted"] as const) {
      const s = open(P1);
      s.snapshot(playerCopy(state(), [TOWER]), TOWER);
      s.page.tick();
      s.room.setEnded({ kind, code: 4001 });
      assert.equal(items.size, 0, kind);
      s.page.goes();
      assert.equal(items.size, 0, kind);
    }
  });

  test("leaving the room drops it and hears nothing more", () => {
    const s = open(DM);
    s.snapshot(state(), TOWER);
    s.page.tick();
    s.stop();
    assert.deepEqual([items.size, s.page.listening], [0, 0]);
  });
});

describe("what comes back into the page's scope", () => {
  const scoped = (scope: RoomScope) => [scope.get(journalSlot).getState().pageId, scope.get(characterPageSlot).getState().characterId, scope.get(panelScrollSlot).get("token")?.top, scope.get(fitSlot).placeOnOpen?.floor];

  test("the pages, the scroll and the map's place, before the room is there and after", () => {
    const s = open(DM, { place: dms(), reads: 1 });
    assert.deepEqual(scoped(s.scope), ["page1", "thorn", 300, CAVE]);
    s.snapshot(state(), CAVE);
    assert.deepEqual(scoped(s.scope), ["page1", "thorn", 300, CAVE]);
  });

  test("what the room no longer holds goes with its first snapshot", () => {
    const s = open(DM, { place: dms(), reads: 1 });
    s.snapshot(state({ journal: {}, characters: {} }), TOWER);
    assert.deepEqual(scoped(s.scope), [null, null, undefined, undefined]);
  });

  test("a page of Characters nobody picked stays unpicked", () => {
    const s = open(DM, { place: dms({ pages: { journal: null } }), reads: 1 });
    s.snapshot(state(), CAVE);
    assert.equal(s.scope.get(characterPageSlot).getState().characterId, undefined);
  });
});

describe("a DM back on a scene of their own", () => {
  const LINE = "Only you see Cave. Players are on Tower.";
  const back = (now: RoomState = state(), sceneId = CAVE) => {
    const s = open(DM, { place: dms(), reads: 1 });
    return { ...s, come: () => (s.snapshot(now, sceneId), s.page.settle()) };
  };

  test("hears it once", () => {
    const s = back();
    s.come();
    assert.deepEqual(s.toasts(), [LINE]);
    s.page.show(false);
    s.page.show(true);
    assert.deepEqual(s.toasts(), [LINE]);
  });

  test("in the background once the page is looked at, and then only if it is still so", () => {
    const s = back();
    s.page.shows = false;
    s.come();
    assert.deepEqual(s.toasts(), []);
    s.page.show(true);
    assert.deepEqual(s.toasts(), [LINE]);

    const there = back();
    there.page.shows = false;
    there.come();
    there.snapshot(state({ meta: { ...state().meta, playerSceneId: CAVE } }), CAVE);
    there.page.show(true);
    there.snapshot(state(), CAVE);
    there.page.show(true);
    assert.deepEqual(there.toasts(), [], "asked once, and the players were there");
  });

  test("and nothing once they have gone to another scene before they look", () => {
    const now = state();
    now.scenes.road = scene("road", { name: "Road" });
    const s = back(now);
    s.page.shows = false;
    s.come();
    s.snapshot(now, "road");
    s.page.show(true);
    assert.deepEqual(s.toasts(), []);
  });

  test("and nothing on the players' scene, where the scene is gone, or on another floor of the players'", () => {
    const on = back(state({ meta: { ...state().meta, playerSceneId: CAVE } }));
    on.come();
    const gone = back(state(), TOWER);
    gone.come();
    const upstairs = open(DM, { place: dms({ scene: TOWER, map: { ...MAP, floor: UPPER, selected: [] } }), reads: 1 });
    upstairs.snapshot(state(), TOWER);
    upstairs.page.settle();
    for (const s of [on, gone, upstairs]) assert.deepEqual(s.toasts(), []);
  });

  test("with a co-DM, and with a page that had nothing kept", () => {
    const two = state();
    two.members = { ...two.members, dm2: member("dm2", "dm") };
    two.scenes = { ...two.scenes, cave: scene(CAVE, { name: "Cave" }) };
    const s = back(two);
    s.come();
    assert.deepEqual(s.toasts(), ["Only DMs see Cave. Players are on Tower."]);
    const fresh = open(DM);
    fresh.snapshot(state(), CAVE);
    fresh.page.settle();
    assert.deepEqual(fresh.toasts(), []);
  });
});
