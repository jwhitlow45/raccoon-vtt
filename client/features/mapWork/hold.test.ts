import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { ReloadHold } from "../../state/types.ts";

/*
 * What is begun on the map and not done holds the page's own reload
 * (docs/design/design-v1-reload-keeps.md 5). Server rendering runs no
 * effects, so the hold's effects are caught as it renders and run here.
 */

const captureKey = Symbol.for("map-work-effect");
let effects: (() => void | (() => void))[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: () => void) => void effects.push(run);
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/state/reloadHold.ts") && !url.endsWith("/mapWork/hold.tsx")) return result;
    const source = Buffer.from(result.source as Uint8Array).toString();
    const replaced = source.replaceAll("useEffect(", 'globalThis[Symbol.for("map-work-effect")](');
    assert.notEqual(source, replaced, "the hold is an effect to catch");
    return { ...result, source: replaced };
  },
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { MAP_WORK, MapWorkHold } = await import("./hold.tsx");
const { TOOLS } = await import("../tools.ts");
const { areaSlot } = await import("../areas/store.ts");
const { newDraft } = await import("../areas/placement.ts");
const { builderSlot } = await import("../builder/store.ts");
const { drawSlot } = await import("../drawings/store.ts");
const { fogSlot } = await import("../fog/store.ts");
const { pinSlot } = await import("../pins/store.ts");
const { placementSlot, DEFAULT_PENDING } = await import("../tokens/placement.ts");
const { leaveQuestion } = await import("../../panels/leaveQuestion.ts");
const { updateWaits } = await import("../../pages/UpdateNotice.tsx");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { toolbarSlot } = await import("../../state/toolbar.ts");
const { FakeClock } = await import("../../state/testing.ts");

type Slot = { create(): { store: { setState(s: never): void; getState(): unknown; getInitialState(): unknown } } };
type Scope = InstanceType<typeof RoomScope>;

const SQUARES = { id: "s1", bounds: { w: 30, h: 20 }, fogEnabled: true };
const HEXES = { ...SQUARES, gridShape: "hexRows" };
const corner = { x: 2, y: 2 };

/** Each row of the design's 4.2: the tool, its store with the work begun, and the same with nothing begun though something else stands. */
const ROWS: readonly { work: keyof typeof MAP_WORK; notice: string; tool: string; slot: Slot; begun: object; idle: readonly object[]; scene?: object; not?: readonly object[] }[] = [
  { work: "area", notice: "place or cancel your area.", tool: "area", slot: areaSlot as never, begun: { draft: newDraft("a1", "cone", "#fff") }, idle: [{ draft: null, selectedId: "a1" }] },
  { work: "trapArea", notice: "save or cancel the trap's area.", tool: "area", slot: areaSlot as never, begun: { draft: newDraft("a1", "cone", "#fff"), forTrap: "t1" }, idle: [{ draft: null }] },
  { work: "room", notice: "close or cancel your room.", tool: "build", slot: builderSlot as never, begun: { mode: "poly", poly: [corner] }, idle: [{ poly: [] }, { mode: "rect" }] },
  // The row offers Done and Cancel on a hex scene alone, for the line of this scene.
  { work: "wallLine", notice: "finish or cancel your wall line.", tool: "build", slot: builderSlot as never, begun: { mode: "edge", line: [corner], lineScene: "s1" }, idle: [{ line: [], lineScene: null }, { lineScene: "s2" }, { mode: "erase" }], scene: HEXES, not: [SQUARES] },
  { work: "wing", notice: "add your wing or close its pane.", tool: "build", slot: builderSlot as never, begun: { mode: "wing", wingOpen: true, wing: { sceneId: "s1", area: { x: 1, y: 1, w: 4, h: 4 }, tap: null, join: null } }, idle: [{ wingOpen: false }, { mode: "paint" }] },
  // A scene whose fog another DM turned off shows Turn fog on and no corners.
  { work: "fogShape", notice: "close your fog shape or undo its corners.", tool: "fog", slot: fogSlot as never, begun: { shape: "poly", poly: [corner] }, idle: [{ poly: [] }, { shape: "rect" }], not: [{ ...SQUARES, fogEnabled: false }] },
  { work: "drawnShape", notice: "finish or cancel your shape.", tool: "draw", slot: drawSlot as never, begun: { mode: "polygon", draft: { kind: "polygon", points: [2, 2] } }, idle: [{ draft: null }, { draft: { kind: "polygon", points: [] } }] },
  { work: "token", notice: "place or cancel your token.", tool: "add-token", slot: placementSlot as never, begun: { pending: { kind: "character", characterId: "c1", name: "Thorn" } }, idle: [{ pending: DEFAULT_PENDING }, { pending: { kind: "blank", tokenKind: "npc" } }] },
  { work: "pin", notice: "place or cancel your pin.", tool: "pin", slot: pinSlot as never, begun: { placing: { pageId: "p1", title: "The bridge" } }, idle: [{ placing: null, paneId: "pin1" }] },
];

