import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { browserPresses, type Presses } from "./presses.ts";

type Pointer = { pointerId?: number; pointerType?: string; isPrimary?: boolean; buttons?: number };

let page: EventTarget;
let presses: Presses;
let lifts: number;
let stop: () => void;

function pointer(type: string, { pointerId = 1, pointerType = "mouse", isPrimary = true, buttons = 0 }: Pointer = {}): void {
  page.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType, isPrimary, buttons }));
}
const soon = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  page = new EventTarget();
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

  test("nothing once the watch stops, a lift on its way included", async () => {
    pointer("pointerdown");
    pointer("pointerup");
    stop();
    assert.equal(presses.down(), false);
    pointer("pointerdown");
    await soon();
    assert.deepEqual([presses.down(), lifts], [false, 0]);
  });
});
