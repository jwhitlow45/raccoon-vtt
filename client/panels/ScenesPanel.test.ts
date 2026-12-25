import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import { member, room, scene } from "#shared/testutil.ts";
import { RoomScope } from "../state/scope.ts";
import { SCENES_FULL } from "../features/scenes/floorSource.ts";

/*
 * The Scenes panel on a scene with floors (docs/design/design-v1-floors.md
 * 7.1, D-261107-225): one row for the scene, by its main floor, and the
 * settings under the list set the floor on screen.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScopeProvider } = await import("../state/scope.ts");
const { default: ScenesPanel } = await import("./ScenesPanel.tsx");
const { newSceneSlot } = await import("../features/scenes/newSceneDraft.ts");

/** Tower (Ground, Upper, Roof) beside a Cave, the players starting on `start`. */
function world(start: string): RoomState {
  const state = room({
    members: { dm1: member("dm1", "dm") },
    scenes: {
      g: scene("g", { name: "Tower", order: 0, floor: { of: "g", level: 0, name: "Ground floor" }, weather: { kind: "rain", heavy: true, wind: "strong" } }),
      u: scene("u", { name: "Tower", order: 0, floor: { of: "g", level: 1, name: "Upper floor", height: 10 } }),
      r: scene("r", { name: "Tower", order: 0, floor: { of: "g", level: 2, name: "Roof", height: 10 }, weather: { kind: "snow", heavy: true } }),
      cave: scene("cave", { name: "Cave", order: 1 }),
    },
  });
  state.meta = { ...state.meta, playerSceneId: start };
  return state;
}

function draw(state: RoomState, shown: string, moved: string[] = [], scope = new RoomScope()): string {
  const store = createStore(() => ({
    view: state,
    you: { memberId: "dm1", role: "dm" },
    roomId: "r1",
    sceneId: shown,
    projectedSceneId: "g",
    connection: "open",
    pending: moved.map((sceneId, n) => ({ n, op: { t: "room.setPlayerScene", sceneId }, at: 0 })),
    local: { selectedIds: [], multi: false },
  }));
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope,
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x", switchScene: () => {}, showFloor: () => {} } as never,
        ui: { setTool: () => {}, notify: () => {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(ScenesPanel as never, { close: () => {} }),
      }),
    }),
  );
}

