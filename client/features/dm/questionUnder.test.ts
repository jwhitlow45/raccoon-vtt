import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { roomUnder } = await import("./questionUnder.ts");

const box = (left: number, top: number, width: number, height = 44) => ({ left, top, right: left + width, bottom: top + height });

describe("the room under a question before a loss", () => {
  const pressed = box(180, 500, 120);

  test("none where the red button stands under or over what was pressed, or beside it", () => {
    assert.equal(roomUnder(box(190, 620, 110), pressed), 0);
    assert.equal(roomUnder(box(190, 440, 110), pressed), 0);
    assert.equal(roomUnder(box(20, 500, 110), pressed), 0);
  });

  test("where the page scrolled the red button to the finger, enough to stand clear over it", () => {
    for (const top of [460, 480, 500, 520, 545]) {
      const red = box(190, top, 110);
      const room = roomUnder(red, pressed);
      assert.ok(room > 0, `${top} px down it meets the place pressed`);
      assert.ok(red.bottom - room + 8 <= pressed.top, `${room} px leave it on the finger`);
    }
  });
});
