import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, ChecksTable, copiesOf, type Done } from "#shared/checksTestutil.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import type { Batch } from "#shared/oneRollTestutil.ts";
import type { ProjectedState } from "#shared/project.ts";
import { PREVIEW_IDS, type Op } from "#shared/protocol.ts";
import { DM, P1, P2, rng } from "#shared/testutil.ts";
import { fresh, LocalPage, LocalView, publish, same, ServerPage } from "./fanoutPages.testutil.ts";

/**
 * An open page asks the Concentration saves that a page opened now would
 * (docs/design/design-v1-two-at-once.md 4.1): after every batch of the
 * server's fan-out and every op of the development server's, each page
 * holds what a fresh one does.
 */
const P3: Viewer = { memberId: "p3", role: "player" };
const PREVIEWS: Viewer[] = [P1.memberId, ...Object.values(PREVIEW_IDS)].map((memberId) => ({ memberId, role: "player" }));
/** The lines that ask a page's reader for a save. */
const saves = (log: readonly LogEntry[]) => log.filter((l) => l.data?.type === "concentration" && !l.data.gone && (l.data.yours || l.data.asks === "dm")).map((l) => l.id);
const mine = (log: readonly LogEntry[]) => log.filter((l) => l.data?.type === "concentration" && l.data.yours).length;

/** Several ops as one batch. */
function batchOf(steps: readonly Done[]): Batch {
  return { before: steps[0]!.before, after: steps.at(-1)!.after, touched: steps.flatMap((s) => s.touched), global: steps.some((s) => s.global) };
}

test("random hits, answers, loans and hides, batch by batch and op by op", () => {
  let asked = 0;
  for (let seed = 1; seed <= Number(process.env.MODEL_SEEDS ?? 60); seed++) {
    const r = rng(seed * 11);
    const t = new ChecksTable();
    const split = seed % 2 === 0;
    if (split) t.split();
    /** The development server sends no change of sight, so in a room where players see for themselves its pages are held to the saves each is asked alone. */
    const local = (page: { held: ProjectedState }, state: RoomState, who: Viewer, at: string) => (split ? assert.deepEqual(saves(page.held.log), saves(fresh(state, who).log), `${who.memberId} ${at}`) : same(page.held, state, who, at));
    const views = PREVIEWS.map((who) => new ServerPage(t.state, who, DM.memberId));
    const pages = [...[DM, P1, P2, P3].map((who) => new ServerPage(t.state, who)), ...views];
    const locals = [DM, P1, P2].map((who) => new LocalPage(t.state, who));
    const previews = PREVIEWS.map((as) => new LocalView(locals[0]!.server, as));
    for (let i = 0; i < 12; i++) {
      const steps = Array.from({ length: 1 + (i % 3) }, () => t.step(r)).filter((s) => s !== null);
      if (steps.length === 0) continue;
      const at = `seed ${seed}: ${t.ops.join(" ")}`;
      publish(pages, batchOf(steps));
      for (const page of pages) same(page.held, t.state, page.who, at);
      for (const view of views.slice(1)) assert.deepEqual(view.held.log, [], "a table display is sent no line");
      for (const step of steps) {
        for (const page of locals) {
          page.hear(step);
          local(page, page.server.state, page.server.viewer, `${at}, op by op`);
        }
        for (const view of previews) local(view, locals[0]!.server.state, view.who, `${at}, previewed`);
      }
      asked += mine(pages[1]!.held.log) + mine(pages[2]!.held.log);
    }
  }
  assert.ok(asked > 100, `${asked} saves asked of a player`);
});

