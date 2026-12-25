import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { partysCharacter } from "#shared/players.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor as creature, character, token } from "#shared/testutil.ts";
import { characterPictureOps } from "./characterPicture.ts";
import { characterRenameOps, tokenRenameOps } from "./characterRename.ts";
import { characterToken, duplicateToken } from "./factory.ts";
import { pendingTokens } from "./placeInputs.ts";
import { scopeActor, scopeFixture, scopeObserver } from "../../../server/rooms/undoScopeTesting.ts";

/**
 * A new name typed on a character's page or in a token's header, and a new
 * picture on the page, through the room: what a player and the table
 * display are sent of it, and what an undo gives back. So too a token placed
 * for a character or copied from one. With two DMs, one's page may be a
 * change behind the other's.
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
  const other = await h.connect(f.otherDm);
  const reader = await h.connect(f.unrelated);
  const player = await h.connect(f.player);
  const tv = await scopeObserver(h.actor, { memberId: DISPLAY, role: "player", display: true });
  const state = () => h.actor.committed.state;
  const copies = () => [f.unrelated.id, DISPLAY].map((memberId) => projectState(state(), { memberId, role: "player", ...(memberId === DISPLAY ? { display: true as const } : {}) }, { sceneId: f.sceneId }));
  const read = () => [reader.sent, tv.sent].map((sent) => JSON.stringify(sent));
  const rename = async (ops: readonly ClientOp[]) => {
    const group = uuidv7();
    for (const op of ops) await dm.apply(op, group);
  };
  return { f, actor: h.actor, dm, other, player, state, copies, read, rename };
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

test("a name typed in the header of a token another DM just deleted goes on the token alone when their Undo brings it back before its part arrives", async (t) => {
  const r = await open(t);
  const [page, own] = tokenRenameOps(r.state(), you(r.f), r.f.pc, "Bryn");
  const group = uuidv7();
  await r.other.apply({ t: "token.delete", tokenId: r.f.pc });
  await r.dm.apply(page, group);
  await r.other.restore("play");
  await r.dm.apply(own, group);
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Bree", "Bryn", "Bree"]);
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

/** Another DM's change, which the first DM's page has not heard of, and what the first then sends from what it still shows. */
async function behind(r: Awaited<ReturnType<typeof open>>, change: ClientOp, ops: (seen: RoomState) => ClientOp[]) {
  const seen = structuredClone(r.state());
  await r.other.apply(change);
  await r.rename(ops(seen));
}

const brees = (r: Awaited<ReturnType<typeof open>>, party: boolean): ClientOp => ({ t: "character.update", characterId: r.f.bree, patch: party ? { party: true } : { ownerIds: [], party: false } });

test("a name typed on a page after another DM took the character out of the party stays on the page", async (t) => {
  const r = await open(t);
  await behind(r, brees(r, false), (seen) => characterRenameOps(seen, you(r.f), r.f.bree, "Vess"));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Vess", "Bree", "Bree"]);
  await r.dm.restore("setup");
  assert.deepEqual(names(r.state(), r.f), BEFORE);
  await r.dm.restore("setup", "redo");
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Vess", "Bree", "Bree"]);
  for (const sent of r.read()) assert.ok(!sent.includes("Vess"));
});

test("a name that went on the tokens first stays there as the character leaves the party", async (t) => {
  const r = await open(t);
  await r.rename(characterRenameOps(r.state(), you(r.f), r.f.bree, "Bryn"));
  await r.other.apply(brees(r, false));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Bryn", "Bryn", "Bryn"]);
  for (const copy of r.copies()) assert.deepEqual([copy.tokens[r.f.pc]!.name, copy.characters[r.f.bree]], ["Bryn", undefined]);
});

test("a name typed in a token's header after another DM hid that token's name stays on the token", async (t) => {
  const r = await open(t);
  const twin = uuidv7();
  await r.dm.apply({ t: "token.create", token: { id: twin, sceneId: r.f.sceneId, kind: "pc", name: "Bree", size: "medium", x: 14, y: 2, disposition: "ally", actor: { ref: r.f.bree } } });
  await behind(r, { t: "token.update", tokenId: r.f.pc, patch: { nameHidden: true, publicName: "Hired sword" } }, (seen) => tokenRenameOps(seen, you(r.f), r.f.pc, "Vess"));
  assert.deepEqual([...names(r.state(), r.f), r.state().tokens[twin]!.name], ["Korvath", "Korvath", "Bree", "Vess", "Bree", "Bree"]);
  for (const copy of r.copies()) assert.deepEqual([copy.tokens[r.f.pc]!.name, copy.tokens[twin]!.name, copy.characters[r.f.bree]!.name], ["Hired sword", "Bree", "Bree"]);
  await r.dm.restore("setup");
  assert.deepEqual(names(r.state(), r.f), BEFORE);
  for (const sent of r.read()) assert.ok(!sent.includes("Vess"));
});

