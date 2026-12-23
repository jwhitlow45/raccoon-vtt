import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveDiceOp, type DiceOp } from "#shared/dice/resolve.ts";
import type { DayUse, LimitedUse, RechargeUse, RegenerationUse, RestUse } from "#shared/dice/uses.ts";
import type { Actor, RoomState, Settled, TurnRecord, UseMark, Viewer } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { clientOpSchema, type ClientOp, type Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { DM, P1, actor, character, env, room, token } from "#shared/testutil.ts";
import {
  abilityHead,
  abilityOp,
  abilityState,
  answersFor,
  currentRecord,
  deathSaveResult,
  deathSaveWaits,
  deathSaveWords,
  LEGENDARY_ACTIONS,
  LEGENDARY_CARD_LINE,
  LEGENDARY_RESISTANCE,
  legendaryLabel,
  legendaryOffText,
  legendaryOp,
  legendaryText,
  listRollTrouble,
  markChips,
  openRecord,
  otherBackOp,
  otherHead,
  promptOp,
  promptsOf,
  rechargeResult,
  rechargeRollOp,
  rechargeWords,
  regeneratedWords,
  rowCount,
  regenerateOp,
  regenerationNote,
  regenerationWords,
  skippedWords,
  turnKey,
  turnParticipants,
  usesCount,
  usesPresence,
  usesRows,
  type ListRoll,
  type UseRow,
} from "./logic.ts";
import { promptId, turnId } from "./state.ts";
import { applyChanges, rekey, type Marks } from "./dismissals.ts";

// alerts.ts reads the parts gate, a .tsx module, so it loads after the register hooks.
const { combatAlerts } = await import("./alerts.ts");

/*
 * The combat uses' rules (docs/design/design-v1-combat-controls.md 4 to 6), on
 * fixtures and on rooms the real reducer moved through turn starts, so
 * what the cards read is what lane A's records write.
 */

const valid = (op: ClientOp) => {
  const parsed = clientOpSchema.safeParse(op);
  assert.ok(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues.slice(0, 2)));
};

const breath: RechargeUse = { kind: "recharge", key: "actions:fire-breath", name: "Fire Breath", section: "actions", min: 5 };
const phantasms: RestUse = { kind: "rest", key: "bonusActions:phantasms", name: "Phantasms", section: "bonusActions" };
const dominate: DayUse = { kind: "day", key: "actions:dominate-mind", name: "Dominate Mind", section: "actions", max: 2, short: false };
const regen: RegenerationUse = { kind: "regeneration", key: "traits:regeneration", name: "Regeneration", section: "traits", amount: 15, stops: ["acid", "fire"] };
const pounce = { kind: "legendary", key: "legendaryActions:pounce", name: "Pounce", section: "legendaryActions", cost: 1, once: false } as const;
const rays = { kind: "legendary", key: "legendaryActions:fiery-rays", name: "Fiery Rays", section: "legendaryActions", cost: 1, once: true } as const;
const wing = { kind: "legendary", key: "legendaryActions:wing-attack", name: "Wing Attack", section: "legendaryActions", cost: 2, once: false } as const;
const dragonUses: LimitedUse[] = [breath, pounce, rays, wing];
const legendary = { actionsMax: 3, actionsUsed: 0, resistMax: 3, resistUsed: 1 };
const breathMark: UseMark = { kind: "recharge", name: "Fire Breath", used: 1, max: 1, min: 5 };

const record = (overrides: Partial<TurnRecord> = {}): TurnRecord => ({ id: 7, entryId: "ed", round: 2, hp: 100, life: "alive", ...overrides });

describe("the turn record", () => {
  test("is current only while its row acts in its round", () => {
    const r = record();
    assert.equal(currentRecord({ activeEntryId: "ed", round: 2 }, { turnRecord: r }), r);
    assert.equal(currentRecord({ activeEntryId: "ed", round: 3 }, { turnRecord: r }), null);
    assert.equal(currentRecord({ activeEntryId: "et", round: 2 }, { turnRecord: r }), null);
    assert.equal(currentRecord(null, { turnRecord: r }), null);
    assert.equal(currentRecord({ activeEntryId: "ed", round: 2 }, {}), null);
  });

  test("an open roll settles a prompt only while it is open, else it stays manual", () => {
    const turn = { activeEntryId: "ed", round: 2 };
    const dying = { turnRecord: record({ life: "dying" }), life: "dying" as const };
    assert.equal(openRecord(turn, dying, "deathSave"), 7);
    assert.equal(openRecord(turn, { ...dying, life: "alive" }, "deathSave"), undefined, "healed meanwhile");
    assert.equal(openRecord(turn, { ...dying, turnRecord: record({ life: "dying", settled: { deathSave: { state: "done", total: 12, outcome: "success" } } }) }, "deathSave"), undefined);
    assert.equal(openRecord({ ...turn, round: 3 }, dying, "deathSave"), undefined);
    const due = { turnRecord: record({ due: [breath.key] }), life: "alive" as const, uses: { [breath.key]: breathMark } };
    assert.equal(openRecord(turn, due, `recharge:${breath.key}`), 7);
    assert.equal(openRecord(turn, { ...due, uses: {} }, `recharge:${breath.key}`), undefined, "marked ready meanwhile");
    assert.equal(openRecord(turn, { ...due, turnRecord: record() }, `recharge:${breath.key}`), undefined, "spent on its own turn, so not due");
  });

  test("while a turn change waits for its answer, an open roll answers pending in place of any record", () => {
    const turn = { activeEntryId: "ed", round: 2 };
    const dying = { turnRecord: record({ life: "dying" }), life: "dying" as const };
    const due = { turnRecord: record({ due: [breath.key] }), life: "alive" as const, uses: { [breath.key]: breathMark } };
    assert.equal(openRecord(turn, dying, "deathSave", true), "pending");
    assert.equal(openRecord(turn, due, `recharge:${breath.key}`, true), "pending");
    assert.equal(openRecord(turn, { ...dying, life: "alive" }, "deathSave", true), "pending", "even one that would be manual");
    assert.equal(openRecord(turn, dying, "deathSave", false), 7);
  });
});

