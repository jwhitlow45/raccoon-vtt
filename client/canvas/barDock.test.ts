import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RoomScope } from "../state/scope.ts";
import {
  BAR_WIDTH,
  COLUMN_FADE,
  laneChoice,
  paneLane,
  paneLaneBox,
  SUMMARY_ROW,
  barMode,
  BESIDE_MIN,
  columnCards,
  columnEdges,
  DEFAULT_CHROME,
  barChrome,
  EDGE,
  LANE_WIDTH,
  clampBox,
  clearAnchor,
  columnFacts,
  columnRoom,
  columnTop,
  anchoredSpot,
  clampMove,
  COMPACT_LEAST,
  compactHang,
  DEFAULT_SPOT,
  defaultBarWidth,
  handleCorner,
  heldPlace,
  keySize,
  LARGER_KEY,
  limitMet,
  moveRoom,
  NO_SIZE,
  parseSize,
  pixels,
  readSize,
  releaseSize,
  resizeBox,
  resizeLimits,
  SIZE_KEY,
  sizeText,
  sizeWords,
  writeSize,
  type BarSize,
  type Corner,
  type ResizePart,
  freeArea,
  hangBox,
  rowsGoOver,
  isDefaultSpot,
  laneLeft,
  arrowStep,
  headerLayout,
  headerRowMin,
  keySpot,
  spotWords,
  WINDOW_FOLD_BELOW,
  noticePlace,
  OFFSET_Y,
  overlapsLane,
  parseSpot,
  placeBar,
  placedChrome,
  type Typing,
  raisedCardTop,
  raisedRow,
  askedAlerts,
  barDockSlot,
  closeAlertsOverlay,
  TOAST_MIN,
  toastTop,
  paneToastTop,
  barToastTop,
  toastsOverHead,
  toastsUnderHead,
  barStack,
  barOpening,
  headAsksToasts,
  BAR_OPEN_MS,
  fitToasts,
  inToastLayer,
  nextToastPlaces,
  NO_TOAST_PLACES,
  toastLayerPlace,
  type ToastPlace,
  type ToastPlaces,
  readSpot,
  releaseSpot,
  restingBar,
  shareLane,
  SPOT_KEY,
  spotHang,
  spotText,
  writeSpot,
  heldOrOpenMode,
  openMode,
  REST_HEIGHT,
  REST_TIGHT,
  restHeight,
  restOrder,
  restLane,
  expandedLane,
  expandReach,
  expandOffered,
  expandedRoom,
  clearShift,
  stripSqueezed,
  keepsOpening,
  toastsOverBars,
  restFloor,
  spanRoomAtWorst,
  forgetLarger,
  type Box,
  type Chrome,
  type Hang,
  windowCover,
} from "./barDock.ts";
import { clearBeforeFloor } from "./clearMap.ts";

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };
/** Multi-select's row standing on the toolbar: 44 px controls, 4 px padding and a 1 px top edge (docs/design/design-v1-tool-options.md 4.2). */
const OPTIONS = 53;

/**
 * A phone's chrome at full size: the top bar, an optional turn band, the
 * toolbar, Multi-select's row and the safe areas. The row stacks on the
 * toolbar (`true`), or stands in the toolbar's own row on a short
 * sideways screen ("merged"), where it takes no height.
 */
function phone(input: { band: boolean; options: boolean | "merged"; safe: { top: number; side: number; bottom: number } }): Chrome {
  const toolbar = 60 + input.safe.bottom;
  const row = input.options === true ? OPTIONS : 0;
  return {
    top: 52 + input.safe.top + (input.band ? 48 : 0),
    bottom: toolbar + row,
    controls: toolbar + row,
    toolbar,
    safe: { top: input.safe.top, right: input.safe.side, bottom: input.safe.bottom, left: input.safe.side },
    sheet: 0,
  };
}

describe("span, dock or compact", () => {
  test("a layout under 600 px and no wider than tall spans, and 600 px or wider, or wider than tall, docks", () => {
    assert.equal(barMode({ width: 599, height: 800 }, 148), "span");
    assert.equal(barMode({ width: 600, height: 800 }, 148), "dock");
    assert.equal(barMode({ width: 599, height: 599 }, 300), "span", "a square layout counts as upright");
    assert.equal(barMode({ width: 599, height: 400 }, 148), "dock", "a phone on its side docks");
    assert.equal(barMode({ width: 1280, height: 800 }, 600), "dock");
  });

  test("the interface size moves the cut: an upright tablet at 130% lays out under 600 px and spans", () => {
    assert.equal(barMode({ width: 780 / 1.3, height: 1024 / 1.3 }, 300), "dock");
    assert.equal(barMode({ width: 768 / 1.3, height: 1024 / 1.3 }, 300), "span");
    assert.equal(barMode({ width: 768, height: 1024 }, 300), "dock", "the same tablet at 100%");
  });

  test("a free area under 148 px opens compact, upright or not, down to 0 and below", () => {
    for (const layout of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      assert.equal(barMode(layout, 147), "compact");
      assert.equal(barMode(layout, 0), "compact");
      assert.equal(barMode(layout, -20), "compact");
      assert.notEqual(barMode(layout, 148), "compact");
    }
  });
});

describe("the free area", () => {
  test("is the map less the bars, the safe areas and an 8 px margin", () => {
    const free = freeArea({ width: 920, height: 800 }, { top: 52, bottom: 60, controls: 60, toolbar: 60, safe: NONE, sheet: 0 });
    assert.deepEqual(free, { left: 8, top: 60, width: 904, height: 672 });
  });

  test("the turn band, the options row and the safe areas each take their share", () => {
    const plain = freeArea({ width: 649, height: 300 }, phone({ band: false, options: false, safe: { top: 0, side: 47, bottom: 21 } }));
    assert.deepEqual(plain, { left: 55, top: 60, width: 539, height: 151 });
    const busy = freeArea({ width: 649, height: 300 }, phone({ band: true, options: true, safe: { top: 0, side: 47, bottom: 21 } }));
    assert.deepEqual(busy, { left: 55, top: 108, width: 539, height: 50 });
    const merged = freeArea({ width: 649, height: 300 }, phone({ band: false, options: "merged", safe: { top: 0, side: 47, bottom: 21 } }));
    assert.deepEqual(merged, plain, "a row in the toolbar's own row takes no height");
  });

  test("the right safe area is off while the side panel shows, so the free area reaches 8 px from the map's edge", () => {
    const shown = { ...phone({ band: false, options: false, safe: { top: 0, side: 59, bottom: 21 } }), safe: { top: 0, right: 0, bottom: 21, left: 59 } };
    const free = freeArea({ width: 932 - 360, height: 430 }, shown);
    assert.equal(free.left + free.width, 572 - EDGE);
  });

  test("a roll card standing on a narrow screen's toolbar and options bar takes the bottom above them", () => {
    const chrome: Chrome = { top: 52, bottom: 60 + 53, controls: 60 + 53, toolbar: 60, safe: NONE, sheet: 0 };
    const viewport = { width: 390, height: 844 };
    assert.equal(freeArea(viewport, chrome, 250).height, 844 - 113 - 250 - 8 - 60);
    assert.equal(freeArea(viewport, chrome, 30).height, freeArea(viewport, chrome).height - 30);
    assert.equal(barMode(viewport, freeArea({ width: 390, height: 400 }, chrome, 250).height), "compact", "a card that leaves too little opens the bar compact");
  });

  test("a landscape sheet takes the right, over the right safe area", () => {
    const chrome = { ...phone({ band: false, options: false, safe: { top: 0, side: 47, bottom: 21 } }), sheet: 340 };
    const free = freeArea({ width: 844, height: 390 }, chrome);
    assert.equal(free.left + free.width, 844 - 340 - 8);
  });
});

describe("compact", () => {
  test("covers only the Multi-select bar when 148 px reach the toolbar, and the toolbar too when they do not", () => {
    const viewport = { width: 649, height: 300 };
    const short = compactHang(viewport, viewport, phone({ band: false, options: true, safe: { top: 0, side: 47, bottom: 21 } }));
    assert.equal(short.coversToolbar, false);
    assert.equal(short.at, 300 - 81 - 8);
    const shorter = compactHang(viewport, viewport, phone({ band: true, options: true, safe: { top: 0, side: 47, bottom: 21 } }));
    assert.equal(shorter.coversToolbar, true);
    assert.equal(shorter.at, 300 - 21 - 8);
  });

  // The worked examples of design 1.4, Multi-select on, insets at full size: the overlay's height, then what the summary row leaves the bar.
  const summary = (chrome: Chrome, viewport: { width: number; height: number }) => {
    const hang = compactHang(viewport, viewport, chrome);
    const free = freeArea(viewport, chrome);
    const shared = shareLane({ hang, laneTop: free.top, laneHeight: hang.room, column: { top: free.top, content: 200, first: 120 }, laneLeft: laneLeft(free), besideRoom: free.width - 312, content: 900 });
    return { overlay: hang.room, lane: shared.lane, bar: shared.hang.room, width: hang.width };
  };

  test("480 x 320 at 130%, 47 px at the sides and 21 at the bottom", () => {
    const viewport = { width: 369, height: 246 };
    const safe = { top: 0, side: 47, bottom: 21 };
    assert.equal(freeArea(viewport, phone({ band: false, options: true, safe })).height, 44);
    assert.equal(freeArea(viewport, phone({ band: true, options: true, safe })).height, -4);
    assert.deepEqual(summary(phone({ band: false, options: true, safe }), viewport), { overlay: 157, lane: "summary", bar: 105, width: 259 });
    assert.deepEqual(summary(phone({ band: true, options: true, safe }), viewport), { overlay: 109, lane: "summary", bar: 57, width: 259 });
  });

  test("480 x 320 at 130% in a fight, under \"Reconnecting…\": the overlay rises into the margin under the notice to keep its header whole, never over the notice", () => {
    const viewport = { width: 369, height: 246 };
    const safe = { top: 0, side: 47, bottom: 21 };
    // The lasting notice's foot, as barChrome puts the top there: it left the overlay 48 px.
    const chrome = { ...phone({ band: true, options: true, safe }), top: 161.35 };
    const hang = compactHang(viewport, viewport, chrome);
    assert.equal(hang.at, 246 - 21 - 8);
    assert.equal(hang.room, COMPACT_LEAST);
    assert.ok(hang.at - hang.room >= chrome.top, "the overlay rose over the notice");
    // With less room than even the margin makes up, it stops 0 px under the notice.
    const tighter = compactHang(viewport, viewport, { ...chrome, top: 175 });
    assert.equal(tighter.at - tighter.room, 175);
  });

  test("844 x 390 at 130%, the same insets: Multi-select's row stands in the toolbar's own row, so the bar docks", () => {
    const viewport = { width: 649, height: 300 };
    const safe = { top: 0, side: 47, bottom: 21 };
    const free = freeArea(viewport, phone({ band: false, options: "merged", safe }));
    assert.equal(free.height, 151);
    assert.equal(barMode(viewport, free.height), "dock");
    assert.deepEqual(summary(phone({ band: true, options: "merged", safe }), viewport), { overlay: 163, lane: "summary", bar: 111, width: 304 });
    // Docked, an alert's summary row leaves it the header and a row.
    const docked = shareLane({
      hang: spotHang(DEFAULT_SPOT, free, { width: 304, height: 400 }),
      laneTop: free.top,
      laneHeight: free.height,
      column: { top: free.top, content: 200, first: 120 },
      laneLeft: laneLeft(free),
      besideRoom: free.width - 312,
      content: 400,
    });
    assert.equal(docked.lane, "summary");
    assert.equal(docked.hang.room, 99);
  });

  test("320 x 480 at 130%, upright, 44 px at the top and 34 at the bottom", () => {
    const viewport = { width: 246, height: 369 };
    const safe = { top: 44, side: 0, bottom: 34 };
    assert.equal(freeArea(viewport, phone({ band: true, options: true, safe })).height, 62);
    assert.deepEqual(summary(phone({ band: true, options: true, safe }), viewport), { overlay: 175, lane: "summary", bar: 123, width: 230 });
    assert.equal(freeArea(viewport, phone({ band: false, options: true, safe })).height, 110);
    assert.deepEqual(summary(phone({ band: false, options: true, safe }), viewport), { overlay: 163, lane: "summary", bar: 111, width: 230 });
    assert.equal(compactHang(viewport, viewport, phone({ band: false, options: true, safe })).coversToolbar, false);
  });
});

describe("the default width (docs/design/design-v1-token-window.md 3.3)", () => {
  test("the narrowest that holds the three buttons on one line, rounded up plus a pixel, never under 304", () => {
    // Narrow buttons, as a small font draws them.
    assert.equal(defaultBarWidth([80, 60, 90]), BAR_WIDTH);
    // The system font on macOS: 26 + 99.1 + 74.1 + 107.4 + 8 = 314.6, up to 315, plus one.
    assert.equal(defaultBarWidth([99.1, 74.1, 107.4]), 316);
    assert.equal(defaultBarWidth([99.4, 74.3, 107.6]), 317);
    // Tahoma: 294 for the three and their gaps.
    assert.equal(defaultBarWidth([102, 77, 107]), 321);
    // A whole sum still gains its pixel, so sub-pixel rounding never wraps the row.
    assert.equal(defaultBarWidth([100, 75, 108]), 318);
  });

  test("every bar that does not span takes it: docked, compact and beside the lane", () => {
    const desk = { width: 1280, height: 800 };
    const chrome: Chrome = { ...DEFAULT_CHROME, top: 52, bottom: 60 };
    const docked = placeBar({ layout: desk, viewport: { width: 920, height: 800 }, chrome, foot: 0, anchor: null, spot: DEFAULT_SPOT, height: 300, column: null, width: 316 });
    assert.equal(docked?.mode, "dock");
    assert.equal(docked?.hang.width, 316);
    assert.equal(docked!.hang.left + 316, freeArea({ width: 920, height: 800 }, chrome).left + freeArea({ width: 920, height: 800 }, chrome).width);
    const short = { width: 844, height: 200 };
    const compact = placeBar({ layout: short, viewport: short, chrome, foot: 0, anchor: null, spot: DEFAULT_SPOT, height: 300, column: null, width: 316 });
    assert.equal(compact?.mode, "compact");
    assert.equal(compact?.hang.width, 316);
    assert.equal(compactHang(short, short, chrome, 316).width, 316);
    // Beside the lane, at most the room left of it.
    const column = { top: 60, content: 700, first: 700 };
    const beside = placeBar({ layout: desk, viewport: { width: 920, height: 800 }, chrome, foot: 0, anchor: null, spot: DEFAULT_SPOT, height: 300, column, width: 316 });
    assert.equal(beside?.lane, "beside");
    assert.equal(beside?.hang.width, 316);
    const narrow = { width: 600, height: 800 };
    const squeezed = placeBar({ layout: desk, viewport: narrow, chrome, foot: 0, anchor: null, spot: DEFAULT_SPOT, height: 300, column, width: 316 });
    assert.equal(squeezed?.lane, "beside");
    assert.equal(squeezed?.hang.width, freeArea(narrow, chrome).width - LANE_WIDTH);
    // Without a measure yet, 304.
    assert.equal(placeBar({ layout: desk, viewport: { width: 920, height: 800 }, chrome, foot: 0, anchor: null, spot: DEFAULT_SPOT, height: 300, column: null })?.hang.width, BAR_WIDTH);
    assert.equal(restingBar({ layout: desk, viewport: { width: 920, height: 800 }, chrome, spot: DEFAULT_SPOT, height: 300, column: null, width: 316 })?.box.width, 316);
  });
});

