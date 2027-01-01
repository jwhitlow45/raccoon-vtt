import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { CHARACTER_CHANGED } from "#shared/limits.ts";
import type { Character, PcRoll, PcStats, RoomState, Viewer } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import { readDdbCharacter } from "#shared/ddb/read.ts";
import { canApply } from "#shared/permissions.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { opSchema, type DdbSyncPatch, type Op } from "#shared/protocol.ts";
import type { PcFill } from "#shared/rules/pcFill.ts";
import { defaultTicks, hash12, planSync, rollHash, sameRecord, syncPatch, syncResult, type FieldValue, takesTheirs, type SyncPlan } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { DM, P1, P2, character, room } from "#shared/testutil.ts";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import { replayPending } from "../../state/store.ts";
import type { RoomView } from "../../state/types.ts";
import { ddbSheet } from "./ddbTesting.ts";
import { editedRoll, newRoll, openDraft, savePatch, type PcDraft, type SheetRecord } from "./draft.ts";
import { changedMeanwhile, editorSyncPlan, editorSyncUse, openFlow, saveExpect, sheetRecord, sheetSave, stepFlow, type FlowEvent, type FlowState } from "./flow.ts";
import { openingOn } from "./open.ts";

/*
 * The DM and two players with Bree's stat block editor open at once: each
 * opens it, adds, changes and removes rolls, saves, closes and opens it
 * again, while the ops and the answers cross on the way in any order. They
 * sometimes type the same Whip, or read in the next Dagger of one D&D Beyond
 * character, with the sync record that links it. So two of them hold the
 * same one under two ids, and a third editor opens between two such Saves
 * too. The Daggers change there now and then, so two reads of one differ.
 * The DM undoes now and then. Each device sees the room as its last message
 * left it, with its own unanswered Saves on top, as the store shows them
 * (state/store.ts replayPending), and loses its connection now and then. An
 * editor opened again meanwhile waits, or opens on the room's copy (open.ts
 * openingOn). The ops go through the room's own permissions, reducer and
 * undo. Invariants of every Save that lands:
 *
 * - each roll its editor opened with was in the room under that id, so
 *   removing or changing it reaches the room's,
 * - a roll goes only when the editor that saved took it away,
 * - what the editor changed is there as it had it, and so is what it added,
 *   under its own id or as an equal roll that was there already,
 * - a Dagger it read in that someone else's read put there meanwhile is that
 *   one, as this editor has it, or as someone typed it there where this one
 *   holds it just as it was read, and no Dagger is linked twice,
 * - what a pass takes is the last one's who picked it, whatever else of the
 *   roll was changed,
 * - every other roll is as it was, under its id and in its place,
 * - the sync record names each roll read here by the id it is stored under,
 *   and still names every roll it named that is there,
 * - over a block an Undo took away meanwhile, the editor's own rolls are
 *   there as it had them, and no others,
 * - a re-sync that has no record to go by then takes away no Dagger that
 *   anybody changed or picked a pass for,
 *
 * and every Save lands, with nothing told, whatever landed before it. An
 * Undo takes back the DM's newest Save alone, or nothing at all.
 */

type Out = { op: Extract<Op, { t: "character.update" }>; from: Editor };
/** `read`: the sync record's entries of the rolls read from D&D Beyond here. */
type Editor = { opened: ReturnType<typeof openDraft>; flow: FlowState; closed: boolean; read: DdbSyncPatch["rolls"] };
type Message = { room: RoomState; answer?: { out: Out; taken: boolean } };
/** `room` is the room as last heard, and `pending` this device's Saves with no answer yet. */
type Device = { viewer: Viewer; room: RoomState; pending: Out[]; online: boolean; inbox: Message[]; outbox: Out[]; editor: Editor | null };

type Step =
  | { t: "edit"; who: number; at: number; how: "add" | "addEqual" | "read" | "pass" | "change" | "remove" | "reorder" }
  | { t: "save" | "close" | "arrive" | "hear" | "connection"; who: number }
  /** The Daggers' damage changes in D&D Beyond. */
  | { t: "sheet" }
  | { t: "undo" };

const who = fc.nat(2);
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 12, arbitrary: fc.record({ t: fc.constant("edit" as const), who, at: fc.nat(5), how: fc.constantFrom("add" as const, "addEqual" as const, "read" as const, "read" as const, "pass" as const, "change" as const, "remove" as const, "reorder" as const) }) },
  { weight: 16, arbitrary: fc.record({ t: fc.constantFrom("save" as const, "arrive" as const, "arrive" as const, "hear" as const, "hear" as const), who }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("close" as const), who }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("connection" as const), who }) },
  { weight: 1, arbitrary: fc.constant({ t: "undo" as const }) },
  { weight: 2, arbitrary: fc.constant({ t: "sheet" as const }) },
);

