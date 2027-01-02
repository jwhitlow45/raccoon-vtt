import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { LIMITS } from "#shared/limits.ts";
import type { RoomState, Token } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, character, member, rng, room, scene, token } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { roomPasteSlot } from "../images/roomPaste.ts";
import { setModuleShown } from "../modules/store.ts";
import { raised, world } from "../movement/testing.ts";
import { placingOpens } from "../party/markOpens.ts";
import { tower } from "../party/table.testutil.ts";
import { routeSlot, type RouteRequest } from "../search/route.ts";
import { describePending } from "../tokens/placement.ts";
import type { ToolContext } from "../tools.ts";
import {
  aloneLine,
  arrivalLine,
  arrivalNow,
  arrivalRoomChanged,
  arrivalRoomSlot,
  arrivalShown,
  arrivalSlot,
  companionsHere,
  dismissArrival,
  missingParty,
  movePressed,
  NO_ARRIVAL,
  openMadeScene,
  openNewScene,
  partyDrop,
  partyNames,
  partyPending,
  placeLabel,
  sceneMade,
  sceneRenamed,
  stepArrival,
  type ArrivalRecord,
  type ArrivalShown,
  type NewSceneKind,
} from "./arrival.ts";

/*
 * The notice after a DM makes a scene (D-261222-380 to 387): what its record
 * keeps and lets go of, who counts as missing and as left behind, what the
 * notice says, and the one tap that places the party.
 */

const pc = (id: string, who: string, sceneId: string, over: Partial<Token> = {}) => token(id, { sceneId, kind: "pc", name: who, actor: { ref: who }, ...over });
const wolf = (id: string, sceneId: string, over: Partial<Token> = {}) => token(id, { sceneId, name: "Wolf", companion: { of: "thistle", turn: "shared" }, ...over });

/** Battle mat with the players, Crypt just made, Thistle and Bree played, and Pip in the party with no player yet. */
function table(over: (s: RoomState) => void = () => {}): RoomState {
  const state = room({
    scenes: { mat: scene("mat", { name: "Battle mat" }), crypt: scene("crypt", { name: "Crypt level 1" }), camp: scene("camp", { name: "Camp" }) },
    characters: {
      thistle: character("thistle", { name: "Thistle", ownerIds: ["p1"] }),
      bree: character("bree", { name: "Bree", ownerIds: ["p2"] }),
      pip: character("pip", { name: "Pip", ownerIds: [], party: true }),
      guard: character("guard", { name: "Guard", ownerIds: ["dm1"] }),
    },
  });
  state.meta = { ...state.meta, playerSceneId: "mat" };
  over(state);
  return state;
}

/** The DM's Room over one view the test changes, with the server's own copy apart from it, and the lines it was asked to say. */
function dm(view: RoomState, sceneId: string | null = "mat") {
  const scope = new RoomScope();
  const s = { view, sceneId, players: view.meta.playerSceneId };
  const lines: { gen: number; text: string; toast: boolean; read(): string | null }[] = [];
  scope.get(arrivalRoomSlot).room = {
    read: () => ({ view: s.view as never, sceneId: s.sceneId, confirmed: { ...s.view, meta: { ...s.view.meta, playerSceneId: s.players } } as never }),
    settled: (line) => lines.push(line),
  };
  const record = () => scope.get(arrivalSlot).getState();
  const change = (over: Partial<typeof s> = {}) => {
    Object.assign(s, over);
    arrivalRoomChanged(scope);
  };
  change();
  return {
    scope,
    s,
    lines,
    record,
    change,
    make: (id: string) => openMadeScene(scope, { switchScene: () => {} }, id),
    shown: () => arrivalShown(record(), s.view, { meta: { playerSceneId: s.players }, scenes: s.view.scenes }, s.sceneId),
  };
}

const said = (shown: ArrivalShown) => (shown === null ? null : arrivalLine(shown));

