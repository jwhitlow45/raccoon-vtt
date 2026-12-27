import assert from "node:assert/strict";
import { test } from "node:test";
import { SAVE_DRAFT_BYTES } from "#shared/saveOutcomeContract.ts";
import { readSaveDraft, writeSaveDraft } from "./draftStorage.ts";
import { newPage, stateOf, type Page } from "./chain.ts";
import type { SaveChoices, SaveDraft } from "./reopenContract.ts";

const key = "rvtt.groupSave.room.dm";
const fresh = (): SaveDraft => ({ version: 3, page: newPage({ id: "page", sceneId: "scene", source: { kind: "selection", tokenIds: [] }, test: { kind: "none" }, dc: null, secret: true, spell: false, switches: { dcShown: false, resultShown: false } }) });
function withStorage(run: (stored: Map<string, string>) => void, options: { full?: boolean; blocked?: boolean; missing?: boolean } = {}) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const stored = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", options.blocked ? { configurable: true, get() { throw new Error("blocked"); } } : { configurable: true, value: options.missing ? undefined : {
    getItem: (name: string) => stored.get(name) ?? null,
    setItem(name: string, value: string) { if (options.full) throw new Error("full"); stored.set(name, value); },
    removeItem(name: string) { if (options.full) throw new Error("full"); stored.delete(name); },
  } });
  try { run(stored); } finally {
    if (before) Object.defineProperty(globalThis, "sessionStorage", before);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
}

test("version 3 storage round trips damage holes without mutating the memory draft and clears only its room", () => withStorage(stored => {
  const draft = fresh();
  draft.page.damage = { tag: "damage", state: "committed", amounts: [undefined, 7] };
  stored.set("rvtt.groupSave.other.dm", "other");
  assert.equal(writeSaveDraft("room", "dm", draft), true);
  assert.deepEqual(JSON.parse(stored.get(key)!).page.damage.amounts, [null, 7]);
  assert.deepEqual(draft.page.damage.amounts, [undefined, 7]);
  assert.deepEqual(readSaveDraft("room", "dm"), draft);
  assert.equal(writeSaveDraft("room", "dm", null), true);
  assert.equal(readSaveDraft("room", "dm"), null);
  assert.equal(stored.get("rvtt.groupSave.other.dm"), "other");
}));

test("legacy applied and unknown pages migrate without inventing tracking or an undo checkpoint", () => withStorage(stored => {
  for (const apply of ["taken", "unknown"] as const) {
    const page = { ...fresh().page, phase: apply === "taken" ? "applied" as const : "applying" as const, apply };
    stored.set(key, JSON.stringify(page));
    const draft = readSaveDraft("room", "dm");
    assert.deepEqual(draft, { version: 3, page });
    assert.equal(draft!.tracking, undefined);
    assert.equal(draft!.beforeApply, undefined);
    assert.equal(writeSaveDraft("room", "dm", draft), true);
    assert.equal(JSON.parse(stored.get(key)!).version, 3);
  }
}));

test("a Skip the DM took off before version 3 stays off, on the page, in what an Undo brings back and in the edits a Redo set aside, and version 3 reads as it says", () => withStorage(stored => {
  const barrel = { holder: "token:barrel", target: { tokenId: "barrel" }, tokenId: "barrel", name: "Barrel", ways: ["type" as const], bonus: null, skip: true };
  const wolf = { ...barrel, holder: "token:wolf", target: { tokenId: "wolf" }, tokenId: "wolf", name: "Wolf", skip: false };
  const crate = { ...barrel, holder: "token:crate", target: { tokenId: "crate" }, tokenId: "crate", name: "Crate" };
  const rows = [barrel, wolf, crate];
  const draftWith = (states: Page["states"], phase: "setup" | "rolled") => {
    const draft = fresh();
    // In setup the draft's page holds no rows, since they follow the source.
    Object.assign(draft.page, { phase, rows: phase === "setup" ? [] : rows, states });
    const { id: _id, plan: _plan, apply: _apply, ...fields } = draft.page;
    const choices = { ...fields, phase, rows, damage: null } as SaveChoices;
    return { ...draft, beforeApply: { version: 1 as const, pageId: draft.page.id, plan: "019a3df0-1000-7000-8000-000000000001", choices }, redoHeld: choices };
  };
  const marks = (draft: SaveDraft) => [draft.page, draft.beforeApply!.choices, draft.redoHeld!].map((kept) => rows.map((row) => stateOf({ ...draft.page, rows, states: kept.states }, row).mark ?? null));
  const old: Page["states"] = { "token:barrel": { way: "type", typed: 4 }, "token:wolf": { way: "type" }, "token:crate": { way: "type", mark: "skip", amount: 3 } };
  for (const phase of ["setup", "rolled"] as const) {
    stored.set(key, JSON.stringify({ ...draftWith(old, phase), version: 2 }));
    const read = readSaveDraft("room", "dm")!;
    assert.deepEqual(marks(read), Array(3).fill([null, null, "skip"]), phase);
    assert.deepEqual(read.page.states["token:barrel"], { way: "type", typed: 4, mark: null });
    assert.equal(writeSaveDraft("room", "dm", read), true);
    assert.deepEqual(readSaveDraft("room", "dm"), read, "once read, it is kept in today's form");
    // The page's form before drafts had a version is as old.
    stored.set(key, JSON.stringify(draftWith(old, phase).page));
    assert.equal(readSaveDraft("room", "dm")!.page.states["token:barrel"]!.mark, null);
    // Today's form says a Skip taken off, and keeps what the DM never touched as it is.
    const now = draftWith({ "token:barrel": { way: "type", typed: 4 }, "token:crate": { mark: null } }, phase);
    assert.equal(writeSaveDraft("room", "dm", now), true);
    assert.deepEqual(marks(readSaveDraft("room", "dm")!), Array(3).fill(["skip", null, null]), phase);
  }
}));