const roll = (id: string, name: string): PcRoll => ({ ...newRoll("weapon", id), name, dice: [{ formula: "1d8", mod: true, type: "slashing" }] });
const START: PcStats = { ...(structuredClone(EMPTY_PC_STATS) as PcStats), rolls: [roll("a", "Longsword"), roll("b", "Dagger"), roll("c", "Longbow")] };
/** The key of D&D Beyond's first Dagger, its second and so on. */
const daggerKey = (n: number): string => `w:${hash12(`Read #${n}`)}`;
/** What a roll holds, whatever its id. */
const held = ({ id: _id, ...r }: PcRoll): string => JSON.stringify(r);
/** The record a Save brings for the rolls its editor read from D&D Beyond, over the one it opened with, null with none read. */
const recordOf = (e: Editor): DdbSyncPatch | null => (Object.keys(e.read).length > 0 ? { base: {}, rolls: { ...e.opened.ddbSync?.rolls, ...e.read } } : null);
const rollsOf = (state: RoomState): PcRoll[] => state.characters.bree!.stats?.rolls ?? [];
/** What a device shows: the room as last heard, with its own unanswered Saves on top. */
const seen = (d: { viewer: Viewer; room: RoomState; pending: readonly { op: Extract<Op, { t: "character.update" }> }[]; online: boolean }): Pick<RoomView, "view" | "confirmed" | "pending" | "connection"> => {
  const confirmed = d.room as unknown as ProjectedState;
  const pending = d.pending.map(({ op }, i) => ({ n: i + 1, op, at: 0 }));
  return { view: replayPending({ confirmed, seq: 1, pending, viewer: d.viewer, sceneId: "s1" }).state, confirmed, pending, connection: d.online ? "open" : "reconnecting" };
};

