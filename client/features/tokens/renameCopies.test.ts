import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor as creature, character, token } from "#shared/testutil.ts";
import { characterRenameOps, tokenRenameOps } from "./characterRename.ts";
import { scopeActor, scopeFixture, scopeObserver } from "../../../server/rooms/undoScopeTesting.ts";

/**
 * A new name typed on a character's page or in a token's header, through the
 * room: what a player and the table display are sent of it, and what an undo
 * gives back.
 */

const DISPLAY = "display:abcdefghijkl";

type Fixture = ReturnType<typeof table>;

/** Korvath, whose DM alone plays him, and Bree of the party, each with a token that goes by its name. Bree has a second one, under a hood. */
function table() {
  const f = scopeFixture();
  const [spy, face, hood] = [uuidv7(), uuidv7(), uuidv7()];
  f.state.characters[spy] = character(spy, { name: "Korvath", ownerIds: [], actor: creature({ dmNotes: "" }) });
  f.state.tokens[face] = token(face, { sceneId: f.sceneId, kind: "npc", name: "Korvath", x: 5, met: 2, actor: { ref: spy } });
  f.state.tokens[hood] = token(hood, { sceneId: f.sceneId, kind: "pc", name: "Bree", nameHidden: true, publicName: "Masked guard", x: 11, met: 3, actor: { ref: f.bree } });
  return { ...f, spy, face, hood };
}

async function open(t: TestContext) {
  const f = table();
  const h = await scopeActor(t, f.state);
  const dm = await h.connect(f.dm);
  const player = await h.connect(f.unrelated);
  const tv = await scopeObserver(h.actor, { memberId: DISPLAY, role: "player", display: true });
  const state = () => h.actor.committed.state;
  const copies = () => [f.unrelated.id, DISPLAY].map((memberId) => projectState(state(), { memberId, role: "player", ...(memberId === DISPLAY ? { display: true as const } : {}) }, { sceneId: f.sceneId }));
  const read = () => [player.sent, tv.sent].map((sent) => JSON.stringify(sent));
  const rename = async (ops: readonly ClientOp[]) => {
    const group = uuidv7();
    for (const op of ops) await dm.apply(op, group);
  };
  return { f, dm, state, copies, read, rename };
}

const you = (f: Fixture) => ({ role: "dm" as const, memberId: f.dm.id });
const names = (state: RoomState, f: Fixture) => [state.characters[f.spy]!.name, state.tokens[f.face]!.name, state.characters[f.bree]!.name, state.tokens[f.pc]!.name, state.tokens[f.hood]!.name];
const BEFORE = ["Korvath", "Korvath", "Bree", "Bree", "Bree"];

test("a character the DM keeps out of the party is renamed on its page alone, and no player or display is sent the name", async (t) => {
  const r = await open(t);
  const before = r.copies();
  await r.rename(characterRenameOps(r.state(), you(r.f), r.f.spy, "Vess the Spy"));
  assert.deepEqual(names(r.state(), r.f), ["Vess the Spy", "Korvath", "Bree", "Bree", "Bree"]);
  assert.deepEqual(r.copies(), before);
  await r.dm.restore("setup");
  assert.deepEqual(names(r.state(), r.f), BEFORE);
  for (const sent of r.read()) assert.ok(!sent.includes("Vess"));
});

test("its token is renamed alone from the token's header, as players read it", async (t) => {
  const r = await open(t);
  await r.rename(tokenRenameOps(r.state(), you(r.f), r.f.face, "Harbor master"));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Harbor master", "Bree", "Bree", "Bree"]);
  for (const copy of r.copies()) assert.equal(copy.tokens[r.f.face]!.name, "Harbor master");
  await r.dm.restore("setup");
  assert.deepEqual(names(r.state(), r.f), BEFORE);
});

test("a token that hides its name is renamed alone from its header, and no player or display is sent the name", async (t) => {
  const r = await open(t);
  const before = r.copies();
  assert.equal(before[0]!.tokens[r.f.hood]!.name, "Masked guard");
  await r.rename(tokenRenameOps(r.state(), you(r.f), r.f.hood, "Vess"));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Bree", "Bree", "Vess"]);
  assert.deepEqual(r.copies(), before);
  await r.dm.restore("setup");
  assert.deepEqual(names(r.state(), r.f), BEFORE);
  for (const sent of r.read()) assert.ok(!sent.includes("Vess"));
});

test("a new name on the page of a character of the party takes its tokens along, and changes nothing players read of one under a hood", async (t) => {
  const r = await open(t);
  const before = r.copies();
  await r.rename(characterRenameOps(r.state(), you(r.f), r.f.bree, "Bryn"));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Bryn", "Bryn", "Bryn"]);
  r.copies().forEach((copy, i) => {
    assert.equal(copy.tokens[r.f.pc]!.name, "Bryn");
    assert.deepEqual(copy.tokens[r.f.hood], before[i]!.tokens[r.f.hood]);
  });
  await r.dm.restore("setup");
  assert.deepEqual(names(r.state(), r.f), BEFORE, "in one step");
});
