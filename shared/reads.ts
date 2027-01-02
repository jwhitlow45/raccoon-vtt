import { doorChunk, keys, readEntity, type EntityKey } from "./keys.ts";
import type { RoomState, Viewer } from "./model.ts";
import type { ActorTarget, DurationInput, Op } from "./protocol.ts";
import type { ProjectedState } from "./project.ts";
import type { QueueEdit } from "./sound.ts";
import { moveGroups } from "./rules/attach.ts";
import { stepsTakenBack } from "./reducer/encounter.ts";
import { nextTurn } from "./rules/initiative.ts";
import { ownEntry } from "./records.ts";
import { floorsOf, openFloor, sameScene, startFloor } from "./rules/floors.ts";

/**
 * What an op reads (design 7.4), so the client knows whether its redacted
 * view can replay the op optimistically. A read names an entity key and the
 * fields the op needs on it. A "complete" read names a collection the op
 * scans, which only a DM viewing the right scene holds in full.
 */
export type Read = { key: EntityKey; fields?: string[] };

export type Collection =
  /** The encounter and every creature its rows point at. */
  | "encounter"
  /** Everything on one scene: tokens, templates, drawings, chunks, fog. */
  | `scene:${string}`
  /** Every token of every scene. */
  | "tokens"
  /** Every pin of every scene. */
  | "pins"
  /** Every roll request, which only a DM's view holds whole. */
  | "rolls"
  /** The scene list. */
  | "scenes";

export type Reads = { never: true } | { keys: Read[]; complete: Collection[] };

const NEVER: Reads = { never: true };

function of(keys_: Read[], complete: Collection[] = []): Reads {
  return { keys: keys_, complete };
}

/** The entity that holds a target's actor, with the fields the op needs on it. */
function holderRead(state: RoomState, target: ActorTarget, fields: string[]): Read {
  if ("characterId" in target) return { key: keys.character(target.characterId), fields: fields.map((f) => `actor.${f}`) };
  const token = ownEntry(state.tokens, target.tokenId);
  if (token && "ref" in token.actor) return { key: keys.character(token.actor.ref), fields: fields.map((f) => `actor.${f}`) };
  return { key: keys.token(target.tokenId), fields: fields.map((f) => `actor.inline.${f}`) };
}

/**
 * A "save ends" request's creature, whose effect a pass removes and a close
 * settles (docs/design/design-v1-roll-request.md 7.5): an answer or a close of such
 * a request reads its effects, so a DM's view that lacks the creature, a
 * token on a scene the DM is not viewing, waits for the server.
 */
function endsReads(state: RoomState, rollIds: readonly string[]): Read[] {
  const out: Read[] = [];
  for (const id of rollIds) {
    const request = ownEntry(state.rolls, id);
    const target = request?.ends ? request.targets[0] : undefined;
    if (target) out.push(holderRead(state, target.tokenId !== undefined ? { tokenId: target.tokenId } : { characterId: target.characterId! }, ["effects"]));
  }
  return out;
}

/**
 * The room's clock as a read, only where the view holds one: `satisfies`
 * fails on any read key that is null, so a rest or a fight's end in a room
 * without a clock, or by a player the DM hides it from, still predicts
 * (docs/design/design-v1-calendar.md 6.3, CAL-1).
 */
function clockRead(state: RoomState): Read[] {
  return state.clock ? [{ key: keys.clock }] : [];
}

/**
 * What a duration reads besides its creature's effects: the token or
 * character it counts the turns of, or for a time span the clock it counts,
 * where the view holds one (docs/design/design-v1-calendar-c2c3.md 4.3). A
 * span with no clock in view is refused by the reducer alike on every
 * device, so it still predicts.
 */
function durationReads(state: RoomState, duration: DurationInput | undefined): Read[] {
  if (!duration) return [];
  if (duration.mode === "span") return clockRead(state);
  const of_ = duration.of;
  if ("tokenId" in of_) return [{ key: keys.token(of_.tokenId) }];
  if ("characterId" in of_) return [{ key: keys.character(of_.characterId) }];
  return [];
}

/**
 * What plays now as a read, only where the view holds it, as the clock's:
 * a room that has never played anything has no `playing`, and the DM's
 * first play still predicts (docs/design/design-v1-music.md 6.3).
 */
function playingRead(state: RoomState): Read[] {
  return state.playing ? [{ key: keys.playing }] : [];
}

