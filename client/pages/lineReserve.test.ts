import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { linesIn, nextReserve, NOTHING_HELD, type LineSeen } from "./lineReserve.ts";

const box = (height: number, least = 34) => ({ height, least });
const seen = (over: Partial<LineSeen> = {}): LineSeen => ({ key: "fog 390", line: box(34), shown: true, pressed: false, ...over });
const run = (steps: LineSeen[]) => steps.reduce(nextReserve, NOTHING_HELD).box;

describe("the tool line's reserve (lineReserve)", () => {
  test("a wrapped hint keeps its height as a drag turns it into a one-line reading, and as the hint comes back", () => {
    assert.deepEqual(run([seen({ line: box(50) }), seen({ pressed: true, line: box(34) })]), box(50));
    assert.deepEqual(run([seen({ line: box(50) }), seen({ pressed: true, line: box(34) }), seen({ line: box(50) })]), box(50));
  });

  test("a shorter line with another least height changes that alone", () => {
    assert.deepEqual(run([seen({ line: box(53, 33) }), seen({ line: box(35, 35) })]), box(53, 35));
  });

  test("a taller line under a pressed pointer waits for its lift", () => {
    const drag = [seen({ line: box(34) }), seen({ pressed: true, line: box(68) })];
    assert.deepEqual(run(drag), box(34), "the map moved under the pointer");
    assert.deepEqual(run([...drag, seen({ line: box(68) })]), box(68));
    assert.deepEqual(run([...drag, seen({ line: box(34) })]), box(34), "a warning gone with the drag left its height behind");
  });

  test("another tool, another width and another arrangement start again, and a line hidden meanwhile waits to show", () => {
    assert.deepEqual(run([seen({ line: box(68) }), seen({ key: "ruler 390" })]), box(34));
    assert.deepEqual(run([seen({ line: box(68) }), seen({ key: "fog 900", pressed: true })]), box(34), "a press that picks the tool holds nothing of the last one's");
    const hidden = [seen({ line: box(68) }), seen({ key: "ruler 390", shown: false, line: box(1, 1) })];
    assert.deepEqual(run(hidden), box(68), "a hidden line has no height of its own");
    assert.deepEqual(run([...hidden, seen({ key: "ruler 390" })]), box(34));
  });

  test("a pane stands on the line as it is: a shorter line once no pointer is down, and the last one shown while a popover hides it", () => {
    const now = (steps: LineSeen[]) => steps.reduce(nextReserve, NOTHING_HELD).now;
    const hint = seen({ line: box(65) });
    assert.equal(now([hint, seen({ line: box(44) })]), 44);
    assert.equal(now([hint, seen({ pressed: true, line: box(44) })]), 65, "the pane moved under the pointer");
    assert.equal(now([hint, seen({ line: box(44) }), seen({ shown: false, line: box(1, 1) })]), 44);
    assert.equal(now([hint, seen({ key: "ruler 390", line: box(44) })]), 44);
    assert.equal(now([hint, seen({ line: null })]), 0);
  });

  test("no line keeps nothing", () => {
    assert.deepEqual(run([seen({ line: box(68) }), seen({ line: null })]), box(0, 0));
    assert.deepEqual(run([seen({ line: box(68) }), seen({ line: null }), seen()]), box(34));
  });

  test("for any run on one tool with a line, the reserve never shrinks, never grows under a pressed pointer, and holds the line once lifted", () => {
    const steps = fc.array(fc.record({ height: fc.constantFrom(34, 50, 66, 82), shown: fc.boolean(), pressed: fc.boolean() }), { minLength: 1, maxLength: 20 });
    holds(
      fc.property(steps, (events) => {
        let held = nextReserve(NOTHING_HELD, seen());
        for (const e of events) {
          const next = nextReserve(held, seen({ line: box(e.height), shown: e.shown, pressed: e.pressed }));
          assert.ok(next.box.height >= held.box.height);
          assert.ok(next.now <= next.box.height, "a pane stands off the map's own reserve");
          if (e.pressed || !e.shown) assert.equal(next.box.height, held.box.height);
          else assert.ok(next.box.height >= e.height);
          held = next;
        }
      }),
      500,
    );
  });
});

describe("how many lines a hint may take (linesIn)", () => {
  const line = { height: 19.5, around: 14 };

  test("as many as the room holds whole, and one where it holds none", () => {
    assert.equal(linesIn(14 + 19.5 * 3, line), 3);
    assert.equal(linesIn(14 + 19.5 * 3 - 1, line), 2);
    assert.equal(linesIn(20, line), 1);
    assert.equal(linesIn(-40, line), 1);
  });
});