describe("prompts from a record", () => {
  test("Regeneration is due below the maximum or not alive, and with the HP its trait needs", () => {
    const hp = { cur: 60, max: 94, temp: 0 };
    assert.ok(promptsOf({ record: record({ hp: 60 }), actor: { life: "alive", hp }, regeneration: regen }).regeneration);
    assert.equal(promptsOf({ record: record({ hp: 94 }), actor: { life: "alive", hp: { ...hp, cur: 94 } }, regeneration: regen }).regeneration, null, "unhurt");
    assert.ok(promptsOf({ record: record({ hp: 0, life: "dead" }), actor: { life: "dead", hp: { ...hp, cur: 0 } }, regeneration: regen }).regeneration, "a dead troll may get up");
    const oni = { ...regen, amount: 10, stops: [], minHp: 1 };
    assert.equal(promptsOf({ record: record({ hp: 0, life: "dying" }), actor: { life: "dying", hp }, regeneration: oni }).regeneration, null, "the oni's needs 1 HP");
    assert.ok(promptsOf({ record: record({ hp: 1 }), actor: { life: "alive", hp }, regeneration: oni }).regeneration);
    assert.equal(promptsOf({ record: record({ hp: 60 }), actor: { life: "alive", hp }, regeneration: null }).regeneration, null, "no trait, no card");
  });

  test("a death save is due while the record says dying and it still is, and stays once settled", () => {
    const hp = { cur: 0, max: 30, temp: 0 };
    assert.ok(promptsOf({ record: record({ life: "dying" }), actor: { life: "dying", hp }, regeneration: null }).deathSave);
    assert.equal(promptsOf({ record: record({ life: "dying" }), actor: { life: "alive", hp }, regeneration: null }).deathSave, null, "healed from another device");
    const settled = { state: "done", total: 20, outcome: "regain" } as const;
    assert.deepEqual(promptsOf({ record: record({ life: "dying", settled: { deathSave: settled } }), actor: { life: "alive", hp }, regeneration: null }).deathSave, { what: "deathSave", settled });
    assert.equal(promptsOf({ record: record({ life: "alive" }), actor: { life: "dying", hp }, regeneration: null }).deathSave, null, "a trap hit after the start is not this turn's prompt");
  });

  test("a recharge is due per key the record named, while its mark is there or once settled", () => {
    const hp = { cur: 10, max: 10, temp: 0 };
    const due = record({ due: [breath.key, "actions:gone"] });
    const prompts = promptsOf({ record: due, actor: { life: "alive", hp, uses: { [breath.key]: breathMark } }, regeneration: null });
    assert.deepEqual(prompts.recharges, [{ what: `recharge:${breath.key}`, key: breath.key, name: "Fire Breath", min: 5, settled: undefined }]);
    const rolled = promptsOf({ record: { ...due, settled: { [`recharge:${breath.key}`]: { state: "done", total: 6, outcome: "ready" } as Settled } }, actor: { life: "alive", hp, uses: {} }, regeneration: null });
    assert.equal(rolled.recharges.length, 1);
    assert.equal(rolled.recharges[0]!.settled?.total, 6);
    // Its mark went with the roll, so the block names it and gives its range.
    const named = promptsOf({ record: { ...due, settled: { [`recharge:${breath.key}`]: { state: "done", total: 6, outcome: "ready" } as Settled } }, actor: { life: "alive", hp, uses: {} }, regeneration: null, uses: [breath] });
    assert.deepEqual([named.recharges[0]!.name, named.recharges[0]!.min], ["Fire Breath", 5]);
  });

  test("a death save waits on an open Regeneration this device has not dismissed", () => {
    const open = { what: "regeneration" as const, use: regen, settled: undefined };
    assert.equal(deathSaveWaits(open, false), true);
    assert.equal(deathSaveWaits(open, true), false);
    assert.equal(deathSaveWaits({ ...open, settled: { state: "skipped" } }, false), false);
    assert.equal(deathSaveWaits(null, false), false);
  });
});

describe("the words", () => {
  test("Regeneration's by the record's life, and its advisory note", () => {
    assert.deepEqual(regenerationWords("Troll", 15, "alive", false), { text: "Troll regenerates 15 HP.", apply: true });
    assert.deepEqual(regenerationWords("Troll", 15, "dying", false), { text: "Troll is at 0 HP and regenerates 15 HP.", apply: true });
    assert.deepEqual(regenerationWords("Troll", 15, "dead", true), { text: "Troll regenerates 15 HP and gets up.", apply: true });
    assert.equal(regenerationWords("Troll", 15, "dead", false).apply, false);
    assert.equal(regenerationNote(["fire", "cold"], ["acid", "fire"]), "Recorded Fire damage may stop Regeneration.");
    assert.equal(regenerationNote(["fire", "acid"], ["acid", "fire"]), "Recorded Acid and Fire damage may stop Regeneration.");
    assert.equal(regenerationNote(["cold"], ["acid", "fire"]), null);
    assert.equal(regenerationNote(undefined, ["acid", "fire"]), null);
    assert.equal(regeneratedWords({ state: "done", total: 15 }), "Regenerated 15 HP.");
  });

  test("a death save's, from its stored outcome", () => {
    assert.equal(deathSaveWords("Thorn", { ok: 1, fail: 2 }), "Thorn is dying. Death save: 1 success, 2 failures.");
    assert.equal(deathSaveWords("Thorn", { ok: 0, fail: 1 }), "Thorn is dying. Death save: 0 successes, 1 failure.");
    assert.equal(deathSaveResult("Thorn", { state: "done", total: 14, outcome: "success" }), "Rolled 14: a success.");
    assert.equal(deathSaveResult("Thorn", { state: "done", total: 1, outcome: "twoFailures" }), "Rolled 1: two failures.");
    assert.equal(deathSaveResult("Thorn", { state: "done", total: 20, outcome: "regain" }), "Rolled 20: Thorn regains 1 HP.");
    assert.equal(deathSaveResult("Thorn", { state: "done", total: 6, outcome: "failure" }), "Rolled 6: a failure.");
  });

  test("a recharge's", () => {
    assert.equal(rechargeWords("Fire Breath", 5), "Fire Breath can recharge (5–6).");
    assert.equal(rechargeWords("Roar", 6), "Roar can recharge (6).");
    assert.equal(rechargeResult("Fire Breath", { state: "done", total: 5, outcome: "ready" }), "Rolled 5: Fire Breath is ready.");
    assert.equal(rechargeResult("Fire Breath", { state: "done", total: 2, outcome: "used" }), "Rolled 2: Fire Breath stays used.");
    assert.equal(rechargeResult("Fire Breath", { state: "done", outcome: "ready" }), "Fire Breath is ready.");
    assert.equal(skippedWords("regeneration", {}), "Regeneration skipped");
    assert.equal(skippedWords(`recharge:${breath.key}`, { [breath.key]: "Fire Breath" }), "Fire Breath recharge skipped");
  });
});

