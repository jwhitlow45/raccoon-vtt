import { fakeWindow, page, PageInput, place, pointer, settled, type PageElement } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import { ESCAPE_FIRST } from "./escapeFirst.ts";

const { createElement, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useBackClose } = await import("./backClose.ts");
const { Dialog } = await import("../components/Dialog.tsx");
const { Menu } = await import("../components/Menu.tsx");
const { Popover, usePopover } = await import("../components/Popover.tsx");
const { Remove, RemoveStep } = await import("../components/kinds/index.ts");
const { useEscapeStep } = await import("../components/useEscapeStep.ts");
const { useBackAnswers } = await import("../pages/RoomChrome.tsx");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");

Object.assign(globalThis, { HTMLInputElement: PageInput, ResizeObserver: class { observe() {} disconnect() {} } });

let leave = () => {};
afterEach(() => leave());

async function drawn(what: ReactNode) {
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomScopeProvider, { scope: new RoomScope(), children: what }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
}

const back = async () => {
  fakeWindow.history.back();
  await settled();
};
const saying = (selector: string, words: string) => page.querySelectorAll(selector).findLast((el) => el.textContent.includes(words)) as PageElement | undefined;
const asks = () => page.querySelector(`[${ESCAPE_FIRST}]`) !== null;
const tap = (el: PageElement | undefined) => pointer(el!, { at: performance.now() });

describe("Back, where something asks", () => {
  test("in a dialog, takes the question back, and the next one closes the dialog", async () => {
    let closed = 0;
    await drawn(createElement(Dialog, { title: "Party", backClose: true, onClose: () => (closed += 1), children: createElement(Remove, { about: "Thorn", onRemove() {}, children: "Remove Thorn" }) }));
    await tap(saying("button", "Remove Thorn"));
    assert.ok(asks());
    await back();
    assert.deepEqual([asks(), closed], [false, 0]);
    await back();
    assert.equal(closed, 1);
  });

  test("in a pop-up menu, takes the line's question back, and the next one closes the menu", async () => {
    function Dots() {
      const handle = usePopover({ kind: "menu" });
      return createElement(
        "div",
        {},
        createElement("button", { ...handle.anchorProps } as never, "More"),
        createElement(Popover, { handle, side: "below", bound: { left: 0, top: 0, right: 1280, bottom: 800 }, children: createElement(Menu, { label: "More", sections: [{ key: "all", items: [{ id: "x", title: "Delete label", kind: "remove", about: "x" }] }], onPick() {} }) }),
      );
    }
    // The page has no layout, and a pop-up closes once its button has no size.
    const Element = Object.getPrototypeOf(page.createElement("button")) as { getBoundingClientRect(): object };
    const flat = Element.getBoundingClientRect;
    Element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 44, bottom: 44, width: 44, height: 44 });
    try {
      await drawn(createElement(Dots));
      await tap(saying("button", "More"));
      const line = () => saying("div[role=\"menuitem\"]", "Delete label");
      await tap(line());
      assert.ok(asks());
      await back();
      assert.deepEqual([asks(), line() !== undefined], [false, true]);
      await back();
      assert.equal(line(), undefined);
    } finally {
      Element.getBoundingClientRect = flat;
    }
  });
});

describe("Back on a phone's sheet or the token's card, where something asks", () => {
  /** A card of the room as the page draws one, with `inside` in it and a second question beside it. */
  function Card(props: { onClose(): void; inside: ReactNode; beside?: ReactNode }) {
    const card = useRef<HTMLDivElement>(null);
    const answers = useBackAnswers();
    useBackClose(true, () => {
      if (!answers(card.current)) props.onClose();
    }, "room");
    return createElement("div", {}, createElement("div", { ref: card }, props.inside), props.beside);
  }

  /** The step a Delete… opens, as the token card's. */
  function Step(props: { words: string; hidden?: boolean }) {
    const [asking, setAsking] = useState(true);
    return createElement("div", { hidden: props.hidden }, asking ? createElement(RemoveStep, { about: "x", lost: props.words, onLeave: () => setAsking(false), onRemove: () => assert.fail("deleted"), children: "Delete" }) : null);
  }

  /** A page's own way back that has asked, which no mark tells of. */
  function Leaving() {
    const [asking, setAsking] = useState(true);
    const button = useRef<HTMLButtonElement>(null);
    useEscapeStep(button, asking ? "asks" : null, () => setAsking(false));
    return createElement("button", { ref: button }, asking ? "Discard changes?" : "Back");
  }

  async function card(inside: ReactNode, beside?: ReactNode) {
    let closed = 0;
    await drawn(createElement(Card, { onClose: () => (closed += 1), inside, beside }));
    return () => closed;
  }

  test("takes a Delete's question back, and the next one closes the card", async () => {
    const closed = await card(createElement(Step, { words: "Delete Dragon?" }));
    assert.ok(asks());
    await back();
    assert.deepEqual([asks(), closed()], [false, 0]);
    await back();
    assert.equal(closed(), 1);
  });

  test("answers one question at a time, a line that asks in its own place before a page that asks whether to leave", async () => {
    const closed = await card(createElement("div", {}, createElement(Leaving), createElement(Remove, { about: "Bless", onRemove() {}, children: "Remove Bless" })));
    await tap(saying("button", "Remove Bless"));
    const open = () => [saying("button", "Discard changes?") !== undefined, asks()];
    assert.deepEqual(open(), [true, true]);
    await back();
    assert.deepEqual([...open(), closed()], [true, false, 0]);
    await back();
    assert.deepEqual([...open(), closed()], [false, false, 0]);
    await back();
    assert.equal(closed(), 1);
  });

  test("closes at once over a question out of sight or in something else", async () => {
    const closed = await card(createElement(Step, { words: "Delete the folded one?", hidden: true }), createElement(Step, { words: "Delete another?" }));
    await back();
    assert.equal(closed(), 1);
    assert.equal(page.querySelectorAll(`[${ESCAPE_FIRST}]`).length, 2, "and both still stand");
  });
});
