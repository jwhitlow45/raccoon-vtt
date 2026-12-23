import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { uuidv7 } from "./ids.ts";
import { ANA, ATTIC, GROUND, UPPER, run, tower, withStairs } from "./floorLinksTestutil.ts";
import type { RoomState } from "./model.ts";
import { projectState, type ProjectedState } from "./project.ts";
import { opReads, reads, satisfies } from "./reads.ts";
import { applyOp } from "./reducer.ts";
import { DM, P1, P2, actor, blockOf, character, companionBlock, customMonster, entry, env, reveal, room, token, trap } from "./testutil.ts";

function setup() {
  const state = room();
  state.scenes.s1!.fogEnabled = true;
  state.characters.c1 = character("c1", { ownerIds: ["p1"] });
  state.tokens.pc1 = token("pc1", { kind: "pc", actor: { ref: "c1" }, x: 1, y: 1 });
  state.tokens.gob = token("gob", { x: 2, y: 2, hpVisibility: "label" });
  state.tokens.exact = token("exact", { x: 3, y: 3, hpVisibility: "exact", actor: { inline: actor() } });
  state.tokens.far = token("far", { sceneId: "s2" });
  state.encounter = { rev: 0, round: 1, activeEntryId: "n1", entries: [entry("n1", { tokenId: "pc1" }), entry("n2", { tokenId: "far", tieOrder: 1 })] };
  reveal(state, "s1", { x: 0, y: 0, w: 6, h: 6 });
  return state;
}

const view = (state = setup(), viewer = P1, sceneId = "s1") => ({ state, viewer, projected: projectState(state, viewer, { sceneId }), opts: { sceneId } });

