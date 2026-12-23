import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import type { RoomState } from "#shared/model.ts";
import { clientOpSchema, type ClientOp } from "#shared/protocol.ts";
import { holds } from "#shared/propertyTestutil.ts";
import type { OnAnswer, OpAnswer, RoomActions, RoomView } from "../../state/types.ts";
import { dialogScene, dressedRooms, HAND_SETTINGS, handKey, twoRooms } from "./handPlans.ts";
import { PAGE_PLACEHOLDER, withIds } from "./ops.ts";
import { landAll, previewOf, scratchRoom } from "./scratch.ts";
import { dungeonOutcome, isKeyOp, madeIds, sceneContents, sendDungeon, warmOpChecks, type DungeonOutcome, type SendFloor, type SendRoom } from "./send.ts";
import { floorKeyName } from "./words.ts";
import { DEFAULT_CONTEXT, DEFAULT_SETTINGS } from "./settings.ts";
import { NO_ANSWERS } from "../uvtt/rules.ts";

type Sent = { op: ClientOp; group: string | undefined; groupScope: string | undefined; onAnswer: OnAnswer | undefined; n: number | null };
type Shown = Pick<RoomView, "sceneId" | "sceneLoad" | "ended"> & { view: RoomState | null };

/**
 * A made dungeon, and the room the server would hold once every op of it
 * is taken: twoRooms, or dressed with a stone its trap shows and the key's
 * page its pins link, whose check follows those references through
 * `withIds`' map.
 */
function made(dressed = false) {
  const plan = dressed ? dressedRooms() : twoRooms();
  const preview = previewOf(dressed ? HAND_SETTINGS : DEFAULT_SETTINGS, "1K7QH2MXA9F3TWQ5", dialogScene(plan), DEFAULT_CONTEXT, dressed ? handKey() : null, () => plan);
  assert.ok(preview.ok);
  let id = 0;
  const fresh = withIds(preview.ops, () => `fresh-${++id}`);
  const stored = landAll(scratchRoom(), fresh.ops);
  assert.ok(stored.ok);
  return { made: { ops: fresh.ops, sceneId: fresh.sceneId, room: preview.room, ids: fresh.ids }, stored: stored.room };
}

/**
 * A room store and actions the test drives: dispatch records each op and
 * answers null where `refuseAtInput` says, and switchScene shows the asked
 * scene's stored contents after a tick, unless `loads` is off.
 */
