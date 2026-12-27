import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { TURN_BAND_PX } from "../features/encounter/band.ts";
import { HIDDEN_TOOLS_BUTTON, SETUP_BUTTON, TOOL_ORDER, toolbarButtons } from "../features/toolbarOrder.ts";
import { theme } from "../lib/theme.ts";
import { MAP_MIN } from "./panelWidth.ts";
import {
  CANCEL,
  FINISH,
  fitRow,
  FIRST_LAST_TOOL,
  FLOAT_ROW,
  heldFit,
  lastToolAfter,
  lastToolIn,
  mapWidthOf,
  MERGE_MIN,
  MERGE_MIN_DM,
  mergedEdges,
  mergedRoom,
  MORE_ROOM,
  OPTIONS_ROW,
  optionsArrangement,
  optionsLift,
  PAIR,
  PAIR_MAP_FLOOR,
  PAIR_SECOND,
  PART_DIVIDER,
  pinHolds,
  POPOVER_MIN,
  SLOT_GAP,
  stackedMap,
  toolbarButtonFor,
  toolbarShape,
  toolbarWidth,
  toolPopoverFrame,
  tuckAfter,
  type ArrangementInput,
  type FitSlot,
  type RowFit,
} from "./optionsLayout.ts";

const PLAYER = ["select", "ruler", "area", "draw", "ping"].map((id) => ({ id }));
const PLAYER_NO_DRAW = PLAYER.filter((t) => t.id !== "draw");
const DM = ["select", "ruler", "area", "fog", "draw", "ping", "add-token", "pin", "build", "grid"].map((id) => ({ id }));

/** A window at an interface size with its side insets, as the sweeps of 4.3 use them. */
function at(w: number, h: number, scale: number, side: number, tools: readonly { id: string }[], extra: Partial<ArrangementInput> = {}): ArrangementInput {
  const width = w / scale;
  const wide = width >= 900;
  return { width, height: h / scale, sidePanel: false, safeLeft: side, safeRight: side, safeTop: 0, safeBottom: 0, toolbar: toolbarShape(tools, wide), named: true, dm: tools.some((t) => t.id === "build"), ...extra };
}

function placeOf(input: ArrangementInput): string {
  const p = optionsArrangement(input);
  return `${p.arrangement}, ${Math.round(p.room)}`;
}

