import { z } from "zod";
import { statBlockFields } from "#core/rules/dnd5e/statBlock.ts";
import { correctionLogEventSchema } from "#shared/undoContract.ts";
import { saveOutcomeLedgerSchema } from "#shared/saveOutcomeContract.ts";
import { ABILITY_KEYS, CONDITION_KEYS, CRIT_RULES, HEIGHTS_CHARS, MAX_HEIGHT_FT, MIN_HEIGHT_FT, ORDER_REVEALS, ROUGH_CHARS, STAIRS_CHARS, STATUS_KEYS, TURN_FLAGS, type LogEntry, type MapPhase, type MapVideo, type PhaseGrid, type RoomState, type SceneMap } from "#shared/model.ts";
import { editMatches, isEditableRoot } from "#shared/chatEdits.ts";
import { chunkKey, compareLogIds, holderChunkKey } from "#shared/keys.ts";
import { FAR, fitsIdBytes, LIMITS, MARKED_SHARE_MOST, MOST_SIGHT_HOLDERS, SOUND_LIMITS, SOURCE_MORE_MOST, serializedBytes, soundUseFits, sourceRefs, videoGeometryProblem } from "#shared/limits.ts";
import { namesPrototypeMember } from "#shared/records.ts";
import { lengthAs, type SoundUse } from "#shared/sound.ts";
import { ATTACH_KINDS } from "#shared/rules/attach.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { nudgeValid } from "#shared/rules/nudge.ts";
import { withLevelInRange } from "#shared/srd/conditions.ts";
import { isNormalSpent } from "#shared/rules/spellSlots.ts";
import { sceneWeatherSchema } from "#shared/weather.ts";
import { floorProblem } from "#shared/rules/floors.ts";
import { NUMBER_NAMES_MOST, NUMBERS_MOST } from "#shared/numbering.ts";
import {
  MAX_ALT_IMAGES,
  MAX_RESTORE_ENTRIES,
  castSchemas,
  clockSchemas,
  fallSchemas,
  STAIRS_SIDE_WORDS,
  trapSchemas,
  PIT_OR_BELOW,
  TRAP_SOUNDS,
  diceSchemas,
  dmToolSchemas,
  rollAnswerSchemas,
  MAX_OWNERS,
  MAX_SCENE_CELLS,
  MAX_PATH_STOPS,
  MAX_RANGE_RINGS,
  MAX_PATH_CORNERS,
  MAX_RANGE_RING_FT,
  MAX_RULER_STOPS,
  MAX_TURN_TIMER_SEC,
  actorSchemaForImport,
  combatUseSchemas,
  durationRemainingSchema,
  effectDueSchema,
  effectIdSchema,
  EFFECTS_STORED_MOST,
  FLOOR_HEIGHT,
  areaSlows,
  areaTriggersSchema,
  moveAnyTokenSchema,
  pcStatsForImport,
  knownFormsSchema,
  ddbSyncForImport,
  syncAtAhead,
  fogOpSchema,
  handoutSchemas,
  mapSchemas,
  memorySchemas,
  musicRunSchema,
  sceneSoundSchema,
  soundSchemas,
  savedEncounterFieldsForImport,
  srdIdSchema,
  textSchemas,
} from "#shared/protocol.ts";
import { MAX_ASKED, MAX_LOG_LINES } from "#shared/logRings.ts";
import { phaseMap, phaseProblem } from "#shared/reducer/phases.ts";
import { OWN_SQUARE_GRID, cameWithGrid, cellIndexMost, holdsGridKeys, isHex, sceneGrid, sceneHolds, standsWords } from "#shared/rules/grid.ts";
// floorProblem asks the stairs' rules through the hook this file sets as it loads (rules/floors.ts floorLinkRules).
import "#shared/rules/floorLinks.ts";
import { compareById } from "#shared/order.ts";

/**
 * The shape of a stored room state, for validating an imported `room.json`
 * (design 16.4). It mirrors shared/model.ts field for field and is strict,
 * so an export from a newer version with fields this server does not know
 * is refused rather than loaded with holes.
 *
 * Counts per collection are left to `checkLimits`, which already knows the
 * room limits. Only the shapes and the per-entity bounds live here.
 */
// Ids, record keys and a few plain strings here take any text. What jsonb cannot store never reaches them: a stored
// room never held it, and importRoom.ts (parseJson) refuses an imported file that holds it before this schema reads it.
const id = z.string().min(1).max(64);
const { name, shortText, longText, notes } = textSchemas;
const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);
const rev = z.number().int().min(0);
const coord = z.number().min(-1_000).max(1_000);
const iso = z.string().max(40);
const memberIds = z.array(id).max(MAX_OWNERS);
/** What a log line counts, such as the tokens a deleted character took with it. */
const count = z.number().int().min(0).max(1_000_000);
/** An upload or, from wave 5, a shipped icon (docs/design/design-v1-dm-tools.md 3.12). */
const imageRef = dmToolSchemas.imageRef;
const sizeSchema = z.enum(["tiny", "small", "medium", "large", "huge", "gargantuan", "custom"]);
const visibility = z.enum(["all", "dm"]);

const settings = z.strictObject({
  feetPerCell: z.number().int().min(1).max(100),
  diagonal: z.enum(["five", "fiveTen", "euclid"]),
  aoeCoverage: z.enum(["half", "any", "center"]),
  aoeInclusion: z.enum(["anyCell", "center", "majority"]),
  pcHpVisibleToParty: z.boolean(),
  monstersDieAtZero: z.boolean(),
  playersSeeAoeOfOthers: z.boolean(),
  playersMoveAny: moveAnyTokenSchema,
  // Older rooms and backups have no such setting: it reads as off. This differs
  // from DEFAULT_SETTINGS (on, for new rooms) on purpose, since those rooms were
  // made under the old default and must not gain a permission.
  playersCreateCharacters: z.boolean().default(false),
  playersApplyDamage: z.boolean(),
  // Older rooms and backups have no such setting: it reads as on, the rule they were played under.
  playersTypeTotals: z.boolean().default(true),
  skipDefeated: z.boolean(),
  monsterInitScore: z.boolean(),
  revealHiddenOnTurn: z.boolean(),
  // Older rooms and backups have no turn timer: it reads as off.
  turnTimerSec: z.number().int().min(0).max(MAX_TURN_TIMER_SEC).default(0),
  // Backups from before wave 5 have none, which reads as every player (docs/design/design-v1-dm-tools.md 3.9).
  playersDraw: dmToolSchemas.whichPlayers.optional(),
  // Backups from before it have none, which reads as on (docs/design/design-v1-combat-flow.md 3.4).
  healRevives: z.boolean().optional(),
  // Backups from before it rolled every crit by the 2024 rule, which is what they keep.
  critRule: z.enum(CRIT_RULES).default("rollTwice"),
  // Backups from before it showed players the whole order, which is what they keep (docs/design/design-v1-combat-flow.md 11.1).
  playersSeeOrder: z.enum(ORDER_REVEALS).default("all"),
  // Backups from before hex grids have none, which reads as squares (docs/design/design-v1-hex-grids.md HX-D19).
  newScenes: mapSchemas.gridShape.optional(),
  // Backups from before map discovery have none, which reads as each kind's old default (docs/design/design-v1-map-discovery.md 8.2).
  newScenePlayers: memorySchemas.scenePreset.optional(),
  // Backups from before sound have none, which reads as off (docs/design/design-v1-music.md 4.1).
  soundNames: z.literal(true).optional(),
  // Backups from before it have none, which reads as off (docs/design/design-v1-sound-dm-only.md 8).
  soundDmOnly: z.literal(true).optional(),
  // Only off is stored, and backups from before it have none, which reads as on (docs/design/design-v1-opportunity-attacks.md 4).
  opportunityNotices: z.literal(false).optional(),
});

const meta = z.strictObject({
  name,
  settings,
  playerSceneId: id.nullable(),
  view: z.strictObject({ follow: z.boolean(), blackout: z.boolean() }),
});

const member = z.strictObject({ id, rev, name, color, kind: z.enum(["dm", "player"]), createdAt: iso });

/**
 * A floor of a scene with more than one (docs/design/design-v1-floors.md 9):
 * its main floor, its level, its own name and its height. How the floors of
 * one scene fit together is floorProblem's to check, in parseRoomState.
 */
const sceneFloor = z.strictObject({
  of: id,
  level: z.number().int().min(0).max(LIMITS.floorsPerScene - 1),
  name: name.max(LIMITS.floorNameChars),
  height: z.number().int().min(FLOOR_HEIGHT.min).max(FLOOR_HEIGHT.max).multipleOf(FLOOR_HEIGHT.step).optional(),
});

/**
 * A scene's phases come with their active one and their grid reference, or
 * not at all (Scene.phases), and the active one is in the list. The import
 * remaps phase images and drops a phase whose image did not come through
 * (remap.ts), so this holds after that too.
 *
 * Each phase must also pass the reducer's own checks against the grid (its
 * shape, and its scaled calibration within the protocol's bounds), and
 * `map` must be exactly the active phase's image on that grid, as every op
 * leaves it. Otherwise a switch on an imported scene would write a map the
 * protocol refuses, and the room would no longer export and import again.
 */
/** A creature number group's id (Token.met, SceneNumbers), 16 digits at most, as the size guard counts it. */
const groupId = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/**
 * A scene's creature numbers (SceneNumbers), by shown name. Read as a list
 * of entries and built back with `Object.fromEntries`, so a creature named
 * `__proto__` keeps its entry as an own key, which a record schema would
 * drop.
 */
