import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, before, describe, mock, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Opener } from "./opener.ts";

/*
 * Server rendering runs no effects, so the return hook's layout effect is
 * caught as it renders, and a test runs it and its cleanup as React does
 * around a commit.
 */
type LayoutEffect = () => (() => void) | void;
const captureKey = Symbol.for("opener-test-layout");
let caught: LayoutEffect[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: LayoutEffect) => void caught.push(run);
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/lib/opener.ts")) return result;
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    return { ...result, source: source.replaceAll("useLayoutEffect(", 'globalThis[Symbol.for("opener-test-layout")](') };
  },
});

const { createOpenerRecord, findOpener, focusTwice, markedControl, openerChain, openerOf, useLayerOpener, useReturnOnClose } = await import("./opener.ts");

/**
 * A small page of elements, enough for the opener's selectors: a tag,
 * `[attr]`, `[attr="value"]`, `tag[attr]`, joined by commas, with a
 * `:not(...)` part ignored.
 */
class El {
  parentElement: El | null = null;
  children: El[] = [];
  attrs = new Map<string, string>();
  scrollTop = 0;
  readonly tagName: string;
  readonly text: string;
  constructor(tagName: string, attrs: Record<string, string> = {}, text = "") {
    this.tagName = tagName;
    this.text = text;
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  get isConnected(): boolean {
    let at: El | null = this;
    while (at.parentElement) at = at.parentElement;
    return at.tagName === "BODY";
  }
  add(...kids: El[]): this {
    for (const kid of kids) {
      kid.parentElement = this;
      this.children.push(kid);
    }
    return this;
  }
  remove(): void {
    const parent = this.parentElement;
    if (!parent) return;
    parent.children = parent.children.filter((c) => c !== this);
    this.parentElement = null;
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }
  contains(other: unknown): boolean {
    for (let at = other as El | null; at; at = at.parentElement) if (at === this) return true;
    return false;
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const one = part.trim().replace(/:not\(.*\)$/, "");
      const m = /^([a-z0-9]*)((?:\[[^\]]+\])*)$/.exec(one);
      if (!m) return false;
      if (m[1] && m[1].toUpperCase() !== this.tagName) return false;
      for (const attr of m[2]!.match(/\[[^\]]+\]/g) ?? []) {
        const [, name, value] = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(attr)!;
        if (!this.attrs.has(name!)) return false;
        if (value !== undefined && this.attrs.get(name!) !== value) return false;
      }
      return true;
    });
  }
  closest(selector: string): El | null {
    for (let at: El | null = this; at; at = at.parentElement) if (at.matches(selector)) return at;
    return null;
  }
  querySelectorAll(selector: string): El[] {
    const out: El[] = [];
    const walk = (el: El) => {
      for (const c of el.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): El | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const h = (tag: string, attrs: Record<string, string> = {}, text = "") => new El(tag.toUpperCase(), attrs, text);
const asEl = (el: El) => el as unknown as HTMLElement;

function fakeDoc(body: El) {
  const listeners = new Map<string, (e: Event) => void>();
  const queued: (() => void)[] = [];
  const doc = {
    body: asEl(body),
    activeElement: asEl(body) as Element | null,
    addEventListener: (type: string, fn: (e: Event) => void) => void listeners.set(type, fn),
    removeEventListener: (type: string) => void listeners.delete(type),
  };
  const record = createOpenerRecord(doc, (run) => void queued.push(run));
  return {
    doc,
    record,
    focus(el: El) {
      doc.activeElement = asEl(el);
      listeners.get("focusin")?.({ target: el } as unknown as Event);
    },
    press(el: El) {
      listeners.get("click")?.({ target: el } as unknown as Event);
    },
    down(el: El) {
      listeners.get("pointerdown")?.({ target: el } as unknown as Event);
    },
    key(key: string) {
      listeners.get("keydown")?.({ key } as unknown as Event);
    },
    nextTask() {
      for (const run of queued.splice(0)) run();
    },
  };
}

describe("found again", () => {
  test("by element, by mark, and by name and place among namesakes", () => {
    const first = h("button", {}, "Notes");
    const second = h("button", {}, "Notes");
    const marked = h("div", { "data-opener": "journal-new" }).add(h("button", {}, "New page"));
    const tool = h("button", { "data-tool": "fit" }, "Fit");
    const body = h("body").add(first, second, marked, tool);
    const b = asEl(body);
    assert.equal(findOpener(b, openerOf(b, asEl(second))), asEl(second));

    const byName = openerOf(b, asEl(second));
    second.remove();
    const again = h("button", {}, "Notes");
    body.add(again);
    assert.equal(findOpener(b, byName), asEl(again), "the second Notes comes back to the second");

    const byMark = openerOf(b, asEl(marked.children[0]!));
    marked.remove();
    const moved = h("div", { "data-opener": "journal-new" }).add(h("button", {}, "New page"));
    body.add(moved);
    assert.equal(findOpener(b, byMark), asEl(moved.children[0]!));

    const byTool = openerOf(b, asEl(tool));
    assert.equal(byTool.id, "tool:fit");
    tool.remove();
    const tool2 = h("button", { "data-tool": "fit" }, "Fit");
    body.add(tool2);
    assert.equal(findOpener(b, byTool), asEl(tool2));
    assert.equal(markedControl(b, "tool:fit"), asEl(tool2));
  });

  test("a removed opener with a mark finds nothing, not a namesake", () => {
    const row = h("div", { "data-opener": "area-1" }).add(h("button", {}, "Damage"));
    const other = h("div", { "data-opener": "area-2" }).add(h("button", {}, "Damage"));
    const body = h("body").add(row, other);
    const b = asEl(body);
    const opener = openerOf(b, asEl(row.children[0]!));
    row.remove();
    assert.equal(findOpener(b, opener), null);
  });
});

describe("the chain through a closed layer", () => {
  test("an opener in a layer that closed stands for that layer's opener", () => {
    const fit = h("button", {}, "Fit");
    const result = h("button", {}, "Theme");
    const search = h("dialog").add(result);
    const body = h("body").add(fit, search);
    const b = asEl(body);
    const openers = new Map<unknown, Opener | null>([[search, openerOf(b, asEl(fit))]]);
    const fromResult = openerOf(b, asEl(result));
    assert.equal(openerChain(fromResult, openers)?.el, asEl(result), "while the search shows, its result is the opener");
    search.remove();
    assert.equal(openerChain(fromResult, openers)?.el, asEl(fit));
  });

  test("an opener gone from a layer that stays is kept, to be found again", () => {
    const tile = h("button", {}, "Log");
    const sheet = h("section").add(tile);
    const body = h("body").add(sheet);
    const openers = new Map<unknown, Opener | null>([[sheet, openerOf(asEl(body), asEl(h("button", {}, "Panels")))]]);
    const fromTile = openerOf(asEl(body), asEl(tile));
    tile.remove();
    assert.equal(openerChain(fromTile, openers), fromTile);
  });

  test("a closed layer opened with no opener, by Ctrl+K, leaves none", () => {
    const field = h("input", { "aria-label": "Search" });
    const search = h("dialog").add(field);
    const body = h("body").add(h("input", { "aria-label": "Search" }), search);
    const openers = new Map<unknown, Opener | null>([[search, null]]);
    const fromField = openerOf(asEl(body), asEl(field));
    search.remove();
    assert.equal(openerChain(fromField, openers), null);
  });

  test("a loop of layers ends", () => {
    const a = h("button", {}, "A");
    const layer = h("div").add(a);
    const opener = openerOf(asEl(h("body")), asEl(a));
    const openers = new Map<unknown, Opener | null>([[layer, opener]]);
    assert.equal(openerChain(opener, openers), opener);
  });
});

describe("the page's opener record", () => {
  test("a press that does not focus is the opener for its own task only", () => {
    const panels = h("button", {}, "Panels");
    const body = h("body").add(panels);
    const page = fakeDoc(body);
    page.press(panels);
    assert.equal(page.record.read()?.el, asEl(panels), "Safari: the click's own layer reads it");
    page.nextTask();
    assert.equal(page.record.read(), null, "a layer opened later by a key or a map tap does not");
  });

  test("a press on no control clears an earlier one", () => {
    const fit = h("button", {}, "Fit");
    const canvas = h("canvas");
    const body = h("body").add(fit, canvas);
    const page = fakeDoc(body);
    page.press(fit);
    page.press(canvas);
    assert.equal(page.record.read(), null);
  });

  test("a later focus clears the press, and what has focus is the opener", () => {
    const fit = h("button", {}, "Fit");
    const field = h("input");
    const body = h("body").add(fit, field);
    const page = fakeDoc(body);
    page.press(fit);
    page.focus(field);
    assert.equal(page.record.read()?.el, asEl(field));
  });

  test("a control inside the press counts, not the card around it", () => {
    const icon = h("span");
    const button = h("button", { "aria-label": "Close Log" }).add(icon);
    const body = h("body").add(h("div").add(button));
    const page = fakeDoc(body);
    page.press(icon);
    assert.equal(page.record.read()?.el, asEl(button));
  });

  test("what had focus and was removed in the same commit is the opener, once", () => {
    const tile = h("button", {}, "Log");
    const list = h("section").add(tile);
    const body = h("body").add(list);
    const page = fakeDoc(body);
    page.focus(tile);
    list.remove();
    page.doc.activeElement = asEl(body);
    assert.equal(page.record.read()?.el, asEl(tile));
    body.add(list);
    page.doc.activeElement = asEl(body);
    assert.equal(page.record.read(), null, "focus left on purpose, with its control still there, leaves no opener");
  });

  test("a press on the map holds through a key and the page home, until a control's press or focus elsewhere (D-261222-731 r1)", () => {
    const map = h("div");
    map.closest = (selector: string) => (selector === ".konvajs-content" ? map : null);
    const row = h("button", {}, "Goblin");
    const home = h("div", { "data-focus-page": "" });
    const page = fakeDoc(h("body").add(map, row, home));
    const { record } = page;
    assert.equal(record.onMap(), false, "nothing pressed yet");
    const cases: [string, () => void, boolean][] = [
      ["Escape, which closes the layer", () => page.key("Escape"), true],
      ["a key that moves no focus, such as an arrow", () => page.key("ArrowRight"), true],
      ["focus on the page home", () => page.focus(home), true],
      ["the map press's own click", () => page.press(map), true],
      ["focus on a control", () => page.focus(row), false],
      ["a pointer on a control", () => page.down(row), false],
      ["a click alone on a control, as a screen reader sends", () => page.press(row), false],
    ];
    for (const [what, act, after] of cases) {
      page.down(map);
      assert.equal(record.onMap(), true);
      act();
      assert.equal(record.onMap(), after, what);
    }
  });

  test("a press on the map noted before a script takes focus stands again once it gives focus back, and one that was over does not", () => {
    const map = h("div");
    map.closest = (selector: string) => (selector === ".konvajs-content" ? map : null);
    const field = h("input", {}, "HP change");
    const page = fakeDoc(h("body").add(map, field));
    const { record } = page;
    page.down(map);
    const back = record.holdMapPress();
    page.focus(field);
    assert.equal(record.onMap(), false, "focus landed in the field");
    back();
    assert.equal(record.onMap(), true, "the press stands again");

    page.focus(field);
    const none = record.holdMapPress();
    none();
    assert.equal(record.onMap(), false, "no press on the map to put back");
  });
});

/** A page as the module's own `document`, where focus lands on what is drawn and not inert. */
function livePage(...kids: El[]) {
  const body = h("body").add(...kids);
  const page = fakeDoc(body);
  const drawn = (el: El): El =>
    Object.assign(el, {
      getClientRects: () => [{}],
      focus: () => {
        if (el.isConnected && el.closest("[inert]") === null) page.focus(el);
      },
    });
  body.querySelectorAll("button").forEach(drawn);
  const document = Object.assign(page.doc, { querySelectorAll: (selector: string) => body.querySelectorAll(selector) });
  return { ...page, body, drawn, document };
}

const real = { document: (globalThis as { document?: unknown }).document, HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement };
const showPage = (document: unknown) => void Object.assign(globalThis, { document, HTMLElement: El });
const restorePage = () => void Object.assign(globalThis, real);

describe("focus in two tries", () => {
  before(() => mock.timers.enable({ apis: ["setTimeout"] }));
  after(() => {
    mock.timers.reset();
    restorePage();
  });

  function setUp() {
    const open = h("button", {}, "Open");
    const pane = h("div").add(open);
    const map = h("main").add(pane);
    const panels = h("button", {}, "Panels");
    const page = livePage(map, panels);
    showPage(page.document);
    const log = { over: 0 };
    return { open, pane, map, panels, page, log, tryIt: () => focusTwice(asEl(open), () => void log.over++), has: () => (page.doc.activeElement as unknown as El).textContent };
  }

  test("lands at once where nothing holds the page, and is over in the next task", () => {
    const { tryIt, has, log } = setUp();
    tryIt();
    assert.deepEqual([has(), log.over], ["Open", 0]);
    mock.timers.tick(0);
    assert.deepEqual([has(), log.over], ["Open", 1]);
  });

  test("under a sheet over the whole screen it lands once the sheet has closed, after the page sent focus to Panels", () => {
    const { tryIt, has, log, map, panels, page } = setUp();
    map.attrs.set("inert", "");
    tryIt();
    assert.notEqual(has(), "Open");
    map.attrs.delete("inert");
    page.focus(panels);
    assert.equal(log.over, 0, "the request stands until the second try");
    mock.timers.tick(0);
    assert.deepEqual([has(), log.over], ["Open", 1]);
  });

  test("a second try that does not land is the last", () => {
    const { tryIt, has, log, map, panels, page } = setUp();
    map.attrs.set("inert", "");
    page.focus(panels);
    tryIt();
    mock.timers.tick(0);
    assert.deepEqual([has(), log.over], ["Panels", 1]);
    map.attrs.delete("inert");
    mock.timers.tick(1000);
    assert.deepEqual([has(), log.over], ["Panels", 1]);
  });

  test("what left the page before the second try takes nothing and leaves the request standing", () => {
    const { tryIt, log, pane, panels, page } = setUp();
    tryIt();
    pane.remove();
    page.focus(panels);
    mock.timers.tick(0);
    assert.equal(log.over, 0);
  });
});

describe("the return as a layer closes", () => {
  // One page for all of them, since the module keeps one record for the page's life.
  const fit = h("button", {}, "Fit");
  const row = h("button", {}, "Show Door on the map");
  const page = livePage(fit, row);
  const has = () => (page.doc.activeElement as unknown as El).textContent;
  before(() => showPage(page.document));
  after(restorePage);

  /** A layer on the page with a button, opened from what has focus. */
  function openLayer(name: string) {
    const inside = page.drawn(h("button", {}, name));
    const layer = h("div").add(inside);
    let askedAgain = () => {};
    caught = [];
    function Layer() {
      askedAgain = useReturnOnClose({ current: asEl(layer) });
      return null;
    }
    renderToStaticMarkup(createElement(Layer));
    page.body.add(layer);
    const close = caught.map((run) => run());
    return {
      inside,
      askedAgain,
      /** As React takes it off the page: the cleanup first, then the element, then the microtasks. */
      async close() {
        for (const run of close) run?.();
        const held = layer.contains(page.doc.activeElement);
        layer.remove();
        if (held) page.doc.activeElement = asEl(page.body);
        await Promise.resolve();
      },
    };
  }

  test("goes to what opened it", async () => {
    page.focus(fit);
    const pane = openLayer("Open");
    page.focus(pane.inside);
    await pane.close();
    assert.equal(has(), "Fit");
  });

  test("goes to the control that sent focus into it since, and so does what was opened from inside it", async () => {
    page.focus(fit);
    const pane = openLayer("Open");
    page.focus(row);
    pane.askedAgain();
    page.focus(pane.inside);
    const later = openLayer("Notice");
    page.focus(later.inside);
    await pane.close();
    assert.equal(has(), "Notice", "focus elsewhere stays there");
    await later.close();
    assert.equal(has(), "Show Door on the map");

    page.focus(fit);
    const again = openLayer("Open");
    page.focus(row);
    again.askedAgain();
    page.focus(again.inside);
    await again.close();
    assert.equal(has(), "Show Door on the map");
  });

  /** A panel's sheet with one control in it, opened from what has focus. */
  function openSheet(name: string) {
    const inside = page.drawn(h("button", {}, name));
    const sheet = h("dialog").add(inside);
    caught = [];
    function Sheet() {
      useLayerOpener({ current: asEl(sheet) });
      return null;
    }
    renderToStaticMarkup(createElement(Sheet));
    page.body.add(sheet);
    for (const run of caught) run();
    page.focus(inside);
    return sheet;
  }

  test("goes to what opened the sheet it was opened from, through the list whose tile became that sheet", async () => {
    page.focus(fit);
    const list = openSheet("Outliner");
    const outliner = openSheet("Door");
    list.remove();
    const pane = openLayer("Open");
    outliner.remove();
    page.focus(pane.inside);
    await pane.close();
    assert.equal(has(), "Fit");
  });

  test("goes to the control in a sheet that still stands", async () => {
    page.focus(fit);
    const sheet = openSheet("Door");
    const pane = openLayer("Open");
    page.focus(pane.inside);
    await pane.close();
    assert.equal(has(), "Door");
    sheet.remove();
  });

  test("keeps its opener when asked with focus already inside it, or nowhere", async () => {
    for (const nowhere of [false, true]) {
      page.focus(fit);
      const pane = openLayer("Open");
      page.focus(pane.inside);
      if (nowhere) page.doc.activeElement = asEl(page.body);
      pane.askedAgain();
      page.focus(pane.inside);
      await pane.close();
      assert.equal(has(), "Fit", nowhere ? "nowhere" : "inside");
    }
  });
});
