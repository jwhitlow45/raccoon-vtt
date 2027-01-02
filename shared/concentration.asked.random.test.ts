import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, ChecksTable, waits } from "./checksTestutil.ts";
import { hashValue, projectState, type ProjectedState } from "./project.ts";
import type { Op } from "./protocol.ts";
import { int, P1, P2, rng } from "./testutil.ts";

/**
 * Every Concentration save that stands is asked of exactly one side, and no
 * other of anybody, by what each
 * page is sent: the creature's players, or the DM where none answers.
 */
test("a save is asked of its creature's players or of the DM, never of both and never of nobody, whatever became of the creature", () => {
  const count: Record<string, number> = {};
  const add = (k: string) => (count[k] = (count[k] ?? 0) + 1);
  const seeds = Number(process.env.MODEL_SEEDS ?? 250);
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed);
    const t = new ChecksTable();
    for (let i = 0; i < 24; i++) {
      if (!t.step(r)) continue;
      for (const check of t.checks()) {
        const who = asked(t.state, check);
        const say = `seed ${seed}: ${t.ops.join(" ")}: ${JSON.stringify(check)} asks ${who.join(" ") || "nobody"}`;
        if (!waits(t.state, check)) assert.deepEqual(who, [], say);
        else assert.ok(who.length > 0 && (who[0] !== "dm" || who.length === 1), say);
        // Whoever is asked has the creature on their screen, or its page.
        for (const memberId of who.filter((id) => id !== "dm")) {
          const { tokenId, characterId } = check.data as { tokenId?: string; characterId?: string };
          const owns = (ids: readonly string[] | undefined) => ids?.includes(memberId) === true;
          const view = projectState(t.state, { memberId, role: "player" }, { sceneId: null });
          assert.ok(owns(t.state.characters[characterId ?? ""]?.ownerIds) || (owns(t.state.tokens[tokenId ?? ""]?.ownerIds) && view.tokens[tokenId!] !== undefined), say);
        }
        add(!waits(t.state, check) ? "closed" : who[0] === "dm" ? "the DM" : "a player");
      }
    }
  }
  assert.ok(count.closed! > seeds && count["the DM"]! > seeds && count["a player"]! > seeds, JSON.stringify(count));
  if (process.env.MODEL_SEEDS) console.log(JSON.stringify(count));
});

/** A player's page without `yours`, as one of a build before reads the room. */
const without = (view: ProjectedState) => hashValue({ ...view, log: view.log.map((l) => (l.data?.type === "concentration" ? { ...l, data: { ...l.data, yours: undefined } } : l)) });
const mine = (view: ProjectedState) => view.log.flatMap((l) => (l.data?.type === "concentration" && l.data.yours ? [l.id] : []));

test("two rooms that read alike to a player without `yours` read alike with it, so it tells them nothing that `gone` does not", () => {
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
        count.alike++;
        if (mine(one).length > 0) count.asked++;
      }
    }
  }
  assert.ok(count.alike > 1_000 && count.asked > 200 && count.apart > 200, JSON.stringify(count));
  if (process.env.MODEL_SEEDS) console.log(JSON.stringify(count));
});
