import assert from "node:assert/strict";
import { test } from "node:test";
import { ownMoves } from "./ownMoves.ts";

test("a finger's moves are prevented, which a passive listener could not do, its press and lift are not, nor a move on a button over it, and nothing is once it is taken off", () => {
  const passive: unknown[] = [];
  class Surface extends EventTarget {
    override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void {
      passive.push(typeof options === "object" ? options.passive : undefined);
      super.addEventListener(type, listener, options);
    }
  }
  const map = new Surface();
  const prevented = (type: string, cancelable = true) => {
    const e = new Event(type, { cancelable });
    map.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const stop = ownMoves(map);
  assert.deepEqual(passive, [false]);
  assert.equal(prevented("touchmove"), true);
  assert.equal(prevented("touchmove", false), false);
  for (const type of ["touchstart", "touchend", "pointermove"]) assert.equal(prevented(type), false, type);
  const onButton = new Event("touchmove", { cancelable: true });
  Object.defineProperty(onButton, "target", { value: { closest: (selector: string) => (selector.split(", ").includes("button") ? {} : null) } });
  map.dispatchEvent(onButton);
  assert.equal(onButton.defaultPrevented, false, "a trembling finger on a button over it still taps");
  const onGrip = new Event("touchmove", { cancelable: true });
  Object.defineProperty(onGrip, "target", { value: { closest: () => ({ style: { touchAction: "none" } }) } });
  map.dispatchEvent(onGrip);
  assert.equal(onGrip.defaultPrevented, true, "a button that is the grip itself");
  // A menu that stands open in it scrolls, and a menu that it stands in itself is no reason to leave a move.
  for (const [inside, owned] of [[true, false], [false, true]] as const) {
    const menu = {};
    Object.assign(map, { contains: (el: unknown) => inside && el === menu });
    const onMenu = new Event("touchmove", { cancelable: true });
    Object.defineProperty(onMenu, "target", { value: { closest: (selector: string) => (selector === "[data-rvtt-popover]" ? menu : null) } });
    map.dispatchEvent(onMenu);
    assert.equal(onMenu.defaultPrevented, owned);
  }
  stop();
  assert.equal(prevented("touchmove"), false);
});
