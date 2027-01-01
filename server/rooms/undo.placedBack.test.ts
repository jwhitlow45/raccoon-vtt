import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import type { Token } from "#shared/model.ts";
import { partysCharacter } from "#shared/players.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { scopeActor, scopeFixture } from "./undoScopeTesting.ts";

/*
 * A token that an Undo or a Redo brings back otherwise than it stood: hidden
 * (undo.ts placedBack) or with its HP in words (undoDm.ts dmPoseRestore),
 * since its character left the party meanwhile. The steps made before its
 * deletion still go through, on the real actor.
 */

async function open(t: TestContext) {
  const f = scopeFixture();
  const h = await scopeActor(t, f.state);
  const dm = await h.connect(f.dm);
  const other = await h.connect(f.otherDm);
  const token = (id: string) => h.actor.committed.state.tokens[id];
  const inParty = () => partysCharacter(h.actor.committed.state, h.actor.committed.state.characters[f.bree]!);
  const party = (on: boolean): ClientOp => ({ t: "character.update", characterId: f.bree, patch: on ? { party: true } : { ownerIds: [], party: false } });
  /** A second token of Bree's. */
  const second = (id: string): ClientOp => ({ t: "token.create", token: { id, sceneId: f.sceneId, kind: "pc", name: "Bree", size: "medium", x: 3, y: 3, visibility: "all", actor: { ref: f.bree } } });
  return { f, dm, other, second, token, inParty, party };
}

const looks = (t: Token | undefined) => t && [t.name, t.notes, t.visibility];

test("with its character out of the party since, a token comes back hidden, and every older step on it goes back and forth, whichever scope it is in (HIDC-OPUS-13)", async (t) => {
  const r = await open(t);
  const copy = uuidv7();
  const hers = () => r.token(copy);
  await r.dm.apply(r.second(copy));
  await r.dm.apply({ t: "token.update", tokenId: copy, patch: { notes: "Limps" } });
  await r.dm.apply({ t: "token.update", tokenId: copy, patch: { name: "Bryn" } });
  await r.dm.apply({ t: "token.delete", tokenId: copy });
  await r.other.apply(r.party(false));
  for (const round of [1, 2]) {
    await r.dm.restore("play");
    assert.deepEqual(looks(hers()), ["Bryn", "Limps", "dm"], `its deletion taken back, ${round}`);
    await r.dm.restore("setup");
    assert.deepEqual(looks(hers()), ["Bree", "Limps", "dm"]);
    await r.dm.restore("setup");
    assert.deepEqual(looks(hers()), ["Bree", undefined, "dm"]);
    await r.dm.restore("play");
    assert.equal(hers(), undefined, "its adding taken back");
    await r.dm.restore("play", "redo");
    assert.deepEqual(looks(hers()), ["Bree", undefined, "dm"]);
    await r.dm.restore("setup", "redo");
    await r.dm.restore("setup", "redo");
    assert.deepEqual(looks(hers()), ["Bryn", "Limps", "dm"]);
    await r.dm.restore("play", "redo");
    assert.equal(hers(), undefined, "deleted again");
  }
});

test("so do the steps of another DM, and the steps redone after its adding", async (t) => {
  const r = await open(t);
  const pc = () => r.token(r.f.pc);
  await r.other.apply({ t: "token.update", tokenId: r.f.pc, patch: { notes: "Limps" } });
  await r.dm.apply({ t: "token.delete", tokenId: r.f.pc });
  await r.other.apply(r.party(false));
  await r.dm.restore("play");
  await r.other.restore("setup");
  assert.equal(r.inParty(), true, "back in the party");
  await r.other.restore("setup");
  assert.deepEqual(looks(pc()), ["Bree", undefined, "dm"], "and still hidden, until a DM opens it");

  const again = await open(t);
  const copy = uuidv7();
  await again.dm.apply(again.second(copy));
  await again.dm.apply({ t: "token.update", tokenId: copy, patch: { notes: "Limps" } });
  await again.dm.restore("setup");
  await again.dm.restore("play");
  await again.other.apply(again.party(false));
  await again.dm.restore("play", "redo");
  await again.dm.restore("setup", "redo");
  assert.deepEqual(looks(again.token(copy)), ["Bree", "Limps", "dm"]);
});

test("a token that comes back with its HP in words keeps the words through the older steps", async (t) => {
  const r = await open(t);
  const pc = () => r.token(r.f.pc)!;
  await r.dm.apply({ t: "token.update", tokenId: r.f.pc, patch: { hpVisibility: "hidden" } });
  await r.dm.apply({ t: "token.update", tokenId: r.f.pc, patch: { hpVisibility: "exact" } });
  await r.dm.apply({ t: "token.update", tokenId: r.f.pc, patch: { notes: "Limps" } });
  await r.dm.apply({ t: "token.delete", tokenId: r.f.pc });
  await r.other.apply(r.party(false));
  await r.dm.restore("play");
  assert.deepEqual([pc().hpVisibility, pc().visibility], ["label", "dm"]);
  await r.dm.restore("setup");
  assert.deepEqual([pc().notes, pc().hpVisibility, pc().visibility], [undefined, "label", "dm"]);
  await r.dm.restore("setup");
  assert.deepEqual([pc().hpVisibility, pc().visibility], ["hidden", "dm"], "the setting that said less comes back as the DM's own");
});

test("a step under one of the other scope is kept, and says which to undo first", async (t) => {
  const r = await open(t);
  const copy = uuidv7();
  await r.dm.apply(r.second(copy));
  await r.dm.apply({ t: "token.update", tokenId: copy, patch: { notes: "Limps" } });
  await r.dm.apply({ t: "token.delete", tokenId: copy });
  await r.other.apply(r.party(false));
  await r.dm.restore("play");
  await assert.rejects(r.dm.restore("play"), /Undo the setup step first/);
  await r.dm.restore("setup");
  await r.dm.restore("play");
  assert.equal(r.token(copy), undefined);
});

test("a change somebody made since it came back still stops the older step", async (t) => {
  const r = await open(t);
  await r.dm.apply({ t: "token.update", tokenId: r.f.pc, patch: { notes: "Limps" } });
  await r.dm.apply({ t: "token.delete", tokenId: r.f.pc });
  await r.other.apply(r.party(false));
  await r.dm.restore("play");
  await r.other.apply({ t: "token.update", tokenId: r.f.pc, patch: { notes: "Sings" } });
  await assert.rejects(r.dm.restore("setup"), /it was changed since/);
  assert.equal(r.token(r.f.pc)!.notes, "Sings");
});
