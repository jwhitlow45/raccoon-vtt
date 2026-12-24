import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dmCharactersUpgrade } from "./dmCharacters.ts";
import type { Character, LogEntry, RoomState, Token } from "./model.ts";
import { projectState, projectStateForOp } from "./project.ts";
import { character, DM, member, P1, P2, randomState, rng, room, scene, token } from "./testutil.ts";

/*
 * What a room from before op version 74 becomes as it loads: which of its
 * characters are marked in the party, which take the number of its newest
 * line, and whose HP goes to words.
 */

const line = (id: string): LogEntry => ({ id, at: "2026-11-01T19:00:00.000Z", kind: "chat", from: "p1", text: id });
const pc = (id: string, over: Partial<Token> = {}): Token => token(id, { kind: "pc", name: "Thorn", actor: { ref: "thorn" }, ownerIds: ["p1"], hpVisibility: "exact", ...over });

function table(tokens: Token[], thorn: Partial<Character> = {}): RoomState {
  return room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1"), s2: scene("s2") },
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: [], ...thorn }) },
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
    log: [line("7:0"), line("12:900000")],
  });
}
const upgraded = (tokens: Token[], thorn: Partial<Character> = {}) => dmCharactersUpgrade(table(tokens, thorn));

describe("the mark", () => {
  test("goes to a character whose open token a player owns", () => {
    assert.equal(upgraded([pc("t")]).characters.thorn!.party, true);
  });

  const NOT: Record<string, Token[]> = {
    "with no token": [],
    "whose token the DM alone moves": [pc("t", { ownerIds: [] })],
    "whose token a DM owns": [pc("t", { ownerIds: ["dm2"] })],
    "whose token is another kind of creature": [pc("t", { kind: "npc" })],
    "whose token goes by another name": [pc("t", { name: "Harbor master" })],
    "whose token hides its name": [pc("t", { nameHidden: true, publicName: "Hooded figure" })],
    "with a second token nobody plays": [pc("t"), pc("u", { ownerIds: [] })],
    "with a second token nobody plays, on another scene and hidden": [pc("t"), pc("u", { ownerIds: [], sceneId: "s2", visibility: "dm" })],
    "with a second token that hides its name, on another scene": [pc("t"), pc("u", { nameHidden: true, sceneId: "s2" })],
  };
  for (const [what, tokens] of Object.entries(NOT)) {
    test(`not to one ${what}`, () => assert.equal("party" in upgraded(tokens).characters.thorn!, false));
  }

  test("not to one a member owns, a player or a DM, who is the party's already", () => {
    for (const ownerIds of [["p1"], ["dm2"]]) assert.equal("party" in upgraded([pc("t")], { ownerIds }).characters.thorn!, false);
  });

  test("changes no player's copy but by the mark itself", () => {
    const state = table([pc("t", { hpVisibility: "label" })]);
    const after = dmCharactersUpgrade(state);
    for (const viewer of [P1, P2]) {
      // The room as players read it before change format 74, beside what they read of it once it has loaded.
      const [a, b] = [projectStateForOp(state, viewer, { sceneId: null }, { opVersion: 73 }), projectStateForOp(after, viewer, { sceneId: null }, {})];
      assert.deepEqual({ ...b, characters: { thorn: { ...b.characters.thorn, party: undefined } } }, { ...a, characters: { thorn: { ...a.characters.thorn, party: undefined } } });
    }
  });
});

describe("the number of the newest line", () => {
  test("goes to a character that stays the DM's own, and to one of the party's that a token with a hidden name plays", () => {
    assert.equal(upgraded([pc("t", { ownerIds: [] })]).characters.thorn!.linesFrom, 12);
    assert.equal(upgraded([]).characters.thorn!.linesFrom, 12);
    assert.equal(upgraded([pc("t", { nameHidden: true, sceneId: "s2" })], { ownerIds: ["p1"] }).characters.thorn!.linesFrom, 12);
    assert.equal(upgraded([pc("t", { nameHidden: true })], { party: true }).characters.thorn!.linesFrom, 12);
  });

  test("not to one of the party's whose tokens all show their names, the newly marked among them", () => {
    const cases: [Token[], Partial<Character>][] = [[[pc("t")], {}], [[pc("t")], { ownerIds: ["p1"] }], [[], { party: true }], [[pc("t")], { ownerIds: ["dm2"] }]];
    for (const [tokens, thorn] of cases) assert.equal("linesFrom" in upgraded(tokens, thorn).characters.thorn!, false);
  });

  test("never reaches a player, its own included", () => {
    const state = upgraded([pc("t", { nameHidden: true })], { ownerIds: ["p1"] });
    assert.equal(state.characters.thorn!.linesFrom, 12);
    for (const viewer of [P1, P2]) assert.equal(JSON.stringify(projectState(state, viewer, { sceneId: null })).includes("linesFrom"), false);
  });

  test("reads the trap logs too, and is 0 in a room with no line", () => {
    const state = table([]);
    assert.equal(dmCharactersUpgrade({ ...state, trapLog: [line("31:0")] }).characters.thorn!.linesFrom, 31);
    assert.equal(dmCharactersUpgrade({ ...state, log: [] }).characters.thorn!.linesFrom, 0);
  });
});

