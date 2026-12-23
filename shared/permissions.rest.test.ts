import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "./model.ts";
import { DICE_IN_FIGHT, REST_IN_FIGHT, canApply, type Decision, type PermissionDeps } from "./permissions.ts";
import type { ActorTarget, Op } from "./protocol.ts";
import { DM, P1, P2, actor, character, entry, room, token } from "./testutil.ts";

/**
 * A player's rests and Hit Point Dice wait while their copy of the room
 * holds a fight, and the DM's never do (D-261222-320, D-261222-321).
 */
const deps: PermissionDeps = { canUseAsset: () => true };
const OK: Decision = { ok: true };
const REST_WAITS: Decision = { ok: false, code: "forbidden", message: REST_IN_FIGHT };
const DICE_WAIT: Decision = { ok: false, code: "forbidden", message: DICE_IN_FIGHT };
const NOT_YOURS: Decision = { ok: false, code: "forbidden", message: "that is not yours" };
const GONE: Decision = { ok: false, code: "gone", message: "that is not here" };

/** Morgan (c1) is P1's, on the token `morgan`. Thalia (c2) is P2's, her token lent to P1. `wolf` is P1's own creature with no character, `ghost` one players cannot see. */
function table(fight: RoomState["encounter"] = null): RoomState {
  const hurt = () => actor({ hp: { cur: 5, max: 24, temp: 0 } });
  return room({
    characters: {
      c1: character("c1", { ownerIds: ["p1"], classes: [{ id: "wizard", level: 3 }], spent: { dice: { d6: 1 } }, actor: hurt() }),
      c2: character("c2", { ownerIds: ["p2"], classes: [{ id: "wizard", level: 3 }], actor: hurt() }),
    },
    tokens: {
      morgan: token("morgan", { kind: "pc", actor: { ref: "c1" } }),
      thalia: token("thalia", { kind: "pc", actor: { ref: "c2" }, ownerIds: ["p1"] }),
      wolf: token("wolf", { ownerIds: ["p1"], actor: { inline: hurt() } }),
      goblin: token("goblin", { actor: { inline: hurt() } }),
      ghost: token("ghost", { visibility: "dm", actor: { inline: hurt() } }),
    },
    encounter: fight,
  });
}

/** Not started, so Initiative is still being rolled. */
const waiting = (): RoomState["encounter"] => ({ rev: 0, round: 1, activeEntryId: null, entries: [entry("r1", { tokenId: "morgan" })] });
const running = (): RoomState["encounter"] => ({ rev: 0, round: 2, activeEntryId: "r1", entries: [entry("r1", { tokenId: "morgan" })] });
/** A fight whose one row the player's copy leaves out, though it holds the fight. */
const unseen = (): RoomState["encounter"] => ({ rev: 0, round: 1, activeEntryId: "r9", entries: [entry("r9", { tokenId: "ghost", hidden: true })] });

const MORGAN: ActorTarget = { characterId: "c1" };
const rest = (target: ActorTarget, kind: "short" | "long" = "long"): Op => ({ t: "actor.rest", target, kind });
const spend = (target: ActorTarget): Op => ({ t: "actor.use", target, use: { kind: "hitDie", die: 6, heal: 4 } });
const giveBack = (target: ActorTarget): Op => ({ t: "actor.use", target, use: { kind: "hitDie", die: 6 }, back: true });
const roll = (target: ActorTarget) => ({ t: "actor.hitDieRoll", tag: "t1", target, die: 6 }) as Extract<Op, { t: "actor.hitDieRoll" }>;
const asked = (target: ActorTarget) => ({ t: "sys.dice", asked: roll(target), batch: "AbCdEfGhIjKlMnOp", results: [{ formula: "1d6", faces: [3], total: 3 }] }) as Op;

const says = (op: Op, state: RoomState, who = P1) => canApply(op, who, state, deps);

