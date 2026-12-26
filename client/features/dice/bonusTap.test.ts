import { assertFocus, page, PageElement, PageEvent, PageInput, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RollRequest, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, DM, entry, P1, room, token } from "#shared/testutil.ts";
import { refuseDoubleTaps } from "../../lib/doubleTap.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { DICE_FOLD_KEYS, diceFoldsSlot } from "./diceFolds.ts";
import { askSlot } from "../rolls/open.ts";
import { creatureRolls, type DiceView } from "./creature.ts";
import { receiptsSlot } from "./useReceipt.ts";

/*
 * The question for a bonus this viewer has no number for, on its real button:
 * a tap on the button closes the question and rolls nothing, so a roll goes
 * only as the question says it does.
 */

const { createElement, useSyncExternalStore } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { OptionsList } = await import("./RollOptions.tsx");

// Nothing is laid out here, and a popover closes where its button has no box.
Object.assign(globalThis, { HTMLInputElement: PageInput, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, CustomEvent: PageEvent });
Object.assign(PageInput.prototype, { select() {} });
PageElement.prototype.getBoundingClientRect = () => ({ left: 10, top: 10, right: 110, bottom: 54, width: 100, height: 44 });
/** Inside the one place everything here stands at. */
const SPOT = { clientX: 60, clientY: 32 };
refuseDoubleTaps(window, () => null);
/** One clock for the whole file, since the page's guard remembers from one test to the next. */
let now = 10_000;

/** Two of another player's characters whose numbers go to that player and the DM, each with a token lent to P1. */
function table(rolls: RoomState["rolls"] = {}, encounter?: RoomState["encounter"]): RoomState {
  const state = room({ characters: { gob: character("gob", { name: "Gob", ownerIds: ["p2"] }), hag: character("hag", { name: "Hag", ownerIds: ["p2"] }) } });
  for (const id of ["gob", "hag"]) state.tokens[id] = token(id, { kind: "pc", ownerIds: ["p1"], actor: { ref: id } });
  state.rolls = rolls;
  if (encounter) state.encounter = encounter;
  return state;
}

