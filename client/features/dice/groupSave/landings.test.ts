import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { LIMITS, serializedBytes } from "#shared/limits.ts";
import type { ConditionKey, LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { OUTCOME_TOO_BIG, type Op } from "#shared/protocol.ts";
import { actor, AT, castAsk, castTable, DM, member, P1, room, token } from "#shared/testutil.ts";
import { uuidv7 } from "#shared/ids.ts";
import { hpTargets } from "../../tokens/groupHp.ts";
import { answerEntry, applyEntry, fillByUse, startEntry } from "../../tokens/hpDraft.ts";
import { appliedNow, applyNow, chipRoll, rollApplied } from "../apply.ts";
import { castStart } from "../cast/castStart.ts";
import { rollHits } from "../roomLandings.ts";
import { RollTable, type Rolled, type RollPage } from "../rollTable.testutil.ts";
import { rollChip, rollKey, tagKey } from "../targets.ts";
import { ReceiptTracker } from "../useReceipt.ts";
import { castSeen, newPage, type Page } from "./chain.ts";
import { damageRoll, namedBeside, pressApply, refusedOutcome, sendOutcome, withTook, type SaveAsk } from "./landings.ts";
import { amountsOf, asPressed, buildPlan, pageBound } from "./plan.ts";
import { captureChoices, restoreChoices, type SaveAuthority, type SaveReopen } from "./reopen.ts";
import { groupRows } from "./rows.ts";

/*
 * A group save beside the other controls of its page, which roll it
 * applies, and what it keeps of the answer
 * (docs/design/design-v1-one-roll-once.md 1.6). What the DM sees and presses
 * is in GroupSave.test.ts.
 */

const fire = (by: Viewer = DM, tag = "damage"): Rolled => ({ by, tag, rolls: [{ formula: "8d6", total: 28, label: "Fireball damage, Fire", type: "fire" }] });
const AGAIN = "Press Apply again to send it anyway";

function table(creatures = 3, idOf = (i: number) => `g${i + 1}`) {
  const ids = Array.from({ length: creatures }, (_, i) => idOf(i));
  const state = room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1") },
    tokens: Object.fromEntries(ids.map((id, i) => [id, token(id, { name: `Goblin ${i + 1}`, x: i, actor: { inline: actor({ hp: { cur: 90, max: 90, temp: 0 } }) } })])),
  });
  const t = new RollTable(state, [fire()]);
  const device = t.page(DM);
  return { t, device, ids, ...controls(device, ids), other: t.page({ memberId: "dm2", role: "dm" }) };
}

/** The roll's chip, an HP entry and a group save of No save on one device. */
function controls(device: RollPage, ids: string[]) {
  const held = () => device.held as unknown as RoomState;
  const chip = () => rollChip(held().log.filter((l) => l.data?.type === "dice").slice(0, 1))!;
  let now = 0;
  const receipts = new ReceiptTracker();
  receipts.env = { lookup: async () => ({ parts: [] }), log: () => held().log };
  return {
    chip,
    press: (id: string) => applyNow(device.env, chip(), { tokenId: id, holder: `token:${id}`, name: id }),
    entry(...picks: string[]) {
      const targets = () => hpTargets(picks.map((id) => held().tokens[id]!), { role: "dm", memberId: "dm1", characters: {}, playersApplyDamage: false, labels: new Map() });
      let state = fillByUse(startEntry(), chip(), targets());
      return () => {
        now += 1_000;
        state = applyEntry(state, { env: device.env, targets: targets(), access: "all", key: picks.join(), at: now, heard: (press, heard) => void (state = answerEntry(state, press, heard, now)) }).state;
        return state.told?.words ?? null;
      };
    },
    save(...picks: string[]) {
      const dice = () => ({ view: held(), you: DM, srd: { monsters: [], rolls: {} } });
      const at = picks.length > 0 ? picks : ids;
      const page: Page = { ...newPage({ id: "save", sceneId: "s1", source: { kind: "selection", tokenIds: at }, test: { kind: "none" }, dc: null, secret: false, spell: false, switches: { dcShown: false, resultShown: false }, outcome: { damage: "8d6 fire" } }), rows: groupRows(dice(), at, { kind: "none" }, false, new Map()), damage: { tag: "damage", state: "committed", amounts: [28] } };
      let ask: SaveAsk | null = null;
      /** Apply as the page presses it: the question, or null once it went. */
      return () => {
        const plan = buildPlan(page, dice(), amountsOf(page), { plan: uuidv7(Date.parse(AT)), newId: () => "e" })!;
        const authority: SaveAuthority = { ready: true, seq: 99, memberId: "dm1", ledger: {}, sceneAvailable: true, rolls: held().rolls };
        const step = pressApply(device.env, held(), "dm1", { page: asPressed(page, dice()), reopen: null }, plan, authority, ask?.told ?? null);
        if ("error" in step) return assert.fail(step.error);
        ask = "ask" in step ? { ...step.ask, page, at: 0 } : null;
        if ("outcome" in step) sendOutcome(device.env, "dm1", step.page, step.outcome, receipts);
        return ask?.words ?? null;
      };
    },
  };
}

