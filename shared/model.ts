/**
 * The room's data model, shared by the server, the client and every test.
 *
 * This file is the contract between the parts of the app, so it holds types
 * and the few constants that define them, and nothing that runs. The shapes
 * follow docs/design/design.md section 6. Where this file and the design disagree,
 * fix one of them in the same change.
 *
 * Positions are in grid cells (floats), elevations and lengths of areas in
 * feet. See design section 5.
 */

import type { ClassId } from "./rules/classResources.ts";
import type { DamageType } from "./rules/damage.ts";
import type { CorrectionLogEvent } from "./undoContract.ts";
import type { SaveOutcomeLedger } from "./saveOutcomeContract.ts";
import type { SceneWeather } from "./weather.ts";
import type { Playing, Playlist, PlaylistId, SceneSound, Sound, SoundId } from "./sound.ts";

export type MemberId = string;
export type SceneId = string;
export type TokenId = string;
export type CharacterId = string;
export type TemplateId = string;
export type DrawingId = string;
export type LabelId = string;
export type HandoutId = string;
export type HandoutDocId = string;
export type AssetId = string;
export type EntryId = string;
export type EffectId = string;
export type MonsterId = string;
export type CompanionBlockId = string;
/** An SRD 5.2.1 monster's slug, such as "goblin-warrior" (shared/srd/monsters.ts). */
export type SrdId = string;
export type SavedEncounterId = string;
export type StampId = string;
export type LightId = string;
export type JournalPageId = string;
export type PinId = string;
export type RollId = string;
export type CastId = string;
export type TrapId = string;
/** An end's plain id (stairs, a ladder or an opening) (`/^[A-Za-z0-9_-]{1,64}$/`), as a trap's. */
export type FloorLinkId = string;
/**
 * A fall card's id (RoomState.falls, docs/design/design-v1-floors.md phase
 * 4, 4.4): `"<seq>:<n>"`, the seq of the op the creature fell in and the
 * card's place among that op's cards, so two falls in one op make two cards.
 */
export type FallId = string;
/**
 * A shipped game-icons.net icon (docs/design/design-v1-dm-tools.md 3.12):
 * `"<author>/<name>"`, such as "lorc/wolf-head". The author is part of the
 * key because some names exist under two authors. A key means the same in
 * every room, and one a client does not know draws as initials.
 */
export type IconKey = string;

/** `"<sceneId>:<cx>,<cy>"`, one 16x16-cell chunk of a scene's build. */
export type ChunkKey = string;
/** `"<sceneId>:<tx>,<ty>"`, one 16x16-cell tile of a scene's fog, explored layer or sight. */
export type TileKey = string;

/** Cells per side of a build chunk and of a fog tile. */
export const CHUNK_CELLS = 16;
/** Fog sub-cells per grid cell side: 4 x 4 per cell, 1.25 ft at 5 ft per cell. */
export const FOG_SUBCELLS = 4;

export type RoomState = {
  /** DM only. Retained save outcome status, independent of memory-only Undo stacks. */
  saveOutcomes?: SaveOutcomeLedger;
  meta: RoomMeta;
  members: Record<MemberId, Member>;
  scenes: Record<SceneId, Scene>;
  buildChunks: Record<ChunkKey, BuildChunk>;
  labels: Record<LabelId, Label>;
  fogTiles: Record<TileKey, FogTile>;
  /** DM only. One draft per scene. */
  fogDrafts: Record<SceneId, FogDraft>;
  tokens: Record<TokenId, Token>;
  characters: Record<CharacterId, Character>;
  templates: Record<TemplateId, AreaTemplate>;
  drawings: Record<DrawingId, Drawing>;
  encounter: Encounter | null;
  /** DM only. The last 20 states before each `next`, so `prev` can restore them. */
  encounterHistory: EncounterSnapshot[];
  handouts: Record<HandoutId, Handout>;
  /** The newest lines of each audience's ring, in id order (shared/logRings.ts). Older ones live in the room_log table. */
  log: LogEntry[];
  /** DM only. The room's own stat blocks, entered from books the group owns. */
  monsters: Record<MonsterId, CustomMonster>;
  /** DM only. The image tokens of an SRD monster start with, by SRD id. */
  srdImages: Record<SrdId, SrdImage>;
  /** DM only. Fights built ahead in the encounter builder, ready to place on a map. */
  savedEncounters: Record<SavedEncounterId, SavedEncounter>;
  /** Pictures placed on a scene's board layer (wave 3). Empty in rooms from before them. */
  stamps: Record<StampId, Stamp>;
  /** DM only, in every wave. Light sources on a scene (wave 3 stores them, wave 4 lights with them). */
  lights: Record<LightId, Light>;
  /**
   * What the party has seen on vision scenes (wave 4), a second fog layer
   * beside the DM's `fogTiles`, in the same tile shape. Only the server
   * writes it, by `sys.explore`, and only hides and resets clear it. It has
   * no undo. Players get one fog, each tile the two layers merged
   * (shared/project.ts), and the DM gets both. Empty in rooms from before it
   * (docs/design/design-v1-maps-vision.md section 4.3.3).
   */
  exploredTiles: Record<TileKey, FogTile>;
  /**
   * DM only. Each per-player scene's sight holder list, keyed by scene
   * (docs/design/design-v1-per-player-vision.md 6.1). Empty in rooms from before
   * it, and on every scene that is not per player.
   */
  holders: Record<SceneId, SightHolders>;
  /**
   * DM only, and never projected under its own key. Each sight holder's own
   * explored layer, keyed `"<sceneId>:<memberId>:<tx>,<ty>"`
   * (docs/design/design-v1-per-player-vision.md 6.3). A holder's fog merges the
   * DM's layer, the party's and theirs. Only the server writes it, by
   * `sys.explore`, and hides, resets, the fold, unticking the holder and
   * removing the member clear it, none with an undo. Empty in rooms from
   * before it.
   */
  exploredBy: Record<string, ExploredTile>;
  /**
   * The DM's journal pages (wave 5, docs/design/design-v1-dm-tools.md 3.7), room
   * level like the monsters. Players get the pages shared with them, without
   * the secret blocks the DM has not revealed. Empty in rooms from before it.
   */
  journal: Record<JournalPageId, JournalPage>;
  /** Map pins linked to notes (wave 5, section 3.8). Empty in rooms from before them. */
  pins: Record<PinId, Pin>;
  /**
   * Open roll requests (wave 5, section 3.3), room level. Closing one removes
   * it, so every request here is open. Empty in rooms from before them.
   */
  rolls: Record<RollId, RollRequest>;
  /**
   * DM only. The PDFs the DM uploaded, each a document of handout pages kept
   * in the library until the DM deletes it (docs/design/design-v1-pdf-handouts.md
   * 3.2). Showing one copies its pages into a handout, so players never get
   * a document. Empty in rooms from before them.
   */
  handoutDocs: Record<HandoutDocId, HandoutDoc>;
  /**
   * The stat blocks each character keeps for its companions
   * (docs/design/design-v1-companion-stat-blocks.md 3.1). The DM and the
   * character's owners receive them, and no one else. Empty in rooms from
   * before them.
   */
  companionBlocks: Record<CompanionBlockId, CompanionBlock>;
  /**
   * Players' open asks for saves against their creatures' spells
   * (docs/design/design-v1-player-save-spell.md 5.2), room level as roll requests
   * are. Closing one removes it, so every ask here is open. Empty in rooms
   * from before them.
   */
  casts: Record<CastId, CastAsk>;
  /**
   * Traps (docs/design/design-v1-traps.md 6.1), scene-scoped as pins are. The DM
   * gets every trap on its scene, a player only a found one, cut to its name
   * and zone. Empty in rooms from before them.
   */
  traps: Record<TrapId, Trap>;
  /** DM only: the last 30 DM trap lines (6.3), apart from the shared log so no player's line ever pushes one out. */
  trapLog: LogEntry[];
  /** The last 20 players' trap lines (6.3), each one every player and table display receives. */
  trapSeen: LogEntry[];
  /**
   * Which areas reminded about which creatures in the turn that is running,
   * by who read each reminder (shared/reducer/reminded.ts). The DM's alone,
   * in no projection and no undo. Absent in rooms from before op version 19,
   * and once a turn starts until its first reminder.
   */
  reminded?: Reminded;
  /**
   * The id of the newest DM line `sys.shed` took out of the log (op version
   * 65), so the DM's live log starts just past it (shared/logRings.ts
   * liveStarts) and the archive holds every DM line before. Reducer
   * bookkeeping as `reminded` is: no key names it, so no projection, undo
   * guard or size measure reads it. An import leaves it behind.
   */
  dmLogShed?: string;
  /**
   * DM only, and never projected under its own key: what the party's
   * explored layer remembers of the build where it differs from the build
   * now, keyed `"<sceneId>:<cx>,<cy>"` (docs/design/design-v1-map-discovery.md
   * 5.3). Only the server writes it, by `sys.remember` after a batch, and
   * hides, resets, forgetting, vision or fog off, the shape switch and a
   * scene's deletion clear it, none with an undo. Every stored state holds
   * it (the snapshot migration adds it empty). A projection never does, so
   * a reader takes absent as empty.
   */
  memory?: Record<ChunkKey, MemoryChunk>;
  /**
   * DM only, as `memory`: each sight holder's own memory beside their own
   * explored layer, keyed `"<sceneId>:<memberId>:<cx>,<cy>"` (5.3). It goes
   * with their layer: unticking them, the fold and their removal clear it.
   */
  memoryBy?: Record<string, MemoryChunk>;
  /**
   * The scenes that have been the players' scene since the map discovery
   * upgrade, and every scene that existed then or came in a room import
   * (5.5). An op of op version 26 or later that makes a scene the players'
   * scene marks it, a new room's first mat is marked at its creation, and
   * Duplicate with Fog marks the copy of a marked scene. The mark stays
   * while the scene exists and goes with it: an undo of the deletion
   * brings the scene back unmarked, with its explored layers gone too,
   * until the players' scene is next moved there. The size guard reserves
   * players' memory on a marked scene with fog and party vision on, so
   * whether memory is reserved never reads an explored layer. A projection
   * never holds it, so a reader takes absent as empty.
   */
  playedScenes?: Record<SceneId, SceneMark>;
  /**
   * The scenes that had fog and party vision on at the map discovery
   * upgrade or a room import (5.5): their memory reserves share the room's
   * free space rather than each taking its full cap, so no room became
   * full at deploy. A scene loses its mark when its fog or party vision
   * goes off or it is deleted, and never gains one again: a copy made by
   * Duplicate with Fog starts without one. A projection never holds it.
   */
  memoryShared?: Record<SceneId, ShareMark>;
  /**
   * The in-game clock (docs/design/design-v1-calendar.md 6.1), off until the
   * DM starts it. Absent and null are both "no clock", so rooms from before
   * it need no migration. The DM gets it whole, a player and a table display
   * only `{ id, rev: 0, t, calendar }` and dawn and dusk while it is shown (6.4).
   */
  clock?: RoomClock | null;
  /**
   * DM only, but a player's and a display's projection keep the sounds that
   * sound now, cut to their playback fields (docs/design/design-v1-music.md
   * 6.5): the room's sound library, `keys.sound(id)`. A stored state may
   * lack it (rooms from before sound), and a reader takes absent as empty.
   */
  sounds?: Record<SoundId, Sound>;
  /** DM only, never projected: the room's playlists, `keys.playlist(id)`. Stored as `sounds` is. */
  playlists?: Record<PlaylistId, Playlist>;
  /**
   * What plays now, the singleton `keys.playing`. No Setup op writes it
   * (D-261102-471). Absent and null are both silence. Players and displays
   * get null behind a blackout.
   */
  playing?: Playing | null;
  /**
   * DM only: the floors players have reached (docs/design/design-v1-floors.md
   * 9, D-261102-482), `keys.opened(id)`. Reducer bookkeeping outside undo,
   * written by `markOpened` after every op: the start floor whenever its
   * scene has floors, each floor of the players' scene where an unhidden
   * party member stands, and the floors the DM shows, until Hide. Marks
   * lie only on floors of scenes with floors. Absent reads as none, so
   * rooms from before floors need no migration. Only DM projections hold it.
   */
  openFloors?: Record<SceneId, SceneMark>;
  /**
   * The ends of stairs, ladders and openings between floors next to each other
   * (docs/design/design-v1-floors.md phase 2), `keys.floorLink(id)`, each
   * scene-scoped by the floor it lies on and written and removed in pairs.
   * A player gets an end only on a floor they hold, on revealed ground, cut
   * to ProjectedFloorLink. Absent reads as none, so rooms from before them
   * need no migration.
   */
  floorLinks?: Record<FloorLinkId, FloorLink>;
  /**
   * DM only: the fall cards waiting for the DM (docs/design/design-v1-floors.md
   * phase 4, 4.4), `keys.fall(id)`, room level. Written in the undo step of
   * the op a creature fell in, at most LIMITS.fallsPerRoom, the oldest `made`
   * dropped. No player's projection holds one. Absent reads as none, so
   * rooms from before them need no migration.
   */
  falls?: Record<FallId, Fall>;
  /**
   * Server only, `keys.numbering`: how many creature number groups the room
   * has ever made (shared/numbering.ts). A new group takes the next id, so
   * no id is used twice in the room, even after its scene is deleted. No
   * copy holds it and an undo never writes it. Absent reads as none made.
   */
  numbering?: Numbering;
};

/** The room's count of creature number groups (RoomState.numbering). */
export type Numbering = { rev: number; groups: number };

/**
 * A scene's creature numbers (Scene.numbers), by the shown name a creature
 * carries (shared/numbering.ts shownName): the name's group id and how many
 * numbers the name has given on the scene. An entry is never removed and
 * never takes another group id, and its count never goes down.
 */
export type SceneNumbers = { names: Record<string, [g: number, n: number]> };

/** One month of a Months calendar: its name and its length in days. */
export type CalendarMonth = { name: string; days: number };

/**
 * How the clock's seconds read as dates (docs/design/design-v1-calendar.md 5):
 * Day count ("Day 4"), or the DM's own months with an optional week of
 * named days and words after the year. No leap days, and years count from 0.
 */
export type Calendar = { kind: "days" } | { kind: "months"; months: CalendarMonth[]; week?: string[]; era?: string };

export type RoomClock = {
  /** A new id at each start, so a rest stamp from an earlier clock reads as none. */
  id: string;
  rev: number;
  /**
   * Whole seconds from the calendar's first moment (shared/calendar.ts),
   * without the running fight's rounds, which `clockNow` adds while the
   * fight runs and its end stores (5.1, 4.6).
   */
  t: number;
  /** Players receive the clock and its lines. */
  shown: boolean;
  calendar: Calendar;
  /**
   * When dawn and dusk start, as the DM set them in Time
   * (docs/design/design-v1-calendar-c2c3.md 6.1). Absent reads as DAYLIGHT
   * (shared/calendar.ts), 6:00 AM and 6:00 PM, so a clock from before it
   * needs no migration. Players get it with the shown clock.
   */
  daylight?: Daylight;
};

/**
 * Dawn and dusk (docs/design/design-v1-calendar-c2c3.md 6.1), each the start
 * of an hour, in seconds since midnight, whole minutes. They set the part of
 * the day, To dawn, and the light of every scene on Time of day.
 */
export type Daylight = { dawn: number; dusk: number };

/**
 * When a character's last Long Rest ended (docs/design/design-v1-calendar.md
 * 4.5): `clockNow` as the rest applied, and the id of the clock that read
 * it, so a stamp from a stopped clock reads as none under a new one.
 */
export type LongRestStamp = { at: number; clock: string };

/** A scene's mark in `playedScenes` or `memoryShared`. The mark is the entry: only its presence says anything. */
export type SceneMark = { sceneId: SceneId; rev: number };

/**
 * A share mark (5.5). `party` once the scene folded to the whole party:
 * only the party's layer shares from then on, so holders' layers a switch
 * back to Per player brings take their whole caps.
 */
export type ShareMark = SceneMark & {
  party?: true;
  /**
   * The scene's fixed share in bytes of the room's pool for remembered maps
   * (shared/limits.ts MARKED_POOL), written once by `sys.share`. Absent
   * until then.
   */
  share?: number;
};

/**
 * One chunk of one layer's memory (docs/design/design-v1-map-discovery.md 5.3):
 * each element of the build as that layer last saw it, as players see it
 * (flattened: a hidden secret door as the wall players take it for, a lock
 * as closed), only where that differs from the build now. A `null` value
 * is an element that was absent then. Cell keys are `"x,y"` and edge keys
 * `"x,y,n"` or `"x,y,w"`, each in this chunk's cells as the build files
 * them. Labels and stamps go by id, each in one chunk of its layer only.
 * `memberId` is a holder's, absent on the party's memory.
 */
export type MemoryChunk = {
  sceneId: SceneId;
  cx: number;
  cy: number;
  rev: number;
  memberId?: MemberId;
} & MemoryEntries;

/** The elements a chunk of memory can hold, by kind (MemoryChunk). */
export type MemoryEntries = {
  cells?: Record<string, TerrainId | null>;
  /** `"auto"` is an automatic wall the layer saw, and `null` hides one, or a drawn feature, that came out of its sight. */
  edges?: Record<string, EdgeFeature | "auto" | null>;
  /** Free walls by their real id in this chunk: each version whole and flattened, with the cells it covers. */
  walls?: Record<string, RememberedWall[]>;
  heights?: Record<string, number>;
  up?: Record<string, StairMark>;
  upDir?: Record<string, StairDir>;
  rough?: Record<string, boolean>;
  labels?: Record<LabelId, Label | null>;
  stamps?: Record<StampId, Stamp | null>;
};

/**
 * One version of a free wall a layer remembers, on the cells it covers
 * (docs/design/design-v1-map-discovery.md 5.3, free walls by cell): the wall as
 * the layer saw it there, or `null` where it was absent then. A wall's
 * versions cover cells apart, so each cell reads at most one.
 */
export type RememberedWall = { wall: FreeWall | null; cells: string[] };

/**
 * A stair cell's direction as players get it (5.2): up to the north, east,
 * south or west on squares, toward one of a hex's six sides on hexes
 * (`HexFacing`), or "." for no stair.
 */
