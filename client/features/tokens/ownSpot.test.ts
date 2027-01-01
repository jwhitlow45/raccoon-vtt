import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, FogTile, RoomState, SceneVision, Token, WallFeature } from "#shared/model.ts";
import { tileKey } from "#shared/keys.ts";
import { canApply } from "#shared/permissions.ts";
import { projectState } from "#shared/project.ts";
import { decodeTile, encodeTile, fullTileBits, rasterizeFogOps, TILE_SUB } from "#shared/rules/fog.ts";
import { character, int, pick, reveal, rng, room, scene, token } from "#shared/testutil.ts";
import { world } from "../movement/testing.ts";
import { sizeFootprint, type Bounds, type Point } from "./factory.ts";
import { knownGround } from "./knownGround.ts";
import { hasOwnSpot, ownSpot } from "./ownSpot.ts";
import { NO_GROUND, NO_ROOM, placementScene, playerToken } from "./playerCharacters.ts";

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
    assert.equal(knownGround(copyOf(state), state.scenes.s1!)!.nearest({ x: 7.5, y: 4.5 }), null, "nothing shows");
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

  test("a Large one never leans out of the column that shows along the map's edge", () => {
    for (const wallKnown of [false, true]) {
      const state = table(undefined);
      reveal(state, "s1", { x: 0, y: 10, w: 1, h: 3 });
      if (wallKnown) reveal(state, "s1", { x: 2, y: 2, w: 1, h: 1 });
      const walls = Object.values(copyOf(state).buildChunks).flatMap((chunk) => Object.keys(chunk.edges));
      assert.equal(walls.length > 0, wallKnown);
      assert.equal(spot(state, { x: 0.5, y: 11.5 }, LARGE), NO_ROOM, wallKnown ? "a wall known" : "no wall known");
    }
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
    assert.equal(hasOwnSpot(copy, copy.scenes.up!), true);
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
    assert.deepEqual(ground.nearest({ x: 0, y: 0 }), { x: 3.5, y: 0.5 });
  });

  test("nothing past the edge of a map made smaller, nor sight left over from before party vision went off", () => {
    const state = room();
    const small = scene("s1", { fogEnabled: true, bounds: { w: 3, h: 3 } });
    state.scenes.s1 = { ...small, bounds: { w: 16, h: 16 } };
    reveal(state, "s1", { x: 0, y: 0, w: 16, h: 16 });
    assert.equal(knownGround(state, small)!.at({ x: 3.5, y: 1.5 }), false);
    assert.equal(knownGround(state, small)!.at({ x: 2.5, y: 1.5 }), true);
    const left = { ...room(), sight: { "s1:0,0": { f: 3 } } } as RoomState;
    assert.equal(knownGround(left, small)!.nearest({ x: 1, y: 1 }), null);
    assert.ok(knownGround(left, { ...small, vision: EXPLORE })!.nearest({ x: 1, y: 1 }));
  });
});

describe("the rule as a whole", () => {
  const SIZES: Character["size"][] = ["tiny", "small", "medium", "large", "huge"];

  test("random tables: the spot is on ground the player's copy shows or in the party's own space, the server takes it, and a step with a button is never refused for a black map", () => {
    const r = rng(20261231);
    let [onGround, withParty, nowhere, noRoom] = [0, 0, 0, 0];
    for (let i = 0; i < 400; i++) {
      const vision = pick(r, [EXPLORE, DARK, { ...DARK, perPlayer: true as const }]);
      const tokens = [bree({ x: int(r, 2, 13), y: int(r, 2, 7) }), token("cale", { kind: "pc", ownerIds: ["p2"], x: int(r, 0, 29), y: int(r, 0, 29) })].slice(0, int(r, 0, 2));
      const state = table(vision, { tokens });
      if (i % 3 === 0) state.exploredTiles = explored({ x: int(r, 0, 20), y: int(r, 0, 20), w: int(r, 1, 6), h: int(r, 1, 6) });
      if (i % 4 === 0) state.scenes.s1 = { ...state.scenes.s1!, gridShape: "hexRows" };
      state.characters.thorn!.size = pick(r, SIZES);
      const copy = copyOf(state);
      const shown = copy.scenes.s1!;
      const center = { x: r() * 40 - 5, y: r() * 40 - 5 };
      const made = playerToken({ view: copy, scene: shown, character: copy.characters.thorn!, memberId: "p1", center, id: "new" });
      const why = `table ${i}: ${JSON.stringify(made)}`;
      if (made === NO_GROUND) {
        nowhere++;
        continue;
      }
      assert.ok(hasOwnSpot(copy, shown), why);
      if (made === NO_ROOM) {
        noRoom++;
        continue;
      }
      assert.ok(made, why);
      const { w, h } = sizeFootprint(made.size);
      const middle = { x: made.x + w / 2, y: made.y + h / 2 };
      const shows = knownGround(copy, shown)!.at(middle);
      assert.ok(shows || Object.values(copy.tokens).some((t) => t.x + 0.5 === middle.x && t.y + 0.5 === middle.y), why);
      if (shows) onGround++;
      else withParty++;
      const verdict = canApply({ t: "token.create", token: made }, { memberId: "p1", role: "player" }, state, { canUseAsset: () => true });
      assert.ok(verdict.ok, `${why} ${JSON.stringify(verdict)}`);
    }
    assert.ok(onGround > 50 && withParty > 20 && nowhere > 20, JSON.stringify({ onGround, withParty, nowhere, noRoom }));
  });
});
