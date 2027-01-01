import { assertFocus, page, place, press, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";

/*
 * The turn card folds and unfolds in place: by its line, which is one
 * button either way and keeps the focus, and by itself while a card asks
 * this player for a roll, which takes the control in use away. The focus
 * then goes on to the line that stands for the card.
 */

// Nothing here is laid out: no width ever changes, and words are measured by their length.
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.assign(Object.getPrototypeOf(page.createElement("canvas")) as object, { getContext: () => null });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { TurnCard } = await import("./TurnCard.tsx");

const model = { id: "t1", name: "Skeleton 1", label: { name: "Skeleton 1" }, blocks: [], left: [], checking: false, count: 0, attacks: 2, since: 0, loading: false, failed: false, usesLoad: { loading: false, failed: false }, rollsFailed: false };

async function card(run: (at: { root: PageElement; draw(folded: boolean, foldable?: boolean, attacks?: number): Promise<void>; shows: boolean[]; button(name: string): PageElement }) => Promise<void>): Promise<void> {
  const store = createStore(() => ({ view: room(), roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  const shows: boolean[] = [];
  const draw = async (folded: boolean, foldable = true, attacks = model.attacks) => {
    const drawn = createElement(TurnCard, { model: { ...model, attacks }, folded, foldable, onShow: (on: boolean) => void shows.push(on), onDismiss() {} });
    root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1 } as never, ui: {} as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: drawn }) }));
    await settled();
  };
  const button = (name: string) => {
    const found = at.root.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === name);
    assert.ok(found, `no button named ${name}`);
    return found;
  };
  try {
    await run({ root: at.root, draw, shows, button });
  } finally {
    root.unmount();
    await settled();
    at.remove();
  }
}

test("its line keeps the focus as a press opens and folds the card", async () => {
  await card(async ({ draw, shows, button }) => {
    await draw(true);
    const line = button("Show Skeleton 1's turn");
    line.focus();
    await press("Enter");
    assert.deepEqual(shows, [true]);
    await draw(false);
    assert.equal(button("Collapse Skeleton 1's turn"), line, "one button, open or folded");
    assert.equal(page.activeElement, line);
    await press("Enter");
    assert.deepEqual(shows, [true, false]);
    await draw(true);
    assert.equal(page.activeElement, line);
  });
});

test("a card that folds by itself hands the focus on to its line, and takes none that stood elsewhere", async () => {
  await card(async ({ root, draw, button }) => {
    // Open where nothing folds it, the card has no line to press.
    await draw(false, false);
    assert.equal(root.querySelectorAll("button").some((b) => /^Collapse/.test(b.getAttribute("aria-label") ?? "")), false);
    const adv = root.querySelectorAll("input")[0];
    assert.ok(adv, "setup: Adv stands over the attacks");
    adv.focus();
    await draw(true);
    assert.equal(page.activeElement, button("Show Skeleton 1's turn"));

    const elsewhere = page.createElement("button");
    page.body.appendChild(elsewhere);
    await draw(false);
    elsewhere.focus();
    await draw(true);
    assert.equal(page.activeElement, elsewhere);
    page.body.removeChild(elsewhere);
  });
});

test("a card that folds after its focused control went takes no focus from a field used since", async () => {
  await card(async ({ root, draw, button }) => {
    await draw(false, false);
    const adv = root.querySelectorAll("input")[0]!;
    adv.focus();
    // The last attack is gone, and Adv goes with it.
    await draw(false, false, 0);
    assert.equal(adv.isConnected, false, "setup: Adv is gone");
    const chat = page.createElement("input");
    page.body.appendChild(chat);
    chat.focus();
    await draw(true, true, 0);
    assert.ok(button("Show Skeleton 1's turn"));
    assertFocus(chat, "Chat's field");
    page.body.removeChild(chat);
  });
});
