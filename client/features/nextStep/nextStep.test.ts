import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Token } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, apply, character, DM, numbered, P1, reveal, room, scene, token } from "#shared/testutil.ts";
import type { JoinsAway } from "../encounter/joinAway.ts";
import { findNoneToast, letGo, NAME_CHARS, nextStep, noticeForm, panelOf, saysStill, shortLabel, SILENT, stepOf, toSay, type Kept, type NextStep, type StepView, type Voice } from "./nextStep.ts";

/*
 * The next step of P1, who plays Thistle, read from the copy of the room
 * the server's own projection sends them.
 */

const LONG = "Thistle of the Very Long and Winding Road";
const LONG_CUT = "Thistle of the Very Lon…";

const thistle = (over: Parameters<typeof character>[1] = {}) => character("thistle", { name: "Thistle", ownerIds: ["p1"], ...over });
const placed = (id = "thi", ref = "thistle", over: Parameters<typeof token>[1] = {}) => token(id, { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref }, ...over });
const mule = (over: Parameters<typeof token>[1] = {}) => token("mule", { name: "Mule", kind: "npc", disposition: "ally", ownerIds: ["p1"], x: 6, ...over });
const goblin = () => token("gob", { name: "Goblin", x: 9 });

function table(change: (state: RoomState) => void = () => undefined): RoomState {
  const state = room();
  state.meta.settings.playersCreateCharacters = true;
  change(state);
  return state;
}

let ids = 0;
/** The room with a fight the DM still prepares, `tokenIds` in it. */
const prepared = (state: RoomState, ...tokenIds: string[]): RoomState => apply(state, { t: "encounter.start", entries: tokenIds.map((tokenId) => ({ id: `e${++ids}`, tokenId })) }, DM);
/** The same on its first turn. */
const fight = (state: RoomState, ...tokenIds: string[]): RoomState => apply(prepared(state, ...tokenIds), { t: "encounter.next" }, DM);
/** A ground floor, `s1`, and an open floor over it, `up`. */
const twoFloors = (s: RoomState) => {
  s.scenes.s1 = scene("s1", { floor: { of: "s1", name: "Ground floor", level: 0 } as never });
  s.scenes.up = scene("up", { floor: { of: "s1", name: "Upper floor", level: 1 } as never });
  s.openFloors = { up: { sceneId: "up", rev: 0 } } as never;
};

const viewOf = (state: RoomState, sceneId: string | null = "s1"): StepView => projectState(state, P1, { sceneId: sceneId ?? "s1" }) as unknown as StepView;

type Look = { sceneId?: string | null; preview?: boolean; kept?: Partial<Kept>; you?: typeof P1 | typeof DM };
function step(state: RoomState, look: Look = {}): NextStep | null {
  const sceneId = look.sceneId === undefined ? "s1" : look.sceneId;
  return stepOf({ view: viewOf(state, sceneId), you: look.you ?? P1, sceneId }, look.preview ?? false, { dismissed: new Set(), away: new Map(), ...look.kept });
}

/** The parts of a step a player reads. */
const read = (s: NextStep | null) => s && [s.kind, s.words, ...s.buttons.map((b) => b.text)];

