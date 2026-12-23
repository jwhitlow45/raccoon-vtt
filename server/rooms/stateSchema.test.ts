import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createInitialState } from "#shared/initial.ts";
import { FAR, LIMITS, serializedBytes, sourceRefs } from "#shared/limits.ts";
import { migrateSnapshot } from "#shared/migrate.ts";
import { MAX_PATH_STOPS } from "#shared/protocol.ts";
import { canApply } from "#shared/permissions.ts";
import type { Op } from "#shared/protocol.ts";
import { actor, apply, castAsk, castTable, character, companionBlock, customMonster, DM, drawing, entry, imageRef, randomState, rng, room, srdImage, template, token } from "#shared/testutil.ts";
import { remapState } from "./remap.ts";
import { parseRoomState } from "./stateSchema.ts";
import { uuidv7 } from "#shared/ids.ts";
import type { HpSource, LogEntry, RoomState } from "#shared/model.ts";
import { SourceTable, sourceTable } from "#shared/sourceTestutil.ts";

describe("roomStateSchema", () => {
  test("an encounter holds as many rows as the far line allows, so a big fight's backup imports", () => {
    const withRows = (count: number) => {
      const state = room();
      state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: Array.from({ length: count }, (_, i) => entry(`e${i}`, { label: `Row ${i}`, value: 10, tieOrder: i })) };
      return JSON.parse(JSON.stringify(state));
    };
    assert.ok(parseRoomState(withRows(601)).ok, "past the old bound of 600");
    assert.ok(parseRoomState(withRows(FAR.rows)).ok, "the room's cap and every member's seat of rows");
    assert.equal(parseRoomState(withRows(FAR.rows + 1)).ok, false);
  });

  test("a new room lets a player create a character, and a stored room from before the setting still forbids it", () => {
    const at = new Date().toISOString();
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: at } });
    fresh.members.p1 = { id: "p1", rev: 1, name: "Ana", color: "#0067a5", kind: "player", createdAt: at };
    const create: Op = { t: "character.create", character: { id: "new", name: "Wren", size: "medium", ownerIds: ["p1"], actor: actor({ dmNotes: "" }) } } as Op;
    const player = { memberId: "p1", role: "player" } as const;
    const deps = { canUseAsset: () => true };
    assert.equal(canApply(create, player, fresh, deps).ok, true);

    const stored = JSON.parse(JSON.stringify(fresh));
    delete stored.meta.settings.playersCreateCharacters;
    const parsed = parseRoomState(stored);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal(parsed.ok && parsed.state.meta.settings.playersCreateCharacters, false);
    assert.equal(parsed.ok && canApply(create, player, parsed.state, deps).ok, false);
  });

  test("a backup from before the critical hit rule rolls crits by the 2024 rule, and a picked rule parses", () => {
    const state = room();
    const older = JSON.parse(JSON.stringify(state));
    delete older.meta.settings.critRule;
    const parsed = parseRoomState(older);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal(parsed.ok && parsed.state.meta.settings.critRule, "rollTwice");
    const picked = parseRoomState(JSON.parse(JSON.stringify({ ...state, meta: { ...state.meta, settings: { ...state.meta.settings, critRule: "maxPlusRoll" } } })));
    assert.equal(picked.ok && picked.state.meta.settings.critRule, "maxPlusRoll");
    const bad = JSON.parse(JSON.stringify(state));
    bad.meta.settings.critRule = "tripleDice";
    assert.equal(parseRoomState(bad).ok, false);
  });

  test("a new room keeps monsters' places from players, and a backup from before the setting shows players the whole order", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    assert.equal(fresh.meta.settings.playersSeeOrder, "party");
    const older = JSON.parse(JSON.stringify(fresh));
    delete older.meta.settings.playersSeeOrder;
    const parsed = parseRoomState(older);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal(parsed.ok && parsed.state.meta.settings.playersSeeOrder, "all");
    const picked = parseRoomState(JSON.parse(JSON.stringify({ ...fresh, meta: { ...fresh.meta, settings: { ...fresh.meta.settings, playersSeeOrder: "allies" } } })));
    assert.equal(picked.ok && picked.state.meta.settings.playersSeeOrder, "allies");
    const bad = JSON.parse(JSON.stringify(fresh));
    bad.meta.settings.playersSeeOrder = "monsters";
    assert.equal(parseRoomState(bad).ok, false);
  });

  test("a stored room from before typed totals had a switch keeps letting players type them (owner's setting)", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    assert.equal(fresh.meta.settings.playersTypeTotals, true, "on in a new room");
    const stored = JSON.parse(JSON.stringify(fresh));
    delete stored.meta.settings.playersTypeTotals;
    const parsed = parseRoomState(stored);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal(parsed.ok && parsed.state.meta.settings.playersTypeTotals, true);
    stored.meta.settings.playersTypeTotals = false;
    const off = parseRoomState(stored);
    assert.equal(off.ok && off.state.meta.settings.playersTypeTotals, false, "off stays off");
  });

  test("Opportunity Attack notices: a stored room from before them reads on, off stays off, and only off is stored (docs/design/design-v1-opportunity-attacks.md 4)", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    assert.equal("opportunityNotices" in fresh.meta.settings, false, "a new room has them on, as no setting");
    const stored = JSON.parse(JSON.stringify(fresh));
    const parsed = parseRoomState(stored);
    assert.equal(parsed.ok && "opportunityNotices" in parsed.state.meta.settings, false);
    stored.meta.settings.opportunityNotices = false;
    const off = parseRoomState(stored);
    assert.equal(off.ok && off.state.meta.settings.opportunityNotices, false, "off stays off");
    stored.meta.settings.opportunityNotices = true;
    assert.equal(parseRoomState(stored).ok, false, "on is never stored");
  });

  test("a fresh room and random rooms parse after a JSON round trip", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    assert.ok(parseRoomState(JSON.parse(JSON.stringify(fresh))).ok);
    for (let seed = 1; seed <= 20; seed++) {
      const state = randomState(rng(seed));
      const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
      assert.ok(parsed.ok, parsed.ok ? "" : `seed ${seed}: ${parsed.message}`);
    }
  });

  test("companions, their spent Reactions, the saved Reactions of a step, the companion line and healing the dead parse, all optional (docs/design/design-v1-combat-flow.md 4.7)", () => {
    const state = room({ characters: { bree: character("bree") } });
    state.meta.settings = { ...state.meta.settings, healRevives: false };
    state.tokens.ws = token("ws", { kind: "npc", ownerIds: ["p1"], companion: { of: "bree", turn: "shared", reactionUsed: true } });
    state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [] };
    state.encounterHistory = [{ encounter: { rev: 0, round: 1, activeEntryId: null, entries: [] }, effects: {}, revealed: [], companionReactions: ["ws"], at: "x" }];
    state.log = [{ id: "1:0", at: "x", kind: "event", data: { type: "companion", tokenId: "ws", characterId: "bree", memberId: "p1", name: "Wildfire Spirit" } }];
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const bad = JSON.parse(JSON.stringify(state));
    bad.tokens.ws.companion.turn = "sometimes";
    assert.equal(parseRoomState(bad).ok, false);
    const older = JSON.parse(JSON.stringify(state));
    delete older.meta.settings.healRevives;
    assert.ok(parseRoomState(older).ok, "a backup from before the setting");
  });

  test("the DM's line for a character a player deleted parses, with whole counts of zero and up", () => {
    const state = room();
    const line = { type: "characterDeleted", characterId: "bree", memberId: "p1", name: "Bree", tokens: 2, companions: 0, rows: 1 };
    state.log = [{ id: "1:0", at: "x", kind: "event", data: line as never }];
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    for (const bad of [{ tokens: -1 }, { rows: 1.5 }, { companions: undefined }, { extra: true }]) {
      const broken = JSON.parse(JSON.stringify(state));
      broken.log[0].data = { ...line, ...bad };
      assert.equal(parseRoomState(broken).ok, false, JSON.stringify(bad));
    }
  });

  test("a room where a member was removed parses, so its backup can be imported", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    const removed = { ...fresh, log: [{ id: "1:0", at: new Date().toISOString(), kind: "event", data: { type: "member", memberId: "m2", action: "remove" } }] };
    const parsed = parseRoomState(JSON.parse(JSON.stringify(removed)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
  });

  test("unknown fields and bad values are refused", () => {
    const state = JSON.parse(JSON.stringify(randomState(rng(3))));
    const extra = { ...state, surprise: true };
    assert.equal(parseRoomState(extra).ok, false);
    const badToken = JSON.parse(JSON.stringify(state));
    const first = Object.keys(badToken.tokens)[0]!;
    badToken.tokens[first].x = "far";
    const result = parseRoomState(badToken);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.message, /tokens/);
    assert.equal(parseRoomState({ ...state, log: [{ id: "oops", at: "x", kind: "chat" }] }).ok, false);
  });

  test("a character's level is 1 to 20 or absent, as in backups from before levels", () => {
    const state = JSON.parse(JSON.stringify(randomState(rng(3))));
    const first = Object.keys(state.characters)[0]!;
    const withLevel = (level: unknown) => {
      const s = JSON.parse(JSON.stringify(state));
      if (level === undefined) delete s.characters[first].level;
      else s.characters[first].level = level;
      return parseRoomState(s).ok;
    };
    assert.equal(withLevel(undefined), true);
    assert.equal(withLevel(1), true);
    assert.equal(withLevel(20), true);
    assert.equal(withLevel(0), false);
    assert.equal(withLevel(21), false);
    assert.equal(withLevel(4.5), false);
  });

  test("a sync record more than a day past the import's time imports with the import's time, its base kept (RS-O-37)", () => {
    const state = JSON.parse(JSON.stringify(randomState(rng(3))));
    const first = Object.keys(state.characters)[0]!;
    const NOW = Date.parse("2026-10-22T12:00:00.000Z");
    const imported = (at: string) => {
      const s = JSON.parse(JSON.stringify(state));
      s.characters[first].stats = { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] };
      s.characters[first].ddbSync = { at, from: "123456789", base: { level: 5 }, rolls: {} };
      const parsed = parseRoomState(s, NOW);
      assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
      return parsed.state.characters[first]!.ddbSync!;
    };
    assert.equal(imported("2026-10-20T19:00:00.000Z").at, "2026-10-20T19:00:00.000Z");
    assert.equal(imported("2026-10-23T12:00:00.000Z").at, "2026-10-23T12:00:00.000Z", "a day exactly stays");
    assert.equal(imported("2026-10-23T12:00:00.001Z").at, "2026-10-22T12:00:00.000Z", "a day and 1 ms takes the import's time");
    assert.deepEqual(imported("9999-12-31T23:59:59.999Z"), { at: "2026-10-22T12:00:00.000Z", from: "123456789", base: { level: 5 }, rolls: {} });
    // The import's next steps keep the clamped time.
    const s = JSON.parse(JSON.stringify(state));
    s.characters[first].stats = { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] };
    s.characters[first].ddbSync = { at: "9999-12-31T23:59:59.999Z", base: { level: 5 }, rolls: {} };
    const parsed = parseRoomState(s, NOW);
    assert.ok(parsed.ok);
    const remapped = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(Object.values(remapped.characters).map((c) => c.ddbSync?.at).filter(Boolean), ["2026-10-22T12:00:00.000Z"]);
  });

  test("a sync record with class resource entries and an r: marker imports as it is (docs/design/design-v1-ddb-resources.md 5)", () => {
    const s = JSON.parse(JSON.stringify(randomState(rng(3))));
    const first = Object.keys(s.characters)[0]!;
    s.characters[first].stats = { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] };
    s.characters[first].resources = [{ id: "rage", name: "Rage", max: 3, used: 1, reset: "shortOne", preset: "barbarian-rage", level: 3, atLevel: 3 }];
    const record = { at: "2026-10-20T19:00:00.000Z", base: { level: 5 }, rolls: {}, res: { "0123456789ab": { k: "r:00000000000c", h: "abcdef012345" } }, gone: ["r:00000000000d", "w:00000000000e"] };
    s.characters[first].ddbSync = record;
    const parsed = parseRoomState(s, Date.parse("2026-10-22T12:00:00.000Z"));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.deepEqual(parsed.state.characters[first]!.ddbSync, record);
    assert.deepEqual(parsed.state.characters[first]!.resources?.map((r) => r.id), ["rage"], "the resources keep their ids, so the record still names them");
    s.characters[first].ddbSync = { ...record, res: { "0123456789ab": { k: "w:00000000000c", h: "abcdef012345" } } };
    assert.equal(parseRoomState(s, Date.parse("2026-10-22T12:00:00.000Z")).ok, false, "a resource entry keyed as a roll");
  });

  test("an Exhaustion level from before the 1 to 6 rule is brought within it, and any other effect keeps its 0 to 99", () => {
    const state = JSON.parse(JSON.stringify(randomState(rng(3))));
    const first = Object.keys(state.characters)[0]!;
    const imported = (key: string, level: number) => {
      const s = JSON.parse(JSON.stringify(state));
      s.characters[first].actor.effects = [{ id: "e", key, level }];
      const parsed = parseRoomState(s);
      assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
      return parsed.state.characters[first]!.actor.effects[0]!.level;
    };
    assert.equal(imported("exhaustion", 1), 1);
    assert.equal(imported("exhaustion", 6), 6);
    assert.equal(imported("exhaustion", 0), 1);
    assert.equal(imported("exhaustion", 7), 6);
    assert.equal(imported("blessed", 0), 0);
    assert.equal(imported("blessed", 99), 99);
  });

  test("a token or character any op may create imports as it was created", () => {
    const deps = { canUseAsset: () => true };
    for (const level of [undefined, 0, 1, 6, 7, 99]) {
      const effects = [{ id: "e", key: "exhaustion" as const, ...(level === undefined ? {} : { level }) }];
      const ops: Op[] = [
        { t: "token.create", token: { id: "t9", sceneId: "s1", kind: "monster", name: "Gob", size: "medium", x: 1, y: 1, actor: { inline: actor({ effects }) } } },
        { t: "character.create", character: { id: "c9", name: "Bo", size: "small", ownerIds: [], actor: actor({ effects }) } },
      ];
      for (const op of ops) {
        const start = room();
        if (!canApply(op, DM, start, deps).ok) {
          assert.ok(level === 0 || level === 7 || level === 99, `${op.t} refused level ${level}`);
          continue;
        }
        const after = apply(start, op);
        const parsed = parseRoomState(JSON.parse(JSON.stringify(after)));
        assert.ok(parsed.ok, `${op.t} with level ${level}: ${parsed.ok ? "" : parsed.message}`);
        assert.deepEqual(JSON.parse(JSON.stringify(parsed.state)), JSON.parse(JSON.stringify(after)), `${op.t} with level ${level} imports unchanged`);
      }
    }
  });

  test("lair46: a token's lair tick imports as true alone, and a backup without it still imports", () => {
    const state = room({ tokens: { keeper: token("keeper", { actor: { inline: actor({ inLair: true }) } }), goblin: token("goblin") } });
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal((parsed.state.tokens.keeper!.actor as { inline: { inLair?: true } }).inline.inLair, true);
    assert.equal("inLair" in (parsed.state.tokens.goblin!.actor as { inline: object }).inline, false);
    const bad = JSON.parse(JSON.stringify(state));
    bad.tokens.keeper.actor.inline.inLair = false;
    assert.equal(parseRoomState(bad).ok, false);
  });

  test("custom monsters parse with the create op's bounds, and a backup from before them still imports", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    const withMonster = JSON.parse(JSON.stringify({ ...fresh, monsters: { x1: customMonster("x1", { sizeAlt: "small", xpInLair: 700 }) } }));
    assert.ok(parseRoomState(withMonster).ok);
    const bad = (patch: Record<string, unknown>) => {
      const s = JSON.parse(JSON.stringify(withMonster));
      Object.assign(s.monsters.x1, patch);
      return parseRoomState(s);
    };
    assert.equal(bad({ cr: "1/3" }).ok, false);
    assert.equal(bad({ name: "\u001b[2J" }).ok, false);
    assert.equal(bad({ rev: undefined }).ok, false);
    assert.equal(bad({ notes: "extra" }).ok, false);
    assert.equal(bad({ actions: [{ name: "Bite", text: "x", damage: 7 }] }).ok, false);

    const { monsters: _monsters, ...v1 } = JSON.parse(JSON.stringify(fresh));
    assert.equal(parseRoomState(v1).ok, false);
    const migrated = parseRoomState(migrateSnapshot(v1, 1));
    assert.ok(migrated.ok && Object.keys(migrated.state.monsters).length === 0);
  });

  test("monster images parse with a token image's bounds, and a backup from before SRD images still imports", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    const withImages = JSON.parse(
      JSON.stringify({ ...fresh, monsters: { x1: customMonster("x1", { defaultImage: imageRef("a1") }) }, srdImages: { "goblin-warrior": srdImage("goblin-warrior", "a2") } }),
    );
    assert.ok(parseRoomState(withImages).ok);
    type Loose = { monsters: { x1: { defaultImage: Record<string, unknown> } }; srdImages: Record<string, Record<string, unknown>> };
    const bad = (change: (s: Loose, srd: Record<string, unknown>) => void) => {
      const s = JSON.parse(JSON.stringify(withImages)) as Loose;
      change(s, s.srdImages["goblin-warrior"]!);
      return parseRoomState(s).ok;
    };
    assert.equal(bad((s) => (s.monsters.x1.defaultImage.crop = { cx: 0, cy: 0, zoom: 50 })), false);
    assert.equal(bad((s) => (s.monsters.x1.defaultImage.url = "https://example.com")), false);
    assert.equal(bad((_, srd) => (srd.id = "Goblin Warrior")), false);
    assert.equal(bad((s, srd) => (s.srdImages["Goblin Warrior"] = srd)), false);
    assert.equal(bad((_, srd) => delete srd.image), false);
    assert.equal(bad((_, srd) => (srd.name = "Goblin Warrior")), false);

    const { srdImages: _srdImages, ...v2 } = JSON.parse(JSON.stringify(fresh));
    assert.equal(parseRoomState(v2).ok, false);
    const migrated = parseRoomState(migrateSnapshot(v2, 2));
    assert.ok(migrated.ok && Object.keys(migrated.state.srdImages).length === 0);
  });

  test("saved encounters parse with the create op's bounds, and a backup from before them still imports", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    const saved = { id: "e1", rev: 2, name: "Wolves", monsters: [{ srdId: "wolf", count: 3 }, { monsterId: "x1", count: 1, inLair: true }], party: [{ count: 4, level: 3 }] };
    const withOne = JSON.parse(JSON.stringify({ ...fresh, savedEncounters: { e1: saved } }));
    assert.ok(parseRoomState(withOne).ok);
    const bad = (patch: Record<string, unknown>) => parseRoomState(JSON.parse(JSON.stringify({ ...fresh, savedEncounters: { e1: { ...saved, ...patch } } }))).ok;
    assert.equal(bad({ monsters: [{ srdId: "wolf", count: 51 }] }), false);
    assert.equal(bad({ monsters: [{ srdId: "Wolf", count: 1 }] }), false);
    assert.equal(bad({ party: [{ count: 4, level: 0 }] }), false);
    assert.equal(bad({ hidden: true }), false);
    assert.equal(bad({ rev: undefined }), false);

    const { savedEncounters: _saved, ...v4 } = JSON.parse(JSON.stringify(fresh));
    assert.equal(parseRoomState(v4).ok, false);
    const migrated = parseRoomState(migrateSnapshot(v4, 4));
    assert.ok(migrated.ok && Object.keys(migrated.state.savedEncounters).length === 0);
  });

  test("who may move any token parses as no one, everyone or a list, and a backup with the older switch still imports", () => {
    const fresh = JSON.parse(JSON.stringify(createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } })));
    const withMovers = (value: unknown) => parseRoomState({ ...fresh, meta: { ...fresh.meta, settings: { ...fresh.meta.settings, playersMoveAny: value } } }).ok;
    assert.equal(withMovers("none"), true);
    assert.equal(withMovers("all"), true);
    assert.equal(withMovers(["m1"]), true);
    assert.equal(withMovers(true), false);
    assert.equal(withMovers("some"), false);
    const { playersMoveAny: _new, ...settings } = fresh.meta.settings;
    const v3 = { ...fresh, meta: { ...fresh.meta, settings: { ...settings, playersMoveAnyToken: true } } };
    assert.equal(parseRoomState(v3).ok, false);
    const migrated = parseRoomState(migrateSnapshot(v3, 3));
    assert.ok(migrated.ok && migrated.state.meta.settings.playersMoveAny === "all");
  });

  test("a path parses within its bounds, with the seq naming its turn, and a backup from before paths still imports", () => {
    const stop = { x: 1, y: 2, elevation: 0, seen: true };
    const withPath = (stops: object[]) => {
      const state = room({ tokens: { t1: token("t1", { path: { turn: 4, stops: stops as never } }) } });
      state.encounter = { rev: 0, round: 1, activeEntryId: "n1", entries: [], turnStart: { entryId: "n1", tokenId: "t1", sceneId: "s1", x: 1, y: 2, elevation: 0, seq: 4 } };
      return parseRoomState(JSON.parse(JSON.stringify(state)));
    };
    assert.equal(withPath([stop, { ...stop, x: 3, uncounted: true }]).ok, true);
    assert.equal(withPath(Array.from({ length: MAX_PATH_STOPS }, () => stop)).ok, true);
    assert.equal(withPath(Array.from({ length: MAX_PATH_STOPS + 1 }, () => stop)).ok, false);
    assert.equal(withPath([]).ok, false);
    assert.equal(withPath([{ ...stop, seen: false }]).ok, false, "marks are present or absent, never false");
    assert.equal(withPath([{ ...stop, why: "x" }]).ok, false);
    assert.equal(withPath([{ ...stop, footprint: { w: 0.5, h: 0.5 } }, { ...stop, footprint: { w: 20, h: 3 } }, stop]).ok, true, "each stop's size, from a resize (docs/design/design-v1-token-window.md 8.7)");
    assert.equal(withPath([{ ...stop, footprint: { w: 0, h: 1 } }]).ok, false);
    assert.equal(withPath([{ ...stop, footprint: { w: 1 } }]).ok, false);
    assert.equal(withPath([{ ...stop, footprint: { w: 1, h: 1, d: 1 } }]).ok, false);
    assert.equal(withPath([{ ...stop, footprint: { w: 2, h: 2, squeeze: true } }]).ok, true, "squeezed when it was made");
    assert.equal(withPath([{ ...stop, footprint: { w: 2, h: 2, squeeze: false } }]).ok, false);
    assert.equal(parseRoomState(JSON.parse(JSON.stringify(room({ tokens: { t1: token("t1") } })))).ok, true);
  });

  test("a walked leg's corners and what it took, difficult ground, slowing areas and walking rulers parse, all optional (docs/design/design-v1-movement.md 6)", () => {
    const stop = { x: 1, y: 2, elevation: 0, seen: true };
    const withPath = (stops: object[]) => {
      const state = room({ tokens: { t1: token("t1", { path: { turn: 4, stops: stops as never } }) } });
      state.encounter = { rev: 0, round: 1, activeEntryId: "n1", entries: [], turnStart: { entryId: "n1", tokenId: "t1", sceneId: "s1", x: 1, y: 2, elevation: 0, seq: 4 } };
      return parseRoomState(JSON.parse(JSON.stringify(state)));
    };
    assert.equal(withPath([stop, { ...stop, x: 5, via: [3, 2, 3, 4], moved: 25, cost: 35, diag: [1, 0.2], routeSeen: true }]).ok, true);
    assert.equal(withPath([stop, { ...stop, x: 5, routeSeen: false }]).ok, false);
    assert.equal(withPath([stop, { ...stop, x: 5, via: Array.from({ length: 200 }, () => 1) }]).ok, true, "joined legs keep up to the path's 100 corners");
    assert.equal(withPath([stop, { ...stop, x: 5, via: Array.from({ length: 202 }, () => 1) }]).ok, false);
    assert.equal(withPath([stop, { ...stop, x: 5, cost: -5 }]).ok, false);
    const chunk = { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: {}, edges: {} };
    const withChunk = (rough: string) => parseRoomState(JSON.parse(JSON.stringify(room({ buildChunks: { "s1:0,0": { ...chunk, rough } } }))));
    assert.equal(withChunk("d" + ".".repeat(255)).ok, true);
    assert.equal(withChunk("x" + ".".repeat(255)).ok, false);
    assert.equal(withChunk("d").ok, false);
    const area = (slows: object) => parseRoomState(JSON.parse(JSON.stringify(room({ templates: { a1: template("a1", { slows: slows as never }) } }))));
    assert.equal(area({ kind: "halfSpeed", foes: true }).ok, true);
    assert.equal(area({ kind: "quarter" }).ok, true);
    assert.equal(area({ kind: "slow" }).ok, false);
    const ruler = parseRoomState(JSON.parse(JSON.stringify(room({ drawings: { d1: drawing("d1", { kind: "ruler", points: [0, 0, 4, 4], walk: true }) } }))));
    assert.equal(ruler.ok, true);
  });

  test("names and short texts follow the protocol's text rules", () => {
    const fresh = createInitialState({ roomName: "R", dm: { id: "m1", rev: 1, name: "DM", color: "#f38400", kind: "dm", createdAt: new Date().toISOString() } });
    const withName = (name: string) => {
      const s = JSON.parse(JSON.stringify(fresh));
      s.members.m1.name = name;
      return s;
    };
    assert.equal(parseRoomState(withName("Café 梟 🦉")).ok, true);
    assert.equal(parseRoomState(withName("")).ok, false);
    assert.equal(parseRoomState(withName("\u001b]0;pwned\u0007")).ok, false);
    assert.equal(parseRoomState(withName("evil\u202Etxt")).ok, false);
    const renamed = JSON.parse(JSON.stringify(fresh));
    renamed.meta.name = "\u001b[2JRoom";
    assert.equal(parseRoomState(renamed).ok, false);
    const sceneId = fresh.meta.playerSceneId!;
    const labelled = JSON.parse(JSON.stringify(fresh));
    labelled.labels.l1 = { id: "l1", rev: 1, sceneId, x: 1, y: 1, text: "Trap\u0000", size: 1 };
    assert.equal(parseRoomState(labelled).ok, false);
    labelled.labels.l1.text = "";
    assert.equal(parseRoomState(labelled).ok, true);
  });

  test("names follow the protocol's text rules", () => {
    const state = JSON.parse(JSON.stringify(randomState(rng(4))));
    assert.equal(parseRoomState({ ...state, meta: { ...state.meta, name: "\u001b[2J" } }).ok, false);
    assert.equal(parseRoomState({ ...state, meta: { ...state.meta, name: "" } }).ok, false);
    assert.equal(parseRoomState({ ...state, members: { ...state.members, p1: { ...state.members.p1, name: "p\u202E1" } } }).ok, false);
    assert.equal(parseRoomState({ ...state, log: [{ id: "1:0", at: "x", kind: "chat", from: "p1", text: "two\nlines" }] }).ok, true);
  });

  test("wave 3: free walls, stamps, lights and phases parse with the ops' bounds, and a backup from before them still imports", () => {
    const { stamps: _stamps, lights: _lights, ...v5 } = JSON.parse(JSON.stringify(room()));
    assert.ok(parseRoomState(migrateSnapshot(v5, 5)).ok);
    const wall = (a: number[], b: number[]) => ({ id: "abcdefabcdef", a, b, f: { kind: "door", state: "locked", secret: true, discovered: false } });
    const withWalls = (walls: unknown[]) => {
      const state = JSON.parse(JSON.stringify(room()));
      state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, walls };
      return parseRoomState(state).ok;
    };
    assert.ok(withWalls([wall([1023 / 64, 0], [1023 / 64 - 5.5, 45 / 64])]));
    assert.equal(withWalls([wall([0, 0], [8.015625, 0])]), false, "longer than 8 cells");
    assert.equal(withWalls([wall([0.01, 0], [1, 0])]), false, "off the lattice");
    assert.equal(withWalls([]), false, "an empty list is stored as no field");
    const state = JSON.parse(JSON.stringify(room()));
    state.stamps.st = { id: "st", rev: 0, sceneId: "s1", art: { key: "oak-tree" }, x: 1, y: 1, w: 1, h: 1, rotation: 0, z: 0, visibility: "dm" };
    state.lights.l = { id: "l", rev: 0, sceneId: "s1", x: 1.5, y: 1, bright: 60, dim: 60, on: false, walls: true };
    const map = { assetId: "m", widthPx: 100, heightPx: 50, cellPx: 10, originPx: { x: 0, y: 0 } };
    const phases = [{ id: "p1", name: "Day", assetId: "m", widthPx: 100, heightPx: 50 }];
    const grid = { refWidthPx: 100, refHeightPx: 50, cellPx: 10, originPx: { x: 0, y: 0 } };
    state.scenes.s1 = { ...state.scenes.s1, map, phases, phaseId: "p1", phaseGrid: grid, folder: "Act 1", thumb: "t", autoWalls: "floor" };
    assert.ok(parseRoomState(state).ok);
    assert.equal(parseRoomState({ ...state, lights: { l: { ...state.lights.l, bright: 121 } } }).ok, false);
    assert.equal(parseRoomState({ ...state, stamps: { st: { ...state.stamps.st, art: { key: "../x" } } } }).ok, false);
    const scene = (patch: Record<string, unknown>) => parseRoomState({ ...state, scenes: { ...state.scenes, s1: { ...state.scenes.s1, ...patch } } }).ok;
    assert.equal(scene({ phaseId: "nope" }), false, "the active phase is in the list");
    assert.equal(scene({ phaseGrid: undefined }), false, "phases come with their grid");
    assert.equal(scene({ phases: undefined }), false, "a grid without phases");
    assert.equal(scene({ autoWalls: "some" }), false);
  });

  test("wave 4: heights, stairs, the explored layer, squeezes, lights, party members, vision and teleport lines parse, and a backup from before them still imports", () => {
    const { exploredTiles: _explored, ...v6 } = JSON.parse(JSON.stringify(room()));
    assert.ok(parseRoomState(migrateSnapshot(v6, 6)).ok);
    const bits = "A".repeat(683) + "=";
    const state = JSON.parse(JSON.stringify(room()));
    state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, heights: bits, up: ".".repeat(255) + "a" };
    state.exploredTiles["s1:0,0"] = { sceneId: "s1", tx: 0, ty: 0, rev: 3, bits };
    state.scenes.s1 = { ...state.scenes.s1, vision: { on: true, light: "dark" }, blockMovement: true };
    state.tokens.t = token("t", { size: "large", squeeze: true, light: { bright: 20, dim: 40 }, partyVision: true });
    state.log = [{ id: "1:0", at: "x", kind: "event", data: { type: "teleport", tokenId: "t", past: "wall" } }];
    const parsed = parseRoomState(state);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const chunk = (patch: Record<string, unknown>) => parseRoomState({ ...state, buildChunks: { "s1:0,0": { ...state.buildChunks["s1:0,0"], ...patch } } }).ok;
    assert.equal(chunk({ heights: "A".repeat(684) }), false, "not 512 bytes of base64");
    assert.equal(chunk({ up: ".".repeat(255) + "x" }), false, "not a stair mark");
    assert.equal(chunk({ up: "." }), false, "one mark per cell");
    assert.equal(parseRoomState({ ...state, exploredTiles: { "s1:0,0": { ...state.exploredTiles["s1:0,0"], bits: "short" } } }).ok, false);
    const tok = (patch: Record<string, unknown>) => parseRoomState({ ...state, tokens: { t: { ...state.tokens.t, ...patch } } }).ok;
    assert.equal(tok({ squeeze: false }), false, "a squeeze is stored only while it holds");
    assert.equal(tok({ light: { bright: 121, dim: 0 } }), false);
    assert.equal(parseRoomState({ ...state, scenes: { ...state.scenes, s1: { ...state.scenes.s1, vision: { on: true, light: "dusk" } } } }).ok, false);
    assert.equal(parseRoomState({ ...state, log: [{ id: "1:0", at: "x", kind: "event", data: { type: "teleport", tokenId: "t", past: "door" } }] }).ok, false);
  });

  test("a kept ruler's ground heights parse within the stepper's model bounds, and a ruler from before them still imports", () => {
    const state = JSON.parse(JSON.stringify(room()));
    const ruler = { id: "k", rev: 0, sceneId: "s1", kind: "ruler", points: [0.5, 0.5, 1.5, 0.5], style: { stroke: "#ffffff", width: 3, opacity: 1 }, ownerId: "p1", visibility: "all" };
    const parses = (patch: Record<string, unknown>) => parseRoomState({ ...state, drawings: { k: { ...ruler, ...patch } } }).ok;
    assert.ok(parses({}));
    assert.ok(parses({ z: [0, 10] }));
    assert.ok(parses({ z: [-100, 200], anchors: [null, null] }));
    assert.equal(parses({ z: [0, 201] }), false);
    assert.equal(parses({ z: [0, 2.5] }), false);
  });

  test("every phase fits its scene's grid as the reducer checks it, and the map is the showing phase's image", () => {
    const state = JSON.parse(JSON.stringify(room()));
    const at = (patch: Record<string, unknown>) => parseRoomState({ ...state, scenes: { ...state.scenes, s1: { ...state.scenes.s1, ...patch } } });
    const day = { id: "p1", name: "Day", assetId: "day", widthPx: 1000, heightPx: 500 };
    const night = { id: "p2", name: "Night", assetId: "night", widthPx: 2000, heightPx: 1000 };
    const grid = { refWidthPx: 1000, refHeightPx: 500, cellPx: 50, originPx: { x: 10, y: 0 } };
    const showingNight = { assetId: "night", widthPx: 2000, heightPx: 1000, cellPx: 100, originPx: { x: 20, y: 0 } };
    assert.ok(at({ map: showingNight, phases: [day, night], phaseId: "p2", phaseGrid: grid }).ok);
    const refused = (patch: Record<string, unknown>) => {
      const parsed = at({ map: showingNight, phases: [day, night], phaseId: "p2", phaseGrid: grid, ...patch });
      return parsed.ok ? "parsed" : parsed.message;
    };
    const message = "scenes.s1: a scene's phases fit its grid, and its map is the showing phase's image";
    assert.equal(refused({ map: { ...showingNight, cellPx: 99 } }), message, "a map off the showing phase's grid");
    assert.equal(refused({ map: { ...showingNight, assetId: "day" } }), message, "a map of another image");
    assert.equal(refused({ phases: [{ ...day, heightPx: 600 }, night] }), message, "a phase of another shape");
    // A backup made by hand: every field within its own bounds, but switching to the second phase would scale the grid to
    // 26,843,545,600 pixels a cell, which the protocol refuses and the room could never export again.
    const crafted = {
      map: { assetId: "day", widthPx: 1, heightPx: 1, cellPx: 1, originPx: { x: 0, y: 0 } },
      phases: [{ ...day, widthPx: 1, heightPx: 1 }, { ...night, widthPx: 100, heightPx: 100 }],
      phaseId: "p1",
      phaseGrid: { refWidthPx: 1, refHeightPx: 1, cellPx: 16_384 * 16_384, originPx: { x: 0, y: 0 } },
    };
    assert.equal(refused(crafted), message);
  });
});