export type StairDir = "n" | "e" | "s" | "w" | HexFacing | ".";

/**
 * What players see of a new scene (docs/design/design-v1-map-discovery.md 8.1):
 * Explore (fog and party vision on), Reveal by hand (fog on, party vision
 * off) and Everything (both off).
 */
export const SCENE_PRESETS = ["explore", "reveal", "all"] as const;
export type ScenePreset = (typeof SCENE_PRESETS)[number];

/**
 * The fields only a player's copy of a chunk carries
 * (docs/design/design-v1-map-discovery.md 5.2), which the stored-state schema
 * refuses in a stored chunk: `known`, the 256 cells the player holds as
 * base64 bits, `auto`, an automatic wall on each held north and west edge,
 * and `upDir`, the direction of each held stair cell, present only where
 * one is a stair.
 */
export type PlayerChunkFields = { known?: string; auto?: string; upDir?: string };

/** A chunk as a player's device holds it on a scene with fog on. */
export type PlayerChunk = BuildChunk & PlayerChunkFields;

/** Characters of a player chunk's `known`: 256 bits in base64. */
export const KNOWN_CHARS = 44;
/** Characters of a player chunk's `auto`: 512 bits, a north and a west edge per cell, in base64. */
export const AUTO_CHARS = 88;
/** Characters of a player chunk's `upDir`: one StairDir per cell. */
export const UP_DIR_CHARS = CHUNK_CELLS * CHUNK_CELLS;

/**
 * A turn's reminders by audience, as the log keeps its rings: the lines
 * every player read, each player's own copies, and the lines only the DM
 * read. Each audience keeps its own pairs under its own cap
 * (LIMITS.remindedShared, remindedPerPlayer and remindedDm).
 */
export type Reminded = {
  shared?: RemindedPairs;
  /** By player: the copies they read, the reminders only some players could. */
  players?: Record<MemberId, RemindedPairs>;
  dm?: RemindedPairs;
};

/** Each area's creatures it reminded about, by id, with the triggers as a mask: 1 enter, 2 turn start, 4 turn end. */
export type RemindedPairs = Record<TemplateId, Record<TokenId, number>>;

export type RoomMeta = {
  name: string;
  settings: RoomSettings;
  playerSceneId: SceneId | null;
  view: { follow: boolean; blackout: boolean };
};

export type DiagonalRule = "five" | "fiveTen" | "euclid";
export type AoeCoverage = "half" | "any" | "center";
export type AoeInclusion = "anyCell" | "center" | "majority";

/** A choice of players: none of them, all of them, or the ones listed. */
export type WhichPlayers = "none" | "all" | MemberId[];

/**
 * Which players may move tokens they do not own (features section 5): none
 * of them, all of them, or the ones listed. Either way only tokens they can
 * see and that are not locked. Rooms from before it had a switch, which
 * snapshot migration 3 to 4 turned into "all" or "none".
 */
export type MoveAnyToken = WhichPlayers;

/**
 * How a critical hit rolls its damage (docs/design/design-v1-dice.md, the critical
 * hit rules addendum), for every attack in the room: the dice rolled twice,
 * the 2024 rule, or one of the common table rules. The server applies it
 * when it rolls, so every result records the rule it was rolled under.
 */
export const CRIT_RULES = ["rollTwice", "maxPlusRoll", "doubleDice", "doubleTotal"] as const;
export type CritRule = (typeof CRIT_RULES)[number];

/**
 * Which creatures players see in the initiative order before each one's
 * first turn of the fight (docs/design/design-v1-combat-flow.md 11): only the
 * party's, those players play and characters the DM put in the party, those
 * and the ones with the Ally ring, or every one. A
 * creature joins their order when its turn comes and stays for the fight.
 */
export const ORDER_REVEALS = ["party", "allies", "all"] as const;
export type OrderReveal = (typeof ORDER_REVEALS)[number];

export type RoomSettings = {
  feetPerCell: number;
  diagonal: DiagonalRule;
  aoeCoverage: AoeCoverage;
  aoeInclusion: AoeInclusion;
  pcHpVisibleToParty: boolean;
  monstersDieAtZero: boolean;
  playersSeeAoeOfOthers: boolean;
  playersMoveAny: MoveAnyToken;
  /**
   * Players may make characters of their own and put their tokens on the
   * players' scene (shared/permissions.ts). Rooms from before it lack the
   * field, which reads as off.
   */
  playersCreateCharacters: boolean;
  playersApplyDamage: boolean;
  /**
   * Players may type the totals of the rolls they are asked for. Off, every
   * answer of theirs is rolled on the server, and the server refuses a
   * typed one (shared/permissions.ts). The DM's own rolls and totals are
   * unaffected. Rooms from before it lack the field, which reads as on, so
   * read it through `playersTypeTotals` (shared/permissions.ts).
   */
  playersTypeTotals?: boolean;
  skipDefeated: boolean;
  monsterInitScore: boolean;
  revealHiddenOnTurn: boolean;
  /**
   * Seconds each turn has before the tracker nudges whoever acts (features
   * section 10). It never ends a turn. 0 is off, the default, and rooms from
   * before it lack the field, which reads as off.
   */
  turnTimerSec: number;
  /**
   * Which players may draw (wave 5, docs/design/design-v1-dm-tools.md 3.9). A
   * permission rule, so stored drawings replay as they were made. Kept
   * rulers, pings and the laser stay allowed. Absent reads as "all", so
   * every room from before it keeps letting everyone draw.
   */
  playersDraw?: WhichPlayers;
  /**
   * Healing a dead creature, or setting its current HP above 0, brings it
   * back with that HP (docs/design/design-v1-combat-flow.md 3.4). Off follows the
   * rules as written, where only the DM's Revive does. Absent reads as on,
   * so rooms from before it bring back the dead too. Rules read it through
   * `healRevivesDead` (shared/migrate.ts), which keeps ops stored before op
   * version 5 on the rule they were applied under.
   */
  healRevives?: boolean;
  /**
   * How a critical hit rolls its damage. Absent reads as "rollTwice", the
   * 2024 rule, so every room from before it keeps rolling crits as it did.
   * Read it through `critRuleOf` (shared/dice/crit.ts).
   */
  critRule?: CritRule;
  /**
   * Which creatures players see in the initiative order before their turn.
   * Absent reads as "all", so every room from before it keeps showing the
   * whole order. Read it through `orderRevealOf` (shared/rules/initiative.ts).
   */
  playersSeeOrder?: OrderReveal;
  /**
   * The grid shape a new Battle mat or Map image starts with
   * (docs/design/design-v1-hex-grids.md HX-D19). Absent reads as squares, so every
   * room from before it keeps making square scenes. Only the new scene form
   * reads it: a `scene.create` without a shape makes squares, so replay
   * never depends on it.
   */
  newScenes?: GridShape;
  /**
   * What players see on a new scene by default (docs/design/design-v1-map-discovery.md
   * 8.2). New rooms start on Explore. Absent reads as each kind's default
   * from before it, so a room from before keeps making scenes as it did
   * until the DM picks one. Only the new scene form reads it: every
   * `scene.create` carries its own fields, so replay never depends on it.
   */
  newScenePlayers?: ScenePreset;
  /**
   * Players see what is playing (docs/design/design-v1-music.md 4.1): the
   * names of the music and background sounds playing now. Absent is off,
   * where players only hear them.
   */
  soundNames?: true;
  /**
   * Only DM devices play (docs/design/design-v1-sound-dm-only.md 8): players'
   * devices and table displays get nothing of the room's sound, and an
   * effect fired while it is on stays the DM's. Absent is off. The room
   * keeps it until the DM turns it off, through every backup and import.
   */
  soundDmOnly?: true;
  /**
   * Opportunity Attack notices (docs/design/design-v1-opportunity-attacks.md
   * 4): the DM and the mover are told when a creature's move in a fight
   * leaves an enemy's reach. Absent reads as on, and only `false` is
   * stored, so every room from before it has them. Read it through
   * `opportunityNoticesOn` (shared/rules/opportunity.ts).
   */
  opportunityNotices?: boolean;
};

/** The 2024 defaults. See design section 6 for what each one means. */
export const DEFAULT_SETTINGS: RoomSettings = {
  feetPerCell: 5,
  diagonal: "five",
  aoeCoverage: "half",
  aoeInclusion: "anyCell",
  pcHpVisibleToParty: true,
  monstersDieAtZero: true,
  playersSeeAoeOfOthers: true,
  playersMoveAny: "none",
  playersCreateCharacters: true,
  playersApplyDamage: false,
  playersTypeTotals: true,
  skipDefeated: true,
  monsterInitScore: false,
  revealHiddenOnTurn: true,
  turnTimerSec: 0,
  healRevives: true,
  critRule: "rollTwice",
  playersSeeOrder: "party",
};

/**
 * A person in the room. `kind` is only a label for the roster: authority
 * comes from the grant bound to each socket (design section 10.2), never from
 * this record, so a member marked "dm" here has no power by itself.
 */
export type Member = {
  id: MemberId;
  rev: number;
  name: string;
  color: string;
  kind: "dm" | "player";
  createdAt: string;
};

export type Scene = {
  id: SceneId;
  rev: number;
  name: string;
  order: number;
  /** Cells, at most 200 x 200. */
  bounds: { w: number; h: number };
  map?: SceneMap;
  grid: { show: boolean; color: string; opacity: number; lineWidth: number };
  background: string;
  fogEnabled: boolean;
  /** Bumped by every build op that can change walls or doors: the cache key for wall derivation (design 12). */
  wallsVersion: number;
  defaultView?: { x: number; y: number; zoom: number };
  /**
   * Which painted cells make automatic walls (AutoWalls). Absent reads as
   * "all", the rule every scene from before wave 3 was built under, so no
   * existing scene changes its walls.
   */
  autoWalls?: AutoWalls;
  /** DM only. The folder the Scenes panel files the scene under, absent for none. */
  folder?: string;
  /**
   * DM only. A `thumb` asset a DM device rendered for the Scenes panel. It is
   * bookkeeping like `wallsVersion`: undo guards leave it out and a restore
   * keeps the current one (shared/reducer/tx.ts).
   */
  thumb?: AssetId;
  /**
   * DM only. The images the map can switch between, the active one included,
   * at most LIMITS.phasesPerScene. `map` is always the active phase's image, so
   * everything that draws or projects the map reads `map` alone.
   */
  phases?: MapPhase[];
  /** DM only. The active phase, present exactly when `phases` is. */
  phaseId?: string;
  /** DM only. The grid every phase is aligned by, present exactly when `phases` is. */
  phaseGrid?: PhaseGrid;
  /**
   * Walls, doors and ledges stop players' moves (wave 4, section 4.1). A
   * permission rule, never a reducer one, so stored moves replay as they
   * were made. The DM's moves are never stopped. Absent reads as off, the
   * rule for every scene from before it. The client turns it on for new ones.
   */
  blockMovement?: boolean;
  /** Party vision and the scene's light level (section 4.3). Absent reads as off. */
  vision?: SceneVision;
  /**
   * DM only. The scene's grid came exact with its file, a Universal VTT
   * import's, and its walls stand in that grid's squares, so Find the grid
   * only offers what it finds there (docs/design/design-v1-grid-detect.md section
   * 6). Only `scene.create` sets it, and nothing clears it. A scene
   * imported before it existed lacks it, and a first grid line before the
   * image, which only the import makes, stands in for it.
   */
  gridFromFile?: true;
  /**
   * The scene's grid shape (docs/design/design-v1-hex-grids.md section 7). Absent
   * reads as squares, the shape of every scene from before hex grids. Rules
   * read it through `sceneGrid` (shared/rules/grid.ts).
   */
  gridShape?: GridShape;
  /**
   * The view a device that follows the scene shows here
   * (docs/design/design-v1-isometric-view.md 7). Absent reads as Top-down, the
   * view of every scene from before it, and "topDown" in a patch removes
   * it, so a scene set back is stored as it was.
   */
  suggestedView?: "isometric";
  /**
   * The scene's weather (docs/design/design-v1-weather.md 9.1), in its one
   * stored form (normalWeather). Absent reads as clear and calm, the weather
   * of every scene from before it, and null in a patch removes it.
   */
  weather?: SceneWeather;
  /**
   * DM only. The sound "Move the players here" and Play it start
   * (docs/design/design-v1-music.md 4.6). An empty one is silence. Absent
   * is no sound of its own, and null in a patch removes it.
   */
  sound?: SceneSound;
  /**
   * The scene's place among its scene's floors (docs/design/design-v1-floors.md
   * 9), on every floor of a scene with more than one and absent on a scene
   * with one. A player gets `{ level, name }` only, renumbered among the
   * floors they hold, and only while they hold two or more.
   */
  floor?: SceneFloor;
  /**
   * DM only, on the main floor alone: the creature numbers the party has
   * been given on the scene and all its floors (SceneNumbers). Absent reads
   * as none given.
   */
  numbers?: SceneNumbers;
};

/**
 * A floor of a scene with more than one (docs/design/design-v1-floors.md 9).
 * Each floor is a scene record with its own build, fog, tokens and
 * settings. Every floor's `name` (the record's) is the scene's, renamed
 * together, and `floor.name` names the floor.
 */
export type SceneFloor = {
  /**
   * DM only. The main floor, the one the scene was made with: it holds the
   * scene's place in the Scenes panel, its folder and its thumbnail. The
   * main floor's `of` is its own id. Absent on a player's copy, which
   * never learns which floor is main.
   */
  of?: SceneId;
  /** 0 the lowest. The reducer renumbers every floor on an add, a move and a removal, so levels run 0 to n - 1. */
  level: number;
  /** At most LIMITS.floorNameChars characters, unique among the scene's floors. */
  name: string;
  /** DM only. Feet above the floor below, 5 to 50 in 5 ft steps, 10 by default. Phase 2's climbs read it. */
  height?: number;
  /**
   * A player's copy only, never stored: no player sees this floor now, which
   * its player holds only through a creature of theirs the DM hid
   * (docs/design/design-v1-floors.md 8.3, FLRBUILD-PRIV-03). Their device
   * reads it for what every player sees there (rules/floors.ts unseenFloor),
   * since the copy carries no opened marks to tell it from a floor reached.
   */
  unseen?: true;
};

/**
 * One end of stairs, a ladder or an opening between two floors next to
 * each other in one scene (docs/design/design-v1-floors.md phase 2, phase
 * 4). Written and removed in pairs: each end lies on its own floor, on the
 * same squares as its pair unless stairs or a ladder lie on other squares
 * of the far floor (phase 4, 8.2), since floors line up from the top left.
 */
export type FloorLink = {
  id: FloorLinkId;
  rev: number;
  /** The floor this end lies on. */
  sceneId: SceneId;
  /** The floor just above or below, of the same scene. */
  to: SceneId;
  /** The other end. */
  pair: FloorLinkId;
  /** `w` and `h` 1 to LIMITS.floorLinkSide, the same on both ends. */
  rect: CellRect;
  kind: FloorLinkKind;
  /** Go up and Go down are off while it is set. Never on an opening. */
  locked?: true;
  /**
   * Stairs and ladders only, both ends alike (phase 4, 8.1): players get
   * nothing of either end, no key, count or id, while it is set.
   */
  hidden?: true;
  /** The hex shape `rect` was written under, absent for squares, held to both floors' shape as Trap.grid is. */
  grid?: GridShape;
  /**
   * DM only. Feet: the one ground height of `rect` on this end's floor,
   * fixed while the link exists (D-261109-106), so a climb's undo lands
   * where the creature stood.
   */
  ground: number;
  /**
   * DM only. The seq of the op that placed the pair, set by the reducer,
   * the same on both ends and never reused, so a climb's undo tells the
   * stairs it took from stairs placed again with the same ids.
   */
  made: number;
};

/**
 * An end as a player gets it (docs/design/design-v1-floors.md 4): no pair,
 * ground or seq, `to` only while the player holds that floor, and the way
 * it leads, worked out from the floors' levels. `rise` is the climb's
 * height in feet, which comes exactly with `to` (phase 3, 4.3), so a
 * player's ruler prices the climb as the DM's does.
 */
export type ProjectedFloorLink = Omit<FloorLink, "pair" | "to" | "ground" | "made" | "hidden"> & {
  to?: SceneId;
  dir: "up" | "down";
  rise?: number;
  /**
   * Stairs or a ladder whose far end lies on other squares (phase 4, 8.2):
   * the far end's offset in cells, sent only while the far end itself is
   * projected to the viewer (D-261119-008), so it never tells a fogged
   * end's place.
   */
  shift?: { dx: number; dy: number };
};

/**
 * What joins two floors (phase 4, 3): stairs and ladders, and an opening, a
 * hole in the upper floor onto the same squares of the floor just below.
 */
export type FloorLinkKind = "stairs" | "ladder" | "opening";

/**
 * Most riders a fall card names (D-261120-007): a group's most tokens
 * (LIMITS.groupTokens) less the creature that fell, so a card's width has a
 * bound. A hidden link can let a group pass that, and the creatures past
 * it get no row of the card's Apply.
 */
export const FALL_RIDERS_MOST = 19;

/**
 * A fall card (docs/design/design-v1-floors.md phase 4, 4.4), the DM's
 * alone: a creature fell `ft` feet through an opening from the floor
 * `from` to the floor `sceneId`, and waits on the DM's Apply, through the
 * group save page, or Dismiss. `riders` are the other creatures that fell
 * with it, in the order they landed: what rode on it and what they carried
 * (D-261120-007), so one card a root asks the fall's damage and Prone of
 * each. From change format 67 they also hold another token of a creature
 * the card names that fell in the same op, appended as it fell, so one
 * creature takes one fall a step. An Apply takes off the card the
 * creatures it settles, and the card stays for any other it names that
 * the room still holds, its first left standing in `tokenId`
 * (FLR4INT-ASTRA-05). A player's undo takes off it the creatures it moved
 * back whole, the same way. `made` is the seq of the op it fell in, which
 * orders the cards for eviction and the DM's toasts. No name is stored:
 * the desk reads each creature by its id.
 */
export type Fall = { id: FallId; rev: number; tokenId: TokenId; riders?: TokenId[]; sceneId: SceneId; from: SceneId; ft: number; made: number };

