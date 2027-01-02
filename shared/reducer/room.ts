import { givesMoreThanWords, hpSettingIdle } from "../dmCharacters.ts";
import { keys, parseKey } from "../keys.ts";
import { discoversMap, dmCharacters, hpSources, playerLimitsOps } from "../migrate.ts";
import { coveredToken, partysCharacter, playedCharacter } from "../players.ts";
import { sourcePruned } from "../project.ts";
import type { Encounter, GridShape, MemberId, PathStop, RoomSettings, RoomState, Scene, TurnStart } from "../model.ts";
import type { Op, OpOf } from "../protocol.ts";
import { autoWallsOf } from "../rules/autoWalls.ts";
import { HEX_ORIGIN, OWN_SQUARE_GRID, gridOfShape, hexOriginBefore, switchRefusal } from "../rules/grid.ts";
import { changePhases, PHASE_WORDS, setGridOnMap, setGridWithPhases, setMapWithPhases, withPhases } from "./phases.ts";
import { forgetExplored, forgetHolder } from "./map.ts";
import { invalid, gone, type Tx } from "./tx.ts";
import { deleteToken } from "./tokens.ts";
import { ownEntry } from "../records.ts";
import { normalWeather } from "../weather.ts";
import { checkedSceneSound, sceneSoundOnMove } from "./sound.ts";
import { afterRemoval, floorAdd, ONE_FLOOR } from "./floors.ts";
import { patchedVision } from "./sceneVision.ts";
import { deleteSet, FLOOR_WORDS, floorsOf } from "../rules/floors.ts";
import { compareById, sortedById } from "../order.ts";

export function roomUpdate(tx: Tx, op: OpOf<"room.update">): void {
  const meta = tx.state.meta;
  tx.write(keys.meta, {
    ...meta,
    name: op.name ?? meta.name,
    settings: op.settings ? patchedSettings(meta.settings, op.settings) : meta.settings,
  });
}

/** Settings after a patch. New scenes on "squares" is stored as no setting, as every room from before it has. */
function patchedSettings(settings: RoomSettings, patch: NonNullable<OpOf<"room.update">["settings"]>): RoomSettings {
  const { newScenes, soundNames, soundDmOnly, opportunityNotices, ...rest } = patch;
  const next: RoomSettings = { ...settings, ...rest };
  if (newScenes === "squares") delete next.newScenes;
  else if (newScenes !== undefined) next.newScenes = newScenes;
  // Off is stored as no setting, as every room from before it has (docs/design/design-v1-music.md 6.1).
  if (soundNames === false) delete next.soundNames;
  else if (soundNames === true) next.soundNames = true;
  if (soundDmOnly === false) delete next.soundDmOnly;
  else if (soundDmOnly === true) next.soundDmOnly = true;
  // On is stored as no setting, as every room from before it has (docs/design/design-v1-opportunity-attacks.md 4).
  if (opportunityNotices === true) delete next.opportunityNotices;
  else if (opportunityNotices === false) next.opportunityNotices = false;
  return next;
}

/** A shape as an op names it, stored: squares as no shape at all. */
function storedShape(choice: "squares" | GridShape): GridShape | undefined {
  return choice === "squares" ? undefined : choice;
}

export function roomSetPlayerScene(tx: Tx, op: OpOf<"room.setPlayerScene">): void {
  tx.scene(op.sceneId);
  const { meta } = tx.state;
  const arrive = meta.playerSceneId !== op.sceneId || (op.lift === true && meta.view?.blackout === true);
  tx.write(keys.meta, { ...meta, playerSceneId: op.sceneId, ...(op.lift ? { view: { ...meta.view, blackout: false } } : {}) });
  // Players who are there already and see the scene keep what plays, such as the track another DM picked since.
  if (op.sound && arrive) sceneSoundOnMove(tx, op.sceneId, op.sound);
}

