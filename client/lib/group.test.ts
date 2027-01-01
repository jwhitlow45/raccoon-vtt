import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { groupFollowers, tokensByCenter, tokensInBox } from "./group.ts";

const tok = (id: string, x: number, y: number, size: "tiny" | "medium" | "large" = "medium", locked = false) => ({ id, x, y, size, locked });

describe("moving a group", () => {
  const tokens = [tok("a", 2, 2), tok("b", 4, 2), tok("mouse", 3.5, 4, "tiny"), tok("door", 8, 8, "medium", true)];
  const onScene = new Map(tokens.map((t) => [t.id, t]));

  test("the rest of the selection follows, minus what this member may not move", () => {
    const canMove = (t: { locked: boolean }) => !t.locked;
    assert.deepEqual(
      groupFollowers(["a", "b", "door", "elsewhere"], "a", onScene, canMove).map((t) => t.id),
      ["b"],
    );
    assert.deepEqual(groupFollowers(["b", "mouse"], "a", onScene, canMove), [], "dragging a token outside the selection moves it alone");
  });

  test("a token whose holder, or one above it, moves too is left out, so a rider and its mount move once (docs/design/design-v1-attach.md 4.2)", () => {
    const linked = [
      { id: "horse", holder: undefined },
      { id: "rider", holder: "horse" },
      { id: "torch", holder: "rider" },
      { id: "thorn", holder: undefined },
    ];
    const byId = new Map(linked.map((t) => [t.id, t]));
    const holderOf = (t: { holder: string | undefined }) => (t.holder ? byId.get(t.holder) : undefined);
    const all = () => true;
    assert.deepEqual(groupFollowers(["thorn", "horse", "rider", "torch"], "thorn", byId, all, holderOf).map((t) => t.id), ["horse"]);
    assert.deepEqual(groupFollowers(["rider", "torch", "thorn"], "rider", byId, all, holderOf).map((t) => t.id), ["thorn"], "the torch goes with the rider dragged");
    // A rider's press that moves its mount names the mount, so a selected rider and torch on it stay out.
    assert.deepEqual(groupFollowers(["rider", "torch", "thorn", "horse"], "rider", byId, all, holderOf, ["horse"]).map((t) => t.id), ["thorn"]);
    assert.deepEqual(groupFollowers(["thorn", "rider"], "thorn", byId, all).map((t) => t.id), ["rider"], "without links every selected token follows");
  });

  test("a box picks every token its area overlaps", () => {
    assert.deepEqual(
      tokensInBox(tokens, { x: 5.5, y: 1 }, { x: 2.5, y: 4.2 }).map((t) => t.id),
      ["a", "b", "mouse"],
    );
    assert.deepEqual(tokensInBox(tokens, { x: 0, y: 0 }, { x: 1, y: 1 }), []);
  });

  test("a box takes a nudged token where it is drawn (docs/design/design-v1-snap-off.md 6.2)", () => {
    const nudged = { id: "n", x: 2, y: 2, size: "medium" as const, nudge: { x: 3, y: 0 } };
    // Drawn over [2.375, 3.375], so a box from x 3.2 meets it, and one ending at 2.3 misses it.
    assert.deepEqual(tokensInBox([nudged], { x: 3.2, y: 2 }, { x: 4, y: 3 }).map((t) => t.id), ["n"]);
    assert.deepEqual(tokensInBox([nudged], { x: 1, y: 2 }, { x: 2.3, y: 3 }), []);
  });
});

describe("a box in the isometric view (docs/design/design-v1-isometric-view.md 6.2)", () => {
  test("takes the tokens whose ring's center shows inside it on screen, whatever their footprints overlap", () => {
    const tokens = [
      { id: "in", c: { x: 50, y: 50 } },
      { id: "edge", c: { x: 100, y: 20 } },
      { id: "out", c: { x: 101, y: 50 } },
      { id: "above", c: { x: 50, y: 9 } },
    ];
    assert.deepEqual(
      tokensByCenter(tokens, { x: 100, y: 80 }, { x: 10, y: 10 }, (t) => t.c).map((t) => t.id),
      ["in", "edge"],
    );
  });
});

