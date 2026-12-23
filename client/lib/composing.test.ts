import assert from "node:assert/strict";
import { test } from "node:test";
import { isComposing } from "./composing.ts";

test("a key press belongs to an input method while it composes, and as Safari sends the press that ends it (D-261222-735)", () => {
  assert.equal(isComposing({ isComposing: true, keyCode: 229 }), true);
  assert.equal(isComposing({ isComposing: true, keyCode: 27 }), true);
  assert.equal(isComposing({ isComposing: false, keyCode: 229 }), true, "Safari's closing Escape");
  assert.equal(isComposing({ isComposing: false, keyCode: 27 }), false, "Escape itself");
  assert.equal(isComposing({}), false);
});
