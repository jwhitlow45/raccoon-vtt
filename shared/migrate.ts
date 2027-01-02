import type { RoomSettings, RoomState, SceneMark, ShareMark } from "./model.ts";
import type { Op } from "./protocol.ts";
import { ownEntry } from "./records.ts";

/**
 * Snapshot and op versioning (design 16.2). A snapshot row carries the
 * schema version it was written with, and an op row the op version. Loading
 * runs the stored value through every step from its version to the current
 * one. Steps are pure functions and get tests of their own when they exist.
 *
 * A deploy writes snapshots on shutdown, so a version bump normally replays
 * no old ops at all. The op pipeline is here for the crash case.
 */
export const SNAPSHOT_VERSION = 55;
export const OP_VERSION = 80;

export type MigrationStep = {
  from: number;
  to: number;
  apply: (value: unknown) => unknown;
};

export const snapshotMigrations: MigrationStep[] = [
  // v1 had no custom monsters (design section 6). Rooms and backups from before them start with none.
  {
    from: 1,
    to: 2,
    apply: (state) => (state !== null && typeof state === "object" && !("monsters" in state) ? { ...state, monsters: {} } : state),
  },
  // v2 had no default images for SRD monsters (design section 6). Rooms and backups from before them start with none.
  {
    from: 2,
    to: 3,
    apply: (state) => (state !== null && typeof state === "object" && !("srdImages" in state) ? { ...state, srdImages: {} } : state),
  },
  // v3 had a switch for moving any token where v4 names who may (RoomSettings.playersMoveAny). On meant every player.
  {
    from: 3,
    to: 4,
    apply: (state) => {
      if (state === null || typeof state !== "object" || !("meta" in state)) return state;
      const meta = (state as { meta: unknown }).meta;
      if (meta === null || typeof meta !== "object" || !("settings" in meta)) return state;
      const settings = (meta as { settings: unknown }).settings;
      const next = moveAnyFromSwitch(settings, true);
      return next === settings ? state : { ...state, meta: { ...meta, settings: next } };
    },
  },
  // v4 had no saved encounters (design section 6). Rooms and backups from before them start with none.
  {
    from: 4,
    to: 5,
    apply: (state) => (state !== null && typeof state === "object" && !("savedEncounters" in state) ? { ...state, savedEncounters: {} } : state),
  },
  // v5 had no stamps or lights (docs/design/design-v1-maps-vision.md section 2.3). Rooms and backups from before them start with
  // none. Every other wave 3 addition is an optional field whose absence reads as before, so nothing else changes.
  {
    from: 5,
    to: 6,
    apply: (state) => {
      if (state === null || typeof state !== "object" || ("stamps" in state && "lights" in state)) return state;
      return { stamps: {}, lights: {}, ...state };
    },
  },
  // v6 had no explored layer (docs/design/design-v1-maps-vision.md sections 2.3 and 4.3.3). Rooms and backups from before it start
  // with none. Every other wave 4 addition is an optional field or a new op whose absence reads as before.
  {
    from: 6,
    to: 7,
    apply: (state) => (state !== null && typeof state === "object" && !("exploredTiles" in state) ? { ...state, exploredTiles: {} } : state),
  },
  // v7 had no journal pages, map pins or roll requests (docs/design/design-v1-dm-tools.md 2.3). Rooms and backups from before
  // them start with none. Every other wave 5 addition is an optional field, a new image variant or a new op whose absence
  // reads as before: everyone may draw, no token links a room monster, and no image is an icon.
  {
    from: 7,
    to: 8,
    apply: (state) => {
      if (state === null || typeof state !== "object" || ("journal" in state && "pins" in state && "rolls" in state)) return state;
      return { journal: {}, pins: {}, rolls: {}, ...state };
    },
  },
  // v8 had no PDF handouts (docs/design/design-v1-pdf-handouts.md 3.8). Rooms and backups from before them start with no
  // documents. A handout without `pages` is one image, so stored handouts and ops read as before.
  {
    from: 8,
    to: 9,
    apply: (state) => (state !== null && typeof state === "object" && !("handoutDocs" in state) ? { ...state, handoutDocs: {} } : state),
  },
  // v9 had no companion stat blocks (docs/design/design-v1-companion-stat-blocks.md 3.6). Rooms and backups from before them
  // start with none, and no actor links one.
  {
    from: 9,
    to: 10,
    apply: (state) => (state !== null && typeof state === "object" && !("companionBlocks" in state) ? { ...state, companionBlocks: {} } : state),
  },
  // Wave 7's one bump (docs/design/design-v1-roll-request.md 7.5): dice lines, rolled answers, their provenance and PC stat
  // blocks are optional fields and new log lines whose absence reads as before, so a v10 room is a v11 room as it is.
  // The number moves so that an older build, which would drop or misread them, refuses a v11 snapshot instead.
  { from: 10, to: 11, apply: (state) => state },
  // The order setting (docs/design/design-v1-combat-flow.md 11.4): the setting, `InitEntry.hadTurn` and `DiceRoll.hidden` are
  // optional fields whose absence reads as before, so a v11 room is a v12 room as it is. The number moves so that an
  // older build, which would ignore them and send players every row and roll the DM kept from them, refuses a v12
  // snapshot instead.
  { from: 11, to: 12, apply: (state) => state },
  // A Universal VTT import's mark (Scene.gridFromFile, docs/design/design-v1-grid-detect.md section 6) is an optional field
  // whose absence reads as before, so a v12 room is a v13 room as it is. The number moves so that an older build, whose
  // strict state schema refuses the field, refuses a v13 snapshot instead of failing on the scene.
  { from: 12, to: 13, apply: (state) => state },
  // The dragon turtle's SRD id was `dragon-tur-t-le` until the SRD import took the name from the stat block instead of
  // the index's kerning gaps. Rooms and backups from before name it that way wherever they name an SRD monster, so each
  // of those spots takes today's id (renameSrdIdsInState). An initiative row's group key keeps its spelling, since it
  // may be a name rather than an id (SRD_ID_FIELDS).
  { from: 13, to: 14, apply: (state) => renameSrdIdsInState(state) },
  // A Druid's known forms (Character.knownForms, docs/design/design-v1-known-forms.md 3.5) are an optional field whose absence
  // reads as before, so a v14 room is a v15 room as it is. The number moves so that an older build, whose strict state
  // schema refuses the field, refuses a v15 snapshot instead of failing on the character.
  { from: 14, to: 15, apply: (state) => state },
  // v15 had no players' asks for saves (docs/design/design-v1-player-save-spell.md 5.7). Rooms and backups from before them
  // start with none. The `cast` log line and an outcome's `cast` are new, and nothing stored names them.
  {
    from: 15,
    to: 16,
    apply: (state) => (state !== null && typeof state === "object" && !("casts" in state) ? { ...state, casts: {} } : state),
  },
  // Walking routes (docs/design/design-v1-movement.md 6.6): a path stop's `via`, `moved`, `cost`, `diag` and `routeSeen`, a
  // chunk's `rough` marks, an area's `slows` and a kept ruler's `walk` are optional fields whose absence reads as
  // before, so a v16 room is a v17 room as it is. The number moves so that an older build, whose strict state schema
  // refuses the fields, refuses a v17 snapshot instead of loading it under old rules.
  { from: 16, to: 17, apply: (state) => state },
  // Attached tokens (docs/design/design-v1-attach.md 8.6): a token's `attached`, a path stop's `carried`, a row's `skipRound`
  // and `markRound` and a turn start's `mounts` are optional fields whose absence reads as before, so a v17 room is a
  // v18 room as it is. The number moves so that an older build, whose strict state schema refuses the fields and whose
  // reducer would move a holder without what it carries, refuses a v18 snapshot instead of loading it under old rules.
  { from: 17, to: 18, apply: (state) => state },
  // v18 had no traps (docs/design/design-v1-traps.md 6.6). Rooms and backups from before them start with none and both trap
  // logs empty. The number moves so that an older build, whose strict state schema refuses them, refuses a v19
  // snapshot instead of loading it without its traps.
  {
    from: 18,
    to: 19,
    apply: (state) => {
      if (state === null || typeof state !== "object" || ("traps" in state && "trapLog" in state && "trapSeen" in state)) return state;
      return { ...state, ...(!("traps" in state) ? { traps: {} } : {}), ...(!("trapLog" in state) ? { trapLog: [] } : {}), ...(!("trapSeen" in state) ? { trapSeen: [] } : {}) };
    },
  },
  // A character's D&D Beyond sync record (Character.ddbSync, docs/design/design-v1-resync.md 4) is an optional field whose
  // absence reads as before, so a v19 room is a v20 room as it is. The number moves so that an older build, whose
  // strict state schema refuses the field, refuses a v20 snapshot instead of failing on the character.
  { from: 19, to: 20, apply: (state) => state },
  // The log keeps each audience's lines apart (op version 19, shared/logRings.ts): a party line's copies carry their
  // reader in `to`, and a shared line the readers of its parts in `parts`, a new optional field. A v20 room holds
  // neither and is a v21 room as it is. The number moves so that an older build, which would show a copy and its `to`
  // to whoever plays its creature then, refuses a v21 snapshot instead of loading it.
  { from: 20, to: 21, apply: (state) => state },
  // Combat uses (docs/design/design-v1-combat-controls.md 3.6): an actor's spent `uses`, its `hurt` and `turnRecord`, a
  // character's `resources` and a saved turn's `turnUses` are optional fields whose absence reads as before, so a v21
  // room is a v22 room as it is. The number moves so that an older build, whose strict state schema refuses the fields
  // and whose reducer would drop them on the next turn, refuses a v22 snapshot instead of loading it.
  { from: 21, to: 22, apply: (state) => state },
  // Class resources from D&D Beyond (docs/design/design-v1-ddb-resources.md 5): a sync record's `res` and its `r:` markers in
  // `gone` are new, and absent reads as before, so a v22 room is a v23 room as it is. The number moves so that an older
  // build, whose strict state schema refuses `res` and an `r:` marker, refuses a v23 snapshot instead of loading it.
  { from: 22, to: 23, apply: (state) => state },
  // Per-player vision (docs/design/design-v1-per-player-vision.md 6.7): each per-player scene's sight holder list and each
  // holder's explored layer, two collections a v23 room lacks, start empty, so every scene is a whole-party one as it
  // was. A scene's `perPlayer` and the marks' `seenBy` and `toSeenBy` are new optional fields. The number moves so that
  // an older build, which would show every player the party's sight on a per-player scene, refuses a v24 snapshot.
  {
    from: 23,
    to: 24,
    apply: (state) => {
      if (state === null || typeof state !== "object" || ("holders" in state && "exploredBy" in state)) return state;
      const room = state as Record<string, unknown>;
      return { ...room, holders: room.holders ?? {}, exploredBy: room.exploredBy ?? {} };
    },
  },
  // Hex grids, phase H1 (docs/design/design-v1-hex-grids.md section 7): a scene's `gridShape`, the room's `newScenes`, a
  // stationary emanation's `size` and the stamps of a chunk, a trap and a fog draft are optional fields whose absence
  // reads as squares, so a v24 room is a v25 room as it is. The number moves so that an older build, which would draw a
  // hex scene as squares and read its hexes as squares, refuses a v25 snapshot instead of loading it.
  { from: 24, to: 25, apply: (state) => state },
  // The isometric view (docs/design/design-v1-isometric-view.md 7): a scene's `suggestedView` is a new optional field whose
  // absence reads as Top-down, so a v25 room is a v26 room as it is. The number moves so that an older build, whose
  // strict state schema refuses the field, refuses a v26 snapshot instead of loading it.
  { from: 25, to: 26, apply: (state) => state },
  // Map discovery (docs/design/design-v1-map-discovery.md 5.5): players' memory, each holder's, the played marks and the scenes
  // whose memory shares the room's free space, four collections a v26 room lacks, start empty. The upgrade step
  // (mapDiscoveryUpgrade) fills the marks, but only once replay has recovered every op stored before it, so it is no
  // part of this step, which sees the snapshot alone (ASTRA-31). The number moves so that an older build, which would
  // send players the whole build and drop what they remember, refuses a v27 snapshot.
  {
    from: 26,
    to: 27,
    apply: (state) => {
      if (state === null || typeof state !== "object") return state;
      const room = state as Record<string, unknown>;
      if ("memory" in room && "memoryBy" in room && "playedScenes" in room && "memoryShared" in room) return state;
      return { ...room, memory: room.memory ?? {}, memoryBy: room.memoryBy ?? {}, playedScenes: room.playedScenes ?? {}, memoryShared: room.memoryShared ?? {} };
    },
  },
  // Hex grids, phase H2 (docs/design/design-v1-hex-grids.md section 7): a hex scene may now hold free walls, difficult ground
  // under hex keys with its chunk's stamp, traps other than pits, links and squeezing creatures, all in fields a v27
  // room already has, so a v27 room is a v28 room as it is. The number moves so that an H1 build, which would read a
  // hex scene's walls, difficult ground and traps by squares, refuses a v28 snapshot instead of loading it.
  { from: 27, to: 28, apply: (state) => state },
  // Hex grids, phase H3 (docs/design/design-v1-hex-grids.md section 7): a hex scene's fog draft may now hold Reveal room's
  // shapes of hex keys with the draft's stamp, and later in the phase heights, stairs and pits under hex keys, all in
  // fields a v28 room already has, so a v28 room is a v29 room as it is. A hex stair's mark is one of six facings, "0"
  // to "5", characters no v28 room holds. The number moves so that an H2 build, which would read a hex scene's Reveal
  // room keys as squares and refuse those facings, refuses a v29 snapshot instead of loading it.
  { from: 28, to: 29, apply: (state) => state },
  // Correction events extend the closed log union. Older readers must refuse even with no replay tail.
  { from: 29, to: 30, apply: (state) => state },
  // Save outcome status is optional. Older readers must refuse this boundary even without a ledger.
  { from: 30, to: 31, apply: (state) => state },
  // The in-game clock, phase C1 (docs/design/design-v1-calendar.md 6.6): the room's `clock` and a character's `longRest`
  // are optional, and absent reads as none, so a v31 room is a v32 room as it is. The number moves so that an older
  // build, which knows neither, refuses a room with a clock rather than load it and send players a hidden one.
  { from: 31, to: 32, apply: (state) => state },
  // Weather (docs/design/design-v1-weather.md 9.4): a scene's `weather` is optional, and absent reads as clear and calm,
  // so a v32 room is a v33 room as it is. The number moves so that an older build, whose strict state schema refuses
  // the field, refuses a v33 snapshot instead of loading it.
  { from: 32, to: 33, apply: (state) => state },
  // Snap off for a drag (docs/design/design-v1-snap-off.md 5.7): a token's `nudge` is optional, and absent reads as drawn on its
  // spot, so a v33 room is a v34 room as it is. The number moves so that an older build, whose strict state schema refuses
  // the field, refuses a v34 snapshot instead of loading it.
  { from: 33, to: 34, apply: (state) => state },
  // Animated maps (docs/design/design-v1-animated-maps.md 9.4): a map's and a phase's `video` are optional, and absent
  // reads as a still map, so a v34 room is a v35 room as it is. The number moves so that an older build, whose strict
  // state schema refuses the field, refuses a v35 snapshot instead of loading it.
  { from: 34, to: 35, apply: (state) => state },
  // Synced music and sound (docs/design/design-v1-music.md 6.7): the room's `sounds`, `playlists` and `playing`, a scene's
  // `sound` and the `soundNames` setting are optional, and absent reads as an empty library and silence, so a v35 room is
  // a v36 room as it is. The number moves so that an older build, whose strict state schema refuses them, refuses a v36
  // snapshot instead of loading it and sending players what the DM keeps.
  { from: 35, to: 36, apply: (state) => state },
  // Turned and stretched videos (docs/design/design-v1-video-turns.md 9): a map's and a phase's `video` may carry `turn`,
  // `mirror` and `displayWidthPx`, and absent reads as plain, as every stored video is, so a v36 room is a v37 room as it
  // is. The number moves so that an older build, whose strict state schema refuses the fields, refuses a v37 snapshot
  // instead of loading it and drawing a turned video on its side.
  { from: 36, to: 37, apply: (state) => state },
  // The queue (docs/design/design-v1-music-player.md 6.5): a music run's `shuffle` is optional, and absent reads as off, so
  // a v37 room is a v38 room as it is. The number moves so that an older build, whose strict state schema refuses the
  // field, refuses a v38 snapshot instead of loading it.
  { from: 37, to: 38, apply: (state) => state },
  // Only DM devices play (docs/design/design-v1-sound-dm-only.md 8): the `soundDmOnly` setting is optional, and absent
  // reads as off, so a v38 room is a v39 room as it is. The number moves so that an older build, whose strict state
  // schema refuses the field, refuses a v39 snapshot instead of loading it and sending players the sound.
  { from: 38, to: 39, apply: (state) => state },
  // Secret door covers (docs/design/design-v1-maps-vision.md 2.1): a grid edge's door may carry `cover`, and absent reads
  // as the look a door had before, so a v39 room is a v40 room as it is, byte for byte, and every stored restore's guard
  // still matches. No step gives an old door a cover. The number moves so that an older build refuses a v40 snapshot
  // instead of loading it: its `unlocked` would send a found door's cover to players, and its map step would write the
  // cover into memory, fail its own check of that op and fall back to the forget that fails closed.
  { from: 39, to: 40, apply: (state) => state },
  // Time spans (docs/design/design-v1-calendar-c2c3.md 4.7): an effect's `ends` and a clock line's `claim` are optional,
  // and absent reads as before, so a v40 room is a v41 room as it is. The number moves so that an older build, which
  // loads stored state without the import's check and would send an effect's `ends` whole to players, a hidden clock's
  // time included, refuses a v41 snapshot instead of loading it.
  { from: 40, to: 41, apply: (state) => state },
  // Time of day light (docs/design/design-v1-calendar-c2c3.md 6.6): a scene's `byClock` and the clock's `daylight` are
  // optional, and absent reads as before, so a v41 room is a v42 room as it is. The number moves so that an older build,
  // which loads stored state without the import's check and sends a scene's vision whole to players, refuses a v42
  // snapshot instead of loading it and telling them a clock exists.
  { from: 41, to: 42, apply: (state) => state },
  // Several floors in one scene (docs/design/design-v1-floors.md 9): a scene's `floor` and the room's `openFloors` are
  // optional, and absent reads as a scene with one floor and no floor reached, so a v42 room is a v43 room as it is. The
  // number moves so that an older build, which loads stored state without the import's check and knows nothing of
  // floors, refuses a v43 snapshot instead of loading it: its Delete would remove a main floor alone and leave the other
  // floors naming a scene that is gone, and it would project only the start floor, dropping every creature off it from
  // players' trackers.
  { from: 42, to: 43, apply: (state) => state },
  // The room count (COUNT_SNAPSHOT_VERSION): a room's state holds no new field, so a v43 room is a v44 room as it is. The
  // number moves so that an older build, which numbers new log lines and turns by the op sequence, refuses a room this
  // one saved. The count can run ahead of that sequence, so the older build would number a line with an id one already
  // holds.
  { from: 43, to: 44, apply: (state) => state },
  // Stairs and ladders between floors (docs/design/design-v1-floors.md phase 2, FLOOR_LINKS_SNAPSHOT_VERSION): the
  // room's `floorLinks` and a path's `prior` are optional, and absent reads as none, so a v44 room is a v45 room as it
  // is. The number moves so that an older build refuses a v45 snapshot instead of loading it: it would keep creatures
  // on floors only stairs let them reach, drop the feet a turn took on floors left, and leave ends naming a floor it
  // removed.
  { from: 44, to: 45, apply: (state) => state },
  // Creature numbers the table gives (NUMBERING_SNAPSHOT_VERSION): a token's `met`, a scene's `numbers` and the room's
  // `numbering` are optional, and absent reads as none, so a v45 room is a v46 room as it is. The numbering upgrade
  // (needsNumberingUpgrade) settles an older room's numbers once, after its stored ops replay, since it reads sight.
  // The number moves so that an older build refuses a room this one saved, whose numbers it would not keep.
  { from: 45, to: 46, apply: (state) => state },
  // Player limits (PLAYER_LIMITS_SNAPSHOT_VERSION): a share mark's `share` is optional, and absent reads as not written
  // yet, so a v46 room is a v47 room as it is. Old automatic Unconscious conditions are not converted here: the load
  // converts them after the stored ops replay (persistence.ts), since a stored op may name one by its old id. The
  // number moves so that an older build refuses a room this one saved, whose fixed shares and conditions it would not
  // keep.
  { from: 46, to: 47, apply: (state) => state },
  // Openings between floors, phase 4 (docs/design/design-v1-floors.md, OPENINGS_SNAPSHOT_VERSION): an end's `opening`
  // kind and `hidden`, a trap's `below` and the room's `falls` are new, and absent reads as before, so a v47 room is a v48
  // room as it is. The number moves so that an older build refuses a v48 snapshot instead of loading it: it would draw an
  // opening as a ladder and let a creature climb it, send players a hidden end and drop the fall cards. The room's first
  // commit at change format 64 carries this snapshot (server/rooms/actor.ts #countSnapshotDue), so no older build ever
  // loads a room part way through ops it does not know.
  { from: 47, to: 48, apply: (state) => state },
  // Walks that end with their turn (WALK_TRIM_SNAPSHOT_VERSION): a history step's `walks`, an effect line's `hide` and
  // `show` actions and the room's `dmLogShed` are new, and absent reads as before, so a v48 room is a v49 room as it is.
  // The number moves so that an older build refuses a v49 snapshot instead of loading it: its strict schema refuses each
  // of them, and it would keep a walk on its creature past its turn. The room's first commit at change format 65
  // carries this snapshot (server/rooms/actor.ts #countSnapshotDue).
  { from: 48, to: 49, apply: (state) => state },
  // Version 8 ids (SEALED_IDS_SNAPSHOT_VERSION): no field changes shape, so a v49 room is a v50 room as it is. A room's
  // first load on this build gives a version 8 id to each version 7 one no player's copy or readable line names
  // (server/rooms/reid.ts), after its stored ops replay, and stores the room at this version with it, so that runs
  // once. The number moves so that an older build refuses a v50 snapshot instead of loading it.
  { from: 49, to: 50, apply: (state) => state },
  // Spell slots and Hit Point Dice (docs/design/design-v1-slots.md, SLOTS_SNAPSHOT_VERSION): a character's `classes`,
  // `spent` and `useRev` are optional, and absent reads as none, so a v50 room is a v51 room as it is. The number moves
  // so that an older build refuses a v51 snapshot instead of failing on the character, which its strict schema refuses.
  // No first commit forces this snapshot, since only a version 68 op writes the fields.
  { from: 50, to: 51, apply: (state) => state },
  // 3D models on pictures (docs/design/design-v1-token-models.md 4.2, MODELS_SNAPSHOT_VERSION): an image's `model` is
  // optional, and absent reads as none, so a v51 room is a v52 room as it is. The number moves so that an older build
  // refuses a v52 snapshot instead of failing on the image, which its strict schema refuses. No first commit forces this
  // snapshot, since only a version 69 op writes the field.
  { from: 51, to: 52, apply: (state) => state },
  // Opportunity Attack notices (docs/design/design-v1-opportunity-attacks.md 4, OPPORTUNITY_SNAPSHOT_VERSION): the room
  // settings' `opportunityNotices` is optional, and absent reads as on, so a v52 room is a v53 room as it is. The number
  // moves so that an older build refuses a v53 snapshot instead of failing on the settings, which its strict schema
  // refuses. No first commit forces this snapshot, since only a version 70 op writes the field.
  { from: 52, to: 53, apply: (state) => state },
  // A prepared party (docs/design/design-v1-prepared-party.md 5, PARTY_SNAPSHOT_VERSION): a character's `party` mark is
  // optional, and absent reads as unmarked, so a v53 room is a v54 room as it is, with nobody new in its party. The
  // number moves so that an older build refuses a v54 snapshot instead of failing on the character, which its strict
  // schema refuses. No first commit forces this snapshot, since only a version 73 op writes the field.
  { from: 53, to: 54, apply: (state) => state },
  // Characters that are the DM's own (DM_CHARACTERS_SNAPSHOT_VERSION): a character's `linesFrom` is optional, and absent
  // reads as none, so a v54 room is a v55 room as it is. The upgrade itself (needsDmCharactersUpgrade) runs once an
  // older room's stored ops have replayed, since they read the marks and settings it writes. The number moves so that
  // an older build refuses a v55 snapshot instead of failing on the character, which its strict schema refuses.
  { from: 54, to: 55, apply: (state) => state },
  // No step moves a square trip wire's imported 1/64 ends onto half cells (FU43-DATA-01). A snapshot migrates before its
  // stored ops replay, so a moved end would change what a stored walk springs and what a stored restore's guard matches.
  // The rules take such a wire as it stands instead (server/rooms/squareWires.legacy.test.ts).
];

