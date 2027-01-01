import { place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { actor, entry, P1, room, token } from "#shared/testutil.ts";

/*
 * End turn is outlined while a card in view wants something of the player
 * first, so one button at most is solid: the death save at the turn's start
 * as the card of a roll the DM asked for (LP3-E7). A card counts by the
 * buttons it draws (encounter/CardRoll.tsx). The alerts column hides
 * its cards behind a row or a sheet, and then End turn is the solid one.
 */

const watched = new Set<() => void>();
Object.defineProperty(globalThis, "ResizeObserver", {
  value: class {
    look: () => void;
    constructor(look: () => void) {
      this.look = look;
    }
    observe() {
      watched.add(this.look);
    }
    disconnect() {
      watched.delete(this.look);
    }
  },
  configurable: true,
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { DeathSaveCard } = await import("../combat/DeathSaveCard.tsx");
const { RegenerationCard } = await import("../combat/RegenerationCard.tsx");
const { RechargeCard } = await import("../encounter/RechargeCard.tsx");
const { CardButtons } = await import("../encounter/CardRoll.tsx");
const { ConcentrationCard } = await import("../encounter/ConcentrationCard.tsx");
const { EndTurnPill } = await import("../encounter/parts.tsx");
const { EndTurnButton } = await import("../../panels/TrackerPanel.tsx");

const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

/** The cards a turn's start brings, each by what it asks for. */
const CARDS = {
  "death save": { card: DeathSaveCard, prompt: {} },
  recharge: { card: RechargeCard, prompt: { key: "breath", name: "Fire Breath", min: 5 } },
  Regeneration: { card: RegenerationCard, prompt: { use: { amount: 15, stops: [] } } },
} as const;

async function turn(kind: keyof typeof CARDS = "death save") {
  const { card: Card, prompt } = CARDS[kind];
  const thorn = token("thorn", { kind: "pc", name: "Thorn", ownerIds: [P1.memberId], actor: { inline: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dying", deathSaves: { ok: 0, fail: 0 } }) } });
  const view = room({ tokens: { thorn }, encounter: { id: "enc", rev: 0, round: 1, activeEntryId: "e1", started: true, entries: [entry("e1", { tokenId: "thorn", value: 9 })] } as never });
  const store = createStore(() => ({ view, roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false, panel: null } }));
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  const show = async (shown: ReactNode) => {
    root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1, newId: () => "x" } as never, ui: {} as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: [shown, createElement(EndTurnPill, { key: "end", waiting: false, onClick() {} })] }) }));
    await settled();
  };
  const draw = async (card: { settled?: unknown } | null) => {
    const participant = { name: "Thorn", target: { tokenId: "thorn" }, holder: "token:thorn", record: null };
    const shown = card && createElement(Card as typeof DeathSaveCard, { key: "card", card: { id: "c1", mark: "m", record: 1, participant, prompt: { ...prompt, ...card } } as never, waits: false, ...({ revives: true } as object), onDismiss() {} });
    await show(shown);
  };
  ends.push(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  return { draw, show, kind: () => at.root.querySelector('[data-rvtt-action="end-turn"]')!.querySelector("[data-pill]")!.getAttribute("data-kind"), buttons: () => at.root.querySelector("[data-card-row]")! };
}

const SETTLED = {
  "death save": { ok: true, face: 12, total: 12 },
  recharge: { face: 5, ready: true },
  Regeneration: { amount: 15 },
};

for (const kind of ["death save", "recharge", "Regeneration"] as const) {
  test(`End turn is outlined while the turn's ${kind} waits in view, and solid once it is settled or gone`, async () => {
    const t = await turn(kind);
    await t.draw(null);
    assert.equal(t.kind(), "main");
    await t.draw({});
    assert.equal(t.kind(), "act");
    await t.draw({ settled: SETTLED[kind] });
    assert.equal(t.kind(), "main");
    await t.draw({});
    await t.draw(null);
    assert.equal(t.kind(), "main");
  });
}

test("a concentration check outlines it as well, as every alert card does by its solid button, and one with none does not", async () => {
  const t = await turn();
  await t.show(createElement(ConcentrationCard, { key: "card", prompt: { logId: "1:0", about: { tokenId: "thorn" }, dc: 12 }, onResult() {} }));
  assert.equal(t.kind(), "act");
  const buttons = (...actions: string[]) => createElement(CardButtons, { key: "card", buttons: actions.map((action) => ({ action, text: action })), busy: null, rollBusy: false, blocked: null, onTap() {} });
  await t.show(buttons("ready", "dismiss"));
  assert.equal(t.kind(), "main");
  await t.show(buttons("roll", "dismiss"));
  assert.equal(t.kind(), "act");
  await t.show(null);
  assert.equal(t.kind(), "main");
});

test("a concentration save asks first too, over the strip's End turn and the tracker's, until it is answered and goes", async () => {
  const wren = token("thorn", { kind: "pc", name: "Thorn", ownerIds: [P1.memberId], actor: { inline: actor({ effects: [{ id: "c", key: "concentrating", spell: "Bless" }] as never }) } });
  const view = room({ tokens: { thorn: wren }, encounter: { id: "enc", rev: 0, round: 1, activeEntryId: "e1", started: true, entries: [entry("e1", { tokenId: "thorn", value: 9 })] } as never });
  const store = createStore(() => ({ view, roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false, panel: null } }));
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  const draw = async (asks: boolean) => {
    const card = asks ? createElement(ConcentrationCard, { key: "card", prompt: { logId: "7", about: { tokenId: "thorn", name: "Thorn" }, dc: 10 } as never, onResult() {} }) : null;
    const ends = [createElement(EndTurnPill, { key: "strip", waiting: false, onClick() {} }), createElement(EndTurnButton, { key: "tracker", waiting: false, onClick() {} })];
    root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1, newId: () => "x" } as never, ui: {} as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: [card, ...ends] }) }));
    await settled();
  };
  ends.push(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  const kinds = () => at.root.querySelectorAll('[data-rvtt-action="end-turn"]').map((b) => (b.querySelector("[data-pill]") ?? b).getAttribute("data-kind"));
  await draw(false);
  assert.deepEqual(kinds(), ["main", "main"]);
  await draw(true);
  assert.ok(at.root.querySelector('[data-alert="concentration"]'), "setup: no card");
  assert.deepEqual(kinds(), ["act", "act"]);
  await draw(false);
  assert.deepEqual(kinds(), ["main", "main"]);
});

test("a card the column hides behind a row or a sheet leaves End turn solid", async () => {
  const t = await turn();
  await t.draw({});
  const shows = async (on: boolean) => {
    t.buttons().getClientRects = () => (on ? [{}] : []) as never;
    // The observer also calls as it starts and at every change of size.
    for (const look of [...watched, ...watched]) look();
    await settled();
  };
  await shows(true);
  await shows(false);
  assert.equal(t.kind(), "main");
  await shows(true);
  assert.equal(t.kind(), "act");
});
