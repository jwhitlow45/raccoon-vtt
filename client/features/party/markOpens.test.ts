import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, RoomState, Token } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import { apply, character, member, room, scene, token } from "#shared/testutil.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import type { Pending } from "../tokens/placement.ts";
import { markNames, markOpens, ownedApart, placingOpens } from "./markOpens.ts";

/*
 * What the DM is told before a character opens a floor to players
 * (docs/design/design-v1-prepared-party.md 3, 5 and 10): by name on the
 * players' scene, conditionally elsewhere, and nothing where nothing opens.
 */

/** Tower, from its Cellar to its Attic, with players starting on the Ground floor, and Camp, a scene of one floor. Thorn has no player and Bree is Ana's. */
function tower(over: (s: RoomState) => void = () => {}): RoomState {
  const state = room({
    scenes: {
      c: scene("c", { name: "Tower", floor: { of: "g", level: -1, name: "Cellar", height: 10 } }),
      g: scene("g", { name: "Tower", floor: { of: "g", level: 0, name: "Ground floor" } }),
      a: scene("a", { name: "Tower", floor: { of: "g", level: 1, name: "Attic", height: 10 } }),
      camp: scene("camp", { name: "Camp" }),
    },
    characters: { thorn: character("thorn", { name: "Thorn", ownerIds: [] }), bree: character("bree", { name: "Bree", ownerIds: ["p1"] }) },
  });
  state.meta = { ...state.meta, playerSceneId: "g" };
  state.openFloors = { g: { sceneId: "g", rev: 0 } };
  over(state);
  return state;
}

const stand = (id: string, sceneId: string, over: Partial<Token> = {}, who = "thorn") => token(id, { sceneId, kind: "pc", name: "Thorn", actor: { ref: who }, ...over });
const said = (state: RoomState, sceneId: string | null, over: Partial<Character> = {}) => markOpens(state, { ...state.characters.thorn!, ...over }, sceneId);

const IF_THERE = "Players are on Tower. If Thorn stands on a floor there they haven't reached, this opens it to them.";

