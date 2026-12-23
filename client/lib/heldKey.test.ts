import assert from "node:assert/strict";
import { test } from "node:test";
import { holdKey, KEY_REPEATS, pressEnterOnce } from "./heldKey.ts";

/**
 * A window for these tests. Node 24's own EventTarget keeps a listener that
 * is removed with a bare `true`, as every browser takes it for `capture`, so
 * this one passes the words on in full.
 */
class Host extends EventTarget {
  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void {
    super.removeEventListener(type, listener, typeof options === "boolean" ? { capture: options } : options);
  }
}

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
    const host = new Host();
    holdKey({ key, code }, host);
    for (let i = 0; i < 3; i++) assert.deepEqual(send(host, "repeat", key, code), { used: true, stopped: true }, `${code} repeat ${i}`);
    assert.equal(send(host, "keyup", key, code).used, true, `${code} let go clicks nothing`);
    assert.deepEqual(send(host, "keyup", key, code), FREE, `${code}'s hold is over`);
    assert.deepEqual(send(host, "keydown", key, code), FREE, `${code} pressed again`);
    assert.deepEqual(send(host, "keyup", key, code), FREE);
  }
});

test("another key pressed meanwhile is heard, and does not end the hold", () => {
  const host = new Host();
  holdKey({ key: " ", code: "Space" }, host);
  assert.deepEqual(send(host, "keydown", "Enter"), FREE);
  assert.deepEqual(send(host, "keyup", "Enter"), FREE);
  assert.equal(send(host, "repeat", " ").used, true);
  // The same key with a letter's other case, as Shift goes down meanwhile, is still the key held.
  holdKey({ key: "a", code: "KeyA" }, host);
  assert.equal(send(host, "repeat", "A", "KeyA").used, true);
});

test("on a device that names no physical key, what the key types tells keys apart", () => {
  const host = new Host();
  holdKey({ key: "Enter", code: "" }, host);
  assert.deepEqual(send(host, "repeat", "a", ""), FREE);
  assert.equal(send(host, "repeat", "Enter", "").used, true);
});

test("leaving the window ends it, since the keyup is never heard then", () => {
  const host = new Host();
  holdKey({ key: "Enter", code: "Enter" }, host);
  host.dispatchEvent(new Event("blur"));
  assert.deepEqual(send(host, "repeat", "Enter"), FREE);
  assert.deepEqual(send(host, "keyup", "Enter"), FREE);
});

test("a new press of the key ends it, where its keyup went unheard", () => {
  const host = new Host();
  holdKey({ key: " ", code: "Space" }, host);
  for (const type of ["keydown", "repeat", "keyup"] as const) assert.deepEqual(send(host, type, " "), FREE, type);
});

/** A button, a field or a text area, inside a stepper or not, as the guard asks about it. */
function control(tag: "button" | "input" | "textarea", stepper = false): Element {
  const [mark] = Object.keys(KEY_REPEATS);
  // The two selectors the guard joins, answered as a browser would.
  const matches = (selector: string) => selector.split(", ").some((one) => one === tag || (stepper && one === `[${mark}] ${tag}`));
  return { matches } as unknown as Element;
}

/** Enter as the window hears it from `target`: whether it was let through to the control there. */
function enter(host: EventTarget, target: Element | null, over: Partial<KeyboardEvent> = {}): boolean {
  const e = new Event("keydown", { cancelable: true, bubbles: true });
  let stopped = false;
  Object.defineProperty(e, "target", { value: target });
  Object.assign(e, { key: "Enter", code: "Enter", repeat: false, ctrlKey: false, metaKey: false, isComposing: false, ...over, stopPropagation: () => (stopped = true) });
  host.dispatchEvent(e);
  assert.equal(e.defaultPrevented, stopped, "the browser and the page's own handlers are kept from it together");
  return !stopped;
}

function guarded(): EventTarget {
  const host = new Host();
  pressEnterOnce(host);
  return host;
}

const held = { repeat: true };

test("a held Enter is one press on a button, a field and a form, and a second press is its own", () => {
  const host = guarded();
  for (const el of [control("button"), control("input")]) {
    for (let press = 0; press < 2; press++) {
      assert.equal(enter(host, el), true);
      for (let i = 0; i < 3; i++) assert.equal(enter(host, el, held), false, `press ${press}, repeat ${i}`);
    }
  }
  assert.equal(enter(host, null, held), false, "on the page itself");
});

test("a stepper's buttons and a text of several lines keep a held Enter's repeats, and a stepper's number field does not", () => {
  const host = guarded();
  for (const [el, repeats] of [[control("button", true), true], [control("textarea"), true], [control("input", true), false]] as const) {
    assert.equal(enter(host, el), true);
    for (let i = 0; i < 3; i++) assert.equal(enter(host, el, held), repeats, `repeat ${i}`);
  }
});

test("a held Enter steps and types only where its press began, never on what the press opened or moved focus to", () => {
  const host = guarded();
  for (const landed of [control("button", true), control("textarea")]) {
    enter(host, control("button"));
    assert.equal(enter(host, landed, held), false);
  }
  // Ctrl+Enter is a shortcut, which types no line.
  const text = control("textarea");
  enter(host, text, { ctrlKey: true });
  assert.equal(enter(host, text, { ...held, ctrlKey: true }), false);
});

test("other keys repeat, arrows above all, and so does an Enter that picks a word being composed", () => {
  const host = guarded();
  const button = control("button");
  for (const key of ["ArrowDown", "ArrowLeft", " ", "Tab", "a"]) assert.equal(enter(host, button, { key, code: key, repeat: true }), true, key);
  assert.equal(enter(host, control("input"), { ...held, isComposing: true }), true);
});
