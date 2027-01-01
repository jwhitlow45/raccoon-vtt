import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTACK_TOO_OLD, CRITICAL_SPENT, criticalAttack, criticalSpent } from "./criticals.ts";
import { damage, DiceTable, diceOn, type Asked } from "./criticalsTestutil.ts";
import { linesOfRoll } from "./landings.ts";
import { LIMITS } from "./limits.ts";
import { MAX_LOG } from "./logRings.ts";
import type { LogEntry, Viewer } from "./model.ts";
import { oneRollTable } from "./oneRollTestutil.ts";
import { clientOpSchema, PREVIEW_IDS, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { DM, env, P1, P2 } from "./testutil.ts";

/** One critical hit doubles one damage roll (docs/design/design-v1-one-roll-once.md 14). */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const attackBatch = (t: DiceTable, id: string) => diceOn(t.line(id))!.batch!;
const spentOn = (line: LogEntry | null | undefined) => diceOn(line)?.spent;

describe("a damage roll that names the attack whose critical hit it spends", () => {
  test("keeps it by the attack's roll, and the DM and its roller alone are told", () => {
    for (const to of ["all", "dm"] as const) {
      const t = new DiceTable();
      const attack = t.attack(P1);
      const line = t.dice(P1, damage(attack, { to }), 6);
      const batch = attackBatch(t, attack);
      assert.equal(spentOn(t.line(line)), batch);
      assert.deepEqual([DM, P1].map((who) => spentOn(t.seen(line, who))), [batch, batch], to);
      const theirs = diceOn(t.seen(line, P2))!;
      assert.equal("spent" in theirs, false, `${to}: to others it is a damage roll like any other`);
      assert.equal(criticalSpent(t.log(P1), batch), true);
      assert.equal(criticalSpent(t.log(P2), batch), false);
      assert.deepEqual(linesOfRoll(t.state.log, batch).dice.map((l) => l.id), [attack], "it is no part of the attack's own roll");
      for (const memberId of ["display:abcdefghijkl", ...Object.values(PREVIEW_IDS)]) assert.deepEqual(t.log({ memberId, role: "player" }), []);
    }
  });

  test("the copies of a line kept for the DM tell its roller's alone, and the roller names the attack by the id of their own", () => {
    const state = oneRollTable();
    state.tokens.g1 = { ...state.tokens.g1!, visibility: "dm", ownerIds: ["p1", "p2"] };
    const t = new DiceTable(state);
    const creature = { tokenId: "g1" };
    const attack = t.attack(P1, { rolls: [{ formula: "1d20+5", creature }] });
    const copyFor = (id: string, who: Viewer) => t.state.log.find((l) => l.copyOf === id && l.to?.[0] === who.memberId)!;
    const own = copyFor(attack, P1).id;
    assert.notEqual(own, attack);
    const line = t.dice(P1, damage(own, { rolls: [{ formula: "1d8", critical: true, creature }] }), 6);
    const batch = attackBatch(t, attack);
    assert.deepEqual([t.line(line), copyFor(line, P1), copyFor(line, P2)].map(spentOn), [batch, batch, undefined]);
    assert.equal(t.hears(P1, damage(own)), CRITICAL_SPENT);
    assert.equal(t.hears(DM, damage(attack)), CRITICAL_SPENT);
  });

  test("each critical hit once, for its player's two pages and for two DMs, and the next one that waits is taken", () => {
    for (const [who, other] of [[P1, P1], [DM, DM2]] as const) {
      const t = new DiceTable();
      const [first, second] = [t.attack(who), t.attack(who)];
      t.dice(who, damage(first), 6);
      assert.equal(t.hears(other, damage(first)), CRITICAL_SPENT);
      assert.equal(t.hears(other, damage(second)), "taken");
      assert.equal(t.hears(other, damage()), "taken", "pressed by hand, by Again or by an older page, it names none");
      assert.equal(t.hears(other, damage(first, { rolls: [{ formula: "1d8" }] })), CRITICAL_SPENT, "doubled or not");
    }
  });

  test("every part of one roll names it, and the parts of another are refused", () => {
    const t = new DiceTable();
    const attack = t.attack(P1);
    t.dice(P1, damage(attack, { tag: "whole", part: 0 }), 6);
    assert.equal(t.hears(P1, damage(attack, { tag: "whole", part: 1 })), "taken");
    assert.equal(t.hears(P1, damage(attack, { tag: "other", part: 1 })), CRITICAL_SPENT);
    assert.equal(t.hears(DM, damage(attack, { tag: "whole", part: 1 })), CRITICAL_SPENT, "a tag is its roller's");
    t.dice(P1, damage(attack, { tag: "whole", part: 1 }), 6);
    assert.equal(t.hears(P1, damage(attack, { tag: "whole", part: 2 })), "taken");
  });

  test("a DM spends a player's, which their page is not told of, so the player's own damage is taken too", () => {
    const t = new DiceTable();
    const attack = t.attack(P1);
    const without = t.hears(P1, damage(attack));
    t.dice(DM, damage(attack, { to: "dm" }), 6);
    assert.equal(t.hears(DM2, damage(attack)), CRITICAL_SPENT);
    assert.equal(t.hears(P1, damage(attack)), without);
    t.dice(P1, damage(attack), 6);
    assert.equal(t.hears(P1, damage(attack)), CRITICAL_SPENT);
  });

  test("an attack somebody else made, one the sender does not read and one that left the log are too old alike", () => {
    const t = new DiceTable();
    const [theirs, secret, hidden, own] = [t.attack(P2), t.attack(DM, { to: "dm" }), t.attack(DM, { rolls: [{ formula: "1d20", creature: { tokenId: "shadow" } }] }), t.attack(P1)];
    for (const id of [theirs, secret, hidden, "1:7"]) assert.equal(t.hears(P1, damage(id)), ATTACK_TOO_OLD, id);
    for (const id of [theirs, secret, hidden, own]) assert.equal(t.hears(DM, damage(id)), "taken", id);
    const asMorgan = t.attack(P1, { rolls: [{ formula: "1d20", creature: { tokenId: "morgan" } }] });
    t.apply({ t: "character.update", characterId: "morgan-c", patch: { ownerIds: [] } } as Op, DM);
    t.apply({ t: "token.update", tokenId: "morgan", patch: { ownerIds: [], visibility: "dm" } } as Op, DM);
    assert.equal(t.hears(P1, damage(asMorgan)), ATTACK_TOO_OLD, "their own, for a creature that is hidden from them since");
    for (let i = 0; i < LIMITS.whispersPerRoom + 1; i++) t.apply({ t: "log.whisper", to: ["p2"], text: `${i}` } as Op, P1);
    assert.ok(t.line(own), "the room still has it");
    assert.equal(t.hears(P1, damage(own)), ATTACK_TOO_OLD, "past the start of their own log");
    assert.equal(t.hears(DM, damage(own)), "taken");
    for (let i = 0; i < MAX_LOG; i++) t.apply({ t: "log.chat", text: `${i}` } as Op, DM);
    for (const who of [P1, DM]) assert.equal(t.hears(who, damage(own)), ATTACK_TOO_OLD);
  });
});

describe("which lines hold an attack whose critical hit waits for its damage", () => {
  const d20 = { formula: "1d20+5" };
  const cases: [string, Asked, number[], boolean][] = [
    ["a 20", { rolls: [d20] }, [20], true],
    ["a 19", { rolls: [d20] }, [19], false],
    ["a 19 with a weapon that hits critically at 19", { rolls: [{ ...d20, critOn: 19 }] }, [19], true],
    ["Advantage that keeps the 20", { rolls: [{ ...d20, mode: "adv" }] }, [3, 20], true],
    ["Disadvantage that drops it", { rolls: [{ ...d20, mode: "dis" }] }, [20, 3], false],
    ["against an AC", { ac: 15, rolls: [d20] }, [20], true],
    ["against a DC", { dc: 15, rolls: [d20] }, [20], false],
    ["a save", { rolls: [{ ...d20, save: "dex", creature: { tokenId: "morgan" } }] }, [20], false],
    ["initiative", { rolls: [{ ...d20, initiative: true, creature: { tokenId: "morgan" } }] }, [20], false],
    ["damage whose d20 shows a 20", { rolls: [{ formula: "1d20", type: "fire" }] }, [20], false],
    ["critical damage whose kept d20 does, under the rule of its most plus a roll", { rolls: [{ formula: "1d20", critical: true }] }, [20], false],
    ["an attack by several creatures at once", { rolls: [d20, d20] }, [20], false],
    ["a later part of a roll", { part: 1, rolls: [d20] }, [20], false],
    ["two d20s, neither of which decides", { rolls: [{ formula: "1d20+1d20" }] }, [20], false],
  ];
  for (const [name, asked, faces, waits] of cases) {
    test(`${name}: ${waits ? "yes" : "no"}`, () => {
      const state = oneRollTable();
      state.meta.settings = { ...state.meta.settings, critRule: "maxPlusRoll" };
      const t = new DiceTable(state);
      const id = t.dice(P1, asked, ...faces);
      for (const who of [DM, P1]) {
        assert.equal(criticalAttack(t.seen(id, who)), waits ? attackBatch(t, id) : null, who.memberId);
        assert.equal(t.hears(who, damage(id)), waits ? "taken" : ATTACK_TOO_OLD, who.memberId);
      }
    });
  }

  test("a line from before rolls had a batch has none to name", () => {
    const t = new DiceTable();
    const id = t.attack(P1);
    const line = t.line(id);
    const { batch: _batch, ...data } = diceOn(line)!;
    t.state = { ...t.state, log: t.state.log.map((l) => (l === line ? { ...l, data } : l)) };
    assert.equal(t.hears(P1, damage(id)), ATTACK_TOO_OLD);
  });
});

describe("what the log alone could not tell (the cases of the last review)", () => {
  const waiting = (t: DiceTable, who: Viewer) => t.log(who).filter((l) => criticalAttack(l) !== null && !criticalSpent(t.log(who), criticalAttack(l)!)).map((l) => l.id);

  test("damage that is a d20 and reads by its cut name as the attack spends the 20 and is none itself", () => {
    const t = new DiceTable();
    const attack = t.attack(P1);
    t.dice(P1, damage(attack, { rolls: [{ formula: "1d20", label: "Longsword", critical: true, type: "slashing" }] }), 20);
    assert.deepEqual(waiting(t, P1), []);
  });

  test("nor is such a damage where it was rolled plain, for a 20 let go: it waits for none and none can name it (A123-05)", () => {
    const t = new DiceTable();
    const attack = t.attack(P1);
    const plain = t.dice(P1, damage(attack, { rolls: [{ formula: "1d20", label: "Longsword" }] }), 20);
    assert.deepEqual([waiting(t, P1), waiting(t, DM)], [[], []]);
    assert.equal(t.hears(P1, damage(plain)), ATTACK_TOO_OLD);
  });

  test("an older damage rolled again leaves a newer 20 waiting, on every page", () => {
    const t = new DiceTable();
    t.dice(P1, damage(t.attack(P1)), 6);
    const newer = t.attack(P1);
    t.dice(P1, damage(), 6);
    assert.deepEqual(waiting(t, P1), [newer]);
  });
});

test("a stored roll keeps it on every replay, whatever the log holds by then, and it goes with its roll alone", () => {
  const t = new DiceTable();
  const attack = t.attack(P1);
  t.dice(P1, damage(attack), 6);
  let state = oneRollTable();
  t.stored.forEach(({ op, who }, i) => {
    const result = applyOp(state, op, who, env(i + 1));
    assert.ok(result.ok);
    state = result.state;
  });
  assert.deepEqual(state.log, t.state.log);
  const late = applyOp(oneRollTable(), t.stored[1]!.op, P1, env(1));
  assert.ok(late.ok);
  assert.equal(spentOn(late.state.log.at(-1)), undefined, "a roll whose attack is not there is a plain roll, and never a refusal");
  for (const spends of ["nope", "", 7]) assert.equal(clientOpSchema.safeParse({ t: "dice.roll", tag: "t", to: "all", rolls: [{ formula: "1d8" }], spends }).success, false);
});
