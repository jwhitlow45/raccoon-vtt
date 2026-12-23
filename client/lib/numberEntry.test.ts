import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { isNumberBox, trackNumberEntry, type EntryEvent } from "./numberEntry.ts";

/** An input as far as these rules read it. */
class Box {
  tagName = "INPUT";
  type = "text";
  inputMode = "";
  readOnly = false;
  disabled = false;
  dataset: { number?: string; entry?: string } = {};
  selectionStart = 0;
  selectionEnd = 0;
  value: string;
  constructor(value: string, more: Partial<Box> = {}) {
    this.value = value;
    Object.assign(this, more);
  }
  setSelectionRange(from: number, to: number): void {
    this.selectionStart = from;
    this.selectionEnd = to;
  }
  /** Typing, as the browser does it. */
  type_(text: string): string {
    this.value = this.value.slice(0, this.selectionStart) + text + this.value.slice(this.selectionEnd);
    const at = this.selectionStart + text.length;
    this.setSelectionRange(at, at);
    return this.value;
  }
  get selected(): string {
    return this.value.slice(this.selectionStart, this.selectionEnd);
  }
}

const numeric = (value: string, more: Partial<Box> = {}) => new Box(value, { inputMode: "numeric", ...more });
const labelOf = (control: Box) => {
  const label = { control };
  return { tagName: "SPAN", closest: (selector: string) => (selector === "label" ? label : null) };
};

type Heard = (e: EntryEvent) => void;

/** A document and its window, with a browser's own order of events for each thing a viewer does. */
class Page {
  activeElement: unknown = "body";
  private readonly listeners = new Map<string, Set<Heard>>();
  readonly addEventListener = (type: string, listener: Heard, options?: AddEventListenerOptions) => {
    assert.equal(options?.capture, true, "it hears an event before any handler can stop it");
    this.on(type, listener);
  };
  readonly removeEventListener = (type: string, listener: Heard) => void this.listeners.get(type)?.delete(listener);
  readonly window = {
    addEventListener: (type: string, listener: Heard, options?: AddEventListenerOptions) => {
      assert.notEqual(options?.capture, true, "captured, it would hear every element's blur");
      this.on(`window ${type}`, listener);
    },
    removeEventListener: (type: string, listener: Heard) => void this.listeners.get(`window ${type}`)?.delete(listener),
  };
  private on(type: string, listener: Heard) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  fire(type: string, e: EntryEvent = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(e);
  }
  get listening(): number {
    return [...this.listeners.values()].reduce((n, set) => n + set.size, 0);
  }

  focus(el: unknown) {
    if (this.activeElement === el) return;
    this.activeElement = el;
    if (el !== "body") this.fire("focusin", { target: el });
  }
  /**
   * A press whose caret lands at `at`, or which drags from there to `to`. On touch the pointer is up before focus comes.
   * A press inside the box's selection, which a box left with one has again as it gets focus, places its caret only after the click.
   */
  press(box: Box, at: number, to = at, touch = false) {
    this.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    if (touch) this.fire("pointerup", { target: box, button: 0, isPrimary: true });
    this.focus(box);
    const inside = at === to && box.selected !== "" && at >= box.selectionStart && at <= box.selectionEnd;
    if (!inside) box.setSelectionRange(at, at);
    if (!touch) this.fire("pointerup", { target: box, button: 0, isPrimary: true });
    if (!inside) box.setSelectionRange(Math.min(at, to), Math.max(at, to));
    this.fire("click", { target: box });
    if (inside) box.setSelectionRange(at, at);
  }
  /** A drag in a browser that places the caret before focus: the drag then selects from wherever the caret stands. */
  dragCaretFirst(box: Box, at: number, to: number) {
    this.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    box.setSelectionRange(at, at);
    this.focus(box);
    const from = box.selectionStart;
    box.setSelectionRange(Math.min(from, to), Math.max(from, to));
    this.fire("pointerup", { target: box, button: 0, isPrimary: true });
    this.fire("click", { target: box });
  }
  /** A press on the box's label, which focuses the box and clicks it, in the order `focusFirst` says. With `restores`, the browser puts an old caret back once focus has been heard. */
  pressLabel(box: Box, { focusFirst = true, restores = false } = {}) {
    const label = labelOf(box);
    this.fire("pointerdown", { target: label, button: 0, isPrimary: true });
    this.focus("body");
    this.fire("pointerup", { target: label });
    this.fire("click", { target: label });
    if (focusFirst) this.focus(box);
    if (restores) box.setSelectionRange(1, 1);
    this.fire("click", { target: box });
    this.focus(box);
  }
  /** Tab, whose selection is the browser's own. */
  tab(box: Box) {
    if (this.activeElement === box) return;
    box.setSelectionRange(0, box.value.length);
    this.focus(box);
  }
  /** A finger that goes down on the box and scrolls: no focus and no click. */
  scrollFrom(box: Box) {
    this.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    this.fire("pointercancel", { target: box });
  }
  switchApps() {
    this.fire("window blur");
    if (this.activeElement !== "body") this.fire("focusin", { target: this.activeElement });
  }
}