describe("the stored spot", () => {
  test("reads a valid spot, and anything else as the default", () => {
    assert.deepEqual(parseSpot('{"corner":"tl","x":120,"y":40}'), { corner: "tl", x: 120, y: 40 });
    assert.deepEqual(parseSpot('{"corner":"bl","x":0,"y":4096}'), { corner: "bl", x: 0, y: 4096 });
    for (const bad of [null, "", "{", "[]", "null", '"br"', '{"corner":"middle","x":0,"y":0}', '{"corner":"tr","x":1.5,"y":0}', '{"corner":"tr","x":-1,"y":0}', '{"corner":"tr","x":0,"y":4097}', '{"corner":"tr","x":"3","y":0}', '{"corner":"tr"}']) {
      assert.deepEqual(parseSpot(bad), DEFAULT_SPOT, String(bad));
    }
  });

  test("the default is stored as no key, and storage that throws reads as the default", () => {
    assert.equal(spotText(DEFAULT_SPOT), null);
    assert.equal(spotText({ corner: "br", x: 0, y: 1 }), '{"corner":"br","x":0,"y":1}');
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    writeSpot({ corner: "tl", x: 3, y: 4 }, storage);
    assert.equal(kept.get(SPOT_KEY), '{"corner":"tl","x":3,"y":4}');
    assert.deepEqual(readSpot(storage), { corner: "tl", x: 3, y: 4 });
    writeSpot(DEFAULT_SPOT, storage);
    assert.equal(kept.has(SPOT_KEY), false);
    const blocked = {
      getItem: (): string | null => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    assert.deepEqual(readSpot(blocked), DEFAULT_SPOT);
    assert.doesNotThrow(() => writeSpot({ corner: "tl", x: 1, y: 1 }, blocked));
  });

  const free: Box = { left: 8, top: 60, width: 900, height: 600 };
  const bar = (left: number, top: number): Box => ({ left, top, width: 304, height: 200 });

  test("a drop takes the corner nearest the bar's center, and its gaps from that corner", () => {
    assert.deepEqual(releaseSpot(bar(8 + 120, 60 + 40), free), { corner: "tl", x: 120, y: 40 });
    assert.deepEqual(releaseSpot(bar(908 - 304 - 50, 60 + 40), free), { corner: "tr", x: 50, y: 40 });
    assert.deepEqual(releaseSpot(bar(8 + 70, 660 - 200 - 33.4), free), { corner: "bl", x: 70, y: 33 });
    assert.deepEqual(releaseSpot(bar(908 - 304 - 100, 660 - 200 - 100), free), { corner: "br", x: 100, y: 100 });
  });

  test("an edge within 24 px snaps to the free area's edge, so near the bottom right is the default again", () => {
    assert.deepEqual(releaseSpot(bar(8 + 24, 60 + 25), free), { corner: "tl", x: 0, y: 25 });
    const home = releaseSpot(bar(908 - 304 - 20, 660 - 200 - 10), free);
    assert.ok(isDefaultSpot(home));
    assert.equal(spotText(home), null);
  });

  test("a spot is clamped into a smaller area and comes back out when the room does, the stored spot untouched", () => {
    const spot = { corner: "tl" as const, x: 500, y: 300 };
    const size = { width: 304, height: 200 };
    assert.deepEqual(spotHang(spot, free, size), { left: 508, width: 304, anchor: "top", at: 360, room: 300 });
    const small: Box = { left: 8, top: 60, width: 600, height: 300 };
    const squeezed = spotHang(spot, small, size);
    assert.equal(squeezed.left, 8 + 296);
    assert.equal(squeezed.at, 60 + 100);
    assert.deepEqual(spotHang(spot, free, size), { left: 508, width: 304, anchor: "top", at: 360, room: 300 });
  });

  test("a bar in a bottom corner hangs by its bottom and grows upward, and one in a right corner follows the right edge", () => {
    const hang = spotHang({ corner: "br", x: 10, y: 20 }, free, { width: 304, height: 200 });
    assert.deepEqual(hang, { left: 908 - 10 - 304, width: 304, anchor: "bottom", at: 660 - 20, room: 580 });
    assert.deepEqual(hangBox(hang, 150), { left: 594, top: 490, width: 304, height: 150 });
    const narrower = spotHang({ corner: "br", x: 10, y: 20 }, { ...free, width: 560 }, { width: 304, height: 200 });
    assert.equal(narrower.left + narrower.width, 8 + 560 - 10);
  });

  test("a drag past every edge stays inside the free area", () => {
    assert.deepEqual(clampBox(bar(-500, -500), free), bar(8, 60));
    assert.deepEqual(clampBox(bar(5000, 5000), free), bar(908 - 304, 660 - 200));
  });

  test("a step of the grip's keys stores the nearest corner's spot, unsnapped, and clamped into the free area", () => {
    // The default spot's box, then three steps left: 24 px from the right, still the bottom right corner.
    const home = bar(908 - 304, 660 - 200);
    assert.deepEqual(keySpot(home, free), DEFAULT_SPOT);
    assert.deepEqual(keySpot({ ...home, left: home.left - 24 }, free), { corner: "br", x: 24, y: 0 });
    // An 8 px step off an edge stays off it: no 24 px snap.
    assert.deepEqual(keySpot({ ...home, top: home.top - 8 }, free), { corner: "br", x: 0, y: 8 });
    // Past the middle, the nearest corner changes, keeping the box where it is.
    assert.deepEqual(keySpot(bar(8 + 40, 60 + 30), free), { corner: "tl", x: 40, y: 30 });
    // A held key ends at the edge, never past it.
    assert.deepEqual(keySpot(clampBox({ ...home, left: home.left + 64 }, free), free), DEFAULT_SPOT);
    assert.deepEqual(arrowStep("ArrowLeft", false), { dx: -8, dy: 0 });
    assert.deepEqual(arrowStep("ArrowUp", true), { dx: 0, dy: -64 });
    assert.deepEqual(arrowStep("ArrowDown", false), { dx: 0, dy: 8 });
    assert.deepEqual(arrowStep("ArrowRight", true), { dx: 64, dy: 0 });
    assert.equal(arrowStep("Enter", false), null);
    // A drop still snaps within 24 px.
    assert.deepEqual(releaseSpot({ ...home, left: home.left - 24 }, free), DEFAULT_SPOT);
  });

  test("the status names a corner, an edge and the gap along it, or both gaps", () => {
    assert.equal(spotWords(DEFAULT_SPOT), "Window at bottom right");
    assert.equal(spotWords({ corner: "tl", x: 0, y: 0 }), "Window at top left");
    assert.equal(spotWords({ corner: "br", x: 24, y: 0 }), "Window at the bottom edge, 24 pixels from the right");
    assert.equal(spotWords({ corner: "tl", x: 0, y: 40 }), "Window at the left edge, 40 pixels from the top");
    assert.equal(spotWords({ corner: "br", x: 120, y: 40 }), "Window 120 pixels from the right and 40 pixels from the bottom");
  });

  test("a narrow window's header keeps one row: the badge moves to the vitals line first, then a touch device's grip becomes its dots, and narrower it folds (W5B-P-3)", () => {
    assert.equal(headerRowMin("button", true), 265);
    assert.equal(headerRowMin("button", false), 210);
    assert.equal(headerRowMin("dots", false), 182);
    assert.equal(WINDOW_FOLD_BELOW, 182);
    const touch = (width: number) => headerLayout(width, false);
    assert.deepEqual(touch(316), { grip: "button", badgeInHeader: true });
    assert.deepEqual(touch(265), { grip: "button", badgeInHeader: true });
    // 844 x 390 at 130% beside a sheet: 246 px. The grip stays a button, a badge goes under the name.
    assert.deepEqual(touch(264), { grip: "button", badgeInHeader: false });
    assert.deepEqual(touch(246), { grip: "button", badgeInHeader: false });
    assert.deepEqual(touch(210), { grip: "button", badgeInHeader: false });
    // 667 x 375 at 130%: 189 px. The dots, down to the fold.
    assert.deepEqual(touch(209), { grip: "dots", badgeInHeader: false });
    assert.deepEqual(touch(189), { grip: "dots", badgeInHeader: false });
    assert.deepEqual(touch(182), { grip: "dots", badgeInHeader: false });
    // A computer keeps the grip a button, the keys' control.
    assert.deepEqual(headerLayout(189, true), { grip: "button", badgeInHeader: false });
  });
});

describe("the window's size on a computer (docs/design/design-v1-token-window.md 5 and 6)", () => {
  test("held by a drag or a resize, a window keeps the edge its corner anchors, so content that shrinks moves only its far edge (W5-ASTRA-05)", () => {
    const viewport = { width: 920, height: 800 };
    const box = { left: 400, top: 300, width: 500, height: 432 };
    for (const corner of ["br", "bl"] as const) assert.deepEqual(heldPlace(box, corner, viewport), { left: 400, width: 500, maxHeight: 432, bottom: 800 - 732 });
    for (const corner of ["tr", "tl"] as const) assert.deepEqual(heldPlace(box, corner, viewport), { left: 400, width: 500, maxHeight: 432, top: 300 });
  });

  test("the size key reads a width, a height or both, and anything else as the default, stored as no key", () => {
    assert.deepEqual(parseSize('{"w":400,"h":300}'), { w: 400, h: 300 });
    assert.deepEqual(parseSize('{"w":400}'), { w: 400 });
    assert.deepEqual(parseSize('{"h":300}'), { h: 300 });
    assert.deepEqual(parseSize('{"w":1,"h":4096}'), { w: 1, h: 4096 });
    for (const bad of [null, "", "{", "[]", "null", "{}", '"400"', '{"w":1.5}', '{"w":-1}', '{"w":0}', '{"w":4097}', '{"w":"400"}', '{"w":400,"h":0}', '{"x":3}']) {
      assert.deepEqual(parseSize(bad), NO_SIZE, String(bad));
    }
    assert.equal(sizeText(NO_SIZE), null);
    assert.equal(sizeText({ w: 400 }), '{"w":400}');
    assert.equal(sizeText({ w: 400, h: 300 }), '{"w":400,"h":300}');
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    writeSize({ h: 300 }, storage);
    assert.equal(kept.get(SIZE_KEY), '{"h":300}');
    assert.deepEqual(readSize(storage), { h: 300 });
    writeSize(NO_SIZE, storage);
    assert.equal(kept.has(SIZE_KEY), false);
    const blocked = {
      getItem: (): string | null => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    assert.deepEqual(readSize(blocked), NO_SIZE);
    assert.doesNotThrow(() => writeSize({ w: 1 }, blocked));
  });

  // 1280 x 800 with the side panel shown: a 920 px map, its free area 904 x 672 from (8, 60).
  const chrome: Chrome = { ...DEFAULT_CHROME, top: 52, bottom: 60 };
  const base = { layout: { width: 1280, height: 800 }, viewport: { width: 920, height: 800 }, chrome, foot: 0, anchor: null, spot: DEFAULT_SPOT, column: null, width: 316 };
  const boxOf = (placed: ReturnType<typeof placeBar>, height: number) => hangBox(placed!.hang, height);

  test("a row that comes with a step goes over the stepper where the window grows upward, and under it where it draws from its top", () => {
    const foot = placeBar({ ...base, height: 548 })!;
    assert.equal(foot.hang.anchor, "bottom");
    const room = foot.hang.room;
    assert.equal(rowsGoOver(foot.hang, "dock", 548), true);
    assert.equal(rowsGoOver(foot.hang, "compact", 548), true);
    assert.equal(rowsGoOver(foot.hang, "dock", room + 200), false, "cut short, it draws from its top");
    assert.equal(rowsGoOver(foot.hang, "dock", room), false);
    // A row of 52 px with room for 30: over the stepper it moves that down 22, under it up 30.
    assert.equal(rowsGoOver(foot.hang, "dock", room - 30), true);
    assert.equal(rowsGoOver(foot.hang, "dock", room - 20), false, "with room for 20, a row under it moves it less");
    assert.equal(rowsGoOver({ anchor: "top", room }, "dock", 300), false, "one that hangs from its top grows downward");
    assert.equal(rowsGoOver(foot.hang, "span", 300), false, "an upright phone's bar keeps its height");
  });

  test("the width is the stored one, never under the default, at most the room, and the height a cap after everything else", () => {
    const plain = placeBar({ ...base, height: 548, resizable: true });
    assert.deepEqual(boxOf(plain, 548), { left: 912 - 316, top: 732 - 548, width: 316, height: 548 });
    // The free sides of a resizable window keep 12 px for its handle: its room is 4 px less at the top.
    assert.equal(plain!.hang.room, 668);
    assert.deepEqual(plain!.room, { left: 12, top: 64, width: 900, height: 668 });
    const sized = placeBar({ ...base, height: 548, resizable: true, size: { w: 600, h: 400 } });
    assert.deepEqual(boxOf(sized, 548), { left: 912 - 600, top: 732 - 400, width: 600, height: 400 });
    // The largest: the room, 12 px from the free area's far edges and 8 from its anchored ones.
    const largest = placeBar({ ...base, height: 2000, resizable: true, size: { w: 4096, h: 4096 } });
    assert.deepEqual(boxOf(largest, 2000), { left: 12, top: 64, width: 900, height: 668 });
    assert.equal(placeBar({ ...base, height: 548, resizable: true, size: { w: 200 } })!.hang.width, 316, "never under the default width");
    assert.deepEqual(boxOf(placeBar({ ...base, height: 548, resizable: true, size: { w: 1, h: 1 } }), 548), { left: 912 - 316, top: 732 - 152, width: 316, height: 152 }, "the smallest: the default width by 152");
    // At the top left, the far sides are the right and the bottom.
    const topLeft = placeBar({ ...base, spot: { corner: "tl", x: 0, y: 0 }, height: 2000, resizable: true, size: { w: 4096, h: 4096 } });
    assert.deepEqual(boxOf(topLeft, 2000), { left: 8, top: 60, width: 900, height: 668 });
    // A touch device keeps today's sizes, and the stored size stays stored.
    const touch = placeBar({ ...base, height: 548, resizable: false, size: { w: 600, h: 200 } });
    assert.deepEqual(boxOf(touch, 548), { left: 912 - 316, top: 732 - 548, width: 316, height: 548 });
    assert.equal(touch!.hang.room, 672);
    // Compact ignores it too.
    const short = { width: 844, height: 200 };
    const compact = placeBar({ ...base, layout: short, viewport: short, height: 300, resizable: true, size: { w: 600, h: 100 } });
    assert.equal(compact!.mode, "compact");
    assert.equal(compact!.hang.width, 316);
    assert.equal(compact!.resizable, false);
    assert.equal(compact!.hang.room, compactHang(short, short, chrome, 316).room);
  });

  test("the cap applies after the lane, stacked, beside and summarized, and a window the lane moves down keeps min(content, cap)", () => {
    // Stacked under a 150 px first card: 12 px below it for a resizable window whose top is free, 8 for a touch one.
    const column = { top: 60, content: 150, first: 150 };
    const stacked = placeBar({ ...base, column, height: 548, resizable: true, size: { h: 400 } });
    assert.equal(stacked!.lane, "stacked");
    assert.deepEqual(boxOf(stacked, 548), { left: 912 - 316, top: 732 - 400, width: 316, height: 400 });
    const tall = placeBar({ ...base, column, height: 2000, resizable: true });
    assert.equal(boxOf(tall, 2000).top, 60 + 150 + 12);
    assert.equal(boxOf(placeBar({ ...base, column, height: 2000, resizable: false }), 2000).top, 60 + 150 + 8);
    // Raised 200 px in its corner, the lane moves it down: it keeps min(content, cap) of height.
    const raised = placeBar({ ...base, spot: { corner: "br", x: 0, y: 200 }, column, height: 548, resizable: true, size: { h: 400 } });
    assert.equal(boxOf(raised, 548).height, 400);
    assert.ok(boxOf(raised, 548).top >= 60 + 150 + 12);
    // Beside the lane, at most the room left of it, 12 px from the free area's left edge.
    const deep = { top: 60, content: 700, first: 700 };
    const beside = placeBar({ ...base, column: deep, height: 548, resizable: true, size: { w: 600, h: 300 } });
    assert.equal(beside!.lane, "beside");
    assert.deepEqual(boxOf(beside, 548), { left: 12, top: 732 - 300, width: 600 - 12, height: 300 });
    // Summarized on a narrow map, the cap still applies.
    const narrow = { width: 540, height: 800 };
    const summary = placeBar({ ...base, viewport: narrow, column: deep, height: 548, resizable: true, size: { h: 200 } });
    assert.equal(summary!.lane, "summary");
    assert.equal(boxOf(summary, 548).height, 200);
    // Where a pan expects it: the same box.
    const rest = restingBar({ ...base, column, height: 548, resizable: true, size: { h: 400 } });
    assert.deepEqual(rest!.box, boxOf(stacked, 548));
    assert.equal(rest!.resizes, true);
  });

  test("a resize keeps the edges at the spot's corner and moves the far ones, within its limits, from every corner", () => {
    const room = { left: 12, top: 64, width: 900, height: 668 };
    const start = { left: 596, top: 184, width: 316, height: 548 };
    const limits = resizeLimits({ box: start, corner: "br", room, defaultWidth: 316, content: 548 });
    assert.deepEqual(limits, { minWidth: 316, maxWidth: 900, minHeight: 152, maxHeight: 548 });
    const at = (corner: Corner, part: ResizePart, dx: number, dy: number, box = start, l = limits) => resizeBox({ start: box, corner, part, dx, dy, limits: l });
    assert.deepEqual(at("br", "corner", -100, 200), { left: 496, top: 384, width: 416, height: 348 });
    assert.deepEqual(at("br", "corner", 100, -50), start, "no narrower than the default, no taller than the content");
    assert.deepEqual(at("br", "width", -100, 200), { ...start, left: 496, width: 416 }, "a band changes one dimension");
    assert.deepEqual(at("br", "height", -100, 200), { ...start, top: 384, height: 348 });
    assert.deepEqual(at("br", "corner", -5000, 5000), { left: 12, top: 732 - 152, width: 900, height: 152 }, "the room and the shortest");
    const corner = { left: 100, top: 100, width: 316, height: 300 };
    const loose = { minWidth: 316, maxWidth: 800, minHeight: 148, maxHeight: 500 };
    assert.deepEqual(at("tl", "corner", 100, 100, corner, loose), { left: 100, top: 100, width: 416, height: 400 });
    assert.deepEqual(at("tr", "corner", -100, 100, corner, loose), { left: 0, top: 100, width: 416, height: 400 });
    assert.deepEqual(at("bl", "corner", 100, -100, corner, loose), { left: 100, top: 0, width: 416, height: 400 });
    assert.equal(handleCorner("br"), "tl");
    assert.equal(handleCorner("tl"), "br");
    assert.equal(handleCorner("tr"), "bl");
    assert.equal(handleCorner("bl"), "tr");
    // A room narrower than the default leaves the room as the narrowest, and content under 152 px the shortest.
    assert.equal(resizeLimits({ box: start, corner: "br", room: { ...room, left: 912 - 250, width: 250 }, defaultWidth: 316, content: 548 }).minWidth, 250);
    assert.equal(resizeLimits({ box: start, corner: "br", room, defaultWidth: 316, content: 120 }).minHeight, 120);
  });

  test("on release, a dimension changed by no more than the slop keeps its stored value, near-defaults store none, and the spot comes from the drawn box", () => {
    const start = { left: 12, top: 184, width: 900, height: 548 };
    const release = (box: Partial<Box>, stored: BarSize = NO_SIZE) => releaseSize({ stored, start, box: { ...start, ...box }, defaultWidth: 316, tallest: 548 });
    // A stored width clamped to 900 is never written down as 900.
    assert.deepEqual(release({ height: 400 }, { w: 1100 }), { w: 1100, h: 400 });
    assert.deepEqual(release({ width: 905 }, { w: 1100 }), { w: 1100 });
    assert.deepEqual(release({ width: 340 }), {}, "24 px from the default stores none");
    assert.deepEqual(release({ width: 341 }), { w: 341 }, "25 px stores the width");
    assert.deepEqual(release({ width: 400.4, height: 524 }), { w: 400 }, "24 px from the most it may take stores no height");
    assert.deepEqual(release({ width: 400, height: 523 }), { w: 400, h: 523 });
    assert.equal(sizeText(release({ width: 320, height: 540 })), null, "both at their defaults: no key");
    const free = { left: 8, top: 60, width: 904, height: 672 };
    assert.deepEqual(anchoredSpot({ left: 596, top: 384, width: 316, height: 348 }, free, "br"), DEFAULT_SPOT);
    assert.deepEqual(anchoredSpot({ left: 400.4, top: 300, width: 316, height: 348 }, free, "br"), { corner: "br", x: 196, y: 84 }, "no snap");
    assert.deepEqual(anchoredSpot({ left: 20, top: 70, width: 316, height: 348 }, free, "tl"), { corner: "tl", x: 12, y: 10 });
  });

  test("a key step of the handle stores what it changed, unsnapped, and the status names the size and any limit met", () => {
    const start = { left: 596, top: 184, width: 316, height: 548 };
    const keys = (box: Partial<Box>, stored: BarSize = NO_SIZE) => keySize({ stored, start, box: { ...start, ...box }, defaultWidth: 316, tallest: 548 });
    assert.deepEqual(keys({ left: 588, width: 324 }), { w: 324 });
    assert.deepEqual(keys({ left: 588, width: 324 }, { h: 300 }), { w: 324, h: 300 }, "the other dimension keeps its value");
    assert.deepEqual(keys({ top: 192, height: 540 }), { h: 540 }, "8 px stores the height, no snap");
    const wide = { ...start, left: 588, width: 324 };
    assert.deepEqual(keySize({ stored: { w: 324 }, start: wide, box: start, defaultWidth: 316, tallest: 548 }), {}, "back exactly at the default stores none");
    const shorter = { ...start, top: 192, height: 540 };
    assert.deepEqual(keySize({ stored: { h: 540 }, start: shorter, box: start, defaultWidth: 316, tallest: 548 }), {}, "back at the tallest stores none");
    const limits = { minWidth: 316, maxWidth: 900, minHeight: 148, maxHeight: 548 };
    const met = (dx: number, dy: number, box = start) => limitMet({ start: box, box, dx, dy, corner: "br", limits });
    assert.equal(met(8, 0), "narrowest");
    assert.equal(met(0, -8), "tallest");
    assert.equal(met(-8, 0, { ...start, width: 900 }), "widest");
    assert.equal(met(0, 8, { ...start, height: 148 }), "shortest");
    assert.equal(met(-8, 0, { ...start, width: 400 }), null);
    assert.equal(sizeWords({ width: 316, height: 400 }, null), "Window 316 by 400 pixels");
    assert.equal(sizeWords({ width: 316, height: 400 }, "narrowest"), "Window 316 by 400 pixels, narrowest it can be here");
    assert.equal(sizeWords({ width: 900.2, height: 668 }, "tallest"), "Window 900 by 668 pixels, tallest it can be here");
    // Spoken in full: "px" reads as two letters on several screen readers.
    assert.equal(pixels(1), "1 pixel");
    assert.equal(pixels(24.4), "24 pixels");
  });

  test("a move by pointer or key is clamped into the room, the handle's reach on its free sides", () => {
    const free = { left: 8, top: 60, width: 904, height: 672 };
    // Nearest the bottom right: the free sides are the top and the left.
    assert.deepEqual(moveRoom({ left: 590, top: 300, width: 316, height: 400 }, free, true), { left: 12, top: 64, width: 900, height: 668 });
    assert.deepEqual(moveRoom({ left: 20, top: 70, width: 316, height: 200 }, free, true), { left: 8, top: 60, width: 900, height: 668 });
    assert.deepEqual(moveRoom({ left: 20, top: 70, width: 316, height: 200 }, free, false), free, "a touch device keeps 8 all round");
    // A wide window nearest the bottom right, pushed toward its free left side: 12 px from the free area's edge, and its anchored sides at 8.
    assert.deepEqual(clampMove({ left: 11, top: 300, width: 900, height: 400 }, free, true), { left: 12, top: 300, width: 900, height: 400 });
    assert.deepEqual(clampMove({ left: 11, top: 300, width: 900, height: 400 }, free, false), { left: 11, top: 300, width: 900, height: 400 });
    // Pushed up past the middle, its top becomes an anchored side: 8 px, as a window at a top corner keeps.
    assert.equal(clampMove({ left: 590, top: 0, width: 316, height: 400 }, free, true).top, 60);
  });
});

describe("the right lane", () => {
  const free: Box = { left: 8, top: 60, width: 904, height: 672 };
  const laneTop = free.top;
  const lane = { laneTop, laneHeight: free.height, laneLeft: laneLeft(free), besideRoom: free.width - 312, content: 900 };
  const home: Hang = spotHang(DEFAULT_SPOT, free, { width: 304, height: 900 });

  test("with no column there is no gap, and the bar takes the whole lane", () => {
    assert.deepEqual(shareLane({ ...lane, hang: home, column: null }), { lane: "none", hang: home });
    assert.deepEqual(shareLane({ ...lane, hang: home, column: { top: laneTop, content: 0, first: 0 } }), { lane: "none", hang: home });
    assert.equal(home.room, 672);
  });

  test("stacked: the column keeps its first card and the bar sits 8 px under it, down to its floor", () => {
    const column = { top: laneTop, content: 140, first: 140 };
    const shared = shareLane({ ...lane, hang: home, column });
    assert.equal(shared.lane, "stacked");
    assert.equal(shared.hang.room, 672 - 148);
    assert.equal(hangBox(shared.hang, 2000).top, laneTop + 148);
    assert.equal(columnRoom({ lane: "stacked", columnTop: laneTop, bar: hangBox(shared.hang, 2000) }), 140);
    // A short bar leaves the column more of the lane.
    const short = hangBox(shareLane({ ...lane, hang: home, column }).hang, 200);
    assert.equal(columnRoom({ lane: "stacked", columnTop: laneTop, bar: short }), 672 - 200 - 8);
    // The first card may take all but the floor.
    const tall = shareLane({ ...lane, hang: home, column: { ...column, first: 672 - 8 - 120 } });
    assert.equal(tall.lane, "stacked");
    assert.equal(tall.hang.room, 120);
  });

  test("a bar dropped on the column is pushed under its first card", () => {
    const dropped = spotHang({ corner: "tr", x: 0, y: 10 }, free, { width: 304, height: 200 });
    const shared = shareLane({ ...lane, hang: dropped, column: { top: laneTop, content: 150, first: 150 } });
    assert.equal(shared.lane, "stacked");
    assert.equal(shared.hang.at, laneTop + 158);
    assert.equal(shared.hang.room, 672 - 158);
  });

  test("a bar hung by its bottom moves down under a tall first card instead of shrinking, as far as the lane's bottom", () => {
    const short: Box = { left: 8, top: 60, width: 904, height: 400 };
    const column = { top: 60, content: 272, first: 272 };
    const at = { laneTop: 60, laneHeight: 400, column, laneLeft: laneLeft(short), besideRoom: short.width - 312 };
    // A bottom right spot 80 px up: the first card ends at 340, and the lane at 460.
    const raised = spotHang({ corner: "br", x: 0, y: 80 }, short, { width: 304, height: 300 });
    assert.equal(raised.at, 380);
    const tall = shareLane({ ...at, hang: raised, content: 300 });
    assert.equal(tall.lane, "stacked");
    assert.deepEqual({ at: tall.hang.at, room: tall.hang.room }, { at: 460, room: 120 }, "the bar keeps its floor at the lane's bottom");
    const shorter = shareLane({ ...at, hang: raised, content: 100 });
    assert.deepEqual({ at: shorter.hang.at, room: shorter.hang.room }, { at: 440, room: 100 }, "a short bar moves down only as far as it needs");
    const clear = shareLane({ ...at, hang: raised, content: 30 });
    assert.deepEqual({ at: clear.hang.at, room: clear.hang.room }, { at: 380, room: 40 }, "a bar already clear of the card stays where it is");
  });

  test("an upright phone's strip stands at the free area's foot whatever its token and content, and the column stacks above it or shows its summary row (docs/design/design-v1-bar-compact.md 3)", () => {
    const chrome: Chrome = { top: 52, bottom: 60, controls: 60, toolbar: 60, safe: NONE, sheet: 0 };
    const phoneView = { width: 390, height: 844 };
    const at = (y: number, height: number, column: { top: number; content: number; first: number } | null, extra: Record<string, unknown> = {}) =>
      placeBar({ layout: phoneView, viewport: phoneView, chrome, foot: 0, anchor: { x: 200, y }, spot: DEFAULT_SPOT, height, column, ...extra });
    const check = { top: 60, content: 122, first: 122 };
    for (const y of [120, 300, 560, 700, 900]) {
      for (const height of [80, 200, 900]) {
        const placed = at(y, height, check);
        assert.ok(placed && placed.mode === "span");
        assert.deepEqual(hangBox(placed.hang, placed.hang.room), { left: 8, top: 662, width: 374, height: 114 }, `a ${height} px bar for a token at ${y}`);
        assert.equal(placed.lane, "stacked");
      }
    }
    // A first card that leaves under 44 px of map above the strip gives way to the summary row.
    assert.equal(at(300, 200, { top: 60, content: 543, first: 543 })?.lane, "summary");
    assert.equal(at(300, 200, null)?.lane, "none");
    // Expanded, from the same foot up, and the column stacks only where the bar keeps 166 px under its first card.
    const expanded = at(300, 200, check, { state: "expanded", expandedHeight: 400 });
    assert.deepEqual(hangBox(expanded!.hang, expanded!.hang.room), { left: 8, top: 376, width: 374, height: 400 });
    assert.equal(expanded?.lane, "stacked");
    assert.equal(at(300, 200, { top: 60, content: 543, first: 543 }, { state: "expanded", expandedHeight: 400 })?.lane, "summary");
    // Before its height is worked out, an expanded bar draws as the strip.
    assert.equal(at(300, 200, check, { state: "expanded", expandedHeight: null })?.hang.room, 114);
    // A roll card standing at the foot lifts it, and one that yields leaves it on the toolbar.
    assert.equal(at(300, 200, null, { foot: 120 })?.hang.at, 776 - 120);
    assert.equal(at(300, 200, null, { foot: 120, restFoot: 0 })?.hang.at, 776);
    // At 320 x 480 at 130% under a check's summary row, a held strip keeps its 94 px whatever the free area does.
    const tiny = { width: 246, height: 369 };
    const cramped = placeBar({ layout: tiny, viewport: tiny, chrome: phone({ band: false, options: false, safe: { top: 44, side: 0, bottom: 34 } }), foot: 0, anchor: { x: 60, y: 230 }, spot: DEFAULT_SPOT, height: 400, column: { top: 104, content: 140, first: 140 }, heldMode: "span" });
    assert.equal(cramped?.mode, "span");
    assert.equal(cramped?.lane, "summary");
    assert.equal(cramped?.hang.room, restHeight(369 - 96 - 94 - 16));
  });

  test("beside at exactly 230 px left of the lane, and the summary row at 229", () => {
    const short: Box = { left: 8, top: 60, width: 312 + BESIDE_MIN, height: 200 };
    const hang = spotHang(DEFAULT_SPOT, short, { width: 304, height: 400 });
    const column = { top: 60, content: 200, first: 150 };
    const beside = shareLane({ hang, laneTop: 60, laneHeight: 200, column, laneLeft: laneLeft(short), besideRoom: BESIDE_MIN, content: 400 });
    assert.equal(beside.lane, "beside");
    assert.deepEqual({ left: beside.hang.left, width: beside.hang.width, room: beside.hang.room }, { left: 8, width: 230, room: 200 });
    assert.equal(overlapsLane(beside.hang, short), false, "a bar beside the lane leaves the column the lane whole");
    const narrower: Box = { ...short, width: 312 + BESIDE_MIN - 1 };
    const summary = shareLane({ hang: spotHang(DEFAULT_SPOT, narrower, { width: 304, height: 400 }), laneTop: 60, laneHeight: 200, column, laneLeft: laneLeft(narrower), besideRoom: BESIDE_MIN - 1, content: 400 });
    assert.equal(summary.lane, "summary");
    assert.equal(summary.hang.room, 200 - 52);
    assert.equal(columnRoom({ lane: "summary", columnTop: 60, bar: hangBox(summary.hang, 400) }), 44);
  });

  test("a lane of 0 or less gives a defined, empty result", () => {
    for (const height of [0, -20]) {
      const hang: Hang = { left: 0, width: 230, anchor: "bottom", at: 60 + height, room: 0 };
      const shared = shareLane({ hang, laneTop: 60, laneHeight: height, column: { top: 60, content: 100, first: 80 }, laneLeft: -82, besideRoom: -82, content: 300 });
      assert.equal(shared.lane, "summary");
      assert.equal(shared.hang.room, 0);
      assert.equal(hangBox(shared.hang, 300).height, 0);
    }
  });

  test("a bar that does not overlap the lane across changes nothing", () => {
    const left = spotHang({ corner: "bl", x: 0, y: 0 }, free, { width: 304, height: 300 });
    assert.equal(overlapsLane(left, free), false);
    assert.equal(overlapsLane(home, free), true);
  });

  test("hidden cards keep their heights at the column's new top, so a band or a notice that moves the summary row moves the bar too", () => {
    const shown = columnFacts(null, { top: 60, measured: { content: 300, first: 150 } });
    assert.deepEqual(shown, { top: 60, content: 300, first: 150 });
    assert.equal(columnFacts(shown, { top: 60, measured: { content: 300, first: 150 } }), shown, "nothing changed, the same object");
    // Summarized: the cards are hidden, and the band arrives, 48 px down.
    const moved = columnFacts(shown, { top: 108, measured: null });
    assert.deepEqual(moved, { top: 108, content: 300, first: 150 });
    assert.equal(columnFacts(moved, { top: 108, measured: null }), moved);
    assert.equal(columnFacts(null, { top: 108, measured: null }), null, "nothing measured yet stays nothing");
    assert.equal(columnFacts(moved, { top: 108, measured: { content: 0, first: 0 } }), null, "a drawn column with no card publishes none");
    // A summary row beside a compact bar: the row moves with the top, and the bar keeps below it.
    const free: Box = { left: 55, top: 60, width: 259, height: 157 };
    const hang = compactHang({ width: 369, height: 246 }, { width: 369, height: 246 }, phone({ band: false, options: true, safe: { top: 0, side: 47, bottom: 21 } }));
    const at = (column: { top: number; content: number; first: number }) =>
      hangBox(shareLane({ hang, laneTop: free.top, laneHeight: hang.room, column, laneLeft: laneLeft(free), besideRoom: free.width - 312, content: 300 }).hang, 300).top;
    assert.equal(at(moved), 108 + 52, "the bar starts under the row where it is now");
  });

  test("a roll card raised over the bars covers a lasting notice only where the room under it cannot hold the question, Later, total and Send", () => {
    // 480 x 320 at 130%, reconnecting in a fight: 246 px of page, the notice's foot near 100.
    const short = { chrome: DEFAULT_CHROME, height: 246, least: 170 };
    assert.equal(raisedCardTop({ ...short, lasting: 100 }), 0);
    assert.equal(raisedCardTop({ ...short, lasting: null }), 0);
    const room = 246 - 100 - DEFAULT_CHROME.toolbar;
    assert.equal(raisedCardTop({ ...short, lasting: 100, least: room }), 100, "just enough room");
    assert.equal(raisedCardTop({ ...short, lasting: 100, least: room + 1 }), 0, "a pixel too little");
  });

  test("a roll card raised over the bars stops at a lasting notice, whose OK must take a tap (LP93-NOTICE-2)", () => {
    const chrome = { ...DEFAULT_CHROME, safe: { ...DEFAULT_CHROME.safe, top: 20 } };
    const at = { chrome, height: 437, least: 245 };
    assert.equal(raisedCardTop({ ...at, lasting: null }), 20);
    assert.equal(raisedCardTop({ ...at, lasting: 114 }), 114);
    assert.equal(raisedCardTop({ ...at, lasting: 10 }), 20, "a notice inside the safe area");
    assert.equal(barChrome({ chrome, lasting: 117 }).top, 117);
  });

  test("the column starts below lasting notices and kept map toasts", () => {
    assert.equal(columnTop(60, null), 60);
    assert.equal(columnTop(60, 40), 60);
    assert.equal(columnTop(60, 120), 128);
    assert.equal(columnTop(60, null, 112), 120);
    assert.equal(columnTop(60, 120, 112), 128);
    assert.equal(columnTop(60, 120, 150), 158);
    assert.equal(columnTop(60, 40, 35), 60);
  });

  test("notices center left of the lane from 320 px, and span below that", () => {
    assert.deepEqual(noticePlace({ left: 8, top: 60, width: 312 + 320, height: 400 }), { left: 8, width: 320 });
    assert.equal(noticePlace({ left: 8, top: 60, width: 312 + 319, height: 400 }), null);
  });
});

describe("a map pane drawn as a card and the lane (docs/design/design-v1-look-pass-2.md 2.8)", () => {
  const chrome: Chrome = { top: 52, bottom: 60, controls: 60, toolbar: 60, safe: NONE, sheet: 0 };
  const column = { top: 60, content: 300, first: 160 };

  test("beside where the room left of the lane holds the pane and both its margins, else the summary row", () => {
    assert.equal(paneLane({ laneLeft: 296 + 16, roomLeft: 0, width: 296 }), "beside");
    assert.equal(paneLane({ laneLeft: 296 + 15, roomLeft: 0, width: 296 }), "summary");
    assert.equal(paneLane({ laneLeft: 296 + 16 + 40, roomLeft: 40, width: 296 }), "beside", "from the room's own left edge");
  });

  test("the lane is the token window's, and its top where the column's row stands", () => {
    assert.deepEqual(paneLaneBox({ viewport: { width: 1440, height: 900 }, chrome, column, folded: false }), { left: 1440 - EDGE - LANE_WIDTH, top: 60 });
    assert.deepEqual(paneLaneBox({ viewport: { width: 1440, height: 900 }, chrome, column: { ...column, row: 12 }, folded: false }), { left: 1440 - EDGE - LANE_WIDTH, top: 12 }, "a row risen over the bars");
    // A phone's sheet on the right in landscape: the column steps left of it, and the lane with it.
    assert.deepEqual(paneLaneBox({ viewport: { width: 844, height: 390 }, chrome: { ...chrome, sheet: 340 }, column, folded: false }), { left: 844 - 340 - EDGE - LANE_WIDTH, top: 60 });
    // The right safe area takes its share.
    assert.equal(paneLaneBox({ viewport: { width: 844, height: 390 }, chrome: { ...chrome, safe: { ...NONE, right: 47 } }, column, folded: false })?.left, 844 - 47 - EDGE - LANE_WIDTH);
  });

  test("no lane with no card, before the chrome is measured, or with the column folded under a sheet", () => {
    const viewport = { width: 1440, height: 900 };
    assert.equal(paneLaneBox({ viewport, chrome, column: null, folded: false }), null);
    assert.equal(paneLaneBox({ viewport, chrome: null, column, folded: false }), null);
    assert.equal(paneLaneBox({ viewport, chrome, column, folded: true }), null);
  });
});

describe("fit and find keep clear of the bar", () => {
  const viewport = { width: 920, height: 800 };
  const bars = { top: 52, right: 0, bottom: 60, left: 0 };
  const lane = 920 - 8 - 312;
  /** What the bars and the window leave of the map, as every move reads it (clearMap.ts). */
  const clear = (bar: Parameters<typeof windowCover>[0]) => clearBeforeFloor(viewport, bars, [windowCover(bar, 1)], 1);

  test("a bar in the lane covers the lane's side, whatever its height", () => {
    for (const height of [120, 300, 600]) {
      assert.deepEqual(clear({ box: { left: lane + 8, top: 732 - height, width: 304, height }, laneLeft: lane, freeRight: 912 }), { ...bars, right: 320 });
    }
  });

  test("a bar elsewhere covers the side that leaves the largest clear rectangle, with the 8 px past the frame of one that resizes", () => {
    const at = (left: number, top: number, width = 304, height = 200) => clear({ box: { left, top, width, height }, laneLeft: lane, freeRight: 912, resizes: true });
    assert.deepEqual(at(8, 300), { ...bars, left: 320 });
    assert.equal(at(400, 300, 304, 200).right, 528);
    // On a chrome drawn at 200%, twice as far.
    assert.deepEqual(windowCover({ box: { left: 400, top: 300, width: 608, height: 400 }, laneLeft: lane, freeRight: 912 * 2, resizes: true }, 2).box, { left: 384, top: 284, width: 640, height: 432 });
    assert.deepEqual(at(8, 60, 900, 150), { ...bars, top: 218 });
    assert.deepEqual(at(8, 580, 900, 150), { ...bars, bottom: 228 });
    // On a touch screen nothing past the frame takes a press, which leaves 132 px beside a window on a very short screen, just worth framing in.
    const touch = { box: { left: 140, top: 60, width: 320, height: 160 }, laneLeft: 0, freeRight: 452 };
    assert.deepEqual(windowCover(touch, 1).box, touch.box);
    assert.deepEqual(clearBeforeFloor({ width: 460, height: 280 }, bars, [windowCover(touch, 1)], 1), { ...bars, right: 320 });
  });

  test("a window against the free area's right edge covers the right side from its own left edge when wider than the lane, and the lane when narrower, whatever its height (docs/design/design-v1-token-window.md 9.1)", () => {
    const right = (width: number, top: number, height: number) => clear({ box: { left: 912 - width, top, width, height }, laneLeft: lane, freeRight: 912, resizes: true });
    for (const [top, height] of [[60, 120], [400, 332], [60, 672]] as const) {
      assert.deepEqual(right(316, top, height), { ...bars, right: 920 - (912 - 316) + 8 });
      assert.deepEqual(right(600, top, height), { ...bars, right: 920 - (912 - 600) + 8 });
      assert.deepEqual(right(300, top, height), { ...bars, right: 320 });
    }
    // Off the right edge and out of the lane, as before: the largest clear rectangle.
    assert.equal(clear({ box: { left: 400, top: 300, width: 316, height: 200 }, laneLeft: lane, freeRight: 912, resizes: true }).right, 528);
    assert.equal(clear({ box: { left: 312, top: 60, width: 600, height: 200 }, laneLeft: lane, freeRight: 912 }).right, 608, "one that does not resize, from its own edge");
  });

  test("a map pane's own point lands in what the bars and the window leave", () => {
    assert.deepEqual(clearAnchor({ x: 460, y: 400 }, viewport, bars, { ...bars, right: 320 }), { x: 300, y: 400 });
    assert.deepEqual(clearAnchor({ x: 460, y: 400 }, viewport, bars, bars), { x: 460, y: 400 });
  });

  test("a bar about to open rests at its spot with the height it last had, and an upright phone's at the foot as the strip or its expanded bar (docs/design/design-v1-bar-compact.md 4)", () => {
    const chrome: Chrome = { top: 52, bottom: 60, controls: 60, toolbar: 60, safe: NONE, sheet: 0 };
    const rest = restingBar({ layout: { width: 1280, height: 800 }, viewport, chrome, spot: DEFAULT_SPOT, height: 250, column: null });
    assert.deepEqual(rest, { box: { left: 920 - 8 - 304, top: 800 - 60 - 8 - 250, width: 304, height: 250 }, laneLeft: lane, freeRight: 912, mode: "dock" });
    // 390 x 844: the free area runs from 60 to 776, so the strip stands from 662, whatever the height the bar last had.
    const phoneView = { width: 390, height: 844 };
    const upright = { layout: phoneView, viewport: phoneView, chrome, spot: DEFAULT_SPOT, height: 250, column: null };
    assert.deepEqual(restingBar(upright), { box: { left: 8, top: 662, width: 374, height: 114 }, laneLeft: 382 - 312, freeRight: 382, mode: "span" });
    assert.deepEqual(restingBar({ ...upright, state: "expanded", expandedHeight: 400 })?.box, { left: 8, top: 376, width: 374, height: 400 }, "expanded, as it stays while the bar is open");
    // A roll card standing at the foot lifts it, and one that yields to it leaves it on the toolbar.
    assert.equal(restingBar({ ...upright, foot: 120 })?.box.top, 662 - 120);
    assert.equal(restingBar({ ...upright, foot: 120, restFoot: 0 })?.box.top, 662);
  });

  test("a bar about to open shares the lane with the column as the drawn bar will, so a pan never lands a token under it", () => {
    // 1180 x 390: an 820 px map, and a 150 px first card leaves the bar too little under it, so it moves beside the lane.
    const chrome: Chrome = { top: 52, bottom: 60, controls: 60, toolbar: 60, safe: NONE, sheet: 0 };
    const map = { width: 820, height: 390 };
    const column = { top: 60, content: 150, first: 150 };
    const input = { layout: { width: 1180, height: 390 }, viewport: map, chrome, spot: DEFAULT_SPOT, height: 300, foot: 0, column };
    const rest = restingBar(input);
    const drawn = placeBar({ ...input, anchor: { x: 400, y: 200 } });
    assert.ok(rest && drawn);
    assert.equal(drawn.lane, "beside");
    assert.deepEqual(rest.box, hangBox(drawn.hang, 300));
    assert.equal(rest.box.left + rest.box.width, 820 - 8 - 312, "the resting bar sits left of the lane, where the drawn one will");
  });
});

describe("the alerts column's summary row on a short screen", () => {
  // 480 x 320 at 130% as layout px: the row's usual place is 60 to 104, under a 52 px top bar.
  const row = { left: 55, right: 314, top: 60, height: 44 };
  const base = { minLeft: 20, ceiling: 0, taken: [], controls: [], gap: 8, minWidth: 44 };

  test("keeps its place while the tool's buttons stand below it", () => {
    assert.deepEqual(raisedRow({ ...base, row, floor: 140 }), { top: 60, left: 55, right: 314 });
  });

  test("rises just above the tool's buttons, stopping 8 px left of End turn in the band and sliding left over the band's name", () => {
    const endTurn = { left: 220, top: 58, right: 300, bottom: 102 };
    assert.deepEqual(raisedRow({ ...base, row: { ...row, top: 108 }, floor: 132, controls: [endTurn] }), { top: 88, left: 20, right: 212 });
  });

  test("never meets a lasting notice, and rises over the top bar's row past it, short of its buttons", () => {
    const notice = { top: 52, bottom: 126 };
    const find = { left: 280, top: 4, right: 324, bottom: 48 };
    assert.deepEqual(raisedRow({ ...base, row: { ...row, top: 134 }, floor: 113, taken: [notice], controls: [find] }), { top: 8, left: 20, right: 272 });
  });

  test("its tap shows the cards in the column where the first fits whole down to the toolbar, and over the screen otherwise", () => {
    // The column's room from its usual top, its 8 px top padding included, and the room in the alerts' body over the screen down to the toolbar.
    assert.equal(askedAlerts({ first: 80, column: 113, overlay: 100 }), "column");
    assert.equal(askedAlerts({ first: 105, column: 113, overlay: 100 }), "column");
    assert.equal(askedAlerts({ first: 100, column: 98, overlay: 100 }), "overlay");
    assert.equal(askedAlerts({ first: 121, column: 113, overlay: 100 }), "fullScreen", "a check at 480 x 320 at 130% with the Ruler");
    assert.equal(askedAlerts({ first: 121, column: -12, overlay: 100 }), "fullScreen", "under the Starting view notice, which reaches past the toolbar's top");
  });

  test("with no spot above the tool's buttons, as when capped options scroll, the caller lets the floor go and takes the highest spot left of the top bar's buttons", () => {
    const find = { left: 280, top: 4, right: 324, bottom: 48 };
    const input = { ...base, row, floor: 38, controls: [find] };
    assert.equal(raisedRow(input), null);
    assert.deepEqual(raisedRow({ ...input, floor: Infinity, highest: true }), { top: 0, left: 20, right: 272 });
  });

  test("takes the rightmost gap between the top bar's buttons wide enough, over the room's name or a chip that is not a button, and is null with none", () => {
    const notice = { top: 52, bottom: 126 };
    const atItsLeft = { left: 60, top: 0, right: 104, bottom: 52 };
    assert.deepEqual(raisedRow({ ...base, row: { ...row, top: 134 }, floor: 113, taken: [notice], controls: [atItsLeft] }), { top: 8, left: 112, right: 314 });
    // A DM's top bar on a wide phone: the turn strip spans the row's own place, so it moves left to the gap between the DM chip and the strip.
    const wide = { left: 300, right: 600, top: 60, height: 44 };
    const chip = { left: 180, top: 4, right: 230, bottom: 48 };
    const strip = { left: 320, top: 4, right: 620, bottom: 48 };
    assert.deepEqual(raisedRow({ ...base, row: wide, floor: 50, controls: [chip, strip], highest: true }), { top: 0, left: 238, right: 312 });
    const wall = { left: 0, top: 0, right: 700, bottom: 52 };
    assert.equal(raisedRow({ ...base, row: { ...row, top: 134 }, floor: 113, taken: [notice], controls: [wall] }), null);
  });
});

describe("the alerts column's cards", () => {
  test("take the map less the safe areas and a sheet, up to 300 px, with room for their shadow", () => {
    assert.deepEqual(columnCards({ mapWidth: 844, sheet: 0, safe: { left: 47, right: 47 } }), { card: 300, shadowLeft: 20 });
    assert.deepEqual(columnCards({ mapWidth: 369, sheet: 0, safe: { left: 47, right: 47 } }), { card: 259, shadowLeft: 20 });
    assert.deepEqual(columnCards({ mapWidth: 649, sheet: 340, safe: { left: 47, right: 47 } }), { card: 246, shadowLeft: 20 });
  });

  test("spanning notices center beside the lane where 320 px are left there, else span the map", () => {
    const narrow = freeArea({ width: 649, height: 300 }, phone({ band: false, options: "merged", safe: { top: 0, side: 47, bottom: 21 } }));
    assert.equal(noticePlace(narrow), null);
    const sideways = freeArea({ width: 844, height: 390 }, phone({ band: false, options: "merged", safe: { top: 0, side: 47, bottom: 21 } }));
    assert.deepEqual(noticePlace(sideways), { left: 55, width: 422 }, "with no rail, 844 x 390 leaves 422 px beside the lane");
    const wide = freeArea({ width: 1032, height: 480 }, DEFAULT_CHROME);
    assert.deepEqual(noticePlace(wide), { left: wide.left, width: wide.width - LANE_WIDTH });
  });
});

describe("a summary row risen over the bars (follow-up to docs/design/design-v1-bar-dock.md 1.3)", () => {
  test("the bar under a summary row that rose leaves its old place to the bar, never past the lane's top", () => {
    const lane = { laneTop: 122, laneHeight: 95, besideRoom: 0 };
    assert.deepEqual(laneChoice({ ...lane, column: { top: 122, content: 110, first: 110 } }), { lane: "summary", floor: 122 + SUMMARY_ROW + EDGE }, "the row at its place");
    assert.deepEqual(laneChoice({ ...lane, column: { top: 122, content: 110, first: 110, row: 8 } }), { lane: "summary", floor: 122 }, "the row in the top bar's row");
    assert.deepEqual(laneChoice({ ...lane, column: { top: 100, content: 44, first: 44 } }), { lane: "summary", floor: 152 }, "a row at its place above the lane keeps the bar under it");
    assert.deepEqual(laneChoice({ ...lane, column: { top: 8, content: 44, first: 44 } }), { lane: "stacked", floor: 122 }, "a row standing for the cards, risen above the lane");
  });

  test("a bar stacked under the first card leaves room for the column's fade while more cards follow (lane B, 844 x 390)", () => {
    const lane = { laneTop: 60, laneHeight: 300, besideRoom: 0 };
    assert.deepEqual(laneChoice({ ...lane, column: { top: 60, content: 90, first: 90 } }), { lane: "stacked", floor: 60 + 90 + EDGE }, "one card: no fade");
    assert.deepEqual(laneChoice({ ...lane, column: { top: 60, content: 250, first: 90 } }), { lane: "stacked", floor: 60 + 90 + EDGE + COLUMN_FADE }, "more cards: the fade lies past the first");
    assert.deepEqual(laneChoice({ ...lane, column: { top: 60, content: 120, first: 90 } }), { lane: "stacked", floor: 60 + 120 + EDGE }, "what follows is shorter than the fade: it shows whole, with no fade");
    assert.deepEqual(laneChoice({ ...lane, column: { top: 60, content: 250, first: 90 }, floorGap: 10 }), { lane: "stacked", floor: 60 + 90 + EDGE + COLUMN_FADE + 10 }, "the handle's reach on top");
    // The fade's room counts toward the bar's floor: 120 px left stacks, 119 gives way.
    const at = (first: number) => laneChoice({ ...lane, besideRoom: BESIDE_MIN, column: { top: 60, content: 400, first } }).lane;
    assert.equal(at(300 - 120 - EDGE - COLUMN_FADE), "stacked");
    assert.equal(at(300 - 120 - EDGE - COLUMN_FADE + 1), "beside");
  });

  test("the fade's room changes nothing for a lone first card or a lone turn card, and a lane too tight for it never stacks with the first card cut (CCB-ASTRA-08)", () => {
    const lane = { laneTop: 60, laneHeight: 300, besideRoom: 0 };
    // A lone first card: the floor the rule gave before the fade's room, 8 px under the card.
    for (const first of [44, 90, 172]) assert.deepEqual(laneChoice({ ...lane, column: { top: 60, content: first, first } }), { lane: "stacked", floor: 60 + first + EDGE }, `a lone ${first} px card`);
    // A lone turn card publishes no first card (CCB-OPUS-2), so it has no fade's room either.
    assert.deepEqual(laneChoice({ ...lane, column: { top: 60, content: 44, first: 0, cover: 44 } }), { lane: "none", floor: 60 });
    // Where the first card and the fade's room leave the bar less than its floor: beside where it fits, else the summary row, never stacked over the fade.
    const tight = { top: 60, content: 300, first: 300 - 120 - EDGE - COLUMN_FADE + 1 };
    assert.equal(laneChoice({ ...lane, besideRoom: BESIDE_MIN, column: tight }).lane, "beside");
    assert.deepEqual(laneChoice({ ...lane, column: tight }), { lane: "summary", floor: 60 + SUMMARY_ROW + EDGE });
    // The same card alone still stacks: the room is only kept while more cards follow.
    assert.equal(laneChoice({ ...lane, column: { ...tight, content: tight.first } }).lane, "stacked");
  });

  test("the column's facts keep the row's place, and the same object when nothing changed", () => {
    const facts = columnFacts(null, { top: 122, measured: { content: 110, first: 110 } })!;
    assert.equal(facts.row, undefined);
    const raised = columnFacts(facts, { top: 122, measured: null, row: 8 })!;
    assert.equal(raised.row, 8);
    assert.equal(columnFacts(raised, { top: 122, measured: null, row: 8 }), raised);
    assert.equal(columnFacts(raised, { top: 122, measured: null })!.row, undefined, "back at its place");
  });
});

describe("a card's action that opens a panel (LP13-TR-3)", () => {
  test("asks the alerts over the screen to close, each time, and asks nothing while they are where they are", () => {
    const scope = new RoomScope();
    const dock = scope.get(barDockSlot);
    closeAlertsOverlay(scope, "dice");
    assert.equal(dock.getState().alertsClose, 0, "no alerts over the screen: nothing to close");
    dock.setState({ alertsOverlay: true });
    closeAlertsOverlay(scope, "dice");
    closeAlertsOverlay(scope, "areas");
    assert.equal(dock.getState().alertsClose, 2, "each ask is a new one, so the column hears both");
    assert.equal(dock.getState().alertsClosePanel, "areas", "the panel the last ask opened, which takes focus");
  });
});

describe("a toast on a phone whose alerts column shows a card (fu16 item 8)", () => {
  const column = { top: 122, content: 260, first: 120 };
  const phone = { spanning: true, column, cards: true, optionsTop: 700 };
  const upright = { mapWidth: 390, sheet: 0, safe: { left: 0, right: 0 } };

  test("starts 8 px under the first card while the notices span the map", () => {
    assert.equal(toastTop(phone), 122 + 120 + EDGE);
  });

  test("keeps the top of the notices beside the lane, with no card, with the cards folded or summarized, or with no room left for it", () => {
    assert.equal(toastTop({ ...phone, spanning: false }), null);
    assert.equal(toastTop({ ...phone, column: null }), null);
    assert.equal(toastTop({ ...phone, column: { ...column, first: 0 } }), null);
    assert.equal(toastTop({ ...phone, cards: false }), null);
    const top = 122 + 120 + EDGE;
    assert.equal(toastTop({ ...phone, optionsTop: top + TOAST_MIN }), top, "44 px left is enough");
    assert.equal(toastTop({ ...phone, optionsTop: top + TOAST_MIN - 1 }), null, "under 44 px it falls back to the top");
  });

  // The cards as the column draws them (InitiativeStrip.tsx): 300 px wide, 8 px in from the map's right. The map less 12 px each side put a toast 70 px left of them at 390 and 4 px short of their right.
  for (const [mapWidth, left] of [
    [390, 82],
    [360, 52],
    [320, 12],
  ] as const) {
    test(`stands at the first card's left and right edges at ${mapWidth} px, not the map's (docs/design/design-v1-polish.md R9)`, () => {
      assert.deepEqual(columnEdges({ ...upright, mapWidth }), { left, right: EDGE });
      assert.equal(mapWidth - left - EDGE, columnCards({ ...upright, mapWidth }).card, "as wide as the card");
    });
  }

  test("beside a sideways sheet and inside the safe areas it keeps to the card too", () => {
    const sideways = { mapWidth: 844, sheet: 340, safe: { left: 47, right: 47 } };
    assert.deepEqual(columnEdges(sideways), { left: 844 - 340 - EDGE - columnCards(sideways).card, right: 340 + EDGE }, "left of the sheet, which takes the right safe area's place");
    const notched = { mapWidth: 649, sheet: 0, safe: { left: 47, right: 47 } };
    assert.deepEqual(columnEdges(notched), { left: 649 - 47 - EDGE - 300, right: 47 + EDGE });
  });
});

describe("a toast while a map pane stands as a bottom sheet (LP15-FU-8)", () => {
  test("starts 8 px under the pane's header, over the pane's body", () => {
    assert.equal(paneToastTop({ head: 300, optionsTop: 700 }), 300 + EDGE);
  });

  test("keeps the top of the notices before the header is measured, or with no room left for it", () => {
    assert.equal(paneToastTop({ head: null, optionsTop: 700 }), null);
    const top = 300 + EDGE;
    assert.equal(paneToastTop({ head: 300, optionsTop: top + TOAST_MIN }), top, "44 px left is enough");
    assert.equal(paneToastTop({ head: 300, optionsTop: top + TOAST_MIN - 1 }), null, "under 44 px it falls back to the top");
  });
});

describe("a stack of toasts that runs past its room (review LP16-PT-2)", () => {
  const whisper = (id: number, height = 44) => ({ id, height, action: false, logged: true });
  const trap = (id: number, height = 100) => ({ id, height, action: true, logged: true });
  /** A refusal the log never sees, as "That change could not be sent.". */
  const refusal = (id: number, height = 44) => ({ id, height, action: false, logged: false });

  test("a stack that fits keeps every toast and does not scroll", () => {
    assert.deepEqual(fitToasts([whisper(1), trap(2)], 8, 152), { drop: [], scrolls: false });
    assert.deepEqual(fitToasts([whisper(1), trap(2)], 8, 151.5), { drop: [], scrolls: false }, "half a pixel of rounding still fits");
  });

  test("the oldest toasts with no button go first, only as many as it takes, so a trap's Save and damage shows", () => {
    // 480 x 320 at 130% with a label pane: a whisper, another, then the trap's toast, in 160 px.
    assert.deepEqual(fitToasts([whisper(1), whisper(2), trap(3)], 8, 160), { drop: [1], scrolls: false });
    assert.deepEqual(fitToasts([whisper(1), whisper(2), trap(3)], 8, 100), { drop: [1, 2], scrolls: false });
  });

  test("toasts with a button stay, and what still runs past scrolls", () => {
    assert.deepEqual(fitToasts([trap(1), whisper(2), trap(3)], 8, 150), { drop: [2], scrolls: true });
    assert.deepEqual(fitToasts([trap(1, 130)], 8, 120), { drop: [], scrolls: true }, "one toast taller than its room scrolls");
  });

  test("an error the log never sees is never dropped, and what still runs past scrolls (review FU22B-OP-4)", () => {
    assert.deepEqual(fitToasts([refusal(1), whisper(2), trap(3)], 8, 150), { drop: [2], scrolls: true });
    assert.deepEqual(fitToasts([refusal(1), refusal(2), trap(3)], 8, 60), { drop: [], scrolls: true });
  });

  test("the newest never goes, though it has no button", () => {
    assert.deepEqual(fitToasts([trap(1), whisper(2)], 8, 100), { drop: [], scrolls: true });
    assert.deepEqual(fitToasts([whisper(1), whisper(2)], 8, 50), { drop: [1], scrolls: false });
  });

  test("random stacks keep every toast with a button and the newest, drop only the oldest with none, and fit or scroll", () => {
    let seed = 11;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let run = 0; run < 2000; run++) {
      const stack = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, i) => {
        const kind = random();
        return kind < 0.4 ? whisper(i, 44 + Math.floor(random() * 60)) : kind < 0.7 ? refusal(i, 44 + Math.floor(random() * 60)) : trap(i, 60 + Math.floor(random() * 80));
      });
      const room = 40 + Math.floor(random() * 300);
      const { drop, scrolls } = fitToasts(stack, 8, room);
      const kept = stack.filter((t) => !drop.includes(t.id));
      const total = kept.reduce((n, t) => n + t.height, 0) + 8 * (kept.length - 1);
      const label = `run ${run}: ${JSON.stringify(stack)} in ${room}`;
      // Invariants: no toast with a button, no toast the log never sees and never the newest goes, what goes is the oldest of the rest, and the rest fits exactly when it does not scroll.
      assert.ok(drop.every((id) => !stack.find((t) => t.id === id)!.action), `${label}: a toast with a button went`);
      assert.ok(drop.every((id) => stack.find((t) => t.id === id)!.logged), `${label}: a toast the log never sees went`);
      assert.ok(!drop.includes(stack.at(-1)!.id), `${label}: the newest went`);
      const plain = stack.slice(0, -1).filter((t) => !t.action && t.logged).map((t) => t.id);
      assert.deepEqual(drop, plain.slice(0, drop.length), `${label}: a newer toast went before an older one`);
      assert.equal(scrolls, total > room + 0.5, `${label}: scrolls ${scrolls} with ${total} px`);
      if (drop.length > 0) {
        const one = drop.at(-1)!;
        const back = stack.find((t) => t.id === one)!;
        assert.ok(total + back.height + 8 > room + 0.5, `${label}: it dropped more than it took to fit`);
      }
    }
  });
});