describe("a scene this device made", () => {
  test("says where the players are once the scene is on screen, and stays while another floor of it is", () => {
    const d = dm(table());
    d.make("crypt");
    assert.equal(d.shown(), null, "the old scene is still on screen");
    d.change({ sceneId: "crypt" });
    assert.equal(said(d.shown()), "Only you see Crypt level 1. Players are on Battle mat.");

    const floors = dm(tower((s) => (s.meta = { ...s.meta, playerSceneId: "camp" })), "camp");
    floors.make("g");
    floors.change({ sceneId: "g" });
    floors.change({ sceneId: "a" });
    assert.equal(said(floors.shown()), "Only you see Tower. Players are on Camp.");
  });

  test("a move from it starts the players on the floor on screen, while the line names the scene", () => {
    const d = dm(tower((s) => (s.meta = { ...s.meta, playerSceneId: "camp" })), "camp");
    d.make("g");
    for (const floor of ["g", "a", "g"]) {
      d.change({ sceneId: floor });
      const shown = d.shown();
      assert.ok(shown?.t === "made");
      assert.deepEqual([shown.scene.id, shown.floor.id], ["g", floor]);
    }
  });

  test("in a room with another DM it says that DMs see it, as long as they are a member", () => {
    const d = dm(table((s) => (s.members = { ...s.members, dm2: member("dm2", "dm") })));
    d.make("crypt");
    d.change({ sceneId: "crypt" });
    assert.equal(said(d.shown()), "Only DMs see Crypt level 1. Players are on Battle mat.");
    d.change({ view: table((s) => (s.members = { ...s.members, dm2: member("dm2") })) });
    assert.equal(said(d.shown()), "Only you see Crypt level 1. Players are on Battle mat.", "a player again");
  });

  test("the notice as the room stands now is read by its occurrence, and is gone with the Room", () => {
    const d = dm(table());
    assert.equal(arrivalNow(d.scope, 0), null);
    d.make("crypt");
    const { gen } = d.record().made!;
    assert.equal(arrivalNow(d.scope, gen), null, "not on screen yet");
    d.change({ sceneId: "crypt" });
    d.s.view = table((s) => (s.scenes.mat = scene("mat", { name: "Road" })));
    assert.equal(said(arrivalNow(d.scope, gen)), "Only you see Crypt level 1. Players are on Road.");
    assert.equal(arrivalNow(d.scope, gen + 1), null);
    d.scope.get(arrivalRoomSlot).room = null;
    assert.equal(arrivalNow(d.scope, gen), null);
  });

  test("follows a scene made offline to the fresh id it reaches the server under", () => {
    const d = dm(table());
    d.make("crypt");
    const { crypt, ...scenes } = d.s.view.scenes;
    d.change({ view: { ...d.s.view, scenes: { ...scenes, fresh: { ...crypt!, id: "fresh" } } } });
    sceneRenamed(d.scope, new Map([["crypt", "fresh"]]));
    d.change({ sceneId: "fresh" });
    assert.equal(said(d.shown()), "Only you see Crypt level 1. Players are on Battle mat.");
    const answer = movePressed(d.scope, "fresh");
    sceneRenamed(d.scope, new Map([["fresh", "fresher"]]));
    assert.deepEqual(d.record().out.map((m) => m.sceneId), ["fresher"], "a move waiting for its answer goes on to it");
    answer(false);
  });

  test("says so where the players have no map, and that a blackout stays", () => {
    const d = dm(table());
    d.make("crypt");
    d.change({ sceneId: "crypt", players: null });
    assert.equal(said(d.shown()), "Only you see Crypt level 1. Players have no map now.");
    d.s.view = table((s) => (s.meta = { ...s.meta, view: { follow: false, blackout: true } }));
    d.change({ players: "mat" });
    assert.equal(said(d.shown()), "Only you see Crypt level 1. Players are on Battle mat. Players see black until you end the blackout.");
  });

  test("is over for good once the DM leaves it, though not while nothing is on screen", () => {
    const d = dm(table());
    d.make("crypt");
    d.change({ sceneId: "crypt" });
    d.change({ sceneId: null });
    d.change({ sceneId: "crypt" });
    assert.equal(d.shown()?.t, "made", "a moment with no scene is not leaving");
    d.change({ sceneId: "camp" });
    d.change({ sceneId: "crypt" });
    assert.equal(d.shown(), null);
  });

  test("is over after Not now, and gone where a co-DM brings the players first", () => {
    const d = dm(table());
    d.make("crypt");
    d.change({ sceneId: "crypt" });
    dismissArrival(d.scope);
    assert.equal(d.shown(), null);

    const co = dm(table());
    co.make("crypt");
    co.change({ sceneId: "crypt" });
    co.change({ players: "crypt" });
    assert.equal(co.shown(), null, "no placement either: this device moved nobody");
    co.change({ players: "mat" });
    assert.equal(co.shown(), null, "nor when they go back");
  });

  test("an import that opened its scene early raises no notice where the DM left it before the outcome", () => {
    const d = dm(table());
    d.change({ sceneId: "crypt" });
    sceneMade(d.scope, "crypt");
    assert.equal(d.shown()?.t, "made", "still there at the outcome");

    const left = dm(table());
    left.change({ sceneId: "crypt" });
    left.change({ sceneId: "camp" });
    sceneMade(left.scope, "crypt");
    left.change({ sceneId: "crypt" });
    assert.equal(left.shown(), null);

    const moved = dm(table(), "crypt");
    moved.change({ players: "crypt" });
    sceneMade(moved.scope, "crypt");
    moved.change({ players: "mat" });
    assert.equal(moved.shown(), null, "a co-DM had the players there before it");
  });

  test("is not drawn with the players on it, even before the record hears of that", () => {
    const view = table();
    const record = stepArrival(NO_ARRIVAL, { t: "made", sceneId: "crypt", left: null });
    assert.equal(arrivalShown(record, view, { meta: { playerSceneId: "mat" }, scenes: view.scenes }, "crypt")?.t, "made");
    assert.equal(arrivalShown(record, view, { meta: { playerSceneId: "crypt" }, scenes: view.scenes }, "crypt"), null);
    assert.equal(arrivalShown(record, view, null, "crypt"), null);
  });

  test("no Room to read, as in view as a player, records the scene and opens it, and nothing more", () => {
    const scope = new RoomScope();
    const opened: string[] = [];
    openMadeScene(scope, { switchScene: (id) => opened.push(id) }, "crypt");
    assert.deepEqual(opened, ["crypt"]);
    assert.equal(scope.get(arrivalSlot).getState().made?.left, null);
  });
});

