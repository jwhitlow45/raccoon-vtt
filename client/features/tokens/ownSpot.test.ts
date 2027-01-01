import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, FogTile, RoomState, SceneVision, Token, WallFeature } from "#shared/model.ts";
import { tileKey } from "#shared/keys.ts";
import { canApply } from "#shared/permissions.ts";
import { projectState } from "#shared/project.ts";
import { decodeTile, encodeTile, fullTileBits, rasterizeFogOps, TILE_SUB } from "#shared/rules/fog.ts";
import { placedOnHex } from "#shared/rules/footprint.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { standsInScene } from "#shared/rules/sceneEdge.ts";
import { chance, character, int, P1, pick, reveal, rng, room, scene, token } from "#shared/testutil.ts";
import { world } from "../movement/testing.ts";
import { freeAt, occupiedBoxes, sizeFootprint, type Bounds, type Point } from "./factory.ts";
import { mapIsBlack } from "../vision/blackMap.ts";
import { stepOf } from "../nextStep/nextStep.ts";
import { knownGround } from "./knownGround.ts";
import { ownSpot, ownSpotRefusal } from "./ownSpot.ts";
import { NO_GROUND, NO_ROOM, placementScene, playerToken } from "./playerCharacters.ts";
import { standsClear } from "./spots.ts";

/*
 * Where a player's own token goes, read off the copy of the room the server
 * sends that player, so what these cases call black is what the server
 * withholds.
 */

const WALL: WallFeature = { kind: "wall" };
const MEDIUM = { w: 1, h: 1 };
const LARGE = { w: 2, h: 2 };
const EXPLORE: SceneVision = { on: true, light: "bright" };
const DARK: SceneVision = { on: true, light: "dark" };
type Rect = { x: number; y: number; w: number; h: number };

/** The four walls round a rectangle of squares. */
function walled(r: Rect): Record<string, WallFeature> {
  const out: Record<string, WallFeature> = {};
  for (let x = r.x; x < r.x + r.w; x++) for (const y of [r.y, r.y + r.h]) out[`${x},${y},n`] = WALL;
  for (let y = r.y; y < r.y + r.h; y++) for (const x of [r.x, r.x + r.w]) out[`${x},${y},w`] = WALL;
  return out;
}

const HALL: Rect = { x: 2, y: 2, w: 6, h: 6 };
/** Shares the hall's east wall. */
const VAULT: Rect = { x: 8, y: 2, w: 6, h: 6 };
const within = (r: Rect, p: Point, fp: Bounds = MEDIUM) => {
  const [x, y] = [p.x + fp.w / 2, p.y + fp.h / 2];
  return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
};

/** A hall and a vault beside it on a 30 by 30 map, where players create characters. Bree is player 2's, Thorn player 1's and not on the map. */
function table(vision: SceneVision | undefined, over: { tokens?: Token[]; fog?: boolean } = {}): RoomState {
  const state = world({ edges: { ...walled(HALL), ...walled(VAULT) }, tokens: over.tokens ?? [] });
  state.scenes.s1 = { ...state.scenes.s1!, fogEnabled: over.fog ?? true, ...(vision ? { vision } : {}) };
  state.meta.settings.playersCreateCharacters = true;
  state.characters.thorn = character("thorn", { name: "Thorn", ownerIds: ["p1"] });
  state.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
  return state;
}
const bree = (over: Partial<Token> = {}): Token => token("bree", { kind: "pc", name: "Bree", actor: { ref: "bree" }, x: 4, y: 4, ...over });
const explored = (r: Rect, sceneId = "s1"): Record<string, FogTile> => rasterizeFogOps({}, sceneId, { w: 30, h: 30 }, [{ id: "r", mode: "reveal", shape: { kind: "rect", ...r } }]) as Record<string, FogTile>;
const copyOf = (state: RoomState, memberId = "p1"): RoomState => projectState(state, { memberId, role: "player" }, { sceneId: null }) as unknown as RoomState;
const spot = (state: RoomState, center: Point, size: Bounds = MEDIUM, sceneId = "s1") => {
  const copy = copyOf(state);
  return ownSpot(copy, copy.scenes[sceneId]!, center, size);
};
const placed = (x: number, y: number, sceneId = "s1") => ({ sceneId, at: { x, y } });

