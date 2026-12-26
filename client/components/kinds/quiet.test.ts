import { assertFocus, page, PageElement, PageEvent, place, press, settled } from "../testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import { refuseDoubleTaps } from "../../lib/doubleTap.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AskRow, RemoveDialog, RemoveStep } = await import("./index.ts");
const { SLIDE_MS, useSheetSwipe } = await import("../../lib/sheetSwipe.ts");

/*
 * A question that goes by itself, because another person changed what it is
 * about, leaves its place to what stood under it. Here the page's own guard
 * (lib/doubleTap.ts) hears every press, as it does in the app.
 */

/** Where the question stands, for a page with no layout. */
const PLACE = { left: 0, top: 100, right: 300, bottom: 200, width: 300, height: 100 };
const IN = { x: 150, y: 150 };
const ELSEWHERE = { x: 150, y: 400 };

Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", width: "0px" }), Event: PageEvent });
Object.assign(PageElement.prototype, {
  scrollIntoView() {},
  getBoundingClientRect(this: PageElement) {
    return this.matches("[data-question]") || this.matches("[data-actions]") ? PLACE : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  },
});
refuseDoubleTaps(window, () => null);

let leave = () => {};
afterEach(() => leave());

type Way = { about: string; onLeave(): void; onRemove(): void; children: string; busy: boolean; busyWords: string };
const QUESTIONS: Record<string, (way: Way) => ReactNode> = {
  "a RemoveStep": (way) => createElement(RemoveStep, { ...way, lost: "3 tokens go." }),
  "an AskRow": (way) => createElement(AskRow, way),
  "a RemoveDialog": (way) => createElement(RemoveDialog, { ...way, title: "Delete them?", lost: "3 tokens go." }),
};

/** Slides the sheet of InSheet out, as a swipe down lets it go. */
let slideOut = () => {};
/** A question in a sheet that swipes down, as a side panel's on a phone. */
function InSheet({ way }: { way: Way }) {
  const sheet = useRef<HTMLElement>(null);
  const { controls } = useSheetSwipe(sheet, { enabled: true, onClose: way.onLeave, item: "sheet", clip: "screen" });
  slideOut = () => controls!.step("closed");
  return createElement("section", { ref: sheet }, QUESTIONS["a RemoveStep"]!(way));
}

/** A page with a button that opens the question, one that stands under it, and what each did. */
async function drawn(question: (way: Way) => ReactNode) {
  const at = place();
  const root = createRoot(at.root as never);
  const did: string[] = [];
  let open = false;
  let about = "a, b, c";
  let busy = false;
  const show = async () => {
    const way: Way = {
      about,
      onLeave: () => {
        open = false;
        draw();
      },
      onRemove: () => void did.push("deed"),
      children: "Delete them",
      busy,
      busyWords: "Deleting",
    };
    const button = (name: string, onClick: () => void) => createElement("button", { key: name, onClick }, name);
    const draw = () => root.render([button("Delete", () => ((open = true), did.push("asked"), draw())), button("Multi-select", () => void did.push("multi")), button("Close", way.onLeave), open ? createElement("div", { key: "asks" }, question(way)) : null]);
    draw();
    await settled();
  };
  await show();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const button = (name: string) => ([...document.querySelectorAll("button")] as unknown as PageElement[]).findLast((b) => b.textContent === name)!;
  button("Delete").focus();
  await press("Enter");
  // The first half of a double tap, and its wait, are over.
  await new Promise((later) => setTimeout(later, PRESS_AGAIN_MS + 20));
  assert.deepEqual(did.splice(0), ["asked"]);
  return {
    did,
    button,
    /** Another person changes what it is about, and nothing in its words tells. */
    async changes() {
      about = "a, b, d";
      await show();
      assert.equal(open, false, "it closes by itself");
    },
    /** The server has the deed, or has answered it. */
    async waits(on: boolean) {
      busy = on;
      await show();
    },
    /** The question goes with what held it. */
    async goes() {
      open = false;
      await show();
    },
  };
}

/** A tap at a place on the screen, on what stands there. */
async function tap(on: PageElement, spot: { x: number; y: number }, ms = 0): Promise<void> {
  const init = { button: 0, isPrimary: true, pointerType: "touch", detail: 1, clientX: spot.x, clientY: spot.y, timeStamp: performance.now() + ms };
  for (const type of ["pointerdown", "pointerup", "click"]) on.dispatchEvent(new PageEvent(type, init));
  await settled();
}