describe("where the options stand (4.1, 4.3)", () => {
  test("every row of the worked rooms", () => {
    const rows: [string, ArrangementInput, string, ArrangementInput, string][] = [
      ["844 x 390", at(844, 390, 1, 47, PLAYER), "merged, 358", at(844, 390, 1, 47, DM), "stacked, 734"],
      ["844 x 390 at 130%", at(844, 390, 1.3, 47, PLAYER), "pair, 343", at(844, 390, 1.3, 47, DM), "pair, 343"],
      ["667 x 375", at(667, 375, 1, 0, PLAYER), "merged, 275", at(667, 375, 1, 0, DM), "stacked, 651"],
      ["667 x 375 at 130%", at(667, 375, 1.3, 0, PLAYER), "pair, 301", at(667, 375, 1.3, 0, DM), "pair, 301"],
      ["568 x 320", at(568, 320, 1, 0, PLAYER), "pair, 356", at(568, 320, 1, 0, DM), "pair, 356"],
      ["480 x 320", at(480, 320, 1, 47, PLAYER), "stacked, 370", at(480, 320, 1, 47, DM), "stacked, 370"],
      ["480 x 320 at 130%", at(480, 320, 1.3, 47, PLAYER), "stacked, 259", at(480, 320, 1.3, 47, DM), "stacked, 259"],
      ["932 x 430, side panel hidden", at(932, 430, 1, 59, PLAYER), "merged, 422", at(932, 430, 1, 59, DM), "floating, 622"],
      ["932 x 430, side panel shown", at(932, 430, 1, 59, PLAYER, { sidePanel: true }), "floating, 479", at(932, 430, 1, 59, DM, { sidePanel: true }), "floating, 479"],
      ["932 x 430 at 130%", at(932, 430, 1.3, 59, PLAYER), "pair, 387", at(932, 430, 1.3, 59, DM), "pair, 387"],
      ["1280 x 480, a mouse", at(1280, 480, 1, 0, PLAYER, { named: false }), "merged, 960", at(1280, 480, 1, 0, DM, { named: false }), "merged, 715"],
      ["390 x 844", at(390, 844, 1, 0, PLAYER), "stacked, 374", at(390, 844, 1, 0, DM), "stacked, 374"],
      ["320 x 568", at(320, 568, 1, 0, PLAYER), "stacked, 304", at(320, 568, 1, 0, DM), "stacked, 304"],
      ["820 x 1180", at(820, 1180, 1, 0, PLAYER), "stacked, 804", at(820, 1180, 1, 0, DM), "stacked, 804"],
      ["390 x 844 at 130%", at(390, 844, 1.3, 0, PLAYER), "stacked, 284", at(390, 844, 1.3, 0, DM), "stacked, 284"],
      ["320 x 568 at 130%", at(320, 568, 1.3, 0, PLAYER), "stacked, 230", at(320, 568, 1.3, 0, DM), "stacked, 230"],
      ["820 x 1180 at 130%", at(820, 1180, 1.3, 0, PLAYER), "stacked, 615", at(820, 1180, 1.3, 0, DM), "stacked, 615"],
      ["1280 x 800", at(1280, 800, 1, 0, PLAYER, { sidePanel: true }), "floating, 622", at(1280, 800, 1, 0, DM, { sidePanel: true }), "floating, 622"],
      ["1180 x 820", at(1180, 820, 1, 0, PLAYER, { sidePanel: true }), "floating, 622", at(1180, 820, 1, 0, DM, { sidePanel: true }), "floating, 622"],
      ["1280 x 800 at 130%", at(1280, 800, 1.3, 0, PLAYER, { sidePanel: true }), "floating, 591", at(1280, 800, 1.3, 0, DM, { sidePanel: true }), "floating, 591"],
    ];
    for (const [name, player, p, dm, d] of rows) {
      assert.equal(placeOf(player), p, `${name}, a player`);
      assert.equal(placeOf(dm), d, `${name}, the DM`);
    }
  });

  test("the merged rooms that fall short: 163 for a player at 844 x 390 at 130%, 233 for a DM at 844 x 390, 117 at 932 x 430", () => {
    const merged = (input: ArrangementInput) => Math.round(mergedRoom(input, input.toolbar));
    assert.equal(merged(at(844, 390, 1.3, 47, PLAYER)), 163);
    assert.equal(merged(at(844, 390, 1, 47, DM)), 233);
    assert.equal(merged(at(667, 375, 1, 0, DM)), 150);
    assert.equal(merged(at(480, 320, 1, 47, PLAYER)), -6);
    assert.equal(Math.round(mergedRoom(at(480, 320, 1, 47, PLAYER), PAIR)), 174);
    assert.equal(Math.round(mergedRoom(at(480, 320, 1.3, 47, PLAYER), PAIR)), 63);
    assert.equal(merged(at(932, 430, 1, 59, DM)), 117);
    assert.equal(merged(at(932, 430, 1, 59, PLAYER, { sidePanel: true })), 186);
    assert.equal(merged(at(932, 430, 1.3, 59, PLAYER)), 207);
    assert.equal(merged(at(568, 320, 1, 0, PLAYER)), 176);
    assert.equal(merged(at(667, 375, 1.3, 0, PLAYER)), 121);
  });

  test("the floor is Area's set while an area is placed from a creature, the widest of any player's tool, as the kit draws it", () => {
    // A value chip (features/measure/controls.tsx chipLook): its 1 px borders, 12 px before its content, 6 px after, a 4 px gap and the 16 px caret.
    const chip = (content: number) => 2 * theme.line.border + theme.space(3) + theme.space(1.5) + theme.space(1) + theme.icon.sm + content;
    // "Eraser", the widest drawing tool's name, at 14 px weight 600 as Chrome draws it in Inter: the tool chip measures 83.5 in the dev room.
    const eraser = 43.5;
    const draw = chip(eraser) + SLOT_GAP + chip(theme.layout.options.disk) + SLOT_GAP + chip(theme.icon.lg) + MORE_ROOM;
    // From's square, the shape's glyph, Cancel's cross and Place, whose words are 37.2 at 14 px weight 600.
    const place = 37.2 + 2 * (theme.space(3) + theme.line.border);
    const area = theme.touch + SLOT_GAP + chip(theme.icon.md) + SLOT_GAP + theme.touch + SLOT_GAP + place + MORE_ROOM;
    assert.equal(MERGE_MIN, Math.ceil(Math.max(draw, area)));
    assert.ok(area > draw, `${area} and ${draw}`);
  });

  test("the DM's floor is the narrowest pair room a phone gives: under it a DM takes a row of its own, or the pair where that row leaves the map too short", () => {
    assert.equal(MERGE_MIN_DM, 301);
    // Sideways Android phones whose whole DM toolbar would leave 283 and 279 px.
    assert.equal(placeOf(at(800, 360, 1, 0, DM)), "stacked, 784");
    assert.equal(placeOf(at(915, 412, 1.15, 0, DM)), "stacked, 780");
    assert.equal(placeOf(at(740, 360, 0.85, 0, DM)), "merged, 354");
    assert.equal(placeOf(at(667, 375, 1.3, 0, DM)), "pair, 301", "the narrowest pair room holds");
    // A 568 px phone at 115%: the pair's 282 is under the DM's floor, not a player's.
    assert.equal(placeOf(at(568, 320, 1.15, 0, DM)), "stacked, 478");
    assert.equal(placeOf(at(568, 320, 1.15, 0, PLAYER)), "pair, 282");
    assert.equal(placeOf(at(800, 360, 1, 0, PLAYER)), "merged, 408");
  });

  test("a room one under the floor falls back and one at the floor merges", () => {
    // 844 x 390 for a player has 358: widen the left inset until the room is exactly the floor, then one more px.
    const base = at(844, 390, 1, 47, PLAYER);
    const exact = { ...base, safeLeft: base.safeLeft + (358 - MERGE_MIN) };
    assert.equal(optionsArrangement(exact).arrangement, "merged");
    assert.equal(optionsArrangement(exact).room, MERGE_MIN);
    const short = { ...exact, safeLeft: exact.safeLeft + 1 };
    assert.equal(optionsArrangement(short).arrangement, "stacked", "one under the floor falls back to a row of its own");
    // 331 px tall, where that row would leave the map one under PAIR_MAP_FLOOR.
    assert.equal(optionsArrangement({ ...short, height: 331 }).arrangement, "pair", "or to the pair, whose room is larger");
  });

  test("a layout 499 tall merges and 500 does not, and a square one never does", () => {
    assert.equal(optionsArrangement({ ...at(844, 499, 1, 47, PLAYER) }).arrangement, "merged");
    assert.equal(optionsArrangement({ ...at(844, 500, 1, 47, PLAYER) }).arrangement, "stacked");
    assert.equal(optionsArrangement({ ...at(480, 480, 1, 0, PLAYER) }).arrangement, "stacked");
  });

  test("the side panel shown takes its width and the right inset, and Panels leaves the toolbar", () => {
    const hidden = mergedRoom(at(932, 430, 1, 59, PLAYER), PAIR);
    const shown = mergedRoom(at(932, 430, 1, 59, PLAYER, { sidePanel: true }), PAIR);
    // 360 for the panel, 59 back from the right inset and 65 back from Panels.
    assert.equal(hidden - shown, 360 - 59 - 65);
  });

  test("the map's width is the layout less the side panel at its drawn width, the default when none is given (docs/design/design-v1-panel-size.md 3)", () => {
    assert.equal(mapWidthOf({ width: 1440, sidePanel: true }), 1080);
    assert.equal(mapWidthOf({ width: 1440, sidePanel: true, panelWidth: 640 }), 800);
    assert.equal(mapWidthOf({ width: 1440, sidePanel: false, panelWidth: 640 }), 1440, "a hidden panel takes nothing");
    const narrow = mergedRoom(at(1440, 900, 1, 0, DM, { sidePanel: true, panelWidth: 500, named: false }), PAIR);
    const wide = mergedRoom(at(1440, 900, 1, 0, DM, { sidePanel: true, named: false }), PAIR);
    assert.equal(wide - narrow, 140, "the options' room follows the drawn width");
  });

  test("the DM's widest mouse toolbar, every tool there is, fits a 600 px map with its padding: the side panel's bound (pages/panelWidth.ts MAP_MIN)", () => {
    const every = Object.keys(TOOL_ORDER).map((id) => ({ id }));
    const bar = toolbarWidth(toolbarShape(every, true), false) + 2 * theme.space(1);
    assert.ok(bar <= MAP_MIN, `the toolbar takes ${bar} px: move the bound, or the toolbar runs under the panel`);
  });

  test("the row's element stands 6 px after the last tool and 8 px before Panels, and its controls have the room", () => {
    const input = at(844, 390, 1, 47, PLAYER);
    const edges = mergedEdges(input, input.toolbar);
    // 4 px of padding, five 56 px tools and their gaps, then 6 px.
    assert.deepEqual(edges, { left: 4 + 296 + 6, right: 4 + 65 + 8 });
    // Less its 1 px divider and 8 px padding, the element holds the room.
    assert.equal(844 - 47 - 47 - edges.left - edges.right - 1 - 8, optionsArrangement(input).room);
    const shown = at(932, 430, 1, 59, PLAYER, { sidePanel: true });
    assert.equal(mergedEdges(shown, PAIR).right, 4 + 8, "no Panels beside the side panel");
  });

  test("labelled buttons are 56 px and a mouse's icons 44", () => {
    const named = optionsArrangement(at(1280, 480, 1, 0, PLAYER)).room;
    const icons = optionsArrangement(at(1280, 480, 1, 0, PLAYER, { named: false })).room;
    // Five tools and Panels, each 12 px narrower.
    assert.equal(icons - named, 6 * 12);
  });

  test("a DM's phone toolbar groups the setup tools behind Setup, a computer's keeps all ten, and a player's has no divider", () => {
    assert.deepEqual(toolbarShape(DM, false), { buttons: 7, divider: true });
    assert.deepEqual(toolbarShape(DM, true), { buttons: 10, divider: true });
    assert.deepEqual(toolbarShape(PLAYER, false), { buttons: 5, divider: false });
    assert.deepEqual(toolbarShape(PLAYER, true), { buttons: 5, divider: false });
  });

  test("Hidden tools counts as a button wherever it stands, so the options row's fit stays right (docs/design/design-v1-features.md 6)", () => {
    assert.deepEqual(toolbarShape(DM, true, { play: 1, setup: 1 }), { buttons: 11, divider: true });
    assert.deepEqual(toolbarShape(DM, false, { play: 1, setup: 0 }), { buttons: 8, divider: true });
    assert.deepEqual(toolbarShape(DM, false, { play: 0, setup: 3 }), { buttons: 7, divider: true }, "a setup tool's Show stands in Setup's menu");
    assert.deepEqual(toolbarShape(PLAYER, false, { play: 1, setup: 0 }), { buttons: 6, divider: false });
  });

  test("a player without Draw has one button fewer, 60 px more room, and can merge where five tools could not", () => {
    const five = optionsArrangement(at(844, 390, 1.3, 47, PLAYER));
    const four = optionsArrangement(at(844, 390, 1.3, 47, PLAYER_NO_DRAW));
    assert.equal(five.arrangement, "pair");
    assert.equal(Math.round(optionsArrangement(at(844, 390, 1, 47, PLAYER_NO_DRAW)).room - optionsArrangement(at(844, 390, 1, 47, PLAYER)).room), 60);
    assert.equal(four.arrangement, "pair", "163 + 60 is still under 256");
    assert.equal(optionsArrangement(at(667, 375, 1, 0, PLAYER_NO_DRAW)).room, 335);
  });
});

// ------------------------------------------------------------ the fit

function slot(id: string, priority: number, full: number, extra: Partial<FitSlot> = {}): FitSlot {
  return { id, priority, full, ...extra };
}

function ids(fit: RowFit): string {
  return fit.row.map((p) => (p.form === "full" ? p.id : `${p.id}:${p.form}`)).join(" ") + (fit.hasMore ? " …" : "");
}

/** The DM's whole toolbar, every tool there is. */
const DM_ALL = Object.keys(TOOL_ORDER).map((id) => ({ id }));

