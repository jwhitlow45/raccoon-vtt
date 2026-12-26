import { page, PageEvent, place, press, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

/*
 * A file field sends a `cancel` when the device's picker is put away with
 * nothing picked, and by the HTML standard it bubbles, unlike the one a
 * dialog gets for Escape. A window or a panel's sheet that holds the field
 * hears it, and must not close for it.
 */

const { createElement, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useModalDialog, useSheetDialog } = await import("./modalDialog.ts");

let leave = () => {};
afterEach(() => leave());

let closed = 0;
const onClose = () => void (closed += 1);
const field = () => createElement("input", { type: "file", "aria-label": "Choose a file" });

function Window() {
  const dialog = useRef<HTMLDialogElement>(null);
  useModalDialog(dialog, { onClose });
  return createElement("dialog", { ref: dialog, tabIndex: -1 }, field());
}

function PanelSheet() {
  const dialog = useRef<HTMLDialogElement>(null);
  useSheetDialog(dialog, { shown: true, modal: true, onCancel: onClose });
  return createElement("dialog", { ref: dialog, tabIndex: -1 }, field());
}

for (const [name, Holds] of [
  ["a window", Window],
  ["a panel's sheet", PanelSheet],
] as const) {
  test(`${name} stays as the device's file picker is put away, and still closes on its own Escape`, async () => {
    closed = 0;
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement(Holds));
    await settled();
    leave = () => {
      root.unmount();
      at.remove();
      leave = () => {};
    };
    const picker = page.querySelector('input[type="file"]')!;
    const put = new PageEvent("cancel", { bubbles: true });
    picker.dispatchEvent(put);
    await settled();
    assert.deepEqual([closed, put.defaultPrevented], [0, false]);
    picker.focus();
    await press("Escape");
    assert.equal(closed, 1);
  });
}
