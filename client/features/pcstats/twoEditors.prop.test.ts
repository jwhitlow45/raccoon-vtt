import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { CHARACTER_CHANGED } from "#shared/limits.ts";
import type { PcRoll, PcStats, RoomState, Viewer } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import { readDdbCharacter } from "#shared/ddb/read.ts";
import { canApply } from "#shared/permissions.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { opSchema, type DdbSyncPatch, type Op } from "#shared/protocol.ts";
import { defaultTicks, hash12, syncResult } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { DM, P1, P2, character, room } from "#shared/testutil.ts";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import { replayPending } from "../../state/store.ts";
import type { RoomView } from "../../state/types.ts";
import { ddbSheet } from "./ddbTesting.ts";
import { newRoll, openDraft, savePatch, type PcDraft } from "./draft.ts";
import { changedMeanwhile, editorSyncPlan, editorSyncUse, openFlow, saveExpect, stepFlow, type FlowEvent, type FlowState } from "./flow.ts";
import { openingOn } from "./open.ts";

/*
 * The DM and two players with Bree's stat block editor open at once: each
 * opens it, adds, changes and removes rolls, saves, closes and opens it
 * again, while the ops and the answers cross on the way in any order. They
 * sometimes add equal rolls, as two reads of one D&D Beyond character do,
 * with the sync record that names them, so a third editor opens between two
 * such Saves too. The DM undoes now and then. Each device sees the room as
 * its last message left it, with its own unanswered Saves on top, as the
 * store shows them (state/store.ts replayPending), and loses its connection
 * now and then. An editor opened again meanwhile waits, or opens on the
 * room's copy (open.ts openingOn). The ops go through the room's own
 * permissions, reducer and undo. Invariants of every Save that lands:
 *
 * - each roll its editor opened with was in the room under that id, so
 *   removing or changing it reaches the room's,
 * - a roll goes only when the editor that saved took it away,
 * - what the editor changed is there as it had it, and so is what it added,
 *   under its own id or as an equal roll that was there already,
 * - every other roll is as it was, under its id and in its place,
 * - the sync record names each roll read here by the id it is stored under,
 *
 * and every Save lands, with nothing told, whatever landed before it. An
 * Undo takes back the DM's newest Save alone, or nothing at all.
 */

type Out = { op: Extract<Op, { t: "character.update" }>; from: Editor };
/** `read`: the sync record's entries of the rolls read from D&D Beyond here. */
type Editor = { opened: { draft: PcDraft; had: boolean }; flow: FlowState; closed: boolean; read: DdbSyncPatch["rolls"] };
type Message = { room: RoomState; answer?: { out: Out; taken: boolean } };
/** `room` is the room as last heard, and `pending` this device's Saves with no answer yet. */
type Device = { viewer: Viewer; room: RoomState; pending: Out[]; online: boolean; inbox: Message[]; outbox: Out[]; editor: Editor | null };

type Step =
  | { t: "edit"; who: number; at: number; how: "add" | "addEqual" | "change" | "remove" | "reorder" }
  | { t: "save" | "close" | "arrive" | "hear" | "connection"; who: number }
  | { t: "undo" };

const who = fc.nat(2);
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 12, arbitrary: fc.record({ t: fc.constant("edit" as const), who, at: fc.nat(5), how: fc.constantFrom("add" as const, "addEqual" as const, "change" as const, "remove" as const, "reorder" as const) }) },
  { weight: 16, arbitrary: fc.record({ t: fc.constantFrom("save" as const, "arrive" as const, "arrive" as const, "hear" as const, "hear" as const), who }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("close" as const), who }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("connection" as const), who }) },
  { weight: 1, arbitrary: fc.constant({ t: "undo" as const }) },
);

const roll = (id: string, name: string): PcRoll => ({ ...newRoll("weapon", id), name, dice: [{ formula: "1d8", mod: true, type: "slashing" }] });
const START: PcStats = { ...(structuredClone(EMPTY_PC_STATS) as PcStats), rolls: [roll("a", "Longsword"), roll("b", "Dagger"), roll("c", "Longbow")] };
/** What a roll holds, whatever its id. */
const held = ({ id: _id, ...r }: PcRoll): string => JSON.stringify(r);
/** The record a Save sends for the rolls its editor read from D&D Beyond, null with none read. */
const recordOf = (e: Editor): DdbSyncPatch | null => (Object.keys(e.read).length > 0 ? { base: {}, rolls: e.read } : null);
const rollsOf = (state: RoomState): PcRoll[] => state.characters.bree!.stats?.rolls ?? [];

