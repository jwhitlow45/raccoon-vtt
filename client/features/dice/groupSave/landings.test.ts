import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { SaveOutcomeRecord } from "#shared/saveOutcomeContract.ts";
import { DM, diceLine, room, token } from "#shared/testutil.ts";
import type { OnAnswer } from "../../../state/types.ts";
import { hpTargets } from "../../tokens/groupHp.ts";
import { applyEntry, fillByUse, startEntry } from "../../tokens/hpDraft.ts";
import { applyNow, hasLanded, offeredChips, rollApplied, rowLine, type Applies, type ApplyEnv } from "../apply.ts";
import { keyedChips } from "../hpChips.ts";
import { rollChip, rollKey } from "../targets.ts";
import { ReceiptTracker } from "../useReceipt.ts";
import type { Page } from "./chain.ts";
import { askOutcome, damagedBy, damageRollKey, followDamageRolls, followOutcomes, type SaveAsk } from "./landings.ts";

/*
 * A group save's outcome against the one landing a roll gets per creature
 * (docs/design/design-v1-roll-clarity.md C8), beside chips, a toast's buttons and HP entries, with
 * the receipts and the room's record of outcomes as the room keeps them.
 */

const GOBLINS = ["Goblin 1", "Goblin 2", "Goblin 3", "Goblin 4", "Goblin 5", "Goblin 6"];
const fire = (over: { tag?: string; batch?: string } = {}): LogEntry => diceLine("9:0", over.tag ?? "damage", [{ formula: "8d6", faces: [28], total: 28, label: "Fireball damage, Fire", type: "fire" }], { by: DM.memberId, batch: over.batch ?? "b1" });

function table() {
  const view = room({ tokens: Object.fromEntries([...GOBLINS, "Bree"].map((name, i) => [name, token(name, { name, x: i, y: 0, disposition: "neutral" })])) });
  const chip = rollChip([fire()])!;
  const key = chip.roll!;
  const sent: { op: ClientOp; answer: OnAnswer }[] = [];
  const env: ApplyEnv = {
    room: () => ({ view, you: DM }) as never,
    applies: createStore<Applies>(() => ({ rolls: {} })),
    markApplied: () => {},
    actions: { newId: () => "g", dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => sent.push({ op, answer: opts?.onAnswer ?? (() => {}) }) },
  };
  const outcomes = createStore<{ confirmed: { saveOutcomes: Record<string, SaveOutcomeRecord> } }>(() => ({ confirmed: { saveOutcomes: {} } }));
  const receipts = new ReceiptTracker();
  let found: "committed" | null = null;
  receipts.env = { lookup: async () => ({ parts: found ? [{ part: 0, state: "committed", seq: 1, lines: [] }] : [] }), log: () => [] };
  const stop = followOutcomes({ applies: env.applies, room: outcomes as never, receipts });
  let now = 0;
  const targetsOf = (names: readonly string[]) => hpTargets(names.map((n) => view.tokens[n]!), { role: "dm", memberId: DM.memberId, characters: {}, playersApplyDamage: false, labels: new Map() });
  const chips = () => keyedChips([fire()], DM.memberId, "damage", { applied: new Set(), nameOf: () => "DM" });

  /** A group save's page on the creatures it damages. */
  const save = (id: string) => {
    let ask: SaveAsk | null = null;
    let plan = "";
    let count = 0;
    return {
      get plan() {
        return plan;
      },
      /** A press of its Apply a second after the last press, unless told how long after. Null when it sent, else its words. */
      apply(names: readonly string[], after = 1_000): string | null {
        const next = `${id}-${++count}`;
        ask = askOutcome(env.applies, { key, plan: next, id, to: names.map((name) => ({ holder: `token:${name}`, name, tokenId: name })), about: names.join(), at: (now += after) }, ask);
        if (ask === null) receipts.sending((plan = next), 0);
        return ask?.words ?? null;
      },
      again: () => receipts.sending(plan, 0),
      taken: () => receipts.answer(plan, 0, "taken"),
      refused: () => receipts.answer(plan, 0, "refused", { code: "invalid", message: "no", text: "No." }),
      async lost() {
        receipts.answer(plan, 0, "unknown");
        await new Promise((done) => setImmediate(done));
      },
      /** The room's confirmed record of the outcome, which Undo and Redo change. */
      record: (state: "applied" | "undone") => outcomes.setState((s) => ({ confirmed: { saveOutcomes: { ...s.confirmed.saveOutcomes, [id]: { memberId: DM.memberId, plan, revision: count, state, seq: count, firstAppliedAt: "2026-10-31T00:00:00.000Z" } } } })),
    };
  };
  const entry = (...names: string[]) => {
    let state = startEntry();
    state = fillByUse(state, chip, targetsOf(names));
    return {
      /** Whether the entry offers the roll's amount at all. */
      offers: () => offeredChips(chips(), env.applies.getState().rolls, targetsOf(names)).length > 0,
      apply: () => {
        const next = applyEntry(state, { env, targets: targetsOf(names), access: "all", key: names.join(), at: (now += 1_000) });
        state = next.state;
        return state.told?.words ?? null;
      },
    };
  };
  return {
    env, key, sent, save, entry, stop, receipts,
    /** A toast's button or the DM's chip. */
    press: (name: string) => applyNow(env, chip, { tokenId: name, holder: `token:${name}`, name }, (now += 1_000)),
    answer: (i: number, ...a: Parameters<OnAnswer>) => sent[i]!.answer(...a),
    roll: () => rollApplied(env.applies, key),
    line: () => rowLine(rollApplied(env.applies, key), view, new Map()).text,
    landed: (name: string) => hasLanded(rollApplied(env.applies, key), `token:${name}`),
    find: (what: "committed" | null) => (found = what),
  };
}
const asked = (words: string, name = "Goblin 1") => `${words} Press Apply again to send it anyway, or Skip ${name}.`;

