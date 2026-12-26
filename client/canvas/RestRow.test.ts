import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { createElement } from "react";
import { live, LiveNode } from "../components/testing/live.ts";
import type { RestItem } from "./RestRow.tsx";

const { RestRow } = await import("./RestRow.tsx");

/** The row's width and each candidate's, which the bare tree of a live test has none of. */
let row = 0;
const WIDTHS: Record<string, number> = { mode: 180, conditions: 100 };
const own = { all: LiveNode.prototype.querySelectorAll, box: LiveNode.prototype.getBoundingClientRect };
const box = (width: number) => ({ left: 0, right: width, top: 0, bottom: 44, width, height: 44 });
LiveNode.prototype.querySelectorAll = function (this: LiveNode) {
  return this.children.map((el) => Object.assign(el, { dataset: { restItem: el.getAttribute("data-rest-item") } }));
};
LiveNode.prototype.getBoundingClientRect = function (this: LiveNode) {
  const id = this.getAttribute("data-rest-item");
  return box(id === null ? row : WIDTHS[id]!);
};
after(() => {
  LiveNode.prototype.querySelectorAll = own.all;
  LiveNode.prototype.getBoundingClientRect = own.box;
});

describe("what the bar hears of its quick row (RestRow's onFit)", () => {
  const item = (id: string): RestItem => ({ id, node: createElement("button", null, id) });

  test("a strip that comes back with less room than before the bar opened says that Conditions is out, so the scrolling strip draws it below", () => {
    const heard: string[] = [];
    const resting = () => createElement(RestRow, { items: [item("mode"), item("conditions")], onFit: (shown) => heard.push(shown.join(" ")) });
    row = 420;
    const page = live(resting());
    assert.deepEqual(heard, ["mode conditions"]);

    // The open bar's row holds the entry alone, and nobody listens.
    page.show(createElement(RestRow, { items: [item("mode")] }));
    assert.deepEqual(heard, ["mode conditions"]);

    row = 340;
    page.show(resting());
    assert.equal(heard.at(-1), "mode");
  });

  test("a strip that comes back as it was says nothing, so the header never offers Conditions again for a moment and takes the focus with it", () => {
    const heard: string[] = [];
    const resting = () => createElement(RestRow, { items: [item("mode"), item("conditions")], onFit: (shown) => heard.push(shown.join(" ")) });
    row = 420;
    const page = live(resting());
    page.show(createElement(RestRow, { items: [item("mode")] }));
    page.show(resting());
    assert.deepEqual(heard, ["mode conditions"]);
  });
});
