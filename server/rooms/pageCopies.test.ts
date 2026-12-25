import assert from "node:assert/strict";
import { test } from "node:test";
import type { Op } from "#shared/protocol.ts";
import { character, room, token } from "#shared/testutil.ts";
import { PageCopies } from "./pageCopies.ts";

/*
 * What the room does with a page's copies in any order is held to a slow
 * model through the room itself (client/features/tokens/pageCopies.random.test.ts).
 */

/** Bree of the party, renamed Bryn on her page, with a token that still has the old name. */
function fixture() {
  const before = room();
  before.characters.bree = character("bree", { name: "Bree", ownerIds: [], party: true });
  before.characters.thorn = character("thorn", { name: "Bree", ownerIds: [], party: true });
  before.tokens.pc = token("pc", { name: "Bree", actor: { ref: "bree" } });
  const after = { ...before, characters: { ...before.characters, bree: { ...before.characters.bree, name: "Bryn" } } };
  return { before, after };
}

const copy: Op = { t: "token.update", tokenId: "pc", patch: { name: "Bryn" }, fromPage: true };

test("a copy lands on a token the room saw fall behind its page, and on none after a restart, which forgets who did", () => {
  const { before, after } = fixture();
  const copies = new PageCopies();
  copies.applied(before, after, ["character:bree"]);
  assert.deepEqual(copies.settle(copy, after, "c1", "g"), copy);
  assert.equal(new PageCopies().settle(copy, after, "c1", "g"), null);
});

test("a name said to come from the header of another character's token goes on to the reducer, which writes nothing", () => {
  const { before } = fixture();
  const op: Op = { t: "character.update", characterId: "thorn", patch: { name: "Vess" }, fromToken: "pc" };
  assert.equal(new PageCopies().settle(op, before, "c1", "g"), op);
});