/**
 * The played mark (docs/design/design-v1-map-discovery.md 5.5), after every op's
 * dispatch: an op that makes a scene the players' scene, by any route (a
 * move of the players, a deletion that moves them, an undo of either),
 * marks it, before anyone explores there and whatever its settings, so
 * the size guard reserves players' memory on it from then on without
 * reading what anyone explored. The mark is bookkeeping, outside the undo
 * step, and stays while the scene exists. Ops stored before op version 26
 * mark nothing (MD-R6-1).
 */
export function markPlayed(tx: Tx, before: RoomState): void {
  if (!discoversMap(tx.env.opVersion)) return;
  const id = tx.state.meta.playerSceneId;
  if (id === null || id === before.meta.playerSceneId || !ownEntry(tx.state.scenes, id) || ownEntry(tx.state.playedScenes, id)) return;
  tx.writeBookkeeping(keys.played(id), { sceneId: id, rev: 0 });
}

/**
 * "Players see HP as" where an op makes it count, after every op's dispatch.
 * The setting does nothing on an open token of a party's character, so the
 * DM may not know what it holds. An op that hides the token's name, or takes
 * its character out of the party, turns one that gives more than words into
 * words. Where the setting counted before, on a plain creature or on a
 * character that was the DM's own, it is the DM's pick and stays.
 *
 * A token a restore puts back is the restore's own: the server settled its
 * setting by where the step left it (server/rooms/undoDm.ts dmPoseRestore).
 */
export function hpStartsInWords(tx: Tx, before: RoomState, op: Op): void {
  if (!dmCharacters(tx.env.opVersion)) return;
  const restored = restoredKeys(op);
  const tokens = new Set<string>();
  const characters = new Set<string>();
  for (const key of tx.touched()) {
    const parsed = parseKey(key);
    if (parsed?.kind === "token" && !restored.has(key)) tokens.add(parsed.id);
    else if (parsed?.kind === "character") characters.add(parsed.id);
  }
  if (characters.size > 0) {
    for (const token of Object.values(tx.state.tokens)) if ("ref" in token.actor && characters.has(token.actor.ref) && !restored.has(keys.token(token.id))) tokens.add(token.id);
  }
  for (const id of [...tokens].sort()) {
    const was = ownEntry(before.tokens, id);
    const token = ownEntry(tx.state.tokens, id);
    if (was && token && givesMoreThanWords(token) && hpSettingIdle(before, was) && coveredToken(tx.state, token)) tx.write(keys.token(id), { ...token, hpVisibility: "label" });
  }
}

/** The keys an undo or a redo puts back, whose values are the restore's own. */
function restoredKeys(op: Op): ReadonlySet<string> {
  return new Set<string>(op.t === "sys.restore" ? op.entries.map((entry) => entry.key) : []);
}

/**
 * The kind of every token whose kind goes by whose its character is
 * (model.ts Token `kindFollows`), after every op's dispatch: a player
 * character's while the character is the party's, so its player rolls its
 * Initiative and may rename it, and an NPC's while it is the DM's own. A
 * kind the DM picked is never written, whoever the character is given to.
 *
 * A token an undo or a redo puts back goes by its character as the room
 * holds it then, not as it was at the step.
 */
export function kindFollows(tx: Tx): void {
  if (!dmCharacters(tx.env.opVersion)) return;
  const touched = tx.touched().map((key) => parseKey(key));
  if (!touched.some((key) => key?.kind === "token" || key?.kind === "character")) return;
  const tokens = new Set(touched.flatMap((key) => (key?.kind === "token" ? [key.id] : [])));
  const characters = new Set(touched.flatMap((key) => (key?.kind === "character" ? [key.id] : [])));
  const marked = Object.values(tx.state.tokens).filter((t) => t.kindFollows && "ref" in t.actor && (tokens.has(t.id) || characters.has(t.actor.ref)));
  for (const token of marked.sort(compareById)) {
    const character = playedCharacter(tx.state, token);
    if (!character) continue;
    const kind = partysCharacter(tx.state, character) ? "pc" : "npc";
    if (token.kind !== kind) tx.write(keys.token(token.id), { ...token, kind });
  }
}

