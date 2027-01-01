/**
 * The DM guide's pictures of the dungeon generator (docs/dm-guide.md,
 * "Generating a dungeon", docs/design/design-v1-dungeon-generator.md):
 *
 * - dungeon-generator.webp: the Generate a dungeon dialog on its default
 *   choices.
 * - dungeon-generator-rows.webp: the same dialog scrolled to its last rows.
 * - dungeon-monsters.webp: Monsters on Half for a party of four at level 3
 *   (docs/design/design-v1-dungeon-stock.md).
 * - dungeon-generator-closer.webp: Look closer.
 * - dungeon-generator-made.webp: the scene Make the scene opens, framed on
 *   the entrance.
 * - dungeon-generator-journal.webp: the DM key page in the Journal.
 *
 * The seed is fixed, so the same app version draws the same dungeon each
 * time the pictures are made again. Run as scripts/guideRoom.ts says.
 */
import assert from "node:assert/strict";
import { versionChar } from "../client/features/dungeon/seed.ts";
import { openNewScene } from "../e2e/harness.ts";
import { cleanEdges, guideRoom, openPanel, picture, scrollToTop, settledStatus } from "./guideRoom.ts";

/** A seed of the generator's version, so the dungeon is the same on every run. */
const SEED = `${versionChar()}K7Q-H2MX-A9F3-TWQ5`;

await guideRoom("dungeon", {}, async ({ dm }) => {
  const form = await openNewScene(await openPanel(dm, "Scenes"));
  await form.getByRole("radio", { name: "Dungeon", exact: true }).check();
  await form.getByRole("textbox", { name: "Scene name" }).fill("Sunken halls");
  await form.getByRole("button", { name: "Generate a dungeon…", exact: true }).click();

  const dialog = dm.getByRole("dialog", { name: "Generate a dungeon" });
  await dialog.getByRole("textbox", { name: "Seed", exact: true }).fill(SEED);
  await dialog.getByRole("img", { name: /^Preview of the dungeon: \d+ rooms?(, \d+ secret doors?)?(, \d+ lit rooms?)?, entrance on the (west|north|east|south) side\.$/ }).waitFor({ timeout: 30_000 });
  console.log(`status: ${await settledStatus(dialog)}`);
  // Typing the seed scrolled the choices to its field, so bring Theme, the first choice, back to the top.
  await scrollToTop(dialog.getByText("Theme", { exact: true }), 0);
  await picture(dm, "dungeon-generator");

  // The rows from Secret doors to DM key, with the light line showing.
  const secret = dialog.getByText("Secret doors", { exact: true });
  await scrollToTop(secret, 0);
  assert.ok(await cleanEdges([secret, dialog.getByRole("radiogroup", { name: "Dressing", exact: true })], [-120, 120]), "the rows cut a line");
  await picture(dm, "dungeon-generator-rows");

  // Monsters on Half for 4 characters at level 3. The guide's room has no characters, so Monsters is held until the party has a level, and the
  // party's rows show while Monsters is above None.
  await dialog.getByRole("button", { name: "Edit the party", exact: true }).click();
  await dialog.getByRole("radiogroup", { name: "Monsters marks", exact: true }).getByRole("radio", { name: "Half", exact: true }).check();
  const characters = dialog.getByRole("textbox", { name: "Characters", exact: true });
  await characters.fill("4");
  await characters.press("Tab");
  await dialog.getByRole("combobox", { name: "Their level", exact: true }).selectOption("3");
  await dialog.getByText("Moderate: 900 XP a room for 4 characters at level 3.", { exact: true }).waitFor();
  console.log(`stocked: ${await settledStatus(dialog, / monsters? in \d+ rooms?\.$/)}`);
  await scrollToTop(dialog.getByText("Monsters", { exact: true }).first(), 0);
  await picture(dm, "dungeon-monsters");
  // The room's characters again: with none, Monsters is held at None, so the pictures after this one show the dungeon as before.
  await dialog.getByRole("button", { name: "Use the room's characters", exact: true }).click();

  // Look closer opens the DM view in the viewer, where the secret doors, traps and room numbers show.
  await dialog.getByRole("button", { name: "Look closer", exact: true }).click();
  await dm.getByRole("dialog", { name: /Sunken halls/ }).waitFor({ timeout: 60_000 });
  await picture(dm, "dungeon-generator-closer");
  await dm.keyboard.press("Escape");

  await dialog.getByRole("button", { name: "Make the scene", exact: true }).click();
  await dialog.waitFor({ state: "detached", timeout: 60_000 });
  // The notice that only the DM sees the scene stays until it is answered, over the map these pictures show.
  const notice = dm.locator("[data-rvtt-arrival]");
  await notice.getByRole("button", { name: "Not now", exact: true }).click();
  await notice.waitFor({ state: "detached" });
  await picture(dm, "dungeon-generator-made");

  // The DM key, the journal page Make filed in "Dungeon keys".
  await (await openPanel(dm, "Journal")).getByText("Sunken halls key", { exact: true }).first().click();
  await picture(dm, "dungeon-generator-journal");
});
