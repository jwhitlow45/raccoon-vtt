import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

/*
 * A tab that drew its icon alone first took its panel's title as its
 * `aria-label`, which replaced the badge's hidden words: "Chat 2 unread" was
 * read as "Chat" (ICONS2-ASTRA-03). A tab's name is its drawn title and then
 * the badge, whether the title stands beside its icon or under it.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { PanelTab } = await import("./SideTabs.tsx");
const { LOOKS } = await import("../components/kinds/look.ts");
const { theme } = await import("../lib/theme.ts");
const { Badge } = await import("./RoomChrome.tsx");
const { panelById } = await import("../features/panels.ts");

/** The words a screen reader reads as the tab's name: its text, less what is hidden from it. */
function spokenName(markup: string): string {
  const tab = /<button[^>]*role="tab"[^>]*>([\s\S]*)<\/button>/.exec(markup)?.[1] ?? "";
  let text = tab;
  // Innermost first, so a hidden span inside a hidden span goes with it.
  for (let i = 0; i < 5; i++) text = text.replace(/<(span|svg)[^>]*aria-hidden="true"[^>]*>(?:(?!<\1)[\s\S])*?<\/\1>/g, "");
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tab(id: string, stacked: boolean, count: number, label?: string, chosen = false): string {
  const panel = panelById(id);
  assert.ok(panel);
  return renderToStaticMarkup(
    createElement(PanelTab, {
      panel,
      stacked,
      tabRef: undefined,
      id: `tab-${id}`,
      chosen,
      controls: undefined,
      describedBy: undefined,
      stop: false,
      index: 0,
      onClick: () => {},
      style: {},
      children: createElement(Badge, { count, corner: true, ...(label ? { label } : null) }),
    }),
  );
}

describe("a panel's tab, its icon over its name", () => {
  test("keeps the badge's unread count in its name, as the tab with its name beside the icon does", () => {
    const over = tab("log", true, 2);
    assert.doesNotMatch(over, /aria-label=/, "no label that would replace the badge's words");
    assert.equal(spokenName(over), "Chat 2 unread");
    assert.equal(spokenName(tab("log", false, 2)), "Chat 2 unread");
  });

  test("keeps a badge's own label in its name", () => {
    assert.equal(spokenName(tab("dm", true, 1, "1 upload waiting")), "DM 1 upload waiting");
  });

  test("shows its title, so it has no tooltip and no hidden copy of it", () => {
    for (const stacked of [true, false]) {
      const markup = tab("tracker", stacked, 0);
      assert.equal(spokenName(markup), "Initiative");
      assert.equal(markup.match(/Initiative/g)?.length, 1);
      assert.doesNotMatch(markup, /tooltip|title=|clip-path/);
    }
  });
});

describe("a panel's tab, open or not", () => {
  /** The tab's own box, without what it holds. */
  const box = (stacked: boolean, chosen: boolean) => /<button[^>]*>/.exec(tab("log", stacked, 0, undefined, chosen))![0];

  test("the open one has the text's color and the accent line under its icon and name, as a SwitchView's has, and nothing around it", () => {
    for (const stacked of [true, false]) {
      const open = box(stacked, true);
      assert.match(open, /data-kind="view"[^>]*data-chosen=""/);
      assert.ok(open.includes(`;color:${theme.color.text};box-shadow:${LOOKS.view.chosen.boxShadow};`), open);
      assert.match(open, /border-radius:0;/);
      assert.match(open, /background-color:transparent;border-color:transparent;/);
      assert.doesNotMatch(tab("log", stacked, 0, undefined, true), new RegExp(`(?:border|background|[^-]color)[^;"]*${theme.color.accent.replace(/[()]/g, "\\$&")}`), "the accent is the line's alone");
    }
  });

  test("another is quiet, with no line, and no tab changes its size as it opens", () => {
    const size = (tag: string) => tag.match(/(?:min-height|min-width|padding-block|padding-inline|border-width|font-size|font-weight):[^;"]+/g)!.join(";");
    for (const stacked of [true, false]) {
      const rest = box(stacked, false);
      assert.ok(rest.includes(`;color:${theme.color.textMuted};`), rest);
      assert.doesNotMatch(rest, /box-shadow|data-chosen/);
      assert.equal(size(rest), size(box(stacked, true)));
      assert.match(size(rest), /^min-height:44px;min-width:44px;padding-block:0;/);
    }
  });
});
