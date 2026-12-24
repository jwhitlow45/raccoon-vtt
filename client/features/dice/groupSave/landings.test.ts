import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import type { SaveOutcomeRecord } from "#shared/saveOutcomeContract.ts";
import { SourceTable } from "#shared/sourceTestutil.ts";
import { castAsk, castTable, DM, diceLine, P1, room, token } from "#shared/testutil.ts";
import type { OnAnswer } from "../../../state/types.ts";
import { hpTargets } from "../../tokens/groupHp.ts";
import { PRESS_AGAIN_MS } from "../../../lib/pressAgain.ts";
import { applyEntry, fillByUse, startEntry } from "../../tokens/hpDraft.ts";
import { applyNow, hasLanded, offeredChips, pressChip, rollApplied, rowLine, type Applies, type ApplyEnv } from "../apply.ts";
import { castStart } from "../cast/castStart.ts";
import { keyedChips } from "../hpChips.ts";
import { rollChip, rollKey } from "../targets.ts";
import { ReceiptTracker } from "../useReceipt.ts";
import { castSeen, newPage, type Page } from "./chain.ts";
import { askOutcome, damagedBy, damageRollKey, followOutcomes, type SaveAsk } from "./landings.ts";
import { captureChoices, restoreChoices } from "./reopen.ts";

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
    /** The row's chip, pressed while another chip waits. */
    turnAway: (name: string) => pressChip(env, chip, { tokenId: name, holder: `token:${name}`, name }, () => {}, (now += 1_000)),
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
    assert.equal(late.apply(), "Already applying to Goblin 1. Press Damage again to send it anyway.");
    save.taken();
    assert.equal(u.entry("Goblin 1").apply(), "Already applied to Goblin 1. Press Damage again to send it anyway.");
    assert.equal(u.sent.length, 0);
    assert.ok(u.landed("Goblin 1") && u.landed("Goblin 2"), "both chips are checked");
  });

  test("the words of a chip turned away outlast the save that lands, and the save's Apply after them takes them", () => {
    const t = table();
    const save = t.save("s");
    save.apply(["Goblin 1"]);
    void t.press("Goblin 2");
    t.turnAway("Bree");
    save.taken();
    t.answer(0, "taken");
    assert.equal(t.line(), "Already applying this roll.");
    t.save("other").apply(["Bree"]);
    assert.equal(t.line(), "Applied to Goblin 1 and Goblin 2.");
  });

  test("several hit already: one sentence for each kind, two named at most, and the words for all of them", async () => {
    const t = table();
    void t.press("Goblin 1");
    t.answer(0, "taken");
    void t.press("Goblin 2");
    t.answer(1, "unknown");
    void t.press("Goblin 3");
    assert.equal(t.save("s").apply(GOBLINS), asked("Already applied to Goblin 1. Already applying to Goblin 3. This may have happened to Goblin 2. Check Chat.", "them"));
    t.answer(2, "taken");
    void t.press("Goblin 4");
    t.answer(3, "taken");
    assert.match(t.save("s2").apply(GOBLINS)!, /^Already applied to 3 of these creatures\. This may/);
  });

  test("a press just after the words is the press that asked, and other creatures ask again", () => {
    const t = table();
    void t.press("Goblin 1");
    t.answer(0, "taken");
    const save = t.save("s");
    const words = save.apply(["Goblin 1", "Goblin 2"]);
    assert.equal(save.apply(["Goblin 1", "Goblin 2"], PRESS_AGAIN_MS - 1), words);
    assert.equal(save.apply(["Goblin 1", "Goblin 3"], 1), asked("Already applied to Goblin 1."), "words for other creatures, at once");
    assert.equal(save.apply(["Goblin 1", "Goblin 3"], PRESS_AGAIN_MS), null);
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

  // The words told of one landing. What came on the same creature since they never told of, whichever control asks and whatever came.
  for (const by of ["an HP entry", "another save"] as const) {
    for (const came of ["taken", "lost"] as const) {
      test(`${by} told that the roll landed, that save undone and the next one ${came}: its press asks again, and then goes`, async () => {
        const t = table();
        const hp = t.entry("Goblin 1");
        const other = t.save("other");
        const apply = () => (by === "an HP entry" ? hp.apply() : other.apply(["Goblin 1"]));
        const again = by === "an HP entry" ? "Press Damage again" : "Press Apply again";
        const first = t.save("s");
        first.apply(["Goblin 1"]);
        first.taken();
        assert.ok(apply()!.startsWith(`Already applied to Goblin 1. ${again}`));
        first.record("applied");
        first.record("undone");
        const second = t.save("s2");
        assert.equal(second.apply(["Goblin 1"]), null, "the Undo freed it");
        await second[came]();
        assert.ok(apply()!.startsWith(came === "taken" ? `Already applied to Goblin 1. ${again}` : `This may have happened to Goblin 1. Check Chat. ${again}`));
        assert.equal(apply(), null, "the go-ahead");
        assert.deepEqual([t.sent.length, t.roll().waits], [by === "an HP entry" ? 1 : 0, ["token:Goblin 1"]]);
      });
    }
  }

  test("an entry told that the save's answer was lost, the save sent again and lost again: its Apply asks again", async () => {
    const t = table();
    const save = t.save("s");
    const hp = t.entry("Goblin 1");
    save.apply(["Goblin 1"]);
    await save.lost();
    assert.match(hp.apply()!, /^This may have happened to Goblin 1\./);
    save.again();
    await save.lost();
    assert.match(hp.apply()!, /^This may have happened to Goblin 1\./);
    assert.equal(t.sent.length, 0);
    assert.equal(hp.apply(), null);
    assert.equal(t.sent.length, 1);
  });

  for (const by of ["a chip", "another entry"] as const) {
    test(`an entry told of a lost answer, and then one of ${by} lost too: its Apply asks again`, async () => {
      const t = table();
      const hp = t.entry("Goblin 1");
      let other = t.entry("Goblin 1");
      const send = () => (by === "a chip" ? void t.press("Goblin 1") : other.apply());
      send();
      t.answer(0, "unknown");
      assert.match(hp.apply()!, /^This may have happened to Goblin 1\./);
      // The entry that sent is empty now, so the roll fills one again.
      other = t.entry("Goblin 1");
      send();
      assert.equal(t.sent.length, 1, "it says so itself first");
      send();
      t.answer(1, "unknown");
      assert.match(hp.apply()!, /^This may have happened to Goblin 1\./);
      assert.equal(t.sent.length, 2);
      assert.equal(hp.apply(), null);
      assert.equal(t.sent.length, 3);
    });
  }

  for (const by of ["an HP entry", "another save"] as const) {
    test(`${by} told that a change is on its way, that one refused and another sent: its Apply asks again, on its way and landed`, () => {
      for (const from of ["a save", "a chip"] as const) {
        for (const landed of [false, true]) {
          const t = table();
          const hp = t.entry("Goblin 1");
          const other = t.save("other");
          const apply = () => (by === "an HP entry" ? hp.apply() : other.apply(["Goblin 1"]));
          const send = (id: string) => {
            if (from === "a chip") {
              const i = t.sent.length;
              void t.press("Goblin 1");
              return { refused: () => t.answer(i, "refused", { code: "invalid", message: "no", text: "No." }), taken: () => t.answer(i, "taken") };
            }
            const save = t.save(id);
            assert.equal(save.apply(["Goblin 1"]), null);
            return save;
          };
          const first = send("s");
          assert.match(apply()!, /^Already applying to Goblin 1\./);
          first.refused();
          const second = send("s2");
          if (landed) second.taken();
          const before = t.sent.length;
          assert.match(apply() ?? "it sent", landed ? /^Already applied to Goblin 1\./ : /^Already applying to Goblin 1\./, `${from}, ${landed}`);
          assert.equal(t.sent.length, before);
          assert.equal(apply(), null, "the go-ahead for the second");
        }
      }
    });
  }

  test("an entry told that a save is on its way: that save landed and undone, the next one's landing asks again", () => {
    const t = table();
    const hp = t.entry("Goblin 1");
    const first = t.save("s");
    first.apply(["Goblin 1"]);
    assert.match(hp.apply()!, /^Already applying to Goblin 1\./);
    first.taken();
    first.record("applied");
    first.record("undone");
    const second = t.save("s2");
    assert.equal(second.apply(["Goblin 1"]), null);
    second.taken();
    assert.match(hp.apply()!, /^Already applied to Goblin 1\./);
    assert.equal(t.sent.length, 0);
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
    assert.equal(t.save("other").apply(["Goblin 1"]), asked("This may have happened to Goblin 1. Check Chat."));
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
      assert.equal(t.entry("Goblin 1").apply(), "Already applied to Goblin 1. Press Damage again to send it anyway.");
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
    assert.equal(t.save("other").apply(["Goblin 1"]), asked("This may have happened to Goblin 1. Check Chat."));
  });

  for (const settled of ["undone", "refused"] as const) {
    test(`a lost entry after a lost save stays lost once the save is ${settled}, and the creature the save alone lost is free`, async () => {
      const t = table();
      const save = t.save("s");
      save.apply(["Goblin 1", "Goblin 2"]);
      await save.lost();
      const entry = t.entry("Goblin 1");
      const lost = "This may have happened to Goblin 1. Check Chat. Press Damage again to send it anyway.";
      assert.deepEqual([entry.apply(), entry.apply(), t.sent.length], [lost, null, 1]);
      t.answer(0, "unknown");
      save.again();
      if (settled === "refused") save.refused();
      else {
        save.taken();
        save.record("applied");
        save.record("undone");
      }
      assert.deepEqual([t.entry("Goblin 1").apply(), t.sent.length], [lost, 1], "the entry's own change may still have happened");
      assert.deepEqual([t.entry("Goblin 2").apply(), t.sent.length], [null, 2]);
    });
  }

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

  test("the roll in the Damage field, by its roller and tag, as its chips and entries know it. A typed total and a roll still on its way ask nothing", () => {
    assert.equal(damageRollKey(page(null), DM.memberId), null);
    assert.equal(damageRollKey(page({ tag: "mine", state: "sending" } as Page["damage"]), DM.memberId), null);
    assert.equal(damageRollKey(mine, DM.memberId), rollKey(fire({ tag: "mine" })));
    assert.notEqual(damageRollKey(mine, DM.memberId), rollKey(fire({ tag: "other" })));
  });

  test("a roll an ask brought is its asker's, through a draft and once the ask was withdrawn, and never the DM's own under the same tag", () => {
    const rolled = { by: P1.memberId, damage: { tag: "mine", parts: 1 }, rolled: [{ formula: "8d6", total: 28, type: "fire" as const }], targets: ["g1"], area: undefined };
    const opened = castStart({ you: { memberId: DM.memberId, role: "dm" }, view: castTable(), srd: { monsters: [], rolls: {} } }, castAsk("ask", rolled), new Map());
    const held = newPage({ ...opened, id: "s", sceneId: "s1", source: { kind: "selection", tokenIds: ["g1"] }, secret: false, switches: { dcShown: false, resultShown: true } } as Parameters<typeof newPage>[0]);
    const theirs = rollKey(diceLine("9:0", "mine", [{ formula: "8d6", faces: [28], total: 28 }], { by: P1.memberId }));
    assert.ok(held.cast, "the case under test: the page holds the ask");
    assert.equal(damageRollKey(held, DM.memberId), theirs);
    const alone = castSeen(held, { present: false, end: "withdrawn" });
    assert.equal(alone.cast, undefined, "the case under test: the ask is gone from the page, and the roll stays");
    for (const kept of [alone, restoreChoices("s", captureChoices(alone))]) {
      assert.equal(damageRollKey(kept, DM.memberId), theirs);
      assert.notEqual(damageRollKey(kept, DM.memberId), damageRollKey(mine, DM.memberId));
    }
    const { by: _by, ...unnamed } = alone.damage!;
    assert.equal(damageRollKey({ damage: unnamed }, DM.memberId), null, "a draft that did not keep the roller names no roll");
  });

  for (const control of ["a chip or a toast's button", "an HP entry"] as const) {
    test(`a player's damage lands on a goblin by ${control}, 200 lines later it is gone from the DM's log, and then the player's ask for saves comes: Apply still asks about the goblin`, () => {
      const fight = new SourceTable(castTable());
      const view = () => projectState(fight.state, DM, { sceneId: "s1" }) as unknown as RoomState;
      const line = fight.roll(P1, "all", [{ formula: "1d8", label: "Fireball damage, Fire", creature: { tokenId: "thorn" } }], { tag: "fireball" });
      const applies = createStore<Applies>(() => ({ rolls: {} }));
      const answers: OnAnswer[] = [];
      const env: ApplyEnv = {
        room: () => ({ view: view(), you: DM }) as never,
        applies,
        markApplied: () => {},
        actions: { newId: () => "h", dispatch: (_op: ClientOp, opts?: { onAnswer?: OnAnswer }) => answers.push(opts!.onAnswer!) },
      };
      const chip = rollChip(fight.log(DM).filter((l) => l.id === line))!;
      if (control === "an HP entry") {
        const targets = hpTargets([view().tokens.g1!], { role: "dm", memberId: DM.memberId, characters: {}, playersApplyDamage: false, labels: new Map() });
        applyEntry(fillByUse(startEntry(), chip, targets), { env, targets, access: "all", key: "g1", at: 1 });
      } else void applyNow(env, chip, { tokenId: "g1", holder: "token:g1", name: "Goblin 1" }, 1);
      answers[0]!("taken");

      for (let i = 0; i < 200; i++) fight.roll(DM, "dm", [{ formula: "1d8", creature: { tokenId: "g2" } }]);
      assert.ok(!fight.log(DM).some((l) => l.id === line), "the case under test: rolls for a hidden goblin pushed the line out of the DM's copy");
      fight.apply({ t: "cast.ask", cast: { id: "ask", caster: "thorn", sceneId: "s1", spell: "Fireball", slot: 3, targets: ["g1", "bree"], damage: { tag: "fireball", parts: 1 } } } as Op, P1);

      const opened = castStart({ you: { memberId: DM.memberId, role: "dm" }, view: view(), srd: { monsters: [], rolls: {} } }, view().casts.ask!, new Map());
      assert.equal(opened.damage?.imported, true, "the case under test: the save takes the player's roll");
      const to = ["g1", "bree"].map((id) => ({ holder: `token:${id}`, name: id, tokenId: id }));
      const said = askOutcome(applies, { key: damageRollKey({ damage: opened.damage! }, DM.memberId)!, plan: "p", id: "p", to, about: "", at: 2_000 }, null);
      assert.equal(said?.words, asked("Already applied to g1.", "g1"));
      assert.deepEqual(Object.keys(applies.getState()), ["rolls"]);
      assert.equal(Object.keys(applies.getState().rolls).length, 1, "the 200 rolls between left nothing behind");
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