async function mount(t: TestContext, first: RoomState, you = P1) {
  now += 10_000;
  t.mock.method(performance, "now", () => now);
  const sent: ClientOp[] = [];
  const said: string[] = [];
  const store = createStore<Record<string, unknown>>(() => ({ view: first, roomId: "r1", connection: "open", you, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  for (const key of DICE_FOLD_KEYS) scope.get(diceFoldsSlot).tap(key, true, false);
  const creature = { tokenId: "gob" } as const;
  function Panel() {
    const view = useSyncExternalStore(store.subscribe, () => store.getState().view as RoomState);
    const dice: DiceView = { you, view, sceneId: "s1", srd: { monsters: null, rolls: null } };
    return createElement(OptionsList, { dice, rolls: creatureRolls(dice, creature)!, creature, tokenId: "gob", name: "Gob" });
  }
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "n" } as never,
      ui: { notify: (text: string) => said.push(text), holdReload: () => () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(Panel) }),
    }),
  );
  await settled();
  let mounted = true;
  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    root.unmount();
    await settled();
    at.remove();
  };
  t.after(unmount);
  const lands = async () => {
    const { tag } = sent.at(-1) as { tag: string };
    const line = { id: "1:0", at: "2026-10-17T20:00:00.000Z", kind: "event", data: { type: "dice", tag, by: "p1", to: "all", rolls: [{ formula: "1d20+5", faces: [7], total: 12 }] } } as LogEntry;
    const tracker = scope.get(receiptsSlot);
    tracker.env = { lookup: async () => ({ parts: [] }), log: () => [line] };
    tracker.answer(tag, 0, "taken");
    await settled();
  };
  const button = (starts: string) => page.body.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(starts))!;
  const field = () => page.body.querySelectorAll("input").find((i) => (i.getAttribute("aria-label") ?? "").startsWith("Bonus for")) as (PageElement & { typed(text: string): void }) | undefined;
  return {
    sent,
    said,
    button,
    field,
    /** Whether the DM's sheet for a request is open. */
    asking: () => scope.get(askSlot).getState().asking !== null,
    /** Whether the question stands open. An element itself is never compared: a failure would print the whole page. */
    open: () => field() !== undefined,
    pass: (ms: number) => (now += ms),
    async tap(el: PageElement) {
      el.dispatchEvent(new PageEvent("click", { cancelable: true, detail: 1 }));
      await settled();
    },
    /** A finger's tap or Enter, as the page's own guard (lib/doubleTap.ts) hears it. */
    async press(el: PageElement, by: "tap" | "Enter") {
      const at = { timeStamp: now, cancelable: true };
      if (by === "tap") for (const type of ["pointerdown", "pointerup", "click"]) el.dispatchEvent(new PageEvent(type, { button: 0, isPrimary: true, pointerType: "touch", detail: 1, ...SPOT, ...at }));
      else {
        if (el.dispatchEvent(new PageEvent("keydown", { key: "Enter", repeat: false, isComposing: false, ...at }))) el.dispatchEvent(new PageEvent("click", { detail: 0, button: 0, ...at }));
        el.dispatchEvent(new PageEvent("keyup", { key: "Enter", ...at }));
      }
      await settled();
    },
    /** Holds the button and picks Roll secretly. */
    async secret(starts: string) {
      button(starts).dispatchEvent(new PageEvent("contextmenu", { cancelable: true, detail: 0 }));
      await settled();
      await this.tap(page.body.querySelectorAll("[role]").find((item) => item.getAttribute("role")!.startsWith("menuitem") && item.textContent.startsWith("Roll secretly"))!);
    },
    /** Opens the question, for a secret roll or not, and types 5. */
    async asked(words: string, hidden: boolean) {
      if (hidden) await this.secret(words);
      else await this.tap(button(words));
      field()!.typed("5");
      await settled();
    },
    async submit() {
      page.body.querySelector("form")!.dispatchEvent(new PageEvent("submit", { cancelable: true }));
      await settled();
    },
    unmount,
    /** The last roll sent has landed, so its button takes presses again. */
    lands,
    /** The room as it is now, before the page has drawn it. */
    unseen: (state: RoomState) => void Object.assign(store.getState(), { view: state }),
    async shows(state: RoomState) {
      store.setState({ view: state });
      await settled();
    },
  };
}

/** A request of the DM's that asks Gob, and Hag beside it, for a Dexterity save. */
function asks(id: string, hagRolled?: number, gobRolled?: number): RoomState["rolls"] {
  const request = { id, by: "dm1", at: "2026-10-17T20:00:00.000Z", rev: 1, test: { kind: "save", choices: [{ ability: "dex" }] }, targets: [{ tokenId: "gob", ...(gobRolled === undefined ? {} : { total: gobRolled }) }, { tokenId: "hag", ...(hagRolled === undefined ? {} : { total: hagRolled }) }] };
  return { [id]: request as unknown as RollRequest };
}

const NAMES = [["DEX d20", "Dexterity save"], ["Initiative d20", "Initiative"]] as const;

