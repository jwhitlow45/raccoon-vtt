import { page, place, type PageElement } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dismissal, setMultiSelect, showActions, tapToken } from "../state/selection.ts";
import { INITIAL_LOCAL } from "../state/panels.ts";
import { createEscapeDiscard, escapeTarget, openStep, spendEscape, type EscapeStep } from "./escape.ts";

const none = { dialogOpen: false, editing: false, sheetOpen: false, actionBar: false, group: false };

describe("Escape in the room", () => {
  test("closes the token action bar", () => {
    assert.equal(escapeTarget({ ...none, actionBar: true }), "actionBar");
  });

  test("closes a sheet before the action bar under it", () => {
    assert.equal(escapeTarget({ ...none, sheetOpen: true, actionBar: true }), "sheet");
  });

  test("leaves dialogs, and a map pane's own field, to handle their own Escape", () => {
    assert.equal(escapeTarget({ ...none, actionBar: true, dialogOpen: true }), null);
    assert.equal(escapeTarget({ ...none, dialogOpen: true, editing: true }), null);
    assert.equal(escapeTarget({ ...none, actionBar: true, editing: true, paneField: true }), null);
    assert.equal(escapeTarget(none), null);
  });

  test("a question open in a panel comes before all of these, and waits while focus is in a text field (D-261223-007)", () => {
    const asking = { ...none, step: true };
    assert.equal(escapeTarget({ ...asking, sheetOpen: true, actionBar: true, group: true, token: true, placing: true, pane: true }), "step");
    assert.equal(escapeTarget({ ...asking, dialogOpen: true }), "step", "the sheet it stands in may be over the whole screen");
    assert.equal(escapeTarget({ ...asking, sheetOpen: true, editing: true }), "field");
    assert.equal(escapeTarget({ ...asking, dialogOpen: true, editing: true }), null);
  });

  test("a text field takes the field step before a sheet, the action bar and the selection", () => {
    assert.equal(escapeTarget({ ...none, sheetOpen: true, editing: true }), "field");
    assert.equal(escapeTarget({ ...none, actionBar: true, editing: true }), "field");
    assert.equal(escapeTarget({ ...none, group: true, token: true, editing: true }), "field");
    // The press after it, with focus out of the field, closes the sheet.
    assert.equal(escapeTarget({ ...none, sheetOpen: true }), "sheet");
  });

  test("stops placing after a sheet and a map pane, and before a field, the action bar and the selection", () => {
    const placing = { ...none, placing: true };
    assert.equal(escapeTarget(placing), "placing");
    assert.equal(escapeTarget({ ...placing, actionBar: true, group: true, token: true }), "placing");
    // A sheet that is not over the whole screen closes first, and placing goes on.
    assert.equal(escapeTarget({ ...placing, sheetOpen: true }), "sheet");
    // A map pane closes on its own handler, so the room does nothing.
    assert.equal(escapeTarget({ ...placing, pane: true, actionBar: true }), null);
    assert.equal(escapeTarget({ ...placing, editing: true, paneField: true }), null);
    // A field outside the pane keeps the pane's own handler out, so the room acts.
    assert.equal(escapeTarget({ ...placing, pane: true, editing: true }), "placing");
    // A field, in a sheet or not: placing stops first.
    assert.equal(escapeTarget({ ...placing, editing: true }), "placing");
    assert.equal(escapeTarget({ ...placing, editing: true, sheetOpen: true }), "placing");
    // A dialog, a popover's modal or a full sheet closes itself first.
    assert.equal(escapeTarget({ ...placing, dialogOpen: true }), null);
  });

  test("lets go of a held group with its bar hidden, after a sheet, a dialog and a text field, and not while the token panel shows it", () => {
    const local = tapToken(tapToken(setMultiSelect(tapToken(INITIAL_LOCAL, "a"), true), "b"), null);
    const keys = (tokenPanelShown: boolean) => {
      const what = dismissal(local, tokenPanelShown);
      return { actionBar: what === "bar", group: what === "group" };
    };
    assert.equal(escapeTarget({ ...none, ...keys(false) }), "group");
    assert.equal(escapeTarget({ ...none, ...keys(false), sheetOpen: true }), "sheet");
    assert.equal(escapeTarget({ ...none, ...keys(false), dialogOpen: true }), null);
    assert.equal(escapeTarget({ ...none, ...keys(false), editing: true }), "field");
    assert.equal(escapeTarget({ ...none, ...keys(true) }), null);
    assert.equal(escapeTarget({ ...none, ...keys(false), actionBar: dismissal(showActions(local, true), false) === "bar" }), "actionBar");
  });

  test("lets go of a token whose bar is hidden, last, and not while a map pane is open", () => {
    const hidden = showActions(tapToken(INITIAL_LOCAL, "a"), false);
    const keys = (tokenPanelShown: boolean, pane = false) => {
      const what = dismissal(hidden, tokenPanelShown, pane);
      return { actionBar: what === "bar", group: what === "group", token: what === "token" };
    };
    // After Details, or with the token panel open beside the hidden bar.
    assert.equal(escapeTarget({ ...none, ...keys(true) }), "token");
    assert.equal(escapeTarget({ ...none, ...keys(false) }), "token");
    assert.equal(escapeTarget({ ...none, ...keys(false), sheetOpen: true }), "sheet");
    assert.equal(escapeTarget({ ...none, ...keys(false), dialogOpen: true }), null);
    assert.equal(escapeTarget({ ...none, ...keys(false), editing: true }), "field");
    // A label, pin or light pane closes on Escape itself, and the token stays selected.
    assert.equal(escapeTarget({ ...none, ...keys(false, true) }), null);
    assert.equal(escapeTarget({ ...none, actionBar: true, token: true }), "actionBar");
    assert.equal(escapeTarget({ ...none, group: true, token: true }), "group");
  });

  test("Back's rule does not change with it: it puts away only a group, or a phone's bar", () => {
    // Room.tsx closes on Back for "group", and for "bar" under 900 px, never for "token".
    const backCloses = (what: ReturnType<typeof dismissal>, wide: boolean) => what === "group" || (!wide && what === "bar");
    const hidden = showActions(tapToken(INITIAL_LOCAL, "a"), false);
    assert.equal(dismissal(hidden, false), "token");
    assert.equal(backCloses(dismissal(hidden, false), false), false);
    assert.equal(backCloses(dismissal(tapToken(INITIAL_LOCAL, "a"), false), false), true);
  });
});

