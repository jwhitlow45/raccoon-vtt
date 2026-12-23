import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { EntityKey } from "#shared/keys.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { DM_LINE_BASE, MAX_LOG } from "#shared/logRings.ts";
import { applyChanges, changedSightKeys, hashValue, heldOf, projectState, stableStringify, type ProjectedCharacter, type ProjectedState } from "#shared/project.ts";
import { opSchema, type Change, type Op, type ServerMessage } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { LIMITS } from "#shared/limits.ts";
import { withCellVision } from "#shared/perPlayerTestutil.ts";
import { GROUND, UPPER, putOp, withStairs } from "#shared/floorLinksTestutil.ts";
import { DM, P1, P2, actor, character, effect, entry, env, imageRef, member, randomOp, randomState, reveal, rng, room, scene, template, token } from "#shared/testutil.ts";
import { Connection } from "./connection.ts";
import { exploreOp } from "./explore.ts";
import { buildSnapshot, publishBatch } from "./fanout.ts";

/**
 * The design 7.3 invariant through the server's own fan-out
 * (docs/design/design-v1-maps-vision.md 4.3.5 and section 6): batches of random
 * ops, each followed by the explore step the actor appends, published by
 * `publishBatch` with its narrow sight diff to DMs on both scenes and two
 * players. Applying each socket's `ev`s to its snapshot must give exactly a
 * fresh projection, sight tiles and the merged fog included.
 */
type Viewing = { conn: Connection; view: ProjectedState; inbox: ServerMessage[] };

function open(state: RoomState, who: Viewer, sceneId: string): Viewing {
  const inbox: ServerMessage[] = [];
  const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => inbox.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
  const conn = new Connection(socket as never, { sessionId: `s-${who.memberId}-${sceneId}`, roomId: "FANOUT00", memberId: who.memberId, role: who.role }, "203.0.113.4");
  conn.sceneId = sceneId;
  const snapshot = buildSnapshot(state, 0, conn, 0);
  conn.held = snapshot.held;
  return { conn, view: snapshot.message.state as ProjectedState, inbox };
}

/*
 * Most random rooms explore nothing: the party must stand on the player
 * scene with vision and fog on and see something. Every other seed puts
 * it there, with darkvision for the player characters, so the explore step
 * and the sight diff run on most batches.
 */
function exploring(state: RoomState, seed: number): RoomState {
  if (seed % 2 === 1) return state;
  const s1 = state.scenes.s1!;
  const characters = Object.fromEntries(Object.entries(state.characters).map(([id, c]) => [id, { ...c, actor: { ...c.actor, senses: "Darkvision 30 ft." } }]));
  return {
    ...state,
    meta: { ...state.meta, playerSceneId: "s1" },
    scenes: { ...state.scenes, s1: { ...s1, fogEnabled: true, vision: { on: true, light: s1.vision?.light ?? "dark" } } },
    characters,
  };
}

/** A DM's move of any token on the first scene, party members included, so sight and what it shows change often. */
function walk(r: () => number, state: RoomState): Op {
  const ids = Object.values(state.tokens)
    .filter((t) => t.sceneId === "s1")
    .map((t) => t.id);
  const tokenId = ids[Math.floor(r() * ids.length)] ?? "none";
  return { t: "token.move", tokenId, x: Math.floor(r() * 30), y: Math.floor(r() * 30) };
}

type Tally = { batches: number; explores: number; narrowSight: number };

