import assert from "node:assert/strict";
import { test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import type { Token } from "#shared/model.ts";
import { actor as creature, character, token } from "#shared/testutil.ts";
import { scopeActor, scopeFixture } from "./undoScopeTesting.ts";

/**
 * One HP entry for several tokens, sent as one gesture: a creature that two
 * of them play takes it once, whoever sends it and whatever their copy says
 * of the two.
 */

function table(hp = 20) {
  const f = scopeFixture();
  const spy = uuidv7();
  const [guard, master] = [uuidv7(), uuidv7()];
  f.state.meta.settings = { ...f.state.meta.settings, playersApplyDamage: true };
  f.state.characters[spy] = character(spy, { name: "Korvath", ownerIds: [], actor: creature({ dmNotes: "", hp: { cur: hp, max: 40, temp: 0 } }) });
  const at = (id: string, name: string, x: number): Token => token(id, { sceneId: f.sceneId, name, x, met: 2, actor: { ref: spy } });
  f.state.tokens[guard] = at(guard, "Dock guard", 5);
  f.state.tokens[master] = at(master, "Harbor master", 6);
  return { ...f, spy, guard, master };
}

const change = (tokenId: string, kind: "damage" | "heal", amount: number) => ({ t: "actor.hp", target: { tokenId }, change: { kind, amount } });

for (const kind of ["damage", "heal"] as const) {
  test(`one entry's ${kind} reaches a creature once through two of its tokens`, async (t) => {
    const f = table();
    const h = await scopeActor(t, f.state);
    const player = await h.connect(f.player, "player", undefined, true);
    const hp = () => h.actor.committed.state.characters[f.spy]!.actor.hp.cur;
    const lines = () => h.actor.committed.state.log.filter((l) => JSON.stringify(l).includes('"hp"')).length;
    const after = kind === "damage" ? 17 : 23;
    const group = uuidv7();
    const first = await player.apply(change(f.guard, kind, 3), group);
    assert.equal(hp(), after);
    const said = lines();
    const second = await player.apply(change(f.master, kind, 3), group);
    assert.equal(hp(), after, "the other token of the same creature");
    assert.equal(lines(), said, "and no line of a change that was none");
    assert.deepEqual({ ...second.ackDetails![0], n: 0 }, { ...first.ackDetails![0], n: 0 }, "answered as the first was");
    await player.apply(change(f.goblin, kind, 3), group);
    assert.equal(hp(), after, "another creature takes its own");
    await player.apply(change(f.master, kind, 3), uuidv7());
    assert.equal(hp(), kind === "damage" ? 14 : 26, "the next entry counts again");
    await player.apply(change(f.master, kind, 3));
    assert.equal(hp(), kind === "damage" ? 11 : 29, "and so does one sent alone");
  });
}

test("a DM's undo of one entry takes the whole of it back", async (t) => {
  const f = table();
  const h = await scopeActor(t, f.state);
  const dm = await h.connect(f.dm);
  const hp = (id: string) => h.actor.committed.state.characters[id]!.actor.hp.cur;
  const group = uuidv7();
  await dm.apply(change(f.guard, "damage", 3), group);
  await dm.apply(change(f.master, "damage", 3), group);
  assert.equal(hp(f.spy), 17);
  await dm.restore();
  assert.equal(hp(f.spy), 20);
});

test("the same token named twice in one gesture takes both, and a refused first one leaves the second to count", async (t) => {
  const f = table();
  f.state.tokens[f.guard] = { ...f.state.tokens[f.guard]!, visibility: "dm" };
  const h = await scopeActor(t, f.state);
  const player = await h.connect(f.player);
  const hp = () => h.actor.committed.state.characters[f.spy]!.actor.hp.cur;
  const group = uuidv7();
  const refused = await player.send(change(f.guard, "damage", 3), group);
  assert.equal(refused.rejects?.length, 1);
  await player.apply(change(f.master, "damage", 3), group);
  assert.equal(hp(), 17);
  await player.apply(change(f.master, "damage", 2), group);
  assert.equal(hp(), 15);
});
