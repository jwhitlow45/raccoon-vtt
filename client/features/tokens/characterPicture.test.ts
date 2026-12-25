import assert from "node:assert/strict";
import { test } from "node:test";
import type { ImageRef, ModelRef, RoomState } from "#shared/model.ts";
import { character, room, token } from "#shared/testutil.ts";
import { characterPictureOps, pagePictureNote } from "./characterPicture.ts";

const OLD: ImageRef = { icon: "lorc/wolf-head", color: "#336699" };
const NEW: ImageRef = { icon: "lorc/stone-sphere", color: "#2a2a32" };

/** Hero with a token in the old picture, one in another color, one with none, one in disguise and one that hides its name. */
function fixture(party: boolean, hood = true): RoomState {
  const state = room();
  state.characters.hero = character("hero", { name: "Hero", ownerIds: [], defaultImage: OLD, ...(party ? { party: true } : {}) });
  const plays = { actor: { ref: "hero" } };
  state.tokens.old = token("old", { ...plays, image: { ...OLD } });
  state.tokens.red = token("red", { ...plays, image: { ...OLD, color: "#aa0000" } });
  state.tokens.bare = token("bare", plays);
  state.tokens.disguise = token("disguise", { ...plays, image: { icon: "lorc/cowled", color: "#ffffff" } });
  if (hood) state.tokens.hood = token("hood", { ...plays, nameHidden: true, publicName: "Masked guard" });
  state.tokens.goblin = token("goblin", {});
  return state;
}

const sent = (state: RoomState, image: ImageRef | null) =>
  characterPictureOps(state, "hero", image).map((op) => (op.t === "token.update" ? [op.tokenId, op.patch.image, op.fromPage] : op.t === "character.update" ? [op.characterId, op.patch.defaultImage] : op.t));

test("a page's new picture goes on its tokens that show the very one it had, and on none that hides its name", () => {
  for (const image of [NEW, null]) assert.deepEqual(sent(fixture(true), image), [["hero", image], ["old", image, true]]);
  const first = fixture(true);
  delete first.characters.hero!.defaultImage;
  assert.deepEqual(sent(first, NEW), [["hero", NEW], ["bare", NEW, true]], "the page's first goes on the ones with none");
  assert.deepEqual(characterPictureOps(fixture(true), "gone", NEW), []);
});

test("a token with a 3D model of its own is sent the new picture with it, and nothing where the page's is removed", () => {
  const model = (assetId: string): ModelRef => ({ assetId, side: 1, anchorY: 0.9, boxes: Array.from({ length: 8 }, () => [20, 10, 80, 95]) });
  const state = fixture(true, false);
  state.characters.hero!.defaultImage = { ...OLD, model: model("first") };
  state.tokens.old!.image = { ...OLD, model: model("own") };
  state.tokens.bare!.image = { ...OLD, model: model("first") };
  const next = { ...NEW, model: model("second") };
  assert.deepEqual(sent(state, next), [["hero", next], ["old", { ...NEW, model: model("own") }, true], ["bare", next, true]]);
  assert.deepEqual(sent(state, null), [["hero", null], ["bare", null, true]]);
});

test("one on the page of a character the DM keeps out of the party goes on none of its tokens", () => {
  assert.deepEqual(sent(fixture(false), NEW), [["hero", NEW]]);
});

test("the page says which tokens keep their own", () => {
  const note = (state: RoomState) => pagePictureNote(state, state.characters.hero!);
  assert.equal(note(fixture(true, false)), null);
  assert.equal(note(fixture(true)), "A token that hides its name keeps its own picture.");
  assert.equal(note(fixture(false, false)), "Its tokens keep their own pictures.");
});