function table(opts: { stored: RoomState | null; refuseAtInput?: (op: ClientOp, i: number) => boolean; loads?: boolean; shown?: boolean; checkMs?: number; many?: boolean }) {
  let state: Shown = { sceneId: "start", view: { ...scratchRoom(), scenes: {} } as RoomState, ended: null };
  const listeners = new Set<(s: RoomView, was: RoomView) => void>();
  const set = (next: Partial<Shown>) => {
    const was = state;
    state = { ...state, ...next };
    for (const l of [...listeners]) l(state as unknown as RoomView, was as unknown as RoomView);
  };
  const sent: Sent[] = [];
  const switched: string[] = [];
  /** Each dispatchMany call's count of ops. */
  const batches: number[] = [];
  let n = 0;
  const dispatch = (op: ClientOp, o?: { group?: string; groupScope?: string; onAnswer?: OnAnswer }) => {
    const refused = opts.refuseAtInput?.(op, sent.length) ?? false;
    const at = refused ? null : ++n;
    sent.push({ op, group: o?.group, groupScope: o?.groupScope, onAnswer: o?.onAnswer, n: at });
    return at;
  };
  const actions = {
    newId: () => "group-1",
    dispatch,
    ...(opts.many
      ? {
          dispatchMany(entries: { op: ClientOp; opts?: { group?: string; groupScope?: string; onAnswer?: OnAnswer } }[]) {
            batches.push(entries.length);
            return entries.map((e) => dispatch(e.op, e.opts));
          },
        }
      : {}),
    switchScene(sceneId: string) {
      switched.push(sceneId);
      set({ sceneLoad: { requested: sceneId } as RoomView["sceneLoad"] });
      if (opts.loads === false) return;
      setImmediate(() => set({ sceneId, sceneLoad: undefined, view: opts.stored }));
    },
  } as unknown as RoomActions;
  const store: SendRoom["store"] = {
    getState: () => state as unknown as RoomView,
    subscribe: (l: (s: RoomView, was: RoomView) => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
  // The scene exists in the DM's list once its create is taken, as the view predicts it.
  const listScene = (sceneId: string, room: RoomState | null) => {
    const scenes = { ...(state.view?.scenes ?? {}), ...(room?.scenes[sceneId] ? { [sceneId]: room.scenes[sceneId]! } : {}) };
    set({ view: { ...(state.view as RoomState), scenes } });
  };
  const room: SendRoom = { store, shown: () => opts.shown ?? true, ...(opts.checkMs !== undefined ? { checkMs: opts.checkMs } : {}) };
  return { actions, store, room, sent, switched, batches, set, listScene, state: () => state };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

async function run(answers: (i: number, op: ClientOp) => OpAnswer, o: Omit<Parameters<typeof table>[0], "stored"> & { stored?: RoomState | null; exists?: boolean; dressed?: boolean; noIds?: boolean } = {}) {
  const { made: built, stored } = made(o.dressed);
  const { ids: _ids, ...bare } = built;
  const m = o.noIds ? bare : built;
  const t = table({ ...o, stored: o.stored === undefined ? stored : o.stored });
  const progress: [number, number][] = [];
  const done = sendDungeon(m, t.actions, (a, of) => progress.push([a, of]), t.room);
  const sentAtOnce = t.sent.length;
  if (o.exists ?? true) t.listScene(m.sceneId, stored);
  for (const [i, s] of t.sent.entries()) if (s.n !== null) s.onAnswer?.(answers(i, s.op));
  const outcome = await done;
  return { outcome, t, m, progress, sentAtOnce };
}

test("DG-B: every op is dispatched in one task, in one Setup group, and every answer is counted", async () => {
  const { outcome, t, m, progress, sentAtOnce } = await run(() => "taken");
  assert.equal(sentAtOnce, m.ops.length, "all dispatched before the first await");
  assert.deepEqual(t.sent.map((s) => s.op), m.ops);
  assert.ok(t.sent.every((s) => s.group === "group-1" && s.groupScope === "setup"));
  assert.deepEqual(progress, m.ops.map((_, i) => [i + 1, m.ops.length]));
  assert.deepEqual(outcome, { k: "complete", checked: false });
  assert.deepEqual(t.switched, [m.sceneId], "the scene opens");
});

test("DG2B: with the store's dispatchMany, the scene goes alone and the rest in one call, in order, in the group, and a null there counts as refused", async () => {
  const whole = await run(() => "taken", { many: true });
  assert.deepEqual(whole.t.batches, [whole.m.ops.length - 1], "one call for all but the scene");
  assert.deepEqual(whole.t.sent.map((s) => s.op), whole.m.ops);
  assert.ok(whole.t.sent.every((s) => s.group === "group-1" && s.groupScope === "setup"));
  assert.equal(whole.sentAtOnce, whole.m.ops.length, "all dispatched before the first await");
  assert.deepEqual(whole.outcome, { k: "complete", checked: false });
  const held = await run(() => "taken", { many: true, refuseAtInput: (op) => op.t === "trap.create" });
  assert.deepEqual(held.outcome, { k: "partial" });
  assert.deepEqual(held.progress.at(-1), [held.m.ops.length, held.m.ops.length], "every op answered once");
  const noScene = await run(() => "taken", { many: true, refuseAtInput: (_op, i) => i === 0, exists: false });
  assert.deepEqual(noScene.outcome, { k: "none", lost: false });
  assert.deepEqual(noScene.t.batches, [], "nothing after a scene refused at input");
});

test("DG-B: the scene refused by the server is none, and the scene refused at input sends nothing after it", async () => {
  const refused = await run((i) => (i === 0 ? "refused" : "refused"), { exists: false });
  assert.deepEqual(refused.outcome, { k: "none", lost: false });
  assert.deepEqual(refused.t.switched, []);
  const atInput = await run(() => "taken", { refuseAtInput: (_op, i) => i === 0, exists: false });
  assert.deepEqual(atInput.outcome, { k: "none", lost: false });
  assert.equal(atInput.t.sent.length, 1, "nothing after a scene the store would not send");
  assert.deepEqual(atInput.progress.at(-1), [atInput.m.ops.length, atInput.m.ops.length]);
});

test("DG-B: a refusal after the scene is partial, and a builder ask holding the queue counts as refused", async () => {
  const later = await run((i) => (i === 4 ? "refused" : "taken"));
  assert.deepEqual(later.outcome, { k: "partial" });
  assert.deepEqual(later.t.switched, [], "a partial dungeon is not opened for the DM");
  const held = await run(() => "taken", { refuseAtInput: (op) => op.t.startsWith("build.") });
  assert.deepEqual(held.outcome, { k: "partial" });
  assert.equal(held.t.sent.length, held.m.ops.length, "the rest still go");
});

test("DG-B: lost answers are checked against the stored scene: whole is complete, checked", async () => {
  const lost = await run((i) => (i % 3 === 1 ? "unknown" : "taken"));
  assert.deepEqual(lost.outcome, { k: "complete", checked: true });
  assert.deepEqual(lost.t.switched, [lost.m.sceneId], "opened once, to be compared");
});

test("DG-B: a lost refusal leaves the stored scene short, which is unconfirmed, and so is a scene that never shows", async () => {
  const { stored } = made();
  const short = structuredClone(stored);
  for (const chunk of Object.values(short.buildChunks)) delete chunk.edges["15,5,w"];
  const lostRefusal = await run((i) => (i === 4 ? "unknown" : "taken"), { stored: short });
  assert.deepEqual(lostRefusal.outcome, { k: "unconfirmed" });
  const noTrap = structuredClone(stored);
  noTrap.traps = Object.fromEntries(Object.entries(noTrap.traps).slice(0, 1));
  assert.deepEqual((await run((i) => (i === 9 ? "unknown" : "taken"), { stored: noTrap })).outcome, { k: "unconfirmed" });
  const expired = await run(() => "unknown", { loads: false, checkMs: 20 });
  assert.deepEqual(expired.outcome, { k: "unconfirmed" });
});

test("DG-B: lost answers with no scene after are none, lost", async () => {
  const gone = await run(() => "unknown", { exists: false });
  assert.deepEqual(gone.outcome, { k: "none", lost: true });
  assert.deepEqual(gone.t.switched, []);
});

test("DG-B: a hidden dialog whose DM moved on does not pull them to the new scene", async () => {
  const { made: m, stored } = made();
  const t = table({ stored, shown: false });
  const done = sendDungeon(m, t.actions, () => {}, t.room);
  t.listScene(m.sceneId, stored);
  t.set({ sceneId: "elsewhere" });
  for (const s of t.sent) s.onAnswer?.("unknown");
  assert.deepEqual(await done, { k: "unconfirmed" });
  assert.deepEqual(t.switched, []);
  const taken = table({ stored, shown: false });
  const whole = sendDungeon(m, taken.actions, () => {}, taken.room);
  taken.listScene(m.sceneId, stored);
  taken.set({ sceneId: "elsewhere" });
  for (const s of taken.sent) s.onAnswer?.("taken");
  assert.deepEqual(await whole, { k: "complete", checked: false });
  assert.deepEqual(taken.switched, [], "complete, but the DM is left where they went");
  const stayed = table({ stored, shown: false });
  const back = sendDungeon(m, stayed.actions, () => {}, stayed.room);
  stayed.listScene(m.sceneId, stored);
  for (const s of stayed.sent) s.onAnswer?.("unknown");
  assert.deepEqual(await back, { k: "complete", checked: true }, "hidden on the scene it started on, the check still runs");
});

/** A send behind a dialog hidden before its last answers, what `made` heard, and the answers it got. `then` runs once the answers are in. */
async function hidden(answers: (i: number, op: ClientOp) => OpAnswer, o: { stored?: RoomState; shown?: boolean; before?: Partial<Shown>; then?: (t: ReturnType<typeof table>) => void } = {}) {
  const { made: m, stored } = made();
  const t = table({ stored: o.stored ?? stored, shown: o.shown ?? false });
  const heard: { id: string; switched: number }[] = [];
  /** Scenes switched to so far, each time `opening` was heard. */
  const opening: number[] = [];
  const done = sendDungeon(m, t.actions, () => {}, { ...t.room, opening: () => opening.push(t.switched.length), made: (id) => heard.push({ id, switched: t.switched.length }) });
  t.listScene(m.sceneId, stored);
  if (o.before) t.set(o.before);
  for (const [i, s] of t.sent.entries()) s.onAnswer?.(answers(i, s.op));
  o.then?.(t);
  return { outcome: await done, heard, opening, m, t };
}

test("a dungeon complete behind a hidden dialog is told as made once, as its scene opens, and one on screen tells its own Make", async () => {
  const taken = await hidden(() => "taken");
  assert.deepEqual(taken.outcome, { k: "complete", checked: false });
  assert.deepEqual(taken.heard, [{ id: taken.m.sceneId, switched: 1 }]);
  const shown = await hidden(() => "taken", { shown: true });
  assert.deepEqual([shown.outcome.k, shown.heard], ["complete", []]);
});

test("lost answers whose check finds the dungeon whole tell it as made once, and one that was not whole never", async () => {
  const lost = await hidden((i) => (i % 3 === 1 ? "unknown" : "taken"));
  assert.deepEqual(lost.outcome, { k: "complete", checked: true });
  assert.deepEqual(lost.heard, [{ id: lost.m.sceneId, switched: 1 }]);
  const short = structuredClone(made().stored);
  for (const chunk of Object.values(short.buildChunks)) delete chunk.edges["15,5,w"];
  const partly = await hidden((i) => (i === 4 ? "unknown" : "taken"), { stored: short });
  assert.deepEqual([partly.outcome, partly.heard], [{ k: "unconfirmed" }, []]);
  const refused = await hidden((i) => (i === 4 ? "refused" : "taken"));
  assert.deepEqual([refused.outcome, refused.heard], [{ k: "partial" }, []]);
});

test("a scene about to open is told once and before the switch, in a check of lost answers too, and one that never opens is not", async () => {
  for (const shown of [false, true]) {
    assert.deepEqual((await hidden(() => "taken", { shown })).opening, [0]);
    assert.deepEqual((await hidden((i) => (i % 3 === 1 ? "unknown" : "taken"), { shown })).opening, [0]);
    assert.deepEqual((await hidden((i) => (i === 4 ? "refused" : "taken"), { shown })).opening, []);
  }
  assert.deepEqual((await hidden(() => "taken", { before: { sceneId: "elsewhere" } })).opening, []);
});

test("a DM who went to another scene hears nothing of a dungeon made behind them, whenever they went", async () => {
  const gone = await hidden(() => "taken", { before: { sceneId: "elsewhere" } });
  assert.deepEqual([gone.outcome.k, gone.heard, gone.t.switched], ["complete", [], []]);
  // Gone while the check of lost answers ran on the new scene.
  const left = await hidden((i) => (i % 3 === 1 ? "unknown" : "taken"), {
    then: (t) => {
      const stop = t.store.subscribe((s) => {
        if (s.sceneId !== made().made.sceneId) return;
        stop();
        t.set({ sceneLoad: { requested: "elsewhere" } as RoomView["sceneLoad"] });
      });
    },
  });
  assert.deepEqual([left.outcome.k, left.heard], ["complete", []]);
});

test("DG-B: the compared contents leave out revs, walls versions, ids and order", () => {
  const { made: m, stored } = made();
  const again = structuredClone(stored);
  for (const chunk of Object.values(again.buildChunks)) chunk.rev += 7;
  for (const trap of Object.values(again.traps)) trap.rev += 3;
  again.scenes[m.sceneId]!.wallsVersion += 2;
  const scratchId = Object.keys(m.room.scenes)[0]!;
  assert.equal(sceneContents(again, m.sceneId), sceneContents(m.room, scratchId));
  const moved = structuredClone(stored);
  const trap = Object.values(moved.traps)[0]!;
  trap.state = "disarmed";
  assert.notEqual(sceneContents(moved, m.sceneId), sceneContents(m.room, scratchId));
  const stair = structuredClone(stored);
  for (const chunk of Object.values(stair.buildChunks)) delete chunk.up;
  assert.notEqual(sceneContents(stair, m.sceneId), sceneContents(m.room, scratchId));
});

test("DG2B: lost answers on a dungeon with a stone and pins are checked through the id map: whole is complete, checked", async () => {
  const lost = await run((i) => (i % 3 === 1 ? "unknown" : "taken"), { dressed: true });
  assert.deepEqual(lost.outcome, { k: "complete", checked: true });
  assert.ok(lost.m.ops.some((op) => op.t === "pin.put") && lost.m.ops.some((op) => op.t === "token.create"));
});

test("DG2B: a show action naming another token, a pin linking another page, an older key page of the same title and a missing page never match", async () => {
  const { made: m, stored } = made(true);
  const scratchId = Object.keys(m.room.scenes)[0]!;
  const ours = sceneContents(m.room, scratchId, madeIds(m.ids));
  assert.equal(sceneContents(stored, m.sceneId), ours, "the whole stored scene matches");
  const pageId = m.ids.get(PAGE_PLACEHOLDER)!;
  const stoneId = Object.values(stored.tokens).find((t) => t.sceneId === m.sceneId)!.id;
  // The same stone under another id, which the trap names: a token with the same look is not the one Make made.
  const otherStone = structuredClone(stored);
  const stone = otherStone.tokens[stoneId]!;
  delete otherStone.tokens[stoneId];
  otherStone.tokens["someone-elses"] = { ...stone, id: "someone-elses" };
  for (const t of Object.values(otherStone.traps)) for (const a of t.rig?.actions ?? []) if ("show" in a && "tokenId" in a.show) a.show.tokenId = "someone-elses";
  assert.notEqual(sceneContents(otherStone, m.sceneId), ours, "a wrong token");
  // The stone gone and one like it in its place, the trap still naming the stone's id: the trap shows nothing.
  const lookAlike = structuredClone(stored);
  lookAlike.tokens["look-alike"] = { ...lookAlike.tokens[stoneId]!, id: "look-alike" };
  delete lookAlike.tokens[stoneId];
  assert.notEqual(sceneContents(lookAlike, m.sceneId), ours, "a token like the stone in its place");
  // An older key page of the same title and words, which Delete left, linked by the pins in place of this send's.
  const olderPage = structuredClone(stored);
  olderPage.journal.older = { ...olderPage.journal[pageId]!, id: "older" };
  for (const p of Object.values(olderPage.pins)) p.pageId = "older";
  delete olderPage.journal[pageId];
  assert.notEqual(sceneContents(olderPage, m.sceneId), ours, "an older page of the same title");
  const both = structuredClone(stored);
  both.journal.older = { ...both.journal[pageId]!, id: "older" };
  assert.equal(sceneContents(both, m.sceneId), ours, "an older page beside this send's is left alone");
  const unlinked = structuredClone(stored);
  delete Object.values(unlinked.pins)[0]!.pageId;
  assert.notEqual(sceneContents(unlinked, m.sceneId), ours, "a pin no longer linked while another still is");
  const noPage = structuredClone(stored);
  delete noPage.journal[pageId];
  assert.notEqual(sceneContents(noPage, m.sceneId), ours, "a missing page");
  const words = structuredClone(stored);
  words.journal[pageId]!.blocks[1]!.text += " More.";
  assert.notEqual(sceneContents(words, m.sceneId), ours, "a page whose words differ");
  for (const [what, edit] of [
    ["a stamp moved", (r: RoomState) => void (Object.values(r.stamps)[0]!.x += 1)],
    ["a light's radius", (r: RoomState) => void (Object.values(r.lights)[0]!.dim = 5)],
    ["a stone shown", (r: RoomState) => void (Object.values(r.tokens)[0]!.visibility = "all")],
    ["a pin for players", (r: RoomState) => void (Object.values(r.pins)[0]!.visibility = "all")],
    ["a pin's number", (r: RoomState) => void (Object.values(r.pins)[0]!.label = "9")],
  ] as const) {
    const changed = structuredClone(stored);
    edit(changed);
    assert.notEqual(sceneContents(changed, m.sceneId), ours, what);
  }
  const revs = structuredClone(stored);
  for (const x of [...Object.values(revs.stamps), ...Object.values(revs.lights), ...Object.values(revs.tokens), ...Object.values(revs.pins), ...Object.values(revs.journal)]) x.rev += 5;
  assert.equal(sceneContents(revs, m.sceneId), ours, "revs are left out");
});

test("DG2B: with a wrong token, an older page in place of this send's, or without the id map, lost answers end unconfirmed", async () => {
  const { stored } = made(true);
  const pageId = [...Object.keys(stored.journal)][0]!;
  const older = structuredClone(stored);
  older.journal.older = { ...older.journal[pageId]!, id: "older" };
  delete older.journal[pageId];
  for (const p of Object.values(older.pins)) p.pageId = "older";
  assert.deepEqual((await run((i) => (i === 2 ? "unknown" : "taken"), { dressed: true, stored: older })).outcome, { k: "unconfirmed" });
  const noIds = await run((i) => (i === 2 ? "unknown" : "taken"), { dressed: true, noIds: true });
  assert.deepEqual(noIds.outcome, { k: "unconfirmed" }, "the stone's and pins' references cannot be followed");
});

/** The outcome rule, written out plainly, as the oracle for the randomized sends. */
function expected(answers: OpAnswer[], atInput: boolean[], exists: boolean, same: boolean, mayCheck: boolean): DungeonOutcome {
  const final = answers.map((a, i) => (atInput[0] ? "refused" : atInput[i] ? "refused" : a));
  if (final.every((a) => a === "taken")) return { k: "complete", checked: false };
  if (final[0] === "refused" || !exists) return { k: "none", lost: final[0] !== "refused" && final.includes("unknown") };
  if (final.includes("refused")) return { k: "partial" };
  return mayCheck && same ? { k: "complete", checked: true } : { k: "unconfirmed" };
}

test("DG-B: under any answers, in any order, refusals at input, a moved-on DM, a stored scene whole or short, and with or without the store's dispatchMany, the send ends once with the rule's outcome", async () => {
  const { made: m, stored } = made();
  const short = structuredClone(stored);
  for (const chunk of Object.values(short.buildChunks)) chunk.cells = {};
  const total = m.ops.length;
  const answer = fc.constantFrom<OpAnswer>("taken", "taken", "taken", "refused", "unknown", "unknown");
  const runs: { answers: OpAnswer[]; atInput: boolean[]; order: number[]; exists: boolean; same: boolean; shown: boolean; movedOn: boolean; many: boolean }[] = [];
  holds(
    fc.property(
      fc.array(answer, { minLength: total, maxLength: total }),
      fc.array(fc.constantFrom(false, false, false, false, true), { minLength: total, maxLength: total }),
      fc.shuffledSubarray([...Array(total).keys()], { minLength: total, maxLength: total }),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      (answers, atInput, order, exists, same, shown, movedOn, many) => void runs.push({ answers, atInput, order, exists, same, shown, movedOn, many }),
    ),
    200,
  );
  for (const r of runs) {
    const t = table({ stored: r.same ? stored : short, shown: r.shown, refuseAtInput: (_op, i) => r.atInput[i] === true, checkMs: 50, many: r.many });
    const progress: number[] = [];
    let settled = 0;
    const done = sendDungeon(m, t.actions, (a) => progress.push(a), t.room).then((o) => {
      settled++;
      return o;
    });
    if (r.exists) t.listScene(m.sceneId, stored);
    if (r.movedOn) t.set({ sceneId: "elsewhere" });
    for (const i of r.order) {
      const s = t.sent[i];
      if (s && s.n !== null) s.onAnswer?.(r.answers[i]!);
      // An answer said twice, as a resend's late ack might, counts once.
      if (s && s.n !== null && i % 5 === 0) s.onAnswer?.("taken");
    }
    const outcome = await done;
    await flush();
    assert.equal(settled, 1);
    assert.deepEqual(progress, [...Array(total).keys()].map((k) => k + 1), "every op answered once, in count");
    const mayCheck = r.shown || !r.movedOn;
    assert.deepEqual(outcome, expected(r.answers, r.atInput, r.exists, r.same, mayCheck), JSON.stringify(r));
    if (r.atInput[0]) assert.equal(t.sent.length, 1, "nothing after a scene refused at input");
    const opens = t.switched.length;
    assert.ok(opens <= 1, "the scene opens at most once");
    if (opens === 1) assert.ok(mayCheck, "never pulls a DM who moved on");
    // It opens to be compared when answers were lost and none refused, or once complete.
    const final = r.answers.map((a, i) => (r.atInput[0] || r.atInput[i] ? "refused" : a));
    const compared = !final.includes("refused") && final.includes("unknown") && r.exists;
    assert.equal(opens === 1, mayCheck && (compared || final.every((a) => a === "taken")));
  }
});

test("DG-B: the outcome rule by itself", () => {
  const taken = { ...NO_ANSWERS, taken: 5 };
  assert.deepEqual(dungeonOutcome(taken, "taken", { exists: true, same: null }), { k: "complete", checked: false });
  assert.deepEqual(dungeonOutcome({ ...taken, refused: 1 }, "refused", { exists: false, same: null }), { k: "none", lost: false });
  assert.deepEqual(dungeonOutcome({ ...taken, unknown: 1 }, "unknown", { exists: false, same: null }), { k: "none", lost: true });
  assert.deepEqual(dungeonOutcome({ ...taken, refused: 1, unknown: 1 }, "taken", { exists: true, same: null }), { k: "partial" });
  assert.deepEqual(dungeonOutcome({ ...taken, unknown: 2 }, "taken", { exists: true, same: true }), { k: "complete", checked: true });
  assert.deepEqual(dungeonOutcome({ ...taken, unknown: 2 }, "taken", { exists: true, same: false }), { k: "unconfirmed" });
  assert.deepEqual(dungeonOutcome({ ...taken, unknown: 2 }, "taken", { exists: true, same: null }), { k: "unconfirmed" });
});

test("warmOpChecks parses each of a preview's ops once and leaves them as they were", () => {
  const { ops } = made(true).made;
  const before = JSON.stringify(ops);
  const parsed: ClientOp[] = [];
  warmOpChecks(ops, (op) => parsed.push(op));
  assert.equal(parsed.length, ops.length);
  assert.ok(parsed.every((op, i) => op === ops[i]));
  assert.equal(JSON.stringify(ops), before);
  // The store's own check, which the press runs again, takes every one.
  warmOpChecks(ops, (op) => assert.ok(clientOpSchema.safeParse(op).success, op.t));
});

/*
 * A dungeon made as a floor (docs/design/design-v1-floors.md phase 3, 3.7,
 * D-261110-113 and 183): the key page and its pins wait for the create, go
 * in the same group titled from the stored name, and never go after a
 * refused create.
 */
describe("a dungeon floor's key after its create", () => {
  /** The floor's record as the reducer stores it, numbered "Crypt 2" while "Crypt" is taken. */
  function storedFloor(stored: RoomState, sceneId: string, name = "Crypt 2"): RoomState {
    const floored = structuredClone(stored);
    floored.scenes[sceneId] = { ...floored.scenes[sceneId]!, name: "Tower", floor: { of: "ground", level: 1, name, height: 10 } };
    return floored;
  }

  function floorRun(opts: { many?: boolean; checkMs?: number; loads?: boolean } = {}) {
    const { made: m, stored } = made(true);
    const floored = storedFloor(stored, m.sceneId);
    // A short check, so a failing run leaves no long wait behind it.
    const t = table({ stored: floored, many: opts.many, checkMs: opts.checkMs ?? 500, ...(opts.loads !== undefined ? { loads: opts.loads } : {}) });
    const created: OpAnswer[] = [];
    const progress: [number, number][] = [];
    const floor: SendFloor = { keyName: (name) => floorKeyName("Tower", name), sentName: "Crypt", onCreated: (a) => created.push(a) };
    const done = sendDungeon(m, t.actions, (a, of) => progress.push([a, of]), t.room, floor);
    return { m, stored: floored, t, created, progress, done };
  }

  const keyOpsOf = (m: { ops: ClientOp[] }) => m.ops.filter(isKeyOp);

  for (const many of [false, true]) {
    test(`FL3S: the key goes only once the create is taken, in the same group, titled from the stored name${many ? ", with the store's dispatchMany" : ""}`, async () => {
      const r = floorRun({ many });
      const keys = keyOpsOf(r.m);
      assert.ok(keys.length > 1, "a page and its pins");
      assert.equal(r.t.sent.length, r.m.ops.length - keys.length, "everything but the key at once");
      assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)), "no key op before the create's answer");
      r.t.listScene(r.m.sceneId, r.stored);
      // Every op but the create answered first: the key still waits for the create's own answer.
      for (const x of r.t.sent.slice(1)) x.onAnswer?.("taken");
      await flush();
      assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)), "the rest's answers do not send the key");
      assert.deepEqual(r.created, []);
      r.t.sent[0]!.onAnswer?.("taken");
      assert.deepEqual(r.created, ["taken"]);
      await flush();
      const sentKeys = r.t.sent.filter((x) => isKeyOp(x.op));
      assert.equal(sentKeys.length, keys.length, "the page and every pin once the create is taken");
      assert.ok(sentKeys.every((x) => x.group === "group-1" && x.groupScope === "setup"), "in the floor's group");
      const page = sentKeys.find((x) => x.op.t === "journal.create")!.op;
      assert.ok(page.t === "journal.create");
      assert.equal(page.page.title, "Tower · Crypt 2 key", "from the stored name, never the sent one");
      for (const x of sentKeys) x.onAnswer?.("taken");
      assert.deepEqual(await r.done, { k: "complete", checked: false });
      assert.deepEqual(r.progress.at(-1), [r.m.ops.length, r.m.ops.length], "the making line's total counts the key");
      assert.ok(r.t.sent.every((x) => clientOpSchema.safeParse(x.op).success));
    });
  }

  test("FL3S: a refused create (a co-DM's stairs between) sends no key page, and Try again makes one floor and one page", async () => {
    const r = floorRun();
    r.t.sent[0]!.onAnswer?.("refused");
    for (const x of r.t.sent.slice(1)) x.onAnswer?.("refused");
    assert.deepEqual(await r.done, { k: "none", lost: false });
    assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)), "no page is left behind");
    assert.deepEqual(r.progress.at(-1), [r.m.ops.length, r.m.ops.length]);
    const again = floorRun();
    again.t.listScene(again.m.sceneId, again.stored);
    for (const x of again.t.sent) x.onAnswer?.("taken");
    await flush();
    for (const x of again.t.sent.filter((y) => isKeyOp(y.op))) x.onAnswer?.("taken");
    assert.deepEqual(await again.done, { k: "complete", checked: false });
    assert.equal(again.t.sent.filter((x) => x.op.t === "scene.create").length, 1, "one floor");
    assert.equal(again.t.sent.filter((x) => x.op.t === "journal.create").length, 1, "one page");
  });

  test("FL3S: a create refused at input sends nothing after it and says so to the dialog", async () => {
    const { made: m, stored } = made(true);
    const t = table({ stored, refuseAtInput: (_op, i) => i === 0 });
    const created: OpAnswer[] = [];
    const outcome = await sendDungeon(m, t.actions, () => {}, t.room, { keyName: (n) => n, sentName: "Crypt", onCreated: (a) => created.push(a) });
    assert.deepEqual(outcome, { k: "none", lost: false });
    assert.equal(t.sent.length, 1);
    assert.deepEqual(created, ["refused"]);
  });

  test("FL3S: the create's answer lost, the key waits for the floor to show, then goes titled from the stored name and is compared under that title", async () => {
    const r = floorRun();
    for (const x of r.t.sent) x.onAnswer?.("unknown");
    await flush();
    assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)), "nothing until the floor shows");
    r.t.listScene(r.m.sceneId, r.stored);
    await flush();
    const sentKeys = r.t.sent.filter((x) => isKeyOp(x.op));
    assert.equal(sentKeys.length, keyOpsOf(r.m).length);
    const page = sentKeys.find((x) => x.op.t === "journal.create")!.op;
    assert.ok(page.t === "journal.create" && page.page.title === "Tower · Crypt 2 key");
    // The server stores the page under the title sent, which the comparison reads in place of the preview's.
    const pageId = r.m.ids.get(PAGE_PLACEHOLDER)!;
    r.stored.journal[pageId] = { ...r.stored.journal[pageId]!, title: "Tower · Crypt 2 key" };
    for (const x of sentKeys) x.onAnswer?.("taken");
    assert.deepEqual(await r.done, { k: "complete", checked: true });
  });

  test("FL3S: a floor that never shows within the check's time sends no key and reads as no floor added, as a new scene does (D-261110-410)", async () => {
    const r = floorRun({ checkMs: 20 });
    for (const x of r.t.sent) x.onAnswer?.("unknown");
    assert.deepEqual(await r.done, { k: "none", lost: true });
    assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)));
    assert.deepEqual(r.progress.at(-1), [r.m.ops.length, r.m.ops.length], "the key's ops count as lost");
  });

  test("FL3S: a floor that shows only after the check's time, its key unsent, is unconfirmed, even with an op of it refused", async () => {
    const r = floorRun({ checkMs: 20 });
    r.t.sent[0]!.onAnswer?.("unknown");
    await new Promise((resolve) => setTimeout(resolve, 60));
    r.t.listScene(r.m.sceneId, r.stored);
    for (const [i, x] of r.t.sent.slice(1).entries()) x.onAnswer?.(i === 0 ? "refused" : "taken");
    assert.deepEqual(await r.done, { k: "unconfirmed" });
    assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)));
  });

  test("FL3S: a delayed create answer holds the key, and the dialog hears the answer once it comes", async () => {
    const r = floorRun();
    r.t.listScene(r.m.sceneId, r.stored);
    for (const x of r.t.sent.slice(1)) x.onAnswer?.("taken");
    for (let i = 0; i < 5; i++) await flush();
    assert.deepEqual(r.created, [], "still waiting: Hide holds");
    assert.ok(!r.t.sent.some((x) => isKeyOp(x.op)));
    r.t.sent[0]!.onAnswer?.("taken");
    await flush();
    assert.deepEqual(r.created, ["taken"]);
    for (const x of r.t.sent.filter((y) => isKeyOp(y.op))) x.onAnswer?.("taken");
    assert.deepEqual(await r.done, { k: "complete", checked: false });
    // The key follows the floor's last op in the group, with no op of this device between, so the server merges them into one Undo setup step.
    const groups = r.t.sent.map((x) => x.group);
    assert.ok(groups.every((g) => g === "group-1"));
    const firstKey = r.t.sent.findIndex((x) => isKeyOp(x.op));
    assert.equal(firstKey, r.m.ops.length - keyOpsOf(r.m).length);
  });

  test("FL3S: without a floor the key goes with everything else, as a new scene's always did", async () => {
    const { sentAtOnce, m } = await run(() => "taken", { dressed: true });
    assert.equal(sentAtOnce, m.ops.length);
  });
});