/** The library's sounds a run plays: its order, which the schedule reads for each track's length. */
function runReads(state: RoomState): Read[] {
  const music = state.playing?.music;
  return [...playingRead(state), ...(music?.order ?? []).map((id) => ({ key: keys.sound(id) }))];
}

/** What a scene's sound reads beside the scene: what plays, and the playlist its music names, whose tracks the op or the room puts in order. */
function sceneMusicReads(state: RoomState, sceneId: string): Read[] {
  const playlistId = ownEntry(state.scenes, sceneId)?.sound?.music?.playlistId;
  return [...runReads(state), ...(playlistId !== undefined ? [{ key: keys.playlist(playlistId) }] : [])];
}

/**
 * The sounds a queue edit names, which it checks are music, and for
 * Shuffle off the run's playlist, whose order it puts back
 * (docs/design/design-v1-music-player.md 6.3). The playlist only while the
 * view holds it: a DM's view holds every playlist, so one it lacks is
 * deleted, and the edit then changes only the flag, which still predicts.
 */
function queueEditReads(state: RoomState, edit: QueueEdit): Read[] {
  switch (edit.t) {
    case "next":
    case "add":
      return edit.soundIds.map((id) => ({ key: keys.sound(id) }));
    case "move":
      return [{ key: keys.sound(edit.soundId) }, ...(typeof edit.to === "object" ? [{ key: keys.sound(edit.to.before) }] : [])];
    case "remove":
      return [{ key: keys.sound(edit.soundId) }];
    case "shuffle":
      return [];
    case "unshuffle": {
      const playlistId = state.playing?.music?.playlistId;
      return playlistId !== undefined && ownEntry(state.playlists, playlistId) ? [{ key: keys.playlist(playlistId) }] : [];
    }
  }
}

/** The playlists and scenes a sound's change of use or delete edits, which a DM's view holds whole. */
function namingSound(state: RoomState, soundId: string): Read[] {
  const out: Read[] = [];
  for (const [id, playlist] of Object.entries(state.playlists ?? {})) if (playlist.sounds.includes(soundId)) out.push({ key: keys.playlist(id) });
  for (const [id, scene] of Object.entries(state.scenes)) {
    const sound = scene.sound;
    if (sound && (sound.music?.soundId === soundId || sound.loops.some((l) => l.soundId === soundId))) out.push({ key: keys.scene(id) });
  }
  return out;
}

/**
 * The ops that can change which turn runs: the active row, where and when
 * that turn began, the fight's start, or the id or presence of any
 * creature's turn record. The server numbers each turn, so a device that
 * showed such an op before its answer would key its cards, and send its
 * record actions, on a number the server never gave. No device predicts
 * them, and while one waits the actions that send a turn's record wait
 * with it (`holdsTurn`). shared/reads.turnOps.prop.test.ts holds the list
 * to the reducer.
 */
export const TURN_OPS: ReadonlySet<Op["t"]> = new Set<Op["t"]>([
  "encounter.start",
  "encounter.end",
  "encounter.next",
  "encounter.prev",
  "encounter.remove",
  "token.delete",
  "token.deleteMany",
  "scene.delete",
  "character.delete",
  "token.update",
  "undo",
  "redo",
]);

/**
 * Whether this op, in this room, can change which turn runs. A delete
 * removes rows only from a fight, and a token change only when it changes
 * what a companion is, so outside those they still show at once.
 */
export function holdsTurn(op: Op, state: { readonly encounter?: object | null }): boolean {
  if (!TURN_OPS.has(op.t)) return false;
  switch (op.t) {
    case "token.delete":
    case "token.deleteMany":
    case "scene.delete":
    case "character.delete":
      return !!state.encounter;
    case "token.update":
      return !!state.encounter && op.patch.companion !== undefined;
    default:
      return true;
  }
}

export function reads(op: Op, state: RoomState): Reads {
  return holdsTurn(op, state) ? NEVER : opReads(op, state);
}

/**
 * What an op reads, before the turn's hold. A waiting op marks the keys
 * it touches busy (client/state/store.ts), held or not.
 */
