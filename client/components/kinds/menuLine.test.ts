import "../testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MenuDeed } from "./menuLine.tsx";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { menuLine } = await import("./menuLine.tsx");
const { LOOKS } = await import("./look.ts");

const draw = (it: MenuDeed, at?: { off?: boolean; armed?: boolean }) => {
  const line = menuLine(it, at);
  return { ...line, markup: renderToStaticMarkup(createElement("div", null, line.words)) };
};
/** Every face it holds, seen or kept for its room, in no order. */
const faces = (markup: string) => [...markup.matchAll(/data-words=""[^>]*>([^<]*)</g)].map((m) => m[1]).sort();
/** The one face that is seen. */
const seen = (markup: string) => markup.match(/data-words=""[^>]*>([^<]*)</)![1];

describe("a line of a menu", () => {
  test("wears its kind's look, in regular letters, and starts its words where the menu's other rows do", () => {
    for (const [kind, look] of [["act", LOOKS.actLine], ["remove", LOOKS.removeLine]] as const) {
      const { style, marks } = draw({ kind, title: "Duplicate" });
      assert.equal(marks["data-kind"], `${kind}Line`);
      assert.equal(style.color, look.rest.color);
      assert.equal(style.fontWeight, 400);
      assert.equal(style.paddingInline, 12);
    }
    assert.equal(draw({ kind: "act", title: "Duplicate" }, { off: true }).marks["data-taps"], undefined, "a mouse changes nothing on what is off");
  });

  test("a remove that asks in place keeps its question's room, and only that one", () => {
    const rest = draw({ kind: "remove", title: "Delete" });
    const armed = draw({ kind: "remove", title: "Delete" }, { armed: true });
    assert.deepEqual([seen(rest.markup), seen(armed.markup)], ["Delete", "Delete?"]);
    assert.ok(faces(rest.markup).includes("Delete?") && faces(armed.markup).includes("Delete"));
    assert.notEqual(armed.style.backgroundColor, rest.style.backgroundColor);
    assert.deepEqual(faces(draw({ kind: "remove", title: "Delete", asks: "step" }).markup), ["Delete\u2026"]);
    assert.deepEqual(faces(draw({ kind: "remove", title: "Delete", asks: "undo" }).markup), ["Delete"]);
    assert.deepEqual(faces(draw({ kind: "act", title: "Duplicate" }).markup), ["Duplicate"]);
  });
});
