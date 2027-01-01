import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import yauzl from "yauzl";
import type { ProjectedState } from "#shared/project.ts";
import { DECODER, MemoryRefusal, restingJobBytes } from "../assets/decoder.ts";
import { AssetError } from "../assets/errors.ts";
import { solid } from "../assets/images.testutil.ts";
import { DirectGateway } from "../rooms/gateway.ts";
import { ImportBusy, importRoom, importStoppedText } from "../rooms/importRoom.ts";
import { startEngine, type Engine } from "../rooms/testing.ts";

/*
 * An import's image the decoder could not read (server/rooms/importRoom.ts
 * skippingRefusals): one the decoder had too little memory for, while a
 * quieter server would give it more, fails the import whole, answered
 * busy, since a room restored without its map would lose it. One refused
 * with as much as a server at rest gives, or past its format's limits, is
 * left out, so a backup always comes back on a server at rest.
 */
describe("an import's image the decoder could not read", () => {
  const MiB = 1024 * 1024;
  const limitBytes = 1536 * MiB;
  let t: Engine;
  let backup: Buffer;
  let imageEntry: string;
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
    const zip = await yauzl.fromBufferPromise(backup);
    const names: string[] = [];
    for await (const entry of zip.eachEntry()) names.push(entry.fileName);
    imageEntry = names.find((name) => name !== "room.json" && name !== "assets.json")!;
    assert.ok(imageEntry, `the backup holds its map: ${names.join(", ")}`);
  });
  after(() => t.close());

  /** Runs `body` with each image's decode refused as `refusal`. */
  async function refusing<T>(refusal: Error, body: () => Promise<T>): Promise<T> {
    const decoder = t.app.assets.decoder as { processImage: (...args: unknown[]) => Promise<unknown> };
    const real = decoder.processImage;
    decoder.processImage = () => Promise.reject(refusal);
    try {
      return await body();
    } finally {
      decoder.processImage = real;
    }
  }

  async function importAnswer(): Promise<{ status: number; body: string; retryAfter: string | undefined; roomId?: string }> {
    const fields = { playerPassword: "owlbear-druid-wand", dmName: "Importer" };
    const headers = { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify(fields)).toString("base64url") };
    const res = await t.client().request("POST", "/api/rooms/import", undefined, headers, backup);
    const retryAfter = res.headers["retry-after"];
    if (res.statusCode !== 201) return { status: res.statusCode, body: res.body, retryAfter: retryAfter === undefined ? undefined : String(retryAfter) };
    const roomId = res.json<{ roomId: string }>().roomId;
    t.track(roomId);
    return { status: 201, body: res.body, retryAfter: undefined, roomId };
  }

  const roomCount = async () => Number((await t.pool.query<{ n: string }>("select count(*) as n from rooms")).rows[0]!.n);
  const imagesOf = async (roomId: string | undefined) => Number((await t.pool.query<{ n: string }>("select count(*) as n from assets where room_id = $1", [roomId])).rows[0]!.n);

  test("one refused for memory a quieter server would give fails the import whole, answered busy to be asked again, and makes no room", async () => {
    const before = await roomCount();
    const answer = await refusing(new MemoryRefusal({ memoryBytes: restingJobBytes({ limitBytes }) - 1, limitBytes, source: "cgroup" }), importAnswer);
    assert.equal(answer.status, 503, answer.body);
    assert.deepEqual(JSON.parse(answer.body), { error: "busy" }, "nothing of the job's memory reaches the answer");
    assert.equal(answer.retryAfter, "10");
    assert.equal(await roomCount(), before, "no room was made");
  });

  test("one refused with as much as a server at rest gives a job is left out, since it would be refused at any load, and the room comes back", async () => {
    const answer = await refusing(new MemoryRefusal({ memoryBytes: restingJobBytes({ limitBytes }), limitBytes, source: "cgroup" }), importAnswer);
    assert.equal(answer.status, 201, answer.body);
    assert.equal(await imagesOf(answer.roomId), 0, "the image was left out");
  });

  test("one refused under a pod's limit with as much as a server at rest gets beside what the pod's other containers use is left out", async () => {
    // 848 MiB under a pod's 2,048 with 800 held by its other containers, less than the pod's whole limit would give a server at rest.
    const answer = await refusing(new MemoryRefusal({ memoryBytes: 848 * MiB, limitBytes: 2048 * MiB, capacityBytes: 1248 * MiB, source: "cgroup" }), importAnswer);
    assert.equal(answer.status, 201, answer.body);
    assert.equal(await imagesOf(answer.roomId), 0, "the image was left out");
  });

  test("one refused for memory under the machine's own limit, or with none read, is left out too", async () => {
    for (const job of [{ memoryBytes: 300 * MiB, limitBytes, source: "machine" as const }, undefined]) {
      const answer = await refusing(new MemoryRefusal(job), importAnswer);
      assert.equal(answer.status, 201, answer.body);
      assert.equal(await imagesOf(answer.roomId), 0);
    }
  });

  test("one past its format's limits is left out, and the room comes back without it", async () => {
    const answer = await refusing(new AssetError(422, "image_size", { extra: { format: "png", maxPixels: 100_000_000 } }), importAnswer);
    assert.equal(answer.status, 201, answer.body);
    assert.equal(await imagesOf(answer.roomId), 0, "the image was left out");
  });

  test("a busy decoder stops the import whole with its own wait, and the command line names the image it stopped at", async () => {
    const before = await roomCount();
    const answer = await refusing(new AssetError(503, "busy", { retryAfter: 5 }), importAnswer);
    assert.equal(answer.status, 503, answer.body);
    assert.equal(answer.retryAfter, "5");
    assert.equal(await roomCount(), before);
    // As scripts/admin.ts runs it, with the import's error in hand.
    const path = join(t.assetDir, "restored.zip");
    await writeFile(path, backup);
    const lines: string[] = [];
    const log = { info: () => undefined, debug: () => undefined, warn: (_fields: unknown, msg: string) => void lines.push(msg), error: () => undefined };
    const form = { playerPwHash: "unused", dmName: "Restorer", dmColor: "#cc3333", createdIp: null };
    const deps = { pool: t.pool, assets: t.app.assets, gateway: new DirectGateway(t.pool), log } as unknown as Parameters<typeof importRoom>[0];
    for (const [refusal, stopped] of [
      [new AssetError(503, "busy", { retryAfter: 5 }), undefined],
      [new MemoryRefusal({ memoryBytes: 100 * MiB, limitBytes, source: "cgroup" }), "import stopped: the server had too little memory free to read an image"],
    ] as const) {
      const err = await refusing(refusal, () => importRoom(deps, path, form)).then(
        () => assert.fail("stopped"),
        (e: unknown) => e,
      );
      assert.ok(err instanceof ImportBusy, String(err));
      assert.equal(err.entry, imageEntry);
      assert.equal(importStoppedText(err), `Import stopped at ${JSON.stringify(imageEntry)}: the server is short of memory, or was reading another image for too long. Run the import again when the server is quieter.`);
      if (stopped) assert.ok(lines.includes(stopped), lines.join("\n"));
    }
    assert.equal(await roomCount(), before, "the command line made no room either");
  });

  test("from the command line, one refused with as much as a server at rest gives beside the import's own process as measured is left out", async () => {
    const path = join(t.assetDir, "restored-beside.zip");
    await writeFile(path, backup);
    const log = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined };
    const form = { playerPwHash: "unused", dmName: "Restorer", dmColor: "#cc3333", createdIp: null };
    const deps = { pool: t.pool, assets: t.app.assets, gateway: new DirectGateway(t.pool), log } as unknown as Parameters<typeof importRoom>[0];
    // Its process grown to 150 MiB: 1,000 MiB is under the line a 56 MiB import would leave, and over this one's.
    const refusal = new MemoryRefusal({ memoryBytes: 1000 * MiB, limitBytes, source: "cgroup", processBytes: 150 * MiB });
    const room = await refusing(refusal, () => importRoom(deps, path, form));
    t.track(room.roomId);
    assert.equal(await imagesOf(room.roomId), 0, "the image was left out");
  });

  test("with nothing refused, the room comes back with its map, so the refusals above are what left it out", async () => {
    const answer = await importAnswer();
    assert.equal(answer.status, 201, answer.body);
    assert.equal(await imagesOf(answer.roomId), 1);
  });

  test("the line between them is what a server at rest leaves a job under the limit beside the import", () => {
    assert.equal(restingJobBytes({ limitBytes }), limitBytes - DECODER.restingBytes - DECODER.importBytes - DECODER.headroomBytes);
  });
});
