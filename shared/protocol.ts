import { z } from "zod";
import { MAX_NAME, MULTI_LINE, NAME_CHARS, line, name, notes, storable, whole, wholeText } from "#core/rules/text.ts";
import { iconKey, imageRef } from "#core/rules/image.ts";
import {
  abilities,
  crValue,
  hpValue,
  monsterAc,
  monsterHp,
  monsterInitiative,
  monsterSize,
  passive,
  statBlockFields,
  statEntries,
  statLine,
  xpValue,
} from "#core/rules/dnd5e/statBlock.ts";
import { historyCommandSchema, historyMessageSchema, opAcknowledgmentSchema, restoreHistoryFieldsSchema } from "./undoContract.ts";
import { saveOutcomePageSchema, saveOutcomeTransitionSchema, savePageAskFieldsSchema, savePageCloseFieldsSchema, saveRechargeSpendSchema } from "./saveOutcomeContract.ts";
import { LIMITS, MARKED_SHARE_MOST, MOST_SIGHT_HOLDERS, SOUND_LIMITS, VIDEO_LIMITS, serializedBytes, videoGeometryProblem } from "./limits.ts";
import { MAX_LOG } from "./logRings.ts";
import { FADES, LEVEL_MAX, LEVEL_MIN, REPEATS, SOUND_USES, type QueueEdit } from "./sound.ts";
import { ATTACH_KINDS } from "./rules/attach.ts";
import { EDIT_PARTS, sendsWhatItExpects, type EditOpName, type EditPart } from "./editParts.ts";
import { critBound } from "./dice/crit.ts";
import { applyMode, diceCount, doubleDice, parseExtra, parseFormula, type Formula } from "./dice/formula.ts";
import { sceneWeatherSchema } from "./weather.ts";
import { PAGE_SCRIPT } from "./pageScript.ts";
import { CLASS_IDS, type ClassId } from "./rules/classResources.ts";
import { MAX_CLASSES, MAX_LEVEL, SLOT_LEVELS, THIRD_CLASSES } from "./rules/spellSlots.ts";
import { DAMAGE_TYPES } from "./rules/damage.ts";
import { cellIndexMost } from "./rules/grid.ts";
import { sceneHexSpan } from "./rules/hex.ts";
import type { JoinExpect, WingClear } from "./rules/wingClear.ts";
import { DAYLIGHT_BOUNDS, yearDays } from "./calendar.ts";
import {
  ABILITY_KEYS,
  CHUNK_CELLS,
  CONDITION_KEYS,
  CRIT_RULES,
  FALL_RIDERS_MOST,
  FREE_WALL_ID_LENGTH,
  FREE_WALL_LATTICE,
  MAX_FREE_WALL_CELLS,
  MAX_HEIGHT_FT,
  MAX_LIGHT_FT,
  MIN_HEIGHT_FT,
  ORDER_REVEALS,
  SCENE_PRESETS,
  SKILL_KEYS,
  STAMP_MAX_CELLS,
  STAMP_MIN_CELLS,
  STATUS_KEYS,
  type VideoFacts,
} from "./model.ts";

/**
 * Every message and every op, as zod schemas with bounds (design sections 6,
 * 7.1, 8.1 and 10.5). The server validates with them before anything else
 * looks at a payload, and the client types its messages from them.
 *
 * Objects are strict, so an unknown field is a refusal rather than something
 * that slips through an allowlist later. Every string and array has a cap.
 */

// Bounds shared by several schemas.
export { MAX_NAME, MAX_NOTES } from "#core/rules/text.ts";
export const MAX_CHAT = 1_000;
export const MAX_OWNERS = 16;
export const MAX_EFFECTS = 32;
/** The most conditions a creature stores: 32 shown, 32 hidden and the automatic Unconscious (shared/rules/effects.ts). A create's actor still brings at most MAX_EFFECTS. */
export const EFFECTS_STORED_MOST = 2 * MAX_EFFECTS + 1;
/** The highest counter an effect holds (its `level`). Exhaustion's level stays 1 to 6 (shared/reducer/actors.ts). */
export const MAX_EFFECT_LEVEL = 99;
export const MAX_DRAWING_POINTS = 2_000;
export const MAX_POLY_VERTICES = 200;
export const MAX_STROKE_POINTS = 500;
export const MAX_FOG_CELLS = 2_000;
export const MAX_FOG_DRAFT_OPS = 500;
export const MAX_BUILD_CELLS = 2_000;
export const MAX_BUILD_EDGES = 500;
export const MAX_MOVES = 100;
export const MAX_ENTRIES_PER_OP = 100;
export const MAX_SCENE_CELLS = 200;
export const MAX_EPH_BYTES = 4_096;
/** Stops on one ruler, live or kept. */
export const MAX_RULER_STOPS = 50;
/**
 * Stops on one turn's path, the start included. A creature with a 30 ft
 * speed that Dashes one square per drop makes 13, so a path this long is a
 * turn of many small taps, and its oldest corners merge (rules/path.ts).
 */
export const MAX_PATH_STOPS = 50;
/**
 * A route a move carries (docs/design/design-v1-movement.md 6.1, section 10): at
 * most 64 straight pieces and 300 squares of reach in all, each piece's
 * extra a whole number of feet per foot. A path keeps at most 100 corners
 * of its legs' routes, past which the oldest legs draw straight.
 */
export const MAX_ROUTE_PIECES = 64;
export const MAX_ROUTE_REACH = 300;
export const MAX_ROUTE_EXTRA = 7;
export const MAX_PATH_CORNERS = 100;
/** Routes an undo step keeps for one token, the moves a merged gesture made in order. */
export const MAX_KEPT_ROUTES = 32;
/** Range rings around one token, and the farthest one in feet. */
export const MAX_RANGE_RINGS = 4;
export const MAX_RANGE_RING_FT = 1_000;
export const MAX_RESTORE_ENTRIES = 5_000;
/** Images a token keeps besides the one it wears, for one-tap swaps. */
export const MAX_ALT_IMAGES = 6;
export { MAX_STAT_BLOCK_ENTRIES } from "#core/rules/dnd5e/statBlock.ts";
/** The longest turn timer the DM can set: ten minutes. */
export const MAX_TURN_TIMER_SEC = 600;
/** The most legendary actions or Legendary Resistance uses one actor holds. */
export const MAX_LEGENDARY_USES = 10;
/**
 * Kinds of monster in one saved encounter, and creatures in all. Placing an
 * encounter sends one create op per creature, and 50 stay inside a socket's
 * op burst of 60 (design 10.4).
 */
export const MAX_ENCOUNTER_KINDS = 20;
export const MAX_ENCOUNTER_CREATURES = 50;
/** Levels in one saved encounter's party. */
export const MAX_PARTY_GROUPS = 10;

/*
 * The text rules (`line`, `name`, `notes` and the character classes under
 * them) are core's (core/rules/text.ts), shared with the stat block shape
 * core checks, so every name and note here follows one copy. An edit there
 * reaches stored rooms only through shared/migrate.statBlockShape.test.ts.
 */
/** For text no person types, such as a formula a device copies: the same two characters jsonb cannot store. */
const storableText = { message: "not text the room can store" };

/**
 * An id refuses exactly what jsonb cannot store, half a surrogate pair and
 * U+0000, and no other character. Replay checks every stored op against
 * today's schema, and a stored op may hold an id with another control
 * character in it, so a wider rule could stop a stored room from loading.
 * jsonb never held either of these two, so refusing them changes no stored room.
 */
const id = z.string().min(1).max(64).refine(storable, { message: "not an id the room can store" });
/**
 * The id form of a converted automatic Unconscious (shared/rules/effects.ts
 * convertedEffectId): 81 characters, longer than any other id, so no id
 * held before can take it. No device mints one, and the id gate refuses it
 * from every device, since it is not version 7.
 */
export const CONVERTED_EFFECT_ID = /^auto-unconscious:[0-9a-f]{64}$/;
/** An effect's id wherever an effect is stored or named: any id, or the converted form. */
const effectId = z.union([id, z.string().regex(CONVERTED_EFFECT_ID)]);
/** A log entry's id, `"<seq>:<index>"` (shared/reducer/tx.ts). */
const logId = z.string().regex(/^\d{1,18}:\d{1,6}$/);
/** HP lines by id: the landings of a roll that a press says its sender was told of (docs/design/design-v1-one-roll-once.md 1.4), as many as a live log can hold shared lines and DM lines. */
const landedIds = z.array(logId).max(MAX_LOG + LIMITS.dmLogLines);
const LANDED_NEEDS_ROLL = { message: "landings go with the roll they are of" };
const shortText = line(MAX_NAME);
const longText = z.string().max(MAX_CHAT).regex(MULTI_LINE, "control characters are not allowed").refine(whole, wholeText);
const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);
/** A world coordinate in cells. Scenes are at most 200 cells wide, with some room to park things outside. */
const coord = z.number().min(-1_000).max(1_000);
/**
 * Where a token is drawn after a drop between squares, absolute, in cells on
 * the 1/8 lattice its nudge counts in (docs/design/design-v1-snap-off.md 5.2).
 * Absolute, so a landing that a wall, a touch or a trap rewrote is beyond
 * the nudge's bound from it and the reducer drops it (rules/nudge.ts).
 */
const drawnPoint = z.strictObject({
  x: coord.refine((v) => Number.isInteger(v * 8), { message: "not on the 1/8 cell lattice" }),
  y: coord.refine((v) => Number.isInteger(v * 8), { message: "not on the 1/8 cell lattice" }),
});
/** A table display's view of the DM's camera, in cells or view units (the `view` event). */
const viewSize = z.number().min(0.01).max(2_000);
const feet = z.number().int().min(-100_000).max(100_000);
/** A cell's ground height, as `build.height` paints it. */
const groundFeet = z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT);
const degrees = z.number().min(-360).max(360);
/** How far a cone or line aims up (or, negative, down): straight up at most. */
const pitch = z.number().min(-90).max(90);
const cellIndex = z.number().int().min(-1_000).max(1_000);
const cellKey = z.string().regex(/^-?\d{1,4},-?\d{1,4}$/);
const edgeKey = z.string().regex(/^-?\d{1,4},-?\d{1,4},[nw]$/);
const sheetUrl = line(500).regex(/^https:\/\//);
const areaFeet = z.number().min(5).max(1_000);
const memberIds = z.array(id).max(MAX_OWNERS);
/**
 * An id as every id the app makes, such as a trap's or a class resource's:
 * so each list the reducer writes stays within its reserve
 * (docs/design/design-v1-traps.md 6.1).
 */
const plainId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "not a plain id");

/**
 * An SRD monster's slug, as shared/srd/monsters.ts writes them. The reducer
 * never loads the SRD list, which lives in a chunk of its own on the client,
 * so the shape is checked here and the count by the room limits.
 */
const srdId = z.string().min(1).max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "not an SRD monster id");

const sizeSchema = z.enum(["tiny", "small", "medium", "large", "huge", "gargantuan", "custom"]);
/** A scene's stored grid shape (Scene.gridShape). Squares are stored as no shape at all. */
const gridShape = z.enum(["hexRows", "hexColumns"]);
/** A grid shape as an op names it: "squares" stores no shape, so a square scene's stored form and its undo hash never change. */
const gridShapeChoice = z.enum(["squares", "hexRows", "hexColumns"]);
const tokenKind = z.enum(["pc", "npc", "monster", "object"]);
const visibility = z.enum(["all", "dm"]);
const lifeState = z.enum(["alive", "dying", "stable", "dead"]);
const hpVisibility = z.enum(["hidden", "label", "bar", "exact"]);
const effectKey = z.enum([...CONDITION_KEYS, ...STATUS_KEYS, "custom"]);
const terrain = z.enum(["stone", "wood", "grass", "dirt", "cave", "water", "difficult", "rubble", "pit", "pillar", "stairs"]);

const speeds = z.strictObject({
  walk: z.number().int().min(0).max(1_000),
  fly: z.number().int().min(0).max(1_000).optional(),
  swim: z.number().int().min(0).max(1_000).optional(),
  climb: z.number().int().min(0).max(1_000).optional(),
  burrow: z.number().int().min(0).max(1_000).optional(),
  hover: z.boolean().optional(),
});

const legendaryCount = z.number().int().min(0).max(MAX_LEGENDARY_USES);
const legendary = z.strictObject({
  actionsMax: legendaryCount,
  actionsUsed: legendaryCount,
  resistMax: legendaryCount,
  resistUsed: legendaryCount,
});

const durationAnchor = z.union([
  z.strictObject({ entryId: id }),
  z.strictObject({ tokenId: id }),
  z.strictObject({ characterId: id }),
]);

/** A time span's length (docs/design/design-v1-calendar-c2c3.md 4.1): whole minutes, as seconds, from 1 minute to 365 days. */
const effectSpan = z.number().int().min(60).max(LIMITS.effectSpanMax).multipleOf(60);

/**
 * A duration as the UI offers it (design 9.5). The reducer turns it into
 * boundary crossings of the anchor entry, or pauses it on a token or
 * character when the creature is not in an encounter. A `span` counts the
 * room's clock instead, so it names no creature (docs/design/design-v1-calendar-c2c3.md 4.2).
 */
const durationInput = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("turnStart"), of: durationAnchor }),
  z.strictObject({ mode: z.literal("turnEnd"), of: durationAnchor }),
  z.strictObject({ mode: z.literal("rounds"), rounds: z.number().int().min(1).max(1_000), of: durationAnchor }),
  z.strictObject({ mode: z.literal("span"), seconds: effectSpan }),
]);

const durationRemaining = z.number().int().min(0).max(10_000);

const durationStored = z.strictObject({
  remaining: durationRemaining,
  boundary: z.enum(["turnStart", "turnEnd"]),
  anchor: durationAnchor,
});

const effectBase = {
  id: effectId,
  key: effectKey,
  label: shortText.optional(),
  glyph: line(8).optional(),
  color: color.optional(),
  level: z.number().int().min(0).max(MAX_EFFECT_LEVEL).optional(),
  spell: shortText.optional(),
  hiddenFromPlayers: z.boolean().optional(),
  triggerShown: z.boolean().optional(),
};

/** The refusal of an outcome past `LIMITS.outcomeOpBytes`, which the group save checks before any roll. */
export const OUTCOME_TOO_BIG = "Too much for one step: remove a condition or split the group.";

/** An effect a save at the end of each of the creature's turns ends (docs/design/design-v1-roll-options.md 6.1). The DC is doc 1's 1 to 50. */
const effectSave = z.strictObject({
  ability: z.enum(ABILITY_KEYS),
  dc: z.number().int().min(LIMITS.rollDcMin).max(LIMITS.rollDcMax),
  spell: z.literal(true).optional(),
});

/** The pending, resolved or dismissed save of one turn end, named by that turn end's line. The server writes it. */
const effectDue = z.strictObject({ id: z.string().regex(/^\d{1,18}:\d{1,6}$/), state: z.enum(["pending", "resolved", "dismissed"]) });

const effectInput = z.strictObject({ ...effectBase, save: effectSave.optional(), duration: durationInput.optional() });
const effectStored = z.strictObject({ ...effectBase, save: effectSave.optional(), duration: durationStored.optional(), due: effectDue.optional() });

const actorSchema = z.strictObject({
  hp: z.strictObject({ cur: hpValue, max: hpValue, temp: hpValue }),
  life: lifeState,
  ac: z.number().int().min(0).max(100),
  speeds,
  initBonus: z.number().int().min(-20).max(40),
  initScore: z.number().int().min(-20).max(60).optional(),
  passivePerception: z.number().int().min(0).max(60),
  senses: shortText,
  creatureType: shortText.optional(),
  cr: line(8).optional(),
  xp: z.number().int().min(0).max(1_000_000).optional(),
  srdId: line(80).optional(),
  /** The room monster a token was placed from (wave 5). DM only, which permissions hold to. */
  monsterId: id.optional(),
  /** One of its character's companion stat blocks, on a companion only (docs/design/design-v1-companion-stat-blocks.md 3.2). */
  blockId: id.optional(),
  /** The SRD link is a character's Wild Shape (docs/design/design-v1-pc-stats.md 3.6). */
  wildShape: z.literal(true).optional(),
  /**
   * Placed in its lair (docs/design/design-v1-combat-controls.md 13.4). DM
   * only, which permissions hold to. No patch names it: a row's In lair
   * switch keeps it in step (reducer/encounter.ts).
   */
  inLair: z.literal(true).optional(),
  sheetUrl: sheetUrl.optional(),
  effects: z.array(effectStored).max(MAX_EFFECTS),
  deathSaves: z.strictObject({ ok: z.number().int().min(0).max(3), fail: z.number().int().min(0).max(3) }),
  legendary: legendary.optional(),
  notes,
  dmNotes: notes,
});

/** The fields of an actor a patch may touch. HP goes through rules/hp.ts, life and effects through their own ops. */
const actorPatch = z.strictObject({
  hp: z.strictObject({ cur: hpValue.optional(), max: hpValue.optional(), temp: hpValue.optional() }).optional(),
  ac: z.number().int().min(0).max(100).optional(),
  speeds: speeds.optional(),
  initBonus: z.number().int().min(-20).max(40).optional(),
  initScore: z.number().int().min(-20).max(60).nullable().optional(),
  passivePerception: z.number().int().min(0).max(60).optional(),
  senses: shortText.optional(),
  creatureType: shortText.nullable().optional(),
  cr: line(8).nullable().optional(),
  xp: z.number().int().min(0).max(1_000_000).nullable().optional(),
  srdId: line(80).nullable().optional(),
  /** Attaches a room monster's stat block, or null detaches it (wave 5, section 3.6). Not an owner field. */
  monsterId: id.nullable().optional(),
  /**
   * Attaches one of its character's companion stat blocks, or null detaches
   * it (docs/design/design-v1-companion-stat-blocks.md 3.2). Setting any of the
   * three links to a value clears the other two.
   */
  blockId: id.nullable().optional(),
  /**
   * Goes with an `srdId` set in the same patch, on a character's own actor:
   * the shape is Wild Shape. A patch that sets `srdId` without it takes
   * another shape, and clearing `srdId` ends either (docs/design/design-v1-pc-stats.md 3.6).
   */
  wildShape: z.literal(true).optional(),
  sheetUrl: sheetUrl.nullable().optional(),
  legendary: legendary.nullable().optional(),
  notes: notes.optional(),
  dmNotes: notes.optional(),
});

const sceneGrid = z.strictObject({
  show: z.boolean(),
  color,
  opacity: z.number().min(0).max(1),
  lineWidth: z.number().min(0).max(10),
});
const pixelSize = z.number().int().min(1).max(16_384);
const sceneBounds = z.strictObject({
  w: z.number().int().min(1).max(MAX_SCENE_CELLS),
  h: z.number().int().min(1).max(MAX_SCENE_CELLS),
});
/**
 * An RFC 6381 codec string, such as "vp09.00.40.08", "avc1.640028" or
 * "mp4a.40.2". Letters, digits and dots only, so a player's device can put
 * it inside a quoted MIME type for Media Capabilities and `canPlayType`
 * without anything in it closing the quote.
 */
const codecString = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.]{0,63}$/);
/**
 * A map's or a phase's video (docs/design/design-v1-animated-maps.md 9.1).
 * The client sends the id with the facts it last read from the Library,
 * and the server overwrites every field but the id from the asset row
 * before anything reads them (server/rooms/actor.ts withAssetSizes), as it
 * fills a map's size. The bounds are the header check's caps, so every
 * stored video imports again.
 */
const mapVideo = z.strictObject({
  assetId: id,
  widthPx: z.number().int().min(VIDEO_LIMITS.minSidePx).max(VIDEO_LIMITS.maxSidePx),
  heightPx: z.number().int().min(VIDEO_LIMITS.minSidePx).max(VIDEO_LIMITS.maxSidePx),
  container: z.enum(["webm", "mp4"]),
  video: codecString,
  audio: codecString.optional(),
  fps: z.number().int().min(1).max(VIDEO_LIMITS.maxFramesInASecond),
  durationMs: z.number().min(VIDEO_LIMITS.minDurationMs).max(VIDEO_LIMITS.maxDurationMs),
  // The largest file at the shortest length.
  kbps: z.number().positive().max(Math.ceil((VIDEO_LIMITS.fileBytes * 8) / VIDEO_LIMITS.minDurationMs)),
  audioChannels: z.number().int().min(1).max(255).optional(),
  audioHz: z.number().int().min(1).max(1_000_000).optional(),
  // How to draw the plain stored file (docs/design/design-v1-video-turns.md 6.1). A stretched width is a drawn side before
  // the turn, so the side caps bound it. How it must relate to `widthPx` is videoGeometryProblem's.
  turn: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
  mirror: z.literal(true).optional(),
  displayWidthPx: z.number().int().min(VIDEO_LIMITS.minSidePx).max(VIDEO_LIMITS.maxSidePx).optional(),
});
const videoFacts = mapVideo.omit({ assetId: true });
const VIDEO_FACT_FIELDS = Object.keys(videoFacts.shape) as (keyof VideoFacts)[];

/**
 * A video row's facts as the server stores and reads them, or undefined
 * when any is missing, out of the protocol's bounds, or a geometry that
 * cannot stand with the coded size (`videoGeometryProblem`). Only the known
 * fields are read, and a null reads as absent, so a row's JSON or a caller's
 * object with more in it still checks, and what comes back is exactly the
 * fields a map's video holds.
 */
export function checkedVideoFacts(value: unknown): VideoFacts | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const fields: Record<string, unknown> = {};
  for (const field of VIDEO_FACT_FIELDS) {
    const inner = (value as Record<string, unknown>)[field];
    if (inner !== null && inner !== undefined) fields[field] = inner;
  }
  const parsed = videoFacts.safeParse(fields);
  if (!parsed.success) return undefined;
  const facts = parsed.data as VideoFacts;
  return videoGeometryProblem(facts) === null ? facts : undefined;
}

const sceneMap = z.strictObject({
  assetId: id,
  widthPx: pixelSize,
  heightPx: pixelSize,
  cellPx: z.number().min(1).max(16_384),
  originPx: z.strictObject({ x: z.number().min(-100_000).max(100_000), y: z.number().min(-100_000).max(100_000) }),
  /** The shown phase's video over this still (docs/design/design-v1-animated-maps.md 9.2). */
  video: mapVideo.optional(),
});
const defaultView = z.strictObject({ x: coord, y: coord, zoom: z.number().min(0.01).max(100) });

/** No player, every player, or the players listed (RoomSettings.playersMoveAny). */
const moveAnyToken = z.union([z.enum(["none", "all"]), z.array(id).max(LIMITS.membersPerRoom)]);

const settingsPatch = z.strictObject({
  feetPerCell: z.number().int().min(1).max(100).optional(),
  diagonal: z.enum(["five", "fiveTen", "euclid"]).optional(),
  aoeCoverage: z.enum(["half", "any", "center"]).optional(),
  aoeInclusion: z.enum(["anyCell", "center", "majority"]).optional(),
  pcHpVisibleToParty: z.boolean().optional(),
  monstersDieAtZero: z.boolean().optional(),
  playersSeeAoeOfOthers: z.boolean().optional(),
  playersMoveAny: moveAnyToken.optional(),
  playersCreateCharacters: z.boolean().optional(),
  playersApplyDamage: z.boolean().optional(),
  playersTypeTotals: z.boolean().optional(),
  skipDefeated: z.boolean().optional(),
  monsterInitScore: z.boolean().optional(),
  revealHiddenOnTurn: z.boolean().optional(),
  turnTimerSec: z.number().int().min(0).max(MAX_TURN_TIMER_SEC).optional(),
  /** Who may draw (wave 5, section 3.9). */
  playersDraw: moveAnyToken.optional(),
  /** Healing brings back the dead (docs/design/design-v1-combat-flow.md 3.4). */
  healRevives: z.boolean().optional(),
  /** How a critical hit rolls its damage (docs/design/design-v1-dice.md, critical hit rules). */
  critRule: z.enum(CRIT_RULES).optional(),
  /** Which creatures players see in the initiative order before their turn (docs/design/design-v1-combat-flow.md 11). */
  playersSeeOrder: z.enum(ORDER_REVEALS).optional(),
  /** The grid new scenes start with, "squares" clearing it (docs/design/design-v1-hex-grids.md HX-D19). Only the new scene form reads it. */
  newScenes: gridShapeChoice.optional(),
  /** What players see on new scenes (docs/design/design-v1-map-discovery.md 8.2). Once set it stays set. Only the new scene form reads it. */
  newScenePlayers: z.enum(SCENE_PRESETS).optional(),
  /** Players see what is playing (docs/design/design-v1-music.md 4.1). False removes the stored setting. */
  soundNames: z.boolean().optional(),
  /** Only DM devices play (docs/design/design-v1-sound-dm-only.md 8). False removes the stored setting. */
  soundDmOnly: z.boolean().optional(),
  /** Opportunity Attack notices (docs/design/design-v1-opportunity-attacks.md 4). True removes the stored setting. */
  opportunityNotices: z.boolean().optional(),
});

const fogShape = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("rect"), x: coord, y: coord, w: z.number().min(0).max(1_000), h: z.number().min(0).max(1_000) }),
  z.strictObject({ kind: z.literal("poly"), points: z.array(coord).min(6).max(MAX_POLY_VERTICES * 2) }),
  z.strictObject({
    kind: z.literal("stroke"),
    points: z.array(coord).min(2).max(MAX_STROKE_POINTS * 2),
    width: z.number().min(0.25).max(50),
  }),
  z.strictObject({ kind: z.literal("cells"), cells: z.array(cellKey).max(MAX_FOG_CELLS) }),
  z.strictObject({ kind: z.literal("all") }),
]);
const fogOp = z.strictObject({ id, mode: z.enum(["reveal", "hide"]), shape: fogShape });

const doorFeature = z.strictObject({
  kind: z.literal("door"),
  state: z.enum(["open", "closed", "locked"]),
  secret: z.boolean(),
  discovered: z.boolean(),
});

/**
 * A door on a grid edge, which may carry the wall it looks like while hidden
 * (model.ts DoorCover). Free walls keep `doorFeature`: a hidden free door
 * already joins the walls on its line.
 */
const edgeDoorFeature = z.strictObject({ ...doorFeature.shape, cover: z.enum(["auto", "drawn"]).optional() });

const edgeFeature = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("wall") }),
  z.strictObject({ kind: z.literal("none") }),
  edgeDoorFeature,
  z.strictObject({ kind: z.literal("window") }),
]);

/** What a free wall carries: an edge's features without "none", which only removes an automatic wall. */
const wallFeature = z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("wall") }), doorFeature, z.strictObject({ kind: z.literal("window") })]);

/**
 * A free wall's or a light's coordinate: a multiple of 1/64 cell inside the
 * largest scene, so every test of whether something touches or lies on it
 * stays exact (docs/design/design-v1-maps-vision.md section 2.1). A multiple of
 * 1/64 is a binary fraction, so the product below is exact. The reducer
 * checks the scene's own bounds.
 */
const latticeCoord = z
  .number()
  .min(0)
  .max(MAX_SCENE_CELLS)
  .refine((v) => Number.isInteger(v * FREE_WALL_LATTICE), { message: "not on the 1/64 cell lattice" });
