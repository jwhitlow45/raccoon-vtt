import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GROUND, OPENING_RECT, thornToken, tower, UPPER, withOpening } from "#shared/floorLinksTestutil.ts";
import type { RoomState, Token } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { actor, apply, character, DM, entry, numbered, P1, reveal, token } from "#shared/testutil.ts";
import { SETTLE_MS, TOGETHER_MS } from "../announce/service.ts";
import { moveNote, NOTE_WAIT_MS } from "./moveHelp.ts";
import { Table } from "./moveHelpTesting.ts";
import { endsIn } from "./preview.ts";
import { line, world } from "./testing.ts";

/**
 * The notes after a move (fresh-eyes board 3): what they say, when, and
 * that they give a player nothing their own copy leaves out.
 */

const thistle = (over: Partial<Token> = {}) => token("thistle", { name: "Thistle", kind: "pc", ownerIds: ["p1"], disposition: "ally", x: 2, y: 2, ...over });
const wolf = (over: Partial<Token> = {}) => token("wolf", { name: "Wolf", x: 5, y: 2, ...over });
const open = (tokens: Token[]) => world({ blockMovement: false, tokens });

const WOLF = "Thistle is in Wolf's space. A move can't end there unless the DM allows it.";
const OFF = "It isn't Thistle's turn. Moves aren't locked to turns, so the DM decides if this one stands.";
const BOTH = "It isn't Thistle's turn, and Thistle is in Wolf's space. The DM decides if the move stands.";

/** The state with a fight of these creatures under way, the first one's turn. */
function fight(state: RoomState, ids: readonly string[], next = 1): RoomState {
  let s = apply(state, { t: "encounter.start", entries: ids.map((id, i) => ({ id: `row-${id}`, tokenId: id, value: 20 - i })) } as Op);
  for (let i = 0; i < next; i++) s = apply(s, { t: "encounter.next" });
  return s;
}

describe("the words", () => {
  test("a player hears the rule and that the DM decides, a DM only where the creature is", () => {
    const say = (role: "dm" | "player", space: string | null, offTurn: boolean) => moveNote({ role, name: "Thistle", space, offTurn });
    assert.deepEqual([say("player", "Wolf", false), say("player", null, true), say("player", "Wolf", true), say("player", null, false)], [WOLF, OFF, BOTH, null]);
    assert.equal(moveNote({ role: "dm", name: "Goblin Boss", space: "Goblin Warrior (3)", offTurn: false }), "Goblin Boss is in Goblin Warrior (3)'s space.");
    assert.deepEqual([say("dm", null, true), say("dm", null, false)], [null, null]);
  });
});