describe("a press that moves the players", () => {
  /** The DM on the scene made, with the move pressed. */
  function pressed(view = table()) {
    const d = dm(view);
    d.make("crypt");
    d.change({ sceneId: "crypt" });
    return { ...d, answer: movePressed(d.scope, "crypt") };
  }

  test("keeps the notice, busy, until the answer, whatever the view predicts", () => {
    const d = pressed();
    d.change({ view: table((s) => (s.meta = { ...s.meta, playerSceneId: "crypt" })) });
    assert.deepEqual([d.shown()?.t, d.shown()?.t === "made" && (d.shown() as { busy: boolean }).busy], ["made", true]);
    d.change({ view: table() });
    d.answer(false);
    assert.deepEqual(d.record().out, []);
    assert.equal((d.shown() as { busy: boolean }).busy, false, "refused, its buttons are back");
  });

  test("taken, the notice names who has no token there", () => {
    const d = pressed(table((s) => (s.tokens = { b: pc("b", "bree", "crypt"), p: pc("p", "pip", "crypt", { visibility: "dm" }) })));
    d.change({ players: "crypt" });
    d.answer(true);
    assert.equal(said(d.shown()), "Players are on Crypt level 1. Thistle has no token here.");
    assert.deepEqual(d.lines, [], "the notice says it");
    d.change({ players: "camp" });
    d.change({ players: "crypt" });
    assert.equal(d.shown(), null, "a co-DM moved them on and back, which is no press of this device");
  });

  test("taken, several missing are all named", () => {
    const d = pressed();
    d.change({ players: "crypt" });
    d.answer(true);
    assert.equal(said(d.shown()), "Players are on Crypt level 1. Thistle, Bree and Pip have no token here.");
  });

  test("with nobody missing there is no notice, and the line is said once", () => {
    const everyone = (s: RoomState) => void (s.tokens = { t: pc("t", "thistle", "crypt"), b: pc("b", "bree", "crypt"), p: pc("p", "pip", "crypt") });
    const d = pressed(table(everyone));
    d.change({ players: "crypt" });
    d.answer(true);
    d.change();
    assert.equal(d.shown(), null);
    assert.deepEqual(d.lines.map((l) => [l.text, l.toast]), [["Players are on Crypt level 1.", false]]);

    const [line] = d.lines;
    assert.equal(line!.read(), "Players are on Crypt level 1.");
    d.s.view = table((s) => (everyone(s), void (s.scenes.crypt = scene("crypt", { name: "Vault" }))));
    assert.equal(line!.read(), "Players are on Vault.", "said by the name it has as it is said");
    d.s.players = "mat";
    assert.equal(line!.read(), null, "they have gone on");
    d.s.players = "crypt";
    d.s.view = table((s) => delete s.scenes.crypt);
    assert.equal(line!.read(), null, "the scene is deleted");
  });

  test("placing the last of them says nothing more, since the notice was up", () => {
    const d = pressed(table((s) => (s.tokens = { b: pc("b", "bree", "crypt"), p: pc("p", "pip", "crypt") })));
    d.change({ players: "crypt" });
    d.answer(true);
    assert.equal(d.shown()?.t, "arrived");
    d.s.view = table((s) => (s.tokens = { t: pc("t", "thistle", "crypt"), b: pc("b", "bree", "crypt"), p: pc("p", "pip", "crypt") }));
    d.change();
    assert.equal(d.shown(), null);
    assert.equal(d.record().moved, null);
    assert.deepEqual(d.lines, []);
  });

  test("a scene not on screen keeps its record until the DM opens it", () => {
    const d = dm(table());
    const answer = movePressed(d.scope, "camp");
    d.change({ players: "camp" });
    answer(true);
    assert.equal(d.shown(), null);
    d.change({ sceneId: "camp" });
    assert.equal(d.shown()?.t, "arrived");
    d.change({ sceneId: "mat" });
    d.change({ sceneId: "camp" });
    assert.equal(d.shown(), null, "left, it is over");
  });

  for (const over of ["Not now", "another scene and back"] as const) {
    test(`after ${over}, no answer brings a notice back, and a new press does`, () => {
      for (const there of [true, false]) {
        const d = pressed();
        if (over === "Not now") dismissArrival(d.scope);
        else {
          d.change({ sceneId: "camp" });
          d.change({ sceneId: "crypt" });
        }
        assert.equal(d.shown(), null);
        if (there) d.change({ players: "crypt" });
        d.answer(there);
        assert.equal(d.shown(), null);
        assert.deepEqual(d.record().out, [], "nothing stays busy");
        d.change({ players: "crypt" });
        movePressed(d.scope, "crypt")(true);
        assert.equal(d.shown()?.t, "arrived");
      }
    });
  }

  test("a move still out when a newer scene is made never replaces that scene's notice", () => {
    const d = dm(table());
    const answer = movePressed(d.scope, "camp");
    d.make("crypt");
    d.change({ sceneId: "crypt", players: "camp" });
    answer(true);
    assert.equal(said(d.shown()), "Only you see Crypt level 1. Players are on Camp.");
  });

  test("of two moves out, a refused second leaves the first's", () => {
    const d = dm(table());
    const camp = movePressed(d.scope, "camp");
    const crypt = movePressed(d.scope, "crypt");
    d.change({ players: "camp" });
    camp(true);
    crypt(false);
    d.change({ sceneId: "camp" });
    assert.equal(d.shown()?.t, "arrived");
    assert.deepEqual(d.record().out, []);
  });

  test("a move to a floor counts for its scene", () => {
    const d = dm(tower((s) => (s.meta = { ...s.meta, playerSceneId: "camp" })), "a");
    const answer = movePressed(d.scope, "a");
    d.change({ players: "a" });
    answer(true);
    assert.equal(said(d.shown()), "Players are on Tower. Bree has no token here.");
  });

  test("an import's outcome after its players came leaves the placement notice", () => {
    const d = dm(table(), "crypt");
    const answer = movePressed(d.scope, "crypt");
    d.change({ players: "crypt" });
    answer(true);
    sceneMade(d.scope, "crypt");
    assert.equal(d.shown()?.t, "arrived");
  });
});

