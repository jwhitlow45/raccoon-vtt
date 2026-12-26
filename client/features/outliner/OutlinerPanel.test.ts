import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ListItem, OutlineRow } from "./rows.ts";

/*
 * The outliner's list is a tree: each line a tree item with its level, its
 * place and its group's size, so a screen reader says "Goblin Boss, Monster,
 * D5, 3 of 12, level 2" where it lands. A group's header is a level 1 line
 * that folds, a row a level 2 line that shows its item on the map. The
 * lines are not buttons, whose role a tree item cannot take, and the arrow
 * keys are the tree's own (state/shortcuts.ts NAVIGATES).
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Icon } = await import("../../components/Icon.tsx");
const { WindowedList, drawnLines, heirOf, treePlaces, treeTarget } = await import("./OutlinerPanel.tsx");

function row(id: string, name: string): OutlineRow {
  return { key: `token:${id}`, group: "tokens", kind: "token", id, name, detail: "Monster, D5", mark: null, rect: { x: 0, y: 0, width: 1, height: 1 }, search: name.toLowerCase() };
}

const header = (group: "tokens" | "doors", count: number, folded = false): ListItem => ({ kind: "header", group, title: group === "tokens" ? "Creatures and objects" : "Doors", count, folded });
const line = (id: string, name: string): ListItem => ({ kind: "row", row: row(id, name) });

const ITEMS: ListItem[] = [header("tokens", 2), line("g1", "Goblin"), line("g2", "Goblin Boss"), header("doors", 1), line("d1", "Door")];

describe("the outliner's tree", () => {
  test("every line is a tree item with its level, place and size, and no line is a button", () => {
    const markup = renderToStaticMarkup(createElement(WindowedList, { items: ITEMS, onPick: () => {}, onToggle: () => {}, description: "24 by 16 squares." }));
    assert.match(markup, /<div role="tree" aria-label="Everything on the scene" aria-describedby="[^"]+"/);
    assert.match(markup, />24 by 16 squares\.</, "the frame sentence is the tree's description");
    const lines = [...markup.matchAll(/<div role="treeitem"([^>]*)>/g)].map((m) => m[1] ?? "");
    assert.equal(lines.length, 5);
    const place = (attrs: string) => [/aria-level="(\d)"/.exec(attrs)?.[1], /aria-posinset="(\d+)"/.exec(attrs)?.[1], /aria-setsize="(\d+)"/.exec(attrs)?.[1]];
    assert.deepEqual(lines.map(place), [["1", "1", "2"], ["2", "1", "2"], ["2", "2", "2"], ["1", "2", "2"], ["2", "1", "1"]]);
    assert.deepEqual(lines.map((a) => /tabindex="(-?\d)"/.exec(a)?.[1]), ["0", "-1", "-1", "-1", "-1"], "one Tab stop, the first line until another is focused");
    assert.deepEqual(lines.map((a) => /aria-expanded="(\w+)"/.exec(a)?.[1]), ["true", undefined, undefined, "true", undefined]);
    assert.doesNotMatch(markup, /<button/);
    assert.deepEqual(lines.map((a) => /[";]height:([^;"]+)/.exec(a)?.[1]), lines.map(() => "56px"), "each line is one slot tall, never the list's height");
    assert.match(markup, /title="Show Goblin Boss on the map"/);
  });

  test("a group's arrow points down while it is folded and up while it is open, never to the side, which means elsewhere", () => {
    const arrow = (folded: boolean) => /<svg[\s\S]*?<\/svg>/.exec(renderToStaticMarkup(createElement(WindowedList, { items: [header("tokens", 2, folded)], onPick: () => {}, onToggle: () => {} })))?.[0];
    const drawn = (name: "chevronDown" | "chevronUp") => renderToStaticMarkup(createElement(Icon, { name }));
    assert.equal(arrow(true), drawn("chevronDown"));
    assert.equal(arrow(false), drawn("chevronUp"));
  });

  test("a player's tree has its own name", () => {
    const markup = renderToStaticMarkup(createElement(WindowedList, { items: ITEMS, onPick: () => {}, onToggle: () => {}, label: "Creatures and objects on the scene" }));
    assert.match(markup, /^<div role="tree" aria-label="Creatures and objects on the scene"/);
  });

  test("an Other floors row carries its creature's id for the floors tests, and no other row does", () => {
    const other: OutlineRow = { ...row("imp", "Imp"), group: "other", detail: "E5 on Upper floor", floor: "up", floorRank: 1 };
    const items: ListItem[] = [{ kind: "row", row: row("g1", "Goblin") }, { kind: "row", row: other }];
    const markup = renderToStaticMarkup(createElement(WindowedList, { items, onPick: () => {}, onToggle: () => {} }));
    assert.deepEqual([...markup.matchAll(/data-other-floor="([^"]*)"/g)].map((m) => m[1]), ["imp"]);
  });

  test("places count groups among groups and rows within their group, folded groups with no rows", () => {
    assert.deepEqual(
      treePlaces([header("tokens", 40, true), header("doors", 1), line("d1", "Door")]),
      [
        { level: 1, pos: 1, size: 2 },
        { level: 1, pos: 2, size: 2 },
        { level: 2, pos: 1, size: 1 },
      ],
    );
  });
});

describe("the tree's keys", () => {
  const go = (at: number, key: string) => treeTarget(ITEMS, at, key);

  test("Up and Down move one line, Home and End go to the first and last, and none goes past an end", () => {
    assert.deepEqual(go(1, "ArrowDown"), { go: 2 });
    assert.deepEqual(go(1, "ArrowUp"), { go: 0 });
    assert.deepEqual(go(0, "ArrowUp"), { go: 0 });
    assert.deepEqual(go(4, "ArrowDown"), { go: 4 });
    assert.deepEqual(go(2, "Home"), { go: 0 });
    assert.deepEqual(go(2, "End"), { go: 4 });
  });

  test("Right opens a folded group or goes into an open one, and does nothing on a row", () => {
    assert.deepEqual(treeTarget([header("tokens", 2, true), header("doors", 1)], 0, "ArrowRight"), { toggle: 0 });
    assert.deepEqual(go(0, "ArrowRight"), { go: 1 });
    assert.equal(go(1, "ArrowRight"), null);
  });

  test("Left goes from a row to its group, folds an open group, and does nothing on a folded one", () => {
    assert.deepEqual(go(2, "ArrowLeft"), { go: 0 });
    assert.deepEqual(go(4, "ArrowLeft"), { go: 3 });
    assert.deepEqual(go(0, "ArrowLeft"), { toggle: 0 });
    assert.equal(treeTarget([header("tokens", 2, true)], 0, "ArrowLeft"), null);
  });

  test("other keys and an empty tree leave the keys alone", () => {
    assert.equal(go(1, "a"), null);
    assert.equal(go(1, "PageDown"), null);
    assert.equal(treeTarget([], 0, "ArrowDown"), null);
  });
});

describe("the focused line leaves the list", () => {
  const without = (...ids: string[]) => ITEMS.filter((i) => !ids.includes(i.kind === "header" ? `h:${i.group}` : i.row.id));

  test("focus goes to the line now at its place, else the last one", () => {
    assert.equal(heirOf(ITEMS, "r:token:g1", without("g1")), 1, "Goblin Boss, now where the goblin was");
    assert.equal(heirOf(ITEMS, "r:token:g2", without("g2")), 2, "the next group's line");
    assert.equal(heirOf(ITEMS, "r:token:d1", without("d1")), 3, "the last line");
    assert.equal(heirOf(ITEMS, "r:token:g1", []), -1);
  });

  test("lines above that went in the same moment do not push it down", () => {
    assert.equal(heirOf(ITEMS, "r:token:g2", without("h:tokens", "g1", "g2")), 0);
    assert.equal(heirOf(ITEMS, "r:token:d1", [header("tokens", 1), line("g2", "Goblin Boss"), line("g3", "Orc")]), 2);
  });
});

describe("the lines drawn", () => {
  test("a list that shrank under an old window draws only the lines it has", () => {
    assert.deepEqual(drawnLines({ start: 0, end: 40 }, 0, 3), [0, 1, 2]);
    assert.deepEqual(drawnLines({ start: 25, end: 40 }, 0, 3), [0], "a window wholly past the end still draws the Tab stop");
    assert.deepEqual(drawnLines({ start: 0, end: 40 }, 0, 0), []);
  });

  test("the Tab stop's line stays drawn, in order, when the window has left it", () => {
    assert.deepEqual(drawnLines({ start: 10, end: 13 }, 2, 60), [2, 10, 11, 12]);
    assert.deepEqual(drawnLines({ start: 10, end: 13 }, 50, 60), [10, 11, 12, 50]);
    assert.deepEqual(drawnLines({ start: 10, end: 13 }, 11, 60), [10, 11, 12]);
  });
});