export function viewFollow(tx: Tx, op: OpOf<"view.follow">): void {
  const meta = tx.state.meta;
  tx.write(keys.meta, { ...meta, view: { ...meta.view, follow: op.follow } });
}

/**
 * The refusal of a blackout change that names a scene the players are not
 * on (`whilePlayersOn`): another DM moved them, the move before it was
 * refused, or the scene was deleted, which moves them too. Only a page from
 * before change format 79 hears it, since later ones show the players a
 * scene in one op (`lift`).
 */
export const PLAYERS_ELSEWHERE = "the players are on another scene now";

export function viewBlackout(tx: Tx, op: OpOf<"view.blackout">): void {
  const meta = tx.state.meta;
  if (op.whilePlayersOn !== undefined && meta.playerSceneId !== op.whilePlayersOn) throw invalid(PLAYERS_ELSEWHERE);
  tx.write(keys.meta, { ...meta, view: { ...meta.view, blackout: op.blackout } });
}

export function memberUpdate(tx: Tx, op: OpOf<"member.update">): void {
  const member = ownEntry(tx.state.members, op.memberId);
  if (!member) throw gone("member");
  tx.write(keys.member(member.id), { ...member, name: op.name ?? member.name, color: op.color ?? member.color });
}

export function sysMemberJoin(tx: Tx, op: OpOf<"sys.memberJoin">): void {
  if (ownEntry(tx.state.members, op.member.id)) throw invalid("member already exists");
  tx.write(keys.member(op.member.id), { ...op.member, rev: 0 });
  tx.addEvent({ type: "member", memberId: op.member.id, action: "join" });
}

/**
 * A member's roster label changes. A member made a DM reads every journal
 * page, so a page private to them becomes the DM's in the same op, as a
 * removed member's does (sysMemberRemove): the page's pins never go on
 * naming a DM as their reader (docs/design/design-v1-dm-tools.md 3.7). Rooms with
 * no pages, every room from before wave 5, change exactly as before.
 */
export function sysMemberSetKind(tx: Tx, op: OpOf<"sys.memberSetKind">): void {
  const member = ownEntry(tx.state.members, op.memberId);
  if (!member) throw gone("member");
  if (member.kind === op.kind) return;
  tx.write(keys.member(member.id), { ...member, kind: op.kind });
  if (op.kind === "dm") privatePagesToDm(tx, member.id);
  tx.addEvent({ type: "member", memberId: member.id, action: op.kind === "dm" ? "dm" : "undm" });
}

/** A member's private pages made DM only, in id order so a replay writes the same keys in the same order. */
function privatePagesToDm(tx: Tx, memberId: string): void {
  for (const page of sortedById(Object.values(tx.state.journal))) {
    if (typeof page.access === "object" && page.access.member === memberId) tx.write(keys.journal(page.id), { ...page, access: "dm" });
  }
}

/**
 * `sys.share`: each marked scene's fixed share of the room's pool for
 * remembered maps, written into its mark once. A scene that lost its mark
 * since, or holds a share already, is skipped, so a share never moves.
 * Bookkeeping: no undo brings a share back or takes it away.
 */
export function sysShare(tx: Tx, op: OpOf<"sys.share">): void {
  for (const { sceneId, share } of op.shares) {
    const mark = ownEntry(tx.state.memoryShared, sceneId);
    if (mark && mark.share === undefined) tx.writeBookkeeping(keys.memoryShared(sceneId), { ...mark, share });
  }
}