for (const [words, name] of NAMES) {
  test(`${name}: a tap on the button while its question is open closes the question, and rolls only once it is closed`, async (t) => {
    const p = await mount(t, table());
    await p.tap(p.button(words));
    assert.equal(p.button(words).getAttribute("aria-expanded"), "true");
    await p.tap(p.button(words));
    assert.ok(p.open(), "the other half of the double tap that opened it leaves it open");
    p.field()!.typed("5");
    await settled();
    assert.equal(p.button(words).getAttribute("aria-expanded"), "true", "with a bonus typed it still says what is open");
    p.pass(PRESS_AGAIN_MS);
    await p.tap(p.button(words));
    assert.equal(p.open(), false);
    assert.deepEqual(p.sent, []);
    await p.tap(p.button(words));
    assert.deepEqual(p.sent, [], "nor does the other half of the double tap that closed it");
    p.pass(PRESS_AGAIN_MS);
    await p.tap(p.button(words));
    assert.equal(p.sent.length, 1);
    assert.equal(p.open(), false);
  });

  test(`${name}: a bonus asked for a secret roll never goes in the open, whichever button is pressed`, async (t) => {
    const p = await mount(t, table());
    await p.secret(words);
    p.field()!.typed("5");
    await settled();
    p.pass(PRESS_AGAIN_MS);
    await p.tap(p.button(words));
    assert.deepEqual([p.open(), p.sent], [false, []]);
    p.pass(PRESS_AGAIN_MS);
    await p.secret(words);
    assert.equal(p.open(), false, "the bonus is known by now, so the menu rolls at once");
    assert.deepEqual(p.sent.map((op) => "to" in op && op.to), ["dm"]);
  });

  test(`${name}: one opening sends one roll, though Enter is pressed twice`, async (t) => {
    const p = await mount(t, table());
    await p.tap(p.button(words));
    p.field()!.typed("5");
    await settled();
    await p.submit();
    assert.equal(p.sent.length, 1);
    await p.lands();
    await p.tap(p.button(words));
    assert.equal(p.sent.length, 1, "the second Enter falls on the button behind the question, which has the focus back");
    p.pass(PRESS_AGAIN_MS);
    await p.tap(p.button(words));
    assert.equal(p.sent.length, 2);
  });
}

test("a question closes with nothing sent once its Roll would do something else, and keeps the bonus", async (t) => {
  const steps: [string, RoomState, RoomState][] = [
    ["a request arrives", table(), table(asks("r1"))],
    ["it is withdrawn", table(asks("r1")), table()],
    ["another takes its place", table(asks("r1")), table(asks("r2"))],
  ];
  for (const [what, before, after] of steps) {
    const p = await mount(t, before);
    await p.tap(p.button("DEX d20"));
    p.field()!.typed("5");
    await settled();
    await p.shows(after);
    assert.equal(p.open(), false, what);
    assert.deepEqual([p.sent, p.said], [[], []], what);
    assert.ok(p.button("DEX d20+5"), `${what}: the bonus stays`);
    await p.unmount();
  }
});

const fight = (value: number | null) => table({}, { rev: 1, round: 1, activeEntryId: null, entries: [entry("e1", { tokenId: "gob", value })] } as unknown as RoomState["encounter"]);
/** What changes the roll a question asks for, and whether that roll can be secret before it does. */
const CHANGES: { what: string; words: string; before: () => RoomState; after: () => RoomState; secret: boolean }[] = [
  { what: "a request arrives", words: "DEX d20", before: () => table(), after: () => table(asks("r1")), secret: true },
  { what: "it is withdrawn", words: "DEX d20", before: () => table(asks("r1")), after: () => table(), secret: false },
  { what: "another takes its place", words: "DEX d20", before: () => table(asks("r1")), after: () => table(asks("r2")), secret: false },
  { what: "its row in the fight has a value", words: "Initiative d20", before: () => fight(null), after: () => fight(15), secret: true },
];
for (const { what, words, before, after, secret } of CHANGES) {
  for (const hidden of secret ? [false, true] : [false]) {
    test(`a press on its way as the ${hidden ? "secret " : ""}question closes by itself rolls nothing: ${what}`, async (t) => {
      for (const late of [20, 100, PRESS_AGAIN_MS - 1]) {
        for (const by of ["tap", "Enter"] as const) {
          const p = await mount(t, before());
          await p.asked(words, hidden);
          p.pass(PRESS_AGAIN_MS);
          await p.shows(after());
          p.pass(late);
          await p.press(p.button("STR d20"), by);
          assert.equal(p.open(), false, `what stood under it, ${by} ${late} ms after`);
          await p.press(p.button(words), by);
          // A screen reader presses with no finger and no key, so the page's guard hears nothing of it.
          await p.tap(p.button(words));
          assert.deepEqual([p.open(), p.sent], [false, []], `its own button, ${by} ${late} ms after`);
          p.pass(PRESS_AGAIN_MS - late);
          await p.press(p.button(words), by);
          assert.equal(p.sent.length, 1, "a press half a second after is a new one");
          await p.unmount();
        }
      }
    });
  }
}