describe("the pair only where a row of its own would leave the map too short (PAIR_MAP_FLOOR)", () => {
  test("the stacked map is the height less the insets, the bars, the row and a fight's band", () => {
    const phone = { width: 700, height: 400, safeTop: 5, safeBottom: 21 };
    assert.equal(OPTIONS_ROW, 53);
    assert.equal(FLOAT_ROW, 60);
    assert.equal(stackedMap(phone, false), 400 - 5 - 21 - 53 - 60 - OPTIONS_ROW);
    assert.equal(stackedMap(phone, true), stackedMap(phone, false) - TURN_BAND_PX);
    assert.equal(stackedMap({ ...phone, width: 899 }, false), stackedMap(phone, false));
    assert.equal(stackedMap({ ...phone, width: 900 }, false), 400 - 5 - 21 - 53 - 60 - FLOAT_ROW, "a wide layout's row floats, with its gap above the toolbar");
  });

  test("the floor is the pair's own map at 844 x 390 at 130% with its insets", () => {
    const phone = at(844, 390, 1.3, 47, DM_ALL, { safeBottom: 21 });
    assert.equal(optionsArrangement(phone).arrangement, "pair");
    // The pair takes no row, so its map is the height less the insets and the bars.
    assert.equal(phone.height - phone.safeTop - phone.safeBottom - 53 - 60, PAIR_MAP_FLOOR);
  });

  test("a DM's real windows at 200% keep every tool, but for the two that would leave the map under the floor", () => {
    const rows: [number, number, string, number, number][] = [
      [1440, 900, "stacked", 284, 236],
      [1440, 790, "stacked", 229, 181],
      [1440, 720, "stacked", 194, 146],
      [1536, 730, "stacked", 199, 151],
      [1180, 740, "stacked", 204, 156],
      [1366, 657, "pair", 162.5, 114.5],
      [1280, 610, "pair", 139, 91],
    ];
    for (const [w, h, arrangement, calm, fight] of rows) {
      const input = at(w, h, 2, 0, DM_ALL);
      assert.equal(optionsArrangement(input).arrangement, arrangement, `${w} x ${h}`);
      assert.equal(stackedMap(input, false), calm, `${w} x ${h}, the map`);
      assert.equal(stackedMap(input, true), fight, `${w} x ${h}, the map in a fight with the band`);
    }
    // A 1920 x 1080 monitor's maximized browser shows every tool either way: the options stand in the toolbar's row while the side panel is hidden, and float above it while it shows.
    const monitor = at(1920, 970, 2, 0, DM_ALL, { named: false });
    assert.equal(placeOf(monitor), "merged, 347");
    assert.equal(optionsArrangement({ ...monitor, sidePanel: true }).arrangement, "floating");
  });

  test("at 150% a 1366 x 768 laptop's window floats every tool, a 1280 x 720 one merges and an iPad's Safari stacks", () => {
    assert.equal(optionsArrangement(at(1366, 657, 1.5, 0, DM_ALL, { sidePanel: true, named: false })).arrangement, "floating");
    assert.equal(optionsArrangement(at(1280, 610, 1.5, 0, DM_ALL)).arrangement, "merged");
    assert.equal(optionsArrangement(at(1180, 740, 1.5, 0, DM_ALL)).arrangement, "stacked");
  });

  test("the threshold: 332 px stacks and 339 px floats, less the insets", () => {
    const narrow = (height: number, extra: Partial<ArrangementInput> = {}) => optionsArrangement(at(720, height, 1, 0, DM_ALL, extra)).arrangement;
    assert.equal(narrow(331), "pair");
    assert.equal(narrow(332), "stacked");
    assert.equal(narrow(332, { safeBottom: 1 }), "pair", "the bottom inset counts");
    assert.equal(narrow(332, { safeTop: 1 }), "pair", "the top inset counts");
    assert.equal(narrow(353, { safeBottom: 21 }), "stacked");
    const wide = (height: number) => optionsArrangement(at(960, height, 1, 0, DM_ALL, { named: false, sidePanel: true })).arrangement;
    assert.equal(wide(338), "pair");
    assert.equal(wide(339), "floating");
    assert.equal(wide(332), "pair", "a stacked row's height would leave 166, and the floating row leaves 159");
  });

  test("a mouse's short sideways window is arranged for icons alone, since a row counted with names would hide the DM's tools behind the pair at 960 x 332", () => {
    const mouse = (width: number, height: number, named: boolean) => optionsArrangement(at(width, height, 1, 0, DM_ALL, { named })).arrangement;
    assert.equal(mouse(960, 332, false), "merged");
    assert.equal(mouse(960, 332, true), "pair");
    // Where the toolbar floats, the only place a mouse gets names, counting them changes nothing.
    for (const [width, height] of [[900, 700], [1024, 768], [1440, 900]] as const) {
      for (const sidePanel of [false, true]) {
        const input = at(width, height, 1, 0, DM_ALL, { sidePanel });
        assert.deepEqual(optionsArrangement({ ...input, named: true }), optionsArrangement({ ...input, named: false }), `${width} x ${height}`);
        assert.equal(optionsArrangement(input).arrangement, "floating");
      }
    }
  });

  test("sideways phones at 85% to 130%, with their insets, the side panel hidden and shown", () => {
    // Each phone, then the DM's arrangement, the DM's beside a shown side panel, a player's and a player's beside it. The wide columns are "-" under 900 px.
    type Row = [w: number, h: number, dm: string, dmPanel: string, player: string, playerPanel: string];
    const INSETS: Record<string, [side: number, bottom: number]> = { "844x390": [47, 21], "852x393": [59, 21], "896x414": [48, 21], "926x428": [47, 21], "932x430": [59, 21] };
    const at85: Row[] = [
      [568, 320, "stacked", "-", "merged", "-"],
      [667, 375, "stacked", "-", "merged", "-"],
      [740, 360, "merged", "-", "merged", "-"],
      [780, 360, "floating", "floating", "merged", "floating"],
      [800, 360, "floating", "floating", "merged", "floating"],
      [844, 390, "floating", "floating", "merged", "floating"],
      [852, 393, "floating", "floating", "merged", "floating"],
      [869, 412, "floating", "floating", "merged", "merged"],
      [892, 412, "floating", "floating", "merged", "merged"],
      [896, 414, "floating", "floating", "merged", "merged"],
      [915, 412, "merged", "floating", "merged", "merged"],
      [926, 428, "floating", "floating", "floating", "floating"],
      [932, 430, "floating", "floating", "floating", "floating"],
    ];
    const at100: Row[] = [
      [568, 320, "pair", "-", "pair", "-"],
      [667, 375, "stacked", "-", "merged", "-"],
      [740, 360, "stacked", "-", "merged", "-"],
      [780, 360, "stacked", "-", "merged", "-"],
      [800, 360, "stacked", "-", "merged", "-"],
      [844, 390, "stacked", "-", "merged", "-"],
      [852, 393, "stacked", "-", "merged", "-"],
      [869, 412, "merged", "-", "merged", "-"],
      [892, 412, "merged", "-", "merged", "-"],
      [896, 414, "stacked", "-", "merged", "-"],
      [915, 412, "floating", "floating", "merged", "floating"],
      [926, 428, "floating", "floating", "merged", "floating"],
      [932, 430, "floating", "floating", "merged", "floating"],
    ];
    const at115: Row[] = [
      [568, 320, "stacked", "-", "pair", "-"],
      [667, 375, "pair", "-", "pair", "-"],
      [740, 360, "pair", "-", "pair", "-"],
      [780, 360, "pair", "-", "merged", "-"],
      [800, 360, "pair", "-", "merged", "-"],
      [844, 390, "pair", "-", "pair", "-"],
      [852, 393, "pair", "-", "pair", "-"],
      [869, 412, "stacked", "-", "merged", "-"],
      [892, 412, "stacked", "-", "merged", "-"],
      [896, 414, "stacked", "-", "merged", "-"],
      [915, 412, "stacked", "-", "merged", "-"],
      [926, 428, "stacked", "-", "merged", "-"],
      [932, 430, "stacked", "-", "merged", "-"],
    ];
    const at130: Row[] = [
      [568, 320, "stacked", "-", "stacked", "-"],
      [667, 375, "pair", "-", "pair", "-"],
      [740, 360, "pair", "-", "pair", "-"],
      [780, 360, "pair", "-", "pair", "-"],
      [800, 360, "pair", "-", "pair", "-"],
      [844, 390, "pair", "-", "pair", "-"],
      [852, 393, "pair", "-", "pair", "-"],
      [869, 412, "pair", "-", "merged", "-"],
      [892, 412, "pair", "-", "merged", "-"],
      [896, 414, "pair", "-", "pair", "-"],
      [915, 412, "pair", "-", "merged", "-"],
      [926, 428, "pair", "-", "pair", "-"],
      [932, 430, "pair", "-", "pair", "-"],
    ];
    for (const [scale, rows] of [[0.85, at85], [1, at100], [1.15, at115], [1.3, at130]] as const) {
      for (const [w, h, ...expected] of rows) {
        const [side, bottom] = INSETS[`${w}x${h}`] ?? [0, 0];
        const place = (tools: readonly { id: string }[], sidePanel: boolean) => (sidePanel && w / scale < 900 ? "-" : optionsArrangement(at(w, h, scale, side, tools, { safeBottom: bottom, sidePanel })).arrangement);
        assert.deepEqual([place(DM_ALL, false), place(DM_ALL, true), place(PLAYER, false), place(PLAYER, true)], expected, `${w} x ${h} at ${scale * 100}%`);
      }
    }
  });
});

