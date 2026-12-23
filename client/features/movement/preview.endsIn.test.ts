import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Token, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { footprintRect, occupiedHexes } from "#shared/rules/footprint.ts";
import { hexCenter, hexKey, hexNeighbors } from "#shared/rules/hex.ts";
import { COLUMNS, hexWallRoom, onHex, ROWS } from "#shared/rules/hexWalls.testkit.ts";
import { actor, DM, numbered, P1, P2, reveal, token } from "#shared/testutil.ts";
import { displayName } from "../../lib/scene.ts";
import { labelsOf } from "../../state/labels.ts";
import { dragOf } from "./dragTesting.ts";
import { endsIn } from "./preview.ts";
import { thorn, world } from "./testing.ts";

/**
 * Whose space a walk ends in, for the drag's label and the note after a
 * move: what each creature occupies, read from the mover's own copy.
 */

const copyOf = (state: RoomState, who: Viewer) => projectState(state, who, { sceneId: "s1" }) as unknown as RoomState;
/** The name the label gives where `id` lands at `to`, on `who`'s copy, or null. */
const names = (state: RoomState, who: Viewer, id: string, to: Partial<Token>) => {
  const copy = copyOf(state, who);
  const into = endsIn(copy, { ...copy.tokens[id]!, ...to } as Token);
  return into && displayName(into, labelsOf({ view: copy as never, you: { ...who, name: "", color: "" } as never }));
};
const warrior = (id: string, over: Partial<Token> = {}) => token(id, { name: "Goblin Warrior", ...over });

describe("the mover's own copy", () => {
  const room = () => {
    const s = world({
      blockMovement: false,
      tokens: [thorn({ x: 2, y: 2 }), token("boss", { name: "Goblin Boss", x: 2, y: 4 }), warrior("g1", { number: 1, x: 8, y: 2 }), warrior("g2", { number: 2, x: 8, y: 8 }), warrior("g3", { x: 12, y: 2 }), warrior("g4", { x: 5, y: 2, visibility: "dm" }), token("orc", { name: "Orc", nameHidden: true, publicName: "Pilgrim", x: 6, y: 6 })],
    });
    s.scenes.s1 = { ...s.scenes.s1!, fogEnabled: true };
    // Everything but the column g3 stands in.
    reveal(s, "s1", { x: 0, y: 0, w: 11, h: 30 });
    return numbered(s);
  };

  test("a DM's drag names a fogged and a hidden creature with the numbers their board shows, and its frames carry none of it", () => {
    const s = room();
    // The previews run in meeting order, so the hidden one nearer Thorn comes first.
    assert.equal(names(s, DM, "boss", { x: 5, y: 2 }), "Goblin Warrior (3)");
    assert.equal(names(s, DM, "boss", { x: 12, y: 2 }), "Goblin Warrior (4)");
    for (const x of [12, 5]) {
      const drag = dragOf(copyOf(s, DM), "dm", "boss", { x, y: 2 });
      assert.equal(drag.preview.endsIn, "Goblin Warrior", "the label says it mid-drag");
      assert.deepEqual(Object.keys(drag.frame).sort(), ["ft", "path"], "what others receive");
    }
  });

  test("a player's drag onto a hidden or a fogged creature reads as one onto empty ground, and a disguise by its shown name", () => {
    const copy = copyOf(room(), P1);
    const at = (x: number, y: number) => dragOf(copy, "player", "thorn", { x, y }).preview.endsIn;
    assert.deepEqual([at(5, 2), at(12, 2), at(4, 9)], [null, null, null]);
    assert.equal(at(8, 2), "Goblin Warrior 1");
    assert.equal(at(6, 6), "Pilgrim");
  });

  test("a creature one player alone sees is named on that player's screen, and never on another's", () => {
    const s = room();
    s.tokens.owl = token("owl", { name: "Owl", kind: "npc", x: 9, y: 9, visibility: "dm", ownerIds: ["p1"] });
    s.tokens.elf = token("elf", { name: "Elf", kind: "pc", x: 1, y: 9, ownerIds: ["p2"] });
    assert.equal(names(s, P1, "thorn", { x: 9, y: 9 }), "Owl");
    assert.equal(names(s, P2, "elf", { x: 9, y: 9 }), null);
  });
});

