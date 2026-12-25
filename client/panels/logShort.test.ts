import { page, PageElement, PageEvent, place, settled, type } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";

/** The Log in a pane so short that its composer, stuck to the foot, would cover every line: there the composer scrolls with the lines. */

Object.assign(globalThis, { getComputedStyle: (el: unknown) => ({ overflowY: el === page.body.querySelector("[data-pane-body]") ? "auto" : "visible" }) });

/** What the panel watches for a change of height, told by the test. */
const watched = new Set<() => void>();
Object.assign(globalThis, {
  ResizeObserver: class {
    #tell: () => void;
    constructor(tell: () => void) {
      this.#tell = tell;
      watched.add(tell);
    }
    observe(): void {}
    disconnect(): void {
      watched.delete(this.#tell);
    }
  },
});

// A line's id has nothing to escape.
Object.assign(globalThis, { CSS: { escape: (text: string) => text } });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { chatComposerSlot, compose } = await import("../features/log/composer.ts");
const { editing, endEdit, openEdit } = await import("../features/log/editSession.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");

const line = (n: number): LogEntry => ({ id: `${n}:0`, at: "", kind: "chat", from: "dm1", text: `Line ${n}` });

/** A line's height with the gap under it, the row of buttons over the first, and the composer's height, in the panel's own px. */
const LINE = 49;
const HEAD = 52;
const FORM = 129;
/** The message field's height, and what of the composer stands under it. */
const FIELD = 44;
const UNDER = 24;

type Pane = PageElement & { scrollTop: number; scrollHeight: number; clientHeight: number; offsetWidth: number };

/** Takes the last panel off the page, for a test that failed before it did. */
let unmount: (() => Promise<void>) | null = null;

/** The panel over `count` lines in a pane `height` px tall that draws at `zoom`, laid out as the browser does. The last of them is `long` px taller than the others. */
async function log(count: number, height: number, zoom = 1, long = 0) {
  await unmount?.();
  const scope = new RoomScope();
  const base = room();
  const lines = Array.from({ length: count }, (_, i) => line(i + 1));
  const view = () => ({ ...base, log: [...lines] });
  const first = view();
  const store = createStore(() => ({ view: first, confirmed: first, you: { memberId: "p1", role: "player" }, sceneId: "s1", roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const at = place();
  const pane = page.createElement("div") as unknown as Pane;
  pane.setAttribute("data-pane-body", "");
  at.root.appendChild(pane);
  let top = 0;
  let tall = height;
  const scrollHeight = () => HEAD + lines.length * LINE + long + FORM;
  const most = () => Math.max(0, scrollHeight() - tall);
  Object.defineProperties(pane, {
    clientHeight: { get: () => tall },
    scrollHeight: { get: () => (tall === 0 ? 0 : scrollHeight()) },
    offsetWidth: { get: () => 300 },
    scrollTop: { get: () => top, set: (to: number) => (top = Math.min(Math.max(0, to), most())) },
    getBoundingClientRect: { value: () => ({ top: 100, bottom: 100 + tall * zoom, left: 0, right: 300 * zoom, width: 300 * zoom }) },
  });
  const rects = PageElement.prototype.getBoundingClientRect;
  // Only the list's rows and the message field have a place of their own: the newest row is the last.
  PageElement.prototype.getBoundingClientRect = function (this: PageElement) {
    if (this.nodeName === "INPUT" && this.getAttribute("enterkeyhint") !== null) {
      const from = 100 + (scrollHeight() - UNDER - FIELD - top) * zoom;
      return { top: from, bottom: from + FIELD * zoom, left: 0, right: 200 * zoom, width: 200 * zoom, height: FIELD * zoom };
    }
    if (this.nodeName !== "LI") return rects.call(this);
    const at = [...this.parentElement!.children].indexOf(this);
    const from = 100 + (HEAD + at * LINE + (at >= count ? long : 0) - top) * zoom;
    const tallness = (LINE - 8 + (at === count - 1 ? long : 0)) * zoom;
    return { top: from, bottom: from + tallness, left: 0, right: 300 * zoom, width: 300 * zoom, height: tallness };
  };
  Object.defineProperty(PageElement.prototype, "offsetHeight", { configurable: true, get(this: PageElement) { return this.nodeName === "FORM" ? FORM : 0; } });
  const reactRoot = createRoot(pane as never);
  const open = async (drawn = true, shown = true) => {
    reactRoot.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1 } as never,
        ui: { holdReload() {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: drawn ? createElement(LogPanel, { shown } as never) : null }),
      }),
    );
    await settled();
  };
  await open();
  const end = async () => {
    unmount = null;
    reactRoot.unmount();
    await settled();
    scope.dispose();
    at.remove();
    PageElement.prototype.getBoundingClientRect = rects;
    delete (PageElement.prototype as { offsetHeight?: number }).offsetHeight;
  };
  unmount = end;
  const told = () => pane.dispatchEvent(new PageEvent("scroll", { bubbles: false }));
  return {
    pane,
    /** Another panel in the pane while `meanwhile` runs, and the Log again, where the pane puts it: at `to`. */
    away: async (to: number, meanwhile: () => Promise<void>) => {
      await open(false);
      await meanwhile();
      top = to;
      await open();
    },
    /** The panel closed, with its lines kept, or open again. */
    draw: (shown: boolean) => open(true, shown),
    /** What Reply and Edit do: the next field drawn takes the focus. */
    ask: () => scope.get(chatComposerSlot).setState({ focusNext: true }),
    /** Edit pressed on the line `n`, and the end of that edit. */
    edit: async (n: number) => {
      compose(scope.get(chatComposerSlot), "p1", (c) => editing(c, line(n), lines), true);
      await settled();
      told();
    },
    ends: async (saved: boolean) => {
      const slot = scope.get(chatComposerSlot);
      endEdit(slot, "p1", openEdit(slot.getState().composer)!, saved);
      await settled();
      for (const tell of watched) tell();
      told();
      await settled();
    },
    /** The log told of again with no new row, as when an edit's words come in. */
    same: async () => {
      store.setState({ view: view() } as never);
      await settled();
      told();
    },
    /** Where the line `n` starts under the pane's top. */
    row: (n: number) => HEAD + (n - 1) * LINE - top,
    composer: () => pane.querySelector("form")! as unknown as PageElement & { style: Record<string, string> },
    field: () => pane.querySelector("input[enterkeyhint]") ?? pane.querySelectorAll("input").at(-1)!,
    /** Where the newest line starts under the pane's top. */
    newest: () => HEAD + (lines.length - 1) * LINE + (lines.length > count ? long : 0) - top,
    /** How much is left to scroll. */
    left: () => most() - top,
    scroll: async (to: number) => {
      pane.scrollTop = to;
      told();
      await settled();
    },
    /** The sheet or side panel around it hidden while `meanwhile` runs, the panel still drawn, and shown again. */
    hidden: async (meanwhile: () => Promise<void>) => {
      const was = { tall, top };
      tall = 0;
      told();
      for (const tell of watched) tell();
      await meanwhile();
      ({ tall, top } = was);
      for (const tell of watched) tell();
      await settled();
    },
    /** A scroll of the reader's own, by a finger or a wheel. */
    drag: async (to: number, by: "touchmove" | "wheel" = "touchmove") => {
      pane.dispatchEvent(new PageEvent(by, { bubbles: true }));
      pane.scrollTop = to;
      told();
      await settled();
    },
    /** The pane's new height, and the scroll that comes with it, which a browser tells of before the size or after it. By a turn the long line wraps to another height too. */
    resize: async (to: number, first: "scroll" | "size" = "scroll", wrapped = long) => {
      tall = to;
      long = wrapped;
      const was = top;
      pane.scrollTop = top;
      if (first === "scroll" && top !== was) told();
      for (const tell of watched) tell();
      if (first === "size" && top !== was) told();
      await settled();
    },
    say: async () => {
      lines.push(line(lines.length + 1));
      store.setState({ view: view() } as never);
      await settled();
      told();
    },
    end,
  };
}

