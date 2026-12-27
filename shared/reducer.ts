import { sightOf, type EntityKey } from "./keys.ts";
import type { FallId, FallRecord, LogEntry, RoomState, TokenId, Viewer } from "./model.ts";
import type { Op, RefusalCode, RestoreEntry } from "./protocol.ts";
import {
  actorDamageMany,
  actorDeathSave,
  actorHp,
  actorLife,
  actorRest,
  effectAdd,
  effectRemove,
  effectUpdate,
  endDueSpans,
} from "./reducer/actors.ts";
import { remindAfter, remindLandings, remindTurnEnd } from "./reducer/areaTriggers.ts";
import { linkPass, settleMounts, tokenAttach, tokenDetach } from "./reducer/attach.ts";
import { attaches, floorLinksOps, floorsOps, followsDaylight, opensOps, playerLimitsOps, timedEnds, trapsGoOff, writesUndoCorrections } from "./migrate.ts";
import { clockCorrection, correctionViews } from "./undoCorrection.ts";
import { clockAdvance, clockSet, clockStart, clockStop, clockUpdate, followDaylight } from "./reducer/clock.ts";
import {
  effectFire,
  loopSet,
  loopStart,
  loopStop,
  musicChange,
  musicJump,
  musicPlay,
  musicQueue,
  playlistAdd,
  playlistCreate,
  playlistDelete,
  playlistUpdate,
  soundCreate,
  soundDelete,
  soundMix,
  soundScene,
  soundStopAll,
  soundUpdate,
  sysSound,
} from "./reducer/sound.ts";
import { projectStateForOp, stableStringify } from "./project.ts";
import {
  encounterAdd,
  encounterEnd,
  encounterNext,
  encounterPrev,
  encounterRemove,
  encounterReorder,
  encounterSetValue,
  encounterSetValues,
  encounterStart,
  encounterUpdate,
  pressChangesNothing,
} from "./reducer/encounter.ts";
import {
  buildClear,
  buildEdge,
  buildErase,
  buildLabel,
  buildLights,
  buildPaint,
  buildPoly,
  buildRect,
  buildStamps,
  buildWalls,
  doorSet,
  fogDiscard,
  fogDraft,
  fogLive,
  fogPublish,
  fogReset,
  foldSight,
  keepMemory,
  sysExplore,
  sysRemember,
  visionHolders,
} from "./reducer/map.ts";
import { buildHeight, buildRough, buildStairs } from "./reducer/heights.ts";
import { sceneDuplicate } from "./reducer/duplicate.ts";
import { dropFloorAsks, floorOpen, floorOrder, markOpened } from "./reducer/floors.ts";
import { dropFloorLinks, floorLinkDelete, floorLinkPut, floorLinkUpdate, tokenClimb } from "./reducer/floorLinks.ts";
import { journalCreate, journalDelete, journalReveal, journalUpdate } from "./reducer/journal.ts";
import { actorEffects, tokenDeleteMany, tokenUpdateMany } from "./reducer/many.ts";
import { pinPut, pinRemove } from "./reducer/pins.ts";
import { actorSaveDue, endSaves, rollAnswer, rollAsk, rollChange, rollClose, rollReopen } from "./reducer/rolls.ts";
import { actorOutcome } from "./reducer/outcome.ts";
import { beginOpenings, dropGoneCards, fallCandidates, fallPass, fallSettle, restoreFallCards, type Openings } from "./reducer/falls.ts";
import { castAsk, castClose, dropCasterAsks } from "./reducer/casts.ts";
import { capRestoredDues, dropBelow, trapAct, trapCreate, trapDelete, trapSettle, trapUpdate } from "./reducer/traps.ts";
import { noticeStep } from "./reducer/trapNotice.ts";
import { arrivalStep, planBefore, trapSpring, trapStep, type TrapWrites } from "./reducer/trapStep.ts";
import { sysDice } from "./reducer/dice.ts";
import { actorPrompt, actorUse } from "./reducer/uses.ts";
import { handoutClose, handoutDocCreate, handoutDocDelete, handoutShow, logChat, logRevise, logWhisper, restore } from "./reducer/misc.ts";
import { sysMeet } from "./reducer/numbering.ts";
import { sceneSetPhase } from "./reducer/phases.ts";
import { monsterCreate, monsterDelete, monsterSetSrdImage, monsterUpdate } from "./reducer/monsters.ts";
import { companionBlockCreate, companionBlockDelete, companionBlockUpdate } from "./reducer/companionBlocks.ts";
import { savedEncounterCreate, savedEncounterDelete, savedEncounterUpdate } from "./reducer/savedEncounters.ts";
import {
  hpStartsInWords,
  kindFollows,
  markPlayed,
  memberUpdate,
  roomSetPlayerScene,
  roomUpdate,
  sceneCreate,
  sceneDelete,
  sceneReorder,
  sceneSetGrid,
  sceneSetMap,
  sceneUpdate,
  sysMemberJoin,
  sysMemberRemove,
  sysMemberSetKind,
  sysShare,
  viewBlackout,
  viewFollow,
} from "./reducer/room.ts";
import { sysRideEnd } from "./reducer/rideEnd.ts";
import { sysShed } from "./reducer/shed.ts";
import {
  characterCreate,
  characterDelete,
  characterUpdate,
  drawingClear,
  drawingCreate,
  drawingDelete,
  keepNudges,
  templateCreate,
  templateDelete,
  templateUpdate,
  tokenCreate,
  tokenDelete,
  tokenMove,
  tokenCountLeg,
  tokenMoveMany,
  tokenUpdate,
} from "./reducer/tokens.ts";
import { Refuse, Tx, invalid, type Env } from "./reducer/tx.ts";
import { withRecordReads } from "./records.ts";

