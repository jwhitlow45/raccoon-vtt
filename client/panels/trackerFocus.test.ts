import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { INPUT_ATTR, type InputModality } from "../lib/inputModality.ts";

/*
 * Where focus goes as a fight ends or starts (TrackerPanel.tsx
 * useFocusAcross), on a page of stand-in elements. Server rendering runs no
 * effects, so the hook's layout effect is caught as it renders and run here
 * once the stand-ins of the other half are in place, as React runs it after
 * a commit.
 */

const captureKey = Symbol.for("tracker-focus-layout");
let effect: (() => void) | null = null;
(globalThis as Record<symbol, unknown>)[captureKey] = (run: () => void) => {
  effect = run;
};
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/panels/TrackerPanel.tsx")) return result;
    const source = String(result.source);
    const replaced = source.replaceAll("useLayoutEffect(", 'globalThis[Symbol.for("tracker-focus-layout")](');
    assert.notEqual(source, replaced, "the hand-off is a layout effect to catch");
    return { ...result, source: replaced };
  },
});

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { useFocusAcross } = await import("./TrackerPanel.tsx");

/** An element as the hand-off reads it: on the page or not, and what it holds. */
class El {
  isConnected = true;
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  focus(): void {
    page.activeElement = this;
  }
  getClientRects() {
    return [1];
  }
  closest(_selector: string): El | null {
    return null;
  }
}

/** The tracker's box, in a pane whose home is the Initiative tab. */
class Box extends El {
  held: El[] = [];
  /** What the box finds for a selector: a player's tracker has no way to start a fight and no turn button. */
  next: El | null = null;
  parentElement = null;
  contains(el: El): boolean {
    return this.held.includes(el);
  }
  querySelector(): El | null {
    return this.next;
  }
  override closest(selector: string): El | null {
    return selector === "[data-focus-home]" ? pane : null;
  }
}

const tab = new El("the Initiative tab");
const pane = Object.assign(new El("the pane"), { parentElement: null, getAttribute: () => "tab", ownerDocument: { getElementById: () => tab } });
const body = new El("the page");
let input: InputModality | null = null;
const page = { body, activeElement: body as El, documentElement: { getAttribute: (name: string) => (name === INPUT_ATTR ? input : null) } };
Object.assign(globalThis, { document: page, HTMLElement: El });

/**
 * One mount of the hook, drawn once for each step: whether a fight runs
 * then, the button of this device's own press that waits for the server,
 * and what happens on the page before that draw. As the fight flips,
 * all the box held is off the page by the time the layout effect runs, and
 * a focused control's focus is on the page. Gives back what has focus after.
 */
function through(box: Box, steps: readonly { running: boolean; pressed?: El; before?: () => void }[]): string {
  page.activeElement = body;
  function Mount() {
    const [at, setAt] = useState(0);
    const step = steps[at]!;
    step.before?.();
    (useFocusAcross(step.running, (step.pressed ?? null) as never) as { current: unknown }).current = box;
    if (at > 0 && steps[at - 1]!.running !== step.running) {
      for (const el of box.held) el.isConnected = false;
      if (!page.activeElement.isConnected) page.activeElement = body;
    }
    effect!();
    if (at < steps.length - 1) setAt(at + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Mount));
  return page.activeElement.name;
}

test("a player who typed their Initiative and then went to the map keeps focus there as the fight ends", () => {
  const box = new Box("a player's tracker");
  const field = new El("the Initiative field");
  const played = through(box, [
    { running: true },
    {
      running: true,
      before: () => {
        box.held = [field];
        field.focus();
        input = "keys";
      },
    },
    // Enter closes the field, which React takes away with no blur. Then the click on the map, and an arrow that moves the token.
    {
      running: true,
      before: () => {
        field.isConnected = false;
        box.held = [new El("the value's button")];
        page.activeElement = body;
      },
    },
    { running: false },
  ]);
  assert.equal(played, "the page");
});

test("this device's own press hands focus on as the fight ends or starts: to the DM's next control, or where there is none to the Initiative tab", () => {
  input = "keys";
  for (const running of [true, false]) {
    for (const next of [true, false]) {
      const box = new Box("the tracker");
      const pressed = new El("the pressed button");
      box.held = [pressed];
      box.next = next ? new El("the next control") : null;
      const to = next ? "the next control" : "the Initiative tab";
      const what = `${next ? "a next control" : "none"}, ${running ? "ends" : "starts"}`;
      const focus = () => pressed.focus();
      assert.equal(through(box, [{ running, before: focus }, { running, pressed }, { running: !running }]), to, what);
      assert.equal(through(box, [{ running, before: () => ((pressed.isConnected = true), focus()) }, { running: !running, pressed }]), to, `${what}, at once`);
    }
  }
});

test("a fight another device ends or starts sends focus from the tracker to the Initiative tab, where the Enter of a number being typed starts nothing", () => {
  input = "keys";
  for (const running of [true, false]) {
    const box = new Box("the DM's tracker");
    const field = new El("the Initiative field");
    const button = new El("End the fight");
    box.next = new El("the next control");
    const reset = (el: El) => () => {
      box.held = [field, button];
      for (const held of box.held) held.isConnected = true;
      el.focus();
    };
    const what = running ? "ends" : "starts";
    assert.equal(through(box, [{ running, before: reset(field) }, { running: !running }]), "the Initiative tab", `${what} under a field`);
    assert.equal(through(box, [{ running, before: reset(button) }, { running: !running }]), "the Initiative tab", `${what} under a button not pressed`);
    // The server refused this device's press, and later another device's went through.
    assert.equal(through(box, [{ running, before: reset(button) }, { running, pressed: button }, { running }, { running: !running }]), "the Initiative tab", `${what} after a refused press`);
    // This device's press, with focus moved on to a field before the answer.
    assert.equal(through(box, [{ running, before: reset(button) }, { running, pressed: button }, { running, pressed: button, before: () => field.focus() }, { running: !running }]), "the Initiative tab", `${what} with focus on in a field`);
  }
});

test("after a click on End the fight nothing takes focus, so a held Space moves the map and starts no fight", () => {
  for (const [last, to] of [["pointer", "the page"], ["keys", "the first way to start"]] as const) {
    input = last;
    const box = new Box("the DM's tracker");
    const end = new El("End the fight");
    box.held = [end];
    box.next = new El("the first way to start");
    assert.equal(through(box, [{ running: true, before: () => end.focus() }, { running: true, pressed: end }, { running: false }]), to, last);
  }
});