const sceneNumbers = z.strictObject({
  names: z.preprocess(
    (names) => (names !== null && typeof names === "object" && !Array.isArray(names) ? Object.entries(names) : names),
    z
      .array(z.tuple([name, z.tuple([groupId, z.number().int().min(1).max(NUMBERS_MOST)])]))
      .max(NUMBER_NAMES_MOST)
      .transform((entries) => Object.fromEntries(entries) as Record<string, [number, number]>),
  ),
});

const scene = z
  .strictObject({
    id,
    rev,
    name,
    order: z.number().int().min(0).max(10_000),
    bounds: z.strictObject({ w: z.number().int().min(1).max(200), h: z.number().int().min(1).max(200) }),
    map: z
      .strictObject({
        assetId: id,
        widthPx: z.number().int().min(1).max(16_384),
        heightPx: z.number().int().min(1).max(16_384),
        cellPx: z.number().min(1).max(16_384),
        originPx: z.strictObject({ x: z.number().min(-100_000).max(100_000), y: z.number().min(-100_000).max(100_000) }),
        // Backups from before animated maps have none, which reads as a still map (docs/design/design-v1-animated-maps.md 9.1).
        video: mapSchemas.mapVideo.optional(),
      })
      .optional(),
    grid: z.strictObject({ show: z.boolean(), color, opacity: z.number().min(0).max(1), lineWidth: z.number().min(0).max(10) }),
    background: color,
    fogEnabled: z.boolean(),
    wallsVersion: z.number().int().min(0),
    defaultView: z.strictObject({ x: coord, y: coord, zoom: z.number().min(0.01).max(100) }).optional(),
    // Backups from before wave 3 have none of these, which reads as before (docs/design/design-v1-maps-vision.md 2.3).
    autoWalls: mapSchemas.autoWalls.optional(),
    folder: mapSchemas.folderName.optional(),
    thumb: id.optional(),
    phases: mapSchemas.mapPhases.optional(),
    phaseId: id.optional(),
    phaseGrid: mapSchemas.phaseGrid.optional(),
    // Backups from before wave 4 have neither, which reads as off (docs/design/design-v1-maps-vision.md 2.3).
    blockMovement: z.boolean().optional(),
    vision: mapSchemas.sceneVision.optional(),
    // Backups from before schema version 13 have none, and their imports keep the older sign (Scene.gridFromFile).
    gridFromFile: z.literal(true).optional(),
    // Backups from before hex grids have none, which reads as squares (docs/design/design-v1-hex-grids.md section 7).
    gridShape: mapSchemas.gridShape.optional(),
    // Backups from before the isometric view have none, which reads as Top-down (docs/design/design-v1-isometric-view.md 7).
    suggestedView: z.literal("isometric").optional(),
    // Backups from before weather have none, which reads as clear and calm (docs/design/design-v1-weather.md 9.3).
    weather: sceneWeatherSchema.optional(),
    // Backups from before sound have none, which reads as no sound of its own. What it names is parseRoomState's to check.
    sound: sceneSoundSchema.optional(),
    // Backups from before floors have none, which reads as a scene of one floor (docs/design/design-v1-floors.md 9).
    floor: sceneFloor.optional(),
    // Backups from before creature numbers have none, which reads as none given.
    numbers: sceneNumbers.optional(),
  })
  .refine(
    (s) =>
      s.phases === undefined
        ? s.phaseId === undefined && s.phaseGrid === undefined
        : s.phaseGrid !== undefined && s.map !== undefined && s.phases.some((p) => p.id === s.phaseId),
    { message: "a scene's phases come with their active phase, its grid and a map" },
  )
  .refine(phasesFitTheirGrid, { message: "a scene's phases fit its grid, and its map is the showing phase's image" })
  .refine(videosStandWithTheirSize, { message: "a map's and each phase's video turn and stretch as its coded size allows" });

/**
 * How each video draws must stand with its coded size, as the protocol
 * holds a row's facts to it (shared/limits.ts videoGeometryProblem,
 * docs/design/design-v1-video-turns.md 6.1). The bounds alone let through
 * a stretch equal to the coded width or past 2:1, or a drawn size past the
 * caps, which no check would have stored.
 */
function videosStandWithTheirSize(s: { map?: SceneMap | undefined; phases?: MapPhase[] | undefined }): boolean {
  const videos = [s.map?.video, ...(s.phases ?? []).map((p) => p.video)];
  return videos.every((v) => v === undefined || videoGeometryProblem(v) === null);
}

function phasesFitTheirGrid(s: { map?: SceneMap | undefined; phases?: MapPhase[] | undefined; phaseId?: string | undefined; phaseGrid?: PhaseGrid | undefined }): boolean {
  const grid = s.phaseGrid;
  const active = s.phases?.find((p) => p.id === s.phaseId);
  // The shape refine above answers for a scene without phases, or with half of them.
  if (!s.phases || !grid || !active || !s.map) return true;
  if (s.phases.some((p) => phaseProblem(grid, p) !== null)) return false;
  const expected = phaseMap(grid, active);
  const map = s.map;
  return (
    map.assetId === expected.assetId &&
    map.widthPx === expected.widthPx &&
    map.heightPx === expected.heightPx &&
    map.cellPx === expected.cellPx &&
    map.originPx.x === expected.originPx.x &&
    map.originPx.y === expected.originPx.y &&
    sameVideo(map.video, expected.video)
  );
}

/**
 * The map's video is the showing phase's, in presence, id and every fact
 * (docs/design/design-v1-animated-maps.md 9.1), since players receive the
 * map and never the phases: a file whose map named another phase's video
 * would send players a video the DM is not showing.
 */
function sameVideo(a: MapVideo | undefined, b: MapVideo | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  const fields = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof MapVideo>;
  return [...fields].every((field) => a[field] === b[field]);
}

const terrain = z.enum(["stone", "wood", "grass", "dirt", "cave", "water", "difficult", "rubble", "pit", "pillar", "stairs"]);
const edgeFeature = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("wall") }),
  z.strictObject({ kind: z.literal("none") }),
  // A grid edge's door may carry its cover (model.ts DoorCover). Free walls take the protocol's door, which has none.
  z.strictObject({ kind: z.literal("door"), state: z.enum(["open", "closed", "locked"]), secret: z.boolean(), discovered: z.boolean(), cover: z.enum(["auto", "drawn"]).optional() }),
  z.strictObject({ kind: z.literal("window") }),
]);
const cellKey = z.string().regex(/^-?\d{1,4},-?\d{1,4}$/);
const edgeKey = z.string().regex(/^-?\d{1,4},-?\d{1,4},[nw]$/);

/** A chunk's stair marks by its stamp (docs/design/design-v1-hex-grids.md HX-D14): compass letters on squares, six facings on hexes. */
const SQUARE_MARKS = /^[.aensw]*$/;
const HEX_MARKS = /^[.a0-5]*$/;
/** A remembered stair's way up by its scene's shape: memory carries no stamp, so its scene's shape is the one it was seen on. */
const SQUARE_WAYS = /^[nesw.]$/;
const HEX_WAYS = /^[0-5.]$/;
const STAIR_FACINGS = "a stair on squares faces n, e, s or w, and one on hexes a side from 0 to 5";

const chunk = z.strictObject({
  sceneId: id,
  cx: z.number().int().min(-100).max(100),
  cy: z.number().int().min(-100).max(100),
  rev,
  cells: z.record(cellKey, terrain),
  edges: z.record(edgeKey, edgeFeature),
  // The protocol's bounds, the 8 cell length and the 1/64 lattice included. The count per scene is checkLimits's.
  walls: z.array(mapSchemas.freeWall).min(1).max(LIMITS.freeWallsPerScene).optional(),
  // Wave 4: each cell's height and stair mark, in the stored forms of BuildChunk, absent when there are none.
  heights: z.string().regex(new RegExp(`^[A-Za-z0-9+/]{${HEIGHTS_CHARS - 1}}=$`)).optional(),
  // Either shape's facings here: the refinement below keeps each to its own stamp.
  up: z.string().regex(new RegExp(`^[.aensw0-5]{${STAIRS_CHARS}}$`)).optional(),
  // Difficult ground marks (docs/design/design-v1-movement.md 6.3), absent when there are none.
  rough: z.string().regex(new RegExp(`^[.d]{${ROUGH_CHARS}}$`)).optional(),
  // The hex shape its cell data was written under, absent for squares (docs/design/design-v1-hex-grids.md HX-D14).
  grid: mapSchemas.gridShape.optional(),
}).refine((c) => c.up === undefined || (c.grid === undefined ? SQUARE_MARKS : HEX_MARKS).test(c.up), {
  message: STAIR_FACINGS,
  path: ["up"],
});

const label = z.strictObject({ id, rev, sceneId: id, x: coord, y: coord, text: shortText, size: z.number().min(0.1).max(20) });

const fogTile = z.strictObject({
  sceneId: id,
  tx: z.number().int().min(0).max(20),
  ty: z.number().int().min(0).max(20),
  rev,
  bits: z.string().length(684),
});

const fogDraft = z.strictObject({ sceneId: id, rev, ops: z.array(fogOpSchema).max(500), grid: mapSchemas.gridShape.optional() });

/**
 * Per-player vision (docs/design/design-v1-per-player-vision.md 6.7): who saw a
 * stop or a turn's start, at most the design's most holders, each sorted
 * with no repeat. A stored log line holds no list: the DM's keeps none once
 * its readers are fixed, and a reader's copy names only them (Tx.settleLog,
 * review PV1-O12).
 */
const sortedIds = (max: number) =>
  z
    .array(id)
    .max(max)
    .refine((ids) => ids.every((m, i) => i === 0 || ids[i - 1]! < m), { message: "not sorted, or a member listed twice" });