/** The same for the DM, and whether the button asks the creature's player from then on. */
const DM_CHANGES: { what: string; after: () => RoomState; asked: boolean }[] = [
  { what: "the player answers on their own card", after: () => table(asks("r1", undefined, 12)), asked: true },
  { what: "the request is withdrawn", after: () => table(), asked: true },
  { what: "another request takes its place", after: () => table(asks("r2")), asked: false },
];
for (const { what, after, asked } of DM_CHANGES) {
  test(`the DM's question for a player's creature closes safely, and a press on its way to it does nothing: ${what}`, async (t) => {
    for (const late of [20, 100, PRESS_AGAIN_MS - 1]) {
      for (const by of ["tap", "Enter"] as const) {
        const p = await mount(t, table(asks("r1")), DM);
        await p.asked("DEX d20", false);
        p.pass(PRESS_AGAIN_MS);
        await p.shows(after());
        assertFocus(p.button("DEX d20"), "the focus goes back to its button");
        p.pass(late);
        await p.press(p.button("STR d20"), by);
        await p.press(p.button("DEX d20"), by);
        await p.tap(p.button("DEX d20"));
        assert.deepEqual([p.open(), p.asking(), p.sent], [false, false, []], `${by} ${late} ms after`);
        p.pass(PRESS_AGAIN_MS - late);
        await p.press(p.button("DEX d20"), by);
        assert.deepEqual([p.asking(), p.sent.length], asked ? [true, 0] : [false, 1], "a press half a second after is a new one");
        await p.unmount();
      }
    }
  });
}

test("a digit still on its way as the question closes leaves its button deaf to the Enter after it", async (t) => {
  const p = await mount(t, table());
  await p.asked("DEX d20", true);
  await p.shows(table(asks("r1")));
  p.pass(20);
  p.button("DEX d20").dispatchEvent(new PageEvent("keydown", { key: "2", repeat: false, isComposing: false, timeStamp: performance.now() }));
  p.pass(80);
  await p.press(p.button("DEX d20"), "Enter");
  assert.deepEqual(p.sent, []);
});

test("it stays open while another creature answers the same request, and Roll then answers it", async (t) => {
  const p = await mount(t, table(asks("r1")));
  await p.tap(p.button("DEX d20"));
  p.field()!.typed("5");
  await settled();
  await p.shows(table(asks("r1", 12)));
  assert.ok(p.open());
  await p.submit();
  assert.deepEqual(p.sent.map((op) => "rollId" in op && op.rollId), ["r1"]);
});

test("a request that comes in between the last look and the press on Roll gets no roll meant for something else", async (t) => {
  const p = await mount(t, table());
  await p.tap(p.button("DEX d20"));
  p.field()!.typed("5");
  await settled();
  p.unseen(table(asks("r1")));
  await p.submit();
  assert.deepEqual([p.open(), p.sent], [false, []]);
});

test("a secret roll's question that a request closes says why it cannot be secret", async (t) => {
  const p = await mount(t, table());
  await p.secret("DEX d20");
  p.field()!.typed("5");
  await settled();
  await p.shows(table(asks("r1")));
  assert.deepEqual([p.open(), p.sent], [false, []]);
  assert.deepEqual(p.said, ["Nothing was rolled. This roll now answers a request, and those cannot be secret."]);
});

test("an initiative question closes as its row in the fight changes", async (t) => {
  const p = await mount(t, fight(null));
  await p.tap(p.button("Initiative d20"));
  p.field()!.typed("5");
  await settled();
  await p.shows(fight(15));
  assert.deepEqual([p.open(), p.sent], [false, []]);
});
