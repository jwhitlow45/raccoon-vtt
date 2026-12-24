import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NO_INSETS, type Camera, type Rect } from "../lib/camera.ts";
import { TOP_DOWN, toView, viewBox } from "../lib/view.ts";
import { clearBeforeFloor, clearMap, clearMiddle, fitScale, frameCamera, gather, readableCellPx, ruleZ, underFloor, type Cover, type Target } from "./clearMap.ts";

const PHONE = { width: 390, height: 844 };
const PHONE_BARS = { ...NO_INSETS, top: 52, bottom: 60 };
const SHEET: Cover = { box: { left: 0, top: 362, width: 390, height: 422 }, edge: "bottom" };
const LAPTOP = { width: 1440, height: 900 };
const BARS = { ...NO_INSETS, top: 52, bottom: 60 };

const at = (box: Rect, room = 1): Target => ({
  body: viewBox(TOP_DOWN, box),
  grown: viewBox(TOP_DOWN, { x: box.x - room, y: box.y - room, width: box.width + 2 * room, height: box.height + 2 * room }),
  middle: toView(TOP_DOWN, { x: box.x + box.width / 2, y: box.y + box.height / 2 }),
  cell: 1,
});
const MEDIUM = { x: 10, y: 6, width: 1, height: 1 };

describe("the clear map", () => {
  test("with nothing over it, it is what the bars leave", () => {
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [], 1), PHONE_BARS);
  });

  test("a sheet at the foot takes the map from its top down, and one at the right its width", () => {
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [SHEET], 1), { ...PHONE_BARS, bottom: 844 - 362 });
    const side: Cover = { box: { left: 484, top: 44, width: 360, height: 286 }, edge: "right" };
    assert.deepEqual(clearMap({ width: 844, height: 390 }, { ...NO_INSETS, top: 44, bottom: 60 }, [side], 1), { top: 44, right: 360, bottom: 60, left: 0 });
  });

  test("a short window against the right edge takes its whole width, though the map under it is larger", () => {
    const window: Cover = { box: { left: 1000, top: 60, width: 432, height: 120 }, edge: "right" };
    assert.deepEqual(clearMap(LAPTOP, BARS, [window], 1), { ...BARS, right: 440 });
    assert.deepEqual(clearMap(LAPTOP, BARS, [{ ...window, edge: null }], 1), { ...BARS, top: 180 }, "one that floats there takes the top");
  });

  test("a cover never takes back what the bars hold", () => {
    const low: Cover = { box: { left: 0, top: 820, width: 390, height: 24 }, edge: "bottom" };
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [low], 1), PHONE_BARS);
  });

  test("a card floats, and takes the side that leaves the most map", () => {
    const card = (box: Cover["box"]): Cover => ({ box, edge: null });
    assert.deepEqual(clearMap(LAPTOP, BARS, [card({ left: 1128, top: 60, width: 304, height: 300 })], 1), { ...BARS, right: 1440 - 1128 });
    assert.deepEqual(clearMap(LAPTOP, BARS, [card({ left: 8, top: 60, width: 304, height: 300 })], 1), { ...BARS, left: 312 });
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [card({ left: 8, top: 60, width: 374, height: 44 })], 1), { ...PHONE_BARS, top: 104 });
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [card({ left: 8, top: 700, width: 374, height: 76 })], 1), { ...PHONE_BARS, bottom: 144 });
  });

  test("a card is judged against what the covers before it left, not against the bars alone", () => {
    // Between the bars alone the map under this card is the larger part. Over a tall sheet, the strip beside it is.
    const card: Cover = { box: { left: 200, top: 60, width: 182, height: 60 }, edge: null };
    assert.equal(clearBeforeFloor(PHONE, PHONE_BARS, [card], 1).top, 120);
    const sheet: Cover = { box: { left: 0, top: 180, width: 390, height: 604 }, edge: "bottom" };
    const clear = clearBeforeFloor(PHONE, PHONE_BARS, [sheet, card], 1);
    assert.deepEqual(clear, { ...PHONE_BARS, bottom: 664, right: 190 }, "200 px by 128 px beside it against 390 px by 60 px under it");
  });

  test("a card wholly outside the area left takes nothing", () => {
    const under: Cover = { box: { left: 8, top: 500, width: 374, height: 76 }, edge: null };
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [SHEET, under], 1), { ...PHONE_BARS, bottom: 482 });
  });

  test("a second card in the same column takes nothing more", () => {
    const card = (top: number): Cover => ({ box: { left: 1128, top, width: 304, height: 200 }, edge: null });
    assert.deepEqual(clearMap(LAPTOP, BARS, [card(60), card(268)], 1), { ...BARS, right: 312 });
  });

  test("a window beside the alerts column leaves the map at its left, not the strip under the column's first card", () => {
    const sideways = { width: 844, height: 390 };
    const bars = { ...NO_INSETS, top: 52, bottom: 81 };
    const window: Cover = { box: { left: 220, top: 60, width: 304, height: 241 }, edge: null };
    const notice: Cover = { box: { left: 536, top: 60, width: 300, height: 107 }, edge: null };
    const turn: Cover = { box: { left: 536, top: 175, width: 300, height: 221 }, edge: null };
    for (const covers of [[window, notice, turn], [turn, notice, window], [window, notice]]) assert.deepEqual(clearMap(sideways, bars, covers, 1), { ...bars, right: 624 });
  });

  test("a part worth framing in goes before a larger one that is not", () => {
    // 500 px by 80 px under the card, or 140 px by 260 px beside it.
    const card: Cover = { box: { left: 140, top: 0, width: 360, height: 180 }, edge: null };
    assert.deepEqual(clearMap({ width: 500, height: 260 }, NO_INSETS, [card], 1), { ...NO_INSETS, right: 360 });
  });

  test("a cover over the whole screen makes the move wait, whatever else is there", () => {
    assert.equal(clearMap(PHONE, PHONE_BARS, [{ ...SHEET, fills: true }], 1), "wait");
    assert.equal(clearMap(PHONE, PHONE_BARS, [SHEET, { box: SHEET.box, edge: null, fills: true }], 1), "wait");
  });

  test("under 4 by 3 readable cells the covers drop from the last back, and the bars stay", () => {
    // The sheet leaves 310 px of height. A card down to 270 px leaves 92 px, under the 99 px three cells take.
    const card = (height: number): Cover => ({ box: { left: 0, top: 52, width: 390, height }, edge: "top" });
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [SHEET, card(211)], 1), { ...PHONE_BARS, top: 263, bottom: 482 }, "99 px is enough");
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [SHEET, card(212)], 1), { ...PHONE_BARS, bottom: 482 }, "98 px is not: the card goes, the sheet stays");
    const tall: Cover = { box: { left: 0, top: 120, width: 390, height: 664 }, edge: "bottom" };
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [tall, card(100)], 1), PHONE_BARS, "68 px over the sheet: every cover goes");
    const side = (left: number): Cover => ({ box: { left, top: 52, width: 390 - left, height: 700 }, edge: "right" });
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [side(132)], 1), { ...PHONE_BARS, right: 258 }, "4 cells across");
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [side(131)], 1), PHONE_BARS);
  });

  test("a move for one thing takes a part that holds it, however little stands round it", () => {
    const shows = { width: 33, height: 33 };
    const tall = (top: number): Cover => ({ box: { left: 0, top, width: 390, height: 784 - top }, edge: "bottom" });
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [tall(120)], 1, shows), { ...PHONE_BARS, bottom: 724 }, "68 px over the sheet");
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [tall(85)], 1, shows), { ...PHONE_BARS, bottom: 759 }, "33 px is enough");
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [tall(84)], 1, shows), PHONE_BARS, "32 px is not");
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [tall(120)], 1, { width: 69, height: 69 }), PHONE_BARS, "nor is 68 px for a larger one");
    // A notice under the top bar leaves 40 px over the sheet: under it the thing would not show.
    const notice: Cover = { box: { left: 8, top: 60, width: 374, height: 52 }, edge: null };
    assert.deepEqual(clearMap(PHONE, PHONE_BARS, [tall(152), notice], 1, shows), { ...PHONE_BARS, top: 112, bottom: 692 });
    assert.equal(clearMap(PHONE, PHONE_BARS, [{ ...SHEET, fills: true }], 1, shows), "wait");
  });

  test("a card gives up the side that holds what the move shows, before a larger one that does not", () => {
    // 300 px by 30 px under the card, or 60 px by 90 px beside it.
    const card: Cover = { box: { left: 60, top: 0, width: 240, height: 60 }, edge: null };
    const small = { width: 300, height: 90 };
    assert.deepEqual(clearMap(small, NO_INSETS, [card], 1, { width: 33, height: 33 }), { ...NO_INSETS, right: 240 });
    assert.deepEqual(clearMap(small, NO_INSETS, [card], 1), NO_INSETS);
  });

  test("the least worth framing in grows with the interface size", () => {
    assert.equal(readableCellPx(1.5), 49.5);
    const clear = { ...PHONE_BARS, bottom: 844 - 52 - 120 };
    assert.equal(underFloor(PHONE, clear, 1), false);
    assert.equal(underFloor(PHONE, clear, 1.3), true);
  });
});