/**
 * A member leaves the roster for good (S-15). Nothing may name it as an
 * owner afterwards: it is dropped from every token's and character's
 * owners, and a character it owned alone is marked in the party, so the
 * table keeps it and its lines (from op version 74, players.ts
 * partysCharacter). The drawings and areas it made go with it, since a single
 * owner cannot be cleared and nobody could act as it again. It is dropped
 * from every handout's recipients too, and a handout shown to nobody else
 * closes, since no player could see it and the DM would keep a dead one
 * open. A journal page private to it becomes the DM's (wave 5), and it
 * leaves the lists of who may move any token and who may draw. Its log
 * entries stay, as the record of what happened, and one more says it was
 * removed. From change format 72 a kept HP line's source loses the
 * removed member's view and the creatures only it named, so the line stays
 * within the smaller roster's bound (sourcePruned, D-261222-276). Each
 * collection is walked in id order, so a replay touches the same keys in
 * the same order.
 */
export function sysMemberRemove(tx: Tx, op: OpOf<"sys.memberRemove">): void {
  if (!ownEntry(tx.state.members, op.memberId)) throw gone("member");
  for (const token of sortedById(Object.values(tx.state.tokens))) {
    if (token.ownerIds.includes(op.memberId)) tx.write(keys.token(token.id), { ...token, ownerIds: token.ownerIds.filter((m) => m !== op.memberId) });
  }
  for (const character of sortedById(Object.values(tx.state.characters))) {
    if (character.ownerIds.includes(op.memberId)) {
      const left = { ...character, ownerIds: character.ownerIds.filter((m) => m !== op.memberId) };
      tx.write(keys.character(character.id), dmCharacters(tx.env.opVersion) && !partysCharacter(tx.state, left) ? { ...left, party: true as const } : left);
    }
  }
  for (const template of sortedById(Object.values(tx.state.templates))) if (template.ownerId === op.memberId) tx.remove(keys.template(template.id));
  for (const drawing of sortedById(Object.values(tx.state.drawings))) if (drawing.ownerId === op.memberId) tx.remove(keys.drawing(drawing.id));
  for (const handout of sortedById(Object.values(tx.state.handouts))) {
    if (handout.to === "all" || !handout.to.includes(op.memberId)) continue;
    const to = handout.to.filter((m) => m !== op.memberId);
    if (to.length === 0) tx.remove(keys.handout(handout.id));
    else tx.write(keys.handout(handout.id), { ...handout, to });
  }
  privatePagesToDm(tx, op.memberId);
  scrubSight(tx, op.memberId);
  const moveAny = tx.state.meta.settings.playersMoveAny;
  if (Array.isArray(moveAny) && moveAny.includes(op.memberId)) {
    const meta = tx.state.meta;
    tx.write(keys.meta, { ...meta, settings: { ...meta.settings, playersMoveAny: moveAny.filter((m) => m !== op.memberId) } });
  }
  const draw = tx.state.meta.settings.playersDraw;
  if (Array.isArray(draw) && draw.includes(op.memberId)) {
    const meta = tx.state.meta;
    tx.write(keys.meta, { ...meta, settings: { ...meta.settings, playersDraw: draw.filter((m) => m !== op.memberId) } });
  }
  if (hpSources(tx.env.opVersion)) {
    for (const line of tx.state.log) {
      if (line.parts?.source === undefined || !Object.hasOwn(line.parts.source, op.memberId)) continue;
      const pruned = sourcePruned(line, (key) => key !== op.memberId);
      if (pruned) tx.write(keys.log(line.id), pruned);
    }
  }
  tx.remove(keys.member(op.memberId));
  tx.addEvent({ type: "member", memberId: op.memberId, action: "remove" });
}

/**
 * Takes a member off per-player vision's lists (docs/design/design-v1-per-player-vision.md
 * 6.8): every holder list's entry, every holder layer, and every list of
 * who saw a stop or a turn's start, the encounter's and each saved step's,
 * so the lists stay within the roster. Log lines hold no list once their
 * op is done (Tx.settleLog).
 */
