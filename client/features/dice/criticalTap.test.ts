import { page, type PageElement, PageEvent, PageInput, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, PcStats, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, P1, room, token } from "#shared/testutil.ts";
import { creatureRolls, type DiceView } from "./creature.ts";
import { DICE_FOLD_KEYS, diceFoldsSlot } from "./diceFolds.ts";
import { receiptsSlot } from "./useReceipt.ts";

/*
 * A weapon's Damage button on a page that opened after the natural 20 was
 * rolled, which knows the 20 and its damage from the log alone
 * (rowCritical.ts, docs/design/design-v1-one-roll-once.md 14).
 */

const { createElement, useSyncExternalStore } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { OptionsList } = await import("./RollOptions.tsx");

Object.assign(globalThis, { HTMLInputElement: PageInput, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, CustomEvent: PageEvent });

const longsword = (id: string): PcStats["rolls"][number] => ({ id, name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", mod: true, type: "slashing" }] });
const save: PcStats["rolls"][number] = { id: "s", name: "Longsword", kind: "weapon", ability: "str", save: { ability: "dex", onPass: "half" }, dice: [{ formula: "2d6", type: "fire" }] };
const line = (id: string, data: object): LogEntry => ({ id, at: new Date().toISOString(), kind: "event", data: { type: "dice", tag: `t${id}`, batch: `b${id}`, by: "p1", to: "all", ...data } as never });
const TWENTY = line("1:0", { rolls: [{ formula: "1d20+6", faces: [20], total: 26, label: "Longsword", characterId: "thorn" }] });

/** Thorn's options with these rolls, over a log that holds the 20 with his Longsword. */
async function mount(t: TestContext, ...rolls: PcStats["rolls"]) {
  const stats: PcStats = { abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls };
  const state = room({ characters: { thorn: { ...character("thorn", { name: "Thorn", ownerIds: ["p1"], level: 5 }), stats } }, tokens: { tt: token("tt", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }) } });
  let log: LogEntry[] = [TWENTY];
  const at = () => ({ view: { ...state, log }, roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } });
  const store = createStore<Record<string, unknown>>(at);
  const scope = new RoomScope();
  scope.get(receiptsSlot).env = { lookup: async () => ({ parts: [] }), log: () => log };
  for (const key of DICE_FOLD_KEYS) scope.get(diceFoldsSlot).tap(key, true, false);
  const creature = { characterId: "thorn" } as const;
  const sent: Extract<ClientOp, { t: "dice.roll" }>[] = [];
  let answer: (answer: "taken") => void = () => {};
  const dispatch = (op: never, opts: { onAnswer: typeof answer }) => {
    answer = opts.onAnswer;
    return sent.push(op);
  };
  function Panel() {
    const view = useSyncExternalStore(store.subscribe, () => store.getState().view as RoomState);
    const dice: DiceView = { you: P1, view, sceneId: "s1", srd: { monsters: null, rolls: null } };
    return createElement(OptionsList, { dice, rolls: creatureRolls(dice, creature)!, creature, tokenId: "tt", name: "Thorn" });
  }
  const box = place();
  const root = createRoot(box.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch, newId: () => "n" } as never, ui: { notify() {}, holdReload: () => () => {} } as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Panel) }) }));
  await settled();
  let open = true;
  const close = async () => {
    if (!open) return;
    open = false;
    root.unmount();
    await settled();
    box.remove();
  };
  t.after(close);
  const named = (starts: string): PageElement[] => page.body.querySelectorAll("button").filter((b) => (b.getAttribute("aria-label") ?? "").startsWith(starts));
  return {
    sent,
    close,
    lit: () => named("Critical Hit for Longsword").map((b) => b.getAttribute("aria-pressed")),
    async press(button: "Attack" | "Damage", row = 0) {
      named(`${button}, Longsword`)[row]!.dispatchEvent(new PageEvent("click", { cancelable: true, detail: 0 }));
      await settled();
      return sent.at(-1)!;
    },
    async taken() {
      answer("taken");
      await settled();
    },
    /** The log as the page holds it from now on. */
    async hears(...lines: LogEntry[]) {
      log = lines;
      store.setState(at());
      await settled();
    },
  };
}

test("its Critical is lit, Damage names the 20's line, and the next Damage is plain", async (t) => {
  const row = await mount(t, longsword("a"));
  assert.deepEqual(row.lit(), ["true"]);
  const first = await row.press("Damage");
  assert.deepEqual([first.spends, first.rolls[0]!.critical], ["1:0", true]);
  assert.deepEqual(row.lit(), ["false"], "on its way");
  await row.taken();
  const second = await row.press("Damage");
  assert.deepEqual(["spends" in second, second.rolls[0]!.critical], [false, undefined]);
  assert.equal(row.sent.length, 2);
});

test("the damage of another page puts it out, and one that names no attack does not", async (t) => {
  const row = await mount(t, longsword("a"));
  const damage = { rolls: [{ formula: "1d8+3", faces: [4, 4], total: 11, label: "Longsword critical damage, Slashing", type: "slashing", crit: "rollTwice", characterId: "thorn" }] };
  await row.hears(TWENTY, line("2:0", damage));
  assert.deepEqual(row.lit(), ["true"]);
  await row.hears(TWENTY, line("2:0", damage), line("3:0", { ...damage, spent: "b1:0" }));
  assert.deepEqual(row.lit(), ["false"]);
});

test("the page that rolled a 20 keeps that another page's damage spent it, once the log has dropped both lines", async (t) => {
  for (const spent of [0, 1, 2]) {
    const row = await mount(t, longsword("a"));
    await row.hears();
    const held: LogEntry[] = [];
    for (const id of ["5:0", "6:0"]) {
      const { tag } = await row.press("Attack");
      held.push(line(id, { tag, rolls: [{ formula: "1d20+6", faces: [20], total: 26, label: "Longsword", characterId: "thorn" }] }));
      await row.hears(...held);
      await row.taken();
    }
    assert.deepEqual(row.lit(), ["true"]);
    for (const attack of ["b5:0", "b6:0"].slice(0, spent)) held.push(line(`${held.length + 5}:0`, { spent: attack, rolls: [{ formula: "1d8+3", faces: [4], total: 7, type: "slashing", characterId: "thorn" }] }));
    await row.hears(...held);
    await row.hears();
    assert.deepEqual(row.lit(), [String(spent < 2)], `${spent} of two 20s spent`);
    await row.close();
  }
});

test("of two weapons with one name neither shows it", async (t) => {
  const row = await mount(t, longsword("a"), longsword("b"));
  assert.deepEqual(row.lit(), ["false", "false"]);
});

test("the damage of a save with the attack's name is never critical and spends nothing", async (t) => {
  const row = await mount(t, longsword("a"), save);
  const damage = await row.press("Damage", 1);
  assert.equal(damage.rolls[0]!.formula, "2d6");
  assert.deepEqual(["spends" in damage, damage.rolls[0]!.critical, row.lit()], [false, undefined, ["true"]]);
});
