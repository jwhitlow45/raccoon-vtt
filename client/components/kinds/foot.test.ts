import { PageElement, place, settled } from "../testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Foot } = await import("./ActionRow.tsx");

/** The sheet's body with and without the notice, and the foot, in px: the body is just high enough for the foot while no notice shows. A body that names a height has that. */
const PAGE = 300;
const NOTICE = 44;
const GAP = 8;
const FOOT = 85;

let connection = 0;
const height = (el: PageElement): number => {
  if (el.hasAttribute("data-pane-body")) return (Number(el.getAttribute("data-pane-body")) || PAGE) - (connection > 0 ? connection + GAP : 0);
  if (el.hasAttribute("data-foot")) return FOOT;
  return el.getAttribute("data-rvtt-modal-slot") === "connection" ? connection : 0;
};
for (const side of ["clientHeight", "offsetHeight"]) Object.defineProperty(PageElement.prototype, side, { configurable: true, get: function (this: PageElement) { return height(this); } });
let resized = () => {};
Object.assign(globalThis, {
  getComputedStyle: () => ({ rowGap: `${GAP}px`, paddingBottom: "0px" }),
  ResizeObserver: class {
    constructor(heard: () => void) {
      resized = heard;
    }
    observe() {}
    disconnect() {}
  },
});

test('a foot that stands in view on its sheet stands there under "Reconnecting…" too, though the notice leaves less than its 200 px', async () => {
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(
      "dialog",
      null,
      createElement("div", { "data-rvtt-modal-notices": "" }, createElement("div", { "data-rvtt-modal-slot": "connection" })),
      createElement("div", { "data-pane-body": "" }, createElement(Foot, { children: createElement("button", null, "Next") })),
    ),
  );
  await settled();
  const position = () => (at.root.querySelector("[data-foot]")!.style as unknown as { position?: string }).position;
  assert.equal(position(), "sticky");
  connection = NOTICE;
  resized();
  await settled();
  assert.equal(position(), "sticky");
  root.unmount();
  at.remove();
});

test("the foot of a card over the map stays in view with 88 px above it, its header and one row, where a page's goes to the end", async () => {
  connection = 0;
  const position = async (body: number, card: boolean) => {
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement("div", { "data-pane-body": String(body) }, createElement(Foot, { card, children: createElement("button", null, "Done") })));
    await settled();
    const stands = (at.root.querySelector("[data-foot]")!.style as unknown as { position?: string }).position ?? "";
    root.unmount();
    at.remove();
    return stands;
  };
  // The buttons with the 8 px of air a card gives them below.
  const row = FOOT + 8;
  assert.equal(await position(row + 88, true), "sticky");
  assert.equal(await position(row + 87, true), "", "with less room it would cover what it belongs to");
  assert.equal(await position(row + 88, false), "");
});
