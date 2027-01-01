import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { isEcho } from "../lib/doubleTap.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { setMultiSelect, tapToken } from "../state/selection.ts";
import { INITIAL_LOCAL, type LocalUi } from "../state/panels.ts";
import { followSecondTaps, SecondTap } from "./secondTap.ts";

const SPOT = { x: 300, y: 600 };
const FITTED = { x: 0, y: 40, scale: 33 };
const SLID = { x: 0, y: -90, scale: 33 };

type Off = { x?: number; y?: number };

/** The map as a finger, a mouse or a pen meets it, and the selection its taps make. Each step is off the first tap's spot by `off`. */
function map(pointerType = "touch", local: LocalUi = INITIAL_LOCAL) {
  const host = new EventTarget();
  const now = { camera: FITTED, local, picks: true, held: false };
  const second = new SecondTap();
  let under: string | null = null;
  const stop = followSecondTaps(
    second,
    {
      picks: () => now.picks,
      now: () => ({ camera: now.camera, several: now.local.multi || now.held, under: () => under, selected: (id) => now.local.selectedIds.includes(id) }),
    },
    host as unknown as Window,
  );
  const send = (type: string, at: number, off: Off = {}, pointerId = 1) => {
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
    ids: () => now.local.selectedIds,
    /** A tap on what stands there now, the ground for null, let go at `at`. The map does nothing with one that is a double tap's second half. */
    tap(at: number, on: string | null, off: Off = {}): void {
      under = on;
      const echo = send("pointerdown", at - 40, off);
      send("pointerup", at, off);
      if (echo) return;
      const { camera } = now;
      now.local = tapToken(now.local, on, now.held);
      if (on !== null) second.tapped(on, camera, now.local.selectedIds.includes(on));
    },
  };
}

/** The first tap picks the goblin at 1000, and the map slides for its card. */
function picked(pointerType?: string) {
  const m = map(pointerType);
  m.tap(1000, "goblin");
  assert.deepEqual(m.ids(), ["goblin"]);
  m.now.camera = SLID;
  return m;
}

describe("the second tap on a creature", () => {
  for (const pointerType of ["mouse", "touch", "pen"]) {
    test(`by ${pointerType}, leaves the creature picked, whatever the map has slid under it`, () => {
      for (const at of [1060, 1100, 1250, 1000 + PRESS_AGAIN_MS + 39]) {
        for (const under of [null, "ogre", "goblin"]) {
          const m = picked(pointerType);
          m.tap(at, under);
          assert.deepEqual(m.ids(), ["goblin"], `${at - 1000} ms after the first, on ${under}`);
        }
      }
    });

    test(`by ${pointerType}, half a second later is a tap of its own`, () => {
      const m = picked(pointerType);
      m.tap(1000 + PRESS_AGAIN_MS + 40, "ogre");
      assert.deepEqual(m.ids(), ["ogre"]);
    });

    test(`by ${pointerType}, neither takes a creature out again while several are picked, nor puts one back, whether the map slid or not`, () => {
      const group = setMultiSelect(tapToken(INITIAL_LOCAL, "thorn"), true);
      const held = tapToken(INITIAL_LOCAL, "thorn");
      for (const [start, key] of [[group, false], [held, true]] as const) {
        for (const camera of [FITTED, SLID]) {
          for (const under of camera === SLID ? ["goblin", "ogre", null] : ["goblin", null]) {
            const m = map(pointerType, start);
            m.now.held = key;
            m.tap(1000, "goblin");
            m.now.camera = camera;
            m.tap(1200, under);
            assert.deepEqual([m.ids(), m.now.local.actionBar], [["thorn", "goblin"], true], `on ${under}, ${key ? "with a key held" : "in Multi-select"}`);
            m.now.camera = FITTED;
            m.tap(2000, "goblin");
            assert.deepEqual(m.ids(), ["thorn"], "a tap of its own takes it out");
            m.tap(2200, "goblin");
            assert.deepEqual(m.ids(), ["thorn"], "and the second half of that one leaves it out");
          }
        }
      }
    });
  }

  test("beside it, while several are being picked, takes the creature that stood there all along", () => {
    const m = map("touch", setMultiSelect(tapToken(INITIAL_LOCAL, "thorn"), true));
    m.tap(1000, "goblin");
    m.tap(1200, "ogre", { x: 33 });
    m.tap(1400, "wolf", { x: 66 });
    assert.deepEqual(m.ids(), ["thorn", "goblin", "ogre", "wolf"]);
  });

  test("a third within the half second does nothing either, and one after that is a tap of its own", () => {
    const m = picked();
    m.tap(1200, "ogre");
    m.tap(1400, "ogre");
    assert.deepEqual(m.ids(), ["goblin"]);
    m.tap(1600, "ogre");
    assert.deepEqual(m.ids(), ["ogre"]);
  });

  test("reaches as far as a double tap does everywhere: a finger's slip, less of one once the map has been seen, and hardly any by a mouse", () => {
    const after = (pointerType: string, ms: number, x: number) => {
      const m = picked(pointerType);
      m.tap(1000 + ms + 40, null, { x });
      return m.ids().length;
    };
    assert.deepEqual([after("touch", 150, 40), after("touch", 150, 50), after("touch", 300, 26), after("touch", 300, 40)], [1, 0, 1, 0]);
    assert.deepEqual([after("pen", 150, 40), after("pen", 300, 40)], [1, 0]);
    assert.deepEqual([after("mouse", 150, 7), after("mouse", 150, 12)], [1, 0]);
  });

  test("a drag that starts with it is no tap, and the tap after it is one of its own where the first was", () => {
    const m = picked();
    assert.equal(m.send("pointerdown", 1060), true, "its own tap would mean nothing");
    // What the map says as a press on it becomes a drag (Stage.tsx).
    m.second.forget();
    m.send("pointerup", 1160, { x: 90 });
    m.tap(1300, null);
    assert.deepEqual(m.ids(), []);
  });

  test("a second finger that comes down for a pinch is no second tap", () => {
    const m = picked();
    m.send("pointerdown", 1100);
    assert.equal(m.send("pointerdown", 1130, { x: 160 }, 2), false);
  });

  test("a press elsewhere, or one that picks no creature, ends the wait", () => {
    const aside = picked();
    aside.tap(1100, "ogre", { x: 120 });
    aside.tap(1250, null);
    assert.deepEqual(aside.ids(), []);
    const card = picked();
    card.now.picks = false;
    card.send("pointerdown", 1100);
    card.now.picks = true;
    card.tap(1250, null);
    assert.deepEqual(card.ids(), []);
  });

  test("a creature let go of meanwhile, as by Escape, is picked again", () => {
    const m = picked();
    m.now.local = tapToken(m.now.local, null);
    m.tap(1200, "goblin");
    assert.deepEqual(m.ids(), ["goblin"]);
  });

  test("hears nothing once it is stopped", () => {
    const m = picked();
    m.stop();
    assert.equal(m.send("pointerdown", 1100), false);
  });
});
