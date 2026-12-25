import { fakeWindow, page, PageElement, PageEvent, place, pointer, settled, type } from "../components/testing/dom.ts";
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
const { useLogUnread } = await import("../features/log/useLogUnread.ts");
const { speechRootsSlot } = await import("../lib/modalDialog.ts");
const { subscribeKeyboard } = await import("../lib/keyboardInset.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");

const viewport = { height: 800, offsetTop: 0, scale: 1, addEventListener() {}, removeEventListener() {} };
Object.assign(fakeWindow, { innerHeight: viewport.height, visualViewport: viewport });
// The room listens for as long as it stands.
subscribeKeyboard(() => {});
/** The on-screen keyboard comes up for the field that has the focus, or goes. */
const keyboard = (up: boolean) => {
  viewport.height = up ? 500 : 800;
  for (const { fn } of [...fakeWindow.listeners.get("resize")!]) fn(new PageEvent("resize"));
};

const line = (n: number): LogEntry => ({ id: `${n}:0`, at: "", kind: "chat", from: "dm1", text: `Line ${n}` });

/** A line's height with the gap under it, the row of buttons over the first, and the composer's height, in the panel's own px. */
const LINE = 49;
const HEAD = 52;
const FORM = 129;
/** What an open edit adds to it. */
const EDITING = 44;
/** What the way to a whisper out of view adds to the composer, with the gap under it. */
const WAITING = 52;
/** The line of a row over its words. */
const NAME = 20;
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
  const waitingLine = () => pane.querySelector("[data-waiting]");
  const form = () => FORM + (pane.querySelector("[aria-label='Cancel editing']") ? EDITING : 0) + (waitingLine() ? WAITING : 0);
  // An edit is drawn in its message's row and has none of its own.
  const rows = () => lines.filter((e) => e.revises === undefined).length;
  /** How much taller than the others the row of a long whisper is, by its place. */
  const taller = new Map<number, number>();
  const more = (at: number) => [...taller].reduce((sum, [row, px]) => sum + (row < at ? px : 0), 0);
  const scrollHeight = () => HEAD + rows() * LINE + long + more(rows()) + form();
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
    if (this.nodeName === "FORM") {
      const ends = scrollHeight() - top;
      const bottom = 100 + ((this as unknown as { style: Record<string, string> }).style.position === "sticky" ? Math.min(ends, tall) : ends) * zoom;
      return { top: bottom - form() * zoom, bottom, left: 0, right: 300 * zoom, width: 300 * zoom, height: form() * zoom };
    }
    if (this.getAttribute("data-message-words") !== null) {
      const row = this.parentElement!.getBoundingClientRect();
      return { ...row, top: row.top! + NAME * zoom, height: row.height! - NAME * zoom };
    }
    if (this.nodeName !== "LI") return rects.call(this);
    const at = [...this.parentElement!.children].indexOf(this);
    const from = 100 + (HEAD + at * LINE + (at >= count ? long : 0) + more(at) - top) * zoom;
    const tallness = (LINE - 8 + (at === count - 1 ? long : 0) + (taller.get(at) ?? 0)) * zoom;
    return { top: from, bottom: from + tallness, left: 0, right: 300 * zoom, width: 300 * zoom, height: tallness };
  };
  Object.defineProperty(PageElement.prototype, "offsetHeight", { configurable: true, get(this: PageElement) { return this.nodeName === "FORM" ? form() : 0; } });
  const reactRoot = createRoot(pane as never);
  const notices: string[] = [];
  /** Chat as the room page has it, with the notices for while it is closed. */
  const Page = (props: { shown: boolean; drawn: boolean }) => {
    useLogUnread(props.shown);
    return props.drawn ? createElement(LogPanel, { shown: props.shown } as never) : null;
  };
  const open = async (drawn = true, shown = true) => {
    reactRoot.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1 } as never,
        ui: { holdReload() {}, rewordToast() {}, notify: (text: string) => void notices.push(text) } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(Page, { shown, drawn }) }),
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
    /** Save's answer, which ends the edit of line `n` and brings its new words in one draw. */
    saves: async (n: number) => {
      lines.push({ ...line(lines.length + 1), from: "p1", text: "New words", revises: `${n}:0` } as LogEntry);
      const slot = scope.get(chatComposerSlot);
      endEdit(slot, "p1", openEdit(slot.getState().composer)!, true);
      store.setState({ view: view(), confirmed: view() } as never);
      await settled();
      for (const tell of watched) tell();
      told();
      await settled();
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
    row: (n: number) => HEAD + (n - 1) * LINE + more(n - 1) - top,
    composer: () => pane.querySelector("form")! as unknown as PageElement & { style: Record<string, string> },
    field: () => pane.querySelector("input[enterkeyhint]") ?? pane.querySelectorAll("input").at(-1)!,
    /** Where the newest line starts under the pane's top. */
    newest: () => HEAD + (rows() - 1) * LINE + (rows() > count ? long : 0) - top,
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
    notices,
    /** The way to a whisper out of view, and what it reads. */
    way: () => waitingLine()!,
    waits: () => waitingLine()?.textContent ?? null,
    said: () => pane.querySelectorAll("span").filter((el) => el.getAttribute("role") === "status").map((el) => el.textContent).find((text) => /further/.test(text)) ?? null,
    /** A whisper to this page's member, whose row is `px` taller than the others. A list that does not move tells of no scroll. */
    whisper: async (from: string, px = 0) => {
      const was = top;
      taller.set(rows(), px);
      lines.push({ ...line(lines.length + 1), kind: "whisper", from, to: ["p1"] });
      store.setState({ view: view(), confirmed: view() } as never);
      await settled();
      if (top !== was) told();
      await settled();
    },
    /** What the browser tells once the composer has another height. */
    footTold: async () => {
      for (const tell of watched) tell();
      await settled();
    },
    /** The browser tab behind another one while `meanwhile` runs, and in front again. */
    behind: async (meanwhile: () => Promise<void>) => {
      const turn = async (state: "hidden" | "visible") => {
        Object.assign(page, { visibilityState: state });
        page.dispatchEvent(new PageEvent("visibilitychange"));
        await settled();
      };
      await turn("hidden");
      await meanwhile();
      await turn("visible");
    },
    /** View as a player over the DM's room while `meanwhile` runs. */
    viewingAs: async (meanwhile: () => Promise<void>) => {
      store.setState({ viewingAs: true } as never);
      await settled();
      await meanwhile();
      store.setState({ viewingAs: false } as never);
      await settled();
    },
    /** A modal over the page while `meanwhile` runs, or, with `around`, one that Chat itself is in, as a phone's full sheet is. */
    modal: async (around: boolean, meanwhile: () => Promise<void>) => {
      const dialog = around ? at.root : page.createElement("div");
      if (!around) page.body.appendChild(dialog);
      const gone = scope.get(speechRootsSlot).add(dialog as never);
      await settled();
      await meanwhile();
      gone();
      if (!around) page.body.removeChild(dialog);
      await settled();
    },
    /** Reply in the row of line `n`. */
    replyOf: (n: number) => pane.querySelectorAll("li").find((li) => li.getAttribute("data-log-id") === `${n}:0`)!.querySelector("[data-reply]"),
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

test("in a short pane over the keyboard a sent message shows itself, wherever the focus is, and the replies after it, until the keyboard goes or its writer types on", async () => {
  for (const by of ["Enter", "Send", "a tap that leaves the field"] as const) {
    const l = await log(20, 119);
    l.field().focus();
    keyboard(true);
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
    l.field().focus();
    await type("Now!");
    assert.equal(l.left(), 0, `${by}: the field stayed out of view of whoever types on`);
    await l.say();
    assert.equal(l.left(), 0, `${by}: a line took the field from whoever types on`);
    send.dispatchEvent(new PageEvent("click", { bubbles: true }));
    l.composer().dispatchEvent(new PageEvent("submit", { bubbles: true, cancelable: true }));
    await settled();
    await l.say();
    assert.equal(l.newest(), 4);
    keyboard(false);
    await l.resize(160);
    assert.equal(l.left(), 0, `${by}: the field and Send stood cut in half once the keyboard had gone`);
    await l.end();
  }
});

test("in a short pane with no keyboard over the page the field and Send stay whole after a send and the replies to it, until the writer goes back to the lines", async () => {
  const NEWEST = 52 + 20 * 49 - 4;
  for (const by of ["touchmove", "wheel"] as const) {
    const l = await log(20, 119);
    l.field().focus();
    await l.scroll(100_000);
    await type("Hold the door.");
    const send = l.composer().querySelectorAll("button").at(-1)!;
    send.focus();
    send.dispatchEvent(new PageEvent("click", { bubbles: true }));
    l.composer().dispatchEvent(new PageEvent("submit", { bubbles: true, cancelable: true }));
    await settled();
    await l.say();
    assert.equal(l.left(), 0, "their own line pushed the field out of view");
    await l.say();
    assert.equal(l.left(), 0, "the reply did");
    // A notice over the log grows and goes.
    await l.resize(100);
    await l.resize(119);
    assert.equal(l.left(), 0, "the notice did");
    await l.drag(NEWEST + 49, by);
    await l.say();
    assert.equal(l.newest(), 4, "they read on, so the new line shows");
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
    keyboard(true);
    l.composer().dispatchEvent(new PageEvent("submit", { bubbles: true, cancelable: true }));
    await settled();
    await l.say();
    keyboard(false);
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

test("a whisper that comes while the reader is further up waits by name over the field, which moves nobody, until it has been in view", async () => {
  const l = await log(20, 400);
  assert.equal(l.waits(), null);
  await l.whisper("dm1");
  assert.equal(l.waits(), null, "it came into view at the end");
  assert.equal(l.said(), null);
  await l.scroll(200);
  await l.whisper("dm1");
  assert.equal(l.way().getAttribute("aria-label"), "Whisper from dm1, further down");
  assert.equal(l.waits(), "Whisper from dm1");
  assert.equal(l.said(), "Whisper from dm1, further down.");
  await l.footTold();
  assert.equal(l.pane.scrollTop, 200, "the lines moved under the reader");
  assert.equal(stuck(l), "sticky");
  await l.whisper("p2");
  assert.equal(l.waits(), "2 whispers");
  await l.say();
  assert.equal(l.pane.scrollTop, 200);
  assert.deepEqual(l.notices, [], "told twice");
  await pointer(l.way());
  await settled();
  assert.ok(l.row(22) >= 0 && l.row(22) + LINE <= 400 - FORM, `the first of them stands at ${l.row(22)}`);
  assert.equal(page.activeElement, l.replyOf(22));
  assert.equal(l.waits(), null, "both are in view");
  assert.equal(l.said(), null);
  await l.end();
});

test("a whisper that comes with Chat closed has its notice and never waits in Chat too", async () => {
  const l = await log(20, 400);
  await l.scroll(200);
  await l.draw(false);
  await l.whisper("dm1");
  assert.equal(l.notices.length, 1);
  await l.draw(true);
  await l.scroll(200);
  assert.equal(l.waits(), null);
  await l.end();
});

test("a whisper that comes while a message is edited waits over the field, the message stays in its place, and the way there and back keeps the edit", async () => {
  const l = await log(20, 400);
  await l.edit(20);
  for (let i = 0; i < 12; i++) await l.say();
  const at = l.row(20);
  await l.whisper("dm1");
  await l.footTold();
  assert.equal(l.row(20), at);
  assert.equal(l.waits(), "Whisper from dm1");
  await pointer(l.way());
  await settled();
  await l.footTold();
  assert.equal(l.waits(), null);
  assert.ok(l.row(33) >= 0 && l.row(33) + LINE <= 400 - FORM, `the whisper stands at ${l.row(33)}`);
  assert.equal((l.field() as unknown as { value: string }).value, "Line 20", "the edit is still open with its words");
  // The reader is at the end now, and goes on with it.
  await l.say();
  assert.equal(l.left(), 0);
  await l.end();
});

test("a whisper the reader was taken past waits further up", async () => {
  const l = await log(20, 400);
  await l.scroll(200);
  await l.whisper("dm1");
  for (let i = 0; i < 12; i++) await l.say();
  await l.scroll(100_000);
  assert.equal(l.way().getAttribute("aria-label"), "Whisper from dm1, further up");
  assert.equal(l.said(), "Whisper from dm1, further down.", "said once, as it came");
  await pointer(l.way());
  await settled();
  assert.ok(l.row(21) >= 0 && l.row(21) + LINE <= 400 - FORM);
  assert.equal(l.waits(), null);
  await l.end();
});

test("a whisper is in view only over the composer, and comes into view as the pane grows too", async () => {
  const l = await log(20, 400);
  await l.scroll(l.pane.scrollTop - 60);
  await l.whisper("dm1");
  assert.ok(l.row(21) + LINE < 400, "in the pane, under the composer");
  assert.equal(l.waits(), "Whisper from dm1");
  // 30 of its 41 px over the composer are not the whole of it.
  await l.scroll(l.pane.scrollTop + l.row(21) - (400 - FORM - WAITING - 30));
  assert.equal(l.waits(), "Whisper from dm1");
  await l.resize(560);
  assert.equal(l.waits(), null);
  await l.end();
});

test("a reader who has gone further up than the message they edit stays there as a whisper comes and its way goes", async () => {
  const l = await log(20, 400);
  await l.edit(20);
  // By the scrollbar, which leaves the focus in the field and is no wheel and no finger.
  await l.scroll(100);
  await l.whisper("dm1");
  await l.footTold();
  assert.equal(l.waits(), "Whisper from dm1");
  assert.equal(l.pane.scrollTop, 100, "pulled back to the message");
  // A tap in the field is back to writing: the keyboard that comes up shows the message.
  await pointer(l.field());
  await l.resize(300);
  assert.ok(l.row(20) >= 0 && l.row(20) + LINE - 8 <= 300 - FORM - EDITING, `the message stands at ${l.row(20)}`);
  await l.end();
});

test("the way to a whisper leaves the list a line of text or waits for room, said at once, and never makes the composer scroll", async () => {
  // A phone on its side, where the lines have 91 px over the composer.
  const l = await log(20, 220);
  await l.scroll(200);
  await l.whisper("dm1");
  await l.footTold();
  assert.equal(l.waits(), "Whisper from dm1");
  assert.equal(stuck(l), "sticky");
  assert.equal(l.pane.scrollTop, 200);
  // 4 px less would leave 35 px of the list.
  await l.resize(216);
  assert.equal(l.waits(), null);
  await l.resize(217);
  assert.equal(l.waits(), "Whisper from dm1");
  // The list keeps 36 px and the whisper takes 41: all there is room for is enough, and its way goes for the rest.
  await pointer(l.way());
  await settled();
  assert.equal(l.waits(), null);
  await l.footTold();
  assert.ok(l.row(21) >= 0 && l.row(21) + LINE - 8 <= 217 - FORM, `the whisper stands at ${l.row(21)}`);
  await l.end();

  // Under a phone's keyboard, with an edit open.
  const low = await log(20, 119, 1.3);
  await low.edit(20);
  for (let i = 0; i < 12; i++) await low.say();
  await low.whisper("dm1");
  await low.footTold();
  assert.equal(low.waits(), null);
  assert.equal(low.said(), "Whisper from dm1, further up.");
  assert.equal(low.left(), 0, "the field stays in view");
  // Saved, the keyboard goes, and the message just edited is what the reader has in view.
  await low.ends(true);
  await low.resize(400);
  assert.equal(low.waits(), "Whisper from dm1", "it is told once there is room");
  await low.end();
});

test("as a low pane grows, a whisper counts as seen by where the composer stands then", async () => {
  for (const [between, seen] of [[5, false], [1, true]] as const) {
    const l = await log(20, 119);
    await l.edit(20);
    for (let i = 0; i < between; i++) await l.say();
    await l.whisper("dm1");
    // Enough lines after it that the pane grows without a scroll.
    for (let i = 0; i < 8; i++) await l.say();
    await l.ends(true);
    assert.notEqual(l.said(), null, "under the low pane's end");
    await l.resize(400);
    const at = l.row(21 + between);
    assert.equal(at + LINE - 8 <= 400 - FORM, seen);
    assert.ok(at + LINE < 400, `in the pane at ${at}`);
    assert.equal(l.waits(), seen ? null : "Whisper from dm1");
    await l.end();
  }
});

test("the keyboard that comes up for an edit covers no message further up that is being edited", async () => {
  const l = await log(20, 400);
  await l.drag(HEAD + 15 * LINE - (400 - FORM));
  await l.edit(15);
  await l.resize(300);
  assert.ok(l.row(15) >= 0 && l.row(15) + LINE - 8 <= 300 - FORM, `the message stands at ${l.row(15)}`);
  await l.end();
});

test("a whisper that only the panel's own scrolling went past, on the way from the field back to the message just saved, still waits", async () => {
  const l = await log(20, 176);
  await l.edit(20);
  for (let i = 0; i < 12; i++) await l.say();
  await l.whisper("dm1");
  assert.equal(l.waits(), null, "no room for it");
  await l.saves(20);
  assert.notEqual(l.said(), null);
  await l.resize(400);
  assert.equal(l.waits(), "Whisper from dm1");
  await l.end();
});

test("a whisper is seen only while the reader can see Chat: not behind another browser tab, under View as a player or under a dialog", async () => {
  for (const cover of ["behind", "viewingAs", "modal"] as const) {
    const under = (l: Awaited<ReturnType<typeof log>>, meanwhile: () => Promise<void>) => (cover === "modal" ? l.modal(false, meanwhile) : l[cover](meanwhile));
    const l = await log(20, 400);
    await under(l, async () => {
      await l.whisper("dm1");
      for (let i = 0; i < 12; i++) await l.say();
      assert.equal(l.said(), null, `${cover}: said where nobody hears it`);
    });
    assert.equal(l.waits(), "Whisper from dm1", cover);
    assert.equal(l.said(), "Whisper from dm1, further up.", cover);
    await l.end();

    // Still in view as the cover goes, it counts at once and never waits.
    const still = await log(20, 400);
    await under(still, () => still.whisper("dm1"));
    assert.equal(still.said(), null, cover);
    for (let i = 0; i < 12; i++) await still.say();
    assert.equal(still.waits(), null, `${cover}: read, and told of again`);
    await still.end();
  }
  // A sheet that fills a phone's screen is modal itself and holds Chat.
  const l = await log(20, 400);
  await l.modal(true, async () => {
    await l.whisper("dm1");
    for (let i = 0; i < 12; i++) await l.say();
  });
  assert.equal(l.waits(), null, "read in the sheet, and told of again");
  await l.end();
});

test("a whisper is seen by its heading and its first line, so one longer than the list waits from its end, and the way there keeps its beginning in view", async () => {
  // 20 px longer than the list, and 200.
  for (const px of [250, 430]) {
    const l = await log(20, 400);
    await l.whisper("dm1", px);
    await l.footTold();
    assert.equal(l.left(), 0, "Chat stays at its end");
    assert.equal(l.way().getAttribute("aria-label"), "Whisper from dm1, further up");
    await pointer(l.way());
    await settled();
    await l.footTold();
    assert.equal(l.waits(), null);
    assert.ok(l.row(21) >= 0 && l.row(21) < LINE, `${px}: it begins at ${l.row(21)}`);
    // Read, the next line is followed as ever by whoever is near the end.
    if (px === 250) {
      await l.say();
      assert.equal(l.left(), 0);
    }
    await l.end();
  }
  // An edit that is open meanwhile pulls nobody back to its message, neither as the way goes nor as another line changes.
  const editing = await log(20, 400);
  await editing.edit(20);
  await editing.scroll(100);
  // About 25 px longer than the list, which is lower by the edit's line.
  await editing.whisper("dm1", 210);
  await editing.footTold();
  await pointer(editing.way());
  await settled();
  await editing.footTold();
  const begins = editing.row(21);
  assert.ok(begins >= 0 && begins < LINE, `it begins at ${begins}`);
  await editing.same();
  assert.equal(editing.row(21), begins);
  await editing.end();
  // Its middle filling the list is not its beginning.
  const l = await log(20, 400);
  await l.scroll(200);
  await l.whisper("dm1", 600);
  await l.scroll(l.pane.scrollTop + l.row(21) + 100);
  assert.equal(l.way().getAttribute("aria-label"), "Whisper from dm1, further up");
  await l.scroll(l.pane.scrollTop + l.row(21) - 4);
  assert.equal(l.waits(), null);
  await l.end();
});
