import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib from "node:zlib";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { FakeAuth, buildAssetApp, dropRooms, makeRoom, testConfig, testPool } from "./app.testutil.ts";

/**
 * The image decoder's child behind the upload route (decoder.ts): the
 * server's own process never loads libvips, a decoder killed in the middle
 * of an upload answers that upload as an image it could not read, never a
 * 500, and the queue goes on to the next. This file builds its PNGs by
 * hand, and imports nothing that loads sharp, so the check on the
 * process's shared objects sees only what the server itself loaded.
 */

let pool: pg.Pool;
let dir: string;
let auth: FakeAuth;
let app: FastifyInstance;
const rooms: string[] = [];

before(async () => {
  pool = await testPool();
  dir = await mkdtemp(join(tmpdir(), "rvtt-decoder-itest-"));
  auth = new FakeAuth();
  app = await buildAssetApp({ pool, config: testConfig(dir), auth });
});

after(async () => {
  await app.close();
  await dropRooms(pool, rooms);
  await pool.end();
  await rm(dir, { recursive: true, force: true });
});

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A grey PNG of one shade, every row filtered `none`, with a header that may claim more rows than it holds. */
function greyPng(width: number, height: number, rows = height): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  const row = Buffer.alloc(width + 1, 0x80);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: rows }, () => row)), { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let ip = 0;
function upload(roomId: string, who: { headers: Record<string, string> }, kind: string, body: Buffer) {
  ip++;
  return app.inject({
    method: "PUT",
    url: `/api/rooms/${roomId}/assets?kind=${kind}`,
    headers: { "content-type": "image/png", "cf-connecting-ip": `d-${process.pid}-${ip}`, ...who.headers },
    payload: body,
  });
}

async function room(): Promise<string> {
  const id = await makeRoom(pool);
  rooms.push(id);
  return id;
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("the decoder's child behind the upload route", () => {
  test("an upload is decoded in a child, and the server's own process never loads libvips", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    const before = app.assets.decoder.started;
    const res = await upload(roomId, player, "token", greyPng(700, 350));
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual([res.json().width, res.json().height], [512, 256]);
    assert.equal(app.assets.decoder.started, before + 1);
    const report = process.report.getReport() as { sharedObjects?: string[] };
    const loaded = (report.sharedObjects ?? []).filter((path) => /vips|sharp/i.test(path));
    assert.deepEqual(loaded, []);
  });

  test("a decoder killed during an upload answers 422 bad_image, never a 500, and the next upload is decoded", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const pending = upload(roomId, dm, "map", greyPng(6000, 6000));
    await until(() => app.assets.decoder.workingPid !== undefined);
    process.kill(app.assets.decoder.workingPid!, "SIGKILL");
    const res = await pending;
    assert.equal(res.statusCode, 422, res.body);
    assert.deepEqual(res.json(), { error: "bad_image" });
    assert.equal(app.assets.queue.size, 0);
    const next = await upload(roomId, dm, "token", greyPng(300, 300));
    assert.equal(next.statusCode, 200, next.body);
  });

  test("an image over its format's pixel limit answers 422 image_size with the format and its limit", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const res = await upload(roomId, dm, "map", greyPng(20_000, 20_000, 1));
    assert.equal(res.statusCode, 422, res.body);
    assert.deepEqual(res.json(), { error: "image_size", format: "png", maxPixels: 100_000_000 });
  });

  test("an AVIF answers 415 unsupported_avif from its first bytes, and no decoder starts", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    // An ftyp box naming AVIF, which is all the magic-byte check reads.
    const ftyp = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypavif"), Buffer.alloc(4), Buffer.from("mif1miaf")]);
    const started = app.assets.decoder.started;
    const res = await upload(roomId, dm, "map", Buffer.concat([ftyp, Buffer.from([0, 0, 0, 0x10]), Buffer.from("mdat"), Buffer.alloc(8)]));
    assert.equal(res.statusCode, 415, res.body);
    assert.deepEqual(res.json(), { error: "unsupported_avif" });
    assert.equal(app.assets.decoder.started, started);
  });

  test("a decode's directory left by a server that stopped mid-job is removed at the next start, and nothing else is", async () => {
    const tmp = join(dir, "tmp");
    await mkdir(join(tmp, "decode-stale"));
    await writeFile(join(tmp, "decode-stale", "vips-0-1.v"), "x");
    await writeFile(join(tmp, "kept-by-another"), "x");
    await app.assets.init();
    const names = await readdir(tmp);
    assert.ok(!names.includes("decode-stale"));
    assert.ok(names.includes("kept-by-another"));
    await rm(join(tmp, "kept-by-another"));
  });

  test("the uploads, the killed one's included, left no temporary file behind", async () => {
    const left = (await readdir(join(dir, "tmp"))).filter((name) => /^(intake|variant|decode)-/.test(name));
    assert.deepEqual(left, []);
  });
});