describe("where a player's own token goes", () => {
  test("with no fog, the middle of the view, whoever stands where", () => {
    assert.deepEqual(spot(table(undefined, { fog: false, tokens: [bree()] }), { x: 20.4, y: 20.6 }), placed(20, 20));
    // Party vision with no fog dims the map and hides none of it.
    assert.deepEqual(spot(table(DARK, { fog: false, tokens: [bree()] }), { x: 20.4, y: 20.6 }), placed(20, 20));
  });

  test("on ground the party sees, the middle of the view", () => {
    assert.deepEqual(spot(table(EXPLORE, { tokens: [bree()] }), { x: 6.4, y: 6.6 }), placed(6, 6));
  });

  test("with the middle black, the nearest ground the party sees, never the far side of its walls", () => {
    const state = table(EXPLORE, { tokens: [bree()] });
    assert.deepEqual(spot(state, { x: 9.5, y: 4.5 }), placed(7, 4), "in the vault nobody has seen");
    assert.deepEqual(spot(state, { x: 25.5, y: 7.5 }), placed(7, 7), "out on the rock");
    assert.deepEqual(spot(state, { x: -40, y: -40 }), placed(2, 2), "a view panned off the map");
  });

  test("ground explored before counts as well, and is no nearer for being seen now", () => {
    const state = table(DARK, { tokens: [bree()] });
    state.exploredTiles = explored({ x: 9, y: 3, w: 2, h: 2 });
    assert.deepEqual(spot(state, { x: 25.5, y: 3.5 }), placed(10, 3));
  });

  test("ground the DM revealed by hand counts, with party vision and without", () => {
    for (const vision of [undefined, DARK]) {
      const state = table(vision);
      reveal(state, "s1", { x: 9, y: 3, w: 2, h: 2 });
      assert.deepEqual(spot(state, { x: 1.5, y: 3.5 }), placed(9, 3), vision ? "Explore" : "by hand");
    }
  });

  test("beside others it stays on ground that shows, and shares a space before it steps into the dark", () => {
    const shown = (tokens: Token[]) => {
      const state = table(undefined, { tokens });
      reveal(state, "s1", { x: 4, y: 4, w: 2, h: 1 });
      return spot(state, { x: 4.5, y: 4.5 });
    };
    assert.deepEqual(shown([bree()]), placed(5, 4));
    assert.deepEqual(shown([bree(), token("ox", { x: 5, y: 4 })]), placed(4, 4));
  });

  test("where sight is per player, this player's own map decides, never another's", () => {
    const state = table({ ...DARK, perPlayer: true });
    state.holders = { s1: { sceneId: "s1", rev: 0, entries: [{ memberId: "p1", on: true }, { memberId: "p2", on: true }] } };
    const layer = (memberId: string, r: Rect) => Object.fromEntries(Object.values(explored(r)).map((t) => [`s1:${memberId}:${t.tx},${t.ty}`, { ...t, memberId }]));
    state.exploredBy = { ...layer("p1", { x: 2, y: 2, w: 2, h: 2 }), ...layer("p2", { x: 9, y: 3, w: 2, h: 2 }) };
    assert.deepEqual(spot(state, { x: 9.5, y: 3.5 }), placed(3, 3));
    const other = copyOf(state, "p2");
    assert.deepEqual(ownSpot(other, other.scenes.s1!, { x: 9.5, y: 3.5 }, MEDIUM), placed(9, 3));
  });

  test("where nothing shows and the party stands in the dark, the very space of its nearest member, since any side of it may be a wall nobody has seen", () => {
    const cale = token("cale", { kind: "pc", name: "Cale", ownerIds: ["p2"], x: 2, y: 2 });
    const state = table(DARK, { tokens: [bree({ x: 7, y: 4 }), cale] });
    assert.ok(mapIsBlack(copyOf(state), state.scenes.s1!));
    assert.deepEqual(spot(state, { x: 8.5, y: 4.5 }), placed(7, 4));
    assert.deepEqual(spot(state, { x: 1.5, y: 1.5 }), placed(2, 2));
    assert.deepEqual(spot(state, { x: 8.5, y: 4.5 }, LARGE), placed(6.5, 3.5), "a Large one looks out from the same point");
  });

  test("in the corner of the map, where the edge would push a Large one off that point, the next member or nowhere", () => {
    const cale = token("cale", { kind: "pc", name: "Cale", ownerIds: ["p2"], x: 5, y: 5 });
    const corner = bree({ x: 0, y: 0 });
    assert.deepEqual(spot(table(DARK, { tokens: [corner, cale] }), { x: 1, y: 1 }, LARGE), placed(4.5, 4.5));
    assert.equal(spot(table(DARK, { tokens: [corner] }), { x: 1, y: 1 }, LARGE), NO_GROUND);
  });

  test("under fog the DM reveals by hand a token shows no ground, so there it goes beside the party, and with nobody there in the middle", () => {
    const beside = spot(table(undefined, { tokens: [bree()] }), { x: 20.5, y: 20.5 });
    assert.ok(typeof beside !== "string" && Math.max(Math.abs(beside.at.x - 4), Math.abs(beside.at.y - 4)) === 1, JSON.stringify(beside));
    assert.deepEqual(spot(table(undefined), { x: 20.5, y: 20.5 }), placed(20, 20));
  });

  test("with nothing explored and nobody of the party on the map, nowhere under party vision", () => {
    assert.equal(spot(table(EXPLORE), { x: 4.5, y: 4.5 }), NO_GROUND);
    // A creature of the DM's that stands there is not in the player's copy, so it changes nothing.
    assert.equal(spot(table(EXPLORE, { tokens: [token("ogre", { x: 4, y: 4 })] }), { x: 4.5, y: 4.5 }), NO_GROUND);
  });

  test("a creature of the player's that the DM hid is nobody to stand beside, nor is an object of a player's", () => {
    for (const over of [{ visibility: "dm" }, { kind: "object" }] as const) {
      const state = table(DARK, { tokens: [token("owl", { ownerIds: ["p1"], x: 4, y: 4, ...over })] });
      assert.ok(copyOf(state).tokens.owl, "its player holds it");
      assert.equal(spot(state, { x: 4.5, y: 4.5 }), NO_GROUND, JSON.stringify(over));
    }
  });

  test("a character this device has only just put down counts as the party before the server has said so", () => {
    const copy = copyOf(table(DARK));
    copy.tokens.thorn = token("thorn", { kind: "pc", actor: { ref: "thorn" }, x: 4, y: 4 });
    assert.deepEqual(ownSpot(copy, copy.scenes.s1!, { x: 20, y: 20 }, MEDIUM), placed(4, 4));
  });

  test("a Large one never leans out of the column that shows along the map's edge, and takes ground that holds it farther in", () => {
    const column = { x: 0, y: 10, w: 1, h: 3 };
    for (const [also, want] of [[null, NO_ROOM], [{ x: 20, y: 3, w: 2, h: 2 }, placed(20, 3)]] as const) {
      const state = table(undefined);
      reveal(state, "s1", column);
      if (also) reveal(state, "s1", also);
      assert.deepEqual(spot(state, { x: 0.5, y: 11.5 }, LARGE), want);
      assert.deepEqual(spot(state, { x: 2.5, y: 11.5 }, LARGE), want, "from a black middle too");
    }
  });

  test("a Large one leans through the walls of a passage one square wide only where nothing that shows holds it clear of them", () => {
    const passage = { x: 15, y: 12, w: 8, h: 1 };
    for (const [also, want] of [[null, placed(17.5, 11.5)], [{ x: 24, y: 20, w: 3, h: 3 }, placed(24, 21)]] as const) {
      const state = table(undefined);
      const walls = world({ edges: walled(passage) }).buildChunks;
      state.buildChunks = Object.fromEntries([...new Set([...Object.keys(state.buildChunks), ...Object.keys(walls)])].map((key) => [key, { ...(state.buildChunks[key] ?? walls[key])!, edges: { ...state.buildChunks[key]?.edges, ...walls[key]?.edges } }]));
      reveal(state, "s1", passage);
      if (also) reveal(state, "s1", also);
      assert.deepEqual(spot(state, { x: 18.5, y: 28.5 }, LARGE), want);
    }
  });

  test("from a black middle a Large one stands clear of a wall between two rooms that show, and shares the one space that holds it", () => {
    const rooms = table(undefined);
    reveal(rooms, "s1", { x: HALL.x, y: HALL.y, w: HALL.w + VAULT.w, h: HALL.h });
    const at = spot(rooms, { x: 8, y: 20 }, LARGE);
    assert.ok(typeof at !== "string" && at.at.y === 6 && (at.at.x === 6 || at.at.x === 8), JSON.stringify(at));
    const shared = table(undefined, { tokens: [bree({ x: 20, y: 3 })] });
    reveal(shared, "s1", { x: 20, y: 3, w: 2, h: 2 });
    assert.deepEqual(spot(shared, { x: 10, y: 28 }, LARGE), placed(20, 3));
  });

  test("nobody goes in a pillar, not one so small that it touches no side", () => {
    const state = table(undefined);
    const key = "s1:1,1";
    state.buildChunks[key] = { ...(state.buildChunks[key] ?? { sceneId: "s1", cx: 1, cy: 1, rev: 1, edges: {} }), cells: { "20,20": "pillar" } };
    reveal(state, "s1", { x: 20, y: 20, w: 1, h: 1 });
    for (const size of [{ w: 0.5, h: 0.5 }, MEDIUM]) assert.equal(spot(state, { x: 5, y: 28 }, size), NO_ROOM);
  });

  test("ground that shows and holds no middle of a square takes a Tiny one on the grid and a Medium one off it", () => {
    const state = table(undefined);
    const bits = new Uint8Array(fullTileBits().length);
    for (const [sx, sy] of [[40, 40], [41, 40], [40, 41], [41, 41]] as const) bits[(sy * TILE_SUB + sx) >> 3]! |= 1 << ((sy * TILE_SUB + sx) & 7);
    state.fogTiles = { [tileKey("s1", 0, 0)]: { sceneId: "s1", tx: 0, ty: 0, rev: 0, bits: encodeTile(bits) } };
    assert.deepEqual(spot(state, { x: 25.5, y: 25.5 }, { w: 0.5, h: 0.5 }), placed(10, 10));
    for (const look of [{ x: 25.5, y: 25.5 }, { x: 10.1, y: 10.3 }]) assert.deepEqual(typeof spot(state, look), "object", "a Medium one stands off the grid there, seen from afar or from right over it");
    assert.deepEqual(spot(state, { x: 25.5, y: 25.5 }), placed(9.875, 9.875));
  });

  test("ground that shows and holds nothing of the size says there is no room, not that the map is black", () => {
    const state = table(undefined);
    state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 3, h: 30 } };
    reveal(state, "s1", { x: 0, y: 0, w: 3, h: 3 });
    assert.equal(spot(state, { x: 1.5, y: 1.5 }, { w: 4, h: 4 }), NO_ROOM);
  });
});