const stopSeenBy = sortedIds(MOST_SIGHT_HOLDERS);
const sightHolders = z.strictObject({
  sceneId: id,
  rev,
  entries: z
    .array(z.strictObject({ memberId: id, on: z.boolean() }))
    .max(LIMITS.membersPerRoom)
    .refine((e) => new Set(e.map((h) => h.memberId)).size === e.length, { message: "a player is listed twice" })
    .refine((e) => e.filter((h) => h.on).length <= MOST_SIGHT_HOLDERS, { message: `at most ${MOST_SIGHT_HOLDERS} players see for themselves` }),
});
const exploredTile = fogTile.extend({ memberId: id });

/**
 * A chunk of one layer's memory (docs/design/design-v1-map-discovery.md 5.3), by
 * the bounds the map step's `sys.remember` is held to. A stored chunk is
 * never a player's, so the build chunk above, strict, refuses a player
 * chunk's `known`, `auto` and `upDir`.
 */
const memoryChunk = z.strictObject({
  sceneId: id,
  cx: memorySchemas.chunkIndex,
  cy: memorySchemas.chunkIndex,
  rev,
  memberId: id.optional(),
  ...memorySchemas.memoryEntries.shape,
});
/**
 * A layer's chunks, each under the key the reducer files it by, so no
 * stored chunk is one `layerChunks` never finds: the party's with no
 * member, and a holder's naming theirs.
 */
const memoryChunks = (layer: "party" | "holder") =>
  z.record(z.string().min(1).max(layer === "party" ? 120 : 140), memoryChunk).superRefine((chunks, ctx) => {
    for (const [key, c] of Object.entries(chunks)) {
      const want = layer === "party" ? (c.memberId === undefined ? chunkKey(c.sceneId, c.cx, c.cy) : null) : c.memberId === undefined ? null : holderChunkKey(c.sceneId, c.memberId, c.cx, c.cy);
      if (key !== want) ctx.addIssue({ code: "custom", path: [key], message: layer === "party" ? "not the party's chunk filed by its scene and place" : "not a holder's chunk filed by its scene, member and place" });
    }
  });
const sceneMark = z.strictObject({ sceneId: id, rev });
/** A share mark, `party` once the scene folded (shared/model.ts ShareMark). */
const shareMark = z.strictObject({ sceneId: id, rev, party: z.literal(true).optional(), share: z.number().int().min(0).max(MARKED_SHARE_MOST).optional() });
/** The scenes' marks, each under its own scene's id. */
function marksOf<T extends z.ZodType<{ sceneId: string }>>(mark: T) {
  return z.record(z.string().min(1).max(120), mark).superRefine((marks, ctx) => {
    for (const [key, m] of Object.entries(marks)) if (key !== (m as { sceneId: string }).sceneId) ctx.addIssue({ code: "custom", path: [key], message: "a mark under another scene's id" });
  });
}
const sceneMarks = marksOf(sceneMark);
const shareMarks = marksOf(shareMark);

const feet = z.number().int().min(-100_000).max(100_000);

/**
 * An effect as stored. Its level is a counter from 0 to 99, as the ops
 * take it, but Exhaustion's is the condition's level, 1 to 6, the rule new
 * ops are held to (shared/permissions.ts). A room from before the rule may
 * hold any counter there, so the import brings it within 1 to 6 rather
 * than refusing the backup. It lasts a count of turns or a length of time,
 * never both (docs/design/design-v1-calendar-c2c3.md 4.7).
 */
const effectSchema = actorSchemaForImport.shape.effects.element
  .refine((e) => e.duration === undefined || e.ends === undefined, { message: "an effect lasts turns or a length of time, not both" })
  .transform(withLevelInRange);
const actorStored = actorSchemaForImport.extend({ effects: z.array(effectSchema).max(EFFECTS_STORED_MOST) });

const pathStop = z.strictObject({
  x: coord,
  y: coord,
  elevation: feet,
  uncounted: z.literal(true).optional(),
  seen: z.literal(true).optional(),
  seenBy: stopSeenBy.optional(),
  joinedUnseen: z.literal(true).optional(),
  footprint: z.strictObject({ w: z.number().min(0.5).max(20), h: z.number().min(0.5).max(20), squeeze: z.literal(true).optional() }).optional(),
  // Walking routes (docs/design/design-v1-movement.md 6.2): the leg's corners, at most the path's 100 once legs join, and what it took.
  via: z.array(coord).max(2 * MAX_PATH_CORNERS).optional(),
  moved: z.number().min(0).max(1_000_000).optional(),
  cost: z.number().min(0).max(1_000_000).optional(),
  diag: z.tuple([z.number().min(0).max(1_000_000), z.number().min(0).max(1_000_000)]).optional(),
  routeSeen: z.literal(true).optional(),
  // Attached tokens (docs/design/design-v1-attach.md 7.2): a leg the holder's move took the creature along.
  carried: z.literal(true).optional(),
});

/** What a turn took on floors its creature left (docs/design/design-v1-floors.md phase 2, 5), as a stop's totals read. */
const pathFeet = z.number().min(0).max(1_000_000);
const pathDiag = z.tuple([pathFeet, pathFeet]);
const pathPrior = z.strictObject({ moved: pathFeet.optional(), cost: pathFeet.optional(), diag: pathDiag.optional(), seenDiag: pathDiag });
const tokenPath = z.strictObject({ turn: z.number().int().min(0), prior: pathPrior.optional(), stops: z.array(pathStop).min(1).max(MAX_PATH_STOPS) });
/** A walk a turn's end keeps in its history step (EncounterSnapshot.walks), without the lists of who saw its stops. */
const savedPath = tokenPath.extend({ stops: z.array(pathStop.omit({ seenBy: true })).min(1).max(MAX_PATH_STOPS) });

/** Eighths of a square, at most 3/8 off a token's spot (rules/nudge.ts nudgeBound). */
const nudgeEighths = z.number().int().min(-3).max(3);

const token = z.strictObject({
  id,
  rev,
  sceneId: id,
  kind: z.enum(["pc", "npc", "monster", "object"]),
  name,
  publicName: name.optional(),
  nameHidden: z.boolean(),
  image: imageRef.optional(),
  size: sizeSchema,
  w: z.number().min(0.5).max(20).optional(),
  h: z.number().min(0.5).max(20).optional(),
  x: coord,
  y: coord,
  elevation: z.number().int().min(-100_000).max(100_000),
  height: z.number().int().min(0).max(10_000).optional(),
  rotation: z.number().min(-360).max(360),
  disposition: z.enum(["ally", "neutral", "hostile"]),
  visibility,
  fogExempt: z.boolean(),
  fogExemptAuto: z.boolean(),
  locked: z.boolean(),
  layer: z.enum(["object", "token"]),
  ownerIds: memberIds,
  actor: z.union([z.strictObject({ ref: id }), z.strictObject({ inline: actorStored })]),
  hpVisibility: z.enum(["hidden", "label", "bar", "exact"]),
  number: z.number().int().min(1).max(NUMBERS_MOST).optional(),
  // Backups from before creature numbers have none: such a number counts for nothing until its creature is met.
  met: groupId.optional(),
  // Backups from before change format 74 have none: every kind there is the DM's own pick (shared/dmCharacters.ts).
  kindFollows: z.literal(true).optional(),
  notes: notes.optional(),
  altImages: z.array(imageRef).min(1).max(MAX_ALT_IMAGES).optional(),
  rangeRings: z.array(z.number().int().min(5).max(MAX_RANGE_RING_FT)).min(1).max(MAX_RANGE_RINGS).optional(),
  // Backups from before paths were recorded have none, and those from before stairs no `prior` (docs/design/design-v1-floors.md phase 2, 5).
  path: tokenPath.optional(),
  // Backups from before wave 4 have none of these.
  squeeze: z.literal(true).optional(),
  light: mapSchemas.tokenLight.optional(),
  partyVision: z.boolean().optional(),
  // Backups from before companions have none (docs/design/design-v1-combat-flow.md 4.7). A spent Reaction comes with its token.
  companion: z.strictObject({ of: id, turn: z.enum(["own", "shared", "none"]), reactionUsed: z.literal(true).optional() }).optional(),
  // Backups from before attached tokens have none (docs/design/design-v1-attach.md 8.1).
  attached: z.strictObject({ to: id, kind: z.enum(ATTACH_KINDS), steer: z.literal(true).optional() }).optional(),
  // Backups from before snap off have none (docs/design/design-v1-snap-off.md 5.7). The bound for its size and where it may
  // stand are the room's to check (parseRoomState), since they read its scene.
  nudge: z
    .strictObject({ x: nudgeEighths, y: nudgeEighths })
    .refine((n) => n.x !== 0 || n.y !== 0, { message: "a token drawn between squares is drawn off its spot" })
    .optional(),
});

