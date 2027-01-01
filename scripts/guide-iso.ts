/**
 * The DM guide's pictures of the isometric view (docs/dm-guide.md, "The
 * isometric view" and "Areas in Isometric", docs/design/design-v1-isometric-view.md,
 * design-v1-iso-area-shapes.md and design-v1-iso-depth.md):
 *
 * - isometric-menu.webp: the DM's board in Isometric, turned once, with the
 *   View menu open over it.
 * - isometric.webp: the same board with the menu closed.
 * - isometric-areas.webp: three areas standing on it.
 * - isometric-detail.webp: a close view of the stairs and an open door.
 *
 * The scene is a stone hall with a raised dais up a stair at its west end,
 * a pit in its floor and a door in its south wall. Thorn and Bree stand on
 * the dais, a goblin waits by the pit, and an imp flies 20 ft over the
 * floor, its shadow on the ground under it. Run as scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import type { EdgeFeature } from "../shared/model.ts";
import { waitFor } from "../e2e/harness.ts";
import { actor, DESK, guideRoom, isometric, picture, reload } from "./guideRoom.ts";

/** 20 by 14 squares: the hall inside a wall, the dais over columns 2 to 6 with a stair three squares wide up to it, the pit at 12 to 13 by 8 to 9, and the door at (10, 12). */
const BOUNDS = { w: 20, h: 14 };

function cells(x0: number, y0: number, w: number, h: number): string[] {
  const out: string[] = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push(`${x},${y}`);
  return out;
}

await guideRoom("iso", {}, async ({ dm, dmId, dmSocket, ops, sceneId }) => {
  await ops.send({ t: "scene.update", sceneId, patch: { name: "The sunken hall", bounds: BOUNDS, fogEnabled: false, autoWalls: "all", defaultView: { x: 10, y: 7, zoom: 34 } } });
  await ops.send({ t: "build.rect", sceneId, terrain: "stone", x: 1, y: 1, w: BOUNDS.w - 2, h: BOUNDS.h - 2 });
  await ops.send({ t: "build.height", sceneId, cells: cells(2, 3, 5, 6), height: 10 });
  await ops.send({ t: "build.stairs", sceneId, cells: cells(7, 4, 1, 3), up: "w" });
  await ops.send({ t: "build.height", sceneId, cells: cells(12, 8, 2, 2), height: -10 });
  const wall: EdgeFeature = { kind: "wall" };
  const edges: { key: string; feature: EdgeFeature }[] = [];
  for (let x = 1; x < BOUNDS.w - 1; x++) {
    edges.push({ key: `${x},1,n`, feature: wall });
    edges.push({ key: `${x},${BOUNDS.h - 1},n`, feature: x === 10 ? { kind: "door", state: "closed", secret: false, discovered: false } : wall });
  }
  for (let y = 1; y < BOUNDS.h - 1; y++) {
    edges.push({ key: `1,${y},w`, feature: wall });
    edges.push({ key: `${BOUNDS.w - 1},${y},w`, feature: wall });
  }
  await ops.send({ t: "build.edge", sceneId, edges });
  await ops.send({ t: "build.label", sceneId, labelId: uuidv7(), label: { x: 3, y: 4, text: "Dais", size: 0.7 } });

  const ids = { thorn: uuidv7(), bree: uuidv7(), goblin: uuidv7(), imp: uuidv7() };
  const token = (id: string, name: string, x: number, y: number, extra: Record<string, unknown>) =>
    ops.send({ t: "token.create", token: { id, sceneId, kind: "monster", name, size: "medium", x, y, visibility: "all", actor: { inline: actor(20, { speeds: { walk: 30, fly: 40 } }) }, ...extra } });
  await token(ids.thorn, "Thorn", 4, 5, { kind: "npc", disposition: "ally", elevation: 10 });
  await token(ids.bree, "Bree", 5, 6, { kind: "npc", disposition: "ally", elevation: 10 });
  await token(ids.goblin, "Goblin", 14, 7, { disposition: "hostile" });
  await token(ids.imp, "Imp", 10, 4, { disposition: "hostile", size: "tiny", elevation: 20 });
  await waitFor("the four tokens", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 4 ? true : null));

  // The scene's starting view, then Isometric turned once.
  await reload(dm);
  await isometric(dm, async (menu) => {
    await menu.getByRole("button", { name: "Turn right", exact: true }).click();
    await picture(dm, "isometric-menu");
  });
  await picture(dm, "isometric");

  // Areas in Isometric: the imp moves near the north wall, which cuts off the Fireball round it.
  await ops.send({ t: "token.update", tokenId: ids.imp, patch: { x: 14, y: 4 } });
  const areas = { fireball: uuidv7(), guardians: uuidv7(), moonbeam: uuidv7() };
  const area = (id: string, color: string, spell: string, t: Record<string, unknown>) =>
    ops.send({ t: "template.create", template: { id, sceneId, yaw: 0, includeOrigin: true, color, spell, ownerId: dmId, visibility: "all", ...t } });
  await area(areas.fireball, "#e5484d", "Fireball", { shape: "sphere", size: 20, origin: { x: 14.5, y: 4.5, z: 20 }, casterId: ids.thorn });
  await area(areas.guardians, "#f5d90a", "Spirit Guardians", { shape: "emanation", size: 15, origin: { x: 5.5, y: 6.5, z: 10 }, attachedTo: ids.bree, casterId: ids.bree, includeOrigin: false });
  await area(areas.moonbeam, "#3fa7ff", "Moonbeam", { shape: "cylinder", size: 5, height: 40, origin: { x: 13, y: 9, z: -10 }, casterId: ids.bree });
  await waitFor("the three areas", () => (Object.keys(dmSocket.state?.templates ?? {}).length === 3 ? true : null));
  await dm.waitForTimeout(500);
  await waitFor("every area standing", async () => ((await dm.getByText("Building area shapes…").count()) === 0 ? true : null));
  await picture(dm, "isometric-areas");

  // Close in on the stairs and the door, with the door open, the goblin climbing the back stair and the imp flown off out of the way.
  for (const id of Object.values(areas)) await ops.send({ t: "template.delete", templateId: id });
  await ops.send({ t: "token.update", tokenId: ids.imp, patch: { x: 19, y: 12 } });
  await ops.send({ t: "token.update", tokenId: ids.goblin, patch: { x: 7, y: 6, elevation: 0 } });
  await ops.send({ t: "door.set", sceneId, door: { edge: "10,13,n" }, state: "open" });
  await ops.send({ t: "scene.update", sceneId, patch: { defaultView: { x: 8, y: 10, zoom: 96 } } });
  await reload(dm);
  await dm.getByRole("button", { name: "View: Isometric", exact: true }).waitFor();
  // The side panel hidden, so the close view has the window.
  await dm.getByRole("button", { name: "Hide panels" }).click();
  await dm.mouse.move(0, DESK.height / 2);
  await picture(dm, "isometric-detail");
});