/**
 * One root's fall through an opening in one op (phase 4, 4.5), which the
 * reducer returns (Applied.falls) and a player's step keeps beside its
 * climb: the faller, the upper end by id, rev and `made` as it stood
 * before the op, the floors from and to, and the card that names its
 * fall, which from change format 67 another root's record of the op may
 * name too. `card` is only on a step's record: the part of the card an
 * undo took off, the whole card where it went, which the redo puts back.
 */
export type FallRecord = { tokenId: TokenId; linkId: FloorLinkId; rev: number; made: number; from: SceneId; to: SceneId; fallId: FallId; card?: Fall; shown?: ShownEnds };

/**
 * An end of stairs, a ladder or an opening as a climb or a fall took it, by
 * what its taker's player is shown of both ends (docs/design/design-v1-floors.md
 * phase 2, 8): the kind, this end's `rect` and its pair's, and the hex shape
 * they were written under. A record from op version 65 carries it, and a
 * player's undo or redo of the step is judged by it.
 */
export type ShownEnds = { kind: FloorLinkKind; rect: CellRect; pairRect: CellRect; grid?: GridShape };

/**
 * A hex grid's orientation (docs/design/design-v1-hex-grids.md 4.1): hex rows have
 * pointed tops and run straight across, hex columns have flat tops and run
 * straight down. Squares have no stored shape.
 */
export type GridShape = "hexRows" | "hexColumns";

/** How lit a scene is where no light reaches (section 4.3.2). */
export type LightLevel = "bright" | "dim" | "dark";

/**
 * Party vision (section 4.3): with `on`, players see only what the party's
 * creatures see, and remember what they explored. Turning it on turns the
 * scene's fog on too, since only fog remembers.
 *
 * `perPlayer` makes the scene a per-player one
 * (docs/design/design-v1-per-player-vision.md 6.1), whatever `on` says: each
 * player on the sight holder list (RoomState.holders) sees what the
 * creatures they own see and the shared sight, and remembers what they
 * explored in a layer of their own. Stored only while true, so a scene
 * from before it, and every whole-party scene, is as it was.
 *
 * `byClock` is Light's Time of day (docs/design/design-v1-calendar-c2c3.md
 * 6.1): the reducer rewrites `light` from the clock's current time on each
 * real change of the clock or of the scene's light settings, so sight and
 * the fan-out keep reading the stored level. Stored only while true. The
 * DM's alone, since it tells players a clock exists.
 */
export type SceneVision = { on: boolean; light: LightLevel; perPlayer?: true; byClock?: true };

/**
 * One entry of a per-player scene's sight holder list
 * (docs/design/design-v1-per-player-vision.md 6.1): a player who owned a seeing
 * creature there, `on` while they see and remember for themselves.
 */
export type SightHolder = { memberId: MemberId; on: boolean };

/**
 * DM only. A per-player scene's sight holder list, in the order players
 * joined it. At most LIMITS.sightHoldersPerScene entries are on. Only the
 * server's explore step adds entries, the DM's `vision.holders` turns them
 * on and off, and the fold back to Whole party, the scene's removal and a
 * member's removal take them away. Nothing a player explored changes it.
 */
export type SightHolders = { sceneId: SceneId; rev: number; entries: SightHolder[] };

/**
 * One tile of a sight holder's own explored layer
 * (docs/design/design-v1-per-player-vision.md 6.3), in the fog tile's shape, keyed
 * `"<sceneId>:<memberId>:<tx>,<ty>"` in RoomState.exploredBy. It holds
 * what that player's own creatures saw that neither the party's layer nor
 * the DM's fog revealed then. Only the server writes it, by `sys.explore`.
 */
export type ExploredTile = FogTile & { memberId: MemberId };

/**
 * Which painted cells make an automatic wall toward an unpainted neighbor
 * (docs/design/design-v1-maps-vision.md section 2.1):
 * - "all": every painted cell. Blank mats and every scene from before wave 3.
 * - "floor": only floor terrains (stone, wood, grass, dirt, cave), for scenes
 *   made from a map image, where the art is the floor and painted water or
 *   stairs are notes on it.
 * - "off": none. Universal VTT imports, which bring their own walls.
 */
export type AutoWalls = "all" | "floor" | "off";

/**
 * One image the map can wear. Its size is the asset's canonical size, which
 * the server fills in from the asset row, never the client.
 */
export type MapPhase = {
  id: string;
  name: string;
  assetId: AssetId;
  widthPx: number;
  heightPx: number;
  /** The light level switching to this phase gives the scene's vision, so Night can make it dark (wave 4). */
  light?: LightLevel;
  /** This phase's video, over its still (`assetId`) on the same rectangle. */
  video?: MapVideo;
};

/**
 * A video that plays over a map's still on the same rectangle
 * (docs/design/design-v1-animated-maps.md 9.1). The still stays the map's
 * `assetId`, so every reader of the map's pixels (grid search, thumbnails,
 * export, isometric) keeps working on an image, and only the Top-down board
 * draws the video. The client sends only `assetId`: the server overwrites
 * every other field from the asset row, as it fills a map's size.
 */
export type MapVideo = {
  assetId: AssetId;
} & VideoFacts;

/** The container a video asset is stored in, kept on its row as `media`. */
export type VideoContainer = "webm" | "mp4";

/** A clockwise turn a video's file asked for (docs/design/design-v1-video-turns.md 6.1). */
export type VideoTurn = 90 | 180 | 270;

/**
 * What the server's header check learns of a video (section 10). The asset
 * row keeps `container` as its `media` column and the rest, but the size, as
 * its `video` column.
 */
export type VideoFacts = {
  /**
   * The coded size, which the stored file now plays at in every browser, so
   * the phone cap and Media Capabilities read what a decoder handles
   * (D-261102-852). The size the picture is drawn at is shared/videoGeometry.ts
   * `drawnSize`.
   */
  widthPx: number;
  heightPx: number;
  container: VideoContainer;
  /** RFC 6381 codec strings, such as "vp09.00.40.08", and "opus" or "mp4a.40.2". `audio` is absent with no sound track, and a file has at most one. */
  video: string;
  audio?: string;
  /** The peak rate: the most frames in any one second of the file, counted over every frame. */
  fps: number;
  durationMs: number;
  kbps: number;
  /** The sound track's channels and sample rate, for Media Capabilities' audio configuration. Present exactly when `audio` is. */
  audioChannels?: number;
  audioHz?: number;
  /**
   * How the file showed its picture (D-261102-850): turned clockwise, then
   * mirrored left to right. The check rewrites the file plain, so the stored
   * file no longer says so and the app draws the turn itself.
   */
  turn?: VideoTurn;
  mirror?: true;
  /** The picture's width once its pixel shape applies, before the turn, when its pixels are not square. */
  displayWidthPx?: number;
};

/**
 * What the server's frame walk learns of a sound file
 * (docs/design/design-v1-music.md 7.1), kept on its asset row as the
 * `audio` column. `ms` is frames times 1152 over the rate, the length
 * every device schedules by.
 */
export type SoundFacts = {
  ms: number;
  channels: 1 | 2;
  kbps: number;
};

/**
 * The grid of a scene with phases, in the pixels of a reference image size
 * that is stored here, not read from any phase. Reordering, replacing or
 * removing phases never changes it, so each phase's grid is one
 * multiplication from it (shared/reducer/phases.ts).
 */
export type PhaseGrid = { refWidthPx: number; refHeightPx: number; cellPx: number; originPx: { x: number; y: number } };

/**
 * Where the map image sits. All pixel values are in the canonical space of
 * the asset's `full` variant, so every variant (the phone one included) is
 * stretched to the same world rectangle. See design section 5.
 */
export type SceneMap = {
  assetId: AssetId;
  widthPx: number;
  heightPx: number;
  cellPx: number;
  originPx: { x: number; y: number };
  /**
   * The shown phase's video, over this still. Every pixel value above stays
   * the still's, and the video is stretched to the same world rectangle.
   */
  video?: MapVideo;
};

export type TerrainId =
  | "stone"
  | "wood"
  | "grass"
  | "dirt"
  | "cave"
  | "water"
  | "difficult"
  | "rubble"
  | "pit"
  | "pillar"
  | "stairs";

export type EdgeFeature =
  | { kind: "wall" }
  /** Removes an automatic wall. */
  | { kind: "none" }
  | { kind: "door"; state: "open" | "closed" | "locked"; secret: boolean; discovered: boolean; cover?: DoorCover }
  | { kind: "window" };

/**
 * The wall a secret door on a grid edge looks like to players while it
 * stays hidden (docs/design/design-v1-maps-vision.md 2.1): an automatic wall
 * or a drawn one. Only a `build.edge` from DOOR_COVER_OP_VERSION
 * (shared/migrate.ts) writes it, on a square grid edge. The schemas refuse it on a free wall and in memory, and
 * players never receive it. A door from before has none and keeps the look
 * it had then.
 */
export type DoorCover = "auto" | "drawn";

/**
 * One 16x16-cell chunk of a scene's build, in scene coordinates.
 * Cell keys are `"x,y"`. Edge keys are `"x,y,n"` or `"x,y,w"`, the north or
 * west edge of cell (x, y).
 */
export type BuildChunk = {
  sceneId: SceneId;
  cx: number;
  cy: number;
  rev: number;
  cells: Record<string, TerrainId>;
  edges: Record<string, EdgeFeature>;
  /**
   * Walls, doors and windows off the grid lines (wave 3), such as a
   * Universal VTT import brings. Each lives in the chunk that holds its
   * midpoint. Absent when the chunk has none.
   */
  walls?: FreeWall[];
  /**
   * Each cell's ground height in feet (wave 4, section 4.2): base64 of
   * CHUNK_CELLS x CHUNK_CELLS little-endian 16-bit signed integers, row-major
   * over the chunk's cells, HEIGHTS_CHARS long. Absent when every cell is at
   * 0. shared/heightCodec.ts reads and writes it.
   */
  heights?: string;
  /**
   * Stair marks (wave 4): one StairMark per cell, row-major over the
   * chunk's cells, STAIRS_CHARS long. A mark makes the cell a stair without
   * painting any terrain, so a stair can be drawn over a map image. Absent
   * when the chunk has none.
   */
  up?: string;
  /**
   * Difficult ground marks (docs/design/design-v1-movement.md 6.3): one character
   * per cell, row-major over the chunk's cells, ROUGH_CHARS long, "." none
   * and "d" difficult ground. A mark paints over whatever is under it,
   * floor or map art, without changing the cell's terrain. Absent when the
   * chunk has none.
   */
  rough?: string;
  /**
   * The hex shape its grid-keyed content (cells, edges, heights, `up` and
   * `rough`) was written under, absent for squares (docs/design/design-v1-hex-grids.md
   * HX-D14). Free walls are in world units and carry none.
   */
  grid?: GridShape;
};

/**
 * One cell's stair mark: "." not a stair, "a" a stair pointing up by the
 * rule (toward its one higher neighbor, rules/heights.ts), or "n", "e", "s"
 * or "w", a stair pointing up that way. On a hex scene a stair points up
 * toward one of its hex's six sides instead (`HexFacing`), and its chunk
 * holds no compass letter.
 */
export type StairMark = "." | "a" | "n" | "e" | "s" | "w" | HexFacing;
/**
 * A hex stair's facing (docs/design/design-v1-hex-grids.md H3): "0" to "5", the
 * index of the neighbor it points up toward in rules/hex.ts hexNeighbors'
 * order, clockwise from east on hex rows and so counterclockwise from
 * south on hex columns, the mirror every rule with a handedness reads.
 */
export type HexFacing = "0" | "1" | "2" | "3" | "4" | "5";
/** A stair's direction as a build op sets it: by the rule or by hand. */
export type StairDirection = Exclude<StairMark, ".">;

/** Characters of a chunk's `heights`: 512 bytes in base64. */
export const HEIGHTS_CHARS = 684;
/** Characters of a chunk's `up`: one per cell. */
export const STAIRS_CHARS = CHUNK_CELLS * CHUNK_CELLS;
/** Characters of a chunk's `rough`: one per cell. */
export const ROUGH_CHARS = CHUNK_CELLS * CHUNK_CELLS;
/** The lowest and highest ground a cell can be painted to, in whole feet. */
export const MIN_HEIGHT_FT = -100;
export const MAX_HEIGHT_FT = 200;

/** A wall, door or window: what an edge or a free wall can carry. */
export type WallFeature = Exclude<EdgeFeature, { kind: "none" }>;

/**
 * A wall segment that need not lie on a grid line. Its ends are in cells,
 * each coordinate a multiple of FREE_WALL_LATTICE, within the scene, and it
 * is at most MAX_FREE_WALL_CELLS long. `id` is FREE_WALL_ID_LENGTH random
 * characters, unique within its chunk, and never says what the wall is or
 * where it came from. Ops name a free wall by its chunk and id.
 */
export type FreeWall = { id: string; a: [number, number]; b: [number, number]; f: WallFeature };

/** Free wall and free light coordinates are multiples of 1 / FREE_WALL_LATTICE cell. */
export const FREE_WALL_LATTICE = 64;
/** The longest free wall, in cells, so one reaches at most 4 cells past its chunk. */
export const MAX_FREE_WALL_CELLS = 8;
/** Characters in a free wall's id. */
export const FREE_WALL_ID_LENGTH = 12;

export type Label = {
  id: LabelId;
  rev: number;
  sceneId: SceneId;
  x: number;
  y: number;
  text: string;
  size: number;
};

/**
 * What a stamp draws: a shipped picture by its key (public/stamps/<key>.webp,
 * a slug, never a path), or a `token` asset from the room's library. A key
 * the client does not know draws as a dashed box.
 */
export type StampArt = { key: string } | { assetId: AssetId };

/**
 * A picture placed on the map's board layer (wave 3): a tree, a table, a
 * chest. Drawn below walls, labels and tokens. Players get it unless it is
 * DM only or fully under fog, as labels are (shared/project.ts).
 */
export type Stamp = {
  id: StampId;
  rev: number;
  sceneId: SceneId;
  art: StampArt;
  /** The center, in cells. */
  x: number;
  y: number;
  /** Cells, STAMP_MIN_CELLS to STAMP_MAX_CELLS. */
  w: number;
  h: number;
  /** Degrees, clockwise from east. */
  rotation: number;
  /** A color multiplied into the art. */
  tint?: string;
  flip?: boolean;
  /** Drawing order on the scene: higher draws on top. */
  z: number;
  visibility: "all" | "dm";
};

export const STAMP_MIN_CELLS = 0.25;
export const STAMP_MAX_CELLS = 20;

/**
 * A light source on a scene (wave 3 stores them, wave 4 lights with them).
 * DM only in every wave: players see only its effect. Radii in feet follow
 * the SRD's wording, "Bright Light in a 20-foot radius and Dim Light for an
 * additional 20 feet" being `{ bright: 20, dim: 20 }`. The position is on
 * the FREE_WALL_LATTICE, as free walls are, so a test of whether it sits on
 * a wall stays exact.
 */
export type Light = {
  id: LightId;
  rev: number;
  sceneId: SceneId;
  /** Cells. */
  x: number;
  y: number;
  /** Feet, at most MAX_LIGHT_FT: the bright radius. */
  bright: number;
  /** Feet, at most MAX_LIGHT_FT: dim light this far beyond the bright radius. */
  dim: number;
  /** Stored, not drawn in v1. */
  color?: string;
  on: boolean;
  /** Walls cast shadows from it (Universal VTT "shadows"). */
  walls: boolean;
  label?: string;
};

/** The SRD's largest light, Daylight, is 60 ft bright and 60 ft dim beyond, so each radius stops at 120. */
export const MAX_LIGHT_FT = 120;

/**
 * One 16x16-cell tile of committed fog: 64 x 64 sub-cells, row-major, one bit
 * each, 1 = revealed, as base64. A tile that is entirely fogged is absent.
 */
export type FogTile = {
  sceneId: SceneId;
  tx: number;
  ty: number;
  rev: number;
  bits: string;
};

/**
 * One 16x16-cell tile of what the party sees (section 4.3.4), derived on the
 * server and never stored: `b` holds 2 bits per sub-cell in row order as
 * base64 (0 not seen, 1 grey, 2 dim, 3 bright), and `f` a tile all at one
 * level. Only tiles with a level above 0 exist. Projections carry them in a
 * `sight` map keyed `"<sceneId>:<tx>,<ty>"` (ProjectedState), the client
 * keeps them in its confirmed state, and shared/rules/vision.ts encodes them.
 */
export type SightTile = { b: string } | { f: 1 | 2 | 3 };

export type FogShape =
  | { kind: "rect"; x: number; y: number; w: number; h: number }
  /** Flat `[x0, y0, x1, y1, ...]`, at most 200 vertices. */
  | { kind: "poly"; points: number[] }
  /** A brush stroke, simplified, at most 500 points. */
  | { kind: "stroke"; points: number[]; width: number }
  /** `"x,y"` cell keys, at most 2,000. Used by "reveal room". */
  | { kind: "cells"; cells: string[] }
  | { kind: "all" };

export type FogOp = { id: string; mode: "reveal" | "hide"; shape: FogShape };

/**
 * `grid` is the hex shape its `cells` shapes were written under, absent for
 * squares and for a draft of world shapes only (docs/design/design-v1-hex-grids.md HX-D14).
 */
export type FogDraft = { sceneId: SceneId; rev: number; ops: FogOp[]; grid?: GridShape };

export type CreatureSize = "tiny" | "small" | "medium" | "large" | "huge" | "gargantuan" | "custom";

/** Footprint side in cells per size. `custom` uses the token's own w and h. */
export const SIZE_CELLS: Record<Exclude<CreatureSize, "custom">, number> = {
  tiny: 0.5,
  small: 1,
  medium: 1,
  large: 2,
  huge: 3,
  gargantuan: 4,
};

export type TokenKind = "pc" | "npc" | "monster" | "object";
export type HpVisibility = "hidden" | "label" | "bar" | "exact";