describe("companions left behind", () => {
  test("those on the players' scene, by the name the DM reads, and no spell's object", () => {
    const view = table((s) => {
      s.tokens = { w: wolf("w", "mat"), h: wolf("h", "mat", { kind: "object", name: "Spiritual Weapon" }), g: token("g", { sceneId: "mat", companion: { of: "guard", turn: "own" } }), far: wolf("far", "camp") };
    });
    assert.deepEqual(companionsHere(view, "mat", "mat"), { on: "mat", names: [{ character: "thistle", companion: "Wolf" }] });
    assert.equal(companionsHere(view, "camp", "mat"), null, "from a third scene this device cannot tell");
    assert.equal(companionsHere(view, "mat", null), null);
    assert.equal(companionsHere(table(), "mat", "mat"), null, "none, so no sentence");
  });

  test("are named from any floor of the players' scene", () => {
    const view = tower((s) => (s.tokens = { w: wolf("w", "a", { companion: { of: "bree", turn: "shared" } }) }));
    for (const start of ["g", "a"]) assert.deepEqual(companionsHere(view, "g", start), { on: "g", names: [{ character: "bree", companion: "Wolf" }] }, "by its main floor, wherever the players started");
  });

  test("follow the notice from the scene made, less one that came too", () => {
    const d = dm(table((s) => (s.tokens = { w: wolf("w", "mat"), o: wolf("o", "mat", { name: "Owl", companion: { of: "bree", turn: "shared" } }) })));
    // The switch takes the old scene's tokens off this device.
    openMadeScene(d.scope, { switchScene: () => void (d.s.view = table()) }, "crypt");
    d.change({ sceneId: "crypt" });
    const answer = movePressed(d.scope, "crypt");
    d.change({ players: "crypt" });
    answer(true);
    assert.equal(said(d.shown()), "Players are on Crypt level 1. Thistle, Bree and Pip have no token here. The companions Wolf and Owl stay on Battle mat.");
    d.s.view = table((s) => (s.tokens = { o: wolf("o", "crypt", { name: "Owl", companion: { of: "bree", turn: "shared" } }) }));
    d.change();
    assert.equal(said(d.shown()), "Players are on Crypt level 1. Thistle, Bree and Pip have no token here. Thistle's companion Wolf stays on Battle mat.");
  });

  test("are read by the names they have now, and not at all once the scene or the character is gone", () => {
    const d = dm(table((s) => (s.tokens = { w: wolf("w", "mat") })));
    openMadeScene(d.scope, { switchScene: () => void (d.s.view = table()) }, "crypt");
    d.change({ sceneId: "crypt" });
    const answer = movePressed(d.scope, "crypt");
    d.change({ players: "crypt" });
    answer(true);
    const rest = (over: (s: RoomState) => void) => {
      d.change({ view: table(over) });
      return said(d.shown())!.replace(/^.* no token here\./, "");
    };
    assert.equal(rest(() => {}), " Thistle's companion Wolf stays on Battle mat.");
    assert.equal(rest((s) => (s.scenes.mat = scene("mat", { name: "Road" }))), " Thistle's companion Wolf stays on Road.");
    assert.equal(rest((s) => (s.characters.thistle = character("thistle", { name: "Thorn", ownerIds: ["p1"] }))), " Thorn's companion Wolf stays on Battle mat.");
    assert.equal(rest((s) => delete s.scenes.mat), "");
    assert.equal(rest((s) => delete s.characters.thistle), "");
  });

  test("with nobody missing, are the toast", () => {
    const all = (sceneId: string) => ({ t: pc("t", "thistle", sceneId), b: pc("b", "bree", sceneId), p: pc("p", "pip", sceneId) });
    const d = dm(table((s) => (s.tokens = { ...all("mat"), w: wolf("w", "mat") })));
    const answer = movePressed(d.scope, "crypt");
    d.change({ players: "crypt" });
    answer(true);
    d.s.view = table((s) => {
      s.tokens = all("crypt");
      s.meta = { ...s.meta, view: { follow: false, blackout: true } };
    });
    d.change({ sceneId: "crypt" });
    assert.deepEqual(d.lines.map((l) => [l.text, l.toast]), [["Players are on Crypt level 1. Thistle's companion Wolf stays on Battle mat. Players see black until you end the blackout.", true]]);
  });
});

