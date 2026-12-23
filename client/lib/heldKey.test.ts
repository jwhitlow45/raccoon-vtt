import assert from "node:assert/strict";
import { test } from "node:test";
import { holdKey } from "./heldKey.ts";

/** A key event as the window hears it. Whether anything after the window hears it too, and whether the browser acts on it. */
function send(host: EventTarget, type: "keydown" | "repeat" | "keyup", key: string, code = key === " " ? "Space" : key): { used: boolean; stopped: boolean } {
  const e = new Event(type === "repeat" ? "keydown" : type, { cancelable: true, bubbles: true });
  let stopped = false;
  const stop = e.stopPropagation.bind(e);
  Object.assign(e, { key, code, repeat: type === "repeat", stopPropagation: () => ((stopped = true), stop()) });
  host.dispatchEvent(e);
  return { used: e.defaultPrevented, stopped };
}

const FREE = { used: false, stopped: false };

test("a held key's repeats and its keyup press nothing, whichever key it is, and its next press is its own", () => {
  for (const [key, code] of [["Enter", "Enter"], ["Enter", "NumpadEnter"], [" ", "Space"], ["a", "KeyA"], ["Enter", ""]] as const) {
    const host = new EventTarget();
    holdKey({ key, code }, host);
    for (let i = 0; i < 3; i++) assert.deepEqual(send(host, "repeat", key, code), { used: true, stopped: true }, `${code} repeat ${i}`);
    assert.equal(send(host, "keyup", key, code).used, true, `${code} let go clicks nothing`);
    assert.deepEqual(send(host, "keyup", key, code), FREE, `${code}'s hold is over`);
    assert.deepEqual(send(host, "keydown", key, code), FREE, `${code} pressed again`);
    assert.deepEqual(send(host, "keyup", key, code), FREE);
  }
});

test("another key pressed meanwhile is heard, and does not end the hold", () => {
  const host = new EventTarget();
  holdKey({ key: " ", code: "Space" }, host);
  assert.deepEqual(send(host, "keydown", "Enter"), FREE);
  assert.deepEqual(send(host, "keyup", "Enter"), FREE);
  assert.equal(send(host, "repeat", " ").used, true);
  // The same key with a letter's other case, as Shift goes down meanwhile, is still the key held.
  holdKey({ key: "a", code: "KeyA" }, host);
  assert.equal(send(host, "repeat", "A", "KeyA").used, true);
});

test("on a device that names no physical key, what the key types tells keys apart", () => {
  const host = new EventTarget();
  holdKey({ key: "Enter", code: "" }, host);
  assert.deepEqual(send(host, "repeat", "a", ""), FREE);
  assert.equal(send(host, "repeat", "Enter", "").used, true);
});

test("leaving the window ends it, since the keyup is never heard then", () => {
  const host = new EventTarget();
  holdKey({ key: "Enter", code: "Enter" }, host);
  host.dispatchEvent(new Event("blur"));
  assert.deepEqual(send(host, "repeat", "Enter"), FREE);
  assert.deepEqual(send(host, "keyup", "Enter"), FREE);
});

test("a new press of the key ends it, where its keyup went unheard", () => {
  const host = new EventTarget();
  holdKey({ key: " ", code: "Space" }, host);
  for (const type of ["keydown", "repeat", "keyup"] as const) assert.deepEqual(send(host, type, " "), FREE, type);
});
