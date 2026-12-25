import { assertFocus, place, pointer, press, settled, type PageElement } from "./testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { ESCAPE_FIRST } from "../lib/escapeFirst.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";

const { createElement, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useModalDialog } = await import("../lib/modalDialog.ts");
const { Dialog, DiscardQuestion } = await import("./Dialog.tsx");
const { useAskedClose } = await import("./useAskedClose.ts");
const { AskRow, Leave, Remove } = await import("./kinds/index.ts");
const { useEscape } = await import("../pages/RoomChrome.tsx");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { RoomProvider } = await import("../state/view.ts");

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

/** Draws one thing, for a test of its own. */
async function drawn(what: ReactNode) {
  const at = place();
  const root = createRoot(at.root as never);
  root.render(what);
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const button = (words: string) => at.root.querySelectorAll("button").findLast((b) => b.textContent.includes(words));
  return { root: at.root, button, asks: () => at.root.textContent.includes("Throw away your changes?") };
}

/** An editor whose question brings buttons of its own, as the journal's does, and a block of it that asks in its own place. */
function Swapping(props: { onDelete(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [asking, setAsking] = useState(false);
  const stay = () => setAsking(false);
  const onClose = useAskedClose({ dirty: true, asking, ask: () => setAsking(true), stay, close: () => assert.fail("closed") });
  useModalDialog(dialog, { onClose });
  return createElement(
    "dialog",
    { ref: dialog, tabIndex: -1 },
    createElement("input", { "aria-label": "Name" }),
    createElement(Remove, { about: "block 1", onRemove: props.onDelete, children: "Delete block" }),
    asking ? createElement(DiscardQuestion) : null,
    createElement("footer", {}, asking ? createElement(AskRow, { about: "draft", leave: "Keep editing", onLeave: stay, onRemove() {}, children: "Discard" }) : createElement(Leave, { onClick: onClose, children: "Cancel" })),
  );
}

describe("one Escape", () => {
  test("answers one question, the newest first: a block that asks to go, then the editor that asks about its changes", async () => {
    let deleted = 0;
    const e = await drawn(createElement(Swapping, { onDelete: () => (deleted += 1) }));
    e.root.querySelectorAll("input")[0]!.focus();
    await press("Escape");
    assert.ok(e.asks());
    await pointer(e.button("Delete block")!, { at: performance.now() });
    const blockAsks = () => e.button("Delete block")!.hasAttribute(ESCAPE_FIRST);
    assert.ok(blockAsks());
    later();
    await press("Escape");
    assert.deepEqual([blockAsks(), e.asks()], [false, true], "the editor's own question stands");
    await press("Escape");
    assert.deepEqual([e.asks(), deleted], [false, 0]);
  });

  test("in a room inside a dialog is that room's, whose panels ask for themselves", async () => {
    const exits: string[] = [];
    function Panel() {
      const [asking, setAsking] = useState(true);
      useEscape(false, () => {}, false, () => {});
      return asking ? createElement("div", {}, createElement(DiscardQuestion), createElement(AskRow, { about: "draft", onLeave: () => setAsking(false), onRemove() {}, children: "Discard" })) : null;
    }
    function Preview() {
      const dialog = useRef<HTMLDialogElement>(null);
      useModalDialog(dialog, { onClose: () => exits.push("left"), holdsRoom: true });
      return createElement("dialog", { ref: dialog, tabIndex: -1, "aria-modal": "true" }, createElement(RoomScopeProvider, { scope, children: createElement(Panel) }));
    }
    const scope = new RoomScope();
    const store = createStore(() => ({ local: { selectedIds: [], multi: false, tool: "select" } }));
    const e = await drawn(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(Preview) }));
    await press("Escape");
    assert.deepEqual([e.asks(), exits], [false, []], "the question goes and the preview stays");
    await press("Escape");
    assert.deepEqual(exits, ["left"], "with nothing asked it leaves the preview, as before");
  });
});

describe("the focus, where the question's buttons take the place of the editor's", () => {
  test("goes back to the field it asked from, once Escape on Keep editing has answered", async () => {
    const e = await drawn(createElement(Swapping, { onDelete() {} }));
    const field = e.root.querySelectorAll("input")[0]!;
    field.focus();
    await press("Escape");
    assertFocus(field, "the question takes nothing from a field");
    e.button("Keep editing")!.focus();
    later();
    await press("Escape");
    assert.equal(e.asks(), false);
    assertFocus(field);
  });

  test("goes from Cancel to Keep editing and back", async () => {
    const e = await drawn(createElement(Swapping, { onDelete() {} }));
    e.button("Cancel")!.focus();
    await press("Enter");
    assert.ok(e.asks());
    assertFocus(e.button("Keep editing")!);
    later();
    await press("Escape");
    assertFocus(e.button("Cancel")!);
  });
});

/** An editor in the app's own dialog. `foot` draws its footer, by whether it asks. */
function InDialog(props: { foot(asking: boolean, stay: () => void): ReactNode }) {
  const [asking, setAsking] = useState(false);
  const stay = () => setAsking(false);
  const onClose = useAskedClose({ dirty: true, asking, ask: () => setAsking(true), stay, close: () => assert.fail("closed") });
  return createElement(Dialog, { title: "Journal page", onClose, status: asking ? createElement(DiscardQuestion) : null, footer: props.foot(asking, stay), children: createElement("input", { "aria-label": "Name" }) });
}

describe("the focus, where a tap beside the editor asks and nothing has it", () => {
  const all = (selector: string) => [...globalThis.document.querySelectorAll(selector)] as unknown as PageElement[];
  const editor = () => all("dialog")[0]!;
  const button = (words: string) => all("button").findLast((b) => b.textContent.includes(words))!;
  const asks = () => editor().textContent.includes("Throw away your changes?");

  async function asked(foot: (asking: boolean, stay: () => void) => ReactNode) {
    await drawn(createElement(InDialog, { foot }));
    assertFocus(editor(), "it opens with the focus on itself");
    all("input")[0]!.focus();
    // A phone's tap gives the focus to nothing it lands on.
    await pointer(editor(), { focuses: false });
    assert.ok(asks());
  }

  test("goes to Keep editing, and to the editor once that has answered or Escape has", async () => {
    const swaps = (asking: boolean, stay: () => void) => (asking ? createElement(AskRow, { about: "draft", leave: "Keep editing", onLeave: stay, onRemove() {}, children: "Discard" }) : createElement(Leave, { children: "Cancel" }));
    for (const answer of [() => pointer(button("Keep editing")), () => press("Escape")]) {
      await asked(swaps);
      assertFocus(button("Keep editing"));
      later();
      await answer();
      assert.ok(!asks());
      assertFocus(editor());
      leave();
    }
  });

  test("goes to the editor where the question brings no way out of its own", async () => {
    await asked((asking) => createElement("button", {}, asking ? "Discard" : "Cancel"));
    assertFocus(editor());
    later();
    await press("Escape");
    assert.ok(!asks());
    assertFocus(editor());
  });
});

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
