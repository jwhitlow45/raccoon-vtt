import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import type { RoomEdit } from "./edits.ts";
import { counted, drawable, editedRooms, editsStep, flowStep, readiness, startEdits, startFlow, type EditLayout, type EditsEvent, type Flow, type FlowEvent } from "./flow.ts";

/** A worker's answer as the dialog holds it: the dungeon and the drawing its picture is made from. */
type Shown = { n: number; drawn: { n: number } };
const dungeon = (n: number): Shown => ({ n, drawn: { n } });

function run(events: FlowEvent<Shown>[], from: Flow<Shown> = startFlow<Shown>()): Flow<Shown> {
  return events.reduce(flowStep<Shown>, from);
}

const answered = (id: number, value: Shown): FlowEvent<Shown> => ({ k: "answer", id, answer: { ok: true, value } });

test("DG-R1-01: Make waits for the answer's own picture, and a newer answer mid-drawing keeps it off until that one's picture shows", () => {
  const a = dungeon(1);
  const b = dungeon(2);
  let f = run([{ k: "ask", id: 1 }, answered(1, a)]);
  assert.deepEqual(readiness(f), { current: null, drawing: true, pictureFailed: false }, "answered but not drawn: Make off, still drawing");
  f = flowStep(f, { k: "pictured", drawn: a.drawn });
  assert.deepEqual(readiness(f), { current: a, drawing: false, pictureFailed: false });

  // B is asked and answered while A's picture stands: Make stays off for B until B's picture is in.
  f = flowStep(f, { k: "ask", id: 2 });
  assert.equal(readiness(f).current, null, "off while B is asked");
  f = flowStep(f, answered(2, b));
  assert.deepEqual(readiness(f), { current: null, drawing: true, pictureFailed: false }, "A's picture shows for B's answer: Make off, still drawing");
  // A picture of A landing late stands for nothing Make sends.
  f = flowStep(f, { k: "pictured", drawn: a.drawn });
  assert.equal(readiness(f).current, null);
  f = flowStep(f, { k: "pictured", drawn: b.drawn });
  assert.deepEqual(readiness(f), { current: b, drawing: false, pictureFailed: false });
});

test("DG-R1-01: a picture that fails keeps Make off and says so, and the next answer's picture brings it back", () => {
  const a = dungeon(1);
  const b = dungeon(2);
  const c = dungeon(3);
  let f = run([{ k: "ask", id: 1 }, answered(1, a), { k: "pictured", drawn: a.drawn }, { k: "ask", id: 2 }, answered(2, b)]);
  f = flowStep(f, { k: "pictureFailed", drawn: b.drawn });
  assert.deepEqual(readiness(f), { current: null, drawing: false, pictureFailed: true });
  f = run([{ k: "ask", id: 3 }], f);
  assert.deepEqual(readiness(f), { current: null, drawing: true, pictureFailed: false }, "a new request says it draws, not that it failed");
  f = run([answered(3, c), { k: "pictured", drawn: c.drawn }], f);
  assert.deepEqual(readiness(f), { current: c, drawing: false, pictureFailed: false });
});

test("DGBUILD-ASTRA-2: a seed made invalid while a request draws drops its answer, and the preview kept stays", () => {
  const a = dungeon(1);
  let f = run([{ k: "ask", id: 1 }, answered(1, a), { k: "pictured", drawn: a.drawn }, { k: "ask", id: 2 }, { k: "invalid", id: 3 }]);
  assert.deepEqual(readiness(f), { current: null, drawing: false, pictureFailed: false }, "a bad seed: Make off, nothing drawing");
  const kept = f;
  f = run([answered(2, dungeon(2)), { k: "answer", id: 2, answer: { ok: false, error: "bug" } }], f);
  assert.equal(f, kept, "neither B's late answer nor a late failure moves anything");
  assert.equal(f.shown, a);
});