export type { Env } from "./reducer/tx.ts";
export { MAX_LOG } from "./reducer/tx.ts";

export type Applied = {
  ok: true;
  state: RoomState;
  /** Every entity key the op wrote, in order, including log entries it added or trimmed. */
  touched: EntityKey[];
  /** Design 7.2 step 8: the fan-out must re-project everything in scope. */
  global: boolean;
  log: LogEntry[];
  /** It passed a concentration check, or its Undo or Redo changed that (Tx.answered), so its step names the op even with no line or entity of its own. */
  answered?: true;
  /** The absolute restore that undoes the op, or null when nothing undoable changed. */
  inverse: RestoreEntry[] | null;
  /**
   * The trap step changed what the op's player sees (docs/design/design-v1-traps.md
   * 6.5), so that player's undo of the step is refused.
   */
  trapped?: true;
  /** When the trap step wrote anything: the op applied without it, which the server's limits measure (6.7) and a player's undo mark compares with (6.5). */
  withoutTraps?: () => ApplyResult;
  /** The keys only the trap step wrote, which a player's undo of the move leaves as they are (6.5). */
  trapWrote?: ReadonlySet<EntityKey>;
  /**
   * The tokens whose walk the op took off only because their creature is
   * outside the turn under way (Tx.dropWalk, op version 65), by key: a
   * mount that left its rider's turn, or a walk a room stored from before.
   * A player's undo step leaves that removal out, keeping a key with no
   * other change out of the step and a key changed otherwise with its walk
   * as the op left it, and the step's pose checks skip a token whose only
   * change it is.
   */
  walksDropped?: ReadonlySet<EntityKey>;
  /**
   * One record a root that fell through an opening in the op
   * (docs/design/design-v1-floors.md phase 4, 4.5), with the upper end as it
   * stood before, which a player's step keeps beside its climb.
   */
  falls?: FallRecord[];
  /**
   * Each drop's and fall's landing in the op with the card that took it
   * (reducer/falls.ts Landing): the card that names the token, the one it
   * joined, or a full one that left it off, which checks of the one-card
   * rule read, since a token left off a full card is on no card's names.
   */
  cardsTook?: { tokenId: TokenId; fallId: FallId }[];
};

export type Refusal = { ok: false; code: RefusalCode; message: string };
export type ApplyResult = Applied | Refusal;

/**
 * The one reducer (design section 2): pure and deterministic. The same state,
 * op, actor and envelope always give the same result. Time and derived ids
 * come only from `env`, the input state is never mutated, and the only
 * commands the server has to resolve first (undo and redo) are refused here
 * so a stray one can never reach the log.
 */