describe("rule Z", () => {
  const clear = { ...PHONE_BARS, bottom: 482 };

  test("from a fitted map it goes in to where a cell is easy to see", () => {
    assert.equal(ruleZ(PHONE, clear, at(MEDIUM), 11.5, 1), 33);
    assert.equal(ruleZ(PHONE, clear, at(MEDIUM), 11.5, 1.3), 33 * 1.3);
  });

  test("a zoom already closer stays, up to where the token and a cell round it fit", () => {
    assert.equal(ruleZ(PHONE, clear, at(MEDIUM), 80, 1), 80);
    assert.equal(ruleZ(PHONE, clear, at(MEDIUM), 300, 1), 310 / 3);
    assert.equal(ruleZ(PHONE, clear, at({ x: 4, y: 4, width: 4, height: 4 }), 300, 1), 310 / 6);
  });

  test("a target too large to fit at the readable zoom fits instead", () => {
    assert.equal(ruleZ(PHONE, clear, at({ x: 4, y: 4, width: 20, height: 4 }), 11.5, 1), 390 / 22);
  });

  test("in a part under the least worth framing in, the room round the target gives way before the target gets hard to see", () => {
    const strip = { ...PHONE_BARS, bottom: 844 - 52 - 60 };
    assert.equal(ruleZ(PHONE, strip, at(MEDIUM), 11.5, 1), 33, "not the 20 px that fit it with a cell round it");
    assert.equal(ruleZ(PHONE, strip, at(MEDIUM), 300, 1), 33, "nor the 60 px at which it fills the strip");
    assert.equal(ruleZ(PHONE, strip, at({ x: 4, y: 4, width: 4, height: 4 }), 11.5, 1), 60 / 4);
  });

  test("where a cell draws wider than its scale, the readable zoom is that much less", () => {
    assert.equal(ruleZ(PHONE, clear, { ...at(MEDIUM), cell: Math.SQRT2 }, 11.5, 1), 33 / Math.SQRT2);
  });
});