const character = z.strictObject({
  id,
  rev,
  ownerIds: memberIds,
  name,
  size: sizeSchema,
  defaultImage: imageRef.optional(),
  actor: actorStored,
  // Backups from before character levels have none.
  level: z.number().int().min(1).max(20).optional(),
  // Backups from before stat blocks for player characters have none (docs/design/design-v1-pc-stats.md 3.5).
  stats: pcStatsForImport.optional(),
  // Backups from before the party mark have none, and unmarked is stored as none (docs/design/design-v1-prepared-party.md 5).
  party: z.literal(true).optional(),
  // Backups from before the DM's characters upgrade have none, and take it as they come in (importRoom.ts withDmCharactersUpgrade).
  linesFrom: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  // Backups from before known forms have none. A hand-made empty list passes here, and the remap stores it as none (docs/design/design-v1-known-forms.md 3.1).
  knownForms: knownFormsSchema.optional(),
  // Backups from before re-sync have no record (docs/design/design-v1-resync.md 4).
  ddbSync: ddbSyncForImport.optional(),
  // Backups from before combat uses have no class resources (docs/design/design-v1-combat-controls.md 3.6).
  resources: z
    .array(combatUseSchemas.resourceStored)
    .max(LIMITS.resourcesPerCharacter)
    .refine((list) => new Set(list.map((r) => r.id)).size === list.length, { message: "a resource is listed twice" })
    .optional(),
  // Backups from before the clock have no stamp (docs/design/design-v1-calendar.md 6.6).
  longRest: z.strictObject({ at: clockSchemas.clockTime, clock: id }).optional(),
  // Backups from before spell slots and Hit Point Dice have none of the three (docs/design/design-v1-slots.md 6). A hand-made
  // empty list passes the shape, and the check below refuses it, since the reducer never stores one.
  classes: combatUseSchemas.classLevels.refine((list) => list.length > 0, { message: "no classes is none, never an empty list" }).optional(),
  spent: combatUseSchemas.spentSchema.optional(),
  useRev: rev.optional(),
}).superRefine((c, ctx) => {
  // The one normal form the reducer writes, within the counts the classes give (D-261127-276).
  if (!isNormalSpent(c.spent, c.classes)) ctx.addIssue({ code: "custom", path: ["spent"], message: "spent counts are out of their normal form or past what the classes give" });
});

/** The room's clock (docs/design/design-v1-calendar.md 6.1), by the bounds its ops keep, dawn and dusk too (docs/design/design-v1-calendar-c2c3.md 6.6). */
const roomClock = z.strictObject({ id, rev, t: clockSchemas.clockTime, shown: z.boolean(), calendar: clockSchemas.calendar, daylight: clockSchemas.daylight.optional() });

/*
 * Synced music and sound (docs/design/design-v1-music.md 6.1, 6.3 and 8), by
 * the bounds its ops keep. checkLimits counts none of these collections, so
 * their caps are held here. What a playlist, a scene or what plays names is
 * checked against the room's sounds in parseRoomState (soundProblem).
 */
const { soundUse, soundRepeat, soundFade, soundLevel, soundLength, soundVolume, playingId, playlistSounds, soundAtSchema, firedEffectSchema } = soundSchemas;

/** A stored sound always has its name: only a projection leaves it out (6.5). Its length fits its use with 4.2's allowance, as sound.create and sound.update hold it. */
const sound = z
  .strictObject({ id, rev, name, assetId: id, ms: soundLength, use: soundUse, level: soundLevel.optional() })
  .refine((s) => soundUseFits(s.use, s.ms), { message: "a sound's length does not fit its use", path: ["ms"] });
const playlist = z.strictObject({ id, rev, name, sounds: playlistSounds, shuffle: z.literal(true).optional(), repeat: soundRepeat, fade: soundFade });

/** Entities each under its own id, as Tx files them, at most `max`. */
function byOwnId<T extends z.ZodType<{ id: string }>>(value: T, max: number, what: string) {
  return z
    .record(z.string().min(1).max(120), value)
    .refine((entries) => Object.keys(entries).length <= max, `at most ${max} ${what}`)
    .superRefine((entries, ctx) => {
      for (const [key, entry] of Object.entries(entries)) if (key !== (entry as { id: string }).id) ctx.addIssue({ code: "custom", path: [key], message: "an entry under another id" });
    });
}

/**
 * Loops by their ids. A loop's id is no entity's, so no Tx check stands
 * between it and a key like "constructor", which the server's and the
 * clients' maps keyed by loop id would read as Object.prototype's member.
 * The reducer refuses one (loop.start), and so does this.
 */
const loopKey = playingId.refine((key) => !namesPrototypeMember(key), "that id is reserved");
const playing = z.strictObject({
  rev,
  music: musicRunSchema.nullable(),
  loops: z.record(loopKey, soundAtSchema.extend({ volume: soundVolume })).refine((loops) => Object.keys(loops).length <= SOUND_LIMITS.loops, `at most ${SOUND_LIMITS.loops} background sounds play at once`),
  effects: z.array(firedEffectSchema).max(SOUND_LIMITS.effectsListed),
  dmEffects: z.array(firedEffectSchema).max(SOUND_LIMITS.effectsListed).optional(),
  volume: z.strictObject({ music: soundVolume, effects: soundVolume }),
});

const areaFeet = z.number().min(5).max(1_000);
const template = z.strictObject({
  id,
  rev,
  sceneId: id,
  shape: z.enum(["sphere", "cylinder", "cone", "cube", "line", "emanation"]),
  size: areaFeet,
  width: areaFeet.optional(),
  height: areaFeet.optional(),
  origin: z.strictObject({ x: coord, y: coord, z: z.number().int().min(-100_000).max(100_000) }),
  yaw: z.number().min(-360).max(360),
  pitch: z.number().min(-90).max(90).optional(),
  faceOffset: z.strictObject({ u: z.number().min(-0.5).max(0.5), v: z.number().min(-0.5).max(0.5) }).optional(),
  anchor: z.enum(["bottom", "top"]).optional(),
  attachedTo: id.optional(),
  footprint: z
    .strictObject({
      w: z.number().min(0.5).max(20),
      h: z.number().min(0.5).max(20),
      elevation: z.number().int().min(-100_000).max(100_000),
      height: z.number().min(0).max(10_000),
      // The size a stationary emanation was cast from (docs/design/design-v1-hex-grids.md HX-D11), never custom.
      size: sizeSchema.exclude(["custom"]).optional(),
    })
    .optional(),
  triggers: areaTriggersSchema.optional(),
  oncePerTurn: z.literal(true).optional(),
  slows: areaSlows.optional(),
  includeOrigin: z.boolean(),
  color,
  label: shortText.optional(),
  spell: shortText.optional(),
  casterId: id.optional(),
  ownerId: id,
  visibility,
});

const drawing = z.strictObject({
  id,
  rev,
  sceneId: id,
  kind: z.enum(["free", "line", "rect", "ellipse", "polygon", "arrow", "text", "ruler"]),
  points: z.array(coord).min(2).max(2_000),
  style: z.strictObject({
    stroke: color,
    fill: color.optional(),
    width: z.number().min(0).max(50),
    opacity: z.number().min(0).max(1),
    dash: z.array(z.number().min(0).max(100)).max(8).optional(),
  }),
  text: longText.optional(),
  ownerId: id,
  visibility,
  anchors: z.array(id.nullable()).max(MAX_RULER_STOPS).optional(),
  z: z.array(z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT)).max(MAX_RULER_STOPS).optional(),
  walk: z.literal(true).optional(),
});

const entry = z.strictObject({
  id,
  tokenId: id.optional(),
  characterId: id.optional(),
  label: shortText.optional(),
  value: z.number().int().min(-50).max(100).nullable(),
  tieOrder: z.number().int().min(-100_000).max(100_000),
  groupKey: shortText.optional(),
  hidden: z.boolean(),
  reactionUsed: z.boolean(),
  inLair: z.boolean(),
  advantage: z.enum(["adv", "dis"]).optional(),
  hadTurn: z.literal(true).optional(),
  // Attached tokens (docs/design/design-v1-attach.md 7.1): the round a controlled mount's row is passed over or marks time in.
  skipRound: z.number().int().min(0).max(100_000).optional(),
  markRound: z.number().int().min(0).max(100_000).optional(),
});

const turnStart = z.strictObject({
  entryId: id,
  tokenId: id,
  sceneId: id,
  x: coord,
  y: coord,
  elevation: z.number().int().min(-100_000).max(100_000),
  seen: z.literal(true).optional(),
  seenBy: stopSeenBy.optional(),
  seq: z.number().int().min(0).optional(),
  mounts: z.array(id).min(1).max(LIMITS.turnMounts).optional(),
});

const encounter = z.strictObject({
  rev,
  round: z.number().int().min(0).max(100_000),
  activeEntryId: id.nullable(),
  entries: z.array(entry).max(FAR.rows),
  // Backups from before the turn-start marker have none.
  turnStart: turnStart.optional(),
  startSeq: z.number().int().min(0).optional(),
});

const effectStored = effectSchema;

const encounterSnapshot = z.strictObject({
  encounter,
  effects: z.record(id, z.array(effectStored).max(EFFECTS_STORED_MOST)),
  revealed: z.array(z.strictObject({ tokenId: id, visibility, fogExemptAuto: z.boolean() })).max(FAR.rows),
  legendary: z.strictObject({ holderId: id, actionsUsed: z.number().int().min(0).max(10) }).optional(),
  companionReactions: z.array(id).max(FAR.rows).optional(),
  // What a turn start replaced for each of its creatures (docs/design/design-v1-combat-controls.md 3.3), none in backups from before it.
  turnUses: z
    .array(
      z.strictObject({
        holderId: id,
        record: combatUseSchemas.turnRecord.nullable().optional(),
        marks: combatUseSchemas.uses.optional(),
        actionsUsed: z.number().int().min(0).max(10).optional(),
        link: z.string().min(1).max(100).optional(),
      }),
    )
    .max(FAR.rows)
    .optional(),
  // The row flags a Next changed (design 9.4), none in backups from before op version 21.
  turnFlags: z
    .array(z.strictObject({ entryId: id, flags: z.array(z.enum(TURN_FLAGS)).min(1).max(TURN_FLAGS.length) }))
    .max(FAR.rows)
    .optional(),
  // What a Next changed in each creature's effects, and a turn whose row has left the fight (design 9.4, op version 21).
  effectChanges: z
    .array(
      z.strictObject({
        holderId: id,
        ended: z.array(z.strictObject({ at: z.number().int().min(0).max(EFFECTS_STORED_MOST), effect: effectStored })).max(EFFECTS_STORED_MOST).optional(),
        // A Next crosses each row's boundary once at most, so a count it lowered is one less (rules/durations.ts tickEffects).
        counted: z
          .array(z.strictObject({ id: effectIdSchema, from: durationRemainingSchema, to: durationRemainingSchema }).refine((c) => c.to === c.from - 1, "a count a Next lowered is one less than it was"))
          .max(EFFECTS_STORED_MOST)
          .optional(),
        asked: z.array(z.strictObject({ id: effectIdSchema, from: effectDueSchema.nullable(), to: effectDueSchema })).max(EFFECTS_STORED_MOST).optional(),
      }),
    )
    // One for each creature a Next changed, as `effects` holds them: up to every creature in the room, which the state's byte limit bounds.
    .optional(),
  resumesGone: z.literal(true).optional(),
  // The walks of the turn a Next ended (op version 65), none in backups from before it.
  walks: z
    .array(z.strictObject({ tokenId: id, sceneId: id, x: coord, y: coord, elevation: z.number().int().min(-100_000).max(100_000), path: savedPath }))
    .max(FAR.tokens)
    .optional(),
  at: iso,
});