describe("a group save beside the other controls of its page", () => {
  test("a chip, then the save, and the save, then a chip and an entry: the later one says so, while the first waits and after", async () => {
    const t = table();
    void t.press("g1");
    const save = t.save("g1", "g2");
    assert.equal(save(), "Already applying to Goblin 1.", "no second press goes where one is on its way");
    t.device.take();
    assert.equal(save(), `Already applied to Goblin 1. ${AGAIN}, or Skip Goblin 1.`);
    assert.equal(save(), null);
    assert.deepEqual(rollApplied(t.device.applies, chipRoll(t.chip()).key).waits, ["token:g1", "token:g2"]);
    assert.equal(await t.press("g2"), "Already applying this roll.");
    const entry = t.entry("g2");
    assert.equal(entry(), "Already applying to Goblin 2.");
    t.device.take();
    assert.equal(entry(), `Already applied to Goblin 2. ${AGAIN}.`);
    assert.equal(await t.press("g1"), "Already applied to Goblin 1. Type the amount in its HP entry to apply it again.");
  });

  test("several at once: a sentence for each kind, two named at most, and words for all of them", () => {
    const t = table(6);
    void t.press("g1");
    t.device.take();
    void t.press("g2");
    t.device.lose(1);
    void t.press("g3");
    const save = t.save();
    assert.equal(save(), `Already applied to Goblin 1. Already applying to Goblin 3. This may have happened to Goblin 2. Check Chat. ${AGAIN}, or Skip them.`);
    t.device.take();
    assert.equal(save(), `Already applied to Goblin 3. ${AGAIN}, or Skip Goblin 3.`, "the others were told of");
    assert.equal(save(), null);
    assert.equal(t.device.take(), null);
  });

  test("an Undo of the save takes back its own hits alone, on whom a chip hit too, and a Redo puts them back", () => {
    const t = table();
    void t.press("g1");
    t.device.take();
    const save = t.save("g1", "g2");
    save();
    save();
    t.device.take();
    const on = () => appliedNow(t.device.env, chipRoll(t.chip())).map((hit) => [hit.holder, hit.ids.length]);
    assert.deepEqual(on(), [["token:g1", 2], ["token:g2", 1]]);
    t.t.undo(DM);
    assert.deepEqual(on(), [["token:g1", 1]]);
    assert.equal(t.entry("g1")(), `Already applied to Goblin 1. ${AGAIN}.`);
    t.t.redo(DM);
    assert.deepEqual(on(), [["token:g1", 2], ["token:g2", 1]]);
  });
});

