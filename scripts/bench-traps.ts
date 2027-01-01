/**
 * Traps' worst cases on the server (docs/design/design-v1-traps.md section 9),
 * each at a scene's 50 traps, alone, with every spot over armed squares,
 * and gated:
 *
 * - A 500-token group on a 300-square route: one public Gargantuan holder
 *   carrying 499 hidden passengers, each walking its own offset route in
 *   the private pass, about 300,000 spots, at 40 ms.
 * - A `token.moveMany` of 100 Gargantuan walkers carrying 400 more in the
 *   open, each on a straight leg of 199 squares, about 199,000 spots, at
 *   25 ms.
 * - The same moveMany under traps that take fliers, so they go off: all
 *   50 stopping nothing, one near the walks' end stopping every walker,
 *   and 48 going off before that one stops them all, each at 25 ms. A
 *   stop cuts the walks, so its whole op also applies the op again
 *   without its traps (docs/design/design-v1-traps.md 6.7).
 * - The same moves on the ground, under the floor traps the fliers pass:
 *   the moveMany with one trap stopping every walker, under 49, and under
 *   48 and one stopping them all, each at 25 ms, and the group under 50,
 *   alone and with the 50th stopping it near the route's end, each at
 *   40 ms. Each hits its whole zone. The moveMany's first trap lies under
 *   where the walkers start, so it never goes off.
 * - An `encounter.next` springing all 50 traps twice, at the turn that
 *   ends and, after the `nextTurn` reset, at the turn that starts, with
 *   500 tokens in the room, at 15 ms.
 * - The four stopping moveMany rows again on a scene whose walls stop moves,
 *   its fog on and its west half revealed, so each spot past the middle
 *   asks the ground every player sees before its stand (route.ts
 *   PublicGround), each at 25 ms.
 * - 100 Gargantuan walkers on a hex scene of 1,500 short walls, each a
 *   straight leg of 40 hexes from the revealed west half into the fog, one
 *   trap across their way stopping them all, with party vision off and on,
 *   at 25 ms. And the vision room's plan on a copy of the room no rule has
 *   read yet, every cache cold, at 150 ms.
 *
 * The moves time the trap step's plan of the move (`planTrapMove`):
 * the walks, both passes and every springing's frozen hits. The turn
 * times the whole op, which walks nothing. Each move also reports the
 * whole op for the record. In the first two the traps stop nothing, so
 * every walk runs to its end. The walkers fly, and 49 of the traps take
 * only creatures on the floor, so none of those ever goes off and every
 * spot reads its squares and its ground to the end, the most a walk can
 * cost. The 50th takes fliers too and lies near where the walks end, so it
 * goes off late, its hits read at a moment of 500 tokens.
 *
 * Run it alone on the machine being measured, since parallel load skews it:
 *
 *   node scripts/bench-traps.ts
 *
 * It exits 1 when a gate fails.
 */
import { lift, liftSubs, wall } from "../shared/discoveryTestutil.ts";
import type { RoomState, Token, Trap } from "../shared/model.ts";
import type { Op } from "../shared/protocol.ts";
import { applyOp } from "../shared/reducer.ts";
import { hexCenter, hexSubcells, sceneHexes } from "../shared/rules/hex.ts";
import { onHex, ROWS } from "../shared/rules/hexWalls.testkit.ts";
import { planTrapMove, type TrapRoom } from "../shared/rules/traps.ts";
import { actor, member, rng, room, scene, token, trap } from "../shared/testutil.ts";
import { stats, type Ms } from "./benchStats.ts";


const DM = { memberId: "dm1", role: "dm" as const };
const ENV = { seq: 1000, at: "2026-10-22T20:00:00.000Z" };

/** The same room with fresh records, so nothing cached per record (the trap index, the children index) carries over. */
function fresh(state: RoomState): RoomState {
  return { ...state, tokens: { ...state.tokens }, traps: { ...state.traps } };
}

function time(runs: number, state: RoomState, body: (state: RoomState) => unknown): Ms {
  const times: number[] = [];
  for (let r = 0; r < runs + 3; r++) {
    const s = fresh(state);
    const t = performance.now();
    body(s);
    // The first runs warm the engine up.
    if (r >= 3) times.push(performance.now() - t);
  }
  return stats(times);
}