export function applyOp(state: RoomState, op: Op, actor: Viewer, env: Env): ApplyResult {
  // An op stored before own-key reads replays reading records as it did when applied (records.ts readsOwnKeys).
  return withRecordReads(env.opVersion, () => applyOnce(state, op, actor, env));
}

function applyOnce(state: RoomState, op: Op, actor: Viewer, env: Env): ApplyResult {
  const tx = new Tx(state, actor, env);
  let traps: TrapWrites | null = null;
  let trapWrote: Set<EntityKey> | undefined;
  let plain: ApplyResult | undefined;
  let falls: FallRecord[] = [];
  let cardsTook: { tokenId: TokenId; fallId: FallId }[] = [];
  // Openings land creatures from op version 64, on the server's state alone: a projected copy holds `sight` (docs/design/design-v1-floors.md phase 4, 4.1).
  const openings = opensOps(env.opVersion) && sightOf(state) === undefined ? beginOpenings(tx, state) : null;
  try {
    // The trap step plans from the room before the op (docs/design/design-v1-traps.md 13.2). Ops stored before traps met none.
    const plan = trapsGoOff(env.opVersion) && env.withoutTraps !== true ? planBefore(op, state, actor, env) : null;
    if (plan && plan.op !== op) {
      // A stop rewrote the landing. The op still passes or fails exactly as it would without its trap step (6.7).
      plain = applyOp(state, op, actor, { ...env, withoutTraps: true });
      if (!plain.ok) return plain;
    }
    const moved = plan?.op ?? op;
    // Areas that hit a creature again remind the table around the op itself (reducer/areaTriggers.ts).
    if (op.t === "encounter.next" && !pressChangesNothing(state, actor, op, env)) remindTurnEnd(tx);
    dispatch(tx, moved);
    // Before the sight passes, so they read the level the time gave (docs/design/design-v1-calendar-c2c3.md 6.3).
    if (followsDaylight(env.opVersion)) followDaylight(tx, state);
    // A scene that stopped being per player pools its holders' maps (docs/design/design-v1-per-player-vision.md 6.3).
    foldSight(tx, state);
    // What players remember follows the scene's settings, and a scene the players move to is marked played (docs/design/design-v1-map-discovery.md 5.4, 5.5).
    keepMemory(tx, state);
    markPlayed(tx, state);
    hpStartsInWords(tx, state, moved);
    kindFollows(tx);
    // The floors players reach, beside the scenes they played (docs/design/design-v1-floors.md 9).
    if (floorsOps(env.opVersion)) {
      markOpened(tx, state);
      dropFloorAsks(tx, state);
      // Stairs go with a floor they join, inside the op's undo step (docs/design/design-v1-floors.md phase 2, 3).
      if (floorLinksOps(env.opVersion)) dropFloorLinks(tx, state);
    }
    // An ask goes with its caster (reducer/casts.ts).
    if (playerLimitsOps(env.opVersion)) dropCasterAsks(tx);
    // Every op's dispatch ends with the links that no longer hold coming loose (docs/design/design-v1-attach.md 5.2).
    if (attaches(env.opVersion)) {
      linkPass(tx);
      settleMounts(tx);
    }
    // Before endSaves, so a "save ends" effect that time ends closes its waiting request in the same op (docs/design/design-v1-calendar-c2c3.md 4.3).
    if (timedEnds(env.opVersion)) endDueSpans(tx, state, op);
    endSaves(tx);
    const dispatched = plan ? new Set(tx.touched()) : null;
    if (plan) {
      // A trapdoor the trap step springs drops at step 4b, after the walk's reminders (phase 4, 4.3 step 2, D-261119-103).
      if (openings) openings.deferred = [];
      traps = trapStep(tx, op, state, plan);
    }
    // A pit that opened moved what stood on its lid, so the links it left out of reach come loose (docs/design/design-v1-traps.md 13.2).
    if (traps?.pit && attaches(env.opVersion)) {
      linkPass(tx);
      settleMounts(tx);
    }
    // The Passive Perception hint, where the walk ended up, writes only the DM's (4.6), and is kept out of a player's undo as the trap step's writes are.
    if (plan && noticeStep(tx, op, state)) traps = { ...traps, wrote: true };
    if (traps?.wrote && dispatched) trapWrote = new Set(tx.touched().filter((key) => !dispatched.has(key)));
    if (plan && op.t === "sys.restore") capRestoredDues(tx, state.traps);
    remindAfter(tx, state, moved);
    if (openings) {
      const landed = landAfter(tx, state, op, openings);
      falls = landed.falls;
      cardsTook = openings.landings.flatMap((l) => (l.card !== undefined ? [{ tokenId: l.tokenId, fallId: l.card }] : []));
      if (landed.trapKeys.size > 0) {
        traps = { ...traps, wrote: true };
        trapWrote = new Set([...(trapWrote ?? []), ...landed.trapKeys]);
      }
    }
    // Last of the op's own writes, after the trap step, so every token the op left anywhere is judged where it ends, and a
    // correction line reads it so (docs/design/design-v1-snap-off.md 5.3).
    keepNudges(tx, state);
    if (writesUndoCorrections(env.opVersion) && op.t === "sys.restore" && op.correction && op.scope && op.undid === undefined && actor.role === "dm") {
      tx.addCorrection({ type: "correction", from: op.from, scope: op.scope, label: op.correction.label }, correctionViews(state, tx.state, tx.touched(), op.from, op.scope, env));
      // The clock line follows the same gate, so a player's restore writes none (docs/design/design-v1-calendar.md 6.3).
      const clock = clockCorrection(state, tx.state, op.from, env.opVersion, op.claim);
      if (clock) tx.addEvent(clock);
    }
    tx.finish();
  } catch (err) {
    if (err instanceof Refuse) return { ok: false, code: err.code, message: err.message };
    throw err;
  }
  // The inverse hashes every entity the op touched (Tx.inverse), and only the
  // server's undo stack reads it. The client replays its pending ops on every
  // update and never does, so it is worked out on first read. That read comes
  // after applyOp has returned, so it takes the op's rule for reading records again.
  let inverse: RestoreEntry[] | null | undefined;
  // Only a player's undo is refused for what a trap did, and only a trap step that wrote something can have changed what they see.
  if (traps?.wrote && actor.role === "player") plain ??= applyOp(state, op, actor, { ...env, withoutTraps: true });
  const trapped = traps?.wrote === true && actor.role === "player" && (!plain?.ok || playerSeesChange(tx.state, plain.state, actor, env));
  return {
    ok: true,
    state: tx.state,
    touched: tx.touched(),
    global: tx.global,
    log: tx.log,
    ...(tx.answered ? { answered: true as const } : {}),
    get inverse() {
      if (inverse === undefined) inverse = withRecordReads(env.opVersion, () => tx.inverse());
      return inverse;
    },
    ...(trapped ? { trapped: true as const } : {}),
    ...(trapWrote && trapWrote.size > 0 ? { trapWrote } : {}),
    ...(traps?.wrote || plain ? { withoutTraps: () => (plain ??= applyOp(state, op, actor, { ...env, withoutTraps: true })) } : {}),
    ...(falls.length > 0 ? { falls } : {}),
    ...(cardsTook.length > 0 ? { cardsTook } : {}),
    ...(tx.walksDropped().size > 0 ? { walksDropped: tx.walksDropped() } : {}),
  };
}