function scrubSight(tx: Tx, memberId: MemberId): void {
  for (const sceneId of Object.keys(tx.state.holders ?? {}).sort()) {
    const list = ownEntry(tx.state.holders, sceneId)!;
    if (!list.entries.some((e) => e.memberId === memberId)) continue;
    forgetHolder(tx, sceneId, memberId);
    const entries = list.entries.filter((e) => e.memberId !== memberId);
    if (entries.length === 0) tx.remove(keys.holders(sceneId));
    else tx.write(keys.holders(sceneId), { ...list, entries });
  }
  const without = <T extends { seenBy?: MemberId[] }>(mark: T): T => (mark.seenBy?.includes(memberId) ? { ...mark, seenBy: mark.seenBy.filter((m) => m !== memberId) } : mark);
  for (const token of Object.values(tx.state.tokens).sort(compareById)) {
    const stops = token.path?.stops;
    if (!stops?.some((stop) => stop.seenBy?.includes(memberId))) continue;
    tx.write(keys.token(token.id), { ...token, path: { ...token.path!, stops: stops.map((stop: PathStop) => without(stop)) } });
  }
  const scrubbed = (encounter: Encounter): Encounter => (encounter.turnStart?.seenBy?.includes(memberId) ? { ...encounter, turnStart: without<TurnStart>(encounter.turnStart) } : encounter);
  const encounter = tx.state.encounter;
  if (encounter && scrubbed(encounter) !== encounter) tx.write(keys.encounter, scrubbed(encounter));
  const history = tx.state.encounterHistory;
  if (history.some((step) => scrubbed(step.encounter) !== step.encounter)) tx.write(keys.encounterHistory, history.map((step) => ({ ...step, encounter: scrubbed(step.encounter) })));
}

const DEFAULT_GRID: Scene["grid"] = { show: true, color: "#ffffff", opacity: 0.25, lineWidth: 1 };
const DEFAULT_BACKGROUND = "#2b2b31";

export function sceneCreate(tx: Tx, op: OpOf<"scene.create">): void {
  const input = op.scene;
  if (ownEntry(tx.state.scenes, input.id)) throw invalid("scene already exists");
  // A new floor copies the floor beside it (docs/design/design-v1-floors.md 6), so it reads nothing else of the op.
  if (op.floor !== undefined) return floorAdd(tx, op);
  const order = Object.values(tx.state.scenes).reduce((max, s) => Math.max(max, s.order + 1), 0);
  const scene: Scene = {
    id: input.id,
    rev: 0,
    name: input.name,
    order,
    bounds: input.bounds,
    grid: input.grid ?? DEFAULT_GRID,
    background: input.background ?? DEFAULT_BACKGROUND,
    // A map has something to hide, a blank mat does not (design 13.2).
    fogEnabled: input.fogEnabled ?? input.map !== undefined,
    wallsVersion: 0,
  };
  if (input.map) scene.map = input.map;
  if (input.defaultView) scene.defaultView = input.defaultView;
  // Only when the client says so: a stored create from before wave 3 replays as a scene under today's rule ("all").
  if (input.autoWalls !== undefined) scene.autoWalls = input.autoWalls;
  if (input.folder !== undefined) scene.folder = input.folder;
  if (input.blockMovement !== undefined) scene.blockMovement = input.blockMovement;
  if (input.vision !== undefined) {
    scene.vision = input.vision;
    // Only fog remembers what the party explored (docs/design/design-v1-maps-vision.md 4.3.1).
    if (input.vision.on && input.fogEnabled === undefined) scene.fogEnabled = true;
  }
  if (input.gridFromFile) scene.gridFromFile = true;
  const shape = input.gridShape === undefined ? undefined : storedShape(input.gridShape);
  if (shape !== undefined) {
    // A Universal VTT scene's walls stand in its file's squares (docs/design/design-v1-hex-grids.md HX-D13).
    if (scene.gridFromFile) throw invalid(OWN_SQUARE_GRID);
    scene.gridShape = shape;
  }
  tx.write(keys.scene(scene.id), onHexGrid(scene));
}