describe("a field that saves when it loses focus", () => {
  const press = (key: string, isComposing = false, defaultPrevented = false) => ({ key, defaultPrevented, nativeEvent: { isComposing } });

  test("Escape restores the value and the blur after it saves nothing", () => {
    let restored = 0;
    const mark = createEscapeDiscard(() => () => void restored++);
    mark.onFocus();
    assert.equal(mark.onKeyDown(press("Escape")), true);
    assert.equal(restored, 1);
    assert.equal(mark.blurSaves(), false);
    // The mark is read once: the next blur, after typing again, saves.
    assert.equal(mark.blurSaves(), true);
  });

  test("another key, and an Escape that ends an input method's text, change nothing", () => {
    let restored = 0;
    const mark = createEscapeDiscard(() => () => void restored++);
    mark.onKeyDown(press("a"));
    mark.onKeyDown(press("Escape", true));
    // As Safari sends the Escape that ended the text (lib/composing.ts).
    mark.onKeyDown({ ...press("Escape"), nativeEvent: { isComposing: false, keyCode: 229 } });
    assert.equal(restored, 0);
    assert.equal(mark.blurSaves(), true);
  });

  test("an Escape a toast already used drops nothing, and the blur after new text saves it (D-261222-733)", () => {
    let restored = 0;
    const mark = createEscapeDiscard(() => () => void restored++);
    mark.onFocus();
    assert.equal(mark.onKeyDown(press("Escape", false, true)), false);
    assert.equal(restored, 0, "the text stays");
    assert.equal(mark.blurSaves(), true);
  });

  test("typing clears a mark whose blur never came, so the next blur saves", () => {
    const mark = createEscapeDiscard(() => () => {});
    mark.onKeyDown(press("Escape"));
    mark.onType();
    assert.equal(mark.blurSaves(), true);
  });

  test("a later focus clears a mark whose blur never came", () => {
    const mark = createEscapeDiscard(() => () => {});
    mark.onKeyDown(press("Escape"));
    mark.onFocus();
    assert.equal(mark.blurSaves(), true);
  });
});

describe("the question Escape answers", () => {
  const box = (into: PageElement, tag = "div") => {
    const el = page.createElement(tag);
    into.appendChild(el);
    return el;
  };
  const step = (el: PageElement): EscapeStep => ({ el: el as never, cancel: () => {} });
  const nearest = (steps: EscapeStep[], modals: PageElement[] = []) => openStep(steps, modals as never[]);

  test("is the newest on show", (t) => {
    const at = place();
    t.after(() => at.remove());
    const [older, newer] = [step(box(at.root)), step(box(at.root))];
    assert.ok(nearest([]) === null);
    assert.ok(nearest([older, newer]) === newer);
    (newer.el as unknown as PageElement).setAttribute("hidden", "");
    assert.ok(nearest([older, newer]) === older, "one put away is out of sight");
  });

  test("is never one under a modal, unless it stands inside every modal open", (t) => {
    const at = place();
    t.after(() => at.remove());
    const sheet = box(at.root);
    const inside = step(box(sheet));
    const over = box(at.root);
    assert.ok(nearest([inside], [sheet]) === inside);
    assert.ok(nearest([step(box(at.root))], [sheet]) === null);
    assert.ok(nearest([inside], [sheet, over]) === null, "a picker over the sheet closes first");
  });
});

test("an Escape that took back a drag is used up with the repeats of the key held down, other keys meanwhile or not, until it is let go or pressed anew", () => {
  for (const ends of ["keyup", "keydown"]) {
    const keys = new EventTarget();
    const heard: string[] = [];
    const key = (name: string, repeat = false, type = "keydown") => Object.assign(new Event(type, { cancelable: true }), { key: name, repeat });
    const send = (e: Event) => void keys.dispatchEvent(e);
    const press = key("Escape");
    spendEscape(press, keys);
    keys.addEventListener("keydown", (e) => void (e.defaultPrevented || heard.push((e as KeyboardEvent).key)));
    assert.equal(press.defaultPrevented, true);
    for (const e of [key("Escape", true), key("Shift"), key("Shift", false, "keyup"), key("Escape", true)]) send(e);
    assert.deepEqual(heard, ["Shift"]);
    send(key("Escape", false, ends));
    send(key("Escape", true));
    assert.deepEqual(heard.slice(1), ends === "keyup" ? ["Escape"] : ["Escape", "Escape"], `once its ${ends} is through, the key is the room's`);
  }
});