const stuck = (l: { composer(): { style: Record<string, string> } }) => l.composer().style.position;

test("a pane with room for a line keeps the composer at its foot, and one without lets it scroll, with the newest line at the pane's top", async () => {
  for (const [height, zoom, position] of [
    [181, 1, "sticky"],
    [180, 1, "static"],
    [119, 1.3, "static"],
  ] as const) {
    const l = await log(20, height, zoom);
    assert.equal(stuck(l), position, `${height} px`);
    assert.equal(Math.round(l.newest()), position === "static" ? 4 : height - FORM - LINE, `${height} px at ${zoom}`);
    await l.end();
  }
});

test("in a short pane the newest line stays in view as lines come, and a reader who went on to the composer stays at it", async () => {
  const l = await log(20, 119);
  await l.say();
  assert.equal(l.newest(), 4, "a line came under the composer");
  await l.scroll(100_000);
  await l.say();
  assert.equal(l.left(), 0, "a line moved the composer from under the finger");
  // Up among the old lines, nothing moves.
  await l.scroll(300);
  await l.say();
  assert.equal(l.pane.scrollTop, 300);
  await l.end();
});

test("where the composer all but fits under the newest line, a reader at it stays at it too", async () => {
  // The log ends 5 px past the line's place.
  const l = await log(20, 169);
  assert.equal(l.newest(), 4);
  await l.say();
  assert.equal(l.newest(), 4);
  await l.scroll(100_000);
  assert.equal(l.newest(), -9);
  await l.say();
  assert.equal(l.left(), 0);
  await l.end();
});

