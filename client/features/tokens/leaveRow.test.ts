import { page, PageEvent, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { Main } = await import("../../components/kinds/index.ts");
const { useLeaveForm } = await import("./characterPage.ts");
const { LeaveRow } = await import("./LeaveRow.tsx");

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

/** The header's Back, and whether it asks. */
let back = () => {};
let headerAsks = false;

function Form(props: { typed: string; left: string[]; two?: boolean; opened?: number }) {
  const leaves = useLeaveForm("form", { name: props.typed }, props.typed !== "", (to) => void props.left.push(to), props.opened ?? 0, 0);
  back = () => leaves.press("back");
  headerAsks = leaves.asking === "back";
  const button = (children: string) => createElement(Main, { key: children, children, onClick: () => {} });
  return createElement(LeaveRow, { leave: leaves, main: props.two ? [button("Create"), button("Create and place")] : button("Add and place") });
}

async function drawn(typed: string, two = false) {
  const at = place();
  const root = createRoot(at.root as never);
  const left: string[] = [];
  const store = createStore(() => ({ view: { meta: { settings: {} } }, you: DM }));
  const scope = new RoomScope();
  const draw = async (now: string, opened = 0) => {
    root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Form, { typed: now, left, two, opened }) }) }));
    await settled();
  };
  await draw(typed);
  leave = () => root.unmount();
  const named = (name: string) => at.root.querySelectorAll("button").find((b) => b.textContent.includes(name))!;
  return { root: at.root, left, draw, named, names: () => at.root.querySelectorAll("button").map((b) => b.textContent) };
}

/** One tap of a finger at a spot of the screen, `ms` into the page's life. */
async function tap(on: PageElement, x: number, y: number, at: number): Promise<void> {
  on.dispatchEvent(new PageEvent("click", { isTrusted: true, detail: 1, button: 0, pointerType: "touch", clientX: x, clientY: y, timeStamp: at }));
  await settled();
}

describe("the last row of a form in a panel", () => {
  test("leaves at once with nothing typed", async () => {
    const r = await drawn("");
    await pointer(r.named("Cancel"));
    assert.deepEqual(r.left, ["back"]);
  });

  test("two ways to finish stand together after Cancel, and the second is the solid one", async () => {
    const r = await drawn("", true);
    assert.deepEqual(r.names(), ["Cancel", "Create", "Create and place"], "Cancel never stands between two buttons that save");
    assert.deepEqual(r.root.querySelectorAll("button").map((b) => b.getAttribute("data-kind")), ["leave", "act", "main"]);
  });

  test("with something typed Cancel asks, and Keep editing puts the row back with the focus on Cancel", async () => {
    const r = await drawn("Wolf");
    await pointer(r.named("Cancel"));
    assert.deepEqual(r.left, []);
    assert.match(r.root.textContent, /^Throw away your changes\?/);
    assert.deepEqual(r.names(), ["Keep editing", "Discard"], "nothing else stands beside the question");
    assert.equal(page.activeElement?.textContent, "Keep editing");
    await new Promise((done) => setTimeout(done, 600));
    await pointer(r.named("Keep editing"));
    assert.deepEqual(r.left, []);
    assert.deepEqual([...r.names()].sort(), ["Add and place", "Cancel"]);
    assert.equal(page.activeElement?.textContent, "Cancel");
  });

  test("Discard leaves once the question could be read, and the second tap of a double tap does nothing", async () => {
    const r = await drawn("Wolf");
    const start = performance.now();
    await tap(r.named("Cancel"), 40, 300, start);
    await tap(r.named("Discard"), 41, 300, start + 90);
    await tap(r.named("Keep editing"), 41, 300, start + 120);
    assert.deepEqual([r.left, r.names()], [[], ["Keep editing", "Discard"]]);
    await tap(r.named("Discard"), 41, 300, performance.now() + 600);
    assert.deepEqual(r.left, ["back"]);
  });

  test("Back in the header asks there alone, and a change takes the question back", async () => {
    const r = await drawn("Wolf");
    const was = page.activeElement;
    back();
    await settled();
    assert.equal(headerAsks, true);
    assert.deepEqual([...r.names()].sort(), ["Add and place", "Cancel"], "one press brings up one question");
    assert.ok(page.activeElement === was);
    await r.draw("Wolfie");
    assert.equal(headerAsks, false);
    await r.draw("Wolf");
    assert.equal(headerAsks, false, "for good, though the words are the old ones again");
    back();
    await settled();
    assert.deepEqual(r.left, [], "so Back asks anew");
    back();
    await settled();
    assert.deepEqual(r.left, ["back"]);
  });

  test("Cancel asks in the row alone, and the other one pressed meanwhile takes the question over and throws nothing away", async () => {
    const r = await drawn("Wolf");
    await pointer(r.named("Cancel"));
    assert.deepEqual([headerAsks, r.names()], [false, ["Keep editing", "Discard"]]);
    back();
    await settled();
    assert.deepEqual([r.left, headerAsks, [...r.names()].sort()], [[], true, ["Add and place", "Cancel"]]);
    await new Promise((done) => setTimeout(done, 600));
    await pointer(r.named("Cancel"));
    assert.deepEqual([r.left, headerAsks, r.names()], [[], false, ["Keep editing", "Discard"]]);
  });

  test("a page opened from outside the panel asks in the header, and Cancel's question then leads to that page too", async () => {
    const r = await drawn("Wolf");
    await r.draw("Wolf", 1);
    assert.deepEqual([r.left, headerAsks, [...r.names()].sort()], [[], true, ["Add and place", "Cancel"]]);
    await pointer(r.named("Cancel"));
    assert.deepEqual([r.left, headerAsks], [[], false]);
    await new Promise((done) => setTimeout(done, 600));
    await pointer(r.named("Discard"));
    assert.deepEqual(r.left, ["page"]);
  });
});