describe("the fit (6.3)", () => {
  test("everything fits in its full form: no ⋯", () => {
    const fit = fitRow({ room: 200, slots: [slot("a", 1, 60), slot("b", 2, 60), slot("c", 3, 60)], alwaysMore: false, pins: [] });
    assert.equal(ids(fit), "a b c");
    assert.deepEqual(fit.more, []);
  });

  test("everything fits once compact forms are taken, lowest priority first: the DM's Ruler keeps its kept rulers' chip in short words at 374, and Clear's eraser alone at 344", () => {
    // The DM's Ruler row with two kept rulers, as Inter draws it in the dev room: Shared and Clear with their icons, "Kept rulers (2)" or "Kept (2)", and Clear's eraser alone at 44.
    const slots = [slot("shared", 1, 98), slot("keep", 2, 60.6), slot("clear", 2, 86, { compact: 44 }), slot("kept", 3, 146, { compact: 94 })];
    assert.equal(ids(fitRow({ room: 403, slots, alwaysMore: false, pins: [] })), "shared keep clear kept");
    assert.equal(ids(fitRow({ room: 374, slots, alwaysMore: false, pins: [] })), "shared keep clear kept:compact");
    assert.equal(ids(fitRow({ room: 358, slots, alwaysMore: false, pins: [] })), "shared keep clear kept:compact");
    // At 344, a 360 px phone's row, and 343, the pair at 130%, the short words leave the row 7 or 8 px over: Clear's eraser alone takes the row to 308.6, so nothing waits.
    for (const room of [344, 343]) {
      const fit = fitRow({ room, slots, alwaysMore: false, pins: [] });
      assert.equal(ids(fit), "shared keep clear:compact kept:compact", `at ${room}`);
      assert.deepEqual(fit.more, [], `at ${room}`);
    }
  });

  test("the DM's Ruler with Measure and kept rulers keeps all five at 344, a 360 px phone's row, with Measure's short words (MV-360)", () => {
    // As Inter draws them in the dev room: Measure's chip 73.2 px with "Line" or "Walk", where "Straight" or "Walking" took 94.2, and "Kept (2)" 94, "Kept (12)" 100.4.
    const row = (measure: number, kept: number) => [slot("shared", 1, 98, { compact: 44 }), slot("measure", 4, 163.6, { compact: measure }), slot("keep", 2, 60.6), slot("clear", 2, 86, { compact: 44 }), slot("kept", 3, 146, { compact: kept })];
    for (const kept of [94, 100.4]) {
      const fit = fitRow({ room: 344, slots: row(73.2, kept), alwaysMore: false, pins: [] });
      assert.equal(ids(fit), "shared:compact measure:compact keep clear:compact kept:compact", `with the kept chip at ${kept}`);
      assert.deepEqual(fit.more, []);
    }
    assert.notDeepEqual(fitRow({ room: 344, slots: row(94.2, 94), alwaysMore: false, pins: [] }).more, [], "the whole words left the row over");
  });

  test("content always in ⋯ skips the first pass and keeps ⋯", () => {
    const fit = fitRow({ room: 200, slots: [slot("a", 1, 60), slot("b", 2, 60)], alwaysMore: true, pins: [] });
    assert.equal(ids(fit), "a b …");
    assert.deepEqual(fit.more, []);
  });

  test("by priority, ties in display order, and a smaller slot later in the order fits after a larger one waited", () => {
    // Room 200 less ⋯'s 48 leaves 152.
    const slots = [slot("big", 2, 100), slot("first", 1, 60), slot("small", 3, 40), slot("tie", 2, 60)];
    const fit = fitRow({ room: 200, slots, alwaysMore: false, pins: [] });
    // first (60), then the priority 2 slots in display order: big (100) does not fit beside it, tie (60) does, then small (40) does not.
    assert.equal(ids(fit), "first tie …");
    assert.deepEqual(fit.more, ["big", "small"], "tie, later and smaller, fits after big waited");
  });

  test("in the second pass compact forms are taken one at a time, lowest priority and last first, only while a priority-1 slot waits", () => {
    const slots = [slot("p1a", 1, 100), slot("p1b", 1, 100, { compact: 50 }), slot("p2", 2, 80, { compact: 40 }), slot("p3", 3, 80, { compact: 40 })];
    // All four compact need 242, so the first pass fails at 230. Less ⋯ that leaves 182: the two priority-1 slots need 204, so compact forms are taken: p3 first, then p2, then p1b.
    const fit = fitRow({ room: 230, slots, alwaysMore: false, pins: [] });
    assert.equal(ids(fit), "p1a p1b:compact …");
    assert.deepEqual(fit.more, ["p2", "p3"], "p3 and p2 took their compact forms first and still wait");
    // A waiting slot of priority 2 never makes another compact.
    const two = fitRow({ room: 248, slots: [slot("p1", 1, 150), slot("p2", 2, 100), slot("p3", 3, 40, { compact: 20 })], alwaysMore: false, pins: [] });
    assert.equal(ids(two), "p1 p3 …");
    assert.deepEqual(two.more, ["p2"]);
  });

  test("a priority-1 slot waits in ⋯ when nothing more compacts, leading it", () => {
    const fit = fitRow({ room: 200, slots: [slot("mode", 1, 120), slot("height", 1, 140), slot("undo", 2, 44)], alwaysMore: true, pins: [] });
    assert.equal(ids(fit), "mode …");
    assert.deepEqual(fit.more, ["height", "undo"]);
  });

  test("a slot waits in its chip's popover, and the chip shows its value where the row holds it", () => {
    // Area's placing row as Inter draws it in the dev room: the shape chip at its widest value, Emanation, and "Emanation 1,000 ft" with the size.
    const slots = [
      slot("shape", 1, 111.4, { compact: 60, glyph: 135.4, hosts: { id: "size", words: 166, glyph: 190 } }),
      slot("size", 3, 149.9, { home: "shape" }),
      slot("spell", 5, 96, { home: "shape", max: 170 }),
      slot("shared", 4, 161.7),
      slot("cancel", CANCEL, 71, { compact: theme.touch }),
      slot("place", FINISH, 63.2),
    ];
    const roomy = fitRow({ room: 622, slots, alwaysMore: true, pins: [] });
    assert.equal(ids(roomy), "shape size shared cancel place …", "a computer's row, the spell in the shape popover");
    assert.deepEqual(roomy.homes, { shape: ["spell"] });
    const stacked = fitRow({ room: 374, slots, alwaysMore: true, pins: [] });
    assert.equal(ids(stacked), "shape:hosts cancel place …", "Sphere 20 ft, where the glyph does not fit too");
    assert.deepEqual(stacked.homes, { shape: ["size", "spell"] });
    assert.deepEqual(stacked.more, ["shared"]);
    const pair = fitRow({ room: 343, slots, alwaysMore: true, pins: [] });
    assert.equal(ids(pair), "shape:glyph cancel place …", "the value only where it fits, and the glyph from what is left");
  });

  test("what ends a task never waits: settings give up their words, then Cancel its own, and then a setting waits", () => {
    const slots = [slot("shape", 1, 110, { compact: 60 }), slot("undo", 2, 48), slot("cancel", CANCEL, 70, { compact: 44 }), slot("place", FINISH, 60)];
    const at = (room: number) => ids(fitRow({ room: room + MORE_ROOM, slots, alwaysMore: true, pins: [] }));
    assert.equal(at(300), "shape undo cancel place …");
    assert.equal(at(299), "shape cancel place …");
    assert.equal(at(247), "shape:compact cancel place …");
    assert.equal(at(198), "shape:compact cancel place …");
    assert.equal(at(197), "shape:compact cancel:compact place …");
    assert.equal(at(172), "shape:compact cancel:compact place …");
    // Not even the shape's glyph fits, so it waits, and Cancel has its word again.
    assert.equal(at(155), "cancel place …");
    assert.equal(at(134), "cancel place …");
    assert.equal(at(108), "cancel:compact place …");
    // An ordinary priority 2 shortens nothing.
    assert.equal(ids(fitRow({ room: 230 + MORE_ROOM, slots: slots.map((s) => (s.id === "cancel" ? { ...s, priority: 2 } : s)), alwaysMore: true, pins: [] })), "shape undo place …");
  });

  test("of two settings that do not both fit beside a task's ends, the one that yields waits, whatever their order", () => {
    const setting = (id: string, extra: Partial<FitSlot> = {}) => slot(id, 1, 100, { compact: 50, ...extra });
    const ends = [slot("cancel", CANCEL, 70, { compact: 44 }), slot("place", FINISH, 60)];
    const row = (slots: FitSlot[], pins: string[] = []) => ids(fitRow({ room: 170 + MORE_ROOM, slots: [...slots, ...ends], alwaysMore: true, pins }));
    assert.equal(row([setting("from", { yields: true }), setting("shape")]), "shape:compact cancel:compact place …");
    assert.equal(row([setting("shape"), setting("from", { yields: true })]), "shape:compact cancel:compact place …");
    assert.equal(row([setting("from"), setting("shape")]), "from:compact cancel:compact place …", "without it the first stays");
    // Focus holds it in the row all the same.
    assert.equal(row([setting("from", { yields: true }), setting("shape")], ["from"]), "from:compact cancel:compact place …");
  });

  test("a slot that gave up its words gets them back where another's leave room for them", () => {
    // c gives up its words first and b after it, whose 10 px leave room for c's.
    const slots = [slot("a", 1, 60, { compact: 40 }), slot("b", 1, 90, { compact: 80 }), slot("c", 1, 50, { compact: 45 })];
    assert.equal(ids(fitRow({ room: 200 + MORE_ROOM, slots, alwaysMore: true, pins: [] })), "a b:compact c …");
  });

  test("a flexible field fits at its least and grows into the rest, up to its own width", () => {
    const slots = [slot("a", 1, 100), slot("field", 1, 96, { max: 200 })];
    assert.equal(fitRow({ room: 250, slots, alwaysMore: false, pins: [] }).row[1]?.width, 250 - 100 - SLOT_GAP);
    assert.equal(fitRow({ room: 400, slots, alwaysMore: false, pins: [] }).row[1]?.width, 200);
    assert.equal(fitRow({ room: 200, slots, alwaysMore: false, pins: [] }).row[1]?.width, 96);
  });

  test("the field a task types in shrinks before its Cancel would wait, and grows into what the cross leaves", () => {
    // Draw's text as Inter draws it: focus pins the field.
    const slots = [slot("text", 1, theme.layout.options.field, { max: 200, shrinks: theme.layout.options.fieldTight }), slot("cancel", CANCEL, 71, { compact: theme.touch }), slot("add", FINISH, 53.4)];
    const fit = (room: number) => fitRow({ room, slots, alwaysMore: true, pins: ["text"] });
    const text = (room: number) => Math.round(fit(room).row[0]!.width);
    assert.equal(ids(fit(284)), "text cancel add …");
    assert.equal(text(284), 104);
    assert.equal(ids(fit(268)), "text:compact cancel add …", "its word stays while the field can give");
    assert.equal(text(268), 88);
    assert.equal(ids(fit(230)), "text:compact cancel:compact add …", "a 320 px phone at 130%");
    assert.equal(text(230), 77);
    // The hold keeps it at the width it had, and it gives back what it grew before the hold gives way.
    const held = (room: number) => heldFit(fit(230), { room, slots, alwaysMore: true, pins: ["text"] }, false);
    assert.equal(Math.round(held(230).row[0]!.width), 77);
    assert.equal(Math.round(held(227).row[0]!.width), 74);
  });

  test("a compact form that is drawn never grows, though its full form is flexible: a bin gives up its clear room, not its size", () => {
    const slots = [slot("mode", 1, 100), slot("delete", 1, 80, { compact: 44, max: 100 })];
    assert.equal(fitRow({ room: 160 + MORE_ROOM, slots, alwaysMore: true, pins: [] }).row[1]?.width, 44);
  });

  test("a chip in its words form gains its glyph from the room left, never at the cost of a control", () => {
    const slots = [slot("shape", 2, 80, { compact: 44, glyph: 106 }), slot("undo", 3, 62)];
    assert.equal(ids(fitRow({ room: 172, slots, alwaysMore: false, pins: [] })), "shape:glyph undo");
    assert.equal(ids(fitRow({ room: 150, slots, alwaysMore: false, pins: [] })), "shape undo");
    // A waiting slot comes back in its compact form where the row holds that much.
    const back = fitRow({ room: 200, slots: [slot("a", 1, 100), slot("chip", 2, 80, { compact: 44 })], alwaysMore: true, pins: [] });
    assert.equal(ids(back), "a chip:compact …");
  });

  test("a line stands before another part's first inline slot", () => {
    const slots = [slot("mode", 1, 100), slot("tint", 2, 60, { part: "stamp" })];
    assert.equal(ids(fitRow({ room: 100 + SLOT_GAP + PART_DIVIDER + 60, slots, alwaysMore: false, pins: [] })), "mode tint");
    assert.equal(ids(fitRow({ room: 100 + SLOT_GAP + 60, slots, alwaysMore: false, pins: [] })).includes("tint"), false, "the line takes its room");
  });

  test("pins go inline first, and a pin the room cannot hold beside ⋯ breaks", () => {
    const slots = [slot("a", 1, 100), slot("b", 1, 100), slot("focused", 4, 60)];
    const fit = fitRow({ room: 260, slots, alwaysMore: true, pins: ["focused"] });
    assert.equal(ids(fit), "a focused …");
    assert.deepEqual(fit.broken, []);
    const narrow = fitRow({ room: 100, slots: [slot("wide", 1, 120)], alwaysMore: true, pins: ["wide"] });
    assert.deepEqual(narrow.broken, ["wide"]);
    assert.deepEqual(narrow.more, ["wide"]);
  });

  test("a pressed chip holds the row as it stood, so it stays a chip and opens its popover, until the room or the slots change (HX8-FITROW-PIN)", () => {
    // The builder's heights row: its mode chip, Paint, Stairs point (its choices inline in full), the brush and Undo, with ⋯ always.
    const slots = [slot("mode", 1, 132), slot("paint", 2, 152), slot("stairs", 2, 318, { compact: 128 }), slot("brush", 3, 166, { compact: 96 }), slot("undo", 2, 92)];
    const resting = { room: 578, slots, alwaysMore: true, pins: ["paint"] };
    const stood = fitRow(resting);
    assert.equal(ids(stood), "mode paint stairs:compact undo …", "Stairs point is a chip, Paint still focused from its pick");
    // A press moves focus to the chip. Placed first in full, its choices unfolded in the row under the press and pushed Paint and Undo behind ⋯.
    const pressed = { ...resting, pins: ["stairs"] };
    assert.equal(ids(fitRow(pressed)), "mode stairs …");
    assert.ok(pinHolds({ fit: stood, input: resting }, pressed));
    assert.deepEqual(heldFit(stood, pressed, false).row, stood.row);
    // Its popover open, the chip is the popover's anchor too, and the row still holds.
    assert.ok(pinHolds({ fit: stood, input: pressed }, { ...pressed, pins: ["stairs", "stairs"] }));
    // A pin in full, as the focused Paint, holds nothing: the pins go first as ever.
    assert.equal(pinHolds({ fit: stood, input: resting }, resting), false);
    // A new room or new slots: the pins go first as ever, so a chip held compact never unfolds later as focus leaves it.
    assert.equal(pinHolds({ fit: stood, input: resting }, { ...pressed, room: 700 }), false);
    assert.equal(pinHolds({ fit: stood, input: resting }, { ...pressed, slots: slots.map((s) => (s.id === "undo" ? { ...s, full: 96 } : s)) }), false);
    assert.equal(pinHolds({ fit: stood, input: resting }, { ...pressed, alwaysMore: false }), false);
    assert.equal(pinHolds(null, pressed), false);
  });

  test("a pressed value chip holds the row as it stood in its glyph form and in its words, where the row stood around another pin (LP25-B-CHIP-1)", () => {
    // The heights row on hexes: the Builder mode chip with its glyph, Undo, Redo, and Paint, the brush and Stairs point as chips, Paint focused from its pick.
    const slots = [slot("mode", 1, 120, { glyph: 140 }), slot("undo", 2, 44), slot("redo", 3, 44), slot("paint", 2, 193, { compact: 119 }), slot("brush", 3, 154, { compact: 61 }), slot("stairs", 1, 332, { compact: 97 })];
    const resting = { room: 622, slots, alwaysMore: true, pins: ["paint"] };
    const stood = fitRow(resting);
    assert.equal(ids(stood), "mode:glyph undo redo paint:compact brush:compact stairs:compact …");
    // A press on Builder mode: around it alone, Paint and the brush went behind ⋯ and Stairs point unfolded under the open popover.
    const pressed = { ...resting, pins: ["mode"] };
    assert.equal(ids(fitRow(pressed)), "mode:glyph undo redo stairs …");
    assert.ok(pinHolds({ fit: stood, input: resting }, pressed));
    assert.deepEqual(heldFit(stood, pressed, false).row, stood.row);
    assert.ok(pinHolds({ fit: stood, input: pressed }, { ...pressed, pins: ["mode", "mode"] }));

    // On squares the chip stands in its words, where Paint's choices stand inline around the pin: still a chip, so it holds too.
    const words = [slot("mode", 1, 94, { glyph: 184 }), slot("undo", 2, 44), slot("redo", 3, 44), slot("paint", 2, 167, { compact: 88 }), slot("brush", 3, 170, { compact: 51 }), slot("stairs", 1, 303, { compact: 71 })];
    const restingWords = { room: 622, slots: words, alwaysMore: true, pins: ["paint"] };
    const stoodWords = fitRow(restingWords);
    assert.equal(ids(stoodWords), "mode paint stairs …");
    const pressedWords = { ...restingWords, pins: ["mode"] };
    assert.equal(ids(fitRow(pressedWords)), "mode undo redo brush:compact stairs …");
    assert.ok(pinHolds({ fit: stoodWords, input: restingWords }, pressedWords));
    // A chip that shows a waiting slot's value is a value chip too.
    const hosting = words.map((s) => (s.id === "mode" ? slot("mode", 1, 94, { hosts: { id: "brush", words: 120 } }) : s));
    const restingHost = { ...restingWords, slots: hosting };
    assert.ok(pinHolds({ fit: fitRow(restingHost), input: restingHost }, { ...restingHost, pins: ["mode"] }));
    // Paint in its full form is no chip: it holds nothing, as before.
    assert.equal(pinHolds({ fit: stoodWords, input: restingWords }, restingWords), false);
    // A new room still refits.
    assert.equal(pinHolds({ fit: stood, input: resting }, { ...pressed, room: 700 }), false);
  });

  test("with no ruler kept, the Ruler's Measure, Keep and Clear stay in the row down to the narrowest phone, with no ⋯", () => {
    const player = [slot("measure", 4, 163.6, { compact: 73.2 }), slot("keep", 2, 60.6), slot("clear", 2, 86, { compact: 44 })];
    const dm = [slot("shared", 1, 98, { compact: 44 }), ...player];
    const fit = (room: number, slots: FitSlot[]) => fitRow({ room, slots, alwaysMore: false, pins: [] });
    for (const [room, slots, row] of [
      [450, dm, "shared measure keep clear"],
      [240, dm, "shared:compact measure:compact keep clear:compact"],
      [190, player, "measure:compact keep clear:compact"],
    ] as const) {
      assert.equal(ids(fit(room, slots)), row, `at ${room}`);
      assert.equal(fit(room, slots).hasMore, false, `at ${room}`);
    }
  });

  test("the same input gives the same output", () => {
    const input = { room: 300, slots: [slot("a", 1, 100), slot("b", 2, 120, { compact: 50 }), slot("c", 3, 80)], alwaysMore: false, pins: [] };
    assert.deepEqual(fitRow(input), fitRow(structuredClone(input)));
  });
});

