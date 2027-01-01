import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientOp } from "#shared/protocol.ts";
import { character, P1, room, scene } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { world } from "../movement/testing.ts";

const { clearMiddle, howStarted } = await import("./start.ts");
const { placeMine } = await import("../tokens/placeMine.ts");

test("a click no pointer made is keyless, as Enter's and a screen reader's are, and a mouse's or a finger's is not", () => {
  assert.equal(howStarted({ detail: 0 }).keyless, true);
  assert.equal(howStarted({ detail: 1 }).keyless, false);
  assert.equal(howStarted({ detail: 2 }).keyless, false);
});

test("the middle is the map's clear part where a map is drawn, else the scene's own middle", () => {
  const scope = new RoomScope();
  const bounds = { w: 30, h: 20 };
  assert.deepEqual(clearMiddle(scope, bounds), { x: 15, y: 10 }, "no map drawn");
  scope.get(stageKeysSlot).middle = () => null;
  assert.deepEqual(clearMiddle(scope, bounds), { x: 15, y: 10 }, "a map not measured yet");
  scope.get(stageKeysSlot).middle = () => ({ x: 4.5, y: 6.5 });
  assert.deepEqual(clearMiddle(scope, bounds), { x: 4.5, y: 6.5 });
  assert.deepEqual(clearMiddle(new RoomScope(), undefined), { x: 0, y: 0 });
});

test("a player's token goes down in the clear middle, not under the sheet its button is in", () => {
  const scope = new RoomScope();
  scope.get(stageKeysSlot).middle = () => ({ x: 4.5, y: 6.5 });
  const state = room();
  const s1 = scene("s1", { bounds: { w: 30, h: 20 } });
  state.scenes.s1 = s1;
  state.meta.settings.playersCreateCharacters = true;
  const thorn = character("thorn", { ownerIds: ["p1"] });
  state.characters.thorn = thorn;
  const sent: ClientOp[] = [];
  const actions = { newId: () => "t1", dispatch: (op: ClientOp) => sent.push(op), showFloor: () => assert.fail("the same floor") } as never;
  assert.equal(placeMine(scope, actions, { select: () => {}, notify: () => assert.fail("no room") }, { view: state, you: P1, shownId: "s1", character: thorn }), true);
  const [create] = sent as [Extract<ClientOp, { t: "token.create" }>];
  assert.deepEqual([create.token.x, create.token.y], [4, 6]);
});

test("a player's token with no room on that side of the walls sends nothing and says so", () => {
  const scope = new RoomScope();
  scope.get(stageKeysSlot).middle = () => ({ x: 0.5, y: 6.5 });
  const { buildChunks } = world({ edges: Object.fromEntries(Array.from({ length: 20 }, (_, y) => [`1,${y},w`, { kind: "wall" as const }])) });
  const state = { ...room(), buildChunks };
  const s1 = scene("s1", { bounds: { w: 30, h: 20 } });
  state.scenes.s1 = s1;
  state.meta.settings.playersCreateCharacters = true;
  const thorn = character("thorn", { name: "Thorn", ownerIds: ["p1"], size: "huge" });
  state.characters.thorn = thorn;
  const said: string[] = [];
  const ui = { select: () => assert.fail("nothing to select"), notify: (text: string) => void said.push(text) } as never;
  const actions = { newId: () => "t1", dispatch: () => assert.fail("nothing to send"), showFloor: () => {} } as never;
  assert.equal(placeMine(scope, actions, ui, { view: state, you: P1, shownId: "s1", character: thorn }), false);
  assert.deepEqual(said, ["No room here for Thorn."]);
});
