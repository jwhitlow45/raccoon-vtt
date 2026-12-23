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

test("the alerts overlay leaves the first Escape to a control that has a question to take back, and closes on the next", async () => {
  const { overlayEscape } = await import("./InitiativeStrip.tsx");
  const { ESCAPE_FIRST } = await import("../../lib/escapeFirst.ts");
  let closed = 0;
  const handler = overlayEscape(() => closed++);
  let asks = true;
  const control = { closest: (selector: string) => (asks && selector === `[${ESCAPE_FIRST}]` ? control : null) };
  const pressed = () => Object.defineProperty(key("Escape", false), "target", { value: control });
  const first = pressed();
  handler(first);
  assert.deepEqual([closed, first.cancelBubble], [0, false], "the key goes on to the control");
  asks = false;
  handler(pressed());
  assert.equal(closed, 1);
});