describe("ending in a creature's space", () => {
  test("a player's drop says so once the server took it and the token stood still, and not again on the same creature", () => {
    const t = new Table(open([thistle(), wolf({ size: "large" })]), P1);
    t.drag("thistle", { x: 5, y: 2 });
    t.clock.advance(NOTE_WAIT_MS * 2);
    assert.deepEqual(t.said(), [], "nothing before the server's answer");
    t.take();
    t.clock.advance(SETTLE_MS + TOGETHER_MS - 1);
    assert.deepEqual(t.said(), []);
    t.clock.advance(1);
    assert.deepEqual(t.said(), [WOLF]);
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), [], "once");
    t.press("thistle", 1, 0);
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), [], "still in the Wolf's space");
    // Out of it, and in again.
    t.drag("thistle", { x: 9, y: 9 });
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    t.drag("thistle", { x: 5, y: 2 });
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), [WOLF]);
  });

  test("arrow keys through two allies' squares say nothing, unless they stop in one", () => {
    const t = new Table(open([thistle(), token("a", { name: "Ash", x: 3, y: 2 }), token("b", { name: "Birch", x: 4, y: 2 })]), P1);
    for (let i = 0; i < 3; i++) {
      t.press("thistle", 1, 0);
      t.take();
      t.clock.advance(150);
    }
    t.clock.advance(5_000);
    assert.deepEqual(t.said(), []);
    t.press("thistle", -1, 0);
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), ["Thistle is in Birch's space. A move can't end there unless the DM allows it."]);
  });

  test("a DM's arrow keys name a goblin the players can't see, by the name the DM's board shows", () => {
    const s = open([token("boss", { name: "Goblin Boss", x: 7, y: 2 }), token("g1", { name: "Goblin Warrior", number: 1, x: 1, y: 1 }), token("g2", { name: "Goblin Warrior", number: 2, x: 1, y: 3 }), token("g3", { name: "Goblin Warrior", x: 8, y: 2 })]);
    s.scenes.s1 = { ...s.scenes.s1!, fogEnabled: true };
    reveal(s, "s1", { x: 0, y: 0, w: 5, h: 30 });
    const t = new Table(numbered(s), DM);
    t.press("boss", 1, 0);
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), ["Goblin Boss is in Goblin Warrior (3)'s space."]);
  });

  test("a DM's drop gives no note, since its label named the space, and arrow keys within that space add none", () => {
    const t = new Table(open([thistle(), wolf({ size: "large" })]), DM);
    const settle = () => {
      t.take();
      t.clock.advance(NOTE_WAIT_MS);
      return t.said();
    };
    t.drag("thistle", { x: 5, y: 2 });
    assert.deepEqual(settle(), []);
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(), []);
    // A drop on clear ground forgets it too.
    t.drag("thistle", { x: 4, y: 2 });
    assert.deepEqual(settle(), []);
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(), ["Thistle is in Wolf's space."]);
  });

  test("a landing on the same creature is news again once they parted, whoever parted them", () => {
    const settle = (t: Table) => {
      t.take();
      t.clock.advance(NOTE_WAIT_MS);
      return t.said();
    };
    const onWolf = (party: Token[] = []) => {
      const t = new Table(open([thistle(), wolf(), ...party]), P1);
      t.drag("thistle", { x: 5, y: 2 });
      assert.deepEqual(settle(t), [WOLF]);
      return t;
    };
    const again = (t: Table, to = { x: 5, y: 2 }) => {
      t.drag("thistle", to);
      return settle(t);
    };
    const back = onWolf();
    back.others({ t: "token.move", tokenId: "thistle", x: 2, y: 2 });
    assert.deepEqual(again(back), [WOLF], "the DM put Thistle back");
    const walked = onWolf();
    walked.others({ t: "token.move", tokenId: "wolf", x: 12, y: 2 });
    assert.deepEqual(again(walked, { x: 12, y: 2 }), [WOLF], "the Wolf walked off");
    // It walks to where Thistle is already on the way.
    const met = onWolf();
    met.drag("thistle", { x: 9, y: 2 });
    met.others({ t: "token.move", tokenId: "wolf", x: 9, y: 2 });
    assert.deepEqual(settle(met), [WOLF], "the Wolf walked off while the move was on its way");
    const ash = token("ash", { name: "Ash", kind: "pc", x: 5, y: 3, ownerIds: ["p1"] });
    const group = onWolf([ash]);
    group.press("thistle", 0, 5, ["thistle", "ash"]);
    assert.deepEqual(settle(group), []);
    assert.deepEqual(again(group), [WOLF], "a group's move took Thistle off");
    const hid = onWolf();
    for (const visibility of ["dm", "all"]) hid.others({ t: "token.update", tokenId: "wolf", patch: { visibility } } as Op);
    hid.others({ t: "token.move", tokenId: "wolf", x: 6, y: 2 });
    assert.deepEqual(again(hid, { x: 6, y: 2 }), [WOLF], "the Wolf went out of sight");
    // Out of sight and back without a step, for a creature big enough to move within.
    const large = new Table(open([thistle(), wolf({ size: "large" })]), P1);
    large.drag("thistle", { x: 5, y: 2 });
    assert.deepEqual(settle(large), [WOLF]);
    for (const visibility of ["dm", "all"]) large.others({ t: "token.update", tokenId: "wolf", patch: { visibility } } as Op);
    large.press("thistle", 1, 0);
    assert.deepEqual(settle(large), [WOLF], "the Wolf came back into sight round Thistle");
    // The DM's own drag was told by its label, and parted the same way.
    const dm = new Table(open([thistle(), wolf()]), DM);
    dm.drag("thistle", { x: 5, y: 2 });
    assert.deepEqual(settle(dm), []);
    dm.others({ t: "token.move", tokenId: "wolf", x: 6, y: 2 });
    dm.press("thistle", 1, 0);
    assert.deepEqual(settle(dm), ["Thistle is in Wolf's space."]);
  });

  test("an object, or a spell's effect drawn as one, gets no note and no line on its label, in a fight or out of it", () => {
    const box = token("box", { name: "Box", kind: "object", ownerIds: ["p1"], x: 2, y: 5 });
    const spell = token("spell", { name: "Spiritual Weapon", kind: "object", ownerIds: ["p1"], x: 2, y: 5, actor: { inline: actor({ hp: { cur: 0, max: 0, temp: 0 }, ac: 0 }) }, companion: { of: "thistleC" } as never });
    for (const thing of [box, spell]) {
      const base = open([thistle(), wolf(), thing]);
      assert.equal(endsIn(base, { ...thing, x: 5, y: 2 }), null, thing.name);
      for (const [state, who] of [[base, P1], [base, DM], [fight(base, ["wolf", thing === box ? "box" : "thistle"]), P1]] as const) {
        const t = new Table(state, who);
        t.drag(thing.id, { x: 4, y: 2 });
        t.take();
        t.press(thing.id, 1, 0);
        t.take();
        t.clock.advance(NOTE_WAIT_MS);
        assert.equal(t.copy().tokens[thing.id]?.x, 5, "it moved, or this case shows nothing");
        assert.deepEqual(t.said(), [], thing.name);
      }
    }
  });

  test("a creature the DM makes an object as its note waits, and an object made a creature, get none", () => {
    const turn = (kind: Token["kind"], then: Token["kind"]) => {
      const t = new Table(fight(open([thistle({ kind }), wolf()]), ["wolf", "thistle"]), P1);
      t.drag("thistle", { x: 5, y: 2 });
      t.take();
      if (then !== kind) t.others({ t: "token.update", tokenId: "thistle", patch: { kind: then } } as Op);
      assert.equal(t.copy().tokens.thistle?.kind, then);
      t.clock.advance(NOTE_WAIT_MS);
      return t.said();
    };
    assert.deepEqual(turn("npc", "npc"), [BOTH]);
    assert.deepEqual(turn("npc", "object"), []);
    assert.deepEqual(turn("object", "npc"), []);
  });

  test("a group's moves, and a rider who changes seats, give no note", () => {
    const horse = token("horse", { name: "Horse", kind: "npc", size: "large", x: 5, y: 2, ownerIds: ["p1"] });
    const t = new Table(open([thistle({ x: 5, y: 2, attached: { to: "horse", kind: "ride" } }), horse, token("ash", { name: "Ash", kind: "pc", x: 6, y: 2, ownerIds: ["p1"], attached: { to: "horse", kind: "carry" } }), wolf({ x: 9, y: 9 })]), P1);
    t.drag("thistle", { x: 6, y: 2 });
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), [], "she sits beside Ash on the horse");
    const g = new Table(open([thistle(), token("ash", { name: "Ash", kind: "pc", x: 2, y: 3, ownerIds: ["p1"] }), wolf()]), P1);
    g.drag("thistle", { x: 5, y: 2 }, ["thistle", "ash"]);
    g.take();
    g.clock.advance(NOTE_WAIT_MS);
    g.press("thistle", 1, 0, ["thistle", "ash"]);
    g.press("thistle", -1, 0, ["thistle", "ash"]);
    g.take();
    g.take();
    g.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(g.said(), []);
    // A group whose other member a wall holds sends the one move left as a lone token's.
    for (const how of ["drag", "press"] as const) {
      const walled = new Table(world({ edges: line("w", 3, 3, 4), tokens: [thistle(), token("ash", { name: "Ash", kind: "pc", x: 2, y: 3, ownerIds: ["p1"] }), wolf({ x: 3 })] }), P1);
      if (how === "drag") walled.drag("thistle", { x: 3, y: 2 }, ["thistle", "ash"]);
      else walled.press("thistle", 1, 0, ["thistle", "ash"]);
      assert.deepEqual(walled.pending.map((p) => p.op.t), ["token.move"], "one move, or this case shows nothing");
      walled.take();
      walled.said();
      walled.clock.advance(NOTE_WAIT_MS);
      assert.deepEqual(walled.said(), [], how);
    }
  });

  test("a rider's drag of the mount names the mount", () => {
    const t = new Table(open([thistle({ x: 5, y: 5, attached: { to: "horse", kind: "ride", steer: true } }), token("horse", { name: "Horse", kind: "npc", size: "large", x: 5, y: 5, ownerIds: ["p1"] }), wolf({ x: 10, y: 5 })]), P1);
    t.drag("horse", { x: 9, y: 5 }, ["horse"], "thistle");
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(t.said(), ["Horse is in Wolf's space. A move can't end there unless the DM allows it."]);
  });
});

