import type { Scene } from "#shared/model.ts";
import { stableStringify } from "#shared/project.ts";
import type { OpOf } from "#shared/protocol.ts";
import { musicAt, type MusicRun, type Playing } from "#shared/sound.ts";
import type { ServerSound } from "../sound/engine/store.ts";
import { sceneOrder, type Playlists, type Sounds } from "../sound/panel/state.ts";

/** What a scene's sound takes the place of: the music and the background sounds. Effects and the room's volumes stay as they are. */
export type Plays = Pick<Playing, "music" | "loops"> | null | undefined;

/** A run as somebody set it: all but the track it is on and the next, which it moves by itself. */
function asSet(music: MusicRun | null | undefined): unknown {
  if (!music) return null;
  const { index: _index, now: _now, next: _next, ...set } = music;
  return set;
}

/**
 * Whether somebody changed what plays between the two: started, stopped,
 * paused or changed the music or a background sound. Music that went on to
 * its next track, or had run to its end by `t`, the server's time of `now`,
 * did that by itself.
 */
export function soundChanged(was: Plays, now: Plays, sounds: Sounds, t: number): boolean {
  const ended = !now?.music && musicAt(was?.music ?? null, sounds, t) === null;
  return stableStringify([now?.loops ?? {}, asSet(now?.music)]) !== stableStringify([was?.loops ?? {}, ended ? null : asSet(was?.music)]);
}

/**
 * The scene's own sound, sent once a Move players changed something. It
 * plays only while the players are still there, so another DM's later move
 * leaves the room's sound alone (docs/design/design-v1-music.md
 * 4.6). None for a scene with no sound, and none once the server said its
 * sound switch is off: the server refuses a scene's sound that starts a
 * file then, and with nothing playing a silent one has nothing to stop
 * (MUS-R1-06). While the switch is not known yet, or its read failed, the
 * sound goes and the server decides, so a move made before /api/config
 * answers still plays the scene's sound.
 */
export function moveSoundOp(scene: Scene, input: { serverSound: ServerSound; playlists: Playlists; sounds: Sounds; newId: () => string; random?: () => number }): OpOf<"sound.scene"> | null {
  if (!scene.sound || input.serverSound === "off") return null;
  return { t: "sound.scene", sceneId: scene.id, run: input.newId(), order: sceneOrder(scene.sound, input.playlists, input.sounds, input.random), onMove: true };
}