const latticePoint = z.tuple([latticeCoord, latticeCoord]);
const freeWallId = z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${FREE_WALL_ID_LENGTH}}$`), "not a free wall id");
/** A free wall is named by the chunk that holds it, so a chunk index is at most the largest scene's last one. */
const chunkIndex = z.number().int().min(0).max(Math.floor(MAX_SCENE_CELLS / CHUNK_CELLS));

/**
 * A free wall's ends, as every wall is held to, a remembered one too. The
 * squared length is exact on the lattice: each difference is a whole
 * number of 1/64 cells, so its square and the sum are exact in a double.
 */
const wallEnds = <T extends z.ZodType<{ a: readonly [number, number]; b: readonly [number, number] }>>(wall: T) =>
  wall
    .refine((w) => w.a[0] !== w.b[0] || w.a[1] !== w.b[1], { message: "a wall needs two different ends" })
    .refine((w) => (w.b[0] - w.a[0]) ** 2 + (w.b[1] - w.a[1]) ** 2 <= MAX_FREE_WALL_CELLS ** 2, {
      message: `a free wall is at most ${MAX_FREE_WALL_CELLS} cells long`,
    });
const freeWall = wallEnds(z.strictObject({ id: freeWallId, a: latticePoint, b: latticePoint, f: wallFeature }));

/** A shipped stamp's key: a slug, never a path, drawn from /stamps/<key>.webp. */
const stampKey = z.string().regex(/^[a-z0-9-]{1,40}$/, "not a stamp key");
const stampArt = z.union([z.strictObject({ key: stampKey }), z.strictObject({ assetId: id })]);
const stampCells = z.number().min(STAMP_MIN_CELLS).max(STAMP_MAX_CELLS);
const stampFields = {
  id,
  art: stampArt,
  x: coord,
  y: coord,
  w: stampCells,
  h: stampCells,
  rotation: degrees,
  tint: color.optional(),
  flip: z.boolean().optional(),
  z: z.number().int().min(-1_000_000).max(1_000_000),
  visibility,
};
const stampInput = z.strictObject(stampFields);

const lightFeet = z.number().min(0).max(MAX_LIGHT_FT);
/** A creature's carried light (Token.light): each radius at most the SRD's largest, as for a free light. */
const tokenLight = z.strictObject({ bright: lightFeet, dim: lightFeet });
const lightLevel = z.enum(["bright", "dim", "dark"]);
/**
 * A scene's vision as it is stored and created: `perPlayer` only while true
 * (docs/design/design-v1-per-player-vision.md 6.7), and `byClock` likewise
 * (docs/design/design-v1-calendar-c2c3.md 6.2).
 */
const sceneVision = z.strictObject({ on: z.boolean(), light: lightLevel, perPlayer: z.literal(true).optional(), byClock: z.literal(true).optional() });
/**
 * A scene's vision as a patch names it (6.7): without `perPlayer` the
 * scene keeps what it has, and false makes it a whole-party scene again.
 * `byClock` the same way: Time of day sends true, Bright, Dim and Dark
 * false, and Players see none (docs/design/design-v1-calendar-c2c3.md 6.2).
 */
const sceneVisionPatch = z.strictObject({ on: z.boolean(), light: lightLevel, perPlayer: z.boolean().optional(), byClock: z.boolean().optional() });
const lightFields = {
  id,
  x: latticeCoord,
  y: latticeCoord,
  bright: lightFeet,
  dim: lightFeet,
  color: color.optional(),
  on: z.boolean(),
  walls: z.boolean(),
  label: shortText.optional(),
};
const lightInput = z.strictObject(lightFields);

const autoWalls = z.enum(["all", "floor", "off"]);
/** A Scenes panel folder: a single line that cannot pass for another name, as member names cannot. */
const folderName = z.string().min(1).max(LIMITS.folderNameChars).regex(NAME_CHARS, "folder names cannot hold control or text direction characters").refine(whole, wholeText);
/** A floor's own name (Scene.floor.name, docs/design/design-v1-floors.md 9): unique among its scene's floors, which permissions check. */
const floorName = z.string().min(1).max(LIMITS.floorNameChars).regex(NAME_CHARS, "floor names cannot hold control or text direction characters").refine(whole, wholeText);
/** Feet above the floor below (Scene.floor.height), 5 to 50 in 5 ft steps. */
export const FLOOR_HEIGHT = { min: 5, max: 50, step: 5, initial: 10 } as const;
const floorHeight = z.number().int().min(FLOOR_HEIGHT.min).max(FLOOR_HEIGHT.max).multipleOf(FLOOR_HEIGHT.step);
/** A map phase. Its size is the asset's, which the server fills in from the asset row before anything reads it. */
const mapPhase = z.strictObject({ id, name, assetId: id, widthPx: pixelSize, heightPx: pixelSize, light: lightLevel.optional(), video: mapVideo.optional() });
const mapPhases = z
  .array(mapPhase)
  .min(1)
  .max(LIMITS.phasesPerScene)
  .refine((list) => new Set(list.map((p) => p.id)).size === list.length, { message: "a phase is listed twice" });
/**
 * The calibration of a scene with phases, in the pixels of its reference
 * size (Scene.phaseGrid). The reducer holds each phase's own grid to the
 * map's bounds. The reference need not be any phase's size any more, so its
 * grid is bounded only by what scaling a map's grid between two sizes in
 * range can give.
 */
const refScale = 16_384;
const phaseGrid = z.strictObject({
  refWidthPx: pixelSize,
  refHeightPx: pixelSize,
  cellPx: z.number().positive().max(16_384 * refScale),
  originPx: z.strictObject({ x: z.number().min(-100_000 * refScale).max(100_000 * refScale), y: z.number().min(-100_000 * refScale).max(100_000 * refScale) }),
});

const areaShape = z.enum(["sphere", "cylinder", "cone", "cube", "line", "emanation"]);
/** When an area reminds the table it hits a creature again, each at most once. */
const areaTriggers = z
  .array(z.enum(["enter", "turnStart", "turnEnd"]))
  .min(1)
  .max(3)
  .refine((list) => new Set(list).size === list.length, { message: "a trigger is listed twice" });

const actorTarget = z.union([z.strictObject({ tokenId: id }), z.strictObject({ characterId: id })]);

/**
 * A token's link to its character, as an op sends it (docs/design/design-v1-combat-flow.md
 * 4.2): never the stored `reactionUsed`, which only `companionReaction`, Next
 * and Previous write.
 */
const companion = z.strictObject({ of: id, turn: z.enum(["own", "shared", "none"]) });

const tokenInput = z.strictObject({
  id,
  sceneId: id,
  kind: tokenKind,
  name,
  publicName: name.optional(),
  nameHidden: z.boolean().optional(),
  image: imageRef.optional(),
  size: sizeSchema,
  w: z.number().min(0.5).max(20).optional(),
  h: z.number().min(0.5).max(20).optional(),
  x: coord,
  y: coord,
  elevation: feet.optional(),
  height: z.number().int().min(0).max(10_000).optional(),
  rotation: degrees.optional(),
  disposition: z.enum(["ally", "neutral", "hostile"]).optional(),
  visibility: visibility.optional(),
  fogExempt: z.boolean().optional(),
  locked: z.boolean().optional(),
  layer: z.enum(["object", "token"]).optional(),
  ownerIds: memberIds.optional(),
  actor: z.union([z.strictObject({ ref: id }), z.strictObject({ inline: actorSchema })]),
  hpVisibility: hpVisibility.optional(),
  number: z.number().int().min(1).max(10_000).optional(),
  notes: notes.optional(),
  altImages: z.array(imageRef).max(MAX_ALT_IMAGES).optional(),
  rangeRings: z.array(z.number().int().min(5).max(MAX_RANGE_RING_FT)).max(MAX_RANGE_RINGS).optional(),
  light: tokenLight.optional(),
  partyVision: z.boolean().optional(),
  // From change format 74, on a copy: whether the kind goes by its character, as the original's does (model.ts Token `kindFollows`).
  kindFollows: z.boolean().optional(),
  companion: companion.optional(),
});

const tokenPatch = z.strictObject({
  sceneId: id.optional(),
  kind: tokenKind.optional(),
  name: name.optional(),
  publicName: name.nullable().optional(),
  nameHidden: z.boolean().optional(),
  image: imageRef.nullable().optional(),
  size: sizeSchema.optional(),
  w: z.number().min(0.5).max(20).nullable().optional(),
  h: z.number().min(0.5).max(20).nullable().optional(),
  x: coord.optional(),
  y: coord.optional(),
  elevation: feet.optional(),
  height: z.number().int().min(0).max(10_000).nullable().optional(),
  rotation: degrees.optional(),
  disposition: z.enum(["ally", "neutral", "hostile"]).optional(),
  visibility: visibility.optional(),
  fogExempt: z.boolean().optional(),
  locked: z.boolean().optional(),
  layer: z.enum(["object", "token"]).optional(),
  ownerIds: memberIds.optional(),
  hpVisibility: hpVisibility.optional(),
  number: z.number().int().min(1).max(10_000).nullable().optional(),
  notes: notes.nullable().optional(),
  altImages: z.array(imageRef).max(MAX_ALT_IMAGES).nullable().optional(),
  /** An empty list takes the rings away. */
  rangeRings: z.array(z.number().int().min(5).max(MAX_RANGE_RING_FT)).max(MAX_RANGE_RINGS).optional(),
  /** Null puts the light out. The DM and the token's owners set it (section 4.3.9). */
  light: tokenLight.nullable().optional(),
  /** DM only. False takes the creature out of the party (section 4.3.2). */
  partyVision: z.boolean().optional(),
  /** Makes it a companion or changes how it is one. Null detaches it (docs/design/design-v1-combat-flow.md 3.6.9). */
  companion: companion.nullable().optional(),
  /** A `shared` companion's own Reaction spent or not, alone of everything about it (3.6.8). */
  companionReaction: z.boolean().optional(),
  actor: actorPatch.optional(),
  /**
   * Where the token stays drawn in its box (Token.nudge), or null to put it
   * back on the grid: a drop between squares on its own box, or Snap to grid.
   * Always the patch's only field (the `token.update` refine below), so its
   * one permission rule, an owner's move check, judges it whole.
   */
  drawnAt: drawnPoint.nullable().optional(),
});

/** Whether a token's patch holds only what its character's page has too: a name, a picture or both. */
const copiesPage = (patch: Readonly<Record<string, unknown>>): boolean => {
  const fields = Object.keys(patch);
  return fields.length > 0 && fields.every((field) => field === "name" || field === "image");
};

/** A character's level, as the XP budget table counts them. */
const characterLevel = z.number().int().min(1).max(20);

/** A Hit Point Die's size. */
const hitDieSize = z.union([z.literal(12), z.literal(10), z.literal(8), z.literal(6)]);

/**
 * A character's classes (docs/design/design-v1-slots.md 5): at most 12, each
 * SRD class once, levels 1 to 20 adding up to at most 20, `third` only on a
 * Fighter or Rogue, and an Other class with its Hit Point Die. An empty list
 * removes them.
 */
const classLevels = z
  .array(
    z.union([
      z.strictObject({ id: z.enum(CLASS_IDS), level: characterLevel, third: z.literal(true).optional() }),
      z.strictObject({ id: z.literal("other"), level: characterLevel, die: hitDieSize }),
    ]),
  )
  .max(MAX_CLASSES)
  .refine((list) => unique(list.filter((c) => c.id !== "other").map((c) => c.id)), { message: "a class is listed twice" })
  .refine((list) => list.every((c) => !("third" in c) || c.third === undefined || THIRD_CLASSES.has(c.id as ClassId)), { message: "only a Fighter or Rogue's subclass casts by the one-third table" })
  .refine((list) => list.reduce((sum, c) => sum + c.level, 0) <= MAX_LEVEL, { message: "the classes add up to at most level 20" });

/** A spent count of one kind: 0 to 20, the most any count reaches. */
const spentCount = z.number().int().min(0).max(20);

/**
 * What a character has spent, by shape alone (Spent): the reducer clamps it
 * to the classes' counts and writes it in its normal form, and an import's
 * schema checks it against them (server/rooms/stateSchema.ts).
 */
const spentSchema = z.strictObject({
  slots: z.array(spentCount).length(SLOT_LEVELS).optional(),
  pact: spentCount.optional(),
  dice: z.strictObject({ d12: spentCount.optional(), d10: spentCount.optional(), d8: spentCount.optional(), d6: spentCount.optional() }).optional(),
});

/*
 * A player character's stat block (docs/design/design-v1-pc-stats.md 3.2 and 3.5).
 * A formula is bounded by its length and its characters and never parsed
 * here, so a later grammar never stops a stored op from replaying
 * (docs/design/design-v1-dice.md 4.1). The editor refuses what parseFormula
 * refuses, and a formula that stops parsing later shows as text with no
 * roll. Every list is free of repeats, and the whole block, or a patch of
 * it, is at most LIMITS.pcStatsBytes serialized.
 */
export const MAX_PC_ROLLS = 40;
export const MAX_PC_DICE_PARTS = 4;
const PC_FORMULA = /^[0-9dkhl%+\-− ]+$/i;
const pcFormula = (max: number) => z.string().min(1).max(max).regex(PC_FORMULA, "a formula holds dice and numbers only");
const pcName = (max: number) => z.string().min(1).max(max).regex(NAME_CHARS, "names cannot hold control or text direction characters").refine(whole, wholeText);
const pcAbility = z.enum(ABILITY_KEYS);
const pcScore = z.number().int().min(1).max(30);
const pcAdjustValue = z.number().int().min(-20).max(20);
const pcDc = z.number().int().min(LIMITS.rollDcMin).max(LIMITS.rollDcMax);
function perKey<K extends string, T extends z.ZodType>(keys: readonly K[], value: T) {
  return z.strictObject(Object.fromEntries(keys.map((k) => [k, value.optional()])) as { [P in K]: z.ZodOptional<T> });
}
const unique = (list: readonly unknown[]) => new Set(list).size === list.length;
const withinPcStatsBytes = { message: `a stat block is at most ${LIMITS.pcStatsBytes / 1024} KiB` };

const pcDice = z
  .strictObject({
    formula: pcFormula(40),
    mod: z.literal(true).optional(),
    type: z.enum([...DAMAGE_TYPES, "healing"]).optional(),
    grows: z.literal(true).optional(),
    upcast: pcFormula(20).optional(),
    optional: z.literal(true).optional(),
    name: pcName(30).optional(),
  })
  .refine((d) => d.upcast === undefined || d.type !== undefined, { message: "only damage or healing grows with a higher slot" })
  .refine((d) => d.name === undefined || d.optional === true, { message: "only a rider has a name of its own" })
  // A rider is damage that applies only sometimes, which a named roll's damage parts alone can say.
  .refine((d) => d.optional === undefined || (d.type !== undefined && d.type !== "healing"), { message: "a rider is a damage part" });

const pcRoll = z
  .strictObject({
    id,
    name: pcName(60),
    kind: z.enum(["weapon", "spell", "other"]),
    ability: z.union([pcAbility, z.literal("spell")]).optional(),
    attack: z.strictObject({ prof: z.boolean(), bonus: pcAdjustValue }).optional(),
    save: z
      .strictObject({ ability: pcAbility, dc: pcDc.optional(), bonus: pcAdjustValue.optional(), onPass: z.enum(["half", "none"]).optional() })
      .refine((s) => s.dc === undefined || s.bonus === undefined, { message: "a save's DC is typed or worked out, not both" })
      .optional(),
    level: z.number().int().min(0).max(9).optional(),
    dice: z.array(pcDice).max(MAX_PC_DICE_PARTS),
    ddb: z.literal(true).optional(),
    range: z.enum(["ranged", "either"]).optional(),
  })
  .refine((r) => r.attack !== undefined || r.save !== undefined || r.dice.length > 0, { message: "a roll needs an attack, a save or dice" })
  .refine((r) => r.range === undefined || r.kind === "weapon", { message: "only a weapon has a range" });

const pcAdjust = z.strictObject({
  saves: perKey(ABILITY_KEYS, pcAdjustValue).optional(),
  skills: perKey(SKILL_KEYS, pcAdjustValue).optional(),
  allSaves: pcAdjustValue.optional(),
  allChecks: pcAdjustValue.optional(),
  init: pcAdjustValue.optional(),
  passive: pcAdjustValue.optional(),
  spellDc: pcAdjustValue.optional(),
  spellAttack: pcAdjustValue.optional(),
});

const pcParts = {
  abilities: z.strictObject({ str: pcScore, dex: pcScore, con: pcScore, int: pcScore, wis: pcScore, cha: pcScore }),
  saves: z.array(pcAbility).max(ABILITY_KEYS.length).refine(unique, { message: "a save is listed twice" }),
  skills: perKey(SKILL_KEYS, z.enum(["prof", "expert"])),
  adjust: pcAdjust,
  defenses: perKey(DAMAGE_TYPES, z.enum(["resistant", "immune", "vulnerable"])),
  rolls: z
    .array(pcRoll)
    .max(MAX_PC_ROLLS)
    .refine((rolls) => unique(rolls.map((r) => r.id)), { message: "two rolls share an id" }),
};
const pcCritOn = z.union([z.literal(19), z.literal(18)]);

/**
 * A Druid's known forms (docs/design/design-v1-known-forms.md 3.1), the most the
 * SRD's Beast Shapes table gives. Only the bound is checked: whether an id
 * is a Beast, or one a level may take, is the table's call, and the server
 * reads no SRD data for it, so a stored op never depends on that data.
 */
export const MAX_KNOWN_FORMS = 8;
const knownForms = z.array(srdId).max(MAX_KNOWN_FORMS).refine(unique, { message: "a known form is listed twice" });

const pcStats = z
  .strictObject({
    ...pcParts,
    jack: z.literal(true).optional(),
    alert: z.literal(true).optional(),
    spellAbility: pcAbility.optional(),
    critOn: pcCritOn.optional(),
    evasion: z.literal(true).optional(),
  })
  .refine((s) => serializedBytes(s) <= LIMITS.pcStatsBytes, withinPcStatsBytes);

/** Each part it names replaces that part whole, and null takes an optional one away (section 3.5). */
const pcStatsPatch = z
  .strictObject({
    abilities: pcParts.abilities.optional(),
    saves: pcParts.saves.optional(),
    skills: pcParts.skills.optional(),
    adjust: pcParts.adjust.optional(),
    defenses: pcParts.defenses.optional(),
    rolls: pcParts.rolls.optional(),
    jack: z.literal(true).nullable().optional(),
    alert: z.literal(true).nullable().optional(),
    spellAbility: pcAbility.nullable().optional(),
    critOn: pcCritOn.nullable().optional(),
    evasion: z.literal(true).nullable().optional(),
  })
  .refine((s) => serializedBytes(s) <= LIMITS.pcStatsBytes, withinPcStatsBytes);

const resourceName = z
  .string()
  .min(1)
  .max(LIMITS.resourceNameChars)
  .regex(NAME_CHARS, "names cannot hold control or text direction characters")
  .refine(whole, wholeText);
const countFits = (r: { max: number; pool?: true | undefined }) => r.pool === true || r.max <= LIMITS.resourceMax;
const countFitsText = { message: `a count is at most ${LIMITS.resourceMax}, a pool's ${LIMITS.resourcePoolMax}` };
const presetId = z.string().max(40).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "not a preset");

/** The most class resources a fill reads, a character's cap (docs/design/design-v1-ddb-resources.md 2.1). */
export const MAX_FILL_RESOURCES = LIMITS.resourcesPerCharacter;

/**
 * A class resource a D&D Beyond fill read (docs/design/design-v1-ddb-resources.md
 * 3.1): no id, which the merge gives, `classId` the class its feature
 * resolved to, for pairing, and `used` absent when D&D Beyond's count was
 * not read.
 */
const fillResource = z
  .strictObject({
    name: resourceName,
    max: z.number().int().min(1).max(LIMITS.resourcePoolMax),
    reset: z.enum(["long", "short", "shortOne"]),
    pool: z.literal(true).optional(),
    preset: presetId.optional(),
    level: characterLevel.optional(),
    classId: z.enum(CLASS_IDS).optional(),
    used: z.number().int().min(0).max(LIMITS.resourcePoolMax).optional(),
  })
  .refine(countFits, countFitsText)
  .refine((r) => r.used === undefined || r.used <= r.max, { message: "a resource uses at most its count" });

/**
 * What a fill read (docs/design/design-v1-pc-stats.md 6.1, shared/rules/pcFill.ts),
 * as the D&D Beyond route answers it and the editor takes it: the block's
 * parts it read, each bounded as in the block, and the fields beside it. A
 * fill is checked by this before the route sends it and before the editor
 * shows it, so one that fails reads as `unreadable`.
 */
const pcFill = z.strictObject({
  source: z.enum(["paste", "ddb"]),
  stats: z.strictObject({
    abilities: pcParts.abilities.optional(),
    saves: pcParts.saves.optional(),
    skills: pcParts.skills.optional(),
    adjust: pcParts.adjust.optional(),
    defenses: pcParts.defenses.optional(),
    spellAbility: pcAbility.nullable().optional(),
    jack: z.boolean().optional(),
    alert: z.boolean().optional(),
    evasion: z.boolean().optional(),
    critOn: pcCritOn.nullable().optional(),
    rolls: pcParts.rolls,
  }),
  level: characterLevel.optional(),
  name: name.optional(),
  actor: z.strictObject({
    ac: z.number().int().min(0).max(100).optional(),
    hpMax: z.number().int().min(1).max(100_000).optional(),
    speeds: speeds.optional(),
    senses: shortText.optional(),
    sheetUrl: sheetUrl.optional(),
  }),
  warnings: z.array(line(400)).max(50),
  /**
   * Whether each kind of roll was read whole (docs/design/design-v1-resync.md 2.5). Absent reads as all three, as a pasted-text
   * fill is. `resource` is whether the class resources were (docs/design/design-v1-ddb-resources.md 3.2), absent as false.
   */
  read: z.strictObject({ weapon: z.boolean(), spell: z.boolean(), other: z.boolean(), resource: z.boolean().optional() }).optional(),
  /** The class resources read (docs/design/design-v1-ddb-resources.md 3.1). Absent: not read. */
  resources: z.array(fillResource).max(MAX_FILL_RESOURCES).optional(),
  /** The classes read whole (docs/design/design-v1-slots.md 8). Absent: not read. */
  classes: classLevels.optional(),
  /** Each read class's name as D&D Beyond gives it, one per entry of `classes`, so the review names an Other class. */
  classNames: z.array(line(40)).max(MAX_CLASSES).optional(),
});

/*
 * A character's record of its last D&D Beyond sync (docs/design/design-v1-resync.md
 * 2.1 and 4). The base takes the fill's part bounds. Every string beside
 * the senses is hex, digits or a time, so a record at every bound is about
 * 5.5 KB with its 12 class resources (docs/design/design-v1-ddb-resources.md 4.1),
 * under the 6 KiB the whole may take.
 */
const syncHash = z.string().regex(/^[0-9a-f]{12}$/);
const syncKey = z.string().regex(/^[wso]:[0-9a-f]{12}$/);
/** A synced class resource's key (docs/design/design-v1-ddb-resources.md 4.1), and a removed marker of either kind. */
const resourceSyncKey = z.string().regex(/^r:[0-9a-f]{12}$/);
const goneKey = z.string().regex(/^[wsor]:[0-9a-f]{12}$/);
const withinDdbSyncBytes = { message: `a sync record is at most ${LIMITS.ddbSyncBytes / 1024} KiB` };
const ddbBase = z.strictObject({
  abilities: pcParts.abilities.optional(),
  saves: pcParts.saves.optional(),
  skills: pcParts.skills.optional(),
  adjust: pcParts.adjust.optional(),
  defenses: pcParts.defenses.optional(),
  spellAbility: pcAbility.nullable().optional(),
  jack: z.boolean().optional(),
  alert: z.boolean().optional(),
  evasion: z.boolean().optional(),
  critOn: pcCritOn.nullable().optional(),
  level: characterLevel.optional(),
  ac: z.number().int().min(0).max(100).optional(),
  hpMax: z.number().int().min(1).max(100_000).optional(),
  speeds: speeds.optional(),
  senses: shortText.optional(),
  /** The classes D&D Beyond sent, read whole (docs/design/design-v1-slots.md 8). */
  classes: classLevels.optional(),
});
const ddbSyncFields = {
  // The server writes it, always to the millisecond, so its length is fixed and the record's bound holds.
  at: z.iso.datetime({ precision: 3 }),
  from: z.string().regex(/^[0-9]{1,12}$/).optional(),
  base: ddbBase,
  rolls: z.record(syncHash, z.strictObject({ k: syncKey, h: syncHash })).refine((rolls) => Object.keys(rolls).length <= MAX_PC_ROLLS, { message: `a sync record names at most ${MAX_PC_ROLLS} rolls` }),
  res: z
    .record(syncHash, z.strictObject({ k: resourceSyncKey, h: syncHash }))
    .refine((res) => Object.keys(res).length <= LIMITS.resourcesPerCharacter, { message: `a sync record names at most ${LIMITS.resourcesPerCharacter} class resources` })
    .optional(),
  gone: z.array(goneKey).max(MAX_PC_ROLLS).optional(),
};
const ddbSync = z.strictObject(ddbSyncFields).refine((s) => serializedBytes(s) <= LIMITS.ddbSyncBytes, withinDdbSyncBytes);

/**
 * The `at` the reducer writes on a record sent without one: the op's time,
 * or 1 ms past the record it replaces when that is as late. A re-sync's
 * Undo expects the record Apply wrote, `at` and all, so two equal records
 * written in the same millisecond must not share one, or Undo would take
 * back the later write too (docs/design/design-v1-resync.md 3.4). Replay gives the
 * same stamp, since the op's time and the record before are both stored.
 */
export function syncStamp(at: string, before: string | undefined): string {
  if (before === undefined) return at;
  const after = Date.parse(before) + 1;
  return Date.parse(at) >= after ? at : new Date(after).toISOString();
}

/**
 * Whether a stamp past the record a sync replaces still parses as a
 * record's `at`. The op's own time always does, so only a record already
 * at the schema's last millisecond leaves no room (RS-SOL-2).
 */
export function syncStampFits(before: string | undefined): boolean {
  return before === undefined || ddbSyncFields.at.safeParse(new Date(Date.parse(before) + 1).toISOString()).success;
}

/**
 * How far past the time at hand a record's `at` may be: the op's time for
 * a live write, the import's time for a backup. A sync's time comes from a
 * server, never from the future, and a day covers any clock.
 */
export const SYNC_AHEAD_MS = 24 * 60 * 60 * 1000;

/** Whether a record's `at` is more than `SYNC_AHEAD_MS` past `now`, which no server's stamp is. */
export function syncAtAhead(at: string, now: number): boolean {
  return Date.parse(at) > now + SYNC_AHEAD_MS;
}

/** A live write's refusal when its record's own `at` is from the future (docs/design/design-v1-resync.md 4). */
export const SYNC_AT_AHEAD = "a sync record's time is at most a day past now";
/** As a patch sends it: the server writes `at` when it is left out, which a sync always does. */
const ddbSyncPatch = z.strictObject({ ...ddbSyncFields, at: ddbSyncFields.at.optional() }).refine((s) => serializedBytes(s) <= LIMITS.ddbSyncBytes, withinDdbSyncBytes);

/**
 * The parts of a character a `character.update` may expect
 * (docs/design/design-v1-resync.md 4): each stats part, the level, the name, the
 * actor's AC, speeds, senses, sheet link, HP and shape, the sync record,
 * and the class resources with their counts spent
 * (docs/design/design-v1-ddb-resources.md 5). Each is a part the character's
 * players receive whole, so no hash covers what a player's copy lacks. Its
 * two notes are apart (shared/editParts.ts), since the DM's is one no
 * player's copy holds.
 */
export const EXPECT_PARTS = [
  "stats.abilities",
  "stats.saves",
  "stats.skills",
  "stats.adjust",
  "stats.defenses",
  "stats.rolls",
  "stats.jack",
  "stats.alert",
  "stats.spellAbility",
  "stats.critOn",
  "stats.evasion",
  "level",
  "name",
  "actor.ac",
  "actor.speeds",
  "actor.senses",
  "actor.sheetUrl",
  "actor.hp",
  "actor.shape",
  "ddbSync",
  "resources",
  "classes",
] as const;
export type ExpectPart = (typeof EXPECT_PARTS)[number];
const hashOf = <P extends string>(parts: readonly P[]) => Object.fromEntries(parts.map((part) => [part, syncHash.optional()])) as { [K in P]: z.ZodOptional<typeof syncHash> };
const characterExpect = z.strictObject({ ...hashOf(EXPECT_PARTS), ...hashOf(EDIT_PARTS["character.update"]) });
/**
 * What the long parts an edit sends held when it began, a hash each, and
 * for a journal page who could read it (shared/edits.ts). It is checked where ops arrive, never on replay, and
 * an op without it is taken as it is.
 */
const editExpect = <T extends EditOpName>(t: T) => z.strictObject(hashOf<EditPart<T>>(EDIT_PARTS[t])).optional();
const expectsWhatItSends = { message: "expect names a part this op does not send" };

// Combat uses (docs/design/design-v1-combat-controls.md 3.1).

/**
 * An ability's key in its stat block (shared/dice/named.ts entryKeys): its
 * section, a colon and a slug of its name, at most 64 characters. A roll's
 * suffixes such as `:hit` never reach it.
 */
const USE_KEY = /^[a-z][A-Za-z]*:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const useKey = saveRechargeSpendSchema.shape.use.shape.key;
/** An ability's name as printed, bounded as a custom stat block's entry name is (statEntries). */
const useName = saveRechargeSpendSchema.shape.use.shape.name;
/** The seq of the op that started a turn, which names its turn record (TurnRecord.id). */
const turnRecordId = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** A prompt of a turn (PromptKey): Regeneration, a death save, or `recharge:` and the key of the ability it recharges. */
const PROMPT_KEY = new RegExp(`^(?:regeneration|deathSave|recharge:${USE_KEY.source.slice(1, -1)})$`);
const promptKey = z.string().max("recharge:".length + LIMITS.useKeyChars).regex(PROMPT_KEY, "not a prompt");
/** The damage types a hit dealt, each once (3.4). */
const damageTypes = z.array(z.enum(DAMAGE_TYPES)).min(1).max(DAMAGE_TYPES.length).refine(unique, { message: "a damage type is listed twice" });
const resourceFields = {
  id: plainId,
  name: resourceName,
  max: z.number().int().min(1).max(LIMITS.resourcePoolMax),
  reset: z.enum(["long", "short", "shortOne"]),
  pool: z.literal(true).optional(),
  preset: presetId.optional(),
  level: characterLevel.optional(),
  atLevel: characterLevel.optional(),
  edited: z.literal(true).optional(),
};
/**
 * A class resource as an update sends it (character.update): `used` only
 * when a sync's Apply, its Undo or the editor's Save sets the count spent
 * (docs/design/design-v1-ddb-resources.md 5), else the reducer keeps it by id.
 */
const resourceInput = z
  .strictObject({ ...resourceFields, used: z.number().int().min(0).max(LIMITS.resourcePoolMax).optional() })
  .refine(countFits, countFitsText)
  .refine((r) => r.used === undefined || r.used <= r.max, { message: "a resource uses at most its count" });
const resourceStored = z
  .strictObject({ ...resourceFields, used: z.number().int().min(0).max(LIMITS.resourcePoolMax) })
  .refine(countFits, countFitsText)
  .refine((r) => r.used <= r.max, { message: "a resource uses at most its count" });
const resources = z
  .array(resourceInput)
  .max(LIMITS.resourcesPerCharacter)
  .refine((list) => unique(list.map((r) => r.id)), { message: "a resource is listed twice" });

/** A spent ability as stored (UseMark): `used` 1 to `max`, and `max` above 1 only for a use a day. */
const useMark = z
  .strictObject({
    kind: z.enum(["recharge", "rest", "day", "turn"]),
    name: useName,
    used: z.number().int().min(1).max(LIMITS.usesPerDay),
    max: z.number().int().min(1).max(LIMITS.usesPerDay),
    min: z.number().int().min(2).max(6).optional(),
    short: z.literal(true).optional(),
  })
  .refine((m) => m.used <= m.max && (m.kind === "day" || m.max === 1), { message: "a mark uses at most its count" })
  .refine((m) => (m.kind === "recharge") === (m.min !== undefined) && (m.short === undefined || m.kind === "day"), { message: "a mark's range and Short Rest fit its kind" });
const uses = z.record(useKey, useMark).refine((r) => Object.keys(r).length <= LIMITS.usesPerActor, { message: `a creature holds at most ${LIMITS.usesPerActor} spent uses` });
const settled = z.strictObject({
  state: z.enum(["done", "skipped"]),
  total: z.number().int().min(-100_000).max(100_000).optional(),
  outcome: z.enum(["success", "failure", "twoFailures", "regain", "ready", "used"]).optional(),
});
/** A turn record as stored (TurnRecord). */
const turnRecord = z.strictObject({
  id: turnRecordId,
  entryId: id,
  round: z.number().int().min(0).max(100_000),
  hp: hpValue,
  life: lifeState,
  took: damageTypes.optional(),
  due: z.array(useKey).min(1).max(LIMITS.dueUses).refine(unique, { message: "a recharge is due twice" }).optional(),
  settled: z.record(promptKey, settled).optional(),
});

const characterInput = z.strictObject({
  id,
  name,
  size: sizeSchema,
  ownerIds: memberIds,
  defaultImage: imageRef.optional(),
  actor: actorSchema,
  level: characterLevel.optional(),
  stats: pcStats.optional(),
  /** In the party before a player plays it, the DM's to set (docs/design/design-v1-prepared-party.md 5). */
  party: z.literal(true).optional(),
});

const characterPatch = z.strictObject({
  name: name.optional(),
  size: sizeSchema.optional(),
  ownerIds: memberIds.optional(),
  defaultImage: imageRef.nullable().optional(),
  /** The DM's party mark (docs/design/design-v1-prepared-party.md 5). False takes it off, and a patch without it keeps it. */
  party: z.boolean().optional(),
  actor: actorPatch.optional(),
  level: characterLevel.nullable().optional(),
  /** Null removes the block. The actor keeps its last initiative and Passive Perception (docs/design/design-v1-pc-stats.md 3.5). */
  stats: pcStatsPatch.nullable().optional(),
  /** Replaces the list whole. An empty one removes it, so none and absent are one state. */
  knownForms: knownForms.optional(),
  /** The record of a D&D Beyond sync, whole (docs/design/design-v1-resync.md 2.1). Null removes it. */
  ddbSync: ddbSyncPatch.nullable().optional(),
  /**
   * The class resources, whole and in order (docs/design/design-v1-combat-controls.md 3.1).
   * One sent with no `used` keeps its own by id, clamped to the new count,
   * and a new id starts at 0. A sync sends `used` for a resource whose
   * count it sets (docs/design/design-v1-ddb-resources.md 5). An empty list
   * removes them.
   */
  resources: resources.optional(),
  /**
   * The classes, whole (docs/design/design-v1-slots.md 6). The reducer clamps
   * `spent` to their counts, and an empty list removes the classes and every
   * spent count.
   */
  classes: classLevels.optional(),
  /**
   * The exact spent counts a re-sync's Undo puts back, only beside `classes`,
   * `ddbSync` and `expect.classes` (D-261127-264, 367).
   */
  spent: spentSchema.optional(),
});

const withinMonsterBytes = { message: `a monster is at most ${LIMITS.monsterBytes / 1024} KiB` };

const monsterInput = z.strictObject({ id, ...statBlockFields }).refine((m) => serializedBytes(m) <= LIMITS.monsterBytes, withinMonsterBytes);

/**
 * The stat block lines an edit changed. The editor sends only those, so two
 * DMs editing different lines of one monster both keep their work. The
 * optional lines take null to clear them.
 */
const monsterPatch = z
  .strictObject({
    name: name.optional(),
    size: monsterSize.optional(),
    sizeAlt: monsterSize.nullable().optional(),
    type: line(120).optional(),
    alignment: line(120).optional(),
    ac: monsterAc.optional(),
    initiative: monsterInitiative.optional(),
    hp: monsterHp.optional(),
    speed: line(200).optional(),
    abilities: abilities.optional(),
    skills: statLine.optional(),
    vulnerabilities: statLine.optional(),
    resistances: statLine.optional(),
    immunities: statLine.optional(),
    gear: statLine.optional(),
    senses: statLine.optional(),
    passivePerception: passive.optional(),
    languages: statLine.optional(),
    cr: crValue.optional(),
    xp: xpValue.optional(),
    xpInLair: xpValue.nullable().optional(),
    traits: statEntries.optional(),
    actions: statEntries.optional(),
    bonusActions: statEntries.optional(),
    reactions: statEntries.optional(),
    legendaryActions: statEntries.optional(),
    defaultImage: imageRef.nullable().optional(),
  })
  .refine((p) => serializedBytes(p) <= LIMITS.monsterBytes, withinMonsterBytes);

