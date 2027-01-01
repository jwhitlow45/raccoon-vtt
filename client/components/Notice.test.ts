import "./testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { Drawn } from "../features/party/table.testutil.ts";

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { live } = await import("./testing/live.ts");
const { INK_UNDER_MORE, Notice, NOTICE_ROOM, noticeScroll, showInSheet } = await import("./Notice.tsx");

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
    return "more" in el.props ? el : toggle(el.props.children);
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
    assert.match(html, />Less<svg.*?<\/svg><\/button><button id="act"/, "Less and the action are neighbors");
  });

  test("in every tone More takes the notice's own ink under a mouse and a press, over a part of it, and never the page's raised fill", () => {
    for (const tone of ["info", "warning", "danger", "highlight"] as const) {
      for (const opened of [false, true]) {
        const more = new RegExp(`<button[^>]*style="([^"]*)"[^>]*>${opened ? "Less" : "More"}<`).exec(draw({ tone }, opened))?.[1] ?? assert.fail(`no button in a ${tone} notice`);
        assert.match(more, /(?:^|;)color:inherit/);
        for (const on of ["hover", "press"]) {
          assert.ok(more.includes(`--kind-${on}-words:inherit`), more);
          assert.ok(more.includes(`--kind-${on}-fill:color-mix(in srgb, currentColor ${INK_UNDER_MORE}%, transparent)`), more);
        }
      }
    }
  });

  test("one that wraps with no lead is bounded whole, cut and opened, More beside its words", () => {
    for (const opened of [false, true]) {
      const html = draw({ wraps: true, action }, opened);
      assert.match(html, /^<div style="[^"]*max-height:max\(54px, var\(--rvtt-notice-room, 100vh\)\);overflow-y:auto"/);
      assert.equal(html.match(/max-height/g)?.length, 1, "one scroller");
      assert.match(html, new RegExp(`>${opened ? "Less" : "More"}<svg.*?</svg></button></div><div style="[^"]*"><button id="act"`), "the action has a group of its own");
      assert.equal(/-webkit-line-clamp:2/.test(styleOf(html, "the rest")), !opened);
      assert.match(html, /^<div style="[^"]*"(?: data-rvtt-notice-opened="")? data-notice-rows="">/, "an upright sheet leaves its row of buttons their room");
    }
    assert.doesNotMatch(draw({ wraps: true, lead: "Thistle is dying.", action }, false), /data-notice-rows/, "a lead's buttons stand beside it");
  });
});

test("the notices' box in a sheet scrolls to a notice's top where any of it is out of view, and not otherwise", () => {
  const box = { top: 100, bottom: 180 };
  assert.equal(noticeScroll({ top: 100, bottom: 180 }, box), 0);
  assert.equal(noticeScroll({ top: 120, bottom: 170 }, box), 0);
  assert.equal(noticeScroll({ top: 99.5, bottom: 180.6 }, box), 0, "a part of a px is no scroll");
  assert.equal(noticeScroll({ top: 60, bottom: 160 }, box), -40, "scrolled past its first words");
  assert.equal(noticeScroll({ top: 150, bottom: 210 }, box), 50, "under the foot");
  assert.equal(noticeScroll({ top: 110, bottom: 300 }, box), 10, "too high for the box: its first words");
});

test("the scroll is in the box's own px at any interface size, and a notice over the map scrolls nothing", () => {
  const show = (zoom: number | undefined, inSheet = true) => {
    const box = { scrollTop: 100, currentCSSZoom: zoom, getBoundingClientRect: () => ({ top: 100, bottom: 180 }) };
    showInSheet({ closest: () => (inSheet ? box : null), getBoundingClientRect: () => ({ top: 74, bottom: 160 }) } as unknown as HTMLElement);
    return box.scrollTop;
  };
  assert.equal(show(1.3), 80);
  assert.equal(show(undefined), 74, "a browser that gives no zoom");
  assert.equal(show(1.3, false), 100);
  assert.doesNotThrow(() => showInSheet(null));
});

test("More shows a notice from its first line where another notice stands over it in the sheet", () => {
  const page = live(createElement("div", { "data-rvtt-modal-notices": "" }, createElement(Notice, { compact: true, children: "the rest" })));
  const box = page.page.body.children[0]!;
  const notice = box.children[0]!;
  const at = (top: number, bottom: number) => ({ getBoundingClientRect: () => ({ top, bottom }) });
  const scrolled = Object.assign(box, at(100, 250), { scrollTop: 0 });
  Object.assign(notice, at(180, 330));
  const press = (words: string) => page.click(notice.all().find((n) => n.type === "button" && n.words === words)!, 1000);
  press("More");
  assert.equal(scrolled.scrollTop, 80);
  press("Less");
  assert.equal(scrolled.scrollTop, 80, "Less scrolls nothing");
  page.unmount();
});

test("only an opened notice asks for more of the sheet, by the mark the stylesheet reads", () => {
  assert.doesNotMatch(draw({}, false), /data-rvtt-notice-opened/);
  assert.match(draw({}, true), /data-rvtt-notice-opened/);
  const css = readFileSync(new URL("../globals.css", import.meta.url), "utf8");
  const rule = (mark: string, cap: string) => css.indexOf(`[data-rvtt-modal-notices]${mark} {\n  max-height: var(${cap}, none);`);
  const caps = [rule("", "--rvtt-notices-cap"), rule(":has([data-notice-rows])", "--rvtt-notices-rows"), rule(":has([data-rvtt-notice-opened])", "--rvtt-notices-cap-opened")];
  assert.ok(caps[0]! >= 0 && caps[1]! > caps[0]! && caps[2]! > caps[1]!, `the most room last, since the last rule counts: ${caps}`);
  const slots = readFileSync(new URL("../pages/modalSlot.tsx", import.meta.url), "utf8");
  for (const name of ["--rvtt-notices-cap", "--rvtt-notices-rows", "--rvtt-notices-cap-opened"]) assert.ok(slots.includes(`"${name}"`), name);
  assert.equal(NOTICE_ROOM, "--rvtt-notice-room");
});
