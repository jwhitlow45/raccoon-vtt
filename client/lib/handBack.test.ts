import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { closedSince, handBack, type HandBack } from "./handBack.ts";

/** A page holding focus on `at`, where a control's focus() moves it. */
function page(at: "body" | "opener" | "field") {
  const body = {};
  const doc: { activeElement: unknown; body: unknown } = { activeElement: null, body };
  const control = (name: string, isConnected = true) => ({ name, isConnected, focus: () => void (doc.activeElement = els[name]) });
  const els: Record<string, unknown> = { opener: control("opener"), next: control("next"), field: control("field") };
  doc.activeElement = at === "body" ? body : els[at];
  const as = (name: string, isConnected = true) => Object.assign(els[name] as object, { isConnected }) as HTMLElement;
  return { doc, as, active: () => (doc.activeElement === body ? "body" : (doc.activeElement as { name: string } | null)?.name) };
}

describe("where focus goes as a sheet the Room draws closes", () => {
  test("the opener gone with what the sheet saved: the fallback's control", () => {
    const p = page("body");
    handBack({ opener: p.as("opener", false), fallback: () => p.as("next") }, p.doc);
    assert.equal(p.active(), "next");
  });

  test("the opener still there: the dialog gave focus back, or put it on the page home, and the fallback is not asked", () => {
    const p = page("body");
    let asked = 0;
    const back: HandBack = { opener: p.as("opener"), fallback: () => ((asked += 1), p.as("next")) };
    handBack(back, p.doc);
    assert.deepEqual([p.active(), asked], ["body", 0]);
  });

  test("focus a tap put elsewhere stays there", () => {
    const p = page("field");
    handBack({ opener: p.as("opener", false), fallback: () => p.as("next") }, p.doc);
    assert.equal(p.active(), "field");
  });

  test("opened with no control to go back to, the fallback still finds one, and with none focus is left to the dialog", () => {
    const p = page("body");
    handBack({ opener: null }, p.doc);
    handBack({ opener: null, fallback: () => null }, p.doc);
    assert.equal(p.active(), "body");
    handBack({ opener: null, fallback: () => p.as("next") }, p.doc);
    assert.equal(p.active(), "next");
  });

  test("only the opening that closed hands focus back, once", () => {
    const [a, b, c] = [{}, {}, {}];
    assert.deepEqual(closedSince([], [a]), [], "one that opened");
    assert.deepEqual(closedSince([a, b], [b, c]), [a]);
    assert.deepEqual(closedSince([b, c], [b, c]), []);
  });
});