/**
 * A scene as an op leaves it, refused when it is on hexes with its map's
 * origin before the image (D-261026-8), so `cameWithGrid` never reads a hex
 * scene as a file's own square grid.
 */
function onHexGrid(scene: Scene): Scene {
  if (hexOriginBefore(scene)) throw invalid(HEX_ORIGIN);
  return scene;
}

export function sceneUpdate(tx: Tx, op: OpOf<"scene.update">): void {
  const scene = tx.scene(op.sceneId);
  const next: Scene = { ...scene };
  const p = op.patch;
  if (scene.floor !== undefined) floorPatch(tx, scene, next, p);
  else if (p.floor !== undefined) throw invalid(ONE_FLOOR);
  if (p.name !== undefined) next.name = p.name;
  if (p.bounds !== undefined) next.bounds = p.bounds;
  if (p.grid !== undefined) next.grid = p.grid;
  if (p.background !== undefined) next.background = p.background;
  if (p.fogEnabled !== undefined) next.fogEnabled = p.fogEnabled;
  if (p.defaultView === null) delete next.defaultView;
  else if (p.defaultView !== undefined) next.defaultView = p.defaultView;
  // Top-down is stored as no field, so a scene set back hashes as it did before (undo guards).
  if (p.suggestedView === "topDown") delete next.suggestedView;
  else if (p.suggestedView !== undefined) next.suggestedView = p.suggestedView;
  // One weather has one stored form, so an undo's hash guard and a backup see the same scene whatever the op spelled.
  if (p.weather === null) delete next.weather;
  else if (p.weather !== undefined) next.weather = normalWeather(p.weather);
  // A scene's sound names only what is there, of the use its place takes (docs/design/design-v1-music.md 6.6).
  if (p.sound === null) delete next.sound;
  else if (p.sound !== undefined) next.sound = checkedSceneSound(tx.state, p.sound);
  if (p.folder === null) delete next.folder;
  else if (p.folder !== undefined) next.folder = p.folder;
  if (p.thumb === null) delete next.thumb;
  else if (p.thumb !== undefined) next.thumb = p.thumb;
  if (p.autoWalls !== undefined) {
    next.autoWalls = p.autoWalls;
    // A new rule moves walls on every chunk, so the caches keyed on the version drop them (section 2.1).
    if (autoWallsOf(scene) !== p.autoWalls) next.wallsVersion = scene.wallsVersion + 1;
  }
  if (p.blockMovement !== undefined) next.blockMovement = p.blockMovement;
  if (p.gridShape !== undefined) {
    // Cell data belongs to the shape it was written under, so the scene must hold none to change (HX-D14).
    const shape = storedShape(p.gridShape);
    const refusal = switchRefusal(tx.state, scene, gridOfShape(shape));
    if (refusal !== null) throw invalid(refusal);
    if (shape === undefined) delete next.gridShape;
    else next.gridShape = shape;
  }
  if (p.vision !== undefined) {
    next.vision = patchedVision(scene.vision, p.vision);
    // Turning vision on turns fog on, since only fog remembers what the party explored (section 4.3.1). The DM can turn it
    // off again, and a patch that names fog itself decides.
    if (p.vision.on && scene.vision?.on !== true && p.fogEnabled === undefined) next.fogEnabled = true;
  }
  const phased = p.phases !== undefined ? withPhases(next, p.phases) : p.phase !== undefined ? changePhases(next, p.phase) : next;
  // A change to the phases that is done already, sent alone, leaves no step to undo.
  if (p.phase !== undefined && phased === next && Object.keys(p).length === 1) return;
  // A phase list writes the map from the scene's reference grid, held on hexes as every other map write is (review HX2-OPUS-04).
  tx.write(keys.scene(scene.id), phased === next ? next : onHexGrid(phased));
}

