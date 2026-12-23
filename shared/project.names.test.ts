import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { copyEffectId } from "./copyIds.ts";
import { keys } from "./keys.ts";
import { describeEvent, type LogNames } from "./logText.ts";
import type { Character, RoomState, Token, Viewer } from "./model.ts";
import { projectArchivedLog, projectEntity, projectEntityForOp, projectState, projectStateForOp, seatView, visibleAssetIds, type ProjectedCharacter } from "./project.ts";
import type { Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { actor, apply, character, chance, DM, diceLine, env, imageRef, P1, P2, randomState, rng, room, scene, token } from "./testutil.ts";
import { markWritable } from "./writable.ts";

/**
 * What a player who does not own a character reads of it (project.ts
 * projectCharacter): nothing of one of the DM's own, whose tokens are
 * creatures on the map (projectPlayerToken), and of one of the party's its
 * own name and picture, on every surface, since each device names a
 * character from this one copy.
 */

const TV: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const ANY = { sceneId: null };
const REAL = "Count Varo";
const FACE = "true-face";
/** An open token's own name and picture, neither the character's. */
const GUARD: Partial<Token> = { name: "Guard", image: imageRef("helmet") };

const open = (id: string, over: Partial<Token> = {}) => token(id, { kind: "npc", ...GUARD, x: 5, y: 5, actor: { ref: "varo" }, ...over });
const hiding = (id: string, over: Partial<Token> = {}) => open(id, { name: REAL, nameHidden: true, publicName: "Hooded figure", image: imageRef("cloak"), ...over });

const HURT = actor({ hp: { cur: 9, max: 30, temp: 0 }, effects: [{ id: "e1", key: "prone" }] });

/** Varo, played by `ownerIds`, on s1, the players' scene, with s2 beside it. */
function table(tokens: Token[], over: Partial<Character> = {}): RoomState {
  return room({
    characters: { varo: character("varo", { name: REAL, ownerIds: [], defaultImage: imageRef(FACE), actor: HURT, ...over }) },
    tokens: Object.fromEntries(tokens.map((t) => [t.id, t])),
  });
}

/** What the viewer's copy holds of Varo, by a snapshot and by a patch alike. */
function copyOf(state: RoomState, viewer: Viewer): ProjectedCharacter | undefined {
  const copy = projectState(state, viewer, ANY).characters.varo;
  assert.deepEqual(projectEntity(keys.character("varo"), state, viewer, ANY), copy ?? null, "a patch and a snapshot give the same copy");
  return copy;
}
/** What the viewer reads of Varo: its name and picture, and whether its HP, life and conditions too. */
function read(state: RoomState, viewer: Viewer): [name: string, picture: string | undefined, how: "whole" | "name alone"] | undefined {
  const copy = copyOf(state, viewer);
  if (!copy) return undefined;
  const image = copy.defaultImage;
  const alone = !("hp" in copy.actor) && !("hpLabel" in copy.actor) && copy.actor.effects.length === 0 && copy.actor.life === "alive";
  if (!alone) assert.equal(copy.actor.effects.length, 1);
  return [copy.name, image && "assetId" in image ? image.assetId : undefined, alone ? "name alone" : "whole"];
}
const WHOLE = [REAL, FACE, "whole"];
const NAME_ALONE = [REAL, FACE, "name alone"];

/** The room with each token of Varo a creature with that actor of its own, whose conditions have ids of their own too, and no Varo. */
function asCreatures(state: RoomState): RoomState {
  const its = state.characters.varo!.actor;
  const inline = (tokenId: string) => ({ ...its, effects: its.effects.map((e) => ({ ...e, id: copyEffectId(tokenId, e.id) })) });
  const tokens = Object.values(state.tokens).map((t): Token => ("ref" in t.actor && t.actor.ref === "varo" ? { ...t, kind: "npc", actor: { inline: inline(t.id) } } : t));
  return { ...state, characters: {}, tokens: Object.fromEntries(tokens.map((t) => [t.id, t])) };
}

describe("a character of the DM's own", () => {
  const fogged = table([open("a"), hiding("h")]);
  fogged.scenes.s1 = scene("s1", { fogEnabled: true });
  const dark = table([open("a"), hiding("h")]);
  dark.meta = { ...dark.meta, view: { ...dark.meta.view, blackout: true } };
  const rooms: Record<string, RoomState> = {
    "no token": table([]),
    "an open token in view": table([open("a")]),
    "one that hides its name in view": table([hiding("h")]),
    "both in view": table([open("a"), hiding("h")]),
    "one the DM hides": table([open("a", { visibility: "dm" })]),
    "one on another scene": table([hiding("h", { sceneId: "s2" })]),
    "both under fog": fogged,
    "both in a blackout": dark,
  };

  test("is in no other player's copy, wherever its tokens stand", () => {
    for (const [where, state] of Object.entries(rooms)) {
      for (const v of [P1, P2, TV]) {
        const what = `${where}, ${v.memberId}`;
        assert.equal(copyOf(state, v), undefined, what);
        const text = JSON.stringify(projectState(state, v, ANY));
        for (const secret of [REAL, FACE, "varo"]) assert.equal(text.includes(secret), false, `${what}: ${secret}`);
        assert.equal(visibleAssetIds(state, v, ANY).has(FACE), false, what);
      }
      assert.equal(projectState(state, DM, { sceneId: "s1" }).characters.varo, state.characters.varo, "the DM's is whole");
    }
  });

  test("its token reads as a creature with that actor of its own, at every HP setting and kind", () => {
    for (const [where, state] of Object.entries(rooms)) for (const v of [P1, TV]) assert.deepEqual(projectState(state, v, ANY), projectState(asCreatures(state), v, ANY), `${where}, ${v.memberId}`);
    for (const partyHp of [true, false]) {
      for (const hpVisibility of ["hidden", "label", "bar", "exact"] as const) {
        for (const kind of ["pc", "npc", "monster"] as const) {
          const state = table([open("a", { hpVisibility, kind }), hiding("h", { hpVisibility, kind })]);
          state.meta.settings.pcHpVisibleToParty = partyHp;
          const seen = projectState(state, P1, ANY);
          const twin = asCreatures(state);
          for (const t of Object.values(twin.tokens)) t.kind = kind === "pc" ? "npc" : kind;
          assert.deepEqual(seen, projectState(twin, P1, ANY), `${hpVisibility}, ${kind}, party HP ${partyHp}`);
          assert.equal("hp" in (seen.tokens.a!.actor as { inline: object }).inline, hpVisibility === "exact");
        }
      }
    }
  });

  test("whoever has a token of it reads its page, and nobody else does", () => {
    for (const where of [{}, { visibility: "dm" as const }, { sceneId: "s2" }]) {
      const lent = table([hiding("h", { ...where, ownerIds: ["p1"] })]);
      assert.deepEqual(read(lent, P1), WHOLE, "its borrower");
      assert.equal(read(lent, P2), undefined);
    }
    const two = table([open("a", { ownerIds: ["p1"] }), hiding("h")]);
    assert.deepEqual(read(two, P1), WHOLE);
    assert.deepEqual(projectState(two, P1, ANY).tokens.a!.actor, { ref: "varo" }, "their own token plays it");
    assert.equal("inline" in projectState(two, P1, ANY).tokens.h!.actor, true, "and the other reads as a creature to them too");
    assert.equal("inline" in projectState(two, P2, ANY).tokens.a!.actor, true);
    assert.equal(read(table([hiding("h", { ownerIds: ["dm1"] })]), P1), undefined, "a DM's own token plays for no player");
  });

  test("its token's flags are a creature's: the party's only where a player owns that token", () => {
    const flags = (state: RoomState, id: string) => [P1, P2].map((v) => projectState(state, v, ANY).tokens[id]!.party === true);
    const two = table([open("a", { ownerIds: ["p1"] }), open("b")]);
    assert.deepEqual([flags(two, "a"), flags(two, "b")], [[true, true], [false, false]]);
    assert.deepEqual(flags(asCreatures(two), "a"), [true, true]);
    assert.deepEqual(flags(table([hiding("h")], { party: true }), "h"), [false, false], "one of the party's that hides its name is a stranger");
    assert.deepEqual(flags(table([open("a")], { party: true }), "a"), [true, true]);
  });
});

describe("a character of the party's, by a player or by the mark", () => {
  const PARTYS: Record<string, Partial<Character>> = { "Bree's": { ownerIds: ["p2"] }, "marked": { party: true }, "a DM's own to play": { ownerIds: ["dm1"] } };

  test("reads by its own name and picture whatever its tokens show, and by those alone while one that hides its name is about", () => {
    const elsewhere = { sceneId: "s2" };
    const cases: [where: string, tokens: Token[], seen: unknown[]][] = [
      ["no token", [], WHOLE],
      ["an open token", [open("a")], WHOLE],
      ["one that hides its name, in sight", [hiding("h")], NAME_ALONE],
      ["one that hides its name, which the DM hides", [hiding("h", { visibility: "dm" })], WHOLE],
      ["one that hides its name, on another scene", [hiding("h", elsewhere)], WHOLE],
      ["an open one in sight of one that hides it", [open("a"), hiding("h")], WHOLE],
      ["an open one elsewhere", [open("a", elsewhere), hiding("h")], NAME_ALONE],
      ["an open one, and one elsewhere that hides it", [open("a"), hiding("h", elsewhere)], WHOLE],
      ["another creature's hidden name", [token("other", { nameHidden: true, publicName: "Hooded figure" })], WHOLE],
    ];
    for (const [where, tokens, seen] of cases) {
      for (const [whose, over] of Object.entries(PARTYS)) {
        const state = table(tokens, over);
        for (const v of [P1, TV]) {
          assert.deepEqual(read(state, v), seen, `${where}, ${whose}, ${v.memberId}`);
          assert.equal(copyOf(state, v)!.party, "party" in over ? true : undefined, "the mark");
        }
        if (whose === "Bree's") assert.deepEqual(read(state, P2), WHOLE, `${where}: Bree`);
      }
    }
  });

  test("its token that hides its name reads as a stranger with that actor of its own", () => {
    for (const [whose, over] of Object.entries(PARTYS)) {
      const state = table([hiding("h", { hpVisibility: "bar", kind: "pc" })], over);
      const seen = projectState(state, P1, ANY).tokens.h!;
      const twin = projectState(asCreatures(state), P1, ANY).tokens.h!;
      assert.deepEqual({ ...seen, aboveFog: false }, twin, whose);
      assert.equal(JSON.stringify(seen).includes(REAL), false);
    }
  });

  test("tokens an op is still writing are read afresh", () => {
    const state = table([open("a", { sceneId: "s2" })], { party: true });
    markWritable(state.tokens);
    assert.deepEqual(read(state, P1), WHOLE);
    state.tokens.h = hiding("h");
    assert.deepEqual(read(state, P1), NAME_ALONE);
  });

  test("a token record with no actor, as a stored op of version 40 can write, plays no character", () => {
    const move: Op = { t: "token.move", tokenId: "__proto__", x: 3, y: 3 };
    const moved = applyOp(table([hiding("h")], { party: true }), move, DM, { ...env(1), opVersion: 40 });
    assert.ok(moved.ok);
    assert.ok(Object.values(moved.state.tokens).some((t) => t.actor === undefined), "the room holds one");
    for (const v of [P1, TV]) assert.deepEqual(read(moved.state, v), NAME_ALONE, v.memberId);
    assert.equal(projectState(moved.state, DM, ANY).characters.varo!.name, REAL);
  });

  test("a blackout gives back no HP, life or condition", () => {
    const blackout = (tokens: Token[]) => {
      const state = table(tokens, { party: true });
      return { ...state, meta: { ...state.meta, view: { ...state.meta.view, blackout: true } } };
    };
    for (const v of [P1, TV]) {
      assert.deepEqual(read(blackout([hiding("h")]), v), NAME_ALONE, v.memberId);
      assert.deepEqual(read(blackout([open("a")]), v), WHOLE, v.memberId);
      assert.deepEqual(read(blackout([hiding("h", { sceneId: "s2" })]), v), WHOLE, v.memberId);
    }
  });

  test("per floor: one that hides its name counts on any floor of the players' scene", () => {
    const state = table([hiding("a", { sceneId: "up" })], { party: true });
    const floor = (level: number) => ({ of: "s1", level, name: `Floor ${level}`, height: 10 });
    state.scenes.s1 = scene("s1", { floor: floor(0) });
    state.scenes.up = scene("up", { floor: floor(1) });
    // A token of the party's opens its own floor (floors.ts), so the DM's hidden one alone leaves the floor unseen.
    const shut: RoomState = { ...state, tokens: { a: { ...state.tokens.a!, visibility: "dm" } } };
    for (const v of [P1, TV]) {
      assert.deepEqual(read(shut, v), WHOLE, v.memberId);
      assert.deepEqual(read(state, v), NAME_ALONE, v.memberId);
    }
  });
});

/** The room after each kind of line that names the creature, and with a row of the fight by its token and one by its page. */
function worked(start: RoomState): RoomState {
  const at = { tokenId: "h" };
  const ops: Op[] = [
    { t: "actor.hp", target: at, change: { kind: "damage", amount: 5 } },
    { t: "actor.hp", target: at, change: { kind: "heal", amount: 2 } },
    { t: "encounter.start", entries: [{ id: "row-h", tokenId: "h", characterId: "varo", value: 14, label: `${REAL}, the villain` }, { id: "row", characterId: "varo", value: 12, label: `${REAL}, the villain` }] },
    { t: "encounter.next" } as Op,
    { t: "actor.hp", target: at, change: { kind: "damage", amount: 40 } },
  ];
  const state = ops.reduce((s, op, i) => apply(s, op, DM, i + 1), start);
  const roll = diceLine("90:0", "x", [{ formula: "1d20", faces: [9], total: 9, label: "Stealth", characterId: "varo" }], { by: "dm1" });
  return { ...state, log: [...state.log, roll] };
}

describe("no copy a player gets holds the name or the picture of a character of the DM's own", () => {
  const lines = (state: RoomState, viewer: Viewer) => {
    const seen = projectState(state, viewer, ANY);
    const names: LogNames = { ...(seen as unknown as LogNames), viewer };
    return seen.log.flatMap((e) => (e.data ? [describeEvent(e.data, names, viewer.role === "dm")] : []));
  };

  test("HP, life, turn and roll lines, the fight's row, an archive page and the files they may fetch", () => {
    for (const [make, name] of [[hiding, "Hooded figure"], [open, "Guard"]] as const) {
      const there = worked(table([make("h")]));
      for (const seenThere of [true, false]) {
        const state = seenThere ? there : apply(there, { t: "token.update", tokenId: "h", patch: { visibility: "dm" } }, DM, 60);
        for (const v of [P1, TV]) {
          const seen = projectState(state, v, ANY);
          assert.equal(JSON.stringify(seen).includes(REAL), false, `${name}, ${v.memberId}`);
          assert.equal(visibleAssetIds(state, v, ANY).has(FACE), false, `${name}, ${v.memberId}'s files`);
          assert.deepEqual(seen.encounter?.entries.map((e) => [e.id, e.tokenId, e.characterId, e.label]), seenThere ? [["row-h", "h", undefined, undefined]] : [], "the row by the token alone, and none by the page");
          assert.equal(JSON.stringify(projectArchivedLog(state, state.log, v, ANY)).includes(REAL), false, "an archive page");
        }
        const said = lines(state, P1);
        for (const kind of [/takes|applied/, /regains|healed/, /turn/]) assert.equal(said.some((l) => kind.test(l) && l.includes(name)), seenThere, `${name}: ${kind} in ${JSON.stringify(said)}`);
        assert.equal(said.some((l) => l.includes("Stealth")), false, "a roll that names the page alone is the DM's");
        assert.equal(projectState(state, DM, { sceneId: "s1" }).encounter?.entries[0]?.label, `${REAL}, the villain`);
      }
    }
  });

  test("a row by a token keeps the DM's label from players too", () => {
    const state = apply(table([hiding("h")]), { t: "encounter.start", entries: [{ id: "row", tokenId: "h", value: 12, label: REAL }] }, DM, 1);
    assert.deepEqual([P1, DM].map((v) => projectState(state, v, { sceneId: "s1" }).encounter?.entries[0]?.label), [undefined, REAL]);
  });

  test("a stored line follows a name hidden or shown since", () => {
    const start = worked(table([hiding("h", { nameHidden: false })]));
    const hid = apply(start, { t: "token.update", tokenId: "h", patch: { nameHidden: true } }, DM, 50);
    assert.ok(lines(start, P1).some((l) => l.includes(REAL)), "the open token's own name");
    assert.equal(lines(hid, P1).some((l) => l.includes(REAL)), false);
    assert.ok(lines(apply(hid, { t: "token.update", tokenId: "h", patch: { nameHidden: false } }, DM, 51), P1).some((l) => l.includes(REAL)));
  });

  test("random rooms: who holds a character, and how much of it", () => {
    const seen = { none: 0, own: 0, whole: 0, alone: 0 };
    for (let seed = 1; seed <= 800; seed++) {
      const r = rng(seed);
      const state = randomState(r);
      // Half the characters have no player, a third of those are in the party, and a third of the tokens that play one hide its name.
      const unplayed = new Set(Object.keys(state.characters).filter(() => chance(r, 0.5)));
      for (const id of unplayed) state.characters[id] = { ...state.characters[id]!, ownerIds: [], ...(chance(r, 1 / 3) ? { party: true } : {}) };
      for (const t of Object.values(state.tokens)) {
        if (!("ref" in t.actor)) continue;
        state.tokens[t.id] = { ...t, nameHidden: chance(r, 1 / 3), ...(unplayed.has(t.actor.ref) && chance(r, 0.8) ? { ownerIds: [] } : {}) };
      }
      for (const viewer of [P1, P2, TV]) {
        const view = projectState(state, viewer, ANY);
        for (const c of Object.values(state.characters)) {
          const what = `seed ${seed}, ${viewer.memberId}, ${c.id}`;
          const all = Object.values(state.tokens).filter((t) => "ref" in t.actor && t.actor.ref === c.id);
          const copy = view.characters[c.id];
          if ([c, ...all].some((x) => x.ownerIds.includes(viewer.memberId))) seen.own++;
          else if (!c.party && !c.ownerIds.some((id) => state.members[id])) {
            seen.none++;
            assert.equal(copy, undefined, what);
            for (const t of all) if (view.tokens[t.id]) assert.ok("inline" in view.tokens[t.id]!.actor, what);
            continue;
          } else {
            const about = all.some((t) => t.nameHidden && t.visibility === "all" && t.sceneId === state.meta.playerSceneId);
            const alone = about && !all.some((t) => !t.nameHidden && view.tokens[t.id]);
            seen[alone ? "alone" : "whole"]++;
            assert.equal("hp" in copy!.actor || "hpLabel" in copy!.actor, !alone, what);
          }
          assert.deepEqual([copy!.name, copy!.defaultImage], [c.name, c.defaultImage], what);
        }
      }
    }
    for (const [kind, n] of Object.entries(seen)) assert.ok(n >= 25, `${kind}: ${n}`);
  });
});

describe("what an op stores or decides by reads (Ctx forOp)", () => {
  const at = (state: RoomState) => apply(state, { t: "encounter.start", entries: [{ id: "row", characterId: "varo", value: 12, label: "The villain" }] }, DM, 1);

  test("a character of the DM's own, before change format 74 by its own name, and from it as the copy a device holds", () => {
    const state = at(table([hiding("h")]));
    for (const env of [{ opVersion: 71 }, { opVersion: 72 }, { opVersion: 73 }, { opVersion: 74 }, {}]) {
      const what = `at ${env.opVersion ?? "live"}`;
      const copies = [projectStateForOp(state, P1, ANY, env).characters.varo, projectEntityForOp(keys.character("varo"), state, P1, ANY, env), seatView(state, "p1", env).copy("character", "varo")];
      for (const c of copies as (Character | null | undefined)[]) assert.deepEqual(c ? [c.name, c.defaultImage] : null, (env.opVersion ?? 74) < 74 ? [REAL, imageRef(FACE)] : null, what);
    }
  });

  test("its row's label, which no device's copy has", () => {
    const state = at(table([hiding("h")], { party: true }));
    for (const env of [{ opVersion: 71 }, { opVersion: 74 }, {}]) assert.equal(projectStateForOp(state, P1, ANY, env).encounter?.entries[0]?.label, "The villain", `at ${env.opVersion ?? "live"}`);
    assert.equal(projectState(state, P1, ANY).encounter?.entries[0]?.label, undefined);
    assert.deepEqual(seatView(state, "p1").copy("character", "varo"), copyOf(state, P1), "a player's counted copy is the one they hold");
  });
});
