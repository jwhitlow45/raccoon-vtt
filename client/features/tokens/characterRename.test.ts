import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, P1, P2, apply, character, room, token } from "#shared/testutil.ts";
import { elements, stands, tower } from "../party/table.testutil.ts";
import { characterRename, characterRenameOps, pageNameNote, tokenNameNote, tokenRename, tokenRenameOps } from "./characterRename.ts";

const { CharacterPage } = await import("./CharacterCard.tsx");

const may = { canUseAsset: () => true };

/** Hero, played by Pat, with a token that keeps its name, one in disguise and one the DM made an NPC. */
function fixture(): RoomState {
  const state = room();
  state.characters.hero = character("hero", { name: "Hero", ownerIds: ["p1"] });
  state.characters.other = character("other", { name: "Hero", ownerIds: ["p2"] });
  state.tokens.pc = token("pc", { kind: "pc", name: "Hero", actor: { ref: "hero" }, ownerIds: [] });
  state.tokens.disguise = token("disguise", { kind: "pc", name: "Old Sailor", actor: { ref: "hero" }, ownerIds: [] });
  state.tokens.npc = token("npc", { kind: "npc", name: "Hero", actor: { ref: "hero" }, ownerIds: [] });
  state.tokens.namesake = token("namesake", { kind: "pc", name: "Hero", actor: { ref: "other" }, ownerIds: [] });
  state.tokens.statue = token("statue", { name: "Hero" });
  return state;
}

/** Each op as "what it renames=the new name". */
const renames = (ops: readonly ClientOp[]) =>
  ops.map((op) => {
    if (op.t === "character.update") return `${op.characterId}=${op.patch.name}`;
    if (op.t === "token.update") return `${op.tokenId}=${op.patch.name}`;
    return op.t;
  });

function accepted(state: RoomState, ops: readonly ClientOp[], who: typeof DM): void {
  for (const op of ops) assert.deepEqual(canApply(op, who, state, may), { ok: true }, JSON.stringify(op));
}

describe("renaming a character", () => {
  test("takes its tokens that still have the old name, and no disguise, namesake or creature of its own", () => {
    const state = fixture();
    const ops = characterRenameOps(state, DM, "hero", " Mira ");
    assert.deepEqual(renames(ops), ["hero=Mira", "pc=Mira", "npc=Mira"]);
    accepted(state, ops, DM);
    const after = ops.reduce((at, op) => apply(at, op, DM), state);
    assert.equal(after.tokens.disguise!.name, "Old Sailor");
    assert.equal(after.tokens.namesake!.name, "Hero");
    assert.equal(after.tokens.statue!.name, "Hero");
  });

  test("as its player leaves a token the DM made an NPC, so nothing is refused", () => {
    const state = fixture();
    const ops = characterRenameOps(projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState, P1, "hero", "Mira");
    assert.deepEqual(renames(ops), ["hero=Mira", "pc=Mira"]);
    accepted(state, ops, P1);
    assert.equal(canApply({ t: "token.update", tokenId: "npc", patch: { name: "Mira" } }, P1, state, may).ok, false, "why the NPC is left out");
  });

  test("sends nothing for an empty or unchanged name, a character that is gone, or one the viewer may not rename", () => {
    const state = fixture();
    for (const text of ["", "   ", "Hero", " Hero "]) assert.deepEqual(characterRenameOps(state, DM, "hero", text), [], JSON.stringify(text));
    assert.deepEqual(characterRenameOps(state, DM, "gone", "Mira"), []);
    assert.deepEqual(characterRenameOps(state, P2, "hero", "Mira"), []);
  });
});

describe("a character whose tokens read as someone else", () => {
  /** Hero kept out of the party, with the fixture's tokens. */
  function kept(): RoomState {
    const state = fixture();
    state.characters.hero = { ...state.characters.hero!, ownerIds: [] };
    return state;
  }
  /** Hero in the party, with one more token under the same name that hides it. */
  function hooded(): RoomState {
    const state = fixture();
    state.tokens.hood = token("hood", { kind: "pc", name: "Hero", nameHidden: true, publicName: "Masked guard", actor: { ref: "hero" }, ownerIds: [] });
    return state;
  }

  test("out of the party, a new name on its page is its page's alone, and one in a token's header the token's", () => {
    const state = kept();
    assert.deepEqual(renames(characterRenameOps(state, DM, "hero", "Mira")), ["hero=Mira"]);
    assert.deepEqual(renames(tokenRenameOps(state, DM, "pc", "Mira")), ["pc=Mira"]);
    state.characters.hero = { ...state.characters.hero!, party: true };
    assert.deepEqual(renames(characterRenameOps(state, DM, "hero", "Mira")), ["hero=Mira", "pc=Mira", "npc=Mira"], "in the party");
  });

  test("a token that hides its name is renamed alone from its header, by the DM and by its player, and follows its page", () => {
    const state = hooded();
    assert.deepEqual(renames(tokenRenameOps(state, DM, "hood", "Mira")), ["hood=Mira"]);
    assert.deepEqual(renames(tokenRenameOps(projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState, P1, "hood", "Mira")), ["hood=Mira"]);
    assert.deepEqual(renames(characterRenameOps(state, DM, "hero", "Mira")), ["hero=Mira", "pc=Mira", "npc=Mira", "hood=Mira"]);
  });

  test("the field says which name stays", () => {
    const [out, state] = [kept(), hooded()];
    assert.equal(pageNameNote(out, out.characters.hero!), "Its tokens keep their own names.");
    assert.equal(pageNameNote(state, state.characters.hero!), null);
    assert.deepEqual(["pc", "disguise"].map((id) => tokenNameNote(out, out.tokens[id]!)), ["Its character stays Hero.", "Its character stays Hero."]);
    assert.deepEqual(["hood", "pc", "disguise", "statue"].map((id) => tokenNameNote(state, state.tokens[id]!)), ["Its character stays Hero.", null, null, null]);
  });
});

