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
  step: fc.boolean(),
  dialogOpen: fc.boolean(),
  editing: fc.boolean(),
  sheetOpen: fc.boolean(),
  actionBar: fc.boolean(),
  group: fc.boolean(),
  token: fc.boolean(),
  paneField: fc.boolean(),
  pane: fc.boolean(),
  placing: fc.boolean(),
});

test("a question open in a panel is answered before anything closes, but never from a text field", () => {
  holds(
    fc.property(layers, (l) => {
      assert.equal(escapeTarget(l) === "step", l.step && !l.editing);
      if (l.editing) assert.equal(escapeTarget(l), escapeTarget({ ...l, step: false }), "a field is left as if no question stood");
    }),
    300,
  );
});

test("a modal or a pane's own field takes the press whole, so nothing here acts", () => {
  holds(
    fc.property(layers, (l) => {
      if ((l.dialogOpen || l.paneField) && !l.step) assert.equal(escapeTarget(l), null);
    }),
    300,
  );
});

test("with nothing being placed, a text field is always left before anything under it closes", () => {
  holds(
    fc.property(layers, (l) => {
      if (!l.dialogOpen && !l.paneField && !l.placing && l.editing) assert.equal(escapeTarget(l), "field");
    }),
    300,
  );
});

test("with no field, no modal and nothing being placed, the nearest layer is the one that closes, and a press with a layer open is never lost", () => {
  holds(
    fc.property(layers, (l) => {
      if (l.step || l.dialogOpen || l.paneField || l.editing || l.placing) return;
      const expected = l.sheetOpen ? "sheet" : l.actionBar ? "actionBar" : l.group ? "group" : l.token ? "token" : null;
      assert.equal(escapeTarget(l), expected);
    }),
    300,
  );
});

test("while something is being placed, a press stops it unless a modal, a sheet with no field in focus or a map pane is nearer", () => {
  holds(
    fc.property(layers, (l) => {
      if (l.step || !l.placing || l.dialogOpen || l.paneField) return;
      const nearer = !l.editing && l.sheetOpen ? "sheet" : !l.editing && l.pane ? null : "placing";
      assert.equal(escapeTarget(l), nearer);
    }),
    300,
  );
});