describe("which roll an outcome applies", () => {
  const LINE = (by: Viewer, tag: string) => new RollTable(castTable(), [fire(by, tag)]).state.log;
  const mine: Pick<Page, "damage"> = { damage: { tag: "mine", state: "committed", amounts: [28] } };

  test("the one in the Damage field, by its roller and tag, as its chips and entries know it. A typed amount and a roll still on its way name none", () => {
    const log = LINE(DM, "mine");
    assert.deepEqual(damageRoll(mine, "dm1", log), { key: rollKey(log[0]!), batch: (log[0]!.data as { batch: string }).batch });
    assert.deepEqual(damageRoll(mine, "dm1", LINE(DM, "other")), { key: tagKey("dm1", "mine"), batch: undefined }, "its line has left the log");
    assert.equal(damageRoll({ damage: null }, "dm1", log), null);
    assert.equal(damageRoll({ damage: { tag: "mine", state: "sending" } }, "dm1", log), null);
  });

  test("a roll an ask brought is its asker's, through a draft and once the ask was withdrawn, and never the DM's own under the same tag", () => {
    const rolled = { by: P1.memberId, damage: { tag: "mine", parts: 1 }, rolled: [{ formula: "8d6", total: 28, type: "fire" as const }], targets: ["g1"], area: undefined };
    const opened = castStart({ you: { memberId: DM.memberId, role: "dm" }, view: castTable(), srd: { monsters: [], rolls: {} } }, castAsk("ask", rolled), new Map());
    const held = newPage({ ...opened, id: "s", sceneId: "s1", source: { kind: "selection", tokenIds: ["g1"] }, secret: false, switches: { dcShown: false, resultShown: true } } as Parameters<typeof newPage>[0]);
    assert.ok(held.cast, "the case under test: the page holds the ask");
    const log: LogEntry[] = [...LINE(DM, "mine"), ...LINE(P1, "mine")];
    const theirs = { key: rollKey(log[1]!), batch: (log[1]!.data as { batch: string }).batch };
    assert.deepEqual(damageRoll(held, "dm1", log), theirs);
    const alone = castSeen(held, { present: false, end: "withdrawn" });
    assert.equal(alone.cast, undefined, "the case under test: the ask is gone from the page, and the roll stays");
    for (const kept of [alone, restoreChoices("s", captureChoices(alone))]) assert.deepEqual(damageRoll(kept, "dm1", log), theirs);
    const { by: _by, ...unnamed } = alone.damage!;
    assert.equal(damageRoll({ damage: unnamed }, "dm1", log), null, "a draft that did not keep the roller names no roll");
  });

  test("a player's roll hits a goblin, 200 lines later it is gone from the log, and then the player's ask for saves comes: Apply says that it is too old to check", () => {
    const t = new RollTable(castTable(), [{ by: P1, tag: "fireball", rolls: [{ total: 8, label: "Fireball damage, Fire", tokenId: "thorn" }] }]);
    const device = t.page(DM);
    device.dispatch({ t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "damage", amount: 8 }, roll: t.state.log[0]!.id, landed: [] });
    assert.equal(device.take(), null);
    for (let i = 0; i < 200; i++) t.roll({ by: DM, to: "dm", rolls: [{ total: 4, tokenId: "g2" }] });
    const view = device.held as unknown as RoomState;
    assert.equal(t.take(P1, { t: "cast.ask", cast: { id: "ask", caster: "thorn", sceneId: "s1", spell: "Fireball", slot: 3, targets: ["g1"], damage: { tag: "fireball", parts: 1 } } } as Op), null);
    t.tell();
    const opened = castStart({ you: { memberId: "dm1", role: "dm" }, view: device.held as unknown as RoomState, srd: { monsters: [], rolls: {} } }, t.state.casts.ask!, new Map());
    assert.equal(opened.damage?.imported, true, "the case under test: the save takes the player's roll");
    assert.deepEqual(damageRoll({ damage: opened.damage! }, "dm1", view.log)?.batch, undefined);
  });
});