describe("roomStateSchema, the record of a turn's reminders (shared/reducer/reminded.ts)", () => {
  test("a player's pairs are held to their count and to their bytes as stored", () => {
    // Ids 64 letters long, 60 of which JSON writes as six bytes apiece.
    const long = (i: number) => `${"\ud800".repeat(60)}${String(i).padStart(4, "0")}`;
    const pairs = (n: number) => ({ a: Object.fromEntries(Array.from({ length: n }, (_, i) => [long(i), 1])) });
    const fits = Math.floor((LIMITS.remindedPerPlayerBytes - 6) / (serializedBytes(long(0)) + 3));
    const parsed = (n: number) => parseRoomState({ ...room(), reminded: { players: { p1: pairs(n) } } }).ok;
    assert.deepEqual([parsed(fits), parsed(fits + 1)], [true, false]);
    assert.equal(parseRoomState({ ...room(), reminded: { shared: { a: Object.fromEntries(Array.from({ length: LIMITS.remindedShared + 1 }, (_, i) => [`t${i}`, 1])) } } }).ok, false, "and the shared pairs to their count");
  });
});

describe("roomStateSchema, wave 5 (docs/design/design-v1-dm-tools.md 2.5)", () => {
  /** Pages, pins and rolls made by their ops, so the import takes exactly what the ops store. */
  function wave5(): ReturnType<typeof room> {
    let state = room();
    state.characters.c1 = character("c1", { ownerIds: ["p1"], name: "Thorn", actor: actor({ monsterId: "m1" }) });
    state.tokens.t1 = token("t1", { image: { icon: "lorc/wolf-head", color: "#336699" }, altImages: [imageRef("a1"), { icon: "delapouite/goblin-head", color: "#000000" }] });
    state.meta.settings = { ...state.meta.settings, playersDraw: ["p1"] };
    const ops: Op[] = [
      { t: "journal.create", page: { id: "pg1", title: "Old map", folder: "Lore", access: { member: "p1" }, blocks: [{ id: "abcdefghijkl", text: "Hush.", secret: true }, { id: "bcdefghijklm", text: "Open." }] } },
      { t: "journal.reveal", pageId: "pg1", blockId: "abcdefghijkl", revealed: true },
      { t: "pin.put", pin: { id: "pin1", sceneId: "s1", x: 2.5, y: 3, label: "Here", pageId: "pg1", color: "#ff8800", visibility: "all" } },
      { t: "roll.ask", request: { id: "r1", test: { kind: "check", choices: [{ ability: "str", skill: "athletics" }, { ability: "dex", skill: "acrobatics" }] }, dc: 12, dcShown: false, resultShown: true, note: "the grapple", targets: [{ characterId: "c1" }] } },
      { t: "roll.answer", rollId: "r1", target: { characterId: "c1" }, choice: 1, total: 9 },
      { t: "roll.reopen", rollId: "r1", target: { characterId: "c1" } },
      { t: "roll.answer", rollId: "r1", target: { characterId: "c1" }, choice: 0, total: 15 },
    ];
    ops.forEach((op, i) => {
      state = apply(state, op, op.t === "roll.answer" ? { memberId: "p1", role: "player" } : DM, i + 1);
    });
    return state;
  }

  test("pages, pins, rolls and their lines, icons, links to room monsters and who may draw parse as their ops stored them", () => {
    const state = wave5();
    assert.ok(state.rolls.r1!.targets[0]!.previous);
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.deepEqual(parsed.ok && parsed.state, JSON.parse(JSON.stringify(state)));
  });

  test("a pending ask and an allowed fix's retype parse, and retype is only ever true", () => {
    const state = wave5();
    const target = state.rolls.r1!.targets[0]!;
    state.rolls.r1!.targets[0] = { ...target, tag: "t1", change: { id: "a1", on: "t1", reason: "fix-total" } };
    assert.ok(parseRoomState(JSON.parse(JSON.stringify(state))).ok);
    state.rolls.r1!.targets[0] = { characterId: "c1", previous: { total: 15, tag: "t1" }, retype: true };
    assert.ok(parseRoomState(JSON.parse(JSON.stringify(state))).ok);
    const loose = JSON.parse(JSON.stringify(state));
    loose.rolls.r1.targets[0].retype = false;
    assert.equal(parseRoomState(loose).ok, false);
  });

  test("a backup from before wave 5 still imports, with none of them", () => {
    const { journal: _journal, pins: _pins, rolls: _rolls, ...v7 } = room();
    const parsed = parseRoomState(migrateSnapshot(JSON.parse(JSON.stringify(v7)), 7));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal(parsed.ok && "playersDraw" in parsed.state.meta.settings, false);
  });

  test("what no op stores is refused: a block twice, a target that is two creatures or none, a projection's dcHidden", () => {
    const state = JSON.parse(JSON.stringify(wave5()));
    const twice = JSON.parse(JSON.stringify(state));
    twice.journal.pg1.blocks.push({ ...twice.journal.pg1.blocks[0] });
    assert.equal(parseRoomState(twice).ok, false);
    const both = JSON.parse(JSON.stringify(state));
    both.rolls.r1.targets[0].tokenId = "t1";
    assert.equal(parseRoomState(both).ok, false);
    const none = JSON.parse(JSON.stringify(state));
    delete none.rolls.r1.targets[0].characterId;
    assert.equal(parseRoomState(none).ok, false);
    const projected = JSON.parse(JSON.stringify(state));
    projected.rolls.r1.dcHidden = true;
    assert.equal(parseRoomState(projected).ok, false);
    const badIcon = JSON.parse(JSON.stringify(state));
    badIcon.tokens.t1.image.icon = "../../etc/passwd";
    assert.equal(parseRoomState(badIcon).ok, false);
  });
});