function open(): Page {
  const page = new Page();
  trackNumberEntry(page, page.window);
  return page;
}

describe("what counts as a number box", () => {
  test("a text input with a digit keypad or the number mark", () => {
    assert.equal(isNumberBox(new Box("1", { inputMode: "numeric" })), true);
    assert.equal(isNumberBox(new Box("1", { inputMode: "decimal" })), true);
    assert.equal(isNumberBox(new Box("1", { dataset: { number: "" } })), true);
    assert.equal(isNumberBox(new Box("1", { dataset: { number: "" }, inputMode: "text" })), true, "a number that takes a minus sign");
    assert.equal(isNumberBox(new Box("1", { type: "tel", inputMode: "numeric" })), true);
  });

  test("never a name, an amount that keeps its caret, a box that cannot be typed in, or one with no selection", () => {
    assert.equal(isNumberBox(new Box("Hero")), false);
    assert.equal(isNumberBox(new Box("Hero", { inputMode: "text" })), false);
    assert.equal(isNumberBox(numeric("1", { dataset: { entry: "" } })), false);
    assert.equal(isNumberBox(numeric("1", { readOnly: true })), false);
    assert.equal(isNumberBox(numeric("1", { disabled: true })), false);
    for (const type of ["number", "range", "checkbox", "time", "color"]) assert.equal(isNumberBox(numeric("1", { type, dataset: { number: "" } })), false, type);
    assert.equal(isNumberBox(numeric("1", { tagName: "SELECT" })), false);
    for (const nothing of [null, undefined, "body", 1]) assert.equal(isNumberBox(nothing), false);
  });
});

describe("entering a number box", () => {
  for (const touch of [false, true]) {
    test(`a ${touch ? "tap" : "click"} selects the number, so typing replaces it, and the next one places the caret`, () => {
      const page = open();
      const box = numeric("10");
      page.press(box, 2, 2, touch);
      assert.equal(box.type_("24"), "24");
      page.press(box, 0, 0, touch);
      assert.equal(box.type_("9"), "924");
    });
  }

  test("a box left with its number selected selects it again, and typing replaces it", () => {
    const page = open();
    const box = numeric("10");
    for (const at of [0, 1, 2]) {
      page.press(box, at);
      assert.equal(box.selected, "10", `a click at ${at}`);
      page.focus("body");
    }
    page.press(box, 0);
    assert.equal(box.type_("24"), "24");
  });

  test("a drag keeps the part it selected", () => {
    const page = open();
    const box = numeric("1234");
    page.press(box, 2, 4);
    assert.equal(box.selected, "34");
  });

  test("so does one in a browser that places the caret before focus, in a box left with its number selected too, and a click there selects the number", () => {
    const page = open();
    const box = numeric("1234");
    page.dragCaretFirst(box, 2, 4);
    assert.equal(box.selected, "34");
    page.focus("body");
    page.dragCaretFirst(box, 2, 2);
    assert.equal(box.selected, "1234");
    page.focus("body");
    page.dragCaretFirst(box, 1, 3);
    assert.equal(box.selected, "23");
  });

  test("a press that slides off the box before it ends still selects the number", () => {
    const page = open();
    const box = numeric("10");
    page.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    page.focus(box);
    box.setSelectionRange(1, 1);
    page.fire("click", { target: "the row around it" });
    assert.equal(box.selected, "10");
  });

  test("its label selects the number too, whatever was selected in it before and whichever comes first, focus or the click", () => {
    for (const order of [{ focusFirst: true }, { focusFirst: false }, { restores: true }]) {
      const page = open();
      const box = numeric("1234");
      box.setSelectionRange(1, 2);
      page.pressLabel(box, order);
      assert.equal(box.selected, "1234", JSON.stringify(order));
    }
  });

  test("focus moved by the app selects the number, and the app can place a caret after it", () => {
    const page = open();
    const box = numeric("10");
    page.focus(box);
    assert.equal(box.selected, "10");
    box.setSelectionRange(2, 2);
    page.fire("click", { target: "a button" });
    assert.equal(box.type_("5"), "105");
  });

  test("focus the app moves to another box while a press is still down selects that one", () => {
    const page = open();
    const [box, other] = [numeric("10"), numeric("20")];
    page.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    page.focus(other);
    assert.equal(other.selected, "20");
  });

  test("a name, and an amount kept for the next press, keep the caret where the press put it", () => {
    for (const box of [new Box("Hero"), numeric("1", { dataset: { entry: "" } })]) {
      const page = open();
      page.press(box, 1);
      assert.equal(box.selected, "");
      page.focus("body");
      page.focus(box);
      assert.equal(box.selected, "");
    }
  });
});