/**
 * Settings from before RoomSettings.playersMoveAny, with the switch turned
 * into who may: every player when it was on, none when it was off. A whole
 * room's settings (`whole`) gain the default when they had neither. A patch
 * without the switch is left as it was.
 */
function moveAnyFromSwitch(settings: unknown, whole: boolean): unknown {
  if (settings === null || typeof settings !== "object") return settings;
  if ("playersMoveAny" in settings && !("playersMoveAnyToken" in settings)) return settings;
  const { playersMoveAnyToken, ...rest } = settings as Record<string, unknown>;
  if ("playersMoveAny" in rest) return rest;
  if (playersMoveAnyToken === undefined) return whole ? { ...rest, playersMoveAny: "none" } : settings;
  return { ...rest, playersMoveAny: playersMoveAnyToken === true ? "all" : "none" };
}

/**
 * Replay checks every stored op with today's protocol schema, after these
 * steps (server/rooms/persistence.ts). So a rule that tightens later, such
 * as a shorter bound or a character newly refused in names, would make the
 * older ops that broke it fail replay and leave their rooms read-only. A
 * change that tightens the protocol therefore bumps OP_VERSION and adds a
 * step here that brings older ops within the new rule: trim, replace, or
 * turn the op into one that changes nothing.
 */
export const opMigrations: MigrationStep[] = [
  {
    // v1 ops name the switch for moving any token (snapshot step 3 to 4). A
    // settings change takes the new setting. An undo that put back the room
    // meta puts back settings in the new shape, and drops its guard, a hash
    // of the meta in the old shape that no replayed state can match now. It
    // matched when the op was first applied, or the op would not be stored.
    //
    // v1 ops also ran before a turn recorded where it began
    // (Encounter.turnStart). Replayed now, a turn advanced, a removal that
    // passes the turn on, or a turn taken back leaves the encounter, and the
    // history that taking a turn back reads, holding a spot they did not hold
    // then. So an undo that put back either drops its guard the same way.
    from: 1,
    to: 2,
    apply: (op) => {
      if (op === null || typeof op !== "object" || !("t" in op)) return op;
      const o = op as { t: unknown; settings?: unknown; entries?: unknown };
      if (o.t === "room.update" && o.settings !== undefined) return { ...o, settings: moveAnyFromSwitch(o.settings, false) };
      if (o.t === "sys.restore" && Array.isArray(o.entries)) {
        return {
          ...o,
          entries: o.entries.map((entry: unknown) => {
            if (entry === null || typeof entry !== "object") return entry;
            const key = (entry as { key?: unknown }).key;
            if (key !== "meta" && key !== "encounter" && key !== "encounterHistory") return entry;
            const { expectHash: _guard, ...rest } = entry as { value?: unknown; expectHash?: unknown };
            const value = rest.value;
            if (key !== "meta" || value === null || typeof value !== "object" || !("settings" in value)) return rest;
            return { ...rest, value: { ...value, settings: moveAnyFromSwitch((value as { settings: unknown }).settings, true) } };
          }),
        };
      }
      return op;
    },
  },
  {
    // v2 ops ran before a creature's moves on its turn were recorded on its
    // token (Token.path), and before a turn's start carried the seq that
    // names the turn (TurnStart.seq). Replayed now, a move of the active
    // creature leaves its token holding a path it did not hold then, a move
    // of any other token drops one, and a turn advanced, passed on by a
    // removal or taken back leaves the encounter and its history holding a
    // seq they did not hold. So an undo that put back a token, the
    // encounter or its history drops its guard, as in step 1 to 2. Its
    // value is what it put back then, without a path, which is what the
    // room held after it then.
    from: 2,
    to: 3,
    apply: (op) => {
      if (op === null || typeof op !== "object" || !("t" in op)) return op;
      const o = op as { t: unknown; entries?: unknown };
      if (o.t !== "sys.restore" || !Array.isArray(o.entries)) return op;
      return {
        ...o,
        entries: o.entries.map((entry: unknown) => {
          if (entry === null || typeof entry !== "object") return entry;
          const key = (entry as { key?: unknown }).key;
          const unguarded = key === "encounter" || key === "encounterHistory" || (typeof key === "string" && key.startsWith("token:"));
          if (!unguarded) return entry;
          const { expectHash: _guard, ...rest } = entry as { expectHash?: unknown };
          return rest;
        }),
      };
    },
  },
  {
    // v3 ops ran while a creature revealed on its turn (`fogExemptAuto`)
    // counted as seen by players wherever it stood. Since the decision of
    // 2026-10-14 it follows the fog and the party's sight like any other
    // creature, which changes the `seen` marks the reducer stores (a turn's
    // start, path stops, log lines and a copied ruler's visibility) and
    // whether a player's guarded Next or Previous finds the acting row in
    // their view. Their shape is unchanged. Replay hands the reducer each
    // row's stored version instead (`Env.opVersion`, see
    // `revealSeenAnywhere`), so a v3 op runs by the old rule and replays to
    // the state it made then, and a later restore's guard still matches.
    from: 3,
    to: 4,
    apply: (op) => op,
  },
  {
    // v4 ops ran while healing did nothing to the dead, a set of HP left a
    // dead creature dead, and the DM's Revive kept whatever HP a dead
    // creature held (docs/design/design-v1-combat-flow.md 3.4 and 3.5). Their shape
    // is unchanged. As in step 3 to 4, replay hands the reducer the stored
    // version (`healRevivesDead`, `reviveToOne`), so a v4 op makes the state
    // it made then, and a later restore's guard still matches.
    //
    // Deploy: nothing to run. The first op after it is stored at version 5.
    // Rollback: an older build refuses to migrate a version 5 op down
    // (runMigrations), so a room whose log holds one would not load there.
    // Rolling back past this build needs a snapshot taken after the last op,
    // which a clean shutdown writes, or a backup from before the deploy.
    // An older build reads such a snapshot without checking its schema
    // (server/rooms/persistence.ts) and ignores the new fields: companions
    // act as plain tokens, `healRevives` does nothing, Revive keeps the HP
    // it found, and a party companion's HP follows its own `hpVisibility`.
    // Nothing new reaches players there, since the older token projection
    // lists the fields it sends and saved steps are the DM's. An export from
    // this build is refused by an older build's import, whose schema is strict.
    from: 4,
    to: 5,
    apply: (op) => op,
  },
  {
    // v5 ops ran under two rules that version 6 changes, at one boundary.
    //
    // A size change on the acting creature's turn was a move: a token
    // update with a size and a place recorded a counted stop on its path,
    // and one with a size alone recorded nothing. From v6 a resize is not
    // movement: the old size goes on every earlier stop (PathStop.footprint)
    // and the resize appends an uncounted stop
    // (docs/design/design-v1-token-window.md 8.7).
    //
    // A patch that set an actor's `srdId` alone kept a `monsterId` it held.
    // From v6 an actor links one stat block, and setting any of `srdId`,
    // `monsterId` and `blockId` clears the other two
    // (docs/design/design-v1-companion-stat-blocks.md 3.2, rule 1).
    //
    // The shape of every op is unchanged, so as in step 4 to 5, replay hands
    // the reducer the stored version (`resizeStop`, `oneLinkPerActor`), and
    // a v5 op makes the state it made then.
    //
    // Deploy: nothing to run. The first op after it is stored at version 6.
    // Rollback: an older build refuses to migrate a version 6 op down
    // (runMigrations), and a version 10 snapshot too, and its state schema
    // refuses a path stop holding `footprint`, so a room that stored any of
    // them loads only on this build or later. Rolling back past it needs
    // the backup taken before the update.
    from: 5,
    to: 6,
    apply: (op) => op,
  },
  {
    // Wave 7's one bump (docs/design/design-v1-dice.md 12, docs/design/design-v1-roll-request.md
    // 7.5), made by the first wave 7 build that landed, the dice's. Its new ops
    // (`sys.dice`, which the server stores in place of each roll) are new
    // shapes, and every older op keeps its shape, so the step is the identity.
    // Every wave 7 rule that must replay older ops by their old rules, such
    // as an answer's provenance, gates on this same number.
    //
    // Deploy: back up the database just before (docs/self-hosting.md, Updating). The first
    // op after it is stored at version 7, and the shutdown writes version 11
    // snapshots. Rollback: an older build refuses to migrate a version 7 op
    // or a version 11 snapshot down (runMigrations), so those rooms would
    // not load there. Going back restores that backup, losing the play since.
    from: 6,
    to: 7,
    apply: (op) => op,
  },
  {
    // v7 ops ran before a row recorded that its turn had come
    // (`InitEntry.hadTurn`, docs/design/design-v1-combat-flow.md 11.4). Replayed
    // under a rule that records it, a turn advanced or passed on by a
    // removal would leave the encounter and its history holding a field
    // they did not hold then, and a later restore's guard would no longer
    // match. Their shape is unchanged, so as in step 4 to 5, replay hands
    // the reducer the stored version (`marksHadTurn`), and a v7 op makes the
    // state it made then. The new `initiative` mark on a roll is a field an
    // older build's strict schema refuses in a stored `sys.dice`, which the
    // version makes that build refuse cleanly instead.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 8, and the shutdown writes version 12 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 7,
    to: 8,
    apply: (op) => op,
  },
  {
    // `scene.create` takes a Universal VTT import's mark (`gridFromFile`,
    // docs/design/design-v1-grid-detect.md section 6). Older ops lack it and
    // replay as they were, so the step is the identity. An older build's
    // strict schema refuses the mark in a stored create, which the version
    // makes that build refuse cleanly instead.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 9, and the shutdown writes version 13 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 8,
    to: 9,
    apply: (op) => op,
  },
  {
    // The dragon turtle's SRD id, as in snapshot step 13 to 14: a v9 op
    // names it `dragon-tur-t-le` wherever it names an SRD monster, and
    // takes today's id there (renameSrdIdsInOp). A group key keeps its
    // spelling, as in the room. A stored restore keeps its guards, though a
    // hash guard may have hashed a value that held the old id, which no
    // migrated room holds. Replay hands the reducer the stored version
    // instead, as in step 3 to 4, and a v9 guard also matches the entity
    // spelled the old way (`oldSrdIdGuards`, `withOldSrdIds`). So a guard
    // still refuses a change that really happened since. A v9 op that keys a
    // new row by its token's SRD id keys it by the old spelling, as its
    // build did (`storedSrdId`), so the rows a later guard hashed come back
    // as they were.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 10, and the shutdown writes version 14 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), and it would not know the new id anyway, so going
    // back restores that backup, losing the play since.
    from: 9,
    to: 10,
    apply: (op) => renameSrdIdsInOp(op),
  },
  {
    // `character.update` takes a Druid's known forms (`knownForms`,
    // docs/design/design-v1-known-forms.md 3.5). Older ops lack them and replay as
    // they were, so the step is the identity, and no rule gates on it. An
    // older build's strict schema refuses the field in a stored update,
    // which the version makes that build refuse cleanly instead.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 11, and the shutdown writes version 15 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 10,
    to: 11,
    apply: (op) => op,
  },
  {
    // A player's ask for saves (docs/design/design-v1-player-save-spell.md 5.7):
    // two new ops, `cast.ask` and `cast.close`, and an optional `cast` on
    // `actor.outcome`. No older op names a cast, and an outcome without one
    // applies as before, so the step is the identity and no rule gates on
    // it. An older build's strict schemas refuse the new ops and field,
    // which the version makes that build refuse cleanly instead.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 12, and the shutdown writes version 16 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 11,
    to: 12,
    apply: (op) => op,
  },
  {
    // Walking routes (docs/design/design-v1-movement.md 6.6): `token.move` may
    // carry a `route`, `build.rough` marks difficult ground, an area may
    // carry `slows`, a kept ruler `walk`, and a restore `routes`. No older op
    // holds any of them, so the step is the identity. What the reducer
    // writes on its own, a path stop's `moved`, `cost`, `diag`, `via` and
    // `routeSeen` and the sums of a join, it writes only from this version
    // (walksRoutes), so an older op's token and its restore guard replay
    // bit for bit as before. So does the area sweep along a leg.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 13, and the shutdown writes version 17 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 12,
    to: 13,
    apply: (op) => op,
  },
  {
    // Attached tokens (docs/design/design-v1-attach.md 8.6): `token.attach` and
    // `token.detach` are new, and no older op names them, so the step is the
    // identity. What the reducer writes on its own, a holder's group moving
    // with it, the link pass, a carried leg's mark, a mount's path and its
    // turn's `mounts`, `skipRound` and `markRound`, it writes only from this
    // version (`attaches`). Older ops never meet a link, so the gate changes
    // nothing they did and keeps the boundary exact.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 14, and the shutdown writes version 18 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 13,
    to: 14,
    apply: (op) => op,
  },
  {
    // Traps (docs/design/design-v1-traps.md 6.6): the trap ops, `door.set`'s `by`
    // and `actor.outcome`'s `trap` are new, which an older build's strict
    // schemas refuse. No op stored before can meet a trap, so replay of an
    // older op writes no trap field. The one rule traps change for every
    // move, the area sweep of a teleport, keeps today's straight sweep below
    // this version (`trapsGoOff`). A player's open without `by` is a
    // permission rule, which replay does not run.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 15, and the shutdown writes version 19 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 14,
    to: 15,
    apply: (op) => op,
  },
  {
    // Re-sync from D&D Beyond (docs/design/design-v1-resync.md 4): `character.update`
    // gains `ddbSync` in its patch and `expect` beside it, which an older
    // build's strict schemas refuse. No op stored before names either, so
    // the step is the identity. What the reducer writes on its own, a
    // record's `at` and the record's removal with the block, it writes only
    // from this version (`syncsFromDdb`). `expect` is checked where ops
    // arrive, never on replay.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 16, and the shutdown writes version 20 snapshots.
    // Rollback: an older build refuses to migrate either down
    // (runMigrations), so going back restores that backup, losing the play
    // since.
    from: 15,
    to: 16,
    apply: (op) => op,
  },
  {
    // Follow-up batch 20 (docs/design/design-v1-traps.md 6.6, docs/design/design-v1-attach.md
    // 8.6): no op changes shape, so the step is the identity. Two rules the
    // reducer replays an op by change from this version: a stopping trap
    // stops a walker at the first spot at or after it goes off where it may
    // stand, a pit that opens under one that fits in it once it lies wholly
    // over the opening (`stopsOnTrap`), and a walk that leaves a holder on
    // the ground starts on the ground under its own footprint
    // (`walksOffFromGround`).
    // Older ops replay by the rules they were written under, so a stored
    // restore's hash guards still match.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 17, and the shutdown writes version 20 snapshots, as
    // before. Rollback: an older build refuses to migrate a version 17 op
    // down (runMigrations), so a room whose log holds one after its last
    // snapshot would not load there. A clean shutdown writes a snapshot
    // after the last op, and an older build loads it, since nothing stored
    // changed shape. So only a room with version 17 ops after its last
    // snapshot needs the backup from before the deploy.
    from: 16,
    to: 17,
    apply: (op) => op,
  },
  {
    // Follow-up batch 21 (docs/design/design-v1-attach.md 7.1 and 8.6, reviews
    // FU21A-OP-1 and FU21A-OP-2): no op changes shape, so the step is the
    // identity. Two rules the reducer replays an op by change from this
    // version: a rider whose initiative row some player cannot see shares
    // no turn with its mount and leads no mount's row, at a controlled ride,
    // at a turn's start and at an undo that puts a ride back
    // (`hiddenRowsShareNoMount`), and a Next that reveals a hidden row
    // writes a new row, so Previous puts back the hidden one
    // (`revealsRowAnew`). Older ops replay by the rules they were written
    // under, so a stored restore's hash guards still match.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 18, and the shutdown writes version 20 snapshots, as
    // before. Rollback: an older build refuses to migrate a version 18 op
    // down (runMigrations), so a room whose log holds one after its last
    // snapshot would not load there. A clean shutdown writes a snapshot
    // after the last op, and an older build loads it, since nothing stored
    // changed shape. So only a room with version 18 ops after its last
    // snapshot needs the backup from before the deploy.
    from: 17,
    to: 18,
    apply: (op) => op,
  },
  {
    // Follow-up batch 23 (design 7.3, Log): no op changes shape, so the
    // step is the identity. The log keeps each audience's lines apart from
    // this version (`logsByAudience`, shared/logRings.ts), each line's
    // readers fixed by the real projection of the room as its op leaves it
    // (lineReach): a line no player could read counts on from DM_LINE_BASE,
    // one only some players could read is such a line, with a copy for each
    // reader in their own run from PARTY_LINE_BASE, and each ring drops only
    // its own oldest, so a line one viewer never receives never moves
    // another's. Older ops replay by the one ring they were written under,
    // so their line ids are the ones the archive holds, and the reducer's
    // reads of the log, such as an area's once a turn, answer as they did.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 19, and the shutdown writes version 21 snapshots
    // (snapshotMigrations). Rollback: restore the backup taken before the
    // deploy, as for any snapshot version bump. An older build refuses a
    // version 21 snapshot and a version 19 op (runMigrations), so it never
    // shows a copy or the readers it names to a player.
    from: 18,
    to: 19,
    apply: (op) => op,
  },
  {
    // Combat uses (docs/design/design-v1-combat-controls.md 3.6): `actor.use`,
    // `actor.prompt` and `actor.rechargeRoll` are new, and a death roll's
    // `record`, a hit's `types`, a roll's `type`, an outcome's `quiet` and
    // In lair's `counts` are new optional fields, so no stored op changes
    // shape and the step is the identity. The reducer writes what a turn
    // start adds from this version (`combatUses`): turn records, their
    // resets, the pips of the turn's other creatures, the marked-time rule,
    // a saved turn's `turnUses`, the damage types taken and the clear at a
    // fight's end, and a Legendary Resistance's use line in a group save's
    // outcome. Older ops replay by the rules they were written under, so a
    // stored restore's hash guards still match and no line id moves.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 20, and the shutdown writes version 22 snapshots
    // (snapshotMigrations). Rollback: restore the backup taken before the
    // deploy, as for any snapshot version bump. An older build refuses a
    // version 22 snapshot and a version 20 op (runMigrations).
    from: 19,
    to: 20,
    apply: (op) => op,
  },
  {
    // Follow-up batch 26 (design 9.4, Previous): no op changes shape, so
    // the step is the identity. From this version a Next names in its saved
    // step the row flags it changed (`EncounterSnapshot.turnFlags`), and a
    // Previous takes back only what Next did: the round, the active row and
    // its turn start, and those flags (`takesBackTurnOnly`). Rows the DM
    // added, removed or changed during the turn stay as the DM left them.
    // Older ops replay by the rule they were written under, where Previous
    // put back the step's whole encounter, so a stored restore's hash
    // guards still match.
    //
    // `turnFlags` is a new optional field of a saved step, and the snapshot
    // number stays at 22. An older build loads such a snapshot, whose
    // reducer ignores the field and puts back the whole encounter as it
    // always did, so nothing reads under a rule it was not written for.
    // Only its strict import schema refuses the field, as an older build's
    // import refuses any newer export.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 21. Rollback: an older build refuses to migrate a
    // version 21 op down (runMigrations), so a room whose log holds one
    // after its last snapshot would not load there. A clean shutdown writes
    // a snapshot after the last op, and an older build loads it. So only a
    // room with version 21 ops after its last snapshot needs the backup from
    // before the deploy.
    from: 20,
    to: 21,
    apply: (op) => op,
  },
  {
    // Class resources from D&D Beyond (docs/design/design-v1-ddb-resources.md 5):
    // a `character.update`'s resources may carry `used`, its record `res`
    // and `r:` markers, and its `expect` the part `resources`, all new
    // optional fields, so no stored op changes shape and the step is the
    // identity. An older op never sends `used`, so the reducer keeps each
    // count spent by id as it did when the op was written.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 22, and the shutdown writes version 23 snapshots
    // (snapshotMigrations). Rollback: restore the backup taken before the
    // deploy, as for any snapshot version bump. An older build refuses a
    // version 23 snapshot and a version 22 op (runMigrations).
    from: 21,
    to: 22,
    apply: (op) => op,
  },
  {
    // Per-player vision (docs/design/design-v1-per-player-vision.md 6.7): a
    // scene's vision may carry `perPlayer`, `sys.explore` its `members` and
    // `join`, and `vision.holders` is new, so no stored op changes shape and
    // the step is the identity. From this version a vision patch without
    // `perPlayer` keeps the scene's, and `perPlayer: false` clears it. No
    // older op ever met a per-player scene, so every one replays as it was.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 23, and the shutdown writes version 24 snapshots
    // (snapshotMigrations). Rollback: restore the backup taken before the
    // deploy, as for any snapshot version bump. An older build refuses a
    // version 24 snapshot and a version 23 op (runMigrations).
    from: 22,
    to: 23,
    apply: (op) => op,
  },
  {
    // Hex grids, phase H1 (docs/design/design-v1-hex-grids.md section 7): a
    // `scene.create` and a `scene.update` may carry `gridShape`, a
    // `room.update` the setting `newScenes`, and an area's footprint its
    // `size`, all new optional fields, so no stored op changes shape and
    // the step is the identity. No older op ever met a hex scene, and the
    // server refuses on one every op whose rules are not hex yet
    // (HX-D20), so no rule needs a gate below this version.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 24, and the shutdown writes version 25 snapshots
    // (snapshotMigrations). Reload every page left open: there is no
    // client version check, and an old page would treat a hex scene as
    // squares. Rollback: restore the backup taken before the deploy, as
    // for any snapshot version bump. An older build refuses a version 25
    // snapshot and a version 24 op (runMigrations).
    from: 23,
    to: 24,
    apply: (op) => op,
  },
  {
    // The isometric view (docs/design/design-v1-isometric-view.md 7): a
    // `scene.update` may carry `suggestedView`, a new optional field, so no
    // stored op changes shape and the step is the identity. The `view`
    // event's `iso` is ephemeral and never stored.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 25, and the shutdown writes version 26 snapshots
    // (snapshotMigrations). Reload every page left open, table displays
    // included: there is no client version check, so nothing makes an old
    // page reload, and an old display drops an Isometric DM's `view` event
    // until it does. Rollback: restore the backup taken before the deploy,
    // as for any snapshot version bump. An older build refuses a version 26
    // snapshot and a version 25 op (runMigrations).
    from: 24,
    to: 25,
    apply: (op) => op,
  },
  {
    // Map discovery (docs/design/design-v1-map-discovery.md 5.5): `sys.remember`
    // is new, a builder op may carry `forget` and an undo or redo its
    // seq, a move's `teleport` may be "unknown" and the room's settings
    // `newScenePlayers`, all new, so no stored op changes shape and the
    // step is the identity. From this version an op that makes a scene
    // the players' scene marks it played (discoversMap). Older ops replay
    // without the mark, and the upgrade step marks every scene there was
    // instead (mapDiscoveryUpgrade, MD-R6-1).
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 26, and the shutdown writes version 27 snapshots
    // (snapshotMigrations). Once the player copies of the map ship (MD2),
    // reload every page left open, table displays included: there is no
    // client version check, and an old page would derive automatic walls
    // the server then sends. Rollback: restore the backup taken before the
    // deploy, as for any snapshot version bump. An older build refuses a
    // version 27 snapshot and a version 26 op (runMigrations).
    from: 25,
    to: 26,
    apply: (op) => op,
  },
  {
    // Hex grids, phase H2 (docs/design/design-v1-hex-grids.md section 7): on a
    // hex scene the server now takes Wall lines (`build.walls`), Erase and
    // Difficult ground by hex keys (`build.erase`, `build.rough`), routes
    // and squeezes, attach links and traps other than pits, and a trap
    // wire's ends may lie on the 1/64 lattice. Every one of these fields
    // is one an older op could carry, so no stored op changes shape and
    // the step is the identity. No op stored before this version met one
    // of them on a hex scene, since H1 refused each there (HX-D20).
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 27, and the shutdown writes version 28 snapshots
    // (snapshotMigrations). Reload every page left open, table displays
    // included: there is no client version check, and an old page would
    // read a hex scene's walls and difficult ground by squares. Rollback:
    // restore the backup taken before the deploy, as for any snapshot
    // version bump. An older build refuses a version 28 snapshot and a
    // version 27 op (runMigrations).
    from: 26,
    to: 27,
    apply: (op) => op,
  },
  {
    // Hex grids, phase H3 (docs/design/design-v1-hex-grids.md section 7): on a
    // hex scene the server now takes Reveal room's fog shapes of hex keys
    // (`fog.draft` and `fog.live` with a `cells` shape), and later in the
    // phase heights, stairs and pits under hex keys. Every one of these
    // fields is one an older op could carry, so no stored op changes shape
    // and the step is the identity. No op stored before this version met
    // one of them on a hex scene, since H1 and H2 refused each there
    // (HX-D20).
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 28, and the shutdown writes version 29 snapshots
    // (snapshotMigrations). Reload every page left open, table displays
    // included: there is no client version check, and an old page would
    // read a hex scene's Reveal room keys by squares. Rollback: restore the
    // backup taken before the deploy, as for any snapshot version bump. An
    // older build refuses a version 29 snapshot and a version 28 op
    // (runMigrations).
    from: 27,
    to: 28,
    apply: (op) => op,
  },
  {
    // Follow-up batch 35 (docs/design/design-v1-hex-grids.md, As built,
    // D-261029-52 on hexes, D-261029-53 on squares): no op changes shape,
    // so the step is the identity. From this version, on hexes and on
    // squares, what sits on a holder whose walk squeezes takes the seat
    // nearest it on the hexes or squares the holder stands on at each point
    // of the walk where the holder squeezes, and its own seat where the
    // holder stands full size (`seatsOnSqueeze`), so a rider squeezes
    // through a corridor on its mount. On hexes every walk seats it so,
    // squeezed or not (review DP34-OPUS-10). A walk off a squeezed holder
    // crosses only the ledges inside its squeezed footprint, no longer those
    // in the band of its full one beside it, and one that lands in that band
    // leaves its seat, starting on the ground (reviews DP34-ASTRA-02 and
    // DP34-ASTRA-05). Older ops replay by the rules they were written under,
    // where it kept its offset from the holder's box and a walk off read the
    // full footprint, so they put each token where they put it then and a
    // stored restore's hash guards still match.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 29, and the shutdown writes version 29 snapshots,
    // as before. Reload every page left open, table displays included:
    // there is no client version check, and an old page would seat a rider,
    // search a mount's way and pick a Get off place by the old rules, which
    // the server's moves no longer match. Rollback: an older build refuses to migrate a version 29
    // op down (runMigrations), so a room whose log holds one after its last
    // snapshot would not load there. A clean shutdown writes a snapshot
    // after the last op, and an older build loads it, since nothing stored
    // changed shape. So only a room with version 29 ops after its last
    // snapshot needs the backup from before the deploy.
    from: 28,
    to: 29,
    apply: (op) => op,
  },
  {
    // Follow-up batch 36 (docs/design/design-v1-attach.md and
    // docs/design/design-v1-hex-grids.md, As built, D-261029-56 and D-261029-58):
    // no op changes shape, so the step is the identity. From this version,
    // on squares, a holder whose walk starts squeezed carries what sits on
    // it by its full footprint's box as that snaps at each point of the
    // walk, the box its own seat was kept beside, so four passengers on a
    // squeezed Huge mount keep their four squares as it walks on
    // (`seatsFromSnappedBox`). On hexes a stand may hold the side a stair
    // band's zigzag edge leaves between its flights, so a Large or a
    // squeezed Huge creature walks a band two hexes wide, a trap's stop and
    // a dragged creature's own leg included (`standsAcrossBands`). Older
    // ops replay by the rules they were written under, so they put each
    // token where they put it then, and a stored restore's hash guards
    // still match.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 30, and the shutdown writes version 29 snapshots,
    // as before. Reload every page left open, table displays included:
    // there is no client version check, and an old page would seat a
    // passenger and search a way down a stair band by the old rules, which
    // the server's moves no longer match. It would also aim a rider's drag
    // and name a squeeze in its label the old way, which only that page
    // reads.
    // Rollback: an older build refuses to migrate a version 30 op down
    // (runMigrations), so a room whose log holds one after its last
    // snapshot would not load there. A clean shutdown writes a snapshot
    // after the last op, and an older build loads it, since nothing stored
    // changed shape. So only a room with version 30 ops after its last
    // snapshot needs the backup from before the deploy.
    from: 29,
    to: 30,
    apply: (op) => op,
  },
  {
    // Typed HP and group save damage carry incoming parts. Group saves also
    // carry the DM's save choices. The reducer applies saves and defenses
    // only to those parts. Existing amounts and type tags remain final damage,
    // so stored version 30 ops replay unchanged and this step is the identity.
    // The extra zero-damage HP line and `exact: true` markers on concentration
    // checks and death saves apply only to version 31 ops with parts. No version
    // 31 ops are stored yet.
    // The markers are optional in stored logs, so existing snapshots need no migration.
    // Damage without parts, manual or rolled death saves, and public life changes
    // or concentration loss keep their rules.
    // Deploy: back up the database and reload open pages to enable typed input.
    // Rollback: use the pre-deploy backup. An older build cannot replay version 31
    // ops or enforce the markers' access rule when HP access changes.
    from: 30,
    to: 31,
    apply: (op) => op,
  },
  {
    // Follow-up batch 37 (docs/design/design-v1-hex-grids.md, As built,
    // D-261029-170): no op changes shape, so the step is the identity. From
    // this version a walk off a holder on hexes crosses the raised sides
    // between two of the holder's hexes until it first stands clear of
    // them, as a walk off a holder on squares crosses the ledges inside its
    // footprint, so a rider gets off a mount that straddles two heights
    // (`holderLedgesOnHexes`). The reducer reads it where a trap stops such
    // a walk. A creature a holder drags beside it on hexes meets the walls
    // full size, as it is stored, where a point of its walk lies on its
    // squeezed anchors (`draggedWalkFull`, D-261029-171), which the reducer
    // reads where it stops one players cannot see. A blocked hex leg ends
    // at its last reachable full-size stand. Squares keep the drop's
    // landing, including a squeezed stop, at every version. Older ops replay
    // by the rules they were written under, where every such side stopped
    // the walk and such a point read squeezed, so they put each token where
    // they put it then, and a stored restore's hash guards still match.
    //
    // Deploy: back up the database just before. The first op after it is
    // stored at version 32, and the shutdown writes version 29 snapshots,
    // as before. Reload every page left open, table displays included:
    // there is no client version check, and an old page would search a
    // rider's way off such a mount by the old rule, which the server's
    // moves no longer match.
    // Rollback: an older build refuses to migrate a version 32 op down
    // (runMigrations), so a room whose log holds one after its last
    // snapshot would not load there. A clean shutdown writes a snapshot
    // after the last op, and an older build loads it, since nothing stored
    // changed shape. So only a room with version 32 ops after its last
    // snapshot needs the backup from before the deploy.
    from: 31,
    to: 32,
    apply: (op) => op,
  },
  {
    // Follow-up batch 39: controlled rides read the players' scene even
    // for character-only rows, holder picks check a supplied revision,
    // and center inclusion stops at scene bounds for reminders and traps.
    // Reorders may now mark the round a mount just finished, an optional
    // field no older operation carries.
    // Older operations keep their original behavior and restore hashes.
    // Deploy: back up first and reload open pages. Rollback requires the
    // backup for rooms with version 33 operations after their snapshot.
    from: 32,
    to: 33,
    apply: (op) => op,
  },
  // Scoped restores add correction notices. Replay gates them on the original stored version.
  { from: 33, to: 34, apply: (op) => op },
  // Save lifecycle, page request replacement and embedded recharge keep older replay behavior intact.
  { from: 34, to: 35, apply: (op) => op },
  {
    // Follow-up batch 43 (docs/design/design-v1-hex-grids.md, As built,
    // D-261101-180 and D-261101-181): no op changes shape, so the step is
    // the identity. From this version nothing players see of a walk
    // between its ends reads a squeeze from the walls: on squares what sits
    // on a holder keeps its own seat there (`seatsFullBetweenEnds`), and on
    // both grids a trap stops a walker there only where it stands full size
    // (`stopsStandFullSize`). Older ops replay by the rules they were
    // written under, so they put each token where they put it then, and a
    // stored restore's hash guards still match.
    // Deploy: back up first and reload open pages, since an old page
    // searches the way for what a rider drags by the old seat. Rollback
    // needs the backup only for a room with version 36 ops after its last
    // snapshot, which an older build refuses to migrate down.
    from: 35,
    to: 36,
    apply: (op) => op,
  },
  {
    // Follow-up batch 43, part 2: no op changes shape, so the step is the
    // identity. From this version a trap's stop between a walk's ends reads
    // the ground every player sees, and elsewhere stands only where the
    // walk itself went (`stopsOnPublicGround`). On hexes the reducer clips
    // a creature's outline by the walls the viewer holds
    // (`clipsByHeldWalls`). Older ops replay by the rules they were written
    // under, so they put each token where they put it then, and a stored
    // restore's hash guards still match.
    // Deploy: back up first and reload open pages. Rollback needs the
    // backup only for a room with version 37 ops after its last snapshot,
    // which an older build refuses to migrate down.
    from: 36,
    to: 37,
    apply: (op) => op,
  },
  {
    // Follow-up batch 45: no op changes shape, so the step is the
    // identity. From this version, on squares, what a holder drags follows
    // it in single file where its move ends squeezed
    // (`followsInSingleFile`), what sits on it takes squares of its own
    // there where there are enough (`seatsApart`), and a creature it drags
    // that some player cannot see stands where a player's move leaves it
    // only where no wall passes through its box (`hiddenTowStands`). Older
    // ops replay by the rules they were written under, so they put each
    // token where they put it then, and a stored restore's hash guards
    // still match.
    // Deploy: back up first and reload open pages, since an old page plans
    // a drag into a narrow space by the old rule. Rollback needs the backup
    // only for a room with version 38 ops after its last snapshot, which an
    // older build refuses to migrate down.
    from: 37,
    to: 38,
    apply: (op) => op,
  },
  {
    // Follow-up batch 46 (LAIR-TICK-CARRY): no op changes shape, so the
    // step is the identity. A token's actor may now carry `inLair`, which a
    // monster placed in its lair takes at creation, and from this version a
    // row's In lair switch keeps it in step on the row's token
    // (`keepsLairTick`), so a fight it joins later starts it in its lair.
    // A change of the token's block links drops the tick on the same
    // version (`lairTickRelinked`).
    // Older ops replay as they were written: their In lair switch wrote no
    // actor, so a stored restore's hash guards still match. The snapshot
    // keeps version 31, since a snapshot without the field is still whole.
    // Deploy: reload open pages, since an old page joins a creature with a
    // lair tick from its counts alone. Rollback needs the backup for a room
    // with version 39 ops after its last snapshot, which an older build
    // refuses to migrate down, and for one whose snapshot holds the field,
    // which an older build would send to the token's owners.
    from: 38,
    to: 39,
    apply: (op) => op,
  },
  {
    // Batch 47 (FU47-ASTRA-01): no op changes shape, so the step is the
    // identity. From this version Lucky and Bardic Inspiration's added die
    // are refused where they would take a rolled answer past the dice
    // grammar's 100 dice, 20 parts or 100 characters (`boundsRollChanges`),
    // since a stored roll whose text no longer parses shows no dice and no
    // natural 20. An ask stored before was judged by 20 parts alone, and
    // replays so, so a room with one after its snapshot still loads.
    // Deploy: nothing to do. An open page that asks past a bound hears the
    // server's refusal. Rollback needs the backup only for a room with
    // version 40 ops after its last snapshot, which an older build refuses
    // to migrate down.
    from: 39,
    to: 40,
    apply: (op) => op,
  },
  {
    // RIDER-LED-HALF-SEAT and TRAP-STOP-STACK: no op changes shape, so the
    // step is the identity. From this version what sits on a holder whose
    // walk on squares starts full size is carried by the holder's snapped
    // box (`seatsFromSnappedFull`), so a rider keeps its square of a mount
    // that stands off its grid and what the rider drags stays in reach. A
    // trap's stop between a walk's ends steps each creature in single file
    // back off the ones ahead of it (`stopsFileApart`). Older ops replay
    // as they were written.
    // Deploy: reload open pages, since an old page seats a rider by the
    // stored box and its drop preview would part from the landing.
    // Rollback needs the backup only for a room with version 41 ops after
    // its last snapshot, which an older build refuses to migrate down.
    from: 40,
    to: 41,
    apply: (op) => op,
  },
  {
    // The in-game clock, phase C1 (docs/design/design-v1-calendar.md 6.6): no
    // op changes shape, so the step is the identity. The five clock ops and
    // the clock line are new, which an older strict schema refuses. From this
    // version a fight's end adds its rounds to the clock and a character's
    // Long Rest writes its stamp (`clockTicks`). No op stored before met a
    // clock, so the gate changes no replay today.
    // Deploy: nothing to do. Open pages reload with the new build. Rollback
    // needs the backup for a room with version 42 ops after its last
    // snapshot, or a clock in it, which an older build refuses to load.
    from: 41,
    to: 42,
    apply: (op) => op,
  },
  {
    // Weather (docs/design/design-v1-weather.md 9.4): a `scene.update` may
    // carry `weather`, and an imported weapon's roll `range`, new optional
    // fields, so no stored op changes shape and the step is the identity. Nothing the reducer writes on its own
    // changes, so no rule gates on it.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included: an old page drops the field from its view
    // and draws no weather. Rollback needs the backup for a room with
    // version 43 ops after its last snapshot or a v33 snapshot, which an
    // older build refuses.
    from: 42,
    to: 43,
    apply: (op) => op,
  },
  {
    // Snap off for a drag (docs/design/design-v1-snap-off.md 5.7): a move
    // and each move of a group may carry `drawnAt`, and a token update's
    // patch may be `drawnAt` alone, new optional fields, so no stored op
    // changes shape and the step is the identity. No stored op carries one
    // and no stored token has a nudge, so replay runs no new branch.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included: an old page drops the field from its view
    // and draws the token on its square. Rollback needs the backup for a
    // room with version 44 ops after its last snapshot or a v34 snapshot,
    // which an older build refuses.
    from: 43,
    to: 44,
    apply: (op) => op,
  },
  {
    // Animated maps (docs/design/design-v1-animated-maps.md 9.4): a
    // `scene.setMap`'s and a `scene.create`'s map, and each phase of a
    // `scene.update`, may carry `video`, a new optional field, so no stored
    // op changes shape and the step is the identity. Nothing the reducer
    // writes on its own changes, and no stored op names a video, so replay
    // runs no new branch.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included: an old page drops the field from its view
    // and draws the still. Rollback needs the backup for a room with
    // version 45 ops after its last snapshot or a v35 snapshot, which an
    // older build refuses.
    from: 44,
    to: 45,
    apply: (op) => op,
  },
  {
    // Synced music and sound (docs/design/design-v1-music.md 6.7): the
    // library, playlist and playback ops are new, and `scene.update`'s
    // `sound` and `room.update`'s `soundNames` are new optional fields, so
    // no stored op changes shape and the step is the identity. No stored op
    // names a sound, so replay runs no new branch.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included: an old page's strict schemas drop the new
    // fields and ops. Rollback needs the backup for a room with version 46
    // ops after its last snapshot or a v36 snapshot, which an older build
    // refuses.
    from: 45,
    to: 46,
    apply: (op) => op,
  },
  {
    // Turned and stretched videos (docs/design/design-v1-video-turns.md 9):
    // a map's or a phase's `video` may carry `turn`, `mirror` and
    // `displayWidthPx`, new optional fields the server fills from the
    // video's row, so no stored op changes shape and the step is the
    // identity. A stored op's video without them is plain, as every stored
    // video is, so replay runs no new branch.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included: an old page draws a turned video on its
    // side, and an old DM tab takes a turned video's still from its own
    // frame. Rollback needs the backup for a room with
    // version 47 ops after its last snapshot or a v37 snapshot, which an
    // older build refuses.
    from: 46,
    to: 47,
    apply: (op) => op,
  },
  {
    // The queue (docs/design/design-v1-music-player.md 6.5): `music.queue`,
    // `music.jump` and `playlist.add` are new ops, and `music.play`'s
    // `shuffle` a new optional field, so no stored op changes shape and the
    // step is the identity. Two rules are gated on this version
    // (musicQueues): a scene's sound starts its run shuffled, and a delete
    // takes a queued track out of the order. A stored op from before
    // replays by the rules it met.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included: an old page's strict schemas drop the new
    // ops and the run's `shuffle`. Rollback needs the backup for a room
    // with version 48 ops after its last snapshot or a v38 snapshot, which
    // an older build refuses.
    from: 47,
    to: 48,
    apply: (op) => op,
  },
  {
    // The QOL pass's guarded reveal (docs/design/design-v1-qol.md 6, D-261106-172):
    // `view.blackout` may carry `whilePlayersOn`, a new optional field, so
    // no stored op changes shape and the step is the identity. No stored op
    // carries it, so replay runs no new branch, and an op stored with it
    // was applied while the players were on that scene, so it replays the
    // same. No state changes shape, so the snapshot version stays 38.
    // Deploy: nothing to do. Pages never receive ops, only their changes,
    // so an open page reads a guarded lift as any other.
    // Rollback needs the backup only for a room with version 49 ops after
    // its last snapshot, which an older build refuses to migrate down.
    from: 48,
    to: 49,
    apply: (op) => op,
  },
  {
    // Only DM devices play (docs/design/design-v1-sound-dm-only.md 8):
    // `room.update`'s `soundDmOnly` is a new optional field, so no stored op
    // changes shape and the step is the identity. No stored op from before
    // can meet the setting, since only a version 50 op sets it, so the
    // effect's routing needs no gate. `music.set` changes meaning: from this
    // version a revealed next track stays revealed only while it starts
    // within 20 s (musicSetReveals), and a stored one from before replays
    // by the rule it met.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included, so the switch and the players' line show.
    // An old player page plays nothing meanwhile, since the server sends it
    // nothing about sound. Rollback needs the backup for a room with
    // version 50 ops after its last snapshot or a v39 snapshot, which an
    // older build refuses.
    from: 49,
    to: 50,
    apply: (op) => op,
  },
  {
    // Rules 50, lane A (docs/design/design-v1-attach.md 4.2 and 5.1): no op
    // changes shape, so the step is the identity. From this version, on
    // hexes, the creatures of one hex a holder drags follow it in single
    // file where its own move ends squeezed (`followsInSingleFileOnHexes`),
    // and what sits on it takes hexes of its own wherever it stands squeezed
    // (`seatsApartOnHexes`). Older ops replay by the rules they were
    // written under, so they put each token where they put it then, and a
    // stored restore's hash guards still match.
    // Deploy: back up first and reload open pages, since an old page plans
    // a drag into a corridor one hex wide by the old rule. Rollback needs
    // the backup only for a room with version 51 ops after its last
    // snapshot, which an older build refuses to migrate down.
    from: 50,
    to: 51,
    apply: (op) => op,
  },
  {
    // Rules 50, lane C (docs/design/design-v1-traps.md 5.5): no op changes
    // shape, so the step is the identity. From this version a stop between
    // a walk's ends on squares reads, for a creature of one square or
    // less, only the squares its footprint covers where it stands and where
    // its piece starts, beside its line (`stopsByCoveredSquares`), and a
    // creature in single file half a square off its grid is judged on its
    // own grid's spot beside it (`fileStandsSnapped`). Older ops replay by
    // the rules they were written under, so a stored stop lands where it
    // landed then.
    // Deploy: back up first and reload open pages, since a DM's page
    // predicts its own trap stops by the old rule. Rollback needs the
    // backup only for a room with version 52 ops after its last snapshot,
    // which an older build refuses to migrate down.
    from: 51,
    to: 52,
    apply: (op) => op,
  },
  {
    // Secret door covers (docs/design/design-v1-maps-vision.md 2.1):
    // `build.edge` may carry a door's `cover`, a new optional field, so no
    // stored op changes shape and the step is the identity. From this
    // version `build.edge` writes a hidden secret door's cover
    // (writesDoorCover), and a stored one from before replays writing none,
    // so its door keeps the look it had.
    // Deploy: back up the database just before, and reload open pages, so
    // Isometric stands an automatic wall between two painted squares as a
    // drawn one. An old page draws the same walls apart from that.
    // Rollback needs the backup for a room with version 53 ops after its
    // last snapshot or a v40 snapshot, which an older build refuses.
    from: 52,
    to: 53,
    apply: (op) => op,
  },
  {
    // Time spans (docs/design/design-v1-calendar-c2c3.md 4.7): an effect's
    // duration may be a `span`, and the clock ops and `sys.restore` may
    // carry a `claim`, new fields an older strict schema refuses, so no
    // stored op changes shape and the step is the identity. From this
    // version an op that moves the current time, or a restore, ends the
    // spans it reaches, a Next in its own tick, and Previous leaves out a
    // span the time after it still reaches (`timedEnds`). No op stored
    // before met a span, so the gate changes no replay today.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included. Rollback needs the backup for a room with
    // version 54 ops after its last snapshot or a v41 snapshot, which an
    // older build refuses.
    from: 53,
    to: 54,
    apply: (op) => op,
  },
  {
    // Time of day light (docs/design/design-v1-calendar-c2c3.md 6.6): a
    // scene's vision may carry `byClock` and a clock update `daylight`, new
    // fields an older strict schema refuses, so no stored op changes shape
    // and the step is the identity. From this version a real change of the
    // clock, or of a scene's own light settings, relights every scene on
    // Time of day it reaches (`followsDaylight`). No scene followed the
    // clock before, so the gate changes no replay today.
    // Deploy: back up the database just before, and reload open pages, DM
    // pages first, table displays included. Rollback needs the backup for a
    // room with version 55 ops after its last snapshot or a v42 snapshot,
    // which an older build refuses.
    from: 54,
    to: 55,
    apply: (op) => op,
  },
  {
    // Several floors in one scene (docs/design/design-v1-floors.md 9):
    // `scene.create` may carry `floor`, `scene.update`'s patch `floor`, and
    // `floor.order` and `floor.open` are new ops, all of which an older
    // strict schema refuses, so no stored op changes shape and the step is
    // the identity. From this version every op ends with `markOpened`
    // (floorsOps). On a scene without `floor` every rule gives the answer
    // it gave before, and no stored op wrote a `floor`, so the gate
    // changes no replay today.
    // Deploy: back up the database just before, and reload open pages,
    // table displays included, since an old page validates the server's
    // `eph` strictly and refuses its new `sceneId`. Rollback needs the
    // backup for a room with version 56 ops after its last snapshot or a
    // v43 snapshot, which an older build refuses.
    from: 55,
    to: 56,
    apply: (op) => op,
  },
  {
    // The room count (COUNT_OP_VERSION): no op changes shape, so the step is
    // the identity. From this version each stored row carries `pub`, the
    // number its envelope took, which replay reads in place of the row's
    // seq, and the server's own explore, remember and music ops take the
    // count as it stands without moving it (server/rooms/counted.ts).
    // Deploy: back up the database just before. No page needs a reload,
    // since every number a device holds is at most the count a room starts
    // at. Rollback needs the backup for any room this version saved, which
    // an older build refuses.
    from: 56,
    to: 57,
    apply: (op) => op,
  },
  {
    // Stairs and ladders between floors (docs/design/design-v1-floors.md
    // phase 2, FLOOR_LINKS_OP_VERSION): `floorLink.put`, `.update`,
    // `.delete` and `token.climb` are new ops, and `sys.restore` may carry
    // `climb`, all of which an older strict schema refuses, so no stored op
    // changes shape and the step is the identity. From this version a
    // change of floor within one scene keeps the turn's earlier legs in
    // the path's `prior`, and every op ends by taking away the stairs
    // whose floors went (`floorLinksOps`). Ops stored before replay as
    // they did: a change of floor drops the path.
    // Deploy: back up the database just before, and reload open pages.
    // Rollback needs the backup for a room with version 58 ops after its
    // last snapshot or a v45 snapshot, which an older build refuses.
    from: 57,
    to: 58,
    apply: (op) => op,
  },
  {
    // A floor from a file or a dungeon (docs/design/design-v1-floors.md
    // phase 3, FLOOR_SOURCE_OP_VERSION): `scene.create`'s `floor` may carry
    // the new floor's `name` and its source's own settings (`own`). Older
    // ops lack them and replay as they were, so the step is the identity.
    // An older build's strict schema refuses either in a stored add, which
    // the version makes that build refuse cleanly instead. No stored
    // record changes shape, so the snapshot version stays.
    // Deploy: back up the database just before, and reload DM pages to see
    // the Map choice. Rollback needs the backup for a room with version 59
    // ops after its last snapshot, which an older build refuses.
    from: 58,
    to: 59,
    apply: (op) => op,
  },
  {
    // Creature numbers the table gives (NUMBERING_OP_VERSION): `sys.meet`
    // is a new op, which an older strict schema refuses. From this version
    // `token.create` numbers nothing, a creature takes its number when the
    // party first holds it beside another of its shown name, attaching a
    // companion keeps its number, and a client's `token.create` or
    // `token.update` that sends `number` is refused (clientOpSchema). Ops
    // stored before keep `number` and replay as they ran, so the step is
    // the identity.
    // Deploy: back up the database just before, and reload open pages.
    // Rollback needs the backup for a room with a v46 snapshot, which an
    // older build refuses.
    from: 59,
    to: 60,
    apply: (op) => op,
  },
  {
    // Player limits (PLAYER_LIMITS_OP_VERSION): `sys.rideEnd` and
    // `sys.share` are new server ops, and `actor.effect.update` may carry
    // `as` and `scene.delete` `leavePlayers`, all of which an older strict
    // schema refuses, so no stored op changes shape and the step is the
    // identity. From this version (playerLimitsOps) conditions count by
    // class with one automatic Unconscious, a player's clear and restore
    // read their own copy, a player's row for their own hidden creature is
    // refused, a derived id is never shaped as version 7, an ask goes with
    // its caster, and the fight's history keeps to its bytes. Ops stored
    // before replay as they ran.
    // Deploy: back up the database just before, and reload open pages.
    // Rollback needs the backup for a room with a v47 snapshot, which an
    // older build refuses.
    from: 60,
    to: 61,
    apply: (op) => op,
  },
  {
    // Hex single file hex by hex (LP40-HEXFILE-1, HEX_FILE_OP_VERSION): no
    // op changes shape, so the step is the identity. From this version, on
    // hexes, a creature a holder drags in single file walks from its own
    // hex onto the hex the holder starts on, then along the holder's own
    // hex lines, one point a hex (`followsHexByHex`). On any grid a trap's
    // stop lands what rides the named token, and what that drags, where
    // the cut lands the named token (`stopsLandNamed`). Ops stored before
    // walked it straight to the holder's first corner, landed riders at the
    // named token's stop spot, and replay so, and a stored restore's hash
    // guards still match.
    // Deploy: back up the database just before, and reload open pages,
    // since an old page refuses a squeezed holder's next step round a turn
    // by the old walk. Rollback needs the backup only for a room with
    // version 62 ops after its last snapshot, which an older build refuses.
    from: 61,
    to: 62,
    apply: (op) => op,
  },
  {
    // A rider's seat where she is dropped, and hex walks in single file that settle (DROP_SEAT_OP_VERSION): `token.move` may
    // carry `seat`, which an older strict schema refuses, so no stored op changes shape and the step is the identity. From this
    // version the rider it names sits where she was dropped where the walk ends full size (`seatsWhereDropped`). A walk in
    // single file on hexes that reaches its last hex before its holder ends holds that hex to the holder's end
    // (`fileEndsWithHolder`), and one a hex step from its holder's start whose way by the one ahead ends out of a hex step of
    // its holder steps straight onto that start where that ends within one (`fileGoesDirectWhereFar`). A trap's stop that
    // keeps the file on its spots for reach steps each that shares a hex back where it can (`stopsStepApartInReach`), and a
    // walk that comes back to where it started counts as a walk (`walksThatReturn`). Ops stored before replay as they ran.
    // Deploy: back up the database just before, and reload open pages. Rollback needs the backup only for a room with
    // version 63 ops after its last snapshot, which an older build refuses.
    from: 62,
    to: 63,
    apply: (op) => op,
  },
  {
    // Openings between floors, phase 4 (docs/design/design-v1-floors.md, OPENINGS_OP_VERSION): `fall.settle` is new,
    // `floorLink.put` and `.update` may name an opening, `.update` may carry `hidden`, `rect` and `pairRect`, a trap's rig
    // `below`, `actor.outcome` a `fall` and `sys.restore` its `falls`, all of which an older strict schema refuses, so no
    // stored op changes shape and the step is the identity. From this version (opensOps) a creature an op leaves standing
    // wholly over an opening falls to the floor below, a public trapdoor drops what stands on it, and every landing sets
    // off the landing floor's arrival traps and reminds for its areas. Ops stored before met no opening and replay as
    // they ran: no arrival springing or reminder after a climb. From this version too a creature a move drags along ends on
    // its own squares or hexes, inside the scene and off its holder's space, or on the nearest such spot in reach, or is let
    // go (`dragsEndClear`). Ops stored before replay as they ran.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this version saved, since its first commit writes a v48 snapshot that an older build
    // refuses.
    from: 63,
    to: 64,
    apply: (op) => op,
  },
  {
    // Walks that end with their turn (WALK_TRIM_OP_VERSION): `sys.shed` is new, and a `sys.restore`'s `climb` and each of
    // its `falls` may carry `shown`, all of which an older strict schema refuses, so no stored op changes shape and the
    // step is the identity. From this version a creature's walk ends with its turn (walksEndWithTurn), hiding or showing
    // a condition writes a line and a hide closes the condition's open save request (classChangesWriteLines), a line's
    // readers read a companion's HP by the link their copy holds (companionByCopy), and a player's cast reads the rolls
    // of lines they hold (rollsFromOwnLines). Ops stored before replay as they ran.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this version saved, since its first commit writes a v49 snapshot that an older build
    // refuses.
    from: 64,
    to: 65,
    apply: (op) => op,
  },
  {
    // Trap cards per creature, and squeezes along the map's edge (TRAP_EDGE_OP_VERSION): `actor.outcome`'s `trap` may
    // carry `tokenIds`, which an older strict schema refuses, so no stored op changes shape and the step is the identity.
    // From this version a trap outcome without it on an occurrence that names creatures is refused (trapSettlesNamed),
    // and on square maps the scene's edge pinches a squeeze (edgePinches). Ops stored before replay as they ran.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup only for a room with changes at this version after its last snapshot, which an older build refuses.
    from: 65,
    to: 66,
    apply: (op) => op,
  },
  {
    // A creature falls once a step (FALL_ONCE_OP_VERSION): no stored op changes shape, so the step is the identity. From
    // this version (fallsOnce) a token a fall card would name joins the op's first eligible card that names another token
    // of its creature, and a player's undo takes a creature off a fall card only where it moved back every token of it
    // the card names, the redo putting that part back. And on squares a squeezed creature that climbs, falls or drops
    // through a trapdoor keeps its squeeze where its full space, unsnapped, would leave the floor it lands on (LP53-FALL-1).
    // Ops stored before replay as they ran.
    // Deploy: back up the database just before. Rollback needs the backup only for a room with changes at this version
    // after its last snapshot, which an older build refuses.
    from: 66,
    to: 67,
    apply: (op) => op,
  },
  {
    // Spell slots and Hit Point Dice (USE_STAMP_OP_VERSION, docs/design/design-v1-slots.md 6): `actor.hitDieRoll`, the
    // `use` kinds `slot`, `pact` and `hitDie`, a `character.update`'s `classes` and `spent`, the use line kinds, a roll's
    // `hitDie` and a character's `useRev` are new, which an older strict schema refuses, so no stored op changes shape and
    // the step is the identity. From this version every rest and every use that changes a character moves its `useRev`
    // (usesStamped). Ops stored before replay as they ran, so a stored restore's hash guard still matches.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this build wrote a snapshot of, and for any room with changes at this version after its
    // last snapshot, both of which an older build refuses.
    from: 67,
    to: 68,
    apply: (op) => op,
  },
  {
    // 3D models on pictures (MODELS_OP_VERSION, docs/design/design-v1-token-models.md 4.2): an image's `model`, on every op
    // that carries an image, is new, which an older strict schema refuses, so no stored op changes shape and the step is
    // the identity. No rule changes with it, so no replay predicate reads this version, and ops stored before replay as
    // they ran.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this build wrote a snapshot of, and for any room with changes at this version after its
    // last snapshot, both of which an older build refuses.
    from: 68,
    to: 69,
    apply: (op) => op,
  },
  {
    // Opportunity Attack notices (OPPORTUNITY_OP_VERSION, docs/design/design-v1-opportunity-attacks.md 4): a
    // `room.update`'s `opportunityNotices` setting is new, which an older strict schema refuses, so no stored op changes
    // shape and the step is the identity. No rule changes with the switch, so ops stored before replay as they ran.
    // Op 70 is one step shared with the squeezing walks' whole-squares walk (WHOLE_SQUARES_OP_VERSION, its own predicate
    // in its own lane): when the two ship together, op 70 also carries that walk, and ops stored at 69 and below replay
    // with the reading they had. If they ship apart, the later one takes its own step.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this build wrote a snapshot of, and for any room with changes at this version after its
    // last snapshot, both of which an older build refuses.
    from: 69,
    to: 70,
    apply: (op) => op,
  },
  {
    // An open roll no player could see is written `unseen` (KEPT_ROLL_OP_VERSION), so the DM's Recent rolls and Log
    // mark it from what was written, not from the scene as it is later. No op changes shape, so the step is the
    // identity, and ops stored before replay as they ran, their rolls unmarked.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room with changes at this version after its last snapshot, which an older build refuses.
    from: 70,
    to: 71,
    apply: (op) => op,
  },
  {
    // Where an HP change came from (HP_SOURCE_OP_VERSION, docs/design/design-v1-damage-source.md 3.6): `actor.hp`'s
    // `roll` and `actor.outcome`'s `origin` are new, which an older strict schema refuses, so no stored op changes
    // shape and the step is the identity. Ops stored before replay as they ran: they write no source, and their clock
    // lines keep the date words they had (dayApartDates).
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room with changes at this version after its last snapshot, which an older build refuses.
    from: 71,
    to: 72,
    apply: (op) => op,
  },
  {
    // A prepared party (PARTY_OP_VERSION, docs/design/design-v1-prepared-party.md 5): `character.create` and
    // `character.update` take the DM's `party` mark, which an older strict schema refuses, so no stored op changes
    // shape and the step is the identity. No rule asks the version: every rule reads the stored mark, which no op
    // before this one writes and no step sets, so ops stored before replay as they ran, trap walks included.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this build wrote a snapshot of, and for any room with changes at this version after its
    // last snapshot, both of which an older build refuses.
    from: 72,
    to: 73,
    apply: (op) => op,
  },
  {
    // Characters that are the DM's own (DM_CHARACTERS_OP_VERSION): their tokens read and play as any creature's, and a
    // line about a token that hides its name, or that plays one, holds the token and the character. No stored op changes
    // shape, so the step is the identity. Ops stored before replay by the rules they ran under (dmCharacters).
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room this build wrote a snapshot of, and for any room with changes at this version after its
    // last snapshot, both of which an older build refuses.
    from: 73,
    to: 74,
    apply: (op) => op,
  },
  {
    // Edited messages (CHAT_EDIT_OP_VERSION, shared/chatEdits.ts): `log.revise` is a new op, which an older schema
    // refuses, so no stored op changes shape and the step is the identity. No rule asks the version, since no op before
    // this one writes an edit. The snapshot format stays: `revises` is optional, and an older build shows an edit as a
    // new message to the very people the first one reached.
    // Deploy: back up the database just before, and reload DM pages first, then every other open page. Rollback needs
    // the backup for any room with changes at this version after its last snapshot, plain chat included, which an older
    // build refuses.
    from: 74,
    to: 75,
    apply: (op) => op,
  },
  {
    // What an edit was made from (EDIT_EXPECT_OP_VERSION, shared/edits.ts): eight ops may carry `expect`, or more parts
    // in it, which an older schema refuses. No stored op changes shape, so the step is the identity. No rule asks the
    // version: `expect` is checked where ops arrive, never on replay. The snapshot format stays.
    // Deploy: back up the database just before. Rollback needs the backup for any room with changes at this version
    // after its last snapshot, which an older build refuses.
    from: 75,
    to: 76,
    apply: (op) => op,
  },
  {
    // An Undo and a Redo name the ops they take back or bring back (UNDO_NAMES_OP_VERSION): `sys.restore` may carry `ops`,
    // which an older schema refuses, and marks the Log lines of those ops as undone. No stored op changes shape, so the
    // step is the identity. From this version (checksName) a concentration check's line names the concentrations it asks
    // about. The snapshot format stays, so an older build opens a room that holds both, and gives neither to a player: it
    // copies an HP line field by field, and takes `parts`, where a check keeps its marks, out of every player's line.
    // Deploy: back up the database just before. Rollback needs the backup for any room with changes at this version
    // after its last snapshot, which an older build refuses.
    from: 76,
    to: 77,
    apply: (op) => op,
  },
  {
    // A passed concentration check is an op (CHECK_PASS_OP_VERSION), `actor.checkPass`, which an older schema refuses, and
    // so is what it leaves on the check's line (CheckMarks `passed`), as a Legendary Resistance that names the check
    // leaves it from this version (resistPasses). No stored op changes shape, so the step is the identity. The snapshot
    // format stays: an older build asks again for a check passed here, and gives a player no mark, since it takes `parts`
    // out of their lines. Deploy: back up the database just before. Rollback needs the backup for any room with changes
    // at this version after its last snapshot, which an older build refuses.
    from: 77,
    to: 78,
    apply: (op) => op,
  },
  {
    // One roll lands once (ONE_ROLL_OP_VERSION, docs/design/design-v1-one-roll-once.md): `actor.hp` and `actor.outcome`
    // may name the landings of a roll their sender was told of, an outcome its roll and the requests it closes, five
    // presses and the calendar what they were made on, and a damage roll the attack whose critical hit it spends, all of
    // which an older schema refuses. No stored op changes shape, so the step is the identity. What a sender was told of,
    // what a press was made on and whether a critical hit was spent are checked where ops arrive, never on replay. From this
    // version an HP line keeps the roll it came from (keepsRoll), a maximum of 0 is no wound (zeroMaxIsNoWound), and a hidden
    // row shows at its first turn, however that turn begins, and at no other (revealsAtFirstTurn). The snapshot format
    // stays: an older build copies a player's HP and dice lines field by field, so it gives none of them the new marks.
    // Deploy: back up the database just before. Rollback needs the backup for any room with changes at this version after
    // its last snapshot, which an older build refuses.
    from: 78,
    to: 79,
    apply: (op) => op,
  },
  {
    // A change says what it changes (TWO_AT_ONCE_OP_VERSION, docs/design/design-v1-two-at-once.md): several initiative
    // values may name what each was typed over, a scene's update one change to its map phases or some parts of its vision,
    // a map image its phase, a grid the image it was lined up on, a move of the players the sound to start, and a put of
    // lights, stamps, a label or a pin the fields it is about, all of which an older schema refuses. No stored op changes
    // shape, so the step is the identity. What a pin's save was made from, and whether a concentration check is still in
    // the log for its answer, are checked where ops arrive, never on replay. From this version a check's line says that
    // every answer to it is on record (marksChecks). The snapshot format stays: an older build makes no use of that mark
    // and gives a player none of it, since it takes `parts` out of their lines. Deploy: back up the database just before.
    // Rollback needs the backup for any room with changes at this version after its last snapshot, which an older build
    // refuses.
    from: 79,
    to: 80,
    apply: (op) => op,
  },
];

