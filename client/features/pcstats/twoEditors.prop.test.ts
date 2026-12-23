import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { CHARACTER_CHANGED } from "#shared/limits.ts";
import type { PcRoll, PcStats, RoomState, Viewer } from "#shared/model.ts";
import { readDdbCharacter } from "#shared/ddb/read.ts";
import { canApply } from "#shared/permissions.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { opSchema, type CharacterPatch, type Op } from "#shared/protocol.ts";
import { defaultTicks, hash12, syncResult } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { DM, P1, character, room } from "#shared/testutil.ts";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import { newRoll, openDraft, savePatch, type PcDraft } from "./draft.ts";
import { changedMeanwhile, editorSyncPlan, editorSyncUse, openFlow, saveExpect, stepFlow, type FlowEvent, type FlowState } from "./flow.ts";

/*
 * The DM and a player with Bree's stat block editor open at once: each
 * opens it, adds, changes and removes rolls, saves, closes and opens it
 * again, while the ops and the answers cross on the way in any order. Both
 * sometimes add equal rolls, as two reads of one D&D Beyond character do.
 * The DM undoes now and then. Each device sees the room as its last message
 * left it. The ops go through the room's own permissions, reducer and undo.
 * Invariants of every Save that lands:
 *
 * - a roll goes only when the editor that saved took it away, or added an
 *   equal one, which takes the place of one of them,
 * - what the editor added or changed is there as it had it,
 * - every other roll is as it was,
 *
 * and every Save lands, with nothing told, whatever landed before it. An
 * Undo takes back the DM's newest Save alone, or nothing at all.
 */

type Out = { op: Extract<Op, { t: "character.update" }>; from: Editor };
type Editor = { opened: { draft: PcDraft; had: boolean }; flow: FlowState; closed: boolean };
type Message = { room: RoomState; answer?: { to: Editor; taken: boolean; expect: Out["op"]["expect"] } };
type Device = { viewer: Viewer; view: RoomState; inbox: Message[]; outbox: Out[]; editor: Editor | null };

type Step =
  | { t: "edit"; who: number; at: number; how: "add" | "addEqual" | "change" | "remove" | "reorder" }
  | { t: "save" | "close" | "arrive" | "hear"; who: number }
  | { t: "undo" };

const who = fc.nat(1);
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ t: fc.constant("edit" as const), who, at: fc.nat(5), how: fc.constantFrom("add" as const, "addEqual" as const, "change" as const, "remove" as const, "reorder" as const) }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constantFrom("save" as const, "arrive" as const, "arrive" as const, "hear" as const, "hear" as const), who }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("close" as const), who }) },
  { weight: 2, arbitrary: fc.constant({ t: "undo" as const }) },
);

const roll = (id: string, name: string): PcRoll => ({ ...newRoll("weapon", id), name, dice: [{ formula: "1d8", mod: true, type: "slashing" }] });
const START: PcStats = { ...(structuredClone(EMPTY_PC_STATS) as PcStats), rolls: [roll("a", "Longsword"), roll("b", "Dagger"), roll("c", "Longbow")] };
/** What a roll holds, whatever its id. */
const held = ({ id: _id, ...r }: PcRoll): string => JSON.stringify(r);
const rollsOf = (state: RoomState): PcRoll[] => state.characters.bree!.stats?.rolls ?? [];