function run(seed: number, batches: number, tally: Tally): void {
  const r = rng(seed);
  let state = exploring(randomState(r), seed);
  const viewers = [open(state, DM, "s1"), open(state, DM, "s2"), open(state, P1, "s1"), open(state, P2, "s1")];
  // Past every log id the random room holds, so new log lines sort after them as the state appends them.
  let seq = 100;
  for (let b = 0; b < batches; b++) {
    const before = state;
    const touched: EntityKey[] = [];
    let global = false;
    const size = 1 + Math.floor(r() * 3);
    for (let i = 0; i < size; i++) {
      const who = (b + i) % 5 === 4 ? ((b + i) % 2 === 0 ? P1 : P2) : DM;
      const parsed = opSchema.safeParse(r() < 0.4 ? walk(r, state) : randomOp(r, state, who));
      assert.ok(parsed.success);
      const result = applyOp(state, parsed.data, who, env(++seq));
      if (!result.ok) continue;
      state = result.state;
      touched.push(...result.touched);
      global ||= result.global;
    }
    if (state === before) continue;
    // The actor's explore step, at the end of the batch.
    const explore = exploreOp(state);
    if (explore) {
      const result = applyOp(state, explore, { memberId: "server", role: "dm" }, env(++seq));
      assert.ok(result.ok, result.ok ? "" : result.message);
      state = result.state;
      touched.push(...result.touched);
      global ||= result.global;
      tally.explores++;
    }
    tally.batches++;
    if (!global && changedSightKeys(before, state, ["s1", "s2"]).length > 0) tally.narrowSight++;
    publishBatch({ pub: seq, before, after: state, touched, global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
    for (const v of viewers) {
      for (const msg of v.inbox.splice(0)) {
        if (msg.t !== "ev") continue;
        const changed = (msg.changes as Change[]).map((c) => c.key);
        assert.deepEqual(changed, [...changed].sort(), `seed ${seed} batch ${b}: changes in key order`);
        v.view = applyChanges(v.view, msg.changes as Change[]);
      }
      const fresh = projectState(state, v.conn.viewer, { sceneId: v.conn.sceneId });
      if (stableStringify(v.view) !== stableStringify(fresh)) {
        assert.deepEqual(JSON.parse(JSON.stringify(v.view)), JSON.parse(JSON.stringify(fresh)), `seed ${seed} batch ${b} viewer ${v.conn.memberId}@${v.conn.sceneId}`);
      }
      // The server keeps a snapshot's values unhashed until a batch compares them: each stands for its hash.
      const held = [...v.conn.held!.entries()].map(([k, e]) => [k, typeof e === "string" ? e : hashValue(e)]);
      assert.deepEqual(held.sort(), [...heldOf(v.view).entries()].sort(), `seed ${seed} batch ${b} held map for ${v.conn.memberId}`);
    }
  }
}

describe("the server's fan-out with the explore step", () => {
  test("FU39-ASTRA-02: a DM's retained undo ids advance with live log batches, never reaching players", () => {
    const hit = applyOp(room({ tokens: { gob: token("gob") } }), { t: "actor.hp", target: { tokenId: "gob" }, change: { kind: "damage", amount: 1 } }, DM, env(1));
    assert.ok(hit.ok);
    const hp = hit.log.find((line) => line.data?.type === "hp")!;
    let state = { ...hit.state, log: [...hit.state.log, ...Array.from({ length: LIMITS.dmLogLines }, (_, i): LogEntry => ({ id: `${10 + i}:${DM_LINE_BASE}`, at: hp.at, kind: "event", data: { type: "teleport", tokenId: "gob", past: "wall" } }))] };
    const dm = open(state, DM, "s1");
    const player = open(state, P1, "s1");
    const display = open(state, { memberId: "display:abcdefghijkl", role: "player" }, "s1");
    const viewers = [dm, player, display];
    assert.ok(!dm.view.log.some((line) => line.id === hp.id), "the live tail already excludes the retained HP line");
    assert.deepEqual(dm.view.meta.hpUndoLogIds, [hp.id]);
    assert.equal(projectState(dm.view as RoomState, P1, { sceneId: "s1" }).meta.hpUndoLogIds, undefined, "reprojecting a DM view strips its private retention");
    for (let i = 0; i < MAX_LOG; i++) {
      const before = state;
      const seq = 1_000 + i;
      const result = applyOp(state, { t: "log.chat", text: `next ${i}` }, DM, env(seq));
      assert.ok(result.ok);
      state = result.state;
      publishBatch({ pub: seq, before, after: state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
      for (const viewer of viewers) {
        for (const message of viewer.inbox.splice(0)) if (message.t === "ev") viewer.view = applyChanges(viewer.view, message.changes as Change[]);
      }
      assert.deepEqual(dm.view.meta.hpUndoLogIds, i < MAX_LOG - 1 ? [hp.id] : [], `chat ${i}: existing socket follows actual retention`);
      for (const viewer of [player, display]) assert.equal(viewer.view.meta.hpUndoLogIds, undefined, "undo retention stays DM-only");
    }
    assert.ok(!("hpUndoLogIds" in state.meta), "derived retention is never stored");
  });

  test("applying each socket's events to its snapshot equals a fresh projection, over random batches with real sight", () => {
    const tally: Tally = { batches: 0, explores: 0, narrowSight: 0 };
    for (let seed = 201; seed <= 260; seed++) run(seed, 30, tally);
    assert.ok(tally.batches > 1_000, `only ${tally.batches} batches`);
    assert.ok(tally.explores > 50, `only ${tally.explores} explores`);
    assert.ok(tally.narrowSight > 100, `sight changed outside a global batch only ${tally.narrowSight} times`);
  });
});

describe("what hidden work leaves in a player's message", () => {
  /** P1's hero, P2's cleric and a goblin no player sees, on P1's turn in a fight, published to both players. */
  function messages(op: Op, hidden: boolean): string[] {
    const ending = effect("e1", { key: "prone", duration: { remaining: 1, boundary: "turnEnd", anchor: { entryId: "e-hero" } } });
    const state = room({
      tokens: {
        hero: token("hero", { name: "Ayla", kind: "pc", ownerIds: ["p1"], x: 2, y: 2 }),
        cleric: token("cleric", { name: "Bree", kind: "pc", ownerIds: ["p2"], x: 4, y: 2 }),
        gob: token("gob", { name: "Goblin", visibility: "dm", x: 8, y: 8, actor: { inline: actor({ effects: hidden ? [ending] : [] }) } }),
      },
    });
    state.encounter = { rev: 0, round: 1, activeEntryId: "e-hero", entries: [entry("e-hero", { tokenId: "hero", value: 15 }), entry("e-cleric", { tokenId: "cleric", value: 10, tieOrder: 1 })] };
    const viewers = [open(state, P1, "s1"), open(state, P2, "s1")];
    const result = applyOp(state, op, DM, env(2));
    assert.ok(result.ok, result.ok ? "" : result.message);
    publishBatch({ pub: 2, before: state, after: result.state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
    return viewers.map((v) => JSON.stringify(v.inbox));
  }

  test("a hidden creature's effect ending as a turn passes leaves each player's whole message as it is without it", () => {
    const plain = messages({ t: "encounter.next" }, false);
    assert.ok(plain.every((m) => m.includes('"log:2:0"') && m.includes('"encounter"')), "the turn line and the fight reach both");
    assert.deepEqual(messages({ t: "encounter.next" }, true), plain);
  });

  test("a hit on a hidden creature beside one on the hero leaves each player's whole message as the hero's alone does", () => {
    const hit = (ids: string[]): Op => ({ t: "actor.damageMany", hits: ids.map((tokenId) => ({ target: { tokenId }, amount: 2 })) });
    assert.deepEqual(messages(hit(["gob", "hero"]), false), messages(hit(["hero"]), false));
  });

  /** Plays the DM's ops in order from seq 2, each published to both players, and returns every message each one got, and the room. */
  function played(state: RoomState, ops: readonly Op[]): { inboxes: string[]; state: RoomState } {
    const viewers = [open(state, P1, "s1"), open(state, P2, "s1")];
    let before = state;
    ops.forEach((op, i) => {
      const result = applyOp(before, op, DM, env(2 + i));
      assert.ok(result.ok, result.ok ? "" : `${op.t}: ${result.message}`);
      publishBatch({ pub: 2 + i, before, after: result.state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
      before = result.state;
    });
    return { inboxes: viewers.map((v) => JSON.stringify(v.inbox)), state: before };
  }

  /** P1's hero on its turn beside a glyph only the DM knows of, and a goblin no player sees. */
  function heroTurn(): RoomState {
    const state = room({
      tokens: {
        hero: token("hero", { name: "Ayla", kind: "pc", ownerIds: ["p1"], disposition: "ally", x: 2, y: 5 }),
        gob: token("gob", { name: "Goblin", visibility: "dm", x: 30, y: 25, actor: { inline: actor({ hp: { cur: 1_000, max: 1_000, temp: 0 } }) } }),
      },
    });
    state.templates.glyph = template("glyph", { shape: "sphere", size: 10, origin: { x: 6.5, y: 5.5, z: 0 }, spell: "Glyph", visibility: "dm", ownerId: "dm1", triggers: ["enter"], oncePerTurn: true });
    state.encounter = { rev: 0, round: 1, activeEntryId: "e-hero", entries: [entry("e-hero", { tokenId: "hero", value: 15 })] };
    return state;
  }

  const walk = (x: number): Op => ({ t: "token.move", tokenId: "hero", x, y: 5 });

  test("a reminder only the DM read holds back none a player reads later in the turn, whatever the DM's ring dropped since", () => {
    // The hero walks through the glyph unseen, the DM works on the hidden goblin, then shows the glyph, and the hero walks back in.
    const run = (busy: boolean) => {
      const work: Op[] = Array.from({ length: LIMITS.dmLogLines }, (_, i) =>
        busy ? { t: "actor.damageMany", hits: [{ target: { tokenId: "gob" }, amount: 1 }] } : { t: "token.update", tokenId: "gob", patch: { x: 30 + (i % 2), y: 25 } },
      );
      return played(heroTurn(), [walk(6), walk(15), ...work, { t: "template.update", templateId: "glyph", patch: { visibility: "all" } }, walk(6)]);
    };
    const quiet = run(false);
    const busy = run(true);
    const first = "2:900000";
    assert.ok(quiet.state.log.some((e) => e.id === first) && !busy.state.log.some((e) => e.id === first), "only the busy room's DM ring dropped the first reminder");
    assert.deepEqual(busy.inboxes, quiet.inboxes);
    const reentry = `"log:${5 + LIMITS.dmLogLines}:0"`;
    assert.ok(quiet.inboxes.every((m) => m.includes(reentry) && m.includes('"type":"area"')), "both players read the reminder of the hero walking back in");
  });

  test("a reminder every player reads reaches P2 alike whether or not P1 read it before as their own copy", () => {
    // P1's aura, which only P1 sees at first. In one room it stands where the goblin walks, so only P1 reads the reminder.
    const run = (earlier: boolean) => {
      const state = room({
        tokens: { g1: token("g1", { name: "Goblin", number: 1, x: 12, y: 5 }), orc: token("orc", { name: "Orc", x: 20, y: 20 }) },
      });
      state.meta = { ...state.meta, settings: { ...state.meta.settings, playersSeeAoeOfOthers: false } };
      const at = { x: 6.5, y: 5.5, z: 0 };
      state.templates.sg = template("sg", { shape: "sphere", size: 10, origin: earlier ? at : { x: 6.5, y: 25.5, z: 0 }, spell: "Spirit Guardians", ownerId: "p1", triggers: ["enter"], oncePerTurn: true });
      state.encounter = { rev: 0, round: 1, activeEntryId: "e-g1", entries: [entry("e-g1", { tokenId: "g1", value: 15 }), entry("e-orc", { tokenId: "orc", value: 10, tieOrder: 1 })] };
      const goblin = (x: number): Op => ({ t: "token.move", tokenId: "g1", x, y: 5 });
      const chats: Op[] = Array.from({ length: LIMITS.dmLogLines }, (_, i) => ({ t: "log.chat", text: `c${i}` }));
      // Then P1's aura stands there in both, the room shows players each other's areas, its shared lines fill their ring, and the goblin walks in.
      const ops: Op[] = [goblin(6), goblin(12), { t: "template.update", templateId: "sg", patch: { origin: at } }, ...chats, { t: "room.update", settings: { playersSeeAoeOfOthers: true } }, goblin(6)];
      return played(state, ops);
    };
    const quiet = run(false);
    const earlier = run(true);
    assert.deepEqual([earlier.state.reminded?.players, quiet.state.reminded?.players], [{ p1: { sg: { g1: 1 } } }, undefined], "only one room's P1 read a copy");
    assert.deepEqual(earlier.inboxes[1], quiet.inboxes[1], "P2's every message is the same");
    const p2 = (r: ReturnType<typeof run>) => {
      const log = projectState(r.state, P2, { sceneId: "s1" }).log;
      return { count: log.length, oldest: log[0]?.id, reminders: log.filter((e) => e.data?.type === "area").map((e) => e.id) };
    };
    const seq = 5 + LIMITS.dmLogLines + 1;
    assert.deepEqual(p2(earlier), p2(quiet));
    assert.deepEqual(p2(quiet).reminders, [`${seq}:0`], "a shared line");
  });

  test("the DM's record past its cap changes no player's message, and the players' reminders still come once", () => {
    // A hundred goblins no player sees, in one room only, and ten glyphs only the DM knows of moved onto where they stand.
    const run = (crowd: boolean) => {
      const state = heroTurn();
      state.templates.glyph = { ...state.templates.glyph!, visibility: "all", ownerId: "dm1" };
      for (let i = 0; i < (crowd ? 100 : 0); i++) state.tokens[`g${100 + i}`] = token(`g${100 + i}`, { visibility: "dm", x: 20 + (i % 10), y: 15 + Math.floor(i / 10) });
      const ops: Op[] = [];
      for (let k = 0; k < 11; k++) {
        const id = `h${10 + k}`;
        state.templates[id] = template(id, { shape: "sphere", size: 40, origin: { x: 38, y: 2, z: 0 }, visibility: "dm", ownerId: "dm1", triggers: ["enter"] });
        ops.push({ t: "template.update", templateId: id, patch: { origin: { x: 25, y: 20, z: 0 } } });
      }
      return played(state, [...ops, walk(6), walk(15), walk(6)]);
    };
    const crowded = run(true);
    const empty = run(false);
    const dmPairs = Object.values(crowded.state.reminded!.dm!).reduce((n, tokens) => n + Object.keys(tokens).length, 0);
    assert.equal(dmPairs, LIMITS.remindedDm, "the eleventh glyph's goblins are past the DM's cap");
    assert.deepEqual(crowded.state.reminded!.shared, { glyph: { hero: 1 } });
    assert.deepEqual(crowded.inboxes, empty.inboxes);
    assert.equal(empty.inboxes[0]!.split('"type":"area"').length - 1, 1, "the hero's player reads the glyph's reminder once");
  });
});

describe("a character and a token of it that hides its name", () => {
  const start = (party: boolean): RoomState => {
    const state = room({
      characters: { varo: character("varo", { name: "Count Varo", ownerIds: [], defaultImage: imageRef("true-face"), ...(party ? { party: true } : {}) }) },
      tokens: { h: token("h", { name: "Count Varo", publicName: "Hooded figure", x: 5, y: 5, actor: { ref: "varo" }, image: imageRef("cloak") }), gob: token("gob", { x: 9, y: 9 }) },
    });
    state.scenes.s1 = scene("s1", { fogEnabled: true });
    reveal(state, "s1", { x: 0, y: 0, w: 12, h: 12 });
    return state;
  };
  const update = (patch: object): Op => ({ t: "token.update", tokenId: "h", patch }) as Op;
  /** What each step sends of one of the party's: its copy whole, its name and picture alone, or nothing. */
  const STEPS: [what: string, op: Op, sent: "whole" | "name alone" | null][] = [
    ["its name hidden", update({ nameHidden: true }), "name alone"],
    ["another name for players", update({ publicName: "Beggar" }), null],
    ["another picture", update({ image: imageRef("rags") }), null],
    ["the DM's own name for it", update({ name: "Varo in rags" }), null],
    ["a hit on it", { t: "actor.hp", target: { tokenId: "h" }, change: { kind: "damage", amount: 5 } }, null],
    ["a step in sight", { t: "token.move", tokenId: "h", x: 6, y: 5 }, null],
    ["another creature's step", { t: "token.move", tokenId: "gob", x: 8, y: 9 }, null],
    ["a step into the fog", { t: "token.move", tokenId: "h", x: 20, y: 5 }, null],
    ["the fog lifted there", { t: "fog.live", sceneId: "s1", ops: [{ id: "r2", mode: "reveal", shape: { kind: "rect", x: 18, y: 0, w: 8, h: 12 } }] }, null],
    ["hidden", update({ visibility: "dm" }), "whole"],
    ["its name shown while hidden", update({ nameHidden: false }), null],
    ["its name hidden while hidden", update({ nameHidden: true }), null],
    ["shown", update({ visibility: "all" }), "name alone"],
    ["moved to another scene", update({ sceneId: "s2" }), "whole"],
    ["the players taken there", { t: "room.setPlayerScene", sceneId: "s2" }, "name alone"],
    ["its name shown", update({ nameHidden: false }), "whole"],
    ["the DM's own name for it, shown to players", update({ name: "Vampire" }), null],
    ["deleted", { t: "token.delete", tokenId: "h" }, null],
  ];

  function run(party: boolean, check: (what: string, sent: ProjectedCharacter[], changes: Change[]) => void): void {
    const viewers = [open(start(party), P1, "s1"), open(start(party), { memberId: "display:abcdefghijkl", role: "player" }, "s1")];
    let state = start(party);
    let seq = 1;
    for (const [what, op] of STEPS) {
      const before = state;
      const result = applyOp(state, op, DM, env(++seq));
      assert.ok(result.ok, `${what}: ${result.ok ? "" : result.message}`);
      state = result.state;
      publishBatch({ pub: seq, before, after: state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
      for (const v of viewers) {
        const changes = v.inbox.splice(0).flatMap((m) => (m.t === "ev" ? (m.changes as Change[]) : []));
        check(`${what}, ${v.conn.memberId}`, changes.flatMap((c) => (c.key === "character:varo" && "value" in c ? [c.value as ProjectedCharacter] : [])), changes);
        v.view = applyChanges(v.view, changes);
        assert.deepEqual(v.view.characters, projectState(state, v.conn.viewer, { sceneId: v.conn.sceneId }).characters, `${what}, ${v.conn.memberId}`);
      }
    }
  }

  test("one of the party's is sent as such a token comes and goes, and with no change of that token's between", () => {
    const steps = STEPS.flatMap(([, , sent]) => [sent, sent]);
    run(true, (what, sent) => {
      const want = steps.shift();
      assert.deepEqual(sent.map((c) => [c.name, "hp" in c.actor ? "whole" : "name alone"]), want ? [["Count Varo", want]] : [], what);
    });
    assert.equal(steps.length, 0);
  });

  test("one of the DM's own is never sent", () => {
    run(false, (what, _sent, changes) => assert.equal(JSON.stringify(changes).includes("varo"), false, what));
  });
});

describe("the server's held maps", () => {
  test("a snapshot keeps the map's values unhashed, and a batch that re-projects an unchanged map leaves them so and sends none of it", () => {
    const state = room();
    state.scenes.s1 = scene("s1", { fogEnabled: true });
    state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: { "1,1": "stone", "2,1": "stone" }, edges: { "3,1,w": { kind: "door", state: "closed", secret: true, discovered: false } } };
    state.buildChunks["s1:1,0"] = { sceneId: "s1", cx: 1, cy: 0, rev: 1, cells: { "17,1": "wood" }, edges: {} };
    reveal(state, "s1", { x: 0, y: 0, w: 20, h: 4 });
    const viewers = [open(state, DM, "s1"), open(state, P1, "s1")];
    for (const v of viewers) {
      const chunkKeys = [...v.conn.held!.keys()].filter((k) => k.startsWith("chunk:"));
      assert.ok(chunkKeys.length > 0);
      for (const key of chunkKeys) assert.equal(typeof v.conn.held!.get(key), "object", key);
      assert.equal(typeof v.conn.held!.get("meta"), "string", "the rest is hashed at once");
    }
    // A settings change re-projects everything (global), the map included, and the map is as it was.
    const result = applyOp(state, { t: "room.update", settings: { skipDefeated: !state.meta.settings.skipDefeated } }, DM, env(500));
    assert.ok(result.ok && result.global);
    publishBatch({ pub: 500, before: state, after: result.state, touched: result.touched, global: true, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
    for (const v of viewers) {
      const ev = v.inbox.find((m): m is Extract<ServerMessage, { t: "ev" }> => m.t === "ev");
      assert.ok(ev && ev.changes.every((c) => !c.key.startsWith("chunk:") && !c.key.startsWith("fog:")), v.conn.memberId);
      for (const [key, entry] of v.conn.held!) if (key.startsWith("chunk:")) assert.equal(typeof entry, "object", `${v.conn.memberId} ${key} was never hashed`);
    }
  });
});

describe("a mount's path in its rider's turn (docs/design/design-v1-attach.md 7.2)", () => {
  test("reaches a player's socket and leaves it as the rider's row comes into sight and goes out of it, with no change to the mount", () => {
    // The DM's goblin rides P1's horse under control on its own turn, both in the lifted fog. Then the horse carries the
    // goblin into the fog and back out: its row is hidden and shown again, and with it the horse's path of the turn. A
    // getting off would take the path off from change format 65 (design-v1-attach.md 7.2).
    let state = room({
      tokens: {
        horse: token("horse", { name: "Warhorse", kind: "npc", size: "large", ownerIds: ["p1"], x: 2, y: 2 }),
        gob: token("gob", { name: "Goblin", x: 2, y: 2, attached: { to: "horse", kind: "ride", steer: true } }),
        thorn: token("thorn", { name: "Thorn", kind: "pc", ownerIds: ["p1"], x: 0, y: 8 }),
      },
    });
    state.scenes.s1 = scene("s1", { fogEnabled: true });
    reveal(state, "s1", { x: 0, y: 0, w: 10, h: 10 });
    const viewers = [open(state, P1, "s1")];
    let seq = 600;
    const step = (op: Op) => {
      const before = state;
      const result = applyOp(state, op, DM, env(++seq));
      assert.ok(result.ok, result.ok ? "" : result.message);
      state = result.state;
      publishBatch({ pub: seq, before, after: state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
      for (const v of viewers) {
        for (const msg of v.inbox.splice(0)) if (msg.t === "ev") v.view = applyChanges(v.view, msg.changes as Change[]);
        assert.deepEqual(JSON.parse(JSON.stringify(v.view.tokens)), JSON.parse(JSON.stringify(projectState(state, P1, { sceneId: "s1" }).tokens)), `after ${op.t}`);
      }
    };
    step({ t: "encounter.start", entries: [{ id: "eg", tokenId: "gob", value: 20 }, { id: "et", tokenId: "thorn", value: 5 }] });
    step({ t: "encounter.next" });
    assert.deepEqual(state.encounter?.turnStart?.mounts, ["horse"]);
    step({ t: "token.move", tokenId: "horse", x: 4, y: 2 });
    assert.ok(viewers[0]!.view.tokens.horse?.path, "the horse's path of the goblin's turn reaches P1");
    step({ t: "token.move", tokenId: "horse", x: 15, y: 2 });
    assert.ok(state.tokens.horse!.path, "the room keeps the horse's walk");
    assert.equal(viewers[0]!.view.tokens.horse?.path, undefined, "with the goblin's row out of sight, so is the path");
    step({ t: "token.move", tokenId: "horse", x: 7, y: 2 });
    assert.ok(viewers[0]!.view.tokens.horse?.path, "and back with it");
  });
});

describe("a per-player scene in the fan-out (docs/design/design-v1-per-player-vision.md 6.9, review SEC-PV1-1)", () => {
  test("two holders' sight never shares one projection: each gets their own tile, and each copy stays its fresh projection", () => {
    withCellVision(() => {
      // Thorn, p1's, in the north west and Bree, p2's, in the south east, each seeing three cells out by the stub.
      const state = room({
        members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
        tokens: {
          thorn: token("thorn", { name: "Thorn", kind: "pc", ownerIds: ["p1"], disposition: "ally", x: 5, y: 5 }),
          bree: token("bree", { name: "Bree", kind: "pc", ownerIds: ["p2"], disposition: "ally", x: 30, y: 25 }),
        },
      });
      state.scenes.s1 = scene("s1", { vision: { on: true, light: "bright", perPlayer: true } });
      state.holders.s1 = { sceneId: "s1", rev: 1, entries: [{ memberId: "p1", on: true }, { memberId: "p2", on: true }] };
      const viewers = [open(state, P1, "s1"), open(state, P2, "s1")];
      const result = applyOp(state, { t: "token.move", tokenId: "thorn", x: 6, y: 5 }, DM, env(700));
      assert.ok(result.ok, result.ok ? "" : result.message);
      publishBatch({ pub: 700, before: state, after: result.state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined);
      const tile = (v: Viewing) => {
        const ev = v.inbox.find((m): m is Extract<ServerMessage, { t: "ev" }> => m.t === "ev");
        return JSON.stringify(ev?.changes.find((c) => c.key === "sight:s1:0,0") ?? null);
      };
      assert.notEqual(tile(viewers[0]!), "null", "Thorn's player gets his new sight");
      assert.notEqual(tile(viewers[0]!), tile(viewers[1]!), "and Bree's player never gets it");
      for (const v of viewers) {
        for (const msg of v.inbox.splice(0)) if (msg.t === "ev") v.view = applyChanges(v.view, msg.changes as Change[]);
        assert.deepEqual(JSON.parse(JSON.stringify(v.view)), JSON.parse(JSON.stringify(projectState(result.state, v.conn.viewer, { sceneId: "s1" }))), v.conn.memberId);
      }
    });
  });
});

describe("what left each copy, for the previews it ends (docs/design/design-v1-floors.md phase 3, 4.4, D-261110-180)", () => {
  /** Tower with stairs from Ground floor up to Upper floor, which players have reached, a goblin on Ground and an imp on Upper. */
  function stairs(): RoomState {
    let s = withStairs();
    s = { ...s, openFloors: { [UPPER]: { sceneId: UPPER, rev: 1 } } };
    s = { ...s, tokens: { ...s.tokens, gob: token("gob", { sceneId: GROUND, x: 8, y: 8 }), imp: token("imp", { sceneId: UPPER, x: 9, y: 9 }) } };
    return s;
  }

  test("`lost` is given each connection's deleted token and end keys after its `ev`, and is not called where nothing of either left", () => {
    let state = stairs();
    const viewers = [open(state, DM, GROUND), open(state, P1, GROUND), open(state, P2, GROUND)];
    const got = new Map<string, string[][]>();
    let seq = 800;
    const step = (op: Op) => {
      const before = state;
      const result = applyOp(state, opSchema.parse(op), DM, env(++seq));
      assert.ok(result.ok, result.ok ? "" : result.message);
      state = result.state;
      for (const v of viewers) v.inbox.length = 0;
      const lost = (conn: Connection, keys: EntityKey[]) => {
        // After the connection's `ev`, so the device drops the key first.
        const v = viewers.find((x) => x.conn === conn)!;
        assert.equal(v.inbox.at(-1)?.t, "ev", `${conn.memberId}: lost after the ev`);
        got.set(`${conn.memberId}`, [...(got.get(conn.memberId) ?? []), keys]);
      };
      got.clear();
      publishBatch({ pub: seq, before, after: state, touched: result.touched, global: result.global, acks: new Map(), rejects: new Map(), restored: new Map() }, viewers.map((v) => v.conn), () => undefined, undefined, lost);
      return Object.fromEntries([...got].map(([id, lists]) => [id, lists.flat().sort()]));
    };
    assert.deepEqual(step({ t: "token.move", tokenId: "gob", x: 9, y: 8 }), {}, "a move takes nothing away");
    assert.deepEqual(step({ t: "token.update", tokenId: "gob", patch: { visibility: "dm" } }), { p1: ["token:gob"], p2: ["token:gob"] }, "a Hide takes the goblin from the players' copies alone");
    assert.deepEqual(step({ t: "token.update", tokenId: "gob", patch: { visibility: "all" } }), {}, "a Show brings it back");
    assert.deepEqual(step({ t: "floorLink.delete", linkId: "l1" }), { dm1: ["floorLink:l1", "floorLink:l2"], p1: ["floorLink:l1", "floorLink:l2"], p2: ["floorLink:l1", "floorLink:l2"] }, "stairs removed leave every copy, the DM's too");
    // A floor hidden from players again (a held-floor change, projected whole) takes its creatures and ends with it.
    assert.deepEqual(step(putOp()), {}, "stairs placed again");
    assert.deepEqual(step({ t: "floor.open", sceneId: UPPER, open: false }), { p1: ["floorLink:l2", "token:imp"], p2: ["floorLink:l2", "token:imp"] }, "Upper hidden: its imp and its end leave the players' copies");
    // Fog over the goblin's square takes it from the players.
    assert.deepEqual(step({ t: "scene.update", sceneId: GROUND, patch: { fogEnabled: true } } as Op), { p1: ["floorLink:l1", "token:gob"], p2: ["floorLink:l1", "token:gob"] }, "fog turned on takes what stands under it");
  });
});