/**
 * Whether the room's clock moves with existing ops (docs/design/design-v1-calendar.md
 * 6.6): a fight's end adds its rounds, and a character's Long Rest writes
 * when it ended. Ops stored before version 42 met no clock and replay
 * without either. Live ops carry no stored version and take today's rule.
 */
export function clockTicks(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 42);
}

/**
 * Whether the music run is a queue (docs/design/design-v1-music-player.md
 * 6.4 and 6.5): a scene's sound sets the run's `shuffle` on a run it
 * starts, and a delete of a track the order holds but that neither plays
 * nor is the revealed next takes it out of the order rather than refusing.
 * Ops stored before version 48 met neither and replay by the rules they
 * met. Live ops carry no stored version and take today's rule.
 */
export function musicQueues(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 48);
}

/**
 * Whether a `music.set` keeps the next track's reveal within its 20 s
 * window (docs/design/design-v1-sound-dm-only.md 9): a revealed `next`
 * stays revealed only while its new start is within 20 s of the op. Ops
 * stored before version 50 kept every revealed `next` and replay so. Live
 * ops carry no stored version and take today's rule.
 */
export function musicSetReveals(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 50);
}

/** The first op version whose `build.edge` writes a secret door's cover (writesDoorCover), and the snapshot version that came with it. */
export const DOOR_COVER_OP_VERSION = 53;
export const DOOR_COVER_SNAPSHOT_VERSION = 40;

