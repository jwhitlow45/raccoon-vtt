import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { DiceRoll, LogEntry } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { P1, character, room, token } from "#shared/testutil.ts";
import { optionSlot } from "./optionState.ts";
import { receiptsSlot } from "./useReceipt.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useRollOption } = await import("./useRollOption.ts");
const { useDicePanel } = await import("./useDicePanel.ts");
const { useRowCritical } = await import("./rowCritical.ts");

type Answer = (answer: "taken" | "refused") => void;

const THORN = { characterId: "thorn" } as const;
const NONE = { sources: [], extra: [], notes: [] };
const ROW = "c:thorn|longsword";

/**
 * Thorn's Longsword as the Dice panel and his turn card both draw it, on one
 * page. `crit` is read as a new draw of the row reads it, and each attack is
 * sent by the control named and answered when the test says.
 */
function table() {
  const log: LogEntry[] = [];
  const view = room({
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }), wren: character("wren", { name: "Wren", ownerIds: ["p1"] }) },
    tokens: { tt: token("tt", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }) },
  });
  const store = createStore(() => ({ view: { ...view, log }, roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  scope.get(receiptsSlot).env = { lookup: async () => ({ parts: [] }), log: () => log };
  const sent: { op: Extract<ClientOp, { t: "dice.roll" }>; answer: Answer }[] = [];
  const dispatch = (op: ClientOp, opts?: { onAnswer?: Answer }) => {
    assert.equal(op.t, "dice.roll");
    sent.push({ op: op as never, answer: (a) => opts?.onAnswer?.(a) });
    return sent.length;
  };
  function draw(row = { key: ROW, attack: `${ROW}|attack`, creature: "c:thorn", name: "Longsword" }) {
    // A server render reads a store's first state, so what it holds now is made its first.
    const options = scope.get(optionSlot);
    options.getInitialState = options.getState;
    let api: { option: ReturnType<typeof useRollOption>; panel: ReturnType<typeof useDicePanel>; crit: boolean; set(on: boolean): void } | null = null;
    function Probe() {
      const [crit, set] = useRowCritical(row);
      api = { option: useRollOption("dice"), panel: useDicePanel(), crit, set };
      return null;
    }
    renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch, newId: () => "x" } as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Probe) }) }));
    return api!;
  }
  /** The newest op's rolls land with these d20 faces, or it is refused. */
  const land = (faces: number[], at = sent.length - 1) => {
    const { op, answer } = sent[at]!;
    const rolls = op.rolls.map((r, i): DiceRoll => ({ formula: r.formula, faces: [faces[i]!], total: faces[i]! + 5, ...(r.label ? { label: r.label } : {}), ...(r.critOn ? { critOn: r.critOn } : {}), ...(r.creature as object) }));
    log.push({ id: `${log.length + 1}:0`, at: "2026-12-24T20:00:00.000Z", kind: "event", data: { type: "dice", tag: op.tag!, by: "p1", to: "all", rolls } });
    answer("taken");
  };
  const attack = (row = ROW, name = "Longsword", critOn?: 18 | 19) =>
    draw().option.d20({ creature: THORN, test: { kind: "attack" }, bonus: 5, preset: NONE, label: name, row: `${row}|attack`, played: false, ask: false, ...(critOn ? { critOn } : {}) });
  return {
    sent,
    draw,
    land,
    attack,
    refuse: () => sent.at(-1)!.answer("refused"),
    crit: () => draw().crit,
    /** A Damage tap, as the row makes it (RollOptions.tsx NamedRow). */
    damage: () => {
      const { crit, set } = draw();
      if (crit) set(false);
      return crit;
    },
    again: (label = "Longsword", creature: object = THORN) => draw().panel.again([{ formula: "1d20+5", label, creature: creature as never }], "all"),
  };
}

