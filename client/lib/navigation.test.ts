import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { focusHeadingWhenDrawn } from "./navigation.ts";

/** A page whose heading the test draws, with listeners it can fire. */
function page() {
  const body = { name: "body" };
  const listeners = new Map<string, () => void>();
  let heading: { name: string; isConnected: boolean; attrs: Map<string, string>; hasAttribute(n: string): boolean; setAttribute(n: string, v: string): void; focus(): void } | null = null;
  let check = () => {};
  let stopped = false;
  const doc = {
    activeElement: body as unknown,
    body,
    querySelector: () => heading,
    addEventListener: (type: string, fn: () => void) => void listeners.set(type, fn),
    removeEventListener: (type: string) => void listeners.delete(type),
  };
  const draw = (name: string) => {
    const attrs = new Map<string, string>();
    heading = { name, isConnected: true, attrs, hasAttribute: (n) => attrs.has(n), setAttribute: (n, v) => void attrs.set(n, v), focus: () => (doc.activeElement = heading) };
    check();
    return heading;
  };
  const watch = (run: () => void) => {
    check = run;
    return () => {
      stopped = true;
    };
  };
  return { doc: doc as never, draw, watch, recheck: () => check(), fire: (type: string) => listeners.get(type)?.(), stopped: () => stopped, active: () => doc.activeElement, setActive: (el: unknown) => (doc.activeElement = el) };
}

describe("a new page's heading takes focus", () => {
  test("once it draws, while focus is on the page, and it can take focus from script", () => {
    const p = page();
    const old = p.draw("Save your DM link");
    focusHeadingWhenDrawn(old as never, p.doc, p.watch);
    p.recheck();
    assert.equal((p.active() as { name: string }).name, "body", "the old page's heading never takes it");
    const room = p.draw("Goblin caves");
    assert.equal(p.active(), room);
    assert.equal(room.attrs.get("tabindex"), "-1");
    assert.equal(p.stopped(), true);
  });

  test("a press or key of the viewer's own ends the wait", () => {
    const p = page();
    focusHeadingWhenDrawn(null, p.doc, p.watch);
    p.fire("keydown");
    assert.equal(p.stopped(), true);
  });

  test("focus somewhere on the new page is left there", () => {
    const p = page();
    focusHeadingWhenDrawn(null, p.doc, p.watch);
    const field = { name: "field" };
    p.setActive(field);
    p.draw("Goblin caves");
    assert.equal(p.active(), field);
  });
});
