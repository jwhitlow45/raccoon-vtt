/**
 * The DM guide's picture of Opportunity Attack notices (docs/dm-guide.md,
 * "Opportunity Attacks", docs/design/design-v1-opportunity-attacks.md):
 * opportunity-attacks.webp, a Goblin Warrior's turn in a guard room. Its
 * first step left Thorn's reach, so its turn card lists Thorn with Reaction
 * used, and the DM drags it on past Bree, its label reading "Leaves Bree's
 * reach" with a dashed ring round her. Run as scripts/guideRoom.ts says.
 */
import type { Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { loadMonsters, monsterActor } from "../shared/srd/monsters.ts";
import { assertCanvasAt, pagePoint, waitFor } from "../e2e/harness.ts";
import { actor, guideRoom, openPanel, picture } from "./guideRoom.ts";

const BOUNDS = { w: 18, h: 10 };

/** The words on the board's canvas, as Konva holds them. */
function boardTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Node = { text(): string; isVisible(): boolean };
    const konva = (globalThis as unknown as { Konva: { stages: { find(selector: string): Node[] }[] } }).Konva;
    return konva.stages.flatMap((s) => s.find("Text")).filter((t) => t.isVisible()).map((t) => t.text());
  });
}

/** Presses on a cell's center and moves to another's in small steps, as a mouse would, still held down there. */
async function holdDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const a = await pagePoint(page, BOUNDS, { x: from.x + 0.5, y: from.y + 0.5 });
  const b = await pagePoint(page, BOUNDS, { x: to.x + 0.5, y: to.y + 0.5 });
  await assertCanvasAt(page, a);
  await assertCanvasAt(page, b);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 16 });
}

await guideRoom("opportunity", {}, async ({ dm, dmSocket, join, ops, sceneId }) => {
  // Ana plays Thorn and Ben plays Bree, so the tracker shows them as the party's from the start.
  const { id: ana } = await join("Ana", "#30a46c");
  const { id: ben } = await join("Ben", "#3e63dd");
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Guard room", bounds: BOUNDS, fogEnabled: false } });
  await ops.send({ t: "build.rect", sceneId, terrain: "stone", x: 1, y: 1, w: BOUNDS.w - 2, h: BOUNDS.h - 2 });
  const thorn = uuidv7();
  const bree = uuidv7();
  const thornToken = uuidv7();
  const breeToken = uuidv7();
  const goblin = uuidv7();
  await ops.send({ t: "character.create", character: { id: thorn, name: "Thorn", size: "medium", ownerIds: [ana], actor: actor(52, { ac: 16 }) } });
  await ops.send({ t: "character.create", character: { id: bree, name: "Bree", size: "medium", ownerIds: [ben], actor: actor(38, { ac: 16 }) } });
  // The goblin starts beside Thorn, and its first step, one square on the diagonal, ends beside Bree.
  await ops.send({ t: "token.create", token: { id: thornToken, sceneId, kind: "pc", name: "Thorn", size: "medium", x: 2, y: 4, visibility: "all", disposition: "ally", actor: { ref: thorn } } });
  await ops.send({ t: "token.create", token: { id: breeToken, sceneId, kind: "pc", name: "Bree", size: "medium", x: 4, y: 6, visibility: "all", disposition: "ally", actor: { ref: bree } } });
  const block = monsterActor((await loadMonsters()).find((m) => m.srdId === "goblin-warrior")!);
  await ops.send({ t: "token.create", token: { id: goblin, sceneId, kind: "monster", name: "Goblin Warrior", size: "small", x: 3, y: 4, visibility: "all", disposition: "hostile", actor: { inline: block } } });

  const goblinEntry = uuidv7();
  await ops.send({ t: "encounter.start", entries: [{ id: goblinEntry, tokenId: goblin, value: 18 }, { id: uuidv7(), tokenId: thornToken, value: 15 }, { id: uuidv7(), tokenId: breeToken, value: 12 }] });
  await ops.send({ t: "encounter.next" });
  await waitFor("the goblin's turn", () => (dmSocket.state?.encounter?.activeEntryId === goblinEntry ? true : null));

  await openPanel(dm, "Initiative");
  await dm.keyboard.press("Escape");
  await dm.keyboard.press("0");
  await dm.waitForTimeout(1000);

  // Its first leg: away from Thorn, a step that ends beside Bree.
  await holdDrag(dm, { x: 3, y: 4 }, { x: 4, y: 5 });
  await dm.waitForTimeout(500);
  await dm.mouse.up();
  await waitFor("the goblin's first step", () => (dmSocket.state?.tokens[goblin]?.y === 5 ? true : null));
  await dm.getByRole("group", { name: "Opportunity Attacks" }).getByRole("button", { name: "Reaction used: Thorn", exact: true }).waitFor();

  // Its second, held: on along the room, out of Bree's reach.
  await holdDrag(dm, { x: 4, y: 5 }, { x: 7, y: 5 });
  await waitFor("the drag's leaves line", async () => ((await boardTexts(dm)).some((t) => t.includes("\nLeaves Bree's reach")) ? true : null), 10_000);
  await picture(dm, "opportunity-attacks");
});
