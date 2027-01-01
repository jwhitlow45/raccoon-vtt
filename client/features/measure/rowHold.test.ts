import { PageElement, PageEvent, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { DM, room } from "#shared/testutil.ts";
import { endPages, named, optionsPage } from "./testing.ts";

/*
 * ⋯ stands in a tool's row for the sake of the control that has the focus: a
 * press on ⋯ takes that focus, and the row then has room for all it holds.
 * ⋯ stays until the click of that press, or the tap would open nothing.
 */

const { createElement: h } = await import("react");
const { OptionsStrip } = await import("./controls.tsx");
const { OptAct } = await import("./optionKinds.tsx");

afterEach(endPages);

/** The widths a browser would measure. */
const WIDTHS: Record<string, number> = { "wide:full": 300, "wide:compact": 50, "near:full": 100, "far:full": 100 };
PageElement.prototype.getBoundingClientRect = function (this: PageElement) {
  const width = WIDTHS[this.getAttribute("data-measure") ?? ""] ?? 0;
  return { left: 0, top: 0, right: width, bottom: 44, width, height: 44 };
} as never;

const row = () =>
  h(OptionsStrip, {
    tool: "Test",
    slots: [
      { id: "wide", priority: 5, compact: true, control: h(OptAct, { icon: "edit", compactAlone: true, onClick: () => {}, children: "Wide" }) },
      { id: "near", priority: 1, control: h(OptAct, { icon: "edit", onClick: () => {}, children: "Near" }) },
      { id: "far", priority: 2, control: h(OptAct, { icon: "edit", onClick: () => {}, children: "Far" }) },
    ],
  });

const PRIMARY = { button: 0, isPrimary: true, pointerType: "touch", detail: 1, clientX: 0, clientY: 20 };

const press = async (on: PageElement, ...types: string[]) => {
  for (const type of types) on.dispatchEvent(new PageEvent(type, PRIMARY));
  if (types.includes("pointerdown")) on.focus();
  await settled();
};

/** Past what a click waits for, on the clock the test runs on. */
const after = async () => {
  await new Promise((done) => setTimeout(done, 5));
  await settled();
};

/** The phone turned under a finger on Wide, which keeps the focus and with it the row as it stood: Far waits behind ⋯ though there is room for it now. */
async function turned() {
  const at = optionsPage(room(), DM);
  await at.draw(row(), 250);
  const dots = () => named(at.root, "button", /^More options$/)[0];
  const wide = named(at.root, "button", /^Wide$/)[0]!;
  await press(wide, "pointerdown");
  await at.draw(row(), 420);
  await press(wide, "pointerup", "click");
  await after();
  assert.ok(dots(), "the set-up: ⋯ still stands in the row");
  return { at, dots };
}

test("⋯ stays from the press on it to its click, which opens it with what waited there", async () => {
  const { at, dots } = await turned();
  const on = dots()!;
  await press(on, "pointerdown");
  await press(on, "pointerup");
  assert.ok(on.isConnected && dots() === on, "it still stands as the finger lifts");
  await press(on, "click");
  await after();
  assert.equal(dots()?.getAttribute("aria-expanded"), "true");
  assert.equal(named(at.root, "button", /^Far$/).length, 1);
});

test("the row fits itself anew after a press that made no click, and at once where the press became a scroll", async (t) => {
  for (const ends of ["pointerup", "pointercancel"]) {
    const { dots } = await turned();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await press(dots()!, "pointerdown");
    await press(dots()!, ends);
    assert.equal(dots() !== undefined, ends === "pointerup", ends);
    t.mock.timers.tick(400);
    await settled();
    assert.equal(dots(), undefined, `${ends}: with the focus gone from Wide there is room for all`);
    t.mock.timers.reset();
    endPages();
  }
});