describe("the list", () => {
  const rowsOf = (form: "card" | "list", over: { uses?: Record<string, UseMark>; ownTurn?: boolean; legendary?: typeof legendary; list?: readonly LimitedUse[] | null; record?: TurnRecord | null } = {}) =>
    usesRows({ form, uses: over.list === undefined ? dragonUses : over.list, actor: { legendary: over.legendary ?? legendary, ...(over.uses ? { uses: over.uses } : {}) }, ownTurn: over.ownTurn ?? false, record: over.record ?? null });
  const legendaryRow = (rows: UseRow[]) => rows.find((r): r is Extract<UseRow, { kind: "legendary" }> => r.kind === "legendary")!;

  test("the off-turn list: Resistance, the legendary actions as buttons, then the abilities", () => {
    const rows = rowsOf("list");
    assert.deepEqual(
      rows.map((r) => r.kind),
      ["resist", "legendary", "ability"],
    );
    const la = legendaryRow(rows);
    assert.deepEqual(
      la.buttons.map((b) => [legendaryText(b), b.off]),
      [
        ["Pounce", null],
        ["Fiery Rays", null],
        ["Wing Attack (2)", null],
      ],
    );
    // The title says the name alone, as its pips show the count (docs/design/design-v1-monster-uses.md 3.1, D-261026-6).
    assert.equal(LEGENDARY_ACTIONS, "Legendary Actions");
    assert.deepEqual(rowCount(la), { left: 3, max: 3 });
    const resist = rows.find((r) => r.kind === "resist")!;
    assert.equal(LEGENDARY_RESISTANCE, "Legendary Resistance");
    assert.deepEqual(rowCount(resist), { left: 2, max: 3 });
    assert.equal(rowCount(rows.find((r) => r.kind === "ability")!), null, "a recharge says its state, not a count");
    assert.equal(legendaryLabel(la.buttons[1]!, 3), "Use Fiery Rays, Legendary Action, 3 left");
  });

  test("a once-marked action waits until its creature's next turn, a dear one needs its pips, and none goes on its own turn", () => {
    const marked = legendaryRow(rowsOf("list", { uses: { [rays.key]: { kind: "turn", name: "Fiery Rays", used: 1, max: 1 } }, legendary: { ...legendary, actionsUsed: 2 } }));
    assert.deepEqual(
      marked.buttons.map((b) => [b.name, b.off, legendaryOffText(b)]),
      [
        ["Pounce", null, null],
        ["Fiery Rays", "once", "Until the start of its next turn"],
        ["Wing Attack", "needs", "Needs 2"],
      ],
    );
    const own = legendaryRow(rowsOf("list", { ownTurn: true }));
    assert.ok(own.buttons.every((b) => b.off === "ownTurn" && legendaryOffText(b) === "After another creature's turn"));
  });

  test("counts set by hand with no block's actions: one plain button", () => {
    const la = legendaryRow(rowsOf("list", { list: [] }));
    assert.deepEqual(la.buttons, [{ name: "", cost: 1, once: false, off: null }]);
    assert.equal(legendaryText(la.buttons[0]!), "Spend a Legendary Action");
  });

  test("the card lists no legendary action buttons, and says the pips come after other creatures' turns", () => {
    const la = legendaryRow(rowsOf("card", { ownTurn: true }));
    assert.deepEqual(la.buttons, []);
    assert.deepEqual(rowCount(la), { left: 3, max: 3 });
    assert.equal(LEGENDARY_CARD_LINE, "After other creatures' turns");
  });

  test("an ability's line and state: ready, used, a roll's result, an X/Day count", () => {
    const ready = rowsOf("list").find((r) => r.kind === "ability")!;
    assert.ok(ready.kind === "ability");
    assert.equal(abilityHead(ready), "Fire Breath, Recharge 5–6");
    assert.equal(abilityState(ready), "Ready");
    const used = rowsOf("list", { uses: { [breath.key]: breathMark } }).find((r) => r.kind === "ability")!;
    assert.ok(used.kind === "ability");
    assert.equal(abilityState(used), "Used");
    const rolled = rowsOf("card", { uses: {}, record: record({ settled: { [`recharge:${breath.key}`]: { state: "done", total: 5, outcome: "ready" } as Settled } }) }).find((r) => r.kind === "ability")!;
    assert.ok(rolled.kind === "ability");
    assert.equal(abilityState(rolled), "Rolled 5: ready");
    const day = usesRows({ form: "list", uses: [dominate, phantasms], actor: { uses: { [dominate.key]: { kind: "day", name: "Dominate Mind", used: 1, max: 2 } } }, ownTurn: false, record: null });
    assert.deepEqual(
      day.map((r) => (r.kind === "ability" ? `${abilityHead(r)} | ${abilityState(r)} | ${JSON.stringify(rowCount(r))}` : r.kind)),
      ['Dominate Mind, 2/Day | null | {"left":1,"max":2}', "Phantasms, after a rest | Ready | null"],
    );
    // None left: no pip filled.
    const none = usesRows({ form: "list", uses: [dominate], actor: { uses: { [dominate.key]: { kind: "day", name: "Dominate Mind", used: 2, max: 2 } } }, ownTurn: false, record: null });
    assert.deepEqual(rowCount(none[0]!), { left: 0, max: 2 });
  });

  test("a recharge roll's words give way to the mark it no longer matches, in the list and on the card (CCB-ASTRA-01)", () => {
    const settled = (total: number, outcome: "ready" | "used") => record({ settled: { [`recharge:${breath.key}`]: { state: "done", total, outcome } as Settled } });
    const breathRow = (form: "card" | "list", uses: Record<string, UseMark>, r: TurnRecord | null) => rowsOf(form, { uses, record: r }).find((x): x is Extract<UseRow, { kind: "ability" }> => x.kind === "ability")!;
    for (const form of ["card", "list"] as const) {
      assert.equal(abilityState(breathRow(form, {}, settled(6, "ready"))), "Rolled 6: ready", form);
      assert.equal(abilityState(breathRow(form, { [breath.key]: breathMark }, settled(6, "ready"))), "Used", `${form}: spent again after a ready roll`);
      assert.equal(abilityState(breathRow(form, { [breath.key]: breathMark }, settled(2, "used"))), "Rolled 2: used", form);
      assert.equal(abilityState(breathRow(form, {}, settled(2, "used"))), "Ready", `${form}: Mark ready after a used roll`);
    }
    // The list's own Roll recharge, which no prompt holds.
    assert.equal(abilityState(breathRow("list", {}, null), 6), "Rolled 6: ready");
    assert.equal(abilityState(breathRow("list", { [breath.key]: breathMark }, null), 6), "Used", "a ready roll, then spent again");
    assert.equal(abilityState(breathRow("list", { [breath.key]: breathMark }, null), 4), "Rolled 4: used", "below Recharge 5");
    assert.equal(abilityState(breathRow("list", {}, null), 4), "Ready", "a used roll, then Mark ready");
    // A roll of its own after the prompt's: whichever still matches the mark speaks.
    assert.equal(abilityState(breathRow("list", {}, settled(2, "used")), 6), "Rolled 6: ready");
    assert.equal(abilityState(breathRow("list", { [breath.key]: breathMark }, settled(2, "used")), 6), "Rolled 2: used");
  });

  test("marks the block no longer lists show under their stored name in the list, never while it loads", () => {
    const uses = { "actions:frost-breath": { kind: "recharge", name: "Frost Breath", used: 1, max: 1, min: 5 } as UseMark, [breath.key]: breathMark };
    const other = rowsOf("list", { uses }).filter((r) => r.kind === "other");
    assert.deepEqual(
      other.map((r) => (r.kind === "other" ? otherHead(r.mark) : "")),
      ["Frost Breath, used"],
    );
    assert.deepEqual(rowsOf("list", { uses, list: null }).filter((r) => r.kind === "other"), []);
    assert.deepEqual(rowsOf("card", { uses }).filter((r) => r.kind === "other"), []);
    // A mark of another kind under a listed key is from a block edited since (3.2).
    const changed = rowsOf("list", { uses: { [breath.key]: { kind: "day", name: "Fire Breath", used: 1, max: 3 } } });
    assert.ok(changed.some((r) => r.kind === "other" && r.key === breath.key));
    const still = changed.find((r) => r.kind === "ability");
    assert.ok(still?.kind === "ability");
    assert.equal(abilityState(still), "Ready", "the block's own recharge reads ready, the old mark aside");
    assert.equal(otherHead({ kind: "day", name: "Dominate Mind", used: 1, max: 2 }), "Dominate Mind, 1 of 2 used");
  });

  test("Regeneration is a line in the list, and skipped prompts are rows of the card and the list with Reopen while their record is current (D-261024-40)", () => {
    assert.ok(usesRows({ form: "list", uses: [regen], actor: {}, ownTurn: false, record: null }).some((r) => r.kind === "regeneration"));
    const skipped = record({ settled: { regeneration: { state: "skipped" }, deathSave: { state: "done", total: 3, outcome: "failure" } } });
    const card = usesRows({ form: "card", uses: [regen], actor: {}, ownTurn: true, record: skipped });
    assert.deepEqual(card, [{ kind: "skipped", what: "regeneration", text: "Regeneration skipped" }]);
    const list = usesRows({ form: "list", uses: [regen], actor: {}, ownTurn: false, record: skipped });
    assert.deepEqual(list, [{ kind: "regeneration", amount: 15 }, { kind: "skipped", what: "regeneration", text: "Regeneration skipped" }]);
    assert.deepEqual(usesRows({ form: "list", uses: [regen], actor: {}, ownTurn: false, record: null }), [{ kind: "regeneration", amount: 15 }], "no current record, no skipped row");
  });

  test("the folded row counts what the viewer can act on, and class resources", () => {
    assert.equal(usesCount(rowsOf("card"), undefined), 3);
    assert.equal(usesCount(rowsOf("card", { record: record({ settled: { regeneration: { state: "skipped" } } }) }), undefined), 3, "a skipped prompt is no use");
    assert.equal(usesCount(usesRows({ form: "list", uses: [regen], actor: {}, ownTurn: false, record: null }), undefined), 0, "nor is Regeneration's line");
    assert.equal(usesCount([], [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "shortOne" }]), 1);
  });

  test("class resources hidden on this device count for nothing, the block's uses still counting (docs/design/design-v1-features.md 3, D-261127-394)", () => {
    const hidden = new Set(["classResources"] as const);
    assert.equal(usesCount([], [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "shortOne" }], 0, hidden), 0);
    assert.equal(usesCount(rowsOf("card"), [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "shortOne" }], 0, hidden), 3);
    assert.equal(usesPresence({ actor: {}, resources: [{}], uses: [], loading: false, record: null, hidden }), "no", "no Uses opens on resources alone");
    assert.equal(usesPresence({ actor: {}, resources: [{}], uses: [breath], loading: false, record: null, hidden }), "yes", "its other uses still open it");
  });

  test("spell slots hidden on this device count for nothing, so a caster with only slots opens no Uses and gets no turn card (docs/design/design-v1-features.md 3)", () => {
    const hidden = new Set(["spellSlots"] as const);
    const rage = [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "shortOne" as const }];
    assert.equal(usesCount([], undefined, 2), 2, "shown, the slot group and Pact count one each");
    assert.equal(usesCount([], undefined, 2, hidden), 0);
    assert.equal(usesCount(rowsOf("card"), rage, 2, hidden), 4, "the block's uses and the class resources still count");
    assert.equal(usesPresence({ actor: {}, resources: undefined, slots: 1, uses: [], loading: false, record: null }), "yes");
    assert.equal(usesPresence({ actor: {}, resources: undefined, slots: 1, uses: [], loading: false, record: null, hidden }), "no", "no Uses opens on slots alone");
    assert.equal(usesPresence({ actor: {}, resources: [{}], slots: 1, uses: [], loading: false, record: null, hidden }), "yes", "its class resources still open it");
    const both = new Set(["spellSlots", "classResources"] as const);
    assert.equal(usesPresence({ actor: {}, resources: [{}], slots: 1, uses: [], loading: false, record: null, hidden: both }), "no");
  });

  test("the DM's chips: three at most, X/Day as left over the most", () => {
    assert.deepEqual(markChips(undefined), { chips: [], more: 0 });
    const marks: Record<string, UseMark> = {
      "a:a": { kind: "recharge", name: "Fire Breath", used: 1, max: 1, min: 5 },
      "a:b": { kind: "day", name: "Dominate Mind", used: 1, max: 2 },
      "a:c": { kind: "rest", name: "Phantasms", used: 1, max: 1 },
      "a:d": { kind: "turn", name: "Fiery Rays", used: 1, max: 1 },
      "a:e": { kind: "day", name: "Scare", used: 1, max: 1 },
    };
    assert.deepEqual(markChips(marks), {
      chips: [
        { key: "a:a", text: "Fire Breath used" },
        { key: "a:b", text: "Dominate Mind 1/2" },
        { key: "a:c", text: "Phantasms used" },
      ],
      more: 2,
    });
  });

  test("two sections' abilities of one name make two chips, each under its own key (CCB-OPUS-10)", () => {
    const marks: Record<string, UseMark> = { "actions:fire-breath": breathMark, "bonusActions:fire-breath": breathMark };
    const { chips } = markChips(marks);
    assert.deepEqual(
      chips.map((c) => c.text),
      ["Fire Breath used", "Fire Breath used"],
    );
    assert.equal(new Set(chips.map((c) => c.key)).size, 2);
  });

  test("a creature shows Uses at once with counts, marks or resources, holds it while its block loads, and drops it with none", () => {
    assert.equal(usesPresence({ actor: { legendary }, resources: undefined, uses: null, loading: true, record: null }), "yes");
    assert.equal(usesPresence({ actor: { uses: { a: breathMark } }, resources: undefined, uses: null, loading: true, record: null }), "yes");
    assert.equal(usesPresence({ actor: {}, resources: [{}], uses: [], loading: false, record: null }), "yes");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: null, loading: true, record: null }), "loading");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: [], loading: false, record: null }), "no");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: [breath], loading: false, record: null }), "yes");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: null, loading: false, record: null }), "no", "failed");
  });

  test("a creature whose only row is a skipped prompt of its current record shows Uses, held or not by its block (D-261024-40)", () => {
    const skipped = record({ settled: { deathSave: { state: "skipped" } } });
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: [], loading: false, record: skipped }), "yes");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: null, loading: true, record: skipped }), "yes", "while its block loads");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: [], loading: false, record: record({ settled: { deathSave: { state: "done", total: 12, outcome: "success" } } }) }), "no", "a settled prompt is no row");
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: [], loading: false, record: null }), "no");
  });

  test("a creature shows Uses only where its list has a row: legendary actions the block prints need counts to stand (CCB-OPUS-5)", () => {
    const drake: LimitedUse[] = [pounce, wing];
    const none = { actionsMax: 0, actionsUsed: 0, resistMax: 0, resistUsed: 0 };
    assert.equal(usesRows({ form: "list", uses: drake, actor: {}, ownTurn: false, record: null }).length, 0);
    assert.equal(usesPresence({ actor: {}, resources: undefined, uses: drake, loading: false, record: null }), "no");
    assert.equal(usesPresence({ actor: { legendary: none }, resources: undefined, uses: drake, loading: false, record: null }), "no", "counts of 0 draw no pips");
    assert.equal(usesPresence({ actor: { legendary: none }, resources: undefined, uses: null, loading: true, record: null }), "loading");
    assert.equal(usesPresence({ actor: { legendary: { ...none, actionsMax: 2 } }, resources: undefined, uses: drake, loading: false, record: null }), "yes");
    // What stays: class resources, a mark the block no longer lists, and a mark waiting for its block in the loading line.
    assert.equal(usesPresence({ actor: {}, resources: [{}], uses: drake, loading: false, record: null }), "yes");
    assert.equal(usesPresence({ actor: { uses: { "actions:frost-breath": breathMark } }, resources: undefined, uses: drake, loading: false, record: null }), "yes");
    assert.equal(usesPresence({ actor: { uses: { "actions:frost-breath": breathMark } }, resources: undefined, uses: null, loading: false, record: null }), "yes", "a failed block keeps its marks' place for the failure line");
  });
});

