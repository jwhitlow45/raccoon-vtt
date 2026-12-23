import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { useState } from "react";
import { applySheetDialogSteps, closeLedger, nativeClose, openingFocus, raisedHolds, raiseModalsAbove, sheetDialogSteps, speechRoots, sheetFocusAfter, stopIndex, tabStops, wrapFocusIndex, useSheetDialog, type DialogLike } from "./modalDialog.ts";
import { hookPage } from "../components/testing/hooks.ts";
import { trackNumberEntry } from "./numberEntry.ts";

describe("focus wrapping in a modal dialog", () => {
  test("Tab from the last control goes to the first", () => {
    assert.equal(wrapFocusIndex(5, 4, false), 0);
  });

  test("Shift+Tab from the first control, or from the dialog itself, goes to the last", () => {
    assert.equal(wrapFocusIndex(5, 0, true), 4);
    assert.equal(wrapFocusIndex(5, -1, true), 4);
  });

  test("Tab from the dialog itself goes to the first control", () => {
    assert.equal(wrapFocusIndex(5, -1, false), 0);
  });

  test("between the ends the browser moves focus as usual", () => {
    assert.equal(wrapFocusIndex(5, 2, false), null);
    assert.equal(wrapFocusIndex(5, 2, true), null);
    assert.equal(wrapFocusIndex(5, 0, false), null);
    assert.equal(wrapFocusIndex(5, 4, true), null);
  });

  test("a dialog with one control keeps focus on it", () => {
    assert.equal(wrapFocusIndex(1, 0, false), 0);
    assert.equal(wrapFocusIndex(1, 0, true), 0);
  });

  test("a dialog without controls leaves Tab alone", () => {
    assert.equal(wrapFocusIndex(0, -1, false), null);
  });
});

describe("Tab stops with a group of native radios", () => {
  type Control = { id: string; radio?: { name: string; checked: boolean } };
  const radio = (c: Control) => c.radio ?? null;
  const close: Control = { id: "close" };
  const save: Control = { id: "save" };
  function group(checked: number | null): Control[] {
    return ["a", "b", "c"].map((id, i) => ({ id, radio: { name: "ability", checked: i === checked } }));
  }
  /** Where Tab or Shift+Tab from a control lands, when the dialog wraps it; null leaves it to the browser. */
  function wrapFrom(controls: Control[], from: Control, shift: boolean): string | null {
    const stops = tabStops(controls, radio);
    const next = wrapFocusIndex(stops.length, stopIndex(stops, from, radio), shift);
    return next === null ? null : stops[next]!.id;
  }

  for (const [checked, id] of [[0, "a"], [1, "b"], [2, "c"]] as const) {
    test(`a group last with no footer, option ${id} checked: one stop, wrapping both ways`, () => {
      const radios = group(checked);
      const controls = [close, ...radios];
      assert.deepEqual(tabStops(controls, radio).map((c) => c.id), ["close", id]);
      assert.equal(wrapFrom(controls, close, true), id, "Shift+Tab from Close goes to the checked option");
      assert.equal(wrapFrom(controls, radios[checked]!, false), "close", "Tab from the checked option wraps to Close");
      assert.equal(wrapFrom(controls, radios[checked]!, true), null, "Shift+Tab from it is the browser's, back to Close");
    });

    test(`a group in the middle, option ${id} checked: the browser moves past it, and the ends still wrap`, () => {
      const radios = group(checked);
      const controls = [close, ...radios, save];
      assert.equal(wrapFrom(controls, radios[checked]!, false), null);
      assert.equal(wrapFrom(controls, save, false), "close");
      assert.equal(wrapFrom(controls, close, true), "save");
    });
  }

  test("with nothing checked the group's stop is its first option", () => {
    assert.deepEqual(tabStops([close, ...group(null)], radio).map((c) => c.id), ["close", "a"]);
  });

  test("a focused option that is not checked counts as its group's stop", () => {
    const radios = group(0);
    const stops = tabStops([close, ...radios], radio);
    assert.equal(stopIndex(stops, radios[2]!, radio), 1);
    assert.equal(stopIndex(stops, null, radio), -1);
  });
});