// Wave 5 (docs/design/design-v1-dm-tools.md). Counts and byte sizes are checkLimits's.

/** A stored block keeps whether a secret is revealed, which only `journal.reveal` changes. */
const journalBlock = z.strictObject({
  id: dmToolSchemas.journalBlockId,
  text: notes,
  secret: z.strictObject({ revealed: z.boolean() }).optional(),
});
const journalPage = z
  .strictObject({
    id,
    rev,
    title: name,
    folder: mapSchemas.folderName.optional(),
    access: dmToolSchemas.journalAccess,
    blocks: z.array(journalBlock).max(LIMITS.journalBlocksPerPage),
  })
  .refine((p) => new Set(p.blocks.map((b) => b.id)).size === p.blocks.length, { message: "a page lists a block twice" });

/** The put op's bounds, with its rev. */
const pin = z.strictObject({ ...dmToolSchemas.pinInput.shape, rev });

const rollAnswerFields = {
  choice: dmToolSchemas.rollChoiceIndex.optional(),
  total: dmToolSchemas.rollTotal.optional(),
  result: dmToolSchemas.rollResult.optional(),
  noRoll: z.literal(true).optional(),
  // Wave 7: a rolled answer's dice and provenance (docs/design/design-v1-dice.md 5.1, docs/design/design-v1-roll-request.md 1.1).
  tag: id.optional(),
  dice: diceSchemas.diceResult.optional(),
  typedBonus: z.literal(true).optional(),
  mark: dmToolSchemas.rollResult.optional(),
  changed: rollAnswerSchemas.rollChange.optional(),
};
const rollTarget = z
  .strictObject({
    tokenId: id.optional(),
    characterId: id.optional(),
    ...rollAnswerFields,
    by: id.optional(),
    previous: z.strictObject(rollAnswerFields).optional(),
    change: rollAnswerSchemas.rollChange.optional(),
    retype: z.literal(true).optional(),
  })
  .refine((t) => (t.tokenId === undefined) !== (t.characterId === undefined), { message: "a roll target is one token or one character" });
/** Never with `dcHidden`, which only player projections carry. */
const rollRequest = z.strictObject({
  id,
  rev,
  test: dmToolSchemas.rollTest,
  dc: dmToolSchemas.rollDc.optional(),
  dcShown: z.boolean(),
  resultShown: z.boolean(),
  note: shortText.optional(),
  spell: z.literal(true).optional(),
  cause: z.literal("saveEnds").optional(),
  ends: z.strictObject({ effect: effectIdSchema, occurrence: id }).optional(),
  at: iso,
  targets: z.array(rollTarget).min(1).max(LIMITS.rollTargets),
});

/** A player's ask for saves (docs/design/design-v1-player-save-spell.md 5.2), as its op carries it with what the server wrote. */
const castAsk = z
  .strictObject({
    ...castSchemas.castInput.shape,
    rev,
    by: id,
    rolled: z.array(castSchemas.castRolled).min(1).max(LIMITS.diceBatchesPerTag * LIMITS.diceRollsPerOp).optional(),
    at: iso,
    onFloor: z.literal(true).optional(),
  })
  .refine((c) => (c.area === undefined) !== (c.targets === undefined), { message: "an ask names an area or its targets, one of the two" });

/** A handout of pages has them in order (docs/design/design-v1-pdf-handouts.md 3.3). One image has none. */
const handout = z.strictObject({
  id,
  rev,
  assetId: id,
  pages: handoutSchemas.handoutPages.optional(),
  title: name,
  to: handoutSchemas.handoutTo,
  shownAt: iso,
});

/** A document of handout pages, with its create op's bounds (docs/design/design-v1-pdf-handouts.md 3.2). The room's page count is `checkLimits`'s. */
const handoutDoc = z.strictObject({ id, rev, title: name, pages: handoutSchemas.handoutPages, createdAt: iso });

/** The create op's bounds. The byte limits for one monster and for all of them are `checkLimits`'s. */
const monster = z.strictObject({ id, rev, ...statBlockFields });

/** A companion's stat block, with its create op's bounds. Its size and the character's and room's totals are `checkLimits`'s. */
const companionBlock = z.strictObject({ id, rev, characterId: id, fromSrd: srdIdSchema.optional(), ...statBlockFields });

/** An SRD monster's default image, keyed by its SRD id. The count is `checkLimits`'s. */
const srdImage = z.strictObject({ id: srdIdSchema, rev, image: imageRef });

/** The create op's bounds. The count is `checkLimits`'s. */
const savedEncounter = z.strictObject({ id, rev, ...savedEncounterFieldsForImport });

/** The put op's bounds, with the scene the op named. Counts are `checkLimits`'s. */
const stamp = z.strictObject({ ...mapSchemas.stampFields, rev, sceneId: id });
const light = z.strictObject({ ...mapSchemas.lightFields, rev, sceneId: id });

const effectKey = z.enum([...CONDITION_KEYS, ...STATUS_KEYS, "custom"]);
const lifeState = z.enum(["alive", "dying", "stable", "dead"]);
const holder = { tokenId: id.optional(), characterId: id.optional(), seen: z.literal(true).optional() };
const hpNumber = z.number().int().min(0).max(100_000);
const hpValues = z.strictObject({ cur: hpNumber, max: hpNumber, temp: hpNumber });
const vitals = z.strictObject({ hp: hpValues, life: lifeState, deathSaves: z.strictObject({ ok: z.number().int().min(0).max(3), fail: z.number().int().min(0).max(3) }) });
/**
 * An id an HP line's source holds, within the width every one counts at
 * (shared/limits.ts ID_BYTES, D-261222-275): the reducer records no wider
 * creature, and members' ids are minted narrower.
 */
const sourceId = id.refine(fitsIdBytes, { message: "an id wider than a source holds" });
/**
 * Where an HP change came from (docs/design/design-v1-damage-source.md 3.6),
 * its structure only: at most the bound of the largest roster a room holds.
 * The bound of the room's own roster is checked once the import has pruned
 * the views of members it does not hold (importRoom.ts).
 */