describe("the ops each button sends, as the protocol takes them", () => {
  const target = { tokenId: "dragon" };
  test("every kind", () => {
    for (const b of [{ key: rays.key, name: "Fiery Rays", cost: 1, once: true, off: null }, { key: wing.key, name: "Wing Attack", cost: 2, once: false, off: null }, { name: "", cost: 1, once: false, off: null }] as const) valid(legendaryOp(target, b));
    assert.deepEqual(legendaryOp(target, { key: rays.key, name: "Fiery Rays", cost: 1, once: true, off: null }), { t: "actor.use", target, use: { kind: "legendary", cost: 1, key: rays.key, name: "Fiery Rays", once: true } });
    for (const use of [breath, phantasms, dominate, { ...dominate, short: true }]) {
      valid(abilityOp(target, use));
      valid(abilityOp(target, use, { back: true }));
      valid(abilityOp(target, use, { ifReady: true, quiet: true }));
    }
    assert.equal("ifReady" in (abilityOp(target, breath, { back: true, ifReady: true }) as { use: object }).use, false, "a give back is never the Dice panel's mark");
    for (const mark of [breathMark, { kind: "rest", name: "Phantasms", used: 1, max: 1 }, { kind: "day", name: "Scare", used: 1, max: 3, short: true }, { kind: "turn", name: "Fiery Rays", used: 1, max: 1 }] as UseMark[]) valid(otherBackOp(target, "actions:x", mark));
    valid(rechargeRollOp("t1", target, breath, 7));
    valid(rechargeRollOp("t1", target, breath, undefined));
    valid(promptOp(target, 7, "regeneration", "skipped"));
    valid(promptOp(target, 7, `recharge:${breath.key}`, "open"));
    valid(regenerateOp(target, regen, 7));
  });
});