describe("before a character is put in the party", () => {
  test("one unreached floor of the players' scene where it stands is named, from any floor of that scene", () => {
    const state = tower((s) => void (s.tokens.t1 = stand("t1", "a")));
    for (const at of ["a", "g", "c"]) assert.equal(said(state, at), "Players haven't reached Attic. Thorn stands there, so this opens it to them.", at);
  });

  test("copies on several are all named, top first", () => {
    const state = tower((s) => {
      s.tokens.t1 = stand("t1", "c");
      s.tokens.t2 = stand("t2", "a");
      s.tokens.t3 = stand("t3", "g");
    });
    assert.equal(said(state, "g"), "Thorn stands on floors players haven't reached: Attic, Cellar. This opens them.");
  });

  test("a hidden token opens nothing, and an object token of the character does", () => {
    assert.equal(said(tower((s) => void (s.tokens.t1 = stand("t1", "a", { visibility: "dm" }))), "a"), null);
    assert.match(said(tower((s) => void (s.tokens.t1 = stand("t1", "a", { kind: "object" }))), "a") ?? "", /^Players haven't reached Attic\./);
  });

  test("another creature there, or Thorn on a reached floor, warns of nothing", () => {
    assert.equal(said(tower((s) => void (s.tokens.g1 = token("g1", { sceneId: "a" }))), "g"), null);
    assert.equal(said(tower((s) => void (s.tokens.t1 = stand("t1", "g"))), "g"), null);
    const shown = tower((s) => {
      s.tokens.t1 = stand("t1", "a");
      s.openFloors = { ...s.openFloors, a: { sceneId: "a", rev: 0 } };
    });
    assert.equal(said(shown, "a"), null);
  });

  test("with another scene on the DM's screen, or none, the words are conditional while a floor is left to reach", () => {
    for (const at of ["camp", null]) assert.equal(said(tower(), at), IF_THERE);
    const all = tower((s) => void (s.openFloors = Object.fromEntries(["c", "g", "a"].map((id) => [id, { sceneId: id, rev: 0 }]))));
    for (const at of ["camp", "g", null]) assert.equal(said(all, at), null);
  });

  test("a players' scene of one floor, or none, has nothing left to open, and a floor of a scene the DM prepares in private opens nothing", () => {
    for (const playerSceneId of ["camp", null]) {
      const state = tower((s) => {
        s.meta = { ...s.meta, playerSceneId };
        s.tokens.t1 = stand("t1", "a");
      });
      for (const at of ["a", "camp"]) assert.equal(said(state, at), null, `${playerSceneId}, ${at}`);
    }
  });

  test("a character that counts already is told nothing, by its mark or by an owner, on the players' scene and off it", () => {
    const state = tower((s) => void (s.tokens.t1 = stand("t1", "a")));
    for (const at of ["a", "camp"]) {
      assert.equal(said(state, at, { party: true }), null, at);
      assert.equal(said(state, at, { ownerIds: ["p1"] }), null, at);
      // A DM's own id opens a floor as a player's does.
      assert.equal(said(state, at, { ownerIds: ["dm1"] }), null, at);
    }
  });

  test("another DM's move shows at once", () => {
    const before = tower((s) => void (s.tokens.t1 = stand("t1", "g")));
    assert.equal(said(before, "g"), null);
    const after = { ...before, tokens: { t1: stand("t1", "a") } };
    assert.match(said(after, "g") ?? "", /Attic/);
  });

  test("the floors named are the floors the mark opens", () => {
    const places = ["c", "g", "a", "camp"] as const;
    for (const [i, first] of places.entries()) {
      for (const second of places) {
        for (const visibility of ["all", "dm"] as const) {
          for (const kind of ["pc", "object"] as const) {
            const state = tower((s) => {
              s.tokens.t1 = stand("t1", first, { visibility, kind });
              s.tokens.t2 = stand("t2", second);
              if (i === 0) s.openFloors = { ...s.openFloors, a: { sceneId: "a", rev: 0 } };
            });
            const mark: Op = { t: "character.update", characterId: "thorn", patch: { party: true } };
            const after = apply(state, mark);
            const opened = floorsOf(state, "g").filter((f) => ownEntry(state.openFloors, f.id) === undefined && ownEntry(after.openFloors, f.id) !== undefined);
            const words = said(state, "g");
            const where = `${first} ${second} ${visibility} ${kind}`;
            assert.deepEqual(["Cellar", "Attic"].filter((name) => words?.includes(name)), opened.map((f) => f.floor!.name), where);
          }
        }
      }
    }
  });
});

const holds = (id: string, name: string): Pending => ({ kind: "character", characterId: id, name });
const batch = (what: string, party?: (view: RoomState) => readonly string[]): Pending => ({ kind: "batch", what, place: () => ({ placed: null, why: null }), preview: () => [], ...(party ? { party } : {}) });

describe("the name a character in the party goes by", () => {
  const names = (tokens: Partial<Token>[], over: Partial<Character> = {}) => {
    const state = tower((s) => tokens.forEach((t, i) => void (s.tokens[`t${i}`] = stand(`t${i}`, "g", t))));
    return markNames(state, { ...state.characters.thorn!, ...over });
  };

  test("is said where an open token of it goes by another, shown to players or not yet", () => {
    assert.equal(names([{ name: "Harbor master" }]), "Players then know Harbor master as Thorn.");
    assert.equal(names([{ name: "Harbor master", visibility: "dm" }]), "Players then know Harbor master as Thorn.");
    assert.equal(names([{ name: "Harbor master" }, { name: "Thorn" }, { name: "Harbor master" }]), "Players then know Harbor master as Thorn.");
    assert.equal(names([{ name: "Harbor master" }, { name: "Dock guard" }]), "Players then know Harbor master and Dock guard as Thorn.");
    assert.equal(names([{ name: "Harbor master" }, { name: "Dock guard" }, { name: "Smith" }]), "Players then know its tokens as Thorn.");
  });

  test("goes unsaid where nothing is read differently: the same name, a hidden name, another creature's, no token", () => {
    assert.equal(names([{ name: "Thorn" }]), null);
    assert.equal(names([{ name: "Harbor master", nameHidden: true }]), null, "which stays hidden");
    assert.equal(names([{ name: "Bree", actor: { ref: "bree" } }]), null);
    assert.equal(names([]), null);
  });

  test("goes unsaid for one that is the party's already, by its mark or by a member who owns it", () => {
    assert.equal(names([{ name: "Harbor master" }], { party: true }), null);
    const state = tower((s) => {
      s.members.p1 = member("p1");
      s.tokens.t0 = stand("t0", "g", { name: "Harbor master" }, "bree");
    });
    assert.equal(markNames(state, state.characters.bree!), null);
    delete state.members.p1;
    assert.equal(markNames(state, state.characters.bree!), "Players then know Harbor master as Bree.", "its last player left");
  });
});

describe("before Add token places one of the party", () => {
  const marked = (s: RoomState) => void (s.characters.thorn = { ...s.characters.thorn!, party: true });

  test("a marked character and a played one are told of the floor on screen", () => {
    const state = tower(marked);
    assert.equal(placingOpens(state, holds("thorn", "Thorn"), "a"), "Players haven't reached Attic. Placing Thorn here opens it to them.");
    assert.equal(placingOpens(state, holds("bree", "Bree"), "c"), "Players haven't reached Cellar. Placing Bree here opens it to them.");
  });

  test("several at once are told once, in the row's own words, while any of them counts", () => {
    const state = tower(marked);
    const both = batch("Thorn and Bree", () => ["thorn", "bree"]);
    assert.equal(placingOpens(state, both, "a"), "Players haven't reached Attic. Placing Thorn and Bree here opens it to them.");
    assert.match(placingOpens(tower(), both, "a") ?? "", /^Players haven't reached Attic/, "Bree counts though Thorn does not");
    assert.equal(placingOpens(tower(), batch("Thorn", () => ["thorn"]), "a"), null);
    assert.equal(placingOpens(state, batch("Thorn and Bree", () => []), "a"), null, "no one is left to place");
  });

  test("the batch is asked with the room as it is now", () => {
    const state = tower(marked);
    const left = batch("Thorn", (view) => Object.keys(view.characters).filter((id) => id === "thorn"));
    assert.notEqual(placingOpens(state, left, "a"), null);
    const { thorn: _thorn, ...rest } = state.characters;
    assert.equal(placingOpens({ ...state, characters: rest }, left, "a"), null);
  });

  test("an unmarked character no player plays, a monster, an encounter, a blank token and a character that is gone are told nothing", () => {
    const state = tower();
    const monster = { kind: "monster", monster: { name: "Goblin" }, count: 1, hidden: false } as unknown as Pending;
    for (const p of [holds("thorn", "Thorn"), monster, batch("Goblin ambush"), { kind: "blank", tokenKind: "pc" } as Pending, holds("mira", "Mira")]) assert.equal(placingOpens(state, p, "a"), null, p.kind);
  });

  test("a reached floor, a floor of a scene the DM prepares in private and no scene at all are told nothing", () => {
    const state = tower(marked);
    for (const at of ["g", "camp", null, "gone"]) assert.equal(placingOpens(state, holds("thorn", "Thorn"), at), null, `${at}`);
    assert.equal(placingOpens({ ...state, meta: { ...state.meta, playerSceneId: "camp" } }, holds("thorn", "Thorn"), "a"), null);
  });

  test("the line goes as another DM shows the floor to players or takes the mark off", () => {
    const state = tower(marked);
    assert.equal(placingOpens({ ...state, openFloors: { ...state.openFloors, a: { sceneId: "a", rev: 0 } } }, holds("thorn", "Thorn"), "a"), null);
    assert.equal(placingOpens(tower(), holds("thorn", "Thorn"), "a"), null);
  });
});

describe("whose sight In the party does not share", () => {
  const at = (over: Partial<Token>, perPlayer = true) =>
    tower((s) => {
      s.scenes.g!.vision = { on: true, light: "dark", ...(perPlayer ? { perPlayer: true as const } : {}) };
      s.tokens.t1 = token("t1", { sceneId: "g", actor: { ref: "thorn" }, ...over });
    });
  const apart = (view: RoomState) => ownedApart(view, view.characters.thorn!);

  test("a token a player owns on a Per player scene, until its own switch is on", () => {
    assert.equal(apart(at({ ownerIds: ["p1"] })), true);
    assert.equal(apart(at({ ownerIds: ["p1"], partyVision: true })), false);
    assert.equal(apart(at({ ownerIds: ["p1"] }, false)), false, "the whole party shares its sight there");
    for (const ownerIds of [[], ["dm1"], ["gone"]]) assert.equal(apart(at({ ownerIds })), false, ownerIds.join() || "nobody");
    assert.equal(apart(at({ ownerIds: ["p1"], actor: { ref: "bree" } })), false, "another character's");
  });
});