test("DGBUILD-ASTRA-2-RESIDUAL: a seed made invalid between the worker's answer and its encode cancels the render, and the kept picture stands", () => {
  const a = dungeon(1);
  const b = dungeon(2);
  let f = run([{ k: "ask", id: 1 }, answered(1, a), { k: "pictured", drawn: a.drawn }, { k: "ask", id: 2 }, answered(2, b)]);
  assert.equal(drawable(f), b.drawn, "B is answered and its picture is being made");
  f = flowStep(f, { k: "invalid", id: 3 });
  assert.equal(drawable(f), null, "nothing is asked to render once the seed is invalid");
  assert.equal(f.pictured, a.drawn, "A's picture is still the one shown");
  assert.equal(readiness(f).current, null);
  // The seed reads again: a request is out, and B's answer is again the newest shown.
  assert.equal(drawable(flowStep(f, { k: "ask", id: 4 })), b.drawn);
});

test("dmfix2: the foot counts the dungeon on screen, kept while the next one draws or the seed does not read, never one not on screen, none beside a problem", () => {
  const a = dungeon(1);
  const b = dungeon(2);
  const c = dungeon(3);
  let f = run([{ k: "ask", id: 1 }, answered(1, a)]);
  assert.equal(counted(f), null, "no picture yet");
  f = flowStep(f, { k: "pictured", drawn: a.drawn });
  assert.equal(counted(f), a);
  f = run([{ k: "ask", id: 2 }], f);
  assert.equal(counted(f), a, "B asked: A's picture and its counts stand");
  f = run([answered(2, b)], f);
  assert.equal(counted(f), a, "B answered, its picture not in");
  f = run([{ k: "invalid", id: 3 }], f);
  assert.equal(counted(f), a, "a seed that does not read keeps the picture and its counts");
  f = run([{ k: "ask", id: 4 }, answered(4, c), { k: "pictured", drawn: b.drawn }], f);
  assert.equal(counted(f), null, "B's picture landed after C replaced its answer: no counts for it");
  f = flowStep(f, { k: "pictured", drawn: c.drawn });
  assert.equal(counted(f), c);
  assert.equal(readiness(f).current, c, "Make and the foot hold the same dungeon");
  f = run([{ k: "ask", id: 5 }, { k: "answer", id: 5, answer: { ok: false, error: "fit" } }], f);
  assert.equal(counted(f), null, "beside a problem, none");
  f = run([{ k: "ask", id: 6 }], f);
  assert.equal(counted(f), null, "asked again, the problem's words stand until the answer");
  f = run([answered(6, a)], f);
  assert.equal(counted(f), c, "answered, C's counts with its picture while A's draws");
  f = flowStep(f, { k: "pictureFailed", drawn: a.drawn });
  assert.equal(counted(f), null, "the box empties on a failed picture, and so does the foot");
});

/** One thing that can happen to the dialog's preview, with ids and answers picked from what came before. */
type Act = { k: "ask" } | { k: "invalid" } | { k: "answer"; back: number; ok: boolean } | { k: "pictured"; back: number } | { k: "pictureFailed"; back: number };
const act: fc.Arbitrary<Act> = fc.oneof(
  fc.constant({ k: "ask" as const }),
  fc.constant({ k: "invalid" as const }),
  fc.record({ k: fc.constant("answer" as const), back: fc.nat(3), ok: fc.boolean() }),
  fc.record({ k: fc.constant("pictured" as const), back: fc.nat(3) }),
  fc.record({ k: fc.constant("pictureFailed" as const), back: fc.nat(1) }),
);