test("a name typed in a token's header, which hides its name only then, is the character's too", async (t) => {
  const r = await open(t);
  await r.rename(tokenRenameOps(r.state(), you(r.f), r.f.pc, "Bryn"));
  await r.other.apply({ t: "token.update", tokenId: r.f.pc, patch: { nameHidden: true, publicName: "Hired sword" } });
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Bryn", "Bryn", "Bryn"]);
  for (const copy of r.copies()) assert.deepEqual([copy.tokens[r.f.pc]!.name, copy.characters[r.f.bree]!.name], ["Hired sword", "Bryn"]);
});

const NEW = { icon: "lorc/wolf-head", color: "#112233" } as const;
const pictures = (state: Pick<RoomState, "characters" | "tokens">, f: Fixture) => [state.characters[f.spy]?.defaultImage, state.tokens[f.face]?.image, state.characters[f.bree]?.defaultImage, state.tokens[f.pc]?.image, state.tokens[f.hood]?.image];
const NONE = [undefined, undefined, undefined, undefined, undefined];

test("a new picture on the page of a character the DM keeps out of the party goes on none of its tokens", async (t) => {
  const r = await open(t);
  const before = r.copies();
  await r.rename(characterPictureOps(r.state(), r.f.spy, NEW));
  assert.deepEqual(pictures(r.state(), r.f), [NEW, undefined, undefined, undefined, undefined]);
  assert.deepEqual(r.copies(), before);
  await r.dm.restore("setup");
  assert.deepEqual(pictures(r.state(), r.f), NONE);
  for (const sent of r.read()) assert.ok(!sent.includes(NEW.color));
});

for (const who of ["the DM", "its own player"] as const)
  test(`a new picture on a page of the party, set by ${who}, goes on the open token and on none that hides its name`, async (t) => {
    const r = await open(t);
    const by = who === "the DM" ? r.dm : r.player;
    const seen = who === "the DM" ? r.state() : (projectState(r.state(), { memberId: r.f.player.id, role: "player" }, { sceneId: r.f.sceneId }) as unknown as RoomState);
    const before = r.copies();
    const group = uuidv7();
    for (const op of characterPictureOps(seen, r.f.bree, NEW)) await by.apply(op, group);
    assert.deepEqual(pictures(r.state(), r.f), [undefined, undefined, NEW, NEW, undefined]);
    r.copies().forEach((copy, i) => {
      assert.deepEqual([copy.characters[r.f.bree]!.defaultImage, copy.tokens[r.f.pc]!.image], [NEW, NEW]);
      assert.deepEqual(copy.tokens[r.f.hood], before[i]!.tokens[r.f.hood]);
    });
    // A player's Undo holds what they do in play, and no setup.
    if (who === "its own player") return;
    await by.restore("setup");
    assert.deepEqual(pictures(r.state(), r.f), NONE, "in one step");
  });

test("a new picture set after another DM hid a token's name, or took the character out of the party, stays on the page", async (t) => {
  for (const change of ["hidden", "out"] as const) {
    const r = await open(t);
    await behind(r, change === "out" ? brees(r, false) : { t: "token.update", tokenId: r.f.pc, patch: { nameHidden: true, publicName: "Hired sword" } }, (seen) => characterPictureOps(seen, r.f.bree, NEW));
    assert.deepEqual(pictures(r.state(), r.f), [undefined, undefined, NEW, undefined, undefined], change);
    for (const copy of r.copies()) assert.equal(copy.tokens[r.f.pc]!.image, undefined, change);
    await r.dm.restore("setup");
    assert.deepEqual(pictures(r.state(), r.f), NONE, change);
  }
});