/** A scene's traps, each 400 squares in a 20 by 20 square, overlapping so that every square of the band is armed, none stopping a creature. */
function traps(band: { x0: number; y0: number; columns: number; rows: number }, rig: Partial<NonNullable<Trap["rig"]>> = {}, count = 50): Record<string, Trap> {
  const out: Record<string, Trap> = {};
  for (let i = 0; i < count; i++) {
    const x = band.x0 + (i % band.columns) * 4;
    const y = band.y0 + Math.floor(i / band.columns) * 4 * (band.rows > 1 ? 1 : 0);
    out[`trap${String(i).padStart(2, "0")}`] = {
      id: `trap${String(i).padStart(2, "0")}`,
      rev: 0,
      sceneId: "s1",
      name: `Plate ${i}`,
      zone: { cells: [{ x, y, w: 20, h: 20 }] },
      state: "armed",
      found: false,
      rig: { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: true, hits: "zone", actions: [], find: [], notice: false, message: "Click.", damage: [{ formula: "1d6", type: "piercing" }], ...rig },
    };
  }
  return out;
}

/** The 50th trap: 20 by 20 squares near where the walks end, taking fliers too, so it goes off late. */
function lastTrap(at: { x: number; y: number }): Record<string, Trap> {
  const t = traps({ x0: at.x, y0: at.y, columns: 1, rows: 1 }, { floor: false }, 1).trap00!;
  return { trap49: { ...t, id: "trap49", name: "Plate 49" } };
}

/** How high the walkers go: flying 30 ft up, over traps that take only creatures on the floor, or walking on the ground. */
type Height = "flying" | "ground";

const speedsOf = (height: Height) => (height === "flying" ? { walk: 2000, fly: 2000 } : { walk: 2000 });
const elevationOf = (height: Height) => (height === "flying" ? 30 : 0);

/** A Gargantuan holder at 2,2 carrying 499 hidden tokens, a route of 300 squares in six pieces back and forth over a band of armed squares. */
function groupRoom(height: Height = "flying"): { state: RoomState; op: Op } {
  const state = room();
  const elevation = elevationOf(height);
  state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 140, h: 60 } };
  state.tokens.h = token("h", { name: "Roc", kind: "npc", size: "gargantuan", x: 2, y: 2, elevation, actor: { inline: actor({ speeds: speedsOf(height) }) } });
  for (let i = 0; i < 499; i++) {
    state.tokens[`p${i}`] = token(`p${i}`, { name: `Passenger ${i}`, size: "tiny", visibility: "dm", x: 2 + (i % 8) * 0.5, y: 2 + (Math.floor(i / 8) % 8) * 0.5, elevation, attached: { to: "h", kind: "carry" } }) as Token;
  }
  state.traps = { ...traps({ x0: 0, y0: 0, columns: 25, rows: 2 }, {}, 49), ...lastTrap({ x: 92, y: 12 }) };
  // 96 east, 4 south, 96 west, 4 south, 96 east, 4 south: 300 squares.
  const route: [number, number, number, 0 | 1][] = [
    [98, 2, 0, 0],
    [98, 6, 0, 0],
    [2, 6, 0, 0],
    [2, 10, 0, 0],
    [98, 10, 0, 0],
    [98, 14, 0, 0],
  ];
  return { state, op: { t: "token.move", tokenId: "h", x: 98, y: 14, route } };
}

/** 100 Gargantuan walkers in a 20-row band, each carrying 4 tokens in the open, each going 199 squares east over armed squares. */
function manyRoom(height: Height = "flying"): { state: RoomState; op: Op } {
  const state = room();
  const elevation = elevationOf(height);
  state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 220, h: 30 } };
  const moves: { tokenId: string; x: number; y: number }[] = [];
  for (let i = 0; i < 100; i++) {
    const y = (i % 5) * 4;
    state.tokens[`w${i}`] = token(`w${i}`, { name: `Walker ${i}`, kind: "npc", size: "gargantuan", x: 0, y, elevation, actor: { inline: actor({ speeds: speedsOf(height) }) } });
    for (let k = 0; k < 4; k++) state.tokens[`w${i}c${k}`] = token(`w${i}c${k}`, { name: `Pack ${i}.${k}`, size: "tiny", x: k, y, elevation, attached: { to: `w${i}`, kind: "carry" } }) as Token;
    moves.push({ tokenId: `w${i}`, x: 199, y });
  }
  state.traps = { ...traps({ x0: 0, y0: 0, columns: 50, rows: 1 }, {}, 49), ...lastTrap({ x: 196, y: 0 }) };
  return { state, op: { t: "token.moveMany", moves } };
}