function run(steps: readonly Step[], had: boolean, reached: Record<string, number>): void {
  let made = 0;
  /** The hash of every Dagger a read gave. */
  const given = new Set<string>();
  /** The Daggers' bonus in D&D Beyond by now. */
  let bonus = 0;
  const table = new UndoTable(room({ characters: { bree: character("bree", { name: "Bree", ownerIds: [P1.memberId, P2.memberId], ...(had ? { stats: START } : {}) }) } }));
  /** The DM's Saves an Undo can take back, the newest last, each with the room's op it was. */
  const saves: { before: PcRoll[]; after: PcRoll[]; seq: number }[] = [];
  const devices: Device[] = [DM, P1, P2].map((viewer) => ({ viewer, room: table.state, pending: [], online: true, inbox: [], outbox: [], editor: null }));
  /** Every roll id the room has held. */
  const stored = new Set(rollsOf(table.state).map((r) => r.id));

  const tell = (d: Device, e: Editor, event: FlowEvent) => {
    const { state: flow, effects } = stepFlow(e.flow, event);
    e.flow = flow;
    for (const effect of effects) {
      if (effect.kind === "send") send(d, e, effect.again);
      else if (effect.kind === "close") e.closed = true;
    }
    if (e.closed && d.editor === e) d.editor = null;
  };
  const send = (d: Device, e: Editor, again?: true) => {
    const shown = seen(d).view!.characters.bree as Character;
    const save = sheetSave({ ...e.flow, record: recordOf(e) }, e.opened, again ? d.room.characters.bree : shown, shown);
    if (!save) {
      assert.deepEqual(e.flow.draft.stats.rolls, e.opened.draft.stats.rolls, "only a Save with no roll touched sends nothing");
      return tell(d, e, { t: "saved", answer: "taken" });
    }
    const { patch, expect } = save;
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
    const { opened, read } = d.editor;
    tell(d, d.editor, {
      t: "edit",
      update: (draft) => {
        const rolls = [...draft.stats.rolls];
        const i = rolls.length === 0 ? 0 : s.at % rolls.length;
        if (s.how === "add") rolls.push(roll(`n${++made}`, `Added ${made}`));
        else if (s.how === "addEqual") rolls.push(roll(`n${++made}`, "Whip"));
        else if (s.how === "read") {
          const dagger = { ...roll(`n${++made}`, "Read"), attack: { prof: true, bonus }, save: { ability: "dex" as const }, ddb: true as const };
          given.add(rollHash(dagger));
          const linked = new Set([...Object.values(opened.ddbSync?.rolls ?? {}), ...Object.values(read)].map((e) => e.k));
          let n = 1;
          while (linked.has(daggerKey(n))) n++;
          rolls.push(dagger);
          read[hash12(dagger.id)] = { k: daggerKey(n), h: rollHash(dagger) };
        }
        else if (rolls.length === 0) return draft;
        else if (s.how === "pass") rolls[i] = editedRoll(rolls[i]!, { ...rolls[i]!, save: { ability: "dex", ...rolls[i]!.save, onPass: ++made % 2 ? "half" : "none" } });
        else if (s.how === "remove") rolls.splice(i, 1);
        else if (s.how === "reorder") rolls.push(...rolls.splice(i, 1));
        else rolls[i] = editedRoll(rolls[i]!, { ...rolls[i]!, name: `Changed ${++made}` });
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
      const was = table.state.characters.bree!;
      const before = rollsOf(table.state);
      const steps = table.stacks.depth(DM.memberId, "setup").undo;
      assert.equal(table.play(d.viewer, out.op), "ok");
      const after = rollsOf(table.state);
      for (const r of after) stored.add(r.id);
      // An empty block saved over someone else's changes nothing, and leaves no step to undo.
      if (table.stacks.depth(DM.memberId, "setup").undo > steps) saves.push({ before, after, seq: table.seq });
      landed(out.from, was, after);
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
  const landed = (e: Editor, { stats, ddbSync }: Character, after: readonly PcRoll[]) => {
    const { ddbSync: _record, ...bare } = table.state.characters.bree!;
    const plan = planSync({ mode: "resync", stats: bare.stats, level: bare.level, character: bare, fill: { source: "ddb", stats: { rolls: [] }, actor: {}, warnings: [], read: { weapon: true, spell: true, other: true } }, newId: () => "none" });
    const left = syncResult(plan, defaultTicks(plan)).stats.rolls;
    const touched = after.filter((r) => !given.has(rollHash(r)) || r.save?.onPass !== undefined);
    assert.deepEqual(left.filter((r) => touched.some((t) => t.id === r.id)), touched, "a re-sync takes away only what nobody touched");
    if (left.length < after.length) reached.takenAway!++;
    if (e.opened.had && !stats) {
      reached.restored!++;
      assert.deepEqual(after, e.flow.draft.stats.rolls, "the whole draft, over a block that is gone");
      const own = recordOf(e) ?? e.opened.ddbSync;
      assert.deepEqual(table.state.characters.bree!.ddbSync?.rolls, own?.rolls, "with the record that names its rolls");
      return;
    }
    const before = stats?.rolls ?? [];
    const [was, mine, there, now] = [e.opened.draft.stats.rolls, e.flow.draft.stats.rolls, before, after].map((list) => new Map(list.map((r) => [r.id, r]))) as [Map<string, PcRoll>, Map<string, PcRoll>, Map<string, PcRoll>, Map<string, PcRoll>];
    for (const r of was.values()) assert.ok(stored.has(r.id), `opened on ${r.name} under an id the room never held`);
    // The Daggers read in here that another's read put there meanwhile, each one's id to that one's.
    const same = new Map<string, string>();
    for (const r of mine.values()) {
      const k = recordOf(e)?.rolls[hash12(r.id)]?.k;
      if (there.has(r.id) || JSON.stringify(was.get(r.id)) === JSON.stringify(r) || !k) continue;
      const theirs = before.find((b) => !was.has(b.id) && !mine.has(b.id) && ddbSync?.rolls[hash12(b.id)]?.k === k);
      if (theirs) same.set(r.id, theirs.id);
    }
    /** A roll this editor and the room both have, as the Save should leave it: what a pass takes apart from the rest. */
    const over = (id: string, as = id): PcRoll => {
      const [w, m, t] = [was.get(id), mine.get(id)!, there.get(as)!];
      const asRead = id !== as && rollHash(m) === recordOf(e)!.rolls[hash12(id)]!.h && rollHash(t) !== ddbSync!.rolls[hash12(as)]!.h;
      if (asRead) reached.typedThere!++;
      const rest = asRead || (w && rollHash(w) === rollHash(m)) ? t : m;
      const picked = m.save?.onPass !== w?.save?.onPass;
      if (!picked && t.save?.onPass !== m.save?.onPass) reached.passKept!++;
      const onPass = (picked || !t.save ? m : t).save?.onPass;
      const edited = [m, t].some((r) => !r.ddb && (!w || w.ddb));
      return JSON.parse(JSON.stringify({ ...rest, id: as, ...(rest.save ? { save: { ...rest.save, onPass } } : {}), ddb: edited ? undefined : rest.ddb })) as PcRoll;
    };
    for (const [id, as] of same) {
      assert.deepEqual([now.has(id), now.get(as)], [false, over(id, as)], "one Dagger");
      reached[rollHash(there.get(as)!) === rollHash(mine.get(id)!) ? "readAlike" : "readApart"]!++;
    }
    const joinedAs = new Set(same.values());
    const changed = (id: string) => mine.has(id) && JSON.stringify(mine.get(id)) !== JSON.stringify(was.get(id));
    for (const r of before) {
      if (joinedAs.has(r.id)) continue;
      if (was.has(r.id) && !mine.has(r.id)) {
        reached.removed!++;
        assert.equal(now.has(r.id), false, `${r.name} was taken away here`);
      } else if (!changed(r.id)) {
        assert.deepEqual(now.get(r.id), r, "a roll this Save did not touch is as it was, under its id");
        if (!was.has(r.id)) reached.keptAdded!++;
      }
    }
    const added = [...mine.values()].filter((r) => !was.has(r.id) && !there.has(r.id) && !same.has(r.id));
    for (const id of mine.keys()) {
      if (same.has(id)) continue;
      if (was.has(id) ? changed(id) : there.has(id)) {
        assert.deepEqual(now.get(id), there.has(id) ? over(id) : mine.get(id), "what was typed here is there");
        if (!there.has(id)) reached.putBack!++;
      } else if (was.has(id) && !there.has(id)) {
        reached.staysGone!++;
        assert.equal(now.has(id), false, "one taken away elsewhere and not touched here stays gone");
      }
    }
    // Of equal rolls added on both sides, as many are there as the side with the most has: the stored ones, then this editor's.
    const theirs = before.filter((r) => !was.has(r.id) && !mine.has(r.id) && !joinedAs.has(r.id));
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
    const entries = table.state.characters.bree!.ddbSync?.rolls ?? {};
    const keys = Object.values(entries).map((entry) => entry.k);
    assert.equal(new Set(keys).size, keys.length, "no Dagger is linked twice");
    const named = (r: PcRoll) => entries[hash12(r.id)] !== undefined;
    for (const r of after) if (there.has(r.id) && ddbSync?.rolls[hash12(r.id)]) assert.ok(named(r), `${r.name}, read by anyone, is still named`);
    for (const r of mine.values()) {
      if (!e.read[hash12(r.id)]) continue;
      if (now.has(r.id)) assert.ok(named(r), `${r.name}, read here, is named`);
      else if (added.includes(r)) {
        reached.renamed!++;
        assert.ok(after.some((a) => held(a) === held(r) && named(a)), `${r.name}, read here, is named by the id it is stored under`);
      }
    }
    if (recordOf(e) && Object.keys(ddbSync?.rolls ?? {}).some((id) => !recordOf(e)!.rolls[id])) reached.recordsMerged!++;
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
    if (s.t === "sheet") return void bonus++;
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
    const reached = { crossed: 0, removed: 0, keptAdded: 0, putBack: 0, staysGone: 0, againClosed: 0, waited: 0, unsent: 0, equalJoined: 0, equalLeft: 0, renamed: 0, recordsMerged: 0, restored: 0, readAlike: 0, readApart: 0, typedThere: 0, passKept: 0, takenAway: 0, undone: 0, undoGaveBack: 0, undoRefused: 0 };
    holds(
      fc.property(fc.array(step, { minLength: 40, maxLength: 120, size: "max" }), fc.boolean(), (steps, had) => run(steps, had, reached)),
      400,
    );
    for (const [path, count] of Object.entries(reached)) assert.ok(count > 0, `the run reached ${path}`);
  });
});

/** Every value of a block but its rolls, by name: what one person changes and another must not lose. */
const valuesOf = ({ rolls: _rolls, adjust: { saves: savesBy, skills: skillsBy, ...adjust }, abilities, saves, skills, defenses, ...single }: PcStats): Map<string, unknown> =>
  new Map(Object.entries({ abilities, adjust, savesBy, skillsBy, skills, defenses, single, saves: Object.fromEntries(saves.map((k) => [k, true])) }).flatMap(([part, values]) => Object.entries(values ?? {}).map(([name, value]) => [`${part} ${name}`, value] as const)));

describe("two editors whose Saves cross", () => {
  /** A block with some of every value, few enough names that two people often mean the same one. */
  const block: fc.Arbitrary<PcStats> = fc.record({
    wis: fc.integer({ min: 14, max: 16 }),
    cha: fc.integer({ min: 14, max: 16 }),
    saves: fc.subarray(["dex", "wis"] as const),
    skills: fc.record({ perception: fc.constantFrom("prof" as const, "expert" as const), arcana: fc.constant("prof" as const) }, { requiredKeys: [] }),
    defenses: fc.record({ fire: fc.constantFrom("resistant" as const, "immune" as const), cold: fc.constant("immune" as const) }, { requiredKeys: [] }),
    adjust: fc.record({ init: fc.integer({ min: 1, max: 2 }), dex: fc.constant(1), wis: fc.constant(2), arcana: fc.constant(3) }, { requiredKeys: [] }),
    alert: fc.boolean(),
  }).map(({ wis, cha, saves, skills, defenses, adjust: { init, dex, wis: wisSave, arcana }, alert }) => ({
    ...(structuredClone(EMPTY_PC_STATS) as PcStats),
    abilities: { ...EMPTY_PC_STATS.abilities, wis, cha },
    saves: [...saves],
    skills: { ...skills },
    defenses: { ...defenses },
    adjust: { ...(init ? { init } : {}), ...(dex || wisSave ? { saves: { ...(dex ? { dex } : {}), ...(wisSave ? { wis: wisSave } : {}) } } : {}), ...(arcana ? { skills: { arcana } } : {}) },
    ...(alert ? { alert: true as const } : {}),
  }));

  test("each keeps what they changed, and the later Save has what both did", () => {
    const reached = { crossed: 0, kept: 0, both: 0, removed: 0 };
    holds(
      fc.property(block, block, block, (start, dms, theirs) => {
        const table = new UndoTable(room({ characters: { bree: character("bree", { name: "Bree", ownerIds: [P1.memberId], stats: start }) } }));
        const save = (draft: PcStats) => {
          const live = table.state.characters.bree!;
          const patch = savePatch({ stats: start, level: undefined }, true, { stats: draft, level: undefined }, live);
          const expect = patch ? saveExpect(patch, live, undefined) : undefined;
          return patch && ({ t: "character.update", characterId: "bree", patch, ...(expect ? { expect } : {}) } satisfies Op);
        };
        const [first, second] = [save(dms), save(theirs)];
        if (first) assert.equal(table.play(DM, first), "ok");
        if (second) {
          const allowed = canApply(second, P1, table.state, { canUseAsset: () => true });
          if (!allowed.ok) {
            assert.equal(allowed.message, CHARACTER_CHANGED);
            assert.equal(changedMeanwhile(second.expect, table.state.characters.bree), "again");
            reached.crossed++;
          }
          assert.equal(table.play(P1, allowed.ok ? second : save(theirs)!), "ok");
        }
        const [was, dm, player, now] = [start, dms, theirs, table.state.characters.bree!.stats!].map(valuesOf) as [Map<string, unknown>, Map<string, unknown>, Map<string, unknown>, Map<string, unknown>];
        for (const name of new Set([...was.keys(), ...dm.keys(), ...player.keys(), ...now.keys()])) {
          const [byDm, byPlayer] = [dm, player].map((mine) => mine.get(name) !== was.get(name));
          assert.deepEqual(now.get(name), (byPlayer ? player : byDm ? dm : was).get(name), name);
          if (byDm && !byPlayer) reached.kept++;
          if (byDm && byPlayer) reached.both++;
          if ((byDm || byPlayer) && !now.has(name)) reached.removed++;
        }
      }),
      1000,
    );
    for (const [path, count] of Object.entries(reached)) assert.ok(count > 0, `the run reached ${path}`);
  });
});

/*
 * "Whose value is this", for the DM and a player who import, re-sync, save
 * and type in any order, with a Save on its way and no connection now and
 * then, while D&D Beyond changes too. The model is the number itself: D&D
 * Beyond gives even ones and people type odd ones, and none comes twice.
 * Every review, the editor's and the re-sync dialog's, has to agree with
 * it before anyone ticks a line:
 *
 * - what it calls the player's own ("kept") is a number someone typed, a
 *   weapon someone removed, or a number a tick has left as it is,
 * - once it knows what D&D Beyond last gave, no number someone typed is
 *   replaced, and none that the editor's last review left as it is.
 *
 * Both hold when two reads cross too: a Save with a read of its own goes
 * out or lands after someone else's import or re-sync since its editor
 * opened, or it brings back a number the record already has while another
 * editor holds a read. The numbers then come from reads of two ages, and the
 * record the Save leaves has each one's own (pcSync.ts recordOver).
 *
 * Two things escape the first one, where three reads or two Saves cross. The
 * number then stays as it is until someone takes D&D Beyond's:
 *
 * - `broughtBack`: a Save puts back the number the record has, of which the
 *   record shows no trace, while another's editor holds a newer read that
 *   leaves that field as it is. So does a maximum HP that a Save found there
 *   already, and so never sent, when it changes on the way.
 * - `overtaken`: a page whose own Save is about to go again shows that
 *   Save's record over the room's until it has.
 *
 * The numbers are a score and a weapon in the block, and AC and maximum HP
 * beside it, which are typed on the character and not in the editor. One
 * score alone, since a Save puts each on by itself (draft.test.ts).
 */

const MOST = { dex: 30, sword: 99, ac: 60, hpMax: 900 };
type Name = keyof typeof MOST;
/** What the reader ticks: nothing changed, everything as D&D Beyond has it, or everything that can stay as it is. */
type Ticks = "first" | "theirs" | "mine";
type Order =
  | { t: "sheet"; name: Name }
  | { t: "type"; who: number; name: Name }
  | { t: "read" | "resync"; who: number; ticks: Ticks }
  | { t: "remove" | "save" | "close" | "arrive" | "connection"; who: number };
type Start = "no block" | "typed" | "synced";
/** The numbers a review left as they are by a tick, and how many reads had been saved by then. */
type Left = { numbers: ReadonlySet<string>; reads: number };
/** An editor. `read`: it has used a D&D Beyond read, and `over` is the character as it was then. `reads`: how many had been saved where it opened. */
type Sitting = { opened: ReturnType<typeof openDraft>; flow: FlowState; read: boolean; over?: Character; reads: number; left: Left };
type Sent = { op: Extract<Op, { t: "character.update" }>; from: Sitting };
type Person = { viewer: Viewer; room: RoomState; reads: number; pending: Sent[]; online: boolean; editor: Sitting | null };

const hand = fc.nat(1);
const name = fc.constantFrom(...(Object.keys(MOST) as Name[]));
const order: fc.Arbitrary<Order> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ t: fc.constant("sheet" as const), name }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant("type" as const), who: hand, name }) },
  { weight: 9, arbitrary: fc.record({ t: fc.constantFrom("read" as const, "read" as const, "resync" as const), who: hand, ticks: fc.constantFrom<Ticks>("first", "first", "first", "theirs", "mine") }) },
  { weight: 10, arbitrary: fc.record({ t: fc.constantFrom("save" as const, "save" as const, "arrive" as const, "arrive" as const, "close" as const), who: hand }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constantFrom("connection" as const, "connection" as const, "remove" as const), who: hand }) },
);

