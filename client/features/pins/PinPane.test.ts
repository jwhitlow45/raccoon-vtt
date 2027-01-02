import { PageElement, PageEvent, PageInput, place, pointer, settled, type as typed } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { JournalPage, Pin } from "#shared/model.ts";
import { PIN_CHANGED, pinExpect } from "#shared/pinReaders.ts";
import type { OpOf } from "#shared/protocol.ts";
import { room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import type { OnAnswer } from "../../state/types.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PinEditor } = await import("./PinPane.tsx");
const { TypedValues } = await import("../../lib/sheetSwipe.ts");

// The test page has no layout.
Object.assign(PageInput.prototype, { select() {} });
Object.assign(PageElement.prototype, { scrollIntoView() {} });
Object.assign(globalThis, { getComputedStyle: () => ({ paddingBottom: "0px" }), ResizeObserver: class { observe() {} disconnect() {} } });

let leave = () => {};
afterEach(() => leave());

/** A pin's pane in a room that another DM changes with `room`. */
async function opened(stored: Partial<Pin>) {
  const on = place();
  const root = createRoot(on.root as never);
  const pin: Pin = { id: "p1", rev: 0, sceneId: "s1", x: 5, y: 5, color: "#f7df00", visibility: "all", ...stored };
  const mill: JournalPage = { id: "mill", rev: 0, title: "Mill", access: "all", blocks: [] };
  const base = { ...room(), journal: { mill } as Record<string, JournalPage> };
  const store = createStore<{ view: typeof base }>(() => ({ view: { ...base, pins: { p1: pin } }, connection: "open", you: { role: "dm" }, local: { selectedIds: [], multi: false } }) as never);
  const sent: (OpOf<"pin.put"> & { answer: OnAnswer })[] = [];
  const actions = { dispatch: (op: OpOf<"pin.put">, { onAnswer }: { onAnswer: OnAnswer }) => sent.push({ ...op, answer: onAnswer }) };
  const holds = new Set<symbol>();
  const said: string[] = [];
  let closed = 0;
  const ui = { notify: (text: string) => void said.push(text), holdReload: (key: symbol, what: unknown) => void (what === null ? holds.delete(key) : holds.add(key)) };
  const Pane = () => createElement(PinEditor, { pin: useRoomView((s) => s.view!.pins.p1!), onClose: () => void closed++, dismissRef: { current() {} }, sheet: false });
  root.render(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(RoomProvider, { store: store as never, actions: actions as never, ui: ui as never, assets: {} as never, children: createElement(Pane) }) }));
  await settled();
  leave = () => {
    root.unmount();
    on.remove();
    leave = () => {};
  };
  const inputs = () => on.root.querySelectorAll("input") as PageInput[];
  const label = () => inputs().find((i) => i.getAttribute("aria-label") === "Pin label")!;
  return {
    sent,
    holds,
    said,
    closed: () => closed,
    now: () => store.getState().view,
    field: label,
    label: () => label().value,
    dmOnly: () => inputs().find((i) => i.type === "checkbox")!.checked,
    alert: () => on.root.querySelectorAll('[role="alert"]')[0],
    says: () => on.root.querySelectorAll('[role="alert"]')[0]?.textContent ?? null,
    room: async (change: Partial<Pin>) => {
      store.setState(({ view }) => ({ view: { ...view, pins: { p1: { ...view.pins.p1!, ...change } } } }));
      await settled();
    },
    renamesMill: async (title: string) => {
      store.setState(({ view }) => ({ view: { ...view, journal: { mill: { ...view.journal.mill!, title } } } }));
      await settled();
    },
    deletesMill: async () => {
      store.setState(({ view }) => ({ view: { ...view, journal: {} } }));
      await settled();
    },
    linksMill: async () => {
      const select = on.root.querySelector("select")! as PageElement & { value: string };
      select.value = "mill";
      select.dispatchEvent(new PageEvent("change"));
      await settled();
    },
    types: async (text: string) => {
      label().focus();
      await typed(text);
    },
    untick: async () => {
      await pointer(inputs().find((i) => i.type === "checkbox")!);
    },
    paints: async () => {
      await pointer(inputs().find((i) => i.type === "radio" && !i.checked)!);
      await settled();
    },
    done: (at = performance.now()) => pointer(on.root.querySelectorAll("button").find((b) => b.textContent.includes("Done"))!, { at }),
  };
}

