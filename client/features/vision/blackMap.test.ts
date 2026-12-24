import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { room, scene } from "#shared/testutil.ts";
import { mapIsBlack, needsLight, sensesOf } from "./blackMap.ts";

const tiles = (sceneId: string) => ({ [`${sceneId}:0,0`]: { sceneId, tx: 0, ty: 0, rev: 0 } }) as never;

test("a map with fog is black until a spot of that scene shows, and seen spots count only with party vision", () => {
  const view = (over: Partial<Record<"fogTiles" | "exploredTiles" | "exploredAny" | "sight", never>>) => Object.assign(room(), over) as RoomState;
  const fog = { ...scene("s1", { fogEnabled: true }) };
  const explore = { ...fog, vision: { on: true, light: "dark" as const } };
  assert.equal(mapIsBlack(view({}), fog), true);
  assert.equal(mapIsBlack(view({}), scene("s1")), false, "no fog");
  for (const layer of ["fogTiles", "exploredTiles", "exploredAny"] as const) {
    assert.equal(mapIsBlack(view({ [layer]: tiles("s1") }), fog), false, layer);
    assert.equal(mapIsBlack(view({ [layer]: tiles("s10") }), fog), true, `${layer} of another scene whose id starts alike`);
  }
  assert.equal(mapIsBlack(view({ sight: tiles("s1") }), explore), false);
  assert.equal(mapIsBlack(view({ sight: tiles("s1") }), fog), true, "sight left over from before vision went off");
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