/**
 * A floor's part of `scene.update` (docs/design/design-v1-floors.md 9): its
 * own name and height, the scene's name written onto every floor, since
 * they rename together, and no folder, thumbnail or grid shape of its own,
 * which are the main floor's and the scene's.
 */
function floorPatch(tx: Tx, scene: Scene, next: Scene, p: OpOf<"scene.update">["patch"]): void {
  const floor = scene.floor!;
  const main = floor.of === scene.id;
  if (!main && (p.folder !== undefined || p.thumb !== undefined)) throw invalid("a scene's folder and thumbnail are its main floor's");
  if (p.gridShape !== undefined && storedShape(p.gridShape) !== scene.gridShape) throw invalid(FLOOR_WORDS.oneShape(scene.name));
  if (p.floor !== undefined) {
    const name = p.floor.name ?? floor.name;
    if (name !== floor.name && floorsOf(tx.state, scene.id).some((s) => s.id !== scene.id && s.floor?.name === name)) throw invalid(FLOOR_WORDS.sameName(scene.name, name));
    next.floor = { ...floor, name, ...(p.floor.height !== undefined ? { height: p.floor.height } : {}) };
  }
  if (p.name === undefined || p.name === scene.name) return;
  for (const other of floorsOf(tx.state, scene.id)) if (other.id !== scene.id) tx.write(keys.scene(other.id), { ...other, name: p.name });
}

/**
 * Removes a scene and everything on it (D-261102-493): of a main floor every
 * floor of its scene, of another floor only that floor, whose scene keeps
 * its other floors renumbered, a last one a plain scene again. The last
 * scene stays, so a room is never empty.
 */
export function sceneDelete(tx: Tx, op: OpOf<"scene.delete">): void {
  const target = tx.scene(op.sceneId);
  const set = deleteSet(tx.state, target);
  if (Object.keys(tx.state.scenes).length - set.length < 1) throw invalid("a room needs at least one scene");
  const start = tx.state.meta.playerSceneId;
  for (const scene of set) removeScene(tx, scene);
  if (target.floor !== undefined && target.floor.of !== target.id && target.floor.of !== undefined) afterRemoval(tx, target.floor.of);
  // On the server, only a delete stored before canApply refused the players' scene (permissions.ts MOVE_PLAYERS_FIRST) reaches this, and replays as it did.
  // A DM's pending delete, replayed with no canApply over a view where the players have since moved here (client/state/store.ts replayPending), reaches it too until the server refuses it.
  // The players go to a main floor, the first scene left in the Scenes panel (docs/design/design-v1-floors.md 8.3).
  // From op version 61 the DM's confirmed delete of their scene leaves them on no scene, whose undo puts them back.
  if (start !== null && set.some((scene) => scene.id === start) && op.leavePlayers === true && playerLimitsOps(tx.env.opVersion)) {
    tx.write(keys.meta, { ...tx.state.meta, playerSceneId: null });
  } else if (start !== null && set.some((scene) => scene.id === start)) {
    const remaining = Object.values(tx.state.scenes)
      .filter((s) => s.floor?.of === undefined || s.floor.of === s.id)
      .sort((a, b) => a.order - b.order);
    tx.write(keys.meta, { ...tx.state.meta, playerSceneId: remaining[0]?.id ?? null });
  }
}

