import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { ProjectedState } from "#shared/project.ts";
import { AssetError } from "../assets/errors.ts";
import { solid } from "../assets/testImages.ts";
import { startEngine, type Engine } from "../rooms/testing.ts";

/*
 * An import's image the decoder could not read (server/rooms/importRoom.ts
 * skippingRefusals): one past its format's limits is left out and the room
 * comes back without it, but one the decoder had too little memory for
 * fails the import whole, answered busy, since the server's load, not the
 * image, refused it, and a room restored without its map would lose it.
 */
describe("an import's image the decoder could not read", () => {
  let t: Engine;
  let backup: Buffer;
  before(async () => {
    t = await startEngine({ export: { perHour: 100 } });
    const dm = t.client();
    const { roomId } = await dm.createRoom("Restored");
    const map = await dm.request("PUT", `/api/rooms/${roomId}/assets?kind=map`, undefined, { "content-type": "image/png" }, await solid(200, 100).png().toBuffer());
    assert.equal(map.statusCode, 200, map.body);
    const s = await t.connect(roomId, dm);
    const sceneId = ((await s.snapshot("dm")).state as ProjectedState).meta.playerSceneId!;
    await s.apply({ t: "scene.setMap", sceneId, map: { assetId: map.json<{ id: string }>().id, widthPx: 1, heightPx: 1, cellPx: 25, originPx: { x: 0, y: 0 } } });
    s.close();
    const exported = await dm.get(`/api/rooms/${roomId}/export`);
    assert.equal(exported.statusCode, 200);
    backup = exported.rawPayload;
  });
  after(() => t.close());

  /** Imports the backup with each image's decode refused as `refusal`. */
  async function importRefused(refusal: AssetError): Promise<{ status: number; body: string; retryAfter: string | undefined; roomId?: string }> {
    const decoder = t.app.assets.decoder as { processImage: (...args: unknown[]) => Promise<unknown> };
    const real = decoder.processImage;
    decoder.processImage = () => Promise.reject(refusal);
    try {
      const fields = { playerPassword: "owlbear-druid-wand", dmName: "Importer" };
      const headers = { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify(fields)).toString("base64url") };
      const res = await t.client().request("POST", "/api/rooms/import", undefined, headers, backup);
      const retryAfter = res.headers["retry-after"];
      if (res.statusCode !== 201) return { status: res.statusCode, body: res.body, retryAfter: retryAfter === undefined ? undefined : String(retryAfter) };
      const roomId = res.json<{ roomId: string }>().roomId;
      t.track(roomId);
      return { status: 201, body: res.body, retryAfter: undefined, roomId };
    } finally {
      decoder.processImage = real;
    }
  }

  const roomCount = async () => Number((await t.pool.query<{ n: string }>("select count(*) as n from rooms")).rows[0]!.n);

  test("one the decoder had too little memory for fails the import whole, answered busy to be asked again, and makes no room", async () => {
    const before = await roomCount();
    const answer = await importRefused(new AssetError(422, "image_size"));
    assert.equal(answer.status, 503, answer.body);
    assert.equal(JSON.parse(answer.body).error, "busy");
    assert.equal(answer.retryAfter, "10");
    assert.equal(await roomCount(), before, "no room was made");
  });

  test("one past its format's limits is left out, and the room comes back without it", async () => {
    const answer = await importRefused(new AssetError(422, "image_size", { extra: { format: "png", maxPixels: 100_000_000 } }));
    assert.equal(answer.status, 201, answer.body);
    const { rows } = await t.pool.query<{ n: string }>("select count(*) as n from assets where room_id = $1", [answer.roomId]);
    assert.equal(Number(rows[0]!.n), 0, "the image was left out");
  });

  test("with nothing refused, the room comes back with its map, so the two above are the refusals' doing", async () => {
    const fields = { playerPassword: "owlbear-druid-wand", dmName: "Importer" };
    const headers = { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify(fields)).toString("base64url") };
    const res = await t.client().request("POST", "/api/rooms/import", undefined, headers, backup);
    assert.equal(res.statusCode, 201, res.body);
    const roomId = res.json<{ roomId: string }>().roomId;
    t.track(roomId);
    const { rows } = await t.pool.query<{ n: string }>("select count(*) as n from assets where room_id = $1", [roomId]);
    assert.equal(Number(rows[0]!.n), 1);
  });
});
