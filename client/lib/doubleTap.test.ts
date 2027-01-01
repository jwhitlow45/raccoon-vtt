import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { asOwnPress, byOwnPress, isEcho, quietPlace, refuseDoubleTaps, type PressEl } from "./doubleTap.ts";
import { PRESS_AGAIN_MS, UNSEEN_MS } from "./pressAgain.ts";

/** Where every first tap lands. */
const SPOT = { x: 100, y: 200 };

/** An element as the page nests it, with no browser to ask. It knows the few selectors the guard uses by the marks it carries. */
class Box implements PressEl {
  readonly parent: Box | null;
  readonly children: Box[] = [];
  readonly marks: Set<string>;
  shows: string | null;
  gone = false;
  /** Still where it stood, but clear and no longer pressed, as something that fades out. */
  faded = false;
  /** How far right and down of the spot it stands: 40 px square, and over the spot unless a test moves it. */
  at = { x: 0, y: 0 };
  width = 40;
  constructor(parent: Box | null, marks: string, shows: string | null = null) {
    this.parent = parent;
    this.marks = new Set(marks.split(" "));
    this.shows = shows;
    parent?.children.push(this);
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
  /** This and all in it, those on top last. */
  drawn(): Box[] {
    return this.gone || this.faded ? [] : [this, ...this.children.flatMap((c) => c.drawn())];
  }
  getBoundingClientRect() {
    for (let box: Box | null = this; box; box = box.parent) if (box.gone) return { left: 0, top: 0, right: 0, bottom: 0 };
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
  /** What stands over a point besides the buttons. */
  const solid = new Set<Box>();
  /** At the spot itself, what the test says stands there. Round it, the button drawn last over a point. */
  const elementAt = (x: number, y: number) =>
    x === SPOT.x && y === SPOT.y
      ? now.under
      : (body
          .drawn()
          .filter((b) => b.marks.has("button") || solid.has(b))
          .findLast((b) => {
            const box = b.getBoundingClientRect();
            return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
          }) ?? body);
  refuseDoubleTaps(host, elementAt);
  let echo = false;
  let keepsFocus = false;
  /** Whether anything after the window hears the event. */
  const send = (type: string, at: number, target: Box, more: object): boolean => {
    const e = new Event(type, { cancelable: true, bubbles: true });
    let heard = true;
    Object.defineProperties(e, { target: { value: target }, timeStamp: { value: at } });
    Object.assign(e, { isPrimary: true, button: 0, clientX: SPOT.x, clientY: SPOT.y, detail: 1, stopImmediatePropagation: () => (heard = false) }, more);
    host.dispatchEvent(e);
    if (type === "pointerdown") echo = isEcho(e);
    if (type === "mousedown") keepsFocus = e.defaultPrevented;
    return heard;
  };
  /** A tap, 40 ms long unless `held` longer, with what the page did `meanwhile`. Whether it pressed: every event of it was heard, or none. */
  const tap = (at: number, off: { x?: number; y?: number } = {}, target = now.under, pointerType = "touch", held = 40, meanwhile = () => {}): boolean => {
    const more = { clientX: SPOT.x + (off.x ?? 0), clientY: SPOT.y + (off.y ?? 0), pointerType };
    const began = [send("pointerdown", at, target, more), send("touchstart", at, target, more)];
    meanwhile();
    const heard = [
      ...began,
      send("pointerup", at + held, target, more),
      send("touchend", at + held, target, more),
      send("mousedown", at + held + 1, target, more),
      send("mouseup", at + held + 1, target, more),
      send("click", at + held + 1, target, more),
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
  return { body, now, send, tap, key, solid: (box: Box) => void solid.add(box), /** Whether the last press was one whose tap the map does nothing with. */ echoed: () => echo, /** Whether the last press left the focus where it was. */ keptFocus: () => keepsFocus };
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

  test("presses nothing on the sheet behind a dialog that closed", () => {
    const p = page();
    const behind = new Box(p.body, "button");
    p.now.under = new Box(new Box(p.body, "dialog", "Monster filters"), "button");
    assert.equal(p.tap(1000), true);
    p.now.under = behind;
    assert.equal(p.tap(1250), false);
  });

  test("on the map behind a dialog that closed is heard, as a drag or a pinch may start with it, and its tap means nothing", () => {
    const p = page();
    const map = new Box(p.body, "[data-press-ground]");
    p.now.under = new Box(new Box(p.body, "dialog", "Dice"), "button");
    assert.equal(p.tap(1000), true);
    assert.equal(p.echoed(), false);
    p.now.under = map;
    assert.equal(p.tap(1250), true);
    assert.equal(p.echoed(), true);
    assert.equal(p.keptFocus(), true, "the field that the first tap opened keeps the focus (LP3-E3)");
    assert.equal(p.tap(1400), true);
    assert.equal(p.echoed(), true, "nor does a third");
    assert.equal(p.tap(1041 + PRESS_AGAIN_MS), true);
    assert.equal(p.echoed(), false, "half a second after the first it is a tap of its own");
    assert.equal(p.keptFocus(), false, "and takes the focus, as ever");
    assert.equal(p.tap(1041 + PRESS_AGAIN_MS + 200), true);
    assert.equal(p.echoed(), false, "and so is one on the map after one on the map");
  });

  test("presses nothing on the map's own bar of buttons either, where a wider one took the place of the one that went", () => {
    const p = page();
    const map = new Box(p.body, "[data-press-ground]");
    const use = new Box(map, "button");
    p.now.under = use;
    assert.equal(p.tap(1000), true);
    use.gone = true;
    p.now.under = new Box(map, "button");
    assert.equal(p.tap(1200), false);
  });

  test("after the map was dragged with it, a tap there is a tap of its own", () => {
    const p = page();
    const map = new Box(p.body, "[data-press-ground]");
    p.now.under = new Box(new Box(p.body, "dialog", "Dice"), "button");
    p.tap(1000);
    p.now.under = map;
    assert.equal(p.send("pointerdown", 1150, map, {}), true);
    assert.equal(p.send("pointerup", 1300, map, { clientY: 400 }), true);
    p.tap(1450);
    assert.equal(p.echoed(), false);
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

  test("counts on the same control, and on one beside it that held still", () => {
    const p = page();
    const [one, two] = [new Box(p.body, "button"), new Box(p.body, "button")];
    two.at.x = 44;
    p.now.under = one;
    assert.equal(p.tap(1000), true);
    assert.equal(p.tap(1200), true, "a stepper");
    assert.equal(p.tap(1400, { x: 40 }, two), true, "the next die");
    p.now.under = one;
    assert.equal(p.tap(2000), true);
    assert.equal(p.tap(2200, { x: 25 }, two), true, "at its very edge");
  });

  test("beside the first presses nothing that has only just opened there, though the opener still stands under the first", () => {
    const p = page();
    const opener = new Box(p.body, "button");
    const beside = new Box(p.body, "button");
    beside.at.x = 44;
    p.now.under = opener;
    assert.equal(p.tap(1000), true);
    const item = new Box(new Box(p.body, "[popover]"), "button");
    item.at.y = 44;
    assert.equal(p.tap(1200, { y: 40 }, item), false);
    assert.equal(p.tap(1250, { x: 40 }, beside), true, "one that stood there all along counts");
  });

  test("counts on a control that stood beside the first all along, though a sheet came up under the first", () => {
    const p = page();
    const [opener, beside] = [new Box(p.body, "button"), new Box(p.body, "button")];
    beside.at.x = 44;
    p.now.under = opener;
    assert.equal(p.tap(1000), true);
    p.now.under = new Box(p.body, "dialog", "Dice");
    assert.equal(p.tap(1200, { x: 40 }, beside), true);
  });

  test("beside the first presses nothing whose sheet turned its page or asked something since", () => {
    for (const change of ["page", "question"]) {
      const p = page();
      const sheet = new Box(p.body, "dialog", "Edit");
      const beside = new Box(sheet, "button");
      beside.at.x = 44;
      p.now.under = new Box(sheet, "button");
      assert.equal(p.tap(1000), true);
      if (change === "page") sheet.shows = "Edit\nMore";
      else new Box(sheet, "[data-asks]");
      assert.equal(p.tap(1200, { x: 40 }, beside), false, change);
    }
  });

  test("on open ground beside the first counts, and not where a card came up under the first or there", () => {
    for (const card of ["none", "under the first", "there"]) {
      const p = page();
      const opener = new Box(p.body, "button");
      p.now.under = opener;
      assert.equal(p.tap(1000), true);
      const popover = card === "none" ? null : new Box(p.body, "[popover]");
      if (card === "under the first") p.now.under = popover!;
      assert.equal(p.tap(1200, { x: 40 }, card === "there" ? popover! : p.body), card === "none", card);
    }
  });

  test("on the map beside a button that went counts where the map was in sight, a little aside of the first tap", () => {
    // How far aside, what lay over the map from 24 px on, or came up there only now, and whether the tap means something.
    for (const [x, over, counts] of [[30, null, true], [23, null, true], [21, null, false], [12, null, false], [23, "div", true], [25, "div", false], [30, "div", false], [30, "fading", false], [30, "button", false], [30, "new", false]] as const) {
      const p = page();
      const map = new Box(p.body, "[data-press-ground]");
      p.solid(map);
      map.width = 200;
      map.at.x = -80;
      const caster = new Box(map, "button");
      const cover = over && new Box(map, over);
      if (cover) {
        p.solid(cover);
        cover.at.x = 44;
        cover.gone = over === "new";
      }
      p.now.under = caster;
      assert.equal(p.tap(1000), true);
      caster.gone = true;
      if (cover) cover[over === "fading" ? "faded" : "gone"] = over !== "new";
      p.now.under = map;
      p.tap(1250, { x }, over === "new" ? cover! : map);
      assert.equal(p.echoed(), !counts, `${x} px aside of it, with ${over ?? "nothing"} over the map`);
    }
  });

  test("presses nothing beside the first that was out of sight, though it stood there", () => {
    const p = page();
    const hidden = new Box(p.body, "button");
    hidden.at.x = 30;
    const cover = new Box(p.body, "button");
    cover.at.x = 30;
    p.now.under = new Box(p.body, "button");
    assert.equal(p.tap(1000), true);
    cover.gone = true;
    assert.equal(p.tap(1200, { x: 40 }, hidden), false);
  });

  test("presses nothing on a row that a card over it covered, though the card is still fading there", () => {
    const p = page();
    const row = new Box(p.body, "button");
    row.width = 100;
    const [close, card] = [new Box(p.body, "button"), new Box(p.body, "button")];
    card.width = 50;
    p.now.under = close;
    assert.equal(p.tap(1000), true);
    close.gone = true;
    card.faded = true;
    p.now.under = row;
    assert.equal(p.tap(1200, { x: 23 }, row), false);
  });

  test("presses nothing within the very edge of what fades out and takes no press any more, the first button or a card, and counts just past it", () => {
    for (const what of ["first", "card"]) {
      const right = what === "first" ? 20 : 32;
      for (const [x, counts] of [[right - 1, false], [right + 1, true]] as const) {
        const p = page();
        const row = new Box(p.body, "button");
        row.at.x = 10;
        row.width = 100;
        const [card, first] = [new Box(p.body, "button"), new Box(p.body, "button")];
        card.width = 52;
        if (what === "first") card.gone = true;
        p.now.under = first;
        assert.equal(p.tap(1000), true);
        first.faded = true;
        card.faded = true;
        p.now.under = row;
        assert.equal(p.tap(1200, { x }, row), counts, `the ${what}, ${x} px along`);
      }
    }
  });

  test("presses nothing on the half of a row that a card covered, and counts on the half that was in sight", () => {
    for (const [x, counts] of [[18, false], [24, false], [29, false], [31, true], [38, true], [43, true]] as const) {
      const p = page();
      const row = new Box(p.body, "button");
      row.width = 100;
      row.at.y = 24;
      const close = new Box(p.body, "button");
      // Over the row's left half.
      const card = new Box(p.body, "button");
      card.at.y = 24;
      card.width = 50;
      p.now.under = close;
      assert.equal(p.tap(1000), true);
      close.gone = true;
      card.gone = true;
      p.now.under = p.body;
      assert.equal(p.tap(1200, { x, y: 24 }, row), counts, `${x} px along`);
    }
  });

  test("beside the first counts where what moved lay behind it, or what lies over its edge still stands", () => {
    for (const moved of ["behind", "nothing"]) {
      const p = page();
      const [rowBehind, first] = [new Box(p.body, "button"), new Box(p.body, "button")];
      const next = new Box(p.body, "button");
      next.at.x = 44;
      // As a row that a list cuts off at its foot: its box goes on under the next control, by less than the spots looked at tell.
      rowBehind.width = moved === "behind" ? 200 : 50;
      rowBehind.at.x = moved === "behind" ? -80 : 0;
      p.now.under = first;
      assert.equal(p.tap(1000), true);
      if (moved === "behind") rowBehind.at.y = -30;
      assert.equal(p.tap(1200, { x: 26 }, next), true, moved);
    }
  });

  test("on a row and then on the button in it counts, and on a row that the button in it left presses nothing", () => {
    const p = page();
    const row = new Box(p.body, "button");
    const inner = new Box(row, "button");
    row.width = 200;
    inner.at.x = 30;
    p.now.under = row;
    assert.equal(p.tap(1000), true);
    assert.equal(p.tap(1200, { x: 35 }, inner), true);
    const q = page();
    const [outer, left] = [new Box(q.body, "button"), new Box(q.body, "button")];
    outer.width = 200;
    q.now.under = left;
    assert.equal(q.tap(1000), true);
    left.gone = true;
    assert.equal(q.tap(1200, { x: 12 }, outer), false);
    assert.equal(q.tap(1300, { x: 19 }, outer), false, "at its very edge");
  });

  test("counts on a field after its label, which are one control", () => {
    const p = page();
    const label = new Box(p.body, "label");
    const field = new Box(label, "input input, select, textarea");
    p.now.under = label;
    assert.equal(p.tap(1000), true);
    assert.equal(p.tap(1200, { x: 15 }, field), true);
  });

  test("on the control it pressed counts where a question only went away, as Throw away your changes? does at the next edit", () => {
    const p = page();
    const dialog = new Box(p.body, "dialog", "Edit");
    const [plus, cancel] = [new Box(dialog, "button"), new Box(dialog, "button")];
    cancel.at.x = 44;
    const question = new Box(dialog, "[data-asks]");
    p.now.under = plus;
    assert.equal(p.tap(1000), true);
    question.gone = true;
    assert.equal(p.tap(1150), true, "plus once more");
    question.gone = false;
    assert.equal(p.tap(1300), false, "and not where the question came up");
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
    // In its middle, and near its edge, where the band beside it is nearer than its own middle.
    for (const x of [0, 18]) {
      const p = page();
      const band = new Box(p.body, "button");
      band.at.x = -40;
      band.width = 120;
      const end = new Box(p.body, "button");
      p.now.under = end;
      assert.equal(p.tap(1000), true);
      end.gone = true;
      p.now.under = band;
      assert.equal(p.tap(1250, { x }, band), false, `${x} px along`);
    }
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
      two.at.x = 60;
      p.now.under = one;
      assert.equal(p.tap(1000), true);
      one.gone = true;
      two.at.x = 44;
      p.now.under = p.body;
      assert.equal(p.tap(1250, { x: lands === "moved" ? 30 : 10 }, lands === "moved" ? two : p.body), false, lands);
    }
  });

  test("presses nothing on what a control beside it grew by: a toast's words over the Close that shrank it", () => {
    for (const [off, counts] of [[0, false], [-30, false], [-42, true]] as const) {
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

  test("beside the first presses nothing that came up with it for as long as nobody has seen that, and then only so close that it is no pick", () => {
    // The first is let go at 1040.
    for (const [after, off, counts] of [[UNSEEN_MS - 1, 44, false], [UNSEEN_MS - 1, 45, true], [UNSEEN_MS, 28, false], [UNSEEN_MS, 29, true], [PRESS_AGAIN_MS - 1, 28, false], [PRESS_AGAIN_MS, 0, true]] as const) {
      const p = page();
      p.now.under = new Box(p.body, "button");
      assert.equal(p.tap(1000), true);
      const option = new Box(new Box(p.body, "[popover]"), "button");
      option.at.y = -44;
      assert.equal(p.tap(1040 + after, { y: -off }, option), counts, `${off} px above it, ${after} ms later`);
    }
  });

  test("on ground that has just come free a button's height off means nothing for the whole half second", () => {
    for (const [after, off, counts] of [[300, 32, false], [PRESS_AGAIN_MS - 1, 44, false], [300, 45, true], [PRESS_AGAIN_MS, 32, true]] as const) {
      const p = page();
      const map = new Box(p.body, "[data-press-ground]");
      p.now.under = new Box(new Box(p.body, "dialog"), "button");
      assert.equal(p.tap(1000), true);
      p.now.under = map;
      p.tap(1040 + after, { y: -off }, map);
      assert.equal(p.echoed(), !counts, `${off} px above it, ${after} ms later`);
    }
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

describe("one tap on the map", () => {
  /** A tap whose finger comes down on `from` and lifts with the page having changed `meanwhile`. The mouse's events and the click go to `to`, as a browser sends them. What of those was heard. */
  const tapThrough = (p: ReturnType<typeof page>, at: number, from: Box, to: Box, { pointerType = "touch", held = 40, meanwhile = () => {} } = {}) => {
    const more = { pointerType };
    assert.deepEqual([p.send("pointerdown", at, from, more), p.send("pointerup", at + held, from, more)], [true, true], "the map hears the finger come down and lift");
    meanwhile();
    return [p.send("mousedown", at + held + 1, to, more), p.send("mouseup", at + held + 1, to, more), p.send("click", at + held + 1, to, more)];
  };
  /** The map with a card that a tap has yet to open: `button` under the finger, and `far` 60 px to its right. */
  const mapAndCard = () => {
    const p = page();
    const map = new Box(p.body, "[data-press-ground]");
    const card = new Box(p.body, "div");
    const button = new Box(card, "button");
    const far = new Box(card, "button");
    far.at = { x: 60, y: 0 };
    card.gone = true;
    p.now.under = map;
    const opens = (under: Box = button) => () => {
      card.gone = false;
      p.now.under = under;
    };
    return { p, map, card, button, far, opens };
  };
  const [HEARD, REFUSED] = [[true, true, true], [false, false, false]];

  for (const pointerType of ["touch", "pen"]) {
    test(`by ${pointerType} presses nothing of what it opened under itself, a button or plain words, however long it was held`, () => {
      for (const held of [40, 140, PRESS_AGAIN_MS + 200]) {
        const { p, map, card, button, opens } = mapAndCard();
        assert.deepEqual(tapThrough(p, 1000, map, button, { pointerType, held, meanwhile: opens() }), REFUSED);
        assert.deepEqual(tapThrough(p, 5000, map, card, { pointerType, held }), REFUSED, "a dialog's own backdrop would close it");
      }
    });
  }

  test("clicks the map where nothing came up, and once it has, the next on the map too", () => {
    const { p, map, button, opens } = mapAndCard();
    assert.deepEqual(tapThrough(p, 1000, map, map), HEARD);
    assert.deepEqual(tapThrough(p, 3000, map, button, { meanwhile: opens() }), REFUSED);
    p.now.under = map;
    assert.deepEqual(tapThrough(p, 5000, map, map), HEARD);
  });

  test("leaves the next press on what it opened alone: at once a button's height away, and in its own spot once a double tap is over", () => {
    const { p, map, button, far, opens } = mapAndCard();
    tapThrough(p, 1000, map, button, { meanwhile: opens() });
    p.now.under = far;
    assert.equal(p.tap(1300, { x: 60 }), true, "aimed at another button");
    p.now.under = button;
    assert.equal(p.tap(1400 + PRESS_AGAIN_MS), true);
    const again = mapAndCard();
    tapThrough(again.p, 1000, again.map, again.button, { meanwhile: again.opens() });
    assert.equal(again.p.tap(1300), false, "a double tap's second half");
    assert.equal(again.p.tap(1041 + PRESS_AGAIN_MS), true);
  });

  test("presses a button that stood beside it all along, which a phone hands a near miss to, and not one that moved there", () => {
    for (const [moves, heard] of [[false, HEARD], [true, REFUSED]] as const) {
      const { p, map } = mapAndCard();
      const beside = new Box(p.body, "button");
      beside.at = { x: 36, y: 0 };
      const meanwhile = () => void (moves && (beside.at = { x: 0, y: 0 }));
      assert.deepEqual(tapThrough(p, 1000, map, beside, { meanwhile }), heard);
    }
  });

  test("keeps nothing from a mouse, whose click goes to what holds both its ends, from keys, or from what always takes a press", () => {
    const { p, map, button, opens } = mapAndCard();
    assert.deepEqual(tapThrough(p, 1000, map, p.body, { pointerType: "mouse", meanwhile: opens() }), HEARD);
    const keys = mapAndCard();
    keys.p.send("pointerdown", 1000, keys.map, { pointerType: "touch" });
    keys.p.send("pointerup", 1040, keys.map, { pointerType: "touch" });
    keys.opens()();
    assert.equal(keys.p.send("click", 1041, keys.button, { detail: 0 }), true, "Enter, a screen reader or the page itself");
    assert.equal(keys.p.send("click", 1042, keys.button, {}), false, "the finger's own comes after it all the same");
    const { p: q, map: ground } = mapAndCard();
    const always = new Box(q.body, "button [data-press-always]");
    always.gone = true;
    assert.deepEqual(tapThrough(q, 1000, ground, always, { meanwhile: () => void (always.gone = false) }), HEARD);
  });

  test("is told by its first finger: a second one that comes down or lifts on the card changes nothing", () => {
    const { p, map, button, far, opens } = mapAndCard();
    const second = { pointerType: "touch", isPrimary: false };
    p.send("pointerdown", 1000, map, { pointerType: "touch" });
    p.send("pointerdown", 1010, far, second);
    p.send("pointerup", 1040, map, { pointerType: "touch" });
    opens()();
    p.send("pointerup", 1050, far, second);
    assert.equal(p.send("click", 1060, button, {}), false);
  });

  test("that the browser took to scroll sends no click, and the next is its own", () => {
    const { p, map, button } = mapAndCard();
    p.send("pointerdown", 1000, map, { pointerType: "touch" });
    p.send("pointercancel", 1040, map, { pointerType: "touch" });
    assert.equal(p.send("click", 1500, button, {}), true);
  });
});

describe("the press after one held", () => {
  for (const pointerType of ["touch", "mouse"]) {
    test(`half a second by ${pointerType} counts at once in what the hold opened, and after a shorter one it does not`, () => {
      for (const [held, counts] of [[700, true], [PRESS_AGAIN_MS, true], [PRESS_AGAIN_MS - 1, false]] as const) {
        const p = page();
        const roll = new Box(p.body, "button");
        const choice = new Box(new Box(p.body, "[popover]"), "button");
        choice.gone = true;
        p.now.under = roll;
        const opens = () => {
          choice.gone = false;
          p.now.under = choice;
        };
        assert.equal(p.tap(1000, {}, roll, pointerType, held, opens), true);
        assert.equal(p.tap(1000 + held + 100, {}, choice, pointerType), counts, `held ${held} ms`);
      }
    });

    test(`however long by ${pointerType} reaches nothing on the map behind the sheet that its release closed, for half a second from then`, () => {
      for (const held of [40, PRESS_AGAIN_MS, 600]) {
        const p = page();
        const map = new Box(p.body, "[data-press-ground]");
        const sheet = new Box(p.body, "dialog");
        const close = new Box(sheet, "button");
        p.now.under = close;
        assert.equal(p.tap(1000, {}, close, pointerType, held), true);
        sheet.gone = true;
        p.now.under = map;
        for (const [after, echo] of [[100, true], [PRESS_AGAIN_MS - 1, true], [PRESS_AGAIN_MS, false]] as const) {
          p.tap(1000 + held + after, {}, map, pointerType);
          assert.equal(p.echoed(), echo, `held ${held} ms, ${after} ms later`);
        }
      }
    });

    test(`however long by ${pointerType} presses nothing that its release opened, and counts again on its own control and one beside it`, () => {
      const p = page();
      const [plus, minus] = [new Box(p.body, "button"), new Box(p.body, "button")];
      minus.at.x = 42;
      const beside = pointerType === "mouse" ? 0 : 24;
      p.now.under = plus;
      assert.equal(p.tap(1000, {}, plus, pointerType, 600), true);
      assert.equal(p.tap(1700, {}, plus, pointerType, 600), true, "the same control");
      if (beside > 0) assert.equal(p.tap(2400, { x: beside }, minus, pointerType, 600), true, "the one beside it");
      p.now.under = new Box(new Box(p.body, "dialog"), "button");
      assert.equal(p.tap(beside > 0 ? 3100 : 2400, { x: beside }, p.now.under, pointerType), false, "a dialog");
    });
  }

  test("half a second by Enter, which acts on the way down, counts at once in what that opened, and after a shorter one it does not", () => {
    for (const [held, counts] of [[700, true], [300, false]] as const) {
      const p = page();
      p.now.focus = new Box(p.body, "button");
      p.send("keydown", 1000, p.now.focus, { key: "Enter", repeat: false, isComposing: false });
      p.now.focus = new Box(new Box(p.body, "dialog"), "button");
      p.send("keyup", 1000 + held, p.now.focus, { key: "Enter" });
      assert.equal(p.key(1000 + held + 100, "Enter"), counts, `held ${held} ms`);
    }
  });

  test("however long by Space, which acts on the way up, presses nothing in what that opened for half a second, and its own control again", () => {
    for (const held of [40, 700]) {
      for (const [after, opens, counts] of [[100, true, false], [PRESS_AGAIN_MS, true, true], [100, false, true]] as const) {
        const p = page();
        p.now.focus = new Box(p.body, "button");
        p.send("keydown", 1000, p.now.focus, { key: " ", repeat: false, isComposing: false });
        p.send("keyup", 1000 + held, p.now.focus, { key: " " });
        if (opens) p.now.focus = new Box(new Box(p.body, "dialog"), "button");
        assert.equal(p.key(1000 + held + after, " "), counts, `held ${held} ms, ${after} ms later, ${opens ? "opened" : "the same"}`);
      }
    }
  });

  test("a right click's release puts off nothing, so a pick from the menu it opened counts half a second after the last press", () => {
    // Held shortly after the last press, and longer than the wait.
    for (const released of [1400, 1700]) {
      const p = page();
      const token = new Box(p.body, "button");
      p.now.under = token;
      assert.equal(p.tap(1000, {}, token, "mouse"), true);
      const right = { pointerType: "mouse", button: 2 };
      p.send("pointerdown", 1300, token, right);
      p.send("pointerup", released, token, right);
      const pick = new Box(new Box(p.body, "[popover]"), "button");
      p.now.under = pick;
      assert.equal(p.tap(released + 200, {}, pick, "mouse"), true, `let go at ${released}`);
    }
  });

  test("a key let go where nothing on the page has the focus ends as any other", () => {
    const p = page();
    p.now.focus = new Box(p.body, "button");
    p.send("keydown", 1000, p.now.focus, { key: "Enter", repeat: false, isComposing: false });
    p.send("keyup", 1700, {} as Box, { key: "Enter" });
    assert.equal(p.key(1700 + PRESS_AGAIN_MS, "Enter"), true);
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

  test("Enter right after a click that opened a field counts once a digit is typed in it, and with only Shift between it does not", () => {
    for (const [between, counts] of [["7", true], ["Backspace", true], ["Tab", true], ["ArrowDown", true], ["Shift", false], [null, false]] as const) {
      const p = page();
      const card = new Box(p.body, "[data-shows]", "Goblin");
      p.now.under = new Box(card, "button");
      assert.equal(p.tap(1000, {}, p.now.under, "mouse"), true);
      card.shows = "Goblin\nHP";
      p.now.focus = new Box(card, "input");
      if (between !== null) p.key(1150, between);
      assert.equal(p.key(1290, "Enter"), counts, `with ${between ?? "nothing"} between`);
    }
  });

  test("a tap where a menu closed counts at once after Escape, and with nothing, only Shift or a held arrow between it does not", () => {
    for (const [between, counts] of [["Escape", true], ["Shift", false], ["ArrowLeft", false], [null, false]] as const) {
      const p = page();
      const item = new Box(new Box(p.body, "[popover]"), "button");
      p.now.under = item;
      assert.equal(p.tap(1000), true);
      if (between !== null) p.key(1100, between, { repeat: between === "ArrowLeft" });
      item.gone = true;
      p.now.under = new Box(p.body, "button");
      assert.equal(p.tap(1200), counts, `with ${between ?? "nothing"} between`);
    }
  });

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

  test("presses nothing on the page that the first one turned to", () => {
    const p = page();
    const sheet = new Box(p.body, "dialog", "Menu");
    p.now.focus = new Box(sheet, "button");
    assert.equal(p.key(1000, "Enter"), true);
    sheet.shows = "Menu\nThis device";
    p.now.focus = new Box(sheet, "button");
    assert.equal(p.key(1200, "Enter"), false);
  });

  test("on the same control counts where a question only went away, and on another it does not", () => {
    for (const same of [true, false]) {
      const p = page();
      const dialog = new Box(p.body, "dialog", "Edit");
      const [plus, cancel] = [new Box(dialog, "button"), new Box(dialog, "button")];
      const question = new Box(dialog, "[data-asks]");
      p.now.focus = plus;
      assert.equal(p.key(1000, "Enter"), true);
      question.gone = true;
      p.now.focus = same ? plus : cancel;
      assert.equal(p.key(1150, "Enter"), same);
    }
  });

  test("a space typed in the field a dialog opens at is typed", () => {
    const p = page();
    p.now.focus = new Box(p.body, "button");
    assert.equal(p.key(1000, "Enter"), true);
    p.now.focus = new Box(new Box(p.body, "dialog"), "input [contenteditable='true']");
    assert.equal(p.key(1200, " "), true);
  });
});

describe("a place that something left by itself", () => {
  /** Round the spot, 40 px each way. */
  const LEFT = { left: SPOT.x - 40, top: SPOT.y - 40, right: SPOT.x + 40, bottom: SPOT.y + 40 };
  const AFTER = 1000 + PRESS_AGAIN_MS;

  test("takes no press for half a second, on a control or on open ground, and all of it counts elsewhere", () => {
    for (const marks of ["button", "div"]) {
      const p = page();
      p.now.under = new Box(p.body, marks);
      quietPlace(LEFT, 1000, false);
      assert.equal(p.tap(1050, { x: 41 }), true, `${marks}: beside it`);
      assert.equal(p.tap(1050, { x: 39 }), false, `${marks}: in it`);
      assert.equal(p.tap(AFTER - 10), false, `${marks}: half a second is not over`);
      assert.equal(p.tap(AFTER), true, `${marks}: once it is`);
    }
  });

  test("a press made just before it left, which a busy page hears after, counts for nothing too", () => {
    const p = page();
    p.now.under = new Box(p.body, "button");
    quietPlace(LEFT, 1000, false);
    assert.equal(p.tap(990), false);
  });

  test("a press under way as it left presses nothing when it is let go, however long it was held, and one beside it counts", () => {
    for (const [x, counts] of [[0, false], [60, true]] as const) {
      const p = page();
      p.now.under = new Box(p.body, "button");
      const at = { clientX: SPOT.x + x, pointerType: "touch" };
      assert.equal(p.send("pointerdown", 900, p.now.under, at), true);
      quietPlace(LEFT, 1000, false);
      for (const type of ["pointerup", "touchend", "mousedown", "mouseup", "click"]) assert.equal(p.send(type, AFTER + 200, p.now.under, at), counts, `${type} ${x} px off`);
      assert.equal(p.tap(AFTER + 900), true, "the next one counts");
    }
  });

  test("on the map a press there may still drag it, and its tap means nothing", () => {
    const p = page();
    p.now.under = new Box(p.body, "[data-press-ground]");
    quietPlace(LEFT, 1000, false);
    assert.equal(p.tap(1100), true);
    assert.equal(p.echoed(), true);
    assert.equal(p.tap(1100, { x: 60 }), true);
    assert.equal(p.echoed(), false);
  });

  test("on the map where the last press before it was too is heard whole, down and up, and its tap means nothing", () => {
    for (const end of ["pointerup", "pointercancel"]) {
      const p = page();
      const question = new Box(p.body, "div");
      p.now.under = question;
      assert.equal(p.tap(1000), true, "a tap on the question's own words");
      question.gone = true;
      quietPlace(LEFT, 1100, false);
      p.now.under = new Box(p.body, "[data-press-ground]");
      /** The fingers the map believes in. */
      let fingers = 0;
      const at = { clientX: SPOT.x + 10, pointerType: "touch" };
      if (p.send("pointerdown", 1200, p.now.under, at)) fingers++;
      assert.equal(p.echoed(), true);
      assert.equal(fingers, 1);
      if (p.send(end, 1240, p.now.under, at)) fingers--;
      assert.equal(fingers, 0, `the map hears ${end}`);
    }
  });

  test("a press under way on the map as something over it left is let go there too", () => {
    const p = page();
    p.now.under = new Box(p.body, "[data-press-ground]");
    assert.equal(p.tap(900, {}, p.now.under, "touch", 200, () => quietPlace(LEFT, 1000, false)), true);
  });

  test("never keeps a press from what always takes one", () => {
    const p = page();
    p.now.under = new Box(p.body, "button [data-press-always]");
    p.now.focus = p.now.under;
    quietPlace(LEFT, 1000, true);
    assert.equal(p.tap(1100), true);
    assert.equal(p.key(1200, "Enter"), true);
    assert.equal(p.tap(1300, {}, p.now.under, "touch", 200, () => quietPlace(LEFT, 1400, false)), true, "nor from its end");
  });

  test("holds Enter and Space as long where it had the focus, until another key steers them, and a space typed in a field is typed", () => {
    for (const had of [true, false]) {
      const p = page();
      p.now.focus = new Box(p.body, "button");
      quietPlace(LEFT, 1000, had);
      assert.equal(p.key(1050, "Enter"), !had);
      assert.equal(p.key(1100, " "), !had);
      assert.equal(p.key(AFTER, "Enter"), true);
      quietPlace(LEFT, 3000, had);
      assert.equal(p.key(3050, "Tab"), true);
      assert.equal(p.key(3100, "Enter"), true);
      quietPlace(LEFT, 5000, had);
      p.now.focus = new Box(p.body, "input [contenteditable='true']");
      assert.equal(p.key(5050, " "), true);
    }
  });

  test("a person's own press is under way for its own task alone", async () => {
    const p = page();
    const over = () => new Promise((later) => setTimeout(later, 5));
    // Those of the tests before.
    await over();
    for (const type of ["pointerdown", "pointerup", "click", "keydown", "keyup", "input", "popstate", "cancel"]) {
      p.send(type, 1000, p.now.under, { key: "Tab" });
      assert.equal(byOwnPress(), true, type);
      await over();
      assert.equal(byOwnPress(), false, type);
    }
    // What a press began and a timer finishes, with what the page draws of it a microtask later.
    let drawn = false;
    asOwnPress(() => queueMicrotask(() => (drawn = byOwnPress())));
    await Promise.resolve();
    assert.equal(drawn, true);
    await over();
    assert.equal(byOwnPress(), false, "a timer's");
  });
});