describe("focus as a modal dialog opens", () => {
  const inside = new Set(["title field"]);
  const inDialog = (el: string) => inside.has(el);

  test("a field focused by autoFocus during the commit keeps focus, and focus goes back to the control that had it before", () => {
    assert.deepEqual(openingFocus(null, "title field", inDialog, "New page button"), { opener: "New page button", first: "title field" });
  });

  test("with nothing focused inside, the dialog takes focus and gives it back to what had it as it opened", () => {
    assert.deepEqual(openingFocus(null, "Filters button", inDialog, "Filters button"), { opener: "Filters button", first: null });
    assert.deepEqual(openingFocus(null, null, inDialog, null), { opener: null, first: null });
  });

  test("a second run of the effect, as StrictMode makes in development, keeps the autofocused field after the cleanup gave focus back", () => {
    const first = openingFocus(null, "title field", inDialog, "New page button");
    // The cleanup between the two runs closed the dialog and focused the opener.
    assert.deepEqual(openingFocus(first, "New page button", inDialog, "New page button"), { opener: "New page button", first: "title field" });
  });

  test("a field that left the dialog since is passed over, and the dialog takes focus", () => {
    const first = openingFocus(null, "stat block field", (el) => el === "stat block field", "Paste button");
    assert.deepEqual(openingFocus(first, "Paste button", inDialog, "Paste button"), { opener: "Paste button", first: null });
  });
});

describe("a sheet's one dialog (useSheetDialog)", () => {
  /** A dialog that records what was done to it, as the browser's would stand. */
  function fakeDialog() {
    const calls: string[] = [];
    const attrs = new Map<string, string>();
    const el: DialogLike & { calls: string[]; attrs: Map<string, string> } = {
      open: false,
      calls,
      attrs,
      show() {
        calls.push("show");
        el.open = true;
      },
      showModal() {
        calls.push("showModal");
        el.open = true;
      },
      close() {
        calls.push("close");
        el.open = false;
      },
      setAttribute: (name, value) => void attrs.set(name, value),
      removeAttribute: (name) => void attrs.delete(name),
    };
    return el;
  }

  test("the steps from how it stands to how the sheet asks", () => {
    assert.deepEqual(sheetDialogSteps("closed", { shown: true, modal: false }), ["show"]);
    assert.deepEqual(sheetDialogSteps("closed", { shown: true, modal: true }), ["showModal"]);
    assert.deepEqual(sheetDialogSteps("shown", { shown: false, modal: false }), ["close"]);
    assert.deepEqual(sheetDialogSteps("modal", { shown: false, modal: true }), ["close"]);
    assert.deepEqual(sheetDialogSteps("shown", { shown: true, modal: true }), ["close", "showModal"], "a change of mode closes first");
    assert.deepEqual(sheetDialogSteps("modal", { shown: true, modal: false }), ["close", "show"]);
    assert.deepEqual(sheetDialogSteps("closed", { shown: false, modal: true }), [], "hidden, a change of mode only changes how it will open");
    assert.deepEqual(sheetDialogSteps("modal", { shown: true, modal: true }), []);
  });

  test("open as show(), and as showModal() with aria-modal", () => {
    const plain = fakeDialog();
    applySheetDialogSteps(plain, ["show"], closeLedger());
    assert.deepEqual(plain.calls, ["show"]);
    assert.equal(plain.attrs.has("aria-modal"), false);
    const modal = fakeDialog();
    applySheetDialogSteps(modal, ["showModal"], closeLedger());
    assert.deepEqual(modal.calls, ["showModal"]);
    assert.equal(modal.attrs.get("aria-modal"), "true");
  });

  test("close with aria-modal removed, and a switch of mode as close() then the other open", () => {
    const el = fakeDialog();
    const ledger = closeLedger();
    applySheetDialogSteps(el, ["showModal"], ledger);
    applySheetDialogSteps(el, ["close", "show"], ledger);
    assert.deepEqual(el.calls, ["showModal", "close", "show"]);
    assert.equal(el.attrs.has("aria-modal"), false, "a plain sheet is no modal");
    applySheetDialogSteps(el, ["close", "showModal"], ledger);
    assert.equal(el.attrs.get("aria-modal"), "true");
    applySheetDialogSteps(el, ["close"], ledger);
    assert.equal(el.open, false);
    assert.equal(el.attrs.has("aria-modal"), false, "Hide drops the marker");
  });

  test("its own closes (Hide, a switch, Close) are heard as its own, and a close it did not ask for is the viewer's", () => {
    const el = fakeDialog();
    const ledger = closeLedger();
    applySheetDialogSteps(el, ["showModal"], ledger);
    applySheetDialogSteps(el, ["close", "show"], ledger);
    applySheetDialogSteps(el, ["close"], ledger);
    // Each close event arrives a task later.
    assert.equal(ledger.heard(), "own");
    assert.equal(ledger.heard(), "own");
    assert.equal(ledger.heard(), "viewer", "Escape repeated with no tap between closed it: onCancel closes the panel");
  });

  test("a close step on a dialog already closed calls nothing and owes no event", () => {
    const el = fakeDialog();
    const ledger = closeLedger();
    applySheetDialogSteps(el, ["close"], ledger);
    assert.deepEqual(el.calls, []);
    assert.equal(ledger.heard(), "viewer");
  });

  test("focus after show() returns to the element noted before, and a request made after it still wins", () => {
    assert.equal(sheetFocusAfter({ steps: ["show"], before: "outside", hiding: false }), "before", "a turn strip's tap keeps focus on the strip");
    assert.equal(sheetFocusAfter({ steps: ["show"], before: "page", hiding: false }), "page", "nothing had focus: the browser's pick is taken back");
    assert.equal(sheetFocusAfter({ steps: ["showModal"], before: "outside", hiding: false }), null, "modal: focus stays inside where the browser put it");
  });

  test("a switch of mode keeps focus on its element inside the sheet", () => {
    assert.equal(sheetFocusAfter({ steps: ["close", "showModal"], before: "inside", hiding: false }), "before");
    assert.equal(sheetFocusAfter({ steps: ["close", "show"], before: "inside", hiding: false }), "before");
    assert.equal(sheetFocusAfter({ steps: ["close", "showModal"], before: "outside", hiding: false }), null);
  });

  test("a sheet that names a title takes focus there when it turns modal with focus outside it or on the page, and keeps focus inside", () => {
    assert.equal(sheetFocusAfter({ steps: ["close", "showModal"], before: "outside", hiding: false, title: true }), "title", "the turn strip had it");
    assert.equal(sheetFocusAfter({ steps: ["close", "showModal"], before: "page", hiding: false, title: true }), "title", "a tap on the map left it on the page");
    assert.equal(sheetFocusAfter({ steps: ["showModal"], before: "page", hiding: false, title: true }), "title");
    assert.equal(sheetFocusAfter({ steps: ["close", "showModal"], before: "inside", hiding: false, title: true }), "before", "the Expand sheet button by keyboard keeps focus");
    assert.equal(sheetFocusAfter({ steps: ["close", "show"], before: "page", hiding: false, title: true }), "page", "a step down is not modal");
  });

  test("closing holds focus: Hide moves it to Panels, and focus elsewhere stays", () => {
    assert.equal(sheetFocusAfter({ steps: ["close"], before: "inside", hiding: true }), "hide");
    assert.equal(sheetFocusAfter({ steps: ["close"], before: "page", hiding: true }), "hide", "a tap that focused nothing, as in Safari");
    assert.equal(sheetFocusAfter({ steps: ["close"], before: "outside", hiding: true }), "before");
    assert.equal(sheetFocusAfter({ steps: [], before: "inside", hiding: false }), null);
  });
});

