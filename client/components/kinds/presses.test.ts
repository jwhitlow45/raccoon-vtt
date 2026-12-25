import { assertFocus, page, place, pointer, press, settled, type, type PageInput } from "../testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactNode } from "react";

/* What a press on a control that is off tells its list, and what a Step's field tells the form around it. */

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Act, Step } = await import("./index.ts");
const { marks } = await import("./Type.tsx");
const { LOOKS } = await import("./look.ts");

const ended: (() => void)[] = [];
afterEach(() => {
  for (const end of ended.splice(0)) end();
});

async function drawn(node: ReactNode) {
  const at = place();
  const root = createRoot(at.root as never);
  ended.push(() => {
    root.unmount();
    at.remove();
  });
  root.render(node);
  await settled();
  return at.root;
}

test("a press on an Act that is off with a reason does nothing but tell its list to say why, by mouse and by key", async () => {
  for (const own of [{}, { icon: "edit", alone: "bare" }, { href: "/export" }] as const) {
    const told: string[] = [];
    const root = await drawn(h("form", { onSubmit: () => told.push("sent") }, h(Act, { ...own, why: "No uses left.", onWhy: () => told.push("why"), onClick: () => told.push("done"), children: "Use" })));
    const control = root.querySelector("href" in own ? "a" : "button")!;
    await pointer(control);
    assert.deepEqual(told, ["why"], JSON.stringify(own));
    if ("href" in own) continue;
    assertFocus(control, "it keeps the focus");
    await press("Enter");
    await press(" ");
    assert.deepEqual(told, ["why", "why", "why"], JSON.stringify(own));
  }
});

test("an Act that is on, busy or disabled has no reason to tell", async () => {
  for (const [own, expected] of [
    [{}, ["done"]],
    [{ busy: true, busyWords: "Saving" }, []],
    [{ why: "No uses left.", disabled: true }, []],
  ] as const) {
    const told: string[] = [];
    const root = await drawn(h(Act, { ...own, onWhy: () => told.push("why"), onClick: () => told.push("done"), children: "Use" }));
    await pointer(root.querySelector("button")!);
    assert.deepEqual(told, expected, JSON.stringify(own));
  }
});

test("a Step tells its form what is typed and not yet committed, and lets go of it with nothing pending", async () => {
  const pending: unknown[] = [];
  const saved: number[] = [];
  const root = await drawn(h(Step, { label: "Level", value: 5, min: 1, max: 20, onChange: (n: number) => saved.push(n), onPending: (n) => pending.push(n) }));
  const field = root.querySelector("input") as PageInput;
  await pointer(field);
  field.setSelectionRange(0, 1);
  await type("7");
  assert.equal(pending.at(-1), 7, JSON.stringify(pending));
  assert.deepEqual(saved, []);
  await press("Backspace");
  await type("5");
  assert.equal(pending.at(-1), undefined, "the number it has already is nothing to save");
});

test("Enter in a Step saves the number, and the focus stays in the field where the caller asks for that", async () => {
  for (const enterStays of [true, undefined]) {
    const saved: number[] = [];
    const root = await drawn(h(Step, { label: "Level", value: 5, min: 1, max: 20, onChange: (n: number) => saved.push(n), enterStays }));
    const field = root.querySelector("input") as PageInput;
    await pointer(field);
    field.setSelectionRange(0, 1);
    await type("7");
    await press("Enter");
    assert.deepEqual(saved, [7]);
    if (enterStays) assertFocus(field);
    else assert.ok(page.activeElement !== field, "it lets go");
  }
});

test("a field's edge under a mouse is the kind's, and one that is wrong or off keeps its own", () => {
  const hover = Object.values(LOOKS.type.hover ?? {});
  assert.ok(hover.length > 0);
  assert.ok(Object.values(marks(false, false).style).some((value) => hover.includes(value as never)), JSON.stringify(marks(false, false)));
  assert.ok("data-taps" in marks(false, false));
  for (const own of [marks(true, false), marks(false, true)]) assert.ok(!("data-taps" in own) || own["data-taps"] === undefined, JSON.stringify(own));
});