describe("who is missing", () => {
  test("the Party bar's characters in its order, less the dead, with none on any floor", () => {
    assert.deepEqual(missingParty(table(), "crypt").map((c) => c.name), ["Thistle", "Bree", "Pip"], "the DM's own guard is no one to place");
    const dead = table((s) => (s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"], actor: actor({ life: "dead", hp: { cur: 0, max: 20, temp: 0 } }) })));
    assert.deepEqual(missingParty(dead, "crypt").map((c) => c.name), ["Thistle", "Pip"]);
    const upstairs = tower((s) => (s.tokens = { b: pc("b", "bree", "a") }));
    assert.deepEqual(missingParty(upstairs, "g"), [], "on another floor of the scene");
    const hidden = table((s) => (s.tokens = { t: pc("t", "thistle", "crypt", { visibility: "dm" }) }));
    assert.deepEqual(missingParty(hidden, "crypt").map((c) => c.name), ["Bree", "Pip"]);
  });

  test("their names stay one line", () => {
    assert.equal(partyNames(["Thistle"]), "Thistle");
    assert.equal(partyNames(["Thistle", "Bree"]), "Thistle and Bree");
    assert.equal(partyNames(["Thistle", "Bree", "Pip"]), "Thistle, Bree and Pip");
    assert.equal(partyNames(["Thistle", "Bree", "Pip", "Ash"]), "Thistle, Bree and 2 others");
    assert.equal(partyNames(["Thistle", "Bree", "Pip", "Ash", "Oak"]), "Thistle, Bree and 3 others");
    assert.equal(placeLabel([{ name: "Thistle" }]), "Place Thistle");
    assert.equal(placeLabel([{ name: "Thistle" }, { name: "Bree" }]), "Place their tokens");
  });
});

describe("placing the party", () => {
  const ids = ["thistle", "bree", "pip"];
  let made = 0;
  const newId = () => `new${++made}`;
  beforeEach(() => (made = 0));

  function ctx(view: RoomState, refuse: readonly string[] = [], sceneId = "crypt") {
    const sent: { op: ClientOp; group: string | undefined }[] = [];
    const dispatch = (op: ClientOp, opts?: { group?: string }) => {
      if (op.t === "token.create" && refuse.includes("ref" in op.token.actor ? op.token.actor.ref : "")) return null;
      return sent.push({ op, group: opts?.group });
    };
    return { sent, ctx: { scene: view.scenes[sceneId]!, getState: () => ({ view, sceneId }), actions: { newId, dispatch } } as unknown as ToolContext };
  }

  test("each takes its own free spot, a large one's box counted, clear of who is there", () => {
    const view = table((s) => {
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"], size: "large" });
      s.tokens = { x: token("x", { sceneId: "crypt", x: 10, y: 10 }) };
    });
    const tokens = partyDrop(view, view.scenes.crypt!, { x: 10.5, y: 10.5 }, ids, newId);
    assert.deepEqual(tokens.map((t) => ["ref" in t.actor && t.actor.ref, t.sceneId, t.kind]), [["thistle", "crypt", "pc"], ["bree", "crypt", "pc"], ["pip", "crypt", "pc"]]);
    const cells = [...tokens, view.tokens.x!].flatMap((t) => (t.size === "large" ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]).map(([dx, dy]) => `${t.x + dx!},${t.y + dy!}`));
    assert.equal(new Set(cells).size, cells.length, "nobody stands on anybody");
  });

  test("on a hex scene each stands on a hex of its own", () => {
    const view = table((s) => (s.scenes.crypt = scene("crypt", { gridShape: "hexColumns" })));
    const tokens = partyDrop(view, view.scenes.crypt!, { x: 10.5, y: 10.5 }, ids, newId);
    assert.equal(new Set(tokens.map((t) => `${t.x},${t.y}`)).size, 3);
    assert.ok(tokens.some((t) => !Number.isInteger(t.x) || !Number.isInteger(t.y)), "off the squares, on the hexes");
  });

  test("stands them on a platform there, not inside it", () => {
    const { buildChunks } = world({ heights: raised(6, 0, 12, 12, 10) });
    const view = table((s) => void Object.assign(s, { buildChunks, scenes: { ...s.scenes, s1: scene("s1") } }));
    assert.equal(partyDrop(view, view.scenes.s1!, { x: 9, y: 6 }, ["thistle"], newId)[0]!.elevation, 10);
  });

  test("sends one undo step, the last selected, and previews what it sends", () => {
    const view = table();
    const { ctx: c, sent } = ctx(view);
    const pending = partyPending(ids, ["Thistle", "Bree", "Pip"]);
    const what = (now: RoomState | null) => describePending(pending, now);
    assert.equal(what(view), "Thistle, Bree and Pip");
    assert.equal(what({ ...view, characters: { ...view.characters, bree: { ...view.characters.bree!, name: "Rose" } } }), "Thistle, Rose and Pip", "by the names they have now");
    assert.equal(what(null), "Thistle, Bree and Pip");
    const spots = (tokens: readonly { x: number; y: number }[]) => tokens.map((t) => [t.x, t.y]);
    const ghosts = pending.preview({ x: 10, y: 10 }, c);
    assert.equal(sent.length, 0, "a preview sends nothing");
    const result = pending.place({ x: 10, y: 10 }, c);
    const tokens = sent.flatMap((s) => (s.op.t === "token.create" ? [s.op.token] : []));
    assert.deepEqual(spots(ghosts), spots(tokens));
    assert.equal(tokens.length, 3);
    assert.equal(new Set(sent.map((s) => s.group)).size, 1);
    assert.ok(sent[0]!.group);
    assert.deepEqual(result, { placed: tokens[2]!.id });
  });

  test("places as many as the tap's side of the walls holds, and names who is left out", () => {
    // A passage one square deep along the map's west edge, where a Huge one's middle would be past the wall.
    const { buildChunks } = world({ edges: Object.fromEntries(Array.from({ length: 30 }, (_, y) => [`1,${y},w`, { kind: "wall" as const }])) });
    const view = table((s) => {
      Object.assign(s, { buildChunks, scenes: { ...s.scenes, s1: scene("s1") } });
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"], size: "huge" });
    });
    const { ctx: c, sent } = ctx(view, [], "s1");
    const pending = partyPending(ids, ["Thistle", "Bree", "Pip"]);
    const tap = { x: 0.5, y: 9.5 };
    assert.equal(pending.preview(tap, c).length, 2);
    const result = pending.place(tap, c);
    assert.deepEqual(sent.map((s) => s.op.t === "token.create" && "ref" in s.op.token.actor && s.op.token.actor.ref), ["thistle", "pip"]);
    assert.ok(sent.every((s) => s.op.t === "token.create" && s.op.token.x === 0));
    assert.equal(result.placed !== null && result.leftOut, "No room here for Bree.");
    assert.deepEqual(partyPending(["bree"], ["Bree"]).place(tap, c), { placed: null, why: "No room here for Bree." });
  });

  test("skips who was placed, died, was deleted or left the party since the press", () => {
    const view = table((s) => {
      s.tokens = { t: pc("t", "thistle", "crypt") };
      s.characters.pip = { ...s.characters.pip!, party: undefined } as never;
      s.characters.ash = character("ash", { name: "Ash", ownerIds: ["p1"], actor: actor({ life: "dead", hp: { cur: 0, max: 20, temp: 0 } }) });
    });
    const { ctx: c, sent } = ctx(view);
    partyPending([...ids, "ash", "gone"], []).place({ x: 10, y: 10 }, c);
    assert.deepEqual(sent.map((s) => s.op.t === "token.create" && "ref" in s.op.token.actor && s.op.token.actor.ref), ["bree"]);
  });

  test("says why where nobody needs one now, and leaves a refusal to the room", () => {
    const placed = table((s) => (s.tokens = { t: pc("t", "thistle", "crypt") }));
    assert.deepEqual(partyPending(["thistle"], ["Thistle"]).place({ x: 1, y: 1 }, ctx(placed).ctx), { placed: null, why: "Nobody here needs a token now, so nothing was placed." });
    const some = ctx(table(), ["pip"]);
    const result = partyPending(ids, []).place({ x: 1, y: 1 }, some.ctx);
    assert.equal(some.sent.length, 2, "a full room refuses one, and the others stand");
    assert.deepEqual(result, { placed: some.sent[1]!.op.t === "token.create" ? some.sent[1]!.op.token.id : "" });
    assert.deepEqual(partyPending(ids, []).place({ x: 1, y: 1 }, ctx(table(), ids).ctx), { placed: null, why: null });
  });

  test("on a floor players have not reached the options row warns, until nobody is left to place", () => {
    const pending = partyPending(["bree", "thorn"], ["Bree", "Thorn"]);
    const view = tower((s) => (s.characters.thorn = { ...s.characters.thorn!, party: true }));
    assert.equal(placingOpens(view, pending, "a"), "Players haven't reached Attic. Placing Bree and Thorn here opens it to them.");
    const bree = { b: pc("b", "bree", "g") };
    assert.equal(placingOpens({ ...view, tokens: { ...bree, t: pc("t", "thorn", "g") } }, pending, "a"), null);
    const dead = character("thorn", { name: "Thorn", ownerIds: [], party: true, actor: actor({ life: "dead", hp: { cur: 0, max: 20, temp: 0 } }) });
    assert.equal(placingOpens({ ...view, characters: { ...view.characters, thorn: dead }, tokens: bree }, pending, "a"), null, "the dead are not placed");
  });
});

describe("New scene opened at a kind", () => {
  const ui = { openPanel: () => {} };
  function routed(scope: RoomScope) {
    const asks: RouteRequest[] = [];
    scope.get(routeSlot).room = { offers: () => true, ask: (r) => asks.push(r) };
    return () => asks.map(({ panel, page, anchor, press }) => ({ panel, page, anchor, press }));
  }
  const items = new Map<string, string>();
  beforeEach(() => {
    items.clear();
    Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }, configurable: true });
  });
  afterEach(() => {
    setModuleShown("builder", "dm", true);
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  test("presses the kind, only shows it while the form works, and goes to the line that says why in a full room", () => {
    const d = dm(table());
    const asks = routed(d.scope);
    assert.equal(openNewScene(d.scope, ui, "map"), true);
    d.scope.get(roomPasteSlot).setState({ busy: { scene: true, handout: false } });
    openNewScene(d.scope, ui, "map");
    d.s.view = table((s) => {
      for (let i = Object.keys(s.scenes).length; i < LIMITS.scenesPerRoom; i++) s.scenes[`s${i}`] = scene(`s${i}`);
    });
    openNewScene(d.scope, ui, "map");
    assert.deepEqual(asks(), [
      { panel: "scenes", page: "new", anchor: "scenes.new.map", press: true },
      { panel: "scenes", page: "new", anchor: "scenes.new.map", press: undefined },
      { panel: "scenes", page: undefined, anchor: "scenes.new", press: undefined },
    ]);
  });

  test("a kind whose part this device hides goes nowhere", () => {
    const d = dm(table());
    const asks = routed(d.scope);
    setModuleShown("builder", "dm", false);
    for (const kind of ["builder", "dungeon"] as const satisfies readonly NewSceneKind[]) assert.equal(openNewScene(d.scope, ui, kind), false);
    assert.deepEqual(asks(), []);
    assert.equal(openNewScene(d.scope, ui, "mat"), true);
  });
});