test("DG-R1-01, DGBUILD-ASTRA-2: across random requests, late answers, bad seeds and pictures, Make holds exactly the newest answer on screen", () => {
  holds(
    fc.property(fc.array(act, { maxLength: 60 }), (acts) => {
      let f = startFlow<Shown>();
      let n = 0;
      let newest = 0;
      let seedOk = true;
      const answers = new Map<number, Shown | "error">();
      /** The drawing the box shows, as Preview.tsx keeps it: the last picture made, gone on a failure. */
      let onScreen: object | null = null;
      /** The newest answer's picture failed and nothing newer was asked. */
      let failedNewest = false;
      for (const a of acts) {
        const before = f;
        if (a.k === "ask" || a.k === "invalid") {
          newest = ++n;
          seedOk = a.k === "ask";
          failedNewest = false;
          f = flowStep(f, { k: a.k, id: newest });
        } else if (a.k === "answer") {
          const id = Math.max(1, n - a.back);
          if (n === 0 || answers.has(id)) continue;
          const value = dungeon(id);
          answers.set(id, a.ok ? value : "error");
          f = flowStep(f, a.ok ? answered(id, value) : { k: "answer", id, answer: { ok: false, error: "fit" } });
          if (id !== newest) assert.equal(f, before, "an answer to an older request changes nothing");
          if (id !== newest || !seedOk) continue;
        } else {
          const ok = [...answers.values()].filter((x): x is Shown => x !== "error");
          const pick = ok[ok.length - 1 - a.back];
          if (!pick) continue;
          f = flowStep(f, { k: a.k, drawn: pick.drawn });
          onScreen = a.k === "pictured" ? pick.drawn : null;
          if (a.k === "pictureFailed" && pick.n === newest) failedNewest = true;
        }
        const r = readiness(f);
        const mine = answers.get(newest);
        const foot = counted(f);
        if (foot !== null) assert.equal(foot.drawn, onScreen, "the foot counts only the dungeon on screen");
        if (r.current !== null) assert.equal(foot, r.current, "and the one Make sends, when Make is on");
        if (r.current !== null) {
          assert.ok(seedOk, "Make is off for a bad seed");
          assert.equal(r.current, mine, "Make holds the newest request's answer");
          assert.equal(onScreen, r.current.drawn, "and its picture is the one on screen");
        }
        if (!seedOk) assert.equal(r.drawing, false, "nothing draws for a bad seed");
        if (seedOk && mine === undefined && newest > 0) assert.equal(r.drawing, true, "an unanswered request draws");
        if (seedOk && mine && mine !== "error") {
          if (onScreen === mine.drawn) assert.equal(r.current, mine, "its picture in, Make is on");
          else if (!failedNewest) assert.equal(r.drawing, true, "the indicator stays until its picture lands");
          else assert.equal(r.pictureFailed, true, "a failed picture says so");
        }
      }
    }),
    500,
  );
});

/*
 * Per-room edits (phase 3, 4.2 and 4.4): frozen on the first edit's layout,
 * dropped by a change with Bring them back for one step, the wall budget's
 * undo, and a changed wing base.
 */
type Before = { choices: string; seed: string };
const LAYOUT = (n: number): EditLayout => ({ fitted: n, seed: `S${n}` as EditLayout["seed"], settings: `{"n":${n}}`, base: null });
const edit = (room: number, e: RoomEdit | null, layout = LAYOUT(1)): EditsEvent<Before> => ({ k: "edit", room, edit: e, layout });
const runEdits = (events: EditsEvent<Before>[]) => events.reduce(editsStep<Before>, startEdits<Before>());

test("DG3-EDITS: the first edit freezes its layout, and later edits keep it", () => {
  const s = runEdits([edit(2, { ground: 5 }, LAYOUT(7)), edit(4, { lit: true }, LAYOUT(9))]);
  assert.deepEqual(s.edits, { layout: LAYOUT(7), rooms: { 2: { ground: 5 }, 4: { lit: true } } });
  assert.equal(editedRooms(s), 2);
});

test("DG3-EDITS: Reset room or pins set back to none leave no edit, and the last one leaves no edits at all", () => {
  let s = runEdits([edit(2, { ground: 5 }), edit(3, { trap: null })]);
  s = editsStep(s, edit(2, null));
  assert.deepEqual(s.edits?.rooms, { 3: { trap: null } }, "a trap pinned to None is a pin");
  s = editsStep(s, edit(3, { trap: undefined }));
  assert.equal(s.edits, null);
});

test("DG3-EDITS: a change drops the edits, Bring them back restores them with what stood before, however many changes follow", () => {
  const before = { choices: "dense", seed: "A" };
  const s = runEdits([edit(2, { ground: 5 }), { k: "change", before }]);
  assert.equal(s.edits, null);
  assert.deepEqual(s.dropped, { before, edits: { layout: LAYOUT(1), rooms: { 2: { ground: 5 } } } });
  const back = editsStep(s, { k: "bringBack" });
  assert.deepEqual(back.edits, { layout: LAYOUT(1), rooms: { 2: { ground: 5 } } });
  assert.equal(back.dropped, null);
  // A second Reroll, and a third, still lead back to the dungeon that was edited.
  let on = editsStep(s, { k: "change", before: { choices: "sparse", seed: "A" } });
  on = editsStep(on, { k: "change", before: { choices: "sparse", seed: "B" } });
  assert.deepEqual(editsStep(on, { k: "bringBack" }), back);
  // An edit of the new dungeon starts anew.
  assert.equal(editsStep(on, edit(1, { lit: true })).dropped, null);
  assert.equal(editsStep(back, { k: "bringBack" }), back);
});