describe("where a player's own token goes on a scene with floors", () => {
  /** Ground and Upper, where the players start on Ground. Both are open to players, and a cellar is not. */
  function tower(tokens: Token[], vision: SceneVision | undefined = DARK): RoomState {
    const state = table(vision, { tokens });
    const ground = state.scenes.s1!;
    state.scenes.s1 = { ...ground, floor: { of: "s1", level: 1, name: "Ground floor" } };
    state.scenes.up = { ...ground, id: "up", floor: { of: "s1", level: 2, name: "Upper floor" } };
    state.scenes.cellar = { ...ground, id: "cellar", floor: { of: "s1", level: 0, name: "Cellar" } };
    state.openFloors = { up: { sceneId: "up", rev: 0 } } as unknown as RoomState["openFloors"];
    return state;
  }

  test("the floor shown, where any of it shows", () => {
    const state = tower([bree()]);
    state.exploredTiles = explored({ x: 9, y: 3, w: 2, h: 2 }, "up");
    assert.deepEqual(spot(state, { x: 1, y: 3.5 }, MEDIUM, "up"), placed(9, 3, "up"));
  });

  test("with the floor shown black and empty, the floor where the party is before one they only explored", () => {
    const state = tower([bree({ sceneId: "up" })]);
    state.openFloors = { ...state.openFloors, cellar: { sceneId: "cellar", rev: 0 } };
    state.exploredTiles = explored({ x: 9, y: 3, w: 2, h: 2 }, "cellar");
    assert.deepEqual(spot(state, { x: 20, y: 20 }), placed(4, 4, "up"));
    delete state.tokens.bree;
    assert.deepEqual(spot(state, { x: 20, y: 3.5 }), placed(10, 3, "cellar"));
    const back = tower([bree()]);
    assert.deepEqual(spot(back, { x: 20, y: 20 }, MEDIUM, "up"), placed(4, 4));
    const copy = copyOf(back);
    assert.equal(ownSpotRefusal(copy, copy.scenes.up!, MEDIUM), null);
  });

  test("a floor shown that only lacks the room sends nobody to another", () => {
    const state = tower([], undefined);
    for (const scene of Object.values(state.scenes)) scene.fogEnabled = false;
    state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 2, h: 2 } };
    assert.equal(spot(state, { x: 1, y: 1 }, { w: 3, h: 3 }), NO_ROOM, "no fog");
    const fogged = tower([bree({ sceneId: "up" })]);
    reveal(fogged, "s1", { x: 0, y: 10, w: 1, h: 3 });
    assert.equal(spot(fogged, { x: 20, y: 20 }, LARGE), NO_ROOM, "a column that shows, with the party upstairs");
  });

  test("a black floor beside one that shows and lacks the room reads that there is no room", () => {
    const state = tower([]);
    reveal(state, "s1", { x: 0, y: 10, w: 1, h: 3 });
    assert.equal(spot(state, { x: 20, y: 20 }, LARGE, "up"), NO_ROOM);
  });

  test("with every floor black and empty, nowhere, and by hand the middle of the floor shown", () => {
    assert.equal(spot(tower([]), { x: 20.5, y: 20.5 }, MEDIUM, "up"), NO_GROUND);
    const byHand = tower([]);
    for (const id of ["s1", "up"]) delete (byHand.scenes[id] as { vision?: unknown }).vision;
    assert.deepEqual(spot(byHand, { x: 20.5, y: 20.5 }, MEDIUM, "up"), placed(20, 20, "up"));
  });

  test("a floor the player holds only through a creature the DM hid takes no token, which would open it to everyone", () => {
    const state = tower([bree(), token("owl", { sceneId: "cellar", ownerIds: ["p1"], visibility: "dm", x: 4, y: 4, partyVision: true })]);
    const copy = copyOf(state);
    assert.equal(copy.scenes.cellar?.floor?.unseen, true, "the player holds it, and the party does not");
    assert.equal(placementScene(copy, "cellar")?.id, "s1");
    delete state.tokens.bree;
    reveal(state, "cellar", { x: 4, y: 4, w: 2, h: 2 });
    assert.ok(knownGround(copyOf(state), state.scenes.cellar!)!.at({ x: 4.5, y: 4.5 }), "and some of it shows there");
    assert.equal(spot(state, { x: 4.5, y: 4.5 }), NO_GROUND);
  });
});

