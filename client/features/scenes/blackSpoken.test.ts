import { settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { character, DM, room, scene, token } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { BLACK_MS } from "../vision/blackMap.ts";
import { endPages, roomPage } from "../../components/testing/roomPage.ts";

/* The DM's black map notice is spoken each time the map turns black, and once for as long as it stays black. */

const { createElement: h } = await import("react");
const { BlackMapNotice } = await import("./BlackMapNotice.tsx");
const { announcerSlot } = await import("../announce/service.ts");

afterEach(endPages);

function crypt(lit: boolean): RoomState {
  const state = room({ scenes: { s1: scene("s1", { name: "Crypt", fogEnabled: true, vision: { on: true, light: "dark" } }) } });
  state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
  state.tokens.thi = token("thi", { name: "Thistle", kind: "pc", actor: { ref: "thistle" }, ...(lit ? { light: { bright: 20, dim: 20 } } : {}) });
  return state;
}

test("the same black coming back is spoken again, and a tool picked and put away meanwhile repeats nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const at = roomPage(crypt(false), DM);
  at.store.store.setState({ online: ["dm1", "p1"] });
  const announcer = at.scope.get(announcerSlot);
  const keys = new Set<string>();
  const said: string[] = [];
  // As the announcer takes them: one key is one occurrence, said once (announce/service.ts).
  announcer.say = (items) => items.forEach((item) => !keys.has(item.key) && (keys.add(item.key), said.push(item.text)));
  await at.draw(h(BlackMapNotice));
  const lasts = async () => {
    t.mock.timers.tick(BLACK_MS);
    await settled();
  };
  const light = async (lit: boolean) => {
    at.store.applySnapshot(new LocalServer(crypt(lit), DM).hello({ resumeFrom: at.store.prepareHello().resumeFrom }));
    at.store.store.setState({ online: ["dm1", "p1"] });
    await settled();
    await lasts();
  };
  await lasts();
  const line = "Players can't see any of Crypt: it's dark, and nobody there has a light or Darkvision.";
  assert.deepEqual(said, [line]);
  for (const tool of ["fog", "select"]) {
    at.store.ui.setTool(tool);
    await settled();
    await lasts();
  }
  assert.deepEqual(said, [line], "it stayed black");
  await light(true);
  assert.deepEqual(said, [line]);
  await light(false);
  assert.deepEqual(said, [line, line]);
});

test("on a scene with floors it names the floor, since another one may show something", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = crypt(false);
  const floor = (id: string, name: string, level: number, over: object = {}) => scene(id, { ...state.scenes.s1!, id, ...over, floor: { of: "s1", name, level } as never });
  state.scenes = { s1: floor("s1", "Cellar", 0), up: floor("up", "Nave", 1, { fogEnabled: false }) };
  const at = roomPage(state, DM);
  at.store.store.setState({ online: ["dm1", "p1"] });
  const said: string[] = [];
  at.scope.get(announcerSlot).say = (items) => said.push(...items.map((item) => item.text));
  await at.draw(h(BlackMapNotice));
  t.mock.timers.tick(BLACK_MS);
  await settled();
  assert.deepEqual(said, ["Players can't see any of Crypt · Cellar: it's dark, and nobody there has a light or Darkvision."]);
});