describe("the Critical a natural 20 presses belongs to that attack (docs/design/design-v1-roll-options.md 4.2)", () => {
  test("a 20 whose damage was never rolled is let go by the next attack, which hits with plain damage", () => {
    const t = table();
    t.attack();
    t.land([20]);
    assert.equal(t.crit(), true, "the 20 presses it");
    t.attack();
    t.land([8]);
    assert.equal(t.damage(), false, "the 8 rolls 1d8+3, not the 20's dice");
  });

  test("of two attacks before one damage roll the newest decides, and 20 after 20 is one Critical", () => {
    const t = table();
    for (const [faces, on] of [[[20, 17], false], [[17, 20], true], [[20, 20], true]] as const) {
      for (const face of faces) {
        t.attack();
        t.land([face]);
      }
      assert.equal(t.damage(), on, faces.join(" then "));
      assert.equal(t.crit(), false, "one damage roll takes it");
    }
  });

  test("a wider critical range presses it as a 20 does", () => {
    const t = table();
    t.attack(ROW, "Longsword", 19);
    t.land([19]);
    assert.equal(t.crit(), true);
  });

  test("while the next attack is out the 20 before it doubles nothing, and refused, that attack was never made", () => {
    const t = table();
    t.attack();
    t.land([20]);
    t.attack();
    assert.equal(t.crit(), false, "sent, not landed");
    t.refuse();
    assert.equal(t.crit(), true, "the 20's damage is still to roll");
    assert.equal(t.damage(), true);
    assert.equal(t.crit(), false);
  });

  test("a refusal that comes after a newer attack changes nothing", () => {
    const t = table();
    t.attack();
    t.land([8]);
    t.attack();
    const late = t.sent.at(-1)!;
    t.attack();
    t.land([20]);
    late.answer("refused");
    assert.equal(t.crit(), true);
  });

  test("one pressed by hand stays through attacks until a Damage or a tap, and pressed again after a 20's damage it counts again", () => {
    const t = table();
    t.draw().set(true);
    for (const face of [8, 17]) {
      t.attack();
      t.land([face]);
      assert.equal(t.crit(), true, `kept through ${face}`);
    }
    assert.equal(t.damage(), true);
    assert.equal(t.crit(), false);
    t.attack();
    t.land([20]);
    t.draw().set(false);
    assert.equal(t.crit(), false, "a tap lets a 20's go");
    t.draw().set(true);
    assert.equal(t.damage(), true);
    assert.equal(t.crit(), false, "and that 20 presses it no second time");
  });

  test("another weapon's attack takes nothing, even one of the same name, and neither does another creature's", () => {
    const t = table();
    t.attack();
    t.land([20]);
    t.attack("c:thorn|longsword-2");
    t.land([4]);
    t.attack("c:thorn|dagger", "Dagger");
    t.land([4]);
    t.again("Longsword", { characterId: "wren" });
    t.land([4]);
    assert.equal(t.crit(), true, "the Longsword's own newest attack is still its 20");
  });

  test("Again and Recent rolls attack as the row does: an 8 takes the 20's Critical back, and a 20 presses it", () => {
    const t = table();
    t.attack();
    t.land([20]);
    t.again();
    t.land([8]);
    assert.equal(t.crit(), false);
    t.again("Longsword", { tokenId: "tt" });
    t.land([20]);
    assert.equal(t.crit(), true, "rolled for his token, which is the same creature");
    t.attack();
    t.land([3]);
    assert.equal(t.crit(), false, "the row's own newer attack");
    t.again();
    t.land([20]);
    t.again();
    t.refuse();
    assert.equal(t.damage(), true, "a refused one gives the 20 back");
  });

  test("a damage roll sent again under the weapon's name is no attack", () => {
    const t = table();
    t.attack();
    t.land([20]);
    t.draw().panel.again([{ formula: "1d8+3", label: "Longsword", creature: THORN }], "all");
    assert.equal(t.crit(), true);
  });

  test("an attack of several creatures takes it back and presses none, since that attack rolls its own critical damage", () => {
    const t = table();
    t.attack();
    t.land([20]);
    const roll = (creature: object) => ({ formula: "1d20+5", label: "Longsword", creature: creature as never });
    t.draw().panel.roll([roll(THORN), roll({ characterId: "wren" })]);
    t.land([20, 20]);
    assert.equal(t.crit(), false);
  });
});
