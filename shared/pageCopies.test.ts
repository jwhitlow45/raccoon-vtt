import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "./model.ts";
import { canApply } from "./permissions.ts";
import { opSchema, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { DM, P1, actor, apply, character, env, room, token } from "./testutil.ts";

/** Hero, played by P1, with a token of its own name, and a goblin. */
function fixture(over: { hidden?: boolean; out?: boolean } = {}): RoomState {
  const state = room();
  state.characters.hero = character("hero", { name: "Hero", ownerIds: over.out ? [] : ["p1"] });
  state.tokens.pc = token("pc", { kind: "pc", name: "Hero", actor: { ref: "hero" }, ...(over.hidden ? { nameHidden: true, publicName: "Masked guard" } : {}) });
  state.tokens.goblin = token("goblin", {});
  return state;
}

const PICTURE = { icon: "lorc/wolf-head", color: "#336699" };
const toToken = (patch: object, tokenId = "pc") => ({ t: "token.update", tokenId, patch, fromPage: true }) as Op;
const toPage = (fromToken: string) => ({ t: "character.update", characterId: "hero", patch: { name: "Mira" }, fromToken }) as Op;

describe("what a token takes off its character's page", () => {
  const paged = (over: Parameters<typeof fixture>[0]) => apply(fixture(over), { t: "character.update", characterId: "hero", patch: { name: "Mira", defaultImage: PICTURE } }, DM);

  test("a name and a picture where players read the two together", () => {
    const { pc } = apply(paged({}), toToken({ name: "Mira", image: PICTURE }), DM).tokens;
    assert.deepEqual([pc!.name, pc!.image], ["Mira", PICTURE]);
  });

  test("a name under a hidden one, and no picture", () => {
    const state = paged({ hidden: true });
    assert.equal(apply(state, toToken({ name: "Mira" }), DM).tokens.pc!.name, "Mira");
    assert.deepEqual(apply(state, toToken({ image: PICTURE }), DM).tokens, state.tokens);
  });

  test("nothing of a character out of the party, nothing the page no longer holds, and nothing on a creature of its own", () => {
    const out = paged({ out: true });
    const kept = paged({});
    for (const [state, op] of [
      [out, toToken({ name: "Mira" })],
      [out, toToken({ image: PICTURE })],
      [kept, toToken({ name: "Someone" })],
      [kept, toToken({ image: null })],
      [kept, toToken({ image: { ...PICTURE, color: "#000000" } })],
      [kept, toToken({ name: "Mira" }, "goblin")],
    ] as const) assert.deepEqual(apply(state, op, DM).tokens, state.tokens, JSON.stringify(op));
  });
});

describe("what a page takes from a token's header", () => {
  test("a name while the token goes by the page, and none once it hides its name, its character left the party or it is gone", () => {
    const named = (state: RoomState, from = "pc") => apply(state, toPage(from), DM).characters.hero!.name;
    assert.equal(named(fixture()), "Mira");
    assert.deepEqual([named(fixture({ hidden: true })), named(fixture({ out: true })), named(fixture(), "goblin"), named(fixture(), "gone")], ["Hero", "Hero", "Hero", "Hero"]);
  });

  test("a player names only a token they see, and hears the same of one that is not there", () => {
    const state = fixture();
    state.tokens.goblin!.visibility = "dm";
    const said = (from: string) => canApply(toPage(from), P1, state, { canUseAsset: () => true });
    assert.deepEqual(said("pc"), { ok: true });
    assert.equal(said("goblin").ok, false);
    assert.deepEqual(said("goblin"), said("gone"));
  });
});

test("only a name or a picture says that it comes from the page, and only a name that it comes from a token", () => {
  const reads = (op: object) => opSchema.safeParse(op).success;
  assert.ok(reads(toToken({ name: "Mira" })) && reads(toToken({ image: null })) && reads(toPage("pc")));
  for (const patch of [{}, { size: "large" }, { name: "Mira", nameHidden: false }]) assert.equal(reads(toToken(patch)), false, JSON.stringify(patch));
  assert.equal(reads({ ...toPage("pc"), patch: { name: "Mira", size: "large" } }), false);
});

test("a new token whose op names no HP setting starts in words where players read it without its character, and one named stands", () => {
  const made = (state: RoomState, over: object, opVersion?: number) => {
    const op = { t: "token.create", token: { id: "new", sceneId: "s1", kind: "pc", name: "Hero", size: "medium", x: 4, y: 4, actor: { ref: "hero" }, ...over } } as Op;
    const result = applyOp(state, op, DM, opVersion === undefined ? env(1) : { ...env(1), opVersion });
    assert.ok(result.ok);
    return result.state.tokens.new!.hpVisibility;
  };
  assert.deepEqual([made(fixture(), {}), made(fixture({ out: true }), {}), made(fixture(), { nameHidden: true })], ["exact", "label", "label"]);
  assert.deepEqual([made(fixture({ out: true }), { hpVisibility: "exact" }), made(fixture({ out: true }), { hpVisibility: "hidden" })], ["exact", "hidden"]);
  assert.equal(made(fixture({ out: true }), { actor: { inline: actor() } }), "exact", "a creature of its own");
  assert.equal(made(fixture({ out: true }), {}, 73), "exact", "a stored op of an older version");
});
