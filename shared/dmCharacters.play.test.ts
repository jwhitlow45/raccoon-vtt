import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, RoomState, Token } from "./model.ts";
import { characterPlaysAs, rollsInitiative, tokenPlaysAs } from "./players.ts";
import { canApply } from "./permissions.ts";
import { projectState } from "./project.ts";
import type { Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { actor, character, DM, env, member, P1, room, scene, token } from "./testutil.ts";

/*
 * What the rules make of a character that is the DM's own beside one of the
 * party's: at 0 HP, for a starting score, as its last player leaves, and
 * where "Players see HP as" starts to count (from op version 74).
 */

type Who = "party" | "dm";
const WHOSE: Record<Who, Partial<Character>> = { party: { ownerIds: ["p1"] }, dm: { ownerIds: [] } };

function table(korvath: Partial<Character>, tokens: Token[] = [plays("harbor")]): RoomState {
  return room({
    members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1"), s2: scene("s2") },
    characters: { korvath: character("korvath", { name: "Korvath", actor: actor({ hp: { cur: 5, max: 20, temp: 0 }, initScore: 13 }), ...korvath }) },
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
  });
}
const plays = (id: string, over: Partial<Token> = {}): Token => token(id, { kind: "pc", name: "Harbor master", actor: { ref: "korvath" }, hpVisibility: "exact", ...over });

function apply(state: RoomState, op: Op, opVersion?: number, who = DM): RoomState {
  const done = applyOp(state, op, who, opVersion === undefined ? env(5) : { ...env(5), opVersion });
  assert.ok(done.ok, done.ok ? "" : done.message);
  return done.state;
}
const slain = (target: { tokenId: string } | { characterId: string }): Op => ({ t: "actor.hp", target, change: { kind: "damage", amount: 5 } });

describe("at 0 HP, with monsters dying there", () => {
  const life = (state: RoomState, target: { tokenId: string } | { characterId: string }, opVersion?: number) => apply(state, slain(target), opVersion).characters.korvath!.actor.life;

  test("a character of the DM's own dies as an NPC, and one of the party's goes down, by the token and by the page", () => {
    for (const target of [{ tokenId: "harbor" }, { characterId: "korvath" }]) {
      assert.equal(life(table(WHOSE.dm), target), "dead");
      for (const whose of [WHOSE.party, { ownerIds: [], party: true as const }, { ownerIds: ["dm2"] }]) assert.equal(life(table(whose), target), "dying", JSON.stringify(whose));
    }
  });

  test("a token of it that hides its name follows the character", () => {
    const hidden = (whose: Who) => table(WHOSE[whose], [plays("harbor", { nameHidden: true })]);
    assert.equal(life(hidden("dm"), { tokenId: "harbor" }), "dead");
    assert.equal(life(hidden("party"), { tokenId: "harbor" }), "dying");
  });

  test("it goes down with the setting off", () => {
    const state = table(WHOSE.dm);
    state.meta = { ...state.meta, settings: { ...state.meta.settings, monstersDieAtZero: false } };
    assert.equal(life(state, { tokenId: "harbor" }), "dying");
  });

  test("a hit stored before version 74 brings it down as any character", () => {
    assert.equal(life(table(WHOSE.dm), { tokenId: "harbor" }, 73), "dying");
  });

  test("a copy that names no owners says it of one lent to its reader, and of one the reader only sees in the party", () => {
    const bree = { memberId: "p2", role: "player" as const };
    const cases: [string, Partial<Character>, Token[], "pc" | "npc"][] = [
      ["lent to her", WHOSE.dm, [plays("harbor", { ownerIds: ["p2"] })], "npc"],
      ["the party's, lent to her", { ownerIds: [], party: true }, [plays("harbor", { ownerIds: ["p2"] })], "pc"],
      ["another player's", WHOSE.party, [plays("harbor")], "pc"],
    ];
    for (const [what, whose, tokens, kind] of cases) {
      const state = table(whose, tokens);
      const copy = projectState(state, bree, { sceneId: "s1" }) as unknown as RoomState;
      assert.equal(copy.characters.korvath!.ownerIds, undefined, what);
      for (const held of [state, copy]) {
        assert.equal(characterPlaysAs(held, held.characters.korvath!, "p2"), kind, what);
        assert.equal(tokenPlaysAs(held, held.tokens.harbor!, "p2"), kind, what);
      }
    }
  });
});

describe("a starting score, with monsters taking theirs", () => {
  const ALLY: Partial<Character> = { ownerIds: [], party: true };
  const scored = (whose: Partial<Character>, over: Partial<Token> = {}) => {
    const state = table(whose, [plays("harbor", over)]);
    state.meta = { ...state.meta, settings: { ...state.meta.settings, monsterInitScore: true } };
    return state;
  };
  const row = { id: "row", tokenId: "harbor" };
  const value = (state: RoomState) => state.encounter!.entries.find((e) => e.id === "row")!.value;
  const start = (state: RoomState, opVersion?: number) => value(apply(state, { t: "encounter.start", entries: [row] } as Op, opVersion));
  const add = (state: RoomState, over: object = {}) => value(apply(apply(state, { t: "encounter.start", entries: [{ id: "lair", label: "Lair", value: 20 }] } as Op), { t: "encounter.add", entries: [{ ...row, ...over }] } as Op));

  test("a character of the DM's own takes it, and so does one of the party's that nobody plays once its token hides its name", () => {
    const cases: [string, Partial<Character>, Partial<Token>, number | null][] = [
      ["the DM's own", WHOSE.dm, {}, 13],
      ["the DM's own, its name hidden", WHOSE.dm, { nameHidden: true }, 13],
      ["the DM's own, its token lent to a player", WHOSE.dm, { ownerIds: ["p2"] }, 13],
      ["an ally nobody plays", ALLY, {}, null],
      ["an ally nobody plays, its name hidden", ALLY, { nameHidden: true }, 13],
      ["an ally nobody plays, its name hidden and its token lent", ALLY, { nameHidden: true, ownerIds: ["p2"] }, 13],
      ["a hero a DM owns, its name hidden", { ownerIds: ["dm1"] }, { nameHidden: true }, 13],
      ["a player's hero", WHOSE.party, {}, null],
      ["a player's hero, its name hidden", WHOSE.party, { nameHidden: true }, null],
    ];
    for (const [what, whose, over, score] of cases) {
      assert.equal(start(scored(whose, over)), score, `${what}, as the fight starts`);
      assert.equal(add(scored(whose, over)), score, `${what}, added by its token`);
      assert.equal(add(scored(whose, over), { characterId: "korvath" }), score, `${what}, added by its token and page`);
      assert.equal(add(scored(whose, over), { tokenId: undefined, characterId: "korvath" }), null, `${what}, added by its page alone`);
      assert.equal(start(scored(whose, over), 73), null, `${what}, in a fight stored before version 74`);
    }
  });

  test("a borrower's copy fills in the score of one of the DM's own, and waits for the server's on an ally in disguise", () => {
    const bree = { memberId: "p2", role: "player" as const };
    for (const [whose, over, waits] of [[WHOSE.dm, {}, false], [ALLY, { nameHidden: true }, true]] as [Partial<Character>, Partial<Token>, boolean][]) {
      const copy = projectState(scored(whose, { ...over, ownerIds: ["p2"] }), bree, { sceneId: "s1" }) as unknown as RoomState;
      assert.equal(rollsInitiative(copy, copy.tokens.harbor!, "p2"), waits, JSON.stringify(whose));
    }
  });
});

describe("a member removed from the room", () => {
  const removed = (whose: Partial<Character>, opVersion?: number) => apply(table(whose), { t: "sys.memberRemove", memberId: "p1" } as Op, opVersion).characters.korvath!;

  test("leaves the character they owned alone in the party", () => {
    assert.deepEqual([removed({ ownerIds: ["p1"] }).party, removed({ ownerIds: ["p1"] }).ownerIds], [true, []]);
    assert.equal(removed({ ownerIds: ["p1", "gone"] }).party, true, "nobody else on its list is in the room");
  });

  test("marks none that another member owns, a DM among them, nor one that was the DM's own", () => {
    for (const ownerIds of [["p1", "p2"], ["dm2", "p1"], []]) assert.equal("party" in removed({ ownerIds }), false, JSON.stringify(ownerIds));
  });

  test("marks none in a room's ops from before version 74", () => {
    assert.equal("party" in removed({ ownerIds: ["p1"] }, 73), false);
  });
});

describe("a character of the DM's own that joins the party", () => {
  /** As a token of the DM's own character is made: an NPC nobody picked. */
  const npc = (id: string, over: Partial<Token> = {}) => plays(id, { kind: "npc", kindFollows: true, hpVisibility: "label", ...over });
  const kinds = (state: RoomState) => Object.fromEntries(Object.values(state.tokens).map((t) => [t.id, t.kind]));
  const joins = (patch: object): Op => ({ t: "character.update", characterId: "korvath", patch }) as Op;
  const party = joins({ party: true });

  test("its NPC tokens become a player character's, on every scene, by the mark, a player or a DM who owns it", () => {
    const tokens = [npc("harbor"), npc("far", { sceneId: "s2", visibility: "dm" }), npc("hood", { nameHidden: true })];
    for (const op of [party, joins({ ownerIds: ["p1"] }), joins({ ownerIds: ["dm2"] }), joins({ name: "Kor", ownerIds: ["p1"], party: true })]) {
      assert.deepEqual(kinds(apply(table(WHOSE.dm, tokens), op)), { harbor: "pc", far: "pc", hood: "pc" }, JSON.stringify(op));
    }
  });

  test("so its player rolls its Initiative and renames it, and it wins a tie a player character wins", () => {
    let state = table(WHOSE.dm, [npc("harbor"), token("orc", { kind: "monster", name: "Orc" })]);
    state = { ...state, meta: { ...state.meta, settings: { ...state.meta.settings, monsterInitScore: true } } };
    state = apply(state, joins({ ownerIds: ["p1"] }));
    const rename: Op = { t: "token.update", tokenId: "harbor", patch: { name: "Korvath" } };
    assert.deepEqual(canApply(rename, P1, state, { canUseAsset: () => true }), { ok: true });
    const fight = apply(state, { t: "encounter.start", entries: [{ id: "orc", tokenId: "orc", value: 9 }, { id: "row", tokenId: "harbor" }] } as Op);
    assert.equal(fight.encounter!.entries.find((e) => e.id === "row")!.value, null, "it waits for the player's roll");
    const tied = apply(state, { t: "encounter.start", entries: [{ id: "orc", tokenId: "orc", value: 9 }, { id: "row", tokenId: "harbor", value: 9 }] } as Op);
    assert.deepEqual(tied.encounter!.entries.map((e) => e.id), ["row", "orc"]);
  });

  test("any other kind stays, as do another creature's and one that plays another character", () => {
    const others = [plays("harbor", { kind: "monster" }), plays("mark", { kind: "object" }), plays("guard", { kind: "npc", actor: { inline: actor() } }), npc("thorn", { actor: { ref: "thorn" } })];
    const state = table(WHOSE.dm, others);
    state.characters.thorn = character("thorn", { name: "Thorn", ownerIds: [] });
    assert.deepEqual(kinds(apply(state, party)), { harbor: "monster", mark: "object", guard: "npc", thorn: "npc" });
  });

  test("an NPC the DM picks for one of the party's stays, whoever plays it next", () => {
    let state = apply(table(WHOSE.dm, [npc("harbor")]), party);
    state = apply(state, { t: "token.update", tokenId: "harbor", patch: { kind: "npc" } });
    for (const op of [joins({ ownerIds: ["p1"] }), joins({ party: false }), joins({ ownerIds: ["p1", "p2"] }), joins({ name: "Kor" })]) {
      state = apply(state, op);
      assert.equal(state.tokens.harbor!.kind, "npc", JSON.stringify(op));
    }
  });

  test("one that hides its name keeps its number through joining, so players read no change, and has none once it shows its name", () => {
    const state = table(WHOSE.dm, [npc("hood", { nameHidden: true, publicName: "Hooded figure", met: 1, number: 2 })]);
    state.scenes.s1 = { ...state.scenes.s1!, numbers: { names: { "Hooded figure": [1, 2] } } };
    // Every player sees one of the party's through the fog, whatever its kind.
    const read = (s: RoomState) => ({ ...projectState(s, { memberId: "p2", role: "player" }, { sceneId: null }).tokens.hood!, aboveFog: true });
    assert.equal(read(state).number, 2);
    const joined = apply(state, joins({ ownerIds: ["p1"] }));
    assert.equal(joined.tokens.hood!.kind, "pc");
    assert.deepEqual(read(joined), read(state));
    const rename: Op = { t: "token.update", tokenId: "hood", patch: { name: "Kor" } };
    assert.deepEqual(canApply(rename, P1, joined, { canUseAsset: () => true }), { ok: true });
    assert.equal(rollsInitiative(joined, joined.tokens.hood!, "dm1"), true);
    const named = applyOp(joined, { t: "token.update", tokenId: "hood", patch: { nameHidden: false } }, DM, env(5));
    assert.ok(named.ok && named.inverse);
    assert.deepEqual([read(named.state).name, read(named.state).number], ["Harbor master", undefined]);
    const undone = apply(named.state, { t: "sys.restore", entries: named.inverse, from: "undo" } as Op);
    assert.deepEqual(read(undone), read(state));
  });

  test("a kind the DM picks stays, a token of the DM's own made since starts with none picked, and one leaves the party as it came", () => {
    let state = table(WHOSE.dm, []);
    const made = (id: string, kind: Token["kind"]): Op => ({ t: "token.create", token: { id, sceneId: "s1", kind, name: "Korvath", size: "medium", x: 1, y: 1, actor: { ref: "korvath" } } });
    const pick = (tokenId: string, kind: Token["kind"]): Op => ({ t: "token.update", tokenId, patch: { kind } });
    for (const op of [made("started", "npc"), made("picked", "npc"), pick("picked", "npc"), made("orc", "monster"), made("hero", "pc")]) state = apply(state, op);
    const first = { started: "npc", picked: "npc", orc: "monster", hero: "pc" };
    assert.deepEqual(kinds(state), first);
    for (const [op, started] of [[party, "pc"], [joins({ party: false }), "npc"], [joins({ ownerIds: ["p1"] }), "pc"]] as const) {
      state = apply(state, op);
      assert.deepEqual(kinds(state), { ...first, started }, JSON.stringify(op));
    }
    // A token of the party's starts as a player character, so an NPC made of it is the DM's pick.
    state = apply(state, made("ally", "npc"));
    for (const op of [joins({ ownerIds: [] }), party]) assert.equal((state = apply(state, op)).tokens.ally!.kind, "npc");
    assert.equal(apply(table(WHOSE.dm, []), made("old", "npc"), 73).tokens.old!.kindFollows, undefined);
  });

  test("the op's undo gives the kind back, and an op stored before version 74 leaves it", () => {
    const state = table(WHOSE.dm, [npc("harbor")]);
    const done = applyOp(state, party, DM, env(5));
    assert.ok(done.ok && done.inverse);
    const undone = apply(done.state, { t: "sys.restore", entries: done.inverse, from: "undo" } as Op);
    assert.deepEqual([undone.tokens.harbor!.kind, undone.characters.korvath!.party], ["npc", undefined]);
    assert.equal(apply(state, party, 73).tokens.harbor!.kind, "npc");
  });
});

describe('"Players see HP as" where it starts to count', () => {
  const seen = (state: RoomState, id = "harbor") => state.tokens[id]!.hpVisibility;
  const hide: Op = { t: "token.update", tokenId: "harbor", patch: { nameHidden: true } };
  const leaves: Op = { t: "character.update", characterId: "korvath", patch: { ownerIds: [] } };
  const covers: readonly Op[] = [hide, leaves];

  test("exact numbers and a bar become words as the name is hidden or the character leaves the party", () => {
    for (const hpVisibility of ["exact", "bar"] as const) {
      for (const op of covers) assert.equal(seen(apply(table(WHOSE.party, [plays("harbor", { hpVisibility })]), op)), "label", `${hpVisibility}, ${op.t}`);
      assert.equal(seen(apply(table({ ownerIds: [], party: true }, [plays("harbor", { hpVisibility })]), { t: "character.update", characterId: "korvath", patch: { party: false } })), "label", hpVisibility);
    }
  });

  test("words and hidden stay", () => {
    for (const hpVisibility of ["label", "hidden"] as const) {
      for (const op of covers) assert.equal(seen(apply(table(WHOSE.party, [plays("harbor", { hpVisibility })]), op)), hpVisibility, `${hpVisibility}, ${op.t}`);
    }
  });

  test("every open token of the character goes to words, on any scene, and one that hid its name keeps the DM's pick", () => {
    const state = apply(table(WHOSE.party, [plays("harbor"), plays("far", { sceneId: "s2", visibility: "dm" }), plays("hood", { nameHidden: true })]), leaves);
    assert.deepEqual([seen(state), seen(state, "far"), seen(state, "hood")], ["label", "label", "exact"]);
  });

  test("a setting that counted before stays the DM's pick: a plain creature's and one of the DM's own", () => {
    const goblin = token("harbor", { hpVisibility: "exact" });
    assert.equal(seen(apply(table({}, [goblin]), hide)), "exact");
    assert.equal(seen(apply(table(WHOSE.dm), hide)), "exact");
    assert.equal(seen(apply(apply(table(WHOSE.dm), hide), { t: "token.update", tokenId: "harbor", patch: { nameHidden: false } })), "exact");
  });

  test("the DM's pick after that stays, whatever else changes on the token", () => {
    let state = apply(table(WHOSE.party), hide);
    state = apply(state, { t: "token.update", tokenId: "harbor", patch: { hpVisibility: "exact" } });
    for (const op of [{ t: "token.update", tokenId: "harbor", patch: { publicName: "Hooded figure" } }, slain({ tokenId: "harbor" }), leaves] as Op[]) state = apply(state, op);
    assert.equal(seen(state), "exact");
  });

  test("a member's removal leaves the setting, as the character stays in the party", () => {
    assert.equal(seen(apply(table(WHOSE.party), { t: "sys.memberRemove", memberId: "p1" } as Op)), "exact");
  });

  test("the op's undo gives the setting back, and an op stored before version 74 leaves it", () => {
    for (const op of covers) {
      const state = table(WHOSE.party);
      const done = applyOp(state, op, DM, env(5));
      assert.ok(done.ok);
      assert.equal(seen(apply(done.state, { t: "sys.restore", entries: done.inverse!, from: "undo", deps: true } as Op)), "exact", op.t);
      assert.equal(seen(apply(state, op, 73)), "exact", `${op.t}, stored before`);
    }
  });

  test("no player of the character's reads less of it for that", () => {
    const state = apply(table(WHOSE.party), hide);
    assert.ok(projectState(state, P1, { sceneId: "s1" }).characters.korvath!.actor.hp);
  });
});