/**
 * Area's row with the From control (docs/design/design-v1-area-from-character.md
 * 3.6 and Appendix A): each room's row from the widths the dev room's
 * measuring layer gives in Inter at 1280 x 800, for a short name and one
 * at the name cap, as the toggle and as the chip, and the disabled "From
 * you". Shape, Cancel and Place stand inline in every room, and From in
 * every room at or over MERGE_MIN.
 */
describe("Area with the From control (Appendix A)", () => {
  const FROM = {
    toggle: 136.4,
    capped: 163.8,
    chip: 118.4,
    chipCapped: 145.8,
    you: 120.9,
  } as const;
  type Form = keyof typeof FROM;
  const shape = (hosts: boolean) => slot("shape", 1, 111.4, { compact: 60, glyph: 135.4, ...(hosts ? { hosts: { id: "size", words: 166, glyph: 190 } } : {}) });
  const from = (form: Form, placing = false) => slot("from", 1, FROM[form], { compact: theme.touch, ...(placing ? { yields: true } : {}) });
  const placing = (form: Form) => [
    from(form, true),
    shape(true),
    slot("size", 3, 149.9, { home: "shape" }),
    slot("spell", 5, 96, { home: "shape", max: 170 }),
    slot("shared", 4, 161.7),
    slot("cancel", CANCEL, 71, { compact: theme.touch }),
    slot("place", FINISH, 63.2),
  ];
  const idle = (form: Form) => [from(form), shape(false), slot("spell", 3, 96, { home: "shape", max: 170 })];
  const rows = (state: "placing" | "idle", form: Form, bands: readonly (readonly [readonly number[], string])[]) => {
    for (const [rooms, row] of bands) {
      for (const room of rooms) {
        const fit = fitRow({ room, slots: state === "placing" ? placing(form) : idle(form), alwaysMore: state === "placing", pins: [] });
        assert.equal(ids(fit), row, `${state}, ${form}, ${room}`);
        for (const id of ["shape", ...(state === "placing" ? ["cancel", "place"] : ["from"])]) assert.ok(fit.row.some((p) => p.id === id), `${id} inline at ${room}`);
      }
    }
  };

  test("placing, the toggle with a short name: Cancel stands before Place in every room, its cross alone where the row is tightest, From waits behind ⋯ under the floor, and Preview shared where the row is tight", () => {
    rows("placing", "toggle", [
      [[230], "shape:compact cancel:compact place …"],
      [[259], "shape:compact cancel place …"],
      [[MERGE_MIN, 275, 284], "from:compact shape:compact cancel:compact place …"],
      [[301, 304, 343], "from:compact shape:compact cancel place …"],
      [[356, 358, 366, 370], "from:compact shape cancel place …"],
      [[374, 387], "from:compact shape:glyph cancel place …"],
      [[422], "from shape:compact cancel place …"],
      [[455], "from shape cancel place …"],
      [[538], "from shape:hostsGlyph cancel place …"],
      [[591], "from shape:glyph spell cancel place …"],
      [[602, 615], "from shape size cancel place …"],
      [[622], "from shape:glyph size cancel place …"],
      [[715], "from shape size spell cancel place …"],
      [[804], "from shape:glyph size shared cancel place …"],
      [[960], "from shape:glyph size spell shared cancel place …"],
    ]);
  });

  test("placing, a name at the cap, as the toggle and as the chip", () => {
    rows("placing", "capped", [
      [[230], "shape:compact cancel:compact place …"],
      [[259], "shape:compact cancel place …"],
      [[MERGE_MIN, 275, 284], "from:compact shape:compact cancel:compact place …"],
      [[301, 304, 343], "from:compact shape:compact cancel place …"],
      [[356, 358, 366, 370], "from:compact shape cancel place …"],
      [[374, 387], "from:compact shape:glyph cancel place …"],
      [[422, 455], "from shape:compact cancel place …"],
      [[538], "from shape:hosts cancel place …"],
      [[591], "from shape spell cancel place …"],
      [[602, 615, 622], "from shape:glyph spell cancel place …"],
      [[715], "from shape:glyph size cancel place …"],
      [[804], "from shape size shared cancel place …"],
      [[960], "from shape:glyph size spell shared cancel place …"],
    ]);
    rows("placing", "chipCapped", [
      [[230], "shape:compact cancel:compact place …"],
      [[259], "shape:compact cancel place …"],
      [[MERGE_MIN, 275, 284], "from:compact shape:compact cancel:compact place …"],
      [[301, 304, 343], "from:compact shape:compact cancel place …"],
      [[356, 358, 366, 370], "from:compact shape cancel place …"],
      [[374, 387], "from:compact shape:glyph cancel place …"],
      [[422], "from shape:compact cancel place …"],
      [[455], "from shape cancel place …"],
      [[538], "from shape:hostsGlyph cancel place …"],
      [[591, 602], "from shape:glyph spell cancel place …"],
      [[615, 622], "from shape size cancel place …"],
      [[715], "from shape size spell cancel place …"],
      [[804], "from shape:glyph size shared cancel place …"],
      [[960], "from shape:glyph size spell shared cancel place …"],
    ]);
  });

  test("placing, the chip with a short name, and the disabled From you", () => {
    rows("placing", "chip", [
      [[230], "shape:compact cancel:compact place …"],
      [[259], "shape:compact cancel place …"],
      [[MERGE_MIN, 275, 284], "from:compact shape:compact cancel:compact place …"],
      [[301, 304, 343], "from:compact shape:compact cancel place …"],
      [[356, 358, 366, 370], "from:compact shape cancel place …"],
      [[374, 387, 422], "from shape:compact cancel place …"],
      [[455], "from shape:glyph cancel place …"],
      [[538], "from shape spell cancel place …"],
      [[591], "from shape size cancel place …"],
      [[602, 615, 622], "from shape:glyph size cancel place …"],
      [[715], "from shape:glyph size spell cancel place …"],
      [[804], "from shape:glyph size shared cancel place …"],
      [[960], "from shape:glyph size spell shared cancel place …"],
    ]);
    rows("placing", "you", [
      [[230], "shape:compact cancel:compact place …"],
      [[259], "shape:compact cancel place …"],
      [[MERGE_MIN, 275, 284], "from:compact shape:compact cancel:compact place …"],
      [[301, 304, 343], "from:compact shape:compact cancel place …"],
      [[356, 358, 366, 370], "from:compact shape cancel place …"],
      [[374], "from:compact shape:glyph cancel place …"],
      [[387, 422], "from shape:compact cancel place …"],
      [[455], "from shape:glyph cancel place …"],
      [[538], "from shape spell cancel place …"],
      [[591, 602], "from shape size cancel place …"],
      [[615, 622], "from shape:glyph size cancel place …"],
      [[715], "from shape:glyph size spell cancel place …"],
      [[804], "from shape:glyph size shared cancel place …"],
      [[960], "from shape:glyph size spell shared cancel place …"],
    ]);
  });

  test("idle, with no ⋯: the square, the shape and the spell field, which grows into what is left", () => {
    rows("idle", "toggle", [
      [[230, 259], "from:compact shape:compact spell"],
      [[275], "from:compact shape spell"],
      [[284], "from:compact shape:glyph spell"],
      [[301, 304, 343], "from shape:compact spell"],
      [[356, 358, 366, 370, 374], "from shape spell"],
      [[387, 422, 455, 538, 591, 602, 615, 622, 715, 804, 960], "from shape:glyph spell"],
    ]);
    rows("idle", "capped", [
      [[230, 259], "from:compact shape:compact spell"],
      [[275], "from:compact shape spell"],
      [[284, 301, 304], "from:compact shape:glyph spell"],
      [[343, 356, 358, 366, 370, 374], "from shape:compact spell"],
      [[387], "from shape spell"],
      [[422, 455, 538, 591, 602, 615, 622, 715, 804, 960], "from shape:glyph spell"],
    ]);
    rows("idle", "chip", [
      [[230, 259], "from:compact shape:compact spell"],
      [[275], "from:compact shape spell"],
      [[284, 301, 304], "from shape:compact spell"],
      [[343, 356], "from shape spell"],
      [[358, 366, 370, 374, 387, 422, 455, 538, 591, 602, 615, 622, 715, 804, 960], "from shape:glyph spell"],
    ]);
    rows("idle", "chipCapped", [
      [[230, 259], "from:compact shape:compact spell"],
      [[275], "from:compact shape spell"],
      [[284, 301, 304], "from:compact shape:glyph spell"],
      [[343, 356, 358], "from shape:compact spell"],
      [[366, 370, 374], "from shape spell"],
      [[387, 422, 455, 538, 591, 602, 615, 622, 715, 804, 960], "from shape:glyph spell"],
    ]);
    rows("idle", "you", [
      [[230, 259], "from:compact shape:compact spell"],
      [[275], "from:compact shape spell"],
      [[284], "from:compact shape:glyph spell"],
      [[301, 304], "from shape:compact spell"],
      [[343, 356, 358], "from shape spell"],
      [[366, 370, 374, 387, 422, 455, 538, 591, 602, 615, 622, 715, 804, 960], "from shape:glyph spell"],
    ]);
  });

  test("Shape, Cancel's cross and Place fit with ⋯ in the narrowest stacked room, and From beside them at the floor", () => {
    const ends = 60 + theme.touch + 63.2 + 2 * SLOT_GAP + MORE_ROOM;
    assert.ok(ends <= 230, `${ends}`);
    assert.ok(ends + theme.touch + SLOT_GAP <= MERGE_MIN, `${ends + theme.touch + SLOT_GAP}`);
  });
});