/**
 * Whether `build.edge` writes a hidden secret door's cover
 * (docs/design/design-v1-maps-vision.md 2.1). Ops stored before
 * DOOR_COVER_OP_VERSION wrote none and replay so, so a door they made keeps
 * the look it had. Live ops carry no stored version and take today's rule.
 */
export function writesDoorCover(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DOOR_COVER_OP_VERSION);
}

/**
 * Whether time spans run out with the clock (docs/design/design-v1-calendar-c2c3.md
 * 4.3, 4.5): the scan after an op that moves the current time or restores,
 * the tick inside Next, and Previous leaving out a span the time after it
 * still reaches. No op stored before version 54 met a time span, so the
 * gate changes no replay today. Live ops carry no stored version and take
 * today's rule.
 */
export function timedEnds(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 54);
}

/**
 * Whether a scene on Time of day follows the clock
 * (docs/design/design-v1-calendar-c2c3.md 6.3, 6.5): the pass after dispatch
 * that relights it. No scene followed the clock before version 55, so the
 * gate changes no replay today. Live ops carry no stored version and take
 * today's rule.
 */
export function followsDaylight(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 55);
}

/**
 * The first op version and snapshot version of the room count
 * (server/rooms/counted.ts). From COUNT_OP_VERSION an op's envelope number
 * is the room's count of members' ops answered, stored as the row's `pub`,
 * and the server's own explore, remember and music ops take the count as it
 * stands without moving it. A row stored before took its seq. A room loaded
 * from a snapshot below COUNT_SNAPSHOT_VERSION writes its snapshot again in
 * its first commit here, so an older build refuses it from then on.
 */
