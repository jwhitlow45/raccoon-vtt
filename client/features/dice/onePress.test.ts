import { page, place, pointer, press, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, P1, room, token } from "#shared/testutil.ts";
import type { OnAnswer } from "../../state/types.ts";
import type { RollSender } from "./send.ts";

/*
 * The second half of a double tap lands 170 to 280 ms after the first. By
 * then a quick server has answered and the button is there to press again,
 * so nothing but the time between the two says that they are one press. A
 * Death Save rolled twice is two on the creature's count.
 *
 * What changes a creature also waits for its answer, however long that
 * takes and whichever button is pressed.
 */

Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} disconnect() {} }, configurable: true });

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useRollModeMenu } = await import("./useRollModeMenu.tsx");
const { useRollOption } = await import("./useRollOption.ts");
const { receiptsSlot, ReceiptTracker } = await import("./useReceipt.ts");
const { sendRoll, underWay } = await import("./send.ts");
const { LastResult } = await import("./Roller.tsx");

const NONE = { sources: [], extra: [], notes: [] };
const BREE = { characterId: "bree" };
const BREES_TOKEN = { tokenId: "bt" };
type Option = ReturnType<typeof useRollOption>;

/** The rolls of the page, each by its button's name, sent as the surfaces that show them send them. */
const ROLLS: Record<string, (option: Option) => unknown> = {
  Attack: (option) => option.d20({ creature: BREE, test: { kind: "attack", key: "scimitar" } as never, bonus: 5, preset: NONE, label: "Scimitar", row: "attack", played: true, ask: false }),
  Damage: (option) => option.rolls([{ formula: "1d6+3", type: "slashing" }], "damage"),
  "Death Save": (option) => option.deathSave(BREE, NONE, "deathSave:bree"),
  "Death Save on the card": (option) => option.deathSave(BREES_TOKEN, NONE, "card"),
  "DEX save": (option) => option.d20({ creature: BREE, test: { kind: "save", ability: "dex" }, bonus: 2, preset: NONE, label: "DEX save", row: "save", played: true, ask: false }),
  Recharge: (option) => option.recharge(BREES_TOKEN, { key: "breath", name: "Breath", min: 5 }, "recharge"),
  "Recharge of another": (option) => option.recharge(BREES_TOKEN, { key: "gaze", name: "Gaze", min: 5 }, "other"),
};

function RollButton(props: { name: string }) {
  const option = useRollOption();
  const menu = useRollModeMenu({ source: props.name, name: props.name, capability: { d20: true, visibility: "creature" }, disabled: false, dm: false, onTap: () => void ROLLS[props.name]!(option), onRoll: () => undefined });
  const { tooltipHold: _hold, ...own } = menu.buttonProps;
  return h("button", { ...own, "data-name": props.name }, props.name, menu.menu);
}

type Table = {
  /** The rolls that went to the server. */
  sent: ClientOp[];
  /** The server answers what it holds back. */
  answer(): Promise<void>;
  /** Time goes by. */
  later(ms: number): void;
  tap(name: string): Promise<void>;
  button(name: string): PageElement;
};

