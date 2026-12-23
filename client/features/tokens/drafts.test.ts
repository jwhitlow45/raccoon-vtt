import { assertFocus, page, PageEvent, place, pointer, press, settled, type, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { ReactElement } from "react";
import type { CommitBy, NumberFieldHandle } from "./ui.tsx";

const { createElement, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { draftMark, NumberField, Stepper, TextField } = await import("./ui.tsx");

test("a draft is the person's from the first keystroke until the field is left, Escape or a reset, and only leaving it commits", () => {
  for (const typed of [false, true]) {
    assert.deepEqual(draftMark(typed, "type"), { typed: true, commits: false });
    assert.deepEqual(draftMark(typed, "focus"), { typed, commits: false }, "focus says nothing: a window that comes back gives it with no blur before");
    for (const out of ["blur", "gone"] as const) assert.deepEqual(draftMark(typed, out), { typed: false, commits: typed });
    for (const drop of ["discard", "reset"] as const) assert.deepEqual(draftMark(typed, drop), { typed: false, commits: false });
  }
});

/*
 * The same rules on a live page (components/testing/dom.ts): a value that
 * arrives while the field has focus, and every way out of it.
 */
let at = place();
let root = createRoot(at.root as never);
const draw = async (what: ReactElement | null) => {
  root.render(what);
  await settled();
};
afterEach(async () => {
  root.unmount();
  await settled();
  at.remove();
  at = place();
  root = createRoot(at.root as never);
});
const box = () => (at.root.querySelector("input") ?? at.root.querySelector("textarea")) as PageInput;
const enter = async (select = true) => {
  box().focus();
  if (select) box().setSelectionRange(0, box().value.length);
  await settled();
};
const out = async () => {
  box().blur();
  await settled();
};

describe("a field nobody typed in", () => {
  let sent: string[] = [];
  const note = (value: string) => createElement(TextField, { label: "Note", value, multiline: true, onCommit: (v) => sent.push(v) });
  beforeEach(() => {
    sent = [];
  });

  test("follows a note edited elsewhere while someone rests in it, and leaving it sends nothing", async () => {
    await draw(note("Old"));
    await enter(false);
    await draw(note("New"));
    assert.equal(box().value, "New");
    await out();
    assert.deepEqual(sent, []);
  });

  test("sends nothing as it is taken away, and what was typed is sent then", async () => {
    await draw(note("Old"));
    await enter(false);
    await draw(null);
    assert.deepEqual(sent, []);
    await draw(note("Old"));
    await enter();
    await type("Hi");
    await draw(null);
    assert.deepEqual(sent, ["Hi"]);
  });

  test("once typed in, keeps what was typed through a change from elsewhere and the window coming back", async () => {
    await draw(note("Old"));
    await enter();
    await type("Mine");
    await draw(note("Theirs"));
    box().dispatchEvent(new PageEvent("focus", { bubbles: false }));
    box().dispatchEvent(new PageEvent("focusin"));
    await draw(note("Theirs again"));
    assert.equal(box().value, "Mine");
    await out();
    assert.deepEqual(sent, ["Mine"]);
  });

  test("Escape gives the draft back to the stored value, which it follows from then on", async () => {
    await draw(note("Old"));
    await enter();
    await type("Mine");
    await press("Escape");
    assert.equal(box().value, "Old");
    await enter(false);
    await draw(note("New"));
    assert.equal(box().value, "New");
    await out();
    assert.deepEqual(sent, []);
  });

  test("text its caller refused stays, and leaving it again asks no second time", async () => {
    await draw(note("Old"));
    await enter();
    await type("Bad link");
    await out();
    await enter(false);
    await out();
    assert.equal(box().value, "Bad link");
    assert.deepEqual(sent, ["Bad link"]);
  });
});

describe("a number field", () => {
  let sent: [number | null, CommitBy][] = [];
  const ref = createRef<NumberFieldHandle>();
  const max = (value: number, more: Partial<Parameters<typeof NumberField>[0]> = {}) => createElement(NumberField, { ref, label: "Max HP", value, min: 1, max: 99, onCommit: (n, by) => sent.push([n, by]), ...more });
  beforeEach(() => {
    sent = [];
  });

  test("says how it was left: a key, any other way, or taken away", async () => {
    const button = page.createElement("button");
    page.body.appendChild(button);
    const ways: [CommitBy, () => Promise<void>][] = [
      ["key", () => press("Enter")],
      ["key", () => press("Tab")],
      ["blur", () => pointer(button)],
      ["gone", () => draw(null)],
    ];
    for (const [by, go] of ways) {
      await draw(max(10));
      await enter();
      await type("24");
      await go();
      assert.deepEqual(sent, [[24, by]]);
      sent = [];
      await draw(null);
    }
    page.body.removeChild(button);
  });

  test("a Tab that went nowhere is over once it is let go", async () => {
    await draw(max(10));
    await enter();
    await type("24");
    const stay = (e: PageEvent) => e.preventDefault();
    page.addEventListener("keydown", stay);
    await press("Tab");
    page.removeEventListener("keydown", stay);
    assertFocus(box());
    await out();
    assert.deepEqual(sent, [[24, "blur"]]);
  });

  test("the Enter that ends an input method's word leaves the field as it is", async () => {
    await draw(max(10));
    await enter();
    await type("24");
    await press("Enter", { isComposing: true });
    assertFocus(box());
    assert.deepEqual(sent, []);
  });

  test("reset puts the stored number back, selected if the old one was, and sends nothing then or later", async () => {
    await draw(max(10));
    for (const leave of [out, () => draw(null)]) {
      await draw(max(10));
      await enter();
      await type("24");
      ref.current!.reset();
      await settled();
      assert.equal(box().value, "10");
      await draw(max(11));
      assert.equal(box().value, "11", "it follows from then on");
      await enter();
      await leave();
      assert.deepEqual(sent, []);
    }
    // Entered but refused, so the field shows a number that is not stored and nobody is typing.
    await draw(max(10));
    await enter();
    await type("24");
    await out();
    await enter();
    ref.current!.reset();
    await settled();
    assert.deepEqual([box().value, box().selectionStart, box().selectionEnd], ["10", 0, 2]);
    await draw(max(12));
    assert.equal(box().value, "12", "it follows again");
  });

  test("a number that arrives under focus is selected whole, and one drawn with its own change is never met half way", async () => {
    await draw(max(10));
    await enter();
    // Focus and a key may land the moment React has drawn, before anything it left for later.
    root.render(max(24));
    await new Promise<void>((done) => queueMicrotask(() => queueMicrotask(() => queueMicrotask(done))));
    await settled();
    assert.deepEqual([box().value, box().selectionStart, box().selectionEnd], ["24", 0, 2]);
    await type("3");
    assert.equal(box().value, "3");
  });

  test("a stored number out of bounds is sent back in them only once someone types", async () => {
    await draw(max(500));
    await enter();
    await out();
    assert.deepEqual(sent, []);
    assert.equal(box().value, "500");
  });

  test("a stepper's number follows its buttons while it has focus", async () => {
    const steps: number[] = [];
    const step = (value: number) => createElement(Stepper, { label: "Level", value, step: 1, min: 1, max: 9, onChange: (n) => steps.push(n) });
    await draw(step(3));
    await enter();
    await draw(step(4));
    assert.equal(box().value, "4");
    await out();
    assert.deepEqual(steps, []);
  });
});
