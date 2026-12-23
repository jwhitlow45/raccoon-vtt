import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { fitTabs, headerNamesOpen, MORE_CAP, moreLook, rowWidth, TAB_GAP, TAB_MIN, tabLook, widthsFor, type TabWidths } from "./tabFit.ts";

/*
 * The side panel's row of tabs for any font and any names: what the fit
 * counts is what the row draws, so the row and More never pass their room,
 * and every tab shows its name.
 */

/** A name's width at 14 px, and its widths as SideTabs draws it: beside an icon, over one, and on More with a caret. */
type Name = { words: number; group: string };

/** The row's measures for names in a font whose smallest size is `small` of its 14 px one: a browser's least font size can raise the 11 px one. */
function measured(names: readonly Name[], small: number, room: number, kept: number, keepMore: boolean): { words: TabWidths; named: TabWidths } {
  const [icon, caret] = [18, 18];
  const beside = 14;
  const over = 10;
  const tabs = (iconWidth: number) =>
    names.map(({ words, group }) => ({
      rest: Math.max(TAB_MIN, words + iconWidth + beside),
      stacked: Math.max(TAB_MIN, words * small + over),
      more: words + icon + beside + caret,
      moreStacked: words * small + over + caret,
      group,
    }));
  const rest = { moreRest: 67, room, kept, keepMore };
  return { words: { tabs: tabs(0), ...rest }, named: { tabs: tabs(icon), ...rest } };
}

const rows = fc
  .record({
    names: fc.array(fc.record({ words: fc.double({ min: 8, max: 130, noNaN: true }), group: fc.constantFrom("play", "table", "prepare") }), { minLength: 1, maxLength: 18 }),
    small: fc.double({ min: 11 / 14, max: 1, noNaN: true }),
    room: fc.integer({ min: MORE_CAP, max: 760 }),
    left: fc.nat(6),
    keepMore: fc.boolean(),
  })
  .map((r) => ({ ...r, ...measured(r.names, r.small, r.room, Math.max(0, r.names.length - r.left), r.keepMore) }));

describe("the side panel's tabs, for any names in any font", () => {
  test("the tabs as drawn and More beside them never pass the room, whichever panel More names", () => {
    holds(
      fc.property(rows, ({ words, named, room, names }) => {
        const look = tabLook(words, named)!;
        const drawn = widthsFor(look, named);
        const fit = fitTabs(drawn)!;
        const tabs = drawn.tabs.map((t, i) => ({ ...t, rest: look === "named" ? named.tabs[i]!.rest : words.tabs[i]!.stacked }));
        const row = rowWidth(tabs, fit.count);
        assert.ok(row <= room + 1e-9, `the tabs alone take ${row} of ${room}`);
        for (let i = fit.count; i < names.length; i++) {
          const name = moreLook(fit, drawn, i);
          const more = name === "beside" ? drawn.tabs[i]!.more : Math.min(fit.moreRoom, drawn.tabs[i]!.moreStacked);
          assert.ok((fit.count > 0 ? row + TAB_GAP : 0) + more <= room + 1e-9, `More and ${fit.count} tabs take ${row + TAB_GAP + more} of ${room}`);
        }
      }),
      2_000,
    );
  });

  test("the row holds at least as many tabs as the names alone would", () => {
    holds(
      fc.property(rows, ({ words, named }) => {
        const drawn = widthsFor(tabLook(words, named)!, named);
        assert.ok(fitTabs(drawn)!.count >= fitTabs(words)!.count);
      }),
      2_000,
    );
  });

  test("More cuts a name only where it passes the room kept for it under its icon, and touch then names the panel above", () => {
    holds(
      fc.property(rows, ({ words, named, names }) => {
        const drawn = widthsFor(tabLook(words, named)!, named);
        const fit = fitTabs(drawn)!;
        names.forEach((_, i) => {
          const look = moreLook(fit, drawn, i);
          assert.equal(look === null, i < fit.count);
          if (look === "cut") assert.ok(drawn.tabs[i]!.moreStacked > MORE_CAP);
          assert.equal(headerNamesOpen(look, true), look === "cut");
          assert.equal(headerNamesOpen(look, false), false);
        });
      }),
      2_000,
    );
  });
});
