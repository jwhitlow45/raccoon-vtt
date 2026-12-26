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
Object.defineProperty(PageElement.prototype, "scrollHeight", { configurable: true, get: function (this: PageElement) { return Number(this.getAttribute("data-long")) || height(this); } });
Object.defineProperty(PageElement.prototype, "scrollTop", { configurable: true, writable: true, value: 0 });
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

/** A page `body` px high whose content is `long`, with a Foot, and that Foot as it stands. */
async function footOf(body: number, card: boolean, long = body) {
  connection = 0;
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement("div", { "data-pane-body": String(body), "data-long": String(long) }, createElement("div", null, createElement(Foot, { card, children: createElement("button", null, "Done") }))));
  await settled();
  const page = at.root.querySelector("[data-pane-body]")!;
  const foot = at.root.querySelector("[data-foot]")!;
  return {
    stays: () => (foot.style as unknown as { position?: string }).position === "sticky",
    cue: () => foot.textContent!.includes("Scroll for more"),
    async scrollTo(top: number) {
      (page as unknown as { scrollTop: number }).scrollTop = top;
      page.dispatchEvent({ type: "scroll" } as never);
      await settled();
    },
    leave() {
      root.unmount();
      at.remove();
    },
  };
}

/** The buttons with the 8 px of air a card gives them below. */
const CARD_FOOT = FOOT + 8;

test("the foot of a card over the map stays in view with one row above it, where a page's goes to the end", async () => {
  for (const [body, card, stays] of [
    [CARD_FOOT + 44, true, true],
    [CARD_FOOT + 43, true, false],
    [CARD_FOOT + 44, false, false],
  ] as const) {
    const foot = await footOf(body, card);
    assert.equal(foot.stays(), stays, `${body} px, ${card ? "a card" : "a page"}`);
    foot.leave();
  }
});

test('a card says "Scroll for more" over its foot while rows wait below, until they are in view', async () => {
  const foot = await footOf(300, true, 500);
  assert.equal(foot.cue(), true);
  await foot.scrollTo(200);
  assert.equal(foot.cue(), false, "at its end");
  await foot.scrollTo(0);
  assert.equal(foot.cue(), true);
  await foot.scrollTo(177);
  assert.equal(foot.cue(), true, "more than half a row waits");
  foot.leave();

  for (const [why, body, card, long] of [
    ["all in view", 300, true, 300],
    ["the last row shows, all but its lower half", 300, true, 322],
    ["no room for a row over the cue", CARD_FOOT + 143, true, 500],
    ["a page, whose rows are cut or not", 300, false, 500],
  ] as const) {
    const other = await footOf(body, card, long);
    assert.equal(other.cue(), false, why);
    other.leave();
  }
});
