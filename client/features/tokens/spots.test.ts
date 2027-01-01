import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { FreeWall, RoomState, Token, WallFeature } from "#shared/model.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { standsInScene } from "#shared/rules/sceneEdge.ts";
import { hexAt, hexCenter } from "#shared/rules/hex.ts";
import { actor, character, token } from "#shared/testutil.ts";
import { edgeAt } from "../builder/query.ts";
import { paintedOf, samples, xyOf } from "../dungeon/plan.samples.ts";
import { landDungeon, previewScene } from "../dungeon/scratch.ts";
import { raised, world, type Spec } from "../movement/testing.ts";
import { partyDrop } from "../scenes/arrival.ts";
import { builderScene } from "../scenes/create.ts";
import { dmPlacement } from "./companions.ts";
import { spreadPositions, type Bounds, type Point } from "./factory.ts";
import { pendingTokens } from "./placeInputs.ts";
import { NO_ROOM, playerToken } from "./playerCharacters.ts";
import { spotsRound } from "./spots.ts";
import { duplicateSpot } from "./useDuplicate.ts";

/*
 * Where tokens go round a tap beside walls. What a spot is judged by here is
 * the room its middle stands in, worked out from the test's own walls and
 * never by the rule under test, since the middle is where a creature sees
 * from.
 */

const WALL: WallFeature = { kind: "wall" };
const door = (over: Partial<Extract<WallFeature, { kind: "door" }>> = {}): WallFeature => ({ kind: "door", state: "closed", secret: false, discovered: false, ...over });
const free = (id: string, a: [number, number], b: [number, number]): FreeWall => ({ id, a, b, f: WALL });
/** The nearest place a wall may end: the build stores 64ths of a square. */
const near64 = (v: number) => Math.round(v * 64) / 64;
/** A free wall as long as it needs to be, in pieces: one may be 8 squares long at most. */
const long = (id: string, a: [number, number], b: [number, number]): FreeWall[] => {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5);
  const at = (i: number): [number, number] => [near64(a[0] + ((b[0] - a[0]) * i) / n), near64(a[1] + ((b[1] - a[1]) * i) / n)];
  return Array.from({ length: n }, (_, i) => free(`${id}${i}`, at(i), at(i + 1)));
};
/** The four walls of a room off the grid. */
const box = (x0: number, y0: number, x1: number, y1: number): FreeWall[] => [free("n", [x0, y0], [x1, y0]), free("e", [x1, y0], [x1, y1]), free("s", [x0, y1], [x1, y1]), free("w", [x0, y0], [x0, y1])];
/** Walls down the west side of column `x`, the whole height of the map. */
const westOf = (x: number) => Object.fromEntries(Array.from({ length: 30 }, (_, y) => [`${x},${y},w`, WALL]));
const northOf = (y: number) => Object.fromEntries(Array.from({ length: 30 }, (_, x) => [`${x},${y},n`, WALL]));
/** The four edges round one square. */
const closet = (x: number, y: number) => ({ [`${x},${y},w`]: WALL, [`${x + 1},${y},w`]: WALL, [`${x},${y},n`]: WALL, [`${x},${y + 1},n`]: WALL });

const MEDIUM = { w: 1, h: 1 };
const LARGE = { w: 2, h: 2 };

type Shape = NonNullable<RoomState["scenes"][string]>["gridShape"];
function built(spec: Spec, gridShape?: Shape): RoomState {
  const state = world(spec);
  if (gridShape) state.scenes.s1 = { ...state.scenes.s1!, gridShape };
  return state;
}

const spots = (state: RoomState, center: Point, count: number, over: { footprint?: Bounds; spill?: boolean } = {}) => spotsRound(state, state.scenes.s1!, { center, footprint: MEDIUM, count, ...over });
const middles = (at: readonly Point[], fp: Bounds = MEDIUM) => at.map((p) => ({ x: p.x + fp.w / 2, y: p.y + fp.h / 2 }));
const distinct = (at: readonly Point[]) => new Set(at.map((p) => `${p.x},${p.y}`)).size;

