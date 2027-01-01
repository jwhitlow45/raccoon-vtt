/**
 * The DM guide's picture of the Map builder on stairs (docs/dm-guide.md,
 * "Stairs and ladders"): floors-stairs-builder.webp, Between floors on
 * Tower's Ground floor, a box of stairs up to Upper floor, not reached yet,
 * its pane open with Kind on Stairs beside Ladder and Opening, and Locked
 * off. Run as scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { pickOption, pickTool, tapCell, waitFor } from "../e2e/harness.ts";
import { actor, guideRoom, picture, reload } from "./guideRoom.ts";
import { TOWER, tower } from "./guideTower.ts";

const TOOL = "Map builder";

await guideRoom("stairs", {}, async (room) => {
  const { dm, dmSocket, ops } = room;
  const { ground } = await tower(room);
  const shown = { sceneId: ground, kind: "monster", visibility: "all", size: "medium" } as const;
  await ops.send({ t: "token.create", token: { id: uuidv7(), name: "Goblin", disposition: "hostile", actor: { inline: actor(7, { ac: 15 }) }, x: 3, y: 5, ...shown } });
  await ops.send({ t: "token.create", token: { id: uuidv7(), name: "Thorn", disposition: "ally", actor: { inline: actor(52, { ac: 15 }) }, x: 5, y: 4, ...shown } });
  await waitFor("the room's tokens", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 2 ? true : null));
  await reload(dm);

  await pickTool(dm, TOOL);
  await pickOption(dm, TOOL, "Builder mode", "Between floors");
  await pickOption(dm, TOOL, "Kind", "Stairs");
  await pickOption(dm, TOOL, "To", "Up to Upper floor");
  await tapCell(dm, TOWER, { x: 7, y: 4 });
  await dm.getByRole("heading", { name: "Stairs up to Upper floor" }).waitFor();
  await picture(dm, "floors-stairs-builder");
});
