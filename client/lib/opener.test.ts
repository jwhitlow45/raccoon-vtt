import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createOpenerRecord, findOpener, markedControl, openerChain, openerOf, type Opener } from "./opener.ts";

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
