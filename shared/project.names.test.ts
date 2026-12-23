import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keys } from "./keys.ts";
import { describeEvent, type LogNames } from "./logText.ts";
import type { Character, RoomState, Token, Viewer } from "./model.ts";
import { labelText, labelParts } from "./numbering.ts";
import { projectArchivedLog, projectEntity, projectEntityForOp, projectState, projectStateForOp, seatView, visibleAssetIds, type ProjectedCharacter } from "./project.ts";
import type { Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { apply, character, chance, DM, diceLine, env, imageRef, numbered, P1, P2, randomState, reveal, rng, room, scene, token } from "./testutil.ts";
import { markWritable } from "./writable.ts";

/**
 * The name and picture of a character for a player who does not own it
 * (project.ts shownCharacter): what its tokens in their view show them, on
 * every surface, since each device names a character from this one copy.
 */

const TV: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const ANY = { sceneId: null };
const REAL = "Count Varo";
const FACE = "true-face";

const open = (id: string, over: Partial<Token> = {}) => token(id, { kind: "npc", name: REAL, x: 5, y: 5, actor: { ref: "varo" }, image: imageRef(FACE), ...over });
const hiding = (id: string, over: Partial<Token> = {}) => open(id, { nameHidden: true, publicName: "Hooded figure", image: imageRef("cloak"), ...over });

/** Varo, played by `ownerIds`, on s1, the players' scene, with s2 beside it. */
function table(tokens: Token[], ownerIds: string[] = []): RoomState {
  return room({
    characters: { varo: character("varo", { name: REAL, ownerIds, defaultImage: imageRef(FACE) }) },
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
  });
}

const copyOf = (state: RoomState, viewer: Viewer) => projectState(state, viewer, ANY).characters.varo as ProjectedCharacter;
/** What the viewer reads of Varo, by a snapshot and by a patch alike. */
function read(state: RoomState, viewer: Viewer): [name: string, picture: string | undefined] {
  const copy = copyOf(state, viewer);
  assert.deepEqual(projectEntity(keys.character("varo"), state, viewer, ANY), copy, "a patch and a snapshot give the same copy");
  const image = copy.defaultImage;
  return [copy.name, image && "assetId" in image ? image.assetId : undefined];
}
const OWN = [REAL, FACE];
const SHOWN = ["Hooded figure", "cloak"];
const UNKNOWN = ["Unknown creature", undefined];
/** An open token's own name and picture, neither the character's. */
const GUARD: Partial<Token> = { name: "Guard", image: imageRef("helmet") };

describe("a character reads by what its tokens show a player who does not own it", () => {
  test("a token in view that hides its name gives its shown name and picture, to a table display too", () => {
    for (const v of [P1, P2, TV]) assert.deepEqual(read(table([hiding("h")]), v), SHOWN, v.memberId);
    const unnamed = table([hiding("h", { publicName: undefined })]);
    assert.deepEqual(read(unnamed, P1), ["Unknown creature", "cloak"]);
    const bare = hiding("h");
    delete bare.image;
    assert.equal("defaultImage" in copyOf(table([bare]), P1), false, "a token with no picture gives none");
  });

  test("the table's number goes with it, as on the board", () => {
    const state = numbered(table([hiding("h", { publicName: undefined, number: 2 }), token("other", { name: "Ghoul", nameHidden: true, number: 1 })]));
    const board = projectState(state, P1, ANY).tokens.h!;
    assert.equal(labelText(labelParts(null, board as Token, "own")), "Unknown creature 2");
    assert.equal(read(state, P1)[0], "Unknown creature 2");
  });

  test("with none in view, a token that hides its name leaves an unknown creature and no picture", () => {
    const fogged = table([hiding("h")]);
    fogged.scenes.s1 = scene("s1", { fogEnabled: true });
    const dark = table([hiding("h")]);
    dark.meta = { ...dark.meta, view: { ...dark.meta.view, blackout: true } };
    const away: Record<string, RoomState> = { "hidden from players": table([hiding("h", { visibility: "dm" })]), "under fog": fogged, "on another scene": table([hiding("h", { sceneId: "s2" })]), "in a blackout": dark };
    for (const [where, state] of Object.entries(away)) {
      for (const v of [P1, TV]) assert.deepEqual(read(state, v), UNKNOWN, `${where}, ${v.memberId}`);
      assert.equal("defaultImage" in copyOf(state, P1), false, where);
    }
    reveal(fogged, "s1", { x: 0, y: 0, w: 10, h: 10 });
    assert.deepEqual(read(fogged, P1), SHOWN, "the fog lifted");
  });

  test("no token, or none in view and no hidden name, leaves it the character's own", () => {
    for (const owners of [[], ["p2"]]) {
      assert.deepEqual(read(table([], owners), P1), OWN);
      assert.deepEqual(read(table([open("a", { visibility: "dm", ...GUARD })], owners), P1), OWN);
      assert.deepEqual(read(table([token("other", { nameHidden: true, publicName: "Hooded figure" })], owners), P1), OWN, "another creature's hidden name");
    }
  });

  test("an open token in view names a character no player plays, by its name, number and picture, and leaves a player's its own", () => {
    const guard = table([open("a", { ...GUARD, publicName: "Hooded figure" })]);
    for (const v of [P1, TV]) assert.deepEqual(read(guard, v), ["Guard", "helmet"], v.memberId);
    assert.deepEqual(read(numbered(table([open("a", { ...GUARD, number: 3 })])), P1), ["Guard 3", "helmet"]);
    const [b, a] = [open("b", GUARD), open("a", { name: "Sentry", image: imageRef("spear") })];
    assert.deepEqual(read(table([b, a]), P1), ["Sentry", "spear"], "the first by id");
    assert.deepEqual(read(table([b, { ...a, visibility: "dm" }]), P1), ["Guard", "helmet"], "in view");
    // Played by its owner, or by whoever owns a token of it, one out of view included. A DM's ownership plays for no player.
    assert.deepEqual(read(table([open("a", GUARD)], ["p2"]), P1), OWN, "Bree's character");
    assert.deepEqual(read(table([open("a", { ...GUARD, ownerIds: ["p2"] })]), P1), OWN, "Bree's token");
    assert.deepEqual(read(table([open("a", GUARD), open("b", { sceneId: "s2", ownerIds: ["p2"] })]), P1), OWN, "Bree's token elsewhere");
    assert.deepEqual(read(table([open("a", { ...GUARD, ownerIds: ["dm1"] })], ["dm1"]), P1), ["Guard", "helmet"], "the DM's own");
  });

  test("a character in the party that no player plays reads as one a player plays, and a disguise still wins", () => {
    const elsewhere = { sceneId: "s2" };
    const cases: [where: string, tokens: Token[], seen: (string | undefined)[]][] = [
      ["an open token", [open("a", GUARD)], OWN],
      ["one that hides its name, in sight", [hiding("h")], SHOWN],
      ["one that hides its name, Hidden", [hiding("h", { visibility: "dm" })], UNKNOWN],
      ["one that hides its name, on another scene", [hiding("h", elsewhere)], UNKNOWN],
      ["an open one in sight of one that hides it", [open("a", GUARD), hiding("h")], SHOWN],
      ["an open one, and one elsewhere that hides it", [open("a", GUARD), hiding("h", elsewhere)], OWN],
      ["no token", [], OWN],
    ];
    for (const [where, tokens, seen] of cases) {
      const marked = table(tokens);
      marked.characters.varo = { ...marked.characters.varo!, party: true };
      for (const v of [P1, TV]) {
        assert.deepEqual(read(marked, v), seen, `${where}, ${v.memberId}`);
        const { party, ...copy } = copyOf(marked, v);
        assert.equal(party, true);
        assert.deepEqual(copy, copyOf(table(tokens, ["p2"]), v), `${where}, ${v.memberId}: Bree's character's copy`);
      }
    }
  });

  test("a new name on the page alone leaves an open token's name standing for players while it is in view", () => {
    const renamed = apply(table([open("a")]), { t: "character.update", characterId: "varo", patch: { name: "Baron Varo" } }, DM, 1);
    assert.equal(renamed.tokens.a!.name, REAL, "the token keeps the name it was placed with");
    assert.equal(read(renamed, P1)[0], REAL);
    assert.equal(read(apply(renamed, { t: "token.update", tokenId: "a", patch: { visibility: "dm" } }, DM, 2), P1)[0], "Baron Varo", "out of view");
  });

  test("one open token and one that hides its name", () => {
    for (const [owners, seen] of [[[], ["Guard", "helmet"]], [["p2"], OWN]] as const) {
      const read1 = (...tokens: Token[]) => read(table(tokens, [...owners]), P1);
      assert.deepEqual(read1(open("a", GUARD), hiding("h")), SHOWN, "both in view");
      assert.deepEqual(read1(open("a", GUARD), hiding("h", { sceneId: "s2" })), seen, "the open one in view");
      assert.deepEqual(read1(open("a", { ...GUARD, sceneId: "s2" }), hiding("h")), SHOWN, "the other in view");
      assert.deepEqual(read1(open("a", { ...GUARD, sceneId: "s2" }), hiding("h", { sceneId: "s2" })), UNKNOWN, "neither in view");
    }
  });

  test("of two that hide its name, the first by id in view, however the room holds them", () => {
    const [a, b] = [hiding("a", { publicName: "Beggar", image: imageRef("rags") }), hiding("b")];
    for (const order of [[a, b], [b, a]]) assert.deepEqual(read(table(order), P1), ["Beggar", "rags"]);
    assert.deepEqual(read(table([{ ...a, visibility: "dm" }, b]), P1), SHOWN);
  });

  test("tokens an op is still writing are read afresh", () => {
    const state = table([open("a")]);
    markWritable(state.tokens);
    assert.deepEqual(read(state, P1), OWN);
    state.tokens.h = hiding("h");
    assert.deepEqual(read(state, P1), SHOWN);
  });

  test("a token record with no actor, as a stored op of version 40 can write, plays no character", () => {
    const move: Op = { t: "token.move", tokenId: "__proto__", x: 3, y: 3 };
    const moved = applyOp(table([hiding("h")]), move, DM, { ...env(1), opVersion: 40 });
    assert.ok(moved.ok);
    assert.ok(Object.values(moved.state.tokens).some((t) => t.actor === undefined), "the room holds one");
    for (const v of [P1, TV]) assert.deepEqual(read(moved.state, v), SHOWN, v.memberId);
    assert.equal(projectState(moved.state, DM, ANY).characters.varo!.name, REAL);
  });

  test("whoever plays it, and the DM, read its own", () => {
    for (const where of [{}, { visibility: "dm" as const }, { sceneId: "s2" }]) {
      const owned = table([hiding("h", where)], ["p1"]);
      assert.deepEqual([read(owned, P1), read(owned, P2)[0]], [OWN, "sceneId" in where || "visibility" in where ? "Unknown creature" : "Hooded figure"]);
      assert.equal(projectState(owned, DM, { sceneId: "s1" }).characters.varo, owned.characters.varo, "the DM's is whole");
      const lent = table([hiding("h", { ...where, ownerIds: ["p1"] })]);
      assert.deepEqual(read(lent, P1), OWN, "a player who owns only its token");
    }
    assert.deepEqual(read(table([open("a", { ownerIds: ["p1"] }), hiding("h")]), P1), OWN, "a player who owns another token of it");
    assert.deepEqual(read(table([hiding("h", { ownerIds: ["dm1"] })]), P1), SHOWN, "a DM's own token plays for no player");
  });

  test("per floor, by the tokens of the floors they hold", () => {
    const state = table([hiding("a", { sceneId: "up", publicName: "Beggar", image: imageRef("rags") }), hiding("b")]);
    const floor = (level: number) => ({ of: "s1", level, name: `Floor ${level}`, height: 10 });
    state.scenes.s1 = scene("s1", { floor: floor(0) });
    state.scenes.up = scene("up", { floor: floor(1) });
    assert.equal(projectState(state, P1, ANY).tokens.a, undefined, "no one has reached the Upper floor");
    assert.deepEqual(read(state, P1), SHOWN);
    // Once players have reached the Upper floor, everyone holds both.
    const reached: RoomState = { ...state, openFloors: { up: { sceneId: "up", rev: 1 } } };
    for (const v of [P1, TV]) {
      assert.deepEqual(["a", "b"].map((id) => projectState(reached, v, ANY).tokens[id] !== undefined), [true, true], `${v.memberId} holds both floors`);
      assert.deepEqual(read(reached, v), ["Beggar", "rags"], "the first by id across them");
    }
  });
});

/** The room after each kind of line that names the creature, and with a row of the fight by its character. */
function worked(start: RoomState): RoomState {
  const at = { tokenId: "h" };
  const ops: Op[] = [
    { t: "actor.hp", target: at, change: { kind: "damage", amount: 5 } },
    { t: "actor.hp", target: at, change: { kind: "heal", amount: 2 } },
    { t: "encounter.start", entries: [{ id: "row", characterId: "varo", value: 12, label: `${REAL}, the villain` }] },
    { t: "encounter.next" } as Op,
    { t: "actor.hp", target: at, change: { kind: "damage", amount: 40 } },
  ];
  const state = ops.reduce((s, op, i) => apply(s, op, DM, i + 1), start);
  const roll = diceLine("90:0", "x", [{ formula: "1d20", faces: [9], total: 9, label: "Stealth", characterId: "varo" }], { by: "dm1" });
  return { ...state, log: [...state.log, roll] };
}

describe("no copy a player gets holds the name or the picture its token hides", () => {
  const lines = (state: RoomState, viewer: Viewer) => {
    const seen = projectState(state, viewer, ANY);
    const names: LogNames = { ...(seen as unknown as LogNames), viewer };
    return seen.log.flatMap((e) => (e.data ? [describeEvent(e.data, names, viewer.role === "dm")] : []));
  };

  test("HP, life, turn and roll lines, the fight's row, an archive page and the files they may fetch", () => {
    for (const [where, name] of [[{}, "Hooded figure"], [{ visibility: "dm" as const }, "Unknown creature"]] as const) {
      const state = worked(table([hiding("h", where)]));
      for (const v of [P1, TV]) {
        const seen = projectState(state, v, ANY);
        assert.equal(JSON.stringify(seen).includes(REAL), false, `${name}, ${v.memberId}`);
        assert.equal(visibleAssetIds(state, v, ANY).has(FACE), false, `${name}, ${v.memberId}'s files`);
        assert.deepEqual(seen.encounter?.entries.map((e) => [e.characterId, e.label]), [["varo", undefined]], "the row, without the DM's label");
        assert.equal(JSON.stringify(projectArchivedLog(state, state.log, v, ANY)).includes(REAL), false, "an archive page");
      }
      const said = lines(state, P1);
      // Damage and healing go by the token, so a player reads them only where they see it. A roll from the page of a character of the DM's own is the DM's.
      const seen = name === "Hooded figure";
      for (const [kind, reads] of [[/takes|applied/, seen], [/regains|healed/, seen], [/turn/, true], [/Stealth/, false]] as const) assert.equal(said.some((l) => kind.test(l) && l.includes(name)), reads, `${name}: ${kind} in ${JSON.stringify(said)}`);
      assert.ok(lines(state, DM).every((l) => !l.includes(name)) && lines(state, DM).some((l) => l.includes(REAL)), "the DM reads its own name");
      assert.equal(projectState(state, DM, { sceneId: "s1" }).encounter?.entries[0]?.label, `${REAL}, the villain`);
    }
  });

  test("a row by a token keeps the DM's label from players too", () => {
    const state = apply(table([hiding("h")]), { t: "encounter.start", entries: [{ id: "row", tokenId: "h", value: 12, label: REAL }] }, DM, 1);
    assert.deepEqual([P1, DM].map((v) => projectState(state, v, { sceneId: "s1" }).encounter?.entries[0]?.label), [undefined, REAL]);
  });

  test("a stored line follows a name hidden or shown since", () => {
    const start = worked(table([hiding("h", { nameHidden: false })]));
    const hid = apply(start, { t: "token.update", tokenId: "h", patch: { nameHidden: true } }, DM, 50);
    assert.ok(lines(start, P1).some((l) => l.includes(REAL)));
    assert.equal(lines(hid, P1).some((l) => l.includes(REAL)), false);
    assert.ok(lines(apply(hid, { t: "token.update", tokenId: "h", patch: { nameHidden: false } }, DM, 51), P1).some((l) => l.includes(REAL)));
  });

  test("random rooms: the copy agrees with the player's own board", () => {
    const seen = { shown: 0, open: 0, own: 0, unknown: 0 };
    for (let seed = 1; seed <= 800; seed++) {
      const r = rng(seed);
      const state = randomState(r);
      // Half the characters have no player, a third of those are in the party, and a third of the tokens that play one hide its name.
      const unplayed = new Set(Object.keys(state.characters).filter(() => chance(r, 0.5)));
      for (const id of unplayed) state.characters[id] = { ...state.characters[id]!, ownerIds: [], ...(chance(r, 1 / 3) ? { party: true } : {}) };
      for (const t of Object.values(state.tokens)) {
        if (!("ref" in t.actor)) continue;
        state.tokens[t.id] = { ...t, nameHidden: chance(r, 1 / 3), ...(unplayed.has(t.actor.ref) ? { ownerIds: [] } : {}) };
      }
      for (const viewer of [P1, P2, TV]) {
        const view = projectState(state, viewer, ANY);
        for (const c of Object.values(state.characters)) {
          const all = Object.values(state.tokens).filter((t) => "ref" in t.actor && t.actor.ref === c.id);
          const copy = view.characters[c.id] as Character;
          const got = [copy.name, copy.defaultImage];
          const what = `seed ${seed}, ${viewer.memberId}, ${c.id}`;
          const board = all.filter((t) => view.tokens[t.id]).sort((a, b) => (a.id < b.id ? -1 : 1));
          const owners = [c, ...all].flatMap((x) => x.ownerIds);
          const hidden = board.find((t) => t.nameHidden);
          const first = hidden ?? (c.party || owners.some((id) => state.members[id]?.kind === "player") ? undefined : board[0]);
          if (owners.includes(viewer.memberId) || (!first && (board.length > 0 || !all.some((t) => t.nameHidden)))) {
            seen.own++;
            assert.deepEqual(got, [c.name, c.defaultImage], what);
          } else if (first) {
            seen[hidden ? "shown" : "open"]++;
            assert.deepEqual(got, [labelText(labelParts(null, view.tokens[first.id] as Token, "own")), first.image], what);
          } else {
            seen.unknown++;
            assert.deepEqual(got, ["Unknown creature", undefined], what);
          }
        }
      }
    }
    for (const [kind, n] of Object.entries(seen)) assert.ok(n >= 50, `${kind}: ${n}`);
  });
});

describe("what an op stores or decides by reads the character's own name (Ctx forOp)", () => {
  test("the projections of a stored op, at every change format, beside the copy a device holds", () => {
    const state = apply(table([hiding("h")]), { t: "encounter.start", entries: [{ id: "row", characterId: "varo", value: 12, label: "The villain" }] }, DM, 1);
    const name = (c: unknown) => [(c as Character).name, (c as Character).defaultImage];
    const own = [REAL, imageRef(FACE)];
    for (const env of [{ opVersion: 71 }, { opVersion: 72 }, { opVersion: 73 }, { opVersion: 74 }, {}]) {
      const what = `at ${env.opVersion ?? "live"}`;
      assert.deepEqual(name(projectStateForOp(state, P1, ANY, env).characters.varo), own, `projectStateForOp ${what}`);
      assert.deepEqual(name(projectEntityForOp(keys.character("varo"), state, P1, ANY, env)), own, `projectEntityForOp ${what}`);
      assert.deepEqual(name(seatView(state, "p1", env).copy("character", "varo")), own, `a reducer's seatView ${what}`);
      assert.equal(projectStateForOp(state, P1, ANY, env).encounter?.entries[0]?.label, "The villain", `its row's label ${what}`);
    }
    assert.equal(projectState(state, P1, ANY).encounter?.entries[0]?.label, undefined, "a device's copy has no label");
    assert.deepEqual(seatView(state, "p1").copy("character", "varo"), copyOf(state, P1), "a player's counted copy is the one they hold");
  });
});