export function opReads(op: Op, state: RoomState): Reads {
  switch (op.t) {
    case "undo":
    case "redo":
    case "sys.memberJoin":
    case "sys.memberSetKind":
    case "sys.memberRemove":
    case "sys.restore":
    case "sys.explore":
    case "sys.remember":
    case "sys.meet":
    case "sys.rideEnd":
    case "sys.share":
    case "sys.shed":
    // Who sees for themselves joins with each player's layer, which only the server holds (docs/design/design-v1-per-player-vision.md 6.1).
    case "vision.holders":
    // The server rolls (docs/design/design-v1-dice.md 4.5), so no client predicts a roll. It waits for the `ev`.
    case "sys.dice":
    case "dice.roll":
    case "roll.dice":
    case "actor.deathRoll":
    case "actor.rechargeRoll":
    case "actor.hitDieRoll":
    // An ask reads its damage roll's lines from the log, which only the server holds whole (docs/design/design-v1-player-save-spell.md 5.6).
    case "cast.ask":
      return NEVER;

    case "room.update":
    case "view.follow":
    case "view.blackout":
      return of([{ key: keys.meta }]);
    case "room.setPlayerScene":
      return of([{ key: keys.meta }, { key: keys.scene(op.sceneId) }, ...(op.sound ? sceneMusicReads(state, op.sceneId) : [])]);
    case "member.update":
      return of([{ key: keys.member(op.memberId) }]);

    case "scene.create":
      return of([], ["scenes"]);
    case "scene.update":
    case "scene.setMap":
    case "scene.setGrid":
    case "scene.setPhase":
      return of([{ key: keys.scene(op.sceneId) }]);
    // A copy's derived ids are checked against every entity of the room,
    // which no client holds, and the DM waits for the server's answer anyway
    // ("Duplicating…").
    case "scene.duplicate":
      return NEVER;
    case "scene.delete":
      return of([{ key: keys.scene(op.sceneId) }], ["scenes", `scene:${op.sceneId}`, "encounter"]);
    case "scene.reorder":
      return of(op.order.map((id) => ({ key: keys.scene(id) })), ["scenes"]);
    case "floor.order":
      return of(op.floors.map((id) => ({ key: keys.scene(id) })), ["scenes"]);
    case "floor.open":
      return of([{ key: keys.scene(op.sceneId) }, { key: keys.opened(op.sceneId) }]);
    // Stairs read both floors' walls, ground, traps and ends, which a DM's view of their scene holds whole (docs/design/design-v1-floors.md phase 2, 3).
    case "floorLink.put":
      return of([{ key: keys.scene(op.link.sceneId) }, { key: keys.scene(op.link.to) }], [`scene:${op.link.sceneId}`, `scene:${op.link.to}`]);
    case "floorLink.update":
    case "floorLink.delete":
      return of(pairReads(state, op.linkId));

    case "token.create": {
      // A companion's checks read its character's tokens and the walls, and a player's writes the DM's line, so its
      // form waits for the server (docs/design/design-v1-combat-flow.md 4.6).
      if (op.token.companion) return NEVER;
      const r: Read[] = [{ key: keys.scene(op.token.sceneId) }];
      if ("ref" in op.token.actor) r.push({ key: keys.character(op.token.actor.ref) });
      const numbered = op.token.kind === "npc" || op.token.kind === "monster";
      return of(r, numbered ? [`scene:${op.token.sceneId}`] : []);
    }
    case "token.update": {
      // Changing what a companion is may remove rows, rewrite the history and bind durations over every actor.
      if (op.patch.companion !== undefined) return NEVER;
      // Its Reaction alone reads its `companion` field, so a device that holds the token predicts the switch at once.
      const r: Read[] = [{ key: keys.token(op.tokenId), ...(op.patch.companionReaction !== undefined ? { fields: ["companion"] } : {}) }];
      if (op.patch.sceneId !== undefined) r.push({ key: keys.scene(op.patch.sceneId) });
      if (op.patch.actor) r.push(holderRead(state, { tokenId: op.tokenId }, op.patch.actor.hp ? ["hp", "life"] : ["life"]));
      // A companion's block link reads the block's character, which the DM's and the owners' views hold (docs/design/design-v1-companion-stat-blocks.md 4.4).
      if (op.patch.actor?.blockId) r.push({ key: keys.companionBlock(op.patch.actor.blockId), fields: ["characterId"] });
      if (op.fromPage) {
        const token = ownEntry(state.tokens, op.tokenId);
        if (token && "ref" in token.actor) r.push({ key: keys.character(token.actor.ref) });
      }
      return of(r);
    }
    // A companion's deletion rewrites the fight's history (docs/design/design-v1-combat-flow.md 3.6.8).
    case "token.delete": {
      const token = ownEntry(state.tokens, op.tokenId);
      return of([{ key: keys.token(op.tokenId) }, { key: keys.encounterHistory }], token ? [`scene:${token.sceneId}`, "encounter"] : ["encounter"]);
    }
    // A holder's move reads its group as the viewer's copy holds it (docs/design/design-v1-attach.md 8.4). A visible token that
    // rides a holder the viewer cannot see moves only in the server's answer.
    case "token.move":
      return of(groupReads(state, [op.tokenId]));
    case "token.moveMany":
      return of(groupReads(state, op.moves.map((m) => m.tokenId)));
    // The two tokens and what the carried one carries. A controlled ride in a fight changes the order, which a player's
    // renumbered copy cannot predict, so it reads the encounter whole.
    case "token.attach":
      return of([...groupReads(state, [op.tokenId]), { key: keys.token(op.to) }], op.steer && state.encounter ? ["encounter"] : []);
    case "token.detach": {
      const link = ownEntry(state.tokens, op.tokenId)?.attached;
      return of([...groupReads(state, [op.tokenId]), ...(link ? [{ key: keys.token(link.to) }] : [])], link?.steer && state.encounter ? ["encounter"] : []);
    }
    case "token.countLeg":
      return of([{ key: keys.token(op.tokenId), fields: ["path"] }, { key: keys.encounter }]);
    case "token.climb":
      return climbReads(state, op.tokenId, op.linkId);

    case "actor.hp":
      // Even an owner's projection can omit a defense from a hidden effect or room monster.
      if (op.change.kind === "damage" && op.change.parts !== undefined) return NEVER;
      return of([holderRead(state, op.target, ["hp", "life", "effects"])]);
    case "actor.damageMany":
      return of(op.hits.map((hit) => holderRead(state, hit.target, ["hp", "life", "effects"])));
    case "actor.outcome": {
      // Lifecycle admission and its timestamp come from the committed server envelope.
      if (op.page !== undefined || op.recharge !== undefined) return NEVER;
      if (op.targets.some((item) => item.damage !== undefined)) return NEVER;
      const r: Read[] = [];
      for (const item of op.targets) {
        r.push(holderRead(state, item.target, ["hp", "life", "effects", "legendary", "deathSaves"]));
        for (const effect of item.effects ?? []) r.push(...durationReads(state, effect.duration));
      }
      if (op.cast !== undefined) r.push({ key: keys.cast(op.cast) });
      const trap = op.trap;
      if (trap !== undefined) {
        r.push({ key: keys.trap(trap.trapId) });
        // What stays on a trap's occurrence reads every creature it names, as a fall card's does, so a copy without one waits for the server.
        if (trap.tokenIds !== undefined) {
          const due = ownEntry(state.traps, trap.trapId)?.rig?.due?.find((d) => d.id === trap.due);
          r.push(...(due?.hits ?? []).map((id) => ({ key: keys.token(id) })));
        }
      }
      // What stays on a fall card reads every creature it names, so a copy without one, on another scene, waits for the server.
      if (op.fall !== undefined) {
        const card = ownEntry(state.falls, op.fall.fallId);
        r.push({ key: keys.fall(op.fall.fallId) }, ...[card?.tokenId, ...(card?.riders ?? [])].flatMap((id) => (id === undefined ? [] : [{ key: keys.token(id) }])));
      }
      return of(r);
    }
    case "actor.deathSave":
      return of([holderRead(state, op.target, ["deathSaves", "life"])]);
    // A use reads only its creature's counts, which its owners' views hold whole (docs/design/design-v1-combat-controls.md 2.2). A prompt reads
    // the turn that runs, and Regeneration's heal writes a line whose take back reads the fight, so it waits for the server.
    case "actor.use":
      return op.use.kind === "regenerate" ? NEVER : of([holderRead(state, op.target, ["life"])]);
    case "actor.prompt":
      return of([holderRead(state, op.target, ["turnRecord"]), { key: keys.encounter }]);
    case "actor.life":
      return of([holderRead(state, op.target, ["hp", "life", "effects"])]);
    // A Long Rest stamps its character by the clock, read only where the view holds one (docs/design/design-v1-calendar.md 6.3).
    case "actor.rest":
      return of([holderRead(state, op.target, ["hp", "life", "effects"]), ...clockRead(state)]);
    case "actor.effect.add":
    case "actor.effect.update": {
      const duration = op.t === "actor.effect.add" ? op.effect.duration : op.patch.duration;
      return of([holderRead(state, op.target, ["effects"]), ...durationReads(state, duration ?? undefined)]);
    }
    case "actor.effect.remove":
      return of([holderRead(state, op.target, ["effects"])]);
    case "actor.checkPass":
      return of([{ key: keys.log(op.check) }]);
    // A request linked to the occurrence refuses it, and a DM's view holds every request.
    case "actor.saveDue":
      return of([holderRead(state, op.target, ["effects"])], ["rolls"]);

    case "character.create":
      return of([]);
    // New owners reach the character's companions on every scene, which only a one-scene room viewed whole holds.
    case "character.update":
      return of([{ key: keys.character(op.characterId), fields: op.patch.actor?.hp ? ["actor.hp", "actor.life"] : [] }, ...(op.fromToken !== undefined ? [{ key: keys.token(op.fromToken) }] : [])], op.patch.ownerIds !== undefined ? ["tokens"] : []);
    case "character.delete":
      return of([{ key: keys.character(op.characterId) }, { key: keys.encounterHistory }], ["tokens", "encounter"]);

    // A DM's view always holds every monster and SRD image, whatever scene it shows.
    case "monster.create":
    case "monster.setSrdImage":
      return of([]);
    case "monster.update":
    case "monster.delete":
      return of([{ key: keys.monster(op.monsterId) }]);
    // A companion's stat blocks (docs/design/design-v1-companion-stat-blocks.md 4.4). The DM's and the character's owners'
    // views hold the character and its blocks, so both predict a save at once.
    case "companionBlock.create":
      return of([{ key: keys.character(op.block.characterId) }]);
    case "companionBlock.update":
    case "companionBlock.delete":
      return of([{ key: keys.companionBlock(op.blockId) }]);
    // Saved encounters too.
    case "savedEncounter.create":
      return of([]);
    case "savedEncounter.update":
    case "savedEncounter.delete":
      return of([{ key: keys.savedEncounter(op.encounterId) }]);

    case "template.create": {
      const r: Read[] = [{ key: keys.scene(op.template.sceneId) }];
      if (op.template.attachedTo !== undefined) r.push({ key: keys.token(op.template.attachedTo) });
      if (op.template.casterId !== undefined) r.push({ key: keys.token(op.template.casterId) });
      return of(r);
    }
    case "template.update": {
      const r: Read[] = [{ key: keys.template(op.templateId) }];
      if (op.patch.attachedTo) r.push({ key: keys.token(op.patch.attachedTo) });
      if (op.patch.casterId) r.push({ key: keys.token(op.patch.casterId) });
      return of(r);
    }
    case "template.delete":
      return of([{ key: keys.template(op.templateId) }]);

    case "drawing.create":
      return of([{ key: keys.scene(op.drawing.sceneId) }]);
    case "drawing.delete":
      return of([{ key: keys.drawing(op.drawingId) }]);
    case "drawing.clear":
      return of([{ key: keys.scene(op.sceneId) }], op.scope === "all" ? [`scene:${op.sceneId}`] : []);

    case "fog.draft":
    case "fog.publish":
    case "fog.discard":
    case "fog.live":
    case "fog.reset":
    case "build.paint":
    case "build.erase":
    case "build.rect":
    case "build.poly":
    case "build.edge":
    case "build.label":
    case "build.clear":
    case "build.walls":
    case "build.stamps":
    case "build.lights":
    case "build.stairs":
    case "build.rough":
    case "build.ask":
      return of([{ key: keys.scene(op.sceneId) }], [`scene:${op.sceneId}`]);
    // A height paint lifts the tokens standing there, so it reads the whole scene, as erase does.
    case "build.height":
      return of([{ key: keys.scene(op.sceneId) }], [`scene:${op.sceneId}`]);
    // A player opens a door their own view shows, so the door swings at once.
    case "door.set": {
      const { cx, cy } = doorChunk(op.door);
      return of([{ key: keys.scene(op.sceneId) }, { key: keys.chunk(op.sceneId, cx, cy) }]);
    }

    case "encounter.start":
    case "encounter.add": {
      const r: Read[] = [];
      for (const entry of op.entries) {
        if (entry.tokenId !== undefined) r.push({ key: keys.token(entry.tokenId) });
        if (entry.characterId !== undefined) r.push({ key: keys.character(entry.characterId) });
      }
      return of(r, ["encounter"]);
    }
    // A fight's end adds its rounds to the clock, read only where the view holds one (docs/design/design-v1-calendar.md 6.3).
    case "encounter.end":
      return of(clockRead(state), ["encounter"]);
    case "encounter.remove":
    case "encounter.setValue":
    case "encounter.setValues":
    case "encounter.reorder":
    case "encounter.update":
      return of([], ["encounter"]);
    case "encounter.next":
      return of([], ["encounter", ...companionScene(state)]);
    case "encounter.prev": {
      // Every step it takes back, which is more than one when the turn it would resume has left the fight.
      const steps = state.encounter ? stepsTakenBack(state.encounter, state.encounterHistory ?? [], true) : [];
      const saved = steps.flatMap((s) => s.companionReactions ?? []);
      return of([{ key: keys.encounterHistory }, ...saved.map((id) => ({ key: keys.token(id) }))], ["encounter"]);
    }

    // The room's clock (docs/design/design-v1-calendar.md 6.3): a start reads nothing, so it predicts at once, and the other
    // ops read the clock and the fight its time counts, where the view holds one.
    case "clock.start":
      return of([]);

    // Synced music and sound (docs/design/design-v1-music.md 6.3): playback reads what plays and the sounds it names, a play
    // its playlist, a scene's sound its scene and the meta. A sound's update and delete read what plays (the first to
    // refuse, the second to edit the effect lists) and what they edit. A playlist's delete reads its scenes, never `playing`.
    // The server's tick is its own.
    case "sys.sound":
      return NEVER;
    case "sound.create":
      return of([]);
    case "sound.update":
    case "sound.delete":
      return of([{ key: keys.sound(op.id) }, ...playingRead(state), ...namingSound(state, op.id)], ["scenes"]);
    case "playlist.create":
      return of(op.sounds.map((id) => ({ key: keys.sound(id) })));
    case "playlist.update":
      return of([{ key: keys.playlist(op.id) }, ...(op.sounds ?? []).map((id) => ({ key: keys.sound(id) }))]);
    case "playlist.delete":
      return of(
        [{ key: keys.playlist(op.id) }, ...Object.entries(state.scenes).filter(([, scene]) => scene.sound?.music?.playlistId === op.id).map(([id]) => ({ key: keys.scene(id) }))],
        ["scenes"],
      );
    case "playlist.add":
      return of([{ key: keys.playlist(op.id) }, { key: keys.sound(op.soundId) }]);
    case "music.play":
      return of([...runReads(state), ...(op.playlistId !== undefined ? [{ key: keys.playlist(op.playlistId) }] : []), ...op.order.map((id) => ({ key: keys.sound(id) }))]);
    case "music.queue":
      return of([...runReads(state), ...queueEditReads(state, op.edit)]);
    case "music.jump":
      return of([...runReads(state), { key: keys.sound(op.soundId) }]);
    case "music.pause":
    case "music.resume":
    case "music.skip":
    case "music.stop":
    case "music.set":
      return of(runReads(state));
    case "loop.start":
      return of([...playingRead(state), { key: keys.sound(op.soundId) }]);
    case "loop.set":
    case "loop.stop":
    case "sound.mix":
    case "sound.stopAll":
      return of(playingRead(state));
    case "effect.fire":
      return of([...playingRead(state), { key: keys.meta }, ...(op.soundId !== undefined ? [{ key: keys.sound(op.soundId) }] : [])]);
    case "sound.scene":
      return of([{ key: keys.scene(op.sceneId) }, { key: keys.meta }, ...sceneMusicReads(state, op.sceneId), ...op.order.map((id) => ({ key: keys.sound(id) }))]);
    case "clock.stop":
    case "clock.update":
    case "clock.set":
    case "clock.advance":
      return of([{ key: keys.clock }, ...(state.encounter ? [{ key: keys.encounter }] : [])]);
    case "log.chat":
      return of([]);
    case "log.whisper":
      return of(op.to.map((id) => ({ key: keys.member(id) })));
    // An edit waits for the server: a line this device predicted borrows an id the server may give another line (shared/chatEdits.ts).
    case "log.revise":
      return NEVER;
    case "handout.show":
      return of([]);
    case "handout.close":
      return of([{ key: keys.handout(op.handoutId) }]);
    // A DM's view holds every document, as it holds every saved encounter.
    case "handoutDoc.create":
      return of([]);
    case "handoutDoc.delete":
      return of([{ key: keys.handoutDoc(op.docId) }]);

    // Wave 5 (docs/design/design-v1-dm-tools.md). A group edit reads only its tokens, so a DM's on tokens in view replays at
    // once, and a player's waits when any target is redacted (section 3.5).
    case "token.updateMany":
      return of(op.tokenIds.map((id) => ({ key: keys.token(id) })));
    case "token.deleteMany": {
      const scenes = new Set<string>();
      for (const id of op.tokenIds) {
        const token = ownEntry(state.tokens, id);
        if (token) scenes.add(token.sceneId);
      }
      return of(
        [...op.tokenIds.map((id) => ({ key: keys.token(id) })), { key: keys.encounterHistory }],
        [...[...scenes].map((sceneId): Collection => `scene:${sceneId}`), "encounter"],
      );
    }
    case "actor.effects": {
      const r: Read[] = [];
      for (const item of op.add ?? []) {
        r.push(holderRead(state, item.target, ["effects"]), ...durationReads(state, item.effect.duration));
      }
      for (const item of op.remove ?? []) r.push(holderRead(state, item.target, ["effects"]));
      return of(r);
    }
    // A DM's view holds every journal page, whatever scene it shows.
    case "journal.create":
      return of([]);
    case "journal.update":
    case "journal.reveal":
      return of([{ key: keys.journal(op.pageId) }]);
    // A page's deletion makes every pin linked to it DM only, on every scene.
    case "journal.delete":
      return of([{ key: keys.journal(op.pageId) }], ["pins"]);
    case "pin.put": {
      const r: Read[] = [{ key: keys.scene(op.pin.sceneId) }];
      if (op.pin.pageId !== undefined) r.push({ key: keys.journal(op.pin.pageId) });
      return of(r, [`scene:${op.pin.sceneId}`]);
    }
    case "pin.remove":
      return of([{ key: keys.pin(op.pinId) }]);
    // A trap names the doors, lights, stamps and tokens of its scene (docs/design/design-v1-traps.md 6.2), so the DM's view of it reads the scene whole.
    case "trap.create":
      return of([{ key: keys.scene(op.trap.sceneId) }], [`scene:${op.trap.sceneId}`]);
    case "trap.update": {
      const trap = ownEntry(state.traps, op.trapId);
      return trap ? of([{ key: keys.trap(op.trapId) }], [`scene:${trap.sceneId}`]) : of([{ key: keys.trap(op.trapId) }]);
    }
    case "trap.delete":
    case "trap.settle":
      return of([{ key: keys.trap(op.trapId) }]);
    // A fall card is the DM's, whose every view holds it (docs/design/design-v1-floors.md phase 4, 4.4).
    case "fall.settle":
      return of([{ key: keys.fall(op.fallId) }]);
    // Its players' line is numbered by the server, as a roll's is.
    case "trap.spring":
    case "trap.act":
      return NEVER;
    // The targets' creatures, which must be played by a player and, for a token, stand on the player scene.
    case "roll.ask": {
      // Only acceptance may replace the page's old request references.
      if (op.replaces !== undefined) return NEVER;
      const r: Read[] = [{ key: keys.meta }];
      for (const t of op.request.targets) r.push("tokenId" in t ? { key: keys.token(t.tokenId) } : { key: keys.character(t.characterId) });
      return of(r);
    }
    // A player's view of a request lacks a hidden DC and the other targets, so an answer waits for the server.
    case "roll.answer":
      return of([{ key: keys.roll(op.rollId) }, ...endsReads(state, [op.rollId])], ["rolls"]);
    // An ask reads the request's DC as an answer does, so a player's ask waits for the server and a DM's Keep is predicted.
    case "roll.change":
      return of([{ key: keys.roll(op.rollId) }], ["rolls"]);
    // With `change`, the DM's Allow of "Fix my total" reads only the request, which every DM view holds, so it is predicted
    // as a DM's answer is, and refused there too when the ask is stale.
    case "roll.reopen":
      return of([{ key: keys.roll(op.rollId) }]);
    case "roll.close":
      return of([...op.rollIds.map((id) => ({ key: keys.roll(id) })), ...endsReads(state, op.rollIds)]);
    // The ask and its caster, whose owners may withdraw it: a player's view of a lent caster on another scene lacks the token, so it waits.
    case "cast.close": {
      const ask = ownEntry(state.casts, op.castId);
      return of([{ key: keys.cast(op.castId) }, ...(ask ? [{ key: keys.token(ask.caster) }] : [])]);
    }
  }
}