/**
 * The moveMany's walkers and passengers under traps that take fliers too,
 * so they go off: `going` traps that stop nothing across the walks, and
 * with `stop`, one more near where the walks end that stops every walker.
 */
function goingRoom(going: number, stop: boolean, height: Height = "flying"): { state: RoomState; op: Op } {
  const { state, op } = manyRoom(height);
  const traps: Record<string, Trap> = {};
  // Flying walkers set off only traps that take fliers. On the ground the floor traps go off as they are.
  const floor = height === "ground";
  for (const t of Object.values(state.traps).slice(0, going)) traps[t.id] = { ...t, rig: { ...t.rig!, floor } };
  if (stop) {
    const last = lastTrap({ x: 190, y: 0 }).trap49!;
    traps.trap49 = { ...last, rig: { ...last.rig!, floor, stops: true } };
  }
  state.traps = traps;
  return { state, op };
}

/** The group on the ground under its 50 floor traps, which go off as it walks, and with `stop` the 50th stopping it near the route's end. */
function groundGroupRoom(stop: boolean): { state: RoomState; op: Op } {
  const { state, op } = groupRoom("ground");
  const last = state.traps.trap49!;
  state.traps = { ...state.traps, trap49: { ...last, rig: { ...last.rig!, floor: true, stops: stop } } };
  return { state, op };
}

/** 500 tokens, two in a fight standing on all 50 traps, each going off at a turn's end and start and arming again for the next. */
function turnRoom(): { state: RoomState; op: Op } {
  const state = room();
  state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 120, h: 120 } };
  state.tokens.a = token("a", { name: "Thorn", kind: "pc", ownerIds: ["p1"], x: 10, y: 10 });
  state.tokens.b = token("b", { name: "Goblin", x: 11, y: 10 });
  for (let i = 0; Object.keys(state.tokens).length < 500; i++) state.tokens[`t${i}`] = token(`t${i}`, { name: `Goblin ${i}`, x: 40 + (i % 60), y: 40 + Math.floor(i / 60) });
  const all = traps({ x0: 0, y0: 0, columns: 1, rows: 1 }, { on: ["turnStart", "turnEnd"], resets: "nextTurn" });
  // All 50 on the same squares under both creatures.
  for (const t of Object.values(all)) t.zone = { cells: [{ x: 0, y: 0, w: 20, h: 20 }] };
  state.traps = all;
  state.encounter = {
    rev: 0,
    round: 1,
    activeEntryId: "e1",
    entries: [
      { id: "e1", tokenId: "a", value: 20, order: 0 } as never,
      { id: "e2", tokenId: "b", value: 10, order: 1 } as never,
    ],
  };
  return { state, op: { t: "encounter.next" } };
}

/** A room's scene with its walls stopping moves and its fog on, only the west half revealed. */
function fogged({ state, op }: { state: RoomState; op: Op }): { state: RoomState; op: Op } {
  const scene = state.scenes.s1!;
  state.scenes.s1 = { ...scene, fogEnabled: true, blockMovement: true };
  lift(state, "dm", { x: 0, y: 0, w: Math.floor(scene.bounds.w / 2), h: scene.bounds.h });
  return { state, op };
}

/**
 * 100 Gargantuan walkers on a hex scene of 120 by 110 cells with 1,500
 * short walls, each walking 40 hexes east from the revealed west half into
 * the fog, and one trap across their way stopping them all. With `vision`
 * the scene has party vision in bright light and four PCs to see by.
 */