describe("spots round a tap beside walls", () => {
  test("a wall beside the tapped square keeps everyone on the tap's side, on spaces of their own", () => {
    for (const [name, edges, tap, inside] of [
      ["to the east", westOf(10), { x: 9.5, y: 4.5 }, (p: Point) => p.x < 10],
      ["to the south", northOf(8), { x: 5.5, y: 7.5 }, (p: Point) => p.y < 8],
    ] as const) {
      const at = spots(built({ edges }), tap, 6);
      assert.equal(distinct(at), 6, name);
      assert.deepEqual(at[0], { x: Math.floor(tap.x), y: Math.floor(tap.y) }, name);
      assert.ok(middles(at).every(inside), `a wall ${name}: ${JSON.stringify(at)}`);
    }
  });

  test("a Large or Huge one beside a wall stands clear of it, its whole space on the tap's side", () => {
    for (const side of [2, 3]) {
      const at = spots(built({ edges: westOf(10) }), { x: 9.5, y: 4.5 }, 3, { footprint: { w: side, h: side } });
      assert.equal(distinct(at), 3);
      assert.ok(at.every((p) => p.x + side <= 10), JSON.stringify(at));
    }
  });

  test("a closed door stops them as a wall does, an open one does not, and a secret one only once players found it", () => {
    // A room of one square whose east side is the door, and nothing past it but open floor.
    const past = (feature: WallFeature) => middles(spots(built({ edges: { ...closet(9, 4), "10,4,w": feature } }), { x: 9.5, y: 4.5 }, 2)).filter((p) => p.x > 10).length;
    assert.equal(past(door()), 0);
    assert.equal(past(door({ state: "locked" })), 0);
    assert.equal(past(door({ state: "open" })), 1);
    assert.equal(past(door({ state: "open", secret: true })), 0);
    assert.equal(past(door({ state: "open", secret: true, discovered: true })), 1);
  });

  test("a closet with one square stacks them on it, taken or not, while creatures with no sight to lend go on past its walls", () => {
    for (const tokens of [[], [token("rat", { sceneId: "s1", x: 9, y: 4 })]]) {
      const state = built({ edges: closet(9, 4), tokens });
      assert.deepEqual(spots(state, { x: 9.2, y: 4.8 }, 3), [{ x: 9, y: 4 }, { x: 9, y: 4 }, { x: 9, y: 4 }]);
      const goblins = spots(state, { x: 9.2, y: 4.8 }, 5, { spill: true });
      assert.equal(distinct(goblins), 5);
      assert.equal(goblins.filter((p) => p.x === 9 && p.y === 4).length, 1 - tokens.length);
    }
  });

  test("one too large for the closet still looks out from inside it", () => {
    for (const side of [2, 3, 4]) {
      const fp = { w: side, h: side };
      assert.deepEqual(middles(spots(built({ edges: closet(9, 4) }), { x: 9.2, y: 4.8 }, 1, { footprint: fp }), fp), [{ x: 9.5, y: 4.5 }]);
    }
  });

  test("in a passage along the map's edge nobody's middle is pushed past the wall: who does not fit is left out", () => {
    for (const depth of [1, 1.25, 1.5, 1.625]) {
      const far = 30 - depth;
      for (const [name, walls, tap, inside] of [
        ["west", long("a", [depth, 0], [depth, 30]), { x: 0.5, y: 9.5 }, (p: Point) => p.x < depth],
        ["north", long("a", [0, depth], [30, depth]), { x: 9.5, y: 0.5 }, (p: Point) => p.y < depth],
        ["east", long("a", [far, 0], [far, 30]), { x: 29.5, y: 9.5 }, (p: Point) => p.x > far],
        ["south", long("a", [0, far], [30, far]), { x: 9.5, y: 29.5 }, (p: Point) => p.y > far],
      ] as const) {
        for (const side of [1, 2, 3, 4]) {
          const footprint = { w: side, h: side };
          const at = spots(built({ walls }), tap, 3, { footprint });
          assert.equal(at.length, side / 2 < depth ? 3 : 0, `${name}, ${depth} deep, a creature ${side} wide`);
          assert.ok(middles(at, footprint).every(inside), `${name}, ${depth} deep, ${side} wide: ${JSON.stringify(at)}`);
        }
      }
    }
  });

  test("on hexes beside the map's edge every spot is one the server takes from a player, or there is none", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let [put, none] = [0, 0];
    for (const shape of ["hexRows", "hexColumns"] as const) {
      for (const depth of [0.25, 0.5, 1, 1.5]) {
        const far = 30 - depth;
        for (const [walls, tap, inside] of [
          [long("a", [depth, 0], [depth, 30]), () => ({ x: rnd() * depth, y: rnd() * 30 }), (p: Point) => p.x < depth],
          [long("a", [0, far], [30, far]), () => ({ x: rnd() * 30, y: far + rnd() * depth }), (p: Point) => p.y > far],
        ] as const) {
          const state = built({ walls }, shape);
          const scene = state.scenes.s1!;
          for (let i = 0; i < 40; i++) {
            const footprint = i % 4 === 0 ? LARGE : MEDIUM;
            const at = spots(state, tap(), 2, { footprint });
            if (at.length === 0) none++;
            else put++;
            for (const p of at) assert.ok(standsInScene(sceneGrid(scene), scene.bounds, { size: "custom", ...footprint, ...p }), `${shape}, ${depth}: ${JSON.stringify(p)}`);
            assert.ok(middles(at, footprint).every(inside), `${shape}, ${depth}: ${JSON.stringify(at)}`);
          }
        }
      }
    }
    assert.ok(put > 100 && none > 100, `${put} placed, ${none} not`);
  });

  test("through an opening too narrow for the squares beside it, they take the free ones further on", () => {
    // From the middle of 9,4 the gap shows no middle of the first ring, and 11,5's in the second.
    const { "10,4,w": _open, ...rest } = closet(9, 4);
    const state = built({ edges: rest, walls: [free("n", [10, 4], [10, 4.6875]), free("s", [10, 4.8125], [10, 5])] });
    assert.deepEqual(spots(state, { x: 9.5, y: 4.5 }, 2), [{ x: 9, y: 4 }, { x: 11, y: 5 }]);
  });

  test("a wall off the grid is read where it stands: the finger says which side is meant", () => {
    const state = built({ walls: long("a", [9.25, 0], [9.25, 30]) });
    // Both taps are in column 9, whose middle is east of the wall.
    assert.ok(middles(spots(state, { x: 9.125, y: 4.5 }, 4)).every((p) => p.x < 9.25));
    assert.ok(middles(spots(state, { x: 9.75, y: 4.5 }, 4)).every((p) => p.x > 9.25));
    // A wall through the middle of every square it crosses, as from corner to corner.
    const slant = built({ walls: long("a", [0, 0], [30, 30]) });
    assert.ok(middles(spots(slant, { x: 9.75, y: 9.25 }, 4)).every((p) => p.x > p.y));
    assert.ok(middles(spots(slant, { x: 9.25, y: 9.75 }, 4)).every((p) => p.x < p.y));
    // The marker the keys move stands on that middle, so on the wall. All go to one side of it.
    const marked = middles(spots(slant, { x: 9.5, y: 9.5 }, 4)).map((p) => Math.sign(p.x - p.y));
    assert.ok(marked[0] !== 0 && marked.every((s) => s === marked[0]), JSON.stringify(marked));
  });

  test("on hexes too, rows and columns, beside a wall and in a closet round one hex", () => {
    for (const shape of ["hexRows", "hexColumns"] as const) {
      const wall = built({ walls: long("a", [10.125, 0], [10.125, 30]) }, shape);
      const g = sceneGrid(wall.scenes.s1!);
      assert.ok(isHex(g));
      for (const footprint of [MEDIUM, LARGE]) {
        const at = spots(wall, { x: 9.75, y: 8 }, 6, { footprint });
        assert.equal(distinct(at), 6, shape);
        assert.ok(middles(at, footprint).every((p) => p.x < 10.125), `${shape}: ${JSON.stringify(at)}`);
      }
      const h = hexCenter(g, hexAt(g, { x: 9, y: 9 }));
      const small = built({ walls: box(near64(h.x - 0.375), near64(h.y - 0.375), near64(h.x + 0.375), near64(h.y + 0.375)) }, shape);
      for (const p of middles(spots(small, h, 3))) assert.ok(Math.hypot(p.x - h.x, p.y - h.y) < 0.01, `${shape}: ${JSON.stringify(p)}`);
      assert.equal(distinct(spots(small, h, 3, { spill: true })), 3, shape);
    }
  });

  test("a raised edge is no wall: they step down off a platform", () => {
    const platform = built({ heights: raised(9, 4, 10, 5, 10) });
    assert.equal(distinct(spots(platform, { x: 9.5, y: 4.5 }, 4)), 4);
  });

  test("nobody stands in a pillar: a tap on one puts them round it, on the finger's side where a wall leaves room", () => {
    for (const spec of [{}, { edges: westOf(10) }]) {
      const state = built(spec);
      state.buildChunks = { ...state.buildChunks, "s1:0,0": { ...(state.buildChunks["s1:0,0"] ?? { sceneId: "s1", cx: 0, cy: 0, rev: 1, edges: {} }), cells: { "9,4": "pillar" } } };
      const at = spots(state, { x: 9.8, y: 4.5 }, 6);
      assert.equal(distinct(at), 6);
      assert.ok(!at.some((p) => p.x === 9 && p.y === 4), JSON.stringify(at));
      if (spec.edges) assert.ok(at.every((p) => p.x < 10), JSON.stringify(at));
      assert.deepEqual(spots(state, { x: 9.2, y: 4.5 }, 1), [{ x: 8, y: 4 }], "the square nearest the finger comes first");
      // One who taps beside it does not end in it.
      assert.ok(!spots(state, { x: 8.5, y: 4.5 }, 6).some((p) => p.x === 9 && p.y === 4));
    }
  });

  test("a wall far off changes nothing: every size stands as near the tap as with none", () => {
    for (const shape of [undefined, "hexRows", "hexColumns"] as const) {
      const bare = built({}, shape);
      const walled = built({ edges: { "2,2,w": WALL } }, shape);
      for (const side of [0.5, 1, 2, 3, 4]) {
        const footprint = { w: side, h: side };
        for (const tap of [{ x: 15.1, y: 15.1 }, { x: 15.9, y: 15.2 }, { x: 15.3, y: 15.8 }, { x: 15.6, y: 15.6 }]) {
          assert.deepEqual(spots(walled, tap, 4, { footprint }), spots(bare, tap, 4, { footprint }), `${side} wide at ${tap.x},${tap.y}, ${shape ?? "squares"}`);
        }
      }
    }
  });

  test("a tap beside a pillar, or in one a wall runs through, keeps to its side of that wall", () => {
    const by = (walls: FreeWall[], edges: Spec["edges"] = {}) => {
      const state = built({ walls, edges });
      state.buildChunks = { ...state.buildChunks, "s1:0,0": { ...state.buildChunks["s1:0,0"]!, cells: { "9,4": "pillar" } } };
      return state;
    };
    // The pillar's own sides stand 9/64 inside its square, so the tap is on the floor west of it and of the wall.
    for (const [x, tap] of [[9.09375, { x: 9.03, y: 4.5 }], [9.453125, { x: 9.4, y: 4.2 }]] as const) {
      const state = by(long("a", [x, 0], [x, 30]));
      const at = spots(state, tap, 4);
      assert.equal(distinct(at), 4);
      assert.ok(middles(at).every((p) => p.x < x), `a wall at ${x}: ${JSON.stringify(at)}`);
      const other = spots(state, { x: 2 * x - tap.x, y: tap.y }, 4);
      assert.ok(middles(other).every((p) => p.x > x), `past a wall at ${x}: ${JSON.stringify(other)}`);
    }
    assert.deepEqual(spots(by([], closet(9, 4)), { x: 9.5, y: 4.5 }, 2), [], "walled in on all sides, nobody stands in it");
    // A wall from corner to corner through it, or along its own side, is no side of the pillar.
    const [lo, hi] = [9 / 64, 55 / 64];
    const across = [free("d0", [6, 1], [9 + lo, 4 + lo]), free("d1", [9 + lo, 4 + lo], [9 + hi, 4 + hi]), free("d2", [9 + hi, 4 + hi], [13, 8])];
    // The tap is north-east of the diagonal. With the squares north and east shut, the nearest are past it.
    const cut = by(across, { "9,4,n": WALL, "10,4,w": WALL });
    for (const p of middles(spots(cut, { x: 9.6, y: 4.4 }, 4))) assert.ok(p.x - 9 > p.y - 4, `past the diagonal: ${JSON.stringify(p)}`);
    const along = by([free("e", [9 + hi, 4 + lo], [9 + hi, 4 + hi])], { "9,4,n": WALL, "9,5,n": WALL, "9,4,w": WALL });
    assert.deepEqual(spots(along, { x: 9.8, y: 4.5 }, 1), []);
    // Between it and a wall along its square the way out is round its corner.
    const narrow = spots(by([], westOf(10)), { x: 9.93, y: 4.5 }, 4);
    assert.equal(distinct(narrow), 4);
    assert.ok(Math.abs(narrow[0]!.x - 9) <= 1 && Math.abs(narrow[0]!.y - 4) <= 1, "right beside the pillar");
    assert.ok(narrow.every((p) => p.x < 10 && !(p.x === 9 && p.y === 4)), JSON.stringify(narrow));
    // Walls that end at it, and one down its square's west side, close the strip between: nothing leads out through the pillar.
    const shut = by([...long("a", [9.0625, 0], [9.0625, 30]), free("n", [9.25, 0], [9.25, 4.140625]), free("s", [9.25, 4.859375], [9.25, 10])]);
    for (const p of middles(spots(shut, { x: 9.1, y: 4.5 }, 2))) assert.ok(p.x > 9.0625 && p.x < 9.25, JSON.stringify(p));
  });

  test("with no walls they stand where they always did", () => {
    const state = built({});
    const scene = state.scenes.s1!;
    for (const footprint of [MEDIUM, LARGE]) assert.deepEqual(spots(state, { x: 9.3, y: 4.6 }, 9, { footprint }), spreadPositions({ grid: sceneGrid(scene), center: { x: 9.3, y: 4.6 }, footprint, count: 9, bounds: scene.bounds, occupied: [] }));
  });

  test("in rooms anywhere on or off the grid, from any tap inside, on every grid, nobody's middle is out of the room", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let stacked = 0;
    for (let i = 0; i < 600; i++) {
      const [x0, y0] = [near64(2 + rnd() * 20), near64(2 + rnd() * 20)];
      const [x1, y1] = [near64(x0 + 0.5 + rnd() * 5), near64(y0 + 0.5 + rnd() * 5)];
      const shape = ([undefined, "hexRows", "hexColumns"] as const)[i % 3];
      const footprint = [{ w: 0.5, h: 0.5 }, MEDIUM, MEDIUM, LARGE, { w: 3, h: 3 }][Math.floor(rnd() * 5)]!;
      const tap = { x: x0 + (0.02 + 0.96 * rnd()) * (x1 - x0), y: y0 + (0.02 + 0.96 * rnd()) * (y1 - y0) };
      const tokens = Array.from({ length: Math.floor(rnd() * 5) }, (_, k) => token(`t${k}`, { sceneId: "s1", x: Math.floor(x0 + rnd() * 5), y: Math.floor(y0 + rnd() * 5) }));
      const found = spots(built({ walls: box(x0, y0, x1, y1), tokens }, shape), tap, 5, { footprint });
      assert.equal(found.length, 5);
      if (distinct(found) < 5) stacked++;
      for (const p of middles(found, footprint)) assert.ok(p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1, `run ${i}: ${JSON.stringify({ room: [x0, y0, x1, y1], shape, footprint, tap, p })}`);
    }
    assert.ok(stacked > 50 && stacked < 550, `${stacked} rooms were too small`);
  });
});