describe("reads", () => {
  test("undo, redo and server ops are never optimistic", () => {
    const v = view(setup(), DM);
    for (const op of [{ t: "undo" as const, head: uuidv7() }, { t: "redo" as const, head: uuidv7() }]) {
      const r = reads(op, v.state);
      assert.ok("never" in r);
      assert.ok(!satisfies(r, v.projected, DM, v.opts));
    }
  });

  test("a companion block's save is predicted by the DM on any scene and the character's owners, and by no other player (docs/design/design-v1-companion-stat-blocks.md 4.4)", () => {
    const state = setup();
    state.companionBlocks.b1 = companionBlock("b1", "c1");
    const { rev: _rev, ...block } = companionBlock("b2", "c1");
    const create = { t: "companionBlock.create" as const, block };
    const edit = { t: "companionBlock.update" as const, blockId: "b1", patch: { ac: 13 } };
    const remove = { t: "companionBlock.delete" as const, blockId: "b1" };
    assert.deepEqual(reads(create, state), { keys: [{ key: "character:c1" }], complete: [] });
    assert.deepEqual(reads(edit, state), { keys: [{ key: "companionBlock:b1" }], complete: [] });
    assert.deepEqual(reads(remove, state), { keys: [{ key: "companionBlock:b1" }], complete: [] });
    for (const [viewer, sceneId] of [[DM, "s1"], [DM, "s2"], [P1, "s1"]] as const) {
      const v = view(state, viewer, sceneId);
      for (const op of [create, edit, remove]) assert.ok(satisfies(reads(op, state), v.projected, viewer, v.opts), `${op.t} by ${viewer.memberId} on ${sceneId}`);
    }
    const other = view(state, P2);
    for (const op of [edit, remove]) assert.ok(!satisfies(reads(op, state), other.projected, P2, other.opts), op.t);
  });

  test("attaching, changing and detaching a companion's block is predicted by its owners and the DM, and a change of character stays never", () => {
    const state = setup();
    state.companionBlocks.b1 = companionBlock("b1", "c1");
    state.tokens.moth = token("moth", { kind: "npc", x: 2, y: 3, companion: { of: "c1", turn: "shared" }, ownerIds: ["p1"], actor: { inline: actor() } });
    const attach = { t: "token.update" as const, tokenId: "moth", patch: { actor: { blockId: "b1", ac: 12 } } };
    const r = reads(attach, state);
    assert.ok("keys" in r);
    assert.deepEqual(r.complete, []);
    assert.deepEqual(r.keys.at(-1), { key: "companionBlock:b1", fields: ["characterId"] });
    const detach = { t: "token.update" as const, tokenId: "moth", patch: { actor: { blockId: null } } };
    for (const [viewer, sceneId] of [[DM, "s1"], [P1, "s1"]] as const) {
      const v = view(state, viewer, sceneId);
      for (const op of [attach, detach]) assert.ok(satisfies(reads(op, state), v.projected, viewer, v.opts), `${op.patch.actor.blockId} by ${viewer.memberId}`);
    }
    // A block the device does not hold is not predicted.
    const other = { ...attach, patch: { actor: { blockId: "unseen" } } };
    assert.ok(!satisfies(reads(other, state), view(state, P1).projected, P1, { sceneId: "s1" }));
    assert.ok("never" in reads({ t: "token.update", tokenId: "moth", patch: { companion: { of: "c1", turn: "none" }, actor: { blockId: "b1" } } }, state));
  });

  test("a DM on any scene replays custom monster edits, a player never holds one to replay", () => {
    const state = setup();
    state.monsters.m1 = customMonster("m1");
    const create = { t: "monster.create" as const, monster: { id: "m2", ...blockOf(customMonster("m2")) } };
    const edit = { t: "monster.update" as const, monsterId: "m1", patch: { ac: 18 } };
    const remove = { t: "monster.delete" as const, monsterId: "m1" };
    for (const sceneId of ["s1", "s2"]) {
      const v = view(state, DM, sceneId);
      for (const op of [create, edit, remove]) assert.ok(satisfies(reads(op, state), v.projected, DM, v.opts), `${op.t} on ${sceneId}`);
    }
    const p = view(state, P1);
    assert.ok(!satisfies(reads(edit, state), p.projected, P1, p.opts));
  });

  test("a DM on any scene replays saved encounter edits, a player never holds one to replay", () => {
    const state = setup();
    state.savedEncounters.e1 = { id: "e1", rev: 0, name: "Wolves", monsters: [{ srdId: "wolf", count: 3 }] };
    const create = { t: "savedEncounter.create" as const, encounter: { id: "e2", name: "Bandits", monsters: [] } };
    const edit = { t: "savedEncounter.update" as const, encounterId: "e1", patch: { name: "Wolf pack" } };
    const remove = { t: "savedEncounter.delete" as const, encounterId: "e1" };
    for (const sceneId of ["s1", "s2"]) {
      const v = view(state, DM, sceneId);
      for (const op of [create, edit, remove]) assert.ok(satisfies(reads(op, state), v.projected, DM, v.opts), `${op.t} on ${sceneId}`);
    }
    const p = view(state, P1);
    assert.ok(!satisfies(reads(edit, state), p.projected, P1, p.opts));
  });

  test("a DM on any scene replays saving and deleting a document, which reads nothing and its own key, and a player never holds one (docs/design/design-v1-pdf-handouts.md 3.3)", () => {
    const state = setup();
    const pages = [{ assetId: "a", width: 1584, height: 2048 }];
    state.handoutDocs.d1 = { id: "d1", rev: 0, title: "Strange letter", pages, createdAt: "" };
    const create = { t: "handoutDoc.create" as const, doc: { id: "d2", title: "Strange letter", pages } };
    const remove = { t: "handoutDoc.delete" as const, docId: "d1" };
    assert.deepEqual(reads(create, state), { keys: [], complete: [] });
    assert.deepEqual(reads(remove, state), { keys: [{ key: "handoutDoc:d1" }], complete: [] });
    for (const sceneId of ["s1", "s2"]) {
      const v = view(state, DM, sceneId);
      for (const op of [create, remove]) assert.ok(satisfies(reads(op, state), v.projected, DM, v.opts), `${op.t} on ${sceneId}`);
    }
    const p = view(state, P1);
    assert.ok(!satisfies(reads(remove, state), p.projected, P1, p.opts));
  });

  test("a DM on any scene replays an SRD monster's image", () => {
    const state = setup();
    const set = { t: "monster.setSrdImage" as const, srdId: "goblin-warrior", image: { assetId: "a", crop: { cx: 0, cy: 0, zoom: 1 } } };
    for (const sceneId of ["s1", "s2"]) {
      const v = view(state, DM, sceneId);
      assert.ok(satisfies(reads(set, state), v.projected, DM, v.opts), sceneId);
    }
  });

  test("a player replays a move of a token it sees, but not one it cannot", () => {
    const v = view();
    assert.ok(satisfies(reads({ t: "token.move", tokenId: "pc1", x: 0, y: 0 }, v.state), v.projected, P1, v.opts));
    assert.ok(!satisfies(reads({ t: "token.move", tokenId: "far", x: 0, y: 0 }, v.state), v.projected, P1, v.opts));
    assert.ok(!satisfies(reads({ t: "token.move", tokenId: "nope", x: 0, y: 0 }, v.state), v.projected, P1, v.opts));
  });

  test("damage waits unless the view holds exact HP, and reads the character behind a token", () => {
    const v = view();
    const r = reads({ t: "actor.hp", target: { tokenId: "pc1" }, change: { kind: "damage", amount: 1 } }, v.state);
    assert.ok(!("never" in r));
    assert.deepEqual(r.keys[0], { key: "character:c1", fields: ["actor.hp", "actor.life", "actor.effects"] });
    assert.ok(satisfies(r, v.projected, P1, v.opts));
    const label = reads({ t: "actor.hp", target: { tokenId: "gob" }, change: { kind: "damage", amount: 1 } }, v.state);
    assert.ok(!satisfies(label, v.projected, P1, v.opts));
    const exact = reads({ t: "actor.hp", target: { tokenId: "exact" }, change: { kind: "damage", amount: 1 } }, v.state);
    assert.ok(satisfies(exact, v.projected, P1, v.opts));
    assert.ok(satisfies(label, view(setup(), DM).projected, DM, v.opts));
  });

  test("ops that scan a collection wait for players and for a DM viewing another scene", () => {
    const player = view();
    // What a turn change reads before its hold: no device predicts one now (reads.turnOps.prop.test.ts).
    const next = opReads({ t: "encounter.next" }, player.state);
    assert.ok(!("never" in next) && next.complete.includes("encounter"));
    assert.ok(!satisfies(next, player.projected, P1, player.opts));
    const dmOnS1 = view(setup(), DM, "s1");
    assert.ok(!satisfies(next, dmOnS1.projected, DM, dmOnS1.opts), "entry n2's token is on s2");
    const single = setup();
    delete single.tokens.far;
    single.encounter!.entries = [single.encounter!.entries[0]!];
    const dmFull = view(single, DM, "s1");
    // Next reads the scene of the row it lands on too (its companions' Reactions), so it is asked of this room.
    assert.ok(satisfies(opReads({ t: "encounter.next" }, single), dmFull.projected, DM, dmFull.opts));
    const create = reads({ t: "token.create", token: { id: "x", sceneId: "s1", kind: "monster", name: "G", size: "medium", x: 0, y: 0, actor: { inline: actor() } } }, single);
    assert.ok(!("never" in create) && create.complete.includes("scene:s1"));
    assert.ok(satisfies(create, dmFull.projected, DM, dmFull.opts));
    const dmOnS2 = view(single, DM, "s2");
    assert.ok(!satisfies(create, dmOnS2.projected, DM, dmOnS2.opts));
    const pcCreate = reads({ t: "token.create", token: { id: "x", sceneId: "s1", kind: "pc", name: "G", size: "medium", x: 0, y: 0, actor: { ref: "c1" } } }, single);
    assert.ok(!("never" in pcCreate) && pcCreate.complete.length === 0);
    const del = opReads({ t: "character.delete", characterId: "c1" }, single);
    assert.ok(!satisfies(del, dmFull.projected, DM, dmFull.opts), "two scenes exist");
  });

  test("simple ops read only what they touch", () => {
    const v = view();
    assert.ok(satisfies(reads({ t: "log.chat", text: "x" }, v.state), v.projected, P1, v.opts));
    assert.ok(satisfies(reads({ t: "log.whisper", to: ["p2"], text: "x" }, v.state), v.projected, P1, v.opts));
    assert.ok(!satisfies(reads({ t: "log.whisper", to: ["ghost"], text: "x" }, v.state), v.projected, P1, v.opts));
    // Never predicted: a line the device predicted itself could be the one it names.
    assert.deepEqual(reads({ t: "log.revise", id: "4:0", kind: "chat", text: "x" }, v.state), { never: true });
    const eff = reads({ t: "actor.effect.add", target: { characterId: "c1" }, effect: { id: "e", key: "blessed", duration: { mode: "turnEnd", of: { tokenId: "far" } } } }, v.state);
    assert.ok(!satisfies(eff, v.projected, P1, v.opts));
    assert.ok(satisfies(reads({ t: "drawing.clear", sceneId: "s1", scope: "own" }, v.state), v.projected, P1, v.opts));
    assert.ok(!satisfies(reads({ t: "drawing.clear", sceneId: "s1", scope: "all" }, v.state), v.projected, P1, v.opts));
  });
});