describe("the landing the server confirmed", () => {
  const drop = () => {
    const t = new Table(open([thistle(), wolf()]), P1);
    t.drag("thistle", { x: 5, y: 2 });
    return t;
  };
  const after = (t: Table) => {
    t.clock.advance(NOTE_WAIT_MS * 3);
    return t.said();
  };

  test("a refused or unknown answer says nothing and changes no memory", () => {
    for (const answer of ["refused", "unknown"] as const) {
      const t = drop();
      t.refuse(answer);
      assert.deepEqual(after(t), [], answer);
      t.drag("thistle", { x: 5, y: 2 });
      t.take();
      assert.deepEqual(after(t), [WOLF], `${answer}, then taken`);
      // A refused move off the Wolf leaves Thistle in its space, told already.
      t.drag("thistle", { x: 9, y: 2 });
      t.refuse(answer);
      t.press("thistle", 0, 0);
      assert.deepEqual(after(t), [], `${answer} off the Wolf`);
    }
  });

  test("a walk the server stops short is read where it stands, not where it was let go", () => {
    const short = drop();
    short.take({ x: 4, y: 2 });
    assert.deepEqual(after(short), []);
    const past = new Table(open([thistle(), wolf()]), P1);
    past.drag("thistle", { x: 9, y: 2 });
    past.take({ x: 5, y: 2 });
    assert.deepEqual(after(past), [WOLF]);
  });

  test("a walk the server holds where it began was no move, on the turn or off it", () => {
    const t = new Table(fight(open([thistle(), wolf(), token("elk", { name: "Elk", x: 2, y: 2 })]), ["wolf", "thistle"]), P1);
    t.drag("thistle", { x: 9, y: 2 });
    t.take({ x: 2, y: 2 });
    assert.deepEqual(after(t), []);
  });

  test("a move overtaken by a later one gives no note, whenever its answer comes", () => {
    const t = drop();
    t.press("thistle", 1, 0);
    t.take();
    assert.deepEqual(after(t), [], "the later move is still on its way");
    t.take();
    assert.deepEqual(after(t), []);
  });

  test("a token someone else moved since, one the DM took away, and a device that shows another scene get none", () => {
    const moved = drop();
    moved.take();
    moved.others({ t: "token.move", tokenId: "thistle", x: 9, y: 9 });
    assert.deepEqual(after(moved), []);
    const gone = drop();
    gone.take();
    gone.others({ t: "token.delete", tokenId: "thistle" });
    assert.deepEqual(after(gone), []);
    const away = drop();
    away.take();
    away.sceneId = "s2";
    assert.deepEqual(after(away), []);
  });

  test("a creature that falls through an opening onto another chose no space, so it gets no note", () => {
    const s = withOpening(tower({ tokens: { thorn: thornToken({ sceneId: UPPER }), gob: token("gob", { sceneId: GROUND, x: OPENING_RECT.x, y: OPENING_RECT.y }) } }));
    const t = new Table({ ...s, openFloors: { [UPPER]: { sceneId: UPPER, rev: 1 } } }, P1);
    t.drag("thorn", { x: OPENING_RECT.x, y: OPENING_RECT.y });
    t.take();
    const thorn = t.copy().tokens.thorn!;
    assert.equal(thorn.sceneId, GROUND);
    assert.equal(endsIn(t.copy(), thorn)?.id, "gob", "it landed on no one, so this case shows nothing");
    assert.deepEqual(after(t), []);
  });

  test("anyone else's move of the token while its note waits ends the wait, if only away and back", () => {
    const t = drop();
    t.take();
    t.clock.advance(400);
    t.others({ t: "token.move", tokenId: "thistle", x: 9, y: 9 });
    t.clock.advance(100);
    t.others({ t: "token.move", tokenId: "thistle", x: 5, y: 2 });
    assert.deepEqual(after(t), []);
    const lifted = drop();
    lifted.take();
    for (const elevation of [10, 0]) lifted.others({ t: "token.move", tokenId: "thistle", x: 5, y: 2, elevation });
    assert.deepEqual(after(lifted), [], "up and down again");
    // A change that moves nothing leaves the note waiting.
    const named = drop();
    named.take();
    named.others({ t: "token.update", tokenId: "thistle", patch: { rotation: 90 } } as Op);
    assert.deepEqual(after(named), [WOLF]);
  });

  test("a creature that left before the note is not named, and one that came is", () => {
    const left = drop();
    left.take();
    left.others({ t: "token.move", tokenId: "wolf", x: 12, y: 12 });
    assert.deepEqual(after(left), []);
    const came = new Table(open([thistle(), wolf()]), P1);
    came.drag("thistle", { x: 8, y: 8 });
    came.take();
    came.others({ t: "token.move", tokenId: "wolf", x: 8, y: 8 });
    assert.deepEqual(after(came), [WOLF]);
  });

  test("a group's move still on its way holds the note back, and no unanswered move is read as made", () => {
    const party = () => [thistle(), token("ash", { name: "Ash", kind: "pc", x: 2, y: 3, ownerIds: ["p1"] }), wolf(), token("elk", { name: "Elk", x: 6, y: 2 })];
    const on = new Table(open(party()), P1);
    on.drag("thistle", { x: 5, y: 2 });
    on.take();
    on.press("thistle", 1, 0, ["thistle", "ash"]);
    assert.deepEqual(after(on), [], "the board shows Thistle past the Wolf");
    // The DM moved Thistle onto the Elk, and the group's step back puts it where it landed, on this screen alone.
    const back = new Table(open(party()), P1);
    back.drag("thistle", { x: 5, y: 2 });
    back.take();
    back.others({ t: "token.move", tokenId: "thistle", x: 6, y: 2 });
    back.press("thistle", -1, 0, ["thistle", "ash"]);
    assert.deepEqual(after(back), []);
    // Ash's drop onto Thistle has no answer yet, so Thistle is in no one's space.
    const guess = new Table(open(party()), P1);
    guess.drag("thistle", { x: 9, y: 9 });
    guess.take();
    guess.drag("ash", { x: 9, y: 9 });
    assert.deepEqual(after(guess), []);
  });

  test("one landing brings one note, whoever comes to its square after", () => {
    const t = new Table(open([thistle(), wolf(), token("elk", { name: "Elk", x: 8, y: 8 })]), P1);
    t.drag("thistle", { x: 5, y: 2 });
    t.take();
    t.clock.advance(SETTLE_MS + TOGETHER_MS);
    t.others({ t: "token.move", tokenId: "wolf", x: 12, y: 12 });
    t.others({ t: "token.move", tokenId: "elk", x: 5, y: 2 });
    assert.deepEqual(after(t), [WOLF]);
  });

  test("the Room going away takes the waiting note with it, and reads the room no more", () => {
    const t = drop();
    t.take();
    assert.equal(t.listeners, 1);
    t.notes.dispose();
    assert.equal(t.listeners, 0);
    assert.deepEqual(after(t), []);
  });
});

