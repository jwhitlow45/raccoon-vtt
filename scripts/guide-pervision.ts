/**
 * The DM guide's pictures of sight per player (docs/dm-guide.md, "Sight
 * for each player", docs/design/design-v1-per-player-vision.md):
 *
 * - vision-per-player.webp: the Vision settings of a per-player scene.
 * - view-as-ana.webp and view-as-ben.webp: View as a player for each of the
 *   two players on it.
 *
 * The scene is a stone hall over two rooms, dark. Ana plays Thorn, by the
 * door of the hall, with a torch that shows her a goblin and an altar.
 * Ben plays Bree, in the east room, with a torch of his own. Pip, a
 * hireling the DM marked to share sight, holds a candle in the west room,
 * behind the closed door: every player sees what the candle lights, and
 * Pip, who sees by any light, sees none of what Thorn's torch lights.
 * Cy has joined and plays no one here. The goblin's turn is under way. Run
 * as scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import type { EdgeFeature } from "../shared/model.ts";
import { openSceneGroup, waitFor } from "../e2e/harness.ts";
import { previewAs } from "../e2e/helpers/groups.ts";
import { actor, blur, guideRoom, openPanel, picture, scrollToTop } from "./guideRoom.ts";

/**
 * 22 by 14 squares: the hall above row 7, a wall along it with a door at
 * (4, 7), and below it the west room behind the door and the east room,
 * walled apart along column 11.
 */
const BOUNDS = { w: 22, h: 14 };
const DOOR = "4,7,n";

await guideRoom("pervision", {}, async ({ dm, dmSocket, join, ops, sceneId }) => {
  const { id: ana } = await join("Ana", "#e5484d");
  const { id: ben } = await join("Ben", "#0090ff");
  await join("Cy", "#46a758");

  // The scene is per player before anyone stands on it, so no ground is explored for the whole party first.
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Chapel ruins", bounds: BOUNDS, fogEnabled: true, autoWalls: "all", vision: { on: true, light: "dark", perPlayer: true } } });
  await ops.send({ t: "build.rect", sceneId, terrain: "stone", x: 0, y: 0, w: BOUNDS.w, h: BOUNDS.h });
  const wall: EdgeFeature = { kind: "wall" };
  const edges: { key: string; feature: EdgeFeature }[] = [];
  for (let x = 0; x < BOUNDS.w; x++) edges.push({ key: `${x},7,n`, feature: `${x},7,n` === DOOR ? { kind: "door", state: "closed", secret: false, discovered: false } : wall });
  for (let y = 7; y < BOUNDS.h; y++) edges.push({ key: `11,${y},w`, feature: wall });
  await ops.send({ t: "build.edge", sceneId, edges });
  await ops.send({ t: "build.label", sceneId, labelId: uuidv7(), label: { x: 7.5, y: 1.5, text: "Old altar", size: 1 } });

  // Sources list player characters by token id, so Thorn takes the smaller one and leads the list in every run's picture.
  const [first, second] = [uuidv7(), uuidv7()].sort();
  const ids = { thorn: first!, bree: second!, pip: uuidv7(), goblin: uuidv7() };
  const token = (id: string, name: string, x: number, y: number, extra: Record<string, unknown>) => ({
    t: "token.create",
    token: { id, sceneId, kind: "monster", name, size: "medium", x, y, visibility: "all", actor: { inline: actor(20) }, ...extra },
  });
  const torch = { bright: 20, dim: 20 };
  await ops.send(token(ids.thorn, "Thorn", 4, 6, { kind: "pc", disposition: "ally", ownerIds: [ana], light: torch }));
  await ops.send(token(ids.bree, "Bree", 16, 10, { kind: "pc", disposition: "ally", ownerIds: [ben], light: torch }));
  await ops.send(token(ids.pip, "Pip", 2, 10, { kind: "npc", disposition: "ally", partyVision: true, light: { bright: 5, dim: 5 } }));
  await ops.send(token(ids.goblin, "Goblin", 9, 3, { disposition: "hostile" }));
  await waitFor("Ana and Ben on the list", () => (dmSocket.state?.holders?.[sceneId]?.entries.filter((e) => e.on).length === 2 ? true : null));
  await ops.send({
    t: "encounter.start",
    entries: [
      { id: uuidv7(), tokenId: ids.goblin, value: 18 },
      { id: uuidv7(), tokenId: ids.thorn, value: 14 },
      { id: uuidv7(), tokenId: ids.bree, value: 12 },
      { id: uuidv7(), tokenId: ids.pip, value: 8 },
    ],
  });
  await ops.send({ t: "encounter.next" });

  const sight = (await openSceneGroup(await openPanel(dm, "Scenes"), "Fog and vision")).locator("[data-vision-sight]");
  // From the Sight row down, so the list of who sees for themselves and the rows that lend sight show together.
  await scrollToTop(sight);
  await picture(dm, "vision-per-player");

  for (const [name, file] of [["Ana", "view-as-ana"], ["Ben", "view-as-ben"]] as const) {
    await previewAs(await openPanel(dm, "DM"), name);
    const preview = dm.locator(`dialog[aria-label="Viewing as ${name}"]`);
    await preview.locator(".konvajs-content").first().waitFor();
    await preview.getByRole("button", { name: /^Initiative, round 1\./ }).waitFor();
    // Ana's map fits what she has seen, and a notch of the wheel brings in Bree at its edge.
    await preview.getByRole("button", { name: /^Fit the map/ }).click();
    await blur(dm);
    if (name === "Ana") {
      await dm.mouse.move(300, 400);
      await dm.mouse.wheel(0, 240);
    }
    await dm.mouse.move(5, 790);
    await picture(dm, file);
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  }
});