function run(steps: readonly Step[], had: boolean, reached: Record<string, number>): void {
  let made = 0;
  const table = new UndoTable(room({ characters: { bree: character("bree", { name: "Bree", ownerIds: [P1.memberId], ...(had ? { stats: START } : {}) }) } }));
  /** The DM's Saves an Undo can take back, the newest last, each with the room's op it was. */
  const saves: { before: PcRoll[]; after: PcRoll[]; seq: number }[] = [];
  const devices: Device[] = [DM, P1].map((viewer) => ({ viewer, view: table.state, inbox: [], outbox: [], editor: null }));

  const tell = (d: Device, e: Editor, event: FlowEvent) => {
    const { state: flow, effects } = stepFlow(e.flow, event);
    e.flow = flow;
    for (const effect of effects) {
      if (effect.kind === "send") send(d, e);
      else if (effect.kind === "close") e.closed = true;
    }
    if (e.closed && d.editor === e) d.editor = null;
  };
  /** PcStatsEditor.tsx sendSave, for a Save of the block alone. */
  const send = (d: Device, e: Editor) => {
    const live = d.view.characters.bree;
    const patch = savePatch(e.opened.draft, e.opened.had, e.flow.draft, live) ?? {};
    if (Object.keys(patch).length === 0) return tell(d, e, { t: "saved", answer: "taken" });
    const expect = saveExpect(patch, live, undefined);
    d.outbox.push({ from: e, op: { t: "character.update", characterId: "bree", patch, ...(expect ? { expect } : {}) } });
  };
  const edit = (d: Device, s: Extract<Step, { t: "edit" }>) => {
    if (!d.editor) {
      const opened = openDraft(d.view.characters.bree!);
      d.editor = { opened, flow: openFlow(opened.draft), closed: false };
    }
    tell(d, d.editor, {
      t: "edit",
      update: (draft) => {
        const rolls = [...draft.stats.rolls];
        const i = rolls.length === 0 ? 0 : s.at % rolls.length;
        if (s.how === "add") rolls.push(roll(`n${++made}`, `Added ${made}`));
        else if (s.how === "addEqual") rolls.push(roll(`n${++made}`, "Read"));
        else if (rolls.length === 0) return draft;
        else if (s.how === "remove") rolls.splice(i, 1);
        else if (s.how === "reorder") rolls.push(...rolls.splice(i, 1));
        else rolls[i] = { ...rolls[i]!, name: `Changed ${++made}` };
        return { ...draft, stats: { ...draft.stats, rolls } };
      },
    });
  };
  /** The device's oldest op reaches the room, which tells everyone what it left. */
  const arrive = (d: Device) => {
    const out = d.outbox.shift();
    if (!out) return;
    assert.ok(opSchema.safeParse(out.op).success, JSON.stringify(out.op));
    const allowed = canApply(out.op, d.viewer, table.state, { canUseAsset: () => true });
    if (allowed.ok) {
      const before = rollsOf(table.state);
      const steps = table.stacks.depth(DM.memberId, "setup").undo;
      assert.equal(table.play(d.viewer, out.op), "ok");
      const after = rollsOf(table.state);
      // An empty block saved over someone else's changes nothing, and leaves no step to undo.
      if (table.stacks.depth(DM.memberId, "setup").undo > steps) saves.push({ before, after, seq: table.seq });
      landed(out.from, before, after);
    } else {
      assert.equal(allowed.message, CHARACTER_CHANGED);
      reached.crossed!++;
    }
    for (const to of devices) to.inbox.push({ room: table.state, ...(to === d ? { answer: { to: out.from, taken: allowed.ok, expect: out.op.expect } } : {}) });
  };
  /** The DM's Undo of a stat block, which reaches the room at once. */
  const undo = () => {
    const newest = saves.pop();
    if (!newest) return;
    const before = rollsOf(table.state);
    const alone = table.seq === newest.seq;
    if (table.undo(DM, "setup") === "ok") {
      reached.undone!++;
      if (newest.before.some((r) => !newest.after.some((a) => a.id === r.id))) reached.undoGaveBack!++;
      assert.deepEqual(before, newest.after, "only while nothing landed since");
      assert.deepEqual(rollsOf(table.state), newest.before, "the rolls as this Save found them, other people's with them");
    } else {
      reached.undoRefused!++;
      assert.equal(alone, false, "a Save nothing followed can be undone");
      assert.deepEqual(rollsOf(table.state), before, "refused, it takes nothing");
    }
    for (const to of devices) to.inbox.push({ room: table.state });
  };
  const landed = (e: Editor, before: readonly PcRoll[], after: readonly PcRoll[]) => {
    const [was, mine, now] = [e.opened.draft.stats.rolls, e.flow.draft.stats.rolls, after].map((list) => new Map(list.map((r) => [r.id, r]))) as [Map<string, PcRoll>, Map<string, PcRoll>, Map<string, PcRoll>];
    const changed = (id: string) => mine.has(id) && JSON.stringify(mine.get(id)) !== JSON.stringify(was.get(id));
    for (const r of before) {
      if (was.has(r.id) && !mine.has(r.id)) {
        reached.removed!++;
        assert.equal(now.has(r.id), false, `${r.name} was taken away here`);
      } else if (was.has(r.id) || mine.has(r.id) || now.has(r.id)) {
        assert.ok(now.has(r.id), `${r.name} went, and nobody took it away`);
        if (!changed(r.id)) {
          assert.deepEqual(now.get(r.id), r, "a roll this Save did not touch is as it was");
          if (!was.has(r.id)) reached.keptAdded!++;
        }
      }
    }
    const there = new Set(before.map((r) => r.id));
    // Of equal rolls added on both sides, as many stay as the side with the most has.
    const [theirs, ours] = [before.filter((r) => !was.has(r.id) && !mine.has(r.id)), [...mine.values()].filter((r) => !was.has(r.id) && !there.has(r.id))];
    for (const content of new Set(theirs.map(held))) {
      const count = (list: readonly PcRoll[]) => list.filter((r) => held(r) === content).length;
      assert.equal(count(theirs.filter((r) => now.has(r.id))), Math.max(0, count(theirs) - count(ours)), `${content} once for each that was meant`);
      if (count(ours) > 0) reached.equalJoined!++;
      if (count(ours) > 0 && count(theirs) > count(ours)) reached.equalLeft!++;
    }
    for (const id of mine.keys()) {
      if (changed(id)) {
        assert.deepEqual(now.get(id), mine.get(id), "what was typed here is there");
        if (was.has(id) && !there.has(id)) reached.putBack!++;
      } else if (!there.has(id)) {
        reached.staysGone!++;
        assert.equal(now.has(id), false, "one taken away elsewhere and not touched here stays gone");
      }
    }
    assert.equal(now.size, after.length, "each roll once");
  };
  /** The device's oldest message: the view, then the answer, as the store tells it (state/store.ts tell). */
  const hear = (d: Device) => {
    const message = d.inbox.shift();
    if (!message) return;
    d.view = message.room;
    if (!message.answer) return;
    const { to, taken, expect } = message.answer;
    if (taken) return tell(d, to, { t: "saved", answer: "taken" });
    assert.equal(changedMeanwhile(expect, d.view.characters.bree), "again", "the view already holds what changed");
    if (to.flow.closed) reached.againClosed!++;
    tell(d, to, { t: "again" });
  };
  const act = (s: Step) => {
    if (s.t === "undo") return undo();
    const d = devices[s.who]!;
    if (s.t === "edit") edit(d, s);
    else if (s.t === "arrive") arrive(d);
    else if (s.t === "hear") hear(d);
    else if (d.editor) tell(d, d.editor, { t: s.t });
  };
  for (const s of steps) act(s);
  // Everything still on its way lands: a Save goes again only over a change, so this ends.
  for (let i = 0; devices.some((d) => d.outbox.length > 0 || d.inbox.length > 0); i++) {
    assert.ok(i < 1000, "the Saves settle");
    for (const who of [0, 1]) {
      act({ t: "arrive", who });
      act({ t: "hear", who });
    }
  }
}

