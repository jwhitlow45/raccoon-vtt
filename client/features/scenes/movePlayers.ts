import type { RoomState, Scene, SightTile } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { Pressed } from "../../state/press.ts";
import type { OnAnswer, OpRefusal, RoomActions } from "../../state/types.ts";
import type { ServerSound } from "../sound/engine/store.ts";
import type { Playlists, Sounds } from "../sound/panel/state.ts";
import { playersPlace } from "../floors/words.ts";
import { moveWarning } from "../vision/moveWarning.ts";
import { moveSoundOp, soundChanged, type Plays } from "./moveSound.ts";

/**
 * Moving the players to a scene, the one way every control does it
 * (docs/design/design-v1-qol.md 6): Move players here in a scene's three dots, and the DM
 * menu's Move players here and Show players <scene> (design-v1-qol.md 4, C2's move). A move that
 * may show players more or less than the DM expects asks first
 * (vision/moveWarning.ts). It names what it was pressed on, and a reveal
 * lifts the blackout in the same op, so the room takes both or neither
 * (docs/design/design-v1-one-roll-once.md 2). The scene's own sound
 * (moveSound.ts) follows once the room says that the move changed something.
 */

/** The words of a move the server has not answered yet, shown after the shared indicator's delay. */
export const MOVING_PLAYERS = "Moving players…";

/** Where the server's room has the players, whether they see black, what plays and which scenes it has, as a snapshot that settled a move holds them (RoomView.confirmed). */
export type ConfirmedRoom = { meta: { playerSceneId: string | null; view?: { blackout: boolean } }; playing?: Plays; scenes: Readonly<Record<string, Pick<Scene, "name" | "floor"> | undefined>> };

/**
 * What a move reads of the room: the scene the DM looks at, whose sight
 * the view holds, the sound the scene's own is built from, and the server's
 * room: what plays as the move goes out, and all of it when a snapshot
 * settled the move with its answer lost.
 */
export type MoveRoom = {
  viewingId: string | null;
  sight: Readonly<Record<string, SightTile | undefined>> | undefined;
  serverSound: ServerSound;
  playlists: Playlists;
  sounds: Sounds;
  confirmed(): ConfirmedRoom | null | undefined;
  serverNow(): number;
  /** What a move to the scene says it was pressed on: the room as the control was last drawn (state/press.ts useMoveExpect). */
  pressedOn(sceneId: string): Pressed;
  /**
   * Told of a move just before it goes out, and so before the view predicts
   * it. What it gives back is called once with the move's own end: whether
   * the server has the players on the scene. For the record of who still
   * needs a token there (arrival.ts movePressed).
   */
  pressed?(sceneId: string): (there: boolean) => void;
};

/** What a move asks the DM to confirm first, or null when it goes at once. */
export function moveQuestion(scene: Scene, room: Pick<MoveRoom, "viewingId" | "sight">): string | null {
  return moveWarning({ scene, viewing: scene.id === room.viewingId, sight: room.sight });
}

/**
 * How a move that went out ended. `refused` is the whole press: nobody was
 * moved, and a reveal's blackout stays on. The other two are a move whose
 * answer was lost, to a reconnect or to a resync such as the one a co-DM's
 * delete of the DM's scene sends, by its snapshot. `notMoved` has the
 * players elsewhere: `sceneGone` when the move's scene is no longer there,
 * and `playersOn` the name of the scene they are on. `notShown` has them on
 * a reveal's scene and still in the dark. `unknown` is a move dropped as too
 * old to send, which the store's toast says, or one with no snapshot to read.
 */
export type MoveAnswer = { t: "taken" } | { t: "refused"; refusal: OpRefusal | undefined } | { t: "notMoved"; sceneGone: boolean; playersOn: string | null } | { t: "notShown" } | { t: "unknown" };

/** A press's result: the question to ask, with nothing sent, or the move sent and its answer to come. */
export type MoveStep = { t: "ask"; warning: string } | { t: "sent"; answer: Promise<MoveAnswer> };