test("in generated dungeons, from any square of floor, everyone stands on floor of that room or corridor, never in the rock", () => {
  let [taps, beside] = [0, 0];
  for (const theme of ["dungeon", "cave", "sewer"] as const) {
    for (const { p } of samples(101, 3, { theme })) {
      const landed = landDungeon(p.plan, previewScene(builderScene({ id: "d", name: "D", w: p.plan.w, h: p.plan.h }), p.plan), "1-4", null);
      assert.ok(landed.ok);
      const state = landed.room;
      const scene = Object.values(state.scenes)[0]!;
      const { w } = p.plan;
      const painted = paintedOf(p);
      const floor = [...painted].filter(([, t]) => t !== "pillar").map(([k]) => k);
      /** The floor one can walk to from a square through no door or wall, pillars walked round. */
      const roomOf = (from: number) => {
        const seen = new Set([from]);
        for (const k of seen) {
          const [x, y] = xyOf(k, w);
          const steps: [number, string][] = [[k - w, `${x},${y},n`], [k + w, `${x},${y + 1},n`], [k - 1, `${x},${y},w`], [k + 1, `${x + 1},${y},w`]];
          for (const [next, edge] of steps) if (painted.has(next) && painted.get(next) !== "pillar" && !edgeAt(state, scene.id, edge)) seen.add(next);
        }
        return seen;
      };
      for (let i = 0; i < floor.length; i += 7) {
        const k = floor[i]!;
        const [x, y] = xyOf(k, w);
        const room = roomOf(k);
        const at = spotsRound(state, scene, { center: { x: x + 0.3, y: y + 0.6 }, footprint: MEDIUM, count: 6 });
        taps++;
        if (distinct(at) === 6) beside++;
        for (const q of at) assert.ok(room.has(q.y * w + q.x), `${theme}: a tap at ${x},${y} put one at ${q.x},${q.y}`);
      }
    }
  }
  assert.ok(taps > 300 && beside > taps / 2, `${beside} of ${taps} taps had room for six`);
});

