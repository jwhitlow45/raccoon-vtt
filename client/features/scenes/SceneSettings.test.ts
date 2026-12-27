import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Scene } from "#shared/model.ts";
import { member, room, scene, token } from "#shared/testutil.ts";
import { api } from "../../lib/api.ts";
import { scenesFoldsSlot, type ScenesSection } from "../../lib/folds.ts";
import { RoomScope } from "../../state/scope.ts";
import { SCENE_GROUP_ICONS, SCENE_GROUP_LABELS, SCENE_GROUPS } from "./settingsFolds.ts";

/*
 * The scene settings page as it draws its groups
 * (docs/design/design-v1-scenes-reorg.md 3, 12): their order and names, the
 * order inside Light and weather, Scene sound only while the server offers
 * sound files, Fog and vision's "No walls" while folded, and Delete as
 * the page's last section. The folds' store is lib/folds.test.ts's.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { mapImageParts, SceneSettings } = await import("./SceneSettings.tsx");
const sound = await import("../sound/engine/store.ts");

const MAP = { assetId: "a", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
const VIDEO_MAP = { ...MAP, video: { assetId: "v", widthPx: 700, heightPx: 700, container: "webm" as const, video: "vp09.00.40.08", fps: 30, durationMs: 4000, kbps: 900 } };

type Folds = Partial<Record<ScenesSection, boolean>>;
const PHONE: Folds = { floors: false, light: true, sound: false, players: false, map: false, grid: false, walls: false, scene: false };
const ALL_OPEN: Folds = { floors: true, light: true, sound: true, players: true, map: true, grid: true, walls: true, scene: true };

/** The page with the Room's folds set as `folds`, as taps would leave them, whatever this process's storage holds. */
function page(folds: Folds, over: Partial<Scene> = {}, view?: (s: RoomState) => void, alone = false): string {
  const s1 = scene("s1", { name: "Crypt", ...over });
  const state: RoomState = room({ members: { dm1: member("dm1", "dm") } });
  state.scenes.s1 = s1;
  view?.(state);
  const store = createStore(() => ({ view: state, floorView: state, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  const slot = scope.get(scenesFoldsSlot);
  slot.get(0, { clock: false, scenes: true });
  for (const [g, open] of Object.entries(folds)) slot.tap(g as ScenesSection, open);
  return renderToStaticMarkup(
    createElement(RoomScopeProvider, {
      scope,
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: { setTool: () => {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(SceneSettings, { scene: state.scenes.s1!, scenes: alone ? [state.scenes.s1!] : [state.scenes.s1!, scene("s2")], close: () => {} }),
      }),
    }),
  );
}

/** The words of a header, without what a kind draws unseen to keep its room. */
const seen = (html: string): string[] => [...html.replace(/<span aria-hidden="true"[^>]*visibility:hidden[\s\S]*$/, "").matchAll(/data-words=""[^>]*>([^<]*)</g)].map((m) => m[1]!);

type Header = { name: string; open: boolean | null; value: string | null };

/** The page's headers in its order: a fold's name, whether it is open and what it says it holds, and a plain section's name. */
function headers(html: string): Header[] {
  return [...html.matchAll(/<h3[^>]*>(?:<button[^>]*aria-expanded="(true|false)"[^>]*>)?([\s\S]*?)<\/h3>/g)].flatMap((m) => {
    if (!m[1]) return { name: m[2]!.replace(/<[^>]+>/g, ""), open: null, value: null };
    const [name, value] = seen(m[2]!);
    // Fog and vision holds a fold of its own, which is no group of the page.
    return name === undefined ? [] : { name, open: m[1] === "true", value: value ?? null };
  });
}

/** Each header's name and whether it says it is open. */
const headings = (html: string): string[] => headers(html).map((h) => (h.open === null ? h.name : `${h.name} ${h.open ? "open" : "folded"}`));

/** What the group named `name` says it holds, or null while it is open. */
const holds = (html: string, name: string): string | null | undefined => headers(html).find((h) => h.name === name)?.value;

/** What stands in the group named `name`: the part its header folds. */
function groupBox(html: string, name: string): string {
  return divAt(html, html.indexOf("<div", html.indexOf("</h3>", html.indexOf(`>${name}<`))));
}

/** Turns the server's sound switch on for one test, as GET /api/config would. */
async function soundOn(): Promise<void> {
  sound.resetServerRoomSoundForTests();
  const real = api.getConfig;
  api.getConfig = (async () => ({ roomSound: true })) as unknown as typeof api.getConfig;
  await sound.serverRoomSound();
  api.getConfig = real;
}

afterEach(() => sound.resetServerRoomSoundForTests());

describe("the scene settings page's groups (docs/design/design-v1-scenes-reorg.md 3)", () => {
  test("Floors, Light and weather, Scene sound, Fog and vision, Map image, Grid, Walls and movement, then Size and view, each with its icon", () => {
    assert.deepEqual(SCENE_GROUPS, ["floors", "light", "sound", "players", "map", "grid", "walls", "scene"]);
    assert.deepEqual(
      SCENE_GROUPS.map((g) => SCENE_GROUP_LABELS[g]),
      ["Floors", "Light and weather", "Scene sound", "Fog and vision", "Map image", "Grid", "Walls and movement", "Size and view"],
    );
    assert.deepEqual(
      SCENE_GROUPS.map((g) => SCENE_GROUP_ICONS[g]),
      ["floors", "weather", "music", "fogRoom", "image", "grid", "walls", "scenes"],
    );
  });

  test("with the server offering no sound files: the name, Light and weather open, the setup groups folded, then Export, and Delete at the end", () => {
    const html = page(PHONE);
    assert.deepEqual(headings(html), ["This scene", "Floors folded", "Light and weather open", "Fog and vision folded", "Map image folded", "Grid folded", "Walls and movement folded", "Size and view folded", "Export"]);
    assert.ok(html.indexOf("Delete scene") > html.indexOf(">Export<"), "what takes the whole scene away comes last");
    assert.doesNotMatch(html, /What players see|Map and grid|Export as image<\/h3>/);
  });

  test("on an upper floor Delete names the whole scene's loss, and in a room with one scene it says why it cannot go", () => {
    const html = page(PHONE, { floor: { of: "s1", level: 0, name: "Ground floor" } }, (s) => {
      s.scenes.up = scene("up", { floor: { of: "s1", level: 1, name: "Attic", height: 10 } });
    });
    assert.match(html, /Removes every floor with its tokens, drawings, build and fog too\./);
    assert.match(page(PHONE), /Removes its tokens, drawings, build and fog too\./);
    assert.match(page(PHONE, {}, undefined, true), /The last scene cannot be deleted\./);
  });

  test("with sound files offered, Scene sound comes after Light and weather, folded, and says what the scene plays", async () => {
    await soundOn();
    const html = page(PHONE);
    assert.deepEqual(headings(html).slice(2, 5), ["Light and weather open", "Scene sound folded", "Fog and vision folded"]);
    assert.equal(holds(html, "Floors"), "One floor");
    assert.equal(holds(html, "Scene sound"), "None of its own");
    assert.match(html, /Crypt has no sound of its own\./, "the group holds the scene's line, kept drawn while folded");
    assert.equal(holds(page(PHONE, { sound: { music: null, loops: [] } }), "Scene sound"), "Silent");
  });

  test("Light and weather holds the light, then the weather's rows, then where devices decide, all before Fog and vision", () => {
    const html = page(ALL_OPEN, { weather: { kind: "rain", heavy: true, wind: "strong" } });
    const at = (words: string) => html.indexOf(words);
    const order = ["Light and weather", "Light level", "scenes.light.weather", "Strength", "Wind blows toward", "Weather rules on rolls", "Players see it at once", ">Fog and vision<", ">Explore<"];
    for (let i = 1; i < order.length; i++) assert.ok(at(order[i - 1]!) < at(order[i]!) && at(order[i - 1]!) >= 0, `${order[i - 1]} before ${order[i]}`);
    assert.doesNotMatch(html, /aria-expanded="[^"]*"[^>]*>(?:<[^>]+>)*Weather</, "the Weather fold is gone");
    // Inside the group's own box, so the weather folds with it.
    const light = groupBox(html, "Light and weather");
    assert.match(light, /aria-label="Light level"[\s\S]*scenes\.light\.weather[\s\S]*Players see it at once/);
  });

  test("folded, each group says what it holds beside its name, and Light and weather, open everywhere, says nothing", () => {
    const html = page({ ...PHONE, light: false }, { fogEnabled: true, vision: { on: true, light: "dim", perPlayer: true }, weather: { kind: "rain", heavy: true, wind: "strong" } });
    assert.deepEqual(headers(html).flatMap((h) => (h.value === null ? [] : [h.value])), ["One floor", "Dim · Heavy rain · Strong wind", "Explore · Per player", "No map image", "Squares", "Walls do not block moves", "40 × 30 squares"]);
    assert.equal(holds(page(PHONE), "Light and weather"), null, "open, it shows what it holds itself");
  });

  test("Map image holds the image and its phases, and Grid the lines, the shape and the one Square count", () => {
    const html = page(ALL_OPEN, { map: MAP });
    assert.equal((html.match(/>Square count</g) ?? []).length, 1);
    const [image, grid] = [groupBox(html, "Map image"), groupBox(html, "Grid")];
    for (const words of ["Replace map image", ">Map phases<"]) assert.deepEqual([image.includes(words), grid.includes(words)], [true, false], words);
    for (const words of [">Grid lines<", ">Grid color<", ">Grid shape<", ">Line up the grid<", ">Square count<"]) assert.deepEqual([image.includes(words), grid.includes(words)], [false, true], words);
    assert.doesNotMatch(html, /Or count the squares/);
  });

  test("a folded group keeps its settings drawn but hidden, and an open one shows them", () => {
    const bodies = (html: string) => headers(html).flatMap((h) => (h.open === null ? [] : [/^<div[^>]* hidden=""/.test(groupBox(html, h.name)) ? "hidden" : "shown"]));
    assert.deepEqual(bodies(page(PHONE)), ["hidden", "shown", "hidden", "hidden", "hidden", "hidden", "hidden"]);
    assert.deepEqual(bodies(page(ALL_OPEN)), ["shown", "shown", "shown", "shown", "shown", "shown", "shown"]);
  });
});

describe("Fog and vision says No walls while folded (D-261102-932)", () => {
  const explore = { fogEnabled: true, vision: { on: true, light: "dark" as const }, map: MAP };
  const said = (html: string) => holds(html, "Fog and vision");

  test("folded on Explore over a map with no walls, it says so before what it holds", () => {
    assert.equal(said(page(PHONE, explore)), "No walls · Explore");
    assert.equal(said(page(PHONE, { ...explore, vision: { ...explore.vision, perPlayer: true } })), "No walls · Explore · Per player");
  });

  test("open, the warning shows under Players see", () => {
    const html = page(ALL_OPEN, explore);
    assert.equal(said(html), null);
    assert.match(html, /This map has no walls yet, so party vision shows players all of it at once\./);
  });

  test("not where no warning holds: a wall on the map, Reveal by hand, or no map image", () => {
    const walled = page(PHONE, explore, (s) => {
      s.buildChunks = { "s1:0,0": { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: {}, edges: { "3,4,w": { kind: "wall" } } } };
    });
    for (const html of [walled, page(PHONE, { ...explore, vision: { on: false, light: "dark" } }), page(PHONE, { fogEnabled: true, vision: { on: true, light: "dark" } })]) assert.doesNotMatch(said(html)!, /No walls/);
  });
});

describe("Map image's own row", () => {
  type State = Parameters<typeof mapImageParts>[0];
  const at = (over: Partial<State>) => mapImageParts({ playersHere: false, armed: false, busy: false, failed: false, still: false, map: true, video: true, firstFog: false, ...over });

  test("only the players' scene asks first, and while an image uploads there its warning stands with nothing left to cancel", () => {
    assert.deepEqual(at({}), { asks: false, still: true, step: null, status: true, fogHelp: false });
    assert.deepEqual(at({ playersHere: true }).step, null);
    assert.deepEqual(at({ playersHere: true, armed: true }).step, { fog: false, ways: true, cancel: true });
    for (const armed of [false, true]) assert.deepEqual(at({ playersHere: true, armed, busy: true }).step, { fog: false, ways: true, cancel: false });
    assert.equal(at({ busy: true, armed: true }).step, null, "the players elsewhere");
  });

  test("what came of an image is said though the players arrived after the pick, and nothing else skips the question", () => {
    const failed = at({ playersHere: true, failed: true });
    assert.deepEqual([failed.step, failed.status], [null, true], "why it failed stands under the button that asks");
    assert.equal(at({ playersHere: true }).status, false);
    assert.deepEqual(at({ playersHere: true, still: true }).step, { fog: false, ways: false, cancel: true }, "a video's still is asked for under the warning");
  });

  test("the first map's fog is a choice on the players' scene and a line elsewhere, and only an animated map has its still to keep", () => {
    assert.deepEqual(at({ playersHere: true, armed: true, firstFog: true }).step, { fog: true, ways: true, cancel: true });
    assert.equal(at({ map: false, video: false, firstFog: true }).fogHelp, true);
    assert.equal(at({ playersHere: true, firstFog: true }).fogHelp, false);
    assert.equal(at({ video: false }).still, false);
  });

  /** The controls of the Map image row as drawn, by their words. */
  function drawn(html: string): string[] {
    const row = divAt(html, html.lastIndexOf("<div", html.indexOf('aria-label="Map image"')));
    return [...row.matchAll(/<(button|label)[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => seen(m[2]!)[0] ?? m[2]!.replace(/<[^>]+>/g, "").trim());
  }

  test("the players elsewhere: the ways to bring an image at once, the still, then Remove", () => {
    const html = page(ALL_OPEN, { map: VIDEO_MAP }, (s) => {
      s.meta.playerSceneId = "s2";
    });
    assert.deepEqual(drawn(html), ["Replace map image", "Paste an image", "Use the still only", "Remove map image"]);
  });

  test("on the players' scene one button that asks, the still, then Remove", () => {
    assert.deepEqual(drawn(page(ALL_OPEN, { map: VIDEO_MAP })), ["Replace map image…", "Use the still only", "Remove map image"]);
    assert.deepEqual(drawn(page(ALL_OPEN, { map: MAP })), ["Replace map image…", "Remove map image"]);
  });

  test("on a floor of the players' scene it asks where players have the floor, and not on a floor they have not reached (design-v1-floors.md 8.3)", () => {
    const upper = { map: VIDEO_MAP, name: "Tower", floor: { of: "g", level: 1, name: "Upper floor", height: 10 } };
    const tower = (party: boolean) => (s: RoomState) => {
      s.scenes.g = scene("g", { name: "Tower", floor: { of: "g", level: 0, name: "Ground floor" } });
      s.meta.playerSceneId = "g";
      if (party) s.tokens.t1 = token("t1", { sceneId: "s1", kind: "pc", partyVision: true });
    };
    assert.equal(drawn(page(ALL_OPEN, upper, tower(true)))[0], "Replace map image…", "a party member upstairs: players see Upper floor");
    assert.equal(drawn(page(ALL_OPEN, upper, tower(false)))[0], "Replace map image", "not reached: the DM prepares it in private");
  });
});

/** The div that opens at `start`, whole. */
function divAt(html: string, start: number): string {
  assert.ok(start >= 0);
  const tags = /<(\/?)div\b[^>]*>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, tags.lastIndex);
  }
  return html.slice(start);
}