for (const how of ["placed", "copied"] as const)
  test(`a token ${how} as another DM takes its character out of the party, or puts it in, reads to players as one ${how} after that`, async (t) => {
    const reads = async (into: boolean, order: "change first" | "behind" | "change last") => {
      const r = await open(t);
      if (into) await r.dm.apply(brees(r, false));
      const id = uuidv7();
      const at = { x: 2, y: 12 };
      const make = (seen: RoomState): ClientOp[] => [
        { t: "token.create", token: how === "placed" ? characterToken(seen, seen.characters[r.f.bree]!, { id, sceneId: r.f.sceneId, at }) : duplicateToken(seen.tokens[r.f.pc]!, { id, at, room: seen, chunks: {} }) },
      ];
      if (order === "change first") await r.other.apply(brees(r, into));
      if (order === "behind") await behind(r, brees(r, into), make);
      else await r.rename(make(r.state()));
      if (order === "change last") await r.other.apply(brees(r, into));
      const token = r.state().tokens[id]!;
      // Sent without a word on who sees it, one of a character the DM keeps by then is hidden from players. A copy says so itself where its page shows the original open and the character kept.
      const hides = how === "placed" ? into === (order === "change last") : !into && order === "behind";
      assert.equal(token.visibility, hides ? "dm" : "all", `into the party: ${into}, ${order}`);
      if (token.visibility === "dm") {
        for (const copy of r.copies()) assert.equal(copy.tokens[id], undefined);
        await r.dm.apply({ t: "token.update", tokenId: id, patch: { visibility: "all" } });
      }
      const copies = r.copies().map((copy) => {
        const { kind, name, hpVisibility, actor } = copy.tokens[id]!;
        return { kind, name, hpVisibility, actor: "ref" in actor ? "its character" : actor.inline };
      });
      return { stored: [token.kind, token.hpVisibility], copies };
    };
    for (const into of [false, true]) {
      const [first, late, last] = [await reads(into, "change first"), await reads(into, "behind"), await reads(into, "change last")];
      for (const copy of late.copies) assert.equal(copy.actor === "its character", into);
      assert.deepEqual(late.copies, first.copies, `into the party: ${into}`);
      assert.deepEqual(late.copies, last.copies, `into the party: ${into}`);
      if (!into) assert.equal(late.stored[1], "label");
      if (into && how === "placed") assert.equal(late.stored[0], "pc");
    }
  });

const DISGUISE = { name: "Harbor master", image: { icon: "lorc/cowled", color: "#445566" } } as const;
/** Whether any of what these devices were sent holds the disguise's name or picture. */
const told = (...sent: readonly (readonly unknown[])[]) => sent.map((messages) => [DISGUISE.name, DISGUISE.image.color].some((word) => JSON.stringify(messages).includes(word)));

test("a copy made from a page that still shows the original open tells no player its name or picture, once another DM hid the original and took its character out of the party", async (t) => {
  for (const late of [false, true]) {
    const f = table();
    const cellar = uuidv7();
    f.state.scenes[cellar] = { ...f.state.scenes[f.sceneId]!, id: cellar, name: "Cellar", numbers: { names: {} } };
    f.state.tokens[f.pc] = { ...f.state.tokens[f.pc]!, sceneId: cellar, ...DISGUISE };
    const h = await scopeActor(t, f.state);
    const [dm, other, reader] = [await h.connect(f.dm), await h.connect(f.otherDm), await h.connect(f.unrelated)];
    const state = () => h.actor.committed.state;
    const seen = structuredClone(state());
    const id = uuidv7();
    const copy = duplicateToken(seen.tokens[f.pc]!, { id, at: { x: 2, y: 12 }, room: seen, chunks: {} });
    await other.apply({ t: "token.update", tokenId: f.pc, patch: { visibility: "dm" } });
    await other.apply({ t: "character.update", characterId: f.bree, patch: { ownerIds: [], party: false } });
    await other.apply({ t: "room.setPlayerScene", sceneId: cellar });
    await dm.apply({ t: "token.create", token: copy });
    assert.equal(state().tokens[id]!.visibility, "dm");
    const joins = late ? [await h.connect(f.unrelated)] : [];
    assert.deepEqual(told(reader.sent, ...joins.map((who) => who.sent)), [false, ...joins.map(() => false)]);
    assert.deepEqual(told(other.sent), [true], "the other DM's page has them");
  }
});

