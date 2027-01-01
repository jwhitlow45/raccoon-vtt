/**
 * The DM guide's pictures of four things at the table (docs/dm-guide.md):
 *
 * - armed-confirm.webp: Fog's More options pop-up on a narrow window used
 *   with a mouse, after the first press of Fog all, so the button asks
 *   "Fog all?" in red.
 * - map-edge.webp: a player's phone after Thorn, a Large creature, was
 *   dropped past the map's right edge and stands against it.
 * - x-card.webp: the card a player's phone shows when anyone sends the X-card.
 * - x-card-dm.webp: the same card on the DM's computer, with the DM's two
 *   extra buttons.
 *
 * Run as scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { pagePoint, pickTool, waitFor } from "../e2e/harness.ts";
import { actor, enter, guideRoom, NARROW, openSheet, picture } from "./guideRoom.ts";

const YARD = { w: 10, h: 8 };

await guideRoom("table", {}, async (room) => {
  const { dm, ops, sceneId: yard } = room;
  // A small yard with a margin of dark around it for a drop past the edge. Fog comes on for the second picture, since Fog all is offered only where the scene has fog.
  await ops.send({ t: "scene.update", sceneId: yard, patch: { name: "Orchard", bounds: YARD, fogEnabled: false, defaultView: { x: YARD.w / 2, y: YARD.h / 2, zoom: 30 } } });
  await ops.send({ t: "build.rect", sceneId: yard, terrain: "grass", x: 0, y: 0, w: YARD.w, h: YARD.h });
  const seat = await room.join("Ben", "#0090ff");
  const thorn = uuidv7();
  await ops.send({
    t: "token.create",
    token: { id: thorn, sceneId: yard, kind: "pc", disposition: "ally", name: "Thorn", size: "large", x: 6, y: 3, visibility: "all", ownerIds: [seat.id], actor: { inline: actor(20) } },
  });
  const ben = await enter(room, seat);

  // Picture 1: Thorn dropped past the right edge, which the app brings back so all of Thorn is on the map.
  await waitFor("Thorn on Ben's map", () => (seat.socket.state?.tokens[thorn] ? true : null));
  const from = await pagePoint(ben, YARD, { x: 7, y: 4 });
  const past = await pagePoint(ben, YARD, { x: YARD.w + 0.9, y: 4 });
  await ben.mouse.move(from.x, from.y);
  await ben.mouse.down();
  await ben.mouse.move(from.x + (past.x - from.x) * 0.2, from.y, { steps: 4 });
  await ben.mouse.move(past.x, past.y, { steps: 14 });
  await ben.mouse.up();
  const landed = await waitFor("Thorn against the edge", () => {
    const t = seat.socket.state?.tokens[thorn];
    return t && t.x > 6 ? t : null;
  });
  if (landed.x + 2 !== YARD.w) throw new Error(`Thorn should stand against the right edge (x ${YARD.w - 2}), found x ${landed.x}`);
  await picture(ben, "map-edge");

  // Picture 2: the DM's Fog options on a narrow window with a mouse.
  await ops.send({ t: "scene.update", sceneId: yard, patch: { fogEnabled: true } });
  const narrow = await room.dmOn(NARROW);
  await pickTool(narrow, "Fog");
  await narrow.getByRole("toolbar", { name: "Fog options" }).getByRole("button", { name: "More options" }).click();
  const more = narrow.getByRole("dialog", { name: "More Fog options" });
  await more.getByRole("button", { name: "Fog all", exact: true }).click();
  await more.getByRole("button", { name: "Fog all?", exact: true }).waitFor();
  await picture(narrow, "armed-confirm");
  await narrow.context().close();

  // Pictures 3 and 4: Ben sends the X-card, and every device shows the same card.
  await ops.send({ t: "scene.update", sceneId: yard, patch: { fogEnabled: false } });
  await openSheet(ben, "Menu");
  await ben.getByRole("button", { name: /^X-card/ }).tap();
  await ben.getByRole("button", { name: "Send the X-card" }).tap();
  const words = "Someone used the X-card. Edit out what just happened, with no questions asked.";
  for (const page of [ben, dm]) await page.getByRole("dialog", { name: "X-card" }).getByText(words).waitFor();
  await picture(ben, "x-card");
  await picture(dm, "x-card-dm");
});
