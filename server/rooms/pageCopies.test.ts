import assert from "node:assert/strict";
import { test } from "node:test";
import type { Op } from "#shared/protocol.ts";
import { character, room, token } from "#shared/testutil.ts";
import { settledCopy } from "./pageCopies.ts";

/** Bree of the party, just renamed Bryn on her page, with a token that has a name of its own under its hood. */
function fixture() {
  const state = room();
  state.characters.bree = character("bree", { name: "Bryn", ownerIds: [], party: true });
  state.tokens.pc = token("pc", { name: "Decoy", nameHidden: true, publicName: "Masked guard", actor: { ref: "bree" } });
  return state;
}

const toToken: Op = { t: "token.update", tokenId: "pc", patch: { name: "Bryn" }, fromPage: true };
const toPage: Op = { t: "character.update", characterId: "bree", patch: { name: "Vess" }, fromToken: "pc" };
const copies: readonly Op[] = [toToken, toPage];
const before = new Map([["bree", { name: "Bree" }]]);

test("the DM's copy is dropped where the token has a name of its own, and stands without a page to compare with", () => {
  assert.equal(settledCopy(toToken, fixture(), before, false), null);
  assert.equal(settledCopy(toPage, fixture(), before, false), null);
  assert.equal(settledCopy(toToken, fixture(), undefined, false), toToken);
});

test("a player's answer does not depend on the name under a hood", () => {
  const same = fixture();
  same.tokens.pc!.name = "Bree";
  for (const state of [fixture(), same]) assert.deepEqual(copies.map((op) => settledCopy(op, state, before, true)), copies);
});