describe("the kinds, the first that holds", () => {
  test("no character, and the room lets players make one", () => {
    assert.deepEqual(read(step(table())), ["make", "You have no character yet. Make one here, or ask the DM to give you one.", "Make your character"]);
  });

  test("no character, and only the DM makes them", () => {
    assert.deepEqual(read(step(table((s) => (s.meta.settings.playersCreateCharacters = false)))), ["ask", "You have no character yet. Ask the DM to give you one."]);
  });

  test("a character with no token", () => {
    const state = table((s) => (s.characters.thistle = thistle()));
    assert.deepEqual(read(step(state)), ["place", "Thistle is not on the map yet.", "Place Thistle"]);
    state.meta.settings.playersCreateCharacters = false;
    assert.deepEqual(read(step(state)), ["dmPlaces", "Thistle is not on the map yet. The DM puts it there."]);
  });

  test("a character with no token on a black map is the DM's to place, until any of it shows or one of the party stands on it", () => {
    const state = table((s) => {
      s.characters.thistle = thistle();
      s.scenes.s1 = { ...s.scenes.s1!, fogEnabled: true, vision: { on: true, light: "dark" } };
    });
    assert.deepEqual(read(step(state)), ["dmPlaces", "Thistle is not on the map yet. The DM puts it there."]);
    const together = { ...state, tokens: { bree: token("bree", { kind: "pc", name: "Bree", ownerIds: ["p2"] }) } };
    assert.equal(step(together)?.kind, "place");
    // Bree stands in the map's corner, where a Large one over her own space would lean off it.
    const large = { ...together, tokens: { bree: { ...together.tokens.bree, x: 0, y: 0 } }, characters: { thistle: thistle({ size: "large" }), wren: character("wren", { name: "Wren", ownerIds: ["p1"] }) } };
    assert.deepEqual(read(step(large)), ["place", "Your characters are not on the map yet.", "Place Wren"]);
    assert.equal(step({ ...large, characters: { thistle: thistle({ size: "large" }) } })?.kind, "dmPlaces");
    const shown = { ...state, fogTiles: {} };
    reveal(shown, "s1", { x: 2, y: 2, w: 1, h: 1 });
    assert.equal(step(shown)?.kind, "place");
    delete (state.scenes.s1 as { vision?: unknown }).vision;
    assert.equal(step(state)?.kind, "place", "fog the DM reveals by hand");
  });

  test("several characters, a button for each of the first three by name", () => {
    const state = table((s) => {
      for (const [i, name] of ["Wren", "Bree", "Thistle", "Ash"].entries()) s.characters[`c${i}`] = character(`c${i}`, { name, ownerIds: ["p1"] });
      s.characters.kim = character("kim", { name: "Aaron", ownerIds: ["p2"] });
    });
    assert.deepEqual(read(step(state)), ["place", "Your characters are not on the map yet.", "Place Ash", "Place Bree", "Place Thistle"]);
    state.meta.settings.playersCreateCharacters = false;
    assert.deepEqual(read(step(state)), ["dmPlaces", "Your characters are not on the map yet. The DM puts them there."]);
  });

  test("a dead character is not named, and alone it asks nothing", () => {
    const dead = { actor: actor({ life: "dead" as const }) };
    const state = table((s) => {
      s.characters.thistle = thistle();
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p1"], ...dead });
    });
    assert.deepEqual(read(step(state)), ["place", "Thistle is not on the map yet.", "Place Thistle"]);
    assert.equal(step(table((s) => (s.characters.thistle = thistle(dead)))), null);
    const dying = thistle({ actor: actor({ life: "dying" }) });
    assert.equal(step(table((s) => (s.characters.thistle = dying)))?.kind, "place", "a dying one still has its place on the map");
  });

  test("a token of theirs on the scene, on any floor of it, ends the token kinds", () => {
    const state = table((s) => {
      s.characters.thistle = thistle();
      s.tokens.thi = placed();
    });
    assert.equal(step(state), null);
    assert.equal(step(table((s) => (s.tokens.mule = mule()))), null, "a lent creature is a token of theirs, as Find my token says");
    const floors = table((s) => {
      twoFloors(s);
      s.characters.thistle = thistle();
      s.tokens.thi = placed("thi", "thistle", { sceneId: "up" });
    });
    assert.equal(step(floors), null);
    floors.tokens.thi!.sceneId = "s2";
    assert.equal(step(floors)?.kind, "place", "another scene is not here");
  });

  test("with no scene shown, only making a character holds", () => {
    const none = (change?: (s: RoomState) => void) =>
      table((s) => {
        s.meta.playerSceneId = null;
        change?.(s);
      });
    assert.equal(step(none(), { sceneId: null })?.kind, "make");
    assert.equal(step(none((s) => (s.meta.settings.playersCreateCharacters = false)), { sceneId: null })?.kind, "ask");
    assert.equal(step(none((s) => (s.characters.thistle = thistle())), { sceneId: null }), null);
  });

  test("nobody who takes no step has one: a DM, View as a player and a table's display, a blackout, a room still loading", () => {
    const state = table();
    assert.equal(step(state, { you: DM }), null);
    assert.equal(step(state, { preview: true }), null);
    const input = { view: viewOf(state), memberId: "p1", role: "player", preview: false, labels: new Map(), dismissed: new Set<string>(), away: new Map() } as const;
    assert.equal(nextStep({ ...input, gate: { kind: "blackout" } }), null);
    assert.equal(nextStep({ ...input, gate: { kind: "wait" } }), null);
    assert.equal(stepOf({ view: null, you: P1, sceneId: "s1" }, false), null);
    state.meta.view.blackout = true;
    assert.equal(step(state), null);
  });
});