describe("roomStateSchema, pdf handouts (docs/design/design-v1-pdf-handouts.md 3.3)", () => {
  const page = (assetId: string) => ({ assetId, width: 1584, height: 2048 });
  const withHandout = (handout: Record<string, unknown>) => {
    const state = JSON.parse(JSON.stringify(room()));
    state.handouts.h1 = { id: "h1", rev: 0, assetId: "a1", title: "Strange letter", to: "all", shownAt: "2026-10-16T00:00:00.000Z", ...handout };
    return parseRoomState(state);
  };

  test("a stored handout without pages loads, as every handout from before them, and one with pages loads", () => {
    const one = withHandout({});
    assert.ok(one.ok, one.ok ? "" : one.message);
    const many = withHandout({ pages: [page("a1"), page("a2"), page("a1")] });
    assert.ok(many.ok, many.ok ? "" : many.message);
  });

  test("pages keep the op's bounds: 1 to 100, each sized 1 to 8,192 px and nothing more", () => {
    assert.equal(withHandout({ pages: Array.from({ length: 100 }, (_, i) => page(`a${i}`)) }).ok, true);
    assert.equal(withHandout({ pages: Array.from({ length: 101 }, (_, i) => page(`a${i}`)) }).ok, false);
    assert.equal(withHandout({ pages: [] }).ok, false);
    assert.equal(withHandout({ pages: [{ ...page("a1"), width: 0 }] }).ok, false);
    assert.equal(withHandout({ pages: [{ ...page("a1"), height: 8193 }] }).ok, false);
    assert.equal(withHandout({ pages: [{ ...page("a1"), kind: "handout" }] }).ok, false);
  });

  test("a document and a show of it parse as their ops stored them", () => {
    let state = room();
    const ops: Op[] = [
      { t: "handoutDoc.create", doc: { id: "d1", title: "Strange letter", pages: [page("a1"), page("a2"), page("a1")] } },
      { t: "handout.show", handout: { id: "h1", pages: [page("a1"), page("a2"), page("a1")], title: "Strange letter", to: ["p1"] } },
    ];
    ops.forEach((op, i) => {
      state = apply(state, op, DM, i + 1);
    });
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.deepEqual(parsed.ok && parsed.state, JSON.parse(JSON.stringify(state)));
  });

  test("a document keeps the create op's bounds, and a backup from before documents still imports, with none", () => {
    const withDoc = (doc: Record<string, unknown>) => {
      const state = JSON.parse(JSON.stringify(room()));
      state.handoutDocs.d1 = { id: "d1", rev: 0, title: "Strange letter", pages: [page("a1")], createdAt: "2026-10-16T00:00:00.000Z", ...doc };
      return parseRoomState(state).ok;
    };
    assert.equal(withDoc({}), true);
    assert.equal(withDoc({ pages: Array.from({ length: 101 }, (_, i) => page(`a${i}`)) }), false);
    assert.equal(withDoc({ pages: [] }), false);
    assert.equal(withDoc({ title: "" }), false);
    assert.equal(withDoc({ title: "two\nlines" }), false);
    assert.equal(withDoc({ to: "all" }), false);
    const { handoutDocs: _docs, ...v8 } = room();
    assert.equal(parseRoomState(JSON.parse(JSON.stringify(v8))).ok, false, "the schema itself is strict");
    const parsed = parseRoomState(migrateSnapshot(JSON.parse(JSON.stringify(v8)), 8));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.deepEqual(parsed.ok && parsed.state.handoutDocs, {});
  });

  test("companion blocks parse as their ops stored them, with the create op's bounds, and a backup from before them still imports, with none (docs/design/design-v1-companion-stat-blocks.md 3.6)", () => {
    let state = room({ characters: { c1: character("c1", { name: "Bree", ownerIds: ["p1"] }) } });
    const { rev: _rev, ...block } = companionBlock("b1", "c1", { fromSrd: "owl", defaultImage: imageRef("art") });
    state = apply(state, { t: "companionBlock.create", block }, DM, 1);
    state = apply(state, { t: "companionBlock.update", blockId: "b1", patch: { ac: 13, sizeAlt: "tiny" } }, DM, 2);
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.deepEqual(parsed.ok && parsed.state, JSON.parse(JSON.stringify(state)));
    const withBlock = (overrides: Record<string, unknown>) => {
      const raw = JSON.parse(JSON.stringify(state));
      raw.companionBlocks.b1 = { ...raw.companionBlocks.b1, ...overrides };
      return parseRoomState(raw).ok;
    };
    assert.equal(withBlock({}), true);
    assert.equal(withBlock({ characterId: undefined }), false);
    assert.equal(withBlock({ fromSrd: "Not a slug" }), false);
    assert.equal(withBlock({ name: "" }), false);
    assert.equal(withBlock({ ac: 101 }), false);
    assert.equal(withBlock({ owner: "p1" }), false);
    // A companion's link, as a token.update stores it.
    state = apply(state, { t: "token.create", token: { id: "moth", sceneId: "s1", kind: "npc", name: "Moth", size: "small", x: 1, y: 1, actor: { inline: actor() }, companion: { of: "c1", turn: "shared" } } }, DM, 3);
    state = apply(state, { t: "token.update", tokenId: "moth", patch: { actor: { blockId: "b1" } } }, DM, 4);
    const withLink = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(withLink.ok, withLink.ok ? "" : withLink.message);
    const linkedActor = withLink.ok ? withLink.state.tokens.moth!.actor : null;
    assert.ok(linkedActor && "inline" in linkedActor && linkedActor.inline.blockId === "b1");
    const { companionBlocks: _blocks, ...v9 } = room();
    assert.equal(parseRoomState(JSON.parse(JSON.stringify(v9))).ok, false, "the schema itself is strict");
    const migrated = parseRoomState(migrateSnapshot(JSON.parse(JSON.stringify(v9)), 9));
    assert.ok(migrated.ok, migrated.ok ? "" : migrated.message);
    assert.deepEqual(migrated.ok && migrated.state.companionBlocks, {});
  });
});

