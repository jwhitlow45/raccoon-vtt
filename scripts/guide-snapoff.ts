/**
 * The DM guide's picture of tokens placed between squares (docs/dm-guide.md,
 * "Between squares", docs/design/design-v1-snap-off.md): between-squares.webp,
 * a stone hall with a goblin and Bree one square apart, each placed 3/8 of a
 * square toward the other, so they look adjacent. The goblin is selected:
 * the dashed outline marks the square the rules count it in, and More
 * is open in its window, with Place freely once and Snap to grid. Run as
 * scripts/guideRoom.ts says.
 */
import { uuidv7 } from "../shared/ids.ts";
import { tapCell, waitFor } from "../e2e/harness.ts";
import { openGroup } from "../e2e/helpers/groups.ts";
import { actor, guideRoom, picture, reload } from "./guideRoom.ts";

const BOUNDS = { w: 14, h: 10 };

await guideRoom("snapoff", {}, async ({ dm, dmSocket, ops, sceneId }) => {
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Goblin Warren", bounds: BOUNDS, fogEnabled: false, defaultView: { x: 6, y: 4.5, zoom: 84 } } });
  await ops.send({ t: "build.rect", sceneId, terrain: "stone", x: 1, y: 1, w: BOUNDS.w - 2, h: BOUNDS.h - 2 });
  await ops.send({ t: "build.rect", sceneId, terrain: "rubble", x: 2, y: 6, w: 3, h: 2 });
  await ops.send({ t: "build.label", sceneId, labelId: uuidv7(), label: { x: 4.5, y: 2, text: "Guard room", size: 0.45 } });
  const goblin = uuidv7();
  const bree = uuidv7();
  const token = (id: string, name: string, kind: "pc" | "monster", disposition: "ally" | "hostile", x: number, y: number) => ({
    t: "token.create",
    token: { id, sceneId, kind, name, size: "medium", x, y, visibility: "all", disposition, actor: { inline: actor(20) } },
  });
  await ops.send(token(goblin, "Goblin", "monster", "hostile", 3, 4));
  await ops.send(token(bree, "Bree", "pc", "ally", 5, 4));
  // Each 3/8 of a square toward the other: one square apart by the rules, and they look adjacent.
  await ops.send({ t: "token.update", tokenId: goblin, patch: { drawnAt: { x: 3.375, y: 4 } } });
  await ops.send({ t: "token.update", tokenId: bree, patch: { drawnAt: { x: 4.625, y: 4 } } });
  await waitFor("both placed", () => (dmSocket.state?.tokens[goblin]?.nudge && dmSocket.state?.tokens[bree]?.nudge ? true : null));

  await reload(dm);
  await tapCell(dm, BOUNDS, { x: 3, y: 4 });
  const bar = dm.getByRole("dialog", { name: "Goblin actions, placed between squares", exact: true });
  await openGroup(bar, "More");
  await bar.getByRole("button", { name: "Snap to grid", exact: true }).scrollIntoViewIfNeeded();
  await waitFor("the goblin's outline", () =>
    dm.evaluate((id) => {
      const konva = (globalThis as unknown as { Konva: { stages: { width(): number; findOne(s: string): { isVisible(): boolean } | undefined }[] } }).Konva;
      return konva.stages.some((s) => s.width() > 0 && s.findOne(`#${id}-rules`)?.isVisible()) || null;
    }, goblin),
  );
  await picture(dm, "between-squares");
});