/** Both ends of a pair, the second only where the view holds the first. */
function pairReads(state: RoomState, linkId: string): Read[] {
  const link = ownEntry(state.floorLinks, linkId);
  return [{ key: keys.floorLink(linkId), fields: ["pair"] }, ...(link ? [{ key: keys.floorLink(link.pair) }] : [])];
}

/**
 * A climb's reads (docs/design/design-v1-floors.md phase 2, 6.4): the
 * climber's group, the end with its far floor and squares, the upper of
 * the two floors, whose height prices the climb (10 ft where it stores
 * none), and the far floor whole, which only a DM viewing that scene's
 * floors holds. So a player's device never predicts a climb, even holding
 * both ends, since it holds no heights (D-261109-102).
 */
function climbReads(state: RoomState, tokenId: string, linkId: string): Reads {
  const link = ownEntry(state.floorLinks, linkId);
  const r: Read[] = [...groupReads(state, [tokenId]), { key: keys.floorLink(linkId), fields: ["to", "rect"] }];
  if (link === undefined || link.to === undefined) return of(r);
  const here = ownEntry(state.scenes, link.sceneId)?.floor?.level ?? 0;
  const there = ownEntry(state.scenes, link.to)?.floor?.level ?? 0;
  r.push({ key: keys.scene(there > here ? link.to : link.sceneId), fields: ["floor"] });
  return of(r, [`scene:${link.to}`]);
}

