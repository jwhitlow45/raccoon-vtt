/**
 * The DM guide's pictures of what players' maps hold (docs/dm-guide.md,
 * "What players' maps hold", docs/design/design-v1-map-discovery.md):
 *
 * - discovery-player.webp: Ben's phone in the Sunken halls, with Bree's
 *   torch lighting the hall and the start of the corridor, which runs on into
 *   the dark with no wall across it, and a treasury his map does not hold.
 * - forget-question.webp: the DM's question before clearing the Great
 *   cavern's build, which the party has seen and left, would run past what
 *   their map can keep.
 * - builder-in-sight.webp: the Map builder on an open mat, where the party
 *   sees the room the DM has just dragged out.
 *
 * The room is e2e/mapdiscovery.e2e.ts's, cut down to what the two pictures
 * need. Run as scripts/guideRoom.ts says.
 */
import { knownAt } from "../shared/discoveryTestutil.ts";
import { uuidv7 } from "../shared/ids.ts";
import { CHUNK_CELLS, type EdgeFeature, type PlayerChunk, type RoomState } from "../shared/model.ts";
import { isCellFullyFogged } from "../shared/rules/fog.ts";
import { dragCells, pagePoint, pickOption, pickTool, sleep, waitFor } from "../e2e/harness.ts";
import { actor, enter, guideRoom, openPanel, picture, pressKey } from "./guideRoom.ts";

const HALLS = {
  bounds: { w: 24, h: 12 },
  hall: { x: 0, y: 1, w: 7, h: 7 },
  corridor: { x: 7, y: 4, w: 17, h: 1 },
  treasury: { x: 14, y: 7, w: 7, h: 4 },
  breeAt: { x: 2, y: 4 },
  moleAt: { x: 9, y: 9 },
};
const CAVERN = { bounds: { w: 80, h: 64 }, breeAt: { x: 40, y: 32 } };
const MAT = { w: 20, h: 12 };
const TORCH = { bright: 20, dim: 20 };

function chunkOf(state: RoomState | null, sceneId: string, x: number, y: number): PlayerChunk | undefined {
  return state?.buildChunks[`${sceneId}:${Math.floor(x / CHUNK_CELLS)},${Math.floor(y / CHUNK_CELLS)}`] as PlayerChunk | undefined;
}