describe("a save's Apply asks about its damage roll first", () => {
  test("a toast's button, then the save: nothing sent, the creature named while its answer waits and after, and Apply again sends it all", () => {
    const t = table();
    void t.press("Goblin 1");
    const save = t.save("s");
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), asked("Already applying to Goblin 1."));
    assert.equal(t.roll().waits, undefined, "a save that asks takes nobody, so Goblin 2's chip stays free");
    t.answer(0, "taken");
    // The save's own words cover Goblin 1, so its next Apply is the go-ahead.
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), null);
    assert.deepEqual(t.roll().waits, ["token:Goblin 1", "token:Goblin 2"]);
    save.taken();
    assert.equal(t.line(), "Applied to Goblin 1 and Goblin 2.", "each creature once, whatever landed on it");
    const other = t.save("other");
    assert.equal(other.apply(["Goblin 1", "Bree"]), asked("Already applied to Goblin 1."));
  });

  test("an HP entry, then the save, and the save, then an HP entry: the later one says so, with the first's answer pending and in", () => {
    const t = table();
    t.entry("Goblin 1").apply();
    assert.equal(t.save("s").apply(["Goblin 1", "Goblin 2"]), asked("Already applying to Goblin 1."));
    t.answer(0, "taken");
    assert.equal(t.save("s2").apply(["Goblin 1", "Goblin 2"]), asked("Already applied to Goblin 1."));

    const u = table();
    const save = u.save("s");
    const late = u.entry("Goblin 1");
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), null);
    assert.equal(late.apply(), "Already applying to Goblin 1. Press Apply again to send it anyway.");
    save.taken();
    assert.equal(u.entry("Goblin 1").apply(), "Already applied to Goblin 1. Press Apply again to send it anyway.");
    assert.equal(u.sent.length, 0);
    assert.ok(u.landed("Goblin 1") && u.landed("Goblin 2"), "both chips are checked");
  });

  test("several hit already: one sentence for each kind, two named at most, and the words for all of them", async () => {
    const t = table();
    void t.press("Goblin 1");
    t.answer(0, "taken");
    void t.press("Goblin 2");
    t.answer(1, "unknown");
    void t.press("Goblin 3");
    assert.equal(t.save("s").apply(GOBLINS), asked("Already applied to Goblin 1. Already applying to Goblin 3. This may have happened to Goblin 2. Check the log.", "them"));
    t.answer(2, "taken");
    void t.press("Goblin 4");
    t.answer(3, "taken");
    assert.match(t.save("s2").apply(GOBLINS)!, /^Already applied to 3 of these creatures\. This may/);
  });

  test("a press within 400 ms of the words is the press that asked, and other creatures ask again", () => {
    const t = table();
    void t.press("Goblin 1");
    t.answer(0, "taken");
    const save = t.save("s");
    const words = save.apply(["Goblin 1", "Goblin 2"]);
    assert.equal(save.apply(["Goblin 1", "Goblin 2"], 399), words);
    assert.equal(save.apply(["Goblin 1", "Goblin 3"], 1), asked("Already applied to Goblin 1."), "words for other creatures, at once");
    assert.equal(save.apply(["Goblin 1", "Goblin 3"], 400), null);
  });

  test("a creature hit between the words and the next Apply was not in them, so Apply says so once more", () => {
    const t = table();
    void t.press("Goblin 1");
    t.answer(0, "taken");
    const save = t.save("s");
    save.apply(["Goblin 1", "Goblin 2"]);
    void t.press("Goblin 2");
    t.answer(1, "taken");
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), asked("Already applied to Goblin 1 and Goblin 2.", "them"));
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), null);
  });

  test("a refusal frees everyone, and a lost answer is said once, and Apply again after it settles without a question", async () => {
    const t = table();
    const save = t.save("s");
    save.apply(["Goblin 1", "Goblin 2"]);
    save.refused();
    assert.deepEqual([t.roll().waits, t.roll().applied, t.line()], [undefined, [], ""]);
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), null);
    await save.lost();
    assert.match(t.line(), /may/, "the row says the answer never came");
    assert.equal(t.save("other").apply(["Goblin 1"]), asked("This may have happened to Goblin 1. Check the log."));
    save.again();
    assert.equal(t.save("other").apply(["Goblin 1"]), asked("Already applying to Goblin 1."));
    save.taken();
    assert.equal(t.line(), "Applied to Goblin 1 and Goblin 2.");
  });

  test("a save on six creatures: an entry for one of them offers no Use, one for a creature outside it still does, and Undo offers it again", () => {
    const t = table();
    const save = t.save("s");
    save.apply(GOBLINS);
    assert.ok(!t.entry("Bree").offers(), "not while the roll waits on anyone");
    save.taken();
    save.record("applied");
    assert.deepEqual([t.entry("Goblin 4").offers(), t.entry("Bree").offers(), t.entry("Goblin 4", "Bree").offers()], [false, true, true]);
    save.record("undone");
    assert.ok(t.entry("Goblin 4").offers());
  });
});