test("a copy of a token the DM opened though they keep its character is open, and a copy of a hidden one is hidden", async (t) => {
  const r = await open(t);
  const copyOf = async (tokenId: string) => {
    const id = uuidv7();
    await r.dm.apply({ t: "token.create", token: duplicateToken(r.state().tokens[tokenId]!, { id, at: { x: 2, y: 12 }, room: r.state(), chunks: {} }) });
    return r.state().tokens[id]!.visibility;
  };
  assert.deepEqual([await copyOf(r.f.face), await copyOf(r.f.pc)], ["all", "all"], "open, the DM's own and the party's");
  for (const tokenId of [r.f.face, r.f.pc]) await r.dm.apply({ t: "token.update", tokenId, patch: { visibility: "dm" } });
  assert.deepEqual([await copyOf(r.f.face), await copyOf(r.f.pc)], ["dm", "dm"], "hidden");
});

test("a token placed and undone while its character was in the party comes back hidden by Redo once the character is out, and tells no player its name or picture", async (t) => {
  for (const away of [false, true]) {
    const f = table();
    f.state.characters[f.bree] = { ...f.state.characters[f.bree]!, ownerIds: [], ...(away ? {} : { party: true }) };
    delete f.state.tokens[f.pc];
    delete f.state.tokens[f.hood];
    const h = await scopeActor(t, f.state);
    const [dm, other, reader] = [await h.connect(f.dm), await h.connect(f.otherDm), await h.connect(f.unrelated)];
    const party = (on: boolean) => other.apply({ t: "character.update", characterId: f.bree, patch: { party: on } });
    // The player's connection drops while the character is the DM's own, and is back once it is so again.
    if (away) {
      h.actor.detach(reader.conn);
      await party(true);
    }
    const id = uuidv7();
    const seen = h.actor.committed.state;
    await dm.apply({ t: "token.create", token: { ...characterToken(seen, seen.characters[f.bree]!, { id, sceneId: f.sceneId, at: { x: 2, y: 12 } }), ...DISGUISE } });
    assert.equal(h.actor.committed.state.tokens[id]!.visibility, "all");
    await dm.restore("play");
    await party(false);
    const joins = await h.connect(f.unrelated);
    await dm.restore("play", "redo");
    assert.deepEqual([h.actor.committed.state.tokens[id]!.name, h.actor.committed.state.tokens[id]!.visibility], [DISGUISE.name, "dm"]);
    assert.deepEqual(told(joins.sent, ...(away ? [reader.sent] : [])), away ? [false, false] : [false]);
  }
});

test("Undo and Redo put a token back as it stood, open where the DM opened one whose character they keep, and hidden only where the character left the party meanwhile", async (t) => {
  const r = await open(t);
  const exact = async (tokenId: string, says: string) => {
    // Its revision counts on, and the party meets it anew.
    const read = () => ({ ...r.state().tokens[tokenId]!, rev: 0, met: 0 });
    const stood = read();
    const same = () => assert.deepEqual(read(), stood, says);
    await r.dm.apply({ t: "token.delete", tokenId });
    await r.dm.restore("play");
    same();
    await r.dm.restore("play", "redo");
    assert.equal(r.state().tokens[tokenId], undefined, says);
    await r.dm.restore("play");
    same();
  };
  assert.equal(r.state().tokens[r.f.face]!.visibility, "all");
  await exact(r.f.face, "the DM's own, open");
  await exact(r.f.pc, "the party's, open");
  await r.dm.apply({ t: "token.update", tokenId: r.f.face, patch: { visibility: "dm" } });
  await exact(r.f.face, "the DM's own, hidden");
  // It stood open as its character left the party, and goes on doing so.
  await r.other.apply(brees(r, false));
  await exact(r.f.pc, "out of the party before it was deleted");
  await r.other.apply(brees(r, true));
  await r.dm.apply({ t: "token.delete", tokenId: r.f.pc });
  await r.other.apply(brees(r, false));
  await r.dm.restore("play");
  assert.equal(r.state().tokens[r.f.pc]!.visibility, "dm", "out of the party since");
  await exact(r.f.pc, "hidden by the undo");
});

test("of several tokens an Undo brings back in one step, only those of a character out of the party since are hidden", async (t) => {
  for (const how of ["one op", "one gesture"] as const) {
    const r = await open(t);
    const ids = [r.f.pc, r.f.face, r.f.hood];
    await r.rename(how === "one op" ? [{ t: "token.deleteMany", tokenIds: ids }] : ids.map((tokenId) => ({ t: "token.delete", tokenId })));
    assert.deepEqual(ids.map((id) => r.state().tokens[id]), [undefined, undefined, undefined], how);
    await r.other.apply(brees(r, false));
    await r.dm.restore("play");
    assert.deepEqual(ids.map((id) => r.state().tokens[id]!.visibility), ["dm", "all", "dm"], how);
  }
});