/** Rows: Dragon 20, Thorn 15 (dying), Troll 12, Bree 10 riding the warhorse. The warhorse's row marks time on Bree's turn. */
function table(): RoomState {
  const state = room({
    tokens: {
      dragon: token("dragon", { name: "Adult Red Dragon", actor: { inline: actor({ hp: { cur: 200, max: 256, temp: 0 }, legendary: { actionsMax: 3, actionsUsed: 0, resistMax: 3, resistUsed: 0 }, uses: { [breath.key]: breathMark } }) } }),
      thorn: token("thorn", { kind: "pc", name: "Thorn", x: 10, y: 10, actor: { ref: "thorn" } }),
      troll: token("troll", { name: "Troll", x: 14, y: 10, actor: { inline: actor({ hp: { cur: 40, max: 94, temp: 0 }, hurt: ["fire"] }) } }),
      goblin: token("goblin", { name: "Goblin", x: 16, y: 10 }),
    },
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"], actor: actor({ hp: { cur: 0, max: 30, temp: 0 }, life: "dying", deathSaves: { ok: 1, fail: 0 } }) }) },
  });
  state.meta.settings = { ...state.meta.settings, monstersDieAtZero: false };
  return state;
}

function fight() {
  let state = table();
  let seq = 0;
  const f = {
    get state() {
      return state;
    },
    /** The acting row, read afresh, so a loop that waits on it reads each turn. */
    active(): string | null {
      return state.encounter?.activeEntryId ?? null;
    },
    run(op: Op, who: Viewer = DM) {
      seq++;
      const r = applyOp(state, op, who, env(seq));
      assert.ok(r.ok, `${op.t}: ${r.ok ? "" : r.message}`);
      state = r.state;
      return f;
    },
    roll(op: DiceOp, face: number, who: Viewer = DM) {
      const permitted = canApply(op, who, state, { canUseAsset: () => true });
      assert.ok(permitted.ok, permitted.ok ? "" : permitted.message);
      const resolved = resolveDiceOp(op, state, { draw: () => face, batch: "AbCdEfGhIjKlMnOp" });
      assert.ok(resolved.ok);
      return f.run(resolved.op, who);
    },
    of(id: string): Actor {
      const t = state.tokens[id]!;
      return "inline" in t.actor ? t.actor.inline : state.characters[t.actor.ref]!.actor;
    },
  };
  f.run({
    t: "encounter.start",
    entries: [
      { id: "ed", tokenId: "dragon", value: 20 },
      { id: "et", tokenId: "thorn", value: 15 },
      { id: "er", tokenId: "troll", value: 12 },
      { id: "eg", tokenId: "goblin", value: 5 },
    ],
  });
  return f;
}

const dmYou = { role: "dm" as const, memberId: "dm1" };
const patYou = { role: "player" as const, memberId: "p1" };

function cards(state: RoomState, you: typeof dmYou | typeof patYou, uses: (holder: string) => readonly LimitedUse[] | null = () => [], dismissed: ReadonlyMap<string, string> = new Map()) {
  const participants = turnParticipants(state, new Map()).filter((p) => answersFor(state, you, p.target) || (you.role === "dm" && p.record?.life === "dying"));
  return combatAlerts({ labels: new Map(), view: state, you, participants, uses: participants.map((p) => uses(p.holder)), loading: false, failed: false, dismissed });
}

