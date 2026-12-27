import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { scene } from "#shared/testutil.ts";
import { fogFoldSummary, sceneGroupSummary, sceneRowDetail, sceneSoundSummary } from "./sceneSummary.ts";

/** What each folded group of the scene settings page says (docs/design/design-v1-scenes-reorg.md 3). */
describe("sceneGroupSummary", () => {
  test("Light and weather: the light while party vision is on, then the weather, else Clear", () => {
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true, vision: { on: true, light: "dim" }, weather: { kind: "rain", heavy: true, wind: "strong" } }), "light"), "Dim · Heavy rain · Strong wind");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true, vision: { on: true, light: "bright" } }), "light"), "Bright · Clear");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: false, vision: { on: true, light: "dark" }, weather: { kind: "clear", wind: "strong" } }), "light"), "Dark · Strong wind", "Custom has party vision on");
  });

  test("Light and weather names Time of day with the level it holds", () => {
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true, vision: { on: true, light: "dim", byClock: true }, weather: { kind: "rain", heavy: true, wind: "strong" } }), "light"), "Time of day, Dim · Heavy rain · Strong wind");
  });

  test("Light and weather leaves the light out while party vision is off, since it does nothing then (D-261102-933)", () => {
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true, vision: { on: false, light: "dark" }, weather: { kind: "rain", heavy: true, wind: "strong" } }), "light"), "Heavy rain · Strong wind");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true }), "light"), "Clear");
    assert.equal(sceneGroupSummary(scene("s"), "light"), "Clear");
  });

  test("Fog and vision: Players see's word, with Per player when Sight is, and no light or weather", () => {
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true, vision: { on: true, light: "dark" } }), "players"), "Explore");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true }), "players"), "Reveal by hand");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: false, vision: { on: true, light: "dim" } }), "players"), "Custom");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: false }), "players"), "Everything");
    assert.equal(sceneGroupSummary(scene("s", { fogEnabled: true, vision: { on: true, light: "dark", perPlayer: true }, weather: { kind: "rain", heavy: true } }), "players"), "Explore · Per player");
  });

  const map = { assetId: "a", widthPx: 1000, heightPx: 700, cellPx: 50, originPx: { x: 0, y: 0 } };

  test("Map image: the image's size, with how many phases it has where there are several, or that there is none", () => {
    const phase = (id: string) => ({ id, name: id, assetId: id, widthPx: 1000, heightPx: 700 });
    assert.equal(sceneGroupSummary(scene("s"), "map"), "No map image");
    assert.equal(sceneGroupSummary(scene("s", { map }), "map"), "1000 × 700 px");
    assert.equal(sceneGroupSummary(scene("s", { map, phases: [phase("day")] }), "map"), "1000 × 700 px");
    assert.equal(sceneGroupSummary(scene("s", { map, phases: [phase("day"), phase("night")] }), "map"), "1000 × 700 px · 2 phases");
  });

  test("Grid: its shape, with its pixels on an image, and that its lines are off", () => {
    const { grid } = scene("s");
    assert.equal(sceneGroupSummary(scene("s"), "grid"), "Squares");
    assert.equal(sceneGroupSummary(scene("s", { map }), "grid"), "Squares, 50 px");
    assert.equal(sceneGroupSummary(scene("s", { map, gridShape: "hexRows" }), "grid"), "Hex rows, 50 px");
    assert.equal(sceneGroupSummary(scene("s", { map: { ...map, cellPx: 70.5 }, gridShape: "hexColumns" }), "grid"), "Hex columns, 70.50 px");
    assert.equal(sceneGroupSummary(scene("s", { map, grid: { ...grid, show: false } }), "grid"), "Squares, 50 px · Lines off");
  });

  test("Walls and movement: whether walls block players' moves", () => {
    assert.equal(sceneGroupSummary(scene("s", { blockMovement: true }), "walls"), "Walls block moves");
    assert.equal(sceneGroupSummary(scene("s"), "walls"), "Walls do not block moves");
    assert.equal(sceneGroupSummary(scene("s", { blockMovement: false }), "walls"), "Walls do not block moves");
  });

  test("Size and view: the size in squares, or the whole hexes a hex scene holds, then Isometric when suggested", () => {
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 20, h: 14 } }), "scene"), "20 × 14 squares");
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 20, h: 14 }, suggestedView: "isometric" }), "scene"), "20 × 14 squares · Isometric");
    // 40 × 30 steps hold 40 hexes across in 34 rows, or 45 columns of 30 (shared/rules/hex.ts sceneHexSpan): a hex scene's bounds are steps, not hexes.
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 40, h: 30 }, gridShape: "hexRows" }), "scene"), "40 × 34 hexes");
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 40, h: 30 }, gridShape: "hexColumns", suggestedView: "isometric" }), "scene"), "45 × 30 hexes · Isometric");
  });

  test("Size and view: a hex scene too small to hold a whole hex says so, as its size row's help does, rather than 0 × 0 hexes (DPB-OPUS-04)", () => {
    // 1 × 1 steps hold no whole hex on either shape (shared/rules/hex.ts sceneHexSpan), and 3 × 1 none on hex rows.
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 1, h: 1 }, gridShape: "hexRows" }), "scene"), "No whole hex");
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 3, h: 1 }, gridShape: "hexRows", suggestedView: "isometric" }), "scene"), "No whole hex · Isometric");
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 1, h: 1 }, gridShape: "hexColumns" }), "scene"), "No whole hex");
    assert.equal(sceneGroupSummary(scene("s", { bounds: { w: 1, h: 2 }, gridShape: "hexRows" }), "scene"), "1 × 1 hexes");
  });
});