test("in a short pane a sent message shows itself, wherever the focus is, and the replies after it, until its writer types on", async () => {
  for (const by of ["Enter", "Send", "a tap that leaves the field"] as const) {
    const l = await log(20, 119);
    l.field().focus();
    await l.scroll(100_000);
    await type("Hold the door.");
    assert.equal(l.left(), 0);
    const send = l.composer().querySelectorAll("button").at(-1)!;
    if (by === "Send") send.focus();
    else if (by !== "Enter") l.field().blur();
    // A browser clicks Send for Enter too.
    send.dispatchEvent(new PageEvent("click", { bubbles: true }));
    l.composer().dispatchEvent(new PageEvent("submit", { bubbles: true, cancelable: true }));
    await settled();
    await l.say();
    assert.equal(l.newest(), 4, `${by}: their own line stayed out of view`);
    await l.say();
    assert.equal(l.newest(), 4, `${by}: the reply stayed out of view`);
    // The keyboard goes.
    await l.resize(160);
    assert.equal(l.newest(), 4, `${by}: the line went with the keyboard`);
    await l.resize(119);
    l.field().focus();
    await type("Now!");
    assert.equal(l.left(), 0, `${by}: the field stayed out of view of whoever types on`);
    await l.say();
    assert.equal(l.left(), 0, `${by}: a line took the field from whoever types on`);
    await l.end();
  }
});

test("a pane with less room than the field and what stands under it shows the field from its top", async () => {
  for (const zoom of [1, 1.3]) {
    const l = await log(20, 160, zoom);
    l.field().focus();
    await l.scroll(100_000);
    // Between the keyboard and a notice.
    await l.resize(41);
    const top = () => (l.field().getBoundingClientRect().top! - 100) / zoom;
    assert.equal(Math.round(top()), 4);
    await l.say();
    assert.equal(Math.round(top()), 4, "a line pushed the field out of view");
    await l.end();
  }
});

test("the log opens at its newest line, be it that all of it showed when it was left, and one only hidden keeps the place of a reader further up", async () => {
  const more = (l: { say(): Promise<void> }) => async () => {
    for (let n = 0; n < 40; n++) await l.say();
  };
  // A new room's few lines, which the pane shows without a scroll and so puts back at its top.
  const few = await log(2, 400);
  assert.equal(few.pane.scrollTop, 0);
  await few.away(0, more(few));
  assert.equal(few.left(), 0, "opened at the oldest line");
  await few.say();
  assert.equal(few.left(), 0);
  await few.end();
  // Too short for a line, where the end is above the pane's own.
  const short = await log(20, 119);
  await short.away(short.pane.scrollTop, more(short));
  assert.equal(short.newest(), 4);
  await short.end();
  const hidden = await log(20, 400);
  await hidden.hidden(more(hidden));
  assert.equal(hidden.left(), 0, "shown again above the lines that came");
  await hidden.end();
  const up = await log(20, 400);
  await up.scroll(200);
  await up.hidden(more(up));
  assert.equal(up.pane.scrollTop, 200);
  await up.end();
});

