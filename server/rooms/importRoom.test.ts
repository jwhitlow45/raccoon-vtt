import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import yauzl from "yauzl";
import yazl from "yazl";
import { HttpError } from "../auth/http.ts";
import { exploredReserve, FAR, LIMITS, NO_ROOM_TO_EXPLORE, SCENE_FULL, serializedBytes } from "#shared/limits.ts";
import { projectState } from "#shared/project.ts";
import { sightEntryMaxBytes } from "#shared/rules/vision.ts";
import { splitRefusal } from "#shared/rules/walls.ts";
import type { FreeWall, LogEntry, RoomState } from "#shared/model.ts";
import { apply, AT, room, scene, token, trap } from "#shared/testutil.ts";
import { sightPieces, tooManySightPieces } from "#shared/visionLimits.ts";
import { MANIFEST_VERSION, type ExportManifest, type ManifestAsset } from "./exportRoom.ts";
import { assertLinesNotAhead, assertWithinLimits, entryToFile, IMPORT_LIMITS, ImportBusy, importStoppedText, InflatedCounter, inflatedLimit, manifestGeometry, silenced, soundsLeftOut } from "./importRoom.ts";
import { MEMORY_CAP } from "./memorySize.ts";
import { lastLineSeq } from "./remap.ts";
import { numberingAdjust, projectionNumbering, SizeGuard } from "./sizeGuard.ts";
import { parseRoomState } from "./stateSchema.ts";

/** The guard at the far lines, which a file an import takes by them meets on its first ops. */
const FAR_GUARD = { stateLimit: FAR.roomBytes, sceneLimit: FAR.sceneBytes };

async function zipWith(name: string, data: Buffer): Promise<{ zip: yauzl.ZipFile; entry: yauzl.Entry }> {
  const out = new yazl.ZipFile();
  out.addBuffer(data, name);
  out.end();
  const chunks: Buffer[] = [];
  for await (const chunk of out.outputStream as AsyncIterable<Buffer>) chunks.push(chunk);
  const zip = await yauzl.fromBufferPromise(Buffer.concat(chunks));
  for await (const entry of zip.eachEntry()) return { zip, entry };
  throw new Error("empty zip");
}

describe("import entries", () => {
  test("an entry is written whole and hashed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rvtt-import-"));
    try {
      const data = Buffer.alloc(300_000, 7);
      const { zip, entry } = await zipWith("assets/a.webp", data);
      const digest = await entryToFile(zip, entry, join(dir, "a"), 1_000_000, new InflatedCounter());
      assert.deepEqual(digest, createHash("sha256").update(data).digest());
      assert.deepEqual(await readFile(join(dir, "a")), data);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a file that cannot be written is a refusal of this import, not a crash", async () => {
    const { zip, entry } = await zipWith("assets/a.webp", Buffer.alloc(300_000, 7));
    await assert.rejects(entryToFile(zip, entry, join(tmpdir(), "rvtt-no-such-dir", "a"), 1_000_000, new InflatedCounter()), { code: "ENOENT" });
  });

  test("an entry over its cap is refused as too large", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rvtt-import-"));
    try {
      const { zip, entry } = await zipWith("assets/a.webp", Buffer.alloc(300_000, 7));
      await assert.rejects(entryToFile(zip, entry, join(dir, "a"), 1_000, new InflatedCounter()), (err: unknown) => err instanceof HttpError && err.status === 413);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the inflated cap (docs/design/design-v1-animated-maps.md 6.3)", () => {
  test("is the room's quota plus room.json's and the manifest's caps, so a server's larger quota imports a full room", () => {
    const quota = 4 * 1024 * 1024 * 1024;
    assert.equal(inflatedLimit(quota), quota + IMPORT_LIMITS.roomJsonBytes + IMPORT_LIMITS.manifestBytes);
    const counter = new InflatedCounter(inflatedLimit(quota));
    counter.add(inflatedLimit(quota));
    assert.throws(() => counter.add(1), (err: unknown) => err instanceof HttpError && err.status === 413 && err.code === "import_too_large");
  });
});

