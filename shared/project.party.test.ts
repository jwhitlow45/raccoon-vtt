import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTIC, GROUND, UPPER, thornToken, tower } from "./floorLinksTestutil.ts";
import type { MemberId, RoomState, Viewer } from "./model.ts";
import { initiativeHidden, isPartyMember, projectState } from "./project.ts";
import { heldFloors } from "./rules/floors.ts";
import { DM, P1, P2, actor, apply, character, room, scene, token } from "./testutil.ts";

/*
 * What players and the table display receive of a character the DM put in
 * the party before a player plays it (docs/design/design-v1-prepared-party.md 5
 * and 6), each reader with the mark and without it, and what stays a played
 * character's alone.
 */

/** A table display's viewer: a player who owns nothing (docs/design/design-v1-dm-tools.md 3.1). */
const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const VIEWERS = [P1, P2, DISPLAY];

/** A dark scene under fog, with Thorn and its torch, its owl beside it and a goblin far off. */
function cave(over: { party?: boolean; ownerIds?: MemberId[] } = {}): RoomState {
  const state = room({ scenes: { s1: scene("s1", { bounds: { w: 40, h: 20 }, fogEnabled: true, vision: { on: true, light: "dark" } }) } });
  const ownerIds = over.ownerIds ?? [];
  state.characters.c = character("c", { name: "Thorn", ownerIds, actor: actor({ dmNotes: "The heir.", speeds: { walk: 30 } }), ...(over.party === false ? {} : { party: true }) });
  state.tokens.thorn = token("thorn", { name: "Thorn", kind: "pc", x: 5, y: 5, actor: { ref: "c" }, light: { bright: 10, dim: 10 } });
  state.tokens.owl = token("owl", { name: "Owl", kind: "npc", x: 30, y: 5, ownerIds, companion: { of: "c", turn: "own" } });
  state.tokens.gob = token("gob", { name: "Goblin", x: 30, y: 15 });
  return state;
}

const viewOf = (state: RoomState, viewer: Viewer) => projectState(state, viewer, { sceneId: null });

describe("a character the DM put in the party, on players' screens", () => {
  test("its token is shown above the fog as the party's, and its torchlight with it", () => {
    const [marked, plain] = [cave(), cave({ party: false })];
    assert.equal(isPartyMember(marked, marked.tokens.thorn!), true);
    assert.equal(isPartyMember(plain, plain.tokens.thorn!), false);
    for (const viewer of VIEWERS) {
      const view = viewOf(marked, viewer);
      assert.deepEqual([view.tokens.thorn?.party, view.tokens.thorn?.aboveFog], [true, true], viewer.memberId);
      assert.ok(Object.keys(view.sight ?? {}).length > 0, "they see by it");
      assert.equal(view.tokens.gob, undefined, "and nothing it does not see");
      const without = viewOf(plain, viewer);
      assert.equal(without.tokens.thorn, undefined);
      assert.deepEqual(without.sight ?? {}, {});
    }
  });

  test("Hidden or behind a blackout it is not shown, and lends nothing", () => {
    const hidden = cave();
    hidden.tokens.thorn = { ...hidden.tokens.thorn!, visibility: "dm" };
    const dark = cave();
    dark.meta.view = { ...dark.meta.view, blackout: true };
    for (const state of [hidden, dark]) {
      for (const viewer of VIEWERS) {
        const view = viewOf(state, viewer);
        assert.equal(view.tokens.thorn, undefined);
        assert.deepEqual(view.sight ?? {}, {});
      }
    }
  });

  test("players get the character with the mark as they get one a member plays, and not at all without it", () => {
    for (const viewer of VIEWERS) {
      const { party, ...marked } = viewOf(cave(), viewer).characters.c!;
      assert.equal(party, true);
      assert.equal(viewOf(cave({ party: false }), viewer).characters.c, undefined);
      assert.deepEqual(marked, viewOf(cave({ party: false, ownerIds: ["dm1"] }), viewer).characters.c!);
      assert.equal("ownerIds" in marked, false);
      assert.equal(JSON.stringify(viewOf(cave(), viewer)).includes("The heir."), false);
    }
    assert.equal(viewOf(cave({ ownerIds: ["p1"] }), P1).characters.c!.party, true, "its player's copy too");
    // A DM who owns it reads their own copy of the token as a player would, and no player plays it.
    assert.equal(viewOf(cave({ ownerIds: ["dm1"] }), { memberId: "dm1", role: "player" }).tokens.thorn!.party, true);
    assert.equal(projectState(cave(), DM, { sceneId: "s1" }).characters.c!.party, true);
  });

  test("it reads by its own name beside an open token the DM calls something else, as a played one does, and unmarked it is that token alone", () => {
    const called = (over: Parameters<typeof cave>[0]) => {
      const state = cave(over);
      state.scenes.s1 = scene("s1", { bounds: { w: 40, h: 20 } });
      state.tokens.thorn = { ...state.tokens.thorn!, name: "A stranger" };
      return state;
    };
    const nameOf = (over: Parameters<typeof cave>[0], viewer: Viewer) => viewOf(called(over), viewer).characters.c?.name;
    for (const viewer of [P1, DISPLAY]) {
      assert.deepEqual([nameOf({}, viewer), nameOf({ party: false, ownerIds: ["p2"] }, viewer), nameOf({ party: false }, viewer)], ["Thorn", "Thorn", undefined], viewer.memberId);
      assert.deepEqual(viewOf(called({ party: false }), viewer).tokens.thorn!.name, "A stranger");
    }
  });

  test("its token is the party's on a scene with no fog too, and an unmarked one is not", () => {
    const state = cave();
    state.scenes.s1 = scene("s1", { bounds: { w: 40, h: 20 } });
    for (const viewer of VIEWERS) assert.equal(viewOf(state, viewer).tokens.thorn!.party, true);
    state.characters.c = { ...state.characters.c!, party: undefined };
    for (const viewer of VIEWERS) assert.equal("party" in viewOf(state, viewer).tokens.thorn!, false);
  });
});