/** One scene record and everything on it, its opened mark included, which an undo puts back with it. */
function removeScene(tx: Tx, scene: Scene): void {
  const s = tx.state;
  // By id: removing a token can pause durations, and those log entries must be numbered the same on replay.
  for (const token of sortedById(Object.values(s.tokens))) if (token.sceneId === scene.id) deleteToken(tx, token.id);
  for (const t of Object.values(s.templates)) if (t.sceneId === scene.id) tx.remove(keys.template(t.id));
  for (const d of Object.values(s.drawings)) if (d.sceneId === scene.id) tx.remove(keys.drawing(d.id));
  for (const l of Object.values(s.labels)) if (l.sceneId === scene.id) tx.remove(keys.label(l.id));
  for (const c of Object.values(s.buildChunks)) if (c.sceneId === scene.id) tx.remove(keys.chunk(c.sceneId, c.cx, c.cy));
  for (const f of Object.values(s.fogTiles)) if (f.sceneId === scene.id) tx.remove(keys.fog(f.sceneId, f.tx, f.ty));
  forgetExplored(tx, scene.id);
  if (ownEntry(s.fogDrafts, scene.id)) tx.remove(keys.fogDraft(scene.id));
  for (const st of Object.values(s.stamps)) if (st.sceneId === scene.id) tx.remove(keys.stamp(st.id));
  for (const l of Object.values(s.lights)) if (l.sceneId === scene.id) tx.remove(keys.light(l.id));
  for (const p of Object.values(s.pins)) if (p.sceneId === scene.id) tx.remove(keys.pin(p.id));
  for (const t of Object.values(s.traps ?? {})) if (t.sceneId === scene.id) tx.remove(keys.trap(t.id));
  if (ownEntry(s.openFloors, scene.id) !== undefined) tx.remove(keys.opened(scene.id));
  tx.remove(keys.scene(scene.id));
}

/**
 * The Scenes panel's order. A scene with floors is listed by its main floor,
 * whose order every floor of it carries (docs/design/design-v1-floors.md 6).
 */
export function sceneReorder(tx: Tx, op: OpOf<"scene.reorder">): void {
  const seen = new Set<string>();
  op.order.forEach((id, index) => {
    if (seen.has(id)) throw invalid("duplicate scene in order");
    seen.add(id);
    const scene = tx.scene(id);
    if (scene.floor === undefined) {
      if (scene.order !== index) tx.write(keys.scene(id), { ...scene, order: index });
      return;
    }
    if (scene.floor.of !== scene.id) throw invalid("a scene with floors is listed by its main floor");
    for (const floor of floorsOf(tx.state, id)) if (floor.order !== index) tx.write(keys.scene(floor.id), { ...floor, order: index });
  });
}

export function sceneSetMap(tx: Tx, op: OpOf<"scene.setMap">): void {
  const scene = tx.scene(op.sceneId);
  if (scene.phases || op.phaseId !== undefined) {
    tx.write(keys.scene(scene.id), onHexGrid(setMapWithPhases(scene, op.map, op.phaseId)));
    return;
  }
  const next: Scene = { ...scene };
  if (op.map === null) delete next.map;
  else next.map = op.map;
  tx.write(keys.scene(scene.id), onHexGrid(next));
}

export function sceneSetGrid(tx: Tx, op: OpOf<"scene.setGrid">): void {
  const scene = tx.scene(op.sceneId);
  if (!scene.map) throw invalid(op.of ? PHASE_WORDS.noImage : "the scene has no map to align");
  const next: Scene = { ...scene };
  if (op.gridShape !== undefined) {
    // Use default must recheck against the server's current cell data before any part of the restoration lands.
    const shape = storedShape(op.gridShape);
    // A scene's floors share one grid shape (docs/design/design-v1-floors.md 9).
    if (scene.floor !== undefined && shape !== scene.gridShape) throw invalid(FLOOR_WORDS.oneShape(scene.name));
    const refusal = switchRefusal(tx.state, scene, gridOfShape(shape));
    if (refusal !== null) throw invalid(refusal);
    if (shape === undefined) delete next.gridShape;
    else next.gridShape = shape;
  }
  if (op.bounds !== undefined) next.bounds = op.bounds;
  if (next.phases) {
    tx.write(keys.scene(scene.id), onHexGrid(setGridWithPhases(next, op)));
    return;
  }
  tx.write(keys.scene(scene.id), onHexGrid({ ...next, map: setGridOnMap(scene.map, op) }));
}