describe("a living character of theirs, with a dead one on the map", () => {
  const DEAD = { actor: actor({ life: "dead" as const }) };
  /** Thistle dead on the map, and Bramble, made since. */
  const fallen = (change: (s: RoomState) => void = () => undefined) =>
    table((s) => {
      s.characters.thistle = thistle(DEAD);
      s.tokens.thi = placed();
      s.characters.bramble = character("bramble", { name: "Bramble", ownerIds: ["p1"] });
      s.tokens.gob = goblin();
      change(s);
    });

  test("is offered a place, in and out of a fight, whatever creature is lent to them", () => {
    for (const state of [fallen(), fight(fallen(), "gob", "thi"), fight(fallen((s) => (s.tokens.mule = mule())), "gob")]) assert.deepEqual(read(step(state)), ["place", "Bramble is not on the map yet.", "Place Bramble"]);
    assert.deepEqual(read(step(fallen((s) => (s.meta.settings.playersCreateCharacters = false)))), ["dmPlaces", "Bramble is not on the map yet. The DM puts it there."]);
    assert.equal(step(fallen(), { kept: { dismissed: new Set(["token:s1"]) } }), null);
  });

  test("and of several, the words speak of the others", () => {
    const two = fallen((s) => (s.characters.ash = character("ash", { name: "Ash", ownerIds: ["p1"] })));
    assert.deepEqual(read(step(two)), ["place", "Your other characters are not on the map yet.", "Place Ash", "Place Bramble"]);
    two.meta.settings.playersCreateCharacters = false;
    assert.deepEqual(read(step(two)), ["dmPlaces", "Your other characters are not on the map yet. The DM puts them there."]);
  });

  test("then is asked into the fight the dead one is still listed in", () => {
    const on = fight(fallen((s) => (s.tokens.bra = placed("bra", "bramble", { name: "Bramble", x: 7 }))), "gob", "thi");
    assert.deepEqual(read(step(on)), ["join", "A fight is on, and Bramble is not in it yet.", "Join the fight"]);
  });

  test("is not while a living one of theirs is on the map, hidden or on another floor, nor for someone else's dead", () => {
    const ash = (over: Parameters<typeof token>[1]) =>
      fallen((s) => {
        twoFloors(s);
        s.characters.ash = character("ash", { name: "Ash", ownerIds: ["p1"] });
        s.tokens.ash = placed("ash", "ash", { name: "Ash", x: 7, ...over });
      });
    assert.equal(step(ash({})), null);
    assert.equal(step(ash({ visibility: "dm" })), null);
    assert.equal(step(ash({ sceneId: "up" })), null);
    assert.equal(step(fallen((s) => (s.characters.bramble = character("bramble", { name: "Bramble", ownerIds: ["p2"] })))), null);
    const lent = fallen((s) => {
      s.characters.thistle = thistle({ ...DEAD, ownerIds: ["p2"] });
      s.tokens.thi = placed("thi", "thistle", { ownerIds: ["p1"] });
    });
    assert.equal(step(lent), null, "a dead character lent through its token was never theirs to follow");
  });

  test("with none living, a creature lent to them is asked into the fight as before, also while the dead one is listed in it", () => {
    const alone = fallen((s) => {
      s.characters.bramble = character("bramble", { name: "Bramble", ownerIds: ["p2"] });
      s.tokens.mule = mule();
    });
    assert.equal(step(fight(alone, "gob"))?.subject, "token:mule");
    assert.equal(step(fight(alone, "gob", "thi"))?.subject, "token:mule");
    assert.equal(step(fight(alone, "gob", "thi", "mule")), null);
  });

  test("a dead player character's token with no character behind it counts as theirs", () => {
    const state = fallen((s) => {
      delete s.characters.thistle;
      s.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", ownerIds: ["p1"], actor: { inline: DEAD.actor } });
    });
    assert.equal(step(state)?.kind, "place");
  });
});