describe("import limits", () => {
  const wall = (k: number): FreeWall => ({ id: `w${String(k).padStart(11, "0")}`, a: [10 + (k % 64) / 64, 10], b: [10 + ((k * 7) % 64) / 64, 11], f: { kind: "wall" } });
  const pile = (n: number) => {
    const base = room({ scenes: { s1: scene("s1") } });
    return apply(base, { t: "build.walls", sceneId: "s1", put: Array.from({ length: n }, (_, k) => wall(k)) });
  };

  test("a scene whose free walls split past the caps is refused, as an op making it would be", () => {
    assert.throws(
      () => assertWithinLimits(pile(300)),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === splitRefusal("pieces"),
    );
  });

  test("a scene within the caps passes", () => {
    assert.doesNotThrow(() => assertWithinLimits(pile(20)));
  });

  test("a room with more trap springings waiting than the room's cap is refused, as the reducer never keeps more", () => {
    const waiting = (perTrap: number[]) => {
      const state = room({ scenes: { s1: scene("s1") } });
      perTrap.forEach((count, i) => {
        const t = trap(`t${i}`);
        state.traps[t.id] = { ...t, rig: { ...t.rig!, due: Array.from({ length: count }, (_, k) => ({ id: `${i + 1}:${k}`, at: AT, how: "enter" as const, by: [], hits: [] })) } };
      });
      return state;
    };
    assert.doesNotThrow(() => assertWithinLimits(waiting([3, 3, 3, 1])));
    assert.throws(
      () => assertWithinLimits(waiting([3, 3, 3, 3])),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === `at most ${LIMITS.trapDuePerRoom} trap springings can wait for the DM at once`,
    );
  });

  test("a scene with more drawn edges than the cap is refused", () => {
    const drawn = (count: number) => {
      let state = room({ scenes: { s1: scene("s1", { bounds: { w: 200, h: 200 } }) } });
      const edges = Array.from({ length: count }, (_, k) => ({ key: `${1 + (k % 199)},${Math.floor(k / 199)},w`, feature: { kind: "wall" } as const }));
      for (let k = 0; k < edges.length; k += 500) state = apply(state, { t: "build.edge", sceneId: "s1", edges: edges.slice(k, k + 500) });
      return state;
    };
    assert.doesNotThrow(() => assertWithinLimits(drawn(LIMITS.drawnEdgesPerScene)));
    assert.throws(
      () => assertWithinLimits(drawn(LIMITS.drawnEdgesPerScene + 1)),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === `this scene can hold at most ${LIMITS.drawnEdgesPerScene.toLocaleString("en-US")} walls, doors, windows and No wall marks on the grid`,
    );
  });

  test("a scene with more doors and windows than the cap is refused", () => {
    const openings = (count: number) => {
      let state = room({ scenes: { s1: scene("s1", { bounds: { w: 100, h: 100 } }) } });
      const edges = Array.from({ length: count }, (_, k) => ({ key: `${1 + (k % 99)},${Math.floor(k / 99)},w`, feature: k % 2 ? ({ kind: "window" } as const) : ({ kind: "door", state: "locked", secret: true, discovered: false } as const) }));
      for (let k = 0; k < edges.length; k += 500) state = apply(state, { t: "build.edge", sceneId: "s1", edges: edges.slice(k, k + 500) });
      return state;
    };
    assert.doesNotThrow(() => assertWithinLimits(openings(LIMITS.doorsAndWindowsPerScene)));
    assert.throws(
      () => assertWithinLimits(openings(LIMITS.doorsAndWindowsPerScene + 1)),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === `this scene can hold at most ${LIMITS.doorsAndWindowsPerScene.toLocaleString("en-US")} doors and windows`,
    );
  });

  test("a scene with more pillars than the cap is refused", () => {
    const columns = (count: number) => {
      const base = room({ scenes: { s1: scene("s1", { bounds: { w: 100, h: 100 } }) } });
      const cells = Array.from({ length: count }, (_, k) => `${k % 100},${Math.floor(k / 100)}`);
      let state = base;
      for (let k = 0; k < cells.length; k += 2_000) state = apply(state, { t: "build.paint", sceneId: "s1", terrain: "pillar", cells: cells.slice(k, k + 2_000) });
      return state;
    };
    assert.doesNotThrow(() => assertWithinLimits(columns(LIMITS.pillarsPerScene)));
    assert.throws(
      () => assertWithinLimits(columns(LIMITS.pillarsPerScene + 1)),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === `this scene can hold at most ${LIMITS.pillarsPerScene.toLocaleString("en-US")} pillars`,
    );
  });
});