await guideRoom("discovery", { name: "The drowned king" }, async (room) => {
  const { dm, dmSocket, ops, sceneId: halls } = room;
  const cavern = uuidv7();

  // The Sunken halls: a hall, a corridor east into the dark, and a treasury south of it that no light of the party's reaches.
  await ops.send({ t: "scene.update", sceneId: halls, patch: { name: "Sunken halls", bounds: HALLS.bounds, fogEnabled: true, autoWalls: "all", blockMovement: true, vision: { on: true, light: "dark" } } });
  await ops.send({ t: "build.rect", sceneId: halls, terrain: "stone", ...HALLS.hall });
  await ops.send({ t: "build.rect", sceneId: halls, terrain: "stone", ...HALLS.corridor });
  await ops.send({ t: "build.rect", sceneId: halls, terrain: "wood", ...HALLS.treasury });
  const door: EdgeFeature = { kind: "door", state: "closed", secret: false, discovered: false };
  await ops.send({ t: "build.edge", sceneId: halls, edges: ["2,1,n", "4,1,n"].map((key) => ({ key, feature: door })) });
  // The Great cavern: bright and floored in stone wall to wall, so clearing it out of the party's sight runs past what their map keeps.
  await ops.send({ t: "scene.create", scene: { id: cavern, name: "Great cavern", bounds: CAVERN.bounds, fogEnabled: true, autoWalls: "all", blockMovement: true, vision: { on: true, light: "bright" } } });
  for (let y = 0; y < CAVERN.bounds.h; y += 16) await ops.send({ t: "build.rect", sceneId: cavern, terrain: "stone", x: 0, y, w: CAVERN.bounds.w, h: 16 });

  const seat = await room.join("Ben", "#0090ff");
  const pc = (sceneId: string, name: string, at: { x: number; y: number }, light?: typeof TORCH) =>
    ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "pc", disposition: "ally", name, size: "medium", ...at, visibility: "all", ownerIds: [seat.id], actor: { inline: actor(20) }, ...(light && { light }) } });
  await pc(halls, "Bree", HALLS.breeAt, TORCH);
  await pc(halls, "Mole", HALLS.moleAt);
  await pc(cavern, "Bree", CAVERN.breeAt, TORCH);
  const ben = await enter(room, seat);

  // Ben's phone in the halls, closer in than the whole scene, as the e2e file takes it.
  const held = () => seat.socket.state;
  await waitFor("the hall and its corridor on Ben's map", () => (knownAt(chunkOf(held(), halls, 8, 4), 8, 4) && chunkOf(held(), halls, 2, 4)?.cells["2,4"] === "stone" ? true : null));
  const middle = await pagePoint(ben, HALLS.bounds, { x: 6, y: 5 });
  await ben.mouse.move(middle.x, middle.y);
  await ben.mouse.wheel(0, -400);
  await picture(ben, "discovery-player");

  // The party sees the whole cavern and leaves it, and the DM's Clear build there asks first.
  const playersTo = async (sceneId: string) => {
    await ops.send({ t: "room.setPlayerScene", sceneId });
    await waitFor("the players on the scene", () => (held()?.meta.playerSceneId === sceneId ? true : null));
  };
  await playersTo(cavern);
  await waitFor("the cavern explored on Ben's map", () => (held() && !isCellFullyFogged(held()!.fogTiles, cavern, { x: CAVERN.bounds.w - 1, y: CAVERN.bounds.h - 1 }) ? true : null));
  await playersTo(halls);
  const scenes = await openPanel(dm, "Scenes");
  await scenes.getByRole("button", { name: /^Great cavern/ }).click();
  await waitFor("the DM on the cavern", () => (dmSocket.you?.sceneId === cavern ? true : null), 30_000);
  await waitFor("the cavern's explored tiles in the DM's copy", () => (Object.keys(dmSocket.state?.exploredTiles ?? {}).some((k) => k.startsWith(`${cavern}:`)) ? true : null));
  await pickTool(dm, "Map builder");
  await dm.getByRole("toolbar", { name: "Map builder options" }).getByRole("button", { name: "More options" }).click();
  const more = dm.getByRole("dialog", { name: "More Map builder options" });
  await more.getByRole("button", { name: "Clear build", exact: true }).click();
  await more.getByRole("button", { name: "Clear build?", exact: true }).click();
  if (await more.isVisible()) await dm.keyboard.press("Escape");
  await dm.getByRole("dialog", { name: "Remembered map" }).waitFor();
  await picture(dm, "forget-question");
  await dm.getByRole("dialog", { name: "Remembered map" }).getByRole("button", { name: "Cancel" }).click();

  // An open mat in bright light, with Bree on it, and a room built where she sees it.
  const mat = uuidv7();
  await ops.send({ t: "scene.create", scene: { id: mat, name: "Open mat", bounds: MAT, fogEnabled: true, autoWalls: "all", vision: { on: true, light: "bright" } } });
  await pc(mat, "Bree", { x: 4, y: 5 });
  await playersTo(mat);
  // The list takes no press for a moment after a scene in it came.
  await sleep(1000);
  await scenes.getByRole("button", { name: /^Open mat/ }).click();
  await waitFor("the DM on the mat", () => (dmSocket.you?.sceneId === mat ? true : null));
  await pickTool(dm, "Select");
  await pressKey(dm, "0");
  await pickTool(dm, "Map builder");
  await pickOption(dm, "Map builder", "Builder mode", "Rectangle room");
  await dragCells(dm, MAT, { x: 11, y: 2 }, { x: 16, y: 8 });
  await dm.getByRole("toolbar", { name: "Map builder options" }).getByText(/^The party can see where you are building/).waitFor();
  await dm.mouse.move(5, 790);
  await picture(dm, "builder-in-sight");
});
