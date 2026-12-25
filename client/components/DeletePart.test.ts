import "./testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createElement } = await import("react");
const { live, LiveNode } = await import("./testing/live.ts");
const { DeletePart } = await import("./DeletePart.tsx");

// What the question reads the focus by.
Object.assign(globalThis, { HTMLElement: LiveNode, document: { activeElement: null, body: null, querySelectorAll: () => [] } });

test("a question that a reason took away does not come back by itself once the reason is gone", () => {
  const part = (why: string | null) => createElement(DeletePart, { about: "crypt", lost: "Its tokens go too.", why, ask: "Delete Crypt?", deed: "Delete scene", onRemove() {}, children: "Delete scene" });
  const page = live(part(null));
  const asks = () => page.page.body.words.includes("Delete Crypt?");
  page.click(page.page.body.all().find((n) => n.type === "button")!, performance.now());
  assert.ok(asks());
  page.show(part("A room keeps its last scene."));
  assert.ok(!asks());
  page.show(part(null));
  assert.ok(!asks(), "nobody has pressed Delete since");
  page.unmount();
});
