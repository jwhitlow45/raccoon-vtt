import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { nearInScrollBox, revealInScrollBox, scrollBox, startInScrollBox, visibleInScrollBox } from "./reveal.ts";

/**
 * A column 200 px tall that holds cards 100 px tall, 8 px apart, laid out
 * from an 8 px padding, with 8 px of scroll-padding at its head and 20 at
 * its foot, as the fight alerts column has. Screen positions follow the
 * column's scrollTop, as a browser's would.
 */
function column(cards: number) {
  const col = {
    parentElement: null,
    offsetParent: null,
    offsetTop: 60,
    offsetHeight: 200,
    offsetWidth: 300,
    scrollTop: 0,
    scrollHeight: 8 + cards * 108 + 20,
    clientHeight: 200,
    getBoundingClientRect: () => ({ top: 60, bottom: 260, left: 0, right: 300, width: 300 }),
  };
  const items = Array.from({ length: cards }, (_, i) => {
    const offsetTop = 8 + i * 108;
    return {
      parentElement: col,
      offsetParent: col,
      offsetTop,
      offsetHeight: 100,
      offsetWidth: 300,
      scrollTop: 0,
      scrollHeight: 100,
      clientHeight: 100,
      getBoundingClientRect: () => ({ top: 60 + offsetTop - col.scrollTop, bottom: 160 + offsetTop - col.scrollTop, left: 0, right: 300, width: 300 }),
    };
  });
  return { col, items };
}

const style = (el: unknown) =>
  el && (el as { clientHeight: number }).clientHeight === 200
    ? { overflowY: "auto", scrollPaddingTop: "8px", scrollPaddingBottom: "20px" }
    : { overflowY: "visible", scrollPaddingTop: "auto", scrollPaddingBottom: "auto" };

describe("bringing a card into view inside the column that scrolls it", () => {
  test("a card scrolled out above comes back to the head, clear of the scroll-padding", () => {
    const { col, items } = column(4);
    col.scrollTop = 300;
    assert.equal(visibleInScrollBox(items[0]!, style), false, "the first card is out of sight");
    revealInScrollBox(items[0]!, style);
    assert.equal(col.scrollTop, 0);
    assert.equal(visibleInScrollBox(items[0]!, style), true);
  });

  test("a card below comes up just far enough to clear the foot's scroll-padding", () => {
    const { col, items } = column(4);
    revealInScrollBox(items[2]!, style);
    // Its foot at 8 + 2 * 108 + 100 = 324, shown 20 px above the column's foot.
    assert.equal(col.scrollTop, 324 - 200 + 20);
    assert.equal(visibleInScrollBox(items[2]!, style), true);
  });

  test("a card already in view stays where it is", () => {
    const { col, items } = column(4);
    col.scrollTop = 100;
    revealInScrollBox(items[1]!, style);
    assert.equal(col.scrollTop, 100);
  });

  test("an element in no box that scrolls is shown as it is", () => {
    const { items } = column(1);
    assert.equal(scrollBox(items[0]!, style), null, "a column with room for all it holds does not scroll");
    assert.equal(visibleInScrollBox(items[0]!, style), true);
  });
});

describe("opening a panel on one of its sections (LP7-DICE-6)", () => {
  test("the section starts its margin below the box's head, the box stopping at its end", () => {
    const { col, items } = column(4);
    startInScrollBox(items[2]!, 48, false, style);
    assert.equal(col.scrollTop, 8 + 2 * 108 - 48);
    startInScrollBox(items[3]!, 48, false, style);
    assert.equal(col.scrollTop, col.scrollHeight - col.clientHeight, "as far as the box goes, and no further");
  });

  test("under the interface size's zoom the distance on screen is read back in the box's own pixels", () => {
    const { col, items } = column(4);
    // Drawn at 130%: the column 260 px tall on screen for its 200, each card where 1.3 times its offset puts it.
    col.getBoundingClientRect = () => ({ top: 60, bottom: 320, left: 0, right: 390, width: 390 });
    const card = items[2]!;
    card.getBoundingClientRect = () => ({ top: 60 + (card.offsetTop - col.scrollTop) * 1.3, bottom: 190 + (card.offsetTop - col.scrollTop) * 1.3, left: 0, right: 390, width: 390 });
    col.scrollTop = 20;
    startInScrollBox(card, 48, false, style);
    assert.equal(Math.round(col.scrollTop), 8 + 2 * 108 - 48);
  });
});

describe("a question that opens out of sight in a panel's body (LP27-A-GS-1)", () => {
  /** The cards, whose offset parent is not the column, as a panel body's rows are not its scroller's. */
  function body(cards: number) {
    const { col, items } = column(cards);
    return { col, items: items.map((item) => ({ ...item, offsetParent: null })) };
  }

  test("one below the foot comes up just far enough to clear the foot's scroll-padding, read from the screen", () => {
    const { col, items } = body(4);
    nearInScrollBox(items[2]!, style);
    assert.equal(col.scrollTop, 324 - 200 + 20);
    assert.equal(visibleInScrollBox(items[2]!, style), true);
  });

  test("one above the head comes down to the head, clear of its scroll-padding", () => {
    const { col, items } = body(4);
    col.scrollTop = 300;
    nearInScrollBox(items[0]!, style);
    assert.equal(col.scrollTop, 0);
  });

  test("one already whole in view stays where it is", () => {
    const { col, items } = body(4);
    col.scrollTop = 100;
    nearInScrollBox(items[1]!, style);
    assert.equal(col.scrollTop, 100);
  });

  test("under the interface size's zoom the distance on screen is read back in the box's own pixels", () => {
    const { col, items } = body(4);
    col.getBoundingClientRect = () => ({ top: 60, bottom: 320, left: 0, right: 390, width: 390 });
    for (const card of items) card.getBoundingClientRect = () => ({ top: 60 + (card.offsetTop - col.scrollTop) * 1.3, bottom: 190 + (card.offsetTop - col.scrollTop) * 1.3, left: 0, right: 390, width: 390 });
    nearInScrollBox(items[2]!, style);
    assert.equal(Math.round(col.scrollTop), 324 - 200 + 20);
  });

  test("a line far off lands whole in a box whose height is a fraction of a pixel over what offsetHeight says", () => {
    for (const zoom of [undefined, 1]) {
      for (const start of [nearInScrollBox, (el: Parameters<typeof nearInScrollBox>[0], s: typeof style) => startInScrollBox(el, 8, false, s)]) {
        const { col, items } = body(40);
        const box = Object.assign(col, { currentCSSZoom: zoom });
        box.getBoundingClientRect = () => ({ top: 60, bottom: 260.49, left: 0, right: 300, width: 300 });
        box.scrollTop = 4000;
        start(items[1]!, style);
        assert.ok(Math.abs(box.scrollTop - 108) < 0.01, `${box.scrollTop} at a zoom of ${zoom}`);
      }
    }
  });
});