/**
 * What an op from version 64 does after the walk's reminders and before
 * the nudge pass (docs/design/design-v1-floors.md phase 4, 4.3 steps 4b to
 * 11): the trapdoor drops the trap step kept, the fall pass, one arrival
 * step on each creature's last landing, a fall pass for what that step's
 * trapdoors dropped, the link pass again, the opened marks with every
 * landing, and the landing reminders. Its fall records, and the keys first
 * written by steps 4b, 6 and 7, which join the trap step's (D-261119-106):
 * a key dispatch or the fall pass wrote first stays the move's, so a rider
 * that fell with its mount goes back up with it. An op without its trap
 * step (Env.withoutTraps) runs only the fall pass, which is no trap's.
 */
function landAfter(tx: Tx, before: RoomState, op: Op, openings: Openings): { falls: FallRecord[]; trapKeys: Set<EntityKey> } {
  const trapKeys = new Set<EntityKey>();
  const written = () => new Set(tx.touched());
  const since = (was: ReadonlySet<EntityKey>) => {
    for (const key of tx.touched()) if (!was.has(key)) trapKeys.add(key);
  };
  // A DM's delete takes its creature's cards with it (4.4).
  dropGoneCards(tx, before);
  if (op.t === "sys.restore") restoreFallCards(tx, op, before);
  // 4b.
  const deferred = openings.deferred ?? [];
  openings.deferred = null;
  if (deferred.length > 0) {
    const was = written();
    for (const trap of deferred) dropBelow(tx, trap);
    since(was);
  }
  // 5.
  const candidates = fallCandidates(tx, before, op);
  for (const id of openings.dropped) candidates.add(id);
  openings.dropped.clear();
  const falls = fallPass(tx, before, candidates, openings.landings);
  if (tx.env.withoutTraps !== true) {
    // 6 and 7: what the arrival step's trapdoors dropped onto an opening falls, and those landings set off nothing more.
    const was = written();
    const arrived = arrivalStep(tx, before, openings.landings);
    if (arrived && openings.dropped.size > 0) falls.push(...fallPass(tx, before, new Set(openings.dropped), openings.landings));
    since(was);
  }
  if (openings.landings.length === 0) return { falls, trapKeys };
  // 8 to 11.
  if (attaches(tx.env.opVersion)) {
    linkPass(tx);
    settleMounts(tx);
  }
  markOpened(tx, before, openings.landings);
  remindLandings(tx, before, new Set(openings.landings.map((l) => l.tokenId)));
  return { falls, trapKeys };
}