describe("sceneSoundSummary", () => {
  test("Scene sound: the names it plays, Silent for silence, or None of its own", () => {
    assert.equal(sceneSoundSummary(["Tavern night", "Cave drips"]), "Tavern night, Cave drips");
    assert.equal(sceneSoundSummary(["Tavern night"]), "Tavern night");
    assert.equal(sceneSoundSummary([]), "Silent");
    assert.equal(sceneSoundSummary(null), "None of its own");
  });
});

describe("fogFoldSummary", () => {
  test("the Switches fold says each switch", () => {
    assert.equal(fogFoldSummary(scene("s", { fogEnabled: true, vision: { on: true, light: "dark" } })), "Fog on · Party vision on");
    assert.equal(fogFoldSummary(scene("s")), "Fog off · Party vision off");
    assert.equal(fogFoldSummary(scene("s", { fogEnabled: true })), "Fog on · Party vision off");
  });
});

describe("sceneRowDetail", () => {
  test("the Scenes list's row says a scene's size as Size and view's summary does, on squares, hex rows and hex columns", () => {
    for (const gridShape of [undefined, "hexRows", "hexColumns"] as const) {
      const s = scene("s", { bounds: { w: 30, h: 20 }, fogEnabled: true, ...(gridShape ? { gridShape } : {}) });
      // Squares go unnamed in the row.
      assert.equal(sceneRowDetail(s), `Grid, ${sceneGroupSummary(s, "scene").replace(/ squares$/, "")}, fog on`, gridShape ?? "squares");
    }
    // 30 × 20 steps on hex rows hold 30 hexes across in 22 rows: the row counts hexes, never steps.
    assert.equal(sceneRowDetail(scene("s", { bounds: { w: 30, h: 20 }, gridShape: "hexRows" })), "Grid, 30 × 22 hexes, fog off");
    const map = { assetId: "a", widthPx: 1000, heightPx: 700, cellPx: 50, originPx: { x: 0, y: 0 } };
    assert.equal(sceneRowDetail(scene("s", { map, bounds: { w: 20, h: 14 }, suggestedView: "isometric" })), "Map, 20 × 14, fog off");
    // Too small for a whole hex, mid-line in lower case (review FU35B-OPUS-04).
    assert.equal(sceneRowDetail(scene("s", { bounds: { w: 1, h: 1 }, gridShape: "hexRows" })), "Grid, no whole hex, fog off");
  });
});