const hpSource = z.strictObject({
  by: sourceId,
  dm: z.literal(true).optional(),
  rolled: z.literal(true).optional(),
  roller: sourceId.optional(),
  creatures: z
    .array(z.union([z.strictObject({ tokenId: sourceId }), z.strictObject({ characterId: sourceId })]))
    .min(1)
    .max(sourceRefs(LIMITS.membersPerRoom))
    .optional(),
  more: z.number().int().min(1).max(SOURCE_MORE_MOST).optional(),
});
/** Which roll a dice line is part of, and which one an HP line came from. */
const rollBatch = z.string().regex(/^[A-Za-z0-9_-]{16}$/);
const logEvent = z.discriminatedUnion("type", [
  correctionLogEventSchema,
  z.strictObject({
    type: z.literal("hp"),
    ...holder,
    change: z.enum(["damage", "heal", "set", "temp"]),
    amount: hpNumber.optional(),
    crit: z.boolean().optional(),
    label: z.enum(["Healthy", "Bloodied", "Dying", "Dead"]).optional(),
    // Lines from before the HP log kept these have none of them.
    left: hpValues.optional(),
    revert: z
      .strictObject({
        before: vitals,
        after: vitals,
        added: z.array(effectStored).max(EFFECTS_STORED_MOST).optional(),
        removed: z.array(effectStored).max(EFFECTS_STORED_MOST).optional(),
        anchors: z.record(id, z.union([z.strictObject({ tokenId: id }), z.strictObject({ characterId: id })])).optional(),
        shapeTemp: z.strictObject({ before: actorSchemaForImport.shape.srdId, after: actorSchemaForImport.shape.srdId }).optional(),
        record: combatUseSchemas.turnRecordId.optional(),
      })
      .optional(),
    back: z.literal(true).optional(),
    of: z.string().regex(/^\d{1,18}:\d{1,6}$/).optional(),
    undone: z.literal(true).optional(),
    batch: rollBatch.optional(),
    source: hpSource.optional(),
  }),
  z.strictObject({ type: z.literal("life"), ...holder, life: lifeState }),
  // A creature's use of a limited ability (docs/design/design-v1-combat-controls.md 8).
  z.strictObject({
    type: z.literal("use"),
    ...holder,
    what: z.enum(["legendary", "resist", "ability", "resource", "slot", "pact", "hitDie"]),
    name: combatUseSchemas.useName.optional(),
    cost: z.number().int().min(1).max(LIMITS.resourcePoolMax).optional(),
    left: z.number().int().min(0).max(LIMITS.resourcePoolMax).optional(),
    max: z.number().int().min(0).max(LIMITS.resourcePoolMax).optional(),
    back: z.literal(true).optional(),
    hidden: z.literal(true).optional(),
    level: z.number().int().min(1).max(9).optional(),
    die: combatUseSchemas.hitDieSize.optional(),
  }),
  z.strictObject({ type: z.literal("effect"), ...holder, key: effectKey, action: z.enum(["add", "remove", "expire", "pause", "hide", "show"]), spell: shortText.optional(), hidden: z.literal(true).optional() }),
  z.strictObject({ type: z.literal("concentration"), ...holder, dc: z.number().int().min(0).max(30).optional(), spell: shortText.optional(), ended: z.boolean().optional(), hidden: z.literal(true).optional(), exact: z.literal(true).optional(), asks: z.enum(["pc", "dm"]).optional() }),
  z.strictObject({ type: z.literal("saveEnds"), ...holder, effectId: effectIdSchema, key: effectKey, ability: z.enum(ABILITY_KEYS), dc: z.number().int().min(1).max(50) }),
  z.strictObject({ type: z.literal("deathSave"), ...holder, ok: z.number().int().min(0).max(3), fail: z.number().int().min(0).max(3), exact: z.literal(true).optional() }),
  z.strictObject({
    type: z.literal("rest"),
    ...holder,
    kind: z.enum(["short", "long"]),
    amount: hpNumber.optional(),
    left: hpValues.optional(),
    label: z.enum(["Healthy", "Bloodied", "Dying", "Dead"]).optional(),
  }),
  z.strictObject({
    type: z.literal("turn"),
    entryId: id,
    round: z.number().int().min(0).max(100_000),
    seen: z.literal(true).optional(),
    back: z.literal(true).optional(),
    to: id.optional(),
    toSeen: z.literal(true).optional(),
  }),
  z.strictObject({
    type: z.literal("area"),
    templateId: id,
    tokenId: id,
    trigger: z.enum(["enter", "turnStart", "turnEnd"]),
    area: shortText,
    moved: z.literal(true).optional(),
    seen: z.literal(true).optional(),
    hidden: z.literal(true).optional(),
  }),
  z.strictObject({ type: z.literal("encounter"), action: z.enum(["start", "end"]) }),
  z.strictObject({
    type: z.literal("clock"),
    date: clockSchemas.clockDate,
    by: clockSchemas.clockStep.optional(),
    why: z.enum(["longRest", "set", "start"]).optional(),
    from: z.enum(["undo", "redo"]).optional(),
    claim: id.optional(),
  }),
  z.strictObject({ type: z.literal("handout"), handoutId: id }),
  z.strictObject({ type: z.literal("member"), memberId: id, action: z.enum(["join", "kick", "dm", "undm", "remove"]) }),
  z.strictObject({ type: z.literal("teleport"), tokenId: id, past: z.enum(["wall", "ledge", "unknown"]) }),
  z.strictObject({ type: z.literal("companion"), tokenId: id, characterId: id, memberId: id, name }),
  z.strictObject({ type: z.literal("characterDeleted"), characterId: id, memberId: id, name, tokens: count, companions: count, rows: count }),
  z.strictObject({
    type: z.literal("roll"),
    test: dmToolSchemas.rollTest,
    tokenId: id.optional(),
    characterId: id.optional(),
    choice: dmToolSchemas.rollChoiceIndex.optional(),
    dc: dmToolSchemas.rollDc.optional(),
    dcShown: z.literal(true).optional(),
    resultShown: z.literal(true).optional(),
    total: dmToolSchemas.rollTotal.optional(),
    result: dmToolSchemas.rollResult.optional(),
    noRoll: z.literal(true).optional(),
    dice: diceSchemas.diceResult.optional(),
    typedBonus: z.literal(true).optional(),
    tag: id.optional(),
    changed: rollAnswerSchemas.rollChange.optional(),
    mark: z.literal(true).optional(),
  }),
  // A player's ask for saves and its end (docs/design/design-v1-player-save-spell.md 5.2).
  z.strictObject({
    type: z.literal("cast"),
    castId: id,
    tokenId: id,
    spell: castSchemas.castInput.shape.spell,
    slot: castSchemas.castInput.shape.slot,
    end: castSchemas.castEnd.optional(),
  }),
  // A free roll's line with what was drawn (docs/design/design-v1-dice.md 5.3).
  z.strictObject({
    type: z.literal("dice"),
    tag: id.optional(),
    part: z.number().int().min(0).max(LIMITS.diceBatchesPerTag - 1).optional(),
    batch: rollBatch.optional(),
    // The attack whose critical hit this damage spent, by its batch.
    spent: rollBatch.optional(),
    by: id,
    to: z.enum(["all", "dm"]),
    openTo: z.array(id).max(LIMITS.membersPerRoom).optional(),
    dc: dmToolSchemas.rollDc.optional(),
    ac: dmToolSchemas.rollDc.optional(),
    rolls: z
      .array(
        z.strictObject({
          ...diceSchemas.diceResult.shape,
          label: shortText.max(LIMITS.diceLabelChars).optional(),
          tokenId: id.optional(),
          characterId: id.optional(),
          seen: z.literal(true).optional(),
          critOn: diceSchemas.critOn.optional(),
          initiative: z.literal(true).optional(),
          save: z.enum(ABILITY_KEYS).optional(),
          hidden: z.literal(true).optional(),
          unseen: z.literal(true).optional(),
          type: z.enum(DAMAGE_TYPES).optional(),
          hitDie: combatUseSchemas.hitDieSize.optional(),
        }),
      )
      .max(LIMITS.diceRollsPerOp),
  }),
]);

/** How a trap went off (TrapHow). */
const trapHow = z.enum(["enter", "leave", "turnStart", "turnEnd", "cross", "open", "hand"]);
const lineId = z.string().regex(/^\d{1,18}:\d{1,6}$/);

/** A trap's waiting occurrence (docs/design/design-v1-traps.md 6.1), as the reducer stores it. */
const trapDue = z.strictObject({
  id: lineId,
  at: iso,
  how: trapHow,
  by: z.array(id).max(LIMITS.trapBy),
  more: count.optional(),
  hits: z.array(id).max(LIMITS.trapHits),
  hitsMore: count.optional(),
  perceived: z.literal(true).optional(),
  hidden: z.literal(true).optional(),
  acted: z.literal(true).optional(),
});

/** A trap as stored: its op fields with what the reducer writes, uses down to 0, who the hint named and its occurrences. */
const trap = z.strictObject({
  id: trapSchemas.plainId,
  rev,
  sceneId: id,
  name: trapSchemas.trapName,
  zone: trapSchemas.trapZone,
  state: z.enum(["armed", "sprung", "disarmed"]),
  found: z.boolean(),
  rig: trapSchemas.trapRigInput
    .extend({
      usesLeft: z.number().int().min(0).max(99).optional(),
      noticedBy: id.optional(),
      due: z.array(trapDue).max(LIMITS.trapDuePerTrap).optional(),
    })
    // A trapdoor drops what stands on its squares and a pit lowers them (docs/design/design-v1-floors.md phase 4, 4.6).
    .refine((rig) => rig.pit === undefined || rig.below === undefined, { message: PIT_OR_BELOW, path: ["below"] })
    .optional(),
  // The hex shape its zone was written under, absent for squares (docs/design/design-v1-hex-grids.md HX-D14).
  grid: mapSchemas.gridShape.optional(),
});

/**
 * The newest op a backup's stairs may say placed them: an import starts its
 * op sequence past it (remap.ts lastLineSeq), so it keeps to the bound of
 * every seq a file names, importRoom.ts IMPORT_LIMITS.lineSeq, and a file
 * past it is refused in words that name the stairs.
 */
export const MADE_MOST = 2 ** 48;

/** A cell's key index on any scene, as an op's squares take it (grid.ts cellIndexMost). */
const sceneCell = z.number().int().min(0).max(cellIndexMost(MAX_SCENE_CELLS));
const linkSide = z.number().int().min(1).max(LIMITS.openingSide);

/**
 * An end of stairs, a ladder or an opening as stored (docs/design/design-v1-floors.md
 * phase 2, 2, and phase 4, 3): its op's fields with what the reducer writes,
 * stairs and ladders within their side, and an opening never locked or
 * hidden. How the two ends and their floors fit together is floorProblem's
 * to check, below.
 */
const floorLink = z
  .strictObject({
    id: trapSchemas.plainId,
    rev,
    sceneId: id,
    to: id,
    pair: trapSchemas.plainId,
    rect: z.strictObject({ x: sceneCell, y: sceneCell, w: linkSide, h: linkSide }),
    kind: z.enum(["stairs", "ladder", "opening"]),
    locked: z.literal(true).optional(),
    hidden: z.literal(true).optional(),
    grid: mapSchemas.gridShape.optional(),
    ground: z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT),
    made: z.number().int().min(0).max(MADE_MOST, { message: "stairs placed past the newest op a backup may name" }),
  })
  .superRefine((end, ctx) => {
    if (end.kind === "opening") {
      if (end.locked) ctx.addIssue({ code: "custom", path: ["locked"], message: "Openings can't be locked." });
      if (end.hidden) ctx.addIssue({ code: "custom", path: ["hidden"], message: "Openings can't be hidden." });
      return;
    }
    for (const side of ["w", "h"] as const) if (end.rect[side] > LIMITS.floorLinkSide) ctx.addIssue({ code: "custom", path: ["rect", side], message: STAIRS_SIDE_WORDS });
  });

/**
 * A fall card as stored (docs/design/design-v1-floors.md phase 4, 4.4): a
 * restore's shape, made by an op a backup may name, whose seq leads its id.
 */
const fallCard = fallSchemas.fallCard
  .extend({ made: z.number().int().min(0).max(MADE_MOST, { message: "a fall made past the newest op a backup may name" }) })
  .refine((card) => card.id.startsWith(`${card.made}:`), { message: "a fall card's id names the op it was made in", path: ["id"] });

