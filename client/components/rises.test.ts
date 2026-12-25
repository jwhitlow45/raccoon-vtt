import { fakeWindow, page, PageEvent, type PageElement } from "./testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS, RISEN_MS } from "../lib/pressAgain.ts";

/** What tells a card that it has a size, once a test shows it. */
const sized: (() => void)[] = [];
Object.assign(globalThis, {
  ResizeObserver: class {
    readonly #heard: () => void;
    constructor(heard: () => void) {
      this.#heard = heard;
    }
    observe(): void {
      sized.push(this.#heard);
    }
    disconnect(): void {
      const at = sized.indexOf(this.#heard);
      if (at >= 0) sized.splice(at, 1);
    }
  },
});

const { createElement: h, createRef } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { hasStood, ROSE_ATTR, rises, risesAnew, useCardsRise } = await import("./rowsInPlace.ts");
const { Notice } = await import("./Notice.tsx");
const { Dialog } = await import("./Dialog.tsx");
const { dismissAllTakes, ToastNote } = await import("../pages/ToastParts.tsx");

/** Draws `node` on the page. What it returns takes it away. */
function show(node: ReturnType<typeof h>): { again(next: ReturnType<typeof h>): void; gone(): void } {
  const box = page.createElement("div");
  page.body.appendChild(box);
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(node));
  return {
    again: (next) => flushSync(() => root.render(next)),
    gone: () => {
      flushSync(() => root.unmount());
      page.body.removeChild(box);
    },
  };
}

/** Past the rest by a hair, since the clock counts in fractions, whose sum may come out a hair short. */
const READ_MS = RISEN_MS + 1;

const roseAt = (el: PageElement): number => Number(el.closest(`[${ROSE_ATTR}]`)!.getAttribute(ROSE_ATTR));
const button = (): PageElement => page.querySelector("button")!;

/** A person's press on `el` at `at`, by a finger, or by keys with `detail` 0. */
function press(el: PageElement, at: number, detail = 1): void {
  el.dispatchEvent(new PageEvent("click", { isTrusted: true, detail, timeStamp: at, button: 0 }));
}
const key = (name: string, at: number, on: PageElement = page.body): PageEvent => {
  const e = new PageEvent("keydown", { isTrusted: true, key: name, timeStamp: at });
  on.dispatchEvent(e);
  return e;
};

/** A card with one button, whose presses it counts. */
function card(ref: Parameters<typeof rises>[1] | "plain" = undefined, props: object = {}) {
  const heard: number[] = [];
  const onClick = (e: { timeStamp: number }) => heard.push(e.timeStamp);
  return { heard, node: h("section", { ref: ref === "plain" ? undefined : (el: HTMLElement | null) => rises(el, ref), ...props }, h("button", { type: "button", onClick }, "Fail without rolling")) };
}

describe("a card that comes up by itself", () => {
  test("takes no press for its first half second, and every one after it", () => {
    const { heard, node } = card();
    const { gone } = show(node);
    const rose = roseAt(button());
    press(button(), rose - 5);
    press(button(), rose);
    press(button(), rose + 120);
    press(button(), rose + RISEN_MS - 1);
    assert.deepEqual(heard, []);
    press(button(), rose + READ_MS);
    assert.deepEqual(heard, [rose + READ_MS]);
    gone();
  });

  test("takes none by keys either, also after Tab", () => {
    const { heard, node } = card();
    const { gone } = show(node);
    const rose = roseAt(button());
    press(button(), rose + 60, 0);
    key("Tab", rose + 80);
    press(button(), rose + 140, 0);
    assert.deepEqual(heard, []);
    key("Tab", rose + READ_MS);
    press(button(), rose + RISEN_MS + 10, 0);
    assert.equal(heard.length, 1);
    gone();
  });

  test("leaves a script's click alone, which is no press", () => {
    const { heard, node } = card();
    const { gone } = show(node);
    button().dispatchEvent(new PageEvent("click", { isTrusted: false, detail: 0, timeStamp: roseAt(button()) + 1 }));
    assert.equal(heard.length, 1);
    gone();
  });

  test("a card beside it that has stood takes a press meanwhile, and one that no ref marks always does", () => {
    const [old, plain, fresh] = [card(), card("plain"), card()];
    const [a, b] = [show(old.node), show(plain.node)];
    const [first, second] = page.querySelectorAll("button") as [PageElement, PageElement];
    first.closest("section")!.setAttribute(ROSE_ATTR, "0");
    const c = show(fresh.node);
    const at = roseAt(page.querySelectorAll("button")[2]!) + 20;
    press(first, READ_MS + at);
    press(second, at);
    assert.deepEqual([old.heard.length, plain.heard.length], [1, 1]);
    for (const one of [a, b, c]) one.gone();
  });

  test("folded away, it counts from when it first shows, and once seen it takes a press as it comes back", () => {
    const { heard, node } = card(undefined, { hidden: true });
    const shown = show(node);
    const el = page.querySelector("section")!;
    assert.equal(el.getAttribute(ROSE_ATTR), "");
    assert.equal(hasStood(el as unknown as Element, 1e9), false, "one not seen has not stood");
    for (const told of [...sized]) told();
    assert.equal(el.getAttribute(ROSE_ATTR), "", "a size told while it is folded starts nothing");
    el.removeAttribute("hidden");
    for (const told of [...sized]) told();
    const rose = roseAt(button());
    assert.ok(rose > 0);
    press(button(), rose + 100);
    assert.equal(heard.length, 0);
    press(button(), rose + READ_MS);
    assert.equal(heard.length, 1);
    el.setAttribute("hidden", "");
    el.removeAttribute("hidden");
    assert.equal(sized.length, 0, "nothing watches it any more");
    assert.equal(roseAt(button()), rose);
    shown.gone();
  });

  test("a ref taken off and put on again before it shows starts over, and one pressed though no size was told is never dead", () => {
    const el = page.createElement("section");
    el.setAttribute("hidden", "");
    page.body.appendChild(el);
    rises(el as unknown as HTMLElement)!();
    assert.equal(el.hasAttribute(ROSE_ATTR), false);
    assert.equal(sized.length, 0);
    rises(el as unknown as HTMLElement);
    el.removeAttribute("hidden");
    let heard = 0;
    el.addEventListener("click", () => heard++);
    press(el, 5_000);
    assert.equal(heard, 0);
    press(el, 5_000 + READ_MS);
    assert.equal(heard, 1);
    page.body.removeChild(el);
    sized.length = 0;
  });

  test("one the person asked for takes a press at once", () => {
    const { heard, node } = card(() => true);
    const { gone } = show(node);
    press(button(), performance.now());
    assert.equal(heard.length, 1);
    gone();
  });

  test("what comes up in a card that stays starts anew", () => {
    const { heard, node } = card();
    const { gone } = show(node);
    const el = page.querySelector("section")!;
    el.setAttribute(ROSE_ATTR, "0");
    risesAnew(el as unknown as HTMLElement);
    const rose = roseAt(button());
    assert.ok(rose > 0);
    press(button(), rose + 20);
    assert.equal(heard.length, 0);
    gone();
  });
});

test("a refused press starts no double tap: half a second after the card came the next one counts, whatever was pressed before", async () => {
  const { PressGuard } = await import("../lib/pressAgain.ts");
  const { refusesPress } = await import("./rowsInPlace.ts");
  const { node } = card();
  const { gone } = show(node);
  const rose = roseAt(button());
  press(button(), rose + 400);
  const list = new PressGuard();
  list.moved("row", rose + 410);
  const row = page.createElement("li");
  page.body.appendChild(row);
  const tap = new PageEvent("click", { isTrusted: true, detail: 1, timeStamp: rose + 410 + PRESS_AGAIN_MS - 100 });
  row.dispatchEvent(tap);
  assert.equal(refusesPress(list, "row", tap as unknown as MouseEvent), false, "counted from the refused press, it would be the other half of a double tap");
  page.body.removeChild(row);
  gone();
});

test("every card that joins a stack rests, however deep it stands", async () => {
  const stack = createRef<HTMLElement>();
  const cardsIn = (el: HTMLElement) => [...(el as unknown as PageElement).querySelectorAll("section")] as unknown as HTMLElement[];
  function Stack(props: { cards: string[] }) {
    useCardsRise(stack, cardsIn);
    return h("div", { ref: stack }, h("div", null, ...props.cards.map((id) => h("section", { key: id, id }))));
  }
  const { again, gone } = show(h(Stack, { cards: ["a"] }));
  const a = page.getElementById("a")!;
  assert.ok(Number(a.getAttribute(ROSE_ATTR)) > 0);
  const first = a.getAttribute(ROSE_ATTR);
  again(h(Stack, { cards: ["b", "a"] }));
  await Promise.resolve();
  assert.ok(Number(page.getElementById("b")!.getAttribute(ROSE_ATTR)) > 0);
  assert.equal(a.getAttribute(ROSE_ATTR), first, "one that stood already goes on from when it came");
  gone();
});

describe("what comes up by itself", () => {
  test("a notice over the map rests, and one in a panel does not", () => {
    const over = show(h(Notice, { float: true, children: "Thistle is dying." }));
    assert.ok(page.querySelector(`[${ROSE_ATTR}]`));
    over.gone();
    const inline = show(h(Notice, { children: "This page is out of date." }));
    assert.equal(page.querySelector(`[${ROSE_ATTR}]`), null);
    inline.gone();
  });

  test("a toast is not closed unread, by its words or by its button", () => {
    const heard: string[] = [];
    const { gone } = show(h(ToastNote, { toast: { id: 1, text: "Kim whispers", tone: "info", action: { label: "Reply", run: () => heard.push("reply") } } as never, onDismiss: () => heard.push("closed") }));
    const buttons = page.querySelectorAll("button");
    const rose = roseAt(buttons[0]!);
    for (const one of buttons) press(one, rose + 2);
    assert.deepEqual(heard, []);
    press(buttons[0]!, rose + READ_MS);
    assert.deepEqual(heard, ["closed"]);
    gone();
  });

  test("Dismiss all leaves a toast that has just come, one that nobody has seen yet and one that waits for the server", () => {
    const toast = { id: 1, text: "You can't do that.", tone: "error", shownAt: Date.now() } as const;
    const { gone } = show(h(ToastNote, { toast, onDismiss() {} } as never));
    const drawn = page.querySelector("[data-toast]")!.closest(`[${ROSE_ATTR}]`)! as unknown as Element;
    const rose = roseAt(drawn as never);
    assert.equal(dismissAllTakes(toast, drawn, rose), false);
    assert.equal(dismissAllTakes(toast, drawn, rose + RISEN_MS - 1), false);
    assert.equal(dismissAllTakes(toast, drawn, rose + READ_MS), true);
    assert.equal(dismissAllTakes({ ...toast, busy: 0 }, drawn, rose + READ_MS), false, "it stays to show the answer");
    assert.equal(dismissAllTakes({ shownAt: undefined }, null, rose + READ_MS), false, "it waits to be drawn");
    assert.equal(dismissAllTakes(toast, null, rose + READ_MS), true, "drawn before, and not now");
    gone();
  });

  test("a dialog that another device brings up is not closed unread by Escape, nor by a tap beside it", () => {
    let closed = 0;
    const { gone } = show(h(Dialog, { title: "X-card", header: false, rises: "x-card", onClose: () => closed++, children: "Someone used the X-card." }));
    const dialog = page.querySelector("dialog")!;
    const rose = roseAt(dialog);
    assert.equal(key("Escape", rose + 100, dialog).defaultPrevented, true, "the browser closes no dialog for a key the page has taken");
    press(dialog, rose + 100);
    assert.equal(closed, 0);
    assert.equal(key("Escape", rose + READ_MS, dialog).defaultPrevented, false);
    press(dialog, rose + READ_MS);
    assert.equal(closed, 1);
    assert.equal(key("Enter", rose + 100, dialog).defaultPrevented, false, "another key goes on to the page");
    gone();
    assert.equal(key("Escape", rose + 100).defaultPrevented, false, "gone, it holds nothing");
  });

  test("the next handout in a dialog that is open starts a half second of its own, and the same one drawn again does not", () => {
    let closed = 0;
    const handout = (rises: string | undefined) => h(Dialog, { title: "A handout", rises, onClose: () => closed++, children: "" });
    const { again, gone } = show(handout("a"));
    const dialog = page.querySelector("dialog")!;
    dialog.setAttribute(ROSE_ATTR, "0");
    again(handout("a"));
    assert.equal(roseAt(dialog), 0);
    again(handout("b"));
    assert.equal(page.querySelector("dialog"), dialog, "the same dialog shows it");
    const rose = roseAt(dialog);
    assert.ok(rose > 0);
    assert.equal(key("Escape", rose + 100, dialog).defaultPrevented, true);
    press(dialog, rose + RISEN_MS - 1);
    assert.equal(closed, 0);
    press(dialog, rose + READ_MS);
    assert.equal(closed, 1);
    gone();
  });

  test("a dialog that the person opened closes at once", () => {
    let closed = 0;
    const { gone } = show(h(Dialog, { title: "Set the time", onClose: () => closed++, children: "" }));
    const dialog = page.querySelector("dialog")!;
    assert.equal(key("Escape", performance.now(), dialog).defaultPrevented, false);
    press(dialog, performance.now());
    assert.equal(closed, 1);
    gone();
  });
});

test("the page hears presses at the window", () => {
  assert.ok(fakeWindow.listeners.get("click")!.some((l) => l.capture));
});