describe("what holds still (6.4)", () => {
  test("with ⋯ open, a slot that appears joins its home, one that goes leaves, and ⋯ stays", () => {
    const before = fitRow({ room: 260, slots: [slot("a", 1, 100), slot("b", 2, 100), slot("c", 3, 60)], alwaysMore: false, pins: [] });
    assert.equal(ids(before), "a b …");
    assert.deepEqual(before.more, ["c"]);
    // c goes, a new d appears, and the room grows: nothing crosses.
    const held = heldFit(before, { room: 600, slots: [slot("a", 1, 100), slot("b", 2, 100), slot("d", 1, 40)], alwaysMore: false, pins: [] });
    assert.equal(ids(held), "a b …");
    assert.deepEqual(held.more, ["d"]);
    // Everything that waited goes: ⋯ still shows until the popover closes.
    const empty = heldFit(before, { room: 600, slots: [slot("a", 1, 100), slot("b", 2, 100)], alwaysMore: false, pins: [] });
    assert.equal(ids(empty), "a b …");
    assert.deepEqual(empty.more, []);
  });

  test("a held row the room no longer holds refits, and ⋯ stays", () => {
    const before = fitRow({ room: 400, slots: [slot("a", 1, 150), slot("b", 2, 150)], alwaysMore: true, pins: [] });
    const narrow = heldFit(before, { room: 220, slots: [slot("a", 1, 150), slot("b", 2, 150)], alwaysMore: true, pins: [] });
    assert.equal(ids(narrow), "a …");
    assert.equal(narrow.hasMore, true);
  });

  test("a slot appearing with a chip home joins that chip, and one that waited in a chip stays there", () => {
    const before = fitRow({ room: 300, slots: [slot("shape", 1, 70), slot("place", 1, 63), slot("size", 3, 152, { home: "shape" })], alwaysMore: true, pins: [] });
    assert.deepEqual(before.homes, { shape: ["size"] });
    const held = heldFit(before, { room: 300, slots: [slot("shape", 1, 70), slot("place", 1, 63), slot("size", 3, 152, { home: "shape" }), slot("spell", 5, 96, { home: "shape" })], alwaysMore: true, pins: [] });
    assert.deepEqual(held.homes, { shape: ["size", "spell"] });
  });

  test("while a press on the row is down, nothing crosses, and ⋯ shows only for a slot that appeared", () => {
    const before = fitRow({ room: 400, slots: [slot("keep", 2, 60), slot("clear", 2, 62)], alwaysMore: false, pins: [] });
    assert.equal(ids(before), "keep clear");
    const same = heldFit(before, { room: 400, slots: [slot("keep", 2, 60), slot("clear", 2, 62)], alwaysMore: false, pins: [] }, false);
    assert.equal(ids(same), "keep clear");
    const grew = heldFit(before, { room: 400, slots: [slot("keep", 2, 60), slot("clear", 2, 62), slot("kept", 3, 140)], alwaysMore: false, pins: [] }, false);
    assert.equal(ids(grew), "keep clear …", "the kept rulers' chip waits until the press ends");
    assert.deepEqual(grew.more, ["kept"]);
  });

  test("a held row is checked as it draws, so it never outgrows its room", () => {
    // The row as drawn: its widths as returned, a gap between each, and ⋯ with its gap where it shows.
    const drawn = (fit: RowFit) => fit.row.reduce((sum, p, i) => sum + p.width + (i > 0 ? SLOT_GAP : 0), 0) + (fit.hasMore ? MORE_ROOM : 0);
    // A flexible field grown to 170 beside a 72 px button and ⋯ in 294, then narrowed to 220 with ⋯ open: it gives back what it grew.
    const field = [slot("button", 1, 72), slot("field", 2, 96, { max: 170 })];
    const grown = fitRow({ room: 294, slots: field, alwaysMore: true, pins: [] });
    assert.equal(grown.row[1]?.width, 170);
    const narrowed = heldFit(grown, { room: 220, slots: field, alwaysMore: true, pins: [] });
    assert.equal(ids(narrowed), "button field …", "nothing crosses");
    assert.equal(narrowed.row[1]?.width, 96);
    assert.ok(drawn(narrowed) <= 220, `${drawn(narrowed)} in 220`);
    // A refit with ⋯ open keeps ⋯'s room: two 150 px slots in 320 do not both stay beside it.
    const before = fitRow({ room: 400, slots: [slot("a", 1, 150), slot("b", 2, 150), slot("c", 3, 100)], alwaysMore: false, pins: [] });
    assert.equal(ids(before), "a b …");
    const refit = heldFit(before, { room: 320, slots: [slot("a", 1, 150), slot("b", 2, 150)], alwaysMore: false, pins: [] });
    assert.equal(ids(refit), "a …");
    assert.ok(drawn(refit) <= 320, `${drawn(refit)} in 320`);
    // During a press, a slot that appears brings ⋯, whose room the held row then needs: two 120 px slots in 270 give way.
    const pressed = fitRow({ room: 270, slots: [slot("keep", 2, 120), slot("clear", 2, 120)], alwaysMore: false, pins: [] });
    assert.equal(ids(pressed), "keep clear");
    const appeared = heldFit(pressed, { room: 270, slots: [slot("keep", 2, 120), slot("clear", 2, 120), slot("kept", 3, 140)], alwaysMore: false, pins: [] }, false);
    assert.equal(appeared.hasMore, true);
    assert.ok(drawn(appeared) <= 270, `${drawn(appeared)} in 270`);
  });

  test("⋯ and its gap take 48 px", () => {
    assert.equal(MORE_ROOM, 48);
  });
});

