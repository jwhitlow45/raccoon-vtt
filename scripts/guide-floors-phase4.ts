/**
 * The DM guide's pictures of openings, falls and the rest of floors phase 4
 * (docs/dm-guide.md, "Openings", "Falls", "Flying through", "Trapdoors",
 * "Stairs and ladders", Export, New scene and the Outliner,
 * docs/design/design-v1-floors.md phase 4): floors-opening-builder.webp,
 * floors-opening-window.webp, floors-fly-strip.webp, floors-fly-up.webp,
 * floors-fall-card.webp, floors-trapdoor-pane.webp, floors-line-up.webp,
 * floors-outliner-other.webp, floors-opening-isometric.webp,
 * floors-fight-every-floor.webp, floors-export-every.webp, uvtt-export.webp
 * and floors-several-files.webp.
 *
 * The room is Tower (scripts/guideTower.ts) with an Attic nobody has
 * reached. Run as scripts/guideRoom.ts says.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import sharp from "sharp";
import { uvttFile } from "../client/features/uvtt/synthetic.ts";
import { uuidv7 } from "../shared/ids.ts";
import { dragCells, expandBar, newSceneFromVtt, openSceneGroup, pickOption, pickTool, sleep, tapCell, waitFor } from "../e2e/harness.ts";
import { foldLine } from "../e2e/helpers/groups.ts";
import { actor, enter, guideRoom, openPanel, picture, pressKey, reload, scrollToTop } from "./guideRoom.ts";
import { onFloor, TOWER, tower } from "./guideTower.ts";

const TOOL = "Map builder";
/** The hole on Upper floor, over the goblin's hall. */
const HOLE = { x: 6, y: 3, w: 4, h: 4 };
const THORN_AT = { x: 2, y: 4 };
const OVER = { x: 7, y: 4 };
const TRAPDOOR = { x: 11, y: 6, w: 2, h: 2 };
const STAIRS = { x: 2, y: 7 };
const numbers = { ac: 15, initBonus: 2, passivePerception: 13 };