/** A 3D model drawn once into 8 views on one sheet (docs/design/design-v1-token-models.md). */
export type ModelRef = {
  /** An asset of kind `model`: 4 by 2 square frames, frame i the model turned 45 i degrees clockwise from facing the camera. */
  assetId: AssetId;
  /** A frame's side in footprint sides, 0.25 to 4. */
  side: number;
  /** The anchor, the footprint's center at its base, down the frame from its top, 0 to 1. Across, it is the middle. */
  anchorY: number;
  /** Each frame's drawn part, [x0, y0, x1, y1] in whole hundredths of the frame, 0 to 100: presses, outlines, culling and decor. */
  boxes: [number, number, number, number][];
};

/**
 * An image from the room's library as a token wears it: an asset of kind
 * `token` and the crop that fits it to the token's circle or square (design
 * 11.4), with the 3D model that stands in its place in Isometric when one
 * was added to it.
 */
export type AssetImage = { assetId: AssetId; crop: { cx: number; cy: number; zoom: number }; model?: ModelRef };

/**
 * A shipped game-icons.net icon on a colored disk (wave 5,
 * docs/design/design-v1-dm-tools.md 3.12). The icon names no asset, so it
 * needs no upload and no asset check, though a model added to it names its
 * sheet. The glyph's color is worked out from `color` on the device, never
 * stored.
 */
export type IconImage = { icon: IconKey; color: string; model?: ModelRef };

/**
 * An image as a token, a character's portrait or a monster's default
 * wears it: an uploaded asset or a shipped icon. shared/imageRef.ts reads
 * either. A model rides on the picture it was added to
 * (docs/design/design-v1-token-models.md 3.4, D-261127-169), so it goes
 * wherever that picture goes and reaches only those who receive the
 * picture: a disguise's true face keeps its model among the other images,
 * which only the DM and the token's owners receive.
 */
export type ImageRef = AssetImage | IconImage;

export type Token = {
  id: TokenId;
  rev: number;
  sceneId: SceneId;
  kind: TokenKind;
  name: string;
  publicName?: string;
  nameHidden: boolean;
  image?: ImageRef;
  size: CreatureSize;
  /** Cells, only for `custom`, 0.5 to 20. */
  w?: number;
  h?: number;
  x: number;
  y: number;
  /** Feet. Can be negative. */
  elevation: number;
  /** Feet. Defaults to the footprint side. */
  height?: number;
  rotation: number;
  disposition: "ally" | "neutral" | "hostile";
  visibility: "all" | "dm";
  /** Set by the DM: shown to players even under fog. */
  fogExempt: boolean;
  /**
   * Set when a hidden combatant is revealed on its turn, cleared when its fight ends. It no longer lifts the creature
   * above the fog or out of the sight rules (design 13.4). Only the seen marks of ops stored before op version 4 read it.
   */
  fogExemptAuto: boolean;
  locked: boolean;
  layer: "object" | "token";
  ownerIds: MemberId[];
  actor: { ref: CharacterId } | { inline: Actor };
  hpVisibility: HpVisibility;
  /**
   * The creature's number among others of its shown name ("Goblin 3"),
   * given when the party first holds it beside another of that name
   * (shared/numbering.ts). It counts only beside a `met` that makes the
   * creature a member of its name's group on its scene, and a number alone
   * means nothing.
   */
  number?: number;
  /** DM only: the id of the number group the creature was met in (shared/numbering.ts memberOf). */
  met?: number;
  /**
   * DM only: the kind goes by whose the token's character is, an NPC's while
   * it is the DM's own and a player character's while it is the party's
   * (shared/reducer/room.ts kindFollows). Set on an NPC made to play the
   * DM's own character and on a copy of one that has it, and gone once the
   * DM picks a kind.
   */
  kindFollows?: true;
  /**
   * The token's note for everyone: every player who can see the token reads
   * it. Its note for the DM alone is its actor's `dmNotes`, which never
   * reaches a player (design 7.3).
   */
  notes?: string;
  /**
   * Other images the token can wear, such as a druid's Wild Shape forms or
   * a disguise, at most MAX_ALT_IMAGES. Swapping trades one with `image` in
   * a single update. Only the DM and the token's owners receive them, since
   * a disguised creature's true face is in this list (design 7.3).
   */
  altImages?: ImageRef[];
  /**
   * Distances in feet to draw rings at around the token, such as a bow's
   * 80/320 (features section 4). Shown to everyone who sees the token.
   */
  rangeRings?: number[];
  /**
   * Where the creature went on its turn (features section 4): one stop per
   * drop, so the table can see which squares it crossed and how far it has
   * moved. Only the active creature's moves on its own turn add to it. From
   * op version 65 the turn's end takes it off (shared/migrate.ts
   * walksEndWithTurn). Before then the turn passing wrote no token, so a
   * path from an earlier turn may still be here, and counts as empty
   * (shared/rules/path.ts) until a move replaces it or a turn ends.
   */
  path?: TokenPath;
  /**
   * Stopped squeezed in a narrow opening (wave 4, section 4.1): every rule
   * that reads its footprint uses the squeezed one, one size smaller on each
   * side of at least 2 cells, while the map draws it full size. Part of its
   * pose. A move sets it only with the flag, any other move clears it, and so
   * does an edit of its size, scene or position.
   */
  squeeze?: true;
  /**
   * Where in its box the token is drawn, after a drop between squares
   * (docs/design/design-v1-snap-off.md 5.1): whole eighths of a square off
   * its stored spot, each -3 to 3 (-1 to 1 for a token that snaps to half
   * squares), never both 0. Drawing alone reads it. Every rule, route,
   * check and projection test reads the stored spot, which stays on the
   * grid, so the rules box is always the box the token would snap to from
   * where it is drawn. Valid only on a square scene, on an unsqueezed token
   * standing on its own snapped spot (rules/nudge.ts nudgeValid), and every
   * op ends with a pass that drops one that is not. Part of its pose.
   */
  nudge?: { x: number; y: number };
  /** A light the creature carries, at its eye (section 4.3.8). The DM and its owners set it, and only they receive it. */
  light?: TokenLight;
  /** DM only: a creature the DM runs that lends the party its sight and is always shown to players (section 4.3.2). */
  partyVision?: boolean;
  /**
   * A creature or effect a character brings (docs/design/design-v1-combat-flow.md
   * 3.6): a familiar, a summon, a spell's weapon. Its owners are always its
   * character's owners, and it is never a PC. It reads a number only while
   * no player plays its character (docs/design/design-v1-creature-numbers.md
   * 1). Players other than its owners get it only while the token is the
   * party's.
   */
  companion?: Companion;
  /**
   * The token this one is attached to, its holder (docs/design/design-v1-attach.md
   * 5.1): a rider on a mount, a familiar on a shoulder, a torch in a hand,
   * a grappled creature dragged beside. Stored on the carried token, so a
   * holder's own data never says what it carries. Players get it only
   * while they get the holder.
   */
  attached?: TokenLink;
};

/**
 * How a token is attached, fixed when it is attached and never worked out
 * again (docs/design/design-v1-attach.md 5.1): a `ride`, a `perch` and a `carry`
 * sit inside the holder's footprint and take its elevation, and a `drag`
 * walks beside it within 5 ft.
 */
export type AttachKind = "ride" | "perch" | "carry" | "drag";

/** A link to a holder. `steer` marks a controlled ride, whose mount moves and acts on its rider's turn (7.1). */
export type TokenLink = { to: TokenId; kind: AttachKind; steer?: true };

/** Whose turn a companion acts on (docs/design/design-v1-combat-flow.md 3.6.2): its own row, its character's turn listed under it, or its character's turn and not listed. */
export type CompanionTurn = "own" | "shared" | "none";

/**
 * A token's link to its character. `reactionUsed` is a `shared`
 * companion's own Reaction, present only while spent: its character's turn
 * starting clears it, and Previous sets it again.
 */
export type Companion = { of: CharacterId; turn: CompanionTurn; reactionUsed?: true };

/** A carried light in feet, as the SRD words it: bright within `bright`, dim for `dim` beyond it, each at most MAX_LIGHT_FT. */
export type TokenLight = { bright: number; dim: number };

/**
 * One turn's movement on the floor the creature stands on, as stops in the
 * order the creature reached them. The first is where its moves on this
 * floor began: where the turn began, or where it landed on this floor.
 * Each later stop ends a leg, the straight line from the stop before it, so
 * a later rule (walls blocking a move) can judge each leg on its own.
 */
export type TokenPath = {
  /** The turn these moves belong to: its `TurnStart.seq`. */
  turn: number;
  /**
   * What the turn took on floors the creature has left
   * (docs/design/design-v1-floors.md 5), absent before its first change of
   * floor. Owners get it whole, other players `seenDiag` alone.
   */
  prior?: PathPrior;
  stops: PathStop[];
};

/**
 * The legs of a turn before its creature's last change of floor, summed
 * (docs/design/design-v1-floors.md 5.3): stored whole, each total this
 * floor's legs then add to.
 */
export type PathPrior = {
  /** Feet walked. */
  moved?: number;
  /** Feet taken off the creature's speed. */
  cost?: number;
  /** The 5-10-5 diagonals counted, as PathStop.diag, so the next leg's count runs on. */
  diag?: [number, number];
  /** The diagonals players who do not own it could count, as the server's public counters read them. */
  seenDiag: [number, number];
};

export type PathStop = {
  x: number;
  y: number;
  /** Feet. */
  elevation: number;
  /**
   * The leg that ends here does not count against the creature's speed:
   * a shove, Misty Step or a teleport. It is drawn faint and left out of
   * the distance moved.
   */
  uncounted?: true;
  /**
   * Players who do not own the token could see it here then, by the rule
   * of `TurnStart.seen`. They get only such stops, and never the mark
   * (design 7.3).
   */
  seen?: true;
  /**
   * DM only. On a per-player scene, the sight holders who do not own the
   * token and could see it here then, sorted, perhaps none
   * (docs/design/design-v1-per-player-vision.md 6.5). A stop with `seen` holds no
   * list, since every player saw it.
   */
  seenBy?: MemberId[];
  /**
   * The leg that ends here is two or more legs joined when the path was
   * full, through a stop those players could not see. Its `uncounted` mark
   * stays the DM's and the owners', as it was while the stop between was
   * there (rules/path.ts).
   */
  joinedUnseen?: true;
  /**
   * The footprint in cells the creature had when the stop was made, and
   * whether it was squeezed, where that differs from its footprint now: a
   * resize on its turn, or a move into or out of a squeeze, writes the old
   * one here on every earlier stop that holds none
   * (docs/design/design-v1-token-window.md 8.7). A stop without it was made with
   * the token's footprint now. So each leg is measured and drawn as it was
   * made, and no later change of the footprint changes the feet moved
   * before it.
   */
  footprint?: { w: number; h: number; squeeze?: true };
  /**
   * Display only (docs/design/design-v1-movement.md 6.2): the corners of the walk
   * between the stop before and this one, flat x, y in cells, when the leg
   * bent around walls or terrain. Accounting never reads it.
   */
  via?: number[];
  /** Feet walked on the leg: its length under the room's rule, no extras. Written for every leg since op version 13. */
  moved?: number;
  /** Feet the leg took off the creature's speed: difficult terrain, swimming and crawling counted. */
  cost?: number;
  /** The 5-10-5 diagonals the leg took, horizontal and vertical, in squares, so the next leg's count runs on. Absent when none. */
  diag?: [number, number];
  /**
   * Players who do not own the token saw every spot of the leg, before and
   * after the move (7.2). In players' copies, the leg was seen whole: both
   * its ends seen too, and not joined across an unseen stop.
   */
  routeSeen?: true;
  /**
   * DM only, always with `uncounted`: the leg is one its holder's move took
   * it along (docs/design/design-v1-attach.md 7.2), drawn on the holder's trail
   * instead. "Last move uses no Speed" pressed on it counts it and drops the mark.
   */
  carried?: true;
};

export type LifeState = "alive" | "dying" | "stable" | "dead";

export type Actor = {
  hp: { cur: number; max: number; temp: number };
  life: LifeState;
  ac: number;
  speeds: { walk: number; fly?: number; swim?: number; climb?: number; burrow?: number; hover?: boolean };
  initBonus: number;
  /** 10 + DEX modifier, used when `monsterInitScore` is on. */
  initScore?: number;
  passivePerception: number;
  senses: string;
  creatureType?: string;
  cr?: string;
  xp?: number;
  srdId?: string;
  /**
   * DM only, in every projection, owners included: the room's own monster
   * the token was placed from, whose full stat block the DM reads on the
   * token (wave 5, docs/design/design-v1-dm-tools.md 3.6). Absent for SRD monsters,
   * which keep `srdId`, and in rooms from before it.
   */
  monsterId?: MonsterId;
  /**
   * One of its character's companion stat blocks, on a companion's own
   * actor only (docs/design/design-v1-companion-stat-blocks.md 3.2). An actor
   * links at most one block: `srdId`, `monsterId` or this. Its owners
   * receive it, other players never. A link to a block deleted since reads
   * as deleted until someone attaches another or detaches.
   */
  blockId?: CompanionBlockId;
  /**
   * On a character's own actor only, with `srdId`: the SRD creature is the
   * character's Wild Shape (docs/design/design-v1-pc-stats.md 3.6), so its rolls
   * take the creature's Strength, Dexterity and Constitution and keep the
   * character's own Intelligence, Wisdom, Charisma and proficiencies. An
   * `srdId` without it is another shape, such as Polymorph, which takes
   * every number of the creature.
   */
  wildShape?: true;
  /**
   * On a token's own actor only: the DM placed it in its lair, or last put
   * its row in or out of its lair (docs/design/design-v1-combat-controls.md
   * 13.4). A fight it joins later starts its row with In lair on, which its
   * counts alone cannot say for a block with lair actions alone. DM only,
   * in every projection, owners included, as `monsterId` is. Absent in
   * rooms from before op version 39.
   */
  inLair?: true;
  /**
   * On a character's own actor only, while it is in a shape: its own AC and
   * speeds from before the shape, which the creature's replace while it
   * lasts (W7B-P-9). The reducer keeps it: the patch that takes a shape
   * stores it, and the one that ends the shape puts them back. `shapeTemp`
   * marks the temporary HP pool as the one a shape other than Wild Shape
   * gave, such as Polymorph's, which goes when the shape ends. Any other
   * source that sets the pool takes the mark away, so End the shape never
   * takes temporary HP that came from elsewhere (W7-SOL-06).
   */
  unshaped?: { ac: number; speeds: Actor["speeds"]; shapeTemp?: true };
  /** https only, at most 500 characters. */
  sheetUrl?: string;
  effects: Effect[];
  deathSaves: { ok: number; fail: number };
  legendary?: { actionsMax: number; actionsUsed: number; resistMax: number; resistUsed: number };
  /**
   * The creature's spent abilities (docs/design/design-v1-combat-controls.md 2.2),
   * by the ability's key in its stat block, at most `LIMITS.usesPerActor`.
   * Each mark keeps the ability's name, so it reads and can be given back
   * without the block. Absent when none. Its owners receive it, other
   * players never, as for `hurt` and `turnRecord`.
   */
  uses?: Record<UseKey, UseMark>;
  /**
   * The damage types it took since its turn record's start, each once
   * (3.4), for the Regeneration card's advisory note. Absent when none.
   * Only type names, never anything counted from the log.
   */
  hurt?: DamageType[];
  /** What its last turn start stamped on it (2.3): the turn it belongs to, the prompts due then and how each was settled. */
  turnRecord?: TurnRecord;
  notes: string;
  dmNotes: string;
};

/**
 * An ability's key in its stat block (shared/dice/named.ts entryKeys):
 * `section:slug`, 1 to 64 characters, the same on every device that reads
 * the block.
 */
export type UseKey = string;

/**
 * A spent ability (docs/design/design-v1-combat-controls.md 2.2). `recharge` comes
 * back on a roll of `min` or more at a turn start, or on any rest. `rest`
 * comes back on a Short or Long Rest. `day` counts its X uses in `used`, of
 * `max` 1 to 9, back on a Long Rest, or a Short Rest too with `short`.
 * `turn` is a once-per-turn legendary action, gone at its creature's next
 * turn start. Every kind but `day` has `max` 1. `name` is the ability as
 * printed, 1 to 120 characters.
 */
export type UseMark = {
  kind: "recharge" | "rest" | "day" | "turn";
  name: string;
  used: number;
  max: number;
  min?: number;
  short?: true;
};

/**
 * A prompt of a turn (2.3): Regeneration, a death save, or one recharge
 * roll, `recharge:` and the ability's key.
 */
export type PromptKey = "regeneration" | "deathSave" | `recharge:${UseKey}`;

/**
 * What a creature's turn start stamped on it (docs/design/design-v1-combat-controls.md
 * 2.3), so every device, a reload and a late join show the same prompt
 * cards with the same results. `id` is the seq of the op that started the
 * turn, which names it and no other, since seqs only grow. Its cards show
 * only while `entryId` acts in `round`. `hp` and `life` are the creature's
 * at the start, `took` the damage types of the window the start closed
 * (`Actor.hurt` then), and `due` the keys of its recharge marks then, at
 * most `LIMITS.dueUses`. Each prompt is settled once, in `settled`, with
 * its result.
 */
export type TurnRecord = {
  id: number;
  entryId: EntryId;
  round: number;
  hp: number;
  life: LifeState;
  took?: DamageType[];
  due?: UseKey[];
  settled?: Partial<Record<PromptKey, Settled>>;
};

/**
 * How a prompt was settled: `done` by its roll or its Apply, with the roll's
 * total or the heal's amount, or `skipped`. A death save keeps its outcome
 * by the rules (dice/roll.ts naturalOf), and a recharge roll whether the
 * ability is ready again.
 */
export type Settled = {
  state: "done" | "skipped";
  total?: number;
  outcome?: "success" | "failure" | "twoFailures" | "regain" | "ready" | "used";
};

/**
 * A class resource a character's player tracks
 * (docs/design/design-v1-combat-controls.md 7): Rage, Focus Points and the like.
 * `id` is a plain id, `name` 1 to `LIMITS.resourceNameChars` on one line.
 * `max` is 1 to 99, a pool's to `LIMITS.resourcePoolMax`, and `used` 0 to
 * `max`. `shortOne` gives one back on a Short Rest and all on a Long Rest.
 * A `pool` spends an amount. `preset` names its Appendix A preset, `level`
 * the class level its counts were read at, `atLevel` the character's level
 * when it was added or updated, and `edited` marks a count typed by hand,
 * which an update keeps.
 */
