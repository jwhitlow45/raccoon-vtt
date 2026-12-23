import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import type { PopoverHandle } from "./Popover.tsx";
import { popoverPlace } from "./popoverPlace.ts";
import { theme } from "../lib/theme.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { Section } = await import("./Panel.tsx");
const { Term, TERM_PLACE, TermPopover, useTerm } = await import("./Term.tsx");

type Element = ReturnType<typeof createElement>;
const draw = (children: Element) => renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children }));
const words = (markup: string) => markup.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");

/* The popover open and closed by a press is e2e/fe-sheet-terms.e2e.ts's. */

describe("a word that explains itself", () => {
  const pp = draw(createElement(Term, { term: "passivePerception", word: "PP", value: "11" }));

  test("it shows only its short words, named by them and by its full name, and says it opens a dialog", () => {
    assert.equal(words(pp), "|PP| |11|");
    assert.ok(/ aria-label="([^"]*)"/.exec(pp)![1]!.startsWith(pp.replace(/<[^>]*>/g, "")), "its name begins with the words as they show");
    assert.match(pp, /^<button type="button" [^>]*aria-haspopup="dialog" aria-expanded="false"/);
    assert.match(pp, / aria-label="PP 11, Passive Perception" /);
    assert.match(pp, / title="Passive Perception 11" /);
    assert.match(pp, /underline dotted/);
  });

  test("a word that is its own name has no tooltip that repeats it", () => {
    const elevation = draw(createElement(Term, { term: "elevation", word: "Elevation" }));
    assert.match(elevation, / aria-label="Elevation" /);
    assert.doesNotMatch(elevation, / title=/);
    assert.equal(words(elevation), "|Elevation|");
  });

  test("its press reaches the touch size with no more of the line than its text, and its words stand over a neighbor's reach", () => {
    const reach = `calc((${theme.touch}px - 1lh) / 2)`;
    const [, outer, inner] = /<button [^>]*style="([^"]*)"[^>]*><span style="([^"]*)"/.exec(pp)!;
    assert.ok(outer!.includes(`padding:${reach} 0;`) && outer!.includes(`margin-block:calc(-1 * ${reach})`), outer);
    assert.doesNotMatch(outer!, /position:/, "the reach gives way to what is positioned");
    assert.match(inner!, /position:relative/);
  });

  test("a heading that is a term is named by its words alone", () => {
    function Rings() {
      const label = useTerm({ term: "rangeRings", word: "Range rings" });
      return createElement(Section, { label: label.button, children: label.popover });
    }
    const [, heading] = /<h\d[^>]*>(.*?)<\/h\d>/.exec(draw(createElement(Rings)))!;
    assert.equal(words(heading!).replaceAll("|", ""), "Range rings");
  });

  test("what it opens holds the full name, the number and the meaning, which a screen reader hears as its description", () => {
    const handle = { open: true, kind: "dialog", contentId: "pp", anchor: { current: null }, box: { current: null }, how: { by: "key", from: "first" } } as unknown as PopoverHandle;
    const markup = draw(createElement(TermPopover, { handle, term: "passivePerception", full: "Passive Perception 11" }));
    assert.match(markup, /role="dialog"[^>]*aria-label="Passive Perception 11"/);
    assert.match(words(markup), /\|Passive Perception 11\|What the DM checks .* Usually 10 plus its Wisdom \(Perception\) bonus\.\|/);
    const described = /aria-describedby="([^"]+)"/.exec(markup)?.[1];
    assert.ok(described !== undefined && markup.includes(`<span id="${described}">What the DM checks`), "the meaning is the description");
    // It stands inside a heading's or a number's line, whose look it must not take on.
    assert.match(markup, /letter-spacing:normal;text-transform:none;text-align:start;white-space:normal/);
  });
});

describe("where a meaning opens", () => {
  /** A line of body text and the press round it, as Term draws them, at `top` in a window `height` tall. */
  const LINE = theme.font.body14 * theme.leading.body;
  const REACH = (theme.touch - LINE) / 2;
  const MARGIN = theme.layout.popover.margin;
  const placed = (top: number, height: number, content: number) => {
    const words = { left: 60, top, right: 100, bottom: top + LINE };
    const anchor = { ...words, top: words.top - REACH, bottom: words.bottom + REACH };
    const place = popoverPlace({ ...TERM_PLACE, anchor, bound: { left: 0, top: 0, right: 246, bottom: height }, margin: MARGIN, content: { width: 230, height: content }, minHeight: 0 });
    return { words, place, foot: place.top + place.height };
  };

  test("it opens below its word, or above where only that side has the room", () => {
    const low = placed(100, 437, 148);
    assert.ok(low.place.top >= low.words.bottom && !low.place.scrolls);
    const high = placed(380, 437, 148);
    assert.ok(high.foot <= high.words.top && !high.place.scrolls);
  });

  test("on a screen with room for it on neither side it scrolls in the roomier one, and the number stays in sight", () => {
    const { words, place } = placed(139, 300, 148);
    assert.ok(place.top >= words.bottom, `the box starts at ${place.top}, over the words' foot at ${words.bottom}`);
    assert.equal(place.scrolls, true);
  });

  test("it never covers its word and never leaves the window, at any height and place", () => {
    let scrolled = 0;
    holds(
      fc.property(fc.integer({ min: 160, max: 900 }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 60, max: 420 }), (height, at, content) => {
        const top = Math.round((at / 1000) * (height - LINE));
        const { words, place, foot } = placed(top, height, content);
        if (place.scrolls) scrolled += 1;
        assert.ok(place.top >= words.bottom || foot <= words.top, `${place.top} to ${foot} meets the words at ${words.top} to ${words.bottom}`);
        assert.ok(place.top >= MARGIN && foot <= height - MARGIN + 0.001, `${place.top} to ${foot} leaves ${height}`);
        assert.ok(place.height >= Math.min(content, (height - LINE) / 2 - MARGIN - theme.layout.popover.gap - 1), "it has the roomier side");
      }),
      2_000,
    );
    assert.ok(scrolled > 0, "the runs held one that scrolls");
  });
});