async function table(run: (at: Table) => Promise<void>, answers: "at once" | "when told" = "at once"): Promise<void> {
  // Stands still but for `later`, so a busy machine adds nothing between two presses.
  let now = performance.now() + 10_000;
  const clock = mock.method(performance, "now", () => now);
  const base = room({
    characters: { bree: character("bree", { name: "Bree", ownerIds: [P1.memberId] }) },
    tokens: { bt: token("bt", { kind: "pc", name: "Bree", ownerIds: [P1.memberId], actor: { ref: "bree" } }) },
    rolls: { ask: { id: "ask", rev: 0, at: "2026-01-01T00:00:00.000Z", dcShown: false, resultShown: false, test: { kind: "save", choices: [{ ability: "dex" }] }, targets: [BREE] } },
  });
  const log: LogEntry[] = [];
  const store = createStore<Record<string, unknown>>(() => ({ view: base, confirmed: base, pending: [], roomId: "r1", connection: "open", you: P1, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  const sent: ClientOp[] = [];
  const held: (() => void)[] = [];
  const dispatch = (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => {
    sent.push(op);
    held.push(() => {
      const tag = (op as { tag: string }).tag;
      log.push({ id: `${sent.length}:0`, at: "now", kind: "event", data: { type: "dice", tag, by: P1.memberId, to: "all", rolls: [{ formula: "1d20", faces: [12], total: 12 }] } } as LogEntry);
      store.setState({ view: { ...base, log: [...log] } satisfies RoomState });
      opts?.onAnswer?.("taken");
    });
    return sent.length;
  };
  const scope = new RoomScope();
  scope.get(receiptsSlot).env = { lookup: async () => ({ parts: [] }), log: () => log };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(h(RoomProvider, {
    store: store as never, actions: { dispatch, newId: () => `t${sent.length}` } as never, ui: {} as never, assets: { url: () => "" } as never,
    children: h(RoomScopeProvider, { scope, children: [...Object.keys(ROLLS).map((name) => h(RollButton, { key: name, name })), h(LastResult, { key: "last", onOpen() {} })] }),
  }));
  await settled();
  const answer = async () => {
    for (const one of held.splice(0)) one();
    await settled();
  };
  const button = (name: string) => {
    const found = page.body.querySelectorAll("button").find((b) => b.getAttribute("data-name") === name || (b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
    assert.ok(found, `no button ${name}`);
    return found;
  };
  try {
    await run({
      sent,
      answer,
      button,
      later: (ms) => void (now += ms),
      tap: async (name) => {
        await pointer(button(name), { at: performance.now() });
        if (answers === "at once") await answer();
      },
    });
  } finally {
    root.unmount();
    await settled();
    at.remove();
    clock.mock.restore();
  }
}

for (const name of Object.keys(ROLLS).filter((one) => !one.includes(" on ") && !one.includes(" of "))) {
  for (const gap of [170, 250, 280]) {
    test(`${name}: a second press ${gap} ms after the first is the same press`, () =>
      table(async ({ sent, tap, later }) => {
        await tap(name);
        assert.equal(sent.length, 1, "the first press rolls");
        later(gap);
        await tap(name);
        assert.equal(sent.length, 1);
      }));
  }
}

for (const gap of [170, 250, 280]) {
  test(`Again: a second press ${gap} ms after the first is the same press`, () =>
    table(async ({ sent, tap, later }) => {
      await tap("Attack");
      later(5_000);
      await tap("Again");
      assert.equal(sent.length, 2, "Again rolls");
      later(gap);
      await tap("Again");
      assert.equal(sent.length, 2);
    }));
}

test("a deliberate second attack rolls, on the same button or on another right away", () =>
  table(async ({ sent, tap, later }) => {
    await tap("Attack");
    later(450);
    await tap("Attack");
    assert.equal(sent.length, 2);
    later(150);
    await tap("Damage");
    assert.equal(sent.length, 3);
    later(450);
    await tap("Again");
    assert.equal(sent.length, 4);
  }));

test("of three quick presses the third is measured from the first, so it rolls once that is long enough ago", () =>
  table(async ({ sent, tap, later }) => {
    await tap("Attack");
    for (const step of [220, 220]) {
      later(step);
      await tap("Attack");
    }
    assert.equal(sent.length, 2);
  }));

test("Enter twice on a roll's button is one press too, and once more later is another", () =>
  table(async ({ sent, answer, button, later }) => {
    button("Attack").focus();
    const enter = async () => {
      await pointer(button("Attack"), { detail: 0, at: performance.now() });
      await answer();
    };
    await enter();
    later(200);
    await enter();
    assert.equal(sent.length, 1);
    later(300);
    await enter();
    assert.equal(sent.length, 2);
    await press("Tab");
  }));

for (const [first, second] of [["Death Save", "Death Save"], ["Death Save", "Death Save on the card"], ["DEX save", "DEX save"], ["Recharge", "Recharge"]] as const) {
  test(`${second} waits for the answer to ${first}, however long it takes, and rolls again after it`, () =>
    table(async ({ sent, tap, later, answer }) => {
      await tap(first);
      later(3_000);
      await tap(second);
      assert.equal(sent.length, 1, "it waits");
      await answer();
      later(450);
      await tap(second);
      assert.equal(sent.length, 2);
    }, "when told"));
}

test("a roll that waits holds back no other: an attack, the save, or another ability's recharge", () =>
  table(async ({ sent, tap }) => {
    for (const name of ["Recharge", "Death Save", "Attack", "DEX save", "Recharge of another"]) await tap(name);
    assert.deepEqual(sent.map((op) => op.t), ["actor.rechargeRoll", "actor.deathRoll", "dice.roll", "roll.dice", "actor.rechargeRoll"]);
  }, "when told"));

/** A sender of its own, whose rolls the test answers, with two tokens of one NPC on the table. */
function sender() {
  const receipts = new ReceiptTracker();
  receipts.env = { lookup: async () => ({ parts: [] }), log: () => [] };
  const answers: (() => void)[] = [];
  const own: RollSender = {
    receipts,
    connected: () => true,
    creature: (target) => ("tokenId" in target && target.tokenId?.startsWith("guard") ? "c:guard" : JSON.stringify(target)),
    dispatch: (_op, opts) => answers.push(() => opts?.onAnswer?.("refused")),
  };
  return { own, answer: () => answers.splice(0).forEach((one) => one()) };
}

test("one request's answers for two tokens of the same NPC wait each for itself, and their Death Saves for one another", (t) => {
  t.mock.method(performance, "now", () => 10_000);
  const { own } = sender();
  const answerOf = (tokenId: string) => ({ t: "roll.dice", tag: tokenId, rollId: "ask", target: { tokenId } }) as const;
  sendRoll(own, answerOf("guard1"));
  assert.equal(underWay(own, answerOf("guard1")), true);
  assert.equal(underWay(own, answerOf("guard2")), false);
  sendRoll(own, { t: "actor.deathRoll", tag: "death", target: { tokenId: "guard1" } });
  assert.equal(underWay(own, { t: "actor.deathRoll", target: { tokenId: "guard2" } }), true);
});

test("a character's hit dice wait for the one under way, and right after it only the same die does", (t) => {
  let now = 10_000;
  t.mock.method(performance, "now", () => now);
  const { own, answer } = sender();
  const die = (size: 6 | 10) => ({ t: "actor.hitDieRoll", tag: `d${size}`, target: { characterId: "bree" }, die: size }) as const;
  sendRoll(own, die(6));
  now += 200;
  assert.deepEqual([underWay(own, die(6)), underWay(own, die(10))], [true, true], "no answer yet");
  answer();
  assert.deepEqual([underWay(own, die(6)), underWay(own, die(10))], [true, false], "answered");
  now += 200;
  assert.equal(underWay(own, die(6)), false);
});