const withinBlockBytes = { message: `a stat block is at most ${LIMITS.companionBlockBytes / 1024} KiB` };

/**
 * A stat block a character keeps for its companions, as its create op
 * carries it (docs/design/design-v1-companion-stat-blocks.md 3.3): the monsters'
 * lines and bounds, with the character that keeps it and the SRD monster
 * it was copied from. The reducer sets `rev`.
 */
const companionBlockInput = z
  .strictObject({ id, characterId: id, fromSrd: srdId.optional(), ...statBlockFields })
  .refine((b) => serializedBytes(b) <= LIMITS.companionBlockBytes, withinBlockBytes);

/**
 * A saved encounter's monsters: an SRD monster by its id or one of the
 * room's own, each with a count, and at most MAX_ENCOUNTER_CREATURES in all.
 */
const encounterCount = z.number().int().min(1).max(MAX_ENCOUNTER_CREATURES);
const savedMonster = z.union([
  z.strictObject({ srdId, count: encounterCount, inLair: z.boolean().optional() }),
  z.strictObject({ monsterId: id, count: encounterCount, inLair: z.boolean().optional() }),
]);
const savedMonsters = z
  .array(savedMonster)
  .max(MAX_ENCOUNTER_KINDS)
  .refine((list) => list.reduce((n, m) => n + m.count, 0) <= MAX_ENCOUNTER_CREATURES, { message: `an encounter holds at most ${MAX_ENCOUNTER_CREATURES} creatures` });
const party = z.array(z.strictObject({ count: z.number().int().min(1).max(LIMITS.charactersPerRoom), level: characterLevel })).max(MAX_PARTY_GROUPS);

const savedEncounterFields = { name, monsters: savedMonsters, party: party.optional() };
const savedEncounterInput = z.strictObject({ id, ...savedEncounterFields });
const savedEncounterPatch = z.strictObject({ name: name.optional(), monsters: savedMonsters.optional(), party: party.nullable().optional() });

/** How an area changes movement inside it (AreaTemplate.slows). */
export const areaSlows = z.strictObject({ kind: z.enum(["difficult", "halfSpeed", "quarter"]), foes: z.literal(true).optional() });

/**
 * Bounded like a token's custom size, elevation and height, since it is
 * copied from one. `size` is the size it was cast from, never custom, read
 * around the origin on hexes (docs/design/design-v1-hex-grids.md HX-D11).
 */
const areaFootprint = z.strictObject({
  w: z.number().min(0.5).max(20),
  h: z.number().min(0.5).max(20),
  elevation: feet,
  height: z.number().min(0).max(10_000),
  size: monsterSize.optional(),
});

const templateFields = {
  sceneId: id,
  shape: areaShape,
  size: areaFeet,
  width: areaFeet.optional(),
  height: areaFeet.optional(),
  origin: z.strictObject({ x: coord, y: coord, z: feet }),
  yaw: degrees,
  pitch: pitch.optional(),
  faceOffset: z.strictObject({ u: z.number().min(-0.5).max(0.5), v: z.number().min(-0.5).max(0.5) }).optional(),
  anchor: z.enum(["bottom", "top"]).optional(),
  attachedTo: id.optional(),
  footprint: areaFootprint.optional(),
  triggers: areaTriggers.optional(),
  oncePerTurn: z.literal(true).optional(),
  slows: areaSlows.optional(),
  includeOrigin: z.boolean(),
  color,
  label: shortText.optional(),
  spell: shortText.optional(),
  casterId: id.optional(),
  ownerId: id,
  visibility,
};
const templateInput = z.strictObject({ id, ...templateFields });
const templatePatch = z.strictObject({
  shape: areaShape.optional(),
  size: areaFeet.optional(),
  width: areaFeet.nullable().optional(),
  height: areaFeet.nullable().optional(),
  origin: z.strictObject({ x: coord, y: coord, z: feet }).optional(),
  yaw: degrees.optional(),
  /** Null levels the area again. */
  pitch: pitch.nullable().optional(),
  faceOffset: z.strictObject({ u: z.number().min(-0.5).max(0.5), v: z.number().min(-0.5).max(0.5) }).nullable().optional(),
  anchor: z.enum(["bottom", "top"]).nullable().optional(),
  attachedTo: id.nullable().optional(),
  footprint: areaFootprint.nullable().optional(),
  /** Null turns the reminders off. */
  triggers: areaTriggers.nullable().optional(),
  /** Null lets each trigger remind once a turn on its own. */
  oncePerTurn: z.literal(true).nullable().optional(),
  /** Null makes movement inside normal. */
  slows: areaSlows.nullable().optional(),
  includeOrigin: z.boolean().optional(),
  color: color.optional(),
  label: shortText.nullable().optional(),
  spell: shortText.nullable().optional(),
  casterId: id.nullable().optional(),
  visibility: visibility.optional(),
});

const drawingInput = z.strictObject({
  id,
  sceneId: id,
  kind: z.enum(["free", "line", "rect", "ellipse", "polygon", "arrow", "text", "ruler"]),
  points: z.array(coord).min(2).max(MAX_DRAWING_POINTS),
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
  /** A kept ruler's token under each stop. The reducer checks it matches the stops. */
  anchors: z.array(id.nullable()).max(MAX_RULER_STOPS).optional(),
  /** A kept ruler's ground under each stop, in feet, 0 on a token. The reducer checks it matches the stops and the anchors. */
  z: z.array(groundFeet).max(MAX_RULER_STOPS).optional(),
  /** A kept ruler that measures the walk (Drawing.walk). */
  walk: z.literal(true).optional(),
});

const entryInput = z
  .strictObject({
    id,
    tokenId: id.optional(),
    characterId: id.optional(),
    label: shortText.optional(),
    value: z.number().int().min(-50).max(100).nullable().optional(),
    /** The tag of the dice line `value` came from, as `encounter.setValue` names it (shared/permissions.ts rolledInitiative). The reducer ignores it. */
    roll: id.optional(),
    hidden: z.boolean().optional(),
    inLair: z.boolean().optional(),
    groupKey: shortText.optional(),
    advantage: z.enum(["adv", "dis"]).optional(),
  })
  .refine((e) => e.tokenId !== undefined || e.characterId !== undefined || e.label !== undefined, {
    message: "an entry needs a token, a character or a label",
  });

const entryPatch = z.strictObject({
  hidden: z.boolean().optional(),
  reactionUsed: z.boolean().optional(),
  inLair: z.boolean().optional(),
  advantage: z.enum(["adv", "dis"]).nullable().optional(),
  label: shortText.nullable().optional(),
  groupKey: shortText.nullable().optional(),
});

/**
 * A creature's legendary counts and XP, in its lair or not, from its block
 * (docs/design/design-v1-combat-controls.md 3.1): In lair sends them with the row's
 * switch, since the reducer never reads a block.
 */
const lairCounts = z.strictObject({ actionsMax: legendaryCount, resistMax: legendaryCount, xp: z.number().int().min(0).max(1_000_000).optional() });

/**
 * `drawnAt` is where the mover let the token go between squares, or where a
 * placement it keeps should stay drawn (Token.nudge). The token keeps it
 * only when the move lands where it was aimed (shared/rules/nudge.ts).
 */
const moveFields = { tokenId: id, x: coord, y: coord, elevation: feet.optional(), rotation: degrees.optional(), drawnAt: drawnPoint.optional() };

/**
 * A walk's straight pieces from where the token stands, each piece's end in
 * order with its public extra feet per foot and whether one of them is the
 * swimming foot (docs/design/design-v1-movement.md 6.1). The lattice, the scene and
 * the reach are permissions' to check, since they need the token.
 */
export const routeSchema = z
  .array(z.tuple([coord, coord, z.number().int().min(0).max(MAX_ROUTE_EXTRA), z.union([z.literal(0), z.literal(1)])]))
  .min(1)
  .max(MAX_ROUTE_PIECES);

/** A door named by its grid edge, or a free door by its chunk and id (`door.set`). */
const doorRef = z.union([z.strictObject({ edge: edgeKey }), z.strictObject({ cx: chunkIndex, cy: chunkIndex, id: freeWallId })]);

/**
 * A stair's direction as the Stairs brush sets it: by the rule, or north,
 * east, south or west (section 4.2), or on hexes toward one of six sides
 * (model.ts HexFacing). The reducer keeps each shape to its own.
 */
const stairDirection = z.enum(["a", "n", "e", "s", "w", "0", "1", "2", "3", "4", "5"]);

/** A fog tile's bits: 512 bytes as base64 (shared/rules/fog.ts encodeTile). */
const tileBits = z.string().regex(/^[A-Za-z0-9+/]{683}=$/, "not a tile of bits");
/** An explored layer's new tiles in `sys.explore`: at most every tile of the largest scene. */
const exploredTiles = z.array(z.strictObject({ tx: chunkIndex, ty: chunkIndex, bits: tileBits })).max((Math.floor(MAX_SCENE_CELLS / CHUNK_CELLS) + 1) ** 2);

// Memory (docs/design/design-v1-map-discovery.md 5.3): what a layer remembers, as players saw it.

/** A door as players see it: never locked, and a secret one only once found. A hidden one reaches them as a wall. */
const shownDoor = z
  .strictObject({ kind: z.literal("door"), state: z.enum(["open", "closed"]), secret: z.boolean(), discovered: z.boolean() })
  .refine((d) => !d.secret || d.discovered, { message: "a hidden secret door is remembered as the wall players see" });
/** An edge as a layer saw it: a drawn feature as players see it, or "auto", an automatic wall there. */
const shownEdge = z.union([
  z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("wall") }), z.strictObject({ kind: z.literal("none") }), shownDoor, z.strictObject({ kind: z.literal("window") })]),
  z.literal("auto"),
]);
const shownFreeWall = wallEnds(
  z.strictObject({
    id: freeWallId,
    a: latticePoint,
    b: latticePoint,
    f: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("wall") }), shownDoor, z.strictObject({ kind: z.literal("window") })]),
  }),
);
/** The party's layer, and at most the design's most holders. */
const LAYERS_MOST = 1 + MOST_SIGHT_HOLDERS;
/**
 * The most bytes of entries one chunk of memory holds. The map step keeps
 * each layer under its cap (5.5), and the fold pools at most LAYERS_MOST
 * layers into the party's, each entry from one of them (5.4), so a chunk
 * never holds more than that many caps. Each count in MEMORY_MOST is these
 * bytes over the fewest an entry of its kind takes, so whatever a fold of
 * layers under their caps leaves, the stored schema takes.
 */
const POOLED_BYTES = LAYERS_MOST * LIMITS.memoryBytesPerLayer;
/** A free wall's version: the wall as the layer saw it on these cells, or null where it was absent, each cell once. */
const rememberedWall = z.strictObject({
  wall: shownFreeWall.nullable(),
  cells: z
    .array(cellKey)
    .min(1)
    // A version's cells are bounded by bytes, not by one wall's crossing: the fold joins every layer's null versions
    // of a wall into one, and a wall moved over a long history covers far more cells than it crosses (5.3).
    .max(Math.ceil(POOLED_BYTES / '"0,0",'.length))
    .refine((cells) => new Set(cells).size === cells.length, { message: "a cell is listed twice" }),
});
const rememberedLabel = z.strictObject({ id, rev: z.number().int().min(0), sceneId: id, x: coord, y: coord, text: shortText, size: z.number().min(0.1).max(20) });
/** A stamp as players saw it, so never a DM-only one. */
const rememberedStamp = z.strictObject({ ...stampFields, rev: z.number().int().min(0), sceneId: id, visibility: z.literal("all") });
// A memory chunk carries no stamp, so its stairs take either shape's facings: it remembers only what its scene's chunks held.
const stairMark = z.enum([".", "a", "n", "e", "s", "w", "0", "1", "2", "3", "4", "5"]);
const stairDir = z.enum(["n", "e", "s", "w", "0", "1", "2", "3", "4", "5", "."]);
const CHUNK_CELL_COUNT = CHUNK_CELLS * CHUNK_CELLS;
/**
 * The most entries of one kind a chunk of memory can name: one per cell,
 * two edges per cell, and for walls, labels and stamps, and a wall's
 * versions, as many as POOLED_BYTES holds of the smallest, a label or
 * stamp absent then (`"a":null,`) and a version absent on one cell. So no
 * stored step is ever refused on replay, and no fold leaves a chunk the
 * stored schema refuses.
 */
const MEMORY_MOST = {
  cells: CHUNK_CELL_COUNT,
  edges: 2 * CHUNK_CELL_COUNT,
  many: Math.ceil(POOLED_BYTES / '"a":null,'.length),
  versions: Math.ceil(POOLED_BYTES / '{"wall":null,"cells":["0,0"]},'.length),
} as const;
const bounded = <T extends z.ZodType>(record: T, most: number) => record.refine((r) => Object.keys(r as object).length <= most, { message: `at most ${most.toLocaleString("en-US")} entries` });
const memoryEntries = z.strictObject({
  cells: bounded(z.record(cellKey, terrain.nullable()), MEMORY_MOST.cells).optional(),
  edges: bounded(z.record(edgeKey, shownEdge.nullable()), MEMORY_MOST.edges).optional(),
  walls: bounded(z.record(freeWallId, z.array(rememberedWall).min(1).max(MEMORY_MOST.versions)), MEMORY_MOST.many).optional(),
  heights: bounded(z.record(cellKey, z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT)), MEMORY_MOST.cells).optional(),
  up: bounded(z.record(cellKey, stairMark), MEMORY_MOST.cells).optional(),
  upDir: bounded(z.record(cellKey, stairDir), MEMORY_MOST.cells).optional(),
  rough: bounded(z.record(cellKey, z.boolean()), MEMORY_MOST.cells).optional(),
  labels: bounded(z.record(id, rememberedLabel.nullable()), MEMORY_MOST.many).optional(),
  stamps: bounded(z.record(id, rememberedStamp.nullable()), MEMORY_MOST.many).optional(),
});
/** The keys of entries a step drops, by kind. */
const memoryKeys = z.strictObject({
  cells: z.array(cellKey).min(1).max(MEMORY_MOST.cells).optional(),
  edges: z.array(edgeKey).min(1).max(MEMORY_MOST.edges).optional(),
  walls: z.array(freeWallId).min(1).max(MEMORY_MOST.many).optional(),
  heights: z.array(cellKey).min(1).max(MEMORY_MOST.cells).optional(),
  up: z.array(cellKey).min(1).max(MEMORY_MOST.cells).optional(),
  upDir: z.array(cellKey).min(1).max(MEMORY_MOST.cells).optional(),
  rough: z.array(cellKey).min(1).max(MEMORY_MOST.cells).optional(),
  labels: z.array(id).min(1).max(MEMORY_MOST.many).optional(),
  stamps: z.array(id).min(1).max(MEMORY_MOST.many).optional(),
});
/**
 * The most a chunk of memory's index goes, for `sys.remember` and the
 * stored state alike. A hex scene numbers its hexes past its square
 * bounds, 230 rows of them on a 200 cell scene of hex rows
 * (`sceneHexSpan`), and its memory is filed by those keys, so the bound is
 * the widest span of any grid, one past its east and south sides
 * included, not the square cells `chunkIndex` counts.
 */
const MEMORY_CHUNK_MOST = Math.floor(
  Math.max(
    MAX_SCENE_CELLS,
    ...(["rows", "columns"] as const).flatMap((orient) => Object.values(sceneHexSpan({ shape: "hex", orient }, { w: MAX_SCENE_CELLS, h: MAX_SCENE_CELLS }))),
  ) / CHUNK_CELLS,
);
const memoryChunkIndex = z.number().int().min(0).max(MEMORY_CHUNK_MOST);
/** Every chunk position memory can be filed at. */
const MEMORY_POSITIONS = (MEMORY_CHUNK_MOST + 1) ** 2;
/** Every fog tile of the largest scene, one past its east and south sides included: fog is a square raster on every grid. */
const TILE_POSITIONS = (Math.floor(MAX_SCENE_CELLS / CHUNK_CELLS) + 1) ** 2;
/**
 * A DM's yes to "Players' remembered map here will be forgotten. Go ahead?"
 * on a builder op (5.3): resent with it, the op may push players' memory
 * past its cap, and the map step forgets whole fog tiles. The reducer
 * ignores it, and the forgetting lands in the step's `sys.remember`.
 */
const forget = z.literal(true).optional();
/** Each layer at most once: the party's has no member. */
const onceEach = (layers: readonly { memberId?: string | undefined }[]) => new Set(layers.map((l) => l.memberId ?? "")).size === layers.length;

/** A page's size bound: the map cap, so a later change to the handout pipeline needs no schema change. */
export const MAX_HANDOUT_PAGE_PX = 8_192;
const handoutPagePx = z.number().int().min(1).max(MAX_HANDOUT_PAGE_PX);
/** One page of a handout (docs/design/design-v1-pdf-handouts.md 3.3). The server puts the asset row's size over the client's. */
const handoutPage = z.strictObject({ assetId: id, width: handoutPagePx, height: handoutPagePx });
const handoutPages = z.array(handoutPage).min(1).max(LIMITS.handoutPages);
const handoutTo = z.union([z.literal("all"), z.array(id).min(1).max(50)]);

/**
 * One image, as every stored show has it, or the pages in order. Both are
 * strict, so a show with both `assetId` and `pages`, or with neither, is
 * refused rather than read one way or the other.
 */
const handoutInput = z.union([
  z.strictObject({ id, assetId: id, title: name, to: handoutTo }),
  z.strictObject({ id, pages: handoutPages, title: name, to: handoutTo }),
]);
/** A document as its create op carries it. The reducer sets `rev` and `createdAt`. */
const handoutDocInput = z.strictObject({ id, title: name, pages: handoutPages });

export const MAX_DAMAGE_PARTS = 100;
const damageParts = z.array(z.strictObject({ amount: z.number().int().min(0).max(100_000), type: z.enum(DAMAGE_TYPES).optional() })).min(1).max(MAX_DAMAGE_PARTS);

/** Only the DM's outcome carries save choices. HP entries send incoming parts without them. */
const outcomeDamage = z.strictObject({
  parts: damageParts,
  save: z.strictObject({ result: z.enum(["pass", "fail"]), onPass: z.enum(["half", "none"]), dex: z.boolean(), evasion: z.boolean() }).optional(),
  qualifiedOn: z.array(z.string().min(1).max(2000).refine(storable, storableText)).max(100).optional(),
}).refine((d) => d.parts.reduce((sum, part) => sum + part.amount, 0) <= 100_000, { message: "Damage is at most 100,000." });
export type OutcomeDamage = z.infer<typeof outcomeDamage>;

const hpChange = z.discriminatedUnion("kind", [
  /** `types` are the damage types the hit dealt, for the Regeneration note (docs/design/design-v1-combat-controls.md 3.4). */
  z.strictObject({ kind: z.literal("damage"), amount: z.number().int().min(0).max(100_000), crit: z.boolean().optional(), types: damageTypes.optional(), parts: damageParts.optional() })
    .refine((c) => c.parts === undefined || (c.types === undefined && c.parts.reduce((sum, part) => sum + part.amount, 0) === c.amount), { message: "Damage parts must add up to the amount and cannot carry final damage types." }),
  z.strictObject({ kind: z.literal("heal"), amount: z.number().int().min(0).max(100_000) }),
  z.strictObject({ kind: z.literal("set"), cur: hpValue.optional(), max: hpValue.optional(), temp: hpValue.optional() }),
  z.strictObject({ kind: z.literal("temp"), amount: hpValue }),
]);

/**
 * A restore entry: the value an entity had, guarded by what it must hold
 * now. `expectRev: null` means it must be absent. `expectHash` is the hash
 * of the value it must have, its rev left out (Tx.inverse). A number in
 * `expectRev` is the rev guard of restores stored before value guards, and
 * a stored `sys.restore` from before `expectHash` existed has neither guard.
 * Both replay as they were applied.
 */
const restoreEntry = z.strictObject({
  key: z.string().min(1).max(200).refine(storable, storableText).refine((key) => !key.startsWith("saveOutcome:"), { message: "a save outcome requires a lifecycle transition" }),
  value: z.unknown(),
  expectRev: z.number().int().min(0).nullable().optional(),
  expectHash: z.string().regex(/^[0-9a-f]{32}$/).optional(),
});

/** A turn of a fight, as a Next or Previous names the one it ends (`encounter.next` below). */
const turnRef = z.strictObject({ entry: id.nullable(), round: z.number().int().min(0).max(100_000) });

// Wave 5 (docs/design/design-v1-dm-tools.md).

/** A journal block's id: 12 random characters, unique in its page. */
const journalBlockId = z.string().regex(/^[A-Za-z0-9_-]{12}$/, "not a journal block id");
/**
 * A block as an op carries it. It says only whether it is secret, never
 * whether it is revealed: the reducer keeps each block's revealed state from
 * the stored block of the same id, so only `journal.reveal` reveals.
 */
const journalBlockInput = z.strictObject({ id: journalBlockId, text: notes, secret: z.literal(true).optional() });
const journalBlocks = z
  .array(journalBlockInput)
  .max(LIMITS.journalBlocksPerPage)
  .refine((list) => new Set(list.map((b) => b.id)).size === list.length, { message: "a block is listed twice" });
const journalAccess = z.union([z.enum(["dm", "all"]), z.strictObject({ member: id })]);
const journalPageInput = z.strictObject({ id, title: name, folder: folderName.optional(), access: journalAccess, blocks: journalBlocks });
const journalPatch = z.strictObject({
  title: name.optional(),
  /** Null takes the page out of its folder. */
  folder: folderName.nullable().optional(),
  access: journalAccess.optional(),
  /** The whole list, when any block changed. */
  blocks: journalBlocks.optional(),
});
const withinPageBytes = { message: `a journal page is at most ${LIMITS.journalPageBytes / 1024} KiB` };

const pinInput = z.strictObject({ id, sceneId: id, x: coord, y: coord, label: shortText.optional(), pageId: id.optional(), color, visibility });

const ability = z.enum(ABILITY_KEYS);
const skill = z.enum(SKILL_KEYS);
const rollChoice = z.strictObject({ ability, skill: skill.optional() });
const rollTest = z
  .strictObject({ kind: z.enum(["save", "check"]), choices: z.array(rollChoice).min(1).max(LIMITS.rollChoices) })
  .refine((t) => t.kind === "check" || t.choices.every((c) => c.skill === undefined), { message: "a saving throw names no skill" })
  .refine((t) => new Set(t.choices.map((c) => `${c.ability}:${c.skill ?? ""}`)).size === t.choices.length, { message: "a choice is listed twice" });
const rollDc = z.number().int().min(LIMITS.rollDcMin).max(LIMITS.rollDcMax);
const rollTotal = z.number().int().min(LIMITS.rollTotalMin).max(LIMITS.rollTotalMax);
const rollResult = z.enum(["pass", "fail"]);
const rollChoiceIndex = z.union([z.literal(0), z.literal(1)]);
const rollTargets = z
  .array(actorTarget)
  .min(1)
  .max(LIMITS.rollTargets)
  .refine((list) => new Set(list.map((t) => ("tokenId" in t ? `t:${t.tokenId}` : `c:${t.characterId}`))).size === list.length, { message: "a creature is listed twice" });
const rollRequestInput = z.strictObject({
  id,
  test: rollTest,
  dc: rollDc.optional(),
  dcShown: z.boolean(),
  resultShown: z.boolean(),
  note: line(LIMITS.rollNoteChars).optional(),
  targets: rollTargets,
  /** Wave 7 (docs/design/design-v1-roll-request.md 1.1): a save against a spell, which the test's bonuses read. */
  spell: z.literal(true).optional(),
  /** Public: what the request is for, so a player's card and the roll's test know a "save ends" save. */
  cause: z.literal("saveEnds").optional(),
  /** The DM's: the effect a pass removes and its save occurrence. The reducer holds it to one creature with that effect, asked once. */
  ends: z.strictObject({ effect: effectId, occurrence: id }).optional(),
});
/**
 * A stat block roll's key (shared/dice/named.ts blockActions): its section
 * (up to 16 characters), a colon, the slug of a name of up to 120, a
 * repeat's "-NN" and a part's ":later", so well past an id's 64. A
 * character's roll is keyed by its id, which fits too.
 */
const rollKey = line(160).min(1);

/**
 * A player's ask for saves (docs/design/design-v1-player-save-spell.md 5.2 and
 * 5.3): its caster and the players' scene, the spell's name as the row or
 * the area shows it, and exactly one of an area and the targets. `damage`
 * names the caster's damage roll, sent just before on the same socket, by
 * its tag and its batches. The server writes `by`, `at` and `rolled`.
 */
const castInput = z
  .strictObject({
    id,
    caster: id,
    sceneId: id,
    spell: line(LIMITS.diceLabelChars).min(1),
    roll: rollKey.optional(),
    slot: z.number().int().min(1).max(9).optional(),
    area: id.optional(),
    targets: z.array(id).min(1).max(LIMITS.rollTargets).optional(),
    damage: z.strictObject({ tag: id, parts: z.number().int().min(1).max(LIMITS.diceBatchesPerTag) }).optional(),
  })
  .refine((c) => (c.area === undefined) !== (c.targets === undefined), { message: "an ask names an area or its targets, one of the two" });
const castEnd = z.enum(["done", "dismissed", "withdrawn"]);
const castRolled = z.strictObject({ formula: z.string().min(1).max(LIMITS.diceFormulaChars).refine(storable, storableText), total: z.number().int().min(-100_000).max(100_000), type: z.enum(DAMAGE_TYPES).optional() });
/**
 * A player's ask to change an answer (docs/design/design-v1-roll-request.md 1.1):
 * its own id, the `tag` of the answer it would change, the reason, and a
 * reroll's face (an index into the answer's `dice.faces`) or Bardic
 * Inspiration's die.
 */
const rollChange = z.strictObject({
  id,
  on: id,
  reason: z.enum(["heroic-inspiration", "halfling-luck", "lucky", "bardic-inspiration", "fix-total"]),
  face: z.number().int().min(0).max(LIMITS.dicePerOp + 2).optional(),
  die: z.union([z.literal(6), z.literal(8), z.literal(10), z.literal(12)]).optional(),
});

// Dice (wave 7, docs/design/design-v1-dice.md 4.1 and 5.1).

const advantageMode = z.enum(["adv", "dis"]);
const critOn = z.union([z.literal(18), z.literal(19), z.literal(20)]);
/** One roll a `dice.roll` asks for. Its formula's grammar is checked on the client op, never on a stored one (diceRollAsked). */
const diceRollInput = z.strictObject({
  formula: line(LIMITS.diceFormulaChars),
  mode: advantageMode.optional(),
  label: line(LIMITS.diceLabelChars).optional(),
  creature: actorTarget.optional(),
  /** Its advantage sources held both kinds, so it rolls normally (3.3). */
  cancelled: z.literal(true).optional(),
  /** An attack roll's critical range (5.6). */
  critOn: critOn.optional(),
  /**
   * A save of this ability for its creature, so the resolve records `fails`
   * on it from a condition that fails that save whatever the total, as a
   * request's rolled save does (4.2, W7B-P-21). Ignored without `creature`.
   */
  save: ability.optional(),
  /**
   * A critical hit's damage, as asked: the resolve applies the room's rule
   * (the critical hit rules addendum), so no client computes a crit.
   */
  critical: z.literal(true).optional(),
  /**
   * The creature's initiative, so the line keeps it from players while the
   * order setting keeps the creature's place from them
   * (docs/design/design-v1-combat-flow.md 11.3). Ignored without `creature`.
   */
  initiative: z.literal(true).optional(),
  /** A damage roll's damage type (docs/design/design-v1-combat-controls.md 3.4), kept on its line. */
  type: z.enum(DAMAGE_TYPES).optional(),
});
const diceRollFields = {
  /** The receipt's key (1.2): one tag for a whole group, and `part` 0 to 19 for each batch of it. */
  tag: id,
  part: z.number().int().min(0).max(LIMITS.diceBatchesPerTag - 1).optional(),
  to: z.enum(["all", "dm"]),
  /** Each total is compared with one of them at most: a DC for a check or save, an AC for an attack (5.6). */
  dc: rollDc.optional(),
  ac: rollDc.optional(),
  /**
   * A critical hit's damage, from change format 79: the log line of the attack whose critical hit it spends, as the
   * sender's log has it (docs/design/design-v1-one-roll-once.md 14). The room refuses one that a damage roll they read spent
   * already (permissions.ts spendsOnce). Checked where ops arrive, never on replay, and every part of one roll names it.
   * Damage whose Critical was pressed by hand, or that repeats an earlier roll, names none.
   */
  spends: logId.optional(),
  rolls: z.array(diceRollInput).min(1).max(LIMITS.diceRollsPerOp),
};

/**
 * Each formula as the resolve will roll it: parsed, with its mode applied.
 * The words of the first that fails, so a raw op past a bound is refused
 * in the bound's own words (Appendix A). A critical's counts doubled, the
 * rule that draws the most, so the op's bounds hold under any room's rule.
 */
function diceFormulas(rolls: readonly { formula: string; mode?: "adv" | "dis"; critical?: true }[]): { ok: true; formulas: Formula[] } | { ok: false; message: string } {
  const formulas: Formula[] = [];
  for (const roll of rolls) {
    const parsed = parseFormula(roll.formula);
    if (!parsed.ok) return { ok: false, message: parsed.error };
    if (roll.critical) {
      const bound = critBound(parsed.formula);
      if (bound) return { ok: false, message: bound };
      formulas.push(doubleDice(parsed.formula));
      continue;
    }
    const applied = roll.mode ? applyMode(parsed.formula, roll.mode) : parsed;
    if (!applied.ok) return { ok: false, message: applied.error };
    formulas.push(applied.formula);
  }
  return { ok: true, formulas };
}

/**
 * A request's answer rolled on the server (docs/design/design-v1-dice.md 4.1, 7):
 * `extra` adds dice and numbers after the d20 and the bonus, `bonus` is the
 * player's own, used only where the server knows none, `unanswered` rolls
 * only a creature still waiting, and `change` is the DM's Allow of the ask
 * with that id, which rolls nothing else.
 */
const rollDiceFields = {
  tag: id,
  rollId: id,
  target: actorTarget,
  choice: rollChoiceIndex.optional(),
  mode: advantageMode.optional(),
  cancelled: z.literal(true).optional(),
  extra: line(LIMITS.diceExtraChars).optional(),
  bonus: z.number().int().min(-20).max(30).optional(),
  unanswered: z.literal(true).optional(),
  change: id.optional(),
};

/**
 * A death save rolled on the server and counted from the state then (docs/design/design-v1-roll-options.md 4.3).
 * `record` names the turn record whose open death save it settles (docs/design/design-v1-combat-controls.md 2.3).
 */
const deathRollFields = {
  tag: id,
  target: actorTarget,
  mode: advantageMode.optional(),
  cancelled: z.literal(true).optional(),
  extra: line(LIMITS.diceExtraChars).optional(),
  record: turnRecordId.optional(),
};

/**
 * An ability's recharge roll on the server (docs/design/design-v1-combat-controls.md 3.1):
 * 1d6, and `min` or more makes it ready. `record` names the turn record
 * whose open prompt for the key it settles.
 */
const rechargeRollFields = {
  tag: id,
  target: actorTarget,
  key: useKey,
  name: useName,
  min: z.number().int().min(2).max(6),
  record: turnRecordId.optional(),
};

/**
 * A Short Rest's Hit Point Die rolled on the server (docs/design/design-v1-slots.md 6):
 * one die of `die`'s size plus the Constitution modifier the character's
 * numbers give, `con` only where they give none.
 */
const hitDieRollFields = {
  tag: id,
  target: actorTarget,
  die: hitDieSize,
  con: z.number().int().min(-5).max(10).optional(),
};

/** An extra that parses, in the grammar's own words when it does not. */
function extraParses(o: { extra?: string | undefined }, ctx: z.RefinementCtx): void {
  if (o.extra === undefined) return;
  const parsed = parseExtra(o.extra);
  if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
}