test("a deleted character's tokens come back open with it, and hidden once the player whose it was has left the room", async (t) => {
  for (const left of [false, true]) {
    const r = await open(t);
    await r.dm.apply({ t: "character.delete", characterId: r.f.bree });
    if (left) await r.actor.sys({ t: "sys.memberRemove", memberId: r.f.player.id });
    await r.dm.restore("setup");
    assert.equal(partysCharacter(r.state(), r.state().characters[r.f.bree]!), !left);
    assert.deepEqual([r.f.face, r.f.pc, r.f.hood].map((id) => r.state().tokens[id]!.visibility), left ? ["all", "dm", "dm"] : ["all", "all", "all"]);
  }
});

test("a name another DM just gave a token stays on it, whether the character is renamed on its page or in another token's header", async (t) => {
  for (const from of ["page", "header"] as const) {
    const r = await open(t);
    const twin = uuidv7();
    await r.dm.apply({ t: "token.create", token: { id: twin, sceneId: r.f.sceneId, kind: "pc", name: "Bree", size: "medium", x: 14, y: 2, disposition: "ally", actor: { ref: r.f.bree } } });
    await behind(r, { t: "token.update", tokenId: twin, patch: { name: "Decoy" } }, (seen) => (from === "page" ? characterRenameOps(seen, you(r.f), r.f.bree, "Bryn") : tokenRenameOps(seen, you(r.f), r.f.pc, "Bryn")));
    assert.deepEqual([...names(r.state(), r.f), r.state().tokens[twin]!.name], ["Korvath", "Korvath", "Bryn", "Bryn", "Bryn", "Decoy"], from);
    await r.dm.restore("setup");
    assert.deepEqual([...names(r.state(), r.f), r.state().tokens[twin]!.name], [...BEFORE, "Decoy"], from);
  }
});

test("a name typed in a token's header after another DM gave that token a name of its own stays on it, and one typed after they renamed the page alone is the later name for all", async (t) => {
  const r = await open(t);
  await behind(r, { t: "token.update", tokenId: r.f.pc, patch: { name: "Decoy" } }, (seen) => tokenRenameOps(seen, you(r.f), r.f.pc, "Vess"));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Bree", "Vess", "Bree"]);
  const o = await open(t);
  await behind(o, { t: "character.update", characterId: o.f.bree, patch: { name: "Bryn" } }, (seen) => tokenRenameOps(seen, you(o.f), o.f.pc, "Vess"));
  assert.deepEqual(names(o.state(), o.f), ["Korvath", "Korvath", "Vess", "Vess", "Vess"]);
});

test("a player's late name for their character stays off a token the DM hid and gave a name of its own", async (t) => {
  for (const hid of ["before the page's change", "after it"] as const)
    for (const own of [true, false]) {
      const r = await open(t);
      const seen = projectState(r.state(), { memberId: r.f.player.id, role: "player" }, { sceneId: r.f.sceneId }) as unknown as RoomState;
      const ops = characterRenameOps(seen, { role: "player", memberId: r.f.player.id }, r.f.bree, "Rose");
      const late = ops.find((op) => op.t === "token.update" && op.tokenId === r.f.pc)!;
      const hide = () => r.dm.apply({ t: "token.update", tokenId: r.f.pc, patch: { nameHidden: true, publicName: "Masked guard", ...(own ? { name: "Decoy" } : {}) } });
      const group = uuidv7();
      if (hid === "before the page's change") await hide();
      await r.player.apply(ops[0]!, group);
      if (hid === "after it") await hide();
      await r.player.apply(late, group);
      assert.deepEqual([r.state().characters[r.f.bree]!.name, r.state().tokens[r.f.pc]!.name], ["Rose", own ? "Decoy" : "Rose"], hid);
      // Whoever may send the copy owns the token and reads its own name, so an answer that nothing changed tells them nothing new.
      if (own) assert.ok(JSON.stringify(r.player.sent).includes("Decoy"));
    }
});

test("the last of two names typed on one page goes on its tokens too", async (t) => {
  const r = await open(t);
  const seen = structuredClone(r.state());
  const group = uuidv7();
  for (const op of characterRenameOps(seen, you(r.f), r.f.bree, "Bryn")) await r.other.apply(op, group);
  await r.rename(characterRenameOps(seen, you(r.f), r.f.bree, "Brenna"));
  assert.deepEqual(names(r.state(), r.f), ["Korvath", "Korvath", "Brenna", "Brenna", "Brenna"]);
});

