/**
 * The DM guide's picture of raised hexes in the isometric view
 * (docs/dm-guide.md, "Hex scenes", docs/design/design-v1-iso-hex-relief.md):
 * hex-relief.webp.
 *
 * The scene, "Hex terrace", is hex rows over a map laid here from the
 * builder's own ground textures (public/textures): a meadow with a stone
 * outcrop under the terrace, a dirt track up to its stair and a stream that
 * runs through the hollow, so each sunken hex shows its own piece of the map.
 * It has a terrace of 10 ft hexes round a 20 ft one with a wall on
 * its east side, a stair up to the terrace, a hollow of hexes 10 ft down
 * with one at 5 ft down, a scout and a goblin on the terrace, an ogre
 * across its ledge and a 10 ft sphere at the ledge. Run as
 * scripts/guideRoom.ts says.
 */
import assert from "node:assert/strict";
import path from "node:path";
import sharp from "sharp";
import { uuidv7 } from "../shared/ids.ts";
import { placedOnHex } from "../shared/rules/footprint.ts";
import { cornerAt, hexCenter, hexCorners, hexNeighbors, type Hex, type HexGrid } from "../shared/rules/hex.ts";
import { ROOT, waitFor } from "../e2e/harness.ts";
import { actor, guideRoom, isometric, picture, reload } from "./guideRoom.ts";

const BOUNDS = { w: 16, h: 16 };
const G: HexGrid = { shape: "hex", orient: "rows" };
const CELL_PX = 70;
const SIZE = { width: BOUNDS.w * CELL_PX, height: BOUNDS.h * CELL_PX };

/** The grounds laid over the meadow, each in the shape of an SVG path in cells, the later over the earlier. */
const GROUNDS: readonly { texture: string; shape: string }[] = [
  { texture: "dirt", shape: '<path d="M1.5 18 C4 13 3 11 4.5 9 S5 7 5 6" stroke="#fff" stroke-width="1.5" fill="none"/>' },
  { texture: "stone", shape: '<ellipse cx="5" cy="4" rx="2.7" ry="2.5" fill="#fff"/>' },
  { texture: "rubble", shape: '<path d="M18 2 C14 3 13 5 11 6.5 S9 11 9 18" stroke="#fff" stroke-width="3.4" fill="none"/>' },
  { texture: "water", shape: '<path d="M18 2 C14 3 13 5 11 6.5 S9 11 9 18" stroke="#fff" stroke-width="2" fill="none"/>' },
];

/** The map's image: the meadow, and each ground over it with a soft edge. */
async function meadow(): Promise<Buffer> {
  const ground = (name: string) => sharp({ create: { ...SIZE, channels: 3, background: "#000" } }).composite([{ input: path.join(ROOT, "public", "textures", `${name}.webp`), tile: true }]).png().toBuffer();
  const laid = await Promise.all(
    GROUNDS.map(async ({ texture, shape }) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE.width}" height="${SIZE.height}" viewBox="0 0 ${BOUNDS.w} ${BOUNDS.h}">${shape}</svg>`;
      const edge = await sharp(Buffer.from(svg)).blur(6).png().toBuffer();
      return { input: await sharp(await ground(texture)).ensureAlpha().composite([{ input: edge, blend: "dest-in" }]).png().toBuffer() };
    }),
  );
  return sharp(await ground("grass")).composite(laid).png().toBuffer();
}

await guideRoom("hex", {}, async ({ dm, dmContext, dmId, dmSocket, ops, origin, roomId, sceneId }) => {
  const res = await dmContext.request.put(`${origin}/api/rooms/${roomId}/assets?kind=map`, { headers: { Origin: origin, "content-type": "image/png" }, data: await meadow() });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  const asset = (await res.json()) as { id: string; width: number; height: number };

  await ops.send({ t: "scene.update", sceneId, patch: { name: "Hex terrace", bounds: BOUNDS, fogEnabled: false, gridShape: "hexRows", defaultView: { x: 7, y: 5, zoom: 66 } } });
  await ops.send({ t: "scene.setMap", sceneId, map: { assetId: asset.id, widthPx: asset.width, heightPx: asset.height, cellPx: CELL_PX, originPx: { x: 0, y: 0 } } });
  const key = (h: Hex) => `${h.col},${h.row}`;
  const hex = (col: number, row: number): Hex => ({ col, row });
  const raise = (cells: Hex[], to: number) => ops.send({ t: "build.height", sceneId, cells: cells.map(key), height: to });
  await raise(hexNeighbors(G, hex(4, 4)), 10);
  await raise([hex(4, 4)], 20);
  await raise([hex(2, 1), hex(4, 1), hex(6, 1)], 5);
  await raise([hex(4, 7)], 5);
  await ops.send({ t: "build.stairs", sceneId, cells: [key(hex(4, 7))], up: "a" });
  const hollow: Hex[] = [];
  for (let row = 6; row <= 10; row++) for (let col = 9; col <= 14; col++) hollow.push(hex(col, row));
  await raise(hollow, -10);
  await raise([hex(13, 7)], -5);
  const corners = hexCorners(G, hex(4, 4)).map((c) => cornerAt(G, c));
  await ops.send({ t: "build.walls", sceneId, put: [{ id: "guidehexwal1", a: [corners[1]!.x, corners[1]!.y], b: [corners[2]!.x, corners[2]!.y], f: { kind: "wall" } }] });

  const token = (name: string, at: Hex, extra: Record<string, unknown>) => {
    const size = (extra.size as "medium" | "large" | undefined) ?? "medium";
    return ops.send({ t: "token.create", token: { id: uuidv7(), sceneId, kind: "monster", name, size, ...placedOnHex(G, { size, x: 0, y: 0 }, at), visibility: "all", actor: { inline: actor(30, { ac: 12 }) }, ...extra } });
  };
  await token("Goblin", hex(5, 4), { disposition: "hostile", elevation: 10 });
  // The scout's perch is the goblin's terrace neighbor nearest the viewer, as the e2e case climbs it (e2e/iso.e2e.ts).
  const terrace = new Set(hexNeighbors(G, hex(4, 4)).map(key));
  const nearness = (h: Hex) => hexCenter(G, h).x + hexCenter(G, h).y;
  const perch = hexNeighbors(G, hex(5, 4))
    .filter((h) => terrace.has(key(h)))
    .sort((a, b) => nearness(b) - nearness(a))[0]!;
  await token("Scout", perch, { kind: "npc", disposition: "ally", elevation: 10 });
  await token("Ogre", hex(3, 6), { disposition: "hostile", size: "large", elevation: 0 });
  await ops.send({ t: "template.create", template: { id: uuidv7(), sceneId, shape: "sphere", size: 10, origin: { ...hexCenter(G, hex(6, 5)), z: 5 }, yaw: 0, includeOrigin: true, color: "#3fa7ff", ownerId: dmId, visibility: "all" } });
  await waitFor("the three tokens", () => (Object.keys(dmSocket.state?.tokens ?? {}).length === 3 ? true : null));

  await reload(dm);
  // The side panel hidden, so the terrain has the window.
  await dm.getByRole("button", { name: "Hide panels" }).click();
  await isometric(dm);
  await picture(dm, "hex-relief");
});