test("every way to put a character or companion down keeps it on the tap's side of a wall", () => {
  // Someone stands on the tapped square, and the ring's first square, to the right, is past the wall.
  const taken: Token[] = [token("rat", { sceneId: "s1", x: 9, y: 4 })];
  const state = built({ edges: westOf(10), tokens: taken });
  const scene = state.scenes.s1!;
  state.meta = { ...state.meta, playerSceneId: "s1", settings: { ...state.meta.settings, playersCreateCharacters: true } };
  state.characters = { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }), pip: character("pip", { name: "Pip", ownerIds: ["p1"], size: "large" }) };
  const tap = { x: 9.5, y: 4.5 };
  let n = 0;
  const newId = () => `n${n++}`;
  const own = playerToken({ view: state, scene, character: state.characters.bree!, memberId: "p1", center: tap, id: "own" });
  const put: Record<string, readonly (Point | null)[]> = {
    "the party": partyDrop(state, scene, tap, ["bree", "pip"], newId),
    "one character": pendingTokens({ kind: "character", characterId: "bree", name: "Bree" }, { view: state, scene, world: tap, newId }),
    "a blank character": pendingTokens({ kind: "blank", tokenKind: "pc" }, { view: state, scene, world: tap, newId }),
    "a player's own": [typeof own === "string" ? null : own],
  };
  const companion = dmPlacement({ ...state, tokens: { b: token("b", { sceneId: "s1", x: 9, y: 4, actor: { ref: "bree" } }) } }, { id: "bree", name: "Bree" }, { size: "small" }, { sceneId: "s1", center: { x: 1, y: 1 } });
  put["a companion"] = [companion.ok ? companion : null];
  for (const [what, at] of Object.entries(put)) {
    assert.ok(at.length > 0, what);
    for (const p of at) assert.ok(p !== null && p.x < 10 && !(p.x === 9 && p.y === 4), `${what}: ${JSON.stringify(p)}`);
  }
});