describe("wave 3 map ops", () => {
  test("a DM replays builds of the scene in view, never a duplicate, and a phase switch with the scene at hand", () => {
    const state = setup();
    const here = view(state, DM, "s1");
    const away = view(state, DM, "s2");
    const ops = [
      { t: "build.walls" as const, sceneId: "s1", put: [{ id: "abcdefabcdef", a: [0, 0] as [number, number], b: [1, 1] as [number, number], f: { kind: "wall" as const } }] },
      { t: "build.stamps" as const, sceneId: "s1", remove: ["st"] },
      { t: "build.lights" as const, sceneId: "s1", remove: ["l"] },
    ];
    for (const op of ops) {
      assert.ok(satisfies(reads(op, state), here.projected, DM, here.opts), op.t);
      assert.ok(!satisfies(reads(op, state), away.projected, DM, away.opts), `${op.t} from another scene`);
    }
    assert.ok(satisfies(reads({ t: "scene.setPhase", sceneId: "s2", phaseId: "p" }, state), here.projected, DM, here.opts));
    const duplicate = reads({ t: "scene.duplicate", sceneId: "s1", newSceneId: "s9", name: "Copy", include: { creatures: true, characters: true, fog: true, drawings: true } }, state);
    assert.ok("never" in duplicate);
  });

  test("wave 4: a player replays a door they see and a DM a height paint in view, never the server's explore", () => {
    const state = setup();
    state.buildChunks["s1:0,0"] = { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: { "1,1": "stone" }, edges: { "2,2,n": { kind: "door", state: "closed", secret: false, discovered: false } } };
    const player = view(state, P1, "s1");
    const door = reads({ t: "door.set", sceneId: "s1", door: { edge: "2,2,n" }, state: "open" }, state);
    assert.ok(satisfies(door, player.projected, P1, player.opts));
    assert.ok(!satisfies(reads({ t: "door.set", sceneId: "s1", door: { edge: "20,2,n" }, state: "open" }, state), player.projected, P1, player.opts));
    const here = view(state, DM, "s1");
    const away = view(state, DM, "s2");
    for (const op of [{ t: "build.height" as const, sceneId: "s1", cells: ["1,1"], height: 10 }, { t: "build.stairs" as const, sceneId: "s1", cells: ["1,1"], up: "a" as const }]) {
      assert.ok(satisfies(reads(op, state), here.projected, DM, here.opts), op.t);
      assert.ok(!satisfies(reads(op, state), away.projected, DM, away.opts), op.t);
      assert.ok(!satisfies(reads(op, state), player.projected, P1, player.opts), op.t);
    }
    assert.ok("never" in reads({ t: "sys.explore", sceneId: "s1", tiles: [{ tx: 0, ty: 0, bits: "A".repeat(683) + "=" }] }, state));
  });
});

