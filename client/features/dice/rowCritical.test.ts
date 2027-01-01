import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { DiceRoll, LogEntry } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { P1, character, entry, room, token } from "#shared/testutil.ts";
import { optionSlot } from "./optionState.ts";
import { receiptsSlot } from "./useReceipt.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useRollOption } = await import("./useRollOption.ts");
const { useDicePanel } = await import("./useDicePanel.ts");
const { criticalsWaiting, namedAttackKey, noteAttack, useRowCritical } = await import("./rowCritical.ts");

type Answer = (answer: "taken" | "refused") => void;

const THORN = { characterId: "thorn" } as const;
const NONE = { sources: [], extra: [], notes: [] };
const ROW = "c:thorn|longsword";

/**
 * Thorn's Longsword as the Dice panel and his turn card both draw it, on one
 * page. `crit` is read as a new draw of the row reads it, and each attack is
 * sent by the control named and answered when the test says. The fight
 * starts on Thorn's turn in round 1, with a goblin's after it.
 */
function table() {
  const log: LogEntry[] = [];
  const view = room({
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }), wren: character("wren", { name: "Wren", ownerIds: ["p1"] }) },
    tokens: { tt: token("tt", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }) },
    encounter: { rev: 0, round: 1, activeEntryId: "e-thorn", entries: [entry("e-thorn", { tokenId: "tt", value: 15 }), entry("e-goblin", { value: 12 })] },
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
  function draw(key = ROW, named: string | null = namedAttackKey("c:thorn", "Longsword")) {
    // A server render reads a store's first state, so what it holds now is made its first.
    const options = scope.get(optionSlot);
    options.getInitialState = options.getState;
    let api: { option: ReturnType<typeof useRollOption>; panel: ReturnType<typeof useDicePanel>; crit: boolean; press(on: boolean): void; take(): void } | null = null;
    function Probe() {
      const { on, press, take } = useRowCritical({ key, attack: `${key}|attack`, named });
      api = { option: useRollOption("dice"), panel: useDicePanel(), crit: on, press, take };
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
  /** The room's fight as this page sees it now, or none. */
  const fight = (now: { round: number; activeEntryId: string | null; started?: boolean } | null) =>
    store.setState((s) => ({ view: { ...s.view, encounter: now && { rev: 0, entries: view.encounter!.entries, ...now } } }));
  return {
    sent,
    draw,
    fight,
    turn: (activeEntryId: "e-thorn" | "e-goblin", round = 1) => fight({ round, activeEntryId }),
    land,
    attack,
    refuse: () => sent.at(-1)!.answer("refused"),
    crit: () => draw().crit,
    /** A Damage tap, as the row makes it (RollOptions.tsx NamedRow): whether its dice were doubled. */
    damage: () => {
      const { crit, take } = draw();
      if (crit) take();
      return crit;
    },
    /** A tap on the Critical chip. */
    tap: () => {
      const { crit, press } = draw();
      press(!crit);
    },
    /** Again or Recent rolls, for the roll of tag `from`, or for one this page knows only by its name. */
    again: (label = "Longsword", creature: object = THORN, from?: string) => draw().panel.again([{ formula: "1d20+5", label, creature: creature as never }], "all", undefined, true, from),
    newest: () => sent.at(-1)!.op.tag!,
  };
}

type Table = ReturnType<typeof table>;

/** Every way a page attacks again with the weapon, each of one creature unless it says so. */
const LATER = {
  "its Attack": (t: Table) => t.attack(),
  "Again or Recent rolls": (t: Table) => t.again("Longsword", THORN, t.newest()),
  "the same known by its name alone": (t: Table) => t.again(),
  "the same for his token": (t: Table) => t.again("Longsword", { tokenId: "tt" }),
  "a shared attack": (t: Table) => {
    const roll = (creature: object) => ({ formula: "1d20+5", label: "Longsword", creature: creature as never });
    return t.draw().panel.roll([roll(THORN), roll({ characterId: "wren" })], { rows: [`${ROW}|attack`, "c:wren|longsword|attack"] });
  },
};

describe("the Critical a natural 20 presses waits for the next damage with that weapon (docs/design/design-v1-roll-options.md 4.2)", () => {
  beforeEach(() => mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T20:00:00Z") }));
  afterEach(() => mock.timers.reset());

  /** A new fight on Thorn's turn whose first attack was a 20. */
  function twenty(): Table {
    const t = table();
    t.attack();
    t.land([20]);
    assert.equal(t.crit(), true, "the 20 presses it");
    return t;
  }

  for (const [how, again] of Object.entries(LATER)) {
    test(`in the 20's own turn, ${how} leaves it: 20, 17, damage, damage is one critical and one plain`, () => {
      for (const face of [17, 8]) {
        const t = twenty();
        again(t);
        assert.equal(t.crit(), true, "while the next attack is out");
        t.land([face, face]);
        assert.equal(t.crit(), true, `after the ${face}`);
        assert.equal(t.damage(), true, "the 20's damage");
        assert.equal(t.damage(), false, `the ${face}'s`);
      }
    });

    test(`${how} a round later takes it back as it is sent, and the damage is plain`, () => {
      const t = twenty();
      t.turn("e-goblin");
      assert.equal(t.crit(), true, "the turn moving on takes nothing");
      t.turn("e-thorn", 2);
      assert.equal(t.crit(), true, "nor does his own next one");
      again(t);
      assert.equal(t.crit(), false, "sent, not landed");
      t.land([8, 8]);
      assert.equal(t.damage(), false);
    });
  }

  test("more attacks of the turn leave it too, however many landed", () => {
    const t = twenty();
    for (const face of [17, 8, 3]) {
      t.attack();
      t.land([face]);
    }
    assert.deepEqual([t.damage(), t.damage()], [true, false]);
  });

  test("Next pressed before the damage was rolled loses nothing", () => {
    const t = twenty();
    t.turn("e-goblin");
    assert.equal(t.damage(), true);
    assert.equal(t.damage(), false);
  });

  test("an attack in another creature's turn takes it back too, and one after Previous put the turn back does not", () => {
    const reaction = twenty();
    reaction.turn("e-goblin");
    reaction.attack();
    reaction.land([8]);
    assert.equal(reaction.damage(), false);
    const back = twenty();
    back.turn("e-goblin");
    back.turn("e-thorn");
    back.attack();
    back.land([8]);
    assert.equal(back.damage(), true, "still the 20's turn");
  });

  test("taken back, it stays so when Previous puts the 20's turn back", () => {
    const t = twenty();
    t.turn("e-goblin");
    t.attack();
    t.land([8]);
    t.turn("e-thorn");
    assert.equal(t.crit(), false);
    t.attack();
    t.land([17]);
    assert.equal(t.crit(), false);
  });

  test("an attack taken back for good is asked about no more, however long the fight", () => {
    const store = createStore(() => ({ attacks: [] as never[], critical: {} }));
    let asked = 0;
    const answer = () => {
      asked++;
      return { state: "committed", lines: [] } as never;
    };
    for (let round = 1; round <= 50; round++) noteAttack(store as never, { tokens: {}, encounter: { rev: 0, round, activeEntryId: "e", entries: [] } }, { tag: `t${round}`, rolls: [{ formula: "1d20+5" }], rows: ["r"] }, answer);
    asked = 0;
    criticalsWaiting(store.getState().attacks, "r", null, answer);
    assert.ok(asked <= 4, `${asked} answers read for 50 attacks`);
  });

  test("a player who cannot see whose turn it is still sees the turn move on", () => {
    const t = twenty();
    t.fight({ round: 1, activeEntryId: null, started: true });
    t.attack();
    t.land([8]);
    assert.equal(t.crit(), false);
  });

  test("out of a fight an attack takes it back once more than a minute has passed", () => {
    for (const none of [null, { round: 1, activeEntryId: null }]) {
      for (const [wait, on] of [[60_000, true], [60_001, false]] as const) {
        const t = table();
        t.fight(none);
        t.attack();
        t.land([20]);
        mock.timers.tick(wait);
        assert.equal(t.crit(), true, "the time alone takes nothing");
        t.attack();
        t.land([8]);
        assert.equal(t.damage(), on, `${wait} ms later`);
      }
    }
  });

  test("the minute decides too when a fight began or ended between the two, and never within one turn", () => {
    for (const [wait, on] of [[30_000, true], [90_000, false]] as const) {
      const began = table();
      began.fight(null);
      began.attack();
      began.land([20]);
      began.turn("e-thorn");
      mock.timers.tick(wait);
      began.attack();
      began.land([8]);
      assert.equal(began.damage(), on, `a fight began, ${wait} ms later`);
      const ended = twenty();
      ended.fight(null);
      mock.timers.tick(wait);
      ended.attack();
      ended.land([8]);
      assert.equal(ended.damage(), on, `the fight ended, ${wait} ms later`);
    }
    const long = twenty();
    mock.timers.tick(600_000);
    long.attack();
    long.land([8]);
    assert.equal(long.damage(), true, "ten minutes in one turn");
  });

  test("a newer 20 presses it anew, and two 20s of one turn wait for a damage each", () => {
    const later = twenty();
    later.turn("e-thorn", 2);
    later.attack();
    later.land([20]);
    assert.equal(later.damage(), true, "the newer 20's");
    assert.equal(later.damage(), false, "the old one was taken back");
    const spent = twenty();
    assert.equal(spent.damage(), true);
    spent.attack();
    spent.land([20]);
    assert.equal(spent.damage(), true, "after the first one's damage");
    assert.equal(spent.damage(), false);
    const both = twenty();
    both.attack();
    both.land([20]);
    assert.deepEqual([both.damage(), both.damage(), both.damage()], [true, true, false]);
  });

  test("a wider critical range presses it as a 20 does", () => {
    const t = table();
    t.attack(ROW, "Longsword", 19);
    t.land([19]);
    assert.equal(t.crit(), true);
  });

  test("a refused attack gives it back only if it took it", () => {
    const t = twenty();
    t.turn("e-thorn", 2);
    t.attack();
    assert.equal(t.crit(), false);
    t.refuse();
    assert.equal(t.crit(), true, "that attack was never made");
    t.attack();
    const late = t.sent.at(-1)!;
    t.attack();
    t.land([8]);
    late.answer("refused");
    assert.equal(t.crit(), false, "the attack after it took it as well");
    const twice = twenty();
    twice.turn("e-thorn", 2);
    for (const _ of [1, 2, 3]) {
      twice.attack();
      assert.equal(twice.crit(), false);
      twice.refuse();
      assert.equal(twice.crit(), true, "none of the refused attacks was made");
    }
    const same = twenty();
    assert.equal(same.damage(), true);
    same.attack();
    same.refuse();
    assert.equal(same.crit(), false, "its damage was rolled, so there is nothing to give back");
  });

  test("a damage rolled while the next attack is out takes the first 20's, and that attack's own 20 presses it again", () => {
    const t = twenty();
    t.attack();
    assert.equal(t.damage(), true);
    assert.equal(t.crit(), false);
    t.land([20]);
    assert.equal(t.damage(), true);
  });

  test("one pressed by hand stays through attacks and turns until a Damage or a tap", () => {
    const t = table();
    t.tap();
    for (const [i, face] of [8, 17].entries()) {
      t.turn("e-thorn", i + 1);
      t.attack();
      t.land([face]);
      assert.equal(t.crit(), true, `kept through ${face}`);
    }
    assert.equal(t.damage(), true);
    assert.equal(t.crit(), false);
    t.tap();
    t.tap();
    assert.equal(t.crit(), false);
  });

  test("a tap lets every 20's go, and pressed by hand under a 20 one damage takes both", () => {
    const t = twenty();
    t.attack();
    t.land([20]);
    t.tap();
    assert.equal(t.crit(), false);
    t.tap();
    assert.equal(t.damage(), true);
    assert.equal(t.crit(), false, "those 20s press it no second time");
    const hand = table();
    hand.tap();
    hand.attack();
    hand.land([20]);
    assert.equal(hand.damage(), true);
    assert.equal(hand.crit(), false);
  });

  test("of two weapons with one name, an attack repeated is of the one it was rolled for, and one known by the name alone is of neither", () => {
    const t = table();
    const [first, second] = [ROW, "c:thorn|longsword-2"].map((row) => () => t.draw(row, null).crit) as [() => boolean, () => boolean];
    t.attack("c:thorn|longsword-2");
    t.land([8]);
    for (const what of ["Again", "Again after that"]) {
      t.again("Longsword", THORN, t.newest());
      t.land([20]);
      assert.deepEqual([first(), second()], [false, true], what);
    }
    t.turn("e-thorn", 2);
    t.again();
    t.land([8]);
    assert.deepEqual([first(), second()], [false, true], "by its name, it takes nothing");
    t.again();
    t.land([20]);
    assert.equal(first(), false, "nor presses any");
    t.again("Longsword", THORN, t.sent[0]!.op.tag!);
    t.land([8]);
    assert.deepEqual([first(), second()], [false, false], "the second one's own takes it back");
  });

  test("another weapon's attack takes nothing, even one of the same name, and neither does another creature's", () => {
    const t = twenty();
    t.turn("e-thorn", 2);
    t.attack("c:thorn|longsword-2");
    t.land([4]);
    t.attack("c:thorn|dagger", "Dagger");
    t.land([4]);
    t.again("Longsword", { characterId: "wren" });
    t.land([4]);
    assert.equal(t.crit(), true);
  });

  test("a 20 of Again or Recent rolls presses it, a damage sent again is no attack, and a shared attack's 20 presses none, since it rolls its own critical damage", () => {
    const t = table();
    t.again();
    t.land([20]);
    t.turn("e-thorn", 2);
    t.draw().panel.again([{ formula: "1d8+3", label: "Longsword", creature: THORN }], "all", undefined, undefined, undefined);
    assert.equal(t.damage(), true);
    LATER["a shared attack"](t);
    t.land([20, 20]);
    assert.equal(t.crit(), false);
  });
});
