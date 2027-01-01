import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { belowScrollBox, coveredTop, nearInScrollBox, readableInScrollBox, revealInScrollBox, scrollBox, shiftScrollBox, showOpened, startInScrollBox, visibleInScrollBox } from "./reveal.ts";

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
  test("how far a card's foot lies below the column's, clear of the scroll-padding", () => {
    const { col, items } = column(4);
    assert.equal(belowScrollBox(items[0]!, style), 0);
    assert.equal(belowScrollBox(items[1]!, style), 8 + 108 + 100 - 180, "part of it shows");
    col.scrollTop = 36;
    assert.equal(belowScrollBox(items[1]!, style), 0);
    assert.equal(belowScrollBox(col, style), 0, "nothing scrolls the column itself");
  });

  test("a shift goes back, also once the column has less to scroll, but not from where a person has scrolled to since", () => {
    const { col, items } = column(4);
    // Near its end, after a line of 26 px came over the row that a finger is on.
    const end = col.scrollHeight - col.clientHeight;
    col.scrollTop = end - 10;
    col.scrollHeight += 26;
    const back = shiftScrollBox(items[3]!, 26, style);
    assert.equal(col.scrollTop, end + 16);
    // The line goes, and a browser stops the column at its new end.
    col.scrollHeight -= 26;
    col.scrollTop = end;
    back();
    assert.equal(col.scrollTop, end - 10);

    col.scrollTop = 40;
    const again = shiftScrollBox(items[3]!, 26, style);
    again();
    assert.equal(col.scrollTop, 40);
    const late = shiftScrollBox(items[3]!, 26, style);
    col.scrollTop = 120;
    late();
    assert.equal(col.scrollTop, 120, "scrolled by hand");
    shiftScrollBox(col, 26, style)();
  });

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

  test("a card can be read with all of it in view, or with half the column full of a higher one, and not by its edge", () => {
    const { col, items } = column(4);
    assert.equal(readableInScrollBox(items[0]!, style), true);
    assert.equal(visibleInScrollBox(items[1]!, style), true, "some of the second card shows");
    assert.equal(readableInScrollBox(items[1]!, style), false);
    col.scrollTop = 36;
    assert.equal(readableInScrollBox(items[1]!, style), true);
    assert.equal(readableInScrollBox(items[0]!, style), false);
    // 400 px high, from the column's head to 80 px over its foot, then past it but for 80 px.
    const tall = { ...items[1]!, getBoundingClientRect: () => ({ top: 140, bottom: 540, left: 0, right: 300, width: 300 }) };
    assert.equal(readableInScrollBox(tall, style), true);
    assert.equal(readableInScrollBox({ ...tall, getBoundingClientRect: () => ({ top: 170, bottom: 570, left: 0, right: 300, width: 300 }) }, style), false);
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

/**
 * A creature's panel 600 px tall over 2,000 px, its roll header 61 px of
 * scroll padding, with a band of 149 px stuck under that: what stands
 * below the band inherits its height, and the band's own field none.
 */
function banded(opts: { pane?: boolean; zoom?: number } = {}) {
  const zoom = opts.zoom ?? 1;
  const pane = {
    parentElement: null,
    offsetParent: null,
    offsetTop: 0,
    offsetHeight: 600,
    offsetWidth: 327,
    scrollTop: 500,
    scrollHeight: 2_000,
    clientHeight: 600,
    getBoundingClientRect: () => ({ top: 0, bottom: 600 * zoom, left: 0, right: 327 * zoom, width: 327 * zoom }),
    matches: (selector: string) => selector === "[data-pane-body]" && opts.pane !== false,
  };
  const at = (offsetTop: number, band: string, over: Record<string, unknown> = {}) => ({
    parentElement: pane,
    offsetParent: pane,
    offsetTop,
    offsetHeight: 44,
    offsetWidth: 300,
    scrollTop: 0,
    scrollHeight: 44,
    clientHeight: 44,
    getBoundingClientRect: () => ({ top: (offsetTop - pane.scrollTop) * zoom, bottom: (offsetTop + 44 - pane.scrollTop) * zoom, left: 0, right: 300 * zoom, width: 300 * zoom }),
    band,
    ...over,
  });
  return { pane, at };
}
const bandStyle = (el: unknown) => ({
  overflowY: (el as { clientHeight: number }).clientHeight === 600 ? "auto" : "visible",
  scrollPaddingTop: (el as { clientHeight: number }).clientHeight === 600 ? "61px" : "auto",
  scrollPaddingBottom: "auto",
  getPropertyValue: (name: string) => (name === "--quick-band" ? ((el as { band?: string }).band ?? "") : ""),
});

describe("a quick band stuck over a panel (D-261222-586)", () => {
  test("it covers what stands below it past the roll header, and nothing for a field of its own", () => {
    const { pane, at } = banded();
    assert.equal(coveredTop(at(900, "149px"), pane, bandStyle), 210);
    assert.equal(coveredTop(at(900, " 149px"), pane, bandStyle), 210, "a custom property may keep the space it was written with");
    assert.equal(coveredTop(at(580, ""), pane, bandStyle), 61);
  });

  test("a control under it comes down clear of it, and one already clear stays", () => {
    for (const bring of [nearInScrollBox, revealInScrollBox]) {
      const { pane, at } = banded();
      bring(at(600, "149px"), bandStyle);
      assert.equal(pane.scrollTop, 600 - 210);
      bring(at(600, "149px"), bandStyle);
      assert.equal(pane.scrollTop, 600 - 210, bring.name);
    }
  });

  test("the band's own field, in view under the roll header, moves nothing", () => {
    for (const bring of [nearInScrollBox, revealInScrollBox]) {
      const { pane, at } = banded();
      bring(at(600, ""), bandStyle);
      assert.equal(pane.scrollTop, 500, bring.name);
    }
  });

  test("under the interface size's zoom its height is the panel's own px", () => {
    const { pane, at } = banded({ zoom: 1.3 });
    nearInScrollBox(at(600, "149px"), bandStyle);
    assert.equal(Math.round(pane.scrollTop), 600 - 210);
  });

  test("a list that scrolls inside the panel, or a menu opened from below the band, has nothing over it", () => {
    const { pane, at } = banded({ pane: false });
    assert.equal(coveredTop(at(900, "149px"), pane, bandStyle), 61);
    nearInScrollBox(at(540, "149px"), bandStyle);
    assert.equal(pane.scrollTop, 540 - 61, "it scrolls to the item, and no further");
  });
});

/** A sheet 400 px high on the screen at `zoom`, whose line at 700 px opens `body` px under itself, with `more` px of page after that. */
function sheet(o: { body: number; scrolled: number; zoom?: number; more?: number }) {
  const { zoom = 1, more = 20 } = o;
  const TOP = 100;
  const LINE = 700;
  const pane = {
    parentElement: null,
    currentCSSZoom: zoom,
    offsetWidth: 300,
    clientHeight: 400 / zoom,
    scrollHeight: LINE + 44 + o.body + more,
    scrollTop: o.scrolled,
    getBoundingClientRect: () => ({ top: TOP, bottom: TOP + 400, left: 0, right: 300 * zoom, width: 300 * zoom }),
  };
  const at = (top: number, height: number) => ({ top: TOP + (top - pane.scrollTop) * zoom, bottom: TOP + (top + height - pane.scrollTop) * zoom, left: 0, right: 300 * zoom, width: 300 * zoom });
  const whole = { parentElement: pane, getBoundingClientRect: () => at(LINE, 44 + o.body) };
  const plain = (el: unknown) => ({ overflowY: el === pane ? "auto" : "visible", scrollPaddingTop: "auto", scrollPaddingBottom: "auto" });
  return { pane, whole: whole as never, plain: plain as never, view: { top: TOP, bottom: TOP + 400 }, head: () => at(LINE, 44).top, foot: () => at(LINE, 44 + o.body).bottom };
}

describe("what opens under its control", () => {
  test("in sight already, moves nothing", () => {
    const s = sheet({ body: 160, scrolled: 600 });
    assert.equal(showOpened(s.whole, s.whole, s.plain), true);
    assert.equal(s.pane.scrollTop, 600);
  });

  test("under the sheet's edge, comes up to its foot and no farther, at every interface size", () => {
    for (const zoom of [1, 1.3, 2]) {
      const s = sheet({ body: 100, scrolled: 744 - 400 / zoom, zoom });
      showOpened(s.whole, s.whole, s.plain);
      assert.ok(Math.abs(s.foot() - s.view.bottom) < 0.01, `at ${zoom} its foot is at ${s.foot()}`);
      assert.ok(s.head() >= s.view.top, `at ${zoom} its line has left`);
    }
  });

  test("higher than the sheet, comes up to half of it, and not at all where that much shows", () => {
    const s = sheet({ body: 900, scrolled: 344 });
    assert.equal(showOpened(s.whole, s.whole, s.plain), false, "it says that there is no room for it");
    assert.equal(s.head(), s.view.top + 200);
    const shows = sheet({ body: 900, scrolled: 600 });
    showOpened(shows.whole, shows.whole, shows.plain);
    assert.equal(shows.pane.scrollTop, 600);
  });

  test("in a page that goes on under it, only what opened counts", () => {
    const s = sheet({ body: 900, scrolled: 344 });
    const card = { parentElement: s.pane, getBoundingClientRect: () => ({ top: s.head() + 44, bottom: s.head() + 144, left: 0, right: 300, width: 300 }) };
    showOpened(s.whole, card as never, s.plain);
    assert.equal(s.head() + 144, s.view.bottom);
  });
});
