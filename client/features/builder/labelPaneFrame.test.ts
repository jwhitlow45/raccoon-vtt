import assert from "node:assert/strict";
import { test } from "node:test";
import { labelPaneFrame } from "./labelPaneFrame.ts";

test("a pane keeps its border as a turned phone makes the sheet a card: both set the same parts of it, and neither a shorthand", () => {
  const sheet = labelPaneFrame({ kind: "sheet", bottom: 0, maxHeight: 300 });
  const card = labelPaneFrame({ kind: "card", left: 10, top: 10, width: 300, maxHeight: 300 });
  const parts = (style: object) => Object.keys(style).filter((key) => /^border(?!Radius)/.test(key)).sort();
  assert.deepEqual(parts(sheet), ["borderColor", "borderStyle", "borderWidth"]);
  assert.deepEqual(parts(card), parts(sheet));
});
