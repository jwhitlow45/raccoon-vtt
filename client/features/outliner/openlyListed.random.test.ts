import assert from "node:assert/strict";
import { test } from "node:test";
import { CHUNK_CELLS, type FreeWall, type RoomState, type Viewer } from "#shared/model.ts";
import { discoveryOp, discoveryState, remember } from "#shared/discoveryTestutil.ts";
import { exploreFor, playersOf, withCellVision } from "#shared/perPlayerTestutil.ts";
import { opSchema } from "#shared/protocol.ts";
import { projectState } from "#shared/project.ts";
import { applyOp } from "#shared/reducer.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { wallSpans } from "#shared/rules/held.ts";
import { chance, DM, env, pick, rng } from "#shared/testutil.ts";
import { floorViewOf } from "../../state/floorView.ts";
import { openlyListed, outlineRows, type OutlineRow } from "./rows.ts";

/*
 * A press on a row takes the screens that follow the DM to what it stands
 * for only where every one of them has that very thing there
 * (rows.ts openlyListed). The DM's device judges it from its own copy, and
 * here every player's copy and a table display's say what they have, as the
 * server makes them, through random play with fog, sight and what players
 * remember.
 */

const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };

/** Where a copy has what a row stands for, or null. */
function placeIn(copy: RoomState, { kind, id }: OutlineRow, sceneId: string): unknown {
  const spot = (at: { sceneId: string; x: number; y: number } | undefined) => (at?.sceneId === sceneId ? [at.x, at.y] : null);
  switch (kind) {
    case "token":
      return spot(copy.tokens[id]);
    case "label":
      return spot(copy.labels[id]);
    case "stamp":
      return spot(copy.stamps[id]);
    case "pin":
      return spot(copy.pins[id]);
    case "light":
      return spot(copy.lights[id]);
    case "area": {
      const area = copy.templates[id];
      return area ? [area.origin, spot(copy.tokens[area.attachedTo ?? ""])] : null;
    }
    case "drawing":
      return copy.drawings[id]?.points ?? null;
    case "trap":
      return copy.traps[id]?.zone ?? null;
    case "door":
    case "window": {
      const [at = "", name = ""] = id.split(":");
      const chunk = copy.buildChunks[`${sceneId}:${at}`];
      const wall = chunk?.walls?.find((w) => w.id === name);
      return (chunk?.edges[name] ?? wall?.f)?.kind === kind ? [name, wall?.a, wall?.b] : null;
    }
  }
}