describe("the cards of a turn, from what the reducer wrote at its start", () => {
  test("the dragon's turn: its recharge card and its turn card, the DM's alone", () => {
    const f = fight();
    while (f.active() !== "ed") f.run({ t: "encounter.next" });
    f.run({ t: "encounter.next" }).run({ t: "encounter.prev" });
    // A start that saw the breath spent: the turn record names it due.
    f.run({ t: "encounter.next" });
    while (f.active() !== "ed") f.run({ t: "encounter.next" });
    const dm = cards(f.state, dmYou, (h) => (h === "t:dragon" ? dragonUses : []));
    assert.deepEqual(
      dm.recharges.map((c) => [c.participant.name, c.prompt.name, c.prompt.min]),
      [["Adult Red Dragon", "Fire Breath", 5]],
    );
    assert.ok(dm.turn);
    assert.equal(dm.turn.name, "Adult Red Dragon");
    assert.equal(dm.turn.count, 3);
    assert.equal(dm.turn.id, turnId("ed", f.state.encounter!.round));
    const pat = cards(f.state, patYou);
    assert.deepEqual([pat.recharges, pat.turn], [[], null], "a player answers for none of it");
    // Dismissed here, the card stays away for this turn, and the DM's other device still shows it.
    const gone = cards(f.state, dmYou, (h) => (h === "t:dragon" ? dragonUses : []), new Map([[dm.recharges[0]!.id, dm.recharges[0]!.mark], [dm.turn.id, "turn"]]));
    assert.deepEqual([gone.recharges, gone.turn], [[], null]);
  });

  test("the recharge roll settles the card for every device, and a roll after Next is refused", () => {
    const f = fight();
    while (f.active() !== "ed" || !f.of("dragon").turnRecord?.due) f.run({ t: "encounter.next" });
    const id = f.of("dragon").turnRecord!.id;
    const op = rechargeRollOp("r1", { tokenId: "dragon" }, breath, openRecord(f.state.encounter, f.of("dragon"), `recharge:${breath.key}`));
    assert.equal(op.record, id);
    f.roll(op, 6);
    const after = cards(f.state, dmYou, (h) => (h === "t:dragon" ? dragonUses : []));
    assert.deepEqual(after.recharges[0]!.prompt.settled, { state: "done", total: 6, outcome: "ready" });
    assert.equal(rechargeResult("Fire Breath", after.recharges[0]!.prompt.settled!), "Rolled 6: Fire Breath is ready.");
    assert.equal(openRecord(f.state.encounter, f.of("dragon"), `recharge:${breath.key}`), undefined, "settled, the Dice panel's roll is manual again");
  });

  test("after the prompt's roll, a spend or Mark ready changes the line's words, and the card keeps the roll's answer (CCB-ASTRA-01)", () => {
    const breathLine = (f: ReturnType<typeof fight>, form: "card" | "list") => {
      const rows = usesRows({ form, uses: dragonUses, actor: f.of("dragon"), ownTurn: form === "card", record: currentRecord(f.state.encounter, f.of("dragon")) });
      const row = rows.find((r): r is Extract<UseRow, { kind: "ability" }> => r.kind === "ability")!;
      return abilityState(row);
    };
    const promptRoll = (face: number) => {
      const f = fight();
      while (f.active() !== "ed" || !f.of("dragon").turnRecord?.due) f.run({ t: "encounter.next" });
      return f.roll(rechargeRollOp("r1", { tokenId: "dragon" }, breath, openRecord(f.state.encounter, f.of("dragon"), `recharge:${breath.key}`)), face);
    };
    const ready = promptRoll(6);
    assert.deepEqual([breathLine(ready, "card"), breathLine(ready, "list")], ["Rolled 6: ready", "Rolled 6: ready"]);
    ready.run(abilityOp({ tokenId: "dragon" }, breath));
    assert.deepEqual([breathLine(ready, "card"), breathLine(ready, "list")], ["Used", "Used"]);
    const card = cards(ready.state, dmYou, (h) => (h === "t:dragon" ? dragonUses : []));
    assert.equal(rechargeResult("Fire Breath", card.recharges[0]!.prompt.settled!), "Rolled 6: Fire Breath is ready.", "the prompt's card keeps its answer");
    const used = promptRoll(2);
    assert.deepEqual([breathLine(used, "card"), breathLine(used, "list")], ["Rolled 2: used", "Rolled 2: used"]);
    used.run(abilityOp({ tokenId: "dragon" }, breath, { back: true }));
    assert.deepEqual([breathLine(used, "card"), breathLine(used, "list")], ["Ready", "Ready"]);
  });

  test("Thorn's turn: his death save card for Pat and for the DM, settled by the first roll, Skip to the turn card", () => {
    const f = fight();
    while (f.active() !== "et") f.run({ t: "encounter.next" });
    const pat = cards(f.state, patYou);
    assert.equal(pat.deathSaves.length, 1);
    assert.equal(pat.deathSaves[0]!.waits, false);
    assert.equal(cards(f.state, dmYou).deathSaves.length, 1, "the DM also gets a player's character's death save card");
    const recordId = f.of("thorn").turnRecord!.id;
    f.roll({ t: "actor.deathRoll", tag: "d1", target: { tokenId: "thorn" }, record: openRecord(f.state.encounter, f.of("thorn"), "deathSave") }, 20, P1);
    const settled = cards(f.state, patYou).deathSaves[0]!;
    assert.equal(deathSaveResult("Thorn", settled.prompt.settled!), "Rolled 20: Thorn regains 1 HP.");
    assert.equal(settled.record, recordId);
    assert.equal(settled.id, promptId("c:thorn", recordId, "deathSave"));
  });

  test("the DM's card of a player's dying character is its death save alone: its other prompts and its uses are its players'", () => {
    const f = fight();
    const state = f.state;
    state.characters.thorn = { ...state.characters.thorn!, resources: [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "shortOne" }], actor: { ...state.characters.thorn!.actor, uses: { [breath.key]: breathMark } } };
    while (f.active() !== "et") f.run({ t: "encounter.next" });
    const shape = (who: typeof dmYou | typeof patYou) => {
      const c = cards(f.state, who, (h) => (h === "c:thorn" ? [regen, breath] : []));
      return [c.deathSaves.length, c.regenerations.length, c.recharges.length, c.turn?.blocks.length ?? 0];
    };
    assert.deepEqual(shape(patYou), [1, 1, 1, 1]);
    assert.deepEqual(shape(dmYou), [1, 0, 0, 0]);
  });

  test("a skipped death save leaves its card for the turn card's Reopen row", () => {
    const f = fight();
    while (f.active() !== "et") f.run({ t: "encounter.next" });
    const recordId = f.of("thorn").turnRecord!.id;
    f.run(promptOp({ tokenId: "thorn" }, recordId, "deathSave", "skipped") as Op, P1);
    const pat = cards(f.state, patYou);
    assert.deepEqual(pat.deathSaves, []);
    assert.ok(pat.turn);
    const block = pat.turn.blocks[0]!;
    const rows = usesRows({ form: "card", uses: block.uses, actor: f.of("thorn"), ownTurn: true, record: block.participant.record });
    assert.deepEqual(rows, [{ kind: "skipped", what: "deathSave", text: "Death save skipped" }]);
    f.run(promptOp({ tokenId: "thorn" }, recordId, "deathSave", "open") as Op, P1);
    assert.equal(cards(f.state, patYou).deathSaves.length, 1, "Reopen brings the card back");
  });

  test("the troll's Regeneration card notes the Fire it took, Apply settles it, and the death save waits on it while open", () => {
    const f = fight();
    f.run({ t: "actor.hp", target: { tokenId: "troll" }, change: { kind: "set", cur: 0 } });
    while (f.active() !== "er") f.run({ t: "encounter.next" });
    const dm = cards(f.state, dmYou, (h) => (h === "t:troll" ? [regen] : []));
    assert.equal(dm.regenerations.length, 1);
    const card = dm.regenerations[0]!;
    assert.equal(regenerationNote(card.participant.record?.took, regen.stops), "Recorded Fire damage may stop Regeneration.");
    assert.equal(regenerationWords("Troll", 15, card.participant.record!.life, dm.revives).text, "Troll is at 0 HP and regenerates 15 HP.");
    assert.equal(dm.deathSaves[0]?.waits, true, "the troll's death save waits for its Regeneration");
    const waitsGone = cards(f.state, dmYou, (h) => (h === "t:troll" ? [regen] : []), new Map([[card.id, card.mark]]));
    assert.equal(waitsGone.deathSaves[0]?.waits, false, "dismissed here, the death save no longer waits here");
    f.run(regenerateOp({ tokenId: "troll" }, regen, card.record) as Op);
    assert.equal(f.of("troll").hp.cur, 15);
    const after = cards(f.state, dmYou, (h) => (h === "t:troll" ? [regen] : []));
    assert.equal(regeneratedWords(after.regenerations[0]!.prompt.settled!), "Regenerated 15 HP.");
  });

  test("a dying goblin's skipped death save: Uses with Reopen in the list while its turn lasts, none after Next (D-261024-40)", () => {
    const f = fight();
    f.run({ t: "actor.hp", target: { tokenId: "goblin" }, change: { kind: "set", cur: 0 } });
    assert.equal(f.of("goblin").life, "dying");
    while (f.active() !== "eg") f.run({ t: "encounter.next" });
    const now = () => currentRecord(f.state.encounter, f.of("goblin"));
    const list = () => usesRows({ form: "list", uses: [], actor: f.of("goblin"), ownTurn: false, record: now() });
    const presence = () => usesPresence({ actor: f.of("goblin"), resources: undefined, uses: [], loading: false, record: now() });
    assert.equal(presence(), "no", "its death save is a card, not a use");
    f.run(promptOp({ tokenId: "goblin" }, now()!.id, "deathSave", "skipped") as Op);
    assert.deepEqual(list(), [{ kind: "skipped", what: "deathSave", text: "Death save skipped" }]);
    assert.equal(presence(), "yes");
    f.run({ t: "encounter.next" });
    assert.equal(now(), null, "its record is no longer current");
    assert.deepEqual(list(), []);
    assert.equal(presence(), "no");
  });

  /** The cards one device draws with what it kept, after the rekey its draw makes (dismissals.ts). */
  function drawWith(state: RoomState, kept: Marks): { alerts: ReturnType<typeof cards>; kept: Marks } {
    const uses = (h: string) => (h === "t:dragon" ? dragonUses : h === "t:troll" ? [regen] : []);
    const next = applyChanges(kept, rekey(kept, cards(state, dmYou, uses, kept).drawn));
    return { alerts: cards(state, dmYou, uses, next), kept: next };
  }

  /** The prompt as an undo leaves it: the record without its result. */
  function undone(state: RoomState, tokenId: string, what: string): RoomState {
    const next = structuredClone(state);
    const t = next.tokens[tokenId]!;
    const a = "inline" in t.actor ? t.actor.inline : next.characters[t.actor.ref]!.actor;
    delete (a.turnRecord!.settled as Record<string, unknown>)[what];
    return next;
  }

  test("dismissed while open, a recharge and Regeneration stay away through their result, and the prompt an undo reopens shows (D-261222-024, D-261222-026)", () => {
    const f = fight();
    while (f.active() !== "ed" || !f.of("dragon").turnRecord?.due) f.run({ t: "encounter.next" });
    let { alerts, kept } = drawWith(f.state, new Map());
    const card = alerts.recharges[0]!;
    assert.equal(card.mark, "open");
    kept = applyChanges(kept, [[card.id, card.mark]]);
    // A 2 keeps the breath used, so its mark stays for the undo to reopen.
    f.roll(rechargeRollOp("r1", { tokenId: "dragon" }, breath, card.record), 2);
    ({ alerts, kept } = drawWith(f.state, kept));
    assert.deepEqual(alerts.recharges, [], "the result stays away");
    assert.notEqual(kept.get(card.id), "open", "the key moved on to the result");
    const reopened = undone(f.state, "dragon", `recharge:${breath.key}`);
    ({ alerts, kept } = drawWith(reopened, kept));
    assert.deepEqual(alerts.recharges.map((c) => [c.id, c.mark]), [[card.id, "open"]], "the reopened prompt shows");
    assert.equal(kept.has(card.id), false);

    const t = fight();
    t.run({ t: "actor.hp", target: { tokenId: "troll" }, change: { kind: "set", cur: 0 } });
    while (t.active() !== "er") t.run({ t: "encounter.next" });
    ({ alerts, kept } = drawWith(t.state, new Map()));
    const regenCard = alerts.regenerations[0]!;
    kept = applyChanges(kept, [[regenCard.id, regenCard.mark]]);
    ({ alerts, kept } = drawWith(t.state, kept));
    assert.equal(alerts.deathSaves[0]?.waits, false, "a dismissed Regeneration holds no death save");
    t.run(regenerateOp({ tokenId: "troll" }, regen, regenCard.record) as Op);
    ({ alerts, kept } = drawWith(t.state, kept));
    assert.deepEqual(alerts.regenerations, []);
    ({ alerts, kept } = drawWith(undone(t.state, "troll", "regeneration"), kept));
    assert.equal(alerts.regenerations.length, 1, "the reopened Regeneration shows");
  });

  test("a death save: Dismiss while open, then its result shows with Done. Done hides it through Previous and back, and an undo reopens it", () => {
    const f = fight();
    while (f.active() !== "et") f.run({ t: "encounter.next" });
    let { alerts, kept } = drawWith(f.state, new Map());
    const open = alerts.deathSaves[0]!;
    kept = applyChanges(kept, [[open.id, open.mark]]);
    ({ alerts, kept } = drawWith(f.state, kept));
    assert.deepEqual(alerts.deathSaves, []);
    const settled = structuredClone(f.state);
    settled.characters.thorn!.actor.turnRecord!.settled = { deathSave: { state: "done", total: 20, outcome: "regain" } };
    ({ alerts, kept } = drawWith(settled, kept));
    const result = alerts.deathSaves[0]!;
    assert.equal(result.id, open.id, "the same card, so it never remounts");
    assert.notEqual(result.mark, "open");
    kept = applyChanges(kept, [[result.id, result.mark]]);
    ({ alerts, kept } = drawWith(settled, kept));
    assert.deepEqual(alerts.deathSaves, [], "Done hides it");
    ({ alerts, kept } = drawWith(undone(settled, "thorn", "deathSave"), kept));
    assert.equal(alerts.deathSaves.length, 1, "the undo reopens it");
  });

  test("Previous to an earlier turn keeps its record's id and results, so its dismissed cards stay as they were left", () => {
    const f = fight();
    while (f.active() !== "ed" || !f.of("dragon").turnRecord?.due) f.run({ t: "encounter.next" });
    let { alerts, kept } = drawWith(f.state, new Map());
    const card = alerts.recharges[0]!;
    kept = applyChanges(kept, [[card.id, card.mark], [alerts.turn!.id, "turn"]]);
    f.run({ t: "encounter.next" });
    ({ kept } = drawWith(f.state, kept));
    f.run({ t: "encounter.prev" });
    ({ alerts, kept } = drawWith(f.state, kept));
    assert.equal(f.of("dragon").turnRecord?.id, card.record);
    assert.deepEqual([alerts.recharges, alerts.turn], [[], null]);
  });

  test("a healthy goblin's turn brings no card", () => {
    const f = fight();
    while (f.active() !== "eg") f.run({ t: "encounter.next" });
    const dm = cards(f.state, dmYou);
    assert.deepEqual([dm.regenerations, dm.deathSaves, dm.recharges, dm.turn], [[], [], [], null]);
  });

  test("a use spent from the list moves the counts the turn card and the row read, and once marks wait for the dragon's turn", () => {
    const f = fight();
    while (f.active() !== "et") f.run({ t: "encounter.next" });
    f.run(legendaryOp({ tokenId: "dragon" }, { key: rays.key, name: rays.name, cost: 1, once: true, off: null }) as Op);
    const la = usesRows({ form: "list", uses: dragonUses, actor: f.of("dragon"), ownTurn: false, record: null }).find((r) => r.kind === "legendary");
    assert.ok(la?.kind === "legendary");
    assert.equal(la.left, 2);
    assert.equal(la.buttons.find((b) => b.key === rays.key)?.off, "once");
    while (f.active() !== "ed") f.run({ t: "encounter.next" });
    const fresh = usesRows({ form: "list", uses: dragonUses, actor: f.of("dragon"), ownTurn: false, record: null }).find((r) => r.kind === "legendary");
    assert.ok(fresh?.kind === "legendary");
    assert.equal(fresh.left, 3, "its pips refill at its turn start");
    assert.equal(fresh.buttons.find((b) => b.key === rays.key)?.off, null);
  });

  test("the turn's creatures: the landing row's own, record or not, then others by their record, and a row that marks time starts none of its own", () => {
    const f = fight();
    while (f.active() !== "eg") f.run({ t: "encounter.next" });
    assert.deepEqual(
      turnParticipants(f.state, new Map()).map((p) => [p.holder, p.landing, p.record !== null]),
      [["t:goblin", true, false]],
    );
    const marked = { ...f.state, encounter: { ...f.state.encounter!, entries: f.state.encounter!.entries.map((e) => (e.id === "eg" ? { ...e, markRound: f.state.encounter!.round } : e)) } };
    assert.deepEqual(turnParticipants(marked, new Map()), []);
    // Another holder with a current record joins after the landing row's, sorted by holder.
    const ridden = structuredClone(f.state);
    (ridden.tokens.troll!.actor as { inline: Actor }).inline.turnRecord = { id: 99, entryId: "eg", round: ridden.encounter!.round, hp: 40, life: "alive" };
    (ridden.tokens.dragon!.actor as { inline: Actor }).inline.turnRecord = { id: 99, entryId: "eg", round: ridden.encounter!.round, hp: 200, life: "alive" };
    ridden.characters.thorn!.actor.turnRecord = { id: 99, entryId: "eg", round: ridden.encounter!.round, hp: 0, life: "dying" };
    ridden.tokens.ant = token("ant", { name: "Giant Ant", actor: { inline: actor({ turnRecord: { id: 99, entryId: "eg", round: ridden.encounter!.round, hp: 20, life: "alive" } }) } });
    assert.deepEqual(
      turnParticipants(ridden, new Map()).map((p) => p.holder),
      ["t:goblin", "c:thorn", "t:ant", "t:dragon", "t:troll"],
    );
    // A character's own token that does not say whose it is stands for it, so its card acts as the creature the table sees.
    const target = () => turnParticipants(ridden, new Map()).find((p) => p.holder === "c:thorn")?.target;
    assert.deepEqual(target(), { characterId: "thorn" });
    ridden.tokens.thorn!.nameHidden = true;
    assert.deepEqual(target(), { tokenId: "thorn" });
    ridden.tokens.thorn!.nameHidden = false;
    assert.equal(answersFor(ridden, patYou, { tokenId: "troll" }), false);
    assert.equal(answersFor(ridden, patYou, { tokenId: "thorn" }), true);
    assert.equal(answersFor(ridden, dmYou, { tokenId: "thorn" }), false);
    assert.equal(answersFor(ridden, dmYou, { tokenId: "troll" }), true);
  });
});