test("a pane made short under the field in use shows the composer, and under a reader its newest line", async () => {
  const l = await log(20, 400);
  assert.equal(l.left(), 0);
  await l.resize(119);
  assert.deepEqual([stuck(l), l.newest()], ["static", 4]);
  await l.resize(400);
  assert.deepEqual([stuck(l), l.left()], ["sticky", 0]);
  l.field().focus();
  await l.resize(119);
  assert.deepEqual([stuck(l), l.left()], ["static", 0], "the keyboard put the field out of view");
  // The keyboard goes with the focus, and the phone is turned: nobody is at the field any more.
  await l.resize(400);
  l.field().blur();
  await l.resize(119);
  assert.deepEqual([stuck(l), l.newest()], ["static", 4]);
  await l.end();
});

test("a Log that opens at a place among old lines keeps it, short or not", async () => {
  for (const height of [400, 119]) {
    const l = await log(20, height);
    await l.scroll(200);
    for (const tell of watched) tell();
    await settled();
    assert.equal(l.pane.scrollTop, 200, `${height} px`);
    await l.end();
  }
});

test("a reader further up whom a taller pane brings to the log's end follows the next line, and one it leaves among the old lines stays", async () => {
  for (const first of ["scroll", "size"] as const) {
    for (const [up, taller, follows] of [
      // The browser scrolls the log to its end.
      [100, 200, true],
      // 30 px short of it, which no scroll tells.
      [100, 70, true],
      [300, 100, false],
    ] as const) {
      const where = `${up} px up, ${taller} px taller, the ${first} told first`;
      const l = await log(20, 400);
      await l.scroll(l.pane.scrollTop - up);
      await l.resize(400 + taller, first);
      const at = l.pane.scrollTop;
      await l.say();
      if (follows) assert.equal(l.left(), 0, `${where}: the line came under the message box`);
      else assert.equal(l.pane.scrollTop, at, `${where}: the line moved the reader`);
      await l.end();
    }
    // From a pane too short for a line to one that brings the end by itself, as a phone turned upright.
    const l = await log(20, 119);
    await l.scroll(l.pane.scrollTop - 60);
    await l.resize(400, first);
    await l.say();
    assert.equal(l.left(), 0, `turned upright, the ${first} told first`);
    await l.end();
  }
});

test("in a short pane a line that comes while somebody writes leaves them at the field, be it the log's first, and moves nobody up among the old lines", async () => {
  for (const [count, how, before] of [
    [0, "the field just focused", null],
    [0, "the field scrolled to", 100_000],
    [0, "the pane still at its top", 0],
    [20, "the page scrolled to the newest line", 52 + 19 * 49 - 4],
  ] as const) {
    const l = await log(count, 119);
    l.field().focus();
    if (before !== null) await l.scroll(before);
    await l.say();
    assert.equal(l.left(), 0, `${count} lines, ${how}: the field left the view`);
    await type("Hold the door.");
    l.composer().dispatchEvent(new PageEvent("submit", { bubbles: true, cancelable: true }));
    await settled();
    await l.say();
    assert.equal(l.newest(), 4, `${count} lines, ${how}: their own line stayed out of view`);
    await l.scroll(0);
    if (count > 0) {
      await l.say();
      assert.equal(l.pane.scrollTop, 0);
    }
    await l.end();
  }
  // Nobody writes: the first line shows whole.
  const l = await log(0, 119);
  await l.say();
  assert.equal(l.newest(), 4);
  await l.end();
});

test("a reader who drags or wheels back to the newest line with the focus left in the field stays at the lines, until the field is taken again", async () => {
  const NEWEST = 52 + 19 * 49 - 4;
  for (const by of ["touchmove", "wheel"] as const) {
    for (const again of ["tap", "type", "focus"] as const) {
      const l = await log(20, 119);
      l.field().focus();
      // Back hides the keyboard of an Android phone and leaves the focus.
      await l.resize(160);
      assert.equal(l.left(), 0);
      await l.drag(NEWEST, by);
      await l.say();
      assert.equal(page.activeElement, l.field());
      assert.equal(l.newest(), 4, `${by}: the new line took the reader to the field`);
      await l.resize(119);
      assert.equal(l.newest(), 4, `${by}: a smaller pane took the reader to the field`);
      if (again === "tap") l.field().dispatchEvent(new PageEvent("click", { bubbles: true }));
      else if (again === "type") await type("Hold the door.");
      else {
        l.field().blur();
        l.field().focus();
      }
      await l.say();
      assert.equal(l.left(), 0, `${by}, then ${again}: the line took the field out of view`);
      await l.end();
    }
  }
});