test("DSTOCK: a stocked creature the DM dragged or showed while the check waits still matches, and one gone or another does not", async () => {
  const { loadMonsters } = await import("#shared/srd/monsters.ts");
  const { stockPool } = await import("./stockPools.ts");
  const stock = { choices: { monsters: 50, difficulty: "moderate" as const }, party: [{ count: 4, level: 3 }], pool: stockPool(await loadMonsters(), "dungeon", { srdImages: {} }), tokensLeft: 500 };
  const preview = previewOf(DEFAULT_SETTINGS, "1K7QH2MXA9F3TWQ5", dialogScene(twoRooms()), DEFAULT_CONTEXT, handKey(), undefined, null, stock);
  assert.ok(preview.ok && (preview.plan.monsters?.length ?? 0) > 0);
  let id = 0;
  const fresh = withIds(preview.ops, () => `fresh-${++id}`);
  const stored = landAll(scratchRoom(), fresh.ops);
  assert.ok(stored.ok);
  const scratchId = Object.keys(preview.room.scenes)[0]!;
  const ours = sceneContents(preview.room, scratchId, madeIds(fresh.ids));
  assert.equal(sceneContents(stored.room, fresh.sceneId), ours);
  const creature = Object.values(stored.room.tokens).find((t) => t.kind === "monster")!;
  const dragged = structuredClone(stored.room);
  dragged.tokens[creature.id] = { ...creature, x: creature.x + 3, y: creature.y + 1, visibility: "all" };
  assert.equal(sceneContents(dragged, fresh.sceneId), ours, "dragged and shown, it is still the creature Make made");
  const gone = structuredClone(stored.room);
  delete gone.tokens[creature.id];
  assert.notEqual(sceneContents(gone, fresh.sceneId), ours, "a creature gone");
  const renamed = structuredClone(stored.room);
  renamed.tokens[creature.id] = { ...creature, name: "Someone else" };
  assert.notEqual(sceneContents(renamed, fresh.sceneId), ours, "another creature");
});