describe("a player's rest in a fight (D-261222-320)", () => {
  test("a Short and a Long Rest wait, by character and by token, started or not, and with every row out of their sight", () => {
    for (const fight of [waiting, running, unseen]) {
      for (const target of [MORGAN, { tokenId: "morgan" }, { tokenId: "wolf" }]) {
        for (const kind of ["short", "long"] as const) assert.deepEqual(says(rest(target, kind), table(fight())), REST_WAITS, `${kind} rest of ${JSON.stringify(target)}`);
      }
    }
  });

  test("a die spent and a die rolled wait, for a character target and an owned token alike, and as the server stores the roll", () => {
    for (const target of [MORGAN, { tokenId: "morgan" }]) {
      for (const op of [spend(target), roll(target), asked(target)]) assert.deepEqual(says(op, table(running())), DICE_WAIT, `${op.t} for ${JSON.stringify(target)}`);
    }
  });

  test("a die given back, healing from an HP entry and other uses still go", () => {
    const state = table(running());
    const uses: Op[] = [
      giveBack(MORGAN),
      giveBack({ tokenId: "morgan" }),
      { t: "actor.hp", target: MORGAN, change: { kind: "heal", amount: 5 } },
      { t: "actor.use", target: MORGAN, use: { kind: "slot", level: 1 } } as Op,
      { t: "actor.use", target: MORGAN, use: { kind: "resource", id: "arcane" } } as Op,
      { t: "actor.use", target: { tokenId: "wolf" }, use: { kind: "resist" } },
    ];
    for (const op of uses) assert.deepEqual(says(op, state), OK, JSON.stringify(op));
  });

  test("with no fight every rest path goes", () => {
    for (const op of [rest(MORGAN, "short"), rest(MORGAN), rest({ tokenId: "morgan" }), rest({ tokenId: "wolf" }), spend(MORGAN), roll(MORGAN), asked(MORGAN), giveBack(MORGAN)]) assert.deepEqual(says(op, table()), OK, JSON.stringify(op));
  });

  test("the DM's go in a fight, for any creature", () => {
    const state = table(running());
    for (const target of [MORGAN, { characterId: "c2" }, { tokenId: "goblin" }, { tokenId: "ghost" }]) assert.deepEqual(says(rest(target), state, DM), OK);
    for (const op of [spend(MORGAN), roll(MORGAN), asked(MORGAN)]) assert.deepEqual(says(op, state, DM), OK, op.t);
  });
});

describe("the fight's answer tells a player nothing (D-261222-323)", () => {
  /** Every rest path on a target, which must answer alike in both rooms. */
  const paths = (target: ActorTarget) => [rest(target, "short"), rest(target), spend(target), roll(target), asked(target)];

  test("behind a blackout a rest is answered as with no fight, and taken", () => {
    for (const target of [MORGAN, { tokenId: "morgan" }, { characterId: "c2" }]) {
      const dark = (fight: RoomState["encounter"]) => {
        const state = table(fight);
        state.meta.view.blackout = true;
        return paths(target).map((op) => says(op, state));
      };
      assert.deepEqual(dark(running()), dark(null), JSON.stringify(target));
    }
    const state = table(running());
    state.meta.view.blackout = true;
    for (const op of paths(MORGAN)) assert.deepEqual(says(op, state), OK, op.t);
  });

  test("another's creature is not theirs, and one out of sight is not here, with a fight as without", () => {
    for (const fight of [null, running()]) {
      const state = table(fight);
      for (const op of [...paths({ characterId: "c2" }), ...paths({ tokenId: "goblin" })]) assert.deepEqual(says(op, state), NOT_YOURS, JSON.stringify(op));
      for (const op of [...paths({ tokenId: "ghost" }), ...paths({ tokenId: "nobody" }), ...paths({ characterId: "nobody" })]) assert.deepEqual(says(op, state), GONE, JSON.stringify(op));
      assert.deepEqual(says(rest(MORGAN), state, P2), NOT_YOURS);
    }
  });

  test("a character's dice stay out of reach of a player lent only its token, fight or no fight", () => {
    for (const fight of [null, running()]) {
      const state = table(fight);
      for (const op of [spend({ tokenId: "thalia" }), giveBack({ tokenId: "thalia" }), roll({ tokenId: "thalia" }), asked({ tokenId: "thalia" })]) assert.deepEqual(says(op, state), NOT_YOURS, op.t);
    }
    assert.deepEqual(says(rest({ tokenId: "thalia" }), table(running())), REST_WAITS, "its rest is theirs to take, so it waits as their own does");
    assert.deepEqual(says(rest({ tokenId: "thalia" }), table()), OK);
  });
});