describe("two editors on one stat block", () => {
  test("no roll goes that nobody took away, whatever order their Saves land in", () => {
    const reached = { crossed: 0, removed: 0, keptAdded: 0, putBack: 0, staysGone: 0, againClosed: 0, equalJoined: 0, equalLeft: 0, undone: 0, undoGaveBack: 0, undoRefused: 0 };
    holds(
      fc.property(fc.array(step, { minLength: 10, maxLength: 80, size: "max" }), fc.boolean(), (steps, had) => run(steps, had, reached)),
      400,
    );
    for (const [path, count] of Object.entries(reached)) assert.ok(count > 0, `the run reached ${path}`);
  });
});

describe("two people who read one D&D Beyond character into an empty stat block", () => {
  const weapon = (id: number, name: string, die: string) => ({ equipped: true, definition: { id, name, filterType: "Weapon", attackType: 1, damage: { diceString: die }, damageType: "Slashing", properties: [], grantedModifiers: [] } });
  const scores = (value: number | null) => [1, 2, 3, 4, 5, 6].map((id) => ({ id, value }));
  const sheet = {
    name: "Lute",
    stats: scores(14),
    bonusStats: scores(null),
    overrideStats: scores(null),
    modifiers: { race: [], class: [], background: [], item: [], feat: [], condition: [] },
    classes: [{ level: 1, definition: { name: "Fighter" } }],
    // Two Daggers on the sheet are two rolls, one to throw with each hand.
    inventory: [weapon(1, "Longsword", "1d8"), weapon(2, "Dagger", "1d4"), weapon(3, "Dagger", "1d4")],
    actions: { race: [], class: [], feat: [] },
  };
  const NAMES = ["Dagger", "Dagger", "Longsword"];
  const names = (state: RoomState) => rollsOf(state).map((r) => r.name).sort();
  const start = (): UndoTable => new UndoTable(room({ characters: { bree: character("bree", { name: "Lute", ownerIds: [P1.memberId] }) } }));
  /** An editor opened on the character as it is, filled from D&D Beyond with its first ticks. Its rolls take ids of its own. */
  const reader = (table: UndoTable, tag: string) => {
    let n = 0;
    const newId = () => `${tag}${++n}`;
    const seen = table.state.characters.bree!;
    const opened = openDraft(seen);
    const fill = readDdbCharacter(sheet, newId)!;
    const plan = editorSyncPlan(fill, openFlow(opened.draft), opened, seen, newId);
    const ticks = defaultTicks(plan);
    const use = editorSyncUse(syncResult(plan, ticks), seen, { fill, ticks });
    const save = (viewer: Viewer) => {
      const live = table.state.characters.bree!;
      const patch: CharacterPatch = { ...savePatch(opened.draft, opened.had, { stats: use.stats, level: use.level }, live), ...(use.record ? { ddbSync: use.record } : {}) };
      const op: Op = { t: "character.update", characterId: "bree", patch, expect: saveExpect(patch, live, undefined) };
      assert.ok(opSchema.safeParse(op).success);
      assert.equal(canApply(op, viewer, table.state, { canUseAsset: () => true }).ok, true);
      assert.equal(table.play(viewer, op), "ok");
    };
    return { plan, save };
  };

  test("both Save: each weapon is there once, named by the stored sync record, and a third read finds nothing new", () => {
    const table = start();
    const [dm, player] = [reader(table, "d"), reader(table, "p")];
    dm.save(DM);
    assert.deepEqual(names(table.state), NAMES);
    player.save(P1);
    assert.deepEqual(names(table.state), NAMES);
    assert.deepEqual(Object.keys(table.state.characters.bree!.ddbSync!.rolls).sort(), rollsOf(table.state).map((r) => hash12(r.id)).sort());
    assert.deepEqual(reader(table, "x").plan.items.filter((i) => i.type === "roll"), []);
  });

  test("the DM's Undo of the second Save leaves the player's own, with the record that names them", () => {
    const table = start();
    const [dm, player] = [reader(table, "d"), reader(table, "p")];
    player.save(P1);
    const before = table.state.characters.bree!;
    dm.save(DM);
    assert.deepEqual(names(table.state), NAMES);
    assert.ok(rollsOf(table.state).every((r) => r.id.startsWith("d")), "the second Save's copies");
    assert.equal(table.undo(DM, "setup"), "ok");
    assert.deepEqual(rollsOf(table.state), before.stats!.rolls);
    assert.deepEqual(table.state.characters.bree!.ddbSync, before.ddbSync);
  });
});