describe("a scene with floors in the Scenes panel", () => {
  test("it is one row by its main floor, saying how many floors it holds, and you are here holds on any floor", () => {
    const html = draw(world("g"), "u");
    assert.equal((html.match(/data-search-page="scene:/g) ?? []).length, 2, "Tower and Cave, never a row a floor");
    assert.match(html, /data-search-page="scene:g"/);
    assert.doesNotMatch(html, /data-search-page="scene:u"|data-search-page="scene:r"/);
    assert.match(html, /3 floors · Grid, 40 × 30, fog off <span[^>]*>· you are here/);
  });

  test("players here holds for the scene when they start on any of its floors, and Move players stays on the other scene", () => {
    const html = draw(world("r"), "g");
    // The scene's row, by its main floor, though they start on Roof. The Floors group below marks Roof apart.
    const list = html.slice(0, html.indexOf(">New scene…<"));
    assert.equal((list.match(/>Players here</g) ?? []).length, 1);
    assert.equal((html.match(/aria-label="Move players to Cave"/g) ?? []).length, 1);
    assert.doesNotMatch(html, /aria-label="Move players to Tower"/);
  });

  test("the settings under the list set the floor on screen: Upper's weather changes and Ground's stays", () => {
    const onRoof = draw(world("g"), "r");
    const onGround = draw(world("g"), "g");
    const chosen = (html: string) => /<option value="(\w+)" selected="">/.exec(html.slice(html.indexOf('aria-label="Weather"')))?.[1];
    assert.equal(chosen(onRoof), "snow", "Roof's snow in its Light and weather group");
    assert.equal(chosen(onGround), "rain");
    assert.equal(chosen(draw(world("g"), "u")), "clear", "Upper keeps no weather of its own");
    // The page says which floor the groups set.
    assert.match(onRoof, /The groups below set Roof\. Each floor keeps its own\./);
    assert.doesNotMatch(onGround.replace("The groups below set Ground floor", ""), /The groups below set Roof/);
  });

  test("the Floors group lists the floors top first with where the players stand", () => {
    const html = draw(world("g"), "g");
    const order = ["Roof, Not reached yet", "Upper floor, Not reached yet", "Ground floor, Players here, on screen"].map((name) => html.indexOf(`aria-label="${name}. Open its page"`));
    assert.ok(order.every((at) => at >= 0), order.join());
    assert.ok(order[0]! < order[1]! && order[1]! < order[2]!);
    assert.equal(html.match(/>On screen</g)?.length, 1, "the floor on screen wears the tag, never Shown beside Show to players");
    assert.doesNotMatch(html, />Shown</);
    assert.match(html, /data-floors="group"/);
  });

  test("a scene with one floor shows no list, only the two adds", () => {
    const state = world("cave");
    const html = draw(state, "cave");
    assert.match(html, /Add a floor above/);
    assert.match(html, /Add a floor below/);
    assert.match(html, /Cave has one floor\./);
    assert.doesNotMatch(html, /Open its page/);
  });
});

describe("a room at its limit of scenes", () => {
  /** 20 rows holding `records` scenes, the ones past a row's first as its scene's floors. */
  function rows(records: number): RoomState {
    const scenes: RoomState["scenes"] = {};
    for (let i = 0; i < records; i++) {
      const row = i % 20;
      scenes[`s${i}`] = scene(`s${i}`, { name: `Scene ${row}`, order: row, ...(records > 20 ? { floor: { of: `s${row}`, level: Math.floor(i / 20), name: `Floor ${i}`, height: 10 } } : {}) });
    }
    const state = room({ members: { dm1: member("dm1", "dm") }, scenes });
    state.meta = { ...state.meta, playerSceneId: "s0" };
    return state;
  }
  const offers = (html: string) => ({ add: />New scene…</.test(html), full: html.includes(SCENES_FULL) });

  test("20 scenes whose floors fill the room take no new one, and say why in the button's place", () => {
    const full = draw(rows(LIMITS.scenesPerRoom), "s0");
    assert.equal((full.match(/data-search-page="scene:/g) ?? []).length, 20);
    assert.deepEqual(offers(full), { add: false, full: true });
    assert.match(full, new RegExp(`<div data-search="scenes\\.new"[^>]*>(?:<[^>]+>)*${SCENES_FULL}`), "where the search goes");
    assert.deepEqual(offers(draw(rows(LIMITS.scenesPerRoom - 1), "s0")), { add: true, full: false });
  });
});

describe("New scene, a page of its own", () => {
  test("its button stands at the end of the list, and its form is away while the scene on screen has its settings there", () => {
    const html = draw(world("g"), "g");
    const at = (part: string) => html.indexOf(part);
    assert.ok(at('data-search-page="scene:cave"') < at('data-search="scenes.new"') && at('data-search="scenes.new"') < at('data-floors="group"'), "list, New scene, settings");
    assert.doesNotMatch(html, /Kind of scene/);
    assert.match(html, /<div hidden=""[^>]*>[\s\S]*?Choose files/, "a Universal VTT file's way stays mounted, since its dialog may be making a scene");
  });

  test("a room with no scene opens on it, with neither a list nor settings", () => {
    const empty = { ...world("g"), scenes: {} } as RoomState;
    const html = draw(empty, "g");
    assert.match(html, /aria-label="Kind of scene"/);
    // The list waits hidden before the form, as it does in a room with scenes.
    assert.match(html, /^<div[^>]*><div hidden="">/);
    assert.doesNotMatch(html.slice(html.indexOf("data-new-scene")), /All scenes|data-search="scenes\.new"|data-floors/);
  });
});

describe("what the Scenes panel opens on", () => {
  /** The panel in a room whose DM left New scene so. */
  const after = (left: { open: boolean; name: string }) => {
    const scope = new RoomScope();
    const draft = scope.get(newSceneSlot);
    draft.setState(left);
    draft.getInitialState = draft.getState;
    return draw(world("g"), "g", [], scope);
  };
  const page = (html: string) => html.includes('data-new-scene=""');

  test("New scene's page again once something on it is filled in, or the name would seem gone", () => {
    const html = after({ open: true, name: "Cave of the Owl" });
    assert.ok(page(html));
    assert.match(html, /value="Cave of the Owl"/);
  });

  test("the list and the settings of the scene on screen stay there, hidden, so a map on its way to that scene is not cut off", () => {
    const html = after({ open: true, name: "Cave of the Owl" });
    const form = html.indexOf("data-new-scene");
    const list = html.indexOf('data-search-page="scene:cave"');
    const settings = html.indexOf('data-floors="group"');
    assert.ok(list > 0 && list < form && form < settings, "both are drawn, around the form");
    assert.match(html, /^<div[^>]*><div hidden="">/);
    const before = html.slice(form, settings);
    assert.ok(before.lastIndexOf('<div hidden="">') > before.lastIndexOf("</button>"), "nothing of the settings shows under the form");
    assert.match(html.slice(settings), /Replace map image|Add a map image/, "the row that uploads is among them");
  });

  test("the scenes, when the page was left empty or by Back", () => {
    assert.ok(!page(after({ open: true, name: "" })));
    assert.ok(!page(after({ open: false, name: "Cave of the Owl" })));
  });
});