function hexRoom(vision: boolean): { state: RoomState; op: Op } {
  const state = room({ members: { dm1: member("dm1", "dm"), p1: member("p1") }, scenes: { s1: scene("s1", { gridShape: "hexRows", bounds: { w: 120, h: 110 }, autoWalls: "off", fogEnabled: true, ...(vision ? { vision: { on: true, light: "bright" } } : {}) }) } });
  state.meta = { ...state.meta, playerSceneId: "s1" };
  state.buildChunks = {};
  const r = rng(3);
  const q = (v: number) => Math.round(v * 64) / 64;
  for (let i = 0; i < 1500; i++) {
    const x = 1 + r() * 118;
    const y = 1 + r() * 108;
    wall(state, `hb${String(i).padStart(10, "0")}`, [q(x), q(y)], [q(x + (r() - 0.5) * 2), q(y + (r() - 0.5) * 2)]);
  }
  const west: [number, number][] = [];
  for (const h of sceneHexes(ROWS, state.scenes.s1!.bounds)) if (hexCenter(ROWS, h).x < 60) west.push(...hexSubcells(ROWS, h));
  liftSubs(state, "dm", west);
  if (vision) for (let i = 0; i < 4; i++) state.tokens[`pc${i}`] = onHex(ROWS, `pc${i}`, "medium", { col: 10 + i * 10, row: 2 }, { name: "Pc", kind: "pc", disposition: "ally", ownerIds: ["p1"] });
  const moves: { tokenId: string; x: number; y: number }[] = [];
  for (let i = 0; i < 100; i++) {
    state.tokens[`g${i}`] = onHex(ROWS, `g${i}`, "gargantuan", { col: 30, row: 4 + i }, { name: "G", kind: "npc" });
    const to = onHex(ROWS, "x", "gargantuan", { col: 70, row: 4 + i });
    moves.push({ tokenId: `g${i}`, x: to.x, y: to.y });
  }
  const cells = [0, 20, 40, 60, 80, 100].map((y) => ({ x: 52, y, w: 1, h: y === 100 ? 10 : 20 }));
  state.traps = { t: trap("t", { grid: "hexRows", zone: { cells }, rig: { on: ["enter"], who: "any", floor: false, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false } }) };
  return { state, op: { t: "token.moveMany", moves } };
}

/** Like `time`, on a copy of the room no rule has read, so nothing kept by the objects it holds carries over. */
function timeCold(runs: number, state: RoomState, body: (state: RoomState) => unknown): Ms {
  const times: number[] = [];
  for (let r = 0; r < runs + 3; r++) {
    const s = structuredClone(state);
    const t = performance.now();
    body(s);
    if (r >= 3) times.push(performance.now() - t);
  }
  return stats(times);
}

type Row = { row: string; ms: Ms; gate?: number };

