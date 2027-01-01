/**
 * The DM guide's picture of a hex scene (docs/dm-guide.md, "Hex grids"):
 * hex-grid.webp, the map alone, a battle mat on hex rows with a goblin, an
 * ogre on three hexes, an imp, Thorn and Bree. Run as scripts/guideRoom.ts
 * says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { placedOnHex } from "../shared/rules/footprint.ts";
import type { HexGrid } from "../shared/rules/hex.ts";
import { mapCanvasBox, restingCamera, waitFor } from "../e2e/harness.ts";
import { actor, DESK, guideRoom, picture, reload } from "./guideRoom.ts";

const G: HexGrid = { shape: "hex", orient: "rows" };
const CREATURES = [
  { name: "Goblin", size: "small", kind: "monster", hp: 10, ac: 15, col: 4, row: 3 },
  { name: "Ogre", size: "large", kind: "monster", hp: 68, ac: 11, col: 6, row: 5 },
  { name: "Imp", size: "tiny", kind: "monster", hp: 21, ac: 13, col: 8, row: 2 },
  { name: "Thorn", size: "medium", kind: "pc", hp: 52, ac: 18, col: 2, row: 7 },
  { name: "Bree", size: "medium", kind: "pc", hp: 38, ac: 18, col: 9, row: 7 },
] as const;

await guideRoom("hex-grid", { view: { ...DESK, scale: 2 } }, async ({ dm, dmSocket, ops, sceneId }) => {
  await ops.send({ t: "scene.update", sceneId, patch: { bounds: { w: 14, h: 10 }, gridShape: "hexRows", fogEnabled: false } });
  for (const { name, size, kind, hp, ac, col, row } of CREATURES) {
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind, name, size, ...placedOnHex(G, { size, x: 0, y: 0 }, { col, row }), visibility: "all", disposition: kind === "pc" ? "ally" : "hostile", actor: { inline: actor(hp, { ac }) } } });
  }
  await waitFor("the five creatures", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 5 ? true : null));
  await reload(dm);
  // The map alone, between the bars, as wide as its height allows.
  await restingCamera(dm);
  const box = await mapCanvasBox(dm);
  const tools = (await dm.getByRole("navigation", { name: "Tools" }).boundingBox())!;
  const height = tools.y - box.y - 8;
  const width = Math.min(box.width - 64, (height * DESK.width) / DESK.height);
  await picture(dm, "hex-grid", { part: { x: box.x + (box.width - width) / 2, y: box.y + (height - (width * DESK.height) / DESK.width) / 2, width } });
});