describe("who is asked into the fight", () => {
  const inPlay = (change: (s: RoomState) => void = () => undefined) =>
    table((s) => {
      s.characters.thistle = thistle();
      s.tokens.thi = placed();
      s.tokens.gob = goblin();
      change(s);
    });

  test("their own character, whatever else is in it", () => {
    assert.equal(step(inPlay()), null, "no fight");
    const s = step(fight(inPlay(), "gob"));
    assert.deepEqual(read(s), ["join", "A fight is on, and Thistle is not in it yet.", "Join the fight"]);
    assert.deepEqual(s?.buttons[0]?.row, { text: "Join with Thistle", whole: "Join with Thistle" });
    assert.deepEqual(s?.buttons[0]?.does, { t: "join", tokenId: "thi" });
    assert.equal(s?.subject, "character:thistle");
    assert.equal(step(fight(inPlay(), "gob", "thi")), null);
  });

  test("nobody before the DM starts the fight, whose turn band says it has not started", () => {
    const state = prepared(inPlay(), "gob");
    assert.equal(step(state), null);
    assert.equal(step(apply(state, { t: "encounter.next" }, DM))?.kind, "join");
  });

  test("a fight that shows none of its rows asks too", () => {
    const state = fight(inPlay((s) => (s.tokens.gob!.sceneId = "s2")), "gob");
    assert.deepEqual(viewOf(state).encounter?.entries, []);
    assert.equal(step(state)?.kind, "join");
  });

  test("their own character on another floor, never a lent creature on the floor they look at, also after a Dismiss", () => {
    const state = inPlay((s) => {
      twoFloors(s);
      s.tokens.owl = mule({ id: "owl", name: "Owl", sceneId: "up" });
    });
    const on = fight(state, "gob");
    for (const sceneId of ["s1", "up"]) {
      assert.equal(step(on, { sceneId })?.subject, "character:thistle", `looking at ${sceneId}`);
      const away: JoinsAway = new Map([["character:thistle", { rows: new Set<string>(), refused: false }]]);
      assert.equal(step(on, { sceneId, kept: { away } }), null, `dismissed, looking at ${sceneId}`);
      assert.equal(step(fight(state, "gob", "thi"), { sceneId }), null, `in the fight, looking at ${sceneId}`);
    }
    state.tokens.thi!.visibility = "dm";
    assert.equal(step(fight(state, "gob"))?.subject, "token:owl", "a character the DM hid cannot be brought in, so the owl waits for nobody");
  });

  test("of two characters on two floors, the same one from either", () => {
    const state = inPlay((s) => {
      twoFloors(s);
      s.characters.ash = character("ash", { name: "Ash", ownerIds: ["p1"] });
      s.tokens.ash = placed("ash", "ash", { name: "Ash", sceneId: "up" });
    });
    for (const sceneId of ["s1", "up"]) assert.equal(step(fight(state, "gob"), { sceneId })?.subject, "character:thistle", sceneId);
  });

  test("as the token that goes by the character's name, on whichever floor, before one that hides its name", () => {
    const state = inPlay((s) => {
      twoFloors(s);
      s.tokens.thi = placed("thi", "thistle", { nameHidden: true, publicName: "Masked guard" });
      s.tokens.open = placed("open", "thistle", { sceneId: "up", x: 6 });
    });
    const joins = (at: RoomState) => step(fight(at, "gob"))?.buttons.map((b) => b.does);
    assert.deepEqual(joins(state), [{ t: "join", tokenId: "open" }]);
    delete state.tokens.open;
    assert.deepEqual(joins(state), [{ t: "join", tokenId: "thi" }]);
  });

  test("a creature lent to them, as the token that says most of whose it is, on whichever floor", () => {
    const joins = (party: boolean, upstairs: Partial<Token>) => {
      const state = table((s) => {
        twoFloors(s);
        s.characters.spy = character("spy", { name: "Korvath", ownerIds: [], ...(party ? { party: true } : {}) });
        s.tokens.hood = mule({ id: "hood", name: "Korvath", nameHidden: true, publicName: "Masked guard", actor: { ref: "spy" } });
        s.tokens.face = mule({ id: "face", name: "Harbor master", sceneId: "up", actor: { ref: "spy" }, ...upstairs });
        s.tokens.gob = goblin();
      });
      return ["s1", "up"].map((sceneId) => step(fight(state, "gob"), { sceneId })?.buttons.map((b) => b.does));
    };
    const [hood, face] = ["hood", "face"].map((tokenId) => [{ t: "join", tokenId }]);
    for (const party of [true, false]) {
      assert.deepEqual(joins(party, {}), [face, face], `in the party: ${party}`);
      assert.deepEqual(joins(party, { nameHidden: true, publicName: "Hooded figure" }), [hood, hood], `both hide a name, in the party: ${party}`);
    }
  });

  test("their own before a lent creature or a companion that comes first by name, and never those once it is in", () => {
    const state = inPlay((s) => (s.tokens.bear = mule({ name: "Bear" })));
    assert.equal(step(fight(state, "gob"))?.subject, "character:thistle");
    assert.equal(step(fight(state, "gob", "thi")), null);
    assert.equal(step(fight(state, "gob", "bear"))?.subject, "character:thistle", "a lent creature in the order does not hide it");
  });

  test("a player character's token with no character behind it is their own", () => {
    const state = inPlay((s) => {
      s.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", ownerIds: ["p1"] });
      s.tokens.bear = mule({ name: "Bear" });
    });
    assert.equal(step(fight(state, "gob", "bear"))?.subject, "token:thi");
  });

  test("a character lent through its token alone is not, and waits behind anything of theirs", () => {
    const state = inPlay((s) => {
      s.characters.kim = character("kim", { name: "Aaron", ownerIds: ["p2"] });
      s.tokens.kim = placed("kim", "kim", { name: "Aaron", ownerIds: ["p1"], x: 7 });
    });
    assert.equal(step(fight(state, "gob"))?.subject, "character:thistle");
    assert.equal(step(fight(state, "gob", "kim"))?.subject, "character:thistle");
    assert.equal(step(fight(state, "gob", "thi")), null);
  });

  test("with nothing of their own here, the first lent creature by name, until one of theirs is in", () => {
    const state = table((s) => {
      s.tokens.mule = mule();
      s.tokens.owl = mule({ id: "owl", name: "Barn owl", x: 7 });
      s.tokens.gob = goblin();
    });
    assert.equal(step(fight(state, "gob"))?.subject, "token:owl");
    assert.equal(step(fight(state, "gob", "mule")), null);
  });

  test("not one that is dead, or that the DM hid", () => {
    assert.equal(step(fight(inPlay((s) => (s.characters.thistle = thistle({ actor: actor({ life: "dead" }) }))), "gob")), null);
    assert.equal(step(fight(inPlay((s) => (s.tokens.thi!.visibility = "dm")), "gob")), null);
  });

  test("a second character of theirs does not ask while the first is in", () => {
    const state = inPlay((s) => {
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p1"] });
      s.tokens.bree = placed("bree", "bree", { name: "Bree", x: 7 });
    });
    assert.equal(step(fight(state, "gob"))?.subject, "character:bree");
    assert.equal(step(fight(state, "gob", "thi")), null);
    delete state.tokens.bree;
    const inWithout = apply(state, { t: "encounter.start", entries: [{ id: "e0", characterId: "bree" }] }, DM);
    assert.equal(step(apply(inWithout, { t: "encounter.next" }, DM)), null, "nor while it is in with no token of its own");
  });
});

