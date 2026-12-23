import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { wall } from "../discoveryTestutil.ts";
import { LIMITS } from "../limits.ts";
import type { MemberId, RoomState, Token } from "../model.ts";
import { character, room, scene, token } from "../testutil.ts";
import { holderSight, partyMember, partySight, visionReport, type VisionWorld } from "./vision.ts";
import { sceneWalls } from "./walls.ts";

/*
 * What a character the DM put in the party lends (docs/design/design-v1-prepared-party.md
 * 5): its creatures see for the party as a player's do, take a player's
 * places under the caps on sources and carried lights, and on a scene where
 * each player sees alone lend to every player while no player plays them.
 */

const world: VisionWorld = { walls: sceneWalls };

/** A dark scene, 60 by 20, with Thorn, whom nobody plays, on the left and a torch in its hand. */
function cave(over: { party?: boolean; ownerIds?: MemberId[]; perPlayer?: boolean; tokens?: Token[] } = {}): RoomState {
  const state = room({ scenes: { s1: scene("s1", { bounds: { w: 60, h: 20 }, fogEnabled: true, vision: { on: true, light: "dark", ...(over.perPlayer ? { perPlayer: true } : {}) } }) } });
  state.characters.c = character("c", { name: "Thorn", ownerIds: over.ownerIds ?? [], ...(over.party === false ? {} : { party: true }) });
  for (const t of over.tokens ?? [thorn("thorn")]) state.tokens[t.id] = t;
  return state;
}

const TORCH = { bright: 20, dim: 20 };
const thorn = (id: string, over: Partial<Token> = {}) => token(id, { name: "Thorn", kind: "pc", x: 5, y: 5, actor: { ref: "c" }, light: TORCH, ...over });
const lends = (state: RoomState) => visionReport(state, "s1", world).members.filter((m) => m.lends).map((m) => m.tokenId);
const reasons = (state: RoomState) => Object.fromEntries(visionReport(state, "s1", world).members.map((m) => [m.tokenId, m.reason ?? "lends"]));
const sees = (state: RoomState, memberId: MemberId | null) => holderSight(state, "s1", memberId, world).tiles.size > 0;

describe("a character the DM put in the party sees for it", () => {
  test("its creature is a party member and lights the dark, and without the mark neither", () => {
    const marked = cave();
    assert.equal(partyMember(marked, marked.tokens.thorn!), true);
    assert.deepEqual(lends(marked), ["thorn"]);
    assert.ok(partySight(marked, "s1", world).tiles.size > 0);
    const plain = cave({ party: false });
    assert.equal(partyMember(plain, plain.tokens.thorn!), false);
    assert.equal(partySight(plain, "s1", world).tiles.size, 0);
  });

  test("a hidden one, one that is down and an object lend nothing", () => {
    const state = cave({ tokens: [thorn("a"), thorn("b", { visibility: "dm" }), thorn("c", { kind: "object" })] });
    assert.deepEqual(reasons(state), { a: "lends", b: "hidden", c: "object" });
    state.characters.c!.actor.life = "dying";
    assert.equal(reasons(state).a, "down");
  });

  test("its companion stays out of the party, whatever the mark", () => {
    const owl = token("owl", { kind: "npc", x: 8, y: 5, companion: { of: "c", turn: "own" } });
    const state = cave({ tokens: [thorn("thorn"), owl] });
    assert.equal(partyMember(state, owl), false);
    assert.equal(partyMember(state, { ...owl, partyVision: true }), true, "the DM may still share its sight");
  });
});

describe("the caps rank it as a player's character", () => {
  const shared = (n: number) => Array.from({ length: n }, (_, i) => token(`a${String(i).padStart(2, "0")}`, { kind: "npc", x: 1 + i * 2, y: 12, partyVision: true }));

  test("past the source cap its creatures keep their places before those that share sight, its PC token before its other ones", () => {
    const cap = LIMITS.partySourcesPerScene;
    const state = cave({ tokens: [...shared(cap), thorn("z-pc"), thorn("z-wolf", { kind: "npc", x: 9 })] });
    const out = reasons(state);
    assert.equal(out["z-pc"], "lends");
    assert.equal(out["z-wolf"], "lends");
    assert.deepEqual(Object.keys(out).filter((id) => out[id] === "cap"), [`a${cap - 2}`, `a${cap - 1}`]);
    // One place left among them: the PC token takes it, though the other's id comes first.
    const pcs = Array.from({ length: cap - 1 }, (_, i) => token(`p${String(i).padStart(2, "0")}`, { kind: "pc", x: 1 + i * 2, y: 14, ownerIds: ["p1"] }));
    const last = reasons(cave({ tokens: [...pcs, thorn("a-wolf", { kind: "npc", x: 9 }), thorn("z-pc")] }));
    assert.deepEqual([last["z-pc"], last["a-wolf"]], ["lends", "cap"]);
  });

  test("past the cap on carried lights its torch still lights, as a player's does", () => {
    const cap = LIMITS.litTokenLightsPerScene;
    const candles = Array.from({ length: cap }, (_, i) => token(`m${String(i).padStart(2, "0")}`, { x: 1 + (i % 28) * 2, y: 18, light: { bright: 0, dim: 5 } }));
    // The candles stand in the row of tiles below Thorn's, so only its own torch lights its tile.
    const tile = (s: RoomState) => partySight(s, "s1", world).tiles.get("0,0");
    for (const kind of ["pc", "npc"] as const) {
      const state = cave({ tokens: [...candles, thorn("z", { kind })] });
      assert.ok(tile(state), `a ${kind} token's torch lights past ${cap} others`);
    }
  });
});

describe("whom it lends to where each player sees alone", () => {
  const ALL: (MemberId | null)[] = ["p1", "p2", null];

  test("to every player and the TV while nobody plays it", () => {
    assert.deepEqual(ALL.map((m) => sees(cave({ perPlayer: true }), m)), [true, true, true]);
    assert.deepEqual(ALL.map((m) => sees(cave({ perPlayer: true, party: false }), m)), [false, false, false]);
  });

  test("a DM as its owner is nobody playing it", () => {
    assert.deepEqual(ALL.map((m) => sees(cave({ perPlayer: true, ownerIds: ["dm1"] }), m)), [true, true, true]);
  });

  test("to the player who plays it alone, once one does", () => {
    assert.deepEqual(ALL.map((m) => sees(cave({ perPlayer: true, ownerIds: ["p1"] }), m)), [true, false, false]);
  });

  test("a token lent to a player on its own lends to that player alone, and the character's others to everyone", () => {
    const lent = thorn("lent", { ownerIds: ["p1"] });
    assert.deepEqual(ALL.map((m) => sees(cave({ perPlayer: true, tokens: [lent] }), m)), [true, false, false]);
    const other = thorn("other", { x: 40 });
    const both = cave({ perPlayer: true, tokens: [lent, other] });
    for (const y of [0, 8, 16]) wall(both, `w${y}`, [24, y], [24, Math.min(20, y + 8)]);
    // A wall parts them, the lent one in the west tile and the other in the east, so each viewer's tiles say which they see by.
    const tiles = (m: MemberId | null) => [...holderSight(both, "s1", m, world).tiles.keys()].map((k) => Number(k.split(",")[0]));
    assert.ok(tiles("p1").includes(0) && Math.max(...tiles("p1")) >= 1);
    for (const m of ["p2", null]) assert.ok(!tiles(m).includes(0) && tiles(m).length > 0, `${m}`);
  });
});
