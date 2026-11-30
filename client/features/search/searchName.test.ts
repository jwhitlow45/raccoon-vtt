import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { searchButtonName } from "./searchName.ts";

const { addsWords } = await import("../../components/Tooltip.tsx");

describe("the top bar Search's name", () => {
  test("starts with the words the field shows, the key included where it shows one", () => {
    assert.equal(searchButtonName("Search", "field", "⌘K"), "Search ⌘K");
    assert.equal(searchButtonName("Search", "field", "Ctrl K"), "Search Ctrl K");
  });

  test("is the plain name for the icon, and for a screen with no keyboard", () => {
    assert.equal(searchButtonName("Search", "icon", "⌘K"), "Search");
    assert.equal(searchButtonName("Search", "field", null), "Search");
  });

  test("leaves the tooltip no words to add, so the key is not read twice", () => {
    assert.equal(addsWords("Search (⌘K)", searchButtonName("Search", "field", "⌘K")), false);
    assert.equal(addsWords("Search (Ctrl+K)", searchButtonName("Search", "field", "Ctrl K")), false);
    assert.equal(addsWords("Search (⌘K)", "Search"), true, "the old name left the key to the description");
  });
});
