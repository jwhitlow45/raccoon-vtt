/**
 * The DM guide's pictures of floors from a file or a dungeon and of the
 * walking ruler over stairs (docs/dm-guide.md, "A floor from a file or a
 * dungeon" and "Measuring up the stairs", docs/design/design-v1-floors.md
 * phase 3):
 *
 * - floors-map-choice.webp: the Floors group of Tower on a computer, Map on
 *   VTT file with its help line above the two adds.
 * - floors-dungeon-floor.webp: Generate a dungeon aimed at a floor above
 *   Ground floor, on Custom at the floor's size.
 * - floors-ruler-button.webp: Ana's phone, her Walking ruler from Thorn to
 *   the stairs, with Up the stairs in its row.
 * - floors-ruler-carried.webp: the same ruler after the press, on Upper
 *   floor, with a stop added past the landing and "before this floor" under
 *   the total.
 *
 * Run as scripts/guideRoom.ts says.
 */
import type { Page } from "playwright-core";
import { versionChar } from "../client/features/dungeon/seed.ts";
import { uuidv7 } from "../shared/ids.ts";
import { openSceneGroup, pagePoint, pickOption, pickTool, pressFit, waitFor } from "../e2e/harness.ts";
import { actor, enter, guideRoom, openPanel, picture, reload, scrollToTop, settledStatus } from "./guideRoom.ts";
import { TOWER, tower } from "./guideTower.ts";

const SEED = `${versionChar()}K7Q-H2MX-A9F3-TWQ5`;
/** Thorn's square, 20 ft west of the stairs. */
const START = { x: 2, y: 4 };
const STAIRS = { x: 6, y: 4 };

/** A ruler drag between two cells' centers, in small steps, as a finger draws it. */
async function measureDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await pagePoint(page, TOWER, { x: from.x + 0.5, y: from.y + 0.5 });
  const b = await pagePoint(page, TOWER, { x: to.x + 0.5, y: to.y + 0.5 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
}

await guideRoom("floors3", {}, async (room) => {
  const { dm, dmSocket, ops } = room;
  const seat = await room.join("Ana", "#30a46c");
  const { ground, upper } = await tower(room);
  const thorn = uuidv7();
  await ops.send({ t: "character.create", character: { id: thorn, name: "Thorn", size: "medium", ownerIds: [seat.id], actor: actor(24, { ac: 15, initBonus: 2, passivePerception: 13 }) } });
  await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: ground, kind: "pc", name: "Thorn", ownerIds: [seat.id], actor: { ref: thorn }, ...START, size: "medium", visibility: "all", disposition: "ally" } });
  await reload(dm);

  // The Floors group with Map on VTT file.
  const group = await openSceneGroup(await openPanel(dm, "Scenes"), "Floors");
  await group.getByRole("radio", { name: "VTT file", exact: true }).check();
  await group.getByText("A map from Dungeondraft, Dungeon Alchemist, Arkenforge or DungeonFog, with its walls, doors and lights, at the file's size.", { exact: true }).waitFor();
  // The group's own heading at the top, so the picture shows which group it is.
  await scrollToTop(group, 0);
  await picture(dm, "floors-map-choice");

  // Generate a dungeon aimed at a floor above Ground floor.
  await group.getByRole("radio", { name: "Dungeon", exact: true }).check();
  await group.getByRole("button", { name: "Add a floor above", exact: true }).click();
  const dialog = dm.getByRole("dialog", { name: "Generate a dungeon above Ground floor", exact: true });
  await dialog.getByRole("textbox", { name: "Seed", exact: true }).fill(SEED);
  await dialog.getByRole("img", { name: /^Preview of the dungeon: / }).waitFor({ timeout: 30_000 });
  await settledStatus(dialog);
  await scrollToTop(dialog.getByText("Theme", { exact: true }), 0);
  await picture(dm, "floors-dungeon-floor");
  await dialog.getByRole("button", { name: /^(Close|Cancel)$/ }).first().click();
  await dialog.waitFor({ state: "detached" });

  // Stairs go in after the DM's pictures, since they turn off Add a floor above Ground floor.
  // Players hold only floors they have reached, and the ruler offers stairs to a floor the device holds.
  await ops.send({ t: "floor.open", sceneId: upper, open: true });
  await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: ground, to: upper, rect: { ...STAIRS, w: 1, h: 1 }, kind: "stairs" } });
  await waitFor("both ends in the DM's copy", () => (Object.keys(dmSocket.state?.floorLinks ?? {}).length === 2 ? true : null));

  // Ana's phone: the Walking ruler to the stairs, then carried up.
  const ana = await enter(room, seat);
  await pressFit(ana);
  await pickTool(ana, "Ruler");
  await pickOption(ana, "Ruler", "Measure", "Walking");
  await measureDrag(ana, START, STAIRS);
  const row = ana.getByRole("toolbar", { name: "Ruler options" });
  const up = row.getByRole("button", { name: "Measure on up the stairs to Upper floor", exact: true });
  await up.waitFor();
  await picture(ana, "floors-ruler-button");

  await up.click();
  await ana.getByText("Viewing Upper floor.").first().waitFor();
  const stop = await pagePoint(ana, TOWER, { x: STAIRS.x + 3.5, y: STAIRS.y + 0.5 });
  await ana.mouse.click(stop.x, stop.y);
  await waitFor("the carried reading", async () => (/Walking 45 ft · 30 ft before this floor/.test((await row.locator("[data-options-line]").innerText().catch(() => "")).replace(/\s+/g, " ")) ? true : null));
  await picture(ana, "floors-ruler-carried");
});