describe("a backup dated after this server's clock", () => {
  const now = Date.parse("2026-11-10T20:00:00.000Z");
  const lineAt = (ms: number) => lastLineSeq(room({ log: [{ id: `${ms}:0`, at: new Date(ms).toISOString(), kind: "chat", text: "last" }] as RoomState["log"] }));

  test("whose newest line leads the clock by 4 minutes is taken, and by 6 minutes is refused as dated ahead", () => {
    assert.doesNotThrow(() => assertLinesNotAhead(lineAt(now + 4 * 60_000), now));
    assert.throws(
      () => assertLinesNotAhead(lineAt(now + 6 * 60_000), now),
      (err: unknown) => err instanceof HttpError && err.status === 400 && err.code === "bad_room_json" && err.extra?.field === "state.log" && err.extra.reason === "ahead",
    );
  });

  test("a room numbered by a count from one is always taken", () => {
    assert.doesNotThrow(() => assertLinesNotAhead(lineAt(3_000), now));
  });
});

describe("a file's edited messages (shared/chatEdits.ts)", () => {
  const PROBLEM = "a message edit does not match its message";
  const chat = (id: string, more: Partial<LogEntry> = {}): LogEntry => ({ id, at: AT, kind: "chat", from: "p1", text: "hi", ...more });
  const whisper = (id: string, more: Partial<LogEntry> = {}): LogEntry => chat(id, { kind: "whisper", to: ["p2"], ...more });
  /** What the import says to a file with this log: null where it takes it. */
  const said = (...log: LogEntry[]): string | null => {
    const parsed = parseRoomState(JSON.parse(JSON.stringify(room({ log }))));
    return parsed.ok ? null : parsed.message;
  };

  test("an edit comes in beside its message, without it, and out of order in the file, a whisper's recipients in any order", () => {
    assert.equal(said(chat("1:0"), chat("2:0", { revises: "1:0" }), chat("3:0", { revises: "1:0" })), null);
    assert.equal(said(whisper("1:0", { to: ["p2", "dm1"] }), whisper("2:0", { to: ["dm1", "p2"], revises: "1:0" })), null);
    assert.equal(said(chat("2:0", { revises: "1:0" }), chat("1:0")), null);
    assert.equal(said(chat("2:0", { revises: "1:0" }), whisper("3:0", { revises: "1:0" })), null, "the room's log had dropped both messages");
  });

  test("an edit that is not its message's own is refused, naming its line", () => {
    const refused: [string, LogEntry[]][] = [
      ["another sender's message", [chat("1:0", { from: "p2" }), chat("2:0", { revises: "1:0" })]],
      ["a whisper's words made public", [whisper("1:0"), chat("2:0", { revises: "1:0" })]],
      ["a chat's as a whisper", [chat("1:0"), whisper("2:0", { revises: "1:0" })]],
      ["more recipients", [whisper("1:0"), whisper("2:0", { to: ["p2", "dm1"], revises: "1:0" })]],
      ["fewer recipients", [whisper("1:0", { to: ["p2", "dm1"] }), whisper("2:0", { revises: "1:0" })]],
      ["an edit of an edit", [chat("1:0"), chat("2:0", { revises: "1:0" }), chat("3:0", { revises: "2:0" })]],
      ["an edit of a chat for one reader", [chat("1:0", { to: ["p2"] }), chat("2:0", { revises: "1:0" })]],
      ["an edit of a chat for its sender alone", [chat("1:0", { to: ["p1"] }), chat("2:0", { revises: "1:0" })]],
      ["an edit of a chat numbered with the DM's lines", [chat("1:900000"), chat("2:0", { revises: "1:900000" })]],
      ["an edit of a whisper to nobody", [whisper("1:0", { to: [] }), whisper("2:0", { revises: "1:0" })]],
      ["an edit of an event", [{ id: "1:0", at: AT, kind: "event", from: "p1" }, chat("2:0", { revises: "1:0" })]],
      ["an edit for one reader, its message missing", [chat("2:0", { to: ["p2"], revises: "1:0" })]],
      ["an edit numbered with the DM's lines, its message missing", [chat("2:900000", { revises: "1:0" })]],
      ["an event that says it edits, its message missing", [{ id: "2:0", at: AT, kind: "event", revises: "1:0" }]],
      ["a whisper's edit to nobody, its message missing", [whisper("2:0", { to: [], revises: "1:0" })]],
      ["an edit of itself", [chat("2:0", { revises: "2:0" })]],
      ["an edit before its message", [chat("1:0", { revises: "2:0" }), chat("2:0")]],
      ["an edit of a missing line after it", [chat("1:0", { revises: "2:0" })]],
      ["an id two lines share, one of them private", [whisper("1:0"), chat("1:0"), chat("2:0", { revises: "1:0" })]],
    ];
    for (const [what, log] of refused) assert.equal(said(...log), `log.${log.findLastIndex((e) => e.revises !== undefined)}.revises: ${PROBLEM}`, what);
    assert.match(said(chat("2:0", { revises: "one" }))!, /^log\.0\.revises: /);
  });

  test("a chat for some readers still comes in, as before, while nothing edits it", () => {
    assert.equal(said(chat("1:0", { to: ["p2"] }), chat("2:900000"), chat("3:0")), null);
  });
});