describe("wave 5 ops (docs/design/design-v1-dm-tools.md)", () => {
  test("a DM's group edit on tokens in view replays at once, a player's waits when a target is withheld", () => {
    const state = setup();
    state.tokens.mine = token("mine", { ownerIds: ["p1"], x: 1, y: 2 });
    const dm = view(state, DM);
    assert.ok(satisfies(reads({ t: "token.updateMany", tokenIds: ["gob", "pc1"], patch: { locked: true } }, state), dm.projected, DM, dm.opts));
    assert.ok(!satisfies(reads({ t: "token.updateMany", tokenIds: ["gob", "far"], patch: { locked: true } }, state), dm.projected, DM, dm.opts));
    const p1 = view(state, P1);
    assert.ok(satisfies(reads({ t: "token.updateMany", tokenIds: ["mine", "pc1"], patch: { light: null } }, state), p1.projected, P1, p1.opts));
    assert.ok(!satisfies(reads({ t: "token.updateMany", tokenIds: ["mine", "far"], patch: { light: null } }, state), p1.projected, P1, p1.opts));
    assert.ok(!satisfies(reads({ t: "token.deleteMany", tokenIds: ["gob"] }, state), p1.projected, P1, p1.opts));
    // A deletion takes its tokens' initiative rows, so it waits while the fight holds a creature this view lacks, as token.delete does.
    assert.ok(!satisfies(reads({ t: "token.deleteMany", tokenIds: ["gob"] }, state), dm.projected, DM, dm.opts));
    const calm = { ...state, encounter: null };
    const quiet = view(calm, DM);
    assert.ok(satisfies(reads({ t: "token.deleteMany", tokenIds: ["gob"] }, calm), quiet.projected, DM, quiet.opts));
  });

  test("a player's roll answer always waits for the server, since their view lacks a hidden DC and the other targets", () => {
    const state = setup();
    state.rolls.r1 = { id: "r1", rev: 0, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 12, dcShown: false, resultShown: true, at: "x", targets: [{ characterId: "c1" }] };
    const op = { t: "roll.answer" as const, rollId: "r1", target: { characterId: "c1" }, total: 14 };
    const p1 = view(state, P1);
    assert.ok(p1.projected.rolls.r1);
    assert.ok(!satisfies(reads(op, state), p1.projected, P1, p1.opts));
    const dm = view(state, DM, "s2");
    assert.ok(satisfies(reads(op, state), dm.projected, DM, dm.opts));
  });

  test("an answer or a close of a save-ends request waits for the server where the DM's view lacks its creature", () => {
    const state = setup();
    state.tokens.wolf = token("wolf", { ownerIds: ["p1"], x: 4, y: 4, actor: { inline: actor({ effects: [{ id: "fr", key: "frightened" }] }) } });
    state.rolls.r1 = {
      id: "r1",
      rev: 0,
      test: { kind: "save", choices: [{ ability: "wis" }] },
      dc: 13,
      dcShown: false,
      resultShown: true,
      cause: "saveEnds",
      ends: { effect: "fr", occurrence: "o1" },
      at: "x",
      targets: [{ tokenId: "wolf" }],
    };
    const answer = { t: "roll.answer" as const, rollId: "r1", target: { tokenId: "wolf" }, result: "pass" as const, tag: "t1" };
    const close = { t: "roll.close" as const, rollIds: ["r1"] };
    const here = view(state, DM, "s1");
    const away = view(state, DM, "s2");
    // A pass removes the wolf's effect and a close settles it, so the view must hold the wolf to replay either.
    assert.ok(satisfies(reads(answer, state), here.projected, DM, here.opts));
    assert.ok(satisfies(reads(close, state), here.projected, DM, here.opts));
    assert.ok(!satisfies(reads(answer, state), away.projected, DM, away.opts));
    assert.ok(!satisfies(reads(close, state), away.projected, DM, away.opts));
  });

  test("a DM on any scene replays journal edits, and a page's deletion only where every pin is held", () => {
    const state = setup();
    state.journal.pg1 = { id: "pg1", rev: 0, title: "P", access: "dm", blocks: [] };
    for (const sceneId of ["s1", "s2"]) {
      const dm = view(state, DM, sceneId);
      assert.ok(satisfies(reads({ t: "journal.update", pageId: "pg1", patch: { title: "Q" } }, state), dm.projected, DM, dm.opts));
      assert.ok(!satisfies(reads({ t: "journal.delete", pageId: "pg1" }, state), dm.projected, DM, dm.opts), "two scenes, so pins elsewhere");
    }
    const one = { ...state, scenes: { s1: state.scenes.s1! } };
    const dm = view(one, DM, "s1");
    assert.ok(satisfies(reads({ t: "journal.delete", pageId: "pg1" }, one), dm.projected, DM, dm.opts));
  });
});