describe("what an outcome names beside its creatures counts towards its size", () => {
  const page = (rows: number, conditions: ConditionKey[], idOf?: (i: number) => string): Page => {
    const t = table(rows, idOf);
    return { ...newPage({ id: "s", sceneId: "s1", source: { kind: "selection", tokenIds: t.ids }, test: { kind: "save", ability: "dex" }, dc: 15, secret: true, spell: true, switches: { dcShown: false, resultShown: false }, outcome: { damage: "8d6 fire", conditions }, fill: { name: "Fireball", from: "Fireball" } }), phase: "rolled", rows: groupRows({ view: t.t.state, you: DM, srd: { monsters: [], rolls: {} } }, t.ids, { kind: "save", ability: "dex" }, true, new Map()), damage: { tag: "damage", state: "committed", amounts: [28] } };
  };

  test("its roll, every hit of it on a row, and the page's open requests", () => {
    const t = table();
    for (const id of ["g1", "g1", "g2"]) {
      const landed = rollHits(t.device.held, t.chip().batch).flatMap((hit) => hit.ids);
      t.other.dispatch({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 1 }, roll: t.chip().lineIds[0]!, landed: [...landed] });
      assert.equal(t.other.take(), null);
    }
    const held = { ...t.t.state, rolls: { q1: {} as never, other: {} as never } };
    const asked: Page = { ...page(3, []), requests: [{ rollId: "q1", holders: [], state: "open" }, { rollId: "gone", holders: [], state: "open" }] };
    const beside = namedBeside(held, "dm1", asked, asked.rows.slice(0, 1));
    assert.deepEqual([beside.roll, beside.landed?.length, beside.closes], [t.chip().lineIds[0], 2, ["q1"]]);
  });

  test("100 creatures with a condition each fit with two hits on every one, and a page at the edge does not once they count", (t) => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `1234567:${i}`);
    const requests = Array.from({ length: LIMITS.openRollsPerRoom }, () => uuidv7());
    // By ids as long as a room's.
    const full = page(100, ["prone"], () => uuidv7());
    assert.equal(pageBound(full, full.rows), null);
    assert.equal(pageBound(full, full.rows, { roll: "1234567:0", landed: ids(200), closes: requests }), null);
    const held = page(100, ["prone", "blinded", "charmed"], () => uuidv7());
    const edge: Page = { ...held, outcome: { ...held.outcome, lasts: { mode: "rounds", rounds: 10, anchor: "own" }, saveEnds: { ability: "dex", dc: null } } };
    const most = Array.from({ length: 101 }, (_, i) => 100 - i).find((n) => pageBound(edge, edge.rows.slice(0, n)) === null)!;
    assert.equal(pageBound(edge, edge.rows.slice(0, most), { roll: "1234567:0", landed: ids(400), closes: requests }), OUTCOME_TOO_BIG, `${most} rows fit alone`);
    t.diagnostic(`${most} creatures of ${LIMITS.outcomeTargets} fit with three lasting conditions each, and the most landings take ${serializedBytes(ids(400))} bytes`);
  });
});

