import "./testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { theme } from "../lib/theme.ts";

const { paneFootRoom, stickyPaneFoot } = await import("./Sheet.tsx");

test("fl12: a sticky foot's fill covers the pane's side padding beside it too, and its sides take no room (FL12-OPUS-1)", () => {
  // A proficiency frame runs 1 px past its words, so a roll starting a line would show beside a foot that left the pane's side padding open as it scrolls under.
  const foot = stickyPaneFoot(theme.space(2), theme.color.surface);
  assert.equal(foot.background, theme.color.surface);
  assert.equal(foot.boxShadow, theme.shadow.paneSides(theme.color.surface));
  // The room under short content goes above it, in a root as tall as its pane.
  assert.equal(foot.marginTop, "auto");
  for (const side of ["margin", "marginInline", "marginLeft", "marginRight", "paddingInline", "paddingLeft", "paddingRight", "width"]) assert.ok(!(side in foot), `no ${side}`);
});

test("a sticky foot keeps 12 px under its buttons in a pane that pads 16, and what a pane pads more, as for a safe area, it keeps too", () => {
  const under = (pad: number) => stickyPaneFoot(pad, theme.color.surface).paddingBottom;
  assert.equal(under(theme.space(3)), "max(12px, calc(var(--pane-pad-bottom, 0px) - 4px))");
  assert.equal(under(theme.space(2)), "max(8px, calc(var(--pane-pad-bottom, 0px) - 4px))");
  // The same rule as a number, for a foot that has to know its height before it sticks.
  assert.deepEqual([paneFootRoom(12, 16), paneFootRoom(8, 16), paneFootRoom(8, 0), paneFootRoom(12, 16 + 34)], [12, 12, 8, 46]);
});