describe("a move that keeps the zoom", () => {
  const clear = { ...BARS, right: 320 };
  /** The camera at `scale` with the middle of a box at a point of the screen. */
  const camera = (box: Rect, x: number, y: number, scale: number): Camera => ({ x: x - (box.x + box.width / 2) * scale, y: y - (box.y + box.height / 2) * scale, scale });
  const middle = clearMiddle(LAPTOP, clear);

  test("show if hidden leaves a token that shows with a cell round it", () => {
    const cam = camera(MEDIUM, 1120 - 60, 400, 40);
    assert.equal(frameCamera(LAPTOP, clear, at(MEDIUM), cam, "showIfHidden"), cam);
  });

  test("show if hidden centers one whose surroundings are covered, at the same zoom", () => {
    const cam = camera(MEDIUM, 1120 - 59, 400, 40);
    assert.deepEqual(frameCamera(LAPTOP, clear, at(MEDIUM), cam, "showIfHidden"), camera(MEDIUM, middle.x, middle.y, 40));
  });

  test("a Gargantuan token whose middle shows and whose side is covered counts as hidden", () => {
    const box = { x: 10, y: 6, width: 4, height: 4 };
    const cam = camera(box, 1120 - 60, 400, 40);
    assert.deepEqual(frameCamera(LAPTOP, clear, at(box), cam, "showIfHidden"), camera(box, middle.x, middle.y, 40));
  });

  test("at a zoom with no place for the cell round it, a token shown whole stays", () => {
    // 3 cells of 300 px are taller than the 788 px between the bars, and the token alone is not.
    const cam = camera(MEDIUM, 500, 250, 300);
    assert.equal(frameCamera(LAPTOP, clear, at(MEDIUM), cam, "showIfHidden"), cam);
    const cut = camera(MEDIUM, 500, 200, 300);
    assert.deepEqual(frameCamera(LAPTOP, clear, at(MEDIUM), cut, "showIfHidden"), camera(MEDIUM, middle.x, middle.y, 300));
  });

  test("a shift goes just far enough to clear the token and a cell round it", () => {
    const shifted = frameCamera(LAPTOP, clear, at(MEDIUM), camera(MEDIUM, 1110, 70, 40), "shift");
    assert.deepEqual(shifted, camera(MEDIUM, 1120 - 60, 52 + 60, 40));
    const left = frameCamera(LAPTOP, clear, at(MEDIUM), camera(MEDIUM, 10, 838, 40), "shift");
    assert.deepEqual(left, camera(MEDIUM, 60, 840 - 60, 40));
  });

  test("a shift moves nothing for a token already clear", () => {
    const cam = camera(MEDIUM, 600, 400, 40);
    assert.equal(frameCamera(LAPTOP, clear, at(MEDIUM), cam, "shift"), cam);
  });

  test("the room round a shifted token shrinks to what the clear map has", () => {
    // 788 px of height and a 700 px token leave 44 px over and under it.
    const shifted = frameCamera(LAPTOP, clear, at({ x: 0, y: 0, width: 1, height: 2 }), camera({ x: 0, y: 0, width: 1, height: 2 }, 560, 800, 350), "shift");
    assert.equal(shifted.y, 52 + 44);
  });

  test("a Gargantuan token at 400 px a cell goes to the clear middle on the axes it overflows, and only on those", () => {
    const box = { x: 10, y: 6, width: 4, height: 4 };
    assert.deepEqual(frameCamera(LAPTOP, clear, at(box), camera(box, 300, 300, 400), "shift"), camera(box, middle.x, middle.y, 400));
    assert.deepEqual(frameCamera(LAPTOP, clear, at(box), camera(box, 300, 300, 400), "showIfHidden"), camera(box, middle.x, middle.y, 400));
    const wide = { x: 10, y: 6, width: 4, height: 1 };
    const moved = frameCamera(LAPTOP, clear, at(wide), camera(wide, 300, 500, 300), "shift");
    assert.equal(moved.x, camera(wide, middle.x, 0, 300).x);
    assert.equal(moved.y, camera(wide, 0, 446, 300).y, "the 244 px spare above and below hold it off the foot");
  });
});