describe("the toasts' places in the layer, around a map pane (LP15-FU-8, FU21B-ASTRA-1 and 2, FU21B-OP-4)", () => {
  type Now = Parameters<typeof nextToastPlaces>[1];
  const phone: Omit<Now, "ids"> = { pane: null, paneStands: false, low: null, layer: true, slot: false };
  const step = (was: ToastPlaces, ids: readonly number[], now: Partial<Now> = {}) => nextToastPlaces(was, { ...phone, ids, ...now });
  /** The column's cards' edges upright at 390 px, and held sideways at 844 px beside a 340 px sheet. */
  const upright = columnEdges({ mapWidth: 390, sheet: 0, safe: { left: 0, right: 0 } });
  const sideways = columnEdges({ mapWidth: 844, sheet: 340, safe: { left: 0, right: 0 } });
  const top = (state: ToastPlaces, ids: readonly number[]) => toastLayerPlace(state, ids, upright)?.top ?? null;

  test("a column stack keeps the top its first toast took, and one that joins it takes it too", () => {
    let s = step(NO_TOAST_PLACES, [1], { low: 250 });
    assert.deepEqual(toastLayerPlace(s, [1], upright), { top: 250, edges: upright });
    s = step(s, [1, 2], { low: 300 });
    assert.deepEqual(s.places.get(2), { low: 250, column: true }, "it joins the stack where it stands");
  });

  for (const source of ["card", "pane", "bar"] as const) test(`HF-41: new toasts join the retained ${source} stack after its anchor closes`, () => {
    const opening: Partial<Now> = source === "card"
      ? { low: 113 }
      : source === "pane"
        ? { paneStands: true, pane: 113 }
        : { overBar: { ids: new Set([1]), at: 113, opening: 1 } };
    let s = step(NO_TOAST_PLACES, [1], opening);
    s = step(s, [1]);
    const kept = s.places.get(1);
    assert.ok(inToastLayer(kept));
    // Resolving Fireball leaves its toast under the old card. Later asks
    // must not start a second stack at the notices' top and grow over it.
    for (let newest = 2; newest <= 4; newest++) {
      const ids = Array.from({ length: newest }, (_, i) => i + 1);
      s = step(s, ids);
      assert.deepEqual(ids.map((id) => s.places.get(id)), ids.map(() => kept));
      assert.deepEqual([...s.awaitCard], [], "a toast joining a retained stack is already placed");
    }
    s = step(s, [2, 3, 4, 5]);
    assert.deepEqual(s.places.get(5), kept, "the next toast keeps the stack after its first toast expires");
    s = step(s, [6]);
    assert.equal(s.places.get(6), "map", "an empty retained stack leaves no position behind");
  });

  test("HF-41: later toasts leave an older notice with a button above the card and join the retained stack below", () => {
    let s = step(NO_TOAST_PLACES, [1]);
    s = step(s, [1, 2], { low: 180, mapFoot: 112, buttons: new Set([1]) });
    s = step(s, [1, 2, 3, 4], { mapFoot: 112 });
    assert.equal(s.places.get(1), "map", "the notice being read stays put");
    for (const id of [2, 3, 4]) assert.deepEqual(s.places.get(id), { low: 180, column: true });
    const sheet = step(s, [1, 2, 3, 4, 5], { slot: true });
    assert.equal(sheet.places.get(5), "sheet", "the modal sheet keeps its own toast slot");
  });

  test("HF41-S2: map toasts reaching past the card do not start another stack beside a retained layer stack", () => {
    const buttons = new Set([1]);
    let s = step(NO_TOAST_PLACES, [1]);
    s = step(s, [1, 2], { low: 250, mapFoot: 112, buttons });
    // The notices now end below the current card but above the retained
    // layer stack. A new notice at the top would grow over that stack.
    s = step(s, [1, 2, 3], { low: 131, mapFoot: 226, buttons });
    assert.equal(s.places.get(1), "map");
    assert.deepEqual(s.places.get(2), { low: 250, column: true });
    assert.deepEqual(s.places.get(3), s.places.get(2));
  });

  test("a column stack keeps its top through a turn of the screen, and takes the cards' edges as they stand now (PL2-ASTRA-02)", () => {
    let s = step(NO_TOAST_PLACES, [1], { low: 140 });
    assert.deepEqual(toastLayerPlace(s, [1], sideways), { top: 140, edges: { left: 196, right: 348 } });
    // Turned upright, the screen is 390 px wide: the edges kept from the sideways sheet would leave the stack 390 - 196 - 348 px.
    s = step(s, [1], { low: 250 });
    const now = toastLayerPlace(s, [1], upright);
    assert.deepEqual(now, { top: 140, edges: { left: 82, right: EDGE } });
    assert.ok(390 - now!.edges!.left - now!.edges!.right >= 300, "as wide as a card");
  });

  test("a resting strip takes anew a stack placed low before it, a stack a pane left included, and leaves the notices' stack and the sheet's where they are (docs/design/design-v1-bar-compact.md 3.5, BAR-ASTRA-04)", () => {
    // An actionable toast placed under a column card at 600, before the strip opened with its top at 662: the floor is 602.
    let s = step(NO_TOAST_PLACES, [1], { low: 600 });
    s = step(s, [1, 2]);
    assert.deepEqual(s.places.get(1), { low: 600, column: true });
    // Taken anew with the card's place now under 44 px of room (toastTop gives none), it starts at the notices' top, and so does its stack.
    s = step(s, [1, 2], { anew: new Set([1, 2]) });
    assert.equal(s.places.get(1), "map");
    assert.equal(s.places.get(2), "map");
    // A stack a pane left at its header's last place goes the same way.
    let p = step(NO_TOAST_PLACES, [3], { paneStands: true, pane: 640 });
    p = step(p, [3]);
    assert.deepEqual(p.places.get(3), { low: 640, column: false });
    p = step(p, [3], { anew: new Set([3]), low: 300 });
    assert.deepEqual(p.places.get(3), { low: 300, column: true }, "under the column's card, where it has room now");
    // A toast in the very short sheet stays there.
    let sheet = step(NO_TOAST_PLACES, [4], { slot: true });
    sheet = step(sheet, [4], { slot: true, anew: new Set([4]) });
    assert.equal(sheet.places.get(4), "sheet");
  });

  test("a column toast live as a pane opens moves under the pane's header, and the trap's toast joins it there", () => {
    let s = step(NO_TOAST_PLACES, [1], { low: 250 });
    assert.equal(top(s, [1]), 250);
    // The pane's first render has no header place yet: nothing moves.
    s = step(s, [1], { paneStands: true });
    assert.equal(top(s, [1]), 250);
    s = step(s, [1], { paneStands: true, pane: 182 });
    assert.equal(s.places.get(1), "pane");
    s = step(s, [1, 2], { paneStands: true, pane: 182 });
    assert.equal(s.places.get(2), "pane");
    assert.equal(top(s, [1, 2]), 182);
  });

  test("the stack follows the header as the pane grows or makes room for the alerts row", () => {
    let s = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 134 });
    s = step(s, [1], { paneStands: true, pane: 182 });
    assert.equal(top(s, [1]), 182);
    // A render with no header place, as with too little room for a toast, keeps it where it was.
    s = step(s, [1], { paneStands: true, pane: null });
    assert.equal(top(s, [1]), 182);
  });

  test("the pane going away freezes the stack where the header last stood, and a new toast joins it there", () => {
    let s = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 182 });
    s = step(s, [1], { paneStands: false, low: 300 });
    assert.deepEqual(s.places.get(1), { low: 182, column: false }, "across the map, as under the header");
    assert.equal(toastLayerPlace(s, [1], upright)?.edges, null);
    assert.equal(s.paneLast, null);
    s = step(s, [1, 2], { low: 300 });
    assert.deepEqual(s.places.get(2), { low: 182, column: false });
  });

  test("a stack a closed pane left joins the next pane's header once it has one", () => {
    let s = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 182 });
    s = step(s, [1]);
    s = step(s, [1], { paneStands: true });
    assert.equal(top(s, [1]), 182, "the next pane's first render moves nothing");
    s = step(s, [1], { paneStands: true, pane: 420 });
    assert.equal(top(s, [1]), 420);
  });

  test("a toast that shows on a pane's first render, before its header has a place, joins the stack already there and does not jump", () => {
    let s = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 182 });
    s = step(s, [1], { paneStands: true, pane: null });
    s = step(s, [1, 2], { paneStands: true, pane: null });
    assert.equal(s.places.get(2), "pane");
    assert.equal(top(s, [1, 2]), 182);
  });

  test("a toast at the top of the notices as a pane opens joins the stack under the pane's header, with the layer's toasts, and freezes with them (review FU21B-OP-7)", () => {
    // A toast with a button and no card in the column, then a trap's toast under the column's card.
    let s = step(NO_TOAST_PLACES, [1]);
    assert.equal(s.places.get(1), "map");
    s = step(s, [1, 2], { low: 250, buttons: new Set([1]) });
    assert.deepEqual(s.places.get(2), { low: 250, column: true });
    // The pane's first render has no header place: the toast stays at the notices' top.
    s = step(s, [1, 2], { paneStands: true });
    assert.equal(s.places.get(1), "map");
    s = step(s, [1, 2], { paneStands: true, pane: 182 });
    assert.equal(s.places.get(1), "pane");
    assert.equal(s.places.get(2), "pane");
    assert.equal(top(s, [1, 2]), 182);
    s = step(s, [1, 2]);
    assert.deepEqual(s.places.get(1), { low: 182, column: false }, "frozen where the header last stood");
  });

  test("just after the screen turns, a toast at the notices' top that now meets the column's first card takes its place under it, and joins a stack there (review LP17-AW-1)", () => {
    // Sideways, beside the lane: the toast at the notices' top.
    let s = step(NO_TOAST_PLACES, [1]);
    assert.equal(s.places.get(1), "map");
    // Turned upright, the column's card is not measured yet: it stays.
    s = step(s, [1], { turned: true });
    assert.equal(s.places.get(1), "map");
    s = step(s, [1], { turned: true, low: 250 });
    assert.deepEqual(s.places.get(1), { low: 250, column: true });
    // With a stack already under the card, it joins that stack.
    let t = step(NO_TOAST_PLACES, [1]);
    t = step(t, [1, 2], { low: 250 });
    t = step(t, [1, 2], { turned: true, low: 300 });
    assert.deepEqual(t.places.get(1), { low: 250, column: true });
  });

  test("while the turn lasts, a toast placed under the card as it stood before the turn takes the card's place again once the column measures it, and then keeps it (review LP17-AW-1)", () => {
    let s = step(NO_TOAST_PLACES, [1]);
    // The first render upright reads the card where it stood sideways.
    s = step(s, [1], { turned: true, low: 193 });
    assert.deepEqual(s.places.get(1), { low: 193, column: true });
    s = step(s, [1], { turned: true, low: 240 });
    assert.deepEqual(s.places.get(1), { low: 240, column: true });
    // A whisper under the card that was there before the turn keeps its place, and the turned toast joins it.
    let t = step(NO_TOAST_PLACES, [1]);
    t = step(t, [1, 2], { low: 250 });
    t = step(t, [1, 2], { turned: true, low: 193 });
    t = step(t, [1, 2], { turned: true, low: 240 });
    assert.deepEqual(t.places.get(1), { low: 250, column: true });
    assert.deepEqual(t.places.get(2), { low: 250, column: true });
    // The turn over, a card that moves moves the toast no more.
    s = step(s, [1], { low: 300 });
    assert.deepEqual(s.places.get(1), { low: 240, column: true });
    assert.equal(s.turning.size, 0);
  });

  test("a toast that comes while the turn lasts, between the card's stale place and its measured one, moves with the turned stack, and holds no place of its own (review FU22B-ASTRA-03)", () => {
    // astra's case: the turned toast at the stale 193, a second joins it, and then the column measures 240.
    let s = step(NO_TOAST_PLACES, [1]);
    s = step(s, [1], { turned: true, low: 193 });
    s = step(s, [1, 2], { turned: true, low: 193 });
    assert.deepEqual(s.places.get(2), { low: 193, column: true });
    s = step(s, [1, 2], { turned: true, low: 240 });
    assert.deepEqual(s.places.get(1), { low: 240, column: true });
    assert.deepEqual(s.places.get(2), { low: 240, column: true });
    // One that comes alone at the stale place moves too.
    let t = step(NO_TOAST_PLACES, []);
    t = step(t, [3], { turned: true, low: 193 });
    t = step(t, [3], { turned: true, low: 240 });
    assert.deepEqual(t.places.get(3), { low: 240, column: true });
    // The turn over, they keep it.
    s = step(s, [1, 2], { low: 300 });
    assert.deepEqual(s.places.get(2), { low: 240, column: true });
  });

  test("a pane that stops standing as the screen turns leaves its toasts to take their places anew, never the header's place read before the turn (review LP18-TO-3)", () => {
    // Upright, the trap's toast under the pane's header. The first render sideways still has the sheet, its header measured above the screen.
    let s = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 182 });
    s = step(s, [1], { paneStands: true, pane: -272, turned: true });
    // Sideways the pane is a card: the toast goes to the notices' top, as one that came now would.
    s = step(s, [1], { paneStands: false, turned: true });
    assert.equal(s.places.get(1), "map");
    assert.equal(toastLayerPlace(s, [1], sideways), null, "no stack is left above the screen");
    // Under the column's card, where one shows.
    let t = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 182 });
    t = step(t, [1], { paneStands: false, turned: true, low: 140 });
    assert.deepEqual(t.places.get(1), { low: 140, column: true });
    // With no turn, the pane going away still freezes the stack where its header stood.
    let u = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 182 });
    u = step(u, [1], { paneStands: false });
    assert.deepEqual(u.places.get(1), { low: 182, column: false });
  });

  test("a toast that would start under the column's card while a toast at the notices' top reaches down past it joins that toast below, so the two never overlap (review LP18-TO-4)", () => {
    // A trap's toast, with its button, whose card the column measured too late to take it, at the notices' top, 68 to 174. The card ends at 123, so a stack under it would start at 131.
    const buttons = new Set([1]);
    let s = step(NO_TOAST_PLACES, [1]);
    assert.equal(s.places.get(1), "map");
    s = step(s, [1, 2], { low: 131, mapFoot: 174, buttons });
    assert.equal(s.places.get(2), "map", "it joins the toast at the top");
    s = step(s, [1, 2, 3], { low: 131, mapFoot: 226, buttons });
    assert.equal(s.places.get(3), "map");
    // A toast at the top that ends above the card's foot leaves room: the next starts under the card.
    let t = step(NO_TOAST_PLACES, [1]);
    t = step(t, [1, 2], { low: 131, mapFoot: 112, buttons });
    assert.deepEqual(t.places.get(2), { low: 131, column: true });
    // With the top's toasts gone, a toast starts under the card again, whatever foot was last drawn.
    let u = step(NO_TOAST_PLACES, [1]);
    u = step(u, [2], { low: 131, mapFoot: 174 });
    assert.deepEqual(u.places.get(2), { low: 131, column: true });
  });

  test("a card that comes to a column with none takes the toasts at the notices' top under it, once, and leaves one with a button (review LP20-CC-2, D-261223-120)", () => {
    // Two toasts at the notices' top, long past new, one with a button. A creature's turn starts, or a check is asked, and the column measures the card a render later.
    const buttons = new Set([2]);
    let s = step(NO_TOAST_PLACES, [1, 2], { buttons });
    assert.deepEqual([...s.awaitCard], [1], "the one that will move reserves no room over the card");
    s = step(s, [1, 2], { buttons, low: 162 });
    assert.deepEqual(s.places.get(1), { low: 162, column: true });
    assert.equal(s.places.get(2), "map", "a button does not move from under a finger");
    s = step(s, [1, 2, 3], { buttons, low: 162 });
    assert.deepEqual(s.places.get(3), { low: 162, column: true }, "a whisper after it joins the stack below");
    // Placed, a card that moves moves them no more.
    s = step(s, [1, 2, 3], { buttons, low: 200 });
    assert.deepEqual(s.places.get(1), { low: 162, column: true });
  });

  test("a card with no room under it leaves the toasts above it, and none waits for it any more", () => {
    let s = step(NO_TOAST_PLACES, [1]);
    assert.deepEqual([...s.awaitCard], [1]);
    s = step(s, [1], { card: "settled" });
    assert.equal(s.places.get(1), "map");
    assert.equal(s.awaitCard.size, 0, "so the column clears it");
    s = step(s, [1], { card: "settling" });
    assert.equal(s.awaitCard.size, 0, "the column on its way down starts no wait again, or it would come back up");
    s = step(s, [1]);
    assert.deepEqual([...s.awaitCard], [1], "an empty column takes the next card at its top");
  });

  test("a toast a drawn card had no room for keeps its place while anything waits in the column, whatever the column folds or leaves out", () => {
    const buttons = new Set([2]);
    let s = step(NO_TOAST_PLACES, [1, 2], { buttons });
    s = step(s, [1, 2], { card: "settled", cardDrawn: true, cardsWait: true, buttons });
    assert.deepEqual([...s.stays], [1], "one with a button stays by its own rule");
    // Pushed down by it, the column leaves its turn card out, then draws it again.
    s = step(s, [1, 2], { cardsWait: true, buttons });
    assert.equal(s.awaitCard.size, 0, "a column that waits to draw its card asks nothing again");
    s = step(s, [1, 2], { low: 140, card: "settled", cardDrawn: true, cardsWait: true, buttons });
    assert.equal(s.places.get(1), "map", "nor does a card that came to fit move it");
    s = step(s, [1, 2], { buttons });
    assert.equal(s.stays.size, 0);
    assert.deepEqual([...s.awaitCard], [1], "the next card to come to the empty column takes it");
    // A row that stood for the cards from the first answers nothing: once they are drawn, they take the toast.
    let folded = step(step(NO_TOAST_PLACES, [1]), [1], { card: "settled", cardsWait: true });
    assert.equal(folded.stays.size, 0);
    folded = step(folded, [1], { low: 140, card: "settled", cardDrawn: true, cardsWait: true });
    assert.deepEqual(folded.places.get(1), { low: 140, column: true });
  });

  test("a card that stood before moves no toast that joined one with a button above it, nor does one where no card can take a toast", () => {
    let t = step(NO_TOAST_PLACES, [1], { buttons: new Set([1]) });
    t = step(t, [1, 2], { low: 140, mapFoot: 226, buttons: new Set([1]) });
    assert.equal(t.places.get(2), "map");
    t = step(t, [1, 2], { low: 140, buttons: new Set([1]) });
    assert.equal(t.places.get(2), "map", "read where it came");
    // The very short sheet or no layer keep their own rules.
    for (const at of [{ slot: true }, { layer: false }] as const) {
      let v = step(NO_TOAST_PLACES, [1], at);
      v = step(v, [1], { ...at, low: 162 });
      assert.equal(inToastLayer(v.places.get(1)), false, JSON.stringify(at));
    }
  });

  test("a toast that came with the column's card, before the column measured it, takes its place under the card once the column does, and then keeps it (review LP18-TO-5)", () => {
    const fresh = new Set([1, 2]);
    // The trap's toast and its card in one render: no place under the card yet.
    let s = step(NO_TOAST_PLACES, [1], { recent: fresh });
    assert.equal(s.places.get(1), "map");
    assert.deepEqual([...s.awaitCard], [1]);
    s = step(s, [1], { recent: fresh, low: 131 });
    assert.deepEqual(s.places.get(1), { low: 131, column: true });
    assert.equal(s.awaitCard.size, 0);
    // Placed, a card that moves moves it no more, and a whisper after it joins it below.
    s = step(s, [1], { recent: fresh, low: 160 });
    assert.deepEqual(s.places.get(1), { low: 131, column: true });
    s = step(s, [1, 2], { recent: fresh, low: 160 });
    assert.deepEqual(s.places.get(2), { low: 131, column: true });
    // Two that came before the card was measured go under it together, in order.
    let t = step(NO_TOAST_PLACES, [1], { recent: fresh });
    t = step(t, [1, 2], { recent: fresh });
    t = step(t, [1, 2], { recent: fresh, low: 131 });
    assert.deepEqual(t.places.get(1), { low: 131, column: true });
    assert.deepEqual(t.places.get(2), { low: 131, column: true });
  });

  test("a card measured once a toast with a button is no longer new moves it no more, nor one where no card can take it", () => {
    const fresh = new Set([1]);
    const buttons = new Set([1]);
    let s = step(NO_TOAST_PLACES, [1], { recent: fresh, buttons });
    s = step(s, [1], { buttons, recent: new Set(), low: 131 });
    assert.equal(s.places.get(1), "map");
    s = step(s, [1], { buttons, recent: fresh, low: 131 });
    assert.equal(s.places.get(1), "map", "the card stood already");
    // A toast that came while a pane stood, in the very short sheet or with no layer waits for no card.
    for (const at of [{ paneStands: true }, { slot: true }, { layer: false }] as const) {
      let t = step(NO_TOAST_PLACES, [1], { recent: fresh, buttons, ...at });
      assert.equal(t.awaitCard.size, 0, JSON.stringify(at));
      t = step(t, [1], { buttons, low: 131, ...("slot" in at ? at : {}), ...("layer" in at ? at : {}) });
      assert.equal(inToastLayer(t.places.get(1)), false, JSON.stringify(at));
    }
    // A toast with a button that reaches past the card keeps the new one with it there (review LP18-TO-4).
    let u = step(NO_TOAST_PLACES, [1], { buttons });
    u = step(u, [1, 2], { buttons, recent: new Set([2]) });
    u = step(u, [1, 2], { buttons, recent: new Set([2]), low: 131, mapFoot: 226 });
    assert.equal(u.places.get(2), "map");
  });

  test("random renders move a toast from the notices' top to the layer only for a pane's header or once for a card, and one with a button for a card only while new", () => {
    let seed = 23;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let run = 0; run < 400; run++) {
      let s = NO_TOAST_PLACES;
      let ids: number[] = [];
      let next = 1;
      let paneStands = false;
      // Each toast's renders left while new.
      const left = new Map<number, number>();
      const buttons = new Set<number>();
      const moved = new Set<number>();
      for (let render = 0; render < 40; render++) {
        const roll = random();
        if (roll < 0.3) {
          ids = [...ids, next];
          left.set(next, 1 + Math.floor(random() * 4));
          if (random() < 0.4) buttons.add(next);
          next++;
        } else if (roll < 0.4 && ids.length > 0) {
          const gone = ids[Math.floor(random() * ids.length)]!;
          ids = ids.filter((id) => id !== gone);
        } else if (roll < 0.47) paneStands = !paneStands;
        const pane = paneStands && random() < 0.6 ? 100 + Math.floor(random() * 400) : null;
        const slot = random() < 0.08;
        const layer = random() < 0.95;
        const low = paneStands || random() < 0.5 ? null : 120 + Math.floor(random() * 100);
        const card = low !== null ? "settled" : [undefined, undefined, undefined, "settling", "settled"][Math.floor(random() * 5)] as Now["card"];
        const recent = new Set(ids.filter((id) => (left.get(id) ?? 0) > 0));
        const cardsWait = card !== undefined || random() < 0.3;
        const now: Now = { ids, pane, paneStands, low, card, cardDrawn: random() < 0.7, cardsWait, layer, slot, recent, buttons, ...(random() < 0.3 ? { mapFoot: 60 + Math.floor(random() * 200) } : {}) };
        const was = s;
        s = nextToastPlaces(was, now);
        const label = `run ${run}, render ${render}`;
        for (const id of ids) {
          assert.ok(s.places.has(id), `${label}: toast ${id} has no place`);
          const from = was.places.get(id);
          const to = s.places.get(id);
          if (from === undefined) continue;
          if (inToastLayer(from)) assert.ok(inToastLayer(to), `${label}: toast ${id} left the layer`);
          if (from === "map" && inToastLayer(to) && pane === null) {
            assert.ok(!buttons.has(id) || recent.has(id), `${label}: toast ${id} moved its button under a card it did not come with`);
            assert.ok(!moved.has(id), `${label}: toast ${id} moved under a card twice`);
            assert.ok(low !== null && layer && !slot && !paneStands, `${label}: toast ${id} moved with no card to go under`);
            moved.add(id);
          }
        }
        const tops = new Set(ids.filter((id) => inToastLayer(s.places.get(id))).map((id) => JSON.stringify(s.places.get(id))));
        assert.ok(tops.size <= 1, `${label}: ${tops.size} stacks in the layer`);
        // What reserves no room above the cards is what a card would move, and nothing waits for one with no room under it.
        const waits = low === null && card === undefined && layer && !slot && !paneStands;
        for (const id of ids) {
          const movable = s.places.get(id) === "map" && !s.stays.has(id) && (!buttons.has(id) || recent.has(id));
          if (s.stays.has(id) && was.stays.has(id)) assert.ok(cardsWait && s.places.get(id) === "map", `${label}: toast ${id} keeps an answer past its column`);
          if (waits) assert.equal(s.awaitCard.has(id), movable, `${label}: toast ${id}`);
          else if (s.awaitCard.has(id)) {
            assert.ok(movable && !(card === "settled" && low === null), `${label}: toast ${id} waits for a card that cannot take it`);
            assert.ok(was.awaitCard.has(id) || !was.places.has(id), `${label}: toast ${id} waits again while a card stands`);
          }
        }
        for (const [id, n] of left) left.set(id, n - 1);
      }
    }
  });

  test("with no layer to go to, a toast at the notices' top stays there under a pane", () => {
    let s = step(NO_TOAST_PLACES, [1], { layer: false });
    s = step(s, [1], { layer: false, paneStands: true, pane: 182 });
    assert.equal(s.places.get(1), "map");
  });

  test("random renders keep one stack in the layer, keep each toast with a button where it was announced, and move the stack only to a header", () => {
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
    const where = (p: ToastPlace | undefined) => (p === undefined ? undefined : inToastLayer(p) ? "layer" : p);
    for (let run = 0; run < 400; run++) {
      let s = NO_TOAST_PLACES;
      let ids: number[] = [];
      let next = 1;
      let paneStands = false;
      for (let render = 0; render < 40; render++) {
        const event = pick(["toast", "toast", "end", "open", "close", "move", "blank", "slot", "none"] as const);
        if (event === "toast") ids = [...ids, next++];
        if (event === "end" && ids.length > 0) {
          const gone = pick(ids);
          ids = ids.filter((id) => id !== gone);
        }
        if (event === "open") paneStands = true;
        if (event === "close") paneStands = false;
        const pane = paneStands && event !== "blank" && random() < 0.8 ? 100 + Math.floor(random() * 400) : null;
        const now: Now = { ids, pane, paneStands, low: paneStands || random() < 0.3 ? null : 200 + Math.floor(random() * 100), layer: true, slot: event === "slot", buttons: new Set(ids) };
        const was = s;
        s = nextToastPlaces(was, now);
        const label = `run ${run}, render ${render}`;
        // Every toast showing has a place, in the same part of the page as before, but for one at the notices' top that a pane's header takes into the layer.
        for (const id of ids) {
          assert.ok(s.places.has(id), `${label}: toast ${id} has no place`);
          const from = where(was.places.get(id));
          const to = where(s.places.get(id));
          if (was.places.has(id) && !(from === "map" && to === "layer" && pane !== null)) assert.equal(to, from, `${label}: toast ${id} moved between the notices, the layer and the sheet`);
        }
        // One stack in the layer.
        const tops = new Set(ids.filter((id) => inToastLayer(s.places.get(id))).map((id) => JSON.stringify(s.places.get(id))));
        assert.ok(tops.size <= 1, `${label}: ${tops.size} stacks in the layer`);
        // While the header has a place, the stack is under it. With no pane standing, it never follows one.
        if (pane !== null) for (const id of ids) if (s.places.get(id) !== "sheet") assert.equal(s.places.get(id), "pane", `${label}: toast ${id} is not under the header`);
        if (!paneStands) for (const id of ids) assert.notEqual(s.places.get(id), "pane", `${label}: toast ${id} follows a pane that went away`);
        // The stack moves only on a render that has the header's place.
        const before = toastLayerPlace(was, ids.filter((id) => was.places.has(id)), upright);
        const after = toastLayerPlace(s, ids.filter((id) => was.places.has(id)), upright);
        if (before !== null && pane === null) assert.deepEqual(after, before, `${label}: the stack moved with no header to go to`);
      }
    }
  });
});

