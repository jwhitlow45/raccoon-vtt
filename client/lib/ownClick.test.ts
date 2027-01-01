import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { ownClick } from "./ownClick.ts";

/** A row's button at `left`, 60 px wide, that counts its clicks. */
class Button {
  clicks: number[] = [];
  isConnected = true;
  focused = false;
  left: number;
  readonly ownerDocument: { activeElement: Button | null };
  constructor(doc: { activeElement: Button | null }, left: number) {
    this.ownerDocument = doc;
    this.left = left;
  }
  closest(of: string): Button | null {
    return of === "[popover]" ? null : this;
  }
  getBoundingClientRect() {
    return { left: this.left, right: this.left + 60, top: 0, bottom: 44 };
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  dispatchEvent(e: { detail: number }) {
    this.clicks.push(e.detail);
  }
}

const GAP = { closest: () => null };

describe("a click counts for the control its press began on", () => {
  const real = globalThis.MouseEvent;
  beforeEach(() => {
    globalThis.MouseEvent = class {
      detail: number;
      constructor(_type: string, init: { detail: number }) {
        this.detail = init.detail;
      }
    } as never;
  });
  afterEach(() => void (globalThis.MouseEvent = real));

  function row() {
    const doc: { activeElement: Button | null } = { activeElement: null };
    const [place, cancel] = [new Button(doc, 0), new Button(doc, 68)];
    const own = ownClick();
    const controls: Button[] = [place, cancel];
    const down = (target: unknown, over: { isPrimary?: boolean; button?: number } = {}) => own.down({ target, isPrimary: true, button: 0, ...over } as never, { querySelectorAll: () => controls } as never);
    /** Whether the click went on to what it landed on. */
    const click = (target: unknown, x: number, detail = 1) => {
      let stopped = 0;
      own.click({ nativeEvent: { target, clientX: x, clientY: 20, detail } as never, preventDefault: () => void stopped++, stopPropagation: () => void stopped++ });
      assert.ok(stopped === 0 || stopped === 2);
      return stopped === 0;
    };
    return { doc, place, cancel, controls, down, click, canceled: own.cancel };
  }

  test("one that lands on its own control goes on, and so does a key's or a screen reader's", () => {
    const { place, cancel, down, click } = row();
    down(place);
    assert.equal(click(place, 30), true);
    assert.equal(click(cancel, 98, 0), true, "a key's");
    assert.equal(click(cancel, 98), true, "a screen reader's, which tells of no press, after a tap that clicked");
    down(place);
    assert.equal(click(cancel, 98, 0), true, "a key's, after a press that made no click");
    assert.deepEqual([place.clicks, cancel.clicks], [[], []], "none is made anew");
  });

  test("one that lands on a control that slid there goes back to its own, with the focus", () => {
    const { doc, place, cancel, down, click } = row();
    down(place);
    [place.left, cancel.left] = [-60, 8];
    cancel.focus();
    assert.equal(click(cancel, 30), false);
    assert.deepEqual([place.clicks, cancel.clicks], [[1], []]);
    assert.equal(doc.activeElement === place, true);
    down(place);
    assert.equal(click(GAP, -30), false, "on the room its own left");
    assert.deepEqual(place.clicks, [1, 1]);
  });

  test("one whose own control is gone counts for nothing", () => {
    const { place, cancel, down, click } = row();
    down(place);
    place.isConnected = false;
    assert.equal(click(cancel, 30), false);
    assert.deepEqual([place.clicks, cancel.clicks], [[], []]);
  });

  test("one that began beside every control goes to the one it lands on where that stood there already, in the row or its popover, and to none that came or moved", () => {
    const { doc, place, cancel, controls, down, click } = row();
    const beside = { closest: (of: string) => (of === "[popover]" ? { querySelectorAll: () => [inPopover] } : null) };
    const inPopover = new Button(doc, 300);
    down(GAP);
    assert.equal(click(cancel, 68), true);
    down(beside);
    assert.equal(click(inPopover, 300), true);
    down(GAP);
    cancel.left = 60;
    assert.equal(click(cancel, 64), false, "it slid there");
    down(GAP);
    controls.push(new Button(doc, 136));
    assert.equal(click(controls[2], 136), false, "it came");
    down(GAP);
    assert.equal(click(GAP, 64), true, "beside them all");
    assert.deepEqual([place.clicks, cancel.clicks], [[], []]);
  });

  test("a press that became a scroll is forgotten, so a later click with no press of its own counts", () => {
    const { place, cancel, down, click, canceled } = row();
    down(place);
    canceled({ isPrimary: true });
    assert.equal(click(cancel, 98), true);
  });

  test("a second finger's cancel leaves the first one's press, whose click still goes to its own control", () => {
    const { place, cancel, down, click, canceled } = row();
    down(place);
    canceled({ isPrimary: false });
    [place.left, cancel.left] = [-60, 8];
    assert.equal(click(cancel, 30), false);
    assert.deepEqual([place.clicks, cancel.clicks], [[1], []]);
  });

  test("a checkbox and its own label are one control", () => {
    const { doc, down, click } = row();
    const box = new Button(doc, 0);
    const label = Object.assign(new Button(doc, 0), { control: box });
    down(box);
    assert.equal(click(label, 30), true);
    down(label);
    assert.equal(click(box, 30), true);
    assert.deepEqual([box.clicks, label.clicks], [[], []]);
  });

  test("a mouse that slid off its control on purpose clicks nothing, and a second finger or button changes nothing", () => {
    const { place, cancel, down, click } = row();
    down(place);
    assert.equal(click(GAP, 65), false);
    down(place);
    down(cancel, { isPrimary: false });
    down(cancel, { button: 2 });
    assert.equal(click(place, 30), true);
    assert.deepEqual([place.clicks, cancel.clicks], [[], []]);
  });

  /** A row on a page that hears every click, the row only those inside it. */
  function onPage() {
    const page = new EventTarget();
    const doc: { activeElement: Button | null } = { activeElement: null };
    const place = new Button(doc, 0);
    const own = ownClick();
    const rowEl = { ownerDocument: { defaultView: page }, contains: (at: unknown) => at === place, querySelectorAll: () => [place] };
    const press = (type: string) => page.dispatchEvent(Object.assign(new Event(type), { isPrimary: true }));
    const down = (target: unknown = place) => {
      press("pointerdown");
      own.down({ target, isPrimary: true, button: 0 } as never, rowEl as never);
    };
    /** Whether a click beside the row went on to what it landed on. */
    const beside = (x: number, detail = 1, target: unknown = { beside: true }) => {
      const e = Object.assign(new Event("click", { cancelable: true }), { clientX: x, clientY: 20, detail });
      Object.defineProperty(e, "target", { value: target });
      page.dispatchEvent(e);
      return !e.defaultPrevented;
    };
    return { place, down, beside, press, cancel: own.cancel };
  }

  test("one that lands beside a row grown shorter goes back to its own control too, and to nothing else", () => {
    const { place, down, beside } = onPage();
    down();
    assert.equal(beside(55), false, "what lies there, such as the map, gets none");
    assert.deepEqual(place.clicks, [1]);
    assert.equal(beside(55), true, "the next click there has no press of the row's");
    down();
    assert.equal(beside(65), true, "a press that slid off on purpose is the page's");
  });

  test("one whose own control is gone is for nothing that lies there now, and one that slid off it is the page's still", () => {
    const { place, down, beside } = onPage();
    down();
    place.isConnected = false;
    assert.equal(beside(30), false);
    assert.equal(beside(30), true, "the next click there has no press of the row's");
    place.isConnected = true;
    down();
    place.isConnected = false;
    assert.equal(beside(65), true);
    assert.deepEqual(place.clicks, []);
  });

  test("a press that made no click is over with the next press anywhere, and with a cancel", () => {
    const { place, down, beside, press, cancel } = onPage();
    down();
    press("pointerdown");
    assert.equal(beside(30), true);
    down();
    cancel({ isPrimary: true });
    assert.equal(beside(30), true);
    down();
    assert.equal(beside(30, 0), true, "a key's");
    assert.equal(beside(30, 1, place), true, "one inside the row is the row's to hear");
    assert.deepEqual(place.clicks, []);
  });

  test("a click given back to a select opens it, since none that a script makes does", () => {
    for (const shows of ["opens", "refuses", "cannot"] as const) {
      const { place, cancel, down, click, doc } = row();
      const opened: string[] = [];
      Object.assign(place, { nodeName: "SELECT", disabled: false, ...(shows === "cannot" ? {} : { showPicker: () => (opened.push("open"), shows === "refuses" && assert.fail("no press of the person's")) }) });
      down(place);
      assert.equal(click(cancel, 30), false);
      assert.deepEqual([opened.length, doc.activeElement === (place as Button)], [shows === "cannot" ? 0 : 1, true], shows);
      assert.deepEqual(cancel.clicks, []);
    }
  });
});
