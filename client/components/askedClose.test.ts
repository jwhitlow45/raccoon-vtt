import { place, pointer, press, settled, type PageElement } from "./testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";

const { createElement, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useModalDialog } = await import("../lib/modalDialog.ts");
const { DiscardQuestion } = await import("./Dialog.tsx");
const { useAskedClose } = await import("./useAskedClose.ts");

/** An editor in a dialog, as the app's are: a field, what asks, and its Discard. */
function Editor(props: { dirty: boolean; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [asking, setAsking] = useState(false);
  const onClose = useAskedClose({ dirty: props.dirty, asking, ask: () => setAsking(true), stay: () => setAsking(false), close: props.onClose });
  useModalDialog(dialog, { onClose });
  return createElement("dialog", { ref: dialog, tabIndex: -1 }, createElement("input", { "aria-label": "Name" }), asking ? createElement(DiscardQuestion) : null, asking ? createElement("button", { onClick: props.onClose }, "Discard") : null);
}

function Opened(props: { dirty: boolean; onGone(): void }) {
  const [open, setOpen] = useState(true);
  return open ? createElement(Editor, { dirty: props.dirty, onClose: () => (setOpen(false), props.onGone()) }) : null;
}

// A question takes no answer for its first half second.
const now = performance.now.bind(performance);
let ahead = 0;
performance.now = () => now() + ahead;
const later = () => void (ahead += PRESS_AGAIN_MS);

let leave = () => {};
afterEach(() => leave());

async function opened(dirty: boolean) {
  const at = place();
  const root = createRoot(at.root as never);
  let gone = 0;
  root.render(createElement(Opened, { dirty, onGone: () => (gone += 1) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const dialog = () => at.root.querySelectorAll("dialog")[0] as (PageElement & { open: boolean; close(): void }) | undefined;
  const field = () => at.root.querySelectorAll("input")[0]!;
  field().focus();
  return { dialog, field, discard: () => at.root.querySelectorAll("button").at(-1)!, gone: () => gone, asks: () => at.root.textContent.includes("Throw away your changes?"), focused: () => (globalThis.document.activeElement as unknown) === field() };
}

/** Longer than the page takes to close a dialog and open it again. */
const turned = async () => {
  await new Promise((then) => setTimeout(then, 5));
  await settled();
};

describe("an editor with changes, closed by its keys", () => {
  test("asks at the first Escape, means no at the next, and so on: only Discard closes it", async () => {
    const e = await opened(true);
    for (let i = 0; i < 2; i++) {
      await press("Escape");
      assert.deepEqual([e.asks(), e.gone()], [true, 0]);
      await press("Escape");
      assert.deepEqual([e.asks(), e.gone()], [true, 0], "a double press leaves the question to be read");
      later();
      await press("Escape");
      assert.deepEqual([e.asks(), e.gone(), e.dialog()!.open, e.focused()], [false, 0, true, true], "no, with the focus where it was");
    }
    await press("Escape");
    await pointer(e.discard(), { at: performance.now() + PRESS_AGAIN_MS });
    assert.equal(e.gone(), 1);
  });

  test("answers an Escape itself while it asks, since the browser would close it at the second in a row", async () => {
    const e = await opened(true);
    await press("Escape");
    later();
    // The test's page sends a `cancel` for an Escape nobody took. Chrome may send none, so none may be needed.
    e.dialog()!.addEventListener("cancel", () => assert.fail("left to the browser"));
    await press("Escape");
    assert.deepEqual([e.asks(), e.dialog()!.open], [false, true]);
  });

  test("is open again, with the focus where it was, where the browser closed it by itself", async () => {
    const e = await opened(true);
    e.dialog()!.close();
    await turned();
    assert.deepEqual([e.asks(), e.gone(), e.dialog()!.open, e.focused()], [true, 0, true, true]);
  });

  test("stays closed there with no changes", async () => {
    const e = await opened(false);
    e.dialog()!.close();
    await turned();
    assert.deepEqual([e.gone(), e.dialog()], [1, undefined]);
  });
});