const typed = (value: FieldValue): boolean => typeof value === "number" && value % 2 === 1;
/** The score of a block no one gave one. In a block made by hand it stays through the first re-sync, as the rest of the block does. */
const BLANK = EMPTY_PC_STATS.abilities.dex;
const sword = (id: string, n: number): PcRoll => ({ ...newRoll("weapon", id), name: "Longsword", dice: [{ formula: `1d6+${n}`, mod: true, type: "slashing" }] });
/** The number a line of a review is about, by its field. */
const numberOf = (i: SyncPlan["items"][number] | SyncPlan["also"][number]): string => (i.type === "roll" ? `sword ${swordNumber(i.mine)}` : i.type === "resource" ? i.id : `${i.key} ${String(i.now)}`);
/** The same number on a character, and what a sync record says D&D Beyond last gave for it. */
const numberIn = (who: { stats?: PcStats; actor?: Character["actor"] }, of: Name): unknown => (of === "dex" ? who.stats?.abilities.dex : of === "sword" ? swordNumber(who.stats?.rolls[0]) : of === "ac" ? who.actor?.ac : who.actor?.hp.max);
const givenIn = (record: DdbSyncPatch | undefined, of: Name): unknown => (of === "dex" ? record?.base.abilities?.dex : of === "sword" ? Object.values(record?.rolls ?? {})[0]?.h : record?.base[of]);
const swordNumber = (r: PcRoll | undefined): number | undefined => (r ? Number(r.dice[0]!.formula.slice(4)) : undefined);

