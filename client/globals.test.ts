import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { colorVar, PALETTES, theme, type Palette } from "./lib/theme.ts";

/*
 * globals.css under the light theme (docs/design/design-v1-light-theme.md
 * 6.2 and 6.4): what it colors reads the scheme's custom properties, with
 * the dark value as the fallback for the boot page, and a ring that falls
 * on the board stands on a fixed dark halo.
 */

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `globals.css has a rule for ${selector}`);
  const open = css.indexOf("{", at + selector.length);
  return css.slice(open + 1, css.indexOf("}", open));
}

/** A palette color as globals.css must read it: its variable, with the dark value as the fallback. */
const read = (key: keyof Palette) => `var(${colorVar(key)}, ${PALETTES.dark[key]})`;

const RING = "var(--rvtt-focus, var(--rvtt-accent, var(--rvtt-base-accent, #f7df00)))";

describe("globals.css reads the scheme", () => {
  test("the page's ground and text", () => {
    const base = rule("html,\nbody,\n#root");
    assert.match(base, new RegExp(`background: ${escape(read("bg"))};`));
    assert.match(base, new RegExp(`color: ${escape(read("text"))};`));
  });

  test("the boot text and an off field's placeholder", () => {
    assert.match(rule(".rvtt-boot"), new RegExp(`color: ${escape(read("textMuted"))};`));
    assert.match(rule(':is(input, textarea):is(:disabled, [aria-disabled="true"])::placeholder'), new RegExp(`color: ${escape(read("textDisabled"))};`));
  });

  test("every focus ring takes a container's focus color, else the member's accent, else the scheme's crest accent", () => {
    for (const selector of [":focus-visible", ".rvtt-choice:has(> input:focus-visible)", "[data-pill-focus]:focus-visible > [data-pill]"]) {
      assert.ok(rule(selector).includes(`outline: 2px solid ${RING};`), selector);
    }
    // No ring left on the accent alone, which would skip the base outside a room.
    assert.equal(css.match(/var\(--rvtt-accent, #f7df00\)/g), null);
  });

  test("selection and the resize handle fall back to the scheme's crest accent", () => {
    assert.ok(rule("::selection").includes("var(--rvtt-selection, var(--rvtt-base-selection, #f7df0066))"));
    assert.ok(css.includes("color: var(--rvtt-accent, var(--rvtt-base-accent, #f7df00)) !important;"));
  });

  test("native controls start dark, for the boot page", () => {
    assert.match(rule(":root"), /color-scheme: dark;/);
  });
});

describe("a ring on the board (ON_BOARD) is two-tone", () => {
  // The chosen edge's second pixel (components/looks.ts EDGE_SHADOW) rides along, since the halo replaces the element's own shadow while it shows focus.
  const edge = "inset 0 0 0 1px var(--rvtt-edge, transparent)";
  const halo = `0 0 0 6px ${theme.ringHalo}, ${edge} !important`;

  test("the dark halo lies 6 px out under the ring, on the control, its pill and its choice", () => {
    const own = rule("[data-rvtt-on-board]:focus-visible,\n[data-pill-focus][data-rvtt-on-board]:focus-visible > [data-pill],\n.rvtt-choice[data-rvtt-on-board]:has(> input:focus-visible)");
    assert.ok(own.includes(`box-shadow: ${halo};`), own);
    // A pill's ring is on the pill, so its 44 px target draws no halo of its own.
    assert.match(rule("[data-pill-focus][data-rvtt-on-board]:focus-visible"), /box-shadow: none !important;/);
  });

  test("the map's focus target, whose ring lies inside the map's edge, takes it inset", () => {
    assert.ok(rule("[data-rvtt-on-board][data-rvtt-ring]:focus-visible").includes(`box-shadow: inset 0 0 0 6px ${theme.ringHalo} !important;`));
  });

  test("after a pointer the halo goes where the ring goes, the map's focus target's included (D-261102-538)", () => {
    const off = rule('[data-rvtt-input="pointer"] [data-rvtt-on-board]:focus-visible,\n[data-rvtt-input="pointer"] [data-pill-focus][data-rvtt-on-board]:focus-visible > [data-pill],\n[data-rvtt-input="pointer"] .rvtt-choice[data-rvtt-on-board]:has(> input:focus-visible)');
    assert.ok(off.includes(`box-shadow: ${edge} !important;`), "no halo, but a chosen tool keeps its 2 px edge");
    // The map's focus target has no edge to keep. Its rule names one attribute more than the inset halo's and the one above, so it wins over both.
    assert.match(rule('[data-rvtt-input="pointer"] [data-rvtt-on-board][data-rvtt-ring]:focus-visible'), /box-shadow: none !important;/);
    const outlineOff = /\n\[data-rvtt-input="pointer"\] :focus-visible:not\(([^{]*)\) \{\s*outline: none;/.exec(css);
    assert.ok(outlineOff, "the pointer rule");
    assert.doesNotMatch(outlineOff[1]!, /data-rvtt-ring|data-rvtt-on-board/, "no ring kept after a pointer");
    assert.doesNotMatch(css, /:not\(\[data-rvtt-ring\]\)/, "no halo kept after a pointer");
  });
});

describe("the room under a creature's quick band", () => {
  test("only what stands below a stuck band inherits what it covers, and nothing in a popover does", () => {
    const covers = css.match(/^\S.* \{\n  --quick-band: [^;]+;/gm) ?? [];
    assert.deepEqual(covers, ['[data-quick-band="sticks"] ~ * {\n  --quick-band: var(--quick-band-covers, 0px);', "[data-rvtt-popover] {\n  --quick-band: 0px;"]);
  });
  test("what stands below it scrolls clear of it by itself, 8 px under", () => {
    assert.match(rule('[data-quick-band="sticks"] ~ *,\n[data-quick-band="sticks"] ~ * *'), /scroll-margin-top: calc\(var\(--quick-band, 0px\) \+ 8px\);/);
  });
});

describe("reduced motion", () => {
  /** The declarations of the reduced-motion block's rule for every element. */
  function reducedAll(): string {
    const block = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {"));
    const open = block.indexOf("*::after {");
    assert.ok(open >= 0, "the reduced-motion block has a rule for every element");
    return block.slice(open, block.indexOf("}", open));
  }

  test("turns transitions off, so a style change lands in the frame that makes it (REDUCED-MOTION-ALL)", () => {
    const all = reducedAll();
    // A duration given to every element would start a transition on every property of every element, as `all` is the default.
    assert.match(all, /transition: none !important;/);
    assert.doesNotMatch(all, /transition-duration/);
    // Animations still end on their last frame, so a forwards fill holds.
    assert.match(all, /animation-duration: 0\.01ms !important;/);
  });

  test("a view switch too narrow for one line stands its views closer and shows a short name in place of the whole one", () => {
    assert.match(rule(".rvtt-label-short"), /display: none;/);
    assert.match(css, /@container rvtt-views \(width < 480px\) \{\s*\[role="tablist"\] \{\s*--rvtt-view-gap: 16px;\s*--rvtt-view-place: flex-start;\s*\}\s*\.rvtt-label-long \{\s*display: none;\s*\}\s*\.rvtt-label-short \{\s*display: inline;/);
  });

  test("the spinner stands still as a circle of dots, and turns as an arc everywhere else", () => {
    assert.match(rule(".rvtt-spin-dots"), /display: none;/);
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {"));
    for (const [part, display] of [["rvtt-spin-arc", "none"], ["rvtt-spin-dots", "inline"]]) assert.match(reduced, new RegExp(`\\.${part} \\{\\s*display: ${display};`));
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
