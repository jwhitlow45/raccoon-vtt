/**
 * The pictures of the DM quick start and the player guide
 * (docs/dm-quick-start.md, docs/player-guide.md), two in each:
 *
 * - dm-new-map.webp: a map just made, with the notice that offers to move the
 *   players there.
 * - dm-damage.webp: a goblin's action bar, with 7 typed for its damage.
 * - player-first-steps.webp: a character just made, its First steps before it.
 * - player-turn.webp: the player's turn, the card with their attacks open.
 *
 * Each is a part of a phone's screen, 390 by 380 at twice the pixels. Dana
 * and Morgan get to each moment by the pages' own steps, pressing only what
 * the page names (e2e/helpers/startWalk.ts). Run as scripts/guideRoom.ts
 * says, except that the pictures go to docs/quick-start/.
 */
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import type { StartDoc } from "../client/features/guide/docs.ts";
import { START_IMAGE_SIZE } from "../client/features/guide/guide.ts";
import { uuidv7 } from "../shared/ids.ts";
import { OpSocket, openPage, pagePoint, restingCamera, ROOT, sleep, SocketWatch, touchSwipe, waitFor } from "../e2e/harness.ts";
import { Reader } from "../e2e/helpers/startWalk.ts";
import { blur, guideStage, PHONE, picture, type Stage } from "./guideRoom.ts";

const SHOWN = { width: 390, height: 380 };
const CAVERN = { w: 40, h: 40 };
/** What a reader takes before the next press. Buttons that have just come up under a finger take none sooner. */
const READ_MS = 700;

/** Someone with a phone and the page that is for them. */
async function seat(stage: Stage, doc: StartDoc): Promise<{ reader: Reader; page: Page; socket: SocketWatch }> {
  const context = await stage.context({ ...PHONE, scale: START_IMAGE_SIZE.width / SHOWN.width });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: stage.server.origin });
  const page = await context.newPage();
  const socket = new SocketWatch(doc);
  await socket.attach(context, page);
  return { reader: new Reader(page, doc, true), page, socket };
}

const copied = (page: Page) => page.evaluate(() => (globalThis as unknown as { navigator: { clipboard: { readText(): Promise<string> } } }).navigator.clipboard.readText());

/** The part of the phone that starts `top` pixels down, as the pages show it. */
const shown = (page: Page, name: string, top: number) => picture(page, name, { folder: "quick-start", part: { x: 0, y: top, width: SHOWN.width }, size: START_IMAGE_SIZE });

/** Moves the map with a finger, closer in, until a square's middle stands at `to` on the screen, and answers where it came to stand. */
async function frame(page: Page, square: { x: number; y: number }, to: { x: number; y: number }, closer = 700): Promise<{ x: number; y: number }> {
  const middle = { x: square.x + 0.5, y: square.y + 0.5 };
  const spot = await pagePoint(page, CAVERN, middle);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.wheel(0, -closer);
  await restingCamera(page);
  const at = await pagePoint(page, CAVERN, middle);
  const from = { x: 20, y: 500 };
  const cdp = await page.context().newCDPSession(page);
  await touchSwipe(cdp, from, { x: from.x + to.x - at.x, y: from.y + to.y - at.y }, { steps: 20 });
  await cdp.detach();
  await restingCamera(page);
  return pagePoint(page, CAVERN, middle);
}