describe("the list's trouble line: the newest failure of its own rolls, on the turn they were sent (CCB-ASTRA-06, CCB-OPUS-12)", () => {
  const T1 = "e1|1|7";
  const T2 = "e2|1|8";
  // uuidv7 tags, in the order they were rolled.
  const A = "0190a000-0000-7000-8000-00000000000a";
  const B = "0190a000-0001-7000-8000-00000000000b";
  const rows = ["t:dragon|actions:fire-breath|recharge", "t:dragon|actions:frost-breath|recharge"] as const;
  const none: ReadonlySet<string> = new Set();

  /** The list over two recharges, A's roll on the first row and B's on the second, with what each receipt says. */
  function line(input: { answers: Record<string, string | null>; turn: string | null; rolled?: (string | null)[]; silenced?: string[]; seen?: string[]; opened?: { seen?: string[]; failed?: string[] } }) {
    const turns = input.rolled ?? [T1, T1];
    const rolls: Record<string, ListRoll> = { [rows[0]]: { tag: A, turn: turns[0] ?? null }, [rows[1]]: { tag: B, turn: turns[1] ?? null } };
    return listRollTrouble({
      rows,
      rolls,
      newest: { [rows[0]]: A, [rows[1]]: B },
      turn: input.turn,
      trouble: (tag) => input.answers[tag] ?? null,
      silenced: new Set(input.silenced),
      seen: new Set(input.seen),
      opened: { seen: new Set(input.opened?.seen), failed: new Set(input.opened?.failed) },
    });
  }

  test("A refused, then B refused or unknown, in one open list: B's, whether or not the tap that rolled B silenced A", () => {
    // A refused, then a tap on B's Roll recharge silences what the line shows.
    assert.deepEqual(line({ answers: { [A]: "A was settled meanwhile." }, turn: T1 }).shown, { tag: A, text: "A was settled meanwhile." });
    for (const b of ["B was settled meanwhile.", "This may have happened. Check the log."]) {
      const answers = { [A]: "A was settled meanwhile.", [B]: b };
      assert.deepEqual(line({ answers, turn: T1, silenced: [A], seen: [A] }).shown, { tag: B, text: b }, "A silenced");
      assert.deepEqual(line({ answers, turn: T1 }).shown, { tag: B, text: b }, "the newest, not the first row's");
    }
    // B landed: A stays silenced.
    assert.equal(line({ answers: { [A]: "A was settled meanwhile." }, turn: T1, silenced: [A] }).shown, null);
  });

  test("a failure shows only while the turn it was rolled on is current, and a list opened after one showed it never shows it again", () => {
    const answers = { [A]: "A was settled meanwhile." };
    assert.equal(line({ answers, turn: T2, opened: { failed: [A] } }).shown, null, "opened in a later turn");
    assert.equal(line({ answers, turn: null, opened: { failed: [A] } }).shown, null, "opened once the fight ended");
    assert.equal(line({ answers, turn: T1, seen: [A], opened: { seen: [A], failed: [A] } }).shown, null, "opened again on its turn");
    // Not shown before, as when it failed while no list was open, it shows on its turn.
    assert.deepEqual(line({ answers, turn: T1, opened: { failed: [A] } }).shown, { tag: A, text: "A was settled meanwhile." });
    // In the list that showed it, it stays.
    assert.deepEqual(line({ answers, turn: T1, seen: [A] }).shown, { tag: A, text: "A was settled meanwhile." });
  });

  test("a failure that comes once its turn passed is not shown but passed on for a toast, unless a list showed it or it was in before the list opened", () => {
    const answers = { [A]: "A was settled meanwhile.", [B]: "This may have happened. Check the log." };
    const late = line({ answers, turn: T2 });
    assert.equal(late.shown, null);
    assert.deepEqual(late.passed, [
      { tag: A, text: "A was settled meanwhile." },
      { tag: B, text: "This may have happened. Check the log." },
    ]);
    assert.deepEqual(line({ answers, turn: T2, seen: [A] }).passed.map((p) => p.tag), [B], "A shown on its turn, or told already");
    assert.deepEqual(line({ answers, turn: T2, opened: { failed: [A, B] } }).passed, [], "both in before the list opened, as the receipts' own toast told them");
    assert.deepEqual(line({ answers: {}, turn: T2 }).passed, [], "nothing failed");
  });

  test("a roll sent with no turn says so only in a list open as it failed, until that list's next tap", () => {
    const answers = { [A]: "A was settled meanwhile." };
    const rolled = [null, null];
    assert.deepEqual(line({ answers, turn: null, rolled }).shown, { tag: A, text: "A was settled meanwhile." });
    assert.deepEqual(line({ answers, turn: T1, rolled }).shown, { tag: A, text: "A was settled meanwhile." }, "a turn starting meanwhile");
    assert.equal(line({ answers, turn: null, rolled, silenced: [A] }).shown, null, "the next tap");
    assert.equal(line({ answers, turn: null, rolled, opened: { failed: [A] } }).shown, null, "a list opened after it failed");
    assert.deepEqual(line({ answers, turn: null, rolled }).passed, []);
  });

  test("never for a row the Dice panel rolled since", () => {
    const out = listRollTrouble({
      rows,
      rolls: { [rows[0]]: { tag: A, turn: T1 } },
      newest: { [rows[0]]: "panel" },
      turn: T2,
      trouble: () => "Refused.",
      silenced: none,
      seen: none,
      opened: { seen: none, failed: none },
    });
    assert.deepEqual(out, { shown: null, passed: [] });
  });

  test("a turn's id: its row, round and starting seq, the row and round where the seq is missing or another row's, none without a turn", () => {
    const at = { tokenId: "t1", sceneId: "s1", x: 0, y: 0, elevation: 0 };
    assert.equal(turnKey({ activeEntryId: "e1", round: 2, turnStart: { ...at, entryId: "e1", seq: 41 } }), "e1|2|41");
    assert.equal(turnKey({ activeEntryId: "e1", round: 2 }), "e1|2|");
    assert.equal(turnKey({ activeEntryId: "e1", round: 2, turnStart: { ...at, entryId: "e0", seq: 40 } }), "e1|2|");
    assert.equal(turnKey({ activeEntryId: null, round: 2 }), null);
    assert.equal(turnKey(undefined), null);
  });
});