describe("an Undo takes back what its own outcome landed, and nothing else", () => {
  test("Undo, then Apply again: no question, since every creature is as it was. Redo puts the landings back", () => {
    const t = table();
    const save = t.save("s");
    save.apply(["Goblin 1", "Goblin 2"]);
    save.taken();
    save.record("applied");
    save.record("undone");
    assert.deepEqual([t.landed("Goblin 1"), t.line()], [false, ""]);
    save.record("applied");
    assert.equal(t.line(), "Applied to Goblin 1 and Goblin 2.");
    save.record("undone");
    assert.equal(save.apply(["Goblin 1", "Goblin 2"]), null);
    save.taken();
    save.record("applied");
    assert.equal(t.line(), "Applied to Goblin 1 and Goblin 2.");
  });

  for (const first of ["entry", "save"] as const) {
    test(`an entry on Goblin 1 ${first === "entry" ? "before" : "after"} the save, both sent, then the save undone: another entry with the roll still asks about Goblin 1`, () => {
      const t = table();
      const save = t.save("s");
      const both = ["Goblin 1", "Goblin 2"];
      if (first === "entry") {
        t.entry("Goblin 1").apply();
        t.answer(0, "taken");
        save.apply(both);
        save.apply(both);
        save.taken();
      } else {
        const entry = t.entry("Goblin 1");
        save.apply(both);
        save.taken();
        entry.apply();
        entry.apply();
        t.answer(0, "taken");
      }
      save.record("applied");
      save.record("undone");
      assert.deepEqual([t.landed("Goblin 1"), t.landed("Goblin 2"), t.line()], [true, false, "Applied to Goblin 1."]);
      assert.equal(t.entry("Goblin 1").apply(), "Already applied to Goblin 1. Press Apply again to send it anyway.");
      assert.equal(save.apply(both), asked("Already applied to Goblin 1."));
    });
  }

  test("a lost entry beside the save stays lost through the save's Apply and its Undo", () => {
    const t = table();
    t.entry("Goblin 1").apply();
    t.answer(0, "unknown");
    const save = t.save("s");
    save.apply(["Goblin 1"]);
    save.apply(["Goblin 1"]);
    save.taken();
    save.record("applied");
    assert.equal(t.save("other").apply(["Goblin 1"]), asked("Already applied to Goblin 1."));
    save.record("undone");
    assert.equal(t.save("other").apply(["Goblin 1"]), asked("This may have happened to Goblin 1. Check the log."));
  });

  test("the room's record before the receipt, and an Undo whose receipt still reads committed", () => {
    const t = table();
    const save = t.save("s");
    save.apply(["Goblin 1"]);
    save.record("applied");
    assert.ok(t.landed("Goblin 1"));
    save.record("undone");
    save.taken();
    assert.ok(!t.landed("Goblin 1"), "a late receipt does not land it again");
  });

  test("once the room lets go, nothing follows the outcome", () => {
    const t = table();
    const save = t.save("s");
    save.apply(["Goblin 1"]);
    t.stop();
    save.taken();
    assert.ok(!t.landed("Goblin 1"));
  });
});

