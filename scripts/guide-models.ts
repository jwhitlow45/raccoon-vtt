/**
 * The DM guide's pictures of 3D models in the isometric view
 * (docs/dm-guide.md, "3D models", docs/design/design-v1-token-models.md):
 *
 * - models-isometric.webp: a Medium knight in Stone, another in Bronze
 *   turned to face east, a Large one in Iron, and a goblin that keeps its
 *   icon.
 * - models-sheet.webp: the Bronze knight's 3D model sheet, its file read and
 *   its color picked, before Save.
 *
 * The model is a mini on a round base built here from primitives, never
 * art (client/features/models/fixtures.testutil.ts), read as an STL through
 * the 3D model sheet as a DM would. Run as scripts/guideRoom.ts says.
 */
import { binaryStl, figure, zUp } from "../client/features/models/fixtures.testutil.ts";
import { namedId, pagePoint, waitFor } from "../e2e/harness.ts";
import { openGroup } from "../e2e/helpers/groups.ts";
import { dismissToasts } from "../e2e/helpers/toasts.ts";
import { actor, DESK, guideRoom, isometric, picture, reload } from "./guideRoom.ts";

const BOUNDS = { w: 12, h: 9 };
/** Spread across the view, so none stands in front of another and draws its covered outline. */
const KNIGHTS = [
  { name: "Stone knight", x: 2, y: 6, size: "medium", color: "Stone", rotation: 0 },
  { name: "Bronze knight", x: 4, y: 4, size: "medium", color: "Bronze", rotation: 90 },
  { name: "Iron knight", x: 6, y: 1, size: "large", color: "Iron", rotation: 0 },
] as const;

await guideRoom("models", {}, async ({ dm, dmSocket, ops, sceneId }) => {
  await ops.send({ t: "scene.update", sceneId, patch: { name: "Knights' hall", bounds: BOUNDS, fogEnabled: false, defaultView: { x: 6, y: 4.5, zoom: 70 } } });
  for (const k of KNIGHTS) {
    await ops.send({ t: "token.create", token: { id: namedId(k.name), sceneId, kind: "npc", name: k.name, size: k.size, x: k.x, y: k.y, rotation: k.rotation, visibility: "all", disposition: "ally", actor: { inline: actor(30, { ac: 12 }) } } });
  }
  await ops.send({ t: "token.create", token: { id: namedId("Goblin"), sceneId, kind: "monster", name: "Goblin", size: "small", x: 9, y: 7, visibility: "all", disposition: "hostile", image: { icon: "delapouite/goblin-head", color: "#e93d82" }, actor: { inline: actor(30, { ac: 12 }) } } });
  await waitFor("the four tokens", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 4 ? true : null));
  await reload(dm);

  // Each knight's model read through its 3D model sheet, as a DM adds one.
  const stl = Buffer.from(binaryStl(zUp(figure(48))));
  for (const k of KNIGHTS) {
    await dm.keyboard.press("Escape");
    const span = k.size === "large" ? 2 : 1;
    const at = await pagePoint(dm, BOUNDS, { x: k.x + span / 2, y: k.y + span / 2 });
    await dm.mouse.click(at.x, at.y);
    const bar = dm.getByRole("dialog", { name: `${k.name} actions` });
    await bar.waitFor();
    await bar.getByRole("button", { name: /^More for / }).click();
    await dm.getByRole("menuitem", { name: "Details", exact: true }).click();
    const panel = dm.getByRole("tabpanel", { name: "Token", exact: true });
    await panel.getByRole("heading", { name: k.name }).first().waitFor();
    await openGroup(panel, "Image");
    await panel.getByRole("button", { name: "3D model…", exact: true }).click();
    const sheet = dm.getByRole("dialog", { name: "3D model", exact: true });
    await sheet.locator('input[type="file"]').setInputFiles({ name: "knight.stl", mimeType: "application/octet-stream", buffer: stl });
    await sheet.locator("[data-model-options]").waitFor({ timeout: 30_000 });
    if (k.color !== "Stone") {
      await sheet.getByRole("radiogroup", { name: "Color" }).getByRole("radio", { name: k.color, exact: true }).check();
      await waitFor("the drawing in its color", async () => ((await sheet.getByRole("button", { name: "Save", exact: true }).isEnabled()) ? true : null));
    }
    // The sheet itself, read and colored but not yet saved, for the guide's picture of its choices.
    if (k.name === "Bronze knight") {
      // Scrolled to its foot, so Size shows whole.
      await sheet.evaluate((el) => {
        type Box = { scrollHeight: number; clientHeight: number; scrollTop: number };
        const style = (globalThis as unknown as { getComputedStyle(b: Box): { overflowY: string } }).getComputedStyle;
        const body = Array.from((el as unknown as { querySelectorAll(s: string): ArrayLike<Box> }).querySelectorAll("*")).find((b) => b.scrollHeight > b.clientHeight + 4 && /(auto|scroll)/.test(style(b).overflowY));
        if (body) body.scrollTop = body.scrollHeight;
      });
      await dm.mouse.move(0, DESK.height / 2);
      await picture(dm, "models-sheet");
    }
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    await sheet.waitFor({ state: "detached" });
    await waitFor(`${k.name}'s model`, () => dmSocket.state?.tokens[namedId(k.name)]?.image?.model);
  }
  await dm.keyboard.press("Escape");
  await dismissToasts(dm);

  // The side panel hidden, so the hall has the window.
  await dm.getByRole("button", { name: "Hide panels" }).click();
  await isometric(dm);
  await waitFor("the knights standing as their models", () =>
    dm.evaluate(() => {
      const konva = (globalThis as unknown as { Konva: { stages: { width(): number; find(s: string): unknown[] }[] } }).Konva;
      return konva.stages.some((s) => s.width() > 0 && s.find(".standeeModel").length >= 3) || null;
    }),
  );
  await picture(dm, "models-isometric");
});
