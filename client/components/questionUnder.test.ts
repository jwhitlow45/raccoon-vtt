import "./testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";

const { overSpot, showQuestion } = await import("./questionUnder.ts");

const CLEAR = 8;
const box = (left: number, top: number, width: number, height = 44) => ({ left, top, right: left + width, bottom: top + height });

describe("how far a red button must go up from the place that was pressed", () => {
  const pressed = box(180, 500, 120);

  test("nowhere where it stands under or over that place, or beside it", () => {
    assert.equal(overSpot(pressed, box(190, 620, 110)), 0);
    assert.equal(overSpot(pressed, box(190, 440, 110)), 0);
    assert.equal(overSpot(pressed, box(20, 500, 110)), 0);
  });

  test("far enough to stand clear over it where the two meet", () => {
    for (const top of [460, 480, 500, 520, 545]) {
      const red = box(190, top, 110);
      const up = overSpot(pressed, red);
      assert.ok(up > 0, `${top} px down it meets the place pressed`);
      assert.ok(red.bottom - up + CLEAR <= pressed.top, `${up} px leave it on the finger`);
    }
  });
});

/**
 * A page `view` px high on the screen at `zoom`, that ends with a button and,
 * under it, the question it asks: words over a row of buttons whose last is
 * the red one. Places on the screen follow the page's scrollTop, as a
 * browser's would.
 */
function page(o: { view: number; question: number; zoom: number; scrolled: number }) {
  const TOP = 100;
  const OPENER = 1000;
  const ROW = 44;
  const GAP = 16;
  const own = OPENER + ROW + GAP;
  const question = {
    style: { paddingBottom: "" },
    parentElement: null as unknown,
    currentCSSZoom: o.zoom,
    offsetWidth: 200,
    getBoundingClientRect: () => at(own, o.question + padding()),
    querySelectorAll: () => [{ getBoundingClientRect: () => at(own + o.question - ROW, ROW) }, red],
  };
  const red = { getBoundingClientRect: () => at(own + o.question - ROW, ROW) };
  const padding = () => parseFloat(question.style.paddingBottom) || 0;
  let scrollTop = o.scrolled;
  const pane = {
    parentElement: null,
    currentCSSZoom: o.zoom,
    offsetWidth: 220,
    clientHeight: o.view / o.zoom,
    get scrollHeight() {
      return own + o.question + padding() + GAP;
    },
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(to: number) {
      scrollTop = Math.max(0, Math.min(to, pane.scrollHeight - pane.clientHeight));
    },
    getBoundingClientRect: () => ({ ...box(0, TOP, 220 * o.zoom, o.view), width: 220 * o.zoom }),
  };
  question.parentElement = pane;
  const at = (top: number, height: number) => ({ ...box(0, TOP + (top - scrollTop) * o.zoom, 200 * o.zoom, height * o.zoom), width: 200 * o.zoom });
  mock.method(globalThis as { getComputedStyle: unknown }, "getComputedStyle", ((el: unknown) => ({ overflowY: el === pane ? "auto" : "visible", scrollPaddingTop: "auto", scrollPaddingBottom: "auto" })) as never);
  return { question: question as never, pressed: at(OPENER, ROW), opener: () => at(OPENER, ROW), box: () => question.getBoundingClientRect(), red: () => red.getBoundingClientRect(), view: box(0, TOP, 0, o.view), pad: padding };
}

describe("a question that opens at the end of its page", () => {
  (globalThis as { getComputedStyle?: unknown }).getComputedStyle ??= () => ({});
  afterEach(() => mock.restoreAll());

  test("where the page shows it whole already, nothing scrolls and it takes no room", () => {
    const p = page({ view: 500, question: 150, zoom: 1, scrolled: 1000 });
    showQuestion(p.question, p.pressed);
    assert.deepEqual(p.opener(), p.pressed);
    assert.equal(p.pad(), 0);
  });

  test("the page scrolls to show it, and its red button stands clear over the finger, at every interface size", () => {
    for (const zoom of [1, 1.3, 2]) {
      const p = page({ view: 500 * zoom, question: 150, zoom, scrolled: 1044 - 500 });
      showQuestion(p.question, p.pressed);
      assert.equal(overSpot(p.pressed, p.red()), 0, `at ${zoom} the red button lies where the finger is`);
      assert.ok(p.box().top >= p.view.top, `at ${zoom} the question starts out of view`);
      assert.ok(p.red().bottom <= p.view.bottom, `at ${zoom} the red button is out of view`);
    }
  });

  test("a page too short for the question and the room under it shows the question from its first line", () => {
    // The second holds not even the question itself.
    for (const view of [261, 180]) {
      const p = page({ view, question: 158, zoom: 1.3, scrolled: 1044 + 16 - view / 1.3 });
      showQuestion(p.question, p.pressed);
      assert.ok(Math.abs(p.box().top - p.view.top) < 0.01, `in ${view} px the question starts ${p.box().top - p.view.top} px from the top of what shows`);
      assert.ok(p.red().top < p.view.bottom, `in ${view} px none of the red button is in view`);
    }
  });

  test("a press by keys leaves nothing to stay clear of", () => {
    const p = page({ view: 500, question: 150, zoom: 1, scrolled: 1044 - 500 });
    showQuestion(p.question, null);
    assert.equal(p.pad(), 0);
    assert.equal(p.box().bottom, p.view.bottom);
  });
});
