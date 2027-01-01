/**
 * The DM guide's pictures of an ambush on a forest road (docs/dm-guide.md,
 * "Starting a fight" and "Weather"):
 *
 * - initiative-start.webp: the Initiative panel with no fight running and a
 *   goblin selected, its action bar open.
 * - weather-settings.webp: the scene's weather, a heavy rain in a strong wind,
 *   down to its rules on rolls.
 * - weather-dice.webp: the same goblin's rolls in the Dice panel, its
 *   Shortbow's attack at Disadvantage in that wind.
 *
 * The road is the one scripts/guide-scenes.ts builds. Its two wolves and the
 * first goblin stand where players can see them, and the other goblins and
 * their boss lie hidden round the woodpile. Run as scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { loadMonsters, monsterActor } from "../shared/srd/monsters.ts";
import { openSceneGroup, tapCell, waitFor } from "../e2e/harness.ts";
import { foldLine } from "../e2e/helpers/groups.ts";
import { actor, guideRoom, openPanel, picture, pressKey, reload, scrollToTop } from "./guideRoom.ts";
import buildForest from "./guide-scenes/s04-forestdraft.ts";

const BOUNDS = { w: 30, h: 20 };
/** What the party has uncovered: the road from the west, the clearing north of it and the thicket south of it. */
const REVEALED = [
  { x: 0, y: 7, w: 14, h: 7 },
  { x: 5, y: 2, w: 18, h: 9 },
  { x: 5, y: 13, w: 12, h: 4 },
];
const LAST_GOBLIN = { x: 16, y: 6 };
const MONSTERS = [
  { srdId: "goblin-warrior", x: 6, y: 8, hidden: false },
  { srdId: "goblin-warrior", x: 10, y: 6, hidden: true },
  { srdId: "goblin-warrior", x: 14, y: 3, hidden: true },
  { srdId: "goblin-warrior", ...LAST_GOBLIN, hidden: true },
  { srdId: "goblin-boss", x: 8, y: 3, hidden: true },
  { srdId: "wolf", x: 9, y: 15, hidden: false },
  { srdId: "wolf", x: 13, y: 14, hidden: false },
];

await guideRoom("forest", {}, async ({ dm, dmSocket, join, ops }) => {
  const { sceneId } = await buildForest({ state: { ops } });
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Forest road", fogEnabled: true } });
  await ops.send({ t: "fog.live", sceneId, ops: REVEALED.map((box) => ({ id: uuidv7(), mode: "reveal", shape: { kind: "rect", ...box } })) });
  await ops.send({ t: "room.setPlayerScene", sceneId });
  const srd = await loadMonsters();
  const made = Date.now();
  for (const [i, { srdId, x, y, hidden }] of MONSTERS.entries()) {
    const monster = srd.find((m) => m.srdId === srdId)!;
    // Each id a millisecond after the last, so the goblins keep their numbers from run to run.
    await ops.send({ t: "token.create", token: { id: uuidv7(made + i), sceneId, kind: "monster", name: monster.name, size: srdId === "goblin-warrior" ? "small" : "medium", x, y, visibility: hidden ? "dm" : "all", disposition: "hostile", image: { icon: srdId === "wolf" ? "lorc/wolf-head" : "delapouite/goblin-head", color: srdId === "wolf" ? "#ea580c" : "#be123c" }, actor: { inline: monsterActor(monster) } } });
  }
  // The party is still on its way, so its characters have no token here.
  const { id: pat } = await join("Pat", "#30a46c");
  for (const [name, hp] of [["Thorn", 52], ["Bree", 38]] as const) await ops.send({ t: "character.create", character: { id: uuidv7(), name, size: "medium", ownerIds: [pat], actor: actor(hp, { ac: 18 }) } });
  await reload(dm);
  await (await openPanel(dm, "Scenes")).getByRole("button", { name: /^Forest road/ }).first().click();
  await waitFor("the DM on the road", () => (dmSocket.you?.sceneId === sceneId ? true : null));
  // The party bar folded, so the panels have the room.
  await dm.getByRole("button", { name: /^Party/, expanded: true }).click();
  await pressKey(dm, "0");

  await openPanel(dm, "Initiative");
  await tapCell(dm, BOUNDS, LAST_GOBLIN);
  await dm.getByRole("dialog", { name: /^Goblin Warrior.* actions$/ }).waitFor();
  await dm.mouse.move(5, 790);
  await picture(dm, "initiative-start");

  await ops.send({ t: "scene.update", sceneId, patch: { weather: { kind: "rain", heavy: true, wind: "strong", toward: 270 } } });
  const dice = await openPanel(dm, "Dice");
  const actions = foldLine(dice, "Actions");
  if ((await actions.getAttribute("aria-expanded")) === "false") await actions.click();
  await dice.getByText("Shortbow Dis: Strong wind").first().waitFor();
  // Low enough that Skills, above it, is clear of the line that stays at the panel's top.
  await scrollToTop(actions, 122);
  await dm.mouse.move(5, 790);
  await picture(dm, "weather-dice");

  await pressKey(dm, "Escape");
  // From Weather down, so the rules under the switch show with it.
  await scrollToTop((await openSceneGroup(await openPanel(dm, "Scenes"), "Light and weather")).getByText("Weather", { exact: true }).first());
  await dm.mouse.move(5, 790);
  await picture(dm, "weather-settings");
});