/**
 * Whether the trap step changed what the op's player sees (docs/design/design-v1-traps.md
 * 6.5): their whole projection of the room after the op against the op without
 * its trap step, as the server would send each, sight, lights and pits
 * included. A trap action that changed nothing, or changed only what fog,
 * darkness or the DM's side keeps from them, leaves the two alike, so the
 * mark never tells a player that a trap they cannot see went off. Both
 * read the op's envelope, as every projection the reducer asks for does.
 */
function playerSeesChange(withTraps: RoomState, plain: RoomState, viewer: Viewer, env: Env): boolean {
  const opts = { sceneId: null };
  return stableStringify(projectStateForOp(withTraps, viewer, opts, env)) !== stableStringify(projectStateForOp(plain, viewer, opts, env));
}

function dispatch(tx: Tx, op: Op): void {
  switch (op.t) {
    case "room.update":
      return roomUpdate(tx, op);
    case "room.setPlayerScene":
      return roomSetPlayerScene(tx, op);
    case "view.follow":
      return viewFollow(tx, op);
    case "view.blackout":
      return viewBlackout(tx, op);
    case "member.update":
      return memberUpdate(tx, op);
    case "scene.create":
      return sceneCreate(tx, op);
    case "scene.update":
      return sceneUpdate(tx, op);
    case "scene.delete":
      return sceneDelete(tx, op);
    case "scene.reorder":
      return sceneReorder(tx, op);
    case "scene.setMap":
      return sceneSetMap(tx, op);
    case "scene.setGrid":
      return sceneSetGrid(tx, op);
    case "scene.setPhase":
      return sceneSetPhase(tx, op);
    case "scene.duplicate":
      return sceneDuplicate(tx, op);
    case "floor.order":
      return floorOrder(tx, op);
    case "floor.open":
      return floorOpen(tx, op);
    case "floorLink.put":
      return floorLinkPut(tx, op);
    case "floorLink.update":
      return floorLinkUpdate(tx, op);
    case "floorLink.delete":
      return floorLinkDelete(tx, op);
    case "token.create":
      return tokenCreate(tx, op);
    case "token.update":
      return tokenUpdate(tx, op);
    case "token.delete":
      return tokenDelete(tx, op);
    case "token.move":
      return tokenMove(tx, op);
    case "token.moveMany":
      return tokenMoveMany(tx, op);
    case "token.countLeg":
      return tokenCountLeg(tx, op);
    case "token.climb":
      return tokenClimb(tx, op);
    case "token.attach":
      return tokenAttach(tx, op);
    case "token.detach":
      return tokenDetach(tx, op);
    case "actor.hp":
      return actorHp(tx, op);
    case "actor.damageMany":
      return actorDamageMany(tx, op);
    case "actor.deathSave":
      return actorDeathSave(tx, op);
    case "actor.life":
      return actorLife(tx, op);
    case "actor.rest":
      return actorRest(tx, op);
    case "actor.effect.add":
      return effectAdd(tx, op);
    case "actor.effect.update":
      return effectUpdate(tx, op);
    case "actor.effect.remove":
      return effectRemove(tx, op);
    case "actor.checkPass":
      return tx.passCheck(op.check);
    case "actor.saveDue":
      return actorSaveDue(tx, op);
    case "actor.outcome":
      return actorOutcome(tx, op);
    case "character.create":
      return characterCreate(tx, op);
    case "character.update":
      return characterUpdate(tx, op);
    case "character.delete":
      return characterDelete(tx, op);
    case "monster.create":
      return monsterCreate(tx, op);
    case "monster.update":
      return monsterUpdate(tx, op);
    case "monster.delete":
      return monsterDelete(tx, op);
    case "monster.setSrdImage":
      return monsterSetSrdImage(tx, op);
    case "companionBlock.create":
      return companionBlockCreate(tx, op);
    case "companionBlock.update":
      return companionBlockUpdate(tx, op);
    case "companionBlock.delete":
      return companionBlockDelete(tx, op);
    case "savedEncounter.create":
      return savedEncounterCreate(tx, op);
    case "savedEncounter.update":
      return savedEncounterUpdate(tx, op);
    case "savedEncounter.delete":
      return savedEncounterDelete(tx, op);
    case "template.create":
      return templateCreate(tx, op);
    case "template.update":
      return templateUpdate(tx, op);
    case "template.delete":
      return templateDelete(tx, op);
    case "drawing.create":
      return drawingCreate(tx, op);
    case "drawing.delete":
      return drawingDelete(tx, op);
    case "drawing.clear":
      return drawingClear(tx, op);
    case "fog.draft":
      return fogDraft(tx, op);
    case "fog.publish":
      return fogPublish(tx, op);
    case "fog.discard":
      return fogDiscard(tx, op);
    case "fog.live":
      return fogLive(tx, op);
    case "fog.reset":
      return fogReset(tx, op);
    case "build.paint":
      return buildPaint(tx, op);
    case "build.erase":
      return buildErase(tx, op);
    case "build.rect":
      return buildRect(tx, op);
    case "build.poly":
      return buildPoly(tx, op);
    case "build.edge":
      return buildEdge(tx, op);
    case "build.label":
      return buildLabel(tx, op);
    case "build.clear":
      return buildClear(tx, op);
    case "build.walls":
      return buildWalls(tx, op);
    case "build.stamps":
      return buildStamps(tx, op);
    case "build.lights":
      return buildLights(tx, op);
    case "build.height":
      return buildHeight(tx, op);
    case "build.stairs":
      return buildStairs(tx, op);
    case "build.rough":
      return buildRough(tx, op);
    // An ask applies nothing: the server reads its ops on a copy (server/rooms/actor.ts), and a device's view leaves it out.
    case "build.ask":
      return;
    case "door.set":
      return doorSet(tx, op);
    case "trap.create":
      return trapCreate(tx, op);
    case "trap.update":
      return trapUpdate(tx, op);
    case "trap.delete":
      return trapDelete(tx, op);
    case "trap.spring":
      return trapSpring(tx, op);
    case "trap.act":
      return trapAct(tx, op);
    case "trap.settle":
      return trapSettle(tx, op);
    case "fall.settle":
      return fallSettle(tx, op);
    case "encounter.start":
      return encounterStart(tx, op);
    case "encounter.end":
      return encounterEnd(tx);
    case "encounter.add":
      return encounterAdd(tx, op);
    case "encounter.remove":
      return encounterRemove(tx, op);
    case "encounter.setValue":
      return encounterSetValue(tx, op);
    case "encounter.setValues":
      return encounterSetValues(tx, op);
    case "encounter.reorder":
      return encounterReorder(tx, op);
    case "encounter.next":
      return encounterNext(tx, op);
    case "encounter.prev":
      return encounterPrev(tx, op);
    case "encounter.update":
      return encounterUpdate(tx, op);
    case "clock.start":
      return clockStart(tx, op);
    case "clock.stop":
      return clockStop(tx);
    case "clock.update":
      return clockUpdate(tx, op);
    case "clock.set":
      return clockSet(tx, op);
    case "clock.advance":
      return clockAdvance(tx, op);
    case "sound.create":
      return soundCreate(tx, op);
    case "sound.update":
      return soundUpdate(tx, op);
    case "sound.delete":
      return soundDelete(tx, op);
    case "playlist.create":
      return playlistCreate(tx, op);
    case "playlist.update":
      return playlistUpdate(tx, op);
    case "playlist.delete":
      return playlistDelete(tx, op);
    case "playlist.add":
      return playlistAdd(tx, op);
    case "music.play":
      return musicPlay(tx, op);
    case "music.pause":
      return musicChange(tx, { t: "pause" });
    case "music.resume":
      return musicChange(tx, { t: "resume", run: op.run });
    case "music.skip":
      return musicChange(tx, { t: "skip", run: op.run });
    case "music.stop":
      return musicChange(tx, { t: "stop" });
    case "music.set":
      return musicChange(tx, { t: "set", ...(op.repeat !== undefined ? { repeat: op.repeat } : {}), ...(op.fade !== undefined ? { fade: op.fade } : {}) });
    case "music.queue":
      return musicQueue(tx, op);
    case "music.jump":
      return musicJump(tx, op);
    case "loop.start":
      return loopStart(tx, op);
    case "loop.set":
      return loopSet(tx, op);
    case "loop.stop":
      return loopStop(tx, op);
    case "effect.fire":
      return effectFire(tx, op);
    case "sound.mix":
      return soundMix(tx, op);
    case "sound.scene":
      return soundScene(tx, op);
    case "sound.stopAll":
      return soundStopAll(tx);
    case "sys.sound":
      return sysSound(tx, op);
    case "log.chat":
      return logChat(tx, op);
    case "log.whisper":
      return logWhisper(tx, op);
    case "log.revise":
      return logRevise(tx, op);
    case "handout.show":
      return handoutShow(tx, op);
    case "handout.close":
      return handoutClose(tx, op);
    case "handoutDoc.create":
      return handoutDocCreate(tx, op);
    case "handoutDoc.delete":
      return handoutDocDelete(tx, op);
    case "sys.memberJoin":
      return sysMemberJoin(tx, op);
    case "sys.memberSetKind":
      return sysMemberSetKind(tx, op);
    case "sys.memberRemove":
      return sysMemberRemove(tx, op);
    case "sys.restore":
      return restore(tx, op);
    case "sys.explore":
      return sysExplore(tx, op);
    case "sys.remember":
      return sysRemember(tx, op);
    case "sys.meet":
      return sysMeet(tx, op);
    case "sys.rideEnd":
      return sysRideEnd(tx, op);
    case "sys.share":
      return sysShare(tx, op);
    case "sys.shed":
      return sysShed(tx, op);
    case "vision.holders":
      return visionHolders(tx, op);
    case "token.updateMany":
      return tokenUpdateMany(tx, op);
    case "token.deleteMany":
      return tokenDeleteMany(tx, op);
    case "actor.effects":
      return actorEffects(tx, op);
    case "journal.create":
      return journalCreate(tx, op);
    case "journal.update":
      return journalUpdate(tx, op);
    case "journal.reveal":
      return journalReveal(tx, op);
    case "journal.delete":
      return journalDelete(tx, op);
    case "pin.put":
      return pinPut(tx, op);
    case "pin.remove":
      return pinRemove(tx, op);
    case "roll.ask":
      return rollAsk(tx, op);
    case "roll.answer":
      return rollAnswer(tx, op);
    case "roll.reopen":
      return rollReopen(tx, op);
    case "roll.change":
      return rollChange(tx, op);
    case "roll.close":
      return rollClose(tx, op);
    case "cast.ask":
      return castAsk(tx, op);
    case "cast.close":
      return castClose(tx, op);
    case "sys.dice":
      return sysDice(tx, op);
    case "actor.use":
      return actorUse(tx, op);
    case "actor.prompt":
      return actorPrompt(tx, op);
    case "undo":
    case "redo":
    // The server rolls (docs/design/design-v1-dice.md 4.2): the actor stores the `sys.dice` it resolves in place of each.
    case "dice.roll":
    case "roll.dice":
    case "actor.deathRoll":
    case "actor.rechargeRoll":
    case "actor.hitDieRoll":
      throw invalid(`${op.t} is resolved by the server before it reaches the reducer`);
  }
}