test("the pane follows another DM's change, but not while Done waits for its answer, and asks before it shows players the DM's words", async () => {
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.types("s");
  await pane.done();
  await pane.room({ visibility: "all", color: "#3b82f6" });
  assert.equal(pane.dmOnly(), true, "the draft stands as it was sent");
  pane.sent[0]!.answer("refused", { code: "quota", message: "x", text: "Not saved. Too many." });
  await settled();
  assert.deepEqual([pane.label(), pane.dmOnly(), pane.says()], ["Doors", false, "Not saved. Too many."]);

  const asked = performance.now();
  await pane.done(asked);
  assert.match(pane.says() ?? "", /^Who can see this pin has changed\./);
  await pane.done(asked + 1);
  assert.equal(pane.sent.length, 1, "the second half of a double click");
  await pane.done(performance.now() + PRESS_AGAIN_MS);
  assert.deepEqual(pane.sent.map(({ pin }) => [pin.label, pin.visibility, pin.color]), [["Doors", "dm", "#f7df00"], ["Doors", "all", "#3b82f6"]]);
  assert.equal(pane.says(), null, "nothing is asked while it saves");
});

test("only what the DM changed keeps the pane from a swipe and the page from its reload", async () => {
  const pane = await opened({ label: "Door" });
  await pane.room({ label: "Gate", visibility: "dm" });
  assert.deepEqual([pane.label(), pane.dmOnly(), pane.holds.size], ["Gate", true, 0]);
  await pane.types("s");
  assert.equal(pane.holds.size, 1);
  await pane.room({ label: "Gates" });
  assert.equal(pane.holds.size, 0, "the room holds the same by now");
});

test("a new color alone names only itself", async () => {
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.paints();
  await pane.room({ visibility: "all" });
  await pane.done();
  assert.deepEqual(pane.sent.map(({ only }) => only), [["color"]]);
});

test("typing on under a question neither scrolls back to it, nor says it again, nor starts its half second anew", async () => {
  const scrolled: PageElement[] = [];
  Object.assign(PageElement.prototype, { scrollIntoView(this: PageElement) { scrolled.push(this); } });
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.types("s");
  await pane.room({ visibility: "all" });
  await pane.done();
  const asked = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await pane.types("x");
  assert.match(pane.says() ?? "", /will see “Doorsx”\./);
  const label = pane.alert()!.querySelectorAll("span")[0]!;
  assert.deepEqual([label.textContent, label.getAttribute("aria-live"), scrolled.length], ["“Doorsx”", "off", 1]);
  await pane.done(asked + PRESS_AGAIN_MS);
  assert.deepEqual(pane.sent.map(({ pin }) => pin.label), ["Doorsx"]);
});

test("a linked page renamed under the question starts its half second anew, as it changes the words", async () => {
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.untick();
  await pane.room({ pageId: "mill" });
  await pane.done();
  const asked = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await pane.renamesMill("The mill burns");
  assert.match(pane.says() ?? "", /and its page The mill burns\./);
  await pane.done(asked + PRESS_AGAIN_MS);
  assert.equal(pane.sent.length, 0, "a press on words nobody has read");
  await pane.done(performance.now() + PRESS_AGAIN_MS);
  assert.equal(pane.sent.length, 1);
});

test("a refusal comes into view once, as a question does", async () => {
  const scrolled: PageElement[] = [];
  Object.assign(PageElement.prototype, { scrollIntoView(this: PageElement) { scrolled.push(this); } });
  const pane = await opened({ label: "Door" });
  await pane.types("s");
  await pane.done();
  pane.sent[0]!.answer("refused", { code: "quota", message: "x", text: "Not saved. Too many." });
  await settled();
  await pane.types("y");
  assert.equal(scrolled.length, 1);
});

test("a label that changes in the room under the cursor is not read as typed by a swipe", async () => {
  const pane = await opened({ label: "Door" });
  const typedIn = new TypedValues();
  const reads = () => typedIn.changed(pane.field() as never);
  pane.field().focus();
  typedIn.remember(pane.field() as never);
  await pane.room({ label: "Gate" });
  assert.deepEqual([pane.label(), reads()], ["Gate", false]);
  await pane.types("s");
  assert.equal(reads(), true);
});