// ---------------------------------------------------------------- any order of events

function frozen(record: ArrivalRecord): ArrivalRecord {
  for (const part of [record.out, record.made, record.moved, ...record.out]) if (part) Object.freeze(part);
  return Object.freeze(record);
}

test("stepArrival keeps an event it does not know of from changing anything", () => {
  assert.equal(stepArrival(NO_ARRIVAL, { t: "answered", gen: 9, there: true, left: null }), NO_ARRIVAL);
  assert.equal(stepArrival(NO_ARRIVAL, { t: "dismissed" }), NO_ARRIVAL);
  assert.equal(stepArrival(NO_ARRIVAL, { t: "renamed", ids: new Map([["crypt", "fresh"]]) }), NO_ARRIVAL);
  const quiet = { t: "room", shown: null, players: null, exists: false, missing: 0 } as const;
  assert.equal(stepArrival(NO_ARRIVAL, quiet), NO_ARRIVAL, "the board changes at every drag, so an unchanged record is the same one");
});

/**
 * One random session of a DM, a co-DM and the server, in the shapes the
 * store gives them: the server answers moves in order, a move's change is
 * in before its answer is told, a lost answer is settled by the snapshot's
 * players, and a scene opens some time after it is asked for. After every
 * event it checks what the notice may never do, I1 to I9 below.
 */