/** What holds the page with this tool in hand, and the unmount. */
function mount(scope: Scope, tool: string, scene: object = SQUARES, more: { view?: object; updateWaiting?: boolean; role?: "dm" | "player" } = {}) {
  const room = createRoomStore({ roomId: "R1", you: { memberId: "dm1", role: "dm" }, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  const view = { scenes: { s1: scene }, meta: {}, ...more.view } as unknown as RoomState;
  room.store.setState({ sceneId: "s1", view, floorView: view, updateWaiting: more.updateWaiting ?? false, you: { memberId: "m1", role: more.role ?? "dm" }, local: { ...room.store.getState().local, tool } });
  room.store.getInitialState = room.store.getState;
  for (const { slot } of ROWS) {
    const { store } = scope.get(slot);
    store.getInitialState = store.getState;
  }
  effects = [];
  renderToStaticMarkup(createElement(RoomProvider, { store: room.store, actions: {} as never, ui: room.ui, children: createElement(RoomScopeProvider, { scope, children: createElement(MapWorkHold) }) }));
  const ends = effects.map((run) => run());
  return { holds: (): readonly ReloadHold[] => room.ui.reloadHolds(), unmount: () => ends.forEach((end) => end?.()) };
}

function begun({ slot, begun: state }: (typeof ROWS)[number], more: object = {}): Scope {
  const scope = new RoomScope();
  const { store } = scope.get(slot);
  store.setState(state as never);
  store.setState(more as never);
  return scope;
}

describe("what is begun on the map holds the page's own reload (rk-9)", () => {
  test("every ending has a row here", () => {
    assert.deepEqual(new Set(ROWS.map((r) => r.work)), new Set(Object.keys(MAP_WORK)));
  });

  for (const row of ROWS) {
    const { work, notice, tool, idle, scene, not = [] } = row;
    test(`${work}: held with its tool in hand alone, and until it is done`, () => {
      const mounted = mount(begun(row), tool, scene);
      const [hold, ...others] = mounted.holds();
      assert.equal(others.length, 0);
      assert.equal(hold, MAP_WORK[work]);
      assert.equal(updateWaits(MAP_WORK[work] as { until: string }), `RaccoonVTT was updated. This page reloads once you ${notice}`);
      assert.equal(leaveQuestion({ pdf: false, unsavedEncounter: false, room: { pending: [] }, kept: 0, holds: mounted.holds() }), null, "Leave room asks about it");
      mounted.unmount();
      assert.deepEqual(mounted.holds(), [], "it outlives the page");

      for (const state of idle) assert.deepEqual(mount(begun(row, state), tool, scene).holds(), [], JSON.stringify(state));
      for (const other of not) assert.deepEqual(mount(begun(row), tool, other).holds(), [], "held where the row has no button that ends it");
      for (const other of TOOLS) if (other.id !== tool) assert.deepEqual(mount(begun(row), other.id, scene).holds(), [], `held with ${other.label} in hand`);
    });

    test(`${work}: held by nothing with no map to end it on, as with no scene open or in a player's blackout`, () => {
      assert.deepEqual(mount(begun(row), tool, scene, { view: { scenes: {} } }).holds(), []);
      const black = { meta: { view: { blackout: true } } };
      assert.deepEqual(mount(begun(row), tool, scene, { view: black, role: "player" }).holds(), []);
      assert.deepEqual(mount(begun(row), tool, scene, { view: black }).holds(), [MAP_WORK[work]], "a DM's map stays");
    });

    test(`${work}: a row tucked away is back as an update starts to wait for it`, () => {
      const tucked = (scope: Scope, updateWaiting: boolean) => {
        scope.get(toolbarSlot).setState({ tucked: tool });
        mount(scope, tool, scene, { updateWaiting });
        return scope.get(toolbarSlot).getState().tucked;
      };
      assert.equal(tucked(begun(row), true), null);
      assert.equal(tucked(begun(row), false), tool, "with no update");
      assert.equal(tucked(new RoomScope(), true), tool, "with nothing begun");
    });

    test(`${work}: gone as its tool is put down, so the tool opens on nothing that holds`, () => {
      const scope = begun(row);
      const ctx = { scope, scene: scene ?? SQUARES, role: "dm", actions: { sendEph() {} }, ui: { notify() {} }, getState: () => ({ you: null, local: { tool: "select" } }) };
      TOOLS.find((t) => t.id === tool)!.deactivate!(ctx as never);
      assert.deepEqual(mount(scope, tool, scene).holds(), []);
    });
  }
});
