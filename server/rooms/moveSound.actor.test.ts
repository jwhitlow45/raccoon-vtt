import assert from "node:assert/strict";
import { describe, test, type TestContext } from "node:test";
import { FAR } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import type { Sound } from "#shared/sound.ts";
import { scene, token } from "#shared/testutil.ts";
import type { ActorOptions } from "./actor.ts";
import { scopeActor, scopeFixture, type ScopeClient } from "./undoScopeTesting.ts";

/**
 * A move of the players with the scene's own sound in it, as the room takes
 * it (docs/design/design-v1-two-at-once.md 3.2): with the sound, or without
 * it where the room can't take that, and stored as it was taken.
 */

const MIB = 1024 * 1024;
const TRACKS = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"];
const SOUND = { run: "run-tavern", seed: "seed-tavern" };
const move: Op = { t: "room.setPlayerScene", sceneId: "tavern", sound: SOUND };

async function table(t: TestContext, options: Partial<ActorOptions> = {}, edit: (state: RoomState) => void = () => {}) {
  const f = scopeFixture();
  const sound = (id: string, use: Sound["use"]): Sound => ({ id, rev: 0, name: id, assetId: `file-${id}`, ms: 120_000, use });
  f.state.sounds = Object.fromEntries([...TRACKS.map((id) => sound(id, "music")), sound("rain", "loop"), sound("song", "music")].map((s) => [s.id, s]));
  f.state.playlists = { list: { id: "list", rev: 0, name: "Tavern", sounds: TRACKS, repeat: "all", fade: 0 } };
  f.state.scenes.tavern = scene("tavern", { order: 1, sound: { music: { playlistId: "list", repeat: "all", fade: 0, shuffle: true }, loops: [{ soundId: "rain", volume: 40 }] } });
  edit(f.state);
  const h = await scopeActor(t, f.state, { roomSound: true, ...options });
  return { f, h, dm: await h.connect(f.dm), last: () => h.db.stored.at(-1), state: (): RoomState => h.actor.committed.state };
}
const moved = (r: { state: () => RoomState }) => [r.state().meta.playerSceneId, r.state().playing?.music?.run ?? null, Object.keys(r.state().playing?.loops ?? {}).length];
const answered = (event: Awaited<ReturnType<ScopeClient["apply"]>>) => event.rejects ?? null;

describe("a move that starts the scene's sound", () => {
  test("starts it in its own step, and a track another DM picks right after stays", async (t) => {
    const r = await table(t);
    const other = await r.h.connect(r.f.otherDm);
    const song: Op = { t: "music.play", run: "theirs", soundId: "song", order: ["song"], repeat: "all", fade: 0 };
    await Promise.all([r.dm.apply(move), other.apply(song)]);
    assert.deepEqual(moved(r), ["tavern", "theirs", 1], "the rain of the scene, and the other DM's song");
    await other.apply({ t: "music.stop" });
    await r.dm.restore();
    assert.deepEqual(moved(r), [r.f.sceneId, null, 1], "the Undo moves the players back and leaves the sound");
  });

  test("its seed reaches no page, the DM's own included", async (t) => {
    const r = await table(t);
    const [other, player] = [await r.h.connect(r.f.otherDm), await r.h.connect(r.f.player)];
    await r.dm.apply(move);
    await other.apply({ t: "log.chat", text: "done" });
    for (const page of [r.dm, other, player]) assert.equal(JSON.stringify(page.sent).includes(SOUND.seed), false);
    assert.equal(JSON.stringify(r.state()).includes(SOUND.seed), false, "nor the room");
    assert.ok(JSON.stringify(player.sent).includes(SOUND.run), "a player is sent the run");
    assert.equal(JSON.stringify(player.sent).includes('"order":["m'), false, "and not its order");
    assert.ok(JSON.stringify(r.h.db.stored).includes(SOUND.seed), "the stored change keeps it for replay");
  });

  test("is stored without it on a server whose sound is off, and in a room at its storage limit", async (t) => {
    const off = await table(t, { roomSound: false });
    assert.equal(answered(await off.dm.apply(move)), null);
    assert.deepEqual([moved(off), off.last()], [["tavern", null, 0], { t: "room.setPlayerScene", sceneId: "tavern" }]);
    const full = await table(t);
    full.h.actor.readOnly = true;
    assert.equal(answered(await full.dm.apply(move)), null);
    assert.deepEqual([moved(full), full.last()], [["tavern", null, 0], { t: "room.setPlayerScene", sceneId: "tavern" }]);
  });

  test("plays it beside a full scene and in a full room, past the DM's own lines, as the scene's sound sent alone does", async (t) => {
    const alone: Op = { t: "sound.scene", sceneId: "tavern", run: SOUND.run, order: TRACKS, onMove: true };
    for (const sizeLimits of [{ stateLimit: 1_000, sceneLimit: 64 * MIB }, { stateLimit: 64 * MIB, sceneLimit: 1_000 }]) {
      const r = await table(t, { sizeLimits });
      await r.dm.apply(move);
      const before = await table(t, { sizeLimits });
      for (const op of [{ t: "room.setPlayerScene", sceneId: "tavern" }, alone]) await before.dm.apply(op);
      assert.deepEqual([moved(r), moved(before)], [["tavern", SOUND.run, 1], ["tavern", SOUND.run, 1]], JSON.stringify(sizeLimits));
      assert.deepEqual(r.last(), move);
    }
  });

  test("is stored without it where the room holds no more at all, and is refused where the move itself is", async (t) => {
    const lines = { sizeLimits: { stateLimit: 64 * MIB, sceneLimit: 64 * MIB } };
    const r = await table(t, lines, (state) => {
      // Past the far line, which every room has, by the DM's notes on a scene of their own.
      for (let i = 0; i * 4_000 < FAR.roomBytes + MIB; i++) {
        const sceneId = `fill${Math.floor(i / 100)}`;
        state.scenes[sceneId] ??= scene(sceneId, { order: 10 + Math.floor(i / 100) });
        state.tokens[`n${i}`] = token(`n${i}`, { sceneId, notes: "n".repeat(4_000) });
      }
    });
    await r.dm.apply({ ...move, lift: true } as Op);
    assert.deepEqual([moved(r), r.last()], [["tavern", null, 0], { t: "room.setPlayerScene", sceneId: "tavern", lift: true }]);
    const event = await r.dm.send({ ...move, sceneId: "nowhere" } as Op);
    assert.equal(event.rejects?.[0]?.code, "gone");
  });

  test("to a scene that sets more of the room aside is refused past the DM's lines, with its sound or without", async (t) => {
    const r = await table(t, { sizeLimits: { stateLimit: 1_000, sceneLimit: 1_000 } }, (state) => {
      state.scenes.tavern = { ...state.scenes.tavern!, bounds: { w: 200, h: 200 }, fogEnabled: true, vision: { on: true, light: "dark" } };
    });
    for (const op of [move, { t: "room.setPlayerScene", sceneId: "tavern" }]) assert.equal((await r.dm.send(op)).rejects?.[0]?.code, "quota");
    assert.deepEqual(moved(r), [r.f.sceneId, null, 0]);
  });
});
