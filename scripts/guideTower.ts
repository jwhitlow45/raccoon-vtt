import type { Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { sleep, waitFor } from "../e2e/harness.ts";
import { pressKey, type GuideRoom } from "./guideRoom.ts";

/** Tower, the scene of the guide's pictures of floors: 14 by 10 squares on every floor. */
export const TOWER = { w: 14, h: 10 };

/** Makes the room's first scene Tower's Ground floor, a stone hall, with a wooden Upper floor over it and, where asked, an Attic over that. The players have reached Ground floor alone. */
export async function tower({ ops, sceneId: ground }: GuideRoom, { attic = false } = {}): Promise<{ ground: string; upper: string; attic: string }> {
  const ids = { ground, upper: uuidv7(), attic: uuidv7() };
  const hall = { x: 1, y: 1, w: TOWER.w - 2, h: TOWER.h - 2 };
  await ops.send({ t: "scene.update", sceneId: ground, patch: { name: "Tower", bounds: TOWER, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId: ground, terrain: "stone", ...hall });
  await ops.send({ t: "scene.create", scene: { id: ids.upper, name: "Tower", bounds: TOWER }, floor: { beside: ground, side: "above", besideName: "Ground floor" } });
  await ops.send({ t: "scene.update", sceneId: ids.upper, patch: { floor: { name: "Upper floor", height: 10 }, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId: ids.upper, terrain: "wood", ...hall });
  if (!attic) return ids;
  await ops.send({ t: "scene.create", scene: { id: ids.attic, name: "Tower", bounds: TOWER }, floor: { beside: ids.upper, side: "above" } });
  await ops.send({ t: "scene.update", sceneId: ids.attic, patch: { floor: { name: "Attic" }, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId: ids.attic, terrain: "wood", ...hall });
  return ids;
}

/** Shows Ground floor or Upper floor on the page, by the floor keys. */
export async function onFloor(page: Page, name: "Ground floor" | "Upper floor"): Promise<void> {
  const button = page.locator('[data-floors="button"]').first();
  await waitFor(`${name} shown`, async () => {
    if (((await button.getAttribute("aria-label", { timeout: 1000 }).catch(() => null)) ?? "").startsWith(`Floor: ${name}.`)) return true;
    await pressKey(page, name === "Upper floor" ? "]" : "[");
    await sleep(400);
    return null;
  });
}