/** What a stored `sys.dice` asked: the client op's shape and length, with no formula parsed, so a later grammar never stops its replay. */
const diceRollAsked = z.strictObject({ t: z.literal("dice.roll"), ...diceRollFields });
const rollDiceAsked = z.strictObject({ t: z.literal("roll.dice"), ...rollDiceFields });
const deathRollAsked = z.strictObject({ t: z.literal("actor.deathRoll"), ...deathRollFields });
const rechargeRollAsked = z.strictObject({ t: z.literal("actor.rechargeRoll"), ...rechargeRollFields });
const hitDieRollAsked = z.strictObject({ t: z.literal("actor.hitDieRoll"), ...hitDieRollFields });

/** What the server drew for one roll (DiceResult). Bounded by shape alone, as `asked` is. */
const diceResult = z.strictObject({
  formula: line(200),
  faces: z.array(z.number().int().min(1).max(LIMITS.diceSidesMax)).max(LIMITS.dicePerOp + 2),
  total: z.number().int().min(-200_000).max(200_000),
  mode: advantageMode.optional(),
  cancelled: z.literal(true).optional(),
  fails: z.enum(CONDITION_KEYS).optional(),
  /** A critical hit's damage and the rule it was rolled under (the critical hit rules addendum). */
  crit: z.enum(CRIT_RULES).optional(),
});

/**
 * The fields one edit may set on a group of tokens (section 3.5): those
 * that make sense for every one of them alike. Names, notes, numbers, other
 * images, rings, places, scenes and stats stay per creature.
 */
const tokenGroupPatch = z
  .strictObject({
    visibility: visibility.optional(),
    locked: z.boolean().optional(),
    disposition: z.enum(["ally", "neutral", "hostile"]).optional(),
    hpVisibility: hpVisibility.optional(),
    size: sizeSchema.optional(),
    w: z.number().min(0.5).max(20).nullable().optional(),
    h: z.number().min(0.5).max(20).nullable().optional(),
    layer: z.enum(["object", "token"]).optional(),
    kind: tokenKind.optional(),
    nameHidden: z.boolean().optional(),
    fogExempt: z.boolean().optional(),
    image: imageRef.nullable().optional(),
    ownerIds: memberIds.optional(),
    light: tokenLight.nullable().optional(),
    partyVision: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: "a group edit changes something" });
const manyTokenIds = z
  .array(id)
  .min(1)
  .max(LIMITS.tokensPerManyOp)
  .refine((list) => new Set(list).size === list.length, { message: "a token is listed twice" });

// Traps (docs/design/design-v1-traps.md 6.1 and 6.2).

/** Trap text, as all text, refuses half a surrogate pair alone, which JSON would escape to six bytes. So it costs at most 3 bytes a unit (6.1). */
const trapName = name;
const trapLine = (max: number) => line(max).min(1);
const trapNote = z.string().max(LIMITS.trapNoteChars).regex(MULTI_LINE, "control characters are not allowed").refine(whole, wholeText);
/** A cell's key index, up to a hex scene's last row or column (grid.ts cellIndexMost). The reducer keeps a rectangle inside its scene's own keys. */
const sceneCell = z.number().int().min(0).max(cellIndexMost(MAX_SCENE_CELLS));
const cellRect = z.strictObject({ x: sceneCell, y: sceneCell, w: z.number().int().min(1).max(LIMITS.trapRectSide), h: z.number().int().min(1).max(LIMITS.trapRectSide) });
/** Cells two rectangles share count once. */
function rectCells(rects: readonly { x: number; y: number; w: number; h: number }[]): number {
  const seen = new Set<string>();
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) seen.add(`${x},${y}`);
  return seen.size;
}
/**
 * An end's squares (docs/design/design-v1-floors.md phase 2, 2): 1 to
 * LIMITS.openingSide a side, an opening's most (phase 4, 3). Stairs and ladders
 * keep to LIMITS.floorLinkSide, which a put holds below and the reducer
 * holds for a change of squares.
 */
const floorLinkRect = z.strictObject({ x: sceneCell, y: sceneCell, w: z.number().int().min(1).max(LIMITS.openingSide), h: z.number().int().min(1).max(LIMITS.openingSide) });
const floorLinkKind = z.enum(["stairs", "ladder", "opening"]);
/** The refusal of stairs or a ladder past their side (phase 4, 3). */
export const STAIRS_SIDE_WORDS = `Stairs and ladders are at most ${LIMITS.floorLinkSide} squares a side.`;
/** Whether stairs or a ladder keep to their side. An opening keeps to LIMITS.openingSide, which floorLinkRect holds. */
function linkSideFits(kind: "stairs" | "ladder" | "opening", rect: { w: number; h: number }): boolean {
  return kind === "opening" || (rect.w <= LIMITS.floorLinkSide && rect.h <= LIMITS.floorLinkSide);
}
const cellRects = z
  .array(cellRect)
  .min(1)
  .max(LIMITS.trapRects)
  // zod runs this refine when a rectangle fails only its range checks, so it counts only rectangles within them. A side of 1e300 cells walks millions of cells, and one at x 1e300, where a step adds nothing, never ends.
  .refine((rects) => rects.length > LIMITS.trapRects || !rects.every((r) => cellRect.safeParse(r).success) || rectCells(rects) <= LIMITS.trapCells, {
    message: `squares are at most ${LIMITS.trapCells} cells`,
  });
/**
 * A wire's end, on the free walls' 1/64 lattice, where hex corners lie
 * (docs/design/design-v1-hex-grids.md H2). Every end stored before is a half cell,
 * which lies on it too, so no op changes meaning. The reducer keeps the
 * ends an op gives a square scene's wire on cell corners and edge midpoints.
 */
const wireEnd = z
  .number()
  .min(0)
  .max(MAX_SCENE_CELLS)
  .refine((v) => Number.isInteger(v * FREE_WALL_LATTICE), { message: "a wire's ends are on the 1/64 cell lattice" });
const trapWire = z
  .strictObject({ a: z.tuple([wireEnd, wireEnd]), b: z.tuple([wireEnd, wireEnd]) })
  .refine((w) => {
    const length = Math.sqrt((w.b[0] - w.a[0]) ** 2 + (w.b[1] - w.a[1]) ** 2);
    return length >= LIMITS.trapWireMin && length <= LIMITS.trapWireMax;
  }, { message: `a wire is ${LIMITS.trapWireMin} to ${LIMITS.trapWireMax} cells long` });
const trapZone = z.union([z.strictObject({ cells: cellRects }), z.strictObject({ wire: trapWire }), z.strictObject({ door: doorRef })]);
const trapArea = z.strictObject({
  shape: areaShape,
  size: areaFeet,
  width: areaFeet.optional(),
  height: areaFeet.optional(),
  origin: z.strictObject({ x: coord, y: coord, z: feet }),
  yaw: degrees,
  pitch: pitch.optional(),
  faceOffset: z.strictObject({ u: z.number().min(-0.5).max(0.5), v: z.number().min(-0.5).max(0.5) }).optional(),
  anchor: z.enum(["bottom", "top"]).optional(),
  includeOrigin: z.boolean(),
});
const trapCheck = z.strictObject({
  ability: z.enum(ABILITY_KEYS),
  skill: z.enum(SKILL_KEYS).optional(),
  dc: z.number().int().min(LIMITS.rollDcMin).max(LIMITS.rollDcMax),
  what: trapLine(LIMITS.trapCheckChars).optional(),
});
const trapAction = z.union([
  z.strictObject({ door: doorRef, state: z.enum(["open", "closed", "locked"]) }),
  z.strictObject({ light: id, on: z.boolean() }),
  z.strictObject({ show: z.union([z.strictObject({ tokenId: id }), z.strictObject({ stampId: id })]) }),
]);
const trapFormula = line(LIMITS.diceFormulaChars).min(1).refine((f) => parseFormula(f).ok, { message: "not a dice formula" });
export const TRAP_SOUNDS = ["click", "rumble", "crash", "whoosh", "hiss"] as const;
const trapTriggers = z
  .array(z.enum(["enter", "leave", "turnStart", "turnEnd"]))
  .max(4)
  .refine((list) => new Set(list).size === list.length, { message: "a trigger is listed twice" });
const trapHitsSchema = z.union([z.enum(["trigger", "zone"]), z.strictObject({ cells: cellRects }), z.strictObject({ area: trapArea })]);
const trapSave = z.strictObject({ ability: z.enum(ABILITY_KEYS), dc: z.number().int().min(LIMITS.rollDcMin).max(LIMITS.rollDcMax), onPass: z.enum(["half", "none"]) });
const trapDamage = z.array(z.strictObject({ formula: trapFormula, type: z.enum(DAMAGE_TYPES) })).min(1).max(LIMITS.trapDamageParts);
const trapConditions = z
  .array(z.enum(CONDITION_KEYS))
  .min(1)
  .max(LIMITS.trapConditions)
  .refine((list) => new Set(list).size === list.length, { message: "a condition is listed twice" });
const trapLasts = z
  .strictObject({ mode: z.enum(["turnStart", "turnEnd", "rounds"]), rounds: z.number().int().min(1).max(1_000).optional() })
  .refine((l) => (l.mode === "rounds") === (l.rounds !== undefined), { message: "rounds go with a duration in rounds" });
const trapDisarm = z.strictObject({ text: trapLine(LIMITS.trapDisarmChars).optional(), check: trapCheck.optional() });
const trapPreset = z.string().max(40).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "not a preset");
/** Ops set uses 1 to 99. Only the reducer leaves a trap at 0. */
const trapUses = z.number().int().min(1).max(99);
const trapPit = z.strictObject({ floor: z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT - 1) });
/** A trapdoor's mark (TrapRig.below, docs/design/design-v1-floors.md phase 4, 4.6). */
const trapBelow = z.literal(true);
/** A pit lowers its own squares and a trapdoor drops what stands on them to the floor below: a rig does one. */
export const PIT_OR_BELOW = "A trap opens a pit or drops to the floor below, not both.";

/** What a trap does, as an op sets it: never `noticedBy` or `due`, which only the reducer writes. */
const trapRigInput = z.strictObject({
  on: trapTriggers,
  who: z.enum(["party", "others", "any"]),
  minSize: z.literal("small").optional(),
  floor: z.boolean(),
  resets: z.enum(["never", "nextTurn"]),
  usesLeft: trapUses.optional(),
  stops: z.boolean(),
  foundOnSpring: z.boolean(),
  pit: trapPit.optional(),
  below: trapBelow.optional(),
  hits: trapHitsSchema,
  save: trapSave.optional(),
  damage: trapDamage.optional(),
  conditions: trapConditions.optional(),
  lasts: trapLasts.optional(),
  message: trapLine(LIMITS.trapMessageChars).optional(),
  sound: z.enum(TRAP_SOUNDS).optional(),
  actions: z.array(trapAction).max(LIMITS.trapActions),
  find: z.array(trapCheck).max(LIMITS.trapFindChecks),
  notice: z.boolean(),
  disarm: trapDisarm.optional(),
  note: trapNote.optional(),
  preset: trapPreset.optional(),
});

/** A rig's changed fields, each replaced whole, null taking an optional one away. */
const trapRigPatch = z
  .strictObject({
    on: trapTriggers.optional(),
    who: z.enum(["party", "others", "any"]).optional(),
    minSize: z.literal("small").nullable().optional(),
    floor: z.boolean().optional(),
    resets: z.enum(["never", "nextTurn"]).optional(),
    usesLeft: trapUses.nullable().optional(),
    stops: z.boolean().optional(),
    foundOnSpring: z.boolean().optional(),
    pit: trapPit.nullable().optional(),
    below: trapBelow.nullable().optional(),
    hits: trapHitsSchema.optional(),
    save: trapSave.nullable().optional(),
    damage: trapDamage.nullable().optional(),
    conditions: trapConditions.nullable().optional(),
    lasts: trapLasts.nullable().optional(),
    message: trapLine(LIMITS.trapMessageChars).nullable().optional(),
    sound: z.enum(TRAP_SOUNDS).nullable().optional(),
    actions: z.array(trapAction).max(LIMITS.trapActions).optional(),
    find: z.array(trapCheck).max(LIMITS.trapFindChecks).optional(),
    notice: z.boolean().optional(),
    disarm: trapDisarm.nullable().optional(),
    note: trapNote.nullable().optional(),
    preset: trapPreset.nullable().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: "a rig change changes something" })
  .refine((p) => !p.pit || !p.below, { message: PIT_OR_BELOW, path: ["below"] });

/** A new trap: armed, with a plain id, its rig whole. */
const trapInput = z
  .strictObject({ id: plainId, sceneId: id, name: trapName, zone: trapZone, found: z.boolean().optional(), rig: trapRigInput })
  .refine((t) => t.rig.pit === undefined || t.rig.below === undefined, { message: PIT_OR_BELOW, path: ["rig", "below"] });
const trapPatch = z
  .strictObject({
    name: trapName.optional(),
    zone: trapZone.optional(),
    state: z.enum(["armed", "sprung", "disarmed"]).optional(),
    found: z.boolean().optional(),
    rig: trapRigPatch.optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: "a trap change changes something" });
/** An occurrence by its line in the DM's trap log (TrapDue.id). */
const trapDue = z.string().regex(/^\d{1,18}:\d{1,6}$/);

// Falls through openings (docs/design/design-v1-floors.md phase 4, 4.4 and 4.5).

/** A fall card's id (FallId): the seq of the op it was made in and its place among that op's cards. */
const fallId = z.string().regex(/^\d{1,18}:\d{1,6}$/);
/** The most feet a fall drops: the tallest floor above the lowest ground, from the highest ground (rules/floorLinks.ts fallDrop). */
export const FALL_FEET_MOST = FLOOR_HEIGHT.max + MAX_HEIGHT_FT - MIN_HEIGHT_FT;
/** A fall card as stored (Fall). */
const fallCard = z.strictObject({
  id: fallId,
  rev: z.number().int().min(0),
  tokenId: id,
  riders: z.array(id).min(1).max(FALL_RIDERS_MOST).optional(),
  sceneId: id,
  from: id,
  ft: z.number().int().min(0).max(FALL_FEET_MOST),
  made: z.number().int().min(0),
});
/**
 * The ends a climb or a fall took as its player was shown them (model.ts
 * ShownEnds), on records from op version 65.
 */
const shownEnds = z.strictObject({ kind: floorLinkKind, rect: floorLinkRect, pairRect: floorLinkRect, grid: gridShape.optional() });

/** One root's fall in a player's step (FallRecord), with the card its undo removed. */
const fallRecord = z.strictObject({
  tokenId: id,
  linkId: plainId,
  rev: z.number().int().min(0),
  made: z.number().int().min(0),
  from: id,
  to: id,
  fallId,
  card: fallCard.optional(),
  shown: shownEnds.optional(),
});

/**
 * What an `actor.use` spends (docs/design/design-v1-combat-controls.md 3.1). The
 * sending device reads the block, so the op carries its facts: a legendary
 * action's cost and once-per-turn limit, an ability's limit, X, range and
 * Short Rest, Regeneration's amount. No key is the plain "Spend one" for
 * counts set by hand. `ifReady` is the Dice panel's mark of a recharge it
 * shows ready, which changes nothing on an ability already used.
 */
const useKind = z.discriminatedUnion("kind", [
  z
    .strictObject({ kind: z.literal("legendary"), cost: z.number().int().min(1).max(3), key: useKey.optional(), name: useName.optional(), once: z.literal(true).optional() })
    .refine((u) => (u.key === undefined) === (u.name === undefined), { message: "a legendary action's key comes with its name" })
    .refine((u) => u.once === undefined || u.key !== undefined, { message: "a once a turn action names its key" }),
  z.strictObject({ kind: z.literal("resist") }),
  z
    .strictObject({
      kind: z.literal("ability"),
      key: useKey,
      name: useName,
      limit: z.enum(["recharge", "rest", "day"]),
      max: z.number().int().min(1).max(LIMITS.usesPerDay),
      min: z.number().int().min(2).max(6).optional(),
      short: z.literal(true).optional(),
      ifReady: z.literal(true).optional(),
    })
    .refine((u) => u.limit === "day" || u.max === 1, { message: "only a use a day counts more than one" })
    .refine((u) => (u.limit === "recharge") === (u.min !== undefined), { message: "a recharge, and only a recharge, names its range" })
    .refine((u) => u.short === undefined || u.limit === "day", { message: "only a use a day comes back on a Short Rest by itself" }),
  z.strictObject({ kind: z.literal("regenerate"), key: useKey, amount: z.number().int().min(1).max(LIMITS.regenerateMax), record: turnRecordId }),
  z.strictObject({ kind: z.literal("resource"), id: plainId, amount: z.number().int().min(1).max(LIMITS.resourcePoolMax).optional() }),
  // A character's spell slot of one level, a Pact Magic slot, or a Hit Point Die (docs/design/design-v1-slots.md 6). A
  // die's spend heals by the typed roll in `heal`, and its give back takes none.
  z.strictObject({ kind: z.literal("slot"), level: z.number().int().min(1).max(SLOT_LEVELS) }),
  z.strictObject({ kind: z.literal("pact") }),
  z.strictObject({ kind: z.literal("hitDie"), die: hitDieSize, heal: z.number().int().min(1).max(100_000).optional() }),
]);

const op = <T extends string, S extends z.ZodRawShape>(t: T, shape: S) => z.strictObject({ t: z.literal(t), ...shape });

/**
 * The room's clock (docs/design/design-v1-calendar.md 6.2 and 6.7). Every list
 * and name is bounded, and names follow the name characters rule, so a
 * line's stored date stays within `LIMITS.clockDateChars`. A time is whole
 * seconds within plus or minus `clockSecondsMax`, a step 1 second to 100
 * years. The reducer refuses a time whose stored baseline would pass the
 * bound during a fight (6.2).
 */
const calendarName = z.string().min(1).max(LIMITS.calendarNameChars).regex(NAME_CHARS, "names cannot hold control or text direction characters").refine(whole, wholeText);
const calendarMonth = z.strictObject({ name: calendarName, days: z.number().int().min(1).max(LIMITS.calendarMonthDays) });
const calendar = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("days") }),
  z
    .strictObject({
      kind: z.literal("months"),
      months: z.array(calendarMonth).min(1).max(LIMITS.calendarMonths),
      week: z.array(calendarName).min(1).max(LIMITS.calendarWeekDays).optional(),
      era: z.string().min(1).max(LIMITS.calendarEraChars).regex(NAME_CHARS, "names cannot hold control or text direction characters").refine(whole, wholeText).optional(),
    })
    .refine((c) => yearDays(c.months) <= LIMITS.calendarYearDays, { message: `a year holds at most ${LIMITS.calendarYearDays.toLocaleString("en-US")} days` }),
]);
const clockTime = z.number().int().min(-LIMITS.clockSecondsMax).max(LIMITS.clockSecondsMax);
const clockStep = z.number().int().min(1).max(LIMITS.clockStepMax);
/** A clock line's stored date (shared/calendar.ts lineDate), made of the calendar's names and numbers alone. */
const clockDate = z.string().min(1).max(LIMITS.clockDateChars).regex(NAME_CHARS, "names cannot hold control or text direction characters").refine(whole, wholeText);
/** Dawn and dusk (docs/design/design-v1-calendar-c2c3.md 6.2), whole minutes within DAYLIGHT_BOUNDS. */
const daylight = z.strictObject({
  dawn: z.number().int().min(DAYLIGHT_BOUNDS.dawn.min).max(DAYLIGHT_BOUNDS.dawn.max).multipleOf(60),
  dusk: z.number().int().min(DAYLIGHT_BOUNDS.dusk.min).max(DAYLIGHT_BOUNDS.dusk.max).multipleOf(60),
});

/**
 * Synced music and sound (docs/design/design-v1-music.md 6.1 and 6.2). Every
 * id list is bounded and holds no id twice. A run's id is short and plain,
 * so a scene's loops can take ids made from it. Times are whole server
 * milliseconds since 1970.
 */
const soundUse = z.enum(SOUND_USES);
const soundRepeat = z.enum(REPEATS);
const soundFade = z.union(FADES.map((fade) => z.literal(fade)) as unknown as [z.ZodLiteral<0>, z.ZodLiteral<2>, z.ZodLiteral<5>, z.ZodLiteral<10>]);
const soundVolume = z.number().int().min(0).max(100);
const soundLevel = z.number().int().min(LEVEL_MIN).max(LEVEL_MAX);
const runId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "not a run id");
/** A loop's or a fired effect's id: plain, so it can key the playing record and never name a member of Object.prototype by its own spelling. */
const playingId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "not a plain id");
const soundTime = z.number().int().min(0).max(8_640_000_000_000_000);
const soundLength = z.number().int().min(SOUND_LIMITS.fileMinMs).max(SOUND_LIMITS.fileMaxMs);
const distinctIds = (ids: readonly string[]) => new Set(ids).size === ids.length;
const playlistSounds = z.array(id).max(SOUND_LIMITS.playlistTracks).refine(distinctIds, { message: "a track is listed twice" });
const runOrder = z.array(id).min(1).max(SOUND_LIMITS.playlistTracks).refine(distinctIds, { message: "a track is listed twice" });
const soundAtSchema = z.strictObject({ soundId: id, at: soundTime });
const firedEffectSchema = z
  .strictObject({ id: playingId, soundId: id.optional(), builtin: z.enum(TRAP_SOUNDS).optional(), at: soundTime })
  .refine((e) => (e.soundId === undefined) !== (e.builtin === undefined), { message: "an effect is a room effect or a built-in" });
/** A scene's music and background sounds (Scene.sound): a playlist or one track, and up to 4 loops, or silence. */
export const sceneSoundSchema = z.strictObject({
  music: z
    .strictObject({ playlistId: id.optional(), soundId: id.optional(), repeat: soundRepeat, fade: soundFade, shuffle: z.literal(true).optional() })
    .refine((m) => (m.playlistId === undefined) !== (m.soundId === undefined), { message: "a scene's music is a playlist or one track" })
    .nullable(),
  loops: z
    .array(z.strictObject({ soundId: id, volume: soundVolume }))
    .max(SOUND_LIMITS.loops)
    .refine((loops) => distinctIds(loops.map((l) => l.soundId)), { message: "a background sound is listed twice" }),
});
/**
 * The DM's whole run, as `sys.sound` carries it and the room stores it: the
 * place of `now` in its order, `next` only while it plays under Repeat all
 * or off, and a pause's position within its track.
 */
export const musicRunSchema = z
  .strictObject({
    run: runId,
    playlistId: id.optional(),
    order: runOrder,
    index: z.number().int().min(0).max(SOUND_LIMITS.playlistTracks - 1),
    repeat: soundRepeat,
    fade: soundFade,
    now: soundAtSchema,
    next: soundAtSchema.optional(),
    paused: z.number().int().min(0).max(SOUND_LIMITS.fileMaxMs).optional(),
    /** Shuffle is on (docs/design/design-v1-music-player.md 6.4). Absent is off, so `false` is never stored. */
    shuffle: z.literal(true).optional(),
  })
  .refine((m) => m.order[m.index] === m.now.soundId, { message: "a run's index names its track" })
  .refine((m) => m.next === undefined || (m.paused === undefined && m.repeat !== "one"), { message: "only a playing run under Repeat all or off reveals its next track" });
/**
 * One edit of the live run's order (docs/design/design-v1-music-player.md
 * 6.2 and 6.3), shared/sound.ts QueueEdit: each id list 1 to 100 with no id
 * twice, and a shuffle's seed a run id's shape.
 */
export const queueEditSchema = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("next"), soundIds: runOrder }),
  z.strictObject({ t: z.literal("add"), soundIds: runOrder }),
  z.strictObject({ t: z.literal("move"), soundId: id, to: z.union([z.enum(["first", "passEnd", "last"]), z.strictObject({ before: id })]) }),
  z.strictObject({ t: z.literal("remove"), soundId: id }),
  z.strictObject({ t: z.literal("shuffle"), seed: runId }),
  z.strictObject({ t: z.literal("unshuffle") }),
]) satisfies z.ZodType<QueueEdit>;
export const soundSchemas = { soundUse, soundRepeat, soundFade, soundVolume, soundLevel, runId, playingId, soundTime, soundLength, playlistSounds, soundAtSchema, firedEffectSchema };

// The builder's ops a gesture of several may send, which a `build.ask` carries (docs/design/design-v1-map-discovery.md 5.3).
const buildPaintOp = op("build.paint", { sceneId: id, terrain, cells: z.array(cellKey).min(1).max(MAX_BUILD_CELLS), forget });
const buildEraseOp = op("build.erase", { sceneId: id, cells: z.array(cellKey).min(1).max(MAX_BUILD_CELLS), forget });
const buildRectOp = op("build.rect", {
    sceneId: id,
    terrain: terrain.nullable(),
    x: cellIndex,
    y: cellIndex,
    w: z.number().int().min(1).max(MAX_SCENE_CELLS),
    h: z.number().int().min(1).max(MAX_SCENE_CELLS),
    forget,
  });
const buildEdgeOp = op("build.edge", {
    sceneId: id,
    edges: z.array(z.strictObject({ key: edgeKey, feature: edgeFeature.nullable() })).min(1).max(MAX_BUILD_EDGES),
    forget,
  });
const buildHeightOp = op("build.height", { sceneId: id, cells: z.array(cellKey).min(1).max(MAX_BUILD_CELLS), height: z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT), forget });
const buildStairsOp = op("build.stairs", { sceneId: id, cells: z.array(cellKey).min(1).max(MAX_BUILD_CELLS), up: stairDirection.nullable(), forget });
const buildRoughOp = op("build.rough", { sceneId: id, cells: z.array(cellKey).min(1).max(MAX_BUILD_CELLS), on: z.boolean(), forget });
// A wing's asks carry its free walls and stamps too (docs/design: dungeon generator phase 3, 5), so these two are named here.
const buildWallsOp = op("build.walls", {
  sceneId: id,
  put: z.array(freeWall).max(LIMITS.freeWallsPerOp).optional(),
  remove: z.array(z.strictObject({ cx: chunkIndex, cy: chunkIndex, id: freeWallId })).max(LIMITS.freeWallsPerOp).optional(),
  forget,
}).refine((o) => serializedBytes(o) <= LIMITS.freeWallsOpBytes, { message: `a free walls op is at most ${LIMITS.freeWallsOpBytes / 1024} KiB` });
const buildStampsOp = op("build.stamps", {
  sceneId: id,
  put: z.array(stampInput).max(LIMITS.stampsPerOp).optional(),
  remove: z.array(id).max(LIMITS.stampsPerOp).optional(),
  forget,
});

/** Row runs a wing's hex floor goes as at most: a 100 by 100 area of rooms and corridors breaks into far fewer, and the ask's bytes bind first. */
export const MAX_WING_FLOOR_RUNS = 4_000;
const groundFt = z.number().int().min(MIN_HEIGHT_FT).max(MAX_HEIGHT_FT);
/**
 * What a wing's asks carry for the server's checks (shared/rules/wingClear.ts,
 * docs/design: dungeon generator phase 3, 3.6): the join as the DM tapped it,
 * the margin, the scene's automatic-wall rule, and on hexes the wing's floor
 * as row runs on the last part.
 */
const joinExpect = z.discriminatedUnion("grid", [
  z.strictObject({ grid: z.literal("squares"), edges: z.array(z.strictObject({ key: edgeKey, feature: edgeFeature.nullable(), ground: groundFt })).min(1).max(2) }),
  z.strictObject({
    grid: z.literal("hex"),
    walls: z.array(z.strictObject({ cx: chunkIndex, cy: chunkIndex, id: freeWallId, a: latticePoint, b: latticePoint, f: wallFeature })).min(1).max(3),
    ground: groundFt,
  }),
]) satisfies z.ZodType<JoinExpect>;
const wingClear = z.strictObject({
  margin: z.union([z.literal(2), z.literal(3)]),
  join: joinExpect,
  autoWalls,
  floor: z.array(z.tuple([cellIndex, cellIndex, cellIndex]).refine(([, from, to]) => from <= to, { message: "a run ends after it starts" })).min(1).max(MAX_WING_FLOOR_RUNS).optional(),
  inside: z.array(cellKey).min(1).max(2).optional(),
}) satisfies z.ZodType<WingClear>;

/**
 * The most ops one `build.ask` carries, and its bytes, so an ask with the
 * frame round it fits a socket frame (server/rooms/ws.ts MAX_FRAME_BYTES).
 * The server charges an ask one op of the sender's rate for each op it
 * carries (MD4-ASTRA-7), so an ask must fit a socket's burst of 60 with
 * room for the gesture's own ops after it.
 */
export const MAX_ASK_OPS = 16;
export const MAX_ASK_BYTES = 48 * 1024;
/** The most asks one gesture sends: a whole 200 x 200 scene goes as 20 bands of 2,000 squares, two asks. */
export const MAX_ASK_PARTS = 16;
/**
 * The server's refusal of an ask whose earlier asks it no longer holds
 * (`invalid`, MD4-ASTRA-5): it restarted, or the chain was dropped. The
 * device asks the whole gesture again once.
 */
export const ASK_LOST = "the server lost this change's earlier asks";

