import { assertFocus, page, PageEvent, place, pointer, settled, type, type PageElement, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RollRequest } from "#shared/model.ts";
import { character, P1, room } from "#shared/testutil.ts";

/*
 * On an upright phone the asked card folds as a sheet such as Chat opens
 * over it, and focus inside it goes on to the summary that stands for it.
 * The card may also go away with the focus inside, and no blur says so. A
 * request that comes later, under Chat, must then leave the focus in the
 * field the player types in.
 */

Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
Object.defineProperty(window, "innerHeight", { value: 844, configurable: true });
Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} disconnect() {} }, configurable: true });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { sheetFocusSlot } = await import("../../components/sheetFocus.ts");
const { hpDraftSlot, useKeepHpDraft } = await import("../tokens/hpDraft.ts");
const { PlayerRolls } = await import("./PlayerRolls.tsx");
const { leaveField } = await import("../../lib/escape.ts");

const STATS = { abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 12, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] };
const ask = (id: string, more: Partial<RollRequest["targets"][number]> = {}): RollRequest => ({
  id,
  rev: 0,
  at: `2026-01-01T00:00:0${id}.000Z`,
  dcShown: false,
  resultShown: false,
  test: { kind: "save", choices: [{ ability: "dex" }] },
  targets: [{ characterId: "thorn", ...more }],
});

/** The token bar's HP entry with a number in it. */
const HEAL = { mode: "heal", text: "8", crit: false } as const;
function TypedHp() {
  useKeepHpDraft("bar:token:thorn", HEAL);
  return null;
}

type Phone = {
  card(): PageElement | null;
  /** A control of the page by the start of its name. */
  button(name: string): PageElement;
  /** What the DM and the server make of the requests. */
  asks(...rolls: RollRequest[]): Promise<void>;
  /** Whether players may type the total of their own dice. */
  ownDice(on: boolean): Promise<void>;
  /** A panel's sheet opens over the map. */
  sheet(panel: string): Promise<void>;
  /** Chat's field, which here is on the page with its sheet open or not. */
  field: PageInput;
  /** Chat opens over the map with `draft` in its field, which takes the focus as the player goes on typing. */
  chat(draft: string): Promise<PageInput>;
  /** Every op the page sent. */
  sent: readonly unknown[];
  /** What the token bar was told to do, and what its HP entry left for its return. */
  bar: { shown: boolean[]; left(): unknown[] };
};

async function phone(run: (at: Phone) => Promise<void>, stats = STATS): Promise<void> {
  const state = room({ characters: { thorn: character("thorn", { name: "Thorn", ownerIds: [P1.memberId], stats }) } });
  const local = { selectedIds: [], multi: false, panel: null, panelList: false, sheetHidden: false };
  const store = createStore<Record<string, unknown>>(() => ({ view: { ...state, rolls: {} }, roomId: "r1", connection: "open", you: P1, sceneId: "s1", local }));
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  // On the player's own turn the dock's row stands before the card folds, so it can take the focus at once.
  const row = page.createElement("button");
  row.setAttribute("aria-label", "Your turn, roll asked");
  page.body.appendChild(row);
  scope.get(sheetFocusSlot).dockSummary = { current: row as never };
  const field = page.createElement("input") as PageInput;
  page.body.appendChild(field);
  const sheet = async (panel: string) => {
    store.setState({ local: { ...local, panel } });
    await settled();
  };
  const shown: boolean[] = [];
  const sent: unknown[] = [];
  const buttons = () => page.body.querySelectorAll("button");
  root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: (op: unknown) => sent.push(op), newId: () => "t1" } as never, ui: { closeSheets() {}, holdReload: () => () => {}, showActions: (open: boolean) => void shown.push(open) } as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: [createElement(TypedHp, { key: "bar" }), createElement(PlayerRolls, { key: "rolls" })] }) }));
  await settled();
  try {
    await run({
      sent,
      bar: { shown, left: () => [...scope.get(hpDraftSlot).values()] },
      field,
      sheet,
      ownDice: async (on) => {
        const { view } = store.getState() as { view: typeof state };
        store.setState({ view: { ...view, meta: { ...view.meta, settings: { ...view.meta.settings, playersTypeTotals: on } } } });
        await settled();
      },
      card: () => page.body.querySelector('[aria-label="The DM asks for a roll"]'),
      button: (name) => {
        const found = buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
        assert.ok(found, `no button ${name} among ${buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent).join(", ")}`);
        return found;
      },
      asks: async (...rolls) => {
        store.setState({ view: { ...state, rolls: Object.fromEntries(rolls.map((r) => [r.id, r])) } });
        await settled();
      },
      chat: async (draft) => {
        await sheet("log");
        field.focus();
        field.value = draft;
        field.setSelectionRange(3, 3);
        return field;
      },
    });
  } finally {
    root.unmount();
    await settled();
    at.remove();
    page.body.removeChild(row);
    page.body.removeChild(field);
  }
}