export type ClassResource = {
  id: string;
  name: string;
  max: number;
  used: number;
  reset: "long" | "short" | "shortOne";
  pool?: true;
  preset?: string;
  level?: number;
  atLevel?: number;
  edited?: true;
};

/**
 * What one turn start replaced for one participant (2.3, 3.3), so Previous
 * puts it back: the record it replaced (null when it had none, so Previous
 * removes the new one), the `turn` marks it removed, whole with their
 * names, and the legendary actions it refilled for a participant other than
 * the landing row's creature, whose stay in `EncounterSnapshot.legendary`.
 * `link` is the stat block the participant's marks were keyed by then
 * (`srd:`, `wild:`, `monster:` or `block:` and its id), so Previous skips
 * one relinked since, whose keys name another block.
 */
export type TurnUses = {
  holderId: TokenId | CharacterId;
  record?: TurnRecord | null;
  marks?: Record<UseKey, UseMark>;
  actionsUsed?: number;
  link?: string;
};

export type Character = {
  id: CharacterId;
  rev: number;
  ownerIds: MemberId[];
  name: string;
  size: CreatureSize;
  defaultImage?: ImageRef;
  actor: Actor;
  /**
   * The DM's mark that the character is in the party before a player plays
   * it (docs/design/design-v1-prepared-party.md 5): its tokens then count for
   * the party as a played character's do (shared/players.ts `partyMarked`).
   * It is no ownership and grants nobody its sheet, whispers or rolls. Every
   * projection carries it. Absent is unmarked, as in rooms from before it.
   */
  party?: true;
  /**
   * The newest log line of the room when it took the DM's characters
   * upgrade (shared/dmCharacters.ts): a line up to this number that names
   * the character and no token is its players' and the DM's. Written by the
   * upgrade alone, DM only, and absent on every character made since.
   */
  linesFrom?: number;
  /**
   * The character's level, 1 to 20, which the encounter builder's XP budget
   * reads (features section 10). Absent until the DM or the character's
   * player sets it, and in rooms from before it.
   */
  level?: number;
  /**
   * The character's stat block (docs/design/design-v1-pc-stats.md 3.2), which the
   * DM and its players read and edit. Absent until someone adds one, and in
   * rooms from before it. While it is there the actor's `initBonus` and
   * `passivePerception` follow it.
   */
  stats?: PcStats;
  /**
   * A Druid's known forms for Wild Shape (docs/design/design-v1-known-forms.md 3.1):
   * SRD ids, 1 to MAX_KNOWN_FORMS, each once, in the order chosen. On the
   * character, not its stat block, since a druid with no block still takes
   * shapes. Absent is none, never an empty list, and rooms from before it
   * have none.
   */
  knownForms?: string[];
  /**
   * What the last D&D Beyond sync read (docs/design/design-v1-resync.md 2.1), so
   * a re-sync tells a change made here from one made there. Absent until a
   * sync writes one, in rooms from before it, and once the block is removed.
   */
  ddbSync?: DdbSync;
  /**
   * The character's class resources (docs/design/design-v1-combat-controls.md 7),
   * at most `LIMITS.resourcesPerCharacter`, in the order added. Absent is
   * none. Its players and the DM read them, other players never.
   */
  resources?: ClassResource[];
  /**
   * When its last Long Rest ended by the room's clock (docs/design/design-v1-calendar.md
   * 4.5), DM only: every player projection drops it, the character's owners
   * included. Written by `actor.rest` while a clock runs, never by a client
   * patch. Absent until then, and in rooms from before it.
   */
  longRest?: LongRestStamp;
  /**
   * The character's classes and class levels (docs/design/design-v1-slots.md 5),
   * from which shared/rules/spellSlots.ts counts its spell slots, Pact Magic
   * slots and Hit Point Dice. At most `MAX_CLASSES` (12) entries,
   * each SRD class once, levels 1 to 20 adding up to at most 20. Absent is
   * none, never an empty list. Its players and the DM read them, other
   * players never.
   */
  classes?: ClassLevel[];
  /**
   * What the character has spent of the counts its classes give, in the one
   * normal form `spentWithin` writes. Written only by use, roll and rest ops
   * and a re-sync's Undo, never typed. Absent while nothing is spent.
   */
  spent?: Spent;
  /**
   * Moved by every rest and every use that changes the character from change
   * format 68 (`usesStamped`), so a re-sync's Undo can tell a rest or a use
   * since its Apply even where every count reads the same. A whole number
   * from 0, absent before the first. Its players and the DM read it.
   */
  useRev?: number;
};

/** A Hit Point Die's size. */
export const HIT_DIE_SIZES = [12, 10, 8, 6] as const;
export type HitDieSize = (typeof HIT_DIE_SIZES)[number];

/**
 * One of a character's classes and its level, 1 to 20. `third` marks a
 * Fighter or Rogue whose subclass casts spells, by the one-third caster
 * table, which is not in SRD 5.2.1. An Other class (`other`) counts toward
 * the level and the Hit Point Dice by its `die`, never spell slots.
 */
export type ClassLevel = { id: ClassId; level: number; third?: true } | { id: "other"; level: number; die: HitDieSize };

/**
 * A character's spent counts (docs/design/design-v1-slots.md 5): `slots` the
 * nine spell slot levels' counts, present while one is above 0, `pact` the
 * Pact Magic slots, and `dice` each die size's, only above 0 and in d12,
 * d10, d8, d6 order.
 */
export type Spent = { slots?: number[]; pact?: number; dice?: { d12?: number; d10?: number; d8?: number; d6?: number } };

/**
 * A character's record of its last D&D Beyond sync (docs/design/design-v1-resync.md
 * 2.1). Every hash is 12 hex digits of `hash128`, so a roll's id or name in
 * any script costs the same few bytes, and the record stays small enough to
 * ride on the character, which every HP change sends whole.
 */
export type DdbSync = {
  /** When the sync was applied: the time of the op that wrote it. */
  at: string;
  /** The D&D Beyond character number it read, 1 to 12 digits. */
  from?: string;
  /** What D&D Beyond said at that sync, for each field it read. */
  base: DdbBase;
  /**
   * One entry per synced roll in the block, keyed by the hash of the roll's
   * id. `k` is D&D Beyond's kind (`w`, `s` or `o`), a colon and the hash of
   * the roll's key, so the roll is found again on a later read, whose ids
   * are new. `h` is the hash of D&D Beyond's roll as that sync read it,
   * never the block's. At most 40.
   */
  rolls: Record<string, { k: string; h: string }>;
  /**
   * One entry per synced class resource (docs/design/design-v1-ddb-resources.md
   * 4.1), keyed by the hash of the resource's id, as `rolls` is. `k` is
   * `r:` and the hash of the resource's key, its class first for a class
   * feature, and `h` the hash of D&D Beyond's name, count, rest and pool
   * as that sync read them. At most 12. Absent is none.
   */
  res?: Record<string, { k: string; h: string }>;
  /**
   * The `k` of each roll or class resource the player removed that D&D
   * Beyond still had, oldest first, at most 40 of both kinds together.
   */
  gone?: string[];
};

/** A sync's base: the block's parts as a fill reads them (shared/rules/pcFill.ts), and the fields beside the block it reads. No name. */
export type DdbBase = {
  abilities?: PcStats["abilities"];
  saves?: PcStats["saves"];
  skills?: PcStats["skills"];
  adjust?: PcStats["adjust"];
  defenses?: PcStats["defenses"];
  spellAbility?: AbilityKey | null;
  jack?: boolean;
  alert?: boolean;
  evasion?: boolean;
  critOn?: 19 | 18 | null;
  level?: number;
  ac?: number;
  hpMax?: number;
  speeds?: Actor["speeds"];
  senses?: string;
  /** The classes D&D Beyond sent, read whole (docs/design/design-v1-slots.md 8). Absent when they were not read. */
  classes?: ClassLevel[];
};

/**
 * A player character's stat block (docs/design/design-v1-pc-stats.md 3.2): what
 * the rules derive every save, check and attack from, and the adjustments
 * the derivation does not know. It is not a character sheet: no spell
 * slots, inventory or feature text.
 */
export type PcStats = {
  /** Scores, 1 to 30. */
  abilities: Record<AbilityKey, number>;
  /** Proficient saving throws, each once. */
  saves: AbilityKey[];
  /** A skill left out has neither. */
  skills: Partial<Record<SkillKey, "prof" | "expert">>;
  /** Jack of All Trades. */
  jack?: true;
  /** Proficiency on initiative (Alert). */
  alert?: true;
  spellAbility?: AbilityKey;
  /** A weapon attack's critical range: Improved or Superior Critical. */
  critOn?: 19 | 18;
  /** Evasion (Rogue 7, Monk 7): a Dexterity save for half takes none on a pass, half on a fail. */
  evasion?: true;
  adjust: PcAdjust;
  defenses: Partial<Record<DamageType, "resistant" | "immune" | "vulnerable">>;
  /** At most 40. */
  rolls: PcRoll[];
};

/** What a number adds beyond its derivation: integers, -20 to 20, absent is 0. */
export type PcAdjust = {
  saves?: Partial<Record<AbilityKey, number>>;
  skills?: Partial<Record<SkillKey, number>>;
  allSaves?: number;
  allChecks?: number;
  init?: number;
  passive?: number;
  spellDc?: number;
  spellAttack?: number;
};

/** Unique in its block, so a list can key by it. */
export type PcRollId = string;

/** One weapon, spell or other roll on a character's stat block. It needs an attack, a save or dice. */
export type PcRoll = {
  id: PcRollId;
  /** 1 to 60 characters, one line. */
  name: string;
  kind: "weapon" | "spell" | "other";
  /** `spell` reads the block's `spellAbility` at the time. */
  ability?: AbilityKey | "spell";
  /** An attack roll. */
  attack?: { prof: boolean; bonus: number };
  /** The save it forces: `dc` fixed, else derived with `bonus`, never both. A pass takes half the damage with `half`, else none. */
  /**
   * What a pass takes: half the damage or none. Absent is not known, never
   * typed nor read, and reads as unknownOnPass in shared/rules/pcStats.ts
   * gives it: the SRD's rule for a spell of the same name, so an unset
   * Fireball still halves.
   */
  save?: { ability: AbilityKey; dc?: number; bonus?: number; onPass?: "half" | "none" };
  /** A spell's level, 0 to 9, 0 for a cantrip. */
  level?: number;
  /** 0 to 4 parts, rolled together. */
  dice: PcDice[];
  /**
   * Made by a D&D Beyond import or re-sync. Without a sync record, editing
   * the roll makes it the player's own. With one, the record decides
   * (docs/design/design-v1-resync.md 2.4).
   */
  ddb?: true;
  /**
   * A weapon's range as D&D Beyond gives it: a ranged weapon, or a melee
   * one with the Thrown property, for strong wind
   * (docs/design/design-v1-weather.md 2.1). Only on an imported weapon, so a
   * magic one named for itself ("Oathbow") still counts. Any other roll goes
   * by its name.
   */
  range?: "ranged" | "either";
};

/** One part of a roll's dice. */
export type PcDice = {
  /** Dice and numbers, at most 40 characters: "1d8", "2d6+1". */
  formula: string;
  /** Adds the roll's ability modifier. */
  mod?: true;
  /** Neither: a plain roll, as Bardic Inspiration's d8. */
  type?: DamageType | "healing";
  /** A cantrip's dice, times 2 from level 5, 3 from 11, 4 from 17. */
  grows?: true;
  /** Damage or healing dice added per slot level above the spell's own: "1d6". */
  upcast?: string;
  /** A rider, rolled only when it applies, such as Sneak Attack. A damage part alone. */
  optional?: true;
  /** A rider's name, 30 characters. */
  name?: string;
};

export type MonsterSize = Exclude<CreatureSize, "custom">;

export const ABILITY_KEYS = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type AbilityKey = (typeof ABILITY_KEYS)[number];

// Relative, not #core: the determinism closures (shared/rules/heights.test.ts) reach this file and follow only relative imports.
export { CR_VALUES } from "../core/rules/dnd5e/cr.ts";

/**
 * One trait, action, bonus action, reaction or legendary action, as the
 * stat block prints it: a bold run-in `name` ("Fire Breath (Recharge 5–6)",
 * without its full stop) and the `text` after it. Each line of `text` is a
 * paragraph. A line that opens with "At Will:" or "2/Day Each:" is an item
 * of a spell list, and one that opens with "• " a bullet. An empty name is a
 * paragraph without one.
 */
export type StatBlockEntry = { name: string; text: string };

/**
 * A stat block the DM entered from a book the group owns (features section
 * 15). It lives in this room's state and backups only, never ships with the
 * app, and is never projected to players, who see only the tokens made from
 * it.
 *
 * The fields follow the 2024 stat block line by line, so it reads back as
 * the same block. Lines that only the DM reads stay text as printed. Lines a
 * token takes numbers from are numbers, except the speed, which keeps its
 * wording ("40 ft. (bear form only)") and is read into the token's speeds
 * the way the SRD import reads it. The browser, the stat block view and
 * token creation see it in the SRD monsters' shape (shared/statBlock.ts).
 */
export type CustomMonster = {
  id: MonsterId;
  rev: number;
  name: string;
  size: MonsterSize;
  /** The second size of a "Medium or Small" block. */
  sizeAlt?: MonsterSize;
  /** With any tag, such as "Dragon (Chromatic)". */
  type: string;
  alignment: string;
  ac: number;
  /** The initiative bonus. The score printed after it is always 10 more. */
  initiative: number;
  /** `formula` uses an ASCII minus, such as "1d4 - 1", or is empty for a fixed number. */
  hp: { average: number; formula: string };
  /** As printed after "Speed": "30 ft., Fly 60 ft. (hover)". */
  speed: string;
  /** Each score with its saving throw bonus, which is the modifier unless proficient. */
  abilities: Record<AbilityKey, { score: number; save: number }>;
  skills: string;
  vulnerabilities: string;
  resistances: string;
  /** Damage and condition immunities, as the 2024 block joins them: "Poison; Charmed, Poisoned". */
  immunities: string;
  gear: string;
  /** Special senses, without Passive Perception. */
  senses: string;
  passivePerception: number;
  languages: string;
  /** "0", "1/8", "1/4", "1/2", or "1" to "30". */
  cr: string;
  xp: number;
  xpInLair?: number;
  traits: StatBlockEntry[];
  actions: StatBlockEntry[];
  bonusActions: StatBlockEntry[];
  reactions: StatBlockEntry[];
  legendaryActions: StatBlockEntry[];
  /**
   * The image every token placed from it starts with. Not a line of the
   * block, but kept in it so the editor saves it with the rest as one op.
   */
  defaultImage?: ImageRef;
};

/**
 * The DM's default image for one SRD monster: what every token placed from
 * it starts with. The SRD ships with the app, so the room keeps only this
 * one choice per monster, keyed and identified by the SRD id. DM only, like
 * the room's own monsters: players see only the tokens.
 */
export type SrdImage = { id: SrdId; rev: number; image: ImageRef };

/** A custom monster's stat block without the fields every entity carries. */
export type StatBlock = Omit<CustomMonster, "id" | "rev">;

/**
 * A stat block a character keeps for its companions
 * (docs/design/design-v1-companion-stat-blocks.md 3.1): text pasted from a book,
 * one typed in, or an SRD block copied to be edited. Read by the DM and by
 * whoever owns the character, who are the owners of its companions. An SRD
 * block picked as it is stays a link (`Actor.srdId`) and is never copied
 * here. Its `defaultImage` is the picture a companion added from it starts
 * with.
 */
export type CompanionBlock = StatBlock & {
  id: CompanionBlockId;
  rev: number;
  /** The character that keeps it. It never changes. */
  characterId: CharacterId;
  /** The SRD monster it was copied from, so its view keeps the SRD's credit. Absent for a block pasted or typed. */
  fromSrd?: SrdId;
};

/**
 * One kind of monster in a saved encounter and how many of it: an SRD
 * monster by its id, or one of the room's own. `inLair` places it with its
 * lair's legendary uses and XP, as the monster browser's toggle does.
 */
export type SavedEncounterMonster = ({ srdId: SrdId } | { monsterId: MonsterId }) & { count: number; inLair?: boolean };

/** Some player characters of one level, for an encounter's XP budget. */
export type PartyGroup = { count: number; level: number };

/**
 * A fight the DM builds ahead in the encounter builder (features section
 * 10) and places on any map later. DM only, like the room's own monsters:
 * players never receive one, only the tokens it places.
 *
 * It names its monsters rather than copying them, so an edit to one of the
 * room's own shows in every encounter that uses it, and one deleted since
 * is left out when the encounter is placed.
 */
export type SavedEncounter = {
  id: SavedEncounterId;
  rev: number;
  name: string;
  monsters: SavedEncounterMonster[];
  /** The party its budget is for, as the DM set it. Absent: the room's characters as they are now. */
  party?: PartyGroup[];
};

/** The 15 conditions, the same names in 2014 and 2024. */
export const CONDITION_KEYS = [
  "blinded",
  "charmed",
  "deafened",
  "exhaustion",
  "frightened",
  "grappled",
  "incapacitated",
  "invisible",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
] as const;
export type ConditionKey = (typeof CONDITION_KEYS)[number];

/** Statuses that are not conditions. Bloodied is computed from HP, never stored. */
export const STATUS_KEYS = [
  "concentrating",
  "hidden",
  "flying",
  "dodging",
  "raging",
  "blessed",
  "baned",
  "hasted",
  "hunters-mark",
  "hexed",
  "heroic-inspiration",
  "surprised",
  "marked",
  /**
   * Holding a Ready action (features section 10): waiting on a trigger it
   * chose, to act with its Reaction before its next turn. The trigger is
   * the effect's `label`.
   */
  "readied",
] as const;
export type StatusKey = (typeof STATUS_KEYS)[number];

export type DurationAnchor = { entryId: EntryId } | { tokenId: TokenId } | { characterId: CharacterId };