test("a smaller pane turns no following on: not by the top of a long newest line near its own, and only where a turn's shorter lines bring the reader to the very end", async () => {
  for (const first of ["scroll", "size"] as const) {
    for (const smaller of [119, 300]) {
      const l = await log(20, 400, 1, 300);
      await l.scroll(l.pane.scrollTop - 120);
      const at = l.pane.scrollTop;
      await l.resize(smaller, first);
      assert.equal(l.pane.scrollTop, at, `${smaller} px: the smaller pane moved the reader`);
      await l.say();
      assert.equal(l.pane.scrollTop, at, `${smaller} px: a line moved the reader`);
      await l.end();
    }
    // On its side the lines are wider, and the long one shorter by more than the pane.
    const l = await log(20, 400, 1, 300);
    await l.scroll(l.pane.scrollTop - 120);
    await l.resize(300, first, 0);
    await l.say();
    assert.equal(l.left(), 0, `turned, the ${first} told first`);
    await l.end();
  }
});

test("in a short pane a field that Reply asks for comes into view, whether the panel was open or opens for it", async () => {
  const l = await log(20, 119);
  await l.scroll(300);
  l.ask();
  await settled();
  assert.equal(page.activeElement, l.field());
  assert.equal(l.left(), 0, "the field took the focus out of view");
  // Closed with the focus gone, it opens at the newest line, and for a reply at the field.
  l.field().blur();
  await l.draw(false);
  await l.draw(true);
  assert.equal(l.newest(), 4);
  await l.draw(false);
  l.ask();
  await l.draw(true);
  assert.equal(l.left(), 0, "the panel opened for a reply without its field");
  await l.end();
});

test("in a short pane an edit that ends brings its message into view and holds it there, and the next new line is followed again", async () => {
  for (const zoom of [1, 1.3]) {
    for (const saved of [true, false]) {
      const l = await log(20, 119, zoom);
      await l.edit(20);
      assert.equal(l.left(), 0, "at the field");
      for (let i = 0; i < 8; i++) await l.say();
      assert.equal(l.left(), 0);
      await l.ends(saved);
      const held = l.row(20);
      assert.ok(held >= 0 && held + LINE - 8 <= 119, `the message stands at ${held}`);
      await l.same();
      assert.equal(l.row(20), held, "no new row, nobody moves");
      for (let i = 0; i < 2; i++) {
        await l.say();
        assert.equal(l.newest(), 4, `saved ${saved} at ${zoom * 100}%`);
      }
      // Whoever writes right after has the field in view, not the message: once the log is told of again, and as the keyboard comes up.
      for (const next of [() => l.same(), () => l.resize(110)]) {
        await l.edit(28);
        await l.say();
        await l.ends(saved);
        assert.ok(l.left() > 0);
        l.field().focus();
        await next();
        assert.equal(l.left(), 0, "the field slips out of view");
        l.field().blur();
      }
      await l.resize(119);
      // Whoever scrolls away from there is a reader further up, whom no line moves.
      await l.edit(28);
      await l.say();
      await l.ends(saved);
      await l.drag(200);
      await l.say();
      assert.equal(l.pane.scrollTop, 200);
      await l.end();
    }
  }
});

test("a pane made short while an ended edit's message is held in it has its newest line in view, and keeps it there", async () => {
  const l = await log(20, 400);
  await l.edit(20);
  for (let i = 0; i < 12; i++) await l.say();
  await l.ends(true);
  assert.ok(l.left() > 100, "held short of the end");
  await l.resize(119);
  assert.equal(l.newest(), 4);
  await l.same();
  assert.equal(l.newest(), 4);
  await l.resize(110);
  assert.equal(l.newest(), 4);
  await l.end();
});
