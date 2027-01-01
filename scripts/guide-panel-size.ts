/**
 * The DM guide's pictures of a wider side panel and of a sheet's step
 * arrows with a mouse (docs/dm-guide.md, "Where things are",
 * docs/design/design-v1-panel-size.md):
 *
 * - side-panel-width.webp: the DM drags the side panel's edge toward the
 *   map, held mid-drag so its accent line shows, with Initiative open and
 *   Reset width beside Hide panels.
 * - sheet-arrows.webp: on a narrow window with a mouse, Initiative as a
 *   sheet with Up and Down beside its handle.
 *
 * The room is a stone hall with Bree and three goblins in a fight. Run as
 * scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { waitFor } from "../e2e/harness.ts";
import { actor, guideRoom, NARROW, openPanel, openSheet, picture, reload } from "./guideRoom.ts";

const BOUNDS = { w: 14, h: 10 };

await guideRoom("panel-size", {}, async ({ dm, dmOn, dmSocket, ops, sceneId }) => {
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Goblin Warren", bounds: BOUNDS, fogEnabled: false, defaultView: { x: 7, y: 5, zoom: 56 } } });
  await ops.send({ t: "build.rect", sceneId, terrain: "stone", x: 1, y: 1, w: BOUNDS.w - 2, h: BOUNDS.h - 2 });
  await ops.send({ t: "build.rect", sceneId, terrain: "rubble", x: 2, y: 6, w: 3, h: 2 });
  await ops.send({ t: "build.label", sceneId, labelId: uuidv7(), label: { x: 7, y: 2, text: "Guard room", size: 0.45 } });
  const bree = uuidv7();
  const goblins = [uuidv7(), uuidv7(), uuidv7()];
  await ops.send({ t: "token.create", token: { id: bree, sceneId, kind: "pc", name: "Bree", size: "medium", x: 4, y: 4, visibility: "all", disposition: "ally", actor: { inline: actor(27, { initBonus: 1 }) } } });
  for (const [i, id] of goblins.entries()) {
    await ops.send({ t: "token.create", token: { id, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 8 + i, y: 4 + (i % 2), visibility: "all", disposition: "hostile", actor: { inline: actor(7, { initBonus: 1 }) } } });
  }
  await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: bree, value: 17 }, ...goblins.map((tokenId, i) => ({ id: uuidv7(), tokenId, value: 14 - i * 3 }))] });
  await ops.send({ t: "encounter.next" });
  await waitFor("the fight", () => (dmSocket.state?.encounter?.entries.length === 4 ? true : null));

  // The side panel dragged wider, held so the edge's accent line shows.
  await reload(dm);
  await openPanel(dm, "Initiative");
  const box = (await dm.getByRole("separator", { name: "Side panel width" }).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 };
  await dm.mouse.move(from.x, from.y);
  await dm.mouse.down();
  await dm.mouse.move(from.x - 200, from.y, { steps: 12 });
  await dm.getByRole("button", { name: "Reset width", exact: true }).waitFor();
  await picture(dm, "side-panel-width");
  await dm.mouse.up();

  const narrow = await dmOn(NARROW);
  const sheet = await openSheet(narrow, "Initiative");
  await sheet.locator('[data-sheet-step="up"]').waitFor();
  await picture(narrow, "sheet-arrows");
});