describe("a caster's turn card, from its slots alone (docs/design/design-v1-slots.md 3.2)", () => {
  /** Bree alone in a fight on her turn, with these classes and nothing else to use. */
  function casterTurn(classes: NonNullable<RoomState["characters"][string]["classes"]>) {
    let state = room({
      tokens: { bree: token("bree", { kind: "pc", name: "Bree", actor: { ref: "bree" } }) },
      characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"], classes, actor: actor({ hp: { cur: 20, max: 20, temp: 0 } }) }) },
    });
    for (const [i, op] of ([{ t: "encounter.start", entries: [{ id: "eb", tokenId: "bree", value: 12 }] }, { t: "encounter.next" }] as Op[]).entries()) {
      const r = applyOp(state, op, DM, env(i + 1));
      assert.ok(r.ok, r.ok ? "" : r.message);
      state = r.state;
    }
    assert.equal(state.encounter?.activeEntryId, "eb");
    return cards(state, patYou).turn;
  }
  test("a Wizard 3 with no attacks or class resources gets a turn card, its slots counted as 1", () => {
    const turn = casterTurn([{ id: "wizard", level: 3 }]);
    assert.ok(turn, "a turn card");
    assert.equal(turn.count, 1);
  });
  test("a Wizard 5 and Warlock 5 counts 2, the slot group and Pact Magic", () => {
    assert.equal(casterTurn([{ id: "wizard", level: 5 }, { id: "warlock", level: 5 }])?.count, 2);
  });
  test("a Fighter with no slots gets no card", () => {
    assert.equal(casterTurn([{ id: "fighter", level: 5 }]), null);
  });
});