function session(seed: number, seen: Map<string, number>): void {
  const next = rng(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const mark = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);
  const trail: string[] = [];

  let view = table((s) => (s.scenes = { mat: scene("mat", { floor: { of: "mat", level: 0, name: "Ground" } }), loft: scene("loft", { floor: { of: "mat", level: 1, name: "Loft", height: 10 } }), camp: scene("camp") }));
  const d = dm(view);
  const main = (id: string | null) => (id === null || !view.scenes[id] ? null : (view.scenes[id]!.floor?.of ?? id));
  const set = (patch: Partial<RoomState>) => (view = d.s.view = { ...view, ...patch });

  let made = 0;
  let opening: string | null = null;
  const importing: string[] = [];
  const moves: { gen: number; sceneId: string; overtaken: boolean; answer(there: boolean): void }[] = [];
  /** Scenes whose notice may not show again, as the design words it: dismissed, or left. */
  const finished = new Set<string>();
  /** The press made in the notice, whose busy notice must hold. */
  let waiting: { gen: number; sceneId: string } | null = null;
  /** The scene made that has not been on screen yet, nor had the players come another way. */
  let unseen: string | null = null;
  let onScreen = main("mat");

  /** The room changes: the record hears it at once, as from the store. */
  const changed = (over: Partial<typeof d.s> = {}) => {
    Object.assign(d.s, over);
    const now = main(d.s.sceneId);
    if ((now !== null && now !== onScreen) || (onScreen !== null && !view.scenes[onScreen])) {
      if (onScreen !== null) finished.add(onScreen);
      if (waiting?.sceneId === onScreen) waiting = null;
      onScreen = now;
    }
    unseen = stillUnseen(unseen);
    arrivalRoomChanged(d.scope);
  };
  const stillUnseen = (id: string | null) => (id === null || onScreen === id || (main(d.s.players) === id && !moves.some((m) => m.sceneId === id && !m.overtaken)) ? null : id);
  const recorded = (id: string) => {
    // A scene the DM left is over, and one the players were moved to is not new.
    if (finished.has(id) || d.record().moved?.sceneId === id) return;
    for (const m of moves) if (m.sceneId !== id) m.overtaken = true;
    waiting = waiting?.sceneId === id ? waiting : null;
    unseen = stillUnseen(id);
  };
  const press = (id: string) => {
    finished.delete(main(id)!);
    const answer = movePressed(d.scope, id);
    moves.push({ gen: d.record().gen, sceneId: main(id)!, overtaken: false, answer });
  };
  const settle = (move: (typeof moves)[number], there: boolean) => {
    const live = d.record().out.find((m) => m.gen === move.gen)?.live === true;
    if (waiting?.gen === move.gen || (there && live)) waiting = null;
    unseen = there && live ? null : stillUnseen(unseen);
    move.answer(there);
    assert.equal(d.record().out.some((m) => m.gen === move.gen), false, "I8: an answer ends its press's wait");
    if (move.overtaken) assert.notEqual(d.record().moved?.gen, move.gen, "I4: an older move never replaces a newer scene's notice");
  };
  const ids = () => Object.keys(view.scenes);
  const characters = () => Object.keys(view.characters);

  const events: Record<string, () => void> = {
    make() {
      const id = `new${++made}`;
      set({ scenes: { ...view.scenes, [id]: scene(id) } });
      recorded(id);
      d.make(id);
      opening = id;
    },
    importStarts() {
      const id = `new${++made}`;
      set({ scenes: { ...view.scenes, [id]: scene(id) } });
      importing.push(id);
      opening = id;
      changed();
    },
    importDone() {
      const id = importing.shift();
      if (id === undefined) return;
      recorded(id);
      sceneMade(d.scope, id);
    },
    lands() {
      if (opening !== null && view.scenes[opening]) changed({ sceneId: opening });
      opening = null;
    },
    looks() {
      opening = pick(ids());
    },
    trapCard: () => changed({ sceneId: pick(ids()) }),
    blank: () => changed({ sceneId: null }),
    back: () => changed({ sceneId: onScreen }),
    listMove: () => press(pick(ids())),
    noticeMove() {
      const shown = d.shown();
      if (shown?.t !== "made" || shown.busy) return;
      press(shown.floor.id);
      waiting = { gen: d.record().gen, sceneId: shown.scene.id };
      mark("pressed in the notice");
    },
    taken() {
      const move = moves[0];
      if (!move || !view.scenes[move.sceneId]) return;
      moves.shift();
      changed({ players: move.sceneId });
      settle(move, true);
    },
    refused() {
      const move = moves.shift();
      if (move) settle(move, false);
    },
    reconnect() {
      const lost = moves.splice(0);
      if (lost.length === 0) return;
      mark("answers lost");
      const reached = lost.filter((m) => view.scenes[m.sceneId] && next() < 0.5);
      changed({ sceneId: next() < 0.3 ? null : d.s.sceneId, players: reached.at(-1)?.sceneId ?? d.s.players });
      for (const move of lost) settle(move, d.s.players === move.sceneId);
    },
    coDmMoves: () => changed({ players: pick([...ids(), null]) }),
    deletes() {
      const id = pick(ids());
      if (id === "mat" || id === "loft") return;
      const { [id]: _gone, ...scenes } = view.scenes;
      set({ scenes, tokens: Object.fromEntries(Object.entries(view.tokens).filter(([, t]) => t!.sceneId !== id)) });
      changed({ players: d.s.players === id ? null : d.s.players, sceneId: d.s.sceneId === id ? (next() < 0.5 ? null : "camp" in scenes ? "camp" : "mat") : d.s.sceneId });
    },
    renamed() {
      const id = unseen;
      if (id === null || !view.scenes[id] || view.scenes[id]!.floor) return;
      const to = `new${++made}`;
      const now = (old: string) => (old === id ? to : old);
      const { [id]: scene_, ...scenes } = view.scenes;
      set({ scenes: { ...scenes, [to]: { ...scene_!, id: to } } });
      for (const m of moves) m.sceneId = now(m.sceneId);
      if (opening !== null) opening = now(opening);
      if (waiting) waiting.sceneId = now(waiting.sceneId);
      // The store tells of the new id once the view has it.
      arrivalRoomChanged(d.scope);
      unseen = to;
      sceneRenamed(d.scope, new Map([[id, to]]));
      mark("renamed");
    },
    placed() {
      const who = pick([...characters(), "none"]);
      if (who === "none" || d.s.sceneId === null) return;
      set({ tokens: { ...view.tokens, [`${who}-${d.s.sceneId}`]: pc(`${who}-${d.s.sceneId}`, who, d.s.sceneId) } });
      changed();
    },
    tokenGone() {
      set({ tokens: {} });
      changed();
    },
    diesOrGoes() {
      const who = pick([...characters(), "none"]);
      if (who === "none") return;
      const { [who]: character_, ...rest } = view.characters;
      set({ characters: next() < 0.5 ? rest : { ...view.characters, [who]: { ...character_!, actor: actor({ life: "dead", hp: { cur: 0, max: 20, temp: 0 } }) } } });
      changed();
    },
    answersNotice() {
      const shown = d.shown();
      if (!shown) return;
      dismissArrival(d.scope);
      finished.add(shown.scene.id);
      if (waiting?.sceneId === shown.scene.id) {
        waiting = null;
        mark("Not now while busy");
      }
    },
  };
  // The steps of a scene made, moved to and answered come more often, so most sessions get that far.
  const names = [...Object.keys(events), ...["make", "lands", "noticeMove", "answersNotice"].flatMap((name) => [name, name, name])];

  for (let i = 0; i < 30; i++) {
    const name = pick(names);
    trail.push(name);
    try {
      events[name]!();
      const record = frozen(d.record());
      const shown = d.shown();
      assert.ok(record.made === null || record.moved === null, "I1: one record, so one notice");
      assert.equal(record.out.length, moves.length, "I8: a wait for each answer to come, and no more");
      const held = waiting as { sceneId: string } | null;
      if (held && d.s.sceneId !== null) assert.ok(shown?.t === "made" && shown.busy && shown.scene.id === held.sceneId, "I6: the notice pressed stays up, busy");
      if (unseen !== null) assert.equal(record.made?.sceneId, unseen, "I7: a scene made keeps its record until it shows");
      if (!shown) continue;
      mark(shown.t === "made" ? (shown.busy ? "made, busy" : "made") : "arrived");
      assert.equal(shown.scene.id, main(d.s.sceneId), "a notice is of the scene on screen");
      assert.equal(finished.has(shown.scene.id), false, "I9: over for good");
      const out = moves.some((m) => m.sceneId === shown.scene.id);
      if (shown.t === "made") {
        assert.equal(shown.floor.id, d.s.sceneId, "a move starts the players on the floor on screen");
        assert.ok(main(d.s.players) !== shown.scene.id || out, "I2: the players are elsewhere, or a move to it is out");
        if (shown.busy) assert.ok(out, "I8: busy only with a move of this device out");
      } else {
        assert.equal(main(d.s.players), shown.scene.id, "I3: the players are there");
        assert.ok(missingParty(view, shown.scene.id).length > 0 && shown.missing.length > 0, "I3: someone is missing");
      }
    } catch (e) {
      throw new Error(`seed ${seed}, after ${trail.join(", ")}`, { cause: e });
    }
  }
}