describe("roomStateSchema, a Druid's known forms (docs/design/design-v1-known-forms.md 3.1)", () => {
  const OLD = "dragon-tur-t-le";
  const NEW = "dragon-turtle";
  const withForms = (knownForms: string[]) => room({ characters: { bree: character("bree", { knownForms }), cy: character("cy") } });

  test("up to 8 forms pass with the op's bounds, a ninth or a repeat does not, and a file without them still does", () => {
    const eight = ["wolf", "owl", "black-bear", "brown-bear", "boar", "giant-wasp", "mastiff", NEW];
    assert.ok(parseRoomState(structuredClone(withForms(eight))).ok);
    assert.equal(parseRoomState(withForms([...eight, "ape"])).ok, false);
    assert.equal(parseRoomState(withForms(["wolf", "wolf"])).ok, false);
    assert.equal(parseRoomState(withForms(["Wolf"])).ok, false);
    assert.ok(parseRoomState(room({ characters: { cy: character("cy") } })).ok);
  });

  test("an empty list imports, and the remap stores it as none", () => {
    const parsed = parseRoomState(withForms([]));
    assert.ok(parsed.ok);
    const out = remapState(parsed.ok ? parsed.state : room(), { assets: new Map(), newId: () => uuidv7() });
    for (const c of Object.values(out.characters)) assert.equal("knownForms" in c, false);
  });

  test("the forms travel through the remap as they are, since SRD ids are not room ids", () => {
    const out = remapState(withForms(["wolf", "owl"]), { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(Object.values(out.characters).flatMap((c) => c.knownForms ?? []), ["wolf", "owl"]);
  });

  test("an import from before snapshot version 14 holding both spellings of the dragon turtle names it once", () => {
    const v13 = withForms([OLD, "wolf", NEW]);
    const parsed = parseRoomState(migrateSnapshot(JSON.parse(JSON.stringify(v13)), 13));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.deepEqual(parsed.ok && parsed.state.characters.bree?.knownForms, [NEW, "wolf"]);
  });
});

describe("roomStateSchema, the party mark (docs/design/design-v1-prepared-party.md 5)", () => {
  const withMark = (party: unknown) => ({ ...room(), characters: { bree: { ...character("bree"), party } } });

  test("true passes, and nothing else does, since the reducer stores unmarked as none", () => {
    const parsed = parseRoomState(withMark(true));
    assert.equal(parsed.ok && parsed.state.characters.bree?.party, true);
    for (const party of [false, null, 1]) assert.equal(parseRoomState(withMark(party)).ok, false, String(party));
  });

  test("the mark travels through the remap with its character", () => {
    const out = remapState(room({ characters: { bree: character("bree", { party: true }), cy: character("cy") } }), { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(Object.values(out.characters).map((c) => [c.party, "party" in c]).sort(), [[true, true], [undefined, false]].sort());
    assert.equal("bree" in out.characters, false);
  });
});

describe("roomStateSchema, a player's asks for saves (docs/design/design-v1-player-save-spell.md 5.7)", () => {
  const line = (data: Record<string, unknown>) => ({ id: "40:0", at: "2026-10-18T20:00:00.000Z", kind: "event" as const, data: { type: "cast", castId: "k1", tokenId: "thorn", spell: "Fireball", ...data } });
  const asks = () =>
    castTable({
      casts: {
        k1: castAsk("k1", { damage: { tag: "dmg", parts: 1 }, rolled: [{ formula: "8d6", total: 28, type: "fire" }] }),
        k2: castAsk("k2", { area: undefined, slot: undefined, targets: ["g1", "bree"], roll: "spells:Hold Person", spell: "Hold Person" }),
      },
      log: [line({ slot: 3 }) as never, { ...line({ end: "done" }), id: "41:0" } as never],
    });

  test("asks and their lines parse as their ops stored them, and a backup from before them still imports, with none", () => {
    const parsed = parseRoomState(structuredClone(asks()));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const { casts: _casts, ...before } = room();
    const old = parseRoomState(migrateSnapshot(structuredClone(before), 15));
    assert.ok(old.ok, old.ok ? "" : old.message);
    assert.deepEqual(old.ok && old.state.casts, {});
  });

  test("what no op stores is refused: both an area and targets, neither, a bad end, a type no damage has", () => {
    const one = (ask: object) => room({ casts: { k1: ask as never } });
    assert.equal(parseRoomState(one({ ...castAsk("k1"), targets: ["g1"] })).ok, false);
    const { area: _area, ...neither } = castAsk("k1");
    assert.equal(parseRoomState(one(neither)).ok, false);
    assert.equal(parseRoomState(one({ ...castAsk("k1"), rolled: [{ formula: "8d6", total: 28, type: "healing" }] })).ok, false);
    assert.equal(parseRoomState(room({ log: [line({ end: "applied" }) as never] })).ok, false);
    assert.equal(parseRoomState(room({ log: [line({ spell: "" }) as never] })).ok, false);
  });

  test("an ask made on a floor keeps that mark through a backup, and the mark is only ever true (FLRBUILD-PRIV-05)", () => {
    const parsed = parseRoomState(room({ casts: { k1: { ...castAsk("k1"), onFloor: true } as never } }));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    assert.equal(parsed.ok && parsed.state.casts.k1?.onFloor, true);
    assert.equal(parseRoomState(room({ casts: { k1: { ...castAsk("k1"), onFloor: false } as never } })).ok, false);
  });
});

describe("the room's clock in a backup (docs/design/design-v1-calendar.md 6.6)", () => {
  const months = { kind: "months" as const, months: [{ name: "Deepwinter", days: 30 }, { name: "Midwinter", days: 1 }], week: ["Moonday", "Tuesday"], era: "AF" };
  function played(): ReturnType<typeof room> {
    let state = room({ characters: { bree: character("bree", { name: "Bree" }) } });
    state = apply(state, { t: "clock.start", id: "clock-1", at: 8 * 3_600, shown: false, calendar: months }, DM, 1);
    state = apply(state, { t: "clock.advance", by: 8 * 3_600, why: "longRest" }, DM, 2);
    // The stamp a Long Rest writes (shared/reducer/actors.ts).
    state.characters.bree = { ...state.characters.bree!, longRest: { at: 16 * 3_600, clock: "clock-1" } };
    return state;
  }

  test("export and import bring back the clock and its calendar under a new id, the stamps naming it, and the lines whole", () => {
    const state = played();
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    assert.notEqual(out.clock!.id, "clock-1");
    assert.deepEqual(out.clock, { ...state.clock!, id: out.clock!.id });
    const [rested] = Object.values(out.characters);
    assert.deepEqual(rested!.longRest, { at: 16 * 3_600, clock: out.clock!.id });
    assert.deepEqual(out.log.filter((l) => l.data?.type === "clock").map((l) => l.data), state.log.filter((l) => l.data?.type === "clock").map((l) => l.data));
  });

  test("a backup from before the clock, or with a null one, imports with none", () => {
    for (const clock of [undefined, null]) {
      const parsed = parseRoomState({ ...JSON.parse(JSON.stringify(room())), ...(clock === null ? { clock } : {}) });
      assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
      assert.ok(!("clock" in remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() })));
    }
  });

  test("the clock, a stamp and a line are held to the bounds their ops keep", () => {
    const good = JSON.parse(JSON.stringify(played()));
    const broken = (edit: (s: typeof good) => void) => {
      const s = JSON.parse(JSON.stringify(good));
      edit(s);
      return parseRoomState(s).ok;
    };
    assert.equal(broken(() => {}), true);
    assert.equal(broken((s) => (s.clock.t = LIMITS.clockSecondsMax + 1)), false);
    assert.equal(broken((s) => (s.clock.t = 1.5)), false);
    assert.equal(broken((s) => (s.clock.calendar.months = Array.from({ length: LIMITS.calendarMonths + 1 }, (_, i) => ({ name: `M${i}`, days: 1 })))), false);
    assert.equal(broken((s) => (s.clock.calendar.months = [{ name: "Long", days: LIMITS.calendarMonthDays }, { name: "Longer", days: LIMITS.calendarMonthDays }, { name: "Last", days: LIMITS.calendarMonthDays }])), false);
    assert.equal(broken((s) => (s.clock.calendar.week = ["Bad‮name"])), false);
    assert.equal(broken((s) => (s.clock.extra = true)), false);
    assert.equal(broken((s) => (Object.values(s.characters as Record<string, { longRest: { at: number } }>)[0]!.longRest.at = -LIMITS.clockSecondsMax - 1)), false);
    assert.equal(broken((s) => (s.log.find((l: { data?: { type: string } }) => l.data?.type === "clock").data.date = "x".repeat(LIMITS.clockDateChars + 1))), false);
    assert.equal(broken((s) => (s.log.find((l: { data?: { type: string } }) => l.data?.type === "clock").data.why = "fight")), false);
  });
});

describe("time spans in a backup (docs/design/design-v1-calendar-c2c3.md 4.7)", () => {
  const H = 3_600;
  function timed(): ReturnType<typeof room> {
    let state = room({ characters: { bree: character("bree", { name: "Bree" }) }, tokens: { gob: token("gob") } });
    state = apply(state, { t: "clock.start", id: "clock-1", at: 8 * H, shown: false, calendar: { kind: "days" } }, DM, 1);
    state = apply(state, { t: "actor.effect.add", target: { characterId: "bree" }, effect: { id: "ma", key: "custom", label: "Mage Armor", duration: { mode: "span", seconds: 8 * H } } }, DM, 2);
    state = apply(state, { t: "actor.effect.add", target: { tokenId: "gob" }, effect: { id: "b", key: "blessed", duration: { mode: "span", seconds: 60 } } }, DM, 3);
    state = apply(state, { t: "actor.effect.add", target: { tokenId: "gob" }, effect: { id: "h", key: "hasted", duration: { mode: "rounds", rounds: 3, of: { tokenId: "gob" } } } }, DM, 4);
    state = apply(state, { t: "encounter.start", entries: [{ id: "e1", tokenId: "gob", value: 12 }] }, DM, 5);
    // The Next counts Haste down, so its saved step keeps the goblin's list, its span with it.
    state = apply(state, { t: "encounter.next" }, DM, 6);
    return state;
  }

  test("export and import bring back every end whole, on actors and in the fight's saved steps", () => {
    const state = timed();
    assert.ok(state.encounterHistory.length > 0);
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    // The clock comes under a new id (remap.ts), which every end names.
    const clock = out.clock!.id;
    assert.notEqual(clock, "clock-1");
    const [bree] = Object.values(out.characters);
    assert.deepEqual(bree!.actor.effects[0]!.ends, { span: 8 * H, at: 16 * H, clock });
    const [gob] = Object.values(out.tokens);
    assert.deepEqual("inline" in gob!.actor ? gob!.actor.inline.effects[0]!.ends : null, { span: 60, at: 8 * H + 60, clock });
    // An import gives the condition a fresh id (remap.ts), so the saved step's copy is found by its kind.
    assert.deepEqual(Object.values(out.encounterHistory[0]!.effects).flat().find((e) => e.key === "blessed")?.ends, { span: 60, at: 8 * H + 60, clock });
  });

  test("an end is held to its bounds, with its time and clock both, and never beside a count of turns", () => {
    const good = JSON.parse(JSON.stringify(timed()));
    const broken = (edit: (ends: Record<string, unknown>, effect: Record<string, unknown>) => void) => {
      const s = JSON.parse(JSON.stringify(good));
      const effect = s.characters.bree.actor.effects[0];
      edit(effect.ends, effect);
      return parseRoomState(s).ok;
    };
    assert.equal(broken(() => {}), true);
    assert.equal(broken((ends) => delete ends.at), false);
    assert.equal(broken((ends) => delete ends.clock), false);
    assert.equal(broken((ends) => (ends.span = 59)), false);
    assert.equal(broken((ends) => (ends.span = 90)), false);
    assert.equal(broken((ends) => (ends.span = LIMITS.effectSpanMax + 60)), false);
    assert.equal(broken((ends) => (ends.at = LIMITS.clockSecondsMax + 1)), false);
    assert.equal(broken((ends) => (ends.extra = 1)), false);
    assert.equal(broken((_ends, effect) => (effect.duration = { remaining: 2, boundary: "turnStart", anchor: { characterId: "bree" } })), false);
  });

  test("a clock line's claim comes back whole, held to an id's bounds (4.6)", () => {
    const claim = "7d1f0b4e-3c2a-4e5b-9a6d-8c7b6a5f4e3d";
    const state = apply(timed(), { t: "clock.advance", by: 60, claim }, DM, 9);
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(out.log.filter((l) => l.data?.type === "clock").map((l) => (l.data as { claim?: string }).claim), [undefined, claim]);
    const long = JSON.parse(JSON.stringify(state));
    long.log.find((l: { data?: { claim?: string } }) => l.data?.claim === claim).data.claim = "x".repeat(65);
    assert.equal(parseRoomState(long).ok, false);
  });
});

describe("time of day light and dawn and dusk in a backup (docs/design/design-v1-calendar-c2c3.md 6.6)", () => {
  const H = 3_600;
  function daylit(): ReturnType<typeof room> {
    let state = room();
    state = apply(state, { t: "clock.start", id: "clock-1", at: 20 * H, shown: false, calendar: { kind: "days" } }, DM, 1);
    state = apply(state, { t: "clock.update", daylight: { dawn: 5 * H + 30 * 60, dusk: 19 * H + 30 * 60 } }, DM, 2);
    state = apply(state, { t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "bright", byClock: true } } }, DM, 3);
    return state;
  }

  test("export and import bring back a scene on Time of day and the clock's dawn and dusk", () => {
    const state = daylit();
    assert.deepEqual(state.scenes.s1!.vision, { on: true, light: "dim", byClock: true });
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    assert.deepEqual(out.clock?.daylight, { dawn: 5 * H + 30 * 60, dusk: 19 * H + 30 * 60 });
    assert.deepEqual(Object.values(out.scenes).find((s) => s.name === "s1")?.vision, { on: true, light: "dim", byClock: true });
  });

  test("dawn and dusk keep their bounds, and a stored vision never holds byClock false", () => {
    const good = JSON.parse(JSON.stringify(daylit()));
    const broken = (edit: (s: { clock: { daylight: Record<string, unknown> }; scenes: Record<string, { vision: Record<string, unknown> }> }) => void) => {
      const s = JSON.parse(JSON.stringify(good));
      edit(s);
      return parseRoomState(s).ok;
    };
    assert.equal(broken(() => {}), true);
    assert.equal(broken((s) => (s.clock.daylight.dawn = 11 * H + 60)), false);
    assert.equal(broken((s) => (s.clock.daylight.dusk = 12 * H - 60)), false);
    assert.equal(broken((s) => (s.clock.daylight.dawn = 5 * H + 1)), false);
    assert.equal(broken((s) => delete s.clock.daylight.dusk), false);
    assert.equal(broken((s) => (s.clock.daylight.extra = 1)), false);
    assert.equal(broken((s) => (s.scenes.s1!.vision.byClock = false)), false);
  });
});