describe("HP on a token that plays a character", () => {
  const after = (over: Partial<Token>, thorn: Partial<Character> = {}) => upgraded([pc("t", over)], thorn).tokens.t!.hpVisibility;

  test("goes to words from numbers and from a bar, where the setting counts from now on", () => {
    for (const hpVisibility of ["exact", "bar"] as const) {
      assert.equal(after({ hpVisibility, ownerIds: [] }), "label", "the DM's own");
      assert.equal(after({ hpVisibility, nameHidden: true }, { ownerIds: ["p1"] }), "label", "a hidden name");
    }
  });

  test("stays hidden or in words, and as it is on an open token of the party's", () => {
    for (const hpVisibility of ["hidden", "label"] as const) assert.equal(after({ hpVisibility, ownerIds: [] }), hpVisibility);
    for (const hpVisibility of ["hidden", "label", "bar", "exact"] as const) {
      assert.equal(after({ hpVisibility }), hpVisibility, "marked by the upgrade");
      assert.equal(after({ hpVisibility }, { ownerIds: ["p1"] }), hpVisibility);
    }
  });

  test("never moves on a creature with an actor of its own, a hidden name included", () => {
    const goblins = [token("a", { hpVisibility: "exact" }), token("b", { hpVisibility: "bar", nameHidden: true })];
    const { tokens } = upgraded(goblins);
    assert.deepEqual([tokens.a!.hpVisibility, tokens.b!.hpVisibility], ["exact", "bar"]);
  });
});

test("an NPC of a character that stays the DM's own goes by its character from then on, and every other kind stays the DM's pick", () => {
  const follows = (tokens: Token[], thorn: Partial<Character> = {}) => Object.values(upgraded(tokens, thorn).tokens).filter((t) => t.kindFollows).map((t) => t.id);
  const npc = pc("npc", { kind: "npc", ownerIds: [] });
  const others = [pc("hero", { ownerIds: [] }), pc("orc", { kind: "monster" }), pc("crate", { kind: "object" }), token("guard", { kind: "npc" })];
  assert.deepEqual(follows([npc, { ...npc, id: "away", sceneId: "s2" }, ...others]), ["npc", "away"]);
  assert.deepEqual(follows([npc], { ownerIds: ["p1"] }), [], "one of a player's");
  assert.deepEqual(follows([npc], { party: true }), [], "one of the party's");
  assert.deepEqual(follows([pc("t"), { ...npc, ownerIds: ["p1"] }]), [], "one the upgrade marks in the party");
});

test("the upgrade is a pure function of the state, and a room it has nothing for keeps its state as it is", () => {
  const state = table([pc("t", { ownerIds: [] })]);
  const copy = structuredClone(state);
  assert.deepEqual(dmCharactersUpgrade(state), dmCharactersUpgrade(structuredClone(state)));
  assert.deepEqual(state, copy, "what it was given stays");
  const party = table([pc("t")], { ownerIds: ["p1"] });
  assert.equal(dmCharactersUpgrade(party), party);
  for (let seed = 1; seed <= 100; seed++) {
    const random = randomState(rng(seed));
    const once = dmCharactersUpgrade(random);
    assert.deepEqual(Object.keys(once.tokens), Object.keys(random.tokens));
    assert.deepEqual(dmCharactersUpgrade(once), once, `seed ${seed}: a second one finds nothing to do`);
  }
});

test("a player who joins the DMs keeps the character, and a DM made a player too", () => {
  const state = upgraded([pc("t")], { ownerIds: ["p1"] });
  const dmNow = { ...state, members: { ...state.members, p1: member("p1", "dm") } };
  assert.equal(projectState(dmNow, DM, { sceneId: "s1" }).characters.thorn!.name, "Thorn");
  assert.equal(dmCharactersUpgrade(dmNow), dmNow);
});