describe("off the creature's turn", () => {
  const settle = (t: Table) => {
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
    return t.said();
  };

  test("a player hears it once a fight, and again in the next one", () => {
    const base = open([thistle(), wolf({ x: 12, y: 12 })]);
    const t = new Table(fight(base, ["wolf", "thistle"]), P1);
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(t), [OFF]);
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(t), []);
    // The next round, and a turn of Thistle's own between, change nothing.
    for (let i = 0; i < 2; i++) t.others({ t: "encounter.next" });
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(t), []);
    t.others({ t: "encounter.end" });
    t.changed((s) => fight(s, ["wolf", "thistle"]));
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(t), [OFF]);
    // A fight that replaced it while this device heard nothing between shows as a lower round.
    t.changed((s) => ({ ...s, encounter: { ...s.encounter!, round: 4 } }));
    t.changed((s) => ({ ...s, encounter: { ...s.encounter!, round: 1 } }));
    t.press("thistle", 1, 0);
    assert.deepEqual(settle(t), [OFF]);
  });

  test("both at once is one note, and the next move onto another creature names the space alone", () => {
    const t = new Table(fight(open([thistle(), wolf(), token("elk", { name: "Elk", x: 8, y: 8 })]), ["wolf", "thistle"]), P1);
    t.drag("thistle", { x: 5, y: 2 });
    assert.deepEqual(settle(t), [BOTH]);
    t.drag("thistle", { x: 8, y: 8 });
    assert.deepEqual(settle(t), ["Thistle is in Elk's space. A move can't end there unless the DM allows it."]);
  });

  test("none on the creature's own turn, before the fight starts, without a row, or for a DM", () => {
    const base = open([thistle(), wolf({ x: 12, y: 12 })]);
    const quiet = (state: RoomState, who = P1) => {
      const t = new Table(state, who);
      t.press("thistle", 1, 0);
      return settle(t);
    };
    assert.deepEqual(quiet(fight(base, ["thistle", "wolf"])), []);
    assert.deepEqual(quiet(fight(base, ["wolf", "thistle"], 0)), [], "no turn has started");
    assert.deepEqual(quiet(fight(base, ["wolf"])), [], "Thistle is not in the fight");
    assert.deepEqual(quiet(fight(base, ["wolf", "thistle"]), DM), []);
  });

  test("a row that names the character, with no token, is Thistle's own", () => {
    const base = open([thistle({ actor: { ref: "thistleC" }, ownerIds: [] }), wolf({ x: 12, y: 12 })]);
    base.characters.thistleC = character("thistleC", { name: "Thistle" });
    const row = (first: boolean) => ({ ...base, encounter: { rev: 1, round: 1, activeEntryId: first ? "c" : "w", entries: [entry("c", { characterId: "thistleC", value: first ? 20 : 5 }), entry("w", { tokenId: "wolf", value: 10, tieOrder: 1 })] } });
    for (const [first, want] of [[true, []], [false, [OFF]]] as const) {
      const t = new Table(row(first), P1);
      t.press("thistle", 1, 0);
      assert.deepEqual(settle(t), want, first ? "its turn" : "the Wolf's");
    }
  });

  test("a player who moves and ends the turn at once moved on it, and a turn that begins meanwhile makes the note false", () => {
    const base = open([thistle(), wolf({ x: 12, y: 12 })]);
    const ends = new Table(fight(base, ["thistle", "wolf"]), P1);
    ends.press("thistle", 1, 0);
    ends.others({ t: "encounter.next" });
    assert.deepEqual(settle(ends), []);
    const begins = new Table(fight(base, ["wolf", "thistle"]), P1);
    begins.press("thistle", 1, 0);
    begins.take();
    begins.others({ t: "encounter.next" });
    begins.clock.advance(NOTE_WAIT_MS);
    assert.deepEqual(begins.said(), []);
    // Nothing was said, so the fight's one note is still to come.
    begins.others({ t: "encounter.next" });
    begins.press("thistle", 1, 0);
    assert.deepEqual(settle(begins), [OFF]);
  });

  test("a mount steered on its rider's turn shares it, though it has a row of its own", () => {
    const base = open([thistle({ x: 5, y: 5, attached: { to: "horse", kind: "ride", steer: true } }), token("horse", { name: "Horse", kind: "npc", size: "large", x: 5, y: 5, ownerIds: ["p1"] }), wolf({ x: 15, y: 15 })]);
    const on = new Table(fight(base, ["thistle", "horse", "wolf"]), P1);
    assert.deepEqual(on.copy().encounter?.turnStart?.mounts, ["horse"], "the turn is shared, or this case shows nothing");
    on.drag("horse", { x: 8, y: 5 }, ["horse"], "thistle");
    assert.deepEqual(settle(on), []);
    const off = new Table(fight(base, ["wolf", "thistle", "horse"]), P1);
    off.drag("horse", { x: 8, y: 5 }, ["horse"], "thistle");
    assert.deepEqual(settle(off), ["It isn't Horse's turn. Moves aren't locked to turns, so the DM decides if this one stands."]);
  });
});