describe("Dismiss", () => {
  test("keeps the character kinds away as one, and the token kinds for the scene the players are on, whichever floor shows", () => {
    const state = table();
    assert.equal(step(state)?.subject, "char");
    assert.equal(step(state, { kept: { dismissed: new Set(["char"]) } }), null);
    const floors = table((s) => {
      twoFloors(s);
      s.characters.thistle = thistle();
    });
    assert.equal(step(floors)?.subject, "token:s1");
    assert.equal(step(floors, { sceneId: "up" })?.subject, "token:s1");
    const kept = { dismissed: new Set(["char", "token:s1"]) };
    assert.equal(step(floors, { sceneId: "up", kept }), null);
    floors.meta.playerSceneId = "s2";
    assert.equal(step(floors, { sceneId: "s2", kept })?.subject, "token:s2", "Move players asks again");
  });

  test("on the one asked to join offers nobody in its place", () => {
    const state = table((s) => {
      s.characters.thistle = thistle();
      s.tokens.thi = placed();
      s.tokens.mule = mule();
      s.tokens.gob = goblin();
    });
    const away: JoinsAway = new Map([["character:thistle", { rows: new Set<string>(), refused: false }]]);
    assert.equal(step(fight(state, "gob"), { kept: { away } }), null);
    assert.equal(step(fight(state, "gob"), { kept: { dismissed: new Set(["character:thistle"]) } })?.kind, "join", "the fight keeps its own memory (joinAway.ts)");
  });
});