describe("raiseModalsAbove (TOKEN-SHEET-BAND-DIALOG)", () => {
  test("each open modal dialog is closed and opened again in order, and focus goes back to the control that had it", () => {
    const calls: string[] = [];
    const field = { focus: () => calls.push("focus field") } as unknown as HTMLElement;
    const other = {} as HTMLElement;
    const dialog = (name: string, holds: HTMLElement | null) => ({
      contains: (node: Node | null) => node === holds,
      close: () => void calls.push(`close ${name}`),
      showModal: () => void calls.push(`showModal ${name}`),
    });
    const sheet = {} as HTMLElement;
    raiseModalsAbove([dialog("first", other), dialog("second", field)], sheet, field);
    assert.deepEqual(calls, ["close first", "showModal first", "close second", "showModal second", "focus field"]);
    calls.length = 0;
    raiseModalsAbove([], sheet, field);
    assert.deepEqual(calls, []);
  });

  test("a dialog the sheet stands inside, as Viewing as Pat holds the previewed room's sheets, stays under it", () => {
    const calls: string[] = [];
    const sheet = {} as HTMLElement;
    const host = { contains: (node: Node | null) => node === sheet, close: () => void calls.push("close host"), showModal: () => void calls.push("showModal host") };
    const opened = { contains: () => false, close: () => void calls.push("close opened"), showModal: () => void calls.push("showModal opened") };
    raiseModalsAbove([host, opened], sheet, null);
    assert.deepEqual(calls, ["close opened", "showModal opened"]);
    // Nor is a control of the host's, beside the sheet, one that gets its focus back from a raise.
    const button = {} as HTMLElement;
    const holding = { contains: (node: Node | null) => node === sheet || node === button };
    assert.equal(raisedHolds([holding, opened], sheet, button), false);
    assert.equal(raisedHolds([holding, { contains: (node: Node | null) => node === button }], sheet, button), true);
    assert.equal(raisedHolds([opened], sheet, null), false);
  });
});

