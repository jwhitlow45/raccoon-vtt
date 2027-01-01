import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { ATTACK_TOO_OLD, CRITICAL_SPENT, criticalAttack, criticalSpent } from "#shared/criticals.ts";
import type { DiceRoll, LogEntry, LogEvent } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { P1, character, entry, room, token } from "#shared/testutil.ts";
import { optionSlot, type SentAttack } from "./optionState.ts";
import { receiptsSlot } from "./useReceipt.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useRollOption } = await import("./useRollOption.ts");
const { useDicePanel } = await import("./useDicePanel.ts");
const { cutLabel } = await import("./options.ts");
const { criticalsWaiting, noteAttack, rowAttacks, useRowCritical } = await import("./rowCritical.ts");

type Answer = (answer: "taken" | "refused" | "unknown", refusal?: { code: string; message: string; text: string }) => void;
type Roll = Extract<ClientOp, { t: "dice.roll" }>;

const THORN = { characterId: "thorn" } as const;
const NONE = { sources: [], extra: [], notes: [] };
const ROW = "c:thorn|longsword";

const LONGSWORD = { creature: "c:thorn", name: "Longsword" };

/**
 * Thorn's Longsword as the Dice panel and his turn card both draw it, on
 * Pat's pages. `crit` is read as a new draw of the row reads it, and each
 * attack is sent by the control named and answered when the test says. The
 * room takes a damage as it does in permissions.ts spendsOnce. The fight
 * starts on Thorn's turn in round 1, with a goblin's after it.
 */