export const COUNT_OP_VERSION = 57;
export const COUNT_SNAPSHOT_VERSION = 44;

/** The first op version and snapshot version of stairs and ladders between floors (floorLinksOps). */
export const FLOOR_LINKS_OP_VERSION = 58;
export const FLOOR_LINKS_SNAPSHOT_VERSION = 45;

/**
 * Whether the op knows stairs and ladders (docs/design/design-v1-floors.md
 * phase 2, 12): a change of floor within one scene folds the turn's path
 * into `prior` in place of dropping it, and the op ends with
 * `dropFloorLinks`. Ops stored before version 58 met no stairs and keep
 * their dropped paths. Live ops carry no stored version and take today's
 * rule.
 */
export function floorLinksOps(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < FLOOR_LINKS_OP_VERSION);
}

/** The first op version whose floor adds may carry a name and a file's or a dungeon's own settings (docs/design/design-v1-floors.md phase 3, 3.3). */
export const FLOOR_SOURCE_OP_VERSION = 59;

/** The first op version and snapshot version of creature numbers the table gives (shared/numbering.ts). */
export const NUMBERING_OP_VERSION = 60;
export const NUMBERING_SNAPSHOT_VERSION = 46;

/**
 * Whether the op numbers creatures as the table meets them: `token.create`
 * numbers nothing and the creatures are numbered by `sys.meet`, attaching
 * a companion keeps `met` and `number`, and undo guards leave both out.
 * Ops stored before version 60 numbered at `token.create` and replay so.
 * Live ops carry no stored version and take today's rule.
 */