for (const [what, change, read] of [
  ["name", (seen: RoomState, f: Fixture, to: string) => characterRenameOps(seen, you(f), f.bree, to), (state: RoomState, f: Fixture) => [state.characters[f.bree]!.name, state.tokens[f.pc]!.name]],
  ["picture", (seen: RoomState, f: Fixture, to: string) => characterPictureOps(seen, f.bree, { icon: `lorc/${to.toLowerCase()}`, color: "#112233" }), (state: RoomState, f: Fixture) => [state.characters[f.bree]!.defaultImage, state.tokens[f.pc]!.image]],
  ["name typed in the token's header", (seen: RoomState, f: Fixture, to: string) => tokenRenameOps(seen, you(f), f.pc, to), (state: RoomState, f: Fixture) => [state.characters[f.bree]!.name, state.tokens[f.pc]!.name]],
] as const)
  test(`two DMs' changes of one page whose parts arrive between each other's leave the token with the page's ${what}`, async (t) => {
    // Which DM's part arrives next. The second DM either had not heard of the first's change, or had heard of the page's alone and sends its page's part.
    for (const [order, heard] of [["1212", false], ["1221", false], ["1122", false], ["121", true]] as const) {
      const r = await open(t);
      const first = change(structuredClone(r.state()), r.f, "Bryn").filter((op) => op.t !== "token.update" || op.tokenId === r.f.pc);
      const second = heard ? characterPage(change(structuredClone(r.state()), r.f, "Rose")) : change(structuredClone(r.state()), r.f, "Rose").filter((op) => op.t !== "token.update" || op.tokenId === r.f.pc);
      const [one, two] = [uuidv7(), uuidv7()];
      for (const who of order) {
        if (who === "1") await r.dm.apply(first.shift()!, one);
        else await r.other.apply(second.shift()!, two);
      }
      const [page, token] = read(r.state(), r.f);
      assert.deepEqual(token, page, order);
      assert.ok(JSON.stringify(page).toLowerCase().includes("rose"), order);
    }
  });

/** The part of a change that goes on the page, from a device whose view no longer shows the token going by it. */
const characterPage = (ops: readonly ClientOp[]): ClientOp[] => ops.flatMap((op) => (op.t === "character.update" ? [{ t: op.t, characterId: op.characterId, patch: op.patch }] : []));

test("a token that kept its own name and picture while its character was the DM's own keeps them once the character is of the party again", async (t) => {
  for (const what of ["name", "picture"] as const) {
    const r = await open(t);
    const seen = structuredClone(r.state());
    await r.other.apply(brees(r, false));
    await r.other.apply({ t: "character.update", characterId: r.f.bree, patch: what === "name" ? { name: "Vess" } : { defaultImage: { ...NEW, color: "#445566" } } });
    await r.other.apply(brees(r, true));
    await r.rename(what === "name" ? characterRenameOps(seen, you(r.f), r.f.bree, "Bryn") : characterPictureOps(seen, r.f.bree, NEW));
    const pc = r.state().tokens[r.f.pc]!;
    assert.deepEqual([pc.name, pc.image], ["Bree", undefined]);
  }
});

test("a picture another DM took off a token, or gave another color or crop, stays as it is when the page gets a new one", async (t) => {
  const cowled = { icon: "lorc/cowled", color: "#ffffff" } as const;
  for (const own of [null, { ...cowled, color: "#aa0000" }]) {
    const r = await open(t);
    await r.rename(characterPictureOps(r.state(), r.f.bree, cowled));
    assert.deepEqual(r.state().tokens[r.f.pc]!.image, cowled);
    await behind(r, { t: "token.update", tokenId: r.f.pc, patch: { image: own } }, (seen) => characterPictureOps(seen, r.f.bree, NEW));
    assert.deepEqual([r.state().characters[r.f.bree]!.defaultImage, r.state().tokens[r.f.pc]!.image ?? null], [NEW, own]);
  }
});