describe("the last tool (5.2)", () => {
  test("starts as the Ruler, is never Select, and follows every way a tool becomes active", () => {
    assert.equal(FIRST_LAST_TOOL, "ruler");
    let last = FIRST_LAST_TOOL;
    for (const [active, expected] of [
      ["select", "ruler"],
      ["fog", "fog"],
      ["select", "fog"],
      ["build", "build"],
      ["area", "area"],
    ] as const) {
      last = lastToolAfter(last, active);
      assert.equal(last, expected, `after ${active}`);
    }
  });

  test("goes back to the Ruler once its tool leaves the role's list", () => {
    assert.equal(lastToolIn("draw", PLAYER), "draw");
    assert.equal(lastToolIn("draw", PLAYER_NO_DRAW), "ruler");
    assert.equal(lastToolIn("fog", PLAYER), "ruler", "a role change to a player");
  });
});

describe("focus as a resize draws the toolbar anew", () => {
  const narrow = toolbarButtons(DM_ALL, false).ids;
  const wide = toolbarButtons(DM_ALL, true).ids;
  const to = (held: string | null, ids: readonly string[] | "pair", inUse: string) => toolbarButtonFor(held, { pair: ids === "pair", ids: ids === "pair" ? narrow : ids, inUse });

  test("into the pair, Select keeps it and every other button gives it to the second", () => {
    assert.equal(to("select", "pair", "draw"), "select");
    for (const held of ["draw", "ruler", SETUP_BUTTON, HIDDEN_TOOLS_BUTTON, null]) assert.equal(to(held, "pair", "draw"), PAIR_SECOND, String(held));
    assert.equal(to(null, "pair", "select"), PAIR_SECOND, "an open menu's button is the second one's now");
  });

  test("out of the pair, it goes to the tool's own button, or to Setup for a setup tool", () => {
    assert.equal(to("draw", narrow, "draw"), "draw");
    assert.equal(to("draw", narrow, "select"), "draw", "the tool the button held, in use or not");
    assert.equal(to("pin", narrow, "pin"), SETUP_BUTTON);
    assert.equal(to("select", narrow, "draw"), "select");
    assert.equal(to(null, narrow, "ping"), "ping", "an open menu closes on the tool in use");
    assert.equal(to(null, narrow, "pin"), SETUP_BUTTON);
  });

  test("past 900 px, Setup's focus goes to the setup tool in use, whose button stands by itself, and a tool's stays its own", () => {
    assert.equal(to(SETUP_BUTTON, wide, "pin"), "pin");
    assert.equal(to(SETUP_BUTTON, wide, "ruler"), "ruler", "with no setup tool in use, the tool in use");
    assert.equal(to("pin", narrow, "ruler"), SETUP_BUTTON, "and back");
    assert.equal(to(SETUP_BUTTON, narrow, "ruler"), SETUP_BUTTON, "a row that still has Setup keeps it");
  });

  test("a button that is gone gives it to the tool in use, then to Select", () => {
    assert.equal(to(HIDDEN_TOOLS_BUTTON, narrow, "fog"), "fog");
    assert.equal(to(HIDDEN_TOOLS_BUTTON, [...narrow, HIDDEN_TOOLS_BUTTON], "fog"), HIDDEN_TOOLS_BUTTON);
    assert.equal(to("draw", ["select", "ping"], "area"), "select");
  });
});

