import assert from "node:assert/strict";
import { test } from "node:test";
import type { SearchContext } from "../search/catalog/types.ts";
import { DEVICE_ENTRIES } from "./search.ts";
import { fitUiScaleTo, setUiScale } from "./settings.ts";

/* The room search's value for Interface size reads as the folded group does (docs/design/design-v1-interface-sizes.md 4.1). */

test("Interface size's value in the search is the size chosen, with the size shown where the window is too small for it", () => {
  const entry = DEVICE_ENTRIES.find((e) => e.id === "setting:menu.this-device.size.scale");
  assert.ok(entry?.valueNow, "the size's entry says its value");
  const value = () => entry.valueNow?.({} as SearchContext);
  fitUiScaleTo(null);
  setUiScale(2);
  assert.equal(value(), "200%", "with no window, the size chosen shows");
  fitUiScaleTo({ width: 1440, height: 900 });
  assert.equal(value(), "200%");
  fitUiScaleTo({ width: 390, height: 844 });
  assert.equal(value(), "200%, shown at 150%");
  setUiScale(1.15);
  assert.equal(value(), "115%");
});