export type MoveOptions = {
  /** The DM said yes to the question, so the move goes whatever it would ask. */
  confirmed?: boolean;
  /** Show players <scene>: the move lifts the blackout too, one Undo for both. */
  reveal?: boolean;
  /** No toast for a refusal, for a caller that says it in place. */
  quiet?: boolean;
};

/**
 * One press of a move. Unconfirmed where the scene asks, it sends nothing
 * and answers the question. Otherwise it sends the move, and once the room
 * says that it changed something, the scene's own sound, which records no
 * undo step (shared/undoScope.ts). A move that found the players there is
 * somebody else's, whose sound or the music picked since stays. So does the
 * sound as anyone changed it since a move whose answer was lost, which can be
 * long ago.
 */
export function movePlayers(actions: Pick<RoomActions, "dispatch" | "newId">, scene: Scene, room: MoveRoom, opts: MoveOptions = {}): MoveStep {
  const warning = moveQuestion(scene, room);
  if (warning !== null && opts.confirmed !== true) return { t: "ask", warning };
  const pressed = room.pressedOn(scene.id);
  let resolve!: (answer: MoveAnswer) => void;
  const answer = new Promise<MoveAnswer>((r) => (resolve = r));
  const arrived = room.pressed?.(scene.id);
  const played = room.confirmed()?.playing;
  const onAnswer: OnAnswer = (a, refusal, unknown, taken) => {
    // The answer was lost to a reconnect, or to a resync: the server sends no refusal to a socket without a snapshot
    // (server/rooms/fanout.ts publishBatch). The store tells only once the snapshot that settled it is in, so where that has the players says.
    const end: MoveAnswer = a === "refused" ? { t: a, refusal } : a === "taken" ? { t: a } : unknown === "snapshot" ? lostMove(scene.id, opts.reveal === true, room.confirmed()) : { t: a };
    arrived?.(end.t === "taken" || end.t === "notShown");
    if (end.t === "taken" && !taken?.idle && !(a === "unknown" && soundChanged(played, room.confirmed()?.playing, room.sounds, room.serverNow()))) playSound();
    resolve(end);
  };
  const playSound = () => {
    const sound = moveSoundOp(scene, { serverSound: room.serverSound, playlists: room.playlists, sounds: room.sounds, newId: () => actions.newId() });
    if (sound) actions.dispatch(sound);
  };
  const move: ClientOp = { t: "room.setPlayerScene", sceneId: scene.id, ...(opts.reveal ? { lift: true as const } : {}), ...pressed };
  if (actions.dispatch(move, { onAnswer, ...(opts.quiet ? { quiet: true } : {}) }) === null) {
    arrived?.(false);
    resolve({ t: "refused", refusal: undefined });
  }
  return { t: "sent", answer };
}

/** What a snapshot that settled a move with its answer lost says of it: done, or not and why. Unknown without a snapshot to read. */
function lostMove(sceneId: string, reveal: boolean, confirmed: ConfirmedRoom | null | undefined): MoveAnswer {
  if (!confirmed) return { t: "unknown" };
  const on = confirmed.meta.playerSceneId;
  if (on === sceneId) return reveal && confirmed.meta.view?.blackout === true ? { t: "notShown" } : { t: "taken" };
  // The helper reads only a scene's name and its floor's name, which the narrower record holds. "Another floor" when they are on one of this scene's floors.
  const place = on === null ? "" : playersPlace({ scenes: confirmed.scenes as RoomState["scenes"] }, on, sceneId);
  return { t: "notMoved", sceneGone: confirmed.scenes[sceneId] === undefined, playersOn: place === "" ? null : place };
}

/** The scene a move this page sent is going to while the server has not answered, or null. */
export function movingPlayersTo(pending: readonly { op: ClientOp }[]): string | null {
  for (const p of pending) if (p.op.t === "room.setPlayerScene") return p.op.sceneId;
  return null;
}

/** The scene a reveal this page sent is going to while the server has not answered, or null. Its players see black until then. */
export function revealingPlayersTo(pending: readonly { op: ClientOp }[]): string | null {
  for (const p of pending) if (p.op.t === "room.setPlayerScene" && p.op.lift) return p.op.sceneId;
  return null;
}
