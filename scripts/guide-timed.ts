/**
 * The DM guide's pictures of time in the scene (docs/dm-guide.md, "Time and
 * the calendar", "Timed effects" and Light):
 *
 * - effect-time-span.webp: Bree's Blessed and Hasted with the times they end.
 * - light-time-of-day.webp: the scene's Light on Time of day.
 * - time-dawn-dusk.webp: the Time panel's Dawn and dusk open to change.
 *
 * The clock reads Day 2, 6:20 PM on days with no calendar, with dawn at
 * 5:30 AM and dusk at 6:00 PM, so the light reads Dim. Bree is Blessed for
 * 8 hours and Hasted for 90 minutes. Run as scripts/guideRoom.ts says.
 */
import type { Locator } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { openSceneGroup } from "../e2e/harness.ts";
import { actor, guideRoom, openPanel, picture, reload, scrollToTop } from "./guideRoom.ts";

const HOUR = 3_600;
/** Day 2, 6:20 PM, on a clock of days. */
const START = 86_400 + 18 * HOUR + 20 * 60;

await guideRoom("timed", {}, async ({ dm, join, ops, sceneId }) => {
  // A mill by the road, which Ana's two characters reach at dusk.
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Mill road", bounds: { w: 16, h: 12 }, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId, terrain: "grass", x: 0, y: 0, w: 16, h: 12 });
  await ops.send({ t: "build.rect", sceneId, terrain: "dirt", x: 0, y: 7, w: 16, h: 2 });
  await ops.send({ t: "build.rect", sceneId, terrain: "wood", x: 9, y: 1, w: 5, h: 4 });
  const { id: ana } = await join("Ana", "#30a46c");
  const thorn = uuidv7();
  const bree = uuidv7();
  for (const [id, name, hp, x, y] of [[thorn, "Thorn", 52, 5, 7], [bree, "Bree", 38, 7, 8]] as const) {
    await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [ana], actor: actor(hp, { ac: 15 }) } });
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "pc", name, size: "medium", x, y, visibility: "all", disposition: "ally", ownerIds: [ana], actor: { ref: id } } });
  }
  await ops.send({ t: "clock.start", id: uuidv7(), at: START, shown: true, calendar: { kind: "days" } });
  await ops.send({ t: "clock.update", daylight: { dawn: 5.5 * HOUR, dusk: 18 * HOUR } });
  await reload(dm);

  // Bree's Blessed for 8 hours and Hasted for 90 minutes, added as a DM adds them.
  const characters = await openPanel(dm, "Characters");
  await characters.locator(`[data-opener="character:${bree}"]`).click();
  const conditions = characters.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Conditions"] or *[not(self::section)]/*[self::h3 or self::h4][normalize-space()="Conditions"]]');
  const add = async (label: RegExp, length: (section: Locator) => Promise<void>) => {
    await conditions.getByRole("button", { name: "Add a condition", exact: true }).click();
    await conditions.getByRole("button", { name: label }).first().click();
    await length(conditions);
    await conditions.getByRole("button", { name: "Add", exact: true }).click();
    await conditions.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
  };
  await add(/Blessed/, async (s) => void (await s.getByRole("combobox", { name: "Duration", exact: true }).selectOption({ label: "8 hours" })));
  await add(/Hasted/, async (s) => {
    await s.getByRole("combobox", { name: "Duration", exact: true }).selectOption({ label: "Other length of time" });
    await s.getByRole("textbox", { name: "Length", exact: true }).fill("90");
    await s.getByRole("combobox", { name: "Unit", exact: false }).or(s.getByRole("combobox").last()).last().selectOption({ label: "Minutes" });
  });
  await conditions.getByText(/^Lasts 90 minutes, to 7:50 PM/).waitFor();
  // Under the Hit Points, which stay at the panel's top as it scrolls.
  await scrollToTop(conditions.getByText("Conditions", { exact: true }).first(), 170);
  await dm.mouse.move(5, 790);
  await picture(dm, "effect-time-span");

  // The scene's Light on Time of day, which works with party vision, and Explore turns that on.
  const scenes = await openPanel(dm, "Scenes");
  await (await openSceneGroup(scenes, "Fog and vision")).getByRole("radio", { name: /^Explore/ }).check();
  const light = await openSceneGroup(scenes, "Light and weather");
  await light.getByRole("radio", { name: "Time of day", exact: true }).check();
  await scenes.getByText(/It is Dim now/).waitFor();
  await scrollToTop(light);
  await dm.mouse.move(5, 790);
  await picture(dm, "light-time-of-day");

  // The Time panel's Dawn and dusk, open to change with Dawn in focus.
  const time = await openPanel(dm, "Time");
  await time.locator("[data-clock-date]").waitFor();
  await time.getByRole("button", { name: "Change", exact: true }).click();
  await time.getByLabel("Dawn", { exact: true }).waitFor();
  await scrollToTop(time.getByText("Sharing", { exact: true }).first());
  await dm.mouse.move(5, 790);
  await picture(dm, "time-dawn-dusk");
});
