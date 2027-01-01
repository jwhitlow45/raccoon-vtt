import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ALREADY_APPLIED, creatureSeen } from "./landings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { joined, LATE, linksOf, play, randomScript, say, twin, viewOf, type Played, type Script } from "./oneRollTestutil.ts";
import { canApply } from "./permissions.ts";
import { projectState, type ProjectedState } from "./project.ts";
import { PREVIEW_IDS } from "./protocol.ts";
import { P1, P2, rng } from "./testutil.ts";

/**
 * Who reads which roll a hit came from (docs/design/design-v1-one-roll-once.md
 * 1.2 and 9), over the real projection: thousands of random rooms, each
 * against one that differs in one or two things its player may not see.
 * Rooms that a player reads alike without the roll, and whose hit came from
 * the same roll, must read alike with it, for a page that got every batch,
 * one opened now and someone who joined since. Every press of every roll on
 * every creature then hears the same in them too (1.4).
 */

const ROOMS = Number(process.env.ONE_ROLL_ROOMS ?? 1200);
/** A table display, and a DM's views as the party and the TV, who are on no roster. */
const NOBODY: Viewer[] = ["display:abcdefghijkl", ...Object.values(PREVIEW_IDS)].map((memberId) => ({ memberId, role: "player" }));

const TARGETS = ["morgan", "morgan-c", "g5", "g2", "sk1", "thistle", "thistle2"];
const deps = { canUseAsset: () => true };

/** What each press of each roll on each creature hears from a player who was told of no landing. */
function answers(state: RoomState, rolls: Played["rolls"], who: Viewer): string {
  const press = (roll: string, id: string) => canApply({ t: "actor.hp", target: id.endsWith("-c") ? { characterId: id } : { tokenId: id }, change: { kind: "damage", amount: 1 }, roll, landed: [] }, who, state, deps);
  return Object.values(rolls).flatMap((roll) => TARGETS.map((id) => {
    const said = press(roll, id);
    return said.ok ? "taken" : said.message;
  })).join("|");
}

/** Each page's view of the room after every batch, with the roll or without, and whether each line of the hit names it. */
type Sim = { script: Script; state: RoomState; batch: string | null; kept: string[]; keptPlain: string[]; late: string; latePlain: string; links: string; lateLinks: string; heard: string; lateHeard: string };

function simulate(played: Played): Sim {
  const states = [played.start, ...played.batches.map((b) => b.after)];
  const after = joined(played.state);
  const links = (who: Viewer, state = played.state) => linksOf(projectState(state, who, { sceneId: "s1" }), played.hits, state).join();
  return {
    script: played.script,
    state: played.state,
    batch: played.batch,
    kept: states.map((s) => viewOf(s, P1)),
    keptPlain: states.map((s) => viewOf(s, P1, true)),
    late: viewOf(after, LATE),
    latePlain: viewOf(after, LATE, true),
    links: links(P1),
    lateLinks: links(LATE, after),
    heard: answers(played.state, played.rolls, P1),
    lateHeard: answers(after, played.rolls, LATE),
  };
}

/**
 * The rule of 1.2 worked out from nothing but what the player holds, their
 * projected copies of the two lines and of the tokens, and the roll the
 * stored line keeps: a die of it in their log by someone the line names.
 */
function namesARollersDie(view: ProjectedState, line: LogEntry, batch: string): boolean {
  const source = line.data?.type === "hp" ? line.data.source : undefined;
  const named = new Set((source?.creatures ?? []).map((ref) => creatureSeen(view.tokens, ref)));
  return view.log.some(({ data }) => {
    if (data?.type !== "dice" || data.batch !== batch) return false;
    return data.rolls.some((die) => {
      if (die.tokenId !== undefined || die.characterId !== undefined) return named.has(creatureSeen(view.tokens, die));
      return source?.roller === data.by || (named.size > 0 && source?.rolled === undefined && source?.by === data.by);
    });
  });
}

describe("which roll a hit came from tells a player nothing of what they do not read", () => {
  const r = rng(790079);
  const rooms: Sim[] = [];
  const twins: [Sim, Sim][] = [];
  for (let i = 0; i < ROOMS; i++) {
    const a = simulate(play(randomScript(r)));
    rooms.push(a);
    const other = twin(r, a.script);
    if (JSON.stringify(other) === JSON.stringify(a.script)) continue;
    const b = simulate(play(other));
    rooms.push(b);
    if (a.keptPlain.join("|") === b.keptPlain.join("|")) twins.push([a, b]);
  }

  test("two rooms read alike in every batch are told alike of the roll, batch by batch, and answer every press alike", () => {
    for (const [a, b] of twins) assert.equal(a.kept.join("|") === b.kept.join("|"), true, `${say(a.script)}\n${say(b.script)}\n${a.links} ${b.links}`);
    for (const [a, b] of twins) assert.equal(a.heard, b.heard, `${say(a.script)}\n${say(b.script)}`);
    assert.ok(twins.length > ROOMS / 10, `${twins.length} twins`);
    assert.ok(twins.filter(([a]) => a.links.includes("B")).length > ROOMS / 50, "twins whose hit names its roll");
    assert.ok(twins.filter(([a]) => a.heard.includes(ALREADY_APPLIED)).length > ROOMS / 50, "twins where a press is refused");
  });

  for (const [page, plain, links] of [
    ["a page opened now", (s: Sim) => s.keptPlain.at(-1)!, (s: Sim) => `${s.links} ${s.heard}`],
    ["someone who joined after the hit", (s: Sim) => s.latePlain, (s: Sim) => `${s.lateLinks} ${s.lateHeard}`],
  ] as const) {
    test(`${page} reads the same roll and hears the same in every room that reads alike`, () => {
      const groups = new Map<string, Sim>();
      let met = 0;
      for (const s of rooms) {
        const key = `${s.script.used}|${plain(s)}`;
        const first = groups.get(key);
        if (!first) groups.set(key, s);
        else {
          met++;
          assert.equal(links(s), links(first), `${say(first.script)}\n${say(s.script)}`);
        }
      }
      assert.ok(met > ROOMS / 10, `${met} rooms met another like it`);
    });
  }

  test("a player is told by their own copies alone, a die of the roll by someone the line names, and nobody off the roster reads anything", () => {
    let given = 0;
    let withheld = 0;
    for (const played of rooms) {
      for (const who of [P1, P2, LATE]) {
        const state = who === LATE ? joined(played.state) : played.state;
        const view = projectState(state, who, { sceneId: "s1" });
        for (const line of view.log) {
          if (line.data?.type !== "hp") continue;
          const kept = state.log.find((l) => l.id === line.id)!.data;
          const stored = kept?.type === "hp" ? kept.batch : undefined;
          const told = stored !== undefined && namesARollersDie(view, line, stored);
          assert.equal(line.data.batch, told ? stored : undefined, say(played.script));
          if (told) given++;
          else if (stored !== undefined) withheld++;
        }
        // Nowhere else in what they hold, such as a part or a copy's id, stands the roll of a line that does not say it.
        if (played.batch !== null && !view.log.some((l) => (l.data?.type === "dice" || l.data?.type === "hp") && l.data.batch === played.batch)) assert.ok(!JSON.stringify(view).includes(played.batch));
      }
      for (const who of NOBODY) assert.deepEqual(projectState(played.state, who, { sceneId: "s1" }).log, []);
    }
    assert.ok(given > ROOMS / 4, `${given} given`);
    assert.ok(withheld > ROOMS / 4, `${withheld} withheld`);
  });
});