/**
 * A page as far as useSheetDialog, numberEntry.ts and opener.ts read one:
 * focus events go to the window's capture first, then to the document's
 * listeners, and a dialog that closes gives focus up, as a browser does.
 */
function focusPage() {
  type Heard = (e: Event) => void;
  const listeners = { window: new Map<string, Set<Heard>>(), document: new Map<string, Set<Heard>>() };
  const target = (map: Map<string, Set<Heard>>) => ({
    addEventListener: (type: string, heard: Heard) => void map.set(type, (map.get(type) ?? new Set()).add(heard)),
    removeEventListener: (type: string, heard: Heard) => void map.get(type)?.delete(heard),
  });
  const fire = (type: string, el: unknown) => {
    let stopped = false;
    const event = { target: el, button: 0, isPrimary: true, stopImmediatePropagation: () => void (stopped = true) } as unknown as Event;
    for (const map of [listeners.window, listeners.document]) {
      for (const heard of [...(map.get(type) ?? [])]) if (!stopped) heard(event);
    }
  };
  class Element {
    tagName = "DIV";
    textContent = "";
    scrollTop = 0;
    isConnected = true;
    parent: Element | null = null;
    getClientRects = () => [{}];
    getAttribute = () => null;
    hasAttribute = () => false;
    closest = () => null;
    querySelectorAll = () => [];
    contains(node: unknown): boolean {
      for (let at = node as Element | null; at; at = at.parent) if (at === this) return true;
      return false;
    }
    focus(): void {
      if (document.activeElement === this) return;
      const before = document.activeElement;
      document.activeElement = this;
      if (before !== body) for (const type of ["blur", "focusout"]) fire(type, before);
      for (const type of ["focus", "focusin"]) fire(type, this);
    }
    blur(): void {
      if (document.activeElement !== this) return;
      document.activeElement = body;
      for (const type of ["blur", "focusout"]) fire(type, this);
    }
  }
  class DialogElement extends Element {
    open = false;
    addEventListener() {}
    removeEventListener() {}
    setAttribute() {}
    removeAttribute() {}
    show() {
      this.open = true;
    }
    showModal() {
      this.open = true;
      this.focus();
    }
    close() {
      this.open = false;
      if (this.contains(document.activeElement)) document.activeElement.blur();
    }
  }
  const body = new Element();
  const above: DialogElement[] = [];
  const document = { ...target(listeners.document), body, activeElement: body, querySelectorAll: () => above.filter((d) => d.open) };
  Object.assign(globalThis, { document, window: target(listeners.window), HTMLElement: Element });
  /** A number box's typing and its caret. */
  class Box extends Element {
    tagName = "INPUT";
    type = "text";
    inputMode = "numeric";
    readOnly = false;
    disabled = false;
    dataset = {};
    selectionStart = 0;
    selectionEnd = 0;
    value: string;
    constructor(value: string, parent: Element) {
      super();
      this.value = value;
      this.parent = parent;
    }
    setSelectionRange(from: number, to: number) {
      this.selectionStart = from;
      this.selectionEnd = to;
    }
    tap() {
      fire("pointerdown", this);
      this.focus();
      fire("click", this);
    }
    press(digit: string) {
      this.value = this.value.slice(0, this.selectionStart) + digit + this.value.slice(this.selectionEnd);
      this.setSelectionRange(this.selectionStart + 1, this.selectionStart + 1);
    }
  }
  return { above, document, DialogElement, Element, Box };
}

describe("a sheet that turns modal under a dialog with a field half typed", () => {
  for (const title of [false, true]) {
    test(`the number keeps its caret, and nothing hears the field lose focus${title ? ", though the sheet would give focus to its title" : ""}`, () => {
      const globals = { document: globalThis.document, window: globalThis.window, HTMLElement: globalThis.HTMLElement };
      try {
        const page = focusPage();
        const { document } = page;
        const stop = trackNumberEntry(document as never, globalThis.window as never);
        const sheet = new page.DialogElement();
        const heading = new page.Element();
        heading.parent = sheet;
        const dialog = new page.DialogElement();
        page.above.push(dialog);
        const box = new page.Box("10", dialog);
        const react = hookPage();
        const mode = { set: (_modal: boolean) => {} };
        const mounted = react.mount(() => {
          const [modal, setModal] = useState(false);
          mode.set = setModal;
          useSheetDialog({ current: sheet } as never, { shown: true, modal, onCancel() {}, ...(title ? { modalFocus: { current: heading as never } } : null) });
        });
        dialog.showModal();
        box.tap();
        box.press("2");
        const heard: string[] = [];
        for (const type of ["focus", "blur", "focusin", "focusout"]) document.addEventListener(type, () => heard.push(type));
        // The heading is behind the dialog raised over the sheet, so a browser refuses it focus.
        heading.focus = () => assert.fail("focus was sent under the dialog");
        mode.set(true);
        react.settle();
        assert.equal(document.activeElement, box, "focus is back in the field");
        assert.deepEqual(heard, [], "so no field commits or drops its draft, and no number is selected anew");
        box.press("4");
        assert.equal(box.value, "24");
        // The page hears focus again once the sheet has turned.
        box.blur();
        assert.deepEqual(heard, ["blur", "focusout"]);
        stop();
        mounted.unmount();
      } finally {
        Object.assign(globalThis, globals);
      }
    });
  }
});

