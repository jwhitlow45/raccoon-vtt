import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isEcho } from "../lib/doubleTap.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { followSecondTaps, SecondTap, type SecondTapParts } from "./secondTap.ts";

const SPOT = { x: 300, y: 600 };
const FITTED = { x: 0, y: 40, scale: 33 };
const SLID = { x: 0, y: -90, scale: 33 };

/** The map as a finger, a mouse or a pen meets it, with the listeners of the page. Whatever is tapped first is picked, and the map slides. */
function map(pointerType = "touch") {
  const host = new EventTarget();
  const now = { camera: FITTED, several: false, picks: true, selected: new Set<string>() };
  const second = new SecondTap();
  const parts: SecondTapParts = { picks: () => now.picks, camera: () => now.camera, several: () => now.several, selected: (id) => now.selected.has(id) };
  const stop = followSecondTaps(second, parts, host as unknown as Window);
  const send = (type: string, at: number, off: { x?: number; y?: number } = {}, pointerId = 1) => {
    const e = new Event(type);
    Object.defineProperty(e, "timeStamp", { value: at });
    Object.assign(e, { pointerId, pointerType, clientX: SPOT.x + (off.x ?? 0), clientY: SPOT.y + (off.y ?? 0) });
    host.dispatchEvent(e);
    return isEcho(e);
  };
  return {
    now,
    second,
    send,
    stop,
    /** The first tap, 40 ms long and let go at 1000: it picks `id`, and the map slides. */
    pick(id = "goblin") {
      assert.equal(send("pointerdown", 960), false, "the first tap is the map's");
      send("pointerup", 1000);
      second.picked(id, now.camera);
      now.selected = new Set([id]);
      now.camera = SLID;
    },
    /** A later tap. The creature it counts for, or null where it is an ordinary tap. */
    tap(at: number, off: { x?: number; y?: number } = {}): string | null {
      const echo = send("pointerdown", at, off);
      send("pointerup", at + 40, off);
      const id = second.lifted(1, true);
      assert.equal(echo, id !== null, "nothing else on the map takes a tap that counts for the creature, and everything takes any other");
      return id;
    },
  };
}

describe("the second tap on a creature", () => {
  for (const pointerType of ["mouse", "touch", "pen"]) {
    test(`by ${pointerType}, counts for the creature the first one picked, though the map has slid`, () => {
      for (const at of [1060, 1100, 1250, 1000 + PRESS_AGAIN_MS - 1]) {
        const m = map(pointerType);
        m.pick();
        assert.equal(m.tap(at), "goblin", `${at - 1000} ms after the first`);
      }
    });

    test(`by ${pointerType}, half a second later is a tap of its own, so that in Isometric it takes the one behind`, () => {
      const m = map(pointerType);
      m.pick();
      assert.equal(m.tap(1000 + PRESS_AGAIN_MS), null);
    });
  }

  test("a third within the half second counts for it too, and one after that is a tap of its own", () => {
    const m = map();
    m.pick();
    assert.deepEqual([m.tap(1150), m.tap(1350), m.tap(1600)], ["goblin", "goblin", null]);
  });

  test("reaches as far as a double tap does everywhere: a finger's slip, less of one once the map has been seen, and hardly any by a mouse", () => {
    const at = (pointerType: string, after: number, x: number) => {
      const m = map(pointerType);
      m.pick();
      return m.tap(1000 + after, { x });
    };
    assert.deepEqual([at("touch", 150, 40), at("touch", 150, 50), at("touch", 300, 26), at("touch", 300, 40)], ["goblin", null, "goblin", null]);
    assert.deepEqual([at("pen", 150, 40), at("pen", 300, 40)], ["goblin", null]);
    assert.deepEqual([at("mouse", 150, 7), at("mouse", 150, 12)], ["goblin", null]);
  });

  test("a drag that starts with it is no tap, nor is what comes after the drag", () => {
    const m = map();
    m.pick();
    assert.equal(m.send("pointerdown", 1100), true);
    m.send("pointerup", 1200);
    assert.equal(m.second.lifted(1, false), null);
    assert.equal(m.tap(1300), null);
  });

  test("a creature dragged by it is not picked again as it is dropped", () => {
    const m = map();
    m.pick();
    m.send("pointerdown", 1100);
    m.second.forget();
    m.send("pointerup", 1200);
    assert.equal(m.second.lifted(1, true), null);
  });

  test("a pinch that starts with it picks nothing", () => {
    const m = map();
    m.pick();
    m.send("pointerdown", 1100);
    assert.equal(m.send("pointerdown", 1130, { x: 160 }, 2), false);
    m.send("pointerup", 1300, { x: 160 }, 2);
    assert.equal(m.second.lifted(2, true), null);
    m.send("pointerup", 1310);
    assert.equal(m.second.lifted(1, true), null);
  });

  test("a press elsewhere, or one that picks no creature, ends the wait", () => {
    const aside = map();
    aside.pick();
    assert.deepEqual([aside.tap(1100, { x: 120 }), aside.tap(1250)], [null, null]);
    const card = map();
    card.pick();
    card.now.picks = false;
    card.send("pointerdown", 1100);
    card.now.picks = true;
    assert.equal(card.tap(1250), null);
  });

  test("a creature that is no longer picked, as after Escape, is not picked again", () => {
    const m = map();
    m.pick();
    m.now.selected.clear();
    assert.equal(m.tap(1200), null);
  });

  test("while several are being picked, a quick tap beside the last one is the next creature, unless the map has slid", () => {
    const m = map();
    m.now.several = true;
    m.pick();
    m.now.camera = FITTED;
    assert.equal(m.tap(1200, { x: 33 }), null);
    const slid = map();
    slid.now.several = true;
    slid.pick();
    assert.equal(slid.tap(1200, { x: 33 }), "goblin");
  });

  test("hears nothing once it is stopped", () => {
    const m = map();
    m.pick();
    m.stop();
    assert.equal(m.send("pointerdown", 1100), false);
  });
});