/** Ops a client may send (design 8.1). */
const stateClientOps = [
  op("room.update", { name: name.optional(), settings: settingsPatch.optional() }),
  /**
   * Moves the players to a scene. `lift` ends the blackout in the same write, from change format 79: Show players is one
   * step (docs/design/design-v1-one-roll-once.md 2.2). `expect`, here and on four more presses, is what the button was
   * pressed on (shared/presses.ts), and the room refuses the press where something else stands there. It is checked where
   * ops arrive, never on replay, and an op without it is taken as it is.
   */
  op("room.setPlayerScene", { sceneId: id, lift: z.literal(true).optional(), expect: syncHash.optional() }),
  op("view.follow", { follow: z.boolean() }),
  op("view.blackout", {
    blackout: z.boolean(),
    /**
     * The scene the players must be on for the change to apply, or it is
     * refused (PLAYERS_ELSEWHERE, shared/reducer/room.ts). Pages from before
     * change format 79 send it: their Show players <scene> is the move, then
     * the lift naming that scene, so a refused move, a deleted scene or
     * another DM's move in between leaves the blackout on and no player sees
     * the old scene lit (QOL plan 3, D-261106-172). Later pages lift with
     * the move (`lift` above), so the field can go once the room takes no
     * page and replays no op from before 79. Absent applies as before.
     */
    whilePlayersOn: id.optional(),
  }),
  op("member.update", { memberId: id, name: name.optional(), color: color.optional() }),
  op("scene.create", {
    scene: z.strictObject({
      id,
      name,
      bounds: sceneBounds,
      background: color.optional(),
      grid: sceneGrid.optional(),
      fogEnabled: z.boolean().optional(),
      map: sceneMap.optional(),
      defaultView: defaultView.optional(),
      /** The client picks it: "floor" for a scene from a map image, "off" for an import. Absent reads as "all". */
      autoWalls: autoWalls.optional(),
      folder: folderName.optional(),
      /** The client turns it on for new scenes (section 4.1). Absent reads as off. */
      blockMovement: z.boolean().optional(),
      vision: sceneVision.optional(),
      /** A Universal VTT import's mark (Scene.gridFromFile). No patch takes it, so it stays with the scene. */
      gridFromFile: z.literal(true).optional(),
      /** Absent makes squares, whatever the room's New scenes says: only the form reads that (docs/design/design-v1-hex-grids.md HX-D19). */
      gridShape: gridShapeChoice.optional(),
    }),
    /**
     * Add a floor (docs/design/design-v1-floors.md 7.1, 9): the new scene
     * record is a floor of `beside`'s scene, just above or below it. The
     * reducer takes the record's id alone: its name is the scene's, its
     * settings copy the floor beside (section 6) where `own` does not name
     * them, the floor gets `name` or "New floor", numbered while taken, and
     * every floor's level is renumbered. `besideName` names the floor
     * beside on the scene's first add, "Ground floor" when absent, and is
     * ignored after.
     */
    floor: z
      .strictObject({
        beside: id,
        side: z.enum(["above", "below"]),
        besideName: floorName.optional(),
        /** The new floor's name, numbered while taken: "Crypt", then "Crypt 2" (docs/design/design-v1-floors.md phase 3, 3.2). Absent, "New floor" as before. */
        name: floorName.optional(),
        /**
         * A floor from a file or a dungeon (phase 3, 3.1): its own size,
         * background, grid look, automatic walls and map in place of the
         * floor beside's. Fog and vision patch the copied ones, and the
         * client names `byClock: false` whenever it sends a vision, so only
         * an add without one keeps Time of day.
         */
        own: z
          .strictObject({
            bounds: sceneBounds,
            background: color,
            grid: sceneGrid,
            autoWalls,
            map: sceneMap.optional(),
            gridFromFile: z.literal(true).optional(),
            fogEnabled: z.boolean().optional(),
            vision: sceneVisionPatch.optional(),
          })
          .refine((o) => o.gridFromFile === undefined || o.map !== undefined, { message: "a file's grid comes with its map" })
          .optional(),
      })
      .optional(),
  }).refine((o) => o.floor === undefined || Object.keys(o.scene).every((k) => k === "id" || k === "name" || k === "bounds"), {
    message: "a new floor copies the floor beside it, so it carries only its id, name and size",
    path: ["scene"],
  }),
  op("scene.update", {
    sceneId: id,
    patch: z.strictObject({
      name: name.optional(),
      bounds: sceneBounds.optional(),
      grid: sceneGrid.optional(),
      background: color.optional(),
      fogEnabled: z.boolean().optional(),
      defaultView: defaultView.nullable().optional(),
      autoWalls: autoWalls.optional(),
      /** Null takes the scene out of its folder. */
      folder: folderName.nullable().optional(),
      /** A `thumb` asset of this room. An edit of only this goes on no undo stack (server/rooms/undo.ts). */
      thumb: id.nullable().optional(),
      /**
       * The whole phase list, which is small. A scene's first list sets its
       * grid reference from the map it has then. Removing the active phase
       * switches to the first one left. `scene.setMap` with null removes them all.
       */
      phases: mapPhases.optional(),
      blockMovement: z.boolean().optional(),
      /** Turning vision on turns the scene's fog on too, unless the same patch says otherwise (section 4.3.1). */
      vision: sceneVisionPatch.optional(),
      /**
       * The scene's grid shape, refused while the scene holds cell data or
       * came with its own grid (docs/design/design-v1-hex-grids.md HX-D14).
       */
      gridShape: gridShapeChoice.optional(),
      /** The view a following device shows (Scene.suggestedView). "topDown" removes the stored field. */
      suggestedView: z.enum(["topDown", "isometric"]).optional(),
      /** The scene's weather (docs/design/design-v1-weather.md 9.2), refused where weatherProblem says it cannot be. Null removes it. */
      weather: sceneWeatherSchema.nullable().optional(),
      /** The scene's sound (docs/design/design-v1-music.md 4.6), the DM's alone. Null removes it, an empty one is silence. */
      sound: sceneSoundSchema.nullable().optional(),
      /**
       * The floor's own name and height (docs/design/design-v1-floors.md 9),
       * refused on a scene with one floor. `name` above, the scene's,
       * renames every floor of the scene together.
       */
      floor: z.strictObject({ name: floorName.optional(), height: floorHeight.optional() }).optional(),
    }),
  }),
  /**
   * Which players on a per-player scene's holder list see and remember for
   * themselves (docs/design/design-v1-per-player-vision.md 6.1): exactly the
   * players named, at most the scene's cap, each a player on the roster.
   * One with no entry gets one, at the end. Every other entry is off, and
   * the layer of one turned off goes, outside the undo step.
   */
  op("vision.holders", {
    sceneId: id,
    /** Absent on older clients and stored picks. Zero names a list not created yet. */
    rev: z.number().int().min(0).optional(),
    // Bounded by the roster, so a seventh name reaches the reducer, which refuses it in the DM's words (map.ts HOLDERS_FULL, review PV1-O6).
    on: z
      .array(id)
      .max(LIMITS.membersPerRoom)
      .refine((ids) => new Set(ids).size === ids.length, { message: "a player is listed twice" }),
  }),
  /**
   * `leavePlayers` is the DM's yes to LEAVE_PLAYERS_ASK (shared/limits.ts):
   * the delete of the players' own map, which leaves them on no map until
   * the DM moves them. Without it that delete is refused as before.
   */
  op("scene.delete", { sceneId: id, leavePlayers: z.literal(true).optional(), expect: syncHash.optional() }),
  op("scene.reorder", { order: z.array(id).min(1).max(50) }),
  /**
   * The order of a scene's floors (docs/design/design-v1-floors.md 9): every
   * floor of `sceneId`'s scene, each once, bottom first. Move up and Move
   * down send it. Setup.
   */
  op("floor.order", {
    sceneId: id,
    floors: z
      .array(id)
      .min(2)
      .max(LIMITS.floorsPerScene)
      .refine((ids) => new Set(ids).size === ids.length, { message: "a floor is listed twice" }),
  }),
  /**
   * Show to players (`open: true`) or Hide from players (`false`) a floor of
   * a scene with floors (docs/design/design-v1-floors.md 7.1, 9), its opened
   * mark in RoomState.openFloors. Play, as fog is.
   */
  op("floor.open", { sceneId: id, open: z.boolean() }),
  /**
   * Places stairs, a ladder or an opening between a floor and the floor
   * just above or below it (docs/design/design-v1-floors.md phase 2, 3,
   * phase 4 3): both ends, `id`
   * on `sceneId` and `pairId` on `to`, on the same squares. The reducer
   * sets each end's `ground`, `made` and `grid`. Setup.
   */
  op("floorLink.put", {
    link: z
      .strictObject({ id: plainId, pairId: plainId, sceneId: id, to: id, rect: floorLinkRect, kind: floorLinkKind })
      .refine((l) => l.id !== l.pairId, { message: "the two ends need their own ids" })
      .refine((l) => l.sceneId !== l.to, { message: "stairs join two floors" })
      .refine((l) => linkSideFits(l.kind, l.rect), { message: STAIRS_SIDE_WORDS, path: ["rect"] }),
  }),
  /**
   * Changes both ends' kind, lock or hiding (3, phase 4 8.1): Play when it
   * changes `locked` or `hidden` alone, else Setup. `rect` moves this end's
   * squares, and an opening's pair's with them, and `pairRect` the far
   * end's, for stairs and ladders on squares (phase 4, 8.2). `to` never
   * changes, and neither does a kind to or from an opening.
   */
  op("floorLink.update", {
    linkId: plainId,
    patch: z
      .strictObject({ kind: floorLinkKind.optional(), locked: z.boolean().optional(), hidden: z.boolean().optional(), rect: floorLinkRect.optional(), pairRect: floorLinkRect.optional() })
      .refine((p) => Object.values(p).some((v) => v !== undefined), { message: "nothing to change" }),
  }),
  /** Removes both ends of stairs, a ladder or an opening (3, phase 4 3). Setup. */
  op("floorLink.delete", { linkId: plainId }),
  op("scene.setMap", { sceneId: id, map: sceneMap.nullable() }),
  op("scene.setGrid", {
    sceneId: id,
    cellPx: sceneMap.shape.cellPx,
    originPx: sceneMap.shape.originPx,
    /** Use default restores these with the calibration, subject to the shape switch's refusal. */
    gridShape: gridShapeChoice.optional(),
    bounds: sceneBounds.optional(),
  }),
  /** Switches the map to one of the scene's phases (docs/design/design-v1-maps-vision.md section 3.4). */
  op("scene.setPhase", { sceneId: id, phaseId: id }),
  /**
   * Copies a scene in one step (section 3.2). The copies' ids are derived
   * from `newSceneId` and the originals' ids (shared/reducer/duplicate.ts),
   * since an op carrying thousands of ids would pass the frame limit.
   */
  op("scene.duplicate", {
    sceneId: id,
    newSceneId: id,
    name,
    include: z.strictObject({ creatures: z.boolean(), characters: z.boolean(), fog: z.boolean(), drawings: z.boolean() }),
  }),
  op("token.create", { token: tokenInput }),
  // For both roles and for replay, so no mixed patch reaches a branch of the permission check that skips the move check.
  // From change format 74, `fromPage` says that the patch copies the name or the picture of the token's character, which the
  // token takes only while it goes by that page (players.ts takesFromPage).
  op("token.update", { tokenId: id, patch: tokenPatch, expect: editExpect("token.update"), fromPage: z.literal(true).optional() })
    .refine(sendsWhatItExpects, expectsWhatItSends)
    .refine((o) => o.patch.drawnAt === undefined || Object.keys(o.patch).length === 1, { message: "a placement between squares is sent alone" })
    .refine((o) => o.fromPage === undefined || copiesPage(o.patch), { message: "a token takes only a name or a picture from its page" }),
  op("token.delete", { tokenId: id }),
  /**
   * `squeeze` stops the token squeezed in a narrow opening (Token.squeeze),
   * and is refused unless the opening is one (section 4.1). `teleport` says
   * the move is a "Teleport here" past a wall or a ledge: it skips the wall
   * test, its leg on the turn's path does not count, and the DM's log says so.
   * `unknown` is past something on ground the player does not hold, which
   * names no kind (docs/design/design-v1-map-discovery.md 6). `seat` is the
   * stored place a token sitting on the moved one was dropped at, from op
   * version 63 (LP40-HEX-SEAT, migrate.ts seatsWhereDropped): where the walk
   * ends full size it sits there, if that is a seat of the moved token's
   * stand, instead of the seat its own place carries it to (rules/moveLeg.ts
   * follow). Anything else ignores it, so it never refuses a move.
   */
  op("token.move", {
    ...moveFields,
    squeeze: z.literal(true).optional(),
    teleport: z.enum(["wall", "ledge", "unknown"]).optional(),
    route: routeSchema.optional(),
    seat: z.strictObject({ tokenId: id, x: coord, y: coord }).optional(),
  })
    .refine((o) => o.route === undefined || o.teleport === undefined, { message: "a teleport walks no route" })
    .refine((o) => o.seat === undefined || (o.teleport === undefined && o.seat.tokenId !== o.tokenId), { message: "a seat is a rider's, on a walk" })
    .refine((o) => o.route === undefined || (o.route.at(-1)?.[0] === o.x && o.route.at(-1)?.[1] === o.y), { message: "a route ends where the move lands" }),
  op("token.moveMany", { moves: z.array(z.strictObject(moveFields)).min(1).max(MAX_MOVES) }),
  /**
   * Marks the last leg of the active creature's path this turn as not
   * counting against its speed (a shove, Misty Step or a teleport), or as
   * counting again (features section 4). The token stays where it is.
   */
  op("token.countLeg", { tokenId: id, counts: z.boolean() }),
  /**
   * Go up or Go down (docs/design/design-v1-floors.md phase 2, 3): the
   * creature takes the stairs or ladder it stands on, by the end on its
   * floor, to the same squares of the other floor, with what it carries.
   * Fly up and Fly down take an opening the same way, for a creature in
   * the air under or over it (phase 4, 5).
   * The reducer plans the whole climb, so a device names no landing.
   */
  op("token.climb", { tokenId: id, linkId: plainId }),
  /**
   * Attaches a token to a holder (docs/design/design-v1-attach.md 8.1): a ride, a
   * perch, a carry or a drag, `steer` on a controlled ride alone. `x`, `y`
   * and `elevation` are the seat the client picked, which the reducer
   * checks fits, and for a drag where the creature stands. An attach of a
   * token already attached replaces its link.
   */
  op("token.attach", { tokenId: id, to: id, kind: z.enum(ATTACH_KINDS), steer: z.literal(true).optional(), x: coord, y: coord, elevation: feet }),
  /**
   * Detaches a token (8.1). A place is only for a creature getting off,
   * beside its holder: Put down and Let go leave it where it stands.
   */
  op("token.detach", { tokenId: id, x: coord.optional(), y: coord.optional(), elevation: feet.optional() })
    .refine((o) => (o.x === undefined) === (o.y === undefined), { message: "a place has both x and y" })
    .refine((o) => o.elevation === undefined || o.x !== undefined, { message: "an elevation comes with a place" }),
  /**
   * `roll` is the first line of the roll whose total the change applies
   * (docs/design/design-v1-damage-source.md 3.2), which the reducer reads for
   * the HP line's source as far as the sender may read it. Damage and
   * healing only: Temporary HP and Set cite nothing.
   *
   * `landed` holds the landings of that roll the sender was told of, from
   * change format 79 (docs/design/design-v1-one-roll-once.md 1.4), empty on a
   * first press. The room refuses the change where their own copy of the log
   * holds one on this creature that is not among them
   * (permissions.ts landsOnce). Checked where ops arrive, never on replay.
   */
  op("actor.hp", { target: actorTarget, change: hpChange, roll: logId.optional(), landed: landedIds.optional() }).refine((o) => o.landed === undefined || o.roll !== undefined, LANDED_NEEDS_ROLL),
  /**
   * Damage to several creatures in one step, such as everyone a Fireball
   * caught, each with its own amount: full on a failed save, half on a
   * success (features section 9). Each creature takes it by actor.hp's own
   * rules. One op, so it applies whole or not at all and one undo takes it
   * all back. DM only, since the DM confirms what an area deals.
   */
  /**
   * A group save's outcome (docs/design/design-v1-roll-options.md 5.5 and 8), the
   * DM's: for each creature, its damage by `actor.hp`'s rules, the
   * conditions to add as `actor.effects` adds them, the effects to remove,
   * and one more Legendary Resistance used. Whole or not at all, one undo
   * step, and its `plan` is its receipt's tag, so a plan sent again applies
   * at most once. `label` names it for undo: "Fireball".
   */
  op("actor.outcome", {
    plan: id,
    page: saveOutcomePageSchema.optional(),
    recharge: saveRechargeSpendSchema.optional(),
    label: shortText.optional(),
    /**
     * The player's ask for saves this outcome resolves (docs/design/design-v1-player-save-spell.md 5.3), closed in the
     * same op with end "done". An outcome settles at most one thing: traps' `trap` (docs/design/design-v1-traps.md 6.2)
     * joins it here under a refine that refuses both.
     */
    cast: id.optional(),
    /** The line of the concentration check a use of Legendary Resistance answers, from change format 77 (permissions.ts DAMAGE_UNDONE). */
    check: logId.optional(),
    /**
     * The trap occurrence this outcome settles, in the same op (docs/design/design-v1-traps.md 6.2), and the creatures it
     * names that this outcome settles, applied, passed or skipped. The occurrence keeps every other creature it names that
     * is still in the room, such as one moved to another scene, and goes once none is left. Without `tokenIds` it settles
     * whole, which from change format 66 only an occurrence that names no one takes (trapSettlesNamed).
     */
    trap: z.strictObject({ trapId: id, due: trapDue, tokenIds: z.array(id).max(LIMITS.trapHits).optional() }).optional(),
    /**
     * The fall card this outcome settles (docs/design/design-v1-floors.md phase 4, 4.4) and the creatures it names that
     * this outcome settles, applied or skipped. The card keeps every other creature it names that is still in the room,
     * such as a rider on another scene, and goes once none is left (FLR4INT-ASTRA-05).
     */
    fall: z.strictObject({ fallId, tokenIds: z.array(id).max(FALL_RIDERS_MOST + 1) }).optional(),
    targets: z
      .array(
        z.strictObject({
          target: actorTarget,
          amount: z.number().int().min(1).max(100_000).optional(),
          effects: z.array(effectInput).min(1).max(LIMITS.outcomeEffectsEach).optional(),
          remove: z.array(effectId).min(1).max(LIMITS.outcomeEffectsEach).optional(),
          resist: z.literal(true).optional(),
          /** The damage types of the creature's adjusted parts above 0 (docs/design/design-v1-combat-controls.md 3.4). */
          types: damageTypes.optional(),
          damage: outcomeDamage.optional(),
        }).refine((t) => t.damage === undefined || (t.amount === undefined && t.types === undefined), { message: "Incoming damage cannot also carry a final amount or damage types." }),
      )
      .max(LIMITS.outcomeTargets),
    /** The saves were rolled in secret, so a Legendary Resistance's use line reaches only the DM and the creature's owners (8). */
    quiet: z.literal(true).optional(),
    /** The creature acting, such as a dragon's Fire Breath or an area's caster, which the HP lines name as their source (docs/design/design-v1-damage-source.md 3.2). */
    origin: actorTarget.optional(),
    /**
     * The first line of the roll this outcome applies, from change format 79: each HP line it writes keeps that roll
     * (docs/design/design-v1-one-roll-once.md 1.6), one with an amount typed by hand too, since a player could tell a typed
     * one from the others.
     */
    roll: logId.optional(),
    /** The landings of that roll the sender was told of, as in `actor.hp`, judged by the lines the outcome writes (permissions.ts landingsMet). */
    landed: landedIds.optional(),
    /**
     * The save requests its page still has open, closed in the same op from change format 79, so an outcome that is refused,
     * or never heard of again, leaves none closed without one (docs/design/design-v1-one-roll-once.md 1.6). One already
     * closed is passed over, and the outcome's Undo opens none again.
     */
    closes: z.array(id).min(1).max(LIMITS.openRollsPerRoom).optional(),
  })
    .refine((o) => o.landed === undefined || o.roll !== undefined, LANDED_NEEDS_ROLL)
    .refine((o) => serializedBytes(o) <= LIMITS.outcomeOpBytes, { message: OUTCOME_TOO_BIG })
    .refine((o) => [o.cast, o.trap, o.fall].filter((settled) => settled !== undefined).length <= 1, { message: "an outcome settles one thing" })
    // A trap's springing that everyone passed with nothing to take settles with no creature (docs/design/design-v1-traps.md 4.4), and so
    // does a fall card whose creature the DM skipped (docs/design/design-v1-floors.md phase 4, 4.4).
    .refine((o) => o.targets.length > 0 || o.trap !== undefined || o.fall !== undefined, { message: "an outcome names at least one creature" }),
  op("actor.damageMany", {
    hits: z.array(z.strictObject({ target: actorTarget, amount: z.number().int().min(1).max(100_000), types: damageTypes.optional() })).min(1).max(MAX_ENTRIES_PER_OP),
  }),
  op("actor.deathSave", {
    target: actorTarget,
    ok: z.number().int().min(0).max(3),
    fail: z.number().int().min(0).max(3),
  }),
  op("actor.life", { target: actorTarget, life: lifeState }),
  /**
   * A short or long rest (features section 15, SRD 5.2.1). `heal` is the HP
   * the Hit Point Dice spent on a short rest gave back, as the player typed
   * the total: a rest takes it as given and keeps no count of the dice.
   */
  op("actor.rest", { target: actorTarget, kind: z.enum(["short", "long"]), heal: hpValue.optional() }),
  op("actor.effect.add", { target: actorTarget, effect: effectInput }),
  op("actor.effect.update", {
    target: actorTarget,
    effectId,
    /**
     * A fresh id for the automatic Unconscious this update hides or edits
     * (shared/rules/effects.ts): it goes on as an ordinary condition under
     * `as`, so no hidden or edited automatic one ever exists. Refused on
     * any other effect.
     */
    as: id.optional(),
    patch: z.strictObject({
      label: shortText.nullable().optional(),
      glyph: line(8).nullable().optional(),
      color: color.nullable().optional(),
      level: z.number().int().min(0).max(MAX_EFFECT_LEVEL).nullable().optional(),
      spell: shortText.nullable().optional(),
      hiddenFromPlayers: z.boolean().optional(),
      triggerShown: z.boolean().optional(),
      duration: durationInput.nullable().optional(),
      save: effectSave.nullable().optional(),
    }),
  }),
  /** `check` is the line of the concentration check whose Failed ends the effect, from change format 77 (permissions.ts DAMAGE_UNDONE). */
  op("actor.effect.remove", { target: actorTarget, effectId, check: logId.optional() }),
  /** A concentration check passed, by whoever answers for its creature: its line then says so to all of them (Tx.passCheck), and any answer after it is refused. */
  op("actor.checkPass", { check: logId }),
  /**
   * The DM settles a save-ends occurrence no request is linked to
   * (docs/design/design-v1-roll-options.md 6.1): Accept failure or Dismiss on the
   * card. `due` is the occurrence, so a tap on an older card changes nothing.
   */
  op("actor.saveDue", { target: actorTarget, effectId, due: z.string().regex(/^\d{1,18}:\d{1,6}$/), state: z.enum(["resolved", "dismissed"]) }),
  /**
   * Spends one of a creature's limited uses, or with `back` gives one back
   * (docs/design/design-v1-combat-controls.md 3.1): a legendary action, Legendary
   * Resistance, an ability of its block, Regeneration's heal, or a class
   * resource. `quiet` says the use follows a secret roll, so its line
   * reaches only the DM and the creature's owners (8).
   */
  op("actor.use", { target: actorTarget, use: useKind, back: z.literal(true).optional(), quiet: z.literal(true).optional() })
    .refine((o) => o.back === undefined || o.use.kind !== "regenerate", { message: "Regeneration is taken back with its HP" })
    .refine((o) => o.back === undefined || o.use.kind !== "ability" || o.use.ifReady === undefined, { message: "a give back is never the Dice panel's mark" })
    .refine((o) => o.use.kind !== "hitDie" || (o.back === undefined) === (o.use.heal !== undefined), { message: "a Hit Point Die spent heals by its roll, and one given back heals nothing" }),
  /**
   * Skips a turn's prompt, or reopens a skipped one while its turn runs
   * (docs/design/design-v1-combat-controls.md 3.1): `what` names it in the record
   * `record`, Regeneration, a death save or `recharge:` and a key.
   */
  op("actor.prompt", { target: actorTarget, record: turnRecordId, what: promptKey, state: z.enum(["skipped", "open"]) }),
  op("character.create", { character: characterInput }),
  /**
   * `expect` holds a hash of each part the sender saw before it wrote
   * (docs/design/design-v1-resync.md 4): a re-sync's Apply and Undo send it, and
   * the server refuses the op when any of them changed since. It is checked
   * where ops arrive, never on replay.
   *
   * From change format 74, `fromToken` is the token whose header the name
   * was typed in, which the page takes only while that token goes by it
   * (players.ts givesToPage).
   */
  op("character.update", { characterId: id, patch: characterPatch, expect: characterExpect.optional(), fromToken: id.optional() })
    .refine(sendsWhatItExpects, expectsWhatItSends)
    .refine((o) => o.patch.spent === undefined || (o.patch.classes !== undefined && o.patch.ddbSync !== undefined && o.expect?.classes !== undefined), {
      message: "spent counts come back only with a re-sync's Undo",
    })
    .refine((o) => o.fromToken === undefined || Object.keys(o.patch).join() === "name", { message: "a page takes only a name from a token" }),
  op("character.delete", { characterId: id }),
  op("monster.create", { monster: monsterInput }),
  op("monster.update", { monsterId: id, patch: monsterPatch, expect: editExpect("monster.update") }).refine(sendsWhatItExpects, expectsWhatItSends),
  op("monster.delete", { monsterId: id }),
  /** The image an SRD monster's new tokens start with, or null to go back to none. */
  op("monster.setSrdImage", { srdId, image: imageRef.nullable() }),
  /**
   * A character's stat blocks for its companions
   * (docs/design/design-v1-companion-stat-blocks.md 3.3), the DM's and the
   * character's owners'. An edit sends the changed lines, as a monster's
   * does, and never names the character or the SRD source, which stay.
   */
  op("companionBlock.create", { block: companionBlockInput }),
  op("companionBlock.update", { blockId: id, patch: monsterPatch, expect: editExpect("companionBlock.update") }).refine(sendsWhatItExpects, expectsWhatItSends),
  op("companionBlock.delete", { blockId: id }),
  op("savedEncounter.create", { encounter: savedEncounterInput }),
  /** `party: null` goes back to the room's characters. */
  op("savedEncounter.update", { encounterId: id, patch: savedEncounterPatch, expect: editExpect("savedEncounter.update") }).refine(sendsWhatItExpects, expectsWhatItSends),
  op("savedEncounter.delete", { encounterId: id }),
  op("template.create", { template: templateInput }),
  op("template.update", { templateId: id, patch: templatePatch }),
  op("template.delete", { templateId: id }),
  op("drawing.create", { drawing: drawingInput }),
  op("drawing.delete", { drawingId: id }),
  op("drawing.clear", { sceneId: id, scope: z.enum(["own", "all"]) }),
  op("fog.draft", { sceneId: id, add: z.array(fogOp).max(MAX_FOG_DRAFT_OPS).optional(), remove: z.array(id).max(MAX_FOG_DRAFT_OPS).optional() }),
  op("fog.publish", { sceneId: id, expect: syncHash.optional() }),
  op("fog.discard", { sceneId: id }),
  op("fog.live", { sceneId: id, ops: z.array(fogOp).min(1).max(MAX_FOG_DRAFT_OPS) }),
  op("fog.reset", { sceneId: id, to: z.enum(["hidden", "revealed"]) }),
  buildPaintOp,
  buildEraseOp,
  buildRectOp,
  op("build.poly", { sceneId: id, terrain: terrain.nullable(), points: z.array(coord).min(6).max(MAX_POLY_VERTICES * 2), forget }),
  buildEdgeOp,
  op("build.label", {
    sceneId: id,
    labelId: id,
    label: z.strictObject({ x: coord, y: coord, text: shortText, size: z.number().min(0.1).max(20) }).nullable(),
    forget,
  }),
  op("build.clear", { sceneId: id, forget }),
  /**
   * Free walls, named by the chunk that holds them and their id. A put lands
   * in its midpoint's chunk and replaces a wall of the same id there.
   * Removals apply first. The client batches an import under the byte bound.
   */
  buildWallsOp,
  /** Stamps on the board layer. A put replaces a stamp of the same id on the same scene. Removals apply first. */
  buildStampsOp,
  /** Light sources, DM only in every wave. A put replaces a light of the same id on the same scene. Removals apply first. */
  op("build.lights", {
    sceneId: id,
    put: z.array(lightInput).max(LIMITS.lightsPerOp).optional(),
    remove: z.array(id).max(LIMITS.lightsPerOp).optional(),
  }),
  /**
   * Paints cells' ground to a height in feet (section 4.2), 0 clearing it.
   * Tokens standing on the ground there rise or sink with it in the same op.
   */
  buildHeightOp,
  /** Marks cells as stairs pointing up by the rule or one way, or clears the marks with null (section 4.2). */
  buildStairsOp,
  /** Marks cells as difficult ground or clears the marks (docs/design/design-v1-movement.md 6.3). Terrain is untouched, and no wall moves. */
  buildRoughOp,
  /**
   * The DM's ask before a builder gesture of several ops applies any of
   * them (docs/design/design-v1-map-discovery.md 5.3): the gesture's ops, which
   * the server reads in turn as they would apply, without applying,
   * storing or logging any, and refuses with `forget` where together they
   * would push players' remembered map past its cap. Sent under the
   * gesture's undo group ahead of its ops, so the forget question comes
   * before the first of them, and the server then refuses the rest of the
   * group with it unless they carry the yes. `more` while asks of a
   * gesture too big for one ask are still to come, and `part` the ask's
   * place among them from 0: the asks of a group read on, and the last
   * answers for all. A part after the first that finds no earlier part is
   * refused with ASK_LOST. The device holds the gesture's ops until the
   * last ask answers (client/features/builder/ask.ts).
   */
  op("build.ask", {
    sceneId: id,
    ops: z.array(z.discriminatedUnion("t", [buildPaintOp, buildEraseOp, buildRectOp, buildEdgeOp, buildHeightOp, buildStairsOp, buildRoughOp, buildWallsOp, buildStampsOp])).min(1).max(MAX_ASK_OPS),
    part: z.number().int().min(0).max(MAX_ASK_PARTS - 1),
    more: z.literal(true).optional(),
    clear: wingClear.optional(),
  }).refine((o) => serializedBytes(o) <= MAX_ASK_BYTES, { message: `an ask is at most ${MAX_ASK_BYTES / 1024} KiB` }),
  /**
   * Opens, closes or locks one door (section 4.1), and for a secret door
   * marks it found or hidden again. A player may only open or close a door
   * they see and can reach (shared/permissions.ts).
   */
  /**
   * `by` names the creature that opens the door (docs/design/design-v1-traps.md
   * 5.3): its door traps go off for it. A player's open must name their own
   * token that reaches the door. A DM's may leave it out, and then sets no
   * trap off.
   */
  op("door.set", { sceneId: id, door: doorRef, state: z.enum(["open", "closed", "locked"]), found: z.boolean().optional(), by: id.optional() }),
  /** Traps, the DM's alone (docs/design/design-v1-traps.md 6.2). */
  op("trap.create", { trap: trapInput }),
  /** Only the fields that changed, so two DM devices editing different fields never undo each other. */
  op("trap.update", { trapId: id, patch: trapPatch, expect: editExpect("trap.update") }).refine(sendsWhatItExpects, expectsWhatItSends),
  op("trap.delete", { trapId: id }),
  /** Set it off by hand, for the creatures named, whatever its state and wherever it is (6.2). */
  op("trap.spring", { trapId: id, tokenIds: z.array(id).max(LIMITS.trapSpringTokens).refine((ids) => new Set(ids).size === ids.length, { message: "a creature is listed twice" }) }),
  /** Do its effects, for a private springing in a player's op that left them waiting. */
  op("trap.act", { trapId: id, due: trapDue }),
  /** Dismiss an occurrence, `sprung` marking the trap sprung (Mark sprung). */
  op("trap.settle", { trapId: id, due: trapDue, sprung: z.literal(true).optional() }),
  /** Dismiss a fall card (docs/design/design-v1-floors.md phase 4, 4.4), the DM's: Play, and bookkeeping on the far line. */
  op("fall.settle", { fallId }),
  op("encounter.start", { entries: z.array(entryInput).max(MAX_ENTRIES_PER_OP) }),
  op("encounter.end", { expect: syncHash.optional() }),
  op("encounter.add", { entries: z.array(entryInput).min(1).max(MAX_ENTRIES_PER_OP) }),
  op("encounter.remove", { entryIds: z.array(id).min(1).max(MAX_ENTRIES_PER_OP) }),
  /**
   * `roll` is the tag of the dice line a rolled value came from. While the
   * room has typed totals off, a player's value must be that roll's total
   * (shared/permissions.ts rolledInitiative). The reducer ignores it.
   */
  op("encounter.setValue", { entryId: id, value: z.number().int().min(-50).max(100).nullable(), roll: id.optional() }),
  op("encounter.setValues", {
    values: z.array(z.strictObject({ entryId: id, value: z.number().int().min(-50).max(100).nullable() })).min(1).max(MAX_ENTRIES_PER_OP),
  }),
  op("encounter.reorder", {
    entryIds: z.array(id).min(1).max(MAX_ENTRIES_PER_OP),
    /** Move after ends the mount's turn first. Its moved row must not act twice in that round. */
    finished: z.strictObject({ entryId: id, round: z.number().int().min(1) }).optional(),
  }),
  /**
   * `from` names the turn the press ends: the acting row, null for Start
   * before any turn, and the round, since a lone combatant's next turn has
   * the same row. Once that turn is over, the op changes nothing and is
   * taken, so a player's End Turn and the DM's Next, two DM devices, or a
   * double tap move the turn once (features section 10). Ops stored
   * without it apply as they always did.
   */
  op("encounter.next", { from: turnRef.optional() }),
  op("encounter.prev", { from: turnRef.optional() }),
  /** `counts` goes only with `patch.inLair`: the block's lair or base counts, which the row's creature takes (docs/design/design-v1-combat-controls.md 3.1). */
  op("encounter.update", { entryId: id, patch: entryPatch, counts: lairCounts.optional() }).refine((o) => o.counts === undefined || o.patch.inLair !== undefined, {
    message: "lair counts go with In lair",
  }),
  /**
   * The room's clock (docs/design/design-v1-calendar.md 6.2), the DM's. An
   * `at` is the time as the DM read it, `clockNow` with a running fight's
   * rounds, which the reducer stores less those rounds (5.1). The design
   * names it `t`, which every op's own type already holds. Start is refused
   * while a clock exists, the others while none does. Start, Stop and
   * Update are Setup history steps, Set and Advance play steps. `claim` is
   * a fresh id the sending device puts on an op that can write a line,
   * which the line carries, so the device knows it for its own
   * (docs/design/design-v1-calendar-c2c3.md 4.6). Update's `daylight` sets
   * dawn and dusk, from Time's own row with no claim, since it writes no
   * line (6.2). Stop's `expect` is the clock it was pressed on, from change
   * format 79 (shared/presses.ts).
   */
  op("clock.start", { id, at: clockTime, shown: z.boolean(), calendar, claim: id.optional() }),
  op("clock.stop", { expect: syncHash.optional() }),
  op("clock.update", {
    calendar: calendar.optional(),
    shown: z.boolean().optional(),
    at: clockTime.optional(),
    claim: id.optional(),
    daylight: daylight.optional(),
    /**
     * From the Calendar dialog, from change format 79: the clock it was opened on, and the calendar it was made from, a
     * hash (shared/edits.ts), for a date alone too, which another calendar would make another day
     * (docs/design/design-v1-one-roll-once.md 3). Checked where ops arrive, never on replay.
     */
    clock: id.optional(),
    expect: editExpect("clock.update"),
  }).refine(
    (o) => o.calendar !== undefined || o.shown !== undefined || o.at !== undefined || o.daylight !== undefined,
    { message: "a clock update changes something" },
  ),
  op("clock.set", { at: clockTime, claim: id.optional() }),
  /** `why` marks the party's Long Rest, whose gesture sends the advance first (4.5). */
  op("clock.advance", { by: clockStep, why: z.literal("longRest").optional(), claim: id.optional() }),
  /**
   * Synced music and sound (docs/design/design-v1-music.md 6.2), the DM's
   * alone. A sound's `ms` is the encoded length its upload checked, which
   * the server fills from the asset row before the op applies, as it fills
   * a map's size. Library edits, playlists and a scene's sound are Setup
   * steps. Uploads, deletes and playback record none.
   */
  op("sound.create", { id, assetId: id, name, use: soundUse, level: soundLevel.optional(), ms: soundLength }),
  op("sound.update", { id, name: name.optional(), use: soundUse.optional() }).refine((o) => o.name !== undefined || o.use !== undefined, { message: "a sound update changes something" }),
  op("sound.delete", { id }),
  op("playlist.create", { id, name, sounds: playlistSounds, shuffle: z.literal(true).optional(), repeat: soundRepeat, fade: soundFade }),
  /** `shuffle: false` removes the stored setting. */
  op("playlist.update", {
    id,
    name: name.optional(),
    sounds: playlistSounds.optional(),
    shuffle: z.boolean().optional(),
    repeat: soundRepeat.optional(),
    fade: soundFade.optional(),
    expect: editExpect("playlist.update"),
  })
    .refine((o) => o.name !== undefined || o.sounds !== undefined || o.shuffle !== undefined || o.repeat !== undefined || o.fade !== undefined, {
      message: "a playlist update changes something",
    })
    .refine(sendsWhatItExpects, expectsWhatItSends),
  op("playlist.delete", { id }),
  /**
   * Add to playlist (docs/design/design-v1-music-player.md 6.3): one track
   * appended on the server, so two DMs adding at once both land. A Setup
   * step, and none when the playlist already holds it.
   */
  op("playlist.add", { id, soundId: id }),
  /**
   * A playlist's tracks or one track from `index` (0 at first) in the order
   * the DM's device fixed, shuffled or not, which the reducer compares with
   * the playlist's. `run` is new at each play, skip, resume and scene start.
   * `shuffle` says the order was mixed, which the run keeps for its Shuffle
   * button (docs/design/design-v1-music-player.md 6.4).
   */
  op("music.play", {
    run: runId,
    playlistId: id.optional(),
    soundId: id.optional(),
    order: runOrder,
    index: z.number().int().min(0).max(SOUND_LIMITS.playlistTracks - 1).optional(),
    repeat: soundRepeat,
    fade: soundFade,
    shuffle: z.literal(true).optional(),
  })
    .refine((o) => (o.playlistId === undefined) !== (o.soundId === undefined), { message: "music plays a playlist or one track" })
    .refine((o) => (o.index ?? 0) < o.order.length, { message: "the first track lies in the order" }),
  op("music.pause", {}),
  op("music.resume", { run: runId }),
  op("music.skip", { run: runId }),
  op("music.stop", {}),
  op("music.set", { repeat: soundRepeat.optional(), fade: soundFade.optional() }).refine((o) => o.repeat !== undefined || o.fade !== undefined, { message: "a music change changes something" }),
  /**
   * The queue (docs/design/design-v1-music-player.md 6.3), the DM's, no
   * step. Each names the run it was made on (`from`), so an edit sent
   * before another DM's play, skip, resume, jump or scene start is
   * refused rather than landing on music it never saw. A queue edit is a
   * command the reducer applies at the op's time. A jump is Play now,
   * Previous or a seek, under a new `run`, `ms` into the track (0 at
   * first). Seek and Previous name the track they were made on (`on`),
   * its id alone, since the store predicts with the device's clock.
   */
  op("music.queue", { from: runId, edit: queueEditSchema }),
  op("music.jump", { run: runId, from: runId, soundId: id, ms: z.number().int().min(0).max(SOUND_LIMITS.fileMaxMs).optional(), on: id.optional() }),
  op("loop.start", { id: playingId, soundId: id, volume: soundVolume }),
  op("loop.set", { id: playingId, volume: soundVolume }),
  op("loop.stop", { id: playingId }),
  op("effect.fire", { id: playingId, soundId: id.optional(), builtin: z.enum(TRAP_SOUNDS).optional() }).refine((o) => (o.soundId === undefined) !== (o.builtin === undefined), {
    message: "an effect is a room effect or a built-in",
  }),
  op("sound.mix", { music: soundVolume.optional(), effects: soundVolume.optional() }).refine((o) => o.music !== undefined || o.effects !== undefined, { message: "a mix changes something" }),
  /**
   * Plays a scene's sound (4.6): Play it, or with `onMove` the move of the
   * players there, which applies only while they are still on that scene.
   * `order` is the scene's playlist in the order the DM's device fixed.
   */
  op("sound.scene", { sceneId: id, run: runId, order: z.array(id).max(SOUND_LIMITS.playlistTracks).refine(distinctIds, { message: "a track is listed twice" }), onMove: z.literal(true).optional() }),
  op("sound.stopAll", {}),
  op("log.chat", { text: longText.min(1) }),
  op("log.whisper", { to: z.array(id).min(1).max(MAX_OWNERS), text: longText.min(1) }),
  /**
   * New words for a message its author sent (shared/chatEdits.ts). `kind`
   * and a whisper's `to` are the message's own as the author's page shows
   * them. They are only compared with the stored message, never written, so
   * a page that names the wrong line can make an edit fail and never send
   * its words to anyone new (D-261222-037).
   */
  op("log.revise", { id: logId, kind: z.enum(["chat", "whisper"]), to: z.array(id).min(1).max(MAX_OWNERS).optional(), text: longText.min(1) }).refine((o) => (o.kind === "whisper") === (o.to !== undefined), {
    message: "an edit names a whisper's recipients, and none for a chat",
  }),
  op("handout.show", { handout: handoutInput }),
  op("handout.close", { handoutId: id }),
  /**
   * A PDF kept in the DM's library as a document of pages, under the id its
   * upload chose first, so a create sent twice cannot make two
   * (docs/design/design-v1-pdf-handouts.md 3.3). Both ops are the DM's.
   */
  op("handoutDoc.create", { doc: handoutDocInput }),
  op("handoutDoc.delete", { docId: id }),
  // Wave 5 (docs/design/design-v1-dm-tools.md).
  /** Several tokens changed alike in one step (section 3.5), whole or not at all. */
  op("token.updateMany", { tokenIds: manyTokenIds, patch: tokenGroupPatch }),
  /** Several tokens deleted in one step, each as `token.delete` deletes it. DM only. */
  op("token.deleteMany", { tokenIds: manyTokenIds }),
  /** Effects added to and removed from several creatures in one step, each checked as its single op would be. */
  op("actor.effects", {
    add: z.array(z.strictObject({ target: actorTarget, effect: effectInput })).max(LIMITS.effectsPerManyOp).optional(),
    remove: z.array(z.strictObject({ target: actorTarget, effectId })).max(LIMITS.effectsPerManyOp).optional(),
  }).refine((o) => (o.add?.length ?? 0) + (o.remove?.length ?? 0) > 0, { message: "an effects op adds or removes something" }),
  /** Journal pages (section 3.7), all DM only. A page's blocks are bounded with the rest of the op. */
  op("journal.create", { page: journalPageInput }).refine((o) => serializedBytes(o) <= LIMITS.journalPageBytes, withinPageBytes),
  // `expect` is none of the page, so it takes nothing of the page's room.
  op("journal.update", { pageId: id, patch: journalPatch, expect: editExpect("journal.update") })
    .refine(({ expect: _expect, ...o }) => serializedBytes(o) <= LIMITS.journalPageBytes, withinPageBytes)
    .refine(sendsWhatItExpects, expectsWhatItSends),
  /** Reveals a secret block to the page's readers, or hides it again. Only this op changes what is revealed. `expect` is what a Reveal was pressed on (shared/edits.ts revealExpect). */
  op("journal.reveal", { pageId: id, blockId: journalBlockId, revealed: z.boolean(), expect: z.strictObject({ text: syncHash.optional(), access: syncHash.optional() }).optional() }),
  /** Deletes a page, and in the same op makes every pin linked to it DM only and unlinks it. */
  op("journal.delete", { pageId: id }),
  /** A map pin (section 3.8): creates one, or replaces a pin of the same id on the same scene. */
  op("pin.put", { pin: pinInput }),
  op("pin.remove", { pinId: id }),
  /** Roll requests (section 3.3). Asking, reopening and closing are the DM's. */
  savePageAskFieldsSchema.safeExtend({ t: z.literal("roll.ask"), request: rollRequestInput }),
  /**
   * A target's answer: a total with the choice rolled, or a save failed
   * without rolling (`result: "fail"`, no total). The DM may also mark a
   * result, alone or with a total. The reducer works out the result from a
   * DC and a total, and keeps a replaced answer as `previous`. `tag` is the
   * answer's client id, the key of its receipt (docs/design/design-v1-dice.md 1.2),
   * so an answer sent again with it never applies twice. Optional only so
   * stored ops replay (docs/design/design-v1-roll-request.md 7.5).
   */
  op("roll.answer", { rollId: id, target: actorTarget, choice: rollChoiceIndex.optional(), total: rollTotal.optional(), result: rollResult.optional(), tag: id.optional() }).refine(
    (o) => o.total !== undefined || o.result !== undefined,
    { message: "an answer has a total or a result" },
  ),
  /**
   * Clears a target's answer, kept as `previous`, so its player may answer once more. With `change`, the
   * DM's Allow of a "Fix my total" ask names it (docs/design/design-v1-roll-request.md 7.5), and the player may
   * then type the answer again but not roll it.
   */
  op("roll.reopen", { rollId: id, target: actorTarget, change: id.optional() }),
  /**
   * A player's ask to change their answer, which the DM allows or keeps (docs/design/design-v1-roll-request.md
   * 5.5 and 7.5), or the end of one: `ask` replaces any pending ask, and `clear` names the ask it ends,
   * the player's Withdraw or the DM's Keep. A face goes only with a reroll and a die only with Bardic
   * Inspiration, so the DM's card never reads a part the Allow would ignore.
   */
  op("roll.change", { rollId: id, target: actorTarget, ask: rollChange.optional(), clear: id.optional() })
    .refine((o) => (o.ask === undefined) !== (o.clear === undefined), { message: "a change asks or clears, one of the two" })
    .refine((o) => o.ask?.face === undefined || o.ask.reason === "heroic-inspiration" || o.ask.reason === "halfling-luck", { message: "a face goes with a reroll" })
    .refine((o) => o.ask?.die === undefined || o.ask.reason === "bardic-inspiration", { message: "a die goes with Bardic Inspiration" }),
  /**
   * Closes requests, settling each in the same op (docs/design/design-v1-roll-request.md 1.1): a pending ask is
   * kept, and a "save ends" request's occurrence is settled as `settle`, doc 3's Accept failure or Dismiss,
   * else by whether it was answered. `ifSettled` is "Close all answered": the server skips a request that
   * waits on a target or holds an ask when the op runs, so nothing that arrived after the tap closes unseen.
   */
  op("roll.close", {
    ...savePageCloseFieldsSchema.shape,
    rollIds: z.array(id).min(1).max(LIMITS.openRollsPerRoom),
    settle: z.enum(["resolved", "dismissed"]).optional(),
    ifSettled: z.literal(true).optional(),
  }),
  /**
   * A player's ask for saves against their creature's spell (docs/design/design-v1-player-save-spell.md 5.3), and its end:
   * the DM's resolve with nothing to apply or dismissal, or a withdrawal by a player of its caster. The ask's id is its
   * receipt tag, so an ask sent again asks once.
   */
  op("cast.ask", { cast: castInput }),
  op("cast.close", { castId: id, end: castEnd }),
  /**
   * Rolls on the server (docs/design/design-v1-dice.md 4.1): 1 to 20 formulas, 100
   * dice in all after each mode, every formula parsing and every mode
   * applying, and the whole op at most 3 KiB serialized. The actor turns it
   * into the `sys.dice` it stores, holding every die it drew.
   */
  op("dice.roll", diceRollFields)
    .refine((o) => o.dc === undefined || o.ac === undefined, { message: "a roll is compared with a DC or an AC, not both" })
    // A critical hit's damage is damage: no d20 test, and so never a save (the critical hit rules addendum).
    .refine((o) => o.rolls.every((r) => !r.critical || (r.mode === undefined && r.cancelled === undefined && r.save === undefined && r.critOn === undefined)), {
      message: "a critical hit's damage is no d20 roll",
    })
    .superRefine((o, ctx) => {
      const checked = diceFormulas(o.rolls);
      if (!checked.ok) ctx.addIssue({ code: "custom", message: checked.message });
      else if (checked.formulas.reduce((n, f) => n + diceCount(f), 0) > LIMITS.dicePerOp) ctx.addIssue({ code: "custom", message: "Roll 1 to 100 dice, as 1d20+5." });
    })
    .refine((o) => serializedBytes(o) <= LIMITS.diceOpBytes, { message: "That is too much to roll at once. Roll fewer at a time." }),
  /** A request's answer rolled on the server (docs/design/design-v1-dice.md 7). The Allow of an ask carries nothing else that rolls. */
  op("roll.dice", rollDiceFields)
    .superRefine(extraParses)
    .refine((o) => o.change === undefined || (o.mode === undefined && o.cancelled === undefined && o.extra === undefined && o.bonus === undefined && o.choice === undefined && o.unanswered === undefined), {
      message: "an allowed change rolls only what the ask names",
    }),
  /** A death save rolled on the server (docs/design/design-v1-dice.md 4.1), permitted as `actor.deathSave` is. */
  op("actor.deathRoll", deathRollFields).superRefine(extraParses),
  /** An ability's recharge roll on the server (docs/design/design-v1-combat-controls.md 3.1), permitted as `actor.use` is. */
  op("actor.rechargeRoll", rechargeRollFields),
  /** A Short Rest's Hit Point Die rolled on the server (docs/design/design-v1-slots.md 6), permitted as a die's `actor.use` is. */
  op("actor.hitDieRoll", hitDieRollFields),
] as const;

