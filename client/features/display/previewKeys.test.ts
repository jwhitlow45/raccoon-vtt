import { page, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { previewKey, type KeyPlace } from "./logic.ts";
import { dialogAbove, keyPlace, openDialogs } from "./previewKeys.ts";

/* Whose a key is while the DM views the room as the TV (docs/design/design-v1-audience-previews.md 8, D-261222-374). */

const KEYS = ["Enter", " ", "ArrowDown", "PageDown", "m", "Escape"];
const PLACES: readonly KeyPlace[] = ["page", "nowhere", "elsewhere"];

describe("whose a key is in View as the TV", () => {
  test("a key in the page or on nothing is the TV's, and one on the banner is the banner's, so Enter and Space press Exit", () => {
    for (const menu of [false, true]) {
      for (const key of KEYS.filter((k) => k !== "Escape")) {
        assert.equal(previewKey({ place: "page", menu, above: false, key }), "page", key);
        assert.equal(previewKey({ place: "nowhere", menu, above: false, key }), "page", key);
        assert.equal(previewKey({ place: "elsewhere", menu, above: false, key }), null, key);
      }
    }
  });

  test("Escape closes the open menu from anywhere, the banner too, and otherwise leaves the preview", () => {
    for (const place of PLACES) {
      assert.equal(previewKey({ place, menu: true, above: false, key: "Escape" }), "closeMenu", place);
      assert.equal(previewKey({ place, menu: false, above: false, key: "Escape" }), null, place);
    }
  });

  test("while a dialog of the DM's own is over the preview no key is the TV's, nor one that fell to the page's body", () => {
    for (const place of PLACES) for (const menu of [false, true]) for (const key of KEYS) assert.equal(previewKey({ place, menu, above: true, key }), null, `${place} ${key}`);
  });
});

describe("what the page around the preview says of a key", () => {
  afterEach(() => {
    for (const el of [...page.body.children]) page.body.removeChild(el);
  });
  /** An element in the page, or in `within`. */
  const stand = (tag: string, attributes: Record<string, string> = {}, within: PageElement = page.body): PageElement => {
    const el = page.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    within.appendChild(el);
    return el;
  };
  const modal = (attributes: Record<string, string> = {}, within?: PageElement) => stand("dialog", { "aria-modal": "true", ...attributes }, within);
  const el = (node: PageElement) => node as unknown as Element;

  test("a modal that opens later is over the preview: the X-card, or what players remember", () => {
    const under = openDialogs();
    const preview = modal();
    assert.equal(dialogAbove(el(preview), under), false, "the preview is not over itself");
    modal();
    assert.equal(dialogAbove(el(preview), under), true);
  });

  test("one open before the preview is under it, also a sheet beside the map that turns modal as a tablet turns", () => {
    modal();
    const beside = [stand("dialog", { open: "", "data-rvtt-sheet": "" }), stand("dialog", { open: "" })];
    const under = openDialogs();
    assert.equal(under.size, 3);
    const preview = modal();
    for (const d of beside) d.setAttribute("aria-modal", "true");
    assert.equal(dialogAbove(el(preview), under), false);
  });

  test("a panel's sheet that opens later is never over it, and neither is a dialog inside it", () => {
    const preview = modal();
    modal({}, preview);
    modal({ "data-rvtt-sheet": "" });
    assert.equal(dialogAbove(el(preview), new Set()), false);
  });

  test("a key is pressed in the page, on nothing, or elsewhere", () => {
    const preview = modal();
    const tv = stand("div", {}, preview);
    const exit = stand("button", {}, preview);
    const button = stand("button", {}, tv);
    const at = (target: PageElement) => keyPlace(target as unknown as EventTarget, el(tv), el(preview));
    assert.deepEqual([at(button), at(tv), at(preview), at(page.body), at(exit)], ["page", "page", "nowhere", "nowhere", "elsewhere"]);
  });
});