/** The phone turned to this size. */
async function turn(width: number, height: number): Promise<void> {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
  page.dispatchEvent(new PageEvent("resize"));
  await settled();
}

const ROLLED: Partial<RollRequest["targets"][number]> = { tag: "t1", total: 12, dice: { formula: "1d20", faces: [12], total: 12 } };

/** How the first card goes with the focus inside it. */
const GOES: Record<string, (at: Phone) => Promise<void>> = {
  "Roll, then Done": async ({ asks, button }) => {
    // Past the half second in which a card that just came takes no press.
    await pointer(button("Roll +2 for Thorn"), { at: performance.now() + 1_000 });
    await asks(ask("1", ROLLED));
    await pointer(button("Done"));
  },
  "the total of the player's own dice": async ({ asks }) => {
    page.body.querySelector('input[aria-label="Own dice: total Thorn rolled"]')!.focus();
    await asks(ask("1", { total: 12, tag: "t1" }));
    await asks();
  },
  "the DM closes the request": async ({ asks, button }) => {
    button("Roll +2 for Thorn").focus();
    await asks();
  },
  Later: async ({ button }) => {
    await pointer(button("Later"));
  },
};

for (const [way, goes] of Object.entries(GOES)) {
  test(`after a card went by ${way}, a new request under Chat leaves the focus and the caret in Chat's field`, async () => {
    await phone(async (at) => {
      await at.asks(ask("1"));
      assert.ok(at.card(), "setup: the card shows");
      await goes(at);
      assert.equal(at.card(), null, "setup: the card is gone");
      const field = await at.chat("on my way");
      await at.asks(ask("2"));
      assert.ok(at.card()?.hasAttribute("hidden"), "setup: the new card is folded under Chat");
      assertFocus(field, "Chat's field");
      assert.deepEqual([field.selectionStart, field.selectionEnd], [3, 3]);
    });
  });
}

test("a card that folds with the focus inside hands it on to the row that stands for it", async () => {
  await phone(async (at) => {
    await at.asks(ask("1"));
    at.button("Roll +2 for Thorn").focus();
    await at.sheet("log");
    assert.ok(at.card()?.hasAttribute("hidden"));
    assertFocus(at.button("Roll asked"), "the row's focus");
  });
});

test("a card whose focused control went leaves the focus to the field taken since, as the card folds", async () => {
  await phone(async (at) => {
    await at.asks(ask("1"));
    const total = page.body.querySelector('input[aria-label="Own dice: total Thorn rolled"]')!;
    total.focus();
    // The DM turns players' own dice off, and the field goes with the focus in it.
    await at.ownDice(false);
    assert.equal(total.isConnected, false, "setup: the field is gone");
    assert.ok(at.card(), "setup: the card is not");
    const field = await at.chat("on my way");
    assertFocus(field, "Chat's field");
  });
});

test("a phone turned gives the focus back to the total being typed, and takes none from a field used since", async () => {
  await phone(async (at) => {
    await at.asks(ask("1"));
    const total = () => page.body.querySelector('input[aria-label="Own dice: total Thorn rolled"]');
    total()!.focus();
    await turn(844, 390);
    assertFocus(total(), "the total, turned");
    await at.ownDice(false);
    await at.ownDice(true);
    at.field.focus();
    await turn(390, 844);
    assert.ok(total(), "setup: the total is back");
    assertFocus(at.field, "Chat's field");
  });
});

