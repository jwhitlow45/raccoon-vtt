import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement, isValidElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RowList, Row, RowChevron } = await import("./Row.tsx");
const { Icon } = await import("./Icon.tsx");
const { theme } = await import("../lib/theme.ts");

type Element = { key: string | null; props: { children: unknown } };

/** The list's items, as RowList returns them: each item's key and the key of the row inside it. */
function items(rows: string[]): { item: string | null; row: string | null }[] {
  const list = RowList({ children: rows.map((id) => createElement(Row, { key: id, title: id })) }) as unknown as Element;
  const lis = list.props.children as Element[];
  return lis.map((li) => ({ item: li.key, row: isValidElement(li.props.children) ? (li.props.children as Element).key : null }));
}

describe("RowList", () => {
  test("each item takes its row's key, so a row moves with its item when the list reorders", () => {
    const before = items(["a", "b", "c"]);
    const after = items(["c", "a", "b"]);
    for (const { item, row } of [...before, ...after]) assert.equal(item, row, "an item and its row share one key");
    const itemOf = (list: typeof before, row: string) => list.find((x) => x.row?.endsWith(row))?.item;
    for (const id of ["a", "b", "c"]) assert.equal(itemOf(after, id), itemOf(before, id), `row ${id} keeps its item`);
  });

  test("a row inserted at the top leaves the others' items as they were", () => {
    const before = items(["a", "b"]);
    const after = items(["z", "a", "b"]);
    assert.deepEqual(after.slice(1), before);
  });
});

describe("rows split by lines (lineAbove)", () => {
  /*
   * A zoomed border is rounded down to a whole pixel, so a first row with
   * no border stood 2 px shorter than its kin at 200% (docs/design/design-v1-interface-sizes.md).
   */
  test("every row draws the line's border, the first one clear, so rows of a kind keep one height at every zoom", () => {
    const html = renderToStaticMarkup(createElement(RowList, { children: ["a", "b", "c"].map((id) => createElement(Row, { key: id, title: id })) }));
    const tops = [...html.matchAll(/<li style="([^"]*)">/g)].map((m) => /border-top:([^;"]*)/.exec(m[1]!)?.[1]);
    const line = `${theme.line.border}px solid`;
    assert.deepEqual(tops, [`${line} transparent`, `${line} ${theme.color.border}`, `${line} ${theme.color.border}`]);
  });
});

describe("a row whose words come first", () => {
  const html = (wordsFirst: boolean) => renderToStaticMarkup(createElement(Row, { title: "Constantine (you)", detail: "Player · Online", trailing: createElement("button", null, "Color"), wordsFirst }));

  test("cuts neither line and breaks no word that a line can hold, and what ends the row goes under them where the longest word has no room", () => {
    const out = html(true);
    assert.doesNotMatch(out, /ellipsis|nowrap|overflow-wrap:anywhere/);
    assert.equal(out.match(/overflow-wrap:break-word/g)?.length, 2);
    // Asked for as the longest word's width, so the row wraps by that and not by the whole name.
    assert.match(out, /^<div style="[^"]*flex-wrap:wrap[^>]*><span style="flex:1 1 auto;width:min-content;/);
    assert.match(out, /margin-inline-start:auto[^>]*><button>Color/);
  });

  test("a name of one word longer than the row asks its panel for no more width, so it breaks in the row", () => {
    assert.match(html(true), /^<div style="[^"]*contain:inline-size/);
  });

  test("any other row keeps its end beside a title cut with dots", () => {
    const out = html(false);
    assert.equal(out.match(/text-overflow:ellipsis/g)?.length, 2);
    assert.doesNotMatch(out, /flex-wrap|min-content|margin-inline-start|contain:/);
  });
});