export function meetsNumbers(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < NUMBERING_OP_VERSION);
}

/** The first op version and snapshot version of player limits (shared/limits.ts SEAT). */
export const PLAYER_LIMITS_OP_VERSION = 61;
export const PLAYER_LIMITS_SNAPSHOT_VERSION = 47;

/**
 * Whether the op runs under player limits: conditions count shown and
 * hidden apart with one automatic Unconscious (shared/rules/effects.ts), a
 * player's clear and restore act on what their copy holds, a player's row
 * for their own hidden creature is refused, `derivedId` never makes a
 * version 7 shape, `dropCasterAsks` runs after every op, and the fight's
 * history keeps within HISTORY_BYTES. Ops stored before version 61 met none
 * of these and replay so. Live ops carry no stored version and take
 * today's rule.
 */
export function playerLimitsOps(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < PLAYER_LIMITS_OP_VERSION);
}

/**
 * Whether a room loaded from a snapshot of this version still needs the
 * numbering upgrade, which settles the numbers of a room from before once
 * (shared/reducer/numbering.ts numberingUpgrade). It runs where the map
 * discovery upgrade runs, after the stored ops before version 60 replay,
 * and a snapshot written after it records the result.
 */
export function needsNumberingUpgrade(snapshotVersion: number): boolean {
  return snapshotVersion < NUMBERING_SNAPSHOT_VERSION;
}

/** The first op version of several floors in one scene (floorsOps). */
export const FLOORS_OP_VERSION = 56;

/**
 * Whether the op knows floors (docs/design/design-v1-floors.md 9): it ends
 * with `markOpened`, which marks the floors players reach. Ops stored
 * before version 56 met no floor and replay without the pass, which would
 * change nothing for them anyway, since it only marks floors of scenes
 * with `floor`. Live ops carry no stored version and take today's rule.
 */
export function floorsOps(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < FLOORS_OP_VERSION);
}

/** Historical restores keep their original log entries and numbering. */
export function writesUndoCorrections(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 34;
}

/** Controlled rides must be on the players' scene even when their rows name characters alone. */
export function mountsOnPlayerScene(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 33;
}

/** A holder pick may carry the revision the DM saw, so a newer join cannot be replaced by a stale list. */
export function guardsHolderPick(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 33;
}

/** Center inclusion on squares stops at the scene boundary, as coverage already does. */
export function areaCentersOnScene(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 33;
}

/**
 * SRD ids an earlier import spelled wrong, each with the id the SRD data
 * has now (snapshot step 13 to 14, op step 9 to 10). The import took the
 * dragon turtle's name from the SRD's index of stat blocks, whose kerning
 * gaps split it ("Dragon Tur t le").
 */
const RENAMED_SRD_IDS: ReadonlyMap<string, string> = new Map([["dragon-tur-t-le", "dragon-turtle"]]);
/** The other way round, for what a build from before the rename wrote. Today's ids were no SRD id then. */
const OLD_SRD_IDS: ReadonlyMap<string, string> = new Map([...RENAMED_SRD_IDS].map(([old, now]) => [now, old]));

/**
 * The fields that hold an SRD id (shared/model.ts): an actor's `srdId`, a
 * saved encounter monster's and `monster.setSrdImage`'s `srdId`, and a
 * companion block's `fromSrd`. An HP log line's `shapeTemp` names shapes by
 * SRD id too, in `before` and `after`. An SRD image is keyed by its SRD id,
 * and names it as its `id`.
 *
 * An initiative row's `groupKey` is left as it was stored. It is the SRD id
 * that identical monsters share, or else a base name, and a monster named
 * `dragon-turtle` gave its row that key before the rename too. So the old
 * spelling could not be told back from a renamed key, and an older undo's
 * guard over the fight would stop matching. The tracker reads a stored old
 * id as today's instead (`todaysSrdId`, rowGroup in
 * shared/rules/initiative.ts).
 *
 * A character's `knownForms` is a list of SRD ids (SRD_ID_LIST_FIELDS).
 */
const SRD_ID_FIELDS: ReadonlySet<string> = new Set(["srdId", "fromSrd"]);
/** The fields that hold a list of SRD ids, each once: a character's known forms (docs/design/design-v1-known-forms.md 3.4). */
const SRD_ID_LIST_FIELDS: ReadonlySet<string> = new Set(["knownForms"]);

/** The parts of a room that can name an SRD monster, besides `srdImages`. A fight's rows name none but their group keys. */
const SRD_NAMING_FIELDS = ["tokens", "characters", "savedEncounters", "companionBlocks", "log"] as const;

const SRD_IMAGE_KEY = "srdImage:";

type IdMap = ReadonlyMap<string, string>;

function mappedId(id: unknown, ids: IdMap): unknown {
  return typeof id === "string" ? (ids.get(id) ?? id) : id;
}

/**
 * The value with every SRD id field at any depth mapped, and the very same
 * value where it names none of the ids, so a room or op without one is
 * left as it was.
 */
function withMappedSrdIds(value: unknown, ids: IdMap): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    let out: unknown[] | undefined;
    value.forEach((item, i) => {
      const next = withMappedSrdIds(item, ids);
      if (next !== item) (out ??= [...value])[i] = next;
    });
    return out ?? value;
  }
  let out: Record<string, unknown> | undefined;
  for (const [field, item] of Object.entries(value)) {
    const next = SRD_ID_FIELDS.has(field)
      ? mappedId(item, ids)
      : SRD_ID_LIST_FIELDS.has(field)
        ? mappedIdList(item, ids)
        : field === "shapeTemp"
          ? mappedShapes(item, ids)
          : withMappedSrdIds(item, ids);
    if (next !== item) (out ??= { ...value })[field] = next;
  }
  return out ?? value;
}

/**
 * A list of SRD ids with each mapped, then repeats dropped in order,
 * keeping the first, so a list that held both spellings of one creature
 * holds it once: the protocol's schema refuses a repeat, and a replayed op
 * that held one would leave its room read-only. A list that names none of
 * the ids is the very same list.
 */
function mappedIdList(list: unknown, ids: IdMap): unknown {
  if (!Array.isArray(list)) return list;
  const mapped = list.map((id: unknown) => mappedId(id, ids));
  if (mapped.every((id, i) => id === list[i])) return list;
  return mapped.filter((id, i) => mapped.indexOf(id) === i);
}

/** An HP log line's `shapeTemp`, which names the shapes before and after by SRD id. An actor's own is `true`. */
function mappedShapes(pool: unknown, ids: IdMap): unknown {
  if (pool === null || typeof pool !== "object" || Array.isArray(pool)) return pool;
  let out: Record<string, unknown> | undefined;
  for (const side of ["before", "after"]) {
    const id = (pool as Record<string, unknown>)[side];
    const next = mappedId(id, ids);
    if (next !== id) (out ??= { ...pool })[side] = next;
  }
  return out ?? pool;
}

function srdImageWithId(image: unknown, id: string): unknown {
  return image !== null && typeof image === "object" && !Array.isArray(image) ? { ...image, id } : image;
}

/**
 * A room's `srdImages` keyed and identified by today's ids. Where a room
 * holds both spellings, the old one's choice wins: the monster browser
 * offered only that one, so the other came from no DM's pick.
 */
function renamedSrdImages(images: unknown): unknown {
  if (images === null || typeof images !== "object" || Array.isArray(images)) return images;
  const entries = Object.entries(images);
  if (!entries.some(([id]) => RENAMED_SRD_IDS.has(id))) return images;
  const out: Record<string, unknown> = {};
  for (const [id, image] of entries) if (!RENAMED_SRD_IDS.has(id)) out[id] = image;
  for (const [id, image] of entries) {
    const to = RENAMED_SRD_IDS.get(id);
    if (to !== undefined) out[to] = srdImageWithId(image, to);
  }
  return out;
}

function renameSrdIdsInState(state: unknown): unknown {
  if (state === null || typeof state !== "object") return state;
  const room = state as Record<string, unknown>;
  let out: Record<string, unknown> | undefined;
  for (const field of SRD_NAMING_FIELDS) {
    const next = withMappedSrdIds(room[field], RENAMED_SRD_IDS);
    if (next !== room[field]) (out ??= { ...room })[field] = next;
  }
  const images = renamedSrdImages(room.srdImages);
  if (images !== room.srdImages) (out ??= { ...room }).srdImages = images;
  return out ?? state;
}

/** An op with its SRD ids renamed. A restore's entry for an SRD image is keyed and identified by the new id too. */
function renameSrdIdsInOp(op: unknown): unknown {
  const renamed = withMappedSrdIds(op, RENAMED_SRD_IDS);
  if (renamed === null || typeof renamed !== "object" || !("t" in renamed)) return renamed;
  const o = renamed as { t: unknown; entries?: unknown };
  if (o.t !== "sys.restore" || !Array.isArray(o.entries)) return renamed;
  const stored: unknown[] = o.entries;
  const entries = stored.map((entry) => {
    if (entry === null || typeof entry !== "object") return entry;
    const e = entry as { key?: unknown; value?: unknown };
    const to = typeof e.key === "string" && e.key.startsWith(SRD_IMAGE_KEY) ? RENAMED_SRD_IDS.get(e.key.slice(SRD_IMAGE_KEY.length)) : undefined;
    return to === undefined ? entry : { ...e, key: `${SRD_IMAGE_KEY}${to}`, value: srdImageWithId(e.value, to) };
  });
  return entries.some((entry, i) => entry !== stored[i]) ? { ...o, entries } : renamed;
}

/**
 * A live op with every retired SRD id it names spelled as today's, and the
 * very same op where it names none. A page left open across op step 9 to
 * 10 still sends the old ids, and an op stored at version 10 never runs
 * that step again, so the room would keep a retired id for good: a token
 * with no stat block and no icon, even after a reload. Renaming rather than
 * refusing keeps the old page's action working.
 */
export function withTodaysSrdIds<T extends Op>(op: T): T {
  return renameSrdIdsInOp(op) as T;
}

/**
 * Whether a stored restore's hash guards were taken over values that named
 * SRD monsters by their ids before op step 9 to 10, so the reducer also
 * matches them against `withOldSrdIds` of what the room holds now. Live ops
 * carry no stored version and take today's rule.
 */
export function oldSrdIdGuards(opVersion: number | undefined): boolean {
  return opVersion !== undefined && opVersion < 10;
}

/** An entity of the room as a build from before op version 10 held it, its SRD ids spelled the old way. Group keys stay as stored. */
export function withOldSrdIds(key: string, value: unknown): unknown {
  if (key.startsWith(SRD_IMAGE_KEY)) {
    const old = OLD_SRD_IDS.get(key.slice(SRD_IMAGE_KEY.length));
    return old === undefined ? value : srdImageWithId(value, old);
  }
  return withMappedSrdIds(value, OLD_SRD_IDS);
}

/** Today's id for an SRD id an earlier import spelled wrong, else the id itself. */
export function todaysSrdId(id: string): string {
  return RENAMED_SRD_IDS.get(id) ?? id;
}

/**
 * An SRD id as the build that stored an op of this version spelled it: the
 * old way before op version 10, today's from it on and for a live op.
 * Replay keys a new initiative row by it (groupKeyFor), so the row is the
 * one that build wrote, since group keys are kept as stored.
 */
export function storedSrdId(id: string, opVersion: number | undefined): string {
  return opVersion !== undefined && opVersion < 10 ? (OLD_SRD_IDS.get(id) ?? id) : id;
}

/**
 * Whether an op marks a creature revealed on its turn as seen wherever it
 * stands, as ops did up to version 3 (step 3 to 4 above). Live ops carry no
 * stored version and take today's rule.
 */
export function revealSeenAnywhere(opVersion: number | undefined): boolean {
  return opVersion !== undefined && opVersion < 4;
}

/**
 * Whether healing, or a set of current HP above 0, brings a dead creature
 * back (RoomSettings.healRevives, absent read as on). Ops stored before
 * version 5 never did (step 4 to 5 above), whatever the setting reads now.
 * Every reader asks this, the rules and the client's lines alike, so an
 * absent value means the same everywhere.
 */
export function healRevivesDead(settings: Pick<RoomSettings, "healRevives">, opVersion?: number): boolean {
  if (opVersion !== undefined && opVersion < 5) return false;
  return settings.healRevives !== false;
}

/**
 * Whether the DM's Revive gives a creature that is not alive exactly 1 HP.
 * Ops stored before version 5 kept the HP it held, at least 1 (step 4 to 5).
 */
export function reviveToOne(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 5;
}

/**
 * Whether a size change on the acting creature's turn records a resize's
 * stop, uncounted, with the old size on the earlier stops, rather than a
 * move's counted stop (step 5 to 6). Ops stored before version 6 did not.
 */
export function resizeStop(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 6;
}

/**
 * Whether a patch that sets one of an actor's stat block links clears the
 * other two (docs/design/design-v1-companion-stat-blocks.md 3.2, rule 1). Ops
 * stored before version 6 kept the others (step 5 to 6 above). Live ops
 * carry no stored version and take today's rule.
 */
export function oneLinkPerActor(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 6;
}

/**
 * Whether an answer records where it came from
 * (docs/design/design-v1-roll-request.md 7.5): the op's `tag` on the answer and
 * its line, and the DM's `mark` kept apart from what a DC gives. Ops
 * stored before version 7 wrote neither, and a DM's mark there overwrote
 * the result alone (step 6 to 7 above). They replay by that rule, so they
 * rebuild the very entities they made, with the same hashes, and every
 * stored undo guard still matches. Live ops carry no stored version and
 * take today's rule.
 */
export function answerProvenance(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 7;
}

/**
 * Whether a shape on a character's own actor keeps the character's AC and
 * speeds to put back when it ends, with the temporary HP Polymorph gave to
 * take away (W7B-P-9). Ops stored before version 7 did neither and replay
 * by that rule. Live ops carry no stored version and take today's rule.
 */
export function shapeKeepsOwnNumbers(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 7;
}

/**
 * Whether a turn that starts marks its row as having had its turn
 * (`InitEntry.hadTurn`, step 7 to 8 above). Ops stored before version 8 did
 * not. Live ops carry no stored version and take today's rule.
 */
export function marksHadTurn(opVersion: number | undefined): boolean {
  return opVersion === undefined || opVersion >= 8;
}

/**
 * Whether a move records what its leg took on the turn's path (`moved`,
 * `cost`, `diag`), its corners (`via`) and whether players saw it whole
 * (`routeSeen`), and joins a full path's legs by those sums
 * (docs/design/design-v1-movement.md 6.2, 6.6). Ops stored before version 13 wrote
 * none of them and replay by that rule. Live ops carry no stored version
 * and take today's rule.
 */
export function walksRoutes(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 13);
}

/**
 * Whether the reducer writes what attached tokens add on its own
 * (docs/design/design-v1-attach.md 8.6): a holder's move carrying its group, the
 * link pass, a carried leg's mark, a mount's path, a turn's `mounts`, a
 * row's `skipRound` and `markRound`, and Next's Reaction for a mount. Ops
 * stored before version 14 wrote none of them and replay by that rule.
 * Live ops carry no stored version and take today's rule.
 */
export function attaches(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 14);
}

/**
 * Whether what sits on a holder whose walk squeezes, on hexes or squares,
 * takes the seat nearest it on the hexes or squares the holder stands on
 * at each point of the walk where the holder squeezes, and its own seat
 * where it stands full size, on hexes on every walk (D-261029-52,
 * D-261029-53, moveLeg.ts squeezedSeats), and whether a walk off a
 * squeezed holder crosses only the ledges inside its squeezed footprint and
 * leaves its seat once it lands off that footprint (attach.ts walkerFor,
 * reviews DP34-ASTRA-02 and DP34-ASTRA-05). Ops stored before version 29
 * kept its offset from the holder's box all the way, and read the full
 * footprint for a walk off, and replay by those rules. Live ops carry no stored version
 * and take today's rules.
 */
export function seatsOnSqueeze(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 29);
}

/**
 * Whether, on squares, what sits on a holder sits on its own seat at every
 * point of the holder's walk between its ends, the holder full size there
 * even along the first piece of a walk that starts squeezed, where the
 * walk's trace keeps the squeeze, and moves onto the squares a squeeze
 * stands on only where the walk ends squeezed (D-261101-180, route.ts
 * walkSqueezes). Whether a narrow space pinches the holder between its ends
 * is the walls' to say, walls under the fog among them, so a seat moved
 * there let walls no player had seen decide where the area and trap sweeps
 * found the rider. Ops stored before version 36 moved the seat wherever a
 * narrow space pinched the holder, and replay so. Hexes read a squeeze from
 * the walk's own anchors, never the walls, so they keep that rule. Live ops
 * carry no stored version and take today's rule.
 */
export function seatsFullBetweenEnds(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 36);
}