test("a check that a player's newer whispers moved out of their live log goes to the DM, on a page open all along too, whether the player's own is open or not", () => {
  for (const lent of [false, true]) {
    for (const open of [true, false]) {
      const t = new ChecksTable();
      // Lent and hidden, the wolf's check is a line of the DM's with a copy for p1. Bree's is one that everybody shares.
      if (lent) t.do({ t: "token.update", tokenId: "wolf", patch: { ownerIds: ["p1"], visibility: "dm" } } as Op);
      const pages = (open ? [DM, P1, P2] : [DM]).map((who) => new ServerPage(t.state, who));
      const local = new LocalPage(t.state, DM);
      const step = (done: Done | null) => {
        assert.ok(done);
        publish(pages, batchOf([done]));
        for (const page of pages) same(page.held, t.state, page.who, done.op.t);
        local.hear(done);
        same(local.held, local.server.state, DM, `${done.op.t}, on the development server`);
      };
      step(t.hit(lent ? "wolf" : "bree"));
      const check = t.checks()[0]!;
      const whisper = (from: Viewer, to: string) => step(t.do({ t: "log.whisper", text: "psst", to: [to] } as Op, from));
      for (let n = 0; n < 49; n++) whisper(P1, "p2");
      assert.deepEqual([asked(t.state, check), saves(pages[0]!.held.log)], [["p1"], []]);
      whisper(P2, "p1");
      assert.deepEqual([asked(t.state, check), saves(pages[0]!.held.log)], [["dm"], [check.id]], `lent ${lent}, open ${open}`);
      // A log's start comes back too, as when its rings grow. Here the last whisper goes again.
      const last = t.state.log.at(-1)!;
      publish(pages, { before: t.state, after: { ...t.state, log: t.state.log.slice(0, -1) }, touched: [`log:${last.id}`], global: false });
      assert.deepEqual(saves(pages[0]!.held.log), [], `lent ${lent}, open ${open}, back with the player`);
    }
  }
});

test("two checks of one change, of which the first alone leaves its player's log: the dm is asked for that one, on a page open all along too", () => {
  const t = new ChecksTable();
  for (const id of ["wolf", "shade", "mira"]) t.do({ t: "token.update", tokenId: id, patch: { ownerIds: ["p1"], visibility: "dm" } } as Op);
  const pages = [DM, P1].map((who) => new ServerPage(t.state, who));
  const step = (done: Done | null) => {
    assert.ok(done);
    publish(pages, batchOf([done]));
    for (const page of pages) same(page.held, t.state, page.who, `${done.op.t} ${t.seq}`);
  };
  step(t.do({ t: "actor.outcome", plan: "fire", targets: ["wolf", "shade"].map((tokenId) => ({ target: { tokenId }, amount: 1 })) } as Op));
  const [wolf, shade] = t.checks();
  assert.ok(wolf && shade);
  const both = () => [asked(t.state, wolf), asked(t.state, shade)];
  assert.deepEqual(both(), [["p1"], ["p1"]]);
  for (let n = 0; asked(t.state, wolf)[0] === "p1" && n < 400; n++) step(t.hit("mira"));
  assert.deepEqual(both(), [["dm"], ["p1"]], "the second still stands in the player's log");
});

test("a player's own line of a check that newer ones pushed out of the log gives the save to the DM, on a page open all along too", () => {
  const t = new ChecksTable();
  // Hidden, so p1 alone reads of it, in lines of their own.
  t.do({ t: "token.update", tokenId: "wolf", patch: { ownerIds: ["p1"], visibility: "dm" } } as Op);
  const pages = [DM, P1].map((who) => new ServerPage(t.state, who));
  const local = new LocalPage(t.state, DM);
  const step = (done: Done | null): Done => {
    assert.ok(done);
    publish(pages, batchOf([done]));
    for (const page of pages) same(page.held, t.state, page.who, done.op.t);
    local.hear(done);
    same(local.held, local.server.state, DM, `${done.op.t}, on the development server`);
    return done;
  };
  step(t.hit("wolf"));
  const first = t.checks()[0]!;
  const asks = () => {
    const data = pages[0]!.held.log.find((l) => l.id === first.id)?.data;
    return data?.type === "concentration" ? data.asks : undefined;
  };
  assert.deepEqual([asks(), mine(pages[1]!.held.log)], ["pc", 1]);
  for (let n = 0; copiesOf(t.state, first).length > 1 && n < 400; n++) step(t.hit("wolf"));
  assert.deepEqual([copiesOf(t.state, first).length, asks()], [1, "dm"]);
});