/** Enter on what has the focus, which presses it unless the page's guard took the key. */
async function enter(ms = 0): Promise<void> {
  const on = page.activeElement;
  const at = { timeStamp: performance.now() + ms };
  if (on.dispatchEvent(new PageEvent("keydown", { key: "Enter", repeat: false, isComposing: false, cancelable: true, ...at }))) on.dispatchEvent(new PageEvent("click", { detail: 0, button: 0, ...at }));
  on.dispatchEvent(new PageEvent("keyup", { key: "Enter", ...at }));
  await settled();
}

describe("a question that closes by itself", () => {
  for (const [name, question] of Object.entries(QUESTIONS)) {
    test(`leaves no press in its place for half a second: ${name}`, async () => {
      const p = await drawn(question);
      await p.changes();
      await tap(p.button("Multi-select"), IN);
      assert.deepEqual(p.did, [], "a press that was on its way to the question");
      await tap(p.button("Multi-select"), IN, PRESS_AGAIN_MS + 50);
      assert.deepEqual(p.did, ["multi"], "one made once that has passed");
    });

    test(`gives Enter nothing to press where the focus went back to, for half a second or until another key: ${name}`, async () => {
      const p = await drawn(question);
      // The two buttons alone take no focus as they come.
      if (name === "an AskRow") p.button("Cancel").focus();
      await p.changes();
      if (name !== "an AskRow") assertFocus(p.button("Delete"), "the focus goes back");
      p.button("Multi-select").focus();
      await enter();
      assert.deepEqual(p.did, []);
      await enter(PRESS_AGAIN_MS + 50);
      assert.deepEqual(p.did.splice(0), ["multi"]);
      p.button("Delete").focus();
      await press("Tab");
      await enter();
      assert.deepEqual(p.did, ["multi"]);
    });

    test(`leaves no wait once a person has closed it: ${name}`, async () => {
      const p = await drawn(question);
      p.button("Cancel").focus();
      await press("Enter");
      await tap(p.button("Multi-select"), IN, PRESS_AGAIN_MS / 2);
      assert.deepEqual(p.did, ["multi"]);
    });
  }

  test("counts a press anywhere else at once, but for one over the page, where all of the page was its Cancel", async () => {
    for (const [name, question] of Object.entries(QUESTIONS)) {
      const p = await drawn(question);
      await p.changes();
      await tap(p.button("Multi-select"), ELSEWHERE);
      assert.deepEqual(p.did, name === "a RemoveDialog" ? [] : ["multi"], name);
      leave();
    }
  });

  test("leaves no wait where it goes as the server has done the deed, and leaves one where the server refused it before", async () => {
    for (const [refused, did] of [[false, ["deed", "multi"]], [true, ["deed"]]] as const) {
      const p = await drawn(QUESTIONS["a RemoveStep"]!);
      p.button("Delete them").focus();
      await press("Enter");
      await p.waits(true);
      if (refused) await p.waits(false);
      await new Promise((later) => setTimeout(later, 20));
      await p.goes();
      await tap(p.button("Multi-select"), IN);
      assert.deepEqual(p.did, did, refused ? "refused" : "done");
      leave();
    }
  });

  test("leaves no wait where a person's own way out closes it a moment after their press: a dialog that the browser closes, and a sheet that a swipe slides out", async () => {
    const ways: { name: string; question: (way: Way) => ReactNode; close(way: Way): void; did: string[] }[] = [
      { name: "a dialog", question: QUESTIONS["a RemoveDialog"]!, close: () => (document.querySelector("dialog") as HTMLDialogElement).close(), did: ["multi"] },
      { name: "a sheet", question: (way) => createElement(InSheet, { way }), close: () => slideOut(), did: ["multi"] },
      { name: "the same sheet, closed by the page alone", question: (way) => createElement(InSheet, { way }), close: (way) => way.onLeave(), did: [] },
    ];
    for (const { name, question, close, did } of ways) {
      let way: Way | undefined;
      const p = await drawn((now) => question((way = now)));
      close(way!);
      await new Promise((later) => setTimeout(later, SLIDE_MS + 50));
      assert.equal(p.button("Delete them"), undefined, `${name} is gone`);
      await tap(p.button("Multi-select"), IN);
      assert.deepEqual(p.did, did, name);
      leave();
    }
  });

  test("leaves no wait where a press on something else took it away", async () => {
    const p = await drawn(QUESTIONS["a RemoveStep"]!);
    await tap(p.button("Close"), ELSEWHERE);
    await tap(p.button("Multi-select"), IN);
    assert.deepEqual(p.did, ["multi"]);
  });
});
