import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { browserPresses, type Presses } from "./presses.ts";

type Pointer = { pointerId?: number; pointerType?: string; isPrimary?: boolean; buttons?: number };

/** The window, which notes what it is asked to hear on the way down to its elements. */
class Page extends EventTarget {
  readonly onTheWayDown = new Set<string>();
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    const [name, , options] = args;
    if (typeof options === "object" && options.capture) this.onTheWayDown.add(name);
    super.addEventListener(...args);
  }
}

let page: Page;
let presses: Presses;
let lifts: number;
let stop: () => void;

function pointer(type: string, { pointerId = 1, pointerType = "mouse", isPrimary = true, buttons = 0 }: Pointer = {}): void {
  page.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType, isPrimary, buttons }));
}
const soon = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  page = new Page();
  presses = browserPresses(() => page);
  lifts = 0;
  stop = presses.watch(() => lifts++);
});
afterEach(() => stop());

describe("whether anything is pressed on the page", () => {
  test("from the press until all that listens for its lift has run", async () => {
    assert.equal(presses.down(), false);
    pointer("pointerdown");
    assert.equal(presses.down(), true);
    pointer("pointermove", { buttons: 1 });
    await soon();
    assert.equal(presses.down(), true);
    page.addEventListener("pointerup", () => assert.deepEqual([presses.down(), lifts], [true, 0]));
    pointer("pointerup");
    assert.deepEqual([presses.down(), lifts], [true, 0]);
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 1]);
  });

  test("two fingers: until the last one is up", async () => {
    pointer("pointerdown", { pointerType: "touch", pointerId: 7 });
    pointer("pointerdown", { pointerType: "touch", pointerId: 8, isPrimary: false });
    pointer("pointerup", { pointerId: 7 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [true, 0]);
    pointer("pointercancel", { pointerId: 8 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 1]);
  });

  test("a second press at once after a lift is a press of its own", async () => {
    pointer("pointerdown");
    pointer("pointerup");
    pointer("pointerdown");
    await soon();
    assert.deepEqual([presses.down(), lifts], [true, 0]);
  });

  test("a lift the page never heard: the mouse moving on with no button down ends it", async () => {
    pointer("pointerdown");
    pointer("pointermove");
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 1]);
    pointer("pointermove");
    await soon();
    assert.equal(lifts, 1);
  });

  test("a lift the page never heard: the next first finger ends it, and a mouse beside it stays down", async () => {
    pointer("pointerdown", { pointerId: 1 });
    pointer("pointerdown", { pointerType: "touch", pointerId: 7 });
    pointer("pointerdown", { pointerType: "touch", pointerId: 9 });
    pointer("pointerup", { pointerId: 9 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [true, 0]);
    pointer("pointerup", { pointerId: 1 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 1]);
  });

  test("a stepper that turns off under the finger: it loses the finger's capture, the last this page hears of it", async () => {
    pointer("pointerdown", { pointerType: "touch", pointerId: 7 });
    pointer("lostpointercapture", { pointerType: "touch", pointerId: 7 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 1]);
  });

  test("a slider that takes the finger over from what it pressed: the press goes on", async () => {
    pointer("pointerdown", { pointerType: "touch", pointerId: 7 });
    pointer("lostpointercapture", { pointerType: "touch", pointerId: 7 });
    pointer("gotpointercapture", { pointerType: "touch", pointerId: 7, buttons: 1 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [true, 0]);
    pointer("pointerup", { pointerType: "touch", pointerId: 7 });
    pointer("lostpointercapture", { pointerType: "touch", pointerId: 7 });
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 1]);
  });

  for (const leave of ["blur", "visibilitychange"]) {
    test(`a mouse and a finger lifted away from the page, which tells it only by a ${leave}: both presses end, once`, async () => {
      pointer("pointerdown");
      pointer("pointerdown", { pointerType: "touch", pointerId: 7 });
      page.dispatchEvent(new Event(leave));
      await soon();
      assert.deepEqual([presses.down(), lifts], [false, 1]);
      page.dispatchEvent(new Event(leave));
      await soon();
      assert.equal(lifts, 1, "and nothing more to end");
    });
  }

  test("a field that loses the focus as something else is pressed ends no press: only the window's own blur is heard", () => {
    assert.deepEqual([page.onTheWayDown.has("blur"), page.onTheWayDown.has("pointerdown")], [false, true]);
  });

  test("a mouse still down as it comes back over the page after a blur is a press again", async () => {
    pointer("pointerdown");
    page.dispatchEvent(new Event("blur"));
    await soon();
    pointer("pointermove", { buttons: 1 });
    assert.equal(presses.down(), true);
    pointer("pointerup");
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 2]);
  });

  test("nothing once the watch stops, a lift on its way included", async () => {
    pointer("pointerdown");
    pointer("pointerup");
    stop();
    assert.equal(presses.down(), false);
    pointer("pointerdown");
    page.dispatchEvent(new Event("blur"));
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 0]);
  });
});
