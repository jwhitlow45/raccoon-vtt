import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { DICE_IN_FIGHT, REST_IN_FIGHT } from "#shared/permissions.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { Op } from "#shared/protocol.ts";
import { startEngine, type Engine, type Socket, type TestClient } from "./testing.ts";

/*
 * A player's rest and Hit Point Dice while a fight runs, over real sockets
 * (D-261222-320, 321 and 323). Kim plays Bree, a Fighter 5 at 5 of 40 HP
 * with one d10 spent, and the fight holds only a goblin, since any fight in
 * a player's copy stops them.
 */

const inline = { hp: { cur: 12, max: 12, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 2, passivePerception: 12, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

type Table = { roomId: string; dmClient: TestClient; dm: Socket; kim: Socket; bree: string; breeToken: string; goblin: string };

async function table(t: Engine): Promise<Table> {
  const dmClient = t.client();
  const { roomId } = await dmClient.createRoom("Rest in a fight");
  const kimClient = t.client();
  const kimId = await kimClient.join(roomId, "Kim");
  const dm = await t.connect(roomId, dmClient);
  const sceneId = ((await dm.snapshot("dm")).state as ProjectedState).meta.playerSceneId!;
  const [bree, breeToken, goblin] = [uuidv7(), uuidv7(), uuidv7()];
  const setUp = [
    { t: "character.create", character: { id: bree, name: "Bree", size: "medium", ownerIds: [kimId], actor: { ...inline, hp: { cur: 4, max: 40, temp: 0 } } } },
    { t: "character.update", characterId: bree, patch: { classes: [{ id: "fighter", level: 5 }], level: 5 } },
    { t: "token.create", token: { id: breeToken, sceneId, kind: "pc", name: "Bree", size: "medium", x: 2, y: 2, ownerIds: [kimId], actor: { ref: bree } } },
    { t: "token.create", token: { id: goblin, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 4, y: 2, visibility: "all", actor: { inline } } },
    { t: "actor.use", target: { characterId: bree }, use: { kind: "hitDie", die: 10, heal: 1 } },
  ] as unknown as Op[];
  for (const op of setUp) assert.equal(await answer(dm, op), "applied", op.t);
  const kim = await t.connect(roomId, kimClient);
  await kim.snapshot("kim");
  return { roomId, dmClient, dm, kim, bree, breeToken, goblin };
}

/** The answer an op got: applied, or the refusal's code and words. */
async function answer(socket: Socket, op: Op): Promise<string> {
  const no = (await socket.apply(op)).rejects?.[0];
  return no ? `refused ${no.code}: ${no.message}` : "applied";
}

const rest = (x: Table, by: "character" | "token", kind: "short" | "long"): Op =>
  ({ t: "actor.rest", target: by === "character" ? { characterId: x.bree } : { tokenId: x.breeToken }, kind, ...(kind === "short" ? { heal: 3 } : {}) }) as Op;
const spend = (x: Table, by: "character" | "token", back = false): Op =>
  ({ t: "actor.use", target: by === "character" ? { characterId: x.bree } : { tokenId: x.breeToken }, use: { kind: "hitDie", die: 10, ...(back ? {} : { heal: 4 }) }, ...(back ? { back: true } : {}) }) as Op;
const roll = (x: Table, by: "character" | "token"): Op => ({ t: "actor.hitDieRoll", tag: uuidv7(), target: by === "character" ? { characterId: x.bree } : { tokenId: x.breeToken }, die: 10, con: 1 }) as Op;

describe("a player's rest and Hit Point Dice in a fight", () => {
  let t: Engine;
  const draws: number[] = [];
  before(async () => {
    t = await startEngine({
      rooms: {
        actor: {
          draw: (sides) => {
            draws.push(sides);
            return Math.min(sides, 6);
          },
        },
      },
    });
  });
  after(() => t.close());

  const breeNow = async (x: Table): Promise<ProjectedState["characters"][string]> => {
    const socket = await t.connect(x.roomId, x.dmClient);
    const state = (await socket.snapshot(uuidv7())).state as ProjectedState;
    socket.close();
    return state.characters[x.bree]!;
  };
  const stored = async (x: Table): Promise<number> => Number((await t.pool.query<{ n: string }>("select count(*) as n from room_ops where room_id = $1", [x.roomId])).rows[0]!.n);
  const leave = (x: Table) => {
    x.dm.close();
    x.kim.close();
  };

  test("each is refused with its words and changes nothing, no die is drawn, and the DM's go through", async () => {
    const x = await table(t);
    // Rolled and not yet started: a fight in the copy is enough.
    assert.equal(await answer(x.dm, { t: "encounter.start", entries: [{ id: uuidv7(), tokenId: x.goblin, value: 12 }] } as Op), "applied");
    const [was, ops] = [await breeNow(x), await stored(x)];
    assert.equal(was.spent?.dice?.d10, 1, "one die is spent");
    draws.length = 0;
    for (const by of ["character", "token"] as const) {
      for (const kind of ["short", "long"] as const) assert.equal(await answer(x.kim, rest(x, by, kind)), `refused forbidden: ${REST_IN_FIGHT}`, `${kind} by ${by}`);
      assert.equal(await answer(x.kim, spend(x, by)), `refused forbidden: ${DICE_IN_FIGHT}`, `a die by ${by}`);
      assert.equal(await answer(x.kim, roll(x, by)), `refused forbidden: ${DICE_IN_FIGHT}`, `a die roll by ${by}`);
    }
    assert.deepEqual(draws, [], "no die was drawn");
    assert.deepEqual(await breeNow(x), was);
    assert.equal(await stored(x), ops, "no refused op is stored");

    // A spent die given back by mistake is not a rest.
    assert.equal(await answer(x.kim, spend(x, "character", true)), "applied");
    assert.equal((await breeNow(x)).spent?.dice?.d10, undefined);

    assert.equal(await answer(x.dm, spend(x, "character")), "applied");
    assert.equal(await answer(x.dm, roll(x, "token")), "applied");
    assert.deepEqual(draws, [10]);
    const dice = await breeNow(x);
    assert.deepEqual([dice.actor.hp?.cur, dice.spent?.dice?.d10], [16, 2], "4, then a 6 and 1");
    assert.equal(await answer(x.dm, rest(x, "token", "short")), "applied");
    assert.equal((await breeNow(x)).actor.hp?.cur, 19);
    assert.equal(await answer(x.dm, rest(x, "character", "long")), "applied");
    assert.equal((await breeNow(x)).actor.hp?.cur, 40);
    leave(x);
  });

  test("once the fight ends the player's go through, and so they do behind a blackout, whose refusal would tell of the fight", async () => {
    const x = await table(t);
    const start = () => answer(x.dm, { t: "encounter.start", entries: [{ id: uuidv7(), tokenId: x.goblin, value: 12 }] } as Op);
    assert.equal(await start(), "applied");
    assert.equal(await answer(x.kim, rest(x, "character", "short")), `refused forbidden: ${REST_IN_FIGHT}`);
    assert.equal(await answer(x.dm, { t: "encounter.end" } as Op), "applied");
    assert.equal(await answer(x.kim, rest(x, "character", "short")), "applied");
    assert.equal(await answer(x.kim, spend(x, "token")), "applied");
    assert.equal((await breeNow(x)).actor.hp?.cur, 12, "3, then 4");

    assert.equal(await start(), "applied");
    assert.equal(await answer(x.dm, { t: "view.blackout", blackout: true } as Op), "applied");
    assert.equal(await answer(x.kim, roll(x, "character")), "applied");
    // A blackout takes the map from players, tokens included, so the character is what is left to rest.
    assert.equal(await answer(x.kim, rest(x, "character", "long")), "applied");
    assert.equal((await breeNow(x)).actor.hp?.cur, 40);
    leave(x);
  });
});