/**
 * Whether a trap stops a walker between its walk's ends only at a spot
 * where it stands full size, on squares and hexes (D-261101-181, route.ts
 * routeStands), even along the first piece of a walk that starts squeezed,
 * where its trace and its area line keep the squeeze. A squeezed stand
 * needs a real narrow space, which walls under the fog decide, so a stop
 * there let them decide where every player saw the walker stop. Ops
 * stored before version 36 stopped it squeezed wherever a narrow space let
 * it stand, and replay so. The walk's own end keeps the op's squeeze. Live
 * ops carry no stored version and take today's rule.
 */
export function stopsStandFullSize(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 36);
}

/**
 * Whether a stopping trap stops a walker between its walk's ends by the
 * walls only where every square or hex that stand reads lies on the ground
 * every player sees, and elsewhere only where the walk itself went, full
 * size: a corner of its route, a spot exactly on its line for a walker of
 * Medium size or smaller, and on hexes a spot its own steps reach
 * (route.ts routeStands). Ops stored before version 37 replay by the rule
 * they were written under. Live ops carry no stored version and take
 * today's rule.
 */
export function stopsOnPublicGround(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 37);
}

/**
 * Whether, on squares, every creature a holder's walk drags along follows
 * it in single file where the holder's own move ends squeezed
 * (D-261101-250, route.ts fileRoutes): along the holder's own line, and
 * last just behind its squeezed footprint, so a goblin a warhorse drags
 * goes with it into a corridor one square wide. The op's own squeeze, which
 * every player sees, decides it, never the walls. Ops stored before version
 * 38 took each by its place beside the holder all the way, and replay so.
 * Live ops carry no stored version and take today's rule.
 */
export function followsInSingleFile(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 38);
}

/**
 * Whether, on squares, what sits on a holder whose walk ends squeezed takes
 * squeezed squares of its own where there are enough, nearest first
 * (D-261101-251, attach.ts squeezedSeatsApart), so four passengers on a
 * Huge mount squeezed into a corridor two squares wide keep four squares
 * from any seat. Ops stored before version 38 took each one's nearest
 * square alone, which tied passengers off the corners onto one, and replay
 * so. Live ops carry no stored version and take today's rule.
 */
export function seatsApart(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 38);
}

/**
 * Whether, on hexes, the creatures of one hex a holder's walk drags along
 * follow it in single file where the holder's own move ends squeezed
 * (D-261107-172, route.ts hexFileRoutes): each walks from its own hex to
 * the hex the holder's stand counts its steps from at each corner of the
 * walk, and ends on the latest hex of that walk clear of the holder and of
 * those ahead of it, so a goblin a warhorse drags goes with it into a
 * corridor one hex wide. Each class of the drag decides for itself, the
 * creatures every player sees by theirs alone (D-261107-252). Ops stored
 * before version 51 took each by its place beside the holder all the way,
 * and replay so. Live ops carry no stored version and take today's rule.
 */
export function followsInSingleFileOnHexes(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 51);
}

/** The first op version whose walks in single file on hexes go hex by hex (followsHexByHex), and whose stops land what rides the named token where the cut lands it (stopsLandNamed). */
export const HEX_FILE_OP_VERSION = 62;

/**
 * Whether, on hexes, a creature that follows its holder in single file
 * (`followsInSingleFileOnHexes`) walks from its own hex onto the hex the
 * holder's stand counts its steps from where the walk starts, then along
 * the hex lines that hex walked, with one point a hex (LP40-HEXFILE-1,
 * route.ts hexFileRoutes), so each of its legs is one hex step that every
 * leg test and every reader of its walk reads as it is walked. A warhorse
 * squeezed in a corridor one hex wide then takes the goblin it drags round
 * a turn, and one that backs up a hex leaves the goblin behind it, not
 * under it. Ops stored before version 62 walked each one straight from its
 * own hex to the holder's first corner, and replay so. Live ops carry no
 * stored version and take today's rule.
 */
export function followsHexByHex(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < HEX_FILE_OP_VERSION);
}

/**
 * Whether a trap's stop lands what rides its group's named token, and what
 * that drags, where the stop's cut lands the named token, on any grid
 * (traps.ts namedLanding and stoppedAt, review HEXFILE-ASTRA-6): every pose
 * the stop leaves, its landings and the moments after it, so a full-size
 * warhorse a stop lands squeezed on lower ground takes Bree riding it and
 * the goblin she drags down with it. Ops stored before version 62 read the
 * named token at its stop spot's height as the trap step had it, which can
 * stand above the ground the cut lands it on, and replay so. Live ops
 * carry no stored version and take today's rule.
 */
export function stopsLandNamed(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < HEX_FILE_OP_VERSION);
}

/** The first op version whose `token.move` may seat a rider where she is dropped, and whose walks in single file on hexes settle by its rules. */
export const DROP_SEAT_OP_VERSION = 63;

/**
 * Whether, on hexes, a walk in single file whose last hex is reached before
 * its holder's walk ends holds that hex to the holder's end (HEXFILE-054,
 * route.ts hexFileRoutes): one more point on that hex, reached at the
 * holder's end, so the last real point stands at the holder's height at its
 * own moment and only the held point takes the holder's end height. A
 * goblin a warhorse brings down from 40 ft then comes down with it, not
 * ahead of it. Ops stored before version 63 took the end height at that
 * point's own moment, and replay so. Live ops carry no stored version and
 * take today's rule.
 */
export function fileEndsWithHolder(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DROP_SEAT_OP_VERSION);
}

/**
 * Whether, on hexes, a creature in single file whose way onto its holder's
 * start by the nearest one ahead of it (D-261114-051) ends more than a hex
 * step from its holder's end steps straight onto the holder's start
 * instead, from a hex a step or less from it, where that way ends clear and
 * within a hex step (HEXFILE-OPUS-3, route.ts hexFileRoutes). In a corridor
 * folded back, a second goblin then stays beside the warhorse that drags
 * it, where the move was held for reach. Ops stored before version 63
 * always went by the one ahead, and replay so. Live ops carry no stored
 * version and take today's rule.
 */
export function fileGoesDirectWhereFar(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DROP_SEAT_OP_VERSION);
}

/**
 * Whether a trap's stop whose class in single file goes back to the stop's
 * spots, since a step back would leave a drag out of reach (traps.ts
 * fileApart), then steps each of it that still shares a hex or a square
 * with the holder or another back to the latest spot it may stop at clear
 * of them all, in reach (HEXFILE-OPUS-6). Ops stored before version 63
 * kept every one of them on the stop's spot, under the holder at a corner
 * of its walk, and replay so. Live ops carry no stored version and take
 * today's rule.
 */
export function stopsStepApartInReach(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DROP_SEAT_OP_VERSION);
}

/**
 * Whether a `token.move`'s `seat` seats the token sitting on the moved one
 * that it names where it was dropped (LP40-HEX-SEAT, rules/moveLeg.ts
 * follow): where the walk ends full size and the dropped place is a seat of
 * the moved token's stand there. A rider dragged onto the hex of a corridor's
 * mouth that her warhorse's only full stand there covers then sits on it, not
 * on the seat beside it that her place carried her to. No op before version
 * 63 carries a seat, and each that did would replay without it.
 */
export function seatsWhereDropped(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DROP_SEAT_OP_VERSION);
}

/** The first op version and snapshot version of openings between floors, falls, trapdoors and arrivals (opensOps). */
export const OPENINGS_OP_VERSION = 64;
export const OPENINGS_SNAPSHOT_VERSION = 48;

/**
 * Whether the op knows openings between floors (docs/design/design-v1-floors.md
 * phase 4, 4.3): after the walk's reminders it runs the deferred trapdoor
 * drops, the fall pass, one arrival step on each creature's last landing, a
 * fall pass for what that step dropped, the link pass again, `markOpened`
 * with the op's landings, the arrival writes into `trapWrote`, and the
 * landing reminders, all before `keepNudges`. Ops stored before version 64
 * met no opening, landed on no arrival trap and reminded for no landing,
 * and replay so. Live ops carry no stored version and take today's rule.
 */
export function opensOps(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < OPENINGS_OP_VERSION);
}

/**
 * Whether a creature a move drags along ends where it can stand
 * (D-261120-006, rules/moveLeg.ts settledDrag): on its own squares or hexes,
 * inside the scene and off the space of its holder and of what that holder
 * rides, or else on the nearest such spot in its holder's reach, or let go
 * at the last such spot of its walk. A walk by its place could end past
 * the scene's edge, half a square or a hex corner off its grid where its
 * holder comes out of a squeeze, or on its rider's hex inside the mount.
 * Ops stored before version 64 left it there, and replay so. Live ops
 * carry no stored version and take today's rule.
 */
export function dragsEndClear(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < OPENINGS_OP_VERSION);
}

/**
 * The first op version and snapshot version of walks that end with their
 * turn (walksEndWithTurn), of the lines a condition's hide and show write
 * (classChangesWriteLines), of a line's companion readers by the copy
 * (companionByCopy), of a player's cast read from their own lines
 * (rollsFromOwnLines), of `sys.shed`, and of `shown` on a restore's climb
 * and fall records.
 */
export const WALK_TRIM_OP_VERSION = 65;
export const WALK_TRIM_SNAPSHOT_VERSION = 49;

/**
 * The first snapshot version of version 8 ids (shared/ids.ts sealedId):
 * a room stored below it gives its ids anew at its first load on this
 * build (server/rooms/reid.ts).
 */
export const SEALED_IDS_SNAPSHOT_VERSION = 50;

/**
 * Whether a creature's walk ends with its turn (D-261120-100): Next, a
 * removal that passes the turn on, Previous and a fight's end take every
 * walk off its creature, a Next keeps those of the turn it ended in its
 * history step, Previous puts back those of the turn it resumes, and a
 * restore keeps a walk only on a creature whose turn it is. A mount that
 * leaves its rider's turn loses its walk, and every op ends with no walk
 * of the turn under way on a creature outside that turn, so a room stored
 * before keeps no such walk past its first op from this version. So no
 * stored walk outlives its turn. Ops stored before version 65 left a walk
 * on its creature until its next move, and replay so. Live ops carry no
 * stored version and take today's rule.
 */
export function walksEndWithTurn(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < WALK_TRIM_OP_VERSION);
}

/**
 * Whether hiding a shown condition from players, or showing a hidden one,
 * writes a line (actor.effect.update): players read a hide as the
 * condition's removal and a show as its add, and the DM reads that it is
 * hidden or shown. A hide also closes the condition's open save request
 * as a removal does, with no line, leaving its occurrence pending. Ops
 * stored before version 65 wrote no line and left the request open, and
 * replay so. Live ops carry no stored version and take today's rule.
 */
export function classChangesWriteLines(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < WALK_TRIM_OP_VERSION);
}

/**
 * Whether a line, when it settles, reads a creature's HP, life and life
 * lines for each player by the companion link as that player's copy holds
 * it, so a companion whose link the copy lacks reads as a plain object.
 * It fixes a line's readers, ids and parts, so ops stored before version
 * 65, which read the stored link, replay so. Live ops carry no stored
 * version and take today's rule.
 */
export function companionByCopy(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < WALK_TRIM_OP_VERSION);
}

/**
 * Whether a player's cast reads its damage rolls only from lines the
 * player holds: the shared lines and their own party copies
 * (shared/logRings.ts ownLines), never the DM's line a copy stands for.
 * Ops stored before version 65 read one line per event (eventLines), and
 * replay so. Live ops carry no stored version and take today's rule.
 */
export function rollsFromOwnLines(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < WALK_TRIM_OP_VERSION);
}

/**
 * Whether a walk that leaves where it started and comes back there counts as
 * a walk (review HEXOP-ASTRA-5, HEXOP-OPUS4C-1, rules/moveLeg.ts leftStart):
 * a rider whose mount's route loops back, or whose dropped seat puts her on
 * her own start, still passed the squares between. From op version 63 the
 * trap step, an area's sweep and the turn's path read her walk, so a stop
 * on the way lands her where the trap step had her and an area she crossed
 * reminds. A token's own route back to its start, or back to the first
 * square or hex clear of its mount (rules/dismount.ts restLeaves), records
 * its leg and its feet too (review HEXOP-ASTRA-7). Ops stored before replay
 * as they ran, skipping her.
 */
export function walksThatReturn(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DROP_SEAT_OP_VERSION);
}

/**
 * Whether, on hexes, what sits on a holder takes hexes of its own at every
 * point of the holder's walk where it stands squeezed (D-261107-173,
 * attach.ts squeezedSeatsApart), each on a placement whose hexes all lie
 * on the squeezed stand and are free, so four riders on a Huge mount
 * squeezed onto three hexes stop piling onto one. Ops stored before
 * version 51 took each one's nearest placement alone, and replay so. Live
 * ops carry no stored version and take today's rule.
 */
export function seatsApartOnHexes(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 51);
}

/**
 * Whether a stop between a walk's ends on squares judges a creature whose
 * core is a point, one square or less (movement.ts coreSize), on the
 * ground every player sees by three parts alone (D-261107-177, 255,
 * route.ts StandRule.covers): its line from where its piece starts to the
 * spot, and the squares its footprint covers at the spot and at the
 * piece's start, never a square it only touches. So a Medium walker
 * stopped on the last revealed column stops there. Ops stored before
 * version 52 read the hull of its line and its footprint at the spot,
 * every square that touches included, and replay so. Live ops carry no
 * stored version and take today's rule.
 */
export function stopsByCoveredSquares(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 52);
}

/**
 * Whether, on squares, a creature in single file whose spot between the
 * walk's ends lies off its own grid is judged at that spot snapped to its
 * grid, toward where it stood when the walk began, on the ground every
 * player sees alone, and stands there where the stop leaves it
 * (D-261107-178, route.ts StandRule.snaps). So a Small goblin a Large
 * horse drags in single file stops at a net where the party sees the
 * ground. Ops stored before version 52 judged it on its spot, where it
 * never stood, and replay so. Live ops carry no stored version and take
 * today's rule.
 */
export function fileStandsSnapped(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 52);
}

/**
 * Whether a creature some player cannot see, dragged along on a player's
 * move where walls stop moves, stands where the move leaves it only where
 * no wall passes through its box off its grid, as a creature every player
 * sees is judged by the permission rule (D-261101-274, moveLeg.ts
 * stoppedAtWalls, movement.ts offGridWallThrough). It steps back along its
 * last piece to the last spot it may stand on. Ops stored before version 38
 * left it where its leg test stopped it, and replay so. Live ops carry no
 * stored version and take today's rule.
 */
export function hiddenTowStands(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 38);
}

/**
 * Whether a trap's stop between a walk's ends stands each walker it stops
 * only where the move's own stand test would leave it (review
 * FU45B-ASTRA-10, route.ts StandRule `fullStand`): a creature with a side
 * a squeeze shrinks, off its grid with a wall through its box outside a
 * real narrow space (movement.ts offGridWallThrough), is no stand there.
 * The stop reads those walls only on ground every player sees, and off it
 * such a spot off the grid is no stand, since nothing proves it clear. So
 * a cut that leaves a creature where the trap step judged it never leaves
 * one across a wall. Ops stored before version 38 stopped by the leg and
 * core tests alone, and replay so.
 */
export function stopsStandClear(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 38);
}

/**
 * Whether a row's In lair switch writes its token's lair tick
 * (`Actor.inLair`, docs/design/design-v1-combat-controls.md 13.4), so the
 * creature joins its next fight in or out of its lair as the DM last left
 * it, and a change of the token's block links drops the tick
 * (`lairTickRelinked`). Ops stored before version 39 wrote the row and its
 * counts alone, and replay so.
 */
export function keepsLairTick(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 39);
}

/**
 * Whether a roll change's Lucky or added die is held to the dice grammar's
 * bounds (dice/roll.ts unreadableAs), in the reducer's check of the ask
 * (reducer/rolls.ts changeRefusal). Asks stored before version 40 were
 * judged without them, and replay so. The Allow's own resolve runs live
 * only and always holds them.
 */
export function boundsRollChanges(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 40);
}

/**
 * Whether the reducer clips a creature's outline on hexes by the walls the
 * viewer holds where it asks who sees the creature. Ops stored before
 * version 37 replay by the clip they were written under. Live ops carry no
 * stored version and take today's rule.
 */
export function clipsByHeldWalls(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 37);
}

/**
 * Whether what sits on a holder whose walk starts squeezed on squares is
 * carried by the holder's full footprint's box as it snaps at each point
 * of the walk, the box its own seat is kept beside (D-261029-56, attach.ts
 * seatedAt), so each passenger keeps its own square of the squeeze. Ops
 * stored before version 30 carried it by the holder's stored box, half a
 * square off the snapped one, which tied every passenger onto one square,
 * and replay so. Live ops carry no stored version and take today's rule.
 */
export function seatsFromSnappedBox(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 30);
}

/**
 * Whether what sits on a holder whose walk starts full size on squares is
 * carried by the holder's box as it snaps at each point of the walk, as one
 * on a holder that starts squeezed is (`seatsFromSnappedBox`), so each keeps
 * the square of the holder's box it sits on (RIDER-LED-HALF-SEAT). A holder
 * off its snap grid stands on its snapped box, where its seats are, and a
 * walk by half a square then moved the stored box by a half the snapped one
 * did not: a seat carried by it rounded onto the next square, a rider off
 * the far side of its mount's box and a creature it drags out of reach, so
 * both let go. Ops stored before version 41 carried it by the stored box,
 * and replay so. Live ops carry no stored version and take today's rule.
 */
export function seatsFromSnappedFull(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 41);
}

/**
 * Whether a trap's stop between a walk's ends steps each creature in single
 * file back off the creatures ahead of it (TRAP-STOP-STACK, D-261101-399,
 * traps.ts fileApart). Between corners the file walks its holder's own line
 * at the same progress, so the stop stood each one on its holder's square,
 * where a press takes the holder and later moves by place keep them
 * stacked. Each now stops at the latest spot of its own walk where it may
 * stop and its box clears those ahead, and the moments after the stop, the
 * cut and the landing read that spot. Ops stored before version 41 left
 * them on the stop's spot, and replay so. Live ops carry no stored version
 * and take today's rule.
 */
export function stopsFileApart(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 41);
}

/**
 * Whether a stand on hexes may hold a raised side between two flights of
 * a stair band, the side its zigzag edge leaves that no stair faces
 * through (D-261029-58, movement.ts hexPairWall), so a creature on several
 * hexes walks a stair band two hexes wide. Ops stored before version 30
 * read that side as a wall wherever the reducer judges a stand, a trap's
 * stop and a dragged creature's own leg, and replay so
 * (movement.ts storedBuild). Live ops carry no stored version and take
 * today's rule.
 */