/** The lines of the two trap logs (docs/design/design-v1-traps.md 6.3). */
const trapLine = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("trap"),
    trapId: id,
    sceneId: id,
    name: trapSchemas.trapName,
    how: trapHow,
    by: z.array(id).max(LIMITS.trapBy),
    more: count.optional(),
    hits: count,
    did: z.array(z.strictObject({ action: z.number().int().min(-1).max(LIMITS.trapActions - 1), ok: z.boolean() })).max(LIMITS.trapActions + 1),
    seen: z.array(z.number().int().min(0).max(LIMITS.trapBy - 1)).max(LIMITS.trapBy).optional(),
    hidden: z.literal(true).optional(),
    sound: z.enum(TRAP_SOUNDS).optional(),
  }),
  z.strictObject({ type: z.literal("trapSeen"), by: z.array(id).max(LIMITS.trapBy), more: count.optional(), message: trapSchemas.trapMessage, sound: z.enum(TRAP_SOUNDS).optional() }),
  z.strictObject({ type: z.literal("trapNotice"), trapId: id, sceneId: id, tokenId: id, passive: z.number().int().min(0).max(60), dc: dmToolSchemas.rollDc }),
]);
const trapLogEntry = z.strictObject({ id: lineId, at: iso, kind: z.literal("event"), data: trapLine });

/** Who read a part of a shared line (LineParts): members of the room, which holds at most `membersPerRoom`. */
const partReaders = z.array(id).max(LIMITS.membersPerRoom);

/**
 * An HP line's source by reader (LineParts `source`): any player's under
 * `""` and a member's under their id, at most one for every member a room
 * holds and any player, each at most two indices. That each index names
 * one of the line's stored creatures is the line's own check (logEntry).
 */
const sourceViews = z
  .record(z.union([z.literal(""), id]), z.array(z.number().int().min(0)).max(2))
  .refine((views) => Object.keys(views).length <= LIMITS.membersPerRoom + 1, { message: `at most ${LIMITS.membersPerRoom + 1} readers of a source` });

const logEntry = z.strictObject({
  id: z.string().regex(/^\d{1,18}:\d{1,6}$/),
  at: iso,
  kind: z.enum(["chat", "whisper", "event"]),
  from: id.optional(),
  to: z.array(id).max(MAX_OWNERS).optional(),
  text: longText.optional(),
  // Which message an edit names is the log's to check (editProblem).
  revises: lineId.optional(),
  data: logEvent.optional(),
  parts: z
    .strictObject({
      correction: z.array(z.strictObject({ key: z.string().min(1).max(160), owner: z.boolean(), characterId: id.optional(), fields: z.array(z.string().min(1).max(40)).max(30).optional(), name: z.string().min(1).max(200).optional() })).max(MAX_RESTORE_ENTRIES).optional(),
      exact: partReaders.optional(),
      label: partReaders.optional(),
      to: partReaders.optional(),
      rolls: z.array(partReaders.nullable()).max(LIMITS.diceRollsPerOp).optional(),
      source: sourceViews.optional(),
      check: z.strictObject({ on: z.array(effectIdSchema).max(MAX_ASKED).optional(), undone: z.literal(true).optional(), passed: z.strictObject({ op: z.number().int().min(0), undone: z.literal(true).optional() }).optional(), marked: z.literal(true).optional() }).optional(),
    })
    .optional(),
  copyOf: lineId.optional(),
}).refine(
  (line) => {
    const views = line.parts?.source;
    if (views === undefined) return true;
    if (line.data?.type !== "hp" || line.data.source === undefined) return false;
    const stored = line.data.source.creatures?.length ?? 0;
    return Object.values(views).every((at) => at.every((i) => i < stored));
  },
  { message: "a source's readers name only its creatures", path: ["parts", "source"] },
);

const record = <T extends z.ZodType>(value: T) => z.record(z.string().min(1).max(120), value);

/** One audience's pairs of the record of a turn's reminders (RoomState.reminded), each under its caps. */
const remindedPairs = (cap: number, bytes: number) =>
  z
    .record(id, z.record(id, z.number().int().min(1).max(7)))
    .refine((pairs) => Object.values(pairs).reduce((n, tokens) => n + Object.keys(tokens).length, 0) <= cap, `at most ${cap} reminders`)
    .refine((pairs) => serializedBytes(pairs) <= bytes, `at most ${bytes} bytes of reminders`);
const reminded = z.strictObject({
  shared: remindedPairs(LIMITS.remindedShared, LIMITS.remindedSharedBytes).optional(),
  players: z
    .record(id, remindedPairs(LIMITS.remindedPerPlayer, LIMITS.remindedPerPlayerBytes))
    .refine((players) => Object.keys(players).length <= LIMITS.membersPerRoom, `at most ${LIMITS.membersPerRoom} players`)
    .optional(),
  dm: remindedPairs(LIMITS.remindedDm, LIMITS.remindedDmBytes).optional(),
});