describe("an outcome that does not go", () => {
  const authority: SaveAuthority = { ready: true, seq: 99, memberId: "dm1", ledger: {}, sceneAvailable: true, rolls: {} };

  test("one larger than an op may be says so, and nothing is on its way", () => {
    const t = table();
    const held = t.t.state;
    const page: Page = { ...newPage({ id: "s", sceneId: "s1", source: { kind: "selection", tokenIds: t.ids }, test: { kind: "none" }, dc: null, secret: false, spell: false, switches: { dcShown: false, resultShown: false } }), rows: groupRows({ view: held, you: DM, srd: { monsters: [], rolls: {} } }, t.ids, { kind: "none" }, false, new Map()) };
    const op = { t: "actor.outcome" as const, plan: uuidv7(Date.parse(AT)), label: "x".repeat(LIMITS.outcomeOpBytes), targets: [{ target: { tokenId: "g1" }, amount: 1 }] };
    assert.deepEqual(pressApply(t.device.env, held, "dm1", { page, reopen: null }, op, authority, null), { error: "That outcome is too large. Use fewer creatures or conditions." });
    assert.equal(t.device.sent.length, 0);
  });

  test("one the store will not queue leaves every chip free", () => {
    const t = table();
    t.device.queues = () => false;
    t.save("g1")();
    assert.deepEqual([t.device.sent.length, rollApplied(t.device.applies, chipRoll(t.chip()).key).waits], [0, undefined]);
  });

  test("one refused by a receipt, which names nobody: every creature of the outcome that the roll is on, and none it left out", () => {
    const t = table();
    t.save("g1", "g2")();
    const sent = t.device.sent[0]!.op as NonNullable<Page["plan"]>;
    for (const id of ["g1", "g3"]) {
      t.other.dispatch({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 1 }, roll: t.chip().lineIds[0]!, landed: [] });
      assert.equal(t.other.take(), null);
    }
    const page = { rows: [], damage: { tag: "damage", state: "committed", amounts: [28] }, plan: sent } as unknown as Page;
    const on = rollHits(t.device.held, t.chip().batch);
    assert.deepEqual(refusedOutcome(t.t.state, "dm1", page, false, undefined)?.told?.ids, on.find((hit) => hit.holder === "token:g1")!.ids);
  });
});

describe("the amounts an applied page keeps of its answer", () => {
  const applied = (over: Partial<SaveReopen["tracking"] & object> = {}) => {
    const t = table();
    const save = t.save("g1", "g2");
    assert.equal(save(), null);
    const op = t.device.sent[0]!.op;
    assert.ok(op.t === "actor.outcome");
    const before: Page = { ...newPage({ id: "save", sceneId: "s1", source: { kind: "selection", tokenIds: ["g1", "g2"] }, test: { kind: "none" }, dc: null, secret: false, spell: false, switches: { dcShown: false, resultShown: false } }), rows: groupRows({ view: t.t.state, you: DM, srd: { monsters: [], rolls: {} } }, ["g1", "g2"], { kind: "none" }, false, new Map()) };
    const session = { page: { ...before, phase: "applied" as const, apply: "taken" as const, plan: op as Page["plan"], hurt: 2, did: "" }, reopen: { check: "applied" as const, tracking: { id: op.plan, plan: op.plan, revision: 1, ...over }, beforeApply: { version: 1 as const, pageId: "save", plan: op.plan, choices: captureChoices(before) } } };
    assert.equal(t.device.take(), null);
    return { t, session };
  };

  test("come from the lines its op left, for the page and its checkpoint, once", () => {
    const { t, session } = applied();
    const kept = withTook(session, t.t.state);
    assert.deepEqual([kept.page.took, kept.reopen!.beforeApply!.choices.took, kept.page.hurt], [{ "token:g1": 28, "token:g2": 28 }, { "token:g1": 28, "token:g2": 28 }, 2]);
    assert.equal(withTook(kept, t.t.state), kept);
  });

  test("are left as worked out where this page can no longer read the whole of the answer: the log starts at its op, its own record is gone or is another one's, or an Undo came first", () => {
    const { t, session } = applied();
    const seq = t.t.t.seq;
    assert.equal(withTook(session, { ...t.t.state, log: t.t.state.log.filter((l) => Number(l.id.split(":")[0]) >= seq) }), session);
    assert.equal(withTook(session, { ...t.t.state, saveOutcomes: {} }), session);
    const plan = session.page.plan!.plan;
    const record = t.t.state.saveOutcomes![plan]!;
    for (const other of [{ ...record, state: "undone" as const, revision: 2 }, { ...record, revision: 3 }]) assert.equal(withTook(session, { ...t.t.state, saveOutcomes: { [plan]: other } }), session);
  });
});

test("the record of a page's presses starts empty and holds no hit of its own", () => {
  const t = table();
  const save = t.save("g1");
  save();
  t.device.take();
  const store = createStore(() => rollApplied(t.device.applies, chipRoll(t.chip()).key));
  assert.deepEqual(store.getState(), { busy: null, said: null, taken: ["token:g1"], lost: {} });
});