test("escape in a total being typed leaves it for its own card, not for the map (ALERT-HOME)", async () => {
  await phone(async (at) => {
    await at.asks(ask("1"));
    const total = page.body.querySelector('input[aria-label="Own dice: total Thorn rolled"]')!;
    total.focus();
    assert.ok(leaveField(total as never));
    assertFocus(at.card(), "the card's own focus");
  });
});

test("a chip's tap puts the token bar away, and the number typed in it waits there", async () => {
  await phone(async (at) => {
    await at.asks(ask("1"));
    await pointer(at.button("Later"));
    assert.deepEqual([at.card(), at.bar.shown, at.bar.left()], [null, [], []], "setup: the chip alone");
    await pointer(page.body.querySelector("[data-alert-stack]")!.querySelector("button")!);
    assert.ok(at.card(), "setup: the card is back");
    assert.deepEqual([at.bar.shown, at.bar.left()], [[false], [HEAL]]);
  });
});

test("Change is off and no longer the solid button while the card holds the total as it was sent, and back once another is typed (LP3-E6)", async () => {
  await phone(async (at) => {
    const total = () => page.body.querySelector('input[aria-label="Own dice: total Thorn rolled"]') as PageInput;
    await at.asks(ask("1"));
    await write(total(), "17");
    assert.deepEqual(look(at.button("Send")), ["main", "on"]);
    await at.asks(ask("1", { total: 17, tag: "t1" }));
    assert.deepEqual(look(at.button("Change")), ["act", "off: 17 is sent. Type another total to change it."]);
    await write(total(), "018");
    assert.deepEqual(look(at.button("Change")), ["main", "on"]);
    await write(total(), "017");
    assert.deepEqual(look(at.button("Change")), ["act", "off: 17 is sent. Type another total to change it."], "the same number in other digits");
    await submit(total());
    assert.deepEqual(at.sent, [], "nor does Enter send it again");
    await write(total(), "16");
    await submit(total());
    assert.deepEqual(at.sent, [{ t: "roll.answer", rollId: "1", target: { characterId: "thorn" }, total: 16, tag: "t1" }]);
  });
});

test("the same total for the other of two choices is a change", async () => {
  await phone(async (at) => {
    const two = (more = {}): RollRequest => ({ ...ask("1", more), test: { kind: "check", choices: [{ ability: "str" }, { ability: "dex" }] } });
    await at.asks(two({ total: 17, choice: 0, tag: "t1" }));
    await pointer(at.button("STR or DEX check"));
    const [strength, dexterity] = page.body.querySelectorAll('input[type="radio"]');
    assert.equal(look(at.button("Change"))[0], "act");
    await pointer(dexterity!);
    assert.deepEqual(look(at.button("Change")), ["main", "on"]);
    await pointer(strength!);
    assert.equal(look(at.button("Change"))[0], "act");
  });
});

/** The kind a button is drawn as, and whether a press does something, with its reason where not. */
function look(button: PageElement): [string | null, string] {
  const off = button.getAttribute("aria-disabled") === "true";
  return [button.getAttribute("data-kind"), off ? `off: ${button.querySelector("span[hidden]")?.textContent}` : "on"];
}

/** Types a whole new value in a field. */
async function write(field: PageInput, text: string): Promise<void> {
  field.focus();
  field.setSelectionRange(0, field.value.length);
  await type(text);
}

/** Enter in the field, which the browser makes its form's submit. */
async function submit(field: PageInput): Promise<void> {
  field.closest("form")!.dispatchEvent(new PageEvent("submit"));
  await settled();
}

test("the total of their own dice takes a minus where it can fall below zero, which an iPhone's keypad of digits has no key for", async () => {
  const total = () => page.body.querySelector('input[aria-label="Own dice: total Thorn rolled"]') as PageInput;
  for (const [dex, keys] of [[8, "numeric"], [6, "text"], [14, "numeric"]] as const) {
    await phone(
      async (at) => {
        await at.asks(ask("r1"));
        assert.equal(total().inputMode, keys, `Dexterity ${dex}`);
      },
      { ...STATS, abilities: { ...STATS.abilities, dex } },
    );
  }
});