describe("what each occupies", () => {
  for (const [name, g, shape] of [["hex rows", ROWS, "hexRows"], ["hex columns", COLUMNS, "hexColumns"]] as const) {
    test(`${name}: neighbors share no hex, though the boxes round them overlap, and one hex is one space`, () => {
      const s = hexWallRoom(shape, 20, 20, []);
      const home = { col: 5, row: 5 };
      s.tokens.orc = onHex(g, "orc", "medium", home, { name: "Orc" });
      let boxes = 0;
      for (const near of hexNeighbors(g, home)) {
        const mover = onHex(g, "mover", "medium", near);
        const [a, b] = [footprintRect(g, mover), footprintRect(g, s.tokens.orc)];
        if (a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9) boxes++;
        assert.equal(endsIn(s, mover), null, hexKey(near));
      }
      assert.ok(boxes > 0, "no neighbor's box overlaps, so this case shows nothing");
      assert.equal(endsIn(s, onHex(g, "mover", "medium", home))?.id, "orc");
      // A Large creature takes three hexes, and touching any of them is ending in its space.
      s.tokens.orc = onHex(g, "orc", "large", home, { name: "Orc" });
      for (const h of occupiedHexes(g, s.tokens.orc)) assert.equal(endsIn(s, onHex(g, "mover", "medium", h))?.id, "orc");
      const c = hexCenter(g, { col: 12, row: 12 });
      assert.equal(endsIn(s, { ...onHex(g, "mover", "medium", home), x: c.x - 0.5, y: c.y - 0.5 }), null);
    });
  }

  test("a squeezed Large creature is in the one square it squeezes onto, landing or standing", () => {
    // Its middle is at 10.5, 6.5, so it takes the square 10, 6 of its own four.
    const ogre = token("ogre", { name: "Ogre", size: "large", x: 9.5, y: 5.5, squeeze: true });
    const beside = world({ tokens: [ogre, warrior("g", { x: 11, y: 6 })] });
    assert.equal(endsIn(beside, ogre), null);
    assert.equal(endsIn(beside, beside.tokens.g!), null, "nor is the goblin in the ogre's");
    const { squeeze: _squeeze, ...full } = ogre;
    assert.equal(endsIn(beside, { ...full, x: 10, y: 5 })?.id, "g", "full size it would be");
    assert.equal(endsIn(world({ tokens: [ogre, warrior("g", { x: 10, y: 6 })] }), ogre)?.id, "g");
  });

  test("a creature above or below, an object, a corpse and one on another floor are in no one's way", () => {
    const at = { x: 4, y: 4 };
    const over = (g: Partial<Token>) => endsIn(world({ tokens: [thorn(at), warrior("g", { ...at, ...g })] }), thorn(at))?.id ?? null;
    assert.equal(over({}), "g");
    assert.equal(over({ elevation: 5 }), null);
    assert.equal(over({ elevation: 4 }), "g");
    assert.equal(over({ elevation: -5 }), null);
    assert.equal(over({ kind: "object" }), null);
    assert.equal(over({ actor: { inline: actor({ life: "dead" }) } }), null);
    assert.equal(over({ actor: { inline: actor({ life: "dying" }) } }), "g");
    assert.equal(over({ sceneId: "s2" }), null);
  });

  test("what the mover carries or drags lands with it, and of two creatures in one space the first by id is named", () => {
    const at = { x: 4, y: 4 };
    const s = world({ tokens: [thorn(at), warrior("b", { ...at, attached: { to: "thorn", kind: "carry" } }), warrior("c", { ...at, attached: { to: "b", kind: "carry" } })] });
    assert.equal(endsIn(s, thorn(at)), null);
    s.tokens = { ...s.tokens, e: warrior("e", at), d: warrior("d", at), f: warrior("f", at) };
    assert.equal(endsIn(s, thorn(at))?.id, "d");
  });
});