describe("companion ops (docs/design/design-v1-combat-flow.md 4.6)", () => {
  function party() {
    const state = setup();
    state.tokens.ws = token("ws", { kind: "npc", x: 2, y: 3, ownerIds: ["p1"], companion: { of: "c1", turn: "shared", reactionUsed: true } });
    return state;
  }

  test("a companion's creation and any change to what it is wait for the server, for the DM too", () => {
    const state = party();
    const dm = view(state, DM);
    const create = reads({ t: "token.create", token: { id: "x", sceneId: "s1", kind: "npc", name: "Owl", size: "tiny", x: 1, y: 2, actor: { inline: actor() }, companion: { of: "c1", turn: "shared" } } }, state);
    assert.ok("never" in create);
    const turn = reads({ t: "token.update", tokenId: "ws", patch: { companion: { of: "c1", turn: "own" } } }, state);
    assert.ok("never" in turn);
    assert.ok(!satisfies(turn, dm.projected, DM, dm.opts));
  });

  test("its Reaction alone reads its companion field, so its owner's device predicts it, and an owner or kind change reads the token as before", () => {
    const state = party();
    const r = reads({ t: "token.update", tokenId: "ws", patch: { companionReaction: false } }, state);
    assert.ok(!("never" in r));
    assert.deepEqual(r.keys, [{ key: "token:ws", fields: ["companion"] }]);
    const owner = view(state, P1);
    assert.ok(satisfies(r, owner.projected, P1, owner.opts));
    // A player who does not get `companion` cannot predict it, which they could not send anyway.
    const stranger = view(state, { memberId: "p2", role: "player" });
    state.tokens.ws = { ...state.tokens.ws!, ownerIds: [] };
    state.characters.c1 = { ...state.characters.c1!, ownerIds: [] };
    assert.ok(!satisfies(reads({ t: "token.update", tokenId: "ws", patch: { companionReaction: false } }, state), view(state, { memberId: "p2", role: "player" }).projected, stranger.viewer, stranger.opts));
    assert.deepEqual(reads({ t: "token.update", tokenId: "ws", patch: { kind: "object" } }, party()), { keys: [{ key: "token:ws" }], complete: [] });
  });

  test("a deletion reads the history, and a character's new owners every token, which only a one-scene room viewed whole holds", () => {
    const state = party();
    // What a deletion reads before its hold: in a fight no device predicts one now (reads.turnOps.prop.test.ts).
    const del = opReads({ t: "token.delete", tokenId: "ws" }, state);
    assert.ok(!("never" in del) && del.keys.some((k) => k.key === "encounterHistory"));
    const owners = reads({ t: "character.update", characterId: "c1", patch: { ownerIds: ["p2"] } }, state);
    assert.ok(!("never" in owners) && owners.complete.includes("tokens"));
    const two = view(state, DM);
    assert.ok(!satisfies(owners, two.projected, DM, two.opts), "two scenes");
    const single = party();
    delete single.scenes.s2;
    delete single.tokens.far;
    single.encounter!.entries = [single.encounter!.entries[0]!];
    const one = view(single, DM);
    assert.ok(satisfies(reads({ t: "character.update", characterId: "c1", patch: { ownerIds: ["p2"] } }, single), one.projected, DM, one.opts));
    assert.deepEqual(reads({ t: "character.update", characterId: "c1", patch: { name: "Bree" } }, state), { keys: [{ key: "character:c1", fields: [] }], complete: [] });
  });

  test("Next reads the landing row's scene, or the players' scene for a character row, and Previous the companions it set again", () => {
    const state = party();
    delete state.tokens.far;
    state.encounter = { rev: 0, round: 1, activeEntryId: "n1", entries: [entry("n1", { tokenId: "pc1" }), entry("n2", { characterId: "c1", tieOrder: 1 })] };
    // What a turn change reads before its hold: no device predicts one now (reads.turnOps.prop.test.ts).
    const next = opReads({ t: "encounter.next" }, state);
    assert.ok(!("never" in next) && next.complete.includes("scene:s1"));
    const onPlayers = view(state, DM, "s1");
    assert.ok(satisfies(next, onPlayers.projected, DM, onPlayers.opts));
    const elsewhere = view(state, DM, "s2");
    assert.ok(!satisfies(next, elsewhere.projected, DM, elsewhere.opts));
    state.encounterHistory = [{ encounter: structuredClone(state.encounter), effects: {}, revealed: [], companionReactions: ["ws"], at: "x" }];
    const prev = opReads({ t: "encounter.prev" }, state);
    assert.ok(!("never" in prev) && prev.keys.some((k) => k.key === "token:ws"));
  });
});