describe("a player learns nothing their copy leaves out", () => {
  /** Every note a player's moves bring, each with its time, on a room and on its twin without the unseen creature. */
  const run = (state: RoomState, act: (t: Table) => void) => {
    const t = new Table(state, P1);
    const heard: [number, string][] = [];
    t.onNote = (text) => heard.push([t.clock.now(), text]);
    act(t);
    t.clock.advance(5_000);
    return heard;
  };
  const step = (to: { x: number; y: number }) => (t: Table) => {
    t.drag("thistle", to);
    t.clock.advance(40);
    t.take();
    t.clock.advance(NOTE_WAIT_MS);
  };
  const onto = step({ x: 5, y: 2 });

  test("landing on a hidden or a fogged creature is landing on empty ground: no note, on the turn or off it", () => {
    const fog = (s: RoomState) => {
      s.scenes.s1 = { ...s.scenes.s1!, fogEnabled: true };
      reveal(s, "s1", { x: 0, y: 0, w: 5, h: 30 });
      return s;
    };
    const cases: [string, Token, (s: RoomState) => RoomState][] = [
      ["hidden", wolf({ visibility: "dm" }), (s) => s],
      ["fogged", wolf({ x: 6 }), fog],
    ];
    for (const [what, unseen, dress] of cases) {
      const to = step({ x: unseen.x, y: unseen.y });
      for (const fighting of [false, true]) {
        const room = (tokens: Token[]) => {
          const s = dress(open(tokens));
          return fighting ? fight(s, ["elk", "thistle"]) : s;
        };
        const elk = token("elk", { name: "Elk", x: 1, y: 9 });
        const withIt = room([thistle(), elk, unseen]);
        assert.equal(new Table(withIt, P1).copy().tokens.wolf, undefined, `${what}: the copy holds it, so this case shows nothing`);
        const heard = run(withIt, to);
        assert.deepEqual(heard, run(room([thistle(), elk]), to), `${what}, ${fighting ? "in" : "out of"} a fight`);
        assert.deepEqual(heard.map(([, text]) => text), fighting ? [OFF] : [], what);
      }
    }
  });

  test("a hidden creature on a seen one's square changes no word", () => {
    const both = run(open([thistle(), wolf(), token("a-lurker", { name: "Zorvath", x: 5, y: 2, visibility: "dm" })]), onto);
    assert.deepEqual(both, run(open([thistle(), wolf()]), onto));
    assert.deepEqual(both.map(([, text]) => text), [WOLF]);
  });

  test("a disguised creature is named as the player's board names it", () => {
    const heard = run(open([thistle(), token("orc", { name: "Orc Spy", nameHidden: true, publicName: "Pilgrim", x: 5, y: 2 })]), onto);
    assert.deepEqual(heard.map(([, text]) => text), ["Thistle is in Pilgrim's space. A move can't end there unless the DM allows it."]);
  });

  test("a creature hidden as the note waits is not named, and one named before is forgotten with no word", () => {
    const heard = run(open([thistle(), wolf({ size: "large" })]), (t) => {
      t.drag("thistle", { x: 5, y: 2 });
      t.take();
      t.others({ t: "token.update", tokenId: "wolf", patch: { visibility: "dm" } } as Op);
      t.clock.advance(NOTE_WAIT_MS);
      t.press("thistle", 1, 0);
      t.take();
      t.clock.advance(NOTE_WAIT_MS);
    });
    assert.deepEqual(heard, []);
  });

  test("a turn the player can't see reads as any other creature's: the same note, at the same time, once", () => {
    const room = (visibility: Token["visibility"]) => {
      const s = open([thistle(), wolf({ x: 12, y: 12, visibility }), token("elk", { name: "Elk", x: 1, y: 9 })]);
      s.meta.settings = { ...s.meta.settings, revealHiddenOnTurn: false };
      return fight(s, ["elk", "wolf", "thistle"]);
    };
    const act = (t: Table) => {
      step({ x: 3, y: 2 })(t);
      // The Wolf's turn, which a player's copy names only where it shows the Wolf, then a move on it.
      t.others({ t: "encounter.next" });
      step({ x: 4, y: 2 })(t);
    };
    const hidden = new Table(apply(room("dm"), { t: "encounter.next" }), P1);
    assert.deepEqual([hidden.copy().encounter?.activeEntryId, hidden.copy().encounter?.started], [null, true], "the copy says whose turn it is, so this case shows nothing");
    const heard = run(room("dm"), act);
    assert.deepEqual(heard, run(room("all"), act));
    assert.deepEqual(heard.map(([, text]) => text), [OFF]);
    // Moved on the unseen turn first.
    const on = (visibility: Token["visibility"]) => run(apply(room(visibility), { t: "encounter.next" }), step({ x: 3, y: 2 }));
    assert.deepEqual(on("dm"), on("all"));
    assert.deepEqual(on("dm").map(([, text]) => text), [OFF]);
  });
});

