import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { LifeState } from "#shared/model.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { DM, actor, apply, room, token } from "#shared/testutil.ts";
import { maxRaise, raiseChange } from "./maxRaise.ts";

test("whatever the creature, an answer leaves HP as the person chose it and never changes its life", () => {
  holds(
    fc.property(fc.nat(40), fc.nat(40), fc.constantFrom<LifeState>("alive", "dying", "stable", "dead"), fc.nat(60), fc.constantFrom("fill", "keep"), (max, cur, life, to, how) => {
      const start = { cur: life === "alive" ? Math.min(cur, max) : 0, max };
      const raise = maxRaise({ hp: start, life }, to);
      if (!raise) return;
      if (how === "keep" && raise.suggests === "none") return;
      assert.ok(to > max && life === "alive" && (start.cur > 0 || max === 0));
      const state = room({ tokens: { a: token("a", { kind: "monster", actor: { inline: actor({ hp: { ...start, temp: 0 }, life }) } }) } });
      const after = apply(state, { t: "actor.hp", target: { tokenId: "a" }, change: raiseChange(how, to) }, DM).tokens.a!.actor as { inline: ReturnType<typeof actor> };
      assert.deepEqual([after.inline.hp.cur, after.inline.hp.max, after.inline.life], [how === "fill" ? to : start.cur, to, "alive"]);
    }),
    500,
  );
});
