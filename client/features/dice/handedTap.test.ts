import { PageEvent, place, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

const { createElement, useLayoutEffect, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { usePressGuard, ROSE_ATTR } = await import("../../components/rowsInPlace.ts");
const { useRollModeMenu } = await import("./useRollModeMenu.tsx");

/*
 * A card that scrolls by itself while a finger is down hands the press to its
 * button (useRollModeMenu.tsx). That click is the page's own, which the
 * browser does not trust, and it has to count as the person's press all the
 * same: for the other half of a double tap, and for what guards a card.
 */

let clock = 10_000;

/** A click that a script makes, as a browser marks it. */
class ScriptClick extends PageEvent {
  constructor(type: string, from: { detail: number; timeStamp: number }) {
    super(type, { isTrusted: false, detail: from.detail, button: 0, timeStamp: from.timeStamp + 2 });
  }
}
Object.assign(globalThis, { MouseEvent: ScriptClick });

async function card(options: { rows?: () => readonly string[] } = {}) {
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  let rolls = 0;
  const Roll = () => {
    const menu = useRollModeMenu({ source: "thorn|attack", name: "Attack", capability: { d20: true, visibility: "selectable" }, dm: false, onTap: () => void rolls++, onRoll() {} });
    const guard = usePressGuard(options.rows?.() ?? ["attack"]);
    const scroller = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => void scroller.current?.setAttribute("data-scrolls", ""), []);
    return createElement("div", { ref: scroller }, createElement("div", guard, createElement("button", { type: "button", ...menu.buttonProps }, "Attack")), createElement("p", null, "what slid there"));
  };
  const draw = async () => (root.render(createElement(RoomScopeProvider, { scope, children: createElement(Roll) })), await settled());
  await draw();
  const find = (selector: string) => at.root.querySelector(selector) as PageElement;
  /** One tap on Attack. With `scroll` the card moves while it is down, and with `moved` the click lands on what lies there then. */
  const tap = async (pointerType: string, later: number, { scroll = false, moved = false } = {}) => {
    clock += later;
    const button = find("button");
    const init = { isTrusted: true, button: 0, isPrimary: true, pointerId: 1, pointerType, clientX: 5, clientY: 5, detail: 1, timeStamp: clock };
    button.dispatchEvent(new PageEvent("pointerdown", init));
    if (scroll) find("[data-scrolls]").dispatchEvent(new PageEvent("scroll", { isTrusted: true, bubbles: false }));
    button.dispatchEvent(new PageEvent("pointerup", init));
    (moved ? find("p") : button).dispatchEvent(new PageEvent("click", init));
    await settled();
  };
  return { tap, draw, find, rolls: () => rolls, leave: () => (root.unmount(), scope.dispose(), at.remove()) };
}

const MOVED = { scroll: true, moved: true };

for (const pointerType of ["touch", "mouse", "pen"])
  describe(`a double tap by ${pointerType} is one roll`, () => {
    for (const [what, first, second] of [
      ["with no scroll", {}, {}],
      ["with a scroll under the second tap and the button still there", {}, { scroll: true }],
      ["with a scroll under the second tap that moved the button", {}, MOVED],
      ["with a scroll under the first tap that moved the button", MOVED, {}],
      ["with a scroll under both that moved the button", MOVED, MOVED],
    ] as const)
      test(what, async () => {
        const c = await card();
        await c.tap(pointerType, 5_000, first);
        assert.equal(c.rolls(), 1, "the first tap rolls");
        await c.tap(pointerType, 150, second);
        assert.equal(c.rolls(), 1, "and its other half does not");
        await c.tap(pointerType, 1_000, second);
        assert.equal(c.rolls(), 2, "a later tap is one of its own");
        c.leave();
      });
  });

test("a handed tap does nothing on a row that has just changed, or in a card that has just come up, as any other", async () => {
  let rows = ["ask"];
  const c = await card({ rows: () => rows });
  rows = ["attack"];
  clock = Math.max(clock + 5_000, performance.now());
  await c.draw();
  // The guard reads the page's own clock for when the row was drawn.
  clock = performance.now() + 100;
  await c.tap("touch", 0, MOVED);
  assert.equal(c.rolls(), 0, "the row changed a moment ago");
  await c.tap("touch", 1_000, MOVED);
  assert.equal(c.rolls(), 1);
  c.find("[data-scrolls]").setAttribute(ROSE_ATTR, `${clock + 2_000}`);
  await c.tap("touch", 2_100, MOVED);
  assert.equal(c.rolls(), 1, "the card came up a moment ago");
  await c.tap("touch", 1_000, MOVED);
  assert.equal(c.rolls(), 2);
  c.leave();
});
