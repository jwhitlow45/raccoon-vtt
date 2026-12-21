import assert from "node:assert/strict";
import { test } from "node:test";
import type { FocusTarget } from "../../lib/keyboardField.ts";

/*
 * The fit as the page runs it (docs/design/design-v1-interface-sizes.md
 * 3.3): layout.ts fits once as it loads and then in its resize listener,
 * reading the steady window, which a keyboard holds. readSteady(), which
 * renders call, never fits and never tells anyone. A window that a test
 * sizes and resizes, a touch screen, and a phone that stored 200%.
 */

const win = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844 });
const doc: { activeElement: FocusTarget | null } = { activeElement: null };
const stored = new Map<string, string>([["rvtt.uiScale", "2"]]);
Object.assign(globalThis, {
  window: win,
  document: doc,
  matchMedia: () => ({ matches: true }),
  localStorage: {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, String(v)),
    removeItem: (k: string) => void stored.delete(k),
  },
});

const settings = await import("./settings.ts");
const { readSteady } = await import("./layout.ts");

const TEXT_FIELD: FocusTarget = { tagName: "INPUT", type: "text" };

/** Sizes the window, and tells the page as a browser does unless `quietly`, as between the change and its resize event. */
function resize(width: number, height: number, quietly = false): void {
  win.innerWidth = width;
  win.innerHeight = height;
  if (!quietly) win.dispatchEvent(new Event("resize"));
}

/** How many times the size shown was announced while `run` ran. */
function announced(run: () => void): number {
  let calls = 0;
  const stop = settings.subscribeUiScale(() => calls++);
  try {
    run();
  } finally {
    stop();
  }
  return calls;
}

test("as the page loads, a 390 px phone that chose 200% shows 150%, and the layout reads 260 px", () => {
  assert.equal(settings.chosenUiScale(), 2);
  assert.equal(settings.uiScale(), 1.5);
  assert.deepEqual(readSteady(), { size: { width: 260, height: 844 / 1.5 }, held: false });
  assert.equal(readSteady(), readSteady(), "a read that changes nothing hands back the same size");
});

test("readSteady() never fits and never tells anyone, however often a render reads it", () => {
  const calls = announced(() => {
    // Between the window's change and its resize event, a render divides the new window by the old size.
    resize(1440, 900, true);
    for (let i = 0; i < 5; i++) assert.deepEqual(readSteady().size, { width: 960, height: 600 });
    assert.equal(settings.uiScale(), 1.5, "a read fitted the size");
  });
  assert.equal(calls, 0);
  // The resize event then fits once and tells every reader at once.
  assert.equal(
    announced(() => resize(1440, 900)),
    1,
  );
  assert.equal(settings.uiScale(), 2);
  assert.deepEqual(readSteady().size, { width: 720, height: 450 });
});

test("a crossing changes the size once, and a resize that crosses nothing tells no one", () => {
  resize(1440, 900);
  assert.equal(
    announced(() => resize(1440, 599)),
    1,
  );
  assert.equal(settings.uiScale(), 1.5);
  assert.equal(
    announced(() => resize(1440, 560)),
    0,
  );
  assert.equal(
    announced(() => resize(1440, 449)),
    1,
  );
  assert.equal(settings.uiScale(), 1.3);
  resize(1440, 900);
  assert.equal(settings.uiScale(), 2);
});

test("a keyboard that shrinks the page keeps the size while someone types, and lets it go when the page grows back", () => {
  resize(390, 844);
  assert.equal(settings.uiScale(), 1.5);
  doc.activeElement = TEXT_FIELD;
  // 390 x 400 would show 130%: the held 390 x 844 keeps 150%, and nobody hears of a change.
  assert.equal(
    announced(() => resize(390, 400)),
    0,
  );
  assert.equal(settings.uiScale(), 1.5);
  assert.deepEqual(readSteady(), { size: { width: 260, height: 844 / 1.5 }, held: true });
  // The keyboard closes and the page grows back.
  doc.activeElement = null;
  assert.equal(
    announced(() => resize(390, 844)),
    0,
  );
  assert.equal(readSteady().held, false);
  // With nothing being typed, a page that short is the window to fit.
  assert.equal(
    announced(() => resize(390, 400)),
    1,
  );
  assert.equal(settings.uiScale(), 1.3);
  resize(390, 844);
});

test("a change of the chosen size fits the window it has, and a phone turned steps between 150% and 130%", () => {
  resize(390, 844);
  settings.setUiScale(1.5);
  assert.equal(settings.uiScale(), 1.5);
  resize(844, 390);
  assert.equal(settings.uiScale(), 1.3);
  assert.deepEqual(readSteady().size, { width: 844 / 1.3, height: 300 });
  resize(390, 844);
  assert.equal(settings.uiScale(), 1.5);
  settings.setUiScale(2);
  assert.equal(settings.uiScale(), 1.5, "the phone still shows 150%");
  assert.equal(settings.chosenUiScale(), 2);
});

test("the resize listener tells the crossing listeners when the layout crosses 900 px, at the same size too, before anyone hears of a new size", () => {
  const heard: string[] = [];
  const stops = [settings.subscribeWideCrossing(() => heard.push("crossed")), settings.subscribeUiScale(() => heard.push(`size ${settings.uiScale()}`))];
  try {
    resize(1440, 900);
    settings.setUiScale(1.5);
    heard.length = 0;
    // SOL-F4-006: 960 px wide, then 898.7, at 150% both times.
    resize(1348, 900);
    assert.deepEqual(heard, ["crossed"]);
    resize(1440, 900);
    assert.deepEqual(heard, ["crossed", "crossed"]);
    resize(1400, 900);
    assert.deepEqual(heard, ["crossed", "crossed"], "933 px, still on its side");
    // 200% lays the laptop out 720 px wide, and a window made 599 px tall shows 150%, 960 px wide.
    settings.setUiScale(2);
    resize(1440, 900);
    heard.length = 0;
    resize(1440, 599);
    assert.deepEqual(heard, ["crossed", "size 1.5"]);
  } finally {
    for (const stop of stops) stop();
  }
});