describe("names", () => {
  test("cut to 24 characters, a creature's number kept", () => {
    assert.equal(shortLabel({ name: "Thistle" }), "Thistle");
    assert.equal(shortLabel({ name: "x".repeat(NAME_CHARS) }), "x".repeat(NAME_CHARS));
    assert.equal(shortLabel({ name: LONG }), LONG_CUT);
    assert.equal(shortLabel({ name: "Goblin of the Windswept Hills", number: 2 }), "Goblin of the Windswe… 2");
    assert.equal([...shortLabel({ name: "🦝".repeat(40) })].length, NAME_CHARS);
  });

  test("a cut the board gives up on still says something", () => {
    const spaced = shortLabel({ name: `a${" ".repeat(30)}b` });
    assert.equal(spaced, "a…");
  });

  test("the words around a name are whole, and so is the name a screen reader hears", () => {
    const s = step(table((st) => (st.characters.thistle = thistle({ name: LONG }))))!;
    assert.equal(s.shown, `${LONG_CUT} is not on the map yet.`);
    assert.equal(s.words, `${LONG} is not on the map yet.`);
    assert.deepEqual([s.buttons[0]!.text, s.buttons[0]!.whole], [`Place ${LONG_CUT}`, `Place ${LONG}`]);
  });

  test("a creature lent to them that plays a character the DM keeps out of the party is asked in by the token's name, as one that plays none is", () => {
    const asked = (change: (s: RoomState) => void) =>
      step(
        fight(
          table((s) => {
            s.tokens.guard = mule({ id: "guard", name: "Harbor master" });
            s.tokens.gob = goblin();
            change(s);
          }),
          "gob",
        ),
      );
    const plain = asked(() => {});
    assert.deepEqual(read(plain), ["join", "A fight is on, and Harbor master is not in it yet.", "Join the fight"]);
    const played = asked((s) => {
      s.characters.spy = character("spy", { name: "Korvath", ownerIds: [] });
      s.tokens.guard!.actor = { ref: "spy" };
    });
    assert.deepEqual(read(played), read(plain));
    assert.deepEqual(played?.buttons, plain?.buttons);
  });

  test("a creature with a number is asked in by its label", () => {
    const state = table((s) => {
      s.tokens.gob = mule({ id: "gob", name: "Goblin of the Windswept Hills", number: 2 });
      s.tokens.orc = token("orc", { name: "Orc", x: 9 });
    });
    const s = step(fight(numbered(state), "orc"))!;
    assert.equal(s.shown, "A fight is on, and Goblin of the Windswe… 2 is not in it yet.");
    assert.equal(s.buttons[0]!.row.whole, "Join with Goblin of the Windswept Hills 2");
  });
});

describe("the forms", () => {
  test("one row under 360 layout px, one Place under 500, three from there", () => {
    assert.deepEqual([359, 360, 499, 500].map(noticeForm), [
      { row: true, places: 1 },
      { row: false, places: 1 },
      { row: false, places: 1 },
      { row: false, places: 3 },
    ]);
  });

  test("the panel that holds each kind's own action", () => {
    assert.deepEqual((["make", "ask", "place", "dmPlaces", "join", "black"] as const).map(panelOf), ["characters", "characters", "characters", "characters", "tracker", null]);
  });
});

