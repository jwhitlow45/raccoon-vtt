import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { refuseDoubleTaps, type PressEl } from "./doubleTap.ts";
import { PRESS_AGAIN_MS } from "./pressAgain.ts";

/** Where every first tap lands. */
const SPOT = { x: 100, y: 200 };

/** An element as the page nests it, with no browser to ask. It knows the few selectors the guard uses by the marks it carries. */
class Box implements PressEl {
  readonly parent: Box | null;
  readonly children: Box[] = [];
  readonly marks: Set<string>;
  shows: string | null;
  gone = false;
  /** How far right and down of the spot it stands: 40 px square, and over the spot unless a test moves it. */
  at = { x: 0, y: 0 };
  width = 40;
  constructor(parent: Box | null, marks: string, shows: string | null = null) {
    this.parent = parent;
    this.marks = new Set(marks.split(" "));
    this.shows = shows;
    parent?.children.push(this);
  }
  get isConnected(): boolean {
    return !this.gone && (this.parent?.isConnected ?? true);
  }
  matches(selector: string): boolean {
    return selector.split(", ").some((s) => this.marks.has(s) || (s === "[data-shows]" && this.shows !== null));
  }
  closest(selector: string): Box | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
  querySelector(selector: string): Box | null {
    for (const c of this.children) {
      if (c.gone) continue;
      const found = c.matches(selector) ? c : c.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  querySelectorAll(selector: string): Box[] {
    return this.children.flatMap((c) => (c.gone ? [] : [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]));
  }
  getBoundingClientRect() {
    const [left, top] = [SPOT.x - 20 + this.at.x, SPOT.y - 20 + this.at.y];
    return { left, top, right: left + this.width, bottom: top + 40 };
  }
  contains(other: PressEl | null): boolean {
    for (let box = other as Box | null; box; box = box.parent) if (box === this) return true;
    return false;
  }
  getAttribute(name: string): string | null {
    return name === "data-shows" ? this.shows : null;
  }
}

/** A page with one spot under the finger, and what stands there now. */
function page() {
  const body = new Box(null, "body");
  const host = new EventTarget();
  const now = { under: body as Box, focus: body as Box };
  refuseDoubleTaps(host, () => now.under, body);
  /** Whether anything after the window hears the event. */
  const send = (type: string, at: number, target: Box, more: object): boolean => {
    const e = new Event(type, { cancelable: true, bubbles: true });
    let heard = true;
    Object.defineProperties(e, { target: { value: target }, timeStamp: { value: at } });
    Object.assign(e, { isPrimary: true, button: 0, clientX: SPOT.x, clientY: SPOT.y, detail: 1, stopImmediatePropagation: () => (heard = false) }, more);
    host.dispatchEvent(e);
    return heard;
  };
  /** A tap, 40 ms long. Whether it pressed: every event of it was heard, or none. */
  const tap = (at: number, off: { x?: number; y?: number } = {}, target = now.under, pointerType = "touch"): boolean => {
    const more = { clientX: SPOT.x + (off.x ?? 0), clientY: SPOT.y + (off.y ?? 0), pointerType };
    const heard = [
      send("pointerdown", at, target, more),
      send("touchstart", at, target, more),
      send("pointerup", at + 40, target, more),
      send("touchend", at + 40, target, more),
      send("mousedown", at + 41, target, more),
      send("mouseup", at + 41, target, more),
      send("click", at + 41, target, more),
    ];
    assert.equal(new Set(heard).size, 1, `a press is heard whole or not at all: ${heard.join()}`);
    return heard[0]!;
  };
  const key = (at: number, name: string, more: object = {}): boolean => {
    const down = send("keydown", at, now.focus, { key: name, repeat: false, isComposing: false, ...more });
    const up = send("keyup", at + 30, now.focus, { key: name, ...more });
    assert.equal(down, up, "a key is heard whole or not at all");
    return down;
  };
  return { body, now, send, tap, key };
}

describe("the second tap of a double tap", () => {
  test("presses nothing in a dialog that came up under it, and counts half a second after the first", () => {
    const p = page();
    p.now.under = new Box(p.body, "button");
    assert.equal(p.tap(1000), true);
    p.now.under = new Box(new Box(p.body, "dialog", "Remove?"), "button");
    assert.equal(p.tap(1250), false);
    assert.equal(p.tap(1400), false, "nor does a third");
    assert.equal(p.tap(1041 + PRESS_AGAIN_MS), true);
  });

  test("presses nothing behind a dialog that closed: a button of the sheet under it, or the map", () => {
    for (const behind of ["sheet", "map"]) {
      const p = page();
      const button = new Box(p.body, "button");
      const ground = new Box(p.body, "[data-press-ground]");
      p.now.under = new Box(new Box(p.body, "dialog", "Monster filters"), "button");
      assert.equal(p.tap(1000), true);
      p.now.under = behind === "map" ? ground : button;
      assert.equal(p.tap(1250), false, behind);
    }
  });

  test("on a backdrop closes the one dialog", () => {
    const p = page();
    const lower = new Box(p.body, "dialog", "Lower");
    p.now.under = new Box(p.body, "dialog", "Upper");
    assert.equal(p.tap(1000), true);
    p.now.under = lower;
    assert.equal(p.tap(1250), false);
  });

  test("presses nothing on another page or step of what stays open", () => {
    const p = page();
    const sheet = new Box(p.body, "dialog", "Menu");
    p.now.under = new Box(sheet, "button");
    assert.equal(p.tap(1000), true);
    sheet.shows = "Menu\nThis device";
    assert.equal(p.tap(1250), false);
  });

  test("answers no question that its first half made the same button ask", () => {
    const p = page();
    const dialog = new Box(p.body, "dialog", "Edit");
    p.now.under = new Box(dialog, "button");
    assert.equal(p.tap(1000), true);
    new Box(dialog, "[data-asks]");
    assert.equal(p.tap(1250), false);
    assert.equal(p.tap(1600), true);
  });

  test("presses nothing where a sheet at the foot grew and lifted its rows", () => {
    const p = page();
    const sheet = new Box(p.body, "dialog", "Members");
    const [upper, lower] = [new Box(sheet, "button"), new Box(sheet, "button")];
    p.now.under = upper;
    assert.equal(p.tap(1000), true);
    p.now.under = lower;
    assert.equal(p.tap(1250), false);
  });

  test("counts where nothing changed under the first, on the same control or on one beside it", () => {
    const p = page();
    const row = new Box(p.body, "div");
    const [one, two] = [new Box(row, "button"), new Box(row, "button")];
    p.now.under = one;
    assert.equal(p.tap(1000), true);
    assert.equal(p.tap(1200), true, "a stepper");
    assert.equal(p.tap(1400, { x: 40 }, two), true, "the next die");
    // A menu that opened beside its button.
    const item = new Box(new Box(p.body, "[popover]"), "button");
    p.now.under = two;
    assert.equal(p.tap(1600, { y: 40 }, item), true);
  });

  test("presses nothing that came up as the control it pressed went, be it another row's button or a red one", () => {
    const p = page();
    const list = new Box(p.body, "ul");
    const [first, next] = [new Box(list, "button"), new Box(list, "button")];
    next.at.y = 44;
    p.now.under = first;
    assert.equal(p.tap(1000), true);
    first.gone = true;
    next.at.y = 0;
    p.now.under = next;
    assert.equal(p.tap(1250), false);
    assert.equal(p.tap(1600), true);
  });

  test("presses nothing that lay under the control it pressed: the turn band behind End turn", () => {
    const p = page();
    const band = new Box(p.body, "button");
    const end = new Box(p.body, "button");
    p.now.under = end;
    assert.equal(p.tap(1000), true);
    end.gone = true;
    p.now.under = band;
    assert.equal(p.tap(1250), false);
  });

  test("counts on a control that stood beside it all along, though the one it pressed went", () => {
    const p = page();
    const [one, two] = [new Box(p.body, "button"), new Box(p.body, "button")];
    two.at.x = 44;
    p.now.under = one;
    assert.equal(p.tap(1000), true);
    one.gone = true;
    p.now.under = p.body;
    assert.equal(p.tap(1250, { x: 40 }, two), true);
  });

  test("near where its control went presses nothing that moved there, nor bare ground, which a phone hands on to the button beside it", () => {
    for (const lands of ["moved", "ground"]) {
      const p = page();
      const [one, two] = [new Box(p.body, "button"), new Box(p.body, "button")];
      two.at.x = 84;
      p.now.under = one;
      assert.equal(p.tap(1000), true);
      one.gone = true;
      two.at.x = 44;
      p.now.under = p.body;
      assert.equal(p.tap(1250, { x: lands === "moved" ? 40 : 10 }, lands === "moved" ? two : p.body), false, lands);
    }
  });

  test("presses nothing on what a control beside it grew by: a toast's words over the Close that shrank it", () => {
    for (const [off, counts] of [[0, false], [-42, true]] as const) {
      const p = page();
      const [words, close] = [new Box(p.body, "button"), new Box(p.body, "button")];
      words.at.x = -60;
      p.now.under = close;
      assert.equal(p.tap(1000), true);
      close.gone = true;
      words.width = 100;
      p.now.under = words;
      assert.equal(p.tap(1250, { x: off }, words), counts, `${off} px along`);
    }
  });

  test("counts on the control it pressed, though that moved", () => {
    const p = page();
    const stepper = new Box(p.body, "button");
    const other = new Box(p.body, "button");
    other.at.y = -44;
    p.now.under = stepper;
    assert.equal(p.tap(1000), true);
    stepper.at.y = 30;
    p.now.under = other;
    assert.equal(p.tap(1250, { y: 20 }, stepper), true);
  });

  test("counts on a button that the first just missed", () => {
    const p = page();
    p.now.under = new Box(p.body, "dialog");
    const button = new Box(p.now.under, "button");
    button.at.x = 30;
    assert.equal(p.tap(1000), true, "on the dialog's open ground");
    assert.equal(p.tap(1250, { x: 30 }, button), true);
  });

  test("counts anywhere but near the first", () => {
    const p = page();
    p.now.under = new Box(p.body, "button");
    assert.equal(p.tap(1000), true);
    p.now.under = new Box(new Box(p.body, "dialog"), "button");
    assert.equal(p.tap(1100, { y: 60 }), true);
  });

  test("with a mouse, which stays put, counts a little further on: the first row of a menu it opened", () => {
    for (const [by, off, counts] of [["mouse", 4, false], ["mouse", 12, true], ["touch", 12, false]] as const) {
      const p = page();
      const opener = new Box(p.body, "button");
      assert.equal(p.tap(1000, {}, opener, by), true);
      p.now.under = new Box(new Box(p.body, "[popover]"), "[role^='menuitem']");
      assert.equal(p.tap(1200, { y: off }, p.now.under, by), counts, `${by}, ${off} px on`);
    }
  });

  test("after a drag counts, since a drag is no tap", () => {
    const p = page();
    const handle = new Box(p.body, "button");
    p.now.under = handle;
    p.send("pointerdown", 1000, handle, {});
    p.send("pointerup", 1100, handle, { clientY: 400 });
    p.now.under = new Box(p.body, "dialog");
    assert.equal(p.tap(1250), true);
  });

  test("is never refused on the X-card", () => {
    const p = page();
    p.now.under = new Box(new Box(p.body, "dialog"), "button");
    assert.equal(p.tap(1000), true);
    p.now.under = new Box(p.body, "button [data-press-always]");
    assert.equal(p.tap(1250), true);
  });

  test("a click with no finger behind it goes through while a press is refused", () => {
    const p = page();
    p.now.under = new Box(p.body, "button");
    p.tap(1000);
    p.now.under = new Box(p.body, "dialog");
    assert.equal(p.send("pointerdown", 1250, p.now.under, {}), false);
    assert.equal(p.send("click", 1260, p.now.under, { detail: 0 }), true);
  });
});

describe("a second press by keys", () => {
  for (const name of ["Enter", " "]) {
    const says = name === " " ? "Space" : name;
    test(`${says} twice on what opens a dialog presses nothing in it, and ${says} after Tab does`, () => {
      const p = page();
      p.now.focus = new Box(p.body, "button");
      assert.equal(p.key(1000, name), true);
      p.now.focus = new Box(new Box(p.body, "dialog"), "button");
      assert.equal(p.key(1200, name), false);
      p.key(1300, "Tab");
      assert.equal(p.key(1350, name), true);
    });
  }

  test("counts half a second later, and in the same place at once", () => {
    const p = page();
    p.now.focus = new Box(p.body, "button");
    assert.equal(p.key(1000, "Enter"), true);
    assert.equal(p.key(1100, "Enter"), true);
    p.now.focus = new Box(new Box(p.body, "dialog"), "button");
    assert.equal(p.key(1130 + PRESS_AGAIN_MS, "Enter"), true);
  });

  test("right after a tap that opened a dialog presses nothing in it", () => {
    const p = page();
    p.now.under = new Box(p.body, "button");
    assert.equal(p.tap(1000), true);
    p.now.focus = new Box(new Box(p.body, "dialog"), "button");
    assert.equal(p.key(1200, " "), false);
  });

  test("a key for the page counts right after a tap on the map: Enter ends a shape", () => {
    const p = page();
    p.now.under = new Box(p.body, "[data-press-ground]");
    assert.equal(p.tap(1000), true);
    p.now.focus = new Box(p.body, "button");
    assert.equal(p.key(1200, "Enter"), true);
    p.now.focus = p.body;
    assert.equal(p.key(1250, " "), true);
  });

  test("a space typed in the field a dialog opens at is typed", () => {
    const p = page();
    p.now.focus = new Box(p.body, "button");
    assert.equal(p.key(1000, "Enter"), true);
    p.now.focus = new Box(new Box(p.body, "dialog"), "input [contenteditable='true']");
    assert.equal(p.key(1200, " "), true);
  });
});