describe("wave 4 import limits (docs/design/design-v1-maps-vision.md 2.4)", () => {
  test("a vision scene with more potential sight pieces than the cap is refused, and the same scene without vision passes", () => {
    const state = room({ scenes: { s1: scene("s1", { bounds: { w: 200, h: 200 } }), s2: scene("s2", { order: 1 }) } });
    for (let y = 0; y < 162; y += 2) {
      for (let x = 0; x < 200; x += 2) {
        const key = `s1:${Math.floor(x / 16)},${Math.floor(y / 16)}`;
        const chunk = (state.buildChunks[key] ??= { sceneId: "s1", cx: Math.floor(x / 16), cy: Math.floor(y / 16), rev: 0, cells: {}, edges: {} });
        chunk.edges[`${x},${y},n`] = { kind: "wall" };
      }
    }
    assert.doesNotThrow(() => assertWithinLimits(state));
    state.scenes.s1 = { ...state.scenes.s1!, vision: { on: true, light: "dark" } };
    assert.throws(
      () => assertWithinLimits(state),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === tooManySightPieces(sightPieces(state, "s1")),
    );
  });

  /**
   * A room the size guard measures at exactly `bytes`, its serialized bytes
   * with creature numbers at their widest (numberingAdjust), its player
   * scene a 200 x 200 vision scene. Tokens' long notes on four other scenes
   * pad it: the limits step never reads their length, which the protocol
   * bounds where ops arrive, and each scene's projection stays inside its
   * 3 MiB.
   */
  function roomOf(bytes: number): RoomState {
    const state = room({ scenes: { s1: scene("s1", { bounds: { w: 200, h: 200 }, fogEnabled: true, vision: { on: true, light: "dark" } }) } });
    const pads = [2, 3, 4, 5].map((i) => {
      state.scenes[`s${i}`] = scene(`s${i}`, { order: i - 1 });
      return (state.tokens[`pad${i}`] = token(`pad${i}`, { sceneId: `s${i}`, notes: "" }));
    });
    const room0 = serializedBytes(state) + numberingAdjust(state);
    for (const [i, pad] of pads.entries()) pad.notes = "x".repeat(Math.floor((bytes - room0) / 4) + (i === 0 ? (bytes - room0) % 4 : 0));
    assert.equal(serializedBytes(state) + numberingAdjust(state), bytes);
    return state;
  }

  test("each scene is checked as the ops on it will be, its sight and exploration reserved, so an import never holds a scene that refuses its first move", () => {
    const DM_VIEW = { memberId: "dm1", role: "dm" as const };
    const sceneLimit = FAR.sceneBytes;
    const sightReserve = 13 * 13 * sightEntryMaxBytes("s1");
    /** The player scene's DM projection, sight left out, padded by one token's notes to `bytes`. */
    const sceneOf = (bytes: number): RoomState => {
      const state = room({ scenes: { s1: scene("s1", { bounds: { w: 200, h: 200 }, fogEnabled: true, vision: { on: true, light: "dark" } }) } });
      const pad = token("pad", { sceneId: "s1", notes: "" });
      state.tokens.pad = pad;
      const measured = () => {
        const view = projectState({ ...state, sight: {} } as unknown as RoomState, DM_VIEW, { sceneId: "s1" });
        // Undo metadata has its own bound outside the scene quota.
        const { hpUndoLogIds: _undo, ...meta } = view.meta;
        // Creature numbers count at their widest beside the projection (numberingAdjust).
        return serializedBytes({ ...view, meta }) + projectionNumbering(state, "s1");
      };
      pad.notes = "x".repeat(bytes - measured());
      assert.equal(measured(), bytes);
      return state;
    };
    const explored = exploredReserve(sceneOf(100_000));
    const fits = sceneOf(sceneLimit - sightReserve - explored);
    assert.ok(serializedBytes(fits) < FAR.roomBytes);
    assert.doesNotThrow(() => assertWithinLimits(fits));
    // A player's first move there passes, and so does any op that leaves the scene as it is: what players' copies may hold
    // beyond the DM's (docs/design/design-v1-map-discovery.md 5.5) refuses only a DM's edit that grows it, as at the deploy.
    assert.deepEqual(new SizeGuard(FAR_GUARD).check(fits, ["s1"], 0, fits, "player"), { ok: true }, "the scene the import keeps takes its first move");
    assert.deepEqual(new SizeGuard(FAR_GUARD).check(fits, ["s1"], 0, fits), { ok: true }, "and an op that does not grow it");
    // A byte more, and the stored room still fits, but the scene's exploration does not: the DM reads what to do.
    const exploring = sceneOf(sceneLimit - sightReserve - explored + 1);
    assert.throws(
      () => assertWithinLimits(exploring),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === NO_ROOM_TO_EXPLORE,
    );
    assert.equal(new SizeGuard(FAR_GUARD).check(exploring, ["s1"], 0, undefined, "dm").ok, false, "every DM op on it would be refused");
    // Past its sight's reserve too, the scene is simply full.
    const full = sceneOf(sceneLimit - sightReserve + 1);
    assert.throws(
      () => assertWithinLimits(full),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === SCENE_FULL,
    );
    // Without vision there is nothing to reserve, and the same scene fits.
    full.scenes.s1 = { ...full.scenes.s1!, vision: { on: false, light: "dark" } };
    assert.doesNotThrow(() => assertWithinLimits(full));
  });

  test("a room whose player scene's explored layer could not grow to its full size is refused with the message for the DM", () => {
    const reserve = exploredReserve(roomOf(1_000_000));
    assert.ok(reserve > 100_000);
    // Players' memory of the scene is reserved at its cap beside it (docs/design/design-v1-map-discovery.md 5.5).
    assert.doesNotThrow(() => assertWithinLimits(roomOf(FAR.roomBytes - reserve - MEMORY_CAP)));
    const tight = roomOf(FAR.roomBytes - reserve + 1);
    assert.throws(
      () => assertWithinLimits(tight),
      (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === NO_ROOM_TO_EXPLORE,
    );
    // Vision off there, nothing is reserved.
    tight.scenes.s1 = { ...tight.scenes.s1!, vision: { on: false, light: "dark" } };
    assert.doesNotThrow(() => assertWithinLimits(tight));
  });
});

describe("pdf handout import caps (docs/design/design-v1-pdf-handouts.md 3.6)", () => {
  test("a room at its handout pages comes back: two entries a page beside room.json and assets.json, and every page in the manifest", () => {
    const pages = LIMITS.handoutPagesPerRoom;
    assert.ok(IMPORT_LIMITS.entries >= 2 * pages + 2, `${IMPORT_LIMITS.entries} entries`);
    assert.ok(IMPORT_LIMITS.assets >= pages, `${IMPORT_LIMITS.assets} assets`);
    // As an export writes each row (exportRoom.ts roomManifest), with more uploaders than one DM's devices make.
    const uuid = (i: number) => `0192f0aa-0000-7000-8000-${String(i).padStart(12, "0")}`;
    const asset = (i: number): ManifestAsset => ({
      id: uuid(i),
      sha256: createHash("sha256").update(String(i)).digest("hex"),
      kind: "handout",
      width: 2048,
      height: 2048,
      variants: ["full", "thumb"],
      uploaders: [uuid(900_000 + i), uuid(910_000 + i), uuid(920_000 + i)],
    });
    const manifest: ExportManifest = { formatVersion: MANIFEST_VERSION, assets: Array.from({ length: IMPORT_LIMITS.assets }, (_, i) => asset(i)) };
    const bytes = Buffer.byteLength(JSON.stringify(manifest));
    assert.ok(bytes <= IMPORT_LIMITS.manifestBytes, `a manifest of ${IMPORT_LIMITS.assets} handout pages is ${bytes} bytes`);
  });
});

describe("an import's sounds (docs/design/design-v1-music.md 6.7)", () => {
  const sound = (id: string) => ({ id, rev: 0, assetId: `00000000-0000-4000-8000-00000000000${id.length}`, ms: 60_000, use: "music" as const });
  const playing = { rev: 2, music: { run: "r", repeat: "all" as const, fade: 5 as const, now: { soundId: "a", at: 1 } }, loops: {}, effects: [], volume: { music: 80, effects: 80 } };

  test("the room starts silent, and a state with no singleton gains none", () => {
    assert.equal(silenced(room({ playing })).playing, null);
    assert.equal("playing" in silenced(room()), false);
    assert.deepEqual(silenced(room({ playing })).log, room().log);
  });

  test("counts the file's sounds the stored room does not hold", () => {
    const file = room({ sounds: { a: sound("a"), bb: sound("bb"), ccc: sound("ccc") } });
    assert.equal(soundsLeftOut(file, room({ sounds: { a: sound("a") } })), 2);
    assert.equal(soundsLeftOut(file, room({ sounds: {} })), 3);
    assert.equal(soundsLeftOut(file, file), 0);
    assert.equal(soundsLeftOut(room(), room()), 0);
  });
});

describe("a backup's video geometry before its entry is read (docs/design/design-v1-video-turns.md 9, stage 1)", () => {
  test("only a shape this build writes passes: absent is plain, and anything else skips the video unread", () => {
    assert.deepEqual(manifestGeometry(undefined), {});
    assert.deepEqual(manifestGeometry({}), {});
    assert.deepEqual(manifestGeometry({ displayWidthPx: 853, mirror: true, turn: 90 }), { turn: 90, mirror: true, displayWidthPx: 853 });
    assert.deepEqual(manifestGeometry({ displayWidthPx: 256 }), { displayWidthPx: 256 });
    assert.deepEqual(manifestGeometry({ displayWidthPx: 4096 }), { displayWidthPx: 4096 });
    for (const bad of [null, [], "turn 90", { turn: 45 }, { turn: 0 }, { turn: "90" }, { mirror: false }, { mirror: 1 }, { displayWidthPx: 0 }, { displayWidthPx: 255 }, { displayWidthPx: 4097 }, { displayWidthPx: 853.5 }, { turn: 90, note: "x" }]) {
      assert.equal(manifestGeometry(bad), undefined, JSON.stringify(bad));
    }
  });
});

describe("an import stopped at an image", () => {
  test("is busy to the site, and names the image on the command line in printable text, since the name comes from the file: JSON escapes a control character, and a bidi control is escaped after", () => {
    const stopped = new ImportBusy("assets/map\u0007\u202e.png", null);
    assert.deepEqual([stopped.status, stopped.code, stopped.retryAfter, stopped.extra], [503, "busy", 10, undefined]);
    assert.equal(
      importStoppedText(stopped),
      'Import stopped at "assets/map\\u0007\\u{202e}.png": the server is short of memory, or was reading another image for too long. Run the import again when the server is quieter.',
    );
  });
});
