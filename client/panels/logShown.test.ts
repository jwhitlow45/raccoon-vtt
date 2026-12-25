import { page, PageEvent, place, pointer, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";

/** The panel of messages hidden with a phone's sheet or the side panel and shown again, on a page: it stays mounted, and opens at its newest line all the same (features/panels.ts opensAtEnd). */

// One box that scrolls, around the panel, as its sheet's body does. The page has no layout, so its height is what the test says.
Object.assign(globalThis, { getComputedStyle: (el: unknown) => ({ overflowY: el === page.body.querySelector("[data-pane-body]") ? "auto" : "visible" }) });

// A line's id has nothing to escape.
Object.assign(globalThis, { CSS: { escape: (text: string) => text } });

// What the panel watches for a change of height, told by the test.
const watched = new Map<unknown, () => void>();
Object.assign(globalThis, {
  ResizeObserver: class {
    #tell: () => void;
    #seen: unknown[] = [];
    constructor(tell: () => void) {
      this.#tell = tell;
    }
    observe(el: unknown): void {
      this.#seen.push(el);
      watched.set(el, this.#tell);
    }
    disconnect(): void {
      for (const el of this.#seen) watched.delete(el);
    }
  },
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { chatComposerSlot, compose, replying } = await import("../features/log/composer.ts");
const { editing, endEdit, openEdit } = await import("../features/log/editSession.ts");
const { waitingWhispersSlot, whispersWait } = await import("../features/log/waiting.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");

// The archive, one page back and one page on.
Object.assign(globalThis, {
  fetch: async (url: unknown) => Response.json(String(url).includes("after=") ? { entries: [14, 15, 16].map((n) => line(n)), nextBefore: "14:0", nextAfter: "16:0" } : { entries: [8, 9, 10].map((n) => line(n)), nextBefore: "8:0" }),
});

const line = (n: number): LogEntry => ({ id: `${n}:0`, at: "", kind: "chat", from: "p1", text: `Line ${n}` });

type Box = { scrollTop: number; scrollHeight: number; clientHeight: number; dispatchEvent(e: unknown): boolean };

/** The panel on a page, over lines 11 to 13 of its log, with the box around it. */
function mounted() {
  const scope = new RoomScope();
  const base = room();
  const view = (log: LogEntry[]) => ({ ...base, log });
  const first = view([11, 12, 13].map(line));
  const store = createStore(() => ({ view: first, confirmed: first, you: { memberId: "p1", role: "player" }, sceneId: "s1", roomId: "r1", connection: "open", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
  const at = place();
  const reactRoot = createRoot(at.root as never);
  const draw = async (shown: boolean) => {
    reactRoot.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: {} as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement("div", { "data-pane-body": "" }, createElement(LogPanel, { selectedTokenId: null, close() {}, shown })) }),
      }),
    );
    await settled();
  };
  const box = () => at.root.querySelector("[data-pane-body]") as unknown as Box;
  const scrolled = (top: number) => {
    box().scrollTop = top;
    box().dispatchEvent(new PageEvent("scroll", { bubbles: false }));
  };
  const end = async () => {
    reactRoot.unmount();
    await settled();
    scope.dispose();
    at.remove();
  };
  return { at, view, store, scope, draw, box, scrolled, end };
}

test("shown again, it is at its newest line, and a window that had parted from the live log is back on it", async () => {
  const { at, view, store, draw, box, scrolled, end } = mounted();
  await draw(true);
  const body = box();
  Object.assign(body, { scrollHeight: 3000, clientHeight: 400 });
  watched.get(body)!();
  scrolled(100);
  await pointer(at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Show older"))!);
  assert.match(at.root.textContent, /Line 8/);
  scrolled(100);
  // Hidden, the live log moves on past everything the panel holds, as after a long sleep.
  await draw(false);
  store.setState({ view: view([100, 101].map(line)) } as never);
  await settled();
  const list = () => at.root.querySelector("ol")!.getAttribute("aria-label");
  assert.equal(list(), "Log history", "the window kept the reader's old lines");
  assert.equal(body.scrollTop, 100);
  await draw(true);
  assert.equal(list(), "Log");
  assert.match(at.root.textContent, /Line 101/);
  assert.equal(body.scrollTop, 3000);
  // Drawn again while it shows, it holds the reader's place.
  scrolled(200);
  await draw(true);
  assert.equal(body.scrollTop, 200);
  // Hidden and shown with no new line to bring it down.
  await draw(false);
  await draw(true);
  assert.equal(body.scrollTop, 3000);
  await end();
});

test("a body that gets shorter and a composer that gets taller keep a reader at the newest line, and move nobody who reads further up", async () => {
  const { at, draw, box, scrolled, end } = mounted();
  await draw(true);
  const body = box();
  const composer = at.root.querySelector("form");
  // The browser's own scroll of the sheet as it opened, told once a notice has taken 62 px of the body.
  Object.assign(body, { scrollHeight: 2379, clientHeight: 444 });
  watched.get(body)!();
  Object.assign(body, { clientHeight: 382 });
  scrolled(1935);
  assert.equal(body.scrollTop, 2379, "the newest line is under the composer");
  // The keyboard, with no scroll before it.
  Object.assign(body, { clientHeight: 200, scrollTop: 1997 });
  watched.get(body)!();
  assert.equal(body.scrollTop, 2379);
  // The two lines over a reply's field.
  Object.assign(body, { scrollHeight: 2411, scrollTop: 2179 });
  watched.get(composer)!();
  assert.equal(body.scrollTop, 2411);
  scrolled(600);
  Object.assign(body, { clientHeight: 382 });
  watched.get(body)!();
  watched.get(composer)!();
  assert.equal(body.scrollTop, 600, "a reader further up was pulled down");
  await end();
  assert.equal(watched.size, 0, "it still watches the body once closed");
});

test("newer rows that come in under a reader leave them there, and no change of height takes them past those rows", async () => {
  const { at, view, store, draw, box, scrolled, end } = mounted();
  await draw(true);
  const body = box();
  const press = async (name: string) => pointer(at.root.querySelectorAll("button").find((b) => b.textContent.startsWith(name))!);
  await press("Show older");
  Object.assign(body, { scrollHeight: 600, clientHeight: 400 });
  watched.get(body)!();
  scrolled(100);
  store.setState({ view: view([100, 101].map(line)) } as never);
  await settled();
  // Each line is 100 px high in a body of 400.
  const rows = () => at.root.querySelectorAll("li");
  for (const row of rows()) {
    row.getBoundingClientRect = () => {
      const top = 100 * rows().indexOf(row) - body.scrollTop;
      return { left: 0, right: 0, width: 0, height: 100, top, bottom: top + 100 };
    };
  }
  assert.equal(rows().length, 6, "lines 8 to 13, apart from the live log");
  Object.defineProperty(body, "scrollHeight", { get: () => 100 * rows().length });
  scrolled(200);
  await press("Show newer");
  assert.equal(rows().length, 9);
  assert.equal(body.scrollTop, 200, "the lines being read moved");
  Object.assign(body, { clientHeight: 250 });
  watched.get(body)!();
  assert.equal(body.scrollTop, 200, "the lines that came in were skipped");
  await end();
});

test("apart from the live log, a message further back shows the words of an edit just made and keeps them, and nobody's place moves", async () => {
  const { at, view, store, draw, box, scrolled, end } = mounted();
  await draw(true);
  const body = box();
  Object.assign(body, { scrollHeight: 600, clientHeight: 400 });
  watched.get(body)!();
  scrolled(100);
  await pointer(at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Show older"))!);
  scrolled(100);
  store.setState({ view: view([100, 101].map(line)) } as never);
  await settled();
  store.setState({ view: view([...[100, 101].map(line), { ...line(102), revises: "12:0", text: "Line 12, corrected" }]) } as never);
  await settled();
  const rows = at.root.querySelectorAll("li[data-log-id]");
  assert.deepEqual(rows.map((row) => row.getAttribute("data-log-id")), ["8:0", "9:0", "10:0", "11:0", "12:0", "13:0"]);
  assert.match(rows[4]!.textContent, /Line 12, corrected$/);
  assert.equal(body.scrollTop, 100);
  store.setState({ view: view([200, 201].map(line)) } as never);
  await settled();
  const later = at.root.querySelectorAll("li[data-log-id]");
  assert.equal(later.length, 6);
  assert.match(later[4]!.textContent, /Line 12, corrected$/, "the live log has dropped the edit since");
  assert.equal(body.scrollTop, 100);
  await end();
});

test("an edit whose message comes with an older page goes into it, and the lines being read stay where they are", async () => {
  // With others in view under it, the next one keeps its place. Alone in view, its message takes it.
  for (const [height, held, zoom] of [[250, "12:0", 1], [90, "9:0", 1], [250, "12:0", 1.3], [150, "12:0", 2]] as const) {
    const { at, view, store, draw, box, scrolled, end } = mounted();
    store.setState({ view: view([{ ...line(11), revises: "9:0", text: "Line 9, corrected" }, line(12), line(13)]) } as never);
    await draw(true);
    const body = box();
    const rows = () => at.root.querySelectorAll("li[data-log-id]");
    const ids = () => rows().map((row) => row.getAttribute("data-log-id"));
    assert.deepEqual(ids(), ["11:0", "12:0", "13:0"]);
    assert.match(rows()[0]!.textContent, /Edit of an earlier message/);
    // Each line is 100 px high before the interface size, one that comes later too.
    const top = (id: string) => Math.round(zoom * (100 * ids().indexOf(id) - body.scrollTop));
    const measured = Object.getPrototypeOf(rows()[0]!).getBoundingClientRect;
    Object.getPrototypeOf(rows()[0]!).getBoundingClientRect = function (this: { getAttribute(name: string): string | null }) {
      const id = this.getAttribute("data-log-id");
      if (id === null) return { left: 0, right: 0, width: 0, height: 0, top: 0, bottom: 0 };
      return { left: 0, right: 0, width: 0, height: 100 * zoom, top: top(id), bottom: top(id) + 100 * zoom };
    };
    Object.defineProperty(body, "scrollHeight", { get: () => 100 * rows().length });
    Object.assign(body, { clientHeight: height, currentCSSZoom: zoom });
    watched.get(body)!();
    scrolled(0);
    const before = held === "9:0" ? top("11:0") : top(held);
    await pointer(at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Show older"))!);
    assert.deepEqual(ids(), ["8:0", "9:0", "10:0", "12:0", "13:0"]);
    assert.match(rows()[1]!.textContent, /Line 9, corrected$/);
    assert.equal(top(held), before, `${held} moved at ${zoom * 100}%`);
    Object.getPrototypeOf(rows()[0]!).getBoundingClientRect = measured;
    await end();
  }
});

test("the earlier words of an edited message come up over the composer, and one taller than the view stays on its first line", async () => {
  // How tall they are, and how far the panel scrolls for them: 8 px of room is left at either end.
  for (const [tall, by] of [[10, 0], [60, 48], [600, 92]] as const) {
    const { at, view, store, draw, box, scrolled, end } = mounted();
    store.setState({ view: view([line(11), line(12), { ...line(13), revises: "12:0", text: "Line 12, corrected" }]) } as never);
    await draw(true);
    const body = box();
    const row = at.root.querySelector('[data-log-id="12:0"]')!;
    // The message stands at 100 px in a body of 300, whose last 100 the composer covers, and is 80 px high without them.
    const place = (top: number, height: number) => ({ left: 0, right: 0, width: 0, height, top, bottom: top + height });
    row.getBoundingClientRect = () => place(100 - body.scrollTop, 80 + (row.querySelector("ul") ? tall : 0));
    at.root.querySelector("form")!.getBoundingClientRect = () => place(200, 100);
    Object.assign(body, { scrollHeight: 2000, clientHeight: 300 });
    watched.get(body)!();
    scrolled(0);
    await pointer(row.querySelector("[data-edited]")!);
    assert.match(row.textContent, /Sent .*: Line 12$/);
    assert.equal(body.scrollTop, by, `${tall} px of them`);
    await end();
  }
});

/** Lines 100 px high in a body of 500 whose last 100 the composer covers, with Edit pressed on line 13, the newest. */
async function editingNewest(zoom = 1) {
  const m = mounted();
  await m.draw(true);
  const body = m.box();
  const rows = () => m.at.root.querySelectorAll("li[data-log-id]");
  const top = (id: string) => 100 * rows().findIndex((row) => row.getAttribute("data-log-id") === id) - body.scrollTop;
  const proto = Object.getPrototypeOf(rows()[0]!);
  const measured = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function (this: { nodeName: string; getAttribute(name: string): string | null }) {
    const id = this.getAttribute("data-log-id");
    const [from, height] = id !== null ? [top(id), 100] : this.nodeName === "FORM" ? [400, 100] : [0, 500];
    return { left: 0, right: 0, width: 0, height: height * zoom, top: from * zoom, bottom: (from + height) * zoom };
  };
  let at = 0;
  Object.defineProperties(body, {
    scrollHeight: { get: () => 100 * rows().length + 100 },
    scrollTop: { get: () => at, set: (to: number) => (at = Math.min(Math.max(0, to), Math.max(0, body.scrollHeight - 500))) },
  });
  Object.assign(body, { clientHeight: 500, currentCSSZoom: zoom });
  watched.get(body)!();
  const slot = m.scope.get(chatComposerSlot);
  compose(slot, "p1", (s) => editing(s, line(13), [line(13)]));
  await settled();
  return {
    ...m,
    body,
    slot,
    top: (id: string) => Math.round(top(id) * zoom),
    left: () => body.scrollHeight - body.scrollTop - 500,
    resized: () => watched.get(body)!(),
    /** The log up to line `n`, and the scroll the browser tells of. */
    upTo: async (n: number) => {
      m.store.setState({ view: m.view(Array.from({ length: n - 10 }, (_, i) => line(i + 11))) } as never);
      await settled();
      body.dispatchEvent(new PageEvent("scroll", { bubbles: false }));
    },
    /** One more line comes in, which pushes the oldest out of a `full` log. */
    comes: (entry: LogEntry, full = false) => m.store.setState({ view: m.view([...m.store.getState().view.log.slice(full ? 1 : 0), entry]) } as never),
    ends: (saved: boolean) => endEdit(slot, "p1", openEdit(slot.getState().composer)!, saved),
    /** All of it drawn, with the composer's change of height and the scroll the browser tells of. */
    drawn: async () => {
      await settled();
      watched.get(body)!();
      body.dispatchEvent(new PageEvent("scroll", { bubbles: false }));
      await settled();
    },
    end: async () => {
      proto.getBoundingClientRect = measured;
      await m.end();
    },
  };
}

test("new lines push the message being edited up to the top of the view and no further, and the end is followed again once the edit is over", async () => {
  for (const zoom of [1, 1.3]) {
    const p = await editingNewest(zoom);
    await p.upTo(15);
    assert.equal(p.left(), 0, "there is room for both");
    for (const n of [17, 18, 30]) {
      await p.upTo(n);
      assert.equal(p.top("13:0"), 8, `line ${n} at ${zoom * 100}%`);
    }
    p.resized();
    assert.equal(p.top("13:0"), 8);
    endEdit(p.slot, "p1", openEdit(p.slot.getState().composer)!, false);
    await settled();
    p.resized();
    assert.equal(p.top("13:0"), 8, "the composer's own change of height moves nobody");
    await p.upTo(31);
    assert.equal(p.left(), 0);
    await p.end();
  }
});

test("the message just edited stays where it was as its new words come in, with the end of the edit or after it, and so it does for another edit", async () => {
  const edited = { ...line(31), revises: "13:0", text: "Line 13, corrected" };
  const another = { ...line(31), revises: "20:0", text: "Line 20, corrected" };
  for (const zoom of [1, 1.3]) {
    // In a full log each line that comes pushes the oldest out, an edit's too.
    for (const full of [false, true]) {
      for (const way of ["at once", "end first", "words first", "another after Cancel"]) {
        const p = await editingNewest(zoom);
        const where = `${way}, ${full ? "a full log" : "room left"}, ${zoom * 100}%`;
        await p.upTo(30);
        assert.equal(p.top("13:0"), 8);
        if (way === "words first") {
          p.comes(edited, full);
          await p.drawn();
          p.ends(true);
        } else {
          p.ends(way !== "another after Cancel");
          if (way !== "at once") await p.drawn();
          p.comes(way === "another after Cancel" ? another : edited, full);
        }
        await p.drawn();
        assert.equal(p.top("13:0"), 8, where);
        p.comes(line(32), full);
        await p.drawn();
        assert.equal(p.left(), 0, `the next line is followed: ${where}`);
        await p.end();
      }
    }
  }
});

test("a reader who goes on past the message being edited follows the newest lines, and one who goes further up stays there", async () => {
  const p = await editingNewest();
  await p.upTo(20);
  p.scrolled(p.body.scrollHeight);
  await p.upTo(21);
  assert.equal(p.left(), 0);
  p.scrolled(0);
  await p.upTo(25);
  assert.equal(p.body.scrollTop, 0);
  await p.end();
});

test("a reply over an edit has Chat at its newest line, and the message being edited comes back into view with its edit", async () => {
  const p = await editingNewest();
  await p.upTo(20);
  await p.draw(false);
  compose(p.slot, "p1", (s) => replying(s, "dm1", "Morgan"));
  await settled();
  await p.draw(true);
  p.resized();
  assert.equal(p.left(), 0);
  await p.upTo(21);
  assert.equal(p.left(), 0);
  compose(p.slot, "p1", (s) => ({ ...s, over: s.over.filter((layer) => layer.kind === "edit") }));
  await settled();
  assert.equal(p.top("13:0"), 8);
  await p.end();
});

test("with older pages open, the way to a whisper that waits goes back to the live log and to its Reply there", async () => {
  const { at, view, store, scope, draw, box, scrolled, end } = mounted();
  await draw(true);
  const body = box();
  Object.assign(body, { scrollHeight: 3000, clientHeight: 400 });
  // The composer under 271 px of lines, all of which stand at their top.
  Object.assign(at.root.querySelector("form")!, { offsetHeight: 129, getBoundingClientRect: () => ({ top: 271, bottom: 400, left: 0, right: 300, width: 300, height: 129 }) });
  watched.get(body)!();
  scrolled(100);
  await pointer(at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Show older"))!);
  scrolled(100);
  const whisper: LogEntry = { ...line(101), kind: "whisper", from: "dm1", to: ["p1"] };
  store.setState({ view: view([line(100), whisper]) } as never);
  await settled();
  whispersWait(scope.get(waitingWhispersSlot), "p1", [whisper]);
  await settled();
  const list = () => at.root.querySelector("ol")!.getAttribute("aria-label");
  assert.equal(list(), "Log history");
  const way = at.root.querySelector("[data-waiting]")!;
  assert.equal(way.getAttribute("aria-label"), "Whisper from dm1, further down");
  await pointer(way);
  await settled();
  assert.equal(list(), "Log");
  assert.equal(page.activeElement?.getAttribute("aria-label"), "Reply to dm1");
  assert.equal(at.root.querySelector("[data-waiting]") === null, true);
  await end();
});