test("with no fog a creature goes to the nearest space that holds it where its side of a wall does not, and only one that fits nowhere on the map's own grid is refused", () => {
  const copy = copyOf(table(undefined, { fog: false }));
  const s1 = copy.scenes.s1!;
  const small = (w: number, h: number, gridShape?: "hexRows" | "hexColumns") => ({ ...s1, bounds: { w, h }, ...(gridShape ? { gridShape } : {}) });
  const answers = (scene: typeof s1) => [MEDIUM, LARGE, { w: 3, h: 3 }].map((size) => ownSpotRefusal({ ...copy, buildChunks: {} }, scene, size));
  assert.deepEqual(answers(small(2, 4)), [null, null, NO_ROOM]);
  // Two by two squares hold a Large one on squares, and no three hexes that lie inside on hexes.
  for (const shape of ["hexRows", "hexColumns"] as const) assert.deepEqual(answers(small(2, 2, shape)), [null, NO_ROOM, NO_ROOM], shape);
  const passage = world({ edges: Object.fromEntries(Array.from({ length: 30 }, (_, y) => [`1,${y},w`, WALL])) });
  const room3 = { ...copy, buildChunks: passage.buildChunks };
  for (const y of [6, 25]) assert.deepEqual(ownSpot(room3, s1, { x: 0.5, y: y + 0.5 }, { w: 3, h: 3 }), placed(1, y - 1));
  assert.deepEqual(ownSpot(room3, s1, { x: 0.5, y: 6.5 }, MEDIUM), placed(0, 6), "and one its own side holds stays there");
});