export const clientOps = [...stateClientOps, ...historyCommandSchema.options] as const;

// Dispatch by t before the strict history union so legacy commands keep its terminal reload refusal.
const historyOpSchema = z.looseObject({ t: z.enum(["undo", "redo"]) }).pipe(historyCommandSchema);

/**
 * Ops only the server produces: roster changes made over HTTP, and the
 * resolved form of undo and redo (design 7.7). A client that sends one is
 * refused by `clientOpSchema` before permissions ever see it.
 */
/** The most areas, and the most rulers, one `sys.rideEnd` names. */
export const RIDE_END_MOST = 1_000;
const inIdOrder = (ids: readonly string[]) => ids.every((x, i) => i === 0 || ids[i - 1]! < x);
/** Log line ids, `"<seq>:<index>"`, each after the one before by seq and then index (keys.ts compareLogIds). */
const inLogOrder = (ids: readonly string[]) =>
  ids.every((x, i) => {
    if (i === 0) return true;
    const [as, ai] = ids[i - 1]!.split(":").map(Number);
    const [bs, bi] = x.split(":").map(Number);
    return as! < bs! || (as === bs && ai! < bi!);
  });
/** The most history steps one `sys.shed` takes: every step but the newest, which a shed keeps (reducer/encounter.ts MAX_HISTORY). */
export const SHED_STEPS_MOST = 19;

export const serverOnlyOps = [
  op("sys.memberJoin", {
    member: z.strictObject({ id, name, color, kind: z.enum(["dm", "player"]), createdAt: z.string().max(40).refine(storable, storableText) }),
  }),
  op("sys.memberSetKind", { memberId: id, kind: z.enum(["dm", "player"]) }),
  /** Takes a member with no grants left off the roster (S-15), with everything it owned let go. */
  op("sys.memberRemove", { memberId: id }),
  op("sys.restore", {
    ...restoreHistoryFieldsSchema.shape,
    saveOutcome: saveOutcomeTransitionSchema.optional(),
    entries: z.array(restoreEntry).max(MAX_RESTORE_ENTRIES),
    /** Which stack the restore came from, so the server can push its inverse on the other one. */
    from: z.enum(["undo", "redo"]),
    /**
     * Set on every restore the server builds since restores check what
     * depends on them (design 7.7). A stored restore without it was accepted
     * under the older rules and replays under them, so a room whose op log
     * holds one still loads.
     */
    deps: z.literal(true).optional(),
    /** The log line of the HP change this restore takes back, so the log says so (an undo with `log`). */
    undid: logId.optional(),
    /**
     * A DM's Undo or Redo: the head of the history step its command named,
     * which a clock line it writes carries (docs/design/design-v1-calendar-c2c3.md 4.6).
     */
    claim: id.optional(),
    /**
     * The step is a teleport's (`token.move` with `teleport`), so a player's
     * redo of it skips the wall and ledge test as the teleport did (section
     * 4.1). Only permissions read it.
     */
    teleport: z.literal(true).optional(),
    /**
     * The routes of the step's moves, by token, in the order they were
     * made, so a player's redo meets the walls along each piece as the
     * moves did (docs/design/design-v1-movement.md 7.4). Only permissions read it.
     */
    routes: z.record(id, z.array(routeSchema).min(1).max(MAX_KEPT_ROUTES)).optional(),
    /**
     * The controlled rides a player's step ended or made on a turn, each
     * with that turn's seq (docs/design/design-v1-attach.md 8.3). The restore puts
     * the mount back on the turn's list only when the same turn is under way
     * and the restored ride is the one it names, so an undone Get off or a
     * redone mounting shares the turn again and nothing else ever does.
     */
    rides: z.array(z.strictObject({ seq: z.number().int().min(0), mount: id, rider: id })).min(1).max(LIMITS.turnMounts).optional(),
    /**
     * The silent passengers among the entries (docs/design/design-v1-attach.md
     * 8.3): tokens that rode along by a chain not every player sees when the
     * step was made, put back by their holder's move alone. A player's
     * restore checks never read them, so no hidden change answers. Only
     * permissions read it, and only the server builds a restore.
     */
    quiet: z.array(id).min(1).max(MAX_RESTORE_ENTRIES).optional(),
    /**
     * The climb the step made (docs/design/design-v1-floors.md phase 2, 8):
     * the climber, the end it took by id, rev and `made`, the floors from
     * and to, and from op version 65 the ends as its player was shown them
     * (`shown`). Under it the restore may move the climber, its passengers
     * and their areas between those two floors and no others. Only
     * permissions read it, and only the server builds a restore, from its
     * own history.
     */
    climb: z
      .strictObject({ tokenId: id, linkId: plainId, rev: z.number().int().min(0), made: z.number().int().min(0), from: id, to: id, shown: shownEnds.optional() })
      .optional(),
    /**
     * The falls through openings the step made (docs/design/design-v1-floors.md
     * phase 4, 4.5), one record a root the player received, beside `climb`,
     * never inside it. Under each the restore may move that root, its
     * passengers and their areas between the record's two floors, and an
     * undo takes off the record's card, while it is there, the creatures it
     * moved back whole (the card goes once none is left), a redo putting
     * back the part of it the record carries in `card`. Only the server
     * builds a restore, from its own history. Bounded as the entries are, since a record's root keeps its
     * key in them (fallsKept), and one step drags, carries and drops more
     * creatures than it names (FLR4-SOL-02).
     */
    falls: z.array(fallRecord).min(1).max(MAX_RESTORE_ENTRIES).optional(),
    // A step that only passed a concentration check (actor.checkPass) changed no entity, and its restore names that op.
  }).refine((o) => o.entries.length > 0 || o.saveOutcome !== undefined || o.ops !== undefined, { message: "an empty restore requires a save outcome transition or the ops it takes back" }),
  /**
   * What the party saw this batch that the scene's explored layer lacked
   * (section 4.3.3): each changed tile's new bits, which only ever add. The
   * actor appends it to the batch on the player scene. Replay applies the
   * stored bits and never computes sight.
   *
   * On a per-player scene (docs/design/design-v1-per-player-vision.md 6.3) `tiles`
   * is what the shared sight saw, `members` each holder's own layer's new
   * tiles, and `join` the players the holder list gains, in order, each on
   * or off as the step found the list (6.1). An op holds at least one of
   * them.
   */
  op("sys.explore", {
    sceneId: id,
    tiles: exploredTiles,
    members: z
      .array(z.strictObject({ memberId: id, tiles: exploredTiles.min(1) }))
      .min(1)
      .max(MOST_SIGHT_HOLDERS)
      .refine((m) => new Set(m.map((e) => e.memberId)).size === m.length, { message: "a holder is listed twice" })
      .optional(),
    join: z
      .array(z.strictObject({ memberId: id, on: z.boolean() }))
      .min(1)
      .max(LIMITS.membersPerRoom)
      .refine((j) => new Set(j.map((e) => e.memberId)).size === j.length, { message: "a player joins twice" })
      .optional(),
  }).refine((o) => o.tiles.length > 0 || o.members !== undefined || o.join !== undefined, { message: "nothing explored" }),
  /**
   * What the map step found players remember of a scene's build after a
   * batch (docs/design/design-v1-map-discovery.md 5.3), after its `sys.explore`:
   * for each layer, the party's or a sight holder's, the chunks whose
   * entries change, each with the keys it drops and then the entries it
   * sets, and the fog tiles a layer past its cap forgets, each keeping
   * only the sub-cells of `keep` (the layer's sight then). Forgetting a
   * tile also drops every entry of that layer whose element it no longer
   * holds. Replay applies it as stored and never computes sight.
   */
  op("sys.remember", {
    sceneId: id,
    layers: z
      .array(
        z.strictObject({
          memberId: id.optional(),
          chunks: z
            .array(z.strictObject({ cx: memoryChunkIndex, cy: memoryChunkIndex, drop: memoryKeys.optional(), set: memoryEntries.optional() }))
            .min(1)
            .max(MEMORY_POSITIONS)
            .refine((chunks) => new Set(chunks.map((c) => `${c.cx},${c.cy}`)).size === chunks.length, { message: "a chunk of memory appears twice" }),
        }),
      )
      .max(LAYERS_MOST)
      .refine(onceEach, { message: "a layer appears twice" }),
    forget: z
      .array(
        z.strictObject({
          memberId: id.optional(),
          tiles: z
            .array(z.strictObject({ tx: chunkIndex, ty: chunkIndex, keep: tileBits.optional() }))
            .min(1)
            .max(TILE_POSITIONS)
            .refine((tiles) => new Set(tiles.map((t) => `${t.tx},${t.ty}`)).size === tiles.length, { message: "a tile is forgotten twice" }),
        }),
      )
      .min(1)
      .max(LAYERS_MOST)
      .refine(onceEach, { message: "a layer forgets twice" })
      .optional(),
  }).refine((o) => o.layers.length > 0 || o.forget !== undefined, { message: "nothing remembered" }),
  /**
   * The creatures the party met at a batch's end (shared/numbering.ts), in
   * id order, at most a scene's tokens: each takes its place in its shown
   * name's group, and a number when the name has given one before. The
   * actor appends it after the batch's explore step, and the reducer reads
   * only the state, so replay never works out sight.
   */
  op("sys.meet", {
    tokenIds: z
      .array(id)
      .min(1)
      .max(LIMITS.tokensPerScene)
      .refine((ids) => ids.every((tokenId, i) => i === 0 || ids[i - 1]! < tokenId), { message: "creatures met are listed once each, in id order" }),
  }),
  /**
   * The areas and kept rulers players put on creatures their owners no
   * longer see, found at a batch's close (server/rooms/rideEnd.ts), each
   * list in id order. It removes exactly what a creature's delete removes
   * of them, the area or the drawing alone, and writes no log line.
   * Replay applies it as stored and never works out sight. A close that
   * ends more appends several.
   */
  op("sys.rideEnd", {
    templates: z.array(id).max(RIDE_END_MOST).refine(inIdOrder, { message: "areas ended are listed once each, in id order" }),
    drawings: z.array(id).max(RIDE_END_MOST).refine(inIdOrder, { message: "rulers ended are listed once each, in id order" }),
  }).refine((o) => o.templates.length + o.drawings.length > 0, { message: "nothing ended" }),
  /**
   * What a batch's close takes out of a room whose stored bytes pass
   * HARD.storedBytes (op version 65, server/rooms/sizeGuard.ts): the DM
   * lines `lines` names, an oldest run of the DM's ring that the archive
   * already holds, in id order, then the fight's `steps` oldest history
   * steps. It writes no log line. Replay applies it as stored.
   */
  op("sys.shed", {
    lines: z.array(logId).max(LIMITS.dmLogLines).refine(inLogOrder, { message: "lines shed are listed once each, in id order" }),
    steps: z.number().int().min(0).max(SHED_STEPS_MOST),
  }).refine((o) => o.lines.length + o.steps > 0, { message: "nothing shed" }),
  /**
   * Each marked scene's fixed share of MARKED_POOL (shared/limits.ts),
   * written once into its mark at the room's first load on this format
   * and at an import. A share never moves again.
   */
  op("sys.share", {
    shares: z
      .array(z.strictObject({ sceneId: id, share: z.number().int().min(0).max(MARKED_SHARE_MOST) }))
      .min(1)
      .max(LIMITS.scenesPerRoom)
      .refine((shares) => inIdOrder(shares.map((s) => s.sceneId)), { message: "scenes shared are listed once each, in id order" }),
  }),
  /**
   * A dice op as the server resolved it (docs/design/design-v1-dice.md 4.1): the
   * client op as it arrived, its `batch` (16 characters of the SHA-256 of
   * the roller and the tag), and one result per roll, in order, holding
   * every die drawn. The reducer only copies them, so replay never rolls.
   */
  /**
   * What the server's tick stores (docs/design/design-v1-music.md 6.4): the
   * music as the schedule leaves it, computed from `from`, the `playing.rev`
   * it read, which the reducer refuses if anything changed since. Empty
   * `loops` and `effects` stop them too, when the last member has gone.
   */
  op("sys.sound", { from: z.number().int().min(0), music: musicRunSchema.nullable(), loops: z.strictObject({}).optional(), effects: z.array(z.never()).max(0).optional() }),
  op("sys.dice", {
    asked: z.discriminatedUnion("t", [diceRollAsked, rollDiceAsked, deathRollAsked, rechargeRollAsked, hitDieRollAsked]),
    batch: z.string().regex(/^[A-Za-z0-9_-]{16}$/, "not a batch id"),
    results: z.array(diceResult).min(1).max(LIMITS.diceRollsPerOp),
    /** A request's answer rolled with the bonus the player typed, since the server knew none (4.1). */
    typedBonus: z.literal(true).optional(),
  }),
] as const;

/**
 * The table gives creature numbers (shared/numbering.ts), so a client that
 * sends one, `null` included, is refused. Only `clientOpSchema` refuses it:
 * stored ops from before op version 60 carry numbers and replay through
 * `opSchema` as they ran.
 */
export const NUMBER_FROM_TABLE = "creature numbers come from the table and cannot be set";

export const clientOpSchema = z
  .discriminatedUnion("t", [...stateClientOps, historyOpSchema])
  .refine((op) => (op.t === "token.create" ? op.token.number === undefined : op.t === "token.update" ? op.patch.number === undefined : true), { message: NUMBER_FROM_TABLE });
export const serverOnlyOpSchema = z.discriminatedUnion("t", [...serverOnlyOps]);
export const opSchema = z.discriminatedUnion("t", [...stateClientOps, historyOpSchema, ...serverOnlyOps]);

export type ClientOp = z.infer<typeof clientOpSchema>;
export type ServerOnlyOp = z.infer<typeof serverOnlyOpSchema>;
export type Op = z.infer<typeof opSchema>;
export type OpType = Op["t"];
export type OpOf<T extends OpType> = Extract<Op, { t: T }>;

/**
 * Whether an op only moves tokens: a move, a token update of nothing but
 * elevation and facing or of where it is drawn in its box, or marking
 * whether the last move counts. A
 * player's undo takes such a step back as a move (server/rooms/undo.ts),
 * which puts back the path of the turn with the position, and the token
 * bar offers to take it back after one, so an owner's own height or facing
 * change after a drag never reads as someone else moving the token.
 */
export function isPoseOp(op: Op): op is OpOf<"token.move" | "token.moveMany" | "token.update" | "token.countLeg" | "token.attach" | "token.detach" | "token.climb"> {
  // A mistaken Ride should not cost a Get off at half Speed, so attaching and detaching undo as moves (docs/design/design-v1-attach.md 8.3).
  if (op.t === "token.move" || op.t === "token.moveMany" || op.t === "token.countLeg" || op.t === "token.attach" || op.t === "token.detach") return true;
  // A climb is a leg of the turn, and a player's Undo takes it back down the same stairs (docs/design/design-v1-floors.md phase 2, 8).
  if (op.t === "token.climb") return true;
  if (op.t !== "token.update") return false;
  const fields = Object.keys(op.patch);
  // A drop between squares on the token's own box, or Snap to grid, is where it stands as a move leaves it (docs/design/design-v1-snap-off.md 5.2).
  if (fields.length === 1 && fields[0] === "drawnAt") return true;
  return fields.length > 0 && fields.every((field) => field === "elevation" || field === "rotation");
}

/** The fields of a resize patch: the size, the place it takes, and Custom's width and height, which only the DM sends. */
const RESIZE_FIELDS = new Set(["size", "x", "y", "w", "h"]);

/**
 * Whether an op is a resize patch (docs/design/design-v1-token-window.md 8.6): a
 * token update of its size and nothing but the place it takes there, and
 * for Custom its width and height. A player's undo takes it back as it
 * takes back a move, the size with the place, keeping later edits
 * (server/rooms/undo.ts). It is not a move, so the token bar's "Undo move"
 * does not offer it.
 */
export function isResizeOp(op: Op): boolean {
  return op.t === "token.update" && op.patch.size !== undefined && Object.keys(op.patch).every((field) => RESIZE_FIELDS.has(field));
}

/** Whether a player's applied op goes on their undo stack (design 7.7): their drawing ops, their moves and their resizes. */
export function onPlayerUndoStack(op: Op): boolean {
  return op.t === "drawing.create" || op.t === "drawing.delete" || op.t === "drawing.clear" || isPoseOp(op) || isResizeOp(op);
}

