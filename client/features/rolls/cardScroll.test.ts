import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { heldScroll, lookedAt, shareShown, type CardSpan } from "./cardScroll.ts";

/** Three characters' answers, 150 px each from Roll down to the total, under an 80 px header, with a name and a choice over each. */
const ANSWERS: CardSpan[] = [
  { top: 150, bottom: 300 },
  { top: 420, bottom: 570 },
  { top: 690, bottom: 840 },
];
const shows = (scroll: number, height = 377, cover = 80) => ({ scroll, height, cover });

describe("what a player looks at in a roll card (FE4-OPUS-11)", () => {
  test("a card just opened shows its first creature, and one scrolled on shows the one there", () => {
    assert.equal(lookedAt(ANSWERS, shows(0)), 0);
    assert.equal(lookedAt(ANSWERS, shows(193)), 1);
    assert.equal(lookedAt(ANSWERS, shows(463)), 2);
  });

  test("of two whole in view the first, and none where only names show", () => {
    assert.equal(lookedAt(ANSWERS, shows(0, 600)), 0);
    assert.equal(lookedAt(ANSWERS, shows(230, 170)), -1);
    assert.equal(lookedAt([], shows(0)), -1);
  });

  test("the share counts, not the height, and what the header covers does not show", () => {
    assert.equal(lookedAt([{ top: 80, bottom: 480 }, { top: 500, bottom: 560 }], shows(200)), 1);
    assert.equal(shareShown(ANSWERS[0]!, shows(145)), 0.5);
    assert.equal(shareShown(ANSWERS[0]!, shows(0, 225)), 0.5);
    assert.equal(shareShown(ANSWERS[0]!, shows(300)), 0);
  });
});

describe("it stays where it is on the screen (LP95-CARD-1)", () => {
  const ZOOM = 1.3;
  /** A card scrolled to its second creature, whose place on the screen is held as `change` sets the card's height and what stands over that creature. */
  const card = (scroll = 193) => {
    let [height, rows] = [377, 0];
    const over = () => (scroll + height - ANSWERS[1]!.top - rows) * ZOOM;
    const was = over();
    return {
      was,
      over,
      scroll: () => scroll,
      change(next: { height?: number; rows?: number }) {
        height = next.height ?? height;
        rows = next.rows ?? rows;
        scroll = heldScroll({ scroll, was, now: over(), zoom: ZOOM });
      },
    };
  };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, `${a}, not ${b}`);

  test("a notice that comes takes the room from the top, and one that goes gives it back, with nothing moved", () => {
    const c = card();
    c.change({ height: 264 });
    near(c.over(), c.was);
    near(c.scroll(), 193 + 113);
    c.change({ height: 377 });
    near(c.over(), c.was);
    near(c.scroll(), 193);
  });

  test("the first creature falls: her rows grow, the card's top goes down and up again, and only the rows count", () => {
    // The card's need is measured after the notice, so its top is set twice (canvas/barDock.ts raisedCardTop).
    const c = card();
    for (const change of [{ rows: 88 }, { height: 264 }, { height: 377 }]) {
      c.change(change);
      near(c.over(), c.was);
    }
    near(c.scroll(), 193 + 88);
    c.change({ rows: 0 });
    near(c.scroll(), 193);
  });

  test("a card with nothing over it left to show stands at its top", () => {
    const c = card(20);
    c.change({ height: 500 });
    assert.equal(c.scroll(), 0);
  });
});