export function standsAcrossBands(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 30);
}

/**
 * Whether a walk off a holder on hexes crosses the raised sides between two
 * of the holder's hexes until it first stands clear of the holder's hexes
 * (D-261029-170, movement.ts MovingToken), as a walk off a holder on
 * squares crosses the ledges inside its footprint. Ops stored before
 * version 32 met every such side, wherever the reducer judges the walk (a
 * trap's stop), and replay so (attach.ts walkerFor). Live ops carry no
 * stored version and take today's rule.
 */
export function holderLedgesOnHexes(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 32);
}

/**
 * Whether a creature its holder drags beside it on hexes meets the walls
 * full size at each point of its walk, as it is stored wherever it stops
 * (D-261029-171, moveLeg.ts stoppedAtWalls), and stops only where it stands
 * full size. Squares keep the drop's landing at every version. Ops stored
 * before version 32 read a point on its squeezed anchors as squeezed, so
 * it walked where only its squeezed hexes fit and was stored full size
 * there, and replay so. Live ops carry no stored
 * version and take today's rule.
 */
export function draggedWalkFull(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 32);
}

/**
 * Whether the reducer writes what traps add on its own
 * (docs/design/design-v1-traps.md 6.6): springings on walks, landings, turns and
 * doors, their stops, occurrences, lines and actions, and an area reminder
 * that sweeps a teleport only where it lands. Ops stored before version 15
 * met no trap and swept a teleport's straight leg, and replay by that rule.
 * Live ops carry no stored version and take today's rule.
 */
export function trapsGoOff(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 15);
}

/**
 * Whether the reducer writes what a D&D Beyond sync record adds on its own
 * (docs/design/design-v1-resync.md 4): the record's `at` from the op's time, and
 * the record's removal when the block goes. Ops stored before version 16
 * met no record and replay by that rule. Live ops carry no stored version
 * and take today's rule.
 */
export function syncsFromDdb(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 16);
}

/**
 * Whether a stopping trap stops a walker at the first spot at or after it
 * goes off where the walker may stand, what it meets up to there counting,
 * and a pit that opens stops one that fits in it wholly over the opening
 * (docs/design/design-v1-traps.md 5.5, reviews LP13-TR-2 and FU20A-OP-2). Ops
 * stored before version 17 stopped at the latest such spot at or before it
 * and replay by that rule. Live ops carry no stored version and take
 * today's rule.
 */
export function stopsOnTrap(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 17);
}

/**
 * Whether a walk that leaves a holder on the ground starts on the ground
 * under the walker's own footprint rather than at its seat
 * (docs/design/design-v1-attach.md 8.0, reviews LP12-AT-4 and FU20A-OP-7). Ops
 * stored before version 17 started at the seat and replay by that rule.
 * Live ops carry no stored version and take today's rule.
 */
export function walksOffFromGround(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 17);
}

/**
 * Whether a controlled mount shares its rider's turn, and follows its
 * rider's row, only while every player's tracker shows that row
 * (docs/design/design-v1-attach.md 7.1, reviews FU21A-OP-1 and FU21A-OP-2), so a
 * row the DM hid never reaches players through the mount's row. Ops stored
 * before version 18 read the two tokens alone and replay by that rule. Live
 * ops carry no stored version and take today's rule.
 */
export function hiddenRowsShareNoMount(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 18);
}

/**
 * Whether a Next that reveals a hidden row on its turn writes the row anew
 * (review FU21A-OP-8). Ops stored before version 18 changed it in place,
 * and a row that kept its spent Reaction was then the very row the state
 * before held and Previous's snapshot kept, so Previous put it back
 * revealed. They replay by that rule. Live ops carry no stored version and
 * take today's rule.
 */
export function revealsRowAnew(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 18);
}

/**
 * Whether the log keeps each audience's lines apart (shared/logRings.ts):
 * the DM's lines numbered from DM_LINE_BASE, and each ring dropping only
 * its own oldest. Ops stored before version 19 wrote every line into one
 * ring of 200, numbered in order, and replay by that rule. Live ops carry
 * no stored version and take today's rule.
 */
export function logsByAudience(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 19);
}

/**
 * Whether the reducer writes what combat uses add on its own
 * (docs/design/design-v1-combat-controls.md 3.3): a turn start's records and
 * resets for every creature of the turn, the pips of its other creatures,
 * a landing row that only marks time starting nothing, the saved turn's
 * `turnUses`, the damage types taken, the clear at a fight's end, and the
 * use line of a group save's Legendary Resistance. Ops stored before
 * version 20 wrote none of them and replay by that rule: Next refills the
 * landing row's pips alone, a marked row's included, and a removal that
 * passes the turn on writes no actor. Live ops carry no stored version and
 * take today's rule.
 */
export function combatUses(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 20);
}

/**
 * Whether Previous takes back only what Next did (design 9.4): the round,
 * the active row and its turn start, and the row flags its saved step names
 * (`EncounterSnapshot.turnFlags`), leaving the rows the DM added, removed
 * or changed during the turn. Ops stored before version 21 put back the
 * step's whole encounter and replay by that rule, and so does a Previous of
 * a step saved before it, which names no flags. Live ops carry no stored
 * version and take today's rule.
 */
export function takesBackTurnOnly(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < 21);
}

/** The first snapshot and op versions of map discovery (docs/design/design-v1-map-discovery.md 5.5). */
export const MAP_DISCOVERY_SNAPSHOT_VERSION = 27;
export const MAP_DISCOVERY_OP_VERSION = 26;

/**
 * Whether the reducer writes what map discovery adds on its own
 * (docs/design/design-v1-map-discovery.md 5.4 and 5.5): the played mark of an op
 * that makes a scene the players' scene (a `room.setPlayerScene`, a
 * deletion that moves the players, or an undo of either), and the
 * explored ground a grid shape switch forgets on a scene with fog and
 * party vision on. Ops stored before version 26 did neither and replay
 * so, and the upgrade step marks every scene there was then (MD-R6-1).
 * Live ops carry no stored version and take today's rule.
 */
export function discoversMap(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < MAP_DISCOVERY_OP_VERSION);
}

/** Whether a room loaded from a snapshot of this version still needs the map discovery upgrade step. */
export function needsMapDiscoveryUpgrade(snapshotVersion: number): boolean {
  return snapshotVersion < MAP_DISCOVERY_SNAPSHOT_VERSION;
}

/**
 * The map discovery upgrade step (docs/design/design-v1-map-discovery.md 5.5,
 * ASTRA-31), over the state recovered from everything stored before the
 * upgrade: every scene there is gets the played mark, since which of them
 * the party explored cannot be told without reading the layers (ASTRA-27),
 * and every scene with fog and party vision on the mark that its memory
 * shares the room's free space (`memoryShared`), so no room becomes full at
 * deploy. On a scene whole party then the mark is the party's alone, since
 * only its layer exists at deploy: holders turned on later take whole caps,
 * as after a fold (MD3-D-12). The size guard works the shares out from
 * those marks. It reads
 * only the state, so a reload before the next snapshot runs it at the same
 * point with the same result, and a snapshot written after it records the
 * result, so a later load never runs it again.
 *
 * Loading a room runs it during replay just before the first op of op
 * version 26, or after the last op when none is that new
 * (server/rooms/persistence.ts). A room import of a file from before takes
 * it after the file's migration.
 */
export function mapDiscoveryUpgrade(state: RoomState): RoomState {
  const playedScenes: Record<string, SceneMark> = { ...state.playedScenes };
  const memoryShared: Record<string, ShareMark> = { ...state.memoryShared };
  for (const id of Object.keys(state.scenes).sort()) {
    const scene = ownEntry(state.scenes, id)!;
    playedScenes[id] ??= { sceneId: id, rev: 0 };
    if (scene.fogEnabled && scene.vision?.on === true) memoryShared[id] ??= { sceneId: id, rev: 0, ...(scene.vision.perPlayer === true ? {} : { party: true as const }) };
  }
  return { ...state, memory: state.memory ?? {}, memoryBy: state.memoryBy ?? {}, playedScenes, memoryShared };
}

/** Runs the steps that lead from `from` to `to`, in order, and refuses a version with no path. */
export function runMigrations(value: unknown, from: number, to: number, steps: MigrationStep[]): unknown {
  if (from === to) return value;
  if (from > to) throw new Error(`cannot migrate from version ${from} down to ${to}`);
  let current = value;
  let version = from;
  while (version < to) {
    const step = steps.find((s) => s.from === version);
    if (!step || step.to <= version) throw new Error(`no migration from version ${version}`);
    current = step.apply(current);
    version = step.to;
  }
  if (version !== to) throw new Error(`migrations overshoot version ${to}`);
  return current;
}

export function migrateSnapshot(state: unknown, fromVersion: number, steps: MigrationStep[] = snapshotMigrations): RoomState {
  return runMigrations(state, fromVersion, SNAPSHOT_VERSION, steps) as RoomState;
}

export function migrateOp(op: unknown, fromVersion: number, steps: MigrationStep[] = opMigrations): Op {
  return runMigrations(op, fromVersion, OP_VERSION, steps) as Op;
}

/**
 * The op version of per-creature trap cards and of the map's edge pinching a
 * squeeze. Room format stays at 50: no stored field changes shape.
 */
export const TRAP_EDGE_OP_VERSION = 66;

/**
 * Whether a trap outcome that names no creatures settles an occurrence that
 * does. From op version 66 it is refused, so a DM page from before the update
 * whose queued Apply goes out after it cannot hurt a creature twice or end
 * another's wait. Ops stored before settled the whole occurrence and replay
 * so. Live ops carry no stored version and take today's rule.
 */
export function trapSettlesNamed(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < TRAP_EDGE_OP_VERSION);
}

/**
 * Whether the scene's four sides count as walls for the narrow-space test on
 * square maps. They are no movement walls. Ops stored before version 66 read
 * walls alone there and replay so, so a stored squeeze and a restore's hash
 * guards still match. Live ops carry no stored version and take today's rule.
 */
export function edgePinches(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < TRAP_EDGE_OP_VERSION);
}

/** The op version of one fall card a creature in a step. Room format stays at 50: no stored field changes shape. */
export const FALL_ONCE_OP_VERSION = 67;

/**
 * Whether a creature falls once a step (docs/design/design-v1-floors.md
 * phase 4): from op version 67 two tokens of one creature that fall in one
 * op share a card, and a player's undo trims a card by the creatures it
 * moved back rather than removing it whole. On squares a squeezed creature
 * that climbs, falls or drops keeps its squeeze where its full space,
 * unsnapped, would leave the floor it lands on (rules/floorLinks.ts
 * climbKeepsSqueeze, reducer/floorLinks.ts dropThrough). Ops stored before
 * wrote a card a root, removed cards whole and landed such a creature full
 * size, and replay so. Live ops carry no stored version and take today's
 * rule.
 */
export function fallsOnce(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < FALL_ONCE_OP_VERSION);
}

/** The op version of spell slots and Hit Point Dice (docs/design/design-v1-slots.md 6). */
export const USE_STAMP_OP_VERSION = 68;

/**
 * The room format of spell slots and Hit Point Dice: a character's `classes`,
 * `spent` and `useRev` are new and optional, so a v50 room is a v51 room as
 * it is.
 */
export const SLOTS_SNAPSHOT_VERSION = 51;

/**
 * Whether a rest, or a use that changes a character, moves the character's
 * `useRev` (docs/design/design-v1-slots.md 5). From op version 68 it does, so
 * a re-sync's Undo is refused after any rest or use since its Apply. Ops
 * stored before never moved it and replay so: a stored rest replayed with the
 * stamp would change the character and fail a later stored restore's hash
 * guard. Live ops carry no stored version and take today's rule.
 */
export function usesStamped(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < USE_STAMP_OP_VERSION);
}

/** The op version of 3D models on pictures (docs/design/design-v1-token-models.md 4.2): an identity step, read by no rule. */
export const MODELS_OP_VERSION = 69;

/** The room format of 3D models on pictures: an image's `model` is new and optional, so a v51 room is a v52 room as it is. */
export const MODELS_SNAPSHOT_VERSION = 52;

/**
 * The op version of Opportunity Attack notices (docs/design/design-v1-opportunity-attacks.md 4): an identity step,
 * since a `room.update`'s `opportunityNotices` is new. No notice rule reads it.
 */
export const OPPORTUNITY_OP_VERSION = 70;

/** The room format of Opportunity Attack notices: the settings' `opportunityNotices` is new and optional, so a v52 room is a v53 room as it is. */
export const OPPORTUNITY_SNAPSHOT_VERSION = 53;

/**
 * The op version of the mark on an open roll no player could see
 * (docs/design/design-v1-combat-flow.md 11.4): the roll is written
 * `unseen`, a field of its own, since `hidden` means a hidden initiative and an older build repeats such a roll as one.
 * An identity step.
 */
export const KEPT_ROLL_OP_VERSION = 71;

/**
 * Whether a roll for a creature that reached no player is written `unseen`.
 * Ops stored before version 71 wrote none, so they replay unmarked. Live ops
 * carry no stored version and take today's rule.
 */
export function keptRollsMarked(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < KEPT_ROLL_OP_VERSION);
}

/**
 * The op version of where an HP change came from
 * (docs/design/design-v1-damage-source.md 3.6): `actor.hp`'s `roll` and
 * `actor.outcome`'s `origin` are new. The room format is unchanged, since an
 * older build's HP projection drops `source` and its projection strips every
 * `parts`.
 */
export const HP_SOURCE_OP_VERSION = 72;

/**
 * Whether an HP change records its source. Ops stored before version 72
 * wrote none and settled as they did, so they replay to the very lines they
 * made. Live ops carry no stored version and take today's rule.
 */
export function hpSources(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < HP_SOURCE_OP_VERSION);
}

/**
 * Whether a clock line's date reads its day apart from the month
 * ("Day 1 of Month 1, 0 AF, 8:00 AM"), shared/calendar.ts `lineDate`. Ops
 * stored before version 72 wrote the old words ("Month 1 1, 0 AF") and
 * replay with them. Live ops carry no stored version and take today's rule.
 */
export function dayApartDates(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < HP_SOURCE_OP_VERSION);
}

/** The op version of a character's party mark (docs/design/design-v1-prepared-party.md 5): an identity step, read by no rule. */
export const PARTY_OP_VERSION = 73;

/** The room format of a character's party mark: `party` is new and optional, so a v53 room is a v54 room as it is. */
export const PARTY_SNAPSHOT_VERSION = 54;

/** The first op version of characters that are the DM's own (dmCharacters). */
export const DM_CHARACTERS_OP_VERSION = 74;

/** The room format of characters that are the DM's own, whose upgrade a room from before it takes once (needsDmCharactersUpgrade). */
export const DM_CHARACTERS_SNAPSHOT_VERSION = 55;

/**
 * Whether a character that is neither in the party nor a member's is the
 * DM's own (shared/players.ts partysCharacter): its tokens play and read as
 * any creature's, and a line about a token that hides its name, or that
 * plays such a character, holds the token beside the character. Ops stored
 * before version 74 settled by the rules they met and replay so. Live ops
 * carry no stored version and take today's rule.
 */
export function dmCharacters(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < DM_CHARACTERS_OP_VERSION);
}

/**
 * Whether a room loaded from a snapshot of this version still needs the
 * upgrade that settles its characters once (shared/dmCharacters.ts
 * dmCharactersUpgrade). It runs where the numbering upgrade runs, after the
 * stored ops before version 74 replay, and a snapshot written after it
 * records the result.
 */
export function needsDmCharactersUpgrade(snapshotVersion: number): boolean {
  return snapshotVersion < DM_CHARACTERS_SNAPSHOT_VERSION;
}

/** The op version of edited chat messages (shared/chatEdits.ts): an identity step, read by no rule. The room format is unchanged. */
export const CHAT_EDIT_OP_VERSION = 75;

/** The op version of edits that say what they were made from (shared/edits.ts): an identity step, read by no rule. The room format is unchanged. */
export const EDIT_EXPECT_OP_VERSION = 76;

/** The op version of an Undo or a Redo that names its ops (shared/undoContract.ts RestoreHistoryFields), and of a concentration check that names what it asks about: an identity step. The room format is unchanged. */
export const UNDO_NAMES_OP_VERSION = 77;

/** The op version of a concentration check settled once for everybody (`actor.checkPass`): an identity step. The room format is unchanged. */
export const CHECK_PASS_OP_VERSION = 78;

/** Whether a Legendary Resistance that names a concentration check passes it (Tx.passCheck). Ops stored before left the check open, and replay so. */
export function resistPasses(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < CHECK_PASS_OP_VERSION);
}

/** Whether a concentration check's line names the concentrations it asks about (Tx.addActorEvents). Ops stored before write none, and replay so. */
export function checksName(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < UNDO_NAMES_OP_VERSION);
}

/** The first op version at which one roll lands once on a creature (docs/design/design-v1-one-roll-once.md). The room format is unchanged. */
export const ONE_ROLL_OP_VERSION = 79;

/** Whether an HP line keeps which roll it came from (reducer/actors.ts actorHp). Ops stored before write none, and replay so. */
export function keepsRoll(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < ONE_ROLL_OP_VERSION);
}

/** Whether a creature whose maximum is set to 0 keeps its life, conditions and concentration, and damage then changes no life (rules/hp.ts HpRules). Ops stored before knocked it out or killed it, and replay so. */
export function zeroMaxIsNoWound(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < ONE_ROLL_OP_VERSION);
}

/** The first op version at which a change says what it changes and two made at once both stay (docs/design/design-v1-two-at-once.md). The room format is unchanged. */
export const TWO_AT_ONCE_OP_VERSION = 80;

/** Whether a concentration check's line says that every answer to it is on record (model.ts CheckMarks `marked`). Ops stored before write no mark, and replay so. */
export function marksChecks(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < TWO_AT_ONCE_OP_VERSION);
}

/** Whether a hidden row shows as its first turn begins, however it begins, and at no later one (reducer/encounter.ts revealRow). Ops stored before showed it at every Next and never where a removal passed the turn on, and replay so. */
export function revealsAtFirstTurn(opVersion: number | undefined): boolean {
  return !(opVersion !== undefined && opVersion < ONE_ROLL_OP_VERSION);
}
