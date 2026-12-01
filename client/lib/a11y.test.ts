import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { accessibleName, nameShowing, tabKeyIndex } from "./a11y.ts";

describe("button names", () => {
  test("a button with words on it is named by them, not by its title", () => {
    assert.equal(accessibleName("Undo", "Take back the last draft edit"), undefined);
    assert.equal(accessibleName("Share", "Only you see this preview"), undefined);
  });

  test("a title that repeats the words and adds to them is the better name", () => {
    assert.equal(accessibleName("Move players", "Move players to the Cave"), "Move players to the Cave");
  });

  test("a symbol or a number takes its title as the name", () => {
    assert.equal(accessibleName("←", "Nudge the box left"), "Nudge the box left");
    assert.equal(accessibleName("2", "Two squares wide"), "Two squares wide");
    assert.equal(accessibleName(undefined, "Close"), "Close");
    assert.equal(accessibleName("Undo", undefined), undefined);
  });
});

describe("keys on a row of tabs", () => {
  test("Left and Right move to the tab beside, wrapping at the ends", () => {
    assert.equal(tabKeyIndex("ArrowRight", 1, 4), 2);
    assert.equal(tabKeyIndex("ArrowLeft", 1, 4), 0);
    assert.equal(tabKeyIndex("ArrowRight", 3, 4), 0);
    assert.equal(tabKeyIndex("ArrowLeft", 0, 4), 3);
  });

  test("Home and End go to the first and the last tab", () => {
    assert.equal(tabKeyIndex("Home", 2, 4), 0);
    assert.equal(tabKeyIndex("End", 0, 4), 3);
  });

  test("other keys are left to the tab", () => {
    for (const key of ["ArrowUp", "ArrowDown", "PageDown", "Enter", " "]) assert.equal(tabKeyIndex(key, 1, 4), null, key);
    assert.equal(tabKeyIndex("ArrowRight", 0, 0), null, "no tabs");
  });
});

describe("a name that holds the words shown", () => {
  test("words a name lacks go first, then the name", () => {
    assert.equal(nameShowing("Adv", "Advantage"), "Adv, Advantage");
    assert.equal(nameShowing("STR d20", "Strength save"), "STR d20, Strength save");
    assert.equal(nameShowing("Secret", "Hide from players"), "Secret, Hide from players");
  });

  test("a name that starts with the first words and goes on at a comma takes the rest in place", () => {
    assert.equal(nameShowing("Initiative +2", "Initiative, sets its row"), "Initiative +2, sets its row");
    assert.equal(nameShowing("Spell attack +2", "Spell attack"), "Spell attack +2");
    assert.equal(nameShowing("Spell attack +2", "Spell attack, with Advantage"), "Spell attack +2, with Advantage");
    assert.equal(nameShowing("Show map", "Show the map"), "Show map, Show the map");
    assert.equal(nameShowing("Thorn 24", "Thornton, 24 hit points"), "Thorn 24, Thornton, 24 hit points");
  });

  test("words further into a name than its start do not count", () => {
    assert.equal(nameShowing("Guide", "Initiative in the DM guide (opens in a new tab)"), "Guide, Initiative in the DM guide (opens in a new tab)");
    assert.equal(nameShowing("Pat", "You are Pat. Your options"), "Pat, You are Pat. Your options");
    assert.equal(nameShowing("Pat", "Pat, your options"), "Pat, your options");
  });

  test("a name that starts with the words is kept, whatever the case and the marks between them", () => {
    assert.equal(nameShowing("Initiative +2", "Initiative +2, sets its row"), "Initiative +2, sets its row");
    assert.equal(nameShowing("Search", "Search ⌘K"), "Search ⌘K");
    assert.equal(nameShowing("Floors", "floors, one floor"), "floors, one floor");
  });

  test("words apart or out of order do not count, and a whole word is needed", () => {
    assert.equal(nameShowing("Show map", "Show the map"), "Show map, Show the map");
    assert.equal(nameShowing("Adv", "Advantage"), "Adv, Advantage");
    assert.equal(nameShowing("map show", "Show map"), "map show, Show map");
  });

  test("words with no letters or digits leave the name alone", () => {
    assert.equal(nameShowing("⌘", "Search"), "Search");
    assert.equal(nameShowing("", "Search"), "Search");
  });
});
