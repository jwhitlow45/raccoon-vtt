import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { escapeTarget } from "./escape.ts";

/**
 * The room's Escape order as a pure table (docs/design focus contract 1.4):
 * over every stack of layers, one press names one thing, never nothing
 * while a layer it could close is open, and always the nearest. Real key
 * order between the listeners is proved by e2e/focus-escape.e2e.ts, not here.
 */
const layers = fc.record({
  dialogOpen: fc.boolean(),
  editing: fc.boolean(),
  sheetOpen: fc.boolean(),
  actionBar: fc.boolean(),
  group: fc.boolean(),
  token: fc.boolean(),
  paneField: fc.boolean(),
});

test("a modal or a pane's own field takes the press whole, so nothing here acts", () => {
  holds(
    fc.property(layers, (l) => {
      if (l.dialogOpen || l.paneField) assert.equal(escapeTarget(l), null);
    }),
    300,
  );
});

test("a text field is always left before anything under it closes", () => {
  holds(
    fc.property(layers, (l) => {
      if (!l.dialogOpen && !l.paneField && l.editing) assert.equal(escapeTarget(l), "field");
    }),
    300,
  );
});

test("with no field and no modal, the nearest layer is the one that closes, and a press with a layer open is never lost", () => {
  holds(
    fc.property(layers, (l) => {
      if (l.dialogOpen || l.paneField || l.editing) return;
      const expected = l.sheetOpen ? "sheet" : l.actionBar ? "actionBar" : l.group ? "group" : l.token ? "token" : null;
      assert.equal(escapeTarget(l), expected);
    }),
    300,
  );
});