describe("a row whose detail is told in full (docs/design/design-v1-resync.md 3.3)", () => {
  const summary = "3: Wisdom 16, D&D Beyond says 18, and 2 more";
  const html = (fullDetail: boolean) => renderToStaticMarkup(createElement(Row, { title: "Ability scores", detail: summary, expanded: false, fullDetail, onClick() {} }));

  test("is named by its title alone, and described by its detail, which wraps and is never cut", () => {
    const out = html(true);
    const labelled = /aria-labelledby="([^"]+)"/.exec(out)?.[1];
    const described = /aria-describedby="([^"]+)"/.exec(out)?.[1];
    assert.ok(labelled && described);
    assert.match(out, new RegExp(`<span id="${labelled}"[^>]*>Ability scores</span>`));
    assert.match(out, new RegExp(`<span id="${described}"[^>]*>${summary.replace("&", "&amp;")}</span>`));
    assert.match(out, /overflow-wrap:anywhere/);
    assert.doesNotMatch(out.slice(out.indexOf(`id="${described}"`)), /^[^>]*text-overflow:ellipsis/);
    assert.match(out, /aria-expanded="false"/);
  });

  test("a row without it keeps today's name, its whole text, and cuts its detail to one line", () => {
    const out = html(false);
    assert.doesNotMatch(out, /aria-labelledby|aria-describedby/);
    assert.match(out, /text-overflow:ellipsis/);
  });
});

describe("a row's options for lists of actions (docs/design/design-v1-look-pass-2.md 2.5)", () => {
  const title = "Get on Treasure chest";
  const titleStyle = (out: string) => /<span[^>]*style="([^"]*)"[^>]*>Get on Treasure chest<\/span>/.exec(out)?.[1] ?? "";

  test("wrapTitle wraps the title, never cutting it, and keeps the button named by its words", () => {
    const wrapped = renderToStaticMarkup(createElement(Row, { title, wrapTitle: true, onClick() {} }));
    assert.match(titleStyle(wrapped), /overflow-wrap:anywhere/);
    assert.doesNotMatch(titleStyle(wrapped), /white-space:nowrap|text-overflow:ellipsis/);
    assert.doesNotMatch(wrapped, /aria-label|aria-labelledby/, "named by its own text, as before");
    assert.match(wrapped, /<button[^>]*>.*Get on Treasure chest/);
    const cut = renderToStaticMarkup(createElement(Row, { title, onClick() {} }));
    assert.match(titleStyle(cut), /white-space:nowrap/, "a row without it cuts its title to one line");
  });

  test("wrapDetail wraps the detail, never cutting it, and keeps it in the button's name", () => {
    const detail = "HP 20/20 · no player yet · in the party";
    const detailStyle = (out: string) => /<span[^>]*style="([^"]*)"[^>]*>HP 20\/20 · no player yet · in the party<\/span>/.exec(out)?.[1] ?? "";
    const wrapped = renderToStaticMarkup(createElement(Row, { title, detail, wrapDetail: true, onClick() {} }));
    assert.match(detailStyle(wrapped), /overflow-wrap:anywhere/);
    assert.doesNotMatch(detailStyle(wrapped), /white-space:nowrap|text-overflow:ellipsis/);
    assert.doesNotMatch(wrapped, /aria-label|aria-labelledby|aria-describedby/, "named by its own text, detail and all");
    const cut = renderToStaticMarkup(createElement(Row, { title, detail, onClick() {} }));
    assert.match(detailStyle(cut), /white-space:nowrap/, "a row without it cuts its detail to one line");
  });

  test("busy and data land on the row's button", () => {
    const out = renderToStaticMarkup(createElement(Row, { title, busy: true, data: { "data-attach-row": "" }, onClick() {} }));
    const button = /<button[^>]*>/.exec(out)?.[0] ?? "";
    assert.match(button, /aria-busy="true"/);
    assert.match(button, /data-attach-row=""/);
    const idle = /<button[^>]*>/.exec(renderToStaticMarkup(createElement(Row, { title, busy: false, onClick() {} })))?.[0] ?? "";
    assert.doesNotMatch(idle, /aria-busy/);
  });

  test("RowChevron is decoration, muted, and points down while open and right while folded", () => {
    const open = renderToStaticMarkup(createElement(RowChevron, { open: true }));
    const folded = renderToStaticMarkup(createElement(RowChevron, { open: false }));
    for (const out of [open, folded]) {
      assert.match(out, /^<svg aria-hidden="true"/);
      assert.match(out, /width="20"/, "md, as every unfolding row draws it");
    }
    assert.notEqual(open, folded);
    const chevron = (name: "chevronDown" | "chevronRight") => renderToStaticMarkup(createElement(Icon, { name, size: "md", style: { color: theme.color.textMuted } }));
    assert.equal(open, chevron("chevronDown"));
    assert.equal(folded, chevron("chevronRight"));
  });
});