test("a page the DM picked that another DM deletes leaves DM only on", async () => {
  const pane = await opened({});
  await pane.linksMill();
  assert.equal(pane.dmOnly(), false);
  await pane.deletesMill();
  assert.equal(pane.dmOnly(), true);
});

test("Done names the fields its DM changed, and for words and readers what the pane showed", async () => {
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.paints();
  await pane.room({ visibility: "all" });
  await pane.done();
  assert.deepEqual(pane.sent.map(({ only }) => only), [["color"]]);
  pane.sent[0]!.answer("refused");
  await settled();
  await pane.types("s");
  await pane.done();
  await pane.done(performance.now() + PRESS_AGAIN_MS);
  assert.deepEqual(pane.sent.map(({ only }) => only), [["color"], ["label", "color"]]);
  const { answer: _answer, ...op } = pane.sent[1]!;
  assert.deepEqual([pane.sent[0]!.expect, op.expect], [undefined, pinExpect(pane.now(), op)]);
});

test("a save that the room refuses, since another change came first, stays open on the pin as it is by then, and the next Done goes", async () => {
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.types("s");
  await pane.done();
  await pane.room({ visibility: "all" });
  // Another DM's change that came in the same message as the answer, which the pane has not drawn yet.
  void pane.room({ label: "Gate", color: "#3b82f6" });
  pane.sent[0]!.answer("refused", { code: "invalid", message: PIN_CHANGED, text: `Not saved. ${PIN_CHANGED}` });
  await settled();
  assert.deepEqual([pane.label(), pane.dmOnly()], ["Doors", false]);
  assert.match(pane.says() ?? "", /^Not saved\. Another change to this pin came first\. Every player will see “Doors”\. (Tap|Click) Done again to save it\.$/);
  const read = performance.now();
  await pane.done(read + 1);
  assert.equal(pane.sent.length, 1, "the second half of a double click");
  await pane.done(read + PRESS_AGAIN_MS * 2);
  const { answer, ...op } = pane.sent[1]!;
  assert.deepEqual([op.only, op.expect], [["label"], pinExpect(pane.now(), op)]);
  assert.equal(pane.says(), null);
  answer("refused", { code: "quota", message: "x", text: "Not saved. Too many." });
  await settled();
  assert.equal(pane.says(), "Not saved. Too many.", "another refusal says nothing of who will see it");
});

test("typing on under a refusal neither scrolls back to it nor starts its half second anew", async () => {
  const scrolled: PageElement[] = [];
  Object.assign(PageElement.prototype, { scrollIntoView(this: PageElement) { scrolled.push(this); } });
  const pane = await opened({ label: "Door", visibility: "dm" });
  await pane.types("s");
  await pane.done();
  await pane.room({ visibility: "all" });
  pane.sent[0]!.answer("refused", { code: "invalid", message: PIN_CHANGED, text: `Not saved. ${PIN_CHANGED}` });
  await settled();
  const refused = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await pane.types("x");
  assert.match(pane.says() ?? "", /first\. Every player will see “Doorsx”\./);
  assert.equal(scrolled.length, 1);
  await pane.done(refused + PRESS_AGAIN_MS);
  assert.deepEqual(pane.sent.map(({ pin }) => pin.label), ["Doors", "Doorsx"]);
});

test("a save that crossed the very same change closes its pane, and one whose pane is closed by then says nothing", async () => {
  const shows = async () => {
    const pane = await opened({ label: "Door", visibility: "dm" });
    await pane.untick();
    await pane.done();
    await pane.room({ visibility: "all" });
    return { pane, refuse: () => pane.sent[0]!.answer("refused", { code: "invalid", message: PIN_CHANGED, text: `Not saved. ${PIN_CHANGED}` }) };
  };
  const open = await shows();
  open.refuse();
  await settled();
  assert.deepEqual([open.pane.closed(), open.pane.said], [1, []]);

  const closed = await shows();
  leave();
  closed.refuse();
  assert.deepEqual(closed.pane.said, []);

  const other = await shows();
  await other.pane.room({ visibility: "dm", label: "Gate" });
  leave();
  other.refuse();
  assert.deepEqual(other.pane.said, [`The pin was not saved. ${PIN_CHANGED}`]);
});