test("a creature with no room on its side of the walls is not put down, whichever way the DM asks for it, and its reason says so", () => {
  const huge = character("bree", { name: "Bree", ownerIds: ["p1"], size: "huge" });
  const bree = token("b", { sceneId: "s1", kind: "pc", x: -1, y: 8, size: "huge", actor: { ref: "bree" } });
  const state = built({ edges: westOf(1) });
  const scene = state.scenes.s1!;
  state.meta = { ...state.meta, playerSceneId: "s1", settings: { ...state.meta.settings, playersCreateCharacters: true } };
  state.characters = { bree: huge };
  const tap = { x: 0.5, y: 9.5 };
  assert.deepEqual(pendingTokens({ kind: "character", characterId: "bree", name: "Bree" }, { view: state, scene, world: tap, newId: () => "n" }), []);
  // A player's own goes on to the nearest space that holds it, since its button does not say where they look (ownSpot.ts).
  const own = playerToken({ view: state, scene, character: huge, memberId: "p1", center: tap, id: "own" });
  assert.deepEqual(own && typeof own !== "string" && [own.x, own.y], [1, 8]);
  assert.deepEqual(dmPlacement(state, huge, { size: "huge" }, { sceneId: "s1", center: tap }), { ok: false, reason: "No room for it in the middle of your view." });
  const placed = { ...state, tokens: { b: bree } };
  assert.deepEqual(dmPlacement(placed, huge, { size: "huge" }, { sceneId: "s1", center: { x: 20, y: 20 } }), { ok: false, reason: "No room next to Bree." });
  assert.equal(duplicateSpot(placed, scene, bree), undefined);
  assert.ok(duplicateSpot(placed, scene, { ...bree, kind: "npc", actor: { inline: actor() } }), "a monster lends no sight, so its copy goes past the wall");
});

test("on a scene with no walls a character larger than the scene is left out too, as the server would refuse it from its player", () => {
  for (const shape of [undefined, "hexRows", "hexColumns"] as const) {
    const state = built({}, shape);
    state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 2, h: 2 } };
    const scene = state.scenes.s1;
    state.meta = { ...state.meta, playerSceneId: "s1", settings: { ...state.meta.settings, playersCreateCharacters: true } };
    state.characters = { bree: character("bree", { name: "Bree", ownerIds: ["p1"], size: "gargantuan", party: true }), pip: character("pip", { name: "Pip", ownerIds: ["p1"], party: true }) };
    const tap = { x: 1, y: 1 };
    let n = 0;
    assert.deepEqual(partyDrop(state, scene, tap, ["bree", "pip"], () => `n${n++}`).map((t) => "ref" in t.actor && t.actor.ref), ["pip"], shape);
    assert.equal(playerToken({ view: state, scene, character: state.characters.bree!, memberId: "p1", center: tap, id: "own" }), NO_ROOM);
    // Only the DM places these, and the server takes them anywhere.
    assert.equal(spots(state, tap, 2, { footprint: { w: 4, h: 4 }, spill: true }).length, 2);
  }
});