/** The tokens an op names and everything their groups carry, as this copy holds them. */
function groupReads(state: RoomState, named: readonly string[]): Read[] {
  const out: Read[] = [];
  for (const ids of moveGroups(state.tokens, named).values()) for (const id of ids) out.push({ key: keys.token(id) });
  // A named token the copy lacks still reads, so the prediction waits for the server.
  for (const id of named) if (!ownEntry(state.tokens, id)) out.push({ key: keys.token(id) });
  return out;
}

/**
 * The scene whose `shared` companions a Next clears (docs/design/design-v1-combat-flow.md
 * 3.6.8 and 4.6): the landing row token's scene, or for a row with no token
 * every floor of the players' scene they have reached
 * (docs/design/design-v1-floors.md 8.3). A DM's view that holds every row's
 * token holds the token's scene whole, so the DM's Next stays predicted there.
 */
function companionScene(state: RoomState): Collection[] {
  const encounter = state.encounter;
  if (!encounter) return [];
  const step = nextTurn(state, encounter, state.meta.settings);
  const landing = step ? encounter.entries.find((e) => e.id === step.landing) : undefined;
  if (!landing) return [];
  if (landing.tokenId !== undefined) {
    const token = ownEntry(state.tokens, landing.tokenId);
    return token ? [`scene:${token.sceneId}`] : [];
  }
  const start = startFloor(state);
  if (start === null) return [];
  if (ownEntry(state.scenes, start)?.floor === undefined) return [`scene:${start}`];
  return floorsOf(state, start)
    .filter((floor) => openFloor(state, floor.id))
    .map((floor): Collection => `scene:${floor.id}`);
}