test("whatever order scenes, moves, answers and deletes come in, the notice keeps its rules", () => {
  const seen = new Map<string, number>();
  for (let seed = 0; seed < 2000; seed++) session(seed, seen);
  for (const what of ["made", "made, busy", "arrived", "pressed in the notice", "Not now while busy", "answers lost", "renamed"]) assert.ok((seen.get(what) ?? 0) > 50, `${what}: ${seen.get(what) ?? 0} times`);
});

// docs/design/design-v1-reload-keeps.md 4.1
describe("a DM whose page came back on a scene of their own", () => {
  const line = (state: RoomState, shown: string | null) => aloneLine(state, { meta: state.meta, scenes: state.scenes } as never, shown);

  test("hears who sees it and where the players are, in the notice's words", () => {
    assert.equal(line(table(), "crypt"), "Only you see Crypt level 1. Players are on Battle mat.");
    assert.equal(line(table((s) => (s.members.dm2 = member("dm2", "dm"))), "crypt"), "Only DMs see Crypt level 1. Players are on Battle mat.");
    assert.equal(line(table((s) => (s.meta.playerSceneId = null)), "crypt"), "Only you see Crypt level 1. Players have no map now.");
    assert.equal(line(table((s) => (s.meta = { ...s.meta, view: { ...s.meta.view, blackout: true } as never })), "crypt"), "Only you see Crypt level 1. Players are on Battle mat. Players see black until you end the blackout.");
  });

  test("and nothing on the players' scene, on no scene, or before the room is there", () => {
    assert.equal(line(table(), "mat"), null);
    assert.equal(line(table(), null), null);
    assert.equal(aloneLine(table(), null, "crypt"), null);
  });
});