export type Effect = {
  id: EffectId;
  key: ConditionKey | StatusKey | "custom";
  label?: string;
  glyph?: string;
  color?: string;
  /** Exhaustion level 1 to 6, or a counter. */
  level?: number;
  /** "Concentrating: Bless" */
  spell?: string;
  hiddenFromPlayers?: boolean;
  /**
   * A Ready action's trigger (its `label`) reaches players who do not own
   * the creature even when no player owns it. By design, players learn only
   * that a monster readied, so the trigger is the DM's unless the DM shows
   * it. DM only, off by default.
   */
  triggerShown?: boolean;
  /**
   * Counts crossings of the anchor's turn boundary. While the anchor is a
   * token or character (outside combat), the duration is paused. See design
   * section 9.5.
   */
  duration?: { remaining: number; boundary: "turnStart" | "turnEnd"; anchor: DurationAnchor };
  /**
   * A length of time read against the room's clock (docs/design/design-v1-calendar-c2c3.md
   * 4.1), apart from `duration` and never both. It ends on the first op
   * whose current time (`clockNow`) reaches `at` on the clock it names.
   */
  ends?: EffectEnds;
  /**
   * Wave 7: a save at the end of each of the creature's own turns ends it
   * (docs/design/design-v1-roll-options.md 6.1), `spell` when it is against a
   * spell. Only the DM sets it. Players keep the ability and lose the DC
   * (shared/project.ts playerSave), so a player's view has no `dc`.
   */
  save?: { ability: AbilityKey; dc: number; spell?: true };
  /**
   * Wave 7: the pending save of a "save ends" effect, one per turn end that
   * asks it (docs/design/design-v1-roll-options.md 6.1 writes it). Closing the
   * request linked to it settles it (docs/design/design-v1-roll-request.md 1.1).
   * The DM's.
   */
  due?: { id: string; state: "pending" | "resolved" | "dismissed" };
};

/**
 * A time span's end (docs/design/design-v1-calendar-c2c3.md 4.1). The stored
 * state always holds `at` and `clock`. A player's and a table display's copy
 * keeps them only while their view holds that very clock, so a hidden
 * clock's time never reaches them through an effect.
 */
export type EffectEnds = {
  /** The length chosen, in whole minutes as seconds: 60 to `LIMITS.effectSpanMax`. */
  span: number;
  /** `clockNow` when it was set, plus `span`. */
  at?: number;
  /** The clock it runs on (RoomClock.id). Absent exactly when `at` is. */
  clock?: string;
};

export type AreaShape = "sphere" | "cylinder" | "cone" | "cube" | "line" | "emanation";

/**
 * `size` is the size an emanation that stays put was cast from
 * (docs/design/design-v1-hex-grids.md HX-D11), read around its origin on hexes. It
 * still stores w and h, its size's box, so a square scene reads the same
 * creature. An older one with only w and h reads as the size whose box that is.
 */
export type AreaFootprint = { w: number; h: number; elevation: number; height: number; size?: Exclude<CreatureSize, "custom"> };

/**
 * When an area hits a creature again after it was cast (features section
 * 9): as the creature enters it during a turn, by its own move or the
 * area's, or as the creature starts or ends its turn inside. Spirit
 * Guardians, for example, hits on entering and at the end of a turn.
 */
export type AreaTrigger = "enter" | "turnStart" | "turnEnd";

export type AreaTemplate = {
  id: TemplateId;
  rev: number;
  sceneId: SceneId;
  shape: AreaShape;
  /** Feet, 5 to 1000: radius, length, side, or emanation distance. */
  size: number;
  /** Feet, 5 to 1000: line width. */
  width?: number;
  /** Feet, 5 to 1000: cylinder height. */
  height?: number;
  /** x and y in cells, z in feet. Ignored when attached. */
  origin: { x: number; y: number; z: number };
  /** Degrees, clockwise from east. */
  yaw: number;
  /**
   * Cones and lines only: degrees above level, -90 to 90, so a cone aimed
   * upward can reach a flier (negative aims down). Absent means level, as
   * in rooms from before it.
   */
  pitch?: number;
  /** Cube only: where the origin sits on the face, each -0.5 to 0.5 of the side. */
  faceOffset?: { u: number; v: number };
  /** Cylinder only: which circle the origin is the center of. */
  anchor?: "bottom" | "top";
  attachedTo?: TokenId;
  /**
   * Emanation only, when it stays where it was cast from a token (Tiny Hut,
   * Globe of Invulnerability): that token's footprint in cells and vertical
   * extent in feet when it was cast, centered on `origin`. The area keeps its
   * shape after the token walks away, and for a player who cannot see the
   * token. An attached emanation ignores it and follows its token.
   */
  footprint?: AreaFootprint;
  /**
   * When the log reminds the table that this area hits a creature again,
   * such as "Goblin 2 ended its turn in Spirit Guardians". Set from the SRD
   * preset where the spell says so, and by hand. Absent means never, as in
   * rooms from before it.
   */
  triggers?: AreaTrigger[];
  /**
   * The area hits a creature only once per turn, whichever trigger comes
   * first, as most of these spells say ("A creature makes this save only
   * once per turn"). Without it each trigger reminds once a turn on its
   * own, so Grease's save for ending a turn there follows the one for
   * entering it.
   */
  oncePerTurn?: true;
  /**
   * How the area changes movement inside it (docs/design/design-v1-movement.md
   * 3.5): difficult terrain, Spirit Guardians' halved Speed, or Plant
   * Growth's 4 ft per foot. `foes` leaves out the caster and creatures of its
   * disposition, and without a caster affects everyone. Absent means normal.
   */
  slows?: AreaSlows;
  includeOrigin: boolean;
  color: string;
  label?: string;
  spell?: string;
  casterId?: TokenId;
  ownerId: MemberId;
  visibility: "all" | "dm";
};

export type AreaSlows = { kind: "difficult" | "halfSpeed" | "quarter"; foes?: true };

/**
 * `ruler` is a ruler kept on the map (features section 4): its stops are the
 * points, and the ruler tool draws and measures it, never the drawing tool.
 * Keeping one as a drawing gives it the drawings' owner, DM-only
 * visibility, undo, scene and member clean-up and limits as they are.
 */
export type DrawingKind = "free" | "line" | "rect" | "ellipse" | "polygon" | "arrow" | "text" | "ruler";

export type Drawing = {
  id: DrawingId;
  rev: number;
  sceneId: SceneId;
  kind: DrawingKind;
  /** Flat `[x0, y0, x1, y1, ...]` in cells, at most 2,000 numbers. */
  points: number[];
  style: { stroke: string; fill?: string; width: number; opacity: number; dash?: number[] };
  text?: string;
  ownerId: MemberId;
  visibility: "all" | "dm";
  /**
   * Ruler only: the token each stop is on, or null for a free stop. A stop
   * on a token measures from the token's footprint wherever it stands now,
   * as a live ruler does, and players get the ruler only while they can see
   * every token it is on (design 7.3).
   */
  anchors?: (TokenId | null)[];
  /**
   * Ruler only: the ground under each stop in feet, as the measurer saw it
   * when the ruler was kept, so every viewer reads the measurer's distance.
   * 0 for a stop on a token, which stands at the token's own height, and for
   * ground the measurer could not see. Left out when every entry is 0. A
   * later repaint or fog change leaves it as kept.
   */
  z?: number[];
  /** Ruler only: it measures the walk between its stops, not straight lines (docs/design/design-v1-movement.md 3.3). */
  walk?: true;
};

export type Encounter = {
  rev: number;
  round: number;
  activeEntryId: EntryId | null;
  /**
   * Player projections only, never stored: whether a turn has started. A
   * player's `activeEntryId` is also null while a row they cannot see is
   * acting (design 7.3), so this tells "not started" from "another
   * creature's turn". The DM reads `activeEntryId` itself.
   */
  started?: boolean;
  /** Kept sorted by the reducer: value descending, then tieOrder. */
  entries: InitEntry[];
  /**
   * Where the active creature stood when its turn began. Absent before the
   * first turn, for a row without a token, and in rooms from before it.
   */
  turnStart?: TurnStart;
  /**
   * The seq of the op that started the fight. The reducer reads this fight
   * from it, never from a start line the DM's ring may have dropped
   * (shared/permissions.ts). The DM's alone: a player's projection leaves
   * it out, since it would say when a fight no player sees began. Absent in
   * fights from before op version 19.
   */
  startSeq?: number;
};

/**
 * The spot a creature's turn began on (features section 10), recorded in
 * the shared state when the turn starts, so every device and a reload show
 * the same marker and the same distance moved since. `seen` says players
 * who do not own the token could see it there then: only then do they get
 * the spot, so a hidden or fogged creature's starting place never reaches
 * them (design 7.3).
 */
export type TurnStart = {
  entryId: EntryId;
  tokenId: TokenId;
  sceneId: SceneId;
  x: number;
  y: number;
  /** Feet. */
  elevation: number;
  seen?: true;
  /** DM only: the sight holders who saw the spot on a per-player scene, as on a path's stop (PathStop.seenBy). */
  seenBy?: MemberId[];
  /**
   * The seq of the op that started the turn, which names this turn and no
   * other: Previous puts it back with the turn, and the next turn gets a
   * new one. A path tagged with it is this turn's (`TokenPath.turn`).
   * Absent on turns started before paths were recorded, which record none.
   */
  seq?: number;
  /**
   * The controlled mounts sharing this turn (docs/design/design-v1-attach.md 7.1):
   * each joined at the turn's start or at a controlled ride taken during
   * it, while every player saw the pair, and left in the op that ended
   * that ride. A mount on it moves on this turn's path while the turn's
   * creature still rides it. Absent when none.
   */
  mounts?: TokenId[];
};

export type InitEntry = {
  id: EntryId;
  tokenId?: TokenId;
  characterId?: CharacterId;
  label?: string;
  value: number | null;
  tieOrder: number;
  /**
   * The SRD id or base name shared by identical monsters. DM only. Kept as
   * stored, so a row keyed before the dragon turtle's SRD id was renamed
   * holds the old id, which `rowGroup` reads as today's.
   */
  groupKey?: string;
  hidden: boolean;
  reactionUsed: boolean;
  inLair: boolean;
  /**
   * The DM's roll reminder, shown next to the row in place of what the
   * creature's conditions suggest. The DM's auto initiative rolls by it
   * (design 9.4). Anyone else rolling only reads it.
   */
  advantage?: "adv" | "dis";
  /**
   * The row's turn has started in this fight, so players see its place in
   * the order whatever `playersSeeOrder` reads (docs/design/design-v1-combat-flow.md
   * 11.2). Set when its turn starts, never by an op's input. DM only.
   */
  hadTurn?: true;
  /**
   * Next passes over the row in this round (docs/design/design-v1-attach.md 7.1):
   * a controlled mount mounted after its own row had its turn, so its
   * durations never tick twice in one round. Left in place after the round.
   */
  skipRound?: number;
  /**
   * The row only marks time in this round (7.1): its mount shared a rider's
   * turn in it, so its movement, actions and Reaction were that turn's. Its
   * durations and area reminders still run here. Left in place after the round.
   */
  markRound?: number;
};

export type EncounterSnapshot = {
  encounter: Encounter;
  /** Effects keyed by token or character id, as they were before the `next`. */
  effects: Record<string, Effect[]>;
  /** Tokens revealed on that turn, so `prev` can hide them again. */
  revealed: { tokenId: TokenId; visibility: "all" | "dm"; fogExemptAuto: boolean }[];
  /** The legendary actions the creature whose turn started had used before `next` reset them. Absent in older rooms. */
  legendary?: { holderId: TokenId | CharacterId; actionsUsed: number };
  /** The `shared` companions whose Reaction this `next` cleared, so `prev` can set them again. Absent when it cleared none. */
  companionReactions?: TokenId[];
  /** What the turn start replaced for each participant (docs/design/design-v1-combat-controls.md 3.3). Absent when nothing. */
  turnUses?: TurnUses[];
  /**
   * The flags of TURN_FLAGS this `next` changed on each row (design 9.4),
   * whose values before it are `encounter`'s copy of the row. From op
   * version 21 `prev` puts back only these, with the round, the active row,
   * its turn start and the rows' TURN_MARKS, so the rows the DM added,
   * removed or changed during the turn stay as the DM left them. Empty when
   * it changed none. Absent in steps saved before op version 21, whose
   * `prev` puts back `encounter` whole.
   */
  turnFlags?: { entryId: EntryId; flags: TurnFlag[] }[];
  /**
   * What this `next` changed in each creature's effects (design 9.4), from
   * op version 21, so `prev` takes back those changes alone and keeps the
   * effects added, removed or edited during the turn. `effects` still holds
   * the whole lists, for a build from before op version 21. Absent when it
   * changed none, and in steps saved before op version 21.
   */
  effectChanges?: EffectChange[];
  /**
   * The row whose turn this step resumes has left the fight, though
   * `encounter` passes that turn on to the next row (from op version 21): a
   * companion's rows that left (shared/reducer/companions.ts) or a row an
   * import did not bring. `encounter` stays as a build from before op
   * version 21 puts it back whole, and a version 21 Previous walks past this
   * step's turn instead.
   */
  resumesGone?: true;
  /**
   * The walks of the turn this `next` ended, from op version 65
   * (shared/migrate.ts walksEndWithTurn), which it took off their creatures,
   * each with where its creature stood then, in id order. `prev` puts each
   * back on its creature while the creature still stands there. A walk keeps
   * no stop's list of who saw it (`seenBy`), which the history's bound does
   * not hold. From 65 every step holds the list, empty when the turn left
   * none. A step saved before 65 has none, until a turn's end from 65 takes
   * off a walk of the turn it ended and keeps it here.
   */
  walks?: SavedWalk[];
  at: string;
};

/** A walk a turn's end took off its creature (EncounterSnapshot.walks). */
export type SavedWalk = { tokenId: TokenId; sceneId: SceneId; x: number; y: number; elevation: number; path: TokenPath };

/**
 * One creature's effects as a `next` changed them (EncounterSnapshot.effectChanges):
 * the effects its tick ended, whole, each at its place in the list before;
 * the counts its tick lowered, from and to; and the save-ends occurrences
 * its turn-end saves opened, with the one each effect held before (null:
 * none). Previous puts back an ended effect still missing, and a count or
 * an occurrence only while it still holds what this `next` wrote.
 */
export type EffectChange = {
  holderId: TokenId | CharacterId;
  ended?: { at: number; effect: Effect }[];
  counted?: { id: EffectId; from: number; to: number }[];
  asked?: { id: EffectId; from: NonNullable<Effect["due"]> | null; to: NonNullable<Effect["due"]> }[];
};

/**
 * The fields of a row a turn's start changes that the DM and players change
 * too, during any turn: a step names those its `next` changed
 * (EncounterSnapshot.turnFlags), so Previous puts back only its own.
 */
export const TURN_FLAGS = ["reactionUsed", "hidden"] as const;
export type TurnFlag = (typeof TURN_FLAGS)[number];
/**
 * The marks of whose turn has come, which only the turns themselves set: a
 * turn's start by Next or by a removal, and a controlled ride taken during
 * one. Previous takes back every turn since its step, so it puts these back
 * as the step held them on every row the step holds, and takes them off a
 * row added since.
 */
export const TURN_MARKS = ["hadTurn", "markRound"] as const;

/**
 * The SRD 5.2.1's 18 skills (page 9), each under its usual ability in
 * shared/rules/skills.ts.
 */
export const SKILL_KEYS = [
  "acrobatics",
  "animal-handling",
  "arcana",
  "athletics",
  "deception",
  "history",
  "insight",
  "intimidation",
  "investigation",
  "medicine",
  "nature",
  "perception",
  "performance",
  "persuasion",
  "religion",
  "sleight-of-hand",
  "stealth",
  "survival",
] as const;
export type SkillKey = (typeof SKILL_KEYS)[number];

/**
 * One D20 Test a request offers: an ability, and in a check perhaps a skill.
 * A pair, never two lists, so the skill stays with its ability. A skill's
 * ability may differ from its usual one, as the SRD allows.
 */
export type RollChoice = { ability: AbilityKey; skill?: SkillKey };

/** A saving throw or an ability check, with one choice or two the creature picks from (section 3.3). */
export type RollTest = { kind: "save" | "check"; choices: RollChoice[] };

/**
 * What the server drew for one roll (wave 7, docs/design/design-v1-dice.md 5.1).
 * The formula is text, so a line of 20 rolls stays within its bound, and
 * shared/dice/roll.ts reads it back to pair each dice term with its faces.
 */
export type DiceResult = {
  /** Canonical, as rolled: "2d20kh1+5" for 1d20+5 with advantage. */
  formula: string;
  /** Every die drawn, in the formula's order, kept or dropped. */
  faces: number[];
  total: number;
  mode?: "adv" | "dis";
  /** Its advantage sources held both kinds, so it rolled normally (3.3), which a later Lucky must know (5.4). */
  cancelled?: true;
  /** A rolled save its creature fails whatever the total, by a condition its players can see (4.2). */
  fails?: ConditionKey;
  /**
   * A critical hit's damage, and the room's rule it was rolled under (the
   * critical hit rules addendum). Only the resolve sets it, so the line
   * reads by that rule whatever the setting says later.
   */
  crit?: CritRule;
};

/** A request's answer, or the one a later answer replaced. */
export type RollAnswer = {
  /** Which of the test's choices was rolled, 0 or 1. Absent for a save failed without rolling, and for a DM's bare mark. */
  choice?: 0 | 1;
  /** The total rolled, -50 to 100. */
  total?: number;
  result?: "pass" | "fail";
  /**
   * The creature's player chose to fail the save without rolling (SRD 5.2.1
   * page 7). Their own input, like a total, so the creature's players get it
   * even when pass or fail is hidden from them, and their devices know the
   * request is answered. A DM's bare mark never sets it.
   */
  noRoll?: true;
  /**
   * Wave 7. The client id of the op that wrote this answer, the key of its
   * receipt (docs/design/design-v1-dice.md 1.2). An answer written before wave 7
   * has none (docs/design/design-v1-roll-request.md 7.5).
   */
  tag?: string;
  /** Present exactly when the total was rolled on the server, with `fails` on it when a condition failed it (docs/design/design-v1-dice.md 5.1). */
  dice?: DiceResult;
  /** Rolled with a bonus the player typed, since the server knew none for the roll (docs/design/design-v1-dice.md 4.1). */
  typedBonus?: true;
  /** The DM's own mark, kept apart from what a DC gives (docs/design/design-v1-roll-request.md 1.1). */
  mark?: "pass" | "fail";
  /** The ask an allowed change answered (docs/design/design-v1-dice.md 5.4). */
  changed?: RollChange;
};