await guideRoom("floors4", {}, async (room) => {
  const { dm, dmSocket, ops, work } = room;
  const seat = await room.join("Ana", "#30a46c");
  const { ground, upper, attic } = await tower(room, { attic: true });
  const thorn = uuidv7();
  const tThorn = uuidv7();
  const tGoblin = uuidv7();
  await ops.send({ t: "character.create", character: { id: thorn, name: "Thorn", size: "medium", ownerIds: [seat.id], actor: actor(24, numbers) } });
  await ops.send({ t: "token.create", token: { id: tThorn, sceneId: upper, kind: "pc", name: "Thorn", ownerIds: [seat.id], actor: { ref: thorn }, disposition: "ally", ...THORN_AT, visibility: "all", size: "medium" } });
  const monster = (id: string, name: string, sceneId: string, x: number, y: number, visibility: "all" | "dm" = "all") =>
    ops.send({ t: "token.create", token: { id, sceneId, kind: "monster", name, disposition: "hostile", actor: { inline: actor(12, numbers) }, x, y, size: "medium", visibility } });
  await monster(tGoblin, "Goblin", ground, 7, 5);
  await monster(uuidv7(), "Kobold", ground, 8, 3);
  await monster(uuidv7(), "Lurker", ground, 11, 2, "dm");
  await monster(uuidv7(), "Rat", attic, 4, 4);
  await ops.send({ t: "floor.open", sceneId: upper, open: true });
  await waitFor("the room's tokens", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 5 ? true : null));
  await reload(dm);
  await onFloor(dm, "Upper floor");

  // Between floors on Opening, a hole dragged and its pane open.
  await pickTool(dm, TOOL);
  await pickOption(dm, TOOL, "Builder mode", "Between floors");
  await pickOption(dm, TOOL, "Kind", "Opening");
  await pickOption(dm, TOOL, "To", "Down to Ground floor");
  await dragCells(dm, TOWER, { x: HOLE.x, y: HOLE.y }, { x: HOLE.x + HOLE.w - 1, y: HOLE.y + HOLE.h - 1 });
  await dm.getByRole("heading", { name: "Opening down to Ground floor" }).waitFor();
  await picture(dm, "floors-opening-builder");
  await pressKey(dm, "Escape");
  await pickTool(dm, "Select");

  // Ana's phone, the hole as a window onto the hall.
  const ana = await enter(room, seat);
  await picture(ana, "floors-opening-window");

  /** Selects Thorn in the air over the hole on Ana's phone, his bar open far enough to show the way `to` the other floor. */
  const flying = async (page: Page, to: "up" | "down") => {
    await sleep(500);
    await tapCell(page, TOWER, OVER);
    const bar = page.getByRole("dialog", { name: "Thorn actions", exact: true });
    await bar.waitFor();
    const climb = page.locator(`[data-climb="${to}"]:visible`);
    if ((await climb.count()) === 0) await expandBar(bar);
    await climb.first().waitFor();
  };
  await ops.send({ t: "token.move", tokenId: tThorn, ...OVER, elevation: 5 });
  await waitFor("Thorn in the air", () => (dmSocket.state?.tokens[tThorn]?.elevation === 5 ? true : null));
  await flying(ana, "down");
  await picture(ana, "floors-fly-strip");
  await pressKey(ana, "Escape");

  // The fall card.
  await ops.send({ t: "token.move", tokenId: tThorn, ...THORN_AT, elevation: 0 });
  await sleep(500);
  await ops.send({ t: "token.move", tokenId: tThorn, ...OVER });
  await waitFor("Thorn below", () => (dmSocket.state?.tokens[tThorn]?.sceneId === ground ? true : null));
  await onFloor(dm, "Ground floor");
  await dm.getByRole("region", { name: "Fall: Thorn" }).waitFor();
  await picture(dm, "floors-fall-card");
  for (const id of Object.keys(dmSocket.state?.falls ?? {})) await ops.send({ t: "fall.settle", fallId: id });

  // Thorn in the air over the hole's lower end on Ground floor, with Fly up. Ana's screen follows him down.
  // Thorn's name plate hangs under him over the hole, so the goblin steps aside, or the plate hides its health word. The goblin goes back after the picture.
  const goblin = dmSocket.state!.tokens[tGoblin]!;
  await ops.send({ t: "token.move", tokenId: tGoblin, x: 9, y: 5 });
  await ops.send({ t: "token.move", tokenId: tThorn, ...OVER, elevation: 5 });
  await waitFor("Thorn in the air below", () => (dmSocket.state?.tokens[tThorn]?.elevation === 5 ? true : null));
  await onFloor(ana, "Ground floor");
  await flying(ana, "up");
  await picture(ana, "floors-fly-up");
  await pressKey(ana, "Escape");
  await ops.send({ t: "token.move", tokenId: tGoblin, x: goblin.x, y: goblin.y });
  await ops.send({ t: "token.move", tokenId: tThorn, ...OVER, elevation: 0 });
  await ops.send({ t: "token.move", tokenId: tThorn, x: 3, y: 2 });
  // The fall's toast waits for a tap, so a reload clears it from the pictures that follow.
  await reload(dm);

  // A trap with Into on Ground floor.
  await onFloor(dm, "Upper floor");
  const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, pit: { floor: -10 }, hits: "trigger", actions: [], find: [], notice: false };
  const trap = uuidv7();
  await ops.send({ t: "trap.create", trap: { id: trap, sceneId: upper, name: "Hidden Pit", zone: { cells: [TRAPDOOR] }, rig } });
  await waitFor("the trap", () => (dmSocket.state?.traps[trap] ? true : null));
  await pickTool(dm, "Trap");
  await tapCell(dm, TOWER, { x: TRAPDOOR.x, y: TRAPDOOR.y });
  const trapPane = dm.getByRole("dialog", { name: "Edit trap" });
  await trapPane.waitFor();
  const fold = foldLine(trapPane, "Aftermath");
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
  await trapPane.getByRole("radio", { name: "Ground floor", exact: true }).click();
  await trapPane.getByText("Creatures standing on it fall to Ground floor, onto the same squares.", { exact: true }).waitFor();
  await picture(dm, "floors-trapdoor-pane");
  await pressKey(dm, "Escape");
  await pickTool(dm, "Select");

  // New fight with Every floor chosen, the buttons counting the creatures of all three floors. It comes before the
  // stairs, so the opening is the only pair on the map and its chip stands clear.
  const tracker = await openPanel(dm, "Initiative");
  const newFight = tracker.locator("section").filter({ has: dm.locator('[data-search="tracker.new-fight"]') }).last();
  const fightFloors = newFight.getByRole("radiogroup", { name: "Floors", exact: true });
  await fightFloors.getByRole("radio", { name: "Every floor", exact: true }).check();
  await newFight.getByRole("button", { name: /^Everyone on every floor \(\d+\)$/ }).waitFor();
  await scrollToTop(newFight);
  await picture(dm, "floors-fight-every-floor");
  await fightFloors.getByRole("radio", { name: "This floor", exact: true }).check();

  // Stairs whose ends lie on other squares, with Line up.
  await onFloor(dm, "Ground floor");
  const up = uuidv7();
  await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: up, sceneId: ground, to: upper, rect: { ...STAIRS, w: 2, h: 1 }, kind: "stairs" } });
  await ops.send({ t: "floorLink.update", linkId: up, patch: { rect: { x: 5, y: 8, w: 2, h: 1 } } });
  await waitFor("the stairs apart", () => (dmSocket.state?.floorLinks?.[up]?.rect.x === 5 ? true : null));
  await pickTool(dm, TOOL);
  await pickOption(dm, TOOL, "Builder mode", "Between floors");
  await pickOption(dm, TOOL, "Kind", "Stairs");
  await tapCell(dm, TOWER, STAIRS);
  await dm.getByRole("button", { name: "Line up with Upper floor" }).waitFor();
  await picture(dm, "floors-line-up");
  await pressKey(dm, "Escape");
  await pickTool(dm, "Select");
  await onFloor(dm, "Upper floor");

  // The opening in Isometric, a drop in the boards with the hall below it, beside the Initiative panel. The pit moves to
  // the far corner for this picture, so its name does not meet the hole's name pill. Both are set back after.
  const initiative = await openPanel(dm, "Initiative");
  await pressKey(dm, "i");
  await dm.getByRole("button", { name: /^View: Isometric/ }).waitFor();
  // New fight left the panel scrolled, so its first line comes back into view.
  await initiative.getByRole("heading").or(initiative.getByText("No fight is running.")).first().scrollIntoViewIfNeeded();
  await ops.send({ t: "trap.update", trapId: trap, patch: { zone: { cells: [{ ...TRAPDOOR, x: 11, y: 2 }] } } });
  await sleep(1500);
  await picture(dm, "floors-opening-isometric");
  await ops.send({ t: "trap.update", trapId: trap, patch: { zone: { cells: [TRAPDOOR] } } });
  await pressKey(dm, "i");
  await dm.getByRole("button", { name: /^View: Top-down/ }).waitFor();

  // The Outliner's Other floors.
  const outliner = await openPanel(dm, "Outliner");
  await outliner.getByRole("group", { name: "Show one group" }).getByRole("button", { name: /^Other floors/ }).click();
  await outliner.locator("[data-other-floor]").first().waitFor();
  await picture(dm, "floors-outliner-other");

  // Export as image on Every floor, the player view.
  const scenes = await openPanel(dm, "Scenes");
  const section = await openSceneGroup(scenes, "Export");
  const open = section.getByRole("button", { name: "Export as image", exact: true });
  const floors = section.getByRole("radiogroup", { name: "Floors", exact: true });
  await open.or(floors).first().waitFor();
  if ((await open.count()) > 0) await open.click();
  await floors.getByRole("radio", { name: "Every floor", exact: true }).check();
  await section.getByRole("radiogroup", { name: "Version", exact: true }).getByRole("radio", { name: "Player view", exact: true }).check();
  await section.getByText("Players have reached 2 of Tower's 3 floors, so the file holds those.", { exact: true }).waitFor();
  await scrollToTop(section);
  await picture(dm, "floors-export-every");

  // Export as VTT file on Every floor, the DM view, once the file is made.
  await section.getByRole("button", { name: "Close", exact: true }).click();
  await section.getByRole("button", { name: "Export as VTT file", exact: true }).click();
  await floors.getByRole("radio", { name: "Every floor", exact: true }).check();
  await section.getByRole("radiogroup", { name: "Version", exact: true }).getByRole("radio", { name: "DM view", exact: true }).check();
  await section.getByRole("button", { name: "Make the file", exact: true }).click();
  const download = section.getByRole("link", { name: "Download", exact: true });
  await download.waitFor({ timeout: 30_000 });
  // The made file's line and Download sit at the section's foot, so the panel shows them with a margin under them.
  await download.evaluate((el) => {
    type Box = { scrollTop: number; scrollHeight: number; clientHeight: number; parentElement: Box | null; getBoundingClientRect(): { bottom: number } };
    const link = el as unknown as Box;
    let box = link.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4)) box = box.parentElement;
    if (box) box.scrollTop += link.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 24;
  });
  await picture(dm, "uvtt-export");
  await section.getByRole("button", { name: "Close", exact: true }).click();

  // New scene from 3 files.
  const p = (x: number, y: number) => ({ x, y });
  const files: string[] = [];
  for (const [i, background] of ["#4a5a48", "#5a4a48", "#484a5a"].entries()) {
    const image = await sharp({ create: { width: 12 * 50, height: 9 * 50, channels: 3, background } }).png().toBuffer();
    const raw = uvttFile({ size: p(12, 9), ppg: 50, image: image.toString("base64"), walls: [[p(1, 1), p(11, 1), p(11, 8), p(1, 8), p(1, 1)]], portals: [{ a: p(5, 1), b: p(6, 1) }] });
    const file = path.join(work, `Level_${i + 1}.dd2vtt`);
    writeFileSync(file, JSON.stringify(raw));
    files.push(file);
  }
  await (await newSceneFromVtt(scenes)).setInputFiles(files);
  const dialog = dm.getByRole("dialog", { name: "New scene from 3 files", exact: true });
  await dialog.getByRole("textbox", { name: "Scene name", exact: true }).fill("Crypt");
  await picture(dm, "floors-several-files");
});