function inOrder(orders: readonly Order[], start: Start, reached: Record<string, number>): void {
  let ids = 0;
  let removed = false;
  /** The reads saved so far. */
  let reads = 0;
  const newId = () => `r${++ids}`;
  const last: Record<Name, number> = { dex: 12, sword: 12, ac: 12, hpMax: 12 };
  const sheet = { ...last };
  /** The next number of D&D Beyond's (even) or of a person's (odd), or null once the field holds no higher one. */
  const next = (of: Name, odd: boolean): number | null => {
    const n = last[of] + ((last[of] % 2 === 1) === odd ? 2 : 1);
    return n > MOST[of] ? null : (last[of] = n);
  };
  const fill = (): PcFill => ({
    source: "ddb",
    stats: { abilities: { ...EMPTY_PC_STATS.abilities, dex: sheet.dex }, rolls: [sword(newId(), sheet.sword)] },
    actor: { ac: sheet.ac, hpMax: sheet.hpMax },
    warnings: [],
    read: { weapon: true, spell: true, other: true },
  });

  const own = start === "no block" ? {} : { stats: { ...(structuredClone(EMPTY_PC_STATS) as PcStats), abilities: { ...EMPTY_PC_STATS.abilities, dex: 11 }, rolls: [sword("own", 11)] } };
  const bree = character("bree", { name: "Bree", ownerIds: [P1.memberId], ...(start === "synced" ? {} : own) });
  const table = new UndoTable(room({ characters: { bree: { ...bree, actor: { ...bree.actor, ac: start === "typed" ? 11 : 10, hp: { cur: 10, max: start === "typed" ? 11 : 10, temp: 0 } } } } }));
  const people: Person[] = [DM, P1].map((viewer) => ({ viewer, room: table.state, reads: 0, pending: [], online: true, editor: null }));
  const hear = (p: Person) => {
    p.room = table.state;
    p.reads = reads;
  };
  const play = (viewer: Viewer, op: Op, read = false) => {
    assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    const allowed = canApply(op, viewer, table.state, { canUseAsset: () => true });
    const before = table.state.characters.bree!.ddbSync;
    if (allowed.ok) assert.equal(table.play(viewer, op), "ok");
    const keys = Object.values(table.state.characters.bree!.ddbSync?.rolls ?? {}).map((e) => e.k);
    assert.equal(new Set(keys).size, keys.length, "one Longsword of D&D Beyond's is one roll's");
    if (allowed.ok && read) {
      reads++;
      const moved = !before || !sameRecord(before, table.state.characters.bree!.ddbSync);
      for (const p of people) if (p.viewer !== viewer) for (const e of [...p.pending.map((sent) => sent.from), ...(p.editor && !moved ? [p.editor] : [])]) crosses(e, reads);
    }
    for (const p of people) if (p.online) hear(p);
    return allowed;
  };

  /** The numbers a Save put back to what the record has, which another's newer read leaves as they are, at its next review or its Save. */
  const broughtBack = new Set<string>();
  const marks = ({ opened, flow, over }: Sitting, now: Character, lands?: Sent["op"]) => {
    const brought = sheetRecord(flow, opened, now);
    // A maximum the Save found there already, and so never sent, changed on its way.
    if (lands && !lands.patch.actor?.hp && ![undefined, now.actor.hp.max].includes(brought.beside.hpMax)) broughtBack.add(`hpMax ${now.actor.hp.max}`);
    for (const of of Object.keys(MOST) as Name[]) {
      const block = of === "dex" || of === "sword";
      const [was, before] = [block ? opened.draft : over!, block ? brought.made.block : brought.made.beside];
      const sets = block ? numberIn(flow.draft, of) !== numberIn(was, of) : brought.beside[of] !== undefined;
      const [old, mine, theirs] = [before, brought.mine ?? undefined, now.ddbSync].map((r) => givenIn(r, of));
      if (sets || mine === old || theirs !== old || numberIn(now, of) === numberIn(was, of)) continue;
      broughtBack.add(`${of === "sword" ? of : block ? "abilities.dex" : of} ${String(numberIn(now, of))}`);
      reached.broughtBack!++;
    }
  };
  /** Every number a tick has left as it is, which is the player's own from then on. */
  const left = new Set<string>();
  const leaves = (plan: SyncPlan, ticks: ReadonlySet<string>): Set<string> => {
    const out = new Set([...plan.items, ...plan.also].filter((i) => (i.type === "also" || i.section === "replaces") && !takesTheirs(i, ticks)).map((i) => numberOf(i)));
    for (const n of out) left.add(n);
    return out;
  };
  /**
   * `knows`: what this review can tell a typed number by, for the block and for the fields beside it. `stays`: the numbers the last review
   * of the same editor left. `overtaken`: the page still shows a Save of its own that the room will not take as it is.
   */
  const agrees = (plan: SyncPlan, knows: { block: boolean; beside: boolean }, stays: ReadonlySet<string> = new Set(), overtaken = false) => {
    for (const i of [...plan.items, ...plan.also]) {
      if (!stays.has(numberOf(i))) continue;
      reached.stays!++;
      assert.equal(i.type === "also" ? i.on : i.section === "changes", false, `${numberOf(i)} was left as it is, and is replaced`);
    }
    for (const i of plan.items) {
      if (i.type === "resource") continue;
      const now = i.type === "roll" ? swordNumber(i.mine) : i.now;
      const says = `${i.type === "roll" ? `the Longsword (${i.case})` : i.key} at ${String(now)}`;
      if (i.section === "kept") {
        if (overtaken || broughtBack.has(numberOf(i))) continue;
        reached.kept!++;
        assert.ok(i.type === "roll" && i.case === "deleted" ? removed : typed(now) || left.has(numberOf(i)) || (i.type === "field" && now === BLANK), `${says} is called the player's own, and nobody typed or removed it`);
      } else if (i.section === "changes" && knows.block) {
        reached.changes!++;
        assert.equal(typed(now), false, `${says} was typed, and is replaced`);
      }
    }
    for (const a of plan.also) {
      if (!knows.beside) continue;
      reached.beside!++;
      assert.equal(a.on && typed(a.now), false, `${a.key} at ${String(a.now)} was typed, and is replaced`);
    }
  };
  /** A tick under "Replaces your changes" keeps, and every other one takes. */
  const ticksOf = (plan: SyncPlan, ticks: Ticks): Set<string> =>
    ticks === "first" ? defaultTicks(plan) : new Set([...plan.items, ...plan.also].filter((i) => (i.type !== "also" && i.section === "replaces") === (ticks === "mine")).map((i) => i.id));

  const readsSeen = (p: Person) => p.reads + p.pending.filter((sent) => sent.from.read).length;
  const crosses = (e: Sitting, now: number) => {
    if (e.read && e.reads !== now) reached.crossed!++;
  };
  const tell = (p: Person, e: Sitting, event: FlowEvent) => {
    const { state, effects } = stepFlow(e.flow, event);
    e.flow = state;
    for (const effect of effects) if (effect.kind === "send") send(p, e, effect.again);
    if (e.flow.closed && p.editor === e) p.editor = null;
  };
  const send = (p: Person, e: Sitting, again?: true) => {
    const shown = seen(p).view!.characters.bree as Character;
    const save = sheetSave(e.flow, e.opened, again ? p.room.characters.bree : shown, shown);
    if (!save) return tell(p, e, { t: "saved", answer: "taken" });
    const { patch, expect } = save;
    crosses(e, readsSeen(p));
    p.pending.push({ from: e, op: { t: "character.update", characterId: "bree", patch, ...(expect ? { expect } : {}) } });
  };
  /** The editor `p` has open and free to type in, opened now if there is none. */
  const editor = (p: Person): Sitting | null => {
    if (p.editor) return p.editor.flow.saving ? null : p.editor;
    const on = openingOn(seen(p), "bree");
    if (!on) return null;
    if (on.unsent) reached.unsent!++;
    const opened = openDraft(on.character!);
    return (p.editor = { opened, flow: openFlow(opened.draft), read: false, reads: on.unsent ? p.reads : readsSeen(p), left: { numbers: new Set(), reads: 0 } });
  };
  const resync = (p: Person, how: Ticks) => {
    const who = p.room.characters.bree!;
    // Its button stands under a block, and Apply is told no while something it writes changes.
    if (!p.online || p.pending.length > 0 || !who.stats) return;
    const plan = planSync({ mode: "resync", stats: who.stats, level: who.level, character: who, fill: fill(), newId });
    agrees(plan, { block: who.ddbSync !== undefined, beside: who.ddbSync !== undefined });
    const ticks = ticksOf(plan, how);
    leaves(plan, ticks);
    const sent = syncPatch(who, syncResult(plan, ticks));
    if (sent) assert.equal(play(p.viewer, { t: "character.update", characterId: "bree", ...sent }, true).ok, true);
  };
  const act = (s: Order) => {
    if (s.t === "sheet") return void (sheet[s.name] = next(s.name, false) ?? sheet[s.name]);
    const p = people[s.who]!;
    if (s.t === "resync") return resync(p, s.ticks);
    if (s.t === "type" && (s.name === "ac" || s.name === "hpMax")) {
      const n = next(s.name, true);
      if (n !== null && p.online) play(p.viewer, { t: "character.update", characterId: "bree", patch: { actor: s.name === "ac" ? { ac: n } : { hp: { max: n } } } });
      return;
    }
    if (s.t === "connection") {
      p.online = !p.online;
      if (p.online) hear(p);
      return;
    }
    if (s.t === "arrive") {
      const sent = p.online ? p.pending.shift() : undefined;
      if (!sent) return;
      crosses(sent.from, reads);
      if (sent.from.read) marks(sent.from, table.state.characters.bree!, sent.op);
      if (play(p.viewer, sent.op, sent.from.read).ok) return tell(p, sent.from, { t: "saved", answer: "taken" });
      reached.again!++;
      assert.equal(changedMeanwhile(sent.op.expect, p.room.characters.bree), "again");
      return tell(p, sent.from, { t: "again" });
    }
    if (s.t === "save" || s.t === "close") return p.editor ? tell(p, p.editor, { t: s.t }) : undefined;
    const e = editor(p);
    if (!e) return;
    if (s.t === "read") {
      const who = seen(p).view!.characters.bree as Character;
      const read = fill();
      const plan = editorSyncPlan(read, e.flow, e.opened, who, newId);
      for (const s of [...p.pending.map((sent) => sent.from), e]) if (s.read) marks(s, p.room.characters.bree!);
      agrees(plan, { block: e.read || e.opened.ddbSync !== undefined, beside: e.read || who.ddbSync !== undefined }, e.left.reads === readsSeen(p) ? e.left.numbers : undefined, p.pending.some((sent) => changedMeanwhile(sent.op.expect, p.room.characters.bree) !== null));
      if (e.read) reached.readAgain!++;
      const ticks = ticksOf(plan, s.ticks);
      e.left = { numbers: leaves(plan, ticks), reads: readsSeen(p) };
      const sync = editorSyncUse(syncResult(plan, ticks), e.opened, who, { fill: read, ticks });
      tell(p, e, { t: "open", step: "ddb" });
      tell(p, e, { t: "read", fill: read, lines: [], ticks });
      tell(p, e, { t: "use", sync });
      e.read = true;
      e.over = who;
      return;
    }
    if (s.t === "remove") removed = true;
    const n = s.t === "type" ? next(s.name, true) : null;
    if (s.t === "type" && n === null) return;
    tell(p, e, {
      t: "edit",
      update: (d) => {
        if (s.t === "type" && s.name === "dex") return { ...d, stats: { ...d.stats, abilities: { ...d.stats.abilities, dex: n! } } };
        const rolls = d.stats.rolls.flatMap((r) => (s.t === "remove" ? [] : [sword(r.id, n!)]));
        return { ...d, stats: { ...d.stats, rolls: s.t === "remove" || rolls.length > 0 ? rolls : [sword(newId(), n!)] } };
      },
    });
  };

  if (start === "synced") {
    act({ t: "read", who: 0, ticks: "first" });
    act({ t: "save", who: 0 });
    act({ t: "arrive", who: 0 });
  }
  for (const s of orders) act(s);
  for (const who of [0, 1]) if (!people[who]!.online) act({ t: "connection", who });
  for (let i = 0; people.some((p) => p.pending.length > 0); i++) {
    assert.ok(i < 100, "the Saves settle");
    for (const who of [0, 1]) act({ t: "arrive", who });
  }
  // Whatever the last Save left, the next re-sync still knows whose each number is.
  for (const of of Object.keys(MOST) as Name[]) act({ t: "sheet", name: of });
  act({ t: "resync", who: 0, ticks: "first" });
}