describe("a map that is all black (LP101-DARK-WHY)", () => {
  const WAIT = "You can't see any of this map yet. The DM shows it as you go.";
  const ASK = "You can't see any of this map yet. If that seems wrong, ask the DM.";
  const tile = (sceneId = "s1") => ({ [`${sceneId}:0,0`]: { sceneId, tx: 0, ty: 0, rev: 0, bits: Buffer.alloc(512, 255).toString("base64") } });
  /** Thistle on a scene with fog, under Explore at that light, or with null under Reveal by hand. */
  const fogged = (light: "bright" | "dim" | "dark" | null, change: (s: RoomState) => void = () => undefined) =>
    table((s) => {
      s.scenes.s1 = scene("s1", { fogEnabled: true, ...(light ? { vision: { on: true, light } } : {}) });
      s.characters.thistle = thistle();
      s.tokens.thi = placed();
      change(s);
    });
  const eyes = (over: Parameters<typeof actor>[0]) => (s: RoomState) => (s.characters.thistle = thistle({ actor: actor(over) }));
  const effect = (key: string) => [{ id: key, key }] as never;

  test("Reveal by hand, until a spot is revealed", () => {
    assert.deepEqual(read(step(fogged(null))), ["black", WAIT]);
    assert.equal(step(fogged(null, (s) => Object.assign(s.fogTiles, tile()))), null);
    assert.deepEqual(read(step(fogged(null, (s) => Object.assign(s.fogTiles, tile("s2"))))), ["black", WAIT], "a spot of another scene is none here");
  });

  test("Explore in the dark names who a light would help, and lighting one ends it", () => {
    const light = "It's too dark for Thistle to see. To carry a light, open Thistle's action bar in full and choose Light.";
    assert.deepEqual(read(step(fogged("dark"))), ["black", light]);
    assert.equal(step(fogged("dark", (s) => (s.tokens.thi = placed("thi", "thistle", { light: { bright: 20, dim: 20 } })))), null);
    assert.equal(step(fogged("dark", eyes({ senses: "Darkvision 60 ft." }))), null, "and so does a sense for the dark");
    const two = fogged("dark", (s) => {
      s.characters.ash = character("ash", { name: "Ash", ownerIds: ["p1"] });
      s.tokens.ash = placed("ash", "ash", { name: "Ash", x: 8 });
    });
    assert.match(step(two)!.words, /^It's too dark for Ash to see\./, "the first by name");
    const long = step(fogged("dark", (s) => (s.characters.thistle = thistle({ name: LONG }), (s.tokens.thi = placed("thi", "thistle", { name: LONG })))))!;
    assert.ok(long.words.includes(LONG) && long.shown.includes(LONG_CUT) && !long.shown.includes(LONG));
  });

  test("anything else gets the same words, whatever it is", () => {
    for (const [why, state] of Object.entries({
      "blinded with Darkvision": fogged("dark", eyes({ senses: "Darkvision 60 ft.", effects: effect("blinded") })),
      "blinded in the dark, whom no light helps": fogged("dark", eyes({ effects: effect("blinded") })),
      "unconscious in the dark": fogged("dark", eyes({ effects: effect("unconscious") })),
      "dying in the dark": fogged("dark", eyes({ life: "dying" })),
      "blinded in daylight": fogged("bright", eyes({ effects: effect("blinded") })),
      "hidden by the DM in the dark, where a light shows them nothing": fogged("dark", (s) => (s.tokens.thi = placed("thi", "thistle", { visibility: "dm" }))),
      "hidden by the DM with a light": fogged("dark", (s) => (s.tokens.thi = placed("thi", "thistle", { visibility: "dm", light: { bright: 20, dim: 20 } }))),
    })) assert.deepEqual(read(step(state)), ["black", ASK], why);
  });

  test("only a character of theirs, on this scene, and only in the dark is told to carry a light", () => {
    const blind = eyes({ effects: effect("blinded") });
    const friend = fogged("dark", (s) => {
      blind(s);
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
      s.tokens.bre = placed("bre", "bree", { name: "Bree", x: 7 });
    });
    assert.ok(viewOf(friend).tokens.bre, "Bree stands in their copy");
    assert.deepEqual(read(step(friend)), ["black", ASK]);
    /** A copy whose sight is empty, whatever the reason. */
    const unseen = (state: RoomState, change: (view: StepView) => void = () => undefined) => {
      const view = structuredClone(viewOf(state)) as StepView & { sight?: object };
      view.sight = {};
      change(view);
      return stepOf({ view, you: P1, sceneId: "s1" }, false, { dismissed: new Set(), away: new Map() });
    };
    assert.deepEqual(read(unseen(fogged("bright"))), ["black", ASK]);
    assert.deepEqual(read(unseen(fogged("dim"))), ["black", ASK]);
    const elsewhere = fogged("dark", (s) => {
      blind(s);
      s.characters.ash = character("ash", { name: "Ash", ownerIds: ["p1"] });
    });
    assert.deepEqual(read(unseen(elsewhere, (view) => (view.tokens.ash = placed("ash", "ash", { name: "Ash", sceneId: "s2" }) as never))), ["black", ASK]);
  });

  test("it comes last, after a character, a token and the fight, and a Dismiss keeps what it said away on that scene", () => {
    const off = fogged("dark", (s) => delete s.tokens.thi);
    assert.equal(step(off)?.kind, "dmPlaces");
    assert.deepEqual(read(step(off, { kept: { dismissed: new Set(["token:s1"]) } })), ["black", ASK], "nobody of theirs stands in the dark");
    const fighting = fight(fogged("dark", (s) => (s.tokens.gob = goblin())), "gob");
    assert.equal(step(fighting)?.kind, "join");
    const dismissed = new Set([step(fogged(null))!.subject]);
    assert.equal(step(fogged(null), { kept: { dismissed } }), null);
    const other = table((s) => {
      s.scenes.s2 = scene("s2", { fogEnabled: true });
      s.meta.playerSceneId = "s2";
    });
    assert.equal(step(other, { sceneId: "s2", kept: { dismissed: new Set([...dismissed, "token:s2", "char"]) } })?.kind, "black");
  });

  test("after a Dismiss another reason on the same scene speaks, and never a cause that its words keep to themselves", () => {
    const dismissed = new Set([step(fogged(null))!.subject]);
    const dark = step(fogged("dark"), { kept: { dismissed } });
    assert.match(dark?.words ?? "", /^It's too dark for Thistle to see\./, "the map the DM was showing by hand is now a dark one to explore");
    dismissed.add(dark!.subject);
    assert.equal(step(fogged("dark"), { kept: { dismissed } }), null);
    const blinded = fogged("dark", eyes({ effects: effect("blinded") }));
    assert.deepEqual(read(step(blinded, { kept: { dismissed } })), ["black", ASK]);
    dismissed.add(step(blinded)!.subject);
    for (const [why, state] of Object.entries({
      unconscious: fogged("dark", eyes({ effects: effect("unconscious") })),
      "blinded in daylight": fogged("bright", eyes({ effects: effect("blinded") })),
      "hidden by the DM": fogged("dark", (s) => (s.tokens.thi = placed("thi", "thistle", { visibility: "dm" }))),
    })) assert.equal(step(state, { kept: { dismissed } }), null, `${why}: the same words again would tell that the cause has changed`);
  });

  test("never with no fog, in a blackout, for a DM or in View as a player", () => {
    assert.equal(step(fogged("dark", (s) => (s.scenes.s1!.fogEnabled = false))), null);
    assert.equal(step(fogged(null, (s) => (s.meta.view!.blackout = true))), null);
    assert.equal(step(fogged(null), { you: DM }), null);
    assert.equal(step(fogged(null), { preview: true }), null);
  });
});

describe("Find my token with nothing to find", () => {
  const toast = (state: RoomState) => {
    const { text, button } = findNoneToast(step(state));
    return [text, button?.text ?? null];
  };
  const two = (s: RoomState) => {
    s.characters.thistle = thistle();
    s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p1"] });
  };
  const closed = (s: RoomState) => void (s.meta.settings.playersCreateCharacters = false);

  test("says the step in its own words, with the button where one press does it", () => {
    assert.deepEqual(toast(table()), ["You have no character yet.", "Make your character"]);
    assert.deepEqual(toast(table(closed)), ["You have no character yet. Ask the DM to give you one.", null]);
    assert.deepEqual(toast(table((s) => (s.characters.thistle = thistle({ name: LONG })))), [`${LONG_CUT} is not on the map yet.`, `Place ${LONG_CUT}`]);
    assert.deepEqual(toast(table(two)), ["Your characters are not on the map yet. Place one from Characters.", null]);
    assert.deepEqual(toast(table((s) => (closed(s), two(s)))), ["Your characters are not on the map yet. The DM puts them there.", null]);
    assert.deepEqual(toast(table((s) => (closed(s), (s.characters.thistle = thistle())))), ["Thistle is not on the map yet. The DM puts it there.", null]);
    assert.deepEqual(findNoneToast(null), { text: "You have no token on this scene.", button: null });
  });
});

describe("what is spoken", () => {
  /** The voice once it said the step `id`, its first offer. */
  const said = (id: string): Voice => ({ said: id, offers: 1 });
  const make = step(table())!;
  const place = step(table((s) => (s.characters.thistle = thistle())))!;

  test("the confirmed step's words, whole, while the box shows the same step", () => {
    const renamed = step(table((s) => (s.characters.thistle = thistle({ name: "Bramble" }))))!;
    const say = toSay(SILENT, renamed, place)!;
    assert.equal(say.words, "Thistle is not on the map yet.", "a rename on its way is not read out");
    assert.equal(toSay(said(say.id), place, renamed), null, "nor said again once the server takes it");
    const long = step(table((s) => (s.characters.thistle = thistle({ name: LONG }))))!;
    assert.equal(toSay(SILENT, long, long)?.words, `${LONG} is not on the map yet.`);
  });

  test("nothing while the box shows none, or a step the server has not taken", () => {
    assert.equal(toSay(SILENT, null, place), null, "hidden by a panel or another notice");
    assert.equal(toSay(SILENT, place, make), null, "a New character on its way");
    assert.equal(toSay(SILENT, place, null), null);
  });

  test("again only when it came back after the step was let go", () => {
    const first = toSay(SILENT, make, make)!;
    const voice = said(first.id);
    assert.equal(toSay(letGo(voice, make, "ready"), make, make), null);
    assert.equal(letGo(voice, null, "blackout"), voice, "a pause lets go of nothing");
    assert.equal(letGo(voice, null, "wait"), voice);
    const again = toSay(letGo(voice, null, "ready"), make, make)!;
    assert.equal(again.words, first.words);
    assert.notEqual(again.key, first.key, "the same words are a new thing to say");
    const next = toSay(letGo(voice, place, "ready"), place, place)!;
    assert.notEqual(next.key, first.key);
  });

  test("its words as they are now, and none once the box shows another step or the server holds one", () => {
    const { id } = toSay(SILENT, place, place)!;
    const renamed = step(table((s) => (s.characters.thistle = thistle({ name: "Bramble" }))))!;
    assert.equal(saysStill(id, place, renamed), "Bramble is not on the map yet.");
    for (const [drawn, taken] of [[null, place], [make, place], [place, make], [place, null]]) assert.equal(saysStill(id, drawn!, taken!), null);
  });
});