describe("what a screen reader hears", () => {
  const boss = () => open([token("boss", { name: "Goblin Boss", x: 2, y: 6 }), wolf({ x: 3, y: 6 }), token("elk", { name: "Elk", x: 9, y: 9 })]);
  const NOTE = "Goblin Boss is in Wolf's space.";
  const step = (t: Table) => {
    t.press("boss", 1, 0);
    t.take();
  };

  test("the move and its note are one message, the move first, however long the page takes to draw the toast", () => {
    for (const drawMs of [0, 10, 49, 50, 51, 120, 900]) {
      const t = new Table(boss(), DM);
      t.drawMs = drawMs;
      step(t);
      t.clock.advance(3_000);
      assert.deepEqual(t.heard(), [`Goblin Boss moved to D7. ${NOTE}`], `${drawMs} ms`);
      assert.deepEqual(t.said(), [NOTE], `${drawMs} ms`);
    }
  });

  test("other news on its way with them keeps its order, and the note stays with its move", () => {
    // Said at 40 ms steps through the whole wait, so one of them opens the message the move joins.
    for (let at = 0; at <= 600; at += 40) {
      const t = new Table(boss(), DM);
      step(t);
      t.clock.advance(at);
      t.others({ t: "actor.hp", target: { tokenId: "elk" }, change: { kind: "damage", amount: 3 } } as Op);
      t.clock.advance(3_000);
      const heard = t.heard();
      const withMove = heard.filter((text) => text.includes("Goblin Boss"));
      assert.equal(withMove.length, 1, `${at} ms: ${heard.join(" | ")}`);
      assert.ok(withMove[0]!.endsWith(`Goblin Boss moved to D7. ${NOTE}`), `${at} ms: ${heard.join(" | ")}`);
      assert.ok(heard.join(" ").includes("Elk"), `${at} ms: the hit was lost`);
    }
  });

  const hit = { t: "actor.hp", target: { tokenId: "elk" }, change: { kind: "damage", amount: 3 } } as Op;

  test("on a page that stalled past both, with news that starts the announcer's wait anew, they are still one message", () => {
    for (const stalled of [560, 599, 600, 1_000, 10_000]) {
      const t = new Table(boss(), DM);
      t.drawMs = 120;
      step(t);
      t.stall(stalled);
      t.others(hit);
      t.clock.advance(3_000);
      const heard = t.heard();
      assert.equal(heard.length, 1, `${stalled} ms: ${heard.join(" | ")}`);
      assert.ok(heard[0]!.includes("Elk") && heard[0]!.endsWith(`Goblin Boss moved to D7. ${NOTE}`), `${stalled} ms: ${heard[0]}`);
      assert.deepEqual(t.said(), [NOTE]);
    }
  });

  test("a note that waited for a late line which then says no move is said alone", () => {
    const t = new Table(boss(), DM);
    step(t);
    t.clock.advance(3_000);
    // Off the Wolf and back before it settles: the cell was said already, and the space is news again.
    t.press("boss", -1, 0);
    t.take();
    step(t);
    t.heard();
    t.said();
    t.stall(1_000);
    t.others(hit);
    t.clock.advance(3_000);
    assert.deepEqual(t.said(), [NOTE]);
    const heard = t.heard();
    assert.equal(heard.length, 2, heard.join(" | "));
    assert.equal(heard[1], NOTE);
  });

  test("more moves than one message names still end with the note", () => {
    const t = new Table(open([token("boss", { name: "Goblin Boss", x: 2, y: 6 }), wolf({ x: 3, y: 6 }), ...["a", "b", "c", "d"].map((id, i) => token(id, { name: id, x: i, y: 12 }))]), DM);
    step(t);
    for (const [i, id] of ["a", "b", "c", "d"].entries()) t.others({ t: "token.move", tokenId: id, x: i, y: 13 });
    t.clock.advance(3_000);
    assert.deepEqual(t.heard(), [`5 tokens moved. ${NOTE}`]);
  });

  test("with Say token moves off the note is still said, once", () => {
    const t = new Table(boss(), DM);
    t.device.sayMoves = false;
    t.device.poke();
    step(t);
    t.clock.advance(3_000);
    assert.deepEqual(t.heard(), [NOTE]);
    assert.deepEqual(t.said(), [NOTE]);
  });

  test("a move with nothing to explain is said alone, and a dropped note never joins a later move", () => {
    const t = new Table(boss(), DM);
    t.press("boss", 0, 1);
    t.take();
    t.clock.advance(3_000);
    assert.deepEqual(t.heard(), ["Goblin Boss moved to C8."]);
    t.press("boss", 1, -1);
    t.take();
    t.others({ t: "token.move", tokenId: "boss", x: 9, y: 9 });
    t.clock.advance(3_000);
    assert.deepEqual(t.heard(), ["Goblin Boss moved to J10."]);
    assert.deepEqual(t.said(), []);
  });
});
