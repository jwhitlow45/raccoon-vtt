import { PageEvent, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { DM, room } from "#shared/testutil.ts";
import { endPages, named, roomPage, widths } from "../../components/testing/roomPage.ts";

/*
 * A tool's row waits while a press on it is down. The control pressed keeps
 * the focus afterwards, which holds a row that is fitted to what it holds,
 * and not one that only waited: what changed under the finger or with its
 * click would stay behind ⋯ though there is room for it.
 */

const { createElement: h, useState } = await import("react");
const { OptionsStrip } = await import("./controls.tsx");
const { OptAct } = await import("./optionKinds.tsx");

afterEach(endPages);

Object.assign(widths, { "wide:full": 300, "wide:compact": 50, "near:full": 100, "far:full": 100, "kind:full": 100 });

/** Wide in its compact form, Near and Far, and Kind once Wide has been pressed, as a mode picked brings controls of its own. */
function Row() {
  const [picked, setPicked] = useState(false);
  const act = (id: string, name: string, more: object = {}) => ({ id, control: h(OptAct, { icon: "edit", onClick: () => {}, children: name, ...more }) });
  return h(OptionsStrip, {
    tool: "Test",
    slots: [
      { priority: 5, compact: true, ...act("wide", "Wide", { compactAlone: true, onClick: () => setPicked(true) }) },
      { priority: 1, ...act("near", "Near") },
      { priority: 2, ...act("far", "Far") },
      picked && { priority: 1, ...act("kind", "Kind") },
    ],
  });
}

const PRIMARY = { button: 0, isPrimary: true, pointerType: "touch", detail: 1, clientX: 0, clientY: 20 };

const press = async (on: PageElement, ...types: string[]) => {
  for (const type of types) {
    on.dispatchEvent(new PageEvent(type, PRIMARY));
    if (type === "pointerdown") on.focus();
    await settled();
  }
};

test("a phone turned under a finger on the row shows what there is room for as the finger lifts", async () => {
  const at = roomPage(room(), DM);
  const shows = (name: string) => named(at.root, "button", new RegExp(`^${name}$`)).length;
  await at.draw(h(Row), 250);
  assert.deepEqual([shows("Far"), shows("More options")], [0, 1], "the set-up: Far waits behind ⋯");
  const wide = named(at.root, "button", /^Wide$/)[0]!;
  await press(wide, "pointerdown");
  await at.draw(h(Row), 420);
  assert.deepEqual([shows("Far"), shows("More options")], [0, 1], "nothing moves under the finger");
  await press(wide, "pointerup");
  assert.deepEqual([shows("Far"), shows("More options")], [1, 0]);
});

test("a control that the click brings stands in the row at once where there is room, with the focus still on what was pressed", async () => {
  const at = roomPage(room(), DM);
  const shows = (name: string) => named(at.root, "button", new RegExp(`^${name}$`)).length;
  await at.draw(h(Row), 420);
  await press(named(at.root, "button", /^Wide$/)[0]!, "pointerdown", "pointerup", "click");
  await new Promise((done) => setTimeout(done, 5));
  await settled();
  assert.deepEqual([shows("Kind"), shows("More options")], [1, 0]);
});