describe("tuck (5.4, 5.5)", () => {
  test("a press on the active tool's button or tile tucks, and the next shows", () => {
    let tucked: string | null = null;
    tucked = tuckAfter(tucked, "draw", { kind: "press", tool: "draw" });
    assert.equal(tucked, "draw");
    tucked = tuckAfter(tucked, "draw", { kind: "press", tool: "draw" });
    assert.equal(tucked, null);
  });

  test("the active tool's key and the options-hidden pill show the options and never tuck", () => {
    assert.equal(tuckAfter("draw", "draw", { kind: "show", tool: "draw" }), null);
    assert.equal(tuckAfter(null, "draw", { kind: "show", tool: "draw" }), null, "a held key never hides them");
  });

  test("another tool ends the tuck, and Select has none", () => {
    assert.equal(tuckAfter("draw", "draw", { kind: "tool", tool: "ruler" }), null);
    assert.equal(tuckAfter(null, "select", { kind: "press", tool: "select" }), null);
    assert.equal(tuckAfter("build", "build", { kind: "press", tool: "ruler" }), null, "a press on another tool's button changes the tool");
  });

  test("a change of arrangement is no event: the tuck holds", () => {
    // Nothing in the arrangement reaches tuckAfter, so the tool's tuck is what it was.
    assert.equal(tuckAfter("ruler", "ruler", { kind: "tool", tool: "ruler" }), "ruler");
  });
});

describe("the popovers' frame (7.3)", () => {
  const safe = { top: 47, right: 0, bottom: 34, left: 0 };

  test("the bound starts under the top bars, or under a lasting notice below them", () => {
    const frame = toolPopoverFrame({ mapWidth: 390, height: 844, safe, top: 99, lasting: null });
    assert.deepEqual(frame.bound, { left: 0, right: 390, top: 99, bottom: 810 });
    assert.equal(toolPopoverFrame({ mapWidth: 390, height: 844, safe, top: 99, lasting: 150 }).bound.top, 150);
    assert.equal(toolPopoverFrame({ mapWidth: 390, height: 844, safe, top: 99, lasting: 60 }).bound.top, 99, "a notice under the bars is no lower than them");
  });

  test("the rise region reaches the top safe area, over the bars and the notices", () => {
    const frame = toolPopoverFrame({ mapWidth: 844, height: 390, safe: { top: 0, right: 47, bottom: 21, left: 47 }, top: 100, lasting: 140 });
    assert.deepEqual(frame.rise, { left: 47, right: 797, top: 0, bottom: 369 });
  });

  test("its least height is the title and one 44 px row", () => {
    assert.equal(POPOVER_MIN, 24 + 2 + 16 + 8 + 44);
  });
});

describe("the options row over the keyboard", () => {
  test("a row in the toolbar's row rises by its own lift, a row at the foot by the toolbar's", () => {
    const lifts = { foot: 85, row: 166 };
    assert.equal(optionsLift("merged", lifts), 166);
    assert.equal(optionsLift("pair", lifts), 166);
    assert.equal(optionsLift("stacked", lifts), 85);
    assert.equal(optionsLift("floating", lifts), 85);
    assert.equal(optionsLift(undefined, lifts), 85, "before it says where it stands");
  });
});
