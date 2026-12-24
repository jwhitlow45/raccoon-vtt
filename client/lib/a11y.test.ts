import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { clientFiles } from "../../scripts/style-drift.ts";
import { accessibleName, nameShowing, tabKeyIndex, VISUALLY_HIDDEN } from "./a11y.ts";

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

describe("words only a screen reader gets", () => {
  const code = clientFiles();
  const sheet = readFileSync(new URL("../globals.css", import.meta.url), "utf8").replace(/\/\*[^]*?\*\//g, "");
  /** What cuts a box to nothing. */
  const CUT = /["'`]rect\(0(?:px)?,? 0(?:px)?,? 0(?:px)?,? 0(?:px)?\)|inset\((?:50|100)%\)/;

  test("no file has a copy of the style", () => {
    assert.deepEqual(code.filter((f) => CUT.test(f.text)).map((f) => f.path), ["client/lib/a11y.ts"]);
    for (const copy of ['clip: "rect(0 0 0 0)"', 'clip: "rect(0, 0, 0, 0)"', 'clipPath: "inset(50%)"']) assert.match(copy, CUT);
  });

  test("they have no place of their own, so one that takes the focus sends no page to its head", () => {
    assert.ok(!["top", "left", "right", "bottom", "inset"].some((side) => side in VISUALLY_HIDDEN));
  });

  test("every box that scrolls places what it holds, by the one rule in globals.css", () => {
    const rule = /((?:\[style\*="overflow[^\]]*\],?\s*)+)\{\s*position: relative;\s*\}/.exec(sheet)?.[1] ?? "";
    const known = [...rule.matchAll(/\*="([^"]+)"/g)].map((m) => m[1]!);
    assert.ok(known.length > 0, "the rule is there");
    const ways = new Set<string>();
    for (const f of code) for (const [, side, value] of f.text.matchAll(/\boverflow([XY]?): [^,}\n]*?"(auto|scroll|(?:auto|scroll|hidden|clip) (?:auto|scroll|hidden|clip))"/g)) ways.add(`overflow${side ? `-${side.toLowerCase()}` : ""}: ${value}`);
    assert.ok(ways.size > 1, "the check sees them");
    assert.deepEqual([...ways].filter((way) => !known.some((k) => way.startsWith(k))), []);
    assert.doesNotMatch(sheet, /[{;]\s*overflow(?:-[xy])?: *(?:auto|scroll)/, "a rule here that makes a box scroll gives it a place too");
  });
});