describe("the ground a copy shows", () => {
  test("a square whose middle shows counts, and one that shows only its edge does not", () => {
    const bits = new Uint8Array(fullTileBits().length);
    const set = (sx: number, sy: number) => void (bits[(sy * TILE_SUB + sx) >> 3]! |= 1 << ((sy * TILE_SUB + sx) & 7));
    // Square 1,0 shows its west quarter, 3,0 its four middle sub-cells, 5,0 its east half and 8,0 its west half.
    for (let sy = 0; sy < 4; sy++) for (const sx of [4, 22, 23, 32, 33]) set(sx, sy);
    for (const [sx, sy] of [[13, 1], [14, 1], [13, 2], [14, 2]] as const) set(sx, sy);
    const state = room({ fogTiles: { [tileKey("s1", 0, 0)]: { sceneId: "s1", tx: 0, ty: 0, rev: 0, bits: encodeTile(bits) } } });
    assert.ok(decodeTile(state.fogTiles["s1:0,0"]!.bits));
    const ground = knownGround(state, scene("s1", { fogEnabled: true }))!;
    assert.equal(ground.at({ x: 1.5, y: 0.5 }), false);
    assert.equal(ground.at({ x: 1.1, y: 0.5 }), true);
    assert.equal(ground.at({ x: 3.5, y: 0.5 }), true);
    for (const x of [5.5, 8.5]) assert.equal(ground.at({ x, y: 0.5 }), false, `half of the square at ${x}`);
  });

  test("nothing past the edge of a map made smaller, nor sight left over from before party vision went off", () => {
    const state = room();
    const small = scene("s1", { fogEnabled: true, bounds: { w: 3, h: 3 } });
    state.scenes.s1 = { ...small, bounds: { w: 16, h: 16 } };
    reveal(state, "s1", { x: 0, y: 0, w: 16, h: 16 });
    assert.equal(knownGround(state, small)!.at({ x: 3.5, y: 1.5 }), false);
    assert.equal(knownGround(state, small)!.at({ x: 2.5, y: 1.5 }), true);
    const left = { ...room(), sight: { "s1:0,0": { f: 3 } } } as RoomState;
    assert.equal(knownGround(left, small)!.at({ x: 1.5, y: 1.5 }), false);
    assert.equal(knownGround(left, { ...small, vision: EXPLORE })!.at({ x: 1.5, y: 1.5 }), true);
  });
});