describe("the room's clock (docs/design/design-v1-calendar.md 6.3, CAL-1)", () => {
  const clock = (shown: boolean) => ({ id: "k1", rev: 1, t: 0, shown, calendar: { kind: "days" as const } });
  /** Whether the viewer's own copy predicts the op, read from that copy as a device reads it (client/state/store.ts). */
  const readsClock = (op: Parameters<typeof reads>[0], state: ReturnType<typeof setup>) => {
    // Before the turn's hold, so a fight's end, which waits for its answer, still shows what it reads.
    const r = opReads(op, state);
    return !("never" in r) && r.keys.some((k) => k.key === "clock");
  };
  const predicts = (op: Parameters<typeof reads>[0], state: ReturnType<typeof setup>, viewer = DM) => {
    const projected = projectState(state, viewer, { sceneId: "s1" });
    return satisfies(reads(op, projected as unknown as ReturnType<typeof setup>), projected, viewer, { sceneId: "s1" });
  };

  test("a DM's rest and fight's end predict in a room with no clock, and read the clock where there is one", () => {
    // A fight whose rows all stand on the DM's scene, so the DM's copy holds the whole fight.
    const here = () => {
      const s = setup();
      s.encounter = { ...s.encounter!, entries: s.encounter!.entries.filter((e) => e.tokenId !== "far") };
      return s;
    };
    const state = here();
    const rest = { t: "actor.rest" as const, target: { characterId: "c1" }, kind: "long" as const };
    assert.ok(predicts(rest, state));
    // A fight's end can change the turn, so it waits for its answer, clock or none (reads.ts TURN_OPS).
    assert.ok(!predicts({ t: "encounter.end" }, state));
    assert.ok(!readsClock(rest, state));
    const timed = { ...here(), clock: clock(true) };
    assert.ok(readsClock(rest, timed));
    assert.ok(readsClock({ t: "encounter.end" }, timed));
    assert.ok(predicts(rest, timed));
    assert.ok(!predicts({ t: "encounter.end" }, timed));
  });

  test("a player's own rest predicts with the clock hidden and with it shared", () => {
    const rest = { t: "actor.rest" as const, target: { characterId: "c1" }, kind: "long" as const };
    for (const shown of [false, true]) assert.ok(predicts(rest, { ...setup(), clock: clock(shown) }, P1), `shown ${shown}`);
  });

  test("a start reads nothing, and the other clock ops read the clock and the fight", () => {
    assert.deepEqual(reads({ t: "clock.start", id: "k1", at: 0, shown: true, calendar: { kind: "days" } }, setup()), { keys: [], complete: [] });
    const timed = { ...setup(), clock: clock(false) };
    for (const op of [{ t: "clock.stop" as const }, { t: "clock.set" as const, at: 0 }, { t: "clock.advance" as const, by: 60 }, { t: "clock.update" as const, shown: true }]) {
      assert.deepEqual(reads(op, timed), { keys: [{ key: "clock" }, { key: "encounter" }], complete: [] }, op.t);
      assert.ok(predicts(op, timed), op.t);
    }
    const calm = { ...timed, encounter: null };
    assert.deepEqual(reads({ t: "clock.set", at: 0 }, calm), { keys: [{ key: "clock" }], complete: [] });
  });

  test("a time span reads the clock where the view holds one, and predicts where it does not (docs/design/design-v1-calendar-c2c3.md 4.3)", () => {
    const duration = { mode: "span" as const, seconds: 600 };
    const ops = [
      { t: "actor.effect.add" as const, target: { characterId: "c1" }, effect: { id: "x", key: "blessed" as const, duration } },
      { t: "actor.effects" as const, add: [{ target: { characterId: "c1" }, effect: { id: "x", key: "blessed" as const, duration } }] },
    ];
    for (const op of ops) {
      assert.ok(readsClock(op, { ...setup(), clock: clock(true) }), op.t);
      assert.ok(!readsClock(op, setup()), op.t);
      assert.ok(predicts(op, setup(), P1), `${op.t} with no clock`);
      assert.ok(predicts(op, { ...setup(), clock: clock(false) }, P1), `${op.t} hidden`);
      assert.ok(predicts(op, { ...setup(), clock: clock(true) }, P1), `${op.t} shared`);
    }
  });
});