export type ActorTarget = z.infer<typeof actorTarget>;
export type DiceRollInput = z.infer<typeof diceRollInput>;
export type DiceResultInput = z.infer<typeof diceResult>;
export type DurationInput = z.infer<typeof durationInput>;
/** A duration counted in a creature's turns, every mode but a time span. */
export type TurnDurationInput = Exclude<DurationInput, { mode: "span" }>;
export type EffectInput = z.infer<typeof effectInput>;
export type ActorPatch = z.infer<typeof actorPatch>;
export type TokenInput = z.infer<typeof tokenInput>;
export type TokenPatch = z.infer<typeof tokenPatch>;
/** A companion link as ops send it: `{ of, turn }` alone. */
export type CompanionLink = z.infer<typeof companion>;
export type CharacterInput = z.infer<typeof characterInput>;
export type CharacterPatch = z.infer<typeof characterPatch>;
export type PcStatsPatch = z.infer<typeof pcStatsPatch>;
export type DdbSyncPatch = z.infer<typeof ddbSyncPatch>;
export type CharacterExpect = z.infer<typeof characterExpect>;
export type MonsterInput = z.infer<typeof monsterInput>;
export type MonsterPatch = z.infer<typeof monsterPatch>;
export type CompanionBlockInput = z.infer<typeof companionBlockInput>;
export type SavedEncounterInput = z.infer<typeof savedEncounterInput>;
export type SavedEncounterPatch = z.infer<typeof savedEncounterPatch>;
export type TemplateInput = z.infer<typeof templateInput>;
export type TemplatePatch = z.infer<typeof templatePatch>;
export type DrawingInput = z.infer<typeof drawingInput>;
export type EntryInput = z.infer<typeof entryInput>;
export type EntryPatch = z.infer<typeof entryPatch>;
export type RestoreEntry = z.infer<typeof restoreEntry>;
export type FogOpInput = z.infer<typeof fogOp>;
export type HpChange = z.infer<typeof hpChange>;
export type FreeWallInput = z.infer<typeof freeWall>;
export type StampInput = z.infer<typeof stampInput>;
export type LightInput = z.infer<typeof lightInput>;
export type MapPhaseInput = z.infer<typeof mapPhase>;
export type MapVideoInput = z.infer<typeof mapVideo>;
export type DoorRef = z.infer<typeof doorRef>;
export type JournalPageInput = z.infer<typeof journalPageInput>;
export type JournalPatch = z.infer<typeof journalPatch>;
export type JournalBlockInput = z.infer<typeof journalBlockInput>;
export type PinInput = z.infer<typeof pinInput>;
export type RollRequestInput = z.infer<typeof rollRequestInput>;
export type CastInput = z.infer<typeof castInput>;
export type TrapInput = z.infer<typeof trapInput>;
export type TrapPatch = z.infer<typeof trapPatch>;
export type TrapRigPatch = z.infer<typeof trapRigPatch>;
export type TokenGroupPatch = z.infer<typeof tokenGroupPatch>;
export type HandoutInput = z.infer<typeof handoutInput>;
export type HandoutDocInput = z.infer<typeof handoutDocInput>;

export const actorTargetSchema = actorTarget;
export const fogOpSchema = fogOp;
export const effectInputSchema = effectInput;
/** A save-ends occurrence as an effect holds it, for a saved step's record of the ones a Next opened (server/rooms/stateSchema.ts). */
export const effectDueSchema = effectDue;
export const effectIdSchema = effectId;
/** The turns a stored duration has left, for a saved step's record of the counts a Next lowered. */
export const durationRemainingSchema = durationRemaining;
/**
 * A file's actor also holds `unshaped`, which only the reducer writes, so no
 * op's actor carries it (W7B-P-9).
 */
export const actorSchemaForImport = actorSchema.extend({
  /**
   * A time span's end, which only the reducer writes, so no create op's
   * actor carries one: an end already due would never run out
   * (docs/design/design-v1-calendar-c2c3.md 4.7). The stored state always holds
   * `at` and `clock`.
   */
  effects: z.array(effectStored.extend({ ends: z.strictObject({ span: effectSpan, at: clockTime, clock: id }).optional() })).max(EFFECTS_STORED_MOST),
  unshaped: z.strictObject({ ac: z.number().int().min(0).max(100), speeds, shapeTemp: z.literal(true).optional() }).optional(),
  /** The reducer writes these alone, so no op's actor carries them either (docs/design/design-v1-combat-controls.md 3.6). */
  uses: uses.optional(),
  hurt: damageTypes.optional(),
  turnRecord: turnRecord.optional(),
});
/** The stored shapes of combat uses, so the stored-state schema checks imports by the same bounds (docs/design/design-v1-combat-controls.md 3.6). */
export const combatUseSchemas = { useKey, useName, useMark, uses, turnRecord, damageTypes, resourceName, resourceStored, turnRecordId, classLevels, spentSchema, hitDieSize };
/** A custom monster as a create op carries it, for the editor to check a draft before it saves. */
export const monsterInputSchema = monsterInput;
/** A companion's stat block as a create op carries it, for the editor to check a draft before it saves. */
export const companionBlockInputSchema = companionBlockInput;
/** The SRD id rule, so the stored-state schema checks imported SRD images the same way. */
export const srdIdSchema = srdId;
/** An area's reminders, so the stored-state schema checks imports the same way. */
export const areaTriggersSchema = areaTriggers;
/** A saved encounter's fields, so the stored-state schema checks imported ones by the same bounds. */
export const savedEncounterFieldsForImport = savedEncounterFields;
/** A saved encounter as a create op carries it, for the builder to check a draft before it saves. */
export const savedEncounterInputSchema = savedEncounterInput;
/** A character's stat block, so the stored-state schema checks imported ones by the same bounds and the editor checks a draft before it saves. */
export const pcStatsForImport = pcStats;
/** A character's known forms, so the stored-state schema checks imported ones by the same bound. */
export const knownFormsSchema = knownForms;
/** A stat block's patch, for the editor to check what it sends. */
export const pcStatsPatchSchema = pcStatsPatch;
/** A fill as the D&D Beyond route answers it (docs/design/design-v1-pc-stats.md 6.3). */
export const pcFillSchema = pcFill;
/** One class resource of a fill, so the reader leaves out one that fails instead of the whole fill failing (docs/design/design-v1-ddb-resources.md 3.1). */
export const fillResourceSchema = fillResource;
/** A character's sync record as stored, so the stored-state schema checks imported ones by the same bounds. */
export const ddbSyncForImport = ddbSync;
/** A sync record as a patch sends it, for the re-sync to check what it would send. */
export const ddbSyncPatchSchema = ddbSyncPatch;
/** Who may move any token, so the stored-state schema checks imports the same way. */
export const moveAnyTokenSchema = moveAnyToken;
/** The text rules above, so the stored-state schema checks imports the same way. */
export const textSchemas = { name, shortText, notes, longText };
/**
 * The wave 3 shapes, so the stored-state schema checks imports by the same
 * bounds and the Universal VTT import checks what it will send.
 */
export const mapSchemas = {
  gridShape,
  freeWall,
  freeWallId,
  wallFeature,
  latticeCoord,
  stampFields,
  stampInput,
  lightFields,
  lightInput,
  mapPhase,
  mapPhases,
  phaseGrid,
  /** Animated maps' video, for the stored-state schema and the asset row's facts (docs/design/design-v1-animated-maps.md 9.1). */
  mapVideo,
  autoWalls,
  folderName,
  /** Wave 4's shapes, for the stored-state schema. */
  tokenLight,
  lightLevel,
  sceneVision,
  tileBits,
};
/** Map discovery's shapes, so the stored-state schema checks a room's memory by the same bounds the step's ops are held to (docs/design/design-v1-map-discovery.md 5.3). */
export const memorySchemas = { memoryEntries, chunkIndex: memoryChunkIndex, scenePreset: z.enum(SCENE_PRESETS) };
export type MemoryEntriesInput = z.infer<typeof memoryEntries>;
export type MemoryKeysInput = z.infer<typeof memoryKeys>;
/** Wave 5's shapes, so the stored-state schema checks imports by the same bounds (docs/design/design-v1-dm-tools.md 2.5). */
export const dmToolSchemas = {
  imageRef,
  iconKey,
  journalBlockId,
  journalAccess,
  pinInput,
  rollTest,
  rollDc,
  rollTotal,
  rollResult,
  rollChoiceIndex,
  whichPlayers: moveAnyToken,
};
/** Wave 7's shapes, so the stored-state schema checks imported dice lines by the same bounds (docs/design/design-v1-dice.md 5.3). */
export const diceSchemas = { diceResult, critOn, advantageMode };
/** Wave 7's answer fields, so the stored-state schema checks imported requests and lines by the same bounds. */
export const rollAnswerSchemas = { rollChange };
/** A player's ask for saves, so the stored-state schema checks imported asks by the same bounds (docs/design/design-v1-player-save-spell.md 5.7). */
export const castSchemas = { castInput, castEnd, castRolled };
/** The clock's shapes, so the stored-state schema checks imported clocks by the same bounds (docs/design/design-v1-calendar.md 6.6). */
export const clockSchemas = { calendar, calendarName, clockTime, clockStep, clockDate, daylight };
/** A trap's fields, so the stored-state schema checks imported traps by the same bounds (docs/design/design-v1-traps.md 6.2). */
export const trapSchemas = { plainId, trapName, trapZone, trapRigInput, trapDue, cellRects, trapMessage: trapLine(LIMITS.trapMessageChars) };
/** Falls' shapes, so the stored-state schema holds a room's fall cards to the bounds a restore's are held to (docs/design/design-v1-floors.md phase 4, 4.4). */
export const fallSchemas = { fallId, fallCard, fallsMost: LIMITS.fallsPerRoom };
/** A handout's pages and audience, so the stored-state schema checks imports by the same bounds (docs/design/design-v1-pdf-handouts.md 3.3). */
export const handoutSchemas = { handoutPage, handoutPages, handoutTo };
/** A document as its create op carries it, for the upload job to check its save before it sends it. */
export const handoutDocInputSchema = handoutDocInput;

// Ephemeral events (design 7.6). Never stored, forwarded per scene.

const point = z.strictObject({ x: coord, y: coord });
/** The most numbers a drag frame's route corners hold, x then y. */
export const MAX_PATH_NUMBERS = 200;
/**
 * A ruler stop. A free one carries `z`, the ground the measurer saw under
 * it, left out at 0, so every receiver reads the measurer's distance. A
 * stop on a token takes its height from the token, so it carries none.
 */
const rulerPoint = z
  .strictObject({ x: coord, y: coord, z: groundFeet.optional(), tokenId: id.optional() })
  .refine((p) => p.z === undefined || p.tokenId === undefined, { message: "a stop on a token takes its height from the token" });

/** The most stairs one ruler crosses (docs/design/design-v1-floors.md phase 3, 4.1). */
export const MAX_RULER_ENDS = 8;
/** Feet and diagonals so far, as the walk counted them: a Tiny walker's half squares and a rise's fifths of a diagonal both make fractions. */
const rulerCount = z.number().min(0).max(100_000);
/** A custom token's side in cells, as `tokenInput` bounds it. */
const tokenCells = z.number().min(0.5).max(20);

/**
 * What a ruler carried over stairs measured before the floor it is on
 * (docs/design/design-v1-floors.md phase 3, 4.2): the feet so far, the
 * 5-10-5 count of diagonals, and the walker's shape on the landing. Only a
 * custom walker carries its sides, and `squeeze` says it landed squeezed.
 *
 * Inbound it also names every token a stop sat on before the landing and
 * the ends crossed, in order, so the server forwards the frame only to a
 * receiver who sees every one of those tokens and holds every one of
 * those ends (D-261110-115). The server forwards it without them
 * (`outboundEph`), and the outbound schema refuses either.
 */
const rulerPriorIn = z.strictObject({
  ft: rulerCount,
  diag: z.strictObject({ h: rulerCount, v: rulerCount }),
  walker: z
    .strictObject({ size: sizeSchema, w: tokenCells.optional(), h: tokenCells.optional(), squeeze: z.literal(true).optional() })
    .refine((w) => (w.size === "custom" ? w.w !== undefined && w.h !== undefined : w.w === undefined && w.h === undefined), {
      message: "only a custom walker carries its sides, and it carries both",
    }),
  anchors: z.array(id).max(MAX_RULER_STOPS).refine(unique, { message: "a token is named twice" }),
  ends: z.array(id).min(1).max(MAX_RULER_ENDS),
});
const rulerPriorOut = rulerPriorIn.omit({ anchors: true, ends: true });

const rulerFields = {
  k: z.literal("ruler"),
  id,
  points: z.array(rulerPoint).min(1).max(MAX_RULER_STOPS),
  shared: z.boolean().optional(),
  walk: z.literal(true).optional(),
};
/** A carried ruler walks on from a free stop on the landing, so its first stop names no token. */
const carriedWalk = (e: { walk?: true; points: readonly { tokenId?: string }[]; prior?: object }) => e.prior === undefined || (e.walk === true && e.points[0]?.tokenId === undefined);
const CARRIED_WALK = { message: "a ruler carried over stairs walks on from a free stop" };
const rulerIn = z.strictObject({ ...rulerFields, prior: rulerPriorIn.optional() }).refine(carriedWalk, CARRIED_WALK);
const rulerOut = z.strictObject({ ...rulerFields, prior: rulerPriorOut.optional() }).refine(carriedWalk, CARRIED_WALK);

const focusOut = z.strictObject({ k: z.literal("focus"), x: coord, y: coord, zoom: z.number().min(0.01).max(100) });
/**
 * `players` is for the server alone: this one goes to the players' screens
 * and to no table display. A DM device that shows its own view on the
 * displays sends them a `view` for the same move, and a display that got
 * both would go to one and then to the other.
 */
const focusIn = focusOut.extend({ players: z.literal(true).optional() });

/**
 * The ephemeral events, with the ruler and the focus as one direction takes
 * them (D-261110-182): a client sends `ephEventSchema`, whose carried ruler
 * names its tokens and ends and whose focus says whom it is for, and the
 * server sends `ephEventOutSchema`, which has none of that.
 */
function ephUnion<R extends typeof rulerIn | typeof rulerOut, F extends typeof focusIn | typeof focusOut>(ruler: R, focus: F) {
  return z.discriminatedUnion("k", [
    z.strictObject({ k: z.literal("dragStart"), tokenId: id, x: coord, y: coord }),
    // `squeeze` is the dragging client's own preview, for drawing only: the server judges a frame's footprint itself (section 4.1).
    // `path` is the live route's corners and `ft` its cost (docs/design/design-v1-movement.md 6.5). The server sends `ft` only to the DM and the token's owners.
    // `free` says the drag drops between squares, so a receiver reads its point as the box under it, not less the nudge (docs/design/design-v1-snap-off.md 6.3).
    // It names no place, and the server judges the frame by its point either way.
    z.strictObject({
      k: z.literal("dragMove"),
      tokenId: id,
      x: coord,
      y: coord,
      path: z.array(coord).max(MAX_PATH_NUMBERS).optional(),
      ft: z.number().min(0).max(100_000).optional(),
      squeeze: z.literal(true).optional(),
      free: z.literal(true).optional(),
    }),
    z.strictObject({ k: z.literal("dragEnd"), tokenId: id, x: coord, y: coord, squeeze: z.literal(true).optional() }),
    z.strictObject({ k: z.literal("dragCancel"), tokenId: id }),
    ruler,
    z.strictObject({ k: z.literal("rulerEnd"), id }),
    z.strictObject({
      k: z.literal("aoe"),
      id,
      shape: areaShape,
      origin: z.strictObject({ x: coord, y: coord, z: feet }),
      yaw: degrees,
      pitch: pitch.optional(),
      size: areaFeet,
      width: areaFeet.optional(),
      height: areaFeet.optional(),
      shared: z.boolean().optional(),
    }),
    z.strictObject({ k: z.literal("aoeEnd"), id }),
    z.strictObject({ k: z.literal("ping"), x: coord, y: coord }),
    z.strictObject({ k: z.literal("laser"), x: coord, y: coord, on: z.boolean() }),
    focus,
    /**
     * A DM device's camera for table displays (wave 5, docs/design/design-v1-dm-tools.md
     * 3.1): the center, width and height of its visible map area, in cells.
     * Only a DM sends it, and only display sockets on its scene receive it.
     *
     * An Isometric DM adds `iso` (docs/design/design-v1-isometric-view.md ISO-D17):
     * its turn, and its canvas's size in view units centered on its middle.
     * It holds the DM's camera alone, nothing about the map. A page loaded
     * before it checks events against its old strict schema and drops this
     * one, so it stops following an Isometric DM until it is reloaded.
     */
    z.strictObject({
      k: z.literal("view"),
      x: coord,
      y: coord,
      w: viewSize,
      h: viewSize,
      iso: z.strictObject({ turn: z.number().int().min(0).max(3), vw: viewSize, vh: viewSize }).optional(),
    }),
  ]);
}

export const ephEventSchema = ephUnion(rulerIn, focusIn);
export const ephEventOutSchema = ephUnion(rulerOut, focusOut);
export type EphEvent = z.infer<typeof ephEventSchema>;
export type EphEventOut = z.infer<typeof ephEventOutSchema>;
/** A carried ruler's `prior` as receivers get it. */
export type RulerPrior = z.infer<typeof rulerPriorOut>;
/** A carried ruler's `prior` as its sender sends it, with the tokens and ends the server judges it by. */
export type RulerPriorIn = z.infer<typeof rulerPriorIn>;

/**
 * An event as the server forwards it (docs/design/design-v1-floors.md
 * phase 3, 4.2): a carried ruler without the tokens and ends it named for
 * the server, and a focus without whom it is for. The sending device records
 * its own frame the same way.
 */
export function outboundEph(e: EphEvent): EphEventOut {
  if (e.k === "focus" && e.players !== undefined) {
    const { players: _players, ...focus } = e;
    return focus;
  }
  if (e.k !== "ruler" || e.prior === undefined) return e;
  const { anchors: _anchors, ends: _ends, ...prior } = e.prior;
  return { ...e, prior };
}

/** The frame budget caps a whole message. This cap is the ephemeral payload on its own. */
function withinEphBytes(e: unknown): boolean {
  return serializedBytes(e) <= MAX_EPH_BYTES;
}

/**
 * An event as a device sends it one token at a time, and as every frame the
 * server expands from a group frame must still stand before it routes.
 */
export const loneEphSchema = ephEventSchema.refine(withinEphBytes, { message: "ephemeral payload too large" });

// Group drag frames (design 7.6). Inbound only: the server expands each into every token's own frame.

/**
 * The most tokens one drag moves: the pressed token and every token that
 * moves with it. A device refuses a larger drag before it sends anything.
 */
export const MAX_DRAG_TOKENS = 100;
/** The most members a gesture's roster names beside its pressed token. */
export const MAX_GROUP_MEMBERS = MAX_DRAG_TOKENS - 1;

/**
 * A number a group frame carries for one of its tokens. It is bounded here
 * only as transport: any finite double, which JSON writes in at most 24
 * characters. Each frame the server expands is checked against a lone
 * frame's own bounds, and one that fails is dropped alone, so one token
 * past the map's edge never takes the other tokens' frames with it. Zod
 * refuses a number that is not finite, such as the one JSON.parse makes of
 * an overflowing literal.
 */
const carried = z.number();
/** A socket's gesture number: each drag it sends takes a new one. */
const gesture = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * A gesture's roster: each member's start spot as drawn, in the order the
 * drag moves them, and the pressed token's own start (`from`). A member's
 * point is its start plus the pressed token's offset from `from`. A
 * gesture's first message on a socket carries it, whatever its kind, and
 * so do its first message on a new floor and its next message after
 * `need`. A roster moves no token by itself.
 */
const rosterFields = {
  with: z.array(z.strictObject({ tokenId: id, x: carried, y: carried })).max(MAX_GROUP_MEMBERS).optional(),
  from: z.strictObject({ x: carried, y: carried }).optional(),
};

/**
 * The movement lead's own fields when it is a member, as when a press on a
 * rider moves its mount: its index in the roster, and a point of its own
 * where its walk stops short, which replaces its offset point.
 */
const groupLead = z.strictObject({
  i: z.number().int().min(0).max(MAX_GROUP_MEMBERS - 1),
  x: carried.optional(),
  y: carried.optional(),
  path: z.array(carried).max(MAX_PATH_NUMBERS).optional(),
  ft: carried.optional(),
  squeeze: z.literal(true).optional(),
});

/**
 * One frame per gesture step for all its tokens, sent as the pressed
 * token's own frame tagged with the gesture (`g`), on a socket the server
 * told it `takes` groups. `x`, `y` is the pressed token's point and the
 * anchor every member moves by. A move's route fields sit on the frame when
 * the pressed token leads, else in `lead`. `free` is the pressed token's
 * alone. `fts` holds each member's cost in roster order, null for a member
 * whose frame has none. A gesture ends with `groupEnd`: a landing for each
 * token, the pressed token's first, or null for one that ends as a
 * cancel. A tagged `dragCancel` ends every token of the gesture.
 */
const groupFrames = z.discriminatedUnion("k", [
  z.strictObject({ k: z.literal("dragStart"), tokenId: id, g: gesture, x: carried, y: carried, ...rosterFields }),
  z.strictObject({
    k: z.literal("dragMove"),
    tokenId: id,
    g: gesture,
    x: carried,
    y: carried,
    path: z.array(carried).max(MAX_PATH_NUMBERS).optional(),
    ft: carried.optional(),
    squeeze: z.literal(true).optional(),
    free: z.literal(true).optional(),
    fts: z.array(carried.nullable()).max(MAX_GROUP_MEMBERS).optional(),
    lead: groupLead.optional(),
    ...rosterFields,
  }),
  z.strictObject({ k: z.literal("dragCancel"), tokenId: id, g: gesture, ...rosterFields }),
  z.strictObject({
    k: z.literal("groupEnd"),
    tokenId: id,
    g: gesture,
    at: z.array(z.strictObject({ x: carried, y: carried, squeeze: z.literal(true).optional() }).nullable()).min(1).max(MAX_DRAG_TOKENS),
    ...rosterFields,
  }),
]);
type GroupFrameShape = z.infer<typeof groupFrames>;

/** A frame that carries its roster lines up with it: one cost per member, a lead among them, one landing per token. */
function matchesOwnRoster(e: GroupFrameShape): boolean {
  if (e.with === undefined) return true;
  const members = e.with.length;
  if (e.k === "dragMove") return (e.fts === undefined || e.fts.length === members) && (e.lead === undefined || e.lead.i < members);
  if (e.k === "groupEnd") return e.at.length === members + 1;
  return true;
}

/**
 * The sizes a group frame is held to and the memory a server charges for
 * what it keeps of one, from the schema's bounds: an id is at most 64
 * UTF-16 units, each written as at most a 6-byte escape, and a finite
 * double is counted at 25 characters. At those widths the widest bare move
 * is about 8.4 KB and the widest roster message about 54 KB
 * (shared/protocol.group.test.ts builds both), so neither cap refuses a
 * frame the grammar takes. Charges go by parsed shape, never by the bytes
 * a frame was sent in.
 */
export const ephCaps = {
  /** An id's widest JSON, quotes included. */
  idBytes: 64 * 6 + 2,
  numberChars: 25,
  /** A group frame without a roster. */
  bare: 8.5 * 1024,
  /** A group frame that carries one. */
  roster: 53 * 1024,
  /** Every other ephemeral event, a lone drag frame included. */
  other: MAX_EPH_BYTES,
  charges: {
    /** A stored roster member: its id with header and slot, and its start's two doubles. */
    member: 176,
    version: 512,
    /** A held move or group end. */
    move: 3 * 1024,
    /** A held ruler or area: its 4 KiB wire cap, which a held ruler keeps as bytes, and their header. */
    measure: 4.25 * 1024,
    /** Any other held message. */
    other: 512,
  },
} as const;

export const groupFrameSchema = groupFrames
  .refine((e) => (e.with === undefined) === (e.from === undefined), { message: "a roster carries the pressed token's start with its members" })
  .refine((e) => e.k !== "dragMove" || e.lead === undefined || (e.path === undefined && e.ft === undefined && e.squeeze === undefined), {
    message: "a frame whose lead is a member carries no route of its own",
  })
  .refine((e) => e.with === undefined || unique([e.tokenId, ...e.with.map((m) => m.tokenId)]), { message: "a roster names each token once, the pressed token apart" })
  .refine(matchesOwnRoster, { message: "a frame does not line up with its roster" })
  .refine((e) => serializedBytes(e) <= (e.with === undefined ? ephCaps.bare : ephCaps.roster), { message: "group frame too large" });
export type GroupFrame = z.infer<typeof groupFrameSchema>;

/**
 * How a socket may send previews, which `takes` tells it. `full` sends every
 * kind. `off` sends only the camera, focus, laser and pings.
 */
export const PREVIEW_PACES = ["full", "off"] as const;
export type PreviewPace = (typeof PREVIEW_PACES)[number];

/** Whether an inbound event is a group frame. Only those carry a gesture number. */
export function isGroupFrame(e: EphEvent | GroupFrame): e is GroupFrame {
  return "g" in e;
}

/**
 * A gesture's roster as a server stores it or a device keeps it: the
 * pressed token's start, each member's id, and their starts, member i's at
 * 2i and 2i + 1.
 */
export type GroupRoster = { readonly from: { readonly x: number; readonly y: number }; readonly ids: readonly string[]; readonly starts: ArrayLike<number> };

/** The roster a frame carries, in its stored form, or null for a frame that carries none. */
export function rosterOf(e: GroupFrame): GroupRoster | null {
  if (e.with === undefined || e.from === undefined) return null;
  const starts = new Float64Array(e.with.length * 2);
  for (const [i, m] of e.with.entries()) {
    starts[2 * i] = m.x;
    starts[2 * i + 1] = m.y;
  }
  return { from: { x: e.from.x, y: e.from.y }, ids: e.with.map((m) => m.tokenId), starts };
}

type LoneMove = Extract<EphEvent, { k: "dragMove" }>;

function loneMove(tokenId: string, x: number, y: number, fields: { path?: number[]; ft?: number | null; squeeze?: true; free?: true }): LoneMove {
  return {
    k: "dragMove",
    tokenId,
    x,
    y,
    ...(fields.path !== undefined ? { path: fields.path } : {}),
    ...(fields.ft !== undefined && fields.ft !== null ? { ft: fields.ft } : {}),
    ...(fields.squeeze ? { squeeze: true as const } : {}),
    ...(fields.free ? { free: true as const } : {}),
  };
}

/**
 * Every token's own frame from a group frame, the pressed token's first and
 * then the roster's in order, as a device sends them one token at a time
 * (client/canvas/Stage.tsx): a member's point is its start plus the pressed
 * token's offset, added in that order, unless the lead gives its own. A
 * member takes `ft` only from `fts` or the lead, never `free`, and ends as a
 * cancel where it has no landing. With no roster only the pressed token's
 * frame comes out. Nothing here checks the frames: each must still pass
 * `loneEphSchema`, and one that fails is dropped alone.
 */
export function expandGroup(e: GroupFrame, roster: GroupRoster | null): EphEvent[] {
  return Array.from({ length: 1 + (roster?.ids.length ?? 0) }, (_, j) => expandAt(e, roster, j));
}

/**
 * The frame of one token of a group frame, as expandGroup gives it: `j` 0
 * is the pressed token, and `j` from 1 the roster's members in order. So a
 * receiver's frame can be made from the group frame when it is sent.
 */
export function expandAt(e: GroupFrame, roster: GroupRoster | null, j: number): EphEvent {
  const tokenId = j === 0 ? e.tokenId : roster!.ids[j - 1]!;
  if (e.k === "dragCancel") return { k: "dragCancel", tokenId };
  if (e.k === "groupEnd") {
    const at = e.at[j] ?? null;
    return at ? { k: "dragEnd", tokenId, x: at.x, y: at.y, ...(at.squeeze ? { squeeze: true as const } : {}) } : { k: "dragCancel", tokenId };
  }
  if (j === 0) return e.k === "dragStart" ? { k: "dragStart", tokenId, x: e.x, y: e.y } : loneMove(tokenId, e.x, e.y, e);
  const i = j - 1;
  const dx = e.x - roster!.from.x;
  const dy = e.y - roster!.from.y;
  // A start the roster lacks reads as NaN, which no lone frame passes.
  const x = (roster!.starts[2 * i] ?? Number.NaN) + dx;
  const y = (roster!.starts[2 * i + 1] ?? Number.NaN) + dy;
  if (e.k === "dragStart") return { k: "dragStart", tokenId, x, y };
  const lead = e.lead?.i === i ? e.lead : undefined;
  return loneMove(tokenId, lead?.x ?? x, lead?.y ?? y, { path: lead?.path, ft: lead?.ft ?? e.fts?.[i], squeeze: lead?.squeeze });
}

// Client to server messages (design 7.1).

/** The most ids one `ids` frame asks about. A device with more uncertain creates asks in several. */
export const MAX_IDS_ASKED = 500;