describe("a toast over a spanning token bar's header (review LP19-BS-2)", () => {
  type Now = Parameters<typeof nextToastPlaces>[1];
  const phone: Omit<Now, "ids"> = { pane: null, paneStands: false, low: null, layer: true, slot: false };
  const step = (was: ToastPlaces, ids: readonly number[], now: Partial<Now> = {}) => nextToastPlaces(was, { ...phone, ids, ...now });
  const upright = columnEdges({ mapWidth: 390, sheet: 0, safe: { left: 0, right: 0 } });
  // The DM's bar at 390 x 844 hanging over its token to the free area's top: its header from 61 to 113.
  const head = { top: 61, bottom: 113 };

  test("a toast moves 8 px under the header, unless that leaves it under 44 px above the tool's options", () => {
    assert.equal(barToastTop({ head, optionsTop: 776 }), 113 + EDGE);
    assert.equal(barToastTop({ head: null, optionsTop: 776 }), null);
    assert.equal(barToastTop({ head, optionsTop: 113 + EDGE + TOAST_MIN }), 113 + EDGE, "44 px left is enough");
    assert.equal(barToastTop({ head, optionsTop: 113 + EDGE + TOAST_MIN - 1 }), null);
  });

  test("only the toasts whose boxes meet the header are over it", () => {
    const boxes = [
      { id: 1, top: 68, bottom: 125 },
      { id: 2, top: 133, bottom: 190 },
      { id: 3, top: 112.6, bottom: 150 },
      { id: 4, top: 20, bottom: 61.4 },
    ];
    assert.deepEqual([...toastsOverHead(boxes, head)], [1]);
    assert.equal(toastsOverHead(boxes, null).size, 0);
  });

  test("a toast that showed over the header, at the notices' top or under the column's card, takes its place under it, across the map, and stays there", () => {
    // At the notices' top.
    let s = step(NO_TOAST_PLACES, [1]);
    assert.equal(s.places.get(1), "map");
    s = step(s, [1], { overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    assert.deepEqual(s.places.get(1), { low: 121, column: false, bar: 1 });
    assert.deepEqual(toastLayerPlace(s, [1], upright), { top: 121, edges: null });
    // Clear of the header now, it stays, and the next toast joins it directly.
    s = step(s, [1]);
    s = step(s, [1, 2]);
    assert.deepEqual(s.places.get(2), s.places.get(1));
    s = step(s, [1, 2], { overBar: { ids: new Set([2]), at: 121, opening: 1 } });
    assert.deepEqual(s.places.get(2), s.places.get(1));
    // Under the column's card, where the bar's top also stands.
    let c = step(NO_TOAST_PLACES, [5], { low: 130 });
    assert.deepEqual(c.places.get(5), { low: 130, column: true });
    c = step(c, [5], { low: 130, overBar: { ids: new Set([5]), at: 190, opening: 1 } });
    assert.deepEqual(c.places.get(5), { low: 190, column: false, bar: 1 });
    // The bar moves down under a card that came, its header now 131 to 183: a whisper that joins the stack over it takes the whole stack under it.
    let m = step(step(NO_TOAST_PLACES, [1]), [1], { overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    m = step(m, [1, 2], { low: 130 });
    assert.deepEqual(m.places.get(2), m.places.get(1), "it joins the stack");
    m = step(m, [1, 2], { low: 130, overBar: { ids: new Set([2]), at: 191, opening: 1 } });
    assert.deepEqual(toastLayerPlace(m, [1, 2], upright), { top: 191, edges: null });
    assert.deepEqual(m.places.get(1), m.places.get(2));
    // So does a stack under the column's card, while the toasts at the notices' top stay.
    let k2 = step(NO_TOAST_PLACES, [3], { low: 130 });
    k2 = step(k2, [3, 4], { layer: false });
    k2 = step(k2, [3, 4, 5], { buttons: new Set([4]), low: 130 });
    k2 = step(k2, [3, 4, 5], { buttons: new Set([4]), low: 130, overBar: { ids: new Set([5]), at: 191, opening: 1 } });
    assert.deepEqual(k2.places.get(3), { low: 191, column: false, bar: 1 });
    assert.equal(k2.places.get(4), "map");
    // A toast not over the header keeps its place.
    const k = step(step(NO_TOAST_PLACES, [7]), [7], { overBar: { ids: new Set([8]), at: 121, opening: 1 } });
    assert.equal(k.places.get(7), "map");
  });

  test("a pane's header, the very short sheet and a page with no layer keep their rules", () => {
    let p = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 300 });
    p = step(p, [1], { paneStands: true, pane: 300, overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    assert.equal(p.places.get(1), "pane");
    let n = step(NO_TOAST_PLACES, [1], { layer: false });
    n = step(n, [1], { layer: false, overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    assert.equal(n.places.get(1), "map");
    let q = step(NO_TOAST_PLACES, [1], { slot: true });
    q = step(q, [1], { slot: true, overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    assert.equal(q.places.get(1), "sheet");
  });

  test("as the screen turns, a toast under the bar's header takes its place anew, since the bar docks and its header's place was read upright", () => {
    let s = step(step(NO_TOAST_PLACES, [1]), [1], { overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    s = step(s, [1], { turned: true });
    assert.equal(s.places.get(1), "map");
    let c = step(step(NO_TOAST_PLACES, [1]), [1], { overBar: { ids: new Set([1]), at: 121, opening: 1 } });
    c = step(c, [1], { turned: true, low: 130 });
    assert.deepEqual(c.places.get(1), { low: 130, column: true });
  });
});

describe("toasts already showing as the bar opens or its header goes down (reviews LP19-Q1 and LP19-OPUS-3)", () => {
  type Now = Parameters<typeof nextToastPlaces>[1];
  const phone: Omit<Now, "ids"> = { pane: null, paneStands: false, low: null, layer: true, slot: false };
  const step = (was: ToastPlaces, ids: readonly number[], now: Partial<Now> = {}) => nextToastPlaces(was, { ...phone, ids, ...now });
  // The DM's bar at 390 x 844 over its token to the free area's top: its header from 61 to 113.
  const head = { top: 61, bottom: 113 };
  // The bar's opening that stands, and one after it.
  const A = 1;
  const B = 2;
  /** The toasts' look at the header of opening `opening`, as Room.tsx Toasts takes it: the places it gives on the next render. */
  const look = (s: ToastPlaces, ids: readonly number[], boxes: readonly { id: number; top: number; bottom: number }[], at: { top: number; bottom: number }, now: Partial<Now> = {}, opening = A) => {
    const over = toastsUnderHead(boxes, at, barStack(s, ids, opening));
    return step(s, ids, { ...now, overBar: { ids: over, at: over.size > 0 ? barToastTop({ head: at, optionsTop: 776 }) : null, opening } });
  };

  test("the bar opens for a while from when its header shows, and asks the toasts to look while it does, and as its header goes down into the stack under it, but not on any other move", () => {
    assert.equal(barOpening(null, 5000), false);
    assert.equal(barOpening(5000, 5000), true);
    assert.equal(barOpening(5000, 5000 + BAR_OPEN_MS - 1), true);
    assert.equal(barOpening(5000, 5000 + BAR_OPEN_MS), false);
    const now = 9000;
    assert.equal(headAsksToasts({ shownAt: now - 100, opening: A, stack: null }, head, now), true);
    assert.equal(headAsksToasts({ shownAt: now - BAR_OPEN_MS, opening: A, stack: null }, head, now), false, "a pan after the opening");
    assert.equal(headAsksToasts({ shownAt: null, opening: null, stack: null }, head, now), false);
    // A stack under the header at 121: the header's bottom at 121 still meets nothing, a little lower it goes into it.
    const shown = { shownAt: now - 2000, opening: A, stack: { top: 113 + EDGE, opening: A } };
    assert.equal(headAsksToasts(shown, { top: 69, bottom: 121 }, now), false);
    assert.equal(headAsksToasts(shown, { top: 69.4, bottom: 121.4 }, now), false, "half a pixel of rounding");
    assert.equal(headAsksToasts(shown, { top: 69.6, bottom: 121.6 }, now), true);
    assert.equal(headAsksToasts(shown, { top: 190, bottom: 242 }, now), true);
    assert.equal(headAsksToasts(shown, { top: 40, bottom: 92 }, now), false, "the header going up");
    // A stack another opening placed, as the toasts last published it, asks for nothing (review FU24-OPUS-1).
    assert.equal(headAsksToasts({ ...shown, opening: B }, { top: 190, bottom: 242 }, now), false);
  });

  test("a toast already showing over the header at the notices' top or under the column's card takes its place under it as the bar opens, with the layer's stack, and those clear of it stay (review LP19-Q1)", () => {
    // A whisper at the notices' top, long past new, and the bar opens with its header over it.
    let s = step(NO_TOAST_PLACES, [1]);
    assert.equal(s.places.get(1), "map");
    s = look(s, [1], [{ id: 1, top: 68, bottom: 112 }], head);
    assert.deepEqual(s.places.get(1), { low: 113 + EDGE, column: false, bar: 1 });
    // On the next look nothing meets the header, and it stays.
    s = look(s, [1], [{ id: 1, top: 121, bottom: 165 }], head);
    assert.deepEqual(s.places.get(1), { low: 113 + EDGE, column: false, bar: 1 });
    // Under the column's card, where the bar's stacked top stands, with a toast at the notices' top clear of the header.
    let c = step(NO_TOAST_PLACES, [3], { layer: false });
    // The one at the top has a button, so the card left it there.
    const buttons = new Set([3]);
    c = step(c, [3, 4], { low: 130, buttons });
    c = step(c, [3, 4, 5], { low: 130, buttons });
    assert.deepEqual(c.places.get(5), { low: 130, column: true });
    const under = { top: 130, bottom: 182 };
    c = look(c, [3, 4, 5], [{ id: 3, top: 20, bottom: 60 }, { id: 4, top: 130, bottom: 174 }, { id: 5, top: 182, bottom: 226 }], under, { low: 130, buttons });
    assert.equal(c.places.get(3), "map");
    assert.deepEqual(c.places.get(4), { low: 182 + EDGE, column: false, bar: 1 });
    assert.deepEqual(c.places.get(5), c.places.get(4));
  });

  test("a stack placed under the header goes under it again once its bottom goes below the stack's top, as an alert card moves the bar down, and stays as the header goes up (review LP19-OPUS-3)", () => {
    let s = step(step(NO_TOAST_PLACES, [1]), [1, 2]);
    s = step(s, [1, 2], { overBar: { ids: new Set([1, 2]), at: 113 + EDGE, opening: 1 } });
    assert.deepEqual(barStack(s, [1, 2], A), { top: 113 + EDGE, ids: [1, 2] });
    // A card comes, and the header goes down to 190: neither toast meets it any more, and the stack goes under it all the same.
    const down = { top: 190, bottom: 242 };
    assert.deepEqual([...toastsUnderHead([], down, barStack(s, [1, 2], A))], [1, 2]);
    s = look(s, [1, 2], [], down, { low: 182 });
    assert.deepEqual(barStack(s, [1, 2], A), { top: 242 + EDGE, ids: [1, 2] });
    // The header going up leaves the stack where it is, and a header that goes only as far as the stack's top moves nothing.
    s = look(s, [1, 2], [], head);
    assert.deepEqual(barStack(s, [1, 2], A), { top: 242 + EDGE, ids: [1, 2] });
    assert.equal(toastsUnderHead([], { top: 198, bottom: 250 }, barStack(s, [1, 2], A)).size, 0);
    assert.equal(toastsUnderHead([], { top: 198.4, bottom: 250.4 }, barStack(s, [1, 2], A)).size, 0, "half a pixel of rounding");
  });

  test("only a stack the bar's header placed counts: not one under the column's card, a pane's, or toasts at the notices' top", () => {
    const card = step(NO_TOAST_PLACES, [1], { low: 130 });
    assert.equal(barStack(card, [1], A), null);
    assert.equal(toastsUnderHead([], { top: 190, bottom: 242 }, barStack(card, [1], A)).size, 0);
    const pane = step(NO_TOAST_PLACES, [1], { paneStands: true, pane: 300 });
    assert.equal(barStack(pane, [1], A), null);
    const map = step(NO_TOAST_PLACES, [1]);
    assert.equal(barStack(map, [1], A), null);
    // A toast that went is no part of it.
    const bar = step(step(NO_TOAST_PLACES, [1, 2]), [1, 2], { overBar: { ids: new Set([1, 2]), at: 121, opening: 1 } });
    assert.deepEqual(barStack(bar, [2], A), { top: 121, ids: [2] });
    // No bar standing, no stack.
    assert.equal(barStack(bar, [1, 2], null), null);
  });

  test("a stack belongs to the opening whose header placed it: the next bar's header moves it only by covering it as that bar opens, never by standing below it, and toasts that join it keep its owner (review FU24-OPUS-1)", () => {
    // Bar A over a low token, its header 61 to 113: a whisper goes under it, to 121.
    let s = step(NO_TOAST_PLACES, [1]);
    s = look(s, [1], [{ id: 1, top: 68, bottom: 112 }], head);
    assert.deepEqual(s.places.get(1), { low: 113 + EDGE, column: false, bar: A });
    // A closes, or another token is tapped, and bar B opens under its token, its header 300 to 352: well below the whisper's top, and clear of it.
    const other = { top: 300, bottom: 352 };
    assert.equal(barStack(s, [1], B), null);
    assert.equal(toastsUnderHead([], other, barStack(s, [1], B)).size, 0);
    s = look(s, [1], [{ id: 1, top: 121, bottom: 165 }], other, {}, B);
    assert.deepEqual(s.places.get(1), { low: 113 + EDGE, column: false, bar: A }, "the whisper jumped under the next bar's header");
    // A toast that joins the stack, as one that comes under the column's card does, keeps A as its owner, so B's header going further down moves neither.
    s = step(s, [1, 2], { low: 130 });
    assert.deepEqual(s.places.get(2), s.places.get(1));
    s = look(s, [1, 2], [], { top: 400, bottom: 452 }, {}, B);
    assert.deepEqual(s.places.get(1), { low: 113 + EDGE, column: false, bar: A });
    // B's header that covers the stack as B opens takes it over, and from then on the stack follows B's header down.
    s = look(s, [1, 2], [{ id: 1, top: 121, bottom: 165 }, { id: 2, top: 173, bottom: 217 }], { top: 100, bottom: 152 }, {}, B);
    assert.deepEqual(s.places.get(1), { low: 152 + EDGE, column: false, bar: B });
    assert.deepEqual(barStack(s, [1, 2], B), { top: 152 + EDGE, ids: [1, 2] });
    assert.equal(barStack(s, [1, 2], A), null);
    s = look(s, [1, 2], [], { top: 130, bottom: 182 }, {}, B);
    assert.deepEqual(barStack(s, [1, 2], B), { top: 182 + EDGE, ids: [1, 2] });
    // A pane or a turn of the screen places the stack anew, and no opening owns it then.
    const paned = step(s, [1, 2], { paneStands: true, pane: 300 });
    assert.equal(paned.places.get(1), "pane");
    const turned = step(s, [1, 2], { turned: true });
    assert.equal(barStack(turned, [1, 2], B), null);
  });
});

describe("the stored Larger is removed once (docs/design/design-v1-bar-compact.md 5.3, R1)", () => {
  test("the key goes, and storage that throws changes nothing", () => {
    const kept = new Map<string, string>([[LARGER_KEY, "1"]]);
    forgetLarger({ removeItem: (k: string) => void kept.delete(k) });
    assert.equal(kept.has(LARGER_KEY), false);
    assert.doesNotThrow(() =>
      forgetLarger({
        removeItem: () => {
          throw new Error("blocked");
        },
      }),
    );
  });
});

describe("an upright phone's resting strip (docs/design/design-v1-bar-compact.md 2 and 3)", () => {
  /** An upright layout whose free area is `free` px tall under the default chrome's 52 px top bar and 60 px toolbar. */
  const upright = (free: number) => ({ width: 246, height: free + 128 });

  test("the strip is 114 px, and shorter only where that would leave under 44 px of map and the gap, never under 94 (3.1)", () => {
    assert.equal(REST_HEIGHT, 114);
    assert.equal(REST_TIGHT, 94);
    const cases: [number, number][] = [
      [140, 94],
      [146, 94],
      [148, 96],
      [165, 113],
      [166, 114],
      [715, 114],
    ];
    for (const [free, height] of cases) assert.equal(restHeight(free), height, `a free area of ${free}`);
  });

  test("the opening rule reads the free area without a roll card standing at the foot, but with one summoned onto the toolbar or the screen (BC-OPUS-25, BAR-ASTRA-10)", () => {
    // 320 x 568 at 130%: a 309 px free area, which a 170 px card at the foot takes to 139, under the 148 a bar needs.
    const layout = { width: 320 / 1.3, height: 568 / 1.3 };
    const foot = 170;
    const free = freeArea(layout, DEFAULT_CHROME, foot);
    assert.ok(free.height < 148 && free.height + foot >= 148, JSON.stringify(free));
    assert.equal(openMode({ layout, free, foot, cardAt: "foot" }), "span", "a standing card folds instead, so the strip opens");
    assert.equal(openMode({ layout, free, foot, cardAt: "toolbar" }), "compact", "summoned onto the toolbar");
    assert.equal(openMode({ layout, free, foot, cardAt: "screen" }), "compact", "summoned onto the screen");
    assert.equal(openMode({ layout, free, foot, cardAt: null }), "compact", "no card placement known");
    // With no card the rule is today's.
    const open = freeArea(layout, DEFAULT_CHROME);
    assert.equal(openMode({ layout, free: open, foot: 0, cardAt: null }), "span");
    assert.equal(openMode({ layout: upright(147), free: freeArea(upright(147), DEFAULT_CHROME), foot: 0, cardAt: "foot" }), "compact", "a free area short without a card");
  });

  test("a card at the foot of a layout on its side still counts, so only an upright phone's opening changes", () => {
    const layout = { width: 844, height: 390 };
    const foot = 200;
    const free = freeArea(layout, DEFAULT_CHROME, foot);
    assert.ok(free.height < 148);
    assert.equal(openMode({ layout, free, foot, cardAt: "foot" }), "compact");
  });

  test("only the strip is held: it stays a strip as the free area falls under 148, a compact bar turns into the strip at 148, and a layout on its side docks (2, BC-OPUS-33)", () => {
    const mode = (free: number, heldMode: "span" | null, layout = upright(free)) => heldOrOpenMode({ layout, free: freeArea(layout, DEFAULT_CHROME), foot: 0, cardAt: null, heldMode });
    assert.equal(mode(140, "span"), "span", "held at F = 140");
    assert.equal(mode(141, null), "compact", "none held at F = 141");
    assert.equal(mode(148, null), "span", "none held at F = 148");
    assert.equal(mode(400, "span", { width: 844, height: 390 }), "dock", "held, then the screen turned");
    // placeBar keeps the held mode for the bar drawn and for the room a pan expects.
    const view = upright(140);
    const placed = (heldMode: "span" | null) => placeBar({ layout: view, viewport: view, chrome: DEFAULT_CHROME, foot: 0, anchor: { x: 120, y: 120 }, spot: DEFAULT_SPOT, height: 200, column: null, heldMode })?.mode;
    assert.equal(placed("span"), "span");
    assert.equal(placed(null), "compact");
  });

  test("the quick row's display order: the lead, Crit, Use 9, Conditions, Roll's place, Multi-select, Uses, Hidden, Details (3.3)", () => {
    assert.deepEqual(restOrder(["details", "hidden", "uses", "multiSelect", "roll", "conditions", "useRoll", "crit", "mode"]), ["mode", "crit", "useRoll", "conditions", "roll", "multiSelect", "uses", "hidden", "details"]);
    // A passing action shares Roll's place, so it stands where Roll would.
    assert.deepEqual(restOrder(["multiSelect", "roll", "undoMove", "conditions"]), ["conditions", "undoMove", "roll", "multiSelect"]);
    assert.deepEqual(restOrder(["roll", "door", "countLeg", "undoMove"]), ["undoMove", "countLeg", "door", "roll"]);
    // An id the strip does not know keeps its place after the known ones.
    assert.deepEqual(restOrder(["light", "mode", "attach", "conditions"]), ["mode", "conditions", "light", "attach"]);
    assert.deepEqual(restOrder([]), []);
  });
});

describe("the strip's lane, its expanded bar, the clearing move and a card it folds (docs/design/design-v1-bar-compact.md 3 and 5)", () => {
  const chrome: Chrome = { top: 52, bottom: 60, controls: 60, toolbar: 60, safe: NONE, sheet: 0 };
  /** 390 x 843: a free area from 60 to 775, 715 tall, as the design measured 390 x 844. */
  const tall = { width: 390, height: 843 };
  const tallFree = freeArea(tall, chrome);
  /** An upright layout whose free area is `free` px tall. */
  const upright = (free: number) => ({ width: 246, height: free + 128 });

  test("the column stacks over the strip where 44 px of map are left under its first card, else shows its summary row (3.5)", () => {
    // The strip's top at 662: 662 - 8 - (60 + first + 8) px of map are left.
    assert.equal(restLane({ top: 60, content: 541, first: 541 }, 662), "stacked", "45 px left");
    assert.equal(restLane({ top: 60, content: 542, first: 542 }, 662), "stacked", "44 px left");
    assert.equal(restLane({ top: 60, content: 543, first: 543 }, 662), "summary", "43 px left");
    assert.equal(restLane(null, 662), "none");
    assert.equal(restLane({ top: 60, content: 44, first: 0, cover: 44 }, 662), "none", "a lone turn card is no card for the bar");
  });

  test("the column stacks over the strip only where all its cards leave the band whole, so no card and no fade lies over its 44 px (3.5)", () => {
    // Two cards, 300 and 242 with the gap between: the column ends where one card of 542 would.
    assert.equal(restLane({ top: 60, content: 542, first: 300 }, 662), "stacked", "44 px left under both");
    assert.equal(restLane({ top: 60, content: 543, first: 300 }, 662), "summary", "the second card would reach into the band, and its fade with it");
    assert.equal(restLane({ top: 60, content: 600, first: 120 }, 662), "summary", "however short the first card");
    assert.equal(restLane({ top: 60, content: 0, first: 543 }, 662), "summary", "facts with no content measured count the first card");
  });

  test("Expand is offered where it adds a header's height: a reach of 166 at F = 294, not 165 at F = 293 (5.1, BC-OPUS-22)", () => {
    for (const [free, reach, offered] of [
      [293, 165, false],
      [294, 166, true],
      [209, 81, false],
    ] as const) {
      const layout = upright(free);
      const box = freeArea(layout, DEFAULT_CHROME);
      assert.equal(box.height, free);
      assert.equal(expandReach({ layout, free: box }), reach, `F = ${free}`);
      assert.equal(expandOffered({ layout, free: box }), offered, `F = ${free}`);
    }
    // On a tall screen two thirds of its height caps it first: 562 at 390 x 843, where F - 128 is 587.
    assert.equal(expandReach({ layout: tall, free: tallFree }), 562);
  });

  test("the expanded bar is as tall as its content, up to its reach and the room under a stacked first card, never under the strip (5.1)", () => {
    const at = (content: number, column: { top: number; content: number; first: number } | null = null) => expandedRoom({ layout: tall, free: tallFree, column, content });
    assert.equal(at(502), 502, "the DM's Thorn bar shows whole");
    assert.equal(at(900), 562, "capped at the reach");
    assert.equal(at(80), 114, "never under the strip");
    const small = upright(294);
    assert.equal(expandedRoom({ layout: small, free: freeArea(small, DEFAULT_CHROME), column: null, content: 500 }), 166, "F = 294");
    // A first card that leaves 407 px under it caps the bar there, one that leaves 147 gives way to the summary row instead.
    assert.equal(at(900, { top: 60, content: 300, first: 300 }), 775 - (60 + 300 + 8));
    assert.equal(expandedLane({ top: 60, content: 300, first: 300 }, tallFree), "stacked");
    assert.equal(at(900, { top: 60, content: 609, first: 609 }), 562, "98 px under the card: the column gives way, and the bar takes its reach");
    assert.equal(expandedLane({ top: 60, content: 609, first: 609 }, tallFree), "summary");
    // 166 under the card still stacks, 165 gives way.
    assert.equal(expandedLane({ top: 60, content: 541, first: 541 }, tallFree), "stacked");
    assert.equal(expandedLane({ top: 60, content: 542, first: 542 }, tallFree), "summary");
    assert.equal(at(900, { top: 60, content: 541, first: 541 }), 166);
  });

  test("an expanded bar under a first card with more after it leaves room for the column's fade (lane B, 844 x 390)", () => {
    assert.equal(expandedRoom({ layout: tall, free: tallFree, column: { top: 60, content: 500, first: 300 }, content: 900 }), 775 - (60 + 300 + EDGE + COLUMN_FADE));
    assert.equal(expandedLane({ top: 60, content: 600, first: 541 - COLUMN_FADE }, tallFree), "stacked");
    assert.equal(expandedLane({ top: 60, content: 600, first: 542 - COLUMN_FADE }, tallFree), "summary");
  });

  test("the clearing move: just enough for the label to clear the strip, none above it, and no further than the token's top allows (3.6, 5.2)", () => {
    const move = (y: number, tokenHeight = 40, toastFoot: number | null = null) => clearShift({ anchor: { x: 200, y }, tokenHeight, free: tallFree, barTop: 662, toastFoot });
    assert.equal(move(600), 0, "the label already clears the strip");
    assert.equal(move(628), 0, "the label ends at the strip's top");
    assert.equal(move(629), -1);
    assert.equal(move(700), -72, "under the strip, moved up just enough");
    // A token taller than the room above the strip clears only as far as its top stays in the free area.
    assert.equal(move(700, 620), -20);
    assert.equal(move(700, 680), 0);
    // Toasts above the token keep it below them, and toasts already past its top never stop the move (LP19-BS-3, LP19-OPUS-1).
    assert.equal(move(700, 40, 300), -72);
    assert.equal(move(700, 40, 600), -52);
    assert.equal(move(700, 40, 700), -72);
    // A group's bar clears its anchor token, by that token's own height.
    assert.equal(move(760, 128), -(760 + 34 - 662));
    // The same rule clears an expanded bar's top.
    assert.equal(clearShift({ anchor: { x: 200, y: 500 }, tokenHeight: 40, free: tallFree, barTop: 213, toastFoot: null }), -(500 + 34 - 213));
  });

  test("a roll card folds for the strip only while a strip is held and the card would take the free area under 148 (3.2, BC-OPUS-21)", () => {
    const phoneView = { width: 390, height: 844 };
    // The free area is 716 with no card, so a card of 569 leaves 147 and one of 568 leaves 148.
    assert.equal(stripSqueezed({ viewport: phoneView, chrome, foot: 569, held: true }), true);
    assert.equal(stripSqueezed({ viewport: phoneView, chrome, foot: 568, held: true }), false);
    assert.equal(stripSqueezed({ viewport: phoneView, chrome, foot: 569, held: false }), false, "no bar open: the card stands");
    assert.equal(stripSqueezed({ viewport: upright(140), chrome: DEFAULT_CHROME, foot: 0, held: true }), false, "no card to fold");
  });

  test("a strip covers the map from its top down, for Fit, Find and the pans that open the bar (4)", () => {
    const phoneView = { width: 390, height: 844 };
    const box = { left: 8, top: 662, width: 374, height: 114 };
    const phoneBars = { ...NONE, top: 52, bottom: 60 };
    const under = (cover: typeof box) => clearBeforeFloor(phoneView, phoneBars, [windowCover({ box: cover, laneLeft: 70, freeRight: 382, mode: "span" }, 1)], 1);
    assert.deepEqual(under(box), { ...phoneBars, bottom: 844 - 662 });
    assert.deepEqual(under({ ...box, top: 376, height: 400 }), { ...phoneBars, bottom: 844 - 376 });
  });

  test("an opening counts where the bar shows a new token: from nothing, from another token, or from a group by a plain tap (3.6, BAR-ASTRA-09, BC-OPUS-37)", () => {
    const subjects = [null, "a", "b", "group"] as const;
    for (const before of subjects) {
      for (const now of subjects) {
        for (const gather of [false, true]) {
          const expected = now !== null && (before === null || (now !== "group" && before !== "group" && before !== now) || (before === "group" && now !== "group" && !gather));
          assert.equal(keepsOpening(before, now, gather), expected, `${before} to ${now}${gather ? ", gathering" : ""}`);
        }
      }
    }
    assert.equal(keepsOpening(null, "a", false), true, "the bar opens");
    assert.equal(keepsOpening("a", "b", false), true, "another token");
    assert.equal(keepsOpening("a", "a", false), false, "the same token");
    assert.equal(keepsOpening("a", "group", true), false, "a gathering tap");
    assert.equal(keepsOpening("group", "group", true), false, "group to group");
    assert.equal(keepsOpening("group", "a", false), true, "a plain tap from a group's bar");
    assert.equal(keepsOpening("group", "a", true), false, "a removal in Multi-select");
    assert.equal(keepsOpening("a", null, false), false, "the bar hides");
  });

  test("the room an upright phone's bar gets whatever its token is the expanded reach, so the short layout holds only on the smallest phones at a larger size (9.1, BC-OPUS-9)", () => {
    const at = (width: number, height: number) => {
      const layout = { width, height };
      return spanRoomAtWorst(freeArea(layout, DEFAULT_CHROME), layout);
    };
    assert.equal(at(320, 568), 312, "320 x 568");
    assert.equal(Math.round(at(390 / 1.3, 844 / 1.3)), 393, "390 x 844 at 130%");
    assert.equal(Math.round(at(320 / 1.3, 568 / 1.3)), 181, "320 x 568 at 130%");
    assert.equal(at(390, 844), 563, "390 x 844, two thirds of the screen");
    assert.equal(spanRoomAtWorst(freeArea({ width: 390, height: 844 }, DEFAULT_CHROME)), 716 - 128, "with no layout, the free area's reach");
  });

  test("the newest toast takes one row over the top bar's row where the strip leaves it under 44 px (3.5)", () => {
    assert.equal(restFloor(662), 602);
    assert.equal(toastsOverBars({ restFloor: 100, top: 57 }), true, "43 px of room");
    assert.equal(toastsOverBars({ restFloor: 100, top: 56 }), false, "44 px of room");
    assert.equal(toastsOverBars({ restFloor: null, top: 90 }), false, "no strip rests");
  });

});

describe("the bar while someone types with the keyboard up (docs/design/design.md 14.4)", () => {
  /** A phone held sideways at 130%, 844 x 390 with its insets, laid out at 649 x 300. */
  const sideways = { width: 649, height: 300 };
  const chrome = { top: 52, bottom: 81, controls: 81, toolbar: 81, safe: { top: 0, right: 47, bottom: 21, left: 47 }, sheet: 0 };
  /** An iPhone SE's 216 px number pad at 130%: 134 px show, and the toolbar's 81 px foot rises by 166 less 81. */
  const typing: Typing = { top: 0, bottom: 134, lift: 216 / 1.3 - 81, page: 300 };
  const room = { layout: sideways, viewport: sideways, chrome, foot: 0, spot: DEFAULT_SPOT, height: 200, column: null };

  test("no keyboard leaves the chrome as it is", () => {
    assert.equal(placedChrome(chrome, null), chrome);
  });

  test("what stands on the toolbar rises onto the keyboard, and the top stays under the bars, or the visible area's top where Safari panned it lower", () => {
    const placed = placedChrome(chrome, typing);
    assert.equal(placed.top, 52);
    assert.equal(placed.bottom, 81 + typing.lift);
    assert.equal(placed.toolbar, 81 + typing.lift);
    assert.equal(placed.controls, 81 + typing.lift);
    assert.equal(placedChrome(chrome, { ...typing, top: 90 }).top, 90);
  });

  test("over the bars, the top is the visible area's, inside the safe area, and the foot the visible area's, over the toolbar where it shows", () => {
    assert.equal(placedChrome(chrome, typing, true).top, 0);
    assert.equal(placedChrome(chrome, typing, true).bottom, 300 - 134, "on the keyboard, as the lifted chrome stands");
    assert.equal(placedChrome(chrome, { top: 0, bottom: 134, lift: 0, page: 134 }, true).bottom, 0, "a page the browser shrank: down to its foot, over its toolbar");
    assert.equal(placedChrome({ ...chrome, safe: { ...chrome.safe, top: 20 } }, typing, true).top, 20);
    assert.equal(placedChrome(chrome, { ...typing, top: 40 }, true).top, 40);
  });

  test("the mode comes from the chrome without the keyboard, so typing never turns the window compact, and its place from the chrome on the keyboard", () => {
    const before = placeBar(room)!;
    assert.equal(before.mode, "dock");
    // The free area over the keyboard is far under the 148 px a window needs: the chrome alone decides.
    assert.ok(freeArea(sideways, placedChrome(chrome, typing)).height < 148);
    const over = placeBar({ ...room, typing })!;
    assert.equal(over.mode, "dock");
    assert.equal(over.free.top + over.free.height, sideways.height - 81 - typing.lift - EDGE, "the free area ends on the keyboard");
  });

  test("a mode kept while someone types in the bar wins over the free area's", () => {
    assert.equal(placeBar({ ...room, typing, keepMode: "compact" })!.mode, "compact");
    assert.equal(placeBar({ ...room, keepMode: null })!.mode, "dock");
  });

  test("where a browser shrank the page itself, the window fits the short page, lifted by nothing more, and keeps its mode", () => {
    const native: Typing = { top: 0, bottom: 134, lift: 0, page: 134 };
    const placed = placeBar({ ...room, typing: native })!;
    assert.equal(placed.mode, "dock");
    assert.equal(placed.free.top + placed.free.height, 134 - 81 - EDGE, "the free area ends on the short page's toolbar");
  });

  test("a window whose field has no room under the bars is placed from the visible area's top", () => {
    assert.equal(placeBar({ ...room, typing })!.free.top, 52 + EDGE);
    assert.equal(placeBar({ ...room, typing, overBars: true })!.free.top, EDGE);
  });
});
