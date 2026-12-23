import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { PopoverHandle } from "./Popover.tsx";
import { theme } from "../lib/theme.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { Section } = await import("./Panel.tsx");
const { Term, TermPopover, useTerm } = await import("./Term.tsx");

type Element = ReturnType<typeof createElement>;
const draw = (children: Element) => renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children }));
const words = (markup: string) => markup.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");

/* The popover open and closed by a press is e2e/fe-sheet-terms.e2e.ts's. */

describe("a word that explains itself", () => {
  const pp = draw(createElement(Term, { term: "passivePerception", word: "PP", value: "11" }));

  test("it shows only its short words, named by them and by its full name, and says it opens a dialog", () => {
    assert.equal(words(pp), "|PP|11|");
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
    assert.match(words(markup), /\|Passive Perception 11\|What the DM checks .* 10 plus your Wisdom \(Perception\) bonus\.\|/);
    const described = /aria-describedby="([^"]+)"/.exec(markup)?.[1];
    assert.ok(described !== undefined && markup.includes(`<span id="${described}">What the DM checks`), "the meaning is the description");
    // It stands inside a heading's or a number's line, whose look it must not take on.
    assert.match(markup, /letter-spacing:normal;text-transform:none;text-align:start;white-space:normal/);
  });
});