function table() {
  const log: LogEntry[] = [];
  const view = room({
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }), wren: character("wren", { name: "Wren", ownerIds: ["p1"] }) },
    tokens: { tt: token("tt", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }) },
    encounter: { rev: 0, round: 1, activeEntryId: "e-thorn", entries: [entry("e-thorn", { tokenId: "tt", value: 15 }), entry("e-goblin", { value: 12 })] },
  });
  // The view's own log is empty, so a page that read it in place of the confirmed one would know no 20.
  const store = createStore(() => ({ view, confirmed: { ...view, log: log as readonly LogEntry[] }, roomId: "r1", connection: "open", you: P1, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  /** A page of Pat's: how many lines it has heard of, null for all. */
  const open = () => {
    const page = { scope: new RoomScope(), heard: null as number | null, log: () => (page.heard === null ? [...log] : log.slice(0, page.heard)) };
    page.scope.get(receiptsSlot).env = { lookup: async () => ({ parts: [] }), log: page.log };
    return page;
  };
  const pages = [open()];
  // The page that taps, until `on` says another.
  let page = pages[0]!;
  let written = 0;
  /** One more line of the log, under a batch of its own. */
  const write = (data: object, at = Date.now()): LogEntry => {
    const id = `${++written}:0`;
    const line: LogEntry = { id, at: new Date(at).toISOString(), kind: "event", data: { ...((data as LogEvent).type === "dice" ? { batch: id } : {}), ...data } as never };
    log.push(line);
    return line;
  };
  const sent: { op: Roll; answer: Answer }[] = [];
  const dispatch = (op: ClientOp, opts?: { onAnswer?: Answer }) => {
    assert.equal(op.t, "dice.roll");
    sent.push({ op: op as never, answer: (...a) => opts?.onAnswer?.(...a) });
    return sent.length;
  };
  function draw(key = ROW, weapon: typeof LONGSWORD | null = LONGSWORD) {
    // A server render reads a store's first state, so what it holds now is made its first.
    const options = page.scope.get(optionSlot);
    options.getInitialState = options.getState;
    store.setState((s) => ({ confirmed: { ...s.confirmed, log: page.log() } }));
    store.getInitialState = store.getState;
    let api: ({ option: ReturnType<typeof useRollOption>; panel: ReturnType<typeof useDicePanel>; crit: boolean } & Omit<ReturnType<typeof useRowCritical>, "on">) | null = null;
    function Probe() {
      const { on, ...chip } = useRowCritical({ key, attack: `${key}|attack`, weapon });
      api = { option: useRollOption("dice"), panel: useDicePanel(), crit: on, ...chip };
      return null;
    }
    renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: { dispatch, newId: () => "x" } as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: page.scope, children: createElement(Probe) }) }));
    return api!;
  }
  /** The newest op's rolls land with these d20 faces, or it is refused. */
  const land = (faces: number[], at = sent.length - 1) => {
    const { op, answer } = sent[at]!;
    const rolls = op.rolls.map((r, i): DiceRoll => ({ formula: r.formula, faces: [faces[i]!], total: faces[i]! + 5, ...(r.label ? { label: r.label } : {}), ...(r.critOn ? { critOn: r.critOn } : {}), ...(r.creature as object) }));
    write({ type: "dice", tag: op.tag!, by: "p1", to: "all", rolls });
    answer("taken");
  };
  const attack = (row = ROW, name = "Longsword", critOn?: 18 | 19) =>
    draw().option.d20({ creature: THORN, test: { kind: "attack" }, bonus: 5, preset: NONE, label: name, row: `${row}|attack`, played: false, ask: false, ...(critOn ? { critOn } : {}) });
  /** A Damage tap, as the row makes it (RollOptions.tsx NamedRow), still out. */
  function swing(part: { [K in keyof Roll["rolls"][number]]?: Roll["rolls"][number][K] | undefined } = {}, weapon = LONGSWORD) {
    const { crit, spends, rolled, option } = draw(ROW, weapon);
    rolled(option.rolls([{ formula: "1d8+3", label: crit ? "Longsword critical damage, Slashing" : "Longsword damage, Slashing", creature: THORN, type: "slashing", ...(crit ? { critical: true as const } : {}), modeEligible: false, ...(part as object) }], `${ROW}|damage`, undefined, spends)!);
    const { op, answer } = sent.pop()!;
    const refuse = (message: string) => answer("refused", { code: "invalid", message, text: `Not saved. ${message}` });
    return {
      op,
      crit,
      answer,
      refuse,
      /** The room's answer: the damage lands with this face, or its words say why not. */
      settle(face = 4): string | null {
        const batchOf = (line: LogEntry | undefined) => (line?.data?.type === "dice" ? line.data.batch : undefined);
        const spent = op.spends === undefined ? undefined : batchOf(log.find((line) => line.id === op.spends));
        const why = op.spends === undefined ? null : spent === undefined ? ATTACK_TOO_OLD : criticalSpent([...log], spent) ? CRITICAL_SPENT : null;
        if (why) refuse(why);
        else {
          write({ type: "dice", tag: op.tag!, by: "p1", to: "all", ...(spent ? { spent } : {}), rolls: op.rolls.map(({ critical, creature, ...r }) => ({ ...r, faces: [face], total: face + 3, ...(critical ? { crit: "rollTwice" } : {}), ...(creature as object) })) });
          answer("taken");
        }
        return why;
      },
    };
  }
  /** The room's fight as this page sees it now, or none. */
  const fight = (now: { round: number; activeEntryId: string | null; started?: boolean } | null) =>
    store.setState((s) => ({ view: { ...s.view, encounter: now && { rev: 0, entries: view.encounter!.entries, ...now } } }));
  return {
    log,
    sent,
    draw,
    fight,
    turn: (activeEntryId: "e-thorn" | "e-goblin", round = 1) => fight({ round, activeEntryId }),
    land,
    attack,
    write,
    swing,
    refuse: () => sent.at(-1)!.answer("refused"),
    crit: () => draw().crit,
    /** A Damage tap and its answer: whether its dice were doubled. */
    damage: () => {
      const { crit, settle } = swing();
      assert.equal(settle(), null);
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
    /** Goes on at Pat's page `n`, a new one the first time. */
    on: (n: number) => void (page = pages[n] ??= open()),
    /** The page hears nothing new from the room, until it catches up. */
    lags: (still: boolean) => void (page.heard = still ? log.length : null),
    /** The server's clock is so many ms ahead of this device's. */
    ahead: (ms: number) => store.setState({ serverOffset: Date.now() + ms - performance.now() } as never),
    /** Every line so far leaves the log, as its oldest do. */
    trim: () => void (log.length = 0),
    /** The turn as the server writes it, in the fight and in the log. */
    begins(activeEntryId: "e-thorn" | "e-goblin", round = 1) {
      write({ type: "turn", entryId: activeEntryId, round });
      fight({ round, activeEntryId });
    },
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
    const store = createStore(() => ({ attacks: [] as SentAttack[], critical: {} }));
    let asked = 0;
    const answer = () => {
      asked++;
      return { state: "committed", lines: [] } as never;
    };
    for (let round = 1; round <= 50; round++) noteAttack(store as never, { tokens: {}, encounter: { rev: 0, round, activeEntryId: "e", entries: [] } }, { tag: `t${round}`, rolls: [{ formula: "1d20+5" }], rows: ["r"] }, answer);
    asked = 0;
    const seen = { log: [], tokens: {}, me: "p1", fight: true, ahead: 0, opened: 0 };
    criticalsWaiting(rowAttacks(store.getState().attacks, { attack: "r", weapon: null }, seen, answer), [], {}, answer);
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

describe("whose damage spent which 20 is in the log, so every page of this person and a reload show one Critical (docs/design/design-v1-one-roll-once.md 14)", () => {
  // The page opens as the process does, and the log is stamped by the same clock.
  beforeEach(() => mock.timers.enable({ apis: ["Date"], now: performance.timeOrigin + 600_000 }));
  afterEach(() => mock.timers.reset());

  /** Thorn's turn in round 1, and a 20 on the first page for each of `n`. */
  function twenty(n = 1): Table {
    const t = table();
    t.begins("e-thorn");
    for (let i = 0; i < n; i++) {
      t.attack();
      t.land([20]);
    }
    return t;
  }
  /** What the chip says on the first page, on the second, and on one opened now. */
  let opened = 2;
  const everywhere = (t: Table) => [0, 1, opened++].map((n) => (t.on(n), t.crit()));
  const ON = [true, true, true];
  const OFF = [false, false, false];

  test("it is lit on both pages and after a reload, and the damage rolled on any takes it off all", () => {
    for (const at of [0, 1, 2]) {
      const t = twenty();
      assert.deepEqual(everywhere(t), ON);
      t.on(at);
      const { op, settle } = t.swing();
      assert.deepEqual([op.spends, op.rolls[0]!.critical], ["2:0", true], "it names the attack's line");
      assert.equal(settle(), null);
      assert.deepEqual(everywhere(t), OFF, `rolled on page ${at}`);
      const next = t.swing();
      assert.deepEqual([next.crit, next.op.spends], [false, undefined], "the next damage is plain and names nothing");
    }
  });

  test("two 20s wait for a damage each, the older first, whichever pages roll them", () => {
    const t = twenty(2);
    t.on(1);
    const first = t.swing();
    assert.equal(first.op.spends, "2:0");
    assert.equal(first.settle(), null);
    assert.deepEqual(everywhere(t), ON);
    t.on(0);
    const second = t.swing();
    assert.equal(second.op.spends, "3:0");
    assert.equal(second.settle(), null);
    assert.deepEqual(everywhere(t), OFF);
  });

  test("a damage still out ends it at once, and the next press takes the next 20 or none", () => {
    const t = twenty(2);
    const [one, two, three] = [t.swing(), t.swing(), t.swing()];
    assert.deepEqual([one, two, three].map((s) => [s.crit, s.op.spends]), [[true, "2:0"], [true, "3:0"], [false, undefined]]);
  });

  test("pressed on a page that has not heard of the other's damage, it is refused, and the next press takes the next 20 or none", () => {
    for (const [twenties, next] of [[1, [false, undefined]], [2, [true, "3:0"]]] as const) {
      const t = twenty(twenties);
      t.on(1);
      t.lags(true);
      t.on(0);
      assert.equal(t.damage(), true);
      t.on(1);
      assert.equal(t.crit(), true, "it has heard of no damage");
      assert.equal(t.swing().settle(), CRITICAL_SPENT);
      const press = t.swing();
      assert.deepEqual([press.crit, press.op.spends], next, "before the other's damage reaches it");
      assert.equal(press.settle(), null);
      t.lags(false);
      assert.deepEqual(everywhere(t), OFF);
    }
  });

  test("refused for another reason, the damage gives back the 20, or the press by hand", () => {
    const t = twenty();
    t.swing().refuse("Slow down.");
    assert.deepEqual(everywhere(t), ON);
    t.on(0);
    assert.equal(t.swing().op.spends, "2:0", "and the next one names it again");
    const hand = table();
    hand.tap();
    const { op, refuse } = hand.swing();
    assert.deepEqual([op.spends, op.rolls[0]!.critical], [undefined, true], "pressed by hand it names nothing");
    assert.equal(hand.crit(), false, "while it is out");
    refuse("Slow down.");
    assert.equal(hand.crit(), true);
    hand.tap();
    assert.equal(hand.crit(), false, "a tap lets it go");
  });

  test("a damage whose answer never came ends it only if the log has it", async () => {
    for (const landed of [false, true]) {
      const t = twenty();
      const { op, answer } = t.swing();
      if (landed) t.write({ type: "dice", tag: op.tag!, by: "p1", to: "all", spent: "2:0", rolls: [{ formula: "1d8+3", faces: [4], total: 7, type: "slashing", characterId: "thorn" }] });
      answer("unknown");
      assert.equal(t.crit(), false, "while the page asks what became of it");
      await new Promise((done) => setImmediate(done));
      assert.equal(t.crit(), !landed);
    }
  });

  test("an attack too old for the room keeps the chip on, and the next damage is critical and names nothing", () => {
    const t = twenty();
    t.swing().refuse(ATTACK_TOO_OLD);
    assert.equal(t.crit(), true);
    const press = t.swing();
    assert.deepEqual([press.crit, press.op.spends], [true, undefined]);
    assert.equal(press.settle(), null);
    assert.equal(t.crit(), false);
  });

  test("a 20 the log holds no more stays on the page that rolled it, as one pressed by hand does, and shows on no other", () => {
    const t = twenty();
    t.trim();
    assert.deepEqual(everywhere(t), [true, false, false]);
    t.on(0);
    const press = t.swing();
    assert.deepEqual([press.crit, press.op.spends], [true, undefined]);
    assert.equal(press.settle(), null);
    assert.equal(t.crit(), false);
  });

  test("Again on an older critical damage names no attack and leaves a newer 20 on every page (A-CRIT-03)", () => {
    const t = twenty();
    const { op, settle } = t.swing();
    settle();
    t.attack();
    t.land([20]);
    t.draw().panel.again(op.rolls, "all", undefined, undefined, op.tag);
    const again = t.sent.at(-1)!.op;
    assert.deepEqual([again.spends, again.rolls[0]!.critical], [undefined, true]);
    t.write({ type: "dice", tag: again.tag!, by: "p1", to: "all", rolls: [{ formula: "1d8+3", faces: [4, 4], total: 11, label: "Longsword critical damage, Slashing", type: "slashing", crit: "rollTwice", characterId: "thorn" }] });
    assert.deepEqual(everywhere(t), ON);
  });

  test("a damage that is a d20 under the attack's cut name is no attack, whatever it shows (A-CRIT-01)", () => {
    const name = "Longsword of the Seventh Lantern, bound to the drowned court of Vael";
    const weapon = { creature: "c:thorn", name };
    for (const more of [{ rolls: { type: "force" } }, { rolls: { crit: "rollTwice" } }, { spent: "2:0", rolls: {} }, { rolls: { formula: "3d6" } }]) {
      const t = table();
      t.begins("e-thorn");
      const line = (data: object) => t.write({ type: "dice", tag: `t${t.log.length}`, by: "p1", to: "all", ...data });
      const roll = { formula: "1d20+5", faces: [20], total: 25, label: cutLabel(name), characterId: "thorn" };
      line({ rolls: [roll] });
      assert.equal(t.draw(ROW, weapon).crit, true, "the attack is");
      line({ ...more, rolls: [{ ...roll, ...more.rolls }] });
      assert.equal(t.draw(ROW, weapon).spends, more.spent ? undefined : "2:0", "the damage lights none");
      // Nor does one of a later turn take an attack back.
      t.begins("e-thorn", 2);
      line({ rolls: [roll] });
      t.begins("e-thorn", 3);
      line({ ...more, rolls: [{ ...roll, faces: [3], ...more.rolls }] });
      assert.equal(t.draw(ROW, weapon).spends, `${t.log.length - 2}:0`);
    }
  });

  test("nor is one sent from this page, which lights no Critical on any page and takes no 20 back (A123-05)", () => {
    const name = "Longsword of the Seventh Lantern, bound to the drowned court of Vael";
    const weapon = { creature: "c:thorn", name };
    const d20 = { formula: "1d20+5", label: cutLabel(`${name} damage`) };
    assert.equal(d20.label, cutLabel(name), "the case under test");
    const lit = (t: Table) => [0, 1, opened++].map((page) => (t.on(page), t.draw(ROW, weapon).crit));
    const start = (twenties: number) => {
      const t = table();
      t.begins("e-thorn");
      for (let i = 0; i < twenties; i++) {
        t.attack(ROW, name);
        t.land([20]);
      }
      assert.deepEqual(lit(t), ON);
      t.on(0);
      return t;
    };
    const plain = start(1);
    plain.draw(ROW, weapon).press(false);
    const swing = plain.swing({ ...d20, type: undefined }, weapon);
    assert.deepEqual([swing.crit, swing.op.spends, swing.settle(20)], [false, "2:0", null]);
    assert.deepEqual(lit(plain), OFF, "the 20 it shows is damage");
    assert.equal(criticalAttack(plain.log.at(-1)), null, "and the room takes it for no attack");
    const two = start(2);
    two.begins("e-thorn", 2);
    for (const waits of [ON, OFF]) {
      two.on(0);
      assert.equal(two.swing({ ...d20, type: "force" }, weapon).settle(3), null);
      assert.deepEqual(lit(two), waits, "each 20 waits for its own damage, in a later turn too");
    }
  });

  test("let go by a tap, each 20 is over everywhere with a plain damage of that page, and a Critical pressed again spends it", () => {
    const t = twenty(2);
    t.tap();
    assert.deepEqual(everywhere(t), [false, true, true], "no line says so yet");
    t.on(0);
    const plain = t.swing();
    assert.deepEqual([plain.crit, plain.op.spends], [false, "2:0"]);
    assert.equal(plain.settle(), null);
    t.tap();
    const pressed = t.swing();
    assert.deepEqual([pressed.crit, pressed.op.spends], [true, "3:0"]);
    assert.equal(pressed.settle(), null);
    assert.deepEqual(everywhere(t), OFF);
  });

  test("a 20 after one let go lights it anew, and its damage is the newer one's", () => {
    const t = twenty();
    t.tap();
    t.attack();
    t.land([20]);
    const press = t.swing();
    assert.deepEqual([press.crit, press.op.spends, t.crit()], [true, "3:0", false]);
  });

  test("attacks of earlier turns that the log holds no more take nothing back from a newer 20", () => {
    const t = table();
    for (const round of [1, 2]) {
      t.begins("e-thorn", round);
      t.attack();
      t.land([8]);
    }
    t.trim();
    t.begins("e-thorn", 3);
    t.attack();
    t.land([20]);
    assert.equal(t.crit(), true);
  });

  test("a tap lets go of one that another page rolled too, and a plain damage refused leaves it let go", () => {
    const t = twenty();
    t.on(1);
    t.tap();
    assert.equal(t.crit(), false);
    t.swing().refuse("Slow down.");
    assert.equal(t.crit(), false);
    assert.equal(t.swing().op.spends, "2:0");
  });

  test("an attack of a later turn takes it back on the other page, and one of the same turn or after Previous does not", () => {
    const t = twenty();
    t.on(1);
    t.attack();
    t.land([8]);
    assert.deepEqual(everywhere(t), ON);
    t.begins("e-goblin");
    assert.deepEqual(everywhere(t), ON, "the turn moving on takes nothing");
    t.write({ type: "turn", entryId: "e-goblin", round: 1, back: true, to: "e-thorn" });
    t.turn("e-thorn");
    t.on(1);
    t.attack();
    t.land([8]);
    assert.deepEqual(everywhere(t), ON, "Previous put the 20's turn back");
    t.begins("e-goblin");
    t.begins("e-thorn", 2);
    t.on(1);
    t.attack();
    assert.equal(t.crit(), false, "as it is sent");
    t.refuse();
    assert.equal(t.crit(), true, "refused, it was never made");
    t.attack();
    t.land([8]);
    assert.deepEqual(everywhere(t), OFF);
  });

  test("an attack in the turn of a creature hidden from the player ends it on the page that rolled, and the other's doubles one damage at most", () => {
    const t = twenty();
    t.fight({ round: 1, activeEntryId: null, started: true });
    t.attack();
    t.land([8]);
    assert.deepEqual(everywhere(t), [false, true, true]);
    t.on(1);
    assert.equal(t.damage(), true);
    assert.deepEqual(everywhere(t), OFF);
  });

  test("somebody else's roll, a shared attack, another creature's, another weapon's, a save and a roll against a DC press none", () => {
    const t = table();
    t.begins("e-thorn");
    const roll = { formula: "1d20+5", faces: [20], total: 25, label: "Longsword", characterId: "thorn" };
    t.write({ type: "dice", tag: "a", by: "dm", to: "all", rolls: [roll] });
    t.write({ type: "dice", tag: "b", by: "p1", to: "all", rolls: [roll, { ...roll, characterId: "wren" }] });
    t.write({ type: "dice", tag: "c", by: "p1", to: "all", rolls: [{ ...roll, characterId: "wren" }] });
    t.write({ type: "dice", tag: "d", by: "p1", to: "all", rolls: [{ ...roll, label: "Dagger" }] });
    t.write({ type: "dice", tag: "e", by: "p1", to: "all", rolls: [{ ...roll, save: "dex" }] });
    t.write({ type: "dice", tag: "f", by: "p1", to: "all", dc: 12, rolls: [roll] });
    t.write({ type: "dice", tag: "g", by: "p1", to: "all", part: 1, rolls: [roll] });
    assert.equal(t.crit(), false);
    t.write({ type: "dice", tag: "h", by: "p1", to: "all", rolls: [{ ...roll, characterId: undefined, tokenId: "tt" }] });
    assert.equal(t.crit(), true, "his own alone does, rolled for his token too");
  });

  test("of two weapons with one name, the page that rolled spends its own, and another page shows none", () => {
    const t = twenty();
    assert.deepEqual([t.draw(ROW, null).crit, t.draw(ROW, null).spends], [true, "2:0"]);
    assert.equal(t.draw("c:thorn|longsword-2", LONGSWORD).crit, false, "nor does its twin, by the name");
    t.on(1);
    assert.equal(t.draw(ROW, null).crit, false);
  });

  test("where no damage spent it, one of a fight that is over or of none counts only from a minute before the page opened", () => {
    const old = (data: object[], fight: boolean, ago: number) => {
      const t = table();
      const at = performance.timeOrigin - ago;
      for (const d of data) t.write(d, at);
      t.write({ type: "dice", tag: "a", by: "p1", to: "all", rolls: [{ formula: "1d20+5", faces: [20], total: 25, label: "Longsword", characterId: "thorn" }] }, at);
      if (!fight) t.fight(null);
      return t;
    };
    const turn = { type: "turn", entryId: "e-thorn", round: 1 };
    const WEEK = 7 * 86_400_000;
    assert.equal(old([turn], true, WEEK).crit(), true, "a fight that goes on, however long");
    assert.equal(old([turn], false, WEEK).crit(), false);
    assert.equal(old([], true, WEEK).crit(), false, "made before the fight");
    assert.deepEqual([59_000, 61_000].map((ago) => old([], false, ago).crit()), [true, false], "a reload right after the roll");
    const ended = old([turn], true, WEEK);
    ended.write({ type: "encounter", action: "end" }, performance.timeOrigin - WEEK);
    ended.write({ type: "encounter", action: "start" });
    ended.begins("e-thorn");
    assert.equal(ended.crit(), false, "the last fight's");
    const before = old([turn, { type: "encounter", action: "end" }, { type: "encounter", action: "start" }], true, WEEK);
    assert.equal(before.crit(), false, "after this fight began, before its first turn");
  });

  test("the minute before the page opened is the server's, whatever this device's clock says", () => {
    const HOUR = 3_600_000;
    for (const [ago, on] of [[30_000, true], [90_000, false]] as const) {
      const t = table();
      t.fight(null);
      t.ahead(HOUR);
      t.write({ type: "dice", tag: "a", by: "p1", to: "all", rolls: [{ formula: "1d20+5", faces: [20], total: 25, label: "Longsword", characterId: "thorn" }] }, performance.timeOrigin + HOUR - ago);
      assert.equal(t.crit(), on);
    }
  });
});