/**
 * A player's ask to change a rolled answer (docs/design/design-v1-roll-request.md
 * 1.1, docs/design/design-v1-dice.md 5.4): its own id, the `tag` of the answer it
 * would change, the reason, and a reroll's face (an index into the
 * answer's `dice.faces`) or Bardic Inspiration's die.
 */
export type RollChange = {
  id: string;
  on: string;
  reason: "heroic-inspiration" | "halfling-luck" | "lucky" | "bardic-inspiration" | "fix-total";
  face?: number;
  die?: 6 | 8 | 10 | 12;
};

/**
 * One creature a request asks, a token or a character, with its answer.
 * `by` and `previous` are the DM's: no player projection carries them.
 */
export type RollTarget = { tokenId?: TokenId; characterId?: CharacterId } & RollAnswer & {
    /** Who gave the answer or the mark: the creature's player or a DM. */
    by?: MemberId;
    /** The answer this one replaced, or the one a reopen cleared. */
    previous?: RollAnswer;
    /** A player's pending ask to change the answer (docs/design/design-v1-roll-request.md 1.1), which the DM's Allow names by its id. */
    change?: RollChange;
    /**
     * An allowed "Fix my total" (docs/design/design-v1-roll-request.md 5.5): the
     * player types the answer again and may not roll it, so a fixed typed
     * total never turns into a fresh roll. The next answer clears it.
     */
    retype?: true;
  };

/**
 * A player's ask for saves against their creature's spell or save action
 * (docs/design/design-v1-player-save-spell.md 5.2). Open until the DM resolves or
 * dismisses it, or a player of its caster withdraws it. It holds
 * references, never numbers the DM trusts: the DC, the dice and the
 * conditions come from the DM's view of the caster's stat block. The one
 * exception is `rolled`, which only the reducer writes, from lines the
 * server rolled.
 */
export type CastAsk = {
  /** Also the ask's receipt tag, so the same ask sent again asks once (5.3). */
  id: CastId;
  rev: number;
  /** The asker. */
  by: MemberId;
  /** A creature the asker owned when asking. */
  caster: TokenId;
  /** The players' scene when asked, the caster's and the area's. */
  sceneId: SceneId;
  /** 1 to 60 characters: the name the row or the area shows. Display text only. */
  spell: string;
  /** With targets: the NamedRoll key on the caster's stat block, read on the DM's device. */
  roll?: string;
  /** 1 to 9, the casting level. */
  slot?: number;
  /** Exactly one of `area` and `targets`. */
  area?: TemplateId;
  /** 1 to 50 tokens the asker saw. */
  targets?: TokenId[];
  /** The caster's damage roll: its tag, and how many batches it went in. */
  damage?: { tag: string; parts: number };
  /** That roll's results in part order, written by the reducer from its lines. Absent when they did not all check out. */
  rolled?: CastRolled[];
  /** The envelope time. */
  at: string;
  /**
   * The DM's alone, never sent to a player: the ask was made on a floor of
   * a scene with floors (from op version 56), so it reaches only a player
   * who holds that floor, whatever becomes of the floor since
   * (rules/floors.ts holdsRecordOn, FLRBUILD-PRIV-05).
   */
  onFloor?: true;
};

/** One roll of the caster's damage: its formula as rolled, its total, and the damage type its label names. */
export type CastRolled = { formula: string; total: number; type?: DamageType };

/** How an ask for saves ended: resolved by the DM (an Apply, or a close with nothing to apply), set aside, or withdrawn. */
export type CastEnd = "done" | "dismissed" | "withdrawn";

/**
 * A roll the DM asked players for (wave 5, docs/design/design-v1-dm-tools.md
 * 3.3): "DEX save, DC 15". Each player rolls the answer on the server or
 * types the total they rolled (docs/design/design-v1-roll-request.md). A player's projection holds only their own targets,
 * the DC only when shown, results only when shown, and `rev` 0.
 */
export type RollRequest = {
  id: RollId;
  rev: number;
  test: RollTest;
  /** 1 to 50. Absent for a roll with no DC. */
  dc?: number;
  /** Players see the DC. */
  dcShown: boolean;
  /**
   * Player projections only, derived and never stored: the request has a
   * DC that players do not see. Never with the number.
   */
  dcHidden?: true;
  /** Players see pass or fail. */
  resultShown: boolean;
  /** Single-line text, at most 80 characters: "against the poison". */
  note?: string;
  /** Wave 7: a save against a spell, which the roll's test carries (docs/design/design-v1-roll-request.md 1.1, docs/design/design-v1-dice.md 6.1). */
  spell?: true;
  /** Wave 7: public, what the request is for (docs/design/design-v1-roll-request.md 1.1). */
  cause?: "saveEnds";
  /** Wave 7, the DM's: the effect a pass removes, and the save occurrence (`Effect.due.id`) it answers (docs/design/design-v1-roll-request.md 1.1). */
  ends?: { effect: EffectId; occurrence: string };
  /** The envelope time it was asked. */
  at: string;
  /** 1 to 50, one per creature. */
  targets: RollTarget[];
};

/** Who reads a journal page: the DM alone, every player, or one player. */
export type JournalAccess = "dm" | "all" | { member: MemberId };

/**
 * One block of a page. A secret is a block with a flag, never a region
 * parsed out of text, so projection drops whole blocks and never reads
 * Markdown (docs/design/design-v1-dm-tools.md 3.7).
 */
export type JournalBlock = {
  /** 12 random characters, unique in the page. */
  id: string;
  /** Markdown, at most 4,000 characters. */
  text: string;
  /** Only `journal.reveal` changes `revealed`. A new secret block starts hidden. */
  secret?: { revealed: boolean };
};

export type JournalPage = {
  id: JournalPageId;
  rev: number;
  title: string;
  /** The folder the Journal panel files the page under, absent for none. */
  folder?: string;
  access: JournalAccess;
  /** At most 100. */
  blocks: JournalBlock[];
};

/**
 * A marker on a scene, perhaps linked to a journal page (wave 5,
 * docs/design/design-v1-dm-tools.md 3.8). Players get it on the player scene
 * when it is not DM only, not on a fully fogged cell, and its page, if any,
 * is one they may read.
 */
export type Pin = {
  id: PinId;
  rev: number;
  sceneId: SceneId;
  /** Cells. */
  x: number;
  y: number;
  /** Single line, at most 80 characters. */
  label?: string;
  pageId?: JournalPageId;
  color: string;
  visibility: "all" | "dm";
};

/**
 * A trap on a scene (docs/design/design-v1-traps.md 6.1): a zone, when it goes off
 * and for whom, what it does, and whether players have found it. The DM
 * gets every trap on its scene. A player gets only a found one, cut to its
 * name, zone and whether it is disarmed (shared/project.ts), so no player
 * device ever holds a rig and none can run a trap.
 */
export type Trap = {
  /** A plain id (`/^[A-Za-z0-9_-]{1,64}$/`), so every list that names it stays within its reserve (6.7). */
  id: TrapId;
  rev: number;
  sceneId: SceneId;
  /** 1 to 80 characters, by the name rules. Players read it once the trap is found. */
  name: string;
  zone: TrapZone;
  state: TrapState;
  found: boolean;
  /** Always stored. A player's projection leaves it out whole. */
  rig?: TrapRig;
  /** The hex shape its zone was written under, absent for squares (docs/design/design-v1-hex-grids.md HX-D14). */
  grid?: GridShape;
};

export type TrapState = "armed" | "sprung" | "disarmed";

/** A rectangle of whole cells, `w` and `h` 1 to 20. */
export type CellRect = { x: number; y: number; w: number; h: number };

/** A door as `door.set` names it: a grid edge, or a free door by its chunk and id. */
export type TrapDoorRef = { edge: string } | { cx: number; cy: number; id: string };

/**
 * Where a trap lies: squares (1 to 8 rectangles of whole cells, 400 cells
 * in all), a trip wire between two points on cell corners and edge
 * midpoints, 0.5 to 20 cells long, or a door.
 */
export type TrapZone = { cells: CellRect[] } | { wire: { a: [number, number]; b: [number, number] } } | { door: TrapDoorRef };

/** How a trap went off: stepped onto, stepped off, a turn started or ended on it, a wire crossed, a door opened, or by hand. */
export type TrapHow = "enter" | "leave" | "turnStart" | "turnEnd" | "cross" | "open" | "hand";

export type TrapSound = "click" | "rumble" | "crash" | "whoosh" | "hiss";

/** An area a trap hits, as the area tool places it, without a caster, an owner or a look. */
export type TrapArea = Pick<AreaTemplate, "shape" | "size" | "width" | "height" | "origin" | "yaw" | "pitch" | "faceOffset" | "anchor" | "includeOrigin">;

/** A check to find or disarm a trap: "Wisdom (Perception) DC 15: the pressure plate". `what` at most 80 characters. */
export type TrapCheck = { ability: AbilityKey; skill?: SkillKey; dc: number; what?: string };

/** One thing a trap also does when it goes off (6.1): a door set, a light put out or lit, a hidden creature or stamp shown. */
export type TrapAction =
  | { door: TrapDoorRef; state: "open" | "closed" | "locked" }
  | { light: LightId; on: boolean }
  | { show: { tokenId: TokenId } | { stampId: StampId } };

/**
 * What a trap does (6.1), the DM's alone. `noticedBy` and `due` are the
 * reducer's: no op sets them.
 */
export type TrapRig = {
  /** Squares only, 1 to 4 of them. A wire goes off when crossed and a door when opened. */
  on: ("enter" | "leave" | "turnStart" | "turnEnd")[];
  who: "party" | "others" | "any";
  minSize?: "small";
  /** Only creatures on the floor: no fliers, burrowers or riders. */
  floor: boolean;
  resets: "never" | "nextTurn";
  /** Stored 0 to 99, absent for no limit. Ops set 1 to 99. */
  usesLeft?: number;
  stops: boolean;
  foundOnSpring: boolean;
  /** Squares only: the ground its squares take when it opens, in feet, -100 to 199. */
  pit?: { floor: number };
  /**
   * Squares only, never with `pit` (docs/design/design-v1-floors.md phase 4,
   * 4.6): a trapdoor, whose public springing drops each creature standing
   * wholly on its squares to the floor just below, onto the same squares.
   * Its squares do not change.
   */
  below?: true;
  hits: "trigger" | "zone" | { cells: CellRect[] } | { area: TrapArea };
  save?: { ability: AbilityKey; dc: number; onPass: "half" | "none" };
  /** 1 to 4, the Dice panel's formulas. */
  damage?: { formula: string; type: DamageType }[];
  /** At most 3. */
  conditions?: ConditionKey[];
  /** Each creature's own turn. */
  lasts?: { mode: "turnStart" | "turnEnd" | "rounds"; rounds?: number };
  /** 1 to 200 characters, a single line: what players read when it goes off. */
  message?: string;
  sound?: TrapSound;
  /** At most 8. */
  actions: TrapAction[];
  /** At most 2. */
  find: TrapCheck[];
  /** Hint when a creature's Passive Perception would notice it. */
  notice: boolean;
  /** The reducer's: the creature the hint named, cleared when `find` changes. */
  noticedBy?: TokenId;
  /** How it is disarmed: a line of at most 200 characters, with a check or not. */
  disarm?: { text?: string; check?: TrapCheck };
  /** At most 1,000 characters, shown on the card when it goes off. */
  note?: string;
  /** The SRD trap it started from, a slug of at most 40 characters. */
  preset?: string;
  /** The reducer's: occurrences waiting for the DM, at most 3 a trap and 10 a room, oldest first. */
  due?: TrapDue[];
};

/**
 * One springing waiting for the DM (6.1): who set it off and who it hits,
 * frozen when it went off, and whether players were told. `id` is its line
 * in the DM's trap log.
 */
export type TrapDue = {
  id: string;
  at: string;
  how: TrapHow;
  /** Who set it off: at most 10 plain ids, those players own or see first, then by id. */
  by: TokenId[];
  more?: number;
  /** Who it hits: at most 50 plain ids, by id. */
  hits: TokenId[];
  hitsMore?: number;
  /** Its players' line reached every player (6.4). */
  perceived?: true;
  /** A private springing in a player's op (5.5): the trap stayed armed and its effects wait for the DM. */
  hidden?: true;
  /** Its actions ran (5.7, 6.2). */
  acted?: true;
};

/** One page of a handout: a `handout` image and its canonical size, the `full` variant's pixels. */
export type HandoutPage = { assetId: AssetId; width: number; height: number };

export type Handout = {
  id: HandoutId;
  rev: number;
  /** The first page. A handout without `pages` is this one image, as every handout from before PDFs is. */
  assetId: AssetId;
  /**
   * Every page in order, the first included (docs/design/design-v1-pdf-handouts.md
   * 3.1). Absent for one image. The reducer writes `assetId` from the first,
   * so a reader that knows only `assetId` still shows the first page.
   */
  pages?: HandoutPage[];
  title: string;
  to: "all" | MemberId[];
  shownAt: string;
};

/**
 * A PDF the DM uploaded, kept in the library until the DM deletes it
 * (docs/design/design-v1-pdf-handouts.md 3.2). It is not a handout: a handout is a
 * showing, and nothing links one back to the document it came from, so no
 * id of this DM-only entity reaches players.
 */
export type HandoutDoc = {
  id: HandoutDocId;
  rev: number;
  /** A name, as a handout's title is, from the PDF's own title or its file name. */
  title: string;
  /** Every page in order, at least one. */
  pages: HandoutPage[];
  /** When it was saved, for the library's order, newest first. */
  createdAt: string;
};

/**
 * Structured log events. They name entities by id and never carry
 * pre-rendered text, so each viewer's client renders them with its own
 * projected names, and projection can strip what a viewer may not see
 * (design section 7.3).
 *
 * Events about a creature carry two marks, set when the event is written
 * because projection only knows the state as it is now:
 * - `seen`, on events about a token: a player who does not own the token
 *   could see it then. Other players get only marked events, so what
 *   happened to a creature while it was hidden, under fog or on another
 *   scene stays hidden after a reveal. An event from before the mark existed
 *   counts as unseen. Events about a character need no mark, since every
 *   player knows every character.
 * - `seenBy`, on a per-player scene (docs/design/design-v1-per-player-vision.md
 *   6.5): the sight holders who do not own the token and could see it
 *   then, when not every player could, sorted, perhaps none. DM only: a
 *   line holding one settles as a party line, whose copies hold none.
 * - `hidden`, on effect and concentration events: the effect is hidden from
 *   players. Only the DM gets the event, the creature's owner included, as
 *   the actor projection hides the effect itself.
 */
type AboutCreature = { tokenId?: TokenId; characterId?: CharacterId; seen?: true; seenBy?: MemberId[] };

/** The parts of an actor an HP change can move. */
export type Vitals = { hp: { cur: number; max: number; temp: number }; life: LifeState; deathSaves: { ok: number; fail: number } };

/**
 * What an effect line says happened to an effect. From op version 65
 * (shared/migrate.ts classChangesWriteLines) `hide` and `show` are the DM's
 * lines of a condition hidden from or shown to players, whose players read
 * a removal and an add.
 */
export type EffectLineAction = "add" | "remove" | "expire" | "pause" | "hide" | "show";

/**
 * What an HP change replaced, kept on its log line so the DM can take the
 * change back from the log (features section 10, design 7.7). DM only: no
 * player projection carries it, the creature's owner included. Reaching 0
 * HP can put Unconscious on and end concentration, and healing from 0 takes
 * that Unconscious off, so the effects it added and removed come along.
 *
 * `anchors` names the creature behind each initiative row a removed
 * effect's duration counts, a token or a character. The row can leave the
 * fight before the change is taken back, and the duration then pauses on
 * that creature, as it would have had the effect stayed (design 9.5).
 *
 * `shapeTemp` names, by its `srdId`, the shape whose pool the temporary HP
 * were before and after the change (`Actor.unshaped.shapeTemp`), each absent
 * for an empty pool or one no shape gave. Taking the change back is refused
 * when the pool's owner now differs from `after`, as for changed numbers
 * (W7-SOL-08). Otherwise it makes the pool `before`'s again while that shape
 * lasts, or empties it once the shape has ended, as End the shape would have
 * (W7-SOL-07).
 */
export type HpRevert = {
  before: Vitals;
  after: Vitals;
  added?: Effect[];
  removed?: Effect[];
  anchors?: Record<EntryId, DurationAnchor>;
  shapeTemp?: { before?: string; after?: string };
  /**
   * A Regeneration's heal names the turn record it settled
   * (docs/design/design-v1-combat-controls.md 3.4), so taking it back reopens the
   * prompt while that record is current.
   */
  record?: number;
};

/** A creature an HP line's source names: a token, or a character recorded without one. */
export type SourceRef = { tokenId: TokenId } | { characterId: CharacterId };

/**
 * Where an HP change came from (docs/design/design-v1-damage-source.md A8),
 * on an `hp` line written by `actor.hp`, `actor.outcome` or
 * `actor.damageMany` from change format 72, and on a line a rule writes
 * whose cause not all its readers see (U3). Who may read each part (A4):
 * - `by`, who applied it, and `dm`, that they were a DM then, reach every
 *   reader of the line.
 * - `roller`, the member whose open roll naming no creature was applied,
 *   reaches every reader, who reads it only when no creature is left in
 *   their view.
 * - `creatures`, the creatures the applied roll named, or a group save's
 *   acting creature, in batch order. As stored it is the DM's view (the
 *   first two recorded, a character's tokens counting as one creature), then
 *   every other ref among the readers' own first two, at most
 *   `2 × (members + 1) + 2` refs. A player's copy holds only their own view:
 *   at most two, each in their sight when written and when read.
 * - `rolled`, that the creatures came from a roll rather than an acting
 *   creature, reaches a player only with a creature or the roller in their
 *   view.
 * - `more`, the count of recorded creatures past the DM's two, at most
 *   999, is the DM's alone.
 */