describe("whom and which roll it asks about", () => {
  const page = (damage: Page["damage"]): Pick<Page, "damage"> => ({ damage });

  const mine = page({ tag: "mine", state: "committed", amounts: [28] });
  const line = fire({ tag: "mine", batch: "b7" });
  const none = { state: () => null };

  test("the roll in the Damage field, by its tag. A typed total, a roll still on its way and one whose lines this page never had ask nothing", () => {
    const applies = createStore<Applies>(() => ({ rolls: {} }));
    const at = (log: LogEntry[] | undefined, p: Pick<Page, "damage">) => damageRollKey(applies, p, { log, receipts: none });
    assert.equal(at(undefined, mine), null);
    assert.equal(at([fire()], mine), null);
    assert.equal(at([fire(), line], page({ tag: "mine", state: "sending" } as Page["damage"])), null);
    assert.equal(at([fire(), line], page(null)), null);
    assert.equal(at([fire(), line], mine), rollKey(line));
    assert.equal(at([fire()], mine), rollKey(line), "and is still that roll once its line left the log");
  });

  test("a roll the live log no longer held when its answer came is known from the receipt's own lines", () => {
    const applies = createStore<Applies>(() => ({ rolls: {} }));
    const receipts = { state: (tag: string) => (tag === "mine" ? { state: "committed" as const, lines: [line] } : null) };
    assert.equal(damageRollKey(applies, mine, { log: [], receipts }), rollKey(line));
  });

  for (const what of ["the save closed", "an ask for saves waiting"] as const) {
    test(`the roll's line comes and goes with ${what}: a chip lands it on Goblin 1, and the save's Apply still asks`, () => {
      const t = table();
      const ask = what === "an ask for saves waiting" ? { casts: { c1: { damage: { tag: "mine", parts: 1 } } } } : {};
      const saves = createStore<{ page: Pick<Page, "damage"> | null }>(() => ({ page: what === "the save closed" ? page({ tag: "mine", state: "sending" }) : null }));
      const rooms = createStore<{ view: object }>(() => ({ view: { log: [], ...ask } }));
      const stop = followDamageRolls({ applies: t.env.applies, saves: saves as never, room: rooms as never, receipts: t.receipts });
      rooms.setState({ view: { log: [fire({ tag: "mine" })], ...ask } });
      void t.press("Goblin 1");
      t.answer(0, "taken");
      rooms.setState({ view: { log: [], ...ask } });
      saves.setState({ page: mine });
      const key = damageRollKey(t.env.applies, mine, { log: [], receipts: t.receipts });
      assert.equal(key, t.key);
      assert.equal(t.save("s").apply(["Goblin 1", "Goblin 2"]), asked("Already applied to Goblin 1."));
      stop();
      rooms.setState({ view: { log: [fire({ tag: "later" })], casts: { c2: { damage: { tag: "later", parts: 1 } } } } });
      assert.deepEqual([...t.env.applies.getState().tags!.keys()], ["mine"], "nothing is followed once the room lets go");
    });
  }

  test("only creatures the plan damages: one that takes nothing, or was left out of the plan, keeps its free chip", () => {
    const view = room({ tokens: Object.fromEntries(GOBLINS.slice(0, 3).map((name) => [name, token(name, { name })])) });
    const rows = GOBLINS.slice(0, 3).map((name) => ({ holder: `token:${name}`, target: { tokenId: name }, tokenId: name, name, ways: ["type"], bonus: 0, skip: false })) as unknown as Page["rows"];
    const plan = { t: "actor.outcome", plan: "p", targets: [{ target: { tokenId: "Goblin 1" }, amount: 28 }, { target: { tokenId: "Goblin 2" }, conditions: { add: ["prone"] } }] } as unknown as NonNullable<Page["plan"]>;
    const to = damagedBy({ rows }, plan, view, (row) => ({ amount: row.holder === "token:Goblin 2" ? 0 : 28 }));
    assert.deepEqual(to, [{ holder: "token:Goblin 1", name: "Goblin 1", tokenId: "Goblin 1" }]);
  });
});
