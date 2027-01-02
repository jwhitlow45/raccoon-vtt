import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, canAnswer, ChecksTable, EFFECT, waits } from "./checksTestutil.ts";
import type { RoomState, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { hashValue, projectState, type ProjectedState } from "./project.ts";
import type { Op } from "./protocol.ts";
import { chance, int, P1, P2, rng } from "./testutil.ts";

/**
 * Every Concentration save that stands is asked of exactly one side, and no
 * other of anybody (docs/design/design-v1-two-at-once.md 4.2), by what each
 * page is sent: the players who can answer it from the page they have, or
 * the DM where none can.
 */
test("a save is asked of its creature's players or of the DM, never of both and never of nobody, whatever became of the creature", () => {
  const count: Record<string, number> = {};
  const add = (k: string) => (count[k] = (count[k] ?? 0) + 1);
  const seeds = Number(process.env.MODEL_SEEDS ?? 250);
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed);
    const t = new ChecksTable();
    if (chance(r, 0.5)) t.split();
    for (let i = 0; i < 24; i++) {
      if (!t.step(r)) continue;
      for (const check of t.checks()) {
        const who = asked(t.state, check);
        const say = `seed ${seed}: ${t.ops.join(" ")}: ${JSON.stringify(check)} asks ${who.join(" ") || "nobody"}`;
        // Every player who can answer it from their page, and the DM alone where there is none.
        const players = canAnswer(t.state, check);
        assert.deepEqual(who, !waits(t.state, check) ? [] : players.length > 0 ? players : ["dm"], say);
        add(!waits(t.state, check) ? "closed" : who[0] === "dm" ? "the DM" : "a player");
      }
    }
  }
  assert.ok(count.closed! > seeds && count["the DM"]! > seeds && count["a player"]! > seeds, JSON.stringify(count));
  if (process.env.MODEL_SEEDS) console.log(JSON.stringify(count));
});

/** A player's page without `yours`, as one of a build before reads the room. */
const without = (view: ProjectedState) => hashValue({ ...view, log: view.log.map((l) => (l.data?.type === "concentration" ? { ...l, data: { ...l.data, yours: undefined } } : l)) });
/** What the room says to this player's answers to every check either room holds, which a page could name by guessing. */
const answers = (state: RoomState, who: Viewer, ids: readonly string[]) =>
  ids.flatMap((check) =>
    [{ t: "actor.checkPass", check }, ...["bree", "thistle", "wolf"].map((id) => ({ t: "actor.effect.remove", target: { tokenId: id }, effectId: EFFECT[id], check }))].map((op) => {
      const d = canApply(op as Op, who, state, { canUseAsset: () => true } as never);
      return d.ok ? "taken" : `${d.code}: ${d.message}`;
    }),
  );
const mine = (view: ProjectedState) => view.log.flatMap((l) => (l.data?.type === "concentration" && l.data.yours ? [l.id] : []));

test("two rooms that read alike to a player without `yours` read alike with it and answer them alike, so it tells them nothing that `gone` does not", () => {
  const count = { alike: 0, asked: 0, apart: 0 };
  for (let seed = 1; seed <= Number(process.env.MODEL_SEEDS ?? 250); seed++) {
    const r = rng(seed * 7);
    const [a, b] = [new ChecksTable(), new ChecksTable()];
    const other = int(r, 2, 14);
    for (let i = 0, n = 0; i < 22; i++) {
      const done = a.step(r);
      if (!done) continue;
      // One op of the first room, and any the second refuses, are a note of the DM's there, which no player reads, so both take as many numbers.
      const note: Op = { t: "token.update", tokenId: "shade", patch: { notes: `n${i}` } } as Op;
      if (n++ === other || !b.do(done.op, done.who)) b.do(note);
      if (n <= other) continue;
      for (const who of [P1, P2, { memberId: "p3", role: "player" as const }]) {
        const [one, two] = [a.state, b.state].map((state) => projectState(state, who, { sceneId: null })) as [ProjectedState, ProjectedState];
        if (without(one) !== without(two)) {
          count.apart++;
          continue;
        }
        const say = `seed ${seed}, ${who.memberId}: ${a.ops.join(" ")}`;
        assert.deepEqual(mine(one), mine(two), say);
        const ids = [...new Set([a.state, b.state].flatMap((state) => state.log.filter((l) => l.data?.type === "concentration").map((l) => l.id)))];
        assert.deepEqual(answers(a.state, who, ids), answers(b.state, who, ids), say);
        count.alike++;
        if (mine(one).length > 0) count.asked++;
      }
    }
  }
  assert.ok(count.alike > 1_000 && count.asked > 200 && count.apart > 200, JSON.stringify(count));
  if (process.env.MODEL_SEEDS) console.log(JSON.stringify(count));
});
