import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { actor, apply, DM, P1, rng, int, pick, room, scene, token } from "#shared/testutil.ts";
import { Device } from "./testutil.ts";

/*
 * A player's words name only what the player's own projection holds
 * (fresh-eyes announce A10, section 5): random moves and hits of a hidden
 * creature, a fogged one and one on another floor, with blackouts between.
 */

const HIDDEN = "Zorvath";
const FOGGED = "Quillmaw";
const UPSTAIRS = "Brindlecap";

function start(): RoomState {
  return room({
    scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 20, h: 20 } }), s2: scene("s2", { order: 1 }) },
    fogTiles: {},
    tokens: {
      hid: token("hid", { name: HIDDEN, visibility: "dm", x: 2, y: 2, hpVisibility: "exact", actor: { inline: actor({ hp: { cur: 50, max: 50, temp: 0 } }) } }),
      fog: token("fog", { name: FOGGED, x: 12, y: 12, actor: { inline: actor({ hp: { cur: 50, max: 50, temp: 0 } }) } }),
      up: token("up", { name: UPSTAIRS, sceneId: "s2", x: 1, y: 1 }),
      pc: token("pc", { name: "Thorn", kind: "pc", ownerIds: ["p1"], visibility: "all", fogExempt: true, x: 5, y: 5 }),
    },
  });
}

test("random hidden, fogged and other-floor changes never reach a player's words", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = rng(seed);
    let s = start();
    const dm = new Device(DM);
    const p = new Device(P1);
    dm.snapshot(s);
    p.snapshot(s);
    for (let step = 0; step < 30; step++) {
      const id = pick(r, ["hid", "fog", "up"] as const);
      const kind = pick(r, ["move", "hit", "blackout"] as const);
      let op: Op;
      if (kind === "move") op = { t: "token.move", tokenId: id, x: int(r, 0, 15), y: int(r, 0, 15) };
      else if (kind === "hit") op = { t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: int(r, 1, 5) } };
      else op = { t: "view.blackout", blackout: !s.meta.view.blackout };
      s = apply(s, op, DM, 10 + step);
      dm.ev(s);
      p.ev(s);
      p.clock.advance(int(r, 0, 700));
      dm.clock.advance(700);
    }
    p.settle();
    for (const words of [...p.room, ...p.alert]) {
      for (const name of [HIDDEN, FOGGED, UPSTAIRS]) assert.ok(!words.includes(name), `seed ${seed}: the player heard "${words}"`);
    }
    assert.ok(dm.room.some((w) => w.includes(HIDDEN) || w.includes("tokens moved")), `seed ${seed}: the DM heard nothing of the hidden creature, so this case proves nothing`);
  }
});