describe("imports, Saves, re-syncs and typing in any order", () => {
  test("a review calls a number the player's own only when someone typed it, and replaces none that someone typed", () => {
    const reached = { kept: 0, stays: 0, changes: 0, beside: 0, readAgain: 0, unsent: 0, again: 0, crossed: 0, broughtBack: 0 };
    holds(
      fc.property(fc.array(order, { minLength: 4, maxLength: 40, size: "max" }), fc.constantFrom<Start>("no block", "typed", "synced"), (orders, start) => inOrder(orders, start, reached)),
      600,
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
  const reader = (table: UndoTable, tag: string, read = sheet) => {
    let n = 0;
    const newId = () => `${tag}${++n}`;
    const seen = table.state.characters.bree!;
    const opened = openDraft(seen);
    const fill = readDdbCharacter(read, newId)!;
    const plan = editorSyncPlan(fill, openFlow(opened.draft), opened, seen, newId);
    const ticks = defaultTicks(plan);
    const result = syncResult(plan, ticks);
    const use = editorSyncUse(result, opened, seen, { fill, ticks });
    const brought: SheetRecord = { mine: use.record, made: use.made, beside: {}, resources: new Map() };
    const save = (viewer: Viewer, ...more: PcRoll[]) => saveOver(table, viewer, opened, { stats: { ...use.stats, rolls: [...use.stats.rolls, ...more] }, level: use.level }, brought);
    return { plan, rolls: result.stats.rolls, save };
  };
  const saveOver = (table: UndoTable, viewer: Viewer, opened: Editor["opened"], draft: PcDraft, record?: SheetRecord) => {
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

  test("a Longsword that changed in D&D Beyond between the two reads is there once, as the later Save has it, and a re-sync leaves no second one", () => {
    const grown = structuredClone(sheet);
    grown.inventory[0]!.definition.damage.diceString = "1d8";
    for (const [player, dms, again] of [[grown, sheet, []], [sheet, grown, ["update"]]] as const) {
      const table = start();
      const late = reader(table, "p", player);
      reader(table, "d", dms).save(DM);
      const first = rollsOf(table.state);
      late.save(P1);
      const die = (rolls: readonly PcRoll[]) => rolls.map((r) => [r.id, r.name, r.dice[0]!.formula]);
      assert.deepEqual(die(rollsOf(table.state)), die(first).map(([id, name, dice]) => [id, name, name === "Longsword" ? player.inventory[0]!.definition.damage.diceString : dice]), "under the first Save's ids, in their order");
      const next = reader(table, "x", grown);
      assert.deepEqual(next.plan.items.flatMap((i) => (i.type === "roll" ? [i.case] : [])), again);
      if (again.length > 0) next.save(DM);
      assert.deepEqual(die(rollsOf(table.state)).map(([, name, dice]) => [name, dice]).sort(), [["Dagger", "1d6"], ["Dagger", "1d6"], ["Longsword", "1d8"]]);
    }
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
