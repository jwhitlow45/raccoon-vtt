import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { getBit, TILE_SUB } from "#shared/rules/fog.ts";
import { room, scene } from "#shared/testutil.ts";
import { mapIsBlack, needsLight, sensesOf } from "./blackMap.ts";

/** One tile with only that sub-cell of it revealed, or explored. */
const fogTile = (sceneId: string, at: { tx?: number; ty?: number; x?: number; y?: number } = {}) => {
  const { tx = 0, ty = 0, x = 0, y = 0 } = at;
  const bits = Buffer.alloc((TILE_SUB * TILE_SUB) / 8);
  bits[(y * TILE_SUB + x) >> 3]! |= 1 << (x & 7);
  assert.ok(getBit(bits, x, y));
  return { [`${sceneId}:${tx},${ty}`]: { sceneId, tx, ty, rev: 0, bits: bits.toString("base64") } } as never;
};
/** One tile with only that sub-cell of it seen, at that level. */
const sightTile = (sceneId: string, at: { tx?: number; ty?: number; x?: number; y?: number; level?: number } = {}) => {
  const { tx = 0, ty = 0, x = 0, y = 0, level = 1 } = at;
  const bytes = Buffer.alloc((TILE_SUB * TILE_SUB) / 4);
  bytes[(y * TILE_SUB + x) >> 2]! |= level << (2 * (x & 3));
  return { [`${sceneId}:${tx},${ty}`]: { b: bytes.toString("base64") } } as never;
};

test("a map with fog is black until a spot of that scene shows, and seen spots count only with party vision", () => {
  const view = (over: Partial<Record<"fogTiles" | "exploredTiles" | "exploredAny" | "sight", never>>) => Object.assign(room(), over) as RoomState;
  const fog = { ...scene("s1", { fogEnabled: true }) };
  const explore = { ...fog, vision: { on: true, light: "dark" as const } };
  assert.equal(mapIsBlack(view({}), fog), true);
  assert.equal(mapIsBlack(view({}), scene("s1")), false, "no fog");
  for (const layer of ["fogTiles", "exploredTiles", "exploredAny"] as const) {
    assert.equal(mapIsBlack(view({ [layer]: fogTile("s1") }), fog), false, layer);
    assert.equal(mapIsBlack(view({ [layer]: fogTile("s10") }), fog), true, `${layer} of another scene whose id starts alike`);
  }
  assert.equal(mapIsBlack(view({ sight: sightTile("s1") }), explore), false);
  assert.equal(mapIsBlack(view({ sight: sightTile("s1") }), fog), true, "sight left over from before vision went off");
});

test("only a spot inside the map counts, so one past the edge of a map made smaller leaves it black", () => {
  // 20 x 18 cells are 80 x 72 sub-cells: one whole tile, and 16 x 8 of the last.
  const small = { ...scene("s1", { fogEnabled: true, bounds: { w: 20, h: 18 } }), vision: { on: true, light: "dark" as const } };
  const inside = [{}, { x: 63, y: 63 }, { tx: 1, x: 15 }, { ty: 1, y: 7 }, { tx: 1, ty: 1, x: 15, y: 7 }];
  const past = [{ tx: 1, x: 16 }, { ty: 1, y: 8 }, { tx: 1, ty: 1, x: 16, y: 7 }, { tx: 1, ty: 1, x: 15, y: 8 }, { tx: 2 }, { ty: 2 }];
  for (const [spots, black] of [[inside, false], [past, true]] as const) for (const at of spots) {
    for (const layer of ["fogTiles", "exploredTiles", "exploredAny"]) assert.equal(mapIsBlack(Object.assign(room(), { [layer]: fogTile("s1", at) }), small), black, `${layer} ${JSON.stringify(at)}`);
    for (const level of [1, 2, 3]) assert.equal(mapIsBlack(Object.assign(room(), { sight: sightTile("s1", { ...at, level }) }), small), black, `sight ${JSON.stringify({ ...at, level })}`);
  }
  // A tile that is all one level is kept as that level alone.
  assert.equal(mapIsBlack(Object.assign(room(), { sight: { "s1:1,1": { f: 1 } } }), small), false);
  assert.equal(mapIsBlack(Object.assign(room(), { sight: { "s1:2,0": { f: 3 } } }), small), true);
  assert.equal(mapIsBlack(Object.assign(room(), { fogTiles: { "s1:0,0": { sceneId: "s1", tx: 0, ty: 0, rev: 0, bits: "?" } } }), small), true, "one that can't be read draws as black");
});

test("a light or any sense but Tremorsense does without", () => {
  const none = { darkvision: 0, blindsight: 0, truesight: 0 };
  assert.equal(needsLight({ senses: none }), true);
  assert.equal(needsLight({ senses: none, light: { bright: 0, dim: 0 } }), true, "a light that is out");
  assert.equal(needsLight({ senses: none, light: { bright: 0, dim: 5 } }), false);
  for (const key of ["darkvision", "blindsight", "truesight"] as const) assert.equal(needsLight({ senses: { ...none, [key]: 10 } }), false, key);
});

test("an actor with no senses line, or none a player is told, has none", () => {
  assert.deepEqual([sensesOf(undefined), sensesOf({})], Array(2).fill({ darkvision: 0, blindsight: 0, truesight: 0 }));
  assert.equal(sensesOf({ senses: "Darkvision 60 ft." }).darkvision, 60);
});
