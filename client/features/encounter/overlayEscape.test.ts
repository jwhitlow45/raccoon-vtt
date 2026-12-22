import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

/** A real KeyboardEvent's fields as a key press sends them through the alerts overlay's document capture listener. */
function key(value: string, isComposing: boolean): KeyboardEvent {
  return Object.assign(new Event("keydown", { cancelable: true }), { key: value, isComposing }) as KeyboardEvent;
}

test("the alerts overlay leaves an Escape that ends an input method's composing alone, and closes on the next (D-261222-095)", async () => {
  const { overlayEscape } = await import("./InitiativeStrip.tsx");
  let closed = 0;
  const handler = overlayEscape(() => closed++);
  const composing = key("Escape", true);
  handler(composing);
  assert.equal(closed, 0, "nothing closes while a total is still being typed");
  assert.equal(composing.cancelBubble, false, "the key goes on to the field");
  handler(key("Escape", false));
  assert.equal(closed, 1);
});