test("a picture another DM just gave a token stays on it when the page gets a new one", async (t) => {
  const r = await open(t);
  const disguise = { icon: "lorc/cowled", color: "#ffffff" } as const;
  await behind(r, { t: "token.update", tokenId: r.f.pc, patch: { image: disguise } }, (seen) => characterPictureOps(seen, r.f.bree, NEW));
  assert.deepEqual(pictures(r.state(), r.f), [undefined, undefined, NEW, disguise, undefined]);
});

test("a token with a 3D model of its own keeps it as the page's picture and model change, and one with the page's takes the new", async (t) => {
  const model = (assetId: string) => ({ assetId, side: 1, anchorY: 0.9, boxes: Array.from({ length: 8 }, () => [20, 10, 80, 95] as [number, number, number, number]) });
  const [first, second, own] = [model(uuidv7()), model(uuidv7()), model(uuidv7())];
  for (const sent of ["today's", "an older page's"] as const) {
    const r = await open(t);
    const twin = uuidv7();
    const old = { icon: "lorc/cowled", color: "#ffffff" } as const;
    const state = r.f.state;
    state.characters[r.f.bree]!.defaultImage = { ...old, model: first };
    state.tokens[r.f.pc]!.image = { ...old, model: own };
    state.tokens[twin] = token(twin, { sceneId: r.f.sceneId, kind: "pc", name: "Bree", x: 14, met: 4, actor: { ref: r.f.bree }, image: { ...old, model: first } });
    const h = await scopeActor(t, state);
    h.db.assetRows = [first, second, own].map((m) => ({ id: m.assetId, room_id: "UNDOSCOPE", kind: "model", width: 2048, height: 256, uploaders: [r.f.dm.id] }));
    const dm = await h.connect(r.f.dm);
    const now = () => [h.actor.committed.state.characters[r.f.bree]!.defaultImage, h.actor.committed.state.tokens[r.f.pc]!.image, h.actor.committed.state.tokens[twin]!.image];
    const before = structuredClone(now());
    const next = { ...NEW, model: second };
    const ops = characterPictureOps(h.actor.committed.state, r.f.bree, next);
    const group = uuidv7();
    for (const op of ops) await dm.apply(sent === "today's" || op.t !== "token.update" ? op : { ...op, patch: { image: next } }, group);
    assert.deepEqual(now(), [next, { ...NEW, model: own }, next], sent);
    await dm.restore("setup");
    assert.deepEqual(now(), before, `${sent}, in one step`);
    const gone = uuidv7();
    for (const op of characterPictureOps(h.actor.committed.state, r.f.bree, null)) await dm.apply(op, gone);
    assert.deepEqual(now(), [undefined, before[1], undefined], `${sent}, the page's removed`);
    await dm.restore("setup");
    // Another DM hides the token's name between the page's part and the token's.
    const late = uuidv7();
    const [page, ...copies] = characterPictureOps(h.actor.committed.state, r.f.bree, next);
    await dm.apply(page, late);
    await dm.apply({ t: "token.update", tokenId: r.f.pc, patch: { nameHidden: true, publicName: "Masked guard" } });
    for (const op of copies) await dm.apply(op, late);
    assert.deepEqual(now(), [next, before[1], next], `${sent}, hidden meanwhile`);
  }
});

test("a character's token is placed as the options said whatever another DM does with the character meanwhile, hidden where they said nothing and the DM keeps it by then, and Undo and Redo keep what was placed", async (t) => {
  for (const hidden of [undefined, false, true])
    for (const into of [false, true]) {
      const r = await open(t);
      if (into) await r.dm.apply(brees(r, false));
      const id = uuidv7();
      await behind(r, brees(r, into), (seen) =>
        pendingTokens({ kind: "character", characterId: r.f.bree, name: "Bree", ...(hidden === undefined ? {} : { hidden }) }, { view: seen, scene: seen.scenes[r.f.sceneId]!, world: { x: 2, y: 12 }, newId: () => id }).map((token) => ({ t: "token.create", token })),
      );
      const says = `${into ? "into" : "out of"} the party, chose ${hidden}`;
      // Into the party the options said hidden by default. Out of it they said nothing.
      const want = hidden === false ? "all" : "dm";
      const kept = () => [r.state().tokens[id]?.visibility, ...r.copies().map((copy) => id in copy.tokens)];
      const placed = [want, want === "all", want === "all"];
      assert.deepEqual(kept(), placed, says);
      await r.dm.restore("play");
      assert.deepEqual(kept(), [undefined, false, false], says);
      await r.dm.restore("play", "redo");
      assert.deepEqual(kept(), placed, says);
    }
});