/** Whether a copy has a free window whole. A player's is made of pieces under ids of their own. */
function windowWhole(copy: RoomState, sceneId: string, { a, b }: FreeWall): boolean {
  const panes = Object.values(copy.buildChunks).flatMap((c) => (c.sceneId === sceneId ? (c.walls ?? []).filter((w) => w.f.kind === "window") : []));
  const on = (x: number, y: number) =>
    panes.some((w) => {
      const [dx, dy] = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
      const t = Math.min(1, Math.max(0, ((x - w.a[0]) * dx + (y - w.a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(w.a[0] + t * dx - x, w.a[1] + t * dy - y) < 1e-3;
    });
  return Array.from({ length: 21 }, (_, i) => i / 20).every((t) => on(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
}

/** What the party and the sight holders remember of a scene, made up: things gone, moved or changed since they saw them. */
function madeUpMemory(r: () => number, state: RoomState, sceneId: string): void {
  const on = <T extends { sceneId: string }>(all: Record<string, T>) => Object.values(all).filter((e) => e.sceneId === sceneId);
  const gone = () => chance(r, 0.5);
  for (const layer of [null, ...playersOf(state).map((p) => p.memberId)]) {
    for (const label of on(state.labels)) if (chance(r, 0.5)) remember(state, layer, Math.floor(label.x / CHUNK_CELLS), Math.floor(label.y / CHUNK_CELLS), { labels: { [label.id]: gone() ? null : { ...label, x: label.x + 1 } } }, sceneId);
    for (const stamp of on(state.stamps)) if (chance(r, 0.5)) remember(state, layer, Math.floor(stamp.x / CHUNK_CELLS), Math.floor(stamp.y / CHUNK_CELLS), { stamps: { [stamp.id]: gone() ? null : { ...stamp, x: stamp.x + 1 } } }, sceneId);
    for (const chunk of on(state.buildChunks)) {
      for (const [edge, f] of Object.entries(chunk.edges)) if (f.kind !== "wall" && chance(r, 0.5)) remember(state, layer, chunk.cx, chunk.cy, { edges: { [edge]: gone() ? null : { kind: "wall" } } }, sceneId);
      for (const wall of chunk.walls ?? []) {
        const cells = wallSpans(sceneGrid(state.scenes[sceneId]!), wall).map((s) => s.cell);
        if (chance(r, 0.5)) remember(state, layer, chunk.cx, chunk.cy, { walls: { [wall.id]: [{ wall: gone() ? null : { ...wall, f: { kind: "wall" } }, cells }] } }, sceneId);
      }
    }
  }
}

test("a row that takes the others along stands for what every player and the display have, in the same place", () => {
  const seen = new Map<string, { along: number; held: number }>();
  for (let seed = 1; seed <= 40; seed++) {
    withCellVision(() => {
      const r = rng(seed * 7919);
      let state = discoveryState(r);
      for (const sceneId of Object.keys(state.scenes)) madeUpMemory(r, state, sceneId);
      for (let i = 0; i < 30; i++) {
        const players = playersOf(state);
        const who = i % 4 === 3 && players.length > 0 ? pick(r, players) : DM;
        const parsed = opSchema.safeParse(discoveryOp(r, state, who));
        const result = parsed.success ? applyOp(state, parsed.data, who, env(100 + 2 * i)) : null;
        if (!result?.ok) continue;
        state = result.state;
        const explore = exploreFor(state);
        if (explore) {
          const explored = applyOp(state, opSchema.parse(explore), DM, env(101 + 2 * i));
          assert.ok(explored.ok);
          state = explored.state;
        }
        if (!chance(r, 0.4)) continue;
        for (const sceneId of ["s1", "s2"]) {
          if (!state.scenes[sceneId]) continue;
          const dm = projectState(state, DM, { sceneId }) as unknown as RoomState;
          const copies = [...playersOf(state), DISPLAY].map((v) => projectState(state, v, { sceneId: "s1" }) as unknown as RoomState);
          for (const row of outlineRows(dm, sceneId, new Map())) {
            if (row.group === "other") continue;
            const count = seen.get(row.kind) ?? { along: 0, held: 0 };
            seen.set(row.kind, count);
            assert.equal(openlyListed(floorViewOf(dm, sceneId)!, sceneId, row), openlyListed(dm, sceneId, row), `seed ${seed}, step ${i}: ${row.key} by the floor's own part of the room`);
            if (!openlyListed(dm, sceneId, row)) {
              count.held++;
              continue;
            }
            count.along++;
            const [at = "", name = ""] = row.id.split(":");
            const pane = row.kind === "window" && dm.buildChunks[`${sceneId}:${at}`]?.walls?.find((w) => w.id === name);
            for (const [j, copy] of copies.entries()) {
              if (pane) assert.ok(windowWhole(copy, sceneId, pane), `seed ${seed}, step ${i}: viewer ${j} lacks a part of ${row.key} on ${sceneId}`);
              else assert.deepEqual(placeIn(copy, row, sceneId), placeIn(dm, row, sceneId), `seed ${seed}, step ${i}: viewer ${j} and ${row.key} on ${sceneId}`);
            }
          }
        }
      }
    });
  }
  for (const [kind, { along, held }] of seen) {
    assert.ok(held > 100, `${held} of ${kind} held`);
    if (kind === "light") assert.equal(along, 0, "players have no light at all");
    else assert.ok(along > 5, `${along} of ${kind} took the others along`);
  }
  assert.equal(seen.size, 10, [...seen.keys()].join());
});