describe("a new name in a token's header", () => {
  test("renames the character and every token of the same name where the token goes by the character's", () => {
    const state = fixture();
    assert.deepEqual(renames(tokenRenameOps(state, DM, "pc", "Mira")), ["hero=Mira", "pc=Mira", "npc=Mira"]);
    assert.deepEqual(renames(tokenRenameOps(state, P1, "pc", "Mira")), ["hero=Mira", "pc=Mira"]);
  });

  test("renames a disguise and a creature of its own alone", () => {
    const state = fixture();
    assert.deepEqual(renames(tokenRenameOps(state, DM, "disguise", "Mira")), ["disguise=Mira"]);
    assert.deepEqual(renames(tokenRenameOps(state, DM, "statue", "Mira")), ["statue=Mira"]);
  });

  test("says where each name comes from, all but the typed token's own", () => {
    const from = (ops: readonly ClientOp[]) => ops.map((op) => (op.t === "character.update" ? (op.fromToken ?? null) : op.t === "token.update" && op.fromPage === true));
    assert.deepEqual(from(tokenRenameOps(fixture(), DM, "pc", "Mira")), ["pc", false, true]);
    assert.deepEqual(from(characterRenameOps(fixture(), DM, "hero", "Mira")), [null, true, true]);
  });

  test("from a player lent only the token renames the token, never the character", () => {
    const state = fixture();
    state.tokens.pc = { ...state.tokens.pc!, ownerIds: ["p2"] };
    const ops = tokenRenameOps(state, P2, "pc", "Mira");
    assert.deepEqual(renames(ops), ["pc=Mira"]);
    accepted(state, ops, P2);
  });

  test("sends nothing for an empty or unchanged name or a token that is gone", () => {
    const state = fixture();
    for (const id of ["pc", "statue"]) for (const text of ["", " ", "Hero"]) assert.deepEqual(tokenRenameOps(state, DM, id, text), []);
    assert.deepEqual(tokenRenameOps(state, DM, "gone", "Mira"), []);
  });
});

test("a rename of several names is one undo step, and of one name needs no group", () => {
  const view = fixture();
  const sent: { op: ClientOp; group: string | undefined }[] = [];
  let ids = 0;
  const actions = { dispatch: (op: ClientOp, opts?: { group?: string }) => sent.push({ op, group: opts?.group }), newId: () => `g${++ids}` } as unknown as Parameters<typeof characterRename>[1];
  const store = { getState: () => ({ view, you: DM }) } as unknown as Parameters<typeof characterRename>[0];
  characterRename(store, actions, "hero", "Mira");
  assert.deepEqual(sent.map((s) => s.group), ["g1", "g1", "g1"]);
  sent.length = 0;
  tokenRename(store, actions, "disguise", "Mira");
  assert.deepEqual(sent.map((s) => s.group), [undefined]);
  sent.length = 0;
  characterRename({ getState: () => ({ view: null, you: null }) }, actions, "hero", "Mira");
  assert.deepEqual(sent, []);
});

test("both names on a character's page rename it with its tokens, and neither a disguise", () => {
  const view = tower((s) => {
    s.characters.thorn = { ...s.characters.thorn!, party: true };
    s.tokens.t1 = stands("t1", "g");
    s.tokens.masked = stands("masked", "g", { name: "Old Sailor" });
  });
  const noop = () => {};
  const sent: ClientOp[] = [];
  const drawn = elements(view, { dispatch: (op) => sent.push(op) }, () => CharacterPage({ character: view.characters.thorn!, close: noop, onAddCompanion: noop, onBlocks: noop, onDelete: () => null }));
  const head = drawn.find((e) => e.props.rename)!.props.rename as { onRename(name: string): void };
  const stats = drawn.find((e) => e.props.label === "Character name")!.props as { onCommit(name: string): void };
  for (const save of [head.onRename, stats.onCommit]) {
    sent.length = 0;
    for (const same of ["", "  ", "Thorn"]) save(same);
    assert.deepEqual(sent, []);
    save(" Thorn Ashdown ");
    assert.deepEqual(renames(sent), ["thorn=Thorn Ashdown", "t1=Thorn Ashdown"]);
  }
});

test("both names on the page of a character the DM keeps out of the party rename it alone, and say so", () => {
  const view = tower((s) => {
    s.tokens.t1 = stands("t1", "g");
  });
  const noop = () => {};
  const sent: ClientOp[] = [];
  const drawn = elements(view, { dispatch: (op) => sent.push(op) }, () => CharacterPage({ character: view.characters.thorn!, close: noop, onAddCompanion: noop, onBlocks: noop, onDelete: () => null }));
  const head = drawn.find((e) => e.props.rename)!.props.rename as { note?: string | null; onRename(name: string): void };
  const stats = drawn.find((e) => e.props.label === "Character name")!.props as { onCommit(name: string): void };
  assert.deepEqual([head.note, drawn.find((e) => e.props.label === "Name")!.props.hint], ["Its tokens keep their own names.", "Its tokens keep their own names."]);
  for (const save of [head.onRename, stats.onCommit]) {
    sent.length = 0;
    save("Thorn Ashdown");
    assert.deepEqual(renames(sent), ["thorn=Thorn Ashdown"]);
  }
});