describe("a press ends", () => {
  test("where a finger scrolls away instead, so focus the app moves later selects", () => {
    const page = open();
    const box = numeric("10");
    page.scrollFrom(box);
    box.setSelectionRange(1, 1);
    page.focus(box);
    assert.equal(box.selected, "10");
  });

  test("with the next press, wherever it lands", () => {
    const page = open();
    const box = numeric("10");
    page.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    page.fire("pointerdown", { target: "map", button: 0, isPrimary: true });
    page.focus(box);
    assert.equal(box.selected, "10");
  });

  test("not with the pointer going up, which on a phone comes before focus", () => {
    const page = open();
    const box = numeric("10");
    page.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    page.fire("pointerup", { target: box });
    page.focus(box);
    assert.equal(box.selected, "", "a mouse's drag needs the caret the press is about to place");
    page.fire("click", { target: box });
    assert.equal(box.selected, "10");
  });

  test("on a box that took no focus, without holding back the next entry", () => {
    const page = open();
    const box = numeric("10");
    page.fire("pointerdown", { target: box, button: 0, isPrimary: true });
    page.fire("click", { target: box });
    page.focus(box);
    assert.equal(box.selected, "10");
  });

  test("a second finger or another button starts no entry of its own", () => {
    for (const press of [{ button: 0, isPrimary: false }, { button: 2, isPrimary: true }]) {
      const page = open();
      const box = numeric("10");
      page.fire("pointerdown", { target: box, ...press });
      page.focus(box);
      assert.equal(box.selected, "10");
      box.setSelectionRange(1, 1);
      page.fire("click", { target: box });
      assert.equal(box.selected, "", "the caret stays");
    }
  });
});

describe("the window going away and coming back", () => {
  test("a half-typed amount goes on where it was", () => {
    const page = open();
    const box = numeric("");
    page.press(box, 0);
    box.type_("1");
    page.switchApps();
    assert.equal(box.type_("2"), "12");
  });

  test("the box is entered as any other the time after that", () => {
    const page = open();
    const box = numeric("10");
    page.press(box, 1);
    page.switchApps();
    page.focus("body");
    box.setSelectionRange(1, 1);
    page.focus(box);
    assert.equal(box.selected, "10");
  });

  test("another box is entered as ever", () => {
    const page = open();
    const [box, other] = [numeric("10"), numeric("20")];
    page.press(box, 1);
    page.fire("window blur");
    page.focus(other);
    assert.equal(other.selected, "20");
  });
});

test("the stop takes every listener away", () => {
  const page = new Page();
  const stop = trackNumberEntry(page, page.window);
  assert.equal(page.listening, 5);
  stop();
  assert.equal(page.listening, 0);
});

/*
 * What an act leaves selected depends on the act and on which box had focus, and on nothing before it: no press, scroll or
 * change of app leaves anything behind that the next one trips over.
 */
test("every order of presses, scrolls, app switches and focus moves selects what the last one should", () => {
  const act = fc.record({
    kind: fc.constantFrom("press", "tap", "drag", "label", "tab", "script", "scroll", "slideOff", "away", "leave"),
    at: fc.nat(2),
    on: fc.nat(1),
  });
  holds(
    fc.property(fc.array(act, { maxLength: 14 }), (acts) => {
      const page = open();
      const boxes = [numeric("1234"), new Box("5678", { dataset: { number: "" } })];
      for (const { kind, at, on } of acts) {
        const box = boxes[on]!;
        const had = page.activeElement === box;
        const before = boxes.map((b) => [b.selectionStart, b.selectionEnd]);
        const held = page.activeElement;
        if (kind === "press" || kind === "tap") page.press(box, at, at, kind === "tap");
        if (kind === "drag") page.press(box, at, at + 1);
        if (kind === "label") page.pressLabel(box);
        if (kind === "tab") page.tab(box);
        if (kind === "script") page.focus(box);
        if (kind === "scroll") page.scrollFrom(box);
        if (kind === "slideOff") {
          page.fire("pointerdown", { target: box, button: 0, isPrimary: true });
          page.focus(box);
          box.setSelectionRange(at, at);
          page.fire("click", { target: "the row" });
        }
        if (kind === "away") page.switchApps();
        if (kind === "leave") page.focus("body");
        const label = `${kind} at ${at}, ${had ? "focused" : "not focused"}`;
        if (kind === "drag") assert.equal(box.selected, box.value.slice(at, at + 1), label);
        else if (kind === "press" || kind === "tap" || kind === "slideOff") assert.equal(box.selected, had ? "" : box.value, label);
        else if (kind === "label") assert.equal(box.selected, box.value, label);
        else if ((kind === "tab" || kind === "script") && !had) assert.equal(box.selected, box.value, label);
        else assert.deepEqual(boxes.map((b) => [b.selectionStart, b.selectionEnd]), before, `${label} moves no selection`);
        if (kind === "scroll" || kind === "away") assert.equal(page.activeElement, held);
        const other = boxes[1 - on]!;
        assert.deepEqual([other.selectionStart, other.selectionEnd], before[1 - on], "the other box is never touched");
      }
    }),
    400,
  );
});