export const clientMessageSchema = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("hello"),
    clientId: z.string().min(1).max(64).refine(storable, storableText),
    resumeFrom: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    sceneId: id.optional(),
    /** Older clients strictly validate events, so acknowledgment details require an explicit opt-in. */
    ackDetails: z.literal(true).optional(),
    /**
     * The page makes version 8 ids (shared/ids.ts sealedId): each snapshot
     * brings its member's key as `you.idKey`, and a refusal of new ids names
     * them (`ids`). A page that asks is a keyed socket to the id gate
     * (server/rooms/createIds.ts).
     */
    sealIds: z.literal(true).optional(),
    /**
     * The op version of the page's own code (shared/migrate.ts OP_VERSION). A hello that carries it is answered with
     * a `build` frame, which an older page never asks for and so never receives, and with a `page` frame.
     */
    opVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  }),
  z.strictObject({
    t: z.literal("op"),
    n: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    op: z.unknown(),
    /** The undo group (design 7.7): ops sent under one group, one after another, undo as one step. */
    g: id.optional(),
    groupScope: z.literal("setup").optional(),
  }).refine((m) => m.groupScope === undefined || m.g !== undefined, { message: "a setup gesture needs a group", path: ["groupScope"] }),
  z.strictObject({ t: z.literal("eph"), sceneId: id, e: z.union([loneEphSchema, groupFrameSchema]) }),
  z.strictObject({ t: z.literal("scene"), sceneId: id }),
  z.strictObject({ t: z.literal("ping"), k: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
  /** A probe of the server's time (docs/design/design-v1-music.md 5.1), sent only while sound plays. */
  z.strictObject({ t: z.literal("time"), k: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
  /**
   * Whether the room recorded these ids of the sender's own creates, sent
   * at reconnect for each create whose send is uncertain
   * (docs/design/design-v1-player-limits.md 3.4). The answer covers only the
   * asking member's own ids.
   */
  z.strictObject({ t: z.literal("ids"), k: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), ids: z.array(id).min(1).max(MAX_IDS_ASKED) }),
  /**
   * The page showed its member's own turn notice while visible
   * (docs/design/design-v1-turn-alerts.md 4.5), naming the turn's mark, so the
   * server holds back that turn's alert. Not an op: nothing records it. A page
   * sends it only once the server's config says turn alerts are on, since an
   * older server closes a socket on a message it does not know.
   */
  z.strictObject({ t: z.literal("turnSeen"), round: z.number().int().min(1).max(1_000_000), entry: id }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// A DM's previews of the party and the TV.

/**
 * Who a DM's preview views the room as when it is no one player's, by the
 * kind its socket's `preview=` query names
 * (docs/design/design-v1-audience-previews.md 5): `party` is what every
 * player sees in common, and `tv` what a table display shows. The server
 * projects both for a viewer on no roster who owns nothing, as it does for
 * a display, so the kinds differ only in the page the DM's device draws.
 * Members get version 7 ids, so no member can have either of these.
 */
export const PREVIEW_IDS = { party: "preview:party", tv: "preview:tv" } as const;
export type PreviewAudience = keyof typeof PREVIEW_IDS;

/** The viewer a `preview=` query asks for, or null when it names neither kind, whatever the query held. */
export function previewIdOf(kind: unknown): string | null {
  return typeof kind === "string" && Object.hasOwn(PREVIEW_IDS, kind) ? PREVIEW_IDS[kind as PreviewAudience] : null;
}

/** Whether a viewer id is the party's or the TV's, which stands with nobody on the roster. */
export function isPreviewId(memberId: string): boolean {
  return memberId === PREVIEW_IDS.party || memberId === PREVIEW_IDS.tv;
}

// Server to client messages.

/**
 * `forget` is the DM's alone (docs/design/design-v1-map-discovery.md 5.3): a
 * builder op, or an Undo or Redo of one, that would push players'
 * remembered map past its cap. The DM's device asks FORGET_ASK and sends
 * it again with `forget` on a yes. No player's op is ever refused for
 * memory, since that would tell them how much another layer holds.
 */
export const refusalCodes = ["invalid", "forbidden", "gone", "quota", "forget"] as const;
export type RefusalCode = (typeof refusalCodes)[number];

/** The question a `forget` refusal asks the DM (docs/design/design-v1-map-discovery.md 5.3). */
export const FORGET_ASK = "Players' remembered map here will be forgotten. Go ahead?";

/**
 * The most ids one refusal names (`ids`): the most new-id fields an op
 * carries, a build's stamps or lights at their cap, and a landing for each
 * creature of a group save.
 */
export const MAX_REFUSED_IDS = Math.max(LIMITS.stampsPerOp, LIMITS.lightsPerOp, MAX_PC_ROLLS + LIMITS.resourcesPerCharacter, LIMITS.outcomeTargets);

/**
 * One of this client's ops the server refused, with its words, which only
 * that client's device is sent. `ids` names what the room refused it for:
 * the version 7 ids of new things (server/rooms/newIdPaths.ts), or for a
 * group save whose roll had landed already, one HP line for each creature
 * it met (permissions.ts landingsMet). Sent only to a socket that asked with
 * `sealIds`.
 */
const rejectSchema = z.strictObject({ n: z.number().int().min(1), code: z.enum(refusalCodes), message: z.string().max(200), ids: z.array(id).min(1).max(MAX_REFUSED_IDS).optional() });

/**
 * The most refusals a socket keeps while it holds no snapshot, the newest
 * (server/rooms/fanout.ts publishBatch). Far more than a device sends in
 * that time, and a socket that never says hello again keeps no more.
 */
export const MAX_KEPT_REFUSALS = 64;

export const changeSchema = z.union([
  z.strictObject({ key: z.string().min(1).max(200), value: z.unknown() }),
  z.strictObject({ key: z.string().min(1).max(200), deleted: z.literal(true) }),
]);
export type Change = z.infer<typeof changeSchema>;

export const serverMessageSchema = z.discriminatedUnion("t", [
  historyMessageSchema,
  z.strictObject({
    t: z.literal("snapshot"),
    seq: z.number().int().min(0),
    state: z.unknown(),
    /**
     * `display` is a table display (wave 5, section 3.1): its projection is a
     * player's who owns nothing, and it sends nothing but `hello` and `ping`.
     */
    /** `idKey` is the member's key for ids (server/rooms/idKeys.ts), sent only to a socket that asked with `sealIds`, never to a display or a preview. */
    you: z.strictObject({ memberId: id, role: z.enum(["dm", "player", "display"]), sceneId: id.nullable(), idKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }),
    watermark: z.number().int().min(0),
    /**
     * DM sockets only, and only while the room is over its far line: by how
     * many bytes (shared/limits.ts overNotice). Absent under the line.
     */
    over: z.strictObject({ bytes: z.number().int().min(1) }).optional(),
  }),
  z.strictObject({
    t: z.literal("ev"),
    seq: z.number().int().min(0),
    changes: z.array(changeSchema),
    acks: z.array(z.number().int().min(1)).optional(),
    /** This client's accepted commands. Duplicate transport acknowledgments may lack their original details. */
    ackDetails: z.array(opAcknowledgmentSchema).optional(),
    rejects: z.array(rejectSchema).optional(),
    /** This client's undos and redos in the batch, each with what it took back, for the toast (design 7.7). */
    restored: z.array(z.strictObject({ n: z.number().int().min(1), what: z.string().max(200) })).optional(),
    /** A player's ops in the batch whose trap step refuses their Undo move, so the bar stops offering it (docs/design/design-v1-traps.md 6.5). */
    trapped: z.array(z.number().int().min(1)).optional(),
    /** This client's ops in the batch that wrote a sync record without `at`, each with the `at` the server wrote, so a re-sync's Undo expects that very record (docs/design/design-v1-resync.md 3.4). */
    stamped: z.array(z.strictObject({ n: z.number().int().min(1), at: z.iso.datetime({ precision: 3 }) })).optional(),
    /**
     * This client's walks in the batch that the real build stopped short of
     * where its held build let them go (docs/design/design-v1-map-discovery.md 6):
     * each landed at its last clear spot. It names no kind of blocker.
     */
    blocked: z.array(z.number().int().min(1)).optional(),
  }),
  z.strictObject({ t: z.literal("retry"), n: z.number().int().min(1).optional(), code: z.enum(["busy", "gap"]) }),
  /**
   * `sceneId` is the floor the event happened on (docs/design/design-v1-floors.md
   * 8.2), which the receiver holds: a device keeps events per floor and
   * draws the shown floor's.
   */
  z.strictObject({ t: z.literal("eph"), from: id, sceneId: id, e: ephEventOutSchema }),
  /** `online` never lists a table display. DM sockets also get `displays`, how many display sockets are open (wave 5). */
  z.strictObject({ t: z.literal("presence"), online: z.array(id).max(1_000), displays: z.number().int().min(0).max(1_000).optional() }),
  /**
   * Someone tapped the X-card (wave 5, docs/design/design-v1-dm-tools.md 3.11). Sent
   * to every socket of the room, the sender's too. It names no one, and
   * nothing about it is stored.
   */
  z.strictObject({ t: z.literal("xcard"), at: z.string().max(40) }),
  z.strictObject({ t: z.literal("wait"), ms: z.number().int().min(0) }),
  /**
   * The server's time as it sends a snapshot, sent just before it, so a page
   * re-anchors its reckoning of the server's time on every snapshot, even
   * one that brings no new log line (D-261031-181). A frame of its own, not
   * a snapshot field: the snapshot is a strict object, and a page on an
   * older build would drop every snapshot that carried one. Such a page
   * drops this frame instead and opens as before.
   */
  z.strictObject({ t: z.literal("clock"), at: z.string().max(40) }),
  /**
   * This client's refusals that came while its socket held no snapshot (a
   * resync, a delayed snapshot or a hello waiting on a batch), sent just
   * ahead of the snapshot that ends that time, and only then. The snapshot
   * settles every op up to its watermark with no answer, so the page reads
   * these first and says why each was refused (RESYNC-REFUSAL-LOST). A
   * frame of its own, as `clock` is: a page on an older build drops it and
   * settles those ops as before.
   */
  z.strictObject({ t: z.literal("refusals"), rejects: z.array(rejectSchema).min(1).max(MAX_KEPT_REFUSALS) }),
  z.strictObject({ t: z.literal("pong"), k: z.number().int().min(0) }),
  /**
   * The op version the server runs, sent ahead of the snapshot to a hello that carried its own `opVersion`. A page
   * whose own is lower reloads once (client/lib/buildReload.ts). A frame of its own, sent only on that ask, since
   * an older page's strict schema would drop a new field and reconnect over it.
   */
  z.strictObject({ t: z.literal("build"), opVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) }),
  /**
   * Sent right after `build`, to a hello that carried `opVersion`: the build of the client this server serves, by its
   * entry script's name (shared/pageScript.ts). A page of another build reloads for it (client/lib/buildReload.ts). A
   * frame of its own, never a field of `build`: a page on an older build drops this one, and would drop a `build` that
   * carried a new field with the op version in it. A server with no built client, as in development, sends none.
   */
  z.strictObject({ t: z.literal("page"), script: z.string().regex(PAGE_SCRIPT) }),
  /**
   * Sent right after `build` and `page`, to a hello that carried `opVersion`: this
   * socket sends drag previews as group frames, at the pace the server gave
   * it. A socket at `off` sends no drag, ruler or area previews. A later
   * one, which only raises the pace, starts from the page's next frame.
   * A page on an older build drops it and sends each token's own frames.
   */
  z.strictObject({ t: z.literal("takes"), groups: z.literal(true), pace: z.enum(PREVIEW_PACES) }),
  /**
   * The server holds no roster for this socket's gesture `g`, whose
   * pressed token is `id`, so the gesture's next message carries its
   * roster again. Sent at most once a second for a gesture.
   */
  z.strictObject({ t: z.literal("need"), id, g: gesture }),
  /**
   * The answer to a `time` probe: `at` is the server's clock in ms since
   * 1970, the clock every op's time reads (docs/design/design-v1-music.md
   * 5.1). A frame of its own, never a field of `pong`, which an older page's
   * strict schema would drop and reconnect over.
   */
  z.strictObject({ t: z.literal("time"), k: z.number().int().min(0), at: z.number().int().min(0) }),
  z.strictObject({ t: z.literal("resync"), reason: z.string().max(80) }),
  /**
   * The answer to an `ids` ask, every asked id in one list. `held`: the
   * room recorded it for this member, so the create landed. `notHeld`: it
   * did not and never will, so the device mints a new id and sends again.
   * `pending`: an earlier op of this member may still commit, so the
   * device asks again.
   */
  z.strictObject({
    t: z.literal("ids"),
    k: z.number().int().min(0),
    held: z.array(id).max(MAX_IDS_ASKED),
    notHeld: z.array(id).max(MAX_IDS_ASKED),
    pending: z.array(id).max(MAX_IDS_ASKED),
  }),
  /**
   * DM sockets only: something about getting into the room changed outside
   * its state (the player password, a DM device added or signed out), so
   * the DM views that show it ask the server again instead of polling
   * (design 10.2).
   */
  z.strictObject({ t: z.literal("access") }),
  /**
   * DM sockets only, never a View as preview: the room's join requests
   * changed (an ask, an answer, an ending, or the join mode), so the DM
   * devices fetch the list again (docs/design/design-v1-join-requests.md 5.3).
   * Apart from `access`, so a burst of asks never refetches the devices list
   * and the player link. A page on an older build drops it, as it drops `clock`.
   */
  z.strictObject({ t: z.literal("joinRequests") }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/**
 * How new devices join a room (docs/design/design-v1-join-requests.md 2.1):
 * with the player password, with the password or by asking a DM, or only by
 * asking. Server data on the room row, like the password, never room state.
 */
export const JOIN_MODES = ["password", "ask", "ask_only"] as const;
export type JoinMode = (typeof JOIN_MODES)[number];

// Image search results and credits (wave 5, docs/design/design-v1-dm-tools.md 3.13).

/**
 * An openly licensed image's credit, as an Openverse result carries it.
 * Every field is bounded text, so the library and the token panel can show
 * it as it is. `landingUrl` is the image's page, linked with
 * `rel="noopener noreferrer"`.
 */
const imageCreditFields = {
  /** The work's own title, so the credit reads "Title by Author, License". */
  title: line(200).optional(),
  creator: line(200).optional(),
  /** Openverse's license code, such as "by-nc-sa" or "cc0". */
  license: line(40),
  licenseVersion: line(16).optional(),
  landingUrl: line(2_048).regex(/^https?:\/\//, "not a web address"),
  attribution: line(LIMITS.creditAttributionChars),
};
export const imageCreditSchema = z.strictObject(imageCreditFields);
export type ImageCredit = z.infer<typeof imageCreditSchema>;

/**
 * The credit an imported image keeps on its asset row (`assets.credit`),
 * never one a client sends: the search result's, with the width and height
 * of the image as it was fetched, so the credit says "Resized" only when the
 * stored size differs.
 */
export const assetCreditSchema = z.strictObject({
  ...imageCreditFields,
  originalWidth: z.number().int().min(1).max(100_000),
  originalHeight: z.number().int().min(1).max(100_000),
  /**
   * A starter pick's own account of what was changed before it shipped
   * (docs/design/design-v1-starter-art.md 9), shown in place of the app's guess.
   * An Openverse import has none.
   */
  changes: line(300).optional(),
});
export type AssetCredit = z.infer<typeof assetCreditSchema>;

/** The service a search's results came from. */
export type SearchSource = "google" | "openverse";

/**
 * One image search result, as the server sends it to the picker. The
 * original's size is there only when the service said, and `credit` only on
 * an Openverse result.
 */
export type SearchResult = {
  thumbnail: string;
  original: string;
  title: string;
  source: string;
  original_width?: number;
  original_height?: number;
  credit?: ImageCredit;
};

/**
 * Where each op type carries ids (docs/design/design-v1-player-limits.md
 * 3.4), for the actor's id gate. `minted` lists the fields that hold an
 * id a device made for a new thing: a create's key, a row's id, a
 * condition's id (single, group, inline and `as`), an ask's id. Those
 * alone meet the gate: a version 8 id read under the sender's key (a
 * version 7 one only from a page that holds no key, before the room's
 * cutover), dated within ID_TIME of the server's clock, never held
 * before, and recorded once the op applies. The rest carry none (`none`),
 * bring back or copy ids the state held (`copied`: restores, and a
 * duplicate's children, whose ids are derived from the copy's own), carry
 * keys of the thing itself (`natural`: coordinates, SRD ids, the key an
 * upsert replaces in place), or are the server's own (`server`), whose
 * ids it mints itself and trusts. `recorded` lists ids a device made for
 * new things that the gate does not read, since they may be applied long
 * after they were made, but that are recorded like any taken id, so a
 * later create that brings one again meets its row.
 *
 * The other fields that can hold a new thing's id, a key of a collection
 * keyed by the new thing's own id or an id inside an existing thing, are
 * NEW_ID_PATHS. The gate's last step reads them once the op applies
 * (server/rooms/createIds.ts, newIdPaths.ts).
 *
 * A type left out fails the typecheck, so a new op is classed when it is
 * added.
 */
export type IdRule<T extends OpType> = "none" | "copied" | "natural" | "server" | { minted: (op: OpOf<T>) => readonly string[] } | { recorded: (op: OpOf<T>) => readonly string[] };

function inlineEffectIds(actor: { effects: readonly { id: string }[] } | { ref: string } | { inline: { effects: readonly { id: string }[] } }): string[] {
  if ("effects" in actor) return actor.effects.map((e) => e.id);
  if ("inline" in actor) return actor.inline.effects.map((e) => e.id);
  return [];
}

export const ID_RULES: { readonly [T in OpType]: IdRule<T> } = {
  "room.update": "none",
  "room.setPlayerScene": "none",
  "view.follow": "none",
  "view.blackout": "none",
  "member.update": "none",
  "scene.create": { minted: (op) => [op.scene.id] },
  "scene.update": "none",
  "vision.holders": "none",
  "scene.delete": "none",
  "scene.reorder": "none",
  "floor.order": "none",
  "floor.open": "none",
  "floorLink.put": { minted: (op) => [op.link.id, op.link.pairId] },
  "floorLink.update": "none",
  "floorLink.delete": "none",
  "scene.setMap": "none",
  "scene.setGrid": "none",
  "scene.setPhase": "none",
  // The copy's own id is the device's. Every thing it copies takes an id derived from that one (reducer/duplicate.ts derivedId).
  "scene.duplicate": { minted: (op) => [op.newSceneId] },
  "token.create": { minted: (op) => [op.token.id, ...inlineEffectIds(op.token.actor)] },
  "token.update": "none",
  "token.delete": "none",
  "token.move": "none",
  "token.moveMany": "none",
  "token.countLeg": "none",
  "token.climb": "none",
  "token.attach": "none",
  "token.detach": "none",
  "actor.hp": "none",
  // The DM's group save: its plan may be applied hours after it was made (saveOutcomeContract.ts), and its conditions keep the ids made with it.
  "actor.outcome": { recorded: (op) => op.targets.flatMap((item) => (item.effects ?? []).map((e) => e.id)) },
  "actor.damageMany": "none",
  "actor.deathSave": "none",
  "actor.life": "none",
  "actor.rest": "none",
  "actor.effect.add": { minted: (op) => [op.effect.id] },
  "actor.effect.update": { minted: (op) => (op.as !== undefined ? [op.as] : []) },
  "actor.effect.remove": "none",
  "actor.checkPass": "none",
  "actor.saveDue": "none",
  "actor.use": "none",
  "actor.prompt": "none",
  "character.create": { minted: (op) => [op.character.id, ...inlineEffectIds(op.character.actor)] },
  "character.update": "none",
  "character.delete": "none",
  "monster.create": { minted: (op) => [op.monster.id] },
  "monster.update": "none",
  "monster.delete": "none",
  "monster.setSrdImage": "natural",
  "companionBlock.create": { minted: (op) => [op.block.id] },
  "companionBlock.update": "none",
  "companionBlock.delete": "none",
  "savedEncounter.create": { minted: (op) => [op.encounter.id] },
  "savedEncounter.update": "none",
  "savedEncounter.delete": "none",
  "template.create": { minted: (op) => [op.template.id] },
  "template.update": "none",
  "template.delete": "none",
  "drawing.create": { minted: (op) => [op.drawing.id] },
  "drawing.delete": "none",
  "drawing.clear": "none",
  // Fog changes, the build and its labels, stamps and lights are the DM's, keyed by place or replaced in place by their key.
  "fog.draft": "natural",
  "fog.publish": "none",
  "fog.discard": "none",
  "fog.live": "natural",
  "fog.reset": "none",
  "build.paint": "natural",
  "build.erase": "natural",
  "build.rect": "natural",
  "build.poly": "natural",
  "build.edge": "natural",
  "build.label": "natural",
  "build.clear": "none",
  "build.walls": "natural",
  "build.stamps": "natural",
  "build.lights": "natural",
  "build.height": "natural",
  "build.stairs": "natural",
  "build.rough": "natural",
  "build.ask": "natural",
  "door.set": "none",
  "trap.create": { minted: (op) => [op.trap.id] },
  "trap.update": "none",
  "trap.delete": "none",
  "trap.spring": "none",
  "trap.act": "none",
  "trap.settle": "none",
  "fall.settle": "none",
  "encounter.start": { minted: (op) => op.entries.map((e) => e.id) },
  "encounter.end": "none",
  "encounter.add": { minted: (op) => op.entries.map((e) => e.id) },
  "encounter.remove": "none",
  "encounter.setValue": "none",
  "encounter.setValues": "none",
  "encounter.reorder": "none",
  "encounter.next": "none",
  "encounter.prev": "none",
  "encounter.update": "none",
  "clock.start": { minted: (op) => [op.id] },
  "clock.stop": "none",
  "clock.update": "none",
  "clock.set": "none",
  "clock.advance": "none",
  "sound.create": { minted: (op) => [op.id] },
  "sound.update": "none",
  "sound.delete": "none",
  "playlist.create": { minted: (op) => [op.id] },
  "playlist.update": "none",
  "playlist.delete": "none",
  "playlist.add": "none",
  // A run's and a playing sound's ids name what plays now, and the next start replaces them.
  "music.play": "natural",
  "music.pause": "none",
  "music.resume": "none",
  "music.skip": "none",
  "music.stop": "none",
  "music.set": "none",
  "music.queue": "none",
  "music.jump": "none",
  "loop.start": "natural",
  "loop.set": "none",
  "loop.stop": "none",
  "effect.fire": "natural",
  "sound.mix": "none",
  "sound.scene": "natural",
  "sound.stopAll": "none",
  "log.chat": "none",
  "log.whisper": "none",
  "log.revise": "none",
  "handout.show": { minted: (op) => [op.handout.id] },
  "handout.close": "none",
  "handoutDoc.create": { minted: (op) => [op.doc.id] },
  "handoutDoc.delete": "none",
  "token.updateMany": "none",
  "token.deleteMany": "none",
  "actor.effects": { minted: (op) => (op.add ?? []).map((a) => a.effect.id) },
  // A page's blocks are keyed within the page, which its own create's id names.
  "journal.create": { minted: (op) => [op.page.id] },
  "journal.update": "natural",
  "journal.reveal": "none",
  "journal.delete": "none",
  // A pin of the same id is replaced in place.
  "pin.put": "natural",
  "pin.remove": "none",
  "roll.ask": { minted: (op) => [op.request.id] },
  // A dice tag keys its receipt, and an answer sent again with it applies once (receipts.ts), so a tag is no create.
  "roll.answer": "none",
  "roll.reopen": "none",
  "roll.change": "natural",
  "roll.close": "none",
  "cast.ask": { minted: (op) => [op.cast.id] },
  "cast.close": "none",
  "dice.roll": "none",
  "roll.dice": "none",
  "actor.deathRoll": "none",
  "actor.rechargeRoll": "none",
  "actor.hitDieRoll": "none",
  undo: "copied",
  redo: "copied",
  "sys.memberJoin": "server",
  "sys.memberSetKind": "server",
  "sys.memberRemove": "server",
  "sys.restore": "copied",
  "sys.explore": "server",
  "sys.remember": "server",
  "sys.meet": "server",
  "sys.rideEnd": "server",
  "sys.share": "server",
  "sys.shed": "server",
  "sys.sound": "server",
  "sys.dice": "server",
};

/** The ids a device made for new things in `op` (ID_RULES), in the op's order, each once. */
export function mintedIds(op: Op): string[] {
  const rule = ID_RULES[op.t] as IdRule<OpType>;
  if (typeof rule === "string" || !("minted" in rule)) return [];
  return [...new Set(rule.minted(op as never))];
}

/** The ids of new things in `op` that are recorded without meeting the gate (ID_RULES `recorded`), in the op's order, each once. */
export function recordedIds(op: Op): string[] {
  const rule = ID_RULES[op.t] as IdRule<OpType>;
  if (typeof rule === "string" || !("recorded" in rule)) return [];
  return [...new Set(rule.recorded(op as never))];
}

/**
 * A new thing's id in a field the id gate's clock does not read
 * (NEW_ID_PATHS): `key` is the state's entity key it would be new under
 * (shared/keys.ts), and `id` the id itself.
 */
export type NewIdAt = { key: string; id: string };

/**
 * The fields beyond ID_RULES `minted` and `recorded` that can hold the id
 * of a new thing (server/rooms/newIdPaths.ts, client/state/store.ts):
 *
 * - `keys`: the key an op writes into a collection keyed by the thing's
 *   own id, which is new when the state lacks that key. An upsert names
 *   an old thing and a new one the same way, so only the state says which.
 * - `nested`: an id inside an existing entity's value, new when that value
 *   lacks it (`nestedIdsIn`): a character's rolls and class resources, a
 *   scene's map phases, a roll request's asks to change an answer, and
 *   what plays now.
 *
 * Ops that bring things back (undo, redo, sys.restore) and the server's own
 * list none: a thing put back keeps the id it had. Collections keyed by
 * another thing's id (fog drafts, holders, played and opened marks,
 * memory, explored and fog tiles) are no new thing's.
 *
 * A type left out fails the typecheck, as with ID_RULES.
 */
export type NewIdRule<T extends OpType> = "none" | { keys?: (op: OpOf<T>) => readonly NewIdAt[]; nested?: (op: OpOf<T>) => readonly NewIdAt[] };

function characterNested(characterId: string, stats: { rolls?: readonly { id: string }[] | undefined } | null | undefined, resources: readonly { id: string }[] | undefined): NewIdAt[] {
  const key = `character:${characterId}`;
  return [...(stats?.rolls ?? []).map((r) => ({ key, id: r.id })), ...(resources ?? []).map((r) => ({ key, id: r.id }))];
}

const PLAYING = "playing";

export const NEW_ID_PATHS: { readonly [T in OpType]: NewIdRule<T> } = {
  "room.update": "none",
  "room.setPlayerScene": "none",
  "view.follow": "none",
  "view.blackout": "none",
  "member.update": "none",
  "scene.create": "none",
  // A map phase is new in a scene that lacks it, as is the id an older phase stored without one takes when the list is next written.
  "scene.update": { nested: (op) => (op.patch.phases ?? []).map((p) => ({ key: `scene:${op.sceneId}`, id: p.id })) },
  "vision.holders": "none",
  "scene.delete": "none",
  "scene.reorder": "none",
  "floor.order": "none",
  "floor.open": "none",
  "floorLink.put": "none",
  "floorLink.update": "none",
  "floorLink.delete": "none",
  "scene.setMap": "none",
  "scene.setGrid": "none",
  "scene.setPhase": "none",
  "scene.duplicate": "none",
  "token.create": "none",
  "token.update": "none",
  "token.delete": "none",
  "token.move": "none",
  "token.moveMany": "none",
  "token.countLeg": "none",
  "token.climb": "none",
  "token.attach": "none",
  "token.detach": "none",
  "actor.hp": "none",
  "actor.outcome": "none",
  "actor.damageMany": "none",
  "actor.deathSave": "none",
  "actor.life": "none",
  "actor.rest": "none",
  "actor.effect.add": "none",
  "actor.effect.update": "none",
  "actor.effect.remove": "none",
  "actor.checkPass": "none",
  "actor.saveDue": "none",
  "actor.use": "none",
  "actor.prompt": "none",
  // The character's own id is minted. Its rolls and class resources are new in a character that lacks them.
  "character.create": { nested: (op) => characterNested(op.character.id, op.character.stats, undefined) },
  "character.update": { nested: (op) => characterNested(op.characterId, op.patch.stats, op.patch.resources) },
  "character.delete": "none",
  "monster.create": "none",
  "monster.update": "none",
  "monster.delete": "none",
  "monster.setSrdImage": "none",
  "companionBlock.create": "none",
  "companionBlock.update": "none",
  "companionBlock.delete": "none",
  "savedEncounter.create": "none",
  "savedEncounter.update": "none",
  "savedEncounter.delete": "none",
  "template.create": "none",
  "template.update": "none",
  "template.delete": "none",
  "drawing.create": "none",
  "drawing.delete": "none",
  "drawing.clear": "none",
  "fog.draft": "none",
  "fog.publish": "none",
  "fog.discard": "none",
  "fog.live": "none",
  "fog.reset": "none",
  "build.paint": "none",
  "build.erase": "none",
  "build.rect": "none",
  "build.poly": "none",
  "build.edge": "none",
  // A label, stamp or light of the same id is replaced in place, so a put is new only where the room lacks it.
  "build.label": { keys: (op) => (op.label === null ? [] : [{ key: `label:${op.labelId}`, id: op.labelId }]) },
  "build.clear": "none",
  "build.walls": "none",
  "build.stamps": { keys: (op) => (op.put ?? []).map((s) => ({ key: `stamp:${s.id}`, id: s.id })) },
  "build.lights": { keys: (op) => (op.put ?? []).map((l) => ({ key: `light:${l.id}`, id: l.id })) },
  "build.height": "none",
  "build.stairs": "none",
  "build.rough": "none",
  // An ask applies nothing: its ops' own ids meet the check as those ops apply.
  "build.ask": "none",
  "door.set": "none",
  "trap.create": "none",
  "trap.update": "none",
  "trap.delete": "none",
  "trap.spring": "none",
  "trap.act": "none",
  "trap.settle": "none",
  "fall.settle": "none",
  "encounter.start": "none",
  "encounter.end": "none",
  "encounter.add": "none",
  "encounter.remove": "none",
  "encounter.setValue": "none",
  "encounter.setValues": "none",
  "encounter.reorder": "none",
  "encounter.next": "none",
  "encounter.prev": "none",
  "encounter.update": "none",
  "clock.start": "none",
  "clock.stop": "none",
  "clock.update": "none",
  "clock.set": "none",
  "clock.advance": "none",
  "sound.create": "none",
  "sound.update": "none",
  "sound.delete": "none",
  "playlist.create": "none",
  "playlist.update": "none",
  "playlist.delete": "none",
  "playlist.add": "none",
  // A run, a loop and a fired effect are new in what plays now when it lacks them.
  "music.play": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "music.pause": "none",
  "music.resume": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "music.skip": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "music.stop": "none",
  "music.set": "none",
  "music.queue": "none",
  "music.jump": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "loop.start": { nested: (op) => [{ key: PLAYING, id: op.id }] },
  "loop.set": "none",
  "loop.stop": "none",
  "effect.fire": { nested: (op) => [{ key: PLAYING, id: op.id }] },
  "sound.mix": "none",
  "sound.scene": { nested: (op) => [{ key: PLAYING, id: op.run }] },
  "sound.stopAll": "none",
  "log.chat": "none",
  "log.whisper": "none",
  "log.revise": "none",
  "handout.show": "none",
  "handout.close": "none",
  "handoutDoc.create": "none",
  "handoutDoc.delete": "none",
  "token.updateMany": "none",
  "token.deleteMany": "none",
  "actor.effects": "none",
  "journal.create": "none",
  "journal.update": { keys: (op) => [{ key: `journal:${op.pageId}`, id: op.pageId }] },
  "journal.reveal": "none",
  "journal.delete": "none",
  "pin.put": { keys: (op) => [{ key: `pin:${op.pin.id}`, id: op.pin.id }] },
  "pin.remove": "none",
  "roll.ask": "none",
  "roll.answer": "none",
  "roll.reopen": "none",
  // An ask to change an answer is stored on its target, new in a request that holds no ask or change of its id. A clear names one stored.
  "roll.change": { nested: (op) => (op.ask !== undefined ? [{ key: `roll:${op.rollId}`, id: op.ask.id }] : []) },
  "roll.close": "none",
  "cast.ask": "none",
  "cast.close": "none",
  "dice.roll": "none",
  "roll.dice": "none",
  "actor.deathRoll": "none",
  "actor.rechargeRoll": "none",
  "actor.hitDieRoll": "none",
  undo: "none",
  redo: "none",
  "sys.memberJoin": "none",
  "sys.memberSetKind": "none",
  "sys.memberRemove": "none",
  "sys.restore": "none",
  "sys.explore": "none",
  "sys.remember": "none",
  "sys.meet": "none",
  "sys.rideEnd": "none",
  "sys.share": "none",
  "sys.shed": "none",
  "sys.sound": "none",
  "sys.dice": "none",
};

/** Every field of `op` that can hold a new thing's id, by part, each id once per part. */
export type NewIds = { minted: string[]; recorded: string[]; keys: NewIdAt[]; nested: NewIdAt[] };

const NO_NEW_IDS: NewIds = { minted: [], recorded: [], keys: [], nested: [] };

function eachAtOnce(list: readonly NewIdAt[]): NewIdAt[] {
  const seen = new Set<string>();
  return list.filter((at) => {
    const k = `${at.key} ${at.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The fields of `op` that can hold a new thing's id (ID_RULES and NEW_ID_PATHS). */
export function newIdsOf(op: Op): NewIds {
  const paths = NEW_ID_PATHS[op.t] as NewIdRule<OpType>;
  const minted = mintedIds(op);
  const recorded = recordedIds(op);
  if (paths === "none" && minted.length === 0 && recorded.length === 0) return NO_NEW_IDS;
  const keys = paths === "none" || !paths.keys ? [] : eachAtOnce(paths.keys(op as never));
  const nested = paths === "none" || !paths.nested ? [] : eachAtOnce(paths.nested(op as never));
  return { minted, recorded, keys, nested };
}

/** Every id in `newIdsOf(op)`, each once. */
export function newIdList(op: Op): string[] {
  const n = newIdsOf(op);
  return [...new Set([...n.minted, ...n.recorded, ...n.keys.map((k) => k.id), ...n.nested.map((k) => k.id)])];
}

/**
 * The ids an entity's value holds where NEW_ID_PATHS `nested` points: a
 * character's rolls and class resources, a scene's map phases, the asks
 * and allowed changes on a roll request's targets, and the run, loops and
 * effects of what plays now. Empty for any other entity, or none.
 */
export function nestedIdsIn(key: string, value: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  if (value === null || typeof value !== "object") return ids;
  const v = value as Record<string, unknown>;
  const each = (list: unknown) => {
    if (Array.isArray(list)) for (const item of list) if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") ids.add((item as { id: string }).id);
  };
  if (key.startsWith("character:")) {
    each((v.stats as { rolls?: unknown } | undefined)?.rolls);
    each(v.resources);
  } else if (key.startsWith("scene:")) {
    each(v.phases);
  } else if (key.startsWith("roll:")) {
    if (Array.isArray(v.targets)) for (const t of v.targets as ({ change?: unknown; changed?: unknown } | null)[]) each([t?.change, t?.changed]);
  } else if (key === PLAYING) {
    const run = (v.music as { run?: unknown } | null | undefined)?.run;
    if (typeof run === "string") ids.add(run);
    if (v.loops && typeof v.loops === "object") for (const id of Object.keys(v.loops)) ids.add(id);
    each(v.effects);
    each(v.dmEffects);
  }
  return ids;
}