describe("the tokens a phone's Token panel asks for come up over its sheet", () => {
  const PHONE = { width: 390, height: 844 };
  const BARS = { top: 52, right: 0, bottom: 60, left: 0 };
  const OPEN = { ...BARS, bottom: 464 };
  const at = (x: number, y: number): Target => {
    const box = { x, y, width: 1, height: 1 };
    return { body: viewBox(TOP_DOWN, box), grown: viewBox(TOP_DOWN, { x: x - 1, y: y - 1, width: 3, height: 3 }), middle: toView(TOP_DOWN, { x: x + 0.5, y: y + 0.5 }), cell: 1 };
  };
  const spot = (cam: Camera, x: number, y: number) => ({ x: cam.x + x * cam.scale, y: cam.y + y * cam.scale });

  test("by the shortest pan at the zoom the map has, where they fit", () => {
    const cam = { x: 0, y: 300, scale: 30 };
    const next = gather(PHONE, BARS, OPEN, [at(3, 5), at(8, 7)], cam, 5);
    assert.equal(next.scale, 30);
    assert.equal(next.x, 0, "across, they showed already");
    assert.equal(spot(next, 0, 9).y, 380, "the lowest one's cell of room ends at the sheet");
  });

  test("zoomed out only as far as they need, and never past the scene's own farthest zoom", () => {
    const cam = { x: 0, y: 60, scale: 30 };
    const targets = [at(1, 1), at(10, 20)];
    const next = gather(PHONE, BARS, OPEN, targets, cam, 5);
    assert.ok(Math.abs(next.scale - 328 / 22) < 1e-9, String(next.scale));
    assert.ok(spot(next, 0, 0).y >= 52 - 1e-6 && spot(next, 0, 22).y <= 380 + 1e-6);
    assert.equal(gather(PHONE, BARS, OPEN, targets, cam, 20).scale, 20);
  });

  test("a token that fits at this zoom, though not with a cell round it, keeps the zoom and takes what room there is", () => {
    const next = gather(PHONE, BARS, OPEN, [at(1, 3)], { x: 0, y: 60, scale: 120 }, 5);
    assert.equal(next.scale, 120);
    assert.deepEqual([spot(next, 0, 3).y, spot(next, 0, 4).y], [156, 276], "104 px over it and under it");
  });

  test("nothing moves where they all show, nor where none showed before the sheet", () => {
    const cam = { x: 0, y: 100, scale: 30 };
    assert.equal(gather(PHONE, BARS, OPEN, [at(3, 3)], cam, 5), cam);
    assert.equal(gather(PHONE, BARS, OPEN, [at(40, 3)], cam, 5), cam);
    assert.equal(gather(PHONE, BARS, OPEN, [], cam, 5), cam);
  });

  test("tokens that show without their room round them are no reason to move or zoom", () => {
    const cam = { x: 0, y: 60, scale: 30 };
    // Their boxes end 10 px over the sheet, and the cell of room under it.
    const low = at(3, 9 + 1 / 3);
    assert.equal(spot(cam, 0, 10 + 1 / 3).y, 370);
    assert.equal(gather(PHONE, BARS, OPEN, [low], cam, 5), cam);
    assert.equal(gather(PHONE, BARS, OPEN, [at(1, 0), low, at(11, 5)], cam, 5), cam);
  });

  test("a token off the screen is no reason to leave the ones that showed", () => {
    const cam = { x: 0, y: 300, scale: 30 };
    assert.deepEqual(gather(PHONE, BARS, OPEN, [at(3, 5), at(80, 80)], cam, 5), gather(PHONE, BARS, OPEN, [at(3, 5)], cam, 5));
  });
});

test("fitScale leaves the padding asked for on the tighter axis", () => {
  const clear = { top: 0, right: 0, bottom: 0, left: 0 };
  const box = viewBox(TOP_DOWN, { x: 4, y: 4, width: 10, height: 2 });
  const target = { grown: box, middle: toView(TOP_DOWN, { x: 9, y: 5 }) };
  assert.equal(fitScale({ width: 448, height: 400 }, clear, target, 24), 40);
  // Its middle a quarter along: the longer side sets the zoom, so all of it shows round that middle.
  assert.equal(fitScale({ width: 600, height: 400 }, clear, { grown: box, middle: toView(TOP_DOWN, { x: 6.5, y: 5 }) }), 40);
  assert.equal(fitScale({ width: 448, height: 400 }, clear, target), 44.8);
});