describe("a climb's reads (docs/design/design-v1-floors.md phase 2, 6.4)", () => {
  const climbOp = (linkId: string) => ({ t: "token.climb" as const, tokenId: "thorn", linkId });
  const dmCopy = (s: RoomState) => ({ ...projectState(s, DM, { sceneId: GROUND }), floorLinks: s.floorLinks! }) as unknown as ProjectedState;
  const withHeight = (s: RoomState, height: number | undefined): RoomState => {
    const { height: _h, ...floor } = s.scenes[UPPER]!.floor!;
    return { ...s, scenes: { ...s.scenes, [UPPER]: { ...s.scenes[UPPER]!, floor: height === undefined ? floor : { ...floor, height } } } };
  };

  test("the DM viewing the tower predicts it up and down, the upper floor's height read where stored and 10 ft where not", () => {
    for (const height of [20, undefined]) {
      const up = withHeight(withStairs(tower()), height);
      const copy = dmCopy(up);
      assert.ok(satisfies(reads(climbOp("l1"), copy as unknown as RoomState), copy, DM, { sceneId: GROUND }), `up, ${height}`);
      const predicted = applyOp(copy as unknown as RoomState, climbOp("l1"), DM, env(5));
      assert.ok(predicted.ok);
      const down = applyOp(up, climbOp("l1"), DM, env(5));
      assert.ok(down.ok);
      const above = dmCopy(down.state);
      assert.ok(satisfies(reads(climbOp("l2"), above as unknown as RoomState), above, DM, { sceneId: GROUND }), `down, ${height}`);
    }
  });

  test("a player holding both ends, or the DM viewing another scene, waits for the server", () => {
    // Upper floor shown to players, so Ana's copy holds it and its end's far floor too: only the floor's whole collection is missing.
    const s = run(withStairs(tower()), { t: "floor.open", sceneId: UPPER, open: true });
    const { pair: _p1, to: _t1, ground: _g1, made: _m1, ...l1 } = s.floorLinks!.l1!;
    const { pair: _p2, to: _t2, ground: _g2, made: _m2, ...l2 } = s.floorLinks!.l2!;
    // As a player's copy holding Upper floor too would carry them, with `to` while they hold it.
    const copy = { ...projectState(s, ANA, { sceneId: null }), floorLinks: { l1: { ...l1, to: UPPER, dir: "up" }, l2: { ...l2, to: GROUND, dir: "down" } } } as unknown as ProjectedState;
    assert.ok(copy.scenes[UPPER]?.floor !== undefined, "Ana holds Upper floor");
    assert.ok(!satisfies(reads(climbOp("l1"), copy as unknown as RoomState), copy, ANA, { sceneId: null }));
    const elsewhere = { ...projectState(s, DM, { sceneId: "s2" }), floorLinks: s.floorLinks! } as unknown as ProjectedState;
    assert.ok(!satisfies(reads(climbOp("l1"), elsewhere as unknown as RoomState), elsewhere, DM, { sceneId: "s2" }));
    // A copy without the end reads nothing to climb by. The DM's snapshot holds every end, so this one is cut.
    const { floorLinks: _ends, ...bare } = projectState(s, DM, { sceneId: GROUND });
    assert.ok(!satisfies(reads(climbOp("l1"), bare as unknown as RoomState), bare, DM, { sceneId: GROUND }));
  });

  test("placing, changing and removing stairs predict for the DM viewing the tower", () => {
    const s = withStairs(tower());
    const copy = dmCopy(s);
    const opts = { sceneId: GROUND };
    assert.ok(satisfies(reads({ t: "floorLink.put", link: { id: "l3", pairId: "l4", sceneId: UPPER, to: ATTIC, rect: { x: 8, y: 8, w: 1, h: 1 }, kind: "ladder" } }, copy as unknown as RoomState), copy, DM, opts));
    assert.ok(satisfies(reads({ t: "floorLink.update", linkId: "l1", patch: { locked: true } }, copy as unknown as RoomState), copy, DM, opts));
    assert.ok(satisfies(reads({ t: "floorLink.delete", linkId: "l2" }, copy as unknown as RoomState), copy, DM, opts));
    assert.ok(!satisfies(reads({ t: "floorLink.put", link: { id: "l3", pairId: "l4", sceneId: UPPER, to: ATTIC, rect: { x: 8, y: 8, w: 1, h: 1 }, kind: "ladder" } }, copy as unknown as RoomState), copy, DM, { sceneId: "s2" }));
  });
});