describe("a close the browser makes itself (nativeClose)", () => {
  function dialog(open: boolean) {
    const calls: string[] = [];
    return { calls, el: { open, showModal: () => calls.push("showModal") }, keep: { focus: () => calls.push("focus Hide") }, onClose: () => calls.push("onClose") };
  }

  test("a dialog without keepOpen still asks its owner to close", () => {
    const d = dialog(false);
    assert.equal(nativeClose(d.el, null, d.onClose), "closed");
    assert.deepEqual(d.calls, ["onClose"]);
  });

  test("while its owner keeps it open, it opens again at once with focus on the held element, and the owner is not asked", () => {
    const d = dialog(false);
    assert.equal(nativeClose(d.el, d.keep, d.onClose), "reopened");
    assert.deepEqual(d.calls, ["showModal", "focus Hide"]);
  });

  test("a close event that finds the dialog open again is left over and does nothing, held or not", () => {
    for (const keep of [null, dialog(true).keep]) {
      const d = dialog(true);
      assert.equal(nativeClose(d.el, keep, d.onClose), "ignored");
      assert.deepEqual(d.calls, []);
    }
  });
});

describe("speech roots (fresh-eyes announce A9)", () => {
  type Fake = { name: string; open?: boolean; inert: boolean; isConnected: boolean; closest(sel: string): unknown; contains(n: unknown): boolean };
  const root = (name: string, extra: Partial<Fake> = {}): Fake & HTMLElement => {
    const el: Fake = { name, inert: false, isConnected: true, closest: () => (el.inert ? {} : null), contains: (n) => n === el, ...extra };
    return el as unknown as Fake & HTMLElement;
  };

  test("the newest open root that is not inert speaks, and one gone hands back to the one below", () => {
    const roots = speechRoots();
    assert.equal(roots.top(), null);
    const sheet = root("sheet", { open: true });
    const dialog = root("dialog", { open: true });
    const offSheet = roots.add(sheet);
    const offDialog = roots.add(dialog);
    assert.equal(roots.top(), dialog);
    (dialog as unknown as Fake).inert = true;
    assert.equal(roots.top(), sheet, "an inert root took the voices");
    (dialog as unknown as Fake).inert = false;
    (dialog as unknown as Fake).open = false;
    assert.equal(roots.top(), sheet, "a closed dialog took the voices");
    (dialog as unknown as Fake).open = true;
    offDialog();
    assert.equal(roots.top(), sheet);
    offSheet();
    assert.equal(roots.top(), null);
  });

  test("a sheet that turns modal over an open dialog stays under it once raiseModalsAbove raises the dialog, whose close event never drops it", () => {
    const roots = speechRoots();
    const dialog = root("dialog", { open: true });
    roots.add(dialog);
    const sheet = root("sheet", { open: true });
    roots.add(sheet);
    assert.equal(roots.top(), sheet);
    // raiseModalsAbove closes and reopens the dialog: the registry hears no close, only the raise.
    roots.raise([dialog]);
    assert.equal(roots.top(), dialog, "the dialog raised above the sheet lost its speech");
  });

  test("each Room page keeps its own roots, so a preview's sheets never take the DM's voices", () => {
    const dms = speechRoots();
    const previews = speechRoots();
    previews.add(root("preview sheet", { open: true }));
    assert.equal(dms.top(), null);
  });

  test("listeners hear adds, drops and raises", () => {
    const roots = speechRoots();
    let heard = 0;
    roots.subscribe(() => heard++);
    const a = root("a");
    const off = roots.add(a);
    roots.raise([a]);
    off();
    off();
    assert.equal(heard, 3);
  });
});