test("DG3-EDITS: the wall budget undoes only the newest edit and reports it on its room", () => {
  let s = runEdits([edit(2, { ground: 5 }), edit(2, { ground: 10 })]);
  s = editsStep(s, { k: "overBudget", report: "over" });
  assert.deepEqual(s.edits?.rooms, { 2: { ground: 5 } });
  assert.deepEqual(s.undone, { 2: "over" });
  assert.equal(editsStep(s, { k: "overBudget", report: "again" }), s, "nothing newer to undo");
  s = editsStep(s, edit(2, { lit: true }));
  assert.deepEqual(s.undone, {}, "the room's next edit clears its report");
  const first = editsStep(runEdits([edit(5, { lit: true })]), { k: "overBudget", report: "over" });
  assert.equal(first.edits, null, "undoing the only edit leaves none");
});

test("DG3-EDITS: a wing base with other geometry drops the edits with no Bring them back", () => {
  let s = runEdits([edit(1, { lit: true }), { k: "change", before: { choices: "x", seed: "y" } }, edit(3, { lit: true })]);
  s = editsStep(s, { k: "baseChanged" });
  assert.equal(s.edits, null);
  assert.equal(s.dropped, null);
  assert.equal(s.gone, true);
  assert.equal(editsStep(startEdits<Before>(), { k: "baseChanged" }).gone, false, "nothing to drop, nothing said");
});

test("DG3-EDITS-PROP: any sequence keeps the layout frozen, no empty pins, Bring them back exact until the next edit", () => {
  const pins = fc.oneof(fc.constant(null), fc.record({ ground: fc.constantFrom(-10, -5, 0, 5, 10) }), fc.record({ lit: fc.boolean() }), fc.constant({ trap: undefined }));
  const event: fc.Arbitrary<EditsEvent<Before>> = fc.oneof(
    fc.record({ k: fc.constant("edit" as const), room: fc.integer({ min: 0, max: 5 }), edit: pins, layout: fc.integer({ min: 1, max: 4 }).map(LAYOUT) }),
    fc.record({ k: fc.constant("change" as const), before: fc.record({ choices: fc.string({ maxLength: 2 }), seed: fc.string({ maxLength: 2 }) }) }),
    fc.constant({ k: "bringBack" as const }),
    fc.constant({ k: "drop" as const }),
    fc.constant({ k: "overBudget" as const, report: "over" }),
    fc.constant({ k: "baseChanged" as const }),
  );
  holds(
    fc.property(fc.array(event, { maxLength: 40 }), (events) => {
      let s = startEdits<Before>();
      for (const e of events) {
        const prev = s;
        s = editsStep(s, e);
        // Edits never hold a room without a pin, nor an empty set.
        if (s.edits) {
          assert.ok(Object.keys(s.edits.rooms).length > 0);
          for (const r of Object.values(s.edits.rooms)) assert.ok(Object.values(r).some((v) => v !== undefined));
        }
        // The layout is frozen while edits stand: only a first edit, or Bring them back, sets one.
        if (prev.edits && s.edits && e.k !== "bringBack") assert.equal(s.edits.layout, prev.edits.layout);
        if (e.k === "change" && prev.edits) assert.deepEqual(s.dropped, { before: e.before, edits: prev.edits });
        if (e.k === "change" && !prev.edits) assert.equal(s.dropped, prev.dropped, "a change with no edits standing drops none");
        if (e.k === "edit" || e.k === "drop" || e.k === "baseChanged") assert.equal(s.dropped, null);
        if (e.k === "bringBack" && prev.dropped) assert.equal(s.edits, prev.dropped.edits);
        if (e.k === "overBudget" && prev.edits && prev.last) assert.deepEqual(s.edits?.rooms[prev.last.room], prev.last.before);
      }
    }),
    300,
  );
});