test("malformed nested data and unknown versions cannot bypass strict draft validation", () => withStorage(stored => {
  for (const invalid of [
    { ...fresh(), version: 4 },
    { ...fresh(), page: { ...fresh().page, outcome: { ...fresh().page.outcome, lasts: { mode: "none", rounds: 10, anchor: "own", send: [] } } } },
    { ...fresh().page, states: { "token:bad": { way: "ask", answer: { tokenId: "bad", dice: { formula: "1d20", total: 20, faces: ["20"] } } } } },
  ]) {
    stored.set(key, JSON.stringify(invalid));
    assert.equal(readSaveDraft("room", "dm"), null);
  }
  stored.set(key, "{incomplete");
  assert.equal(readSaveDraft("room", "dm"), null);
  const original = JSON.stringify(fresh());
  stored.set(key, original);
  assert.equal(writeSaveDraft("room", "dm", { ...fresh(), version: 4 } as unknown as SaveDraft), false);
  assert.equal(stored.get(key), original);
}));

test("the full raw UTF-8 cap rejects whitespace and multibyte padding before parsing", () => withStorage(stored => {
  const valid = JSON.stringify(fresh());
  stored.set(key, " ".repeat(SAVE_DRAFT_BYTES - valid.length + 1) + valid);
  assert.equal(readSaveDraft("room", "dm"), null);
  const draft = fresh();
  draft.page.outcome.damage = "界".repeat(180000);
  stored.set(key, JSON.stringify(draft));
  assert.equal(readSaveDraft("room", "dm"), null);
  assert.equal(writeSaveDraft("room", "dm", draft), false);
}));

test("aggregate overflow preserves memory and the prior stored draft without truncation", () => withStorage(stored => {
  const previous = fresh();
  assert.equal(writeSaveDraft("room", "dm", previous), true);
  const raw = stored.get(key);
  const draft = fresh();
  draft.page.outcome.damage = "x".repeat(180000);
  const { id: _id, plan: _plan, apply: _apply, ...fields } = draft.page;
  const choices = { ...fields, phase: "setup", damage: null } as SaveChoices;
  draft.beforeApply = { version: 1, pageId: draft.page.id, plan: "019a3df0-1000-7000-8000-000000000001", choices };
  draft.redoHeld = choices;
  const memory = structuredClone(draft);
  assert.equal(writeSaveDraft("room", "dm", draft), false);
  assert.deepEqual(draft, memory);
  assert.equal(stored.get(key), raw);
}));

test("blocked, full, and unavailable storage report failure and leave the memory draft intact", () => {
  for (const options of [{ blocked: true }, { full: true }, { missing: true }]) withStorage(() => {
    const draft = fresh();
    const memory = structuredClone(draft);
    assert.equal(writeSaveDraft("room", "dm", draft), false);
    assert.equal(writeSaveDraft("room", "dm", null), false);
    assert.equal(readSaveDraft("room", "dm"), null);
    assert.deepEqual(draft, memory);
  }, options);
});

test("a trap's page that takes the DM's selection keeps its picks and its springing through a reload", () => withStorage(() => {
  const draft = fresh();
  draft.page.source = { kind: "trap", trapId: "pit", due: "20:0", tokenIds: ["g00", "g01"], live: true };
  assert.equal(writeSaveDraft("room", "dm", draft), true);
  assert.deepEqual(readSaveDraft("room", "dm")?.page.source, draft.page.source);
}));

test("a draft comes back only to the member who kept it, and one kept without a member is removed unread", () => withStorage(stored => {
  const draft = fresh();
  assert.equal(writeSaveDraft("room", "dm", draft), true);
  assert.equal(readSaveDraft("room", "second-dm"), null);
  assert.equal(writeSaveDraft("room", "second-dm", null), true);
  assert.deepEqual(readSaveDraft("room", "dm"), draft);
  stored.clear();
  stored.set("rvtt.groupSave.room", JSON.stringify(draft));
  assert.equal(readSaveDraft("room", "dm"), null);
  assert.equal(stored.size, 0);
}));