describe("its companion stays the DM's creature", () => {
  /** The scene lit and without fog, so players hold the owl either way. */
  const open = (over: Parameters<typeof cave>[0]) => {
    const state = cave(over);
    state.scenes.s1 = scene("s1", { bounds: { w: 40, h: 20 } });
    return state;
  };

  test("players get it as a plain token, with no party flag and no link, until a player plays the character", () => {
    for (const viewer of VIEWERS) {
      const owl = viewOf(open({}), viewer).tokens.owl!;
      assert.deepEqual(["party" in owl, "companion" in owl], [false, false]);
      assert.deepEqual(owl, viewOf(open({ party: false }), viewer).tokens.owl);
      assert.equal(viewOf(cave(), viewer).tokens.owl, undefined, "under the fog where nobody sees it");
      const played = viewOf(open({ ownerIds: ["p1"] }), viewer).tokens.owl!;
      assert.deepEqual([played.party, played.companion?.of], [true, "c"]);
    }
  });

  test("sharing its sight shows it above the fog, still with no flag and no link", () => {
    const state = cave();
    state.tokens.owl = { ...state.tokens.owl!, partyVision: true };
    for (const viewer of VIEWERS) {
      const owl = viewOf(state, viewer).tokens.owl!;
      assert.deepEqual([owl.aboveFog, "party" in owl, "companion" in owl], [true, false, false]);
    }
  });
});

describe("its place in the initiative order", () => {
  /** A fight of Thorn, its owl, its character's row without a token, a goblin and a captain nobody plays, where players see the party's rows alone. */
  function fight(party: boolean): RoomState {
    let state = cave({ party });
    state.scenes.s1 = scene("s1", { bounds: { w: 40, h: 20 } });
    state.meta.settings.playersSeeOrder = "party";
    state.characters.bree = character("bree", { name: "Bree", ownerIds: [], ...(party ? { party: true } : {}) });
    state.characters.npc = character("npc", { name: "Captain", ownerIds: [] });
    state.tokens.captain = token("captain", { kind: "npc", x: 9, y: 9, actor: { ref: "npc" } });
    const rows = [["r-thorn", { tokenId: "thorn" }], ["r-owl", { tokenId: "owl" }], ["r-bree", { characterId: "bree" }], ["r-gob", { tokenId: "gob" }], ["r-captain", { tokenId: "captain" }]] as const;
    return apply(state, { t: "encounter.start", entries: rows.map(([id, of], i) => ({ id, value: 20 - i, ...of })) }, DM, 1);
  }
  const rowsOf = (state: RoomState, viewer: Viewer) => viewOf(state, viewer).encounter!.entries.map((e) => e.id);

  test("players see its row from the start, by its token or by the character alone, and not its companion's", () => {
    for (const viewer of VIEWERS) {
      assert.deepEqual(rowsOf(fight(true), viewer), ["r-thorn", "r-bree"], viewer.memberId);
      assert.deepEqual(rowsOf(fight(false), viewer), [], viewer.memberId);
    }
  });

  test("its Initiative roll is no secret, and its companion's is", () => {
    for (const party of [true, false]) {
      const state = fight(party);
      assert.deepEqual([{ tokenId: "thorn" }, { characterId: "c" }, { characterId: "bree" }, { tokenId: "owl" }, { tokenId: "captain" }].map((of) => initiativeHidden(state, of, {})), [!party, !party, !party, true, true]);
    }
  });

  test("a Hidden token's row is not shown", () => {
    const state = fight(true);
    state.tokens.thorn = { ...state.tokens.thorn!, visibility: "dm" };
    for (const viewer of VIEWERS) assert.deepEqual(rowsOf(state, viewer), ["r-bree"]);
  });
});

describe("the floors it stands on", () => {
  /** The tower with Thorn, whom nobody plays, on one floor. */
  const at = (sceneId: string, party: boolean, visibility: "all" | "dm" = "all") =>
    tower({ characters: { thorn: character("thorn", { name: "Thorn", ownerIds: [], ...(party ? { party: true } : {}) }) }, tokens: { thorn: thornToken({ ownerIds: [], sceneId, visibility }) } });

  test("every player and the TV hold the floor, and the TV follows it there", () => {
    for (const viewer of VIEWERS) {
      assert.deepEqual([...heldFloors(at(ATTIC, true), viewer, { sceneId: null })].sort(), [ATTIC, GROUND].sort());
      for (const state of [at(ATTIC, false), at(ATTIC, true, "dm")]) assert.deepEqual([...heldFloors(state, viewer, { sceneId: null })], [GROUND]);
    }
    assert.deepEqual(viewOf(at(UPPER, true), DISPLAY).meta.partyFloors, [UPPER]);
    assert.equal(viewOf(at(UPPER, false), DISPLAY).meta.partyFloors, undefined);
    assert.equal("partyFloors" in viewOf(at(UPPER, true), P1).meta, false, "a player's copy never names them");
  });
});
