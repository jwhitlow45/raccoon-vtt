/**
 * The DM guide's pictures of several floors at the desk (docs/dm-guide.md,
 * "Floors", "Building floors", "Showing the players a floor", "Moving between
 * floors" and "Stairs and ladders", docs/design/design-v1-floors.md):
 * floors-menu.webp, floors-settings.webp, floors-viewing.webp,
 * floors-tracker.webp, floors-move.webp, floors-climb-strip.webp and
 * floors-climb-landed.webp.
 *
 * The room is Tower (scripts/guideTower.ts) with an Attic no player has
 * reached. Run as scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { barControl, dragCells, openSceneGroup, pressFit, tapCell, waitFor } from "../e2e/harness.ts";
import { actor, enter, guideRoom, openPanel, picture, pressKey, reload, scrollToTop } from "./guideRoom.ts";
import { onFloor, TOWER, tower } from "./guideTower.ts";

/** Thorn's square before the stairs, and the stairs three squares (15 ft) east of it. */
const THORN_AT = { x: 2, y: 7 };
const STAIRS = { x: 5, y: 7 };
const numbers = { ac: 15, initBonus: 2, passivePerception: 13 };

await guideRoom("floors-desk", {}, async (room) => {
  const { dm, dmSocket, ops } = room;
  const ana = await room.join("Ana", "#30a46c");
  const ben = await room.join("Ben", "#e5484d");
  const { ground, upper } = await tower(room, { attic: true });
  const thorn = uuidv7();
  const bree = uuidv7();
  const goblin = uuidv7();
  const shown = { sceneId: ground, visibility: "all", size: "medium" } as const;
  // Thorn is Ana's, and Bree stands beside him, both on Ground floor.
  for (const [id, name, owner, hp, at] of [[thorn, "Thorn", ana.id, 24, THORN_AT], [bree, "Bree", ben.id, 22, { x: 3, y: 4 }]] as const) {
    const character = uuidv7();
    await ops.send({ t: "character.create", character: { id: character, name, size: "medium", ownerIds: [owner], actor: actor(hp, numbers) } });
    await ops.send({ t: "token.create", token: { id, kind: "pc", name, ownerIds: [owner], actor: { ref: character }, disposition: "ally", ...at, ...shown } });
  }
  await ops.send({ t: "token.create", token: { id: goblin, kind: "monster", name: "Goblin", disposition: "hostile", actor: { inline: actor(7, numbers) }, x: 9, y: 4, ...shown } });
  await waitFor("the room's tokens", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 3 ? true : null));
  await reload(dm);
  await onFloor(dm, "Upper floor");

  // The Floors menu on Upper floor, with Thorn and Bree downstairs.
  await dm.locator('[data-floors="button"]').first().click();
  await dm.getByRole("menu").or(dm.getByRole("dialog")).first().waitFor();
  await picture(dm, "floors-menu");
  await pressKey(dm, "Escape");

  // The Floors group in the scene's settings.
  await scrollToTop(await openSceneGroup(await openPanel(dm, "Scenes"), "Floors"));
  await picture(dm, "floors-settings");

  // Ana's phone looking at Ground floor while Thorn is upstairs.
  const toFloor = async (sceneId: string) => {
    await ops.send({ t: "token.update", tokenId: thorn, patch: { sceneId } });
    await waitFor("Thorn on his floor", () => (dmSocket.state?.tokens[thorn]?.sceneId === sceneId ? true : null));
  };
  await ops.send({ t: "floor.open", sceneId: upper, open: true });
  await toFloor(upper);
  const phone = await enter(room, ana);
  await onFloor(phone, "Ground floor");
  await phone.getByRole("button", { name: /^Back to Thorn/ }).waitFor();
  await pressFit(phone);
  await picture(phone, "floors-viewing");
  await phone.getByRole("button", { name: /^Back to Thorn/ }).click();

  // A fight across the floors, the DM on Ground floor, Thorn first.
  await onFloor(dm, "Ground floor");
  await ops.send({
    t: "encounter.start",
    entries: [
      { id: uuidv7(), tokenId: thorn, value: 18, hidden: false },
      { id: uuidv7(), tokenId: goblin, value: 14, hidden: false },
      { id: uuidv7(), tokenId: bree, value: 10, hidden: false },
    ],
  });
  await ops.send({ t: "encounter.next" });
  await waitFor("the fight", () => (dmSocket.state?.encounter?.entries.length === 3 ? true : null));
  await (await openPanel(dm, "Initiative")).getByText("Upper floor", { exact: true }).first().waitFor();
  await picture(dm, "floors-tracker");

  // Move to floor on Thorn, with the Attic row warning that the players have not reached it.
  await onFloor(dm, "Upper floor");
  await tapCell(dm, TOWER, THORN_AT);
  const bar = dm.getByRole("dialog", { name: "Thorn actions", exact: true });
  await bar.waitFor();
  await (await barControl(bar, /^(Move to floor…|Floor…)$/)).click();
  await dm.getByText(/^Players haven't reached Attic/).first().waitFor();
  // The bar scrolls, so the floor rows are put in view whole, the Attic's warning and Ground floor under it.
  await bar.getByText("Ground floor", { exact: true }).first().scrollIntoViewIfNeeded();
  await openPanel(dm, "Scenes");
  await picture(dm, "floors-move");
  await pressKey(dm, "Escape");
  await pressKey(dm, "Escape");

  // Thorn walks 15 ft to the stairs on his turn, and Ana's phone takes them up. The stairs go in after the pictures that would show them as a build.
  await toFloor(ground);
  await ops.send({ t: "token.move", tokenId: thorn, ...THORN_AT });
  await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: ground, to: upper, rect: { ...STAIRS, w: 1, h: 1 }, kind: "stairs" } });
  await waitFor("both ends of the stairs", () => (Object.keys(dmSocket.state?.floorLinks ?? {}).length === 2 ? true : null));
  await onFloor(dm, "Ground floor");
  await dragCells(dm, TOWER, THORN_AT, STAIRS);
  await waitFor("Thorn on the stairs", () => (dmSocket.state?.tokens[thorn]?.x === STAIRS.x ? true : null));
  await reload(phone);
  await pressFit(phone);
  await tapCell(phone, TOWER, STAIRS);
  await phone.locator('[data-climb="up"]:visible').first().waitFor();
  await picture(phone, "floors-climb-strip");
  await phone.locator('[data-climb="up"]:visible').first().click();
  await phone.locator('[data-climb="down"]:visible').first().waitFor();
  await picture(phone, "floors-climb-landed");
});