describe("placements between squares in a backup (docs/design/design-v1-snap-off.md 5.7)", () => {
  function placed(): ReturnType<typeof room> {
    return room({
      tokens: {
        bree: token("bree", { name: "Bree", x: 3, y: 3, nudge: { x: 3, y: -3 } }),
        cat: token("cat", { name: "Cat", size: "tiny", x: 1.5, y: 2, nudge: { x: -1, y: 0 } }),
        gob: token("gob", { name: "Goblin", x: 6, y: 3 }),
      },
    });
  }

  test("export and import bring back each nudge as it was", () => {
    const state = placed();
    const parsed = parseRoomState(JSON.parse(JSON.stringify(state)));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const out = remapState(parsed.state, { assets: new Map(), newId: () => uuidv7() });
    const byName = (name: string) => Object.values(out.tokens).find((t) => t.name === name);
    assert.deepEqual(byName("Bree")!.nudge, { x: 3, y: -3 });
    assert.deepEqual(byName("Cat")!.nudge, { x: -1, y: 0 });
    assert.equal(byName("Goblin")!.nudge, undefined);
  });

  test("one past its bound, off its lattice, at nothing, or where no op leaves one is refused", () => {
    const broken = (edit: (s: ReturnType<typeof placed>) => void) => {
      const s = JSON.parse(JSON.stringify(placed()));
      edit(s);
      return parseRoomState(s);
    };
    assert.equal(broken(() => {}).ok, true);
    assert.equal(broken((s) => (s.tokens.bree!.nudge = { x: 4, y: 0 })).ok, false);
    assert.equal(broken((s) => (s.tokens.bree!.nudge = { x: 1.5, y: 0 })).ok, false);
    assert.equal(broken((s) => (s.tokens.bree!.nudge = { x: 0, y: 0 })).ok, false);
    assert.equal(broken((s) => ((s.tokens.bree!.nudge as object as Record<string, number>).z = 1)).ok, false);
    assert.equal(broken((s) => (s.tokens.cat!.nudge = { x: 2, y: 0 })).ok, false, "past a Tiny creature's 1/8");
    const offSquare = broken((s) => (s.tokens.bree!.x = 3.5));
    assert.equal(offSquare.ok, false);
    assert.match(offSquare.ok ? "" : offSquare.message, /^tokens\.bree\.nudge: /);
    const words = (r: ReturnType<typeof broken>) => (r.ok ? "" : r.message);
    assert.match(words(broken((s) => (s.scenes.s1!.gridShape = "hexRows"))), /^tokens\.bree\.nudge: /, "on a hex scene");
    assert.match(words(broken((s) => (s.tokens.bree = { ...s.tokens.bree!, size: "large", squeeze: true }))), /^tokens\.bree\.nudge: /, "squeezed");
  });
});