function run(steps: readonly Step[], had: boolean, reached: Record<string, number>): void {
  let made = 0;
  const table = new UndoTable(room({ characters: { bree: character("bree", { name: "Bree", ownerIds: [P1.memberId, P2.memberId], ...(had ? { stats: START } : {}) }) } }));
  /** The DM's Saves an Undo can take back, the newest last, each with the room's op it was. */
  const saves: { before: PcRoll[]; after: PcRoll[]; seq: number }[] = [];
  const devices: Device[] = [DM, P1, P2].map((viewer) => ({ viewer, room: table.state, pending: [], online: true, inbox: [], outbox: [], editor: null }));
  /** Every roll id the room has held. */
  const stored = new Set(rollsOf(table.state).map((r) => r.id));
  const seen = (d: Device): Pick<RoomView, "view" | "confirmed" | "pending" | "connection"> => {
    const confirmed = d.room as unknown as ProjectedState;
    const pending = d.pending.map(({ op }, i) => ({ n: i + 1, op, at: 0 }));
    return { view: replayPending({ confirmed, seq: 1, pending, viewer: d.viewer, sceneId: "s1" }).state, confirmed, pending, connection: d.online ? "open" : "reconnecting" };
  };

  const tell = (d: Device, e: Editor, event: FlowEvent) => {
    const { state: flow, effects } = stepFlow(e.flow, event);
    e.flow = flow;
    for (const effect of effects) {
      if (effect.kind === "send") send(d, e, effect.again);
      else if (effect.kind === "close") e.closed = true;
    }
    if (e.closed && d.editor === e) d.editor = null;
  };
  /** PcStatsEditor.tsx sendSave, for a Save of the block alone. */
  const send = (d: Device, e: Editor, again?: true) => {
    const live = (again ? d.room : seen(d).view!).characters.bree;
    const patch = savePatch(e.opened.draft, e.opened.had, e.flow.draft, live, recordOf(e)) ?? {};
    if (Object.keys(patch).length === 0) {
      assert.deepEqual(e.flow.draft.stats.rolls, e.opened.draft.stats.rolls, "only a Save with no roll touched sends nothing");
      return tell(d, e, { t: "saved", answer: "taken" });
    }
    const expect = saveExpect(patch, live, undefined);
    const out: Out = { from: e, op: { t: "character.update", characterId: "bree", patch, ...(expect ? { expect } : {}) } };
    d.outbox.push(out);
    d.pending.push(out);
  };
  const edit = (d: Device, s: Extract<Step, { t: "edit" }>) => {
    if (!d.editor) {
      const on = openingOn(seen(d), "bree");
      if (!on) {
        reached.waited!++;
        return;
      }
      if (on.unsent) reached.unsent!++;
      const opened = openDraft(on.character!);
      d.editor = { opened, flow: openFlow(opened.draft), closed: false, read: {} };
    }
    const { read } = d.editor;
    tell(d, d.editor, {
      t: "edit",
      update: (draft) => {
        const rolls = [...draft.stats.rolls];
        const i = rolls.length === 0 ? 0 : s.at % rolls.length;
        if (s.how === "add") rolls.push(roll(`n${++made}`, `Added ${made}`));
        else if (s.how === "addEqual") {
          rolls.push(roll(`n${++made}`, "Read"));
          read[hash12(`n${made}`)] = { k: `w:${hash12("Read")}`, h: hash12("Read") };
        }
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
    const out = d.online ? d.outbox.shift() : undefined;
    if (!out) return;
    assert.ok(opSchema.safeParse(out.op).success, JSON.stringify(out.op));
    const allowed = canApply(out.op, d.viewer, table.state, { canUseAsset: () => true });
    if (allowed.ok) {
      const before = rollsOf(table.state);
      const steps = table.stacks.depth(DM.memberId, "setup").undo;
      assert.equal(table.play(d.viewer, out.op), "ok");
      const after = rollsOf(table.state);
      for (const r of after) stored.add(r.id);
      // An empty block saved over someone else's changes nothing, and leaves no step to undo.
      if (table.stacks.depth(DM.memberId, "setup").undo > steps) saves.push({ before, after, seq: table.seq });
      landed(out.from, before, after);
    } else {
      assert.equal(allowed.message, CHARACTER_CHANGED);
      reached.crossed!++;
    }
    for (const to of devices) to.inbox.push({ room: table.state, ...(to === d ? { answer: { out, taken: allowed.ok } } : {}) });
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
    const [was, mine, there, now] = [e.opened.draft.stats.rolls, e.flow.draft.stats.rolls, before, after].map((list) => new Map(list.map((r) => [r.id, r]))) as [Map<string, PcRoll>, Map<string, PcRoll>, Map<string, PcRoll>, Map<string, PcRoll>];
    for (const r of was.values()) assert.ok(stored.has(r.id), `opened on ${r.name} under an id the room never held`);
    const changed = (id: string) => mine.has(id) && JSON.stringify(mine.get(id)) !== JSON.stringify(was.get(id));
    for (const r of before) {
      if (was.has(r.id) && !mine.has(r.id)) {
        reached.removed!++;
        assert.equal(now.has(r.id), false, `${r.name} was taken away here`);
      } else if (!changed(r.id)) {
        assert.deepEqual(now.get(r.id), r, "a roll this Save did not touch is as it was, under its id");
        if (!was.has(r.id)) reached.keptAdded!++;
      }
    }
    const added = [...mine.values()].filter((r) => !was.has(r.id) && !there.has(r.id));
    for (const id of mine.keys()) {
      if (was.has(id) ? changed(id) : there.has(id)) {
        assert.deepEqual(now.get(id), mine.get(id), "what was typed here is there");
        if (!there.has(id)) reached.putBack!++;
      } else if (was.has(id) && !there.has(id)) {
        reached.staysGone!++;
        assert.equal(now.has(id), false, "one taken away elsewhere and not touched here stays gone");
      }
    }
    // Of equal rolls added on both sides, as many are there as the side with the most has: the stored ones, then this editor's.
    const theirs = before.filter((r) => !was.has(r.id) && !mine.has(r.id));
    for (const content of new Set(added.map(held))) {
      const [stored, own] = [theirs, added].map((list) => list.filter((r) => held(r) === content).length) as [number, number];
      const joined = added.filter((r) => held(r) === content && now.has(r.id));
      assert.equal(joined.length, Math.max(0, own - stored), `${content} once for each that was meant`);
      for (const r of joined) assert.deepEqual(now.get(r.id), r);
      if (stored > 0) reached.equalJoined!++;
      if (stored > own) reached.equalLeft!++;
    }
    assert.equal(now.size, after.length, "each roll once");
    assert.ok(after.every((r) => there.has(r.id) || mine.has(r.id)), "none from nowhere");
    if (JSON.stringify(e.opened.draft.stats.rolls) !== JSON.stringify(before)) {
      const kept = before.filter((r) => now.has(r.id)).map((r) => r.id);
      assert.deepEqual(after.slice(0, kept.length).map((r) => r.id), kept, "in the room's order, with what is new here after");
    }
    const record = recordOf(e);
    if (!record) return;
    const names = (list: Iterable<PcRoll>, entries: DdbSyncPatch["rolls"]) => [...list].filter((r) => entries[hash12(r.id)]).map(held).sort();
    const room = table.state.characters.bree!.ddbSync!.rolls;
    assert.deepEqual(names(after, room), names(mine.values(), record.rolls), "the record names each roll read here as it is stored");
    if (added.some((r) => record.rolls[hash12(r.id)] && !now.has(r.id))) reached.renamed!++;
  };
  /** The device's oldest message: the view, then the answer, as the store tells it (state/store.ts tell). */
  const hear = (d: Device) => {
    const message = d.online ? d.inbox.shift() : undefined;
    if (!message) return;
    d.room = message.room;
    if (!message.answer) return;
    const { out, taken } = message.answer;
    d.pending = d.pending.filter((p) => p !== out);
    const to = out.from;
    if (taken) return tell(d, to, { t: "saved", answer: "taken" });
    assert.equal(changedMeanwhile(out.op.expect, d.room.characters.bree), "again", "the room as heard already holds what changed");
    if (to.flow.closed) reached.againClosed!++;
    tell(d, to, { t: "again" });
  };
  const act = (s: Step) => {
    if (s.t === "undo") return undo();
    const d = devices[s.who]!;
    if (s.t === "edit") edit(d, s);
    else if (s.t === "arrive") arrive(d);
    else if (s.t === "hear") hear(d);
    else if (s.t === "connection") d.online = !d.online;
    else if (d.editor) tell(d, d.editor, { t: s.t });
  };
  for (const s of steps) act(s);
  for (const d of devices) d.online = true;
  // Everything still on its way lands: a Save goes again only over a change, so this ends.
  for (let i = 0; devices.some((d) => d.outbox.length > 0 || d.inbox.length > 0); i++) {
    assert.ok(i < 1000, "the Saves settle");
    for (const who of devices.keys()) {
      act({ t: "arrive", who });
      act({ t: "hear", who });
    }
  }
}

describe("three editors on one stat block", () => {
  test("no roll goes that nobody took away, whatever order their Saves land in", () => {
    const reached = { crossed: 0, removed: 0, keptAdded: 0, putBack: 0, staysGone: 0, againClosed: 0, waited: 0, unsent: 0, equalJoined: 0, equalLeft: 0, renamed: 0, undone: 0, undoGaveBack: 0, undoRefused: 0 };
    holds(
      fc.property(fc.array(step, { minLength: 40, maxLength: 120, size: "max" }), fc.boolean(), (steps, had) => run(steps, had, reached)),
      400,
    );
    for (const [path, count] of Object.entries(reached)) assert.ok(count > 0, `the run reached ${path}`);
  });
});

describe("two people who read one D&D Beyond character into an empty stat block", () => {
  // Two Daggers on the sheet are two rolls, one to throw with each hand.
  const sheet = ddbSheet("Lute", ["Longsword", "Dagger", "Dagger"]);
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
    const result = syncResult(plan, ticks);
    const use = editorSyncUse(result, seen, { fill, ticks });
    const save = (viewer: Viewer, ...more: PcRoll[]) => saveOver(table, viewer, opened, { stats: { ...use.stats, rolls: [...use.stats.rolls, ...more] }, level: use.level }, use.record);
    return { plan, rolls: result.stats.rolls, save };
  };
  const saveOver = (table: UndoTable, viewer: Viewer, opened: Editor["opened"], draft: PcDraft, record: DdbSyncPatch | null = null) => {
    const live = table.state.characters.bree!;
    const patch = savePatch(opened.draft, opened.had, draft, live, record);
    assert.ok(patch, "a Save with something to send");
    const op: Op = { t: "character.update", characterId: "bree", patch, expect: saveExpect(patch, live, undefined) };
    assert.ok(opSchema.safeParse(op).success);
    assert.equal(canApply(op, viewer, table.state, { canUseAsset: () => true }).ok, true);
    assert.equal(table.play(viewer, op), "ok");
  };
  /** An editor opened on the character as it is, whose Save leaves the rolls `change` makes of the ones it opened with. */
  const editor = (table: UndoTable, change: (rolls: readonly PcRoll[]) => PcRoll[]) => {
    const opened = openDraft(table.state.characters.bree!);
    const { stats, level } = opened.draft;
    return { save: (viewer: Viewer) => saveOver(table, viewer, opened, { stats: { ...stats, rolls: change(stats.rolls) }, level }) };
  };

  test("both Save: each weapon is there once, named by the stored sync record, and a third read finds nothing new", () => {
    const table = start();
    const [dm, player] = [reader(table, "d"), reader(table, "p")];
    dm.save(DM);
    assert.deepEqual(names(table.state), NAMES);
    const first = rollsOf(table.state);
    player.save(P1);
    assert.deepEqual(rollsOf(table.state), first, "the first Save's, under their ids and in their order");
    assert.deepEqual(Object.keys(table.state.characters.bree!.ddbSync!.rolls).sort(), rollsOf(table.state).map((r) => hash12(r.id)).sort());
    assert.deepEqual(reader(table, "x").plan.items.filter((i) => i.type === "roll"), []);
  });

  for (const [reopened, second] of [[DM, P1], [P1, DM]] as const) {
    test(`an editor the ${reopened.role} opened between the two Saves removes a weapon and changes another, and both stay that way`, () => {
      const table = start();
      const [one, two] = [reader(table, "a"), reader(table, "b")];
      one.save(reopened);
      const between = editor(table, (rolls) => rolls.flatMap((r) => (r.name === "Longsword" ? [] : r.id === rolls.find((d) => d.name === "Dagger")!.id ? [{ ...r, name: "Dagger +1" }] : [r])));
      two.save(second);
      between.save(reopened);
      assert.deepEqual(names(table.state), ["Dagger", "Dagger +1"]);
      const third = reader(table, "x");
      assert.deepEqual(third.plan.items.flatMap((i) => (i.type === "roll" ? [i.case] : [])), ["edited", "deleted"], "a third read knows both, and finds nothing new");
      assert.deepEqual(third.rolls, rollsOf(table.state), "nor does it bring either back by itself");
    });
  }

  test("the DM's Undo of the second Save leaves the player's own, with the record that names them", () => {
    const table = start();
    const [dm, player] = [reader(table, "d"), reader(table, "p")];
    player.save(P1);
    const before = table.state.characters.bree!;
    dm.save(DM, roll("whip", "Whip"));
    assert.deepEqual(names(table.state), [...NAMES, "Whip"]);
    assert.equal(table.undo(DM, "setup"), "ok");
    assert.deepEqual(rollsOf(table.state), before.stats!.rolls);
    assert.deepEqual(table.state.characters.bree!.ddbSync, before.ddbSync);
  });
});
