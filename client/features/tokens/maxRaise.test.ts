import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { LifeState } from "#shared/model.ts";
import { maxRaise, raiseWords, stillAsks, type RaiseAsked } from "./maxRaise.ts";

const hp = (cur: number, max: number, life?: LifeState) => ({ hp: { cur, max }, ...(life ? { life } : {}) });

describe("what a new Max HP asks", () => {
  test("a raise asks, with Fill first where HP was full and Keep where it was not", () => {
    assert.deepEqual(maxRaise(hp(10, 10), 24), { suggests: "fill", from: 10, to: 24, cur: 10 });
    assert.deepEqual(maxRaise(hp(7, 10, "alive"), 24), { suggests: "keep", from: 10, to: 24, cur: 7 });
    assert.equal(maxRaise(hp(12, 10), 24)?.suggests, "fill", "over its maximum it was full too");
  });
  test("a creature with no HP yet has none to keep", () => {
    assert.deepEqual(maxRaise(hp(0, 0), 24), { suggests: "none", from: 0, to: 24, cur: 0 });
  });
  test("a lower or equal maximum asks nothing", () => {
    for (const to of [0, 9, 10]) assert.equal(maxRaise(hp(10, 10), to), null);
    assert.equal(maxRaise(hp(0, 0), 0), null);
  });
  test("a creature that is down is never offered a Fill, which would bring it back", () => {
    for (const life of ["dying", "stable", "dead"] as const) for (const max of [0, 10]) assert.equal(maxRaise(hp(0, max, life), 24), null, `${life} of ${max}`);
    assert.equal(maxRaise(hp(0, 10, "alive"), 24), null, "alive at 0 HP, as an object may be");
    assert.equal(maxRaise(undefined, 24), null);
    assert.equal(maxRaise({}, 24), null, "HP this viewer does not hold");
  });
  test("the words say the change, and HP as it stands", () => {
    assert.equal(raiseWords(maxRaise(hp(10, 10), 24)!), "Max HP goes from 10 to 24. HP was full.");
    assert.equal(raiseWords(maxRaise(hp(7, 10), 24)!), "Max HP goes from 10 to 24. HP is 7.");
    assert.equal(raiseWords(maxRaise(hp(0, 0), 24)!), "Max HP goes from 0 to 24.");
  });
  test("a question stands while its maximum does and the creature is up, with HP as it is now", () => {
    const asked: RaiseAsked = { n: 1, from: 10, to: 24, by: "key" };
    assert.equal(stillAsks(asked, hp(4, 10))?.cur, 4);
    assert.equal(stillAsks(asked, hp(10, 12)), null, "another maximum came");
    assert.equal(stillAsks(asked, hp(24, 24)), null);
    assert.equal(stillAsks(asked, hp(0, 10, "dying")), null);
    assert.equal(stillAsks(asked, undefined), null);
  });
});