export type HpSource = {
  by: MemberId;
  dm?: true;
  rolled?: true;
  roller?: MemberId;
  creatures?: SourceRef[];
  more?: number;
};

export type LogEvent =
  | CorrectionLogEvent
  /**
   * `label` is the HP label after the change, so a viewer who may not see
   * numbers still reads "is Bloodied". `left` is the HP after it, for
   * viewers who see the numbers. `back` is the DM taking the change in `of`
   * back from the log, which only the DM's projection names. `undone` says
   * there, from change format 77, that an Undo took this change back.
   * `batch` is the roll whose total was applied, from change format 79: the
   * `batch` its dice lines have (docs/design/design-v1-one-roll-once.md 1).
   * A player reads it only while they read a die of that roll by someone the
   * line names to them (project.ts readsRollOf).
   */
  | (AboutCreature & {
      type: "hp";
      change: "damage" | "heal" | "set" | "temp";
      amount?: number;
      crit?: boolean;
      label?: "Healthy" | "Bloodied" | "Dying" | "Dead";
      left?: Vitals["hp"];
      revert?: HpRevert;
      back?: true;
      of?: string;
      undone?: true;
      batch?: string;
      /** Where the change came from, from change format 72 (HpSource). Lines before it and take-backs have none. A line a rule writes has one unless all its readers also read what caused it. */
      source?: HpSource;
    })
  | (AboutCreature & { type: "life"; life: LifeState })
  | (AboutCreature & { type: "effect"; key: Effect["key"]; action: EffectLineAction; spell?: string; hidden?: true })
  /**
   * `exact` restricts a check from damage with parts to viewers who can read exact HP, at write time and when read later.
   * `asks` says whose device offers a check from change format 74: a player's who plays the creature ("pc"), or the DM's
   * ("dm"). Stored as the line is written, and worked out again as the DM reads it (project.ts dmLine), since the creature
   * may change hands and the DM's copy lacks the tokens of other scenes. Only the DM's copy holds it.
   * What the room keeps of a check from change format 77 stands beside the event (LineParts `check`), never on it: a build
   * from before hands a player whatever this event holds beyond `asks` and `dc`.
   * `gone` says that the check asks nobody any more: it was passed, its damage was undone, the concentration ended or the
   * creature left the room. The DM's copy holds it, and that of a player who may read the creature's HP, or who plays the
   * creature where it was passed. Never stored: a copy says how the room stands.
   * `yours` says on a player's live copy that the check waits for them, from change format 80 (CheckMarks `marked`), by
   * the rule that `asks` goes by on the DM's. Never stored either, and never on an older page of the Log.
   */
  | (AboutCreature & { type: "concentration"; dc?: number; spell?: string; ended?: boolean; hidden?: true; exact?: true; asks?: "pc" | "dm"; gone?: true; yours?: true })
  /**
   * Wave 7: a creature ended its turn with an effect a save ends
   * (docs/design/design-v1-roll-options.md 6.1). The line's id is the occurrence the
   * effect's `due` names. DM only, as the DC is.
   */
  | (AboutCreature & { type: "saveEnds"; effectId: EffectId; key: Effect["key"]; ability: AbilityKey; dc: number })
  /**
   * Counts stay private when exact HP is hidden. `exact` restricts the whole line
   * when it was caused by damage with parts, as for concentration checks.
   */
  | (AboutCreature & { type: "deathSave"; ok?: number; fail?: number; exact?: true })
  /**
   * A short or long rest finished (features section 15). `amount` is the HP
   * a short rest's Hit Point Dice gave back. Like an HP line, the numbers
   * reach only viewers who may see the creature's exact HP.
   */
  | (AboutCreature & { type: "rest"; kind: "short" | "long"; amount?: number; left?: Vitals["hp"]; label?: "Healthy" | "Bloodied" | "Dying" | "Dead" })
  /**
   * `seen` as above, for the initiative row: players who do not own its
   * creature could see the row when the turn started. `back` is the DM's
   * Previous taking that turn back, so a turn that starts again after it
   * never reads as a repeated line. A take-back names the row whose turn it
   * resumed (`to`), so a turn clock knows which turn began again then, and
   * `toSeen` marks that players who do not own that row could see it then.
   * Players get `to` only with that mark or as the row's owners, and never
   * the mark itself. On a per-player scene `seenBy` and `toSeenBy` name the
   * sight holders whose tracker showed each row then, when not every
   * player's did (docs/design/design-v1-per-player-vision.md 6.5), DM only.
   */
  | { type: "turn"; entryId: EntryId; round: number; seen?: true; seenBy?: MemberId[]; back?: true; to?: EntryId; toSeen?: true; toSeenBy?: MemberId[] }
  /**
   * A reminder that an area hits a creature again (AreaTemplate.triggers):
   * it entered the area during a turn, or started or ended its turn there.
   * `moved` says the area came onto the creature rather than the other way
   * round. `area` is the area's name when it happened, so the DM's line
   * still reads once the area is gone. Players lose the line with the area,
   * since their projection keeps it only while they see the area (design
   * 7.3). `seen` is the token's mark as above, and
   * `hidden` says the area itself was hidden from players then, so only the
   * DM gets the line. On a per-player scene `seenBy` names the players who
   * saw both the creature and the area then, its owners among them, when
   * not every player did (docs/design/design-v1-per-player-vision.md 6.5).
   */
  | { type: "area"; templateId: TemplateId; tokenId: TokenId; trigger: AreaTrigger; area: string; moved?: true; seen?: true; seenBy?: MemberId[]; hidden?: true }
  | { type: "encounter"; action: "start" | "end" }
  | { type: "handout"; handoutId: HandoutId }
  /** `remove` is the DM taking the member off the roster. Its earlier lines stay, read without its name. */
  | { type: "member"; memberId: MemberId; action: "join" | "kick" | "dm" | "undm" | "remove" }
  /**
   * A token moved with "Teleport here" past what stopped its walk (wave 4,
   * section 4.1). DM only: the DM's devices show it as a toast, and no player
   * projection carries it, the token's owners included. `unknown` is a
   * stop by something on ground the player does not hold, which names no
   * kind (docs/design/design-v1-map-discovery.md 6).
   */
  | { type: "teleport"; tokenId: TokenId; past: "wall" | "ledge" | "unknown" }
  /**
   * A player added a companion beside their character
   * (docs/design/design-v1-combat-flow.md 3.6.3). DM only, as the teleport line
   * is. `name` is the companion's name then, so the line still reads once
   * it is renamed or dismissed.
   */
  | { type: "companion"; tokenId: TokenId; characterId: CharacterId; memberId: MemberId; name: string }
  /**
   * A player deleted a character they play alone (features section 15).
   * DM only, as the companion line is: the DM cannot undo it, so the line
   * says what went. `name` is the character's name then, and the counts are
   * what the delete removed, on every scene: its tokens, its companions and
   * its rows in the fight.
   */
  | { type: "characterDeleted"; characterId: CharacterId; memberId: MemberId; name: string; tokens: number; companions: number; rows: number }
  /**
   * An answer to a roll request, or a DM's mark of one (wave 5,
   * docs/design/design-v1-dm-tools.md 3.3), as the target stood after it. It
   * carries the test and the request's two switches, so the line keeps its
   * rules after the request is closed: it reaches the DM and the players
   * who own its creature now, with the DC only under `dcShown` and the
   * result only under `resultShown`. A table display gets none.
   */
  | {
      type: "roll";
      test: RollTest;
      tokenId?: TokenId;
      characterId?: CharacterId;
      choice?: 0 | 1;
      dc?: number;
      dcShown?: true;
      resultShown?: true;
      total?: number;
      result?: "pass" | "fail";
      /** The player failed the save without rolling, which reaches the creature's players as a total does. */
      noRoll?: true;
      /** Wave 7: the answer's dice when the server rolled it, and whether with a bonus the player typed (docs/design/design-v1-dice.md 5.1). */
      dice?: DiceResult;
      typedBonus?: true;
      /** The op that wrote it (docs/design/design-v1-roll-request.md 7.5), and for an allowed change the ask it answered (5.4). */
      tag?: string;
      changed?: RollChange;
      /** A DM's mark wrote it, which the projection drops when pass or fail is hidden (docs/design/design-v1-roll-request.md 7.5). */
      mark?: true;
    }
  /**
   * A free roll on the server (wave 7, docs/design/design-v1-dice.md 5.1): one line
   * per `dice.roll`, every roll with what was drawn. `to: 'dm'` is a secret
   * roll, which other players read as the bare line `rolls: []` (5.2).
   * `tag` reaches only the roller, with `part`, the batch of the tag the line
   * is, so each part's own line settles that part alone (1.2). `batch` is the
   * same for every batch of one tag and says nothing of the tag, so every
   * viewer groups a group's batches as one roll without learning the
   * roller's ids. `openTo` names the players who read a secret roll in full
   * all the same, the players of a character whose token hides its name
   * (reducer/dice.ts creatureAudience). Only the DM's copy holds it. `spent`
   * is the `batch` of the attack whose critical hit this damage doubled, from
   * op version 79, which only the DM and its roller are told, as `part` is
   * (docs/design/design-v1-one-roll-once.md 14).
   */
  | { type: "dice"; tag?: string; part?: number; batch?: string; spent?: string; by: MemberId; to: "all" | "dm"; openTo?: MemberId[]; dc?: number; ac?: number; rolls: DiceRoll[] }
  /**
   * A player's ask for saves (docs/design/design-v1-player-save-spell.md 5.2):
   * written first in the op that asks, and again with `end` first in the op
   * that closes it. It reaches the DM and the players who own its caster
   * now, as the ask does. Its end reads the same whatever the saves did.
   */
  | { type: "cast"; castId: CastId; tokenId: TokenId; spell: string; slot?: number; end?: CastEnd }
  /**
   * A trap went off (docs/design/design-v1-traps.md 6.3), in the DM's trap log
   * only: the trap's name then, how, who set it off (at most 10 plain ids,
   * the rest counted in `more`), how many it hits, what each of its actions
   * did (`action` its index, -1 the pit), the indexes in `by` of creatures
   * players who do not own them could see then, and `hidden` for a private
   * springing in a player's op, whose effects wait for the DM. Its id is the
   * occurrence's. Its scene and sound let a DM viewing another scene, who
   * holds neither the trap nor its creatures, hear it and go there.
   */
  | { type: "trap"; trapId: TrapId; sceneId: SceneId; name: string; how: TrapHow; by: TokenId[]; more?: number; hits: number; did: { action: number; ok: boolean }[]; seen?: number[]; hidden?: true; sound?: TrapSound }
  /**
   * What players read when a trap goes off (6.3), in the players' trap log:
   * every one reaches every player and every table display. `by` names only
   * creatures every player saw, and each viewer gets those they see now. No
   * trap id, name or effects.
   */
  | { type: "trapSeen"; by: TokenId[]; more?: number; message: string; sound?: TrapSound }
  /** The Passive Perception hint (4.6), in the DM's trap log: this creature would notice the trap, on its scene. */
  | { type: "trapNotice"; trapId: TrapId; sceneId: SceneId; tokenId: TokenId; passive: number; dc: number }
  /**
   * A creature used one of its limited abilities, or had one given back
   * (docs/design/design-v1-combat-controls.md 8): a legendary action, Legendary
   * Resistance, an ability of its block, a class resource, or a character's
   * spell slot, Pact Magic slot or Hit Point Die (docs/design/design-v1-slots.md
   * 7). `name` is the ability's or the resource's, absent for Resistance, for
   * a plain legendary action spent by hand and for a slot or die. The private
   * parts are `cost` (a legendary action's cost above 1, or a pool's amount),
   * `left` and `max`, which reach only those who may read them when written.
   * `back` is a give back. `hidden` marks a use after a secret roll, and every
   * slot, Pact Magic and Hit Point Die line, which are the character's own:
   * both `back` and `hidden` reach only the DM and the creature's owners.
   */
  | (AboutCreature & {
      type: "use";
      what: "legendary" | "resist" | "ability" | "resource" | "slot" | "pact" | "hitDie";
      name?: string;
      cost?: number;
      left?: number;
      max?: number;
      back?: true;
      hidden?: true;
      /** A spell slot's level, or the Pact Magic slots' (docs/design/design-v1-slots.md 7). */
      level?: number;
      /** A Hit Point Die's size. */
      die?: HitDieSize;
    })
  | ClockLogEvent;

/**
 * A change of the room's clock (docs/design/design-v1-calendar.md 4.7): `date`
 * is `lineDate` as it read after the change, so renaming a month never
 * rewrites a line. `by` is a step's seconds, `why` what moved it other than
 * a step, and `from` the DM's Undo or Redo of a change. Its audience is
 * frozen when written: shared while the clock is shown, the DM's otherwise.
 */
export type ClockLogEvent = {
  type: "clock";
  date: string;
  by?: number;
  why?: "longRest" | "set" | "start";
  from?: "undo" | "redo";
  /**
   * The client id on the clock op that wrote the line, or for a DM's Undo
   * or Redo the head of the history step it named, so a device knows its
   * own lines exactly (docs/design/design-v1-calendar-c2c3.md 4.6). The DM's
   * and co-DMs' alone: a player's copy never holds it.
   */
  claim?: string;
};

/**
 * One roll of a `dice` line: its result, the label and creature asked, and
 * an attack roll's critical range. `seen` marks a roll for a token whose
 * non-owners could see it when it was written, as other token events are.
 * `initiative` marks a creature's initiative, so a roll made again from it
 * is one too and meets the order rule as it stands then. `save` names the
 * ability of a creature's save, so a roll made again from it is that save
 * again and a condition that fails it still records the fail. `hidden` marks the
 * initiative of a creature whose place in the order players did not know
 * then (docs/design/design-v1-combat-flow.md 11.3): only the DM and the creature's
 * own players get that roll. `type` is a damage roll's damage type as the
 * roller asked it (docs/design/design-v1-combat-controls.md 3.4), since a label is
 * cut to fit or typed by hand and so names no type for certain. `seenBy`
 * is the token's list on a per-player scene, as other token events carry it.
 * `unseen` marks an open roll for a token that no player could read when it was written, which nobody plays and whose
 * `seen` and `seenBy` named no one (docs/design/design-v1-combat-flow.md 11.4): the DM's Recent rolls and Log say it was
 * hidden from players, and no player's copy keeps it.
 * `hitDie` marks a Short Rest's Hit Point Die roll (docs/design/design-v1-slots.md
 * 7), which reaches only the DM and the character's own players and is
 * never made again.
 */
export type DiceRoll = DiceResult & { label?: string; tokenId?: TokenId; characterId?: CharacterId; seen?: true; seenBy?: MemberId[]; critOn?: 18 | 19 | 20; initiative?: true; save?: AbilityKey; hidden?: true; unseen?: true; type?: DamageType; hitDie?: HitDieSize };

export type LogEntry = {
  /** `"<seq>:<index>"`, so a replay can never insert the same entry twice. */
  id: string;
  at: string;
  kind: "chat" | "whisper" | "event";
  from?: MemberId;
  /** A whisper's recipients, or the one reader of a party line's copy (shared/logRings.ts). */
  to?: MemberId[];
  text?: string;
  /**
   * An edit's: the id of the message whose words this line replaces, by its
   * author, for its first audience. The message's own line never changes
   * (shared/chatEdits.ts).
   */
  revises?: string;
  data?: LogEvent;
  /** The readers of each part of a shared event line that not every player could read when it was written, and what the room keeps of a check. The DM's alone. */
  parts?: LineParts;
  /**
   * A party line's copy: the id of the DM line it copies, so the reducer
   * reads each event once (shared/logRings.ts eventLines). The DM's alone,
   * since it counts the DM's lines of its op.
   */
  copyOf?: string;
};

/**
 * Who could read each part of a shared event line when it was written, for
 * the parts that not every player could (shared/project.ts lineReach), so
 * later ownership or access only narrows them: an HP, rest, concentration
 * or death save line's numbers (`exact`), an HP or rest line's label, the
 * row a turn's take-back resumed (`to`), and each roll of a dice line by
 * its place, null for a roll every player could read. An HP line's source
 * is kept by reader instead (`source`).
 */
export type LineParts = {
  /** A correction copy's frozen authorization witnesses. Never projected to players. */
  correction?: CorrectionWitness[];
  exact?: MemberId[];
  label?: MemberId[];
  to?: MemberId[];
  rolls?: (MemberId[] | null)[];
  /**
   * An HP line's source by reader (docs/design/design-v1-damage-source.md
   * A8): indices into the stored `source.creatures`, at most two each. `""`
   * is the view of a player who owned nothing when the change was made,
   * which later joiners read, and a player has an entry only when their view
   * differs from it. Absent when every reader's view was the stored first
   * two.
   */
  source?: Record<MemberId | "", number[]>;
  /** What the room keeps of a concentration check, on a DM line and a reader's own copy too. Never projected to players. */
  check?: CheckMarks;
};

/**
 * What a concentration check's line keeps from change format 77: `on` the
 * concentrations it asks about, by effect, and `undone` that an Undo took
 * its damage back (Tx.markUndone). From change format 78 `passed` holds the
 * op that passed it, Legendary Resistance included, and whether an Undo took
 * that answer back. A failed one needs no mark: its concentration is gone.
 * `marked`, from change format 80, says that every answer to the check is on
 * record here. A check asked before may have been passed unseen, so only a
 * marked one is asked on a page opened after it
 * (docs/design/design-v1-two-at-once.md 4).
 */
export type CheckMarks = { on?: EffectId[]; undone?: true; passed?: { op: number; undone?: true }; marked?: true };

export type CorrectionWitness = {
  key: string;
  owner: boolean;
  /** A deleted companion definition remains readable as absent by its character's existing owners. */
  characterId?: string;
  /** Public Actor fields whose presence still permits reading the notice. Owners need no field test. */
  fields?: string[];
  name?: string;
};

/** Who is looking: used by projection and permissions. */
export type Viewer = { memberId: MemberId; role: "dm" | "player" };
