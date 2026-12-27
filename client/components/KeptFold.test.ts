import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement, useState } = await import("react");
const { live, LiveNode } = await import("./testing/live.ts");
const { KeptFold } = await import("./KeptFold.tsx");
const { useFoldMark } = await import("./foldMark.ts");
const { ErrorText } = await import("./Field.tsx");
const { Type } = await import("./kinds/index.ts");

Object.assign(globalThis, { HTMLElement: LiveNode, document: { activeElement: null, body: null, querySelectorAll: () => [] } });

/** A count that only its Apply sends, as Square count's do. */
function Count() {
  const [text, setText] = useState("");
  useFoldMark(text === "" ? null : "Count not applied");
  return createElement("input", { value: text, onChange: (e: { target: { value: string } }) => setText(e.target.value) });
}

/** A fold with a value and the count, and whatever a test adds. */
function fold(...inside: ReturnType<typeof createElement>[]) {
  const Page = (props: { inside: typeof inside }) => {
    const [open, setOpen] = useState(true);
    return createElement(KeptFold, { title: "Grid", value: "Squares, 80 px", open, onToggle: () => setOpen(!open), children: [createElement(Count, { key: "count" }), ...props.inside] });
  };
  const at = live(createElement(Page, { inside }));
  const line = () => at.page.body.all().find((n) => n.type === "button")!;
  return {
    ...at,
    /** What the line shows, its name first. */
    says: () => line().shown,
    tap: () => at.click(line(), 1),
    field: () => at.page.body.all().find((n) => n.type === "input")!,
    show: (...next: typeof inside) => at.show(createElement(Page, { inside: next })),
  };
}

describe("a fold that stays mounted", () => {
  test("says its value while it is shut, and its name alone while it is open", () => {
    const f = fold();
    assert.equal(f.says(), "Grid");
    f.tap();
    assert.equal(f.says(), "GridSquares, 80 px");
    f.unmount();
  });

  test("keeps what is typed in it while it is shut, and says so in place of its value until it is applied", () => {
    const f = fold();
    f.type(f.field(), "12");
    f.tap();
    assert.equal(f.says(), "GridCount not applied");
    assert.equal(f.field().props.value, "12");
    f.type(f.field(), "");
    assert.equal(f.says(), "GridSquares, 80 px");
    f.unmount();
  });

  test("says an error in it, a field's own or a line's, whole, beside what else waits, and drops it with what said it", () => {
    const f = fold(createElement(ErrorText, { key: "e", children: "That file is no image." }));
    f.tap();
    assert.equal(f.says(), "GridThat file is no image.");
    f.show(createElement(Type, { key: "t", label: "Floor name", value: "Attic", error: "Two floors have that name.", onChange() {} }));
    assert.equal(f.says(), "GridTwo floors have that name.");
    f.type(f.field(), "12");
    assert.equal(f.says(), "GridTwo floors have that name. · Count not applied");
    f.type(f.field(), "");
    f.show();
    assert.equal(f.says(), "GridSquares, 80 px");
    f.unmount();
  });
});
