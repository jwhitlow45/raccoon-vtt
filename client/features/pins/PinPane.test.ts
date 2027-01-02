import { PageElement, PageEvent, PageInput, place, pointer, settled, type as typed } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { JournalPage, Pin } from "#shared/model.ts";
import type { PinInput } from "#shared/protocol.ts";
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
  const sent: { pin: PinInput; answer: OnAnswer }[] = [];
  const actions = { dispatch: (op: { pin: PinInput }, { onAnswer }: { onAnswer: OnAnswer }) => sent.push({ pin: op.pin, answer: onAnswer }) };
  const holds = new Set<symbol>();
  const ui = { holdReload: (key: symbol, what: unknown) => void (what === null ? holds.delete(key) : holds.add(key)) };
  const Pane = () => createElement(PinEditor, { pin: useRoomView((s) => s.view!.pins.p1!), onClose() {}, dismissRef: { current() {} }, sheet: false });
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
    field: label,
    label: () => label().value,
    dmOnly: () => inputs().find((i) => i.type === "checkbox")!.checked,
    says: () => on.root.querySelectorAll('[role="alert"]')[0]?.textContent ?? null,
    room: async (change: Partial<Pin>) => {
      store.setState(({ view }) => ({ view: { ...view, pins: { p1: { ...view.pins.p1!, ...change } } } }));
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