await guideStage("starts", {}, async (stage) => {
  const { origin } = stage.server;
  const { reader: dm, page: danaPage, socket: dana } = await seat(stage, "dm");
  const { reader: player, page: morganPage } = await seat(stage, "player");
  const state = () => dana.state!;

  // The room.
  await openPage(danaPage, `${origin}/`);
  await dm.type("Room name", "The drowned king");
  await dm.type("Your name", "Dana");
  await dm.press("Create room");
  await dm.press("Copy DM link");
  const roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(await copied(danaPage))![1]!.replace("-", "");
  stage.atEnd.push(async () => void (await danaPage.request.delete(`${origin}/api/rooms/${roomId}`, { headers: { Origin: origin }, data: { name: "The drowned king" } })));
  await dm.press("I saved my DM link");
  await dm.press("Continue to the room");
  await danaPage.locator(".konvajs-content").first().waitFor();

  // The map, a file whose name says no size, as a DM's own.
  const file = path.join(stage.work, "cavern.webp");
  copyFileSync(path.join(ROOT, "public/starter/cavern-battlemap/fe-01.webp"), file);
  await dm.open("Scenes");
  await dm.press("New scene…");
  await dm.press("Map image");
  const chooser = danaPage.waitForEvent("filechooser");
  await dm.press("Choose a map image");
  await (await chooser).setFiles(file);
  await dm.press("Upload and create");
  await danaPage.getByText(/^Found a grid of /).filter({ visible: true }).waitFor();
  if (await dm.shows("Apply")) await dm.press("Apply");
  await dm.press("Done");
  await dm.closeIfOver("Scenes");
  await dm.find("Move players here");
  await blur(danaPage);
  await shown(danaPage, "dm-new-map", 0);
  await dm.press("Move players here");
  const cavern = await waitFor("the players on the new map", () => (state().scenes[state().meta.playerSceneId!]?.name.toLowerCase() === "cavern" ? state().meta.playerSceneId : null));
  const cookie = (await danaPage.context().cookies(origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  const ops = await OpSocket.open({ origin, roomId, cookie });
  stage.atEnd.push(async () => ops.close());
  // The whole cavern uncovered, which e2e/fe-start.e2e.ts does by the page's words.
  await ops.send({ t: "fog.reset", sceneId: cavern, to: "revealed" });

  // Three goblins.
  await dm.open("Monsters");
  await danaPage.getByLabel("Search monsters").fill("goblin");
  await danaPage.getByRole("button", { name: /^Goblin Warrior/ }).filter({ visible: true }).first().tap();
  await dm.type("How many", "3");
  await dm.press("Place 3 on the map");
  await sleep(READ_MS);
  await danaPage.touchscreen.tap(PHONE.width * 0.4, PHONE.height * 0.4);
  const goblins = await waitFor("three goblins", () => {
    const placed = Object.values(state().tokens).filter((t) => t.kind === "monster");
    return placed.length === 3 ? placed.sort((a, b) => (a.number ?? 0) - (b.number ?? 0)) : null;
  });

  // Morgan joins by the link and makes Bree.
  await dm.open("Menu");
  await dm.press("Copy player link");
  await openPage(morganPage, await copied(danaPage));
  await dm.closeIfOver("Menu");
  await player.type("Your name", "Morgan");
  await player.press("Join");
  await player.press("Make your character");
  for (const [label, value] of [["Name", "Bree"], ["Max HP", "24"], ["Armor Class", "16"]] as const) await morganPage.getByLabel(label, { exact: label === "Name" }).fill(value);
  await player.press("Create");
  const steps = morganPage.getByText("First steps", { exact: true }).filter({ visible: true });
  await steps.waitFor();
  const sheet = (await morganPage.locator('dialog[data-rvtt-sheet][aria-label="Characters"]').boundingBox())!;
  // The sheet over the whole screen, as the arrow beside Close gives it, holds every step.
  if (sheet.y > 100) await morganPage.getByRole("button", { name: "Expand sheet" }).tap();
  await blur(morganPage);
  await sleep(READ_MS);
  await shown(morganPage, "player-first-steps", Math.round((await steps.boundingBox())!.y) - 4);
  const bree = await waitFor("Bree", () => Object.values(state().characters).find((c) => c.name === "Bree"));
  // What First steps fills in, which e2e/fe-charstart.e2e.ts presses through.
  await ops.send({
    t: "character.update",
    characterId: bree.id,
    patch: {
      level: 3,
      stats: {
        abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 13, cha: 8 },
        saves: ["str", "con"],
        skills: { athletics: "prof", perception: "prof" },
        adjust: {},
        defenses: {},
        rolls: [{ id: "longsword", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }] }],
      },
    },
  });
  await player.press("Place my token");
  const token = await waitFor("Bree on the map", () => Object.values(state().tokens).find((t) => t.kind === "pc"));
  await player.closeIfOver("Characters");

  // The DM damages a goblin. The other two and Bree stand off, so its name has room.
  const struck = { id: goblins[0]!.id, x: 20, y: 24 };
  for (const [i, { id }] of goblins.entries()) await ops.send({ t: "token.move", tokenId: id, x: struck.x - i * 7, y: struck.y - i * 10 });
  await ops.send({ t: "token.move", tokenId: token.id, x: struck.x, y: 4 });
  const at = await frame(danaPage, struck, { x: 195, y: 575 });
  await danaPage.touchscreen.tap(at.x, at.y);
  const bar = danaPage.getByRole("dialog", { name: /actions$/ });
  await bar.getByLabel("HP change").fill("7");
  await dm.find("Apply", bar);
  await blur(danaPage);
  await shown(danaPage, "dm-damage", PHONE.height - SHOWN.height);
  await bar.getByRole("button", { name: "Close", exact: true }).tap();

  // Bree's turn, three squares from the goblin.
  const beside = { x: struck.x - 3, y: struck.y };
  await ops.send({ t: "token.move", tokenId: token.id, ...beside });
  const entry = uuidv7();
  await ops.send({ t: "encounter.start", entries: [{ id: entry, tokenId: token.id, value: 18 }, ...goblins.map((g, i) => ({ id: uuidv7(), tokenId: g.id, value: 12 - i }))] });
  await ops.send({ t: "encounter.next" });
  await waitFor("Bree's turn", () => (state().encounter?.activeEntryId === entry ? true : null));
  // Far enough out that the goblin's name is clear of the card, above its token or below it.
  await frame(morganPage, beside, { x: 60, y: 360 }, 450);
  const card = await player.openCard();
  assert.ok(await card.getByRole("button", { name: "Attack" }).first().isVisible(), "the card lists Bree's attacks");
  await blur(morganPage);
  // From the strip under the top bar down.
  await shown(morganPage, "player-turn", 56);
});
