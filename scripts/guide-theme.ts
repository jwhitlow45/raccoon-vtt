/**
 * The DM guide's picture of the light theme (docs/dm-guide.md, "This
 * device"): theme.webp, This device on a computer with Light chosen, beside
 * the map, which stays dark in the light theme. Run as scripts/guideRoom.ts
 * says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { actor, guideRoom, openPanel, picture, reload } from "./guideRoom.ts";

await guideRoom("theme", {}, async ({ dm, ops, sceneId }) => {
  await ops.send({ t: "scene.update", sceneId, patch: { name: "The Gilded Boar", bounds: { w: 16, h: 12 }, fogEnabled: false, defaultView: { x: 8, y: 6, zoom: 40 } } });
  await ops.send({ t: "build.rect", sceneId, terrain: "grass", x: 1, y: 1, w: 14, h: 10 });
  await ops.send({ t: "build.rect", sceneId, terrain: "dirt", x: 1, y: 5, w: 14, h: 2 });
  for (const [name, x, y, hp] of [["Goblin", 6, 5, 7], ["Wolf", 9, 6, 11]] as const) {
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "monster", name, size: "medium", x, y, visibility: "all", disposition: "hostile", actor: { inline: actor(hp, { ac: 15 }) } } });
  }
  await reload(dm);

  const menu = await openPanel(dm, "Menu");
  await menu.getByRole("button", { name: /^This device/ }).first().click();
  await menu.getByRole("radio", { name: "Light", exact: true }).or(menu.getByRole("button", { name: "Light", exact: true })).first().click();
  await menu.getByText("Theme", { exact: true }).first().scrollIntoViewIfNeeded();
  await dm.mouse.move(5, 790);
  await picture(dm, "theme");
});