function fieldPresent(entity: unknown, path: string): boolean {
  let current: unknown = entity;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return false;
    current = (current as Record<string, unknown>)[part];
    if (current === undefined) return false;
  }
  return true;
}

/**
 * Whether a client's view holds everything the op reads: every key present
 * with every field, and every scanned collection complete. Players never
 * hold a complete collection, because their projection removes things they
 * cannot know about.
 */
export function satisfies(reads_: Reads, view: ProjectedState, viewer: Viewer, opts: { sceneId: string | null }): boolean {
  if ("never" in reads_) return false;
  const state = view as unknown as RoomState;
  for (const read of reads_.keys) {
    const entity = readEntity(state, read.key);
    if (entity === null) return false;
    for (const field of read.fields ?? []) if (!fieldPresent(entity, field)) return false;
  }
  for (const collection of reads_.complete) {
    if (viewer.role !== "dm") return false;
    if (collection === "scenes" || collection === "rolls") continue;
    if (collection === "tokens" || collection === "pins") {
      // Every token or pin of every scene: only a one-scene room viewed in full has that.
      const sceneIds = Object.keys(state.scenes);
      if (sceneIds.length !== 1 || sceneIds[0] !== opts.sceneId) return false;
      continue;
    }
    if (collection.startsWith("scene:")) {
      // A DM's view holds every floor of the scene it projects whole (docs/design/design-v1-floors.md 8.3, FLR32-OPUS-04).
      if (opts.sceneId === null || !sameScene(state, collection.slice("scene:".length), opts.sceneId)) return false;
      continue;
    }
    const encounter = state.encounter;
    if (!encounter) continue;
    for (const entry of encounter.entries) {
      if (entry.tokenId !== undefined && ownEntry(state.tokens, entry.tokenId) === undefined) return false;
      if (entry.characterId !== undefined && ownEntry(state.characters, entry.characterId) === undefined) return false;
    }
  }
  return true;
}