describe("an HP line's source (docs/design/design-v1-damage-source.md 3.6)", () => {
  /** A room whose last line is the DM's HP change citing a roll for the Shadow, a wolf only P2 sees and Skeleton 1, so it holds a view by reader. */
  const sourced = () => {
    const state = sourceTable();
    state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
    const t = new SourceTable(state);
    const roll = t.roll(DM, "all", ["shadow", "wolf", "sk1"].map((tokenId) => ({ formula: "1d4", creature: { tokenId } })));
    t.hp(DM, { characterId: "morgan-c" }, { kind: "damage", amount: 4 }, roll);
    const out = JSON.parse(JSON.stringify(t.state)) as RoomState;
    const line = out.log.find((l) => l.data?.type === "hp")!;
    assert.ok(line.parts?.source, "the line holds views by reader");
    return { state: out, line: line as LogEntry & { data: Extract<LogEntry["data"], { type: "hp" }> & { source: HpSource } } };
  };
  const broken = (edit: (s: ReturnType<typeof sourced>) => void) => {
    const s = sourced();
    edit(s);
    return parseRoomState(s.state);
  };

  test("a source and its views by reader as the reducer writes them parse", () => {
    const { state, line } = sourced();
    const parsed = parseRoomState(state);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const kept = parsed.state.log.find((l) => l.id === line.id)!;
    assert.deepEqual(kept.data, line.data);
    assert.deepEqual(kept.parts, line.parts);
  });

  test("a source of the most creatures the largest roster holds parses, and one more is refused", () => {
    const most = sourceRefs(LIMITS.membersPerRoom);
    const refs = (n: number) => Array.from({ length: n }, (_, i) => ({ tokenId: `t${i}` }));
    assert.equal(broken((s) => (s.line.data.source.creatures = refs(most))).ok, true);
    assert.equal(broken((s) => (s.line.data.source.creatures = refs(most + 1))).ok, false);
    assert.equal(broken((s) => (s.line.data.source.creatures = [])).ok, false, "an empty list is no list");
  });

  test("an id wider than ID_BYTES is refused wherever a source holds one: 65 one-byte characters, or 30 escaped ones", () => {
    const wide = "w".repeat(65);
    const escaped = "\u0001".repeat(30);
    assert.ok(serializedBytes(escaped) > 66 && escaped.length <= 64);
    // One creature, with views by reader that name only it.
    const only = (s: ReturnType<typeof sourced>, ref: { tokenId: string } | { characterId: string }) => {
      s.line.data.source.creatures = [ref];
      s.line.parts!.source = { "": [0] };
    };
    assert.equal(broken((s) => only(s, { tokenId: "w".repeat(64) })).ok, true, "64 one-byte characters fit");
    assert.equal(broken((s) => only(s, { characterId: "w".repeat(64) })).ok, true);
    for (const id of [wide, escaped]) {
      assert.equal(broken((s) => only(s, { tokenId: id })).ok, false, "a token");
      assert.equal(broken((s) => only(s, { characterId: id })).ok, false, "a character");
      assert.equal(broken((s) => (s.line.data.source.by = id)).ok, false, "who applied it");
      assert.equal(broken((s) => (s.line.data.source.roller = id)).ok, false, "the roller");
    }
  });

  test("a count of the rest from 1 to 999 parses, and 0, 1000 and a fraction are refused", () => {
    for (const more of [1, 999]) assert.equal(broken((s) => (s.line.data.source.more = more)).ok, true, String(more));
    for (const more of [0, 1000, 1.5]) assert.equal(broken((s) => (s.line.data.source.more = more)).ok, false, String(more));
  });

  test("a source names no field the reducer never writes, and a creature by one kind of id alone", () => {
    assert.equal(broken((s) => ((s.line.data.source as Record<string, unknown>).label = "Scimitar")).ok, false);
    assert.equal(
      broken((s) => {
        s.line.data.source.creatures = [{ tokenId: "a", characterId: "b" } as never];
        s.line.parts!.source = { "": [0] };
      }).ok,
      false,
    );
    assert.equal(broken((s) => ((s.line.data.source as Record<string, unknown>).dm = false)).ok, false);
  });

  test("views by reader: one for every member a room holds and any player's at most, each two indices of the line's creatures", () => {
    const views = (s: ReturnType<typeof sourced>) => s.line.parts!.source!;
    const members = Array.from({ length: LIMITS.membersPerRoom }, (_, i) => `m${i}`);
    assert.equal(broken((s) => (s.line.parts!.source = Object.fromEntries([["", [0]], ...members.map((id) => [id, [0]])]))).ok, true);
    assert.equal(broken((s) => (s.line.parts!.source = Object.fromEntries([["", [0]], ...members.map((id) => [id, [0]]), ["one-more", [0]]]))).ok, false);
    assert.equal(broken((s) => (views(s)[""] = [0, 1, 2])).ok, false, "three indices");
    const length = sourced().line.data.source.creatures!.length;
    assert.equal(broken((s) => (views(s)[""] = [length - 1])).ok, true, "the last creature");
    assert.equal(broken((s) => (views(s)[""] = [length])).ok, false, "past the last creature");
    assert.equal(broken((s) => (views(s)[""] = [-1])).ok, false);
    assert.equal(broken((s) => (views(s).p1 = [0.5])).ok, false);
  });

  test("views by reader on a line whose event holds no source, or no HP change, are refused", () => {
    assert.equal(
      broken((s) => {
        delete (s.line.data as { source?: unknown }).source;
      }).ok,
      false,
    );
    assert.equal(
      broken((s) => {
        const chat = s.state.log.find((l) => l.data?.type === "dice")!;
        chat.parts = { source: { "": [] } };
      }).ok,
      false,
    );
    assert.equal(
      broken((s) => {
        delete s.line.data.source.creatures;
        s.line.parts!.source = { "": [] };
      }).ok,
      true,
      "a source of no creature keeps empty views",
    );
  });
});