export function runTrapRows(runs = 15): Row[] {
  const rows: Row[] = [];
  const group = groupRoom();
  const many = manyRoom();
  const turn = turnRoom();
  const plan = (op: Op) => (s: RoomState) => planTrapMove(op, s as TrapRoom, DM, {});
  const apply = (op: Op) => (s: RoomState) => {
    const r = applyOp(s, op, DM, ENV);
    if (!r.ok) throw new Error(`${op.t}: ${r.message}`);
    return r;
  };
  const sprung = (s: RoomState, op: Op) => planTrapMove(op, s as TrapRoom, DM, {}).springings.length;
  const groupSprung = sprung(fresh(group.state), group.op);
  const manySprung = sprung(fresh(many.state), many.op);
  rows.push({ row: `500-token group, 300-square route, plan (${groupSprung} springings)`, ms: time(runs, group.state, plan(group.op)), gate: 40 });
  rows.push({ row: "500-token group, 300-square route, whole op", ms: time(runs, group.state, apply(group.op)) });
  rows.push({ row: `500-walker token.moveMany, plan (${manySprung} springings)`, ms: time(runs, many.state, plan(many.op)), gate: 25 });
  rows.push({ row: "500-walker token.moveMany, whole op", ms: time(runs, many.state, apply(many.op)) });
  for (const [name, room] of [
    ["all 50 traps going off", goingRoom(50, false)],
    ["one trap stopping all 100 walkers", goingRoom(0, true)],
    ["48 traps going off and one stopping all 100 walkers", goingRoom(48, true)],
  ] as const) {
    const plan0 = planTrapMove(room.op, fresh(room.state) as TrapRoom, DM, {});
    const stops = plan0.op === room.op ? "" : ", the walks cut";
    rows.push({ row: `500-walker token.moveMany, ${name}, plan (${plan0.springings.length} springings${stops})`, ms: time(runs, room.state, plan(room.op)), gate: 25 });
    rows.push({ row: `500-walker token.moveMany, ${name}, whole op`, ms: time(runs, room.state, apply(room.op)) });
  }
  for (const [name, room, gate] of [
    ["500-walker token.moveMany on the ground, one floor trap stopping all 100 walkers", goingRoom(0, true, "ground"), 25],
    ["500-walker token.moveMany on the ground under 49 floor traps", goingRoom(49, false, "ground"), 25],
    ["500-walker token.moveMany on the ground under 48 floor traps and one stopping all 100 walkers", goingRoom(48, true, "ground"), 25],
    ["500-token group on the ground, 300-square route, under 50 floor traps", groundGroupRoom(false), 40],
    ["500-token group on the ground, 300-square route, under 50 floor traps, the 50th stopping it", groundGroupRoom(true), 40],
  ] as const) {
    const plan0 = planTrapMove(room.op, fresh(room.state) as TrapRoom, DM, {});
    const stops = plan0.op === room.op ? "" : ", the walks cut";
    rows.push({ row: `${name}, plan (${plan0.springings.length} springings${stops})`, ms: time(runs, room.state, plan(room.op)), gate });
    rows.push({ row: `${name}, whole op`, ms: time(runs, room.state, apply(room.op)) });
  }
  rows.push({ row: "encounter.next, 50 traps going off twice, whole op", ms: time(runs, turn.state, apply(turn.op)), gate: 15 });
  for (const [name, room] of [
    ["500-walker token.moveMany, one trap stopping all 100 walkers", fogged(goingRoom(0, true))],
    ["500-walker token.moveMany, 48 traps going off and one stopping all 100 walkers", fogged(goingRoom(48, true))],
    ["500-walker token.moveMany on the ground, one floor trap stopping all 100 walkers", fogged(goingRoom(0, true, "ground"))],
    ["500-walker token.moveMany on the ground under 48 floor traps and one stopping all 100 walkers", fogged(goingRoom(48, true, "ground"))],
  ] as const) {
    const plan0 = planTrapMove(room.op, fresh(room.state) as TrapRoom, DM, {});
    const stops = plan0.op === room.op ? "" : ", the walks cut";
    rows.push({ row: `${name}, fog on and the west half revealed, plan (${plan0.springings.length} springings${stops})`, ms: time(runs, room.state, plan(room.op)), gate: 25 });
  }
  for (const vision of [false, true]) {
    const room = hexRoom(vision);
    const plan0 = planTrapMove(room.op, fresh(room.state) as TrapRoom, DM, {});
    const stops = plan0.op === room.op ? "" : ", the walks cut";
    const name = `100 Gargantuan walkers on hexes, one trap stopping them all, fog on${vision ? " with party vision" : ""} and the west half revealed`;
    rows.push({ row: `${name}, plan (${plan0.springings.length} springings${stops})`, ms: time(runs, room.state, plan(room.op)), gate: 25 });
    if (vision) rows.push({ row: `${name}, plan on a room no rule has read`, ms: timeCold(runs, room.state, plan(room.op)), gate: 150 });
  }
  return rows;
}

export function formatTrapRows(rows: readonly Row[]): string {
  const lines = ["50 traps, every spot over armed squares | ms (median / max) | gate", "--- | --- | ---"];
  for (const r of rows) lines.push(`${r.row} | ${r.ms.median.toFixed(2)} / ${r.ms.max.toFixed(2)} | ${r.gate === undefined ? "" : `${r.gate}${r.ms.median <= r.gate ? " pass" : " FAIL"}`}`);
  return lines.join("\n");
}

const argv = (globalThis as { process?: { argv?: string[]; exitCode?: number } }).process;
if (argv?.argv?.[1] && import.meta.url.endsWith(argv.argv[1].replace(/^.*scripts\//, "scripts/"))) {
  const rows = runTrapRows();
  console.log(formatTrapRows(rows));
  if (rows.some((r) => r.gate !== undefined && r.ms.median > r.gate)) argv.exitCode = 1;
}
