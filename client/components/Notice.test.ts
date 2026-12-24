import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Drawn } from "../features/party/table.testutil.ts";

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Notice } = await import("./Notice.tsx");

/*
 * What each compact notice bounds to the room over the toolbar, cut short
 * and opened with More. Where its parts then stand is measured in the
 * browser (e2e/fe-announce.e2e.ts fa-4i, e2e/fe-arrival.e2e.ts
 * fe10arrival-10).
 */

type Props = Parameters<typeof Notice>[0];

/** The notice as a page draws it, after a press on More where `opened`. */
function draw(props: Omit<Props, "children">, opened: boolean): string {
  let left = opened;
  const toggle = (node: unknown): Drawn | undefined => {
    if (Array.isArray(node)) return node.map(toggle).find(Boolean);
    const el = node as Drawn | null;
    if (el === null || typeof el !== "object" || !el.props) return undefined;
    return "expanded" in el.props ? el : toggle(el.props.children);
  };
  return renderToStaticMarkup(
    createElement(function Stepped() {
      const [n, again] = useState(0);
      const tree = Notice({ ...props, compact: true, children: "the rest" });
      if (left) {
        left = false;
        (toggle(tree)!.props.onClick as () => void)();
        again(n + 1);
      }
      return tree;
    }),
  );
}

const action = createElement("button", { id: "act" }, "Act");
/** The style of the element that holds what `inside` names right after its tag. */
const styleOf = (html: string, inside: string) => new RegExp(`<div style="([^"]*)">${inside}`).exec(html)?.[1] ?? assert.fail(`no ${inside} in ${html}`);

describe("a compact notice in the room over the toolbar", () => {
  test("one with a lead caps its words by one row of buttons, More with the action", () => {
    const html = draw({ wraps: true, lead: "Thistle is dying.", action }, true);
    assert.match(styleOf(html, "<strong>"), /max-height:max\(2\.8em, calc\(var\(--rvtt-notice-room, 100vh\) - 62px\)\);overflow-y:auto/);
    assert.equal(html.match(/max-height/g)?.length, 1, "one scroller");
    assert.match(html, />Less<\/button><button id="act"/, "Less and the action are neighbors");
  });

  test("one that wraps with no lead is bounded whole, cut and opened, More beside its words", () => {
    for (const opened of [false, true]) {
      const html = draw({ wraps: true, action }, opened);
      assert.match(html, /^<div style="[^"]*max-height:max\(54px, var\(--rvtt-notice-room, 100vh\)\);overflow-y:auto"/);
      assert.equal(html.match(/max-height/g)?.length, 1, "one scroller");
      assert.match(html, new RegExp(`>${opened ? "Less" : "More"}</button></div><div style="[^"]*"><button id="act"`), "the action has a group of its own");
      assert.equal(/-webkit-line-clamp:2/.test(styleOf(html, "the rest")), !opened);
      assert.match(html, /^<div style="[^"]*" data-notice-rows="">/, "an upright sheet leaves its row of buttons their room");
    }
    assert.doesNotMatch(draw({ wraps: true, lead: "Thistle is dying.", action }, false), /data-notice-rows/, "a lead's buttons stand beside it");
  });
});