describe("the rule as a whole", () => {
  const SIZES: Character["size"][] = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
  const middleOf = (at: Point, size: Bounds) => ({ x: at.x + size.w / 2, y: at.y + size.h / 2 });

  const tokensOf = (copy: RoomState) => Object.values(copy.tokens);

  /** A table of any of its kinds: who stands where, what was explored or revealed, its grid and its creature. */
  function randomTable(r: () => number): RoomState {
    const vision = pick(r, [undefined, EXPLORE, DARK, { ...DARK, perPlayer: true as const }]);
    const tokens = [bree({ x: int(r, 2, 13), y: int(r, 2, 7) }), token("cale", { kind: "pc", ownerIds: ["p2"], x: int(r, 0, 29), y: int(r, 0, 29) })].slice(0, int(r, 0, 2));
    const state = table(vision, { tokens });
    if (chance(r, 0.4)) state.exploredTiles = explored({ x: int(r, 0, 20), y: int(r, 0, 20), w: int(r, 1, 6), h: int(r, 1, 6) });
    for (let n = int(r, 0, 2); n > 0; n--) reveal(state, "s1", { x: int(r, 0, 28), y: int(r, 0, 28), w: pick(r, [0.5, 1, 2, 4]), h: pick(r, [0.5, 1, 3]) });
    if (chance(r, 0.3)) state.scenes.s1 = { ...state.scenes.s1!, gridShape: pick(r, ["hexRows", "hexColumns"] as const) };
    state.characters.thorn!.size = pick(r, SIZES);
    return state;
  }

  /** A map of two or three squares a side, on any grid, with no fog or with some of it shown. */
  function smallTable(r: () => number): RoomState {
    const state = table(pick(r, [undefined, DARK]), { fog: chance(r, 0.5) });
    state.buildChunks = chance(r, 0.5) ? {} : world({ edges: walled({ x: 0, y: 0, w: int(r, 1, 2), h: 4 }) }).buildChunks;
    state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: int(r, 2, 3), h: int(r, 2, 3) }, ...(chance(r, 0.7) ? { gridShape: pick(r, ["hexRows", "hexColumns"] as const) } : {}) };
    for (let n = int(r, 0, 2); n > 0; n--) reveal(state, "s1", sliver(r, 3));
    state.characters.thorn!.size = pick(r, SIZES);
    return state;
  }

  /** A map that shows only strips too narrow, or too far off the grid, to hold a square's middle as a rule. */
  function narrowTable(r: () => number): RoomState {
    const state = randomTable(r);
    state.exploredTiles = {};
    state.fogTiles = {};
    for (let n = int(r, 1, 3); n > 0; n--) reveal(state, "s1", sliver(r, 28));
    return state;
  }

  const sliver = (r: () => number, most: number): Rect => ({ x: int(r, 0, 4 * most) / 4, y: int(r, 0, 4 * most) / 4, w: pick(r, [0.25, 0.5, 0.75]), h: pick(r, [0.25, 0.5, 3]) });

  test("random tables: the spot is on ground the player's copy shows, in the party's own space or by hand on a black map, the server takes it, and whether a press places never turns on where the player looks", () => {
    const r = rng(20261231);
    const seen = { onGround: 0, offGrid: 0, openMap: 0, withParty: 0, byHand: 0, [NO_GROUND]: 0, [NO_ROOM]: 0, tooSmallHexes: 0 };
    for (let i = 0; i < 1800; i++) {
      const state = [randomTable, smallTable, narrowTable][i % 3]!(r);
      const copy = copyOf(state);
      const shown = copy.scenes.s1!;
      const ground = knownGround(copy, shown);
      const size = sizeFootprint(copy.characters.thorn!.size);
      const refusal = ownSpotRefusal(copy, shown, size);
      const { w, h } = shown.bounds;
      if (refusal === NO_ROOM && !ground && shown.gridShape && size.w <= w && size.h <= h) seen.tooSmallHexes++;
      // Half the looks are over the map and past its edges, and half right over ground that shows.
      const parts = ground ? Array.from({ length: 400 }, () => ({ x: r() * w, y: r() * h })).filter(ground.at) : [];
      for (let look = 0; look < 4; look++) {
        const center = (look % 2 === 1 && parts[look]) || { x: r() * (w + 10) - 5, y: r() * (h + 10) - 5 };
        const made = playerToken({ view: copy, scene: shown, character: copy.characters.thorn!, memberId: "p1", center, id: "new" });
        const why = `table ${i}: ${JSON.stringify({ made, center, refusal })}`;
        assert.ok(made, why);
        assert.equal(typeof made === "string" ? made : null, refusal, `the button's answer is the press's: ${why}`);
        if (typeof made === "string") {
          seen[made]++;
          continue;
        }
        const middle = middleOf(made, size);
        if (!ground) seen.openMap++;
        else if (ground.at(middle)) {
          const onGrid = [middle.x - size.w / 2, middle.y - size.h / 2].every((v) => Number.isInteger(v * (size.w < 1 ? 2 : 1)));
          seen[shown.gridShape || onGrid ? "onGround" : "offGrid"]++;
        }
        else if (tokensOf(copy).some((t) => t.x + 0.5 === middle.x && t.y + 0.5 === middle.y)) seen.withParty++;
        else {
          assert.ok(shown.vision?.on !== true && (mapIsBlack(copy, shown) || tokensOf(copy).length > 0), why);
          seen.byHand++;
        }
        const verdict = canApply({ t: "token.create", token: made }, { memberId: "p1", role: "player" }, state, { canUseAsset: () => true });
        assert.ok(verdict.ok, `${why} ${JSON.stringify(verdict)}`);
      }
    }
    assert.ok(Object.values(seen).every((n) => n > 20), JSON.stringify(seen));
  });

  test("every hex is found by the one patch that shows under a creature's middle on it, across the seams of the fog's tiles too", () => {
    for (const gridShape of ["hexRows", "hexColumns"] as const) for (const size of [MEDIUM, LARGE]) {
      // Where a seam between two tiles cuts a row of hexes high, low and near its middle, along it and across it.
      for (const along of [...Array.from({ length: 8 }, (_, i) => 14 + i), 127, 128, 129, 202, 203]) for (const across of [14, 15, 16, 17, 18]) {
        const [col, row] = gridShape === "hexRows" ? [across, along] : [along, across];
        const state = table(undefined);
        state.scenes.s1 = { ...state.scenes.s1!, gridShape, bounds: { w: 200, h: 200 } };
        const grid = sceneGrid(state.scenes.s1);
        assert.ok(isHex(grid));
        const at = placedOnHex(grid, { size: "custom", ...size, x: 0, y: 0 }, { col, row });
        const middle = middleOf(at, size);
        reveal(state, "s1", { x: middle.x - 0.25, y: middle.y - 0.25, w: 0.5, h: 0.5 });
        const found = ownSpot(state, state.scenes.s1, { x: 2, y: 60 }, size);
        assert.ok(typeof found !== "string" && Math.hypot(found.at.x - at.x, found.at.y - at.y) < 1e-9, `${gridShape} ${size.w} ${col},${row}: ${JSON.stringify(found)}`);
      }
    }
  });

  test("random tables: from a black middle, no free space on shown ground is nearer than the one taken, by every square and hex of the map asked one by one", () => {
    const r = rng(893);
    const held = { squares: 0, hexes: 0 };
    for (let i = 0; i < 600; i++) {
      const state = randomTable(r);
      const copy = copyOf(state);
      const shown = copy.scenes.s1!;
      const ground = knownGround(copy, shown)!;
      const size = sizeFootprint(copy.characters.thorn!.size);
      const center = { x: r() * 30, y: r() * 30 };
      if (ground.at(center)) continue;
      const grid = sceneGrid(shown);
      const clear = standsClear(copy, shown, size);
      const free = freeAt(grid, size, occupiedBoxes(Object.values(copy.tokens), "s1"));
      const step = size.w < 1 ? 0.5 : 1;
      const all: Point[] = [];
      for (let row = -2; row < 64; row++) for (let col = -2; col < 64; col++) all.push(isHex(grid) ? placedOnHex(grid, { size: "custom", ...size, x: 0, y: 0 }, { col, row }) : { x: col * step, y: row * step });
      const away = (p: Point) => Math.hypot(middleOf(p, size).x - center.x, middleOf(p, size).y - center.y);
      const open = all.filter((p) => ground.at(middleOf(p, size)) && standsInScene(grid, shown.bounds, { size: "custom", ...size, ...p }) && free(p) && clear.body(p)).map(away);
      if (open.length === 0) continue;
      const taken = ownSpot(copy, shown, center, size);
      assert.ok(typeof taken !== "string", `table ${i}`);
      assert.ok(Math.abs(away(taken.at) - Math.min(...open)) < 1e-9, `table ${i}: ${JSON.stringify(taken)} is ${away(taken.at)} away, and one is ${Math.min(...open)}`);
      held[isHex(grid) ? "hexes" : "squares"]++;
    }
    assert.ok(held.squares > 40 && held.hexes > 20, JSON.stringify(held));
  });

  test("on eight floors of 200 by 200 with nothing shown the answer reads no tile, so a page may ask at every change", () => {
    const state = table(DARK);
    for (let level = 0; level < 8; level++) {
      const id = level === 0 ? "s1" : `f${level}`;
      state.scenes[id] = { ...state.scenes.s1!, id, bounds: { w: 200, h: 200 }, floor: { of: "s1", level, name: `Floor ${level}` } };
      if (level > 0) state.openFloors = { ...state.openFloors, [id]: { sceneId: id, rev: 0 } };
    }
    const copy = copyOf(state);
    assert.equal(Object.keys(copy.scenes).filter((id) => copy.scenes[id]!.floor).length, 8);
    let read = 0;
    const counted = { ...copy, fogTiles: new Proxy(copy.fogTiles, { get: (tiles, key) => (read++, Reflect.get(tiles, key) as never) }) };
    assert.equal(ownSpotRefusal(counted, counted.scenes.s1!, MEDIUM), NO_GROUND);
    assert.equal(read, 0);
  });

  test("a map full of walls is asked once for each size, and again only when its build, fog, sight or bounds change", () => {
    const edges = Object.fromEntries(Array.from({ length: 99 }, (_, row) => Array.from({ length: 200 }, (_, x) => [`${x},${2 * (row + 1)},n`, WALL] as const)).flat());
    const state = world({ edges });
    state.scenes.s1 = { ...state.scenes.s1!, bounds: { w: 200, h: 200 } };
    state.meta.settings = { ...state.meta.settings, playersCreateCharacters: true };
    for (const id of ["ash", "bree", "cale"]) state.characters[id] = character(id, { name: id, ownerIds: ["p1"], size: "gargantuan" });
    let reads = 0;
    const build = new Proxy(state.buildChunks, { get: (chunks, key) => (reads++, Reflect.get(chunks, key) as never), ownKeys: (chunks) => (reads++, Reflect.ownKeys(chunks)) });
    const readsOf = (view: RoomState) => {
      reads = 0;
      assert.equal(stepOf({ view, you: P1, sceneId: "s1" }, false)?.buttons.length, 3);
      return reads;
    };
    const live: RoomState = { ...state, buildChunks: build };
    const first = readsOf(live);
    assert.ok(first > 0 && first < 10, `${first} reads, where a search of every spot takes tens of thousands`);
    assert.equal(readsOf({ ...live, tokens: { ox: token("ox", { x: 50, y: 50 }) } }), 0, "a token that moved, and the confirmed room beside the live one");
    assert.ok(readsOf({ ...live, buildChunks: new Proxy(build, {}) }) > 0, "another build");
  });

  test("an answer kept for one map never stands for the map after a change", () => {
    const view = copyOf(table(DARK));
    const s1 = view.scenes.s1!;
    const shows = (r: Rect) => ({ ...view, fogTiles: explored(r) });
    const ask = (v: RoomState, scene = s1, size: Bounds = MEDIUM) => ownSpotRefusal(v, scene, size);
    const square = { x: 20, y: 20, w: 1, h: 1 };
    assert.equal(ask(view), NO_GROUND);
    const shown = shows(square);
    assert.equal(ask(shown), null, "fog");
    const edge = { ...s1, bounds: { w: 21, h: 21 } };
    assert.deepEqual([ask(shown, edge), ask(shown, edge, { w: 3, h: 3 }), ask(shown, s1, { w: 3, h: 3 })], [null, NO_ROOM, null], "size and bounds");
    const pillar = { ...shown.buildChunks, "s1:1,1": { sceneId: "s1", cx: 1, cy: 1, rev: 1, edges: {}, cells: { "20,20": "pillar" } } } as RoomState["buildChunks"];
    assert.equal(ask({ ...shown, buildChunks: pillar }), NO_ROOM, "build");
    assert.equal(ask(shown), null, "and the one from before it again");
    assert.equal(ask({ ...view, sight: { "s1:0,0": { f: 3 } } } as RoomState), null, "sight");
    assert.equal(ask(view), NO_GROUND);
  });

  test("on a map explored by half the search stops at the tiles round the nearest spot", () => {
    const state = table(DARK);
    const bounds = { w: 200, h: 200 };
    state.scenes.s1 = { ...state.scenes.s1!, bounds };
    state.exploredTiles = rasterizeFogOps({}, "s1", bounds, [{ id: "r", mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 200, h: 90 } }]) as Record<string, FogTile>;
    const copy = copyOf(state);
    const read = new Set<PropertyKey>();
    const counted = { ...copy, fogTiles: new Proxy(copy.fogTiles, { get: (tiles, key) => (read.add(key), Reflect.get(tiles, key) as never) }) };
    assert.deepEqual(ownSpot(counted, counted.scenes.s1!, { x: 100.5, y: 190.5 }, MEDIUM), placed(100, 89));
    assert.ok(Object.keys(copy.fogTiles).length > 70 && read.size <= 12, `${read.size} of ${Object.keys(copy.fogTiles).length} tiles read`);
  });
});