export const roomStateSchema = z.strictObject({
  saveOutcomes: saveOutcomeLedgerSchema.optional(),
  meta,
  members: record(member),
  scenes: record(scene),
  buildChunks: record(chunk),
  labels: record(label),
  fogTiles: record(fogTile),
  fogDrafts: record(fogDraft),
  tokens: record(token),
  characters: record(character),
  templates: record(template),
  drawings: record(drawing),
  encounter: encounter.nullable(),
  encounterHistory: z.array(encounterSnapshot).max(20),
  handouts: record(handout),
  log: z.array(logEntry).max(MAX_LOG_LINES),
  monsters: record(monster),
  srdImages: z.record(srdIdSchema, srdImage),
  savedEncounters: record(savedEncounter),
  stamps: record(stamp),
  lights: record(light),
  // The party's explored layer, in the fog tiles' shape (docs/design/design-v1-maps-vision.md 4.3.3).
  exploredTiles: record(fogTile),
  // Per-player vision (docs/design/design-v1-per-player-vision.md 6.7). A backup from before it reaches this schema through the
  // snapshot migration, which adds them empty. A holder's tile key names its scene, member and place, longer than an id.
  holders: record(sightHolders),
  exploredBy: z.record(z.string().min(1).max(140), exploredTile),
  // Wave 5. A backup from before them reaches this schema through the snapshot migration, which adds them empty.
  journal: record(journalPage),
  pins: record(pin),
  rolls: record(rollRequest),
  // PDF handouts. A backup from before them reaches this schema through the snapshot migration, which adds them empty.
  handoutDocs: record(handoutDoc),
  // Companion stat blocks. A backup from before them reaches this schema through the snapshot migration, which adds them empty.
  companionBlocks: record(companionBlock),
  // Players' asks for saves. A backup from before them reaches this schema through the snapshot migration, which adds them empty.
  casts: record(castAsk),
  // Traps and their two logs. A backup from before them reaches this schema through the snapshot migration, which adds them empty.
  traps: record(trap),
  trapLog: z.array(trapLogEntry).max(LIMITS.trapLogLines),
  trapSeen: z.array(trapLogEntry).max(LIMITS.trapSeenLines),
  // The record of the running turn's reminders, which an export may carry and the import leaves behind (remap.ts).
  reminded: reminded.optional(),
  // The newest DM line a shed took out (RoomState.dmLogShed), which an export may carry and the import leaves behind (remap.ts).
  dmLogShed: lineId.optional(),
  // Map discovery (docs/design/design-v1-map-discovery.md 5.3, 5.5). A backup from before it reaches this schema through the
  // snapshot migration, which adds them empty, and an import that carries none starts with none. A holder's chunk key
  // names its scene, member and place, longer than an id.
  memory: memoryChunks("party").default({}),
  memoryBy: memoryChunks("holder").default({}),
  playedScenes: sceneMarks.default({}),
  memoryShared: shareMarks.default({}),
  // The floors players reached (docs/design/design-v1-floors.md 9). Backups from before floors have none, which reads as none.
  openFloors: sceneMarks.optional(),
  // Stairs, ladders and openings (docs/design/design-v1-floors.md phase 2, phase 4). Backups from before them have none,
  // which reads as none. Each pair joins two floors of a scene, so the scenes a room may hold bound how many ends it holds.
  floorLinks: byOwnId(floorLink, LIMITS.floorLinksPerScene * LIMITS.scenesPerRoom, "ends of stairs, ladders and openings").optional(),
  // Fall cards (docs/design/design-v1-floors.md phase 4, 4.4). Backups from before them have none, which reads as none.
  falls: byOwnId(fallCard, fallSchemas.fallsMost, "fall cards").optional(),
  // The in-game clock. Backups from before it have none, and absent and null both read as none (docs/design/design-v1-calendar.md 6.6).
  clock: roomClock.nullable().optional(),
  // Synced music and sound. Backups from before it have none, which reads as an empty library and silence, and absent and
  // null `playing` both read as silence (docs/design/design-v1-music.md 6.7).
  sounds: byOwnId(sound, SOUND_LIMITS.soundsPerRoom, "sounds").optional(),
  playlists: byOwnId(playlist, SOUND_LIMITS.playlistsPerRoom, "playlists").optional(),
  playing: playing.nullable().optional(),
  // The count of creature number groups. Backups from before it have none, which reads as none made.
  numbering: z.strictObject({ rev, groups: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).optional(),
});

const SOUND_WANTED: Record<SoundUse, string> = { music: "not a music sound of the room", loop: "not a background sound of the room", effect: "not an effect of the room" };

/** Ids of a record in a fixed order, so the same file always gets the same first refusal. */
function sortedKeys(record: Readonly<Record<string, unknown>> | undefined): string[] {
  return Object.keys(record ?? {}).sort();
}

/**
 * What names a sound or a playlist names one the room holds, under the use
 * it plays as, as every op leaves a room (docs/design/design-v1-music.md 6.3
 * and 6.6): a playlist's tracks and a scene's one track are music, a scene's
 * playlist exists, a scene's background sounds and the playing loops are
 * Background, and the live run's order and `next` are music. An effect
 * entry is history and may name any sound, present or not, and a run's
 * playlist is a label that may name a deleted one, whose tracks the run's
 * order need not match, since the queue's edits change the order once it
 * starts (docs/design/design-v1-music-player.md 6.1).
 * Otherwise an imported room would play a gap or a sound as the wrong kind,
 * or refuse its own next tick.
 */
function soundProblem(state: RoomState): string | null {
  const sounds = state.sounds ?? {};
  const named = (path: string, soundId: string, use: SoundUse) => (lengthAs(sounds, soundId, use) === undefined ? `${path}: ${SOUND_WANTED[use]}` : null);
  const first = (problems: (string | null)[]) => problems.find((p) => p !== null) ?? null;
  for (const id of sortedKeys(state.playlists)) {
    const problem = first(state.playlists![id]!.sounds.map((soundId, i) => named(`playlists.${id}.sounds.${i}`, soundId, "music")));
    if (problem) return problem;
  }
  for (const id of sortedKeys(state.scenes)) {
    const sound = state.scenes[id]!.sound;
    if (!sound) continue;
    const music = sound.music;
    if (music?.playlistId !== undefined && !Object.hasOwn(state.playlists ?? {}, music.playlistId)) return `scenes.${id}.sound.music.playlistId: not a playlist of the room`;
    const problem = first([
      music?.soundId === undefined ? null : named(`scenes.${id}.sound.music.soundId`, music.soundId, "music"),
      ...sound.loops.map((loop, i) => named(`scenes.${id}.sound.loops.${i}.soundId`, loop.soundId, "loop")),
    ]);
    if (problem) return problem;
  }
  const playing = state.playing;
  if (!playing) return null;
  const run = playing.music;
  return first([
    // `now` is the order's track at the run's index (musicRunSchema), so the order answers for it.
    ...(run?.order ?? []).map((soundId, i) => named(`playing.music.order.${i}`, soundId, "music")),
    run?.next ? named("playing.music.next.soundId", run.next.soundId, "music") : null,
    ...sortedKeys(playing.loops).map((id) => named(`playing.loops.${id}.soundId`, playing.loops[id]!.soundId, "loop")),
  ]);
}

const GROUPS_BELOW = "the count of creature number groups is below a group id the room holds";

/** Why the room's count of creature number groups is below a scene's group id or a creature's mark, in a fixed order, or null. */
function numberingProblem(state: RoomState): string | null {
  const groups = state.numbering?.groups ?? 0;
  for (const id of sortedKeys(state.scenes)) {
    const names = state.scenes[id]!.numbers?.names ?? {};
    for (const name of Object.keys(names).sort()) if (names[name]![0] > groups) return `scenes.${id}.numbers: ${GROUPS_BELOW}`;
  }
  for (const id of sortedKeys(state.tokens)) if ((state.tokens[id]!.met ?? 0) > groups) return `tokens.${id}.met: ${GROUPS_BELOW}`;
  return null;
}

/**
 * Why a log line that says it edits a message does not, in the log's
 * order, or null. An edit is itself a chat everyone reads or a whisper with
 * its own recipients, names a line before it, and is that message's own edit
 * where the file holds it (shared/chatEdits.ts editMatches): never an edit
 * of an edit, of a private chat or of another's message, so no file pins
 * words on a line their writer could not edit, or a public edit on a
 * private one. The message may be missing, since a room's log keeps only its
 * newest lines. A hand-made file may give several lines one id, and then
 * the edit has to match each of them.
 */
function editProblem(state: RoomState): string | null {
  const named = new Map<string, LogEntry[]>();
  for (const { revises } of state.log) if (revises !== undefined) named.set(revises, []);
  if (named.size === 0) return null;
  for (const line of state.log) named.get(line.id)?.push(line);
  for (const [i, line] of state.log.entries()) {
    const { revises, ...message } = line;
    if (revises === undefined) continue;
    if (!isEditableRoot(message) || compareLogIds(revises, line.id) >= 0 || !named.get(revises)!.every((root) => editMatches(line, root))) {
      return `log.${i}.revises: a message edit does not match its message`;
    }
  }
  return null;
}

const NUDGE_PLACE = "a token is drawn between squares only on a square scene, standing unsqueezed on its own square, at most 3/8 of a square off it (1/8 for one that snaps to half squares)";

/**
 * The stored state an import's room.json holds, checked whole. A sync
 * record whose `at` is more than a day past the import's time takes the
 * import's time instead (docs/design/design-v1-resync.md 4). The record and its
 * base stay, so the next re-sync still compares three ways, and no record
 * from the future reaches a stored room, where the next stamp would follow it.
 */
export function parseRoomState(value: unknown, now = Date.now()): { ok: true; state: RoomState } | { ok: false; message: string } {
  const parsed = roomStateSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: `${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}` };
  }
  const state = parsed.data as RoomState;
  // A stamp speaks only for grid-keyed content (HX-D14). One on a chunk without any, as a backup made by hand may put on
  // free walls, names no grid, and the room keeps none, so no rule reads the chunks of its scene by it.
  for (const [key, chunk] of Object.entries(state.buildChunks)) {
    if (chunk.grid === undefined || holdsGridKeys(chunk)) continue;
    const { grid: _grid, ...rest } = chunk;
    state.buildChunks[key] = rest;
  }
  // Cell data stands only on the shape it was written for, and a hex scene holds only what its phase supports
  // (docs/design/design-v1-hex-grids.md HX-D14), as every op leaves a room. A backup made by hand can break that, and the
  // rules would read its square keys as hexes.
  for (const scene of Object.values(state.scenes).sort(compareById)) {
    // A hex scene never reads as a file's own square grid (D-261026-8), as `scene.create` and the map ops refuse it.
    if (isHex(sceneGrid(scene)) && cameWithGrid(scene)) return { ok: false, message: `scenes.${scene.id}: ${OWN_SQUARE_GRID}` };
    // A square scene's wire may keep ends on the 1/64 lattice, as a room imported after hex phase H2 and before the
    // import checked them can (FU43-DATA-01). The rules read such ends exactly, and an edit that leaves the zone keeps
    // them (reducer/traps.ts trapProblem), so the room's backup imports again. Only a zone an op sets keeps to halves.
    const found = sceneHolds(state, scene);
    if (found) return { ok: false, message: `scenes.${scene.id}: ${standsWords(found, scene)}` };
  }
  // Memory holds what its scene's own chunks held, and the scene's shape switching takes it all away (reducer/memory.ts),
  // so its stairs face by that shape. A backup made by hand can give them the other's.
  for (const [layer, chunks] of [
    ["memory", state.memory],
    ["memoryBy", state.memoryBy],
  ] as const) {
    for (const [key, chunk] of Object.entries(chunks ?? {})) {
      const scene = state.scenes[chunk.sceneId];
      if (!scene) continue;
      const hex = isHex(sceneGrid(scene));
      const marks = Object.values(chunk.up ?? {}).every((m) => (hex ? HEX_MARKS : SQUARE_MARKS).test(m));
      const ways = Object.values(chunk.upDir ?? {}).every((d) => (hex ? HEX_WAYS : SQUARE_WAYS).test(d));
      if (!marks || !ways) return { ok: false, message: `${layer}.${key}.${marks ? "upDir" : "up"}: ${STAIR_FACINGS}` };
    }
  }
  // A token is drawn between squares only where every op leaves one (docs/design/design-v1-snap-off.md 5.1): on a square
  // scene, unsqueezed, on its own snapped spot, within the bound for its size. A backup made by hand can break that.
  for (const token of Object.values(state.tokens).sort(compareById)) {
    const scene = state.scenes[token.sceneId];
    if (token.nudge && (!scene || !nudgeValid(sceneGrid(scene), token))) return { ok: false, message: `tokens.${token.id}.nudge: ${NUDGE_PLACE}` };
  }
  const sound = soundProblem(state);
  if (sound) return { ok: false, message: sound };
  // A scene's floors fit together as every op leaves them (docs/design/design-v1-floors.md 9, D-261107-221), and a mark
  // lies only on a floor. So do their stairs, each end on a floor and naming one, both read here even where no scene is
  // (phase 2, 3). An empty collection of marks or stairs reads as none, and the import keeps none.
  if (state.openFloors !== undefined && Object.keys(state.openFloors).length === 0) delete state.openFloors;
  if (state.floorLinks !== undefined && Object.keys(state.floorLinks).length === 0) delete state.floorLinks;
  if (state.falls !== undefined && Object.keys(state.falls).length === 0) delete state.falls;
  const ends = Object.values(state.floorLinks ?? {}).flatMap((end) => [end.sceneId, end.to]);
  for (const sceneId of [...new Set([...Object.keys(state.scenes), ...Object.keys(state.openFloors ?? {}), ...ends])].sort()) {
    const problem = floorProblem(state, sceneId);
    if (problem) return { ok: false, message: `scenes.${sceneId}.floor: ${problem}` };
  }
  // A new group takes the id after the room's count, so a count below an id the room holds would give that id again.
  const numbering = numberingProblem(state);
  if (numbering) return { ok: false, message: numbering };
  const edits = editProblem(state);
  if (edits) return { ok: false, message: edits };
  for (const character of Object.values(state.characters)) {
    if (character.ddbSync && syncAtAhead(character.ddbSync.at, now)) character.ddbSync = { ...character.ddbSync, at: new Date(now).toISOString() };
  }
  return { ok: true, state };
}