describe("a fall card's outcome (FLR4INT-ASTRA-05)", () => {
  test("reads every creature the card names, so a DM's copy without a rider on another scene waits for the server", () => {
    const state = setup();
    state.falls = { "120:0": { id: "120:0", rev: 0, tokenId: "gob", riders: ["far"], sceneId: "s1", from: "s1", ft: 10, made: 120 } };
    const op = { t: "actor.outcome" as const, plan: "p1", fall: { fallId: "120:0", tokenIds: ["gob"] }, targets: [{ target: { tokenId: "gob" }, amount: 3 }] };
    const r = reads(op, state);
    assert.ok(!("never" in r));
    assert.deepEqual(r.keys.map((k) => k.key).filter((k) => k.startsWith("fall:") || k === "token:far"), ["fall:120:0", "token:far"]);
    const onS1 = projectState(state, DM, { sceneId: "s1" });
    assert.equal(onS1.tokens.far, undefined, "the copy of s1 lacks the rider on s2");
    assert.equal(satisfies(r, onS1, DM, { sceneId: "s1" }), false);
  });
});

describe("a trap's outcome per creature (docs/design/design-v1-traps.md 6.2)", () => {
  test("one that names its creatures reads every creature the occurrence names, so a DM's copy without one on another scene waits for the server", () => {
    const state = setup();
    const base = trap("pit");
    state.traps = { pit: { ...base, rig: { ...base.rig!, due: [{ id: "5:0", at: "2026-10-12T20:00:00.000Z", how: "enter", by: ["gob"], hits: ["far", "gob"] }] } } };
    const named = { t: "actor.outcome" as const, plan: "p1", trap: { trapId: "pit", due: "5:0", tokenIds: ["gob"] }, targets: [{ target: { tokenId: "gob" }, amount: 3 }] };
    const r = reads(named, state);
    assert.ok(!("never" in r));
    assert.deepEqual(r.keys.map((k) => k.key).filter((k) => k.startsWith("trap:") || k === "token:far"), ["trap:pit", "token:far"]);
    const onS1 = projectState(state, DM, { sceneId: "s1" });
    assert.equal(onS1.tokens.far, undefined, "the copy of s1 lacks the creature on s2");
    assert.equal(satisfies(r, onS1, DM, { sceneId: "s1" }), false);
    // A whole settle reads the trap alone, as before.
    const { tokenIds: _ids, ...whole } = named.trap;
    const plain = reads({ ...named, trap: whole }, state);
    assert.ok(!("never" in plain));
    assert.deepEqual(plain.keys.map((k) => k.key).filter((k) => k.startsWith("token:far")), []);
  });
});
