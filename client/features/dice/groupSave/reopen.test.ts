import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { HARD } from "#shared/limits.ts";
import { FALL_RIDERS_MOST, type RollRequest } from "#shared/model.ts";
import type { SaveOutcomeLedger, SaveOutcomeRecord } from "#shared/saveOutcomeContract.ts";
import { castSeen, closeSettled, closeTheAsk, newPage, setDc, type Page, stateOf } from "./chain.ts";
import { castAsk } from "#shared/testutil.ts";
import { rowResult } from "./rows.ts";
import { draftOf, reconcileSave, prepareSave, resumeSaveEdits, sessionOfDraft, noticeWords, OUTCOME_APPLIED, OUTCOME_UNDONE, OUTCOME_RESTORED, OUTCOME_UNAVAILABLE, type SaveHistory } from "./reopen.ts";
import { saveDraftSchema } from "./reopenContract.ts";

const A = "019a3df0-1000-7000-8000-000000000001";
const B = "019a3df0-1000-7000-8000-000000000002";
const page = (): Page => ({ ...newPage({ id: "page", sceneId: "s1", source: { kind: "selection", tokenIds: ["t1", "t2"], live: true }, test: { kind: "save", ability: "dex" }, dc: 15, secret: true, spell: true, switches: { dcShown: true, resultShown: false }, outcome: { damage: "2d6 fire", conditions: ["prone"] } }), phase: "rolled", rows: ["t1", "t2"].map(tokenId => ({ holder: `token:${tokenId}`, tokenId, target: { tokenId }, name: tokenId, ways: ["server"], bonus: 2, skip: false })), states: { "token:t1": { way: "server", typed: 14, batch: { tag: "old", part: 0 } }, "token:t2": { way: "server", mark: "pass", typed: 10 } }, damage: { tag: "damage", state: "committed", amounts: [9] }, rolls: [{ tag: "old", holders: ["token:t1"], state: "committed" }], requests: [{ rollId: "asked", holders: ["token:t2"], state: "open" }] });
const authority = (ledger: SaveOutcomeLedger = {}, seq = 10, ready = true) => ({ ledger, seq, ready, memberId: "dm", sceneAvailable: true, rolls: {} });
const record = (state: "applied" | "undone", revision: number, plan = A, seq = revision): SaveOutcomeRecord => ({ memberId: "dm", plan, revision, state, firstAppliedAt: "2026-10-31T00:00:00.000Z", seq });
const plan = (id = A) => ({ t: "actor.outcome" as const, plan: id, targets: [{ target: { tokenId: "t1" }, amount: 9 }] });
const start = () => prepareSave({ page: page(), reopen: null }, plan(), authority());

test("capture precedes Apply, which closes the open request itself, strips transient state and freezes the source", () => {
  const initial = page();
  const sent = prepareSave({ page: initial, reopen: null }, plan(), { ...authority(), rolls: { [initial.requests[0]!.rollId]: {} as RollRequest, other: {} as RollRequest } });
  assert.deepEqual(sent.send.map((c) => c.kind), ["outcome"]);
  assert.deepEqual(sent.page.plan?.closes, [initial.requests[0]!.rollId]);
  assert.equal(prepareSave({ page: initial, reopen: null }, plan(), authority()).page.plan?.closes, undefined, "the room has it closed already");
  assert.equal(sent.reopen?.beforeApply?.choices.phase, "rolled");
  assert.deepEqual(sent.reopen?.beforeApply?.choices.source, { kind: "selection", tokenIds: ["t1", "t2"] });
  assert.equal("batch" in sent.reopen!.beforeApply!.choices.states["token:t1"]!, false);
  initial.states["token:t1"]!.typed = 99;
  assert.equal(sent.reopen?.beforeApply?.choices.states["token:t1"]?.typed, 14);
  assert.deepEqual(sent.reopen?.tracking, { id: A, plan: A, revision: 0 });
  const outcome = sent.send.find(c => c.kind === "outcome");
  assert.ok(outcome?.kind === "outcome");
  assert.deepEqual((outcome.op as typeof outcome.op & { page: unknown }).page, { id: A, expectRevision: 0 });
});

test("a draft from before the room was asked which requests are open reads those it had closed itself as ones the server took", () => {
  const { page: held } = draftOf({ page: page(), reopen: null });
  const old = JSON.parse(JSON.stringify({ version: 3, page: { ...held, requests: [{ ...held.requests[0], state: "closed" }] } }));
  assert.equal(saveDraftSchema.parse(old).page.requests[0]!.state, "open");
});

test("whole Undo restores exact choices and DC rejudges totals while explicit marks survive", () => {
  const applied = reconcileSave(start(), authority({ [A]: record("applied", 1) }));
  assert.equal(applied.page.phase, "applied");
  const undone = reconcileSave(applied, authority({ [A]: record("undone", 2) }));
  assert.equal(undone.page.phase, "rolled");
  assert.equal(undone.reopen?.check, "undone");
  assert.equal(undone.reopen?.notice, OUTCOME_UNDONE);
  assert.equal(undone.page.plan, null);
  assert.equal(undone.page.apply, "idle");
  assert.equal(undone.page.requests[0]?.state, "open", "the server took it once, and whether it is open is the room's to say");
  assert.deepEqual(undone.page.damage?.amounts, [9]);
  const edited = setDc(undone.page, 12);
  assert.equal(rowResult(edited.rows[0]!, stateOf(edited, edited.rows[0]!), edited.test, edited.dc), "pass");
  assert.equal(rowResult(edited.rows[1]!, stateOf(edited, edited.rows[1]!), edited.test, 40), "pass");
  assert.equal("send" in undone, false, "reconciliation has no command channel");
});

test("Redo holds newer edits and a second Undo offers them separately", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  const edited = { ...undone, page: setDc(undone.page, 19) };
  const redone = reconcileSave(edited, authority({ [A]: record("applied", 3) }));
  assert.equal(redone.page.phase, "applied");
  assert.equal(redone.reopen?.notice, OUTCOME_RESTORED);
  assert.equal(redone.reopen?.redoHeld?.dc, 19);
  const back = reconcileSave(redone, authority({ [A]: record("undone", 4) }));
  assert.equal(back.page.dc, 15);
  assert.equal(resumeSaveEdits(back, authority({ [A]: record("undone", 4) })).page.dc, 19);
});

test("Redo keeps oversized newer edits in memory when persistence cannot keep them", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  const text = "x".repeat(512 * 1024);
  const edited = { ...undone, page: { ...undone.page, outcome: { ...undone.page.outcome, damage: text } } };
  const redone = reconcileSave(edited, authority({ [A]: record("applied", 3) }));
  assert.ok(redone.reopen?.redoHeld?.outcome.damage === text, "oversized edits stay in memory");
  const back = reconcileSave(redone, authority({ [A]: record("undone", 4) }));
  assert.equal(back.page.outcome.damage, "2d6 fire");
  assert.ok(resumeSaveEdits(back, authority({ [A]: record("undone", 4) })).page.outcome.damage === text, "resuming restores oversized edits");
});

test("receipt-before-view stays checking, status-before-receipt can reopen, and late A traffic cannot change B", () => {
  const sent = start();
  const receipt = { plan: A, state: "committed" as const, seq: 20 };
  const waiting = reconcileSave({ ...sent, reopen: { ...sent.reopen!, receipt } }, authority({}, 19));
  assert.equal(waiting.reopen?.check, "checking");
  const missing = reconcileSave(waiting, authority({}, 20));
  assert.equal(missing.reopen?.check, "unavailable");
  const undone = reconcileSave(sent, authority({ [A]: record("undone", 2) }));
  const next = prepareSave({ ...undone, page: setDc(undone.page, 18) }, plan(B), authority({ [A]: record("undone", 2) }));
  assert.equal(next.send.length, 1);
  const inFlight = reconcileSave(next, authority({ [A]: record("undone", 2) }));
  assert.equal(inFlight.page.phase, "applying");
  const appliedB = reconcileSave(inFlight, authority({ [A]: record("applied", 3, B) }));
  const delayed = reconcileSave({ ...appliedB, reopen: { ...appliedB.reopen!, receipt } }, authority({ [A]: record("undone", 2) }));
  assert.equal(delayed.page.phase, "applied");
  assert.equal(delayed.reopen?.tracking?.plan, B);
  const undoB = reconcileSave(appliedB, authority({ [A]: record("undone", 4, B) }));
  assert.equal(undoB.page.dc, 18);
});

test("missing, mismatched, offline, and missing checkpoint never authorize edits", () => {
  const sent = start();
  const applied = reconcileSave(sent, authority({ [A]: record("applied", 1) }));
  for (const context of [authority(), authority({ [A]: { ...record("undone", 2), memberId: "other" } }), authority({ [A]: record("undone", 2, B) }), authority({ [A]: record("undone", 2) }, 10, false)]) {
    const result = reconcileSave(applied, context);
    assert.notEqual(result.reopen?.check, "undone");
    assert.equal(prepareSave(result, plan(B), context).send.length, 0);
  }
  const missing = reconcileSave({ ...applied, reopen: { ...applied.reopen!, beforeApply: undefined } }, authority({ [A]: record("undone", 2) }));
  assert.equal(missing.reopen?.check, "unavailable");
  assert.equal(missing.reopen?.notice, OUTCOME_UNAVAILABLE);
  const legacy = reconcileSave({ page: { ...page(), phase: "applied" as const, apply: "taken" as const }, reopen: null }, authority());
  assert.equal(legacy.reopen?.check, "unavailable");
});

test("No save retains its editable setup phase and refusals require covering authority before a fresh first identity", () => {
  const initial = { ...page(), phase: "setup" as const, test: { kind: "none" as const } };
  const sent = prepareSave({ page: initial, reopen: null }, plan(), authority());
  assert.equal(reconcileSave(sent, authority({ [A]: record("undone", 2) })).page.phase, "setup");
  const refused = { ...sent, reopen: { ...sent.reopen!, receipt: { plan: A, state: "refused" as const, seq: 20, says: "Refused" } } };
  assert.equal(prepareSave(reconcileSave(refused, authority({}, 19)), plan(B), authority({}, 19)).send.length, 0);
  const free = reconcileSave(refused, authority({}, 20));
  assert.equal(free.reopen?.tracking, undefined);
  assert.equal(free.page.apply, "refused");
  assert.equal(prepareSave(free, plan(B), authority({}, 20)).reopen?.tracking?.id, B);
});

test("reconciliation preserves invariants over deterministic repeated delayed events", () => {
  for (let seed = 1; seed <= 100; seed++) {
    let n = seed;
    const random = () => ((n = Math.imul(n, 1664525) + 1013904223 >>> 0) / 2 ** 32);
    let current = start();
    let revision = 0;
    for (let i = 0; i < 80; i++) {
      revision += random() > .4 ? 1 : 0;
      const observed = Math.max(1, revision - (random() > .7 ? 2 : 0));
      const ready = random() > .15;
      const context = authority({ [A]: record(observed % 2 ? "applied" : "undone", observed) }, 100, ready);
      const before = current.reopen?.tracking?.revision ?? 0;
      const result = reconcileSave(current, context);
      assert.ok((result.reopen?.tracking?.revision ?? 0) >= before);
      if (result.reopen?.check === "undone") assert.ok(ready && observed >= before && observed % 2 === 0);
      assert.equal("send" in result, false);
      current = { ...result, send: [] };
    }
  }
});

test("a refused replacement preserves the previous checkpoint for a later Redo", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  const replacement = prepareSave({ ...undone, page: setDc(undone.page, 19) }, plan(B), authority({ [A]: record("undone", 2) }));
  const refused = reconcileSave({ ...replacement, reopen: { ...replacement.reopen!, receipt: { plan: B, state: "refused", seq: 10, says: "Changed meanwhile" } } }, authority({ [A]: record("undone", 2) }));
  assert.equal(refused.page.dc, 19);
  assert.equal(refused.reopen?.beforeApply?.plan, A);
  assert.equal(refused.reopen?.beforeApply?.choices.dc, 15);
  const redone = reconcileSave(refused, authority({ [A]: record("applied", 3) }));
  const back = reconcileSave(redone, authority({ [A]: record("undone", 4) }));
  assert.equal(back.page.dc, 15);
  assert.equal(back.reopen?.redoHeld?.dc, 19);
});

test("Redo racing a refused replacement relocks A and keeps B's edits for the next Undo", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  const replacement = prepareSave({ ...undone, page: setDc(undone.page, 19) }, plan(B), authority({ [A]: record("undone", 2) }));
  const refused = { ...replacement, reopen: { ...replacement.reopen!, receipt: { plan: B, state: "refused" as const, seq: 10, says: "Changed meanwhile" } } };
  const redone = reconcileSave(refused, authority({ [A]: record("applied", 3) }));
  assert.equal(redone.reopen?.check, "applied");
  assert.equal(redone.reopen?.beforeApply?.plan, A);
  assert.equal(redone.reopen?.redoHeld?.dc, 19);
  const back = reconcileSave(redone, authority({ [A]: record("undone", 4) }));
  assert.equal(back.page.dc, 15);
  assert.equal(resumeSaveEdits(back, authority({ [A]: record("undone", 4) })).page.dc, 19);
  const alreadyUndone = reconcileSave(refused, authority({ [A]: record("undone", 4) }));
  assert.equal(alreadyUndone.page.dc, 15);
  assert.equal(alreadyUndone.reopen?.redoHeld?.dc, 19);
});

test("pending, invalid checkpoints and an unavailable scene cannot send closes or Apply", () => {
  for (const mutate of [
    (p: Page) => { p.requests[0]!.state = "sending"; },
    (p: Page) => { p.damage = { tag: "pending", state: "sending" }; },
    (p: Page) => { p.states["token:t1"]!.typed = NaN; },
  ]) {
    const p = page(); mutate(p);
    assert.deepEqual(prepareSave({ page: p, reopen: null }, plan(), authority()).send, []);
  }
  assert.deepEqual(prepareSave({ page: page(), reopen: null }, plan(), { ...authority(), sceneAvailable: false }).send, []);
});

test("the final Close the ask has no reopen status or lifecycle proof", () => {
  const closed: Page = { ...page(), phase: "applied", apply: "taken", cast: { ask: { id: "ask", rev: 1, by: "player", caster: "caster", sceneId: "s1", spell: "Hold Person", targets: ["t1"], at: "2026-10-31T00:00:00.000Z" }, who: "Caster", closing: "rolled" } };
  const result = reconcileSave({ page: closed, reopen: { check: "checking" } }, authority());
  assert.equal(result.page.phase, "applied");
  assert.equal(result.reopen?.check, null);
  assert.equal(result.reopen?.tracking, undefined);
});

test("Redo with no edits since Undo holds nothing to resume, and keeps edits an earlier Redo set aside", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  const redone = reconcileSave(undone, authority({ [A]: record("applied", 3) }));
  assert.equal(redone.reopen?.notice, OUTCOME_RESTORED);
  assert.equal(redone.reopen?.redoHeld, undefined, "a page as Undo left it has no edits for Resume your edits");
  const back = reconcileSave(redone, authority({ [A]: record("undone", 4) }));
  assert.equal(back.reopen?.redoHeld, undefined);
  const edited = reconcileSave({ ...back, page: setDc(back.page, 19) }, authority({ [A]: record("applied", 5) }));
  assert.equal(edited.reopen?.redoHeld?.dc, 19);
  const untouched = reconcileSave(reconcileSave(edited, authority({ [A]: record("undone", 6) })), authority({ [A]: record("applied", 7) }));
  assert.equal(untouched.reopen?.redoHeld?.dc, 19, "a Redo with nothing new keeps what an earlier Redo set aside");
  const last = reconcileSave(untouched, authority({ [A]: record("undone", 8) }));
  assert.equal(resumeSaveEdits(last, authority({ [A]: record("undone", 8) })).page.dc, 19);
});

test("an undone record past its retention reads unavailable before the server prunes it, and an Apply refused for it stays locked", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  assert.equal(undone.reopen?.check, "undone");
  const day = Date.parse("2026-10-31T00:00:00.000Z") + 24 * 60 * 60 * 1000;
  const expired = reconcileSave(undone, { ...authority({ [A]: record("undone", 2) }), now: day });
  assert.equal(expired.reopen?.check, "unavailable");
  assert.equal(expired.reopen?.notice, OUTCOME_UNAVAILABLE);
  assert.equal(reconcileSave(undone, { ...authority({ [A]: record("undone", 2) }), now: day - 1 }).reopen?.check, "undone");
  // A device whose clock is behind still learns of the expiry from the server's refusal, and does not go back to editable.
  const again = prepareSave({ ...undone, page: setDc(undone.page, 18) }, plan(B), authority({ [A]: record("undone", 2) }));
  const refused = reconcileSave({ ...again, reopen: { ...again.reopen!, receipt: { plan: B, state: "refused", seq: 10, says: OUTCOME_UNAVAILABLE } } }, authority({ [A]: record("undone", 2) }));
  assert.equal(refused.reopen?.check, "unavailable");
  assert.equal(refused.page.phase, "applying");
});

test("a final Close the ask after Undo is its own step: pending, closed and refused, apart from the outcome it reopened from", () => {
  const undone = reconcileSave(start(), authority({ [A]: record("undone", 2) }));
  const asked: Page = { ...setDc(undone.page, 19), cast: { ask: castAsk("ask"), who: "Thorn" } };
  const closing = closeTheAsk(asked, {});
  assert.ok(closing.send.some(command => command.kind === "op" && command.op.t === "cast.close"));
  const sent = reconcileSave({ ...undone, page: closing.page }, authority({ [A]: record("undone", 2) }));
  assert.equal(sent.page.phase, "applying");
  assert.equal(sent.page.cast?.closing, "rolled");
  assert.equal(sent.page.dc, 19, "the close keeps the page as the DM left it");
  const closed = reconcileSave({ ...sent, page: closeSettled(sent.page, { state: "taken" }) }, authority({ [A]: record("undone", 2) }));
  assert.equal(closed.page.phase, "applied");
  assert.equal(closed.page.apply, "taken");
  assert.equal(closed.page.dc, 19);
  assert.equal(castSeen(closed.page, { present: false, end: "done" }).cast?.blocked, undefined, "its own close never reads as resolved elsewhere");
  const back = reconcileSave({ ...sent, page: closeSettled(sent.page, { state: "refused", says: "The ask changed." }) }, authority({ [A]: record("undone", 2) }));
  assert.equal(back.page.phase, "rolled");
  assert.equal(back.page.dc, 19);
  assert.equal(back.page.applySays, "The ask changed.");
  assert.equal(back.reopen?.check, "undone");
});

test("a page reopened on an ask made on a floor keeps its mark through a reload (FLRBUILD-PRIV-05)", () => {
  const asked = { ...start(), page: { ...start().page, cast: { ask: { ...castAsk("ask"), onFloor: true as const }, who: "Thorn" } } };
  assert.equal(sessionOfDraft(saveDraftSchema.parse(draftOf(asked))).page.cast?.ask.onFloor, true);
});

describe("Outcome restored once no Play step for it remains (LP27-A-GS-2, D-261101-051)", () => {
  const E1 = "epoch-before-restart";
  const E2 = "epoch-after-restart";
  const withHistory = (ledger: SaveOutcomeLedger, history?: SaveHistory) => ({ ...authority(ledger), ...(history ? { history } : {}) });
  const restoredIn = (history?: SaveHistory) => {
    const undone = reconcileSave(reconcileSave(start(), withHistory({ [A]: record("applied", 1) }, history)), withHistory({ [A]: record("undone", 2) }, history));
    return reconcileSave(undone, withHistory({ [A]: record("applied", 3) }, history));
  };

  test("a Redo's restored page keeps the history epoch its step lives in, and points at Undo while Undo can reach it", () => {
    const redone = restoredIn({ epoch: E1, undoSteps: 1 });
    assert.equal(redone.reopen?.notice, OUTCOME_RESTORED);
    assert.equal(redone.reopen?.observed?.epoch, E1);
    assert.equal(noticeWords(redone.reopen, { epoch: E1, undoSteps: 1 }), OUTCOME_RESTORED);
    assert.equal(noticeWords(redone.reopen, { epoch: E1, undoSteps: 4 }), OUTCOME_RESTORED, "later steps bury it, and Undo still reaches it");
    assert.equal(noticeWords(redone.reopen, undefined), OUTCOME_RESTORED, "with no summary yet the notice stands");
  });

  test("after a restart cleared Undo the page says it is applied, also once new steps fill the new history", () => {
    const redone = restoredIn({ epoch: E1, undoSteps: 1 });
    assert.equal(noticeWords(redone.reopen, { epoch: E2, undoSteps: 0 }), OUTCOME_APPLIED);
    assert.equal(noticeWords(redone.reopen, { epoch: E2, undoSteps: 3 }), OUTCOME_APPLIED, "steps made since the restart are not this outcome's");
    // The restart's summary reaches reconciliation too, which keeps the epoch the step lived in.
    const after = reconcileSave(redone, withHistory({ [A]: record("applied", 3) }, { epoch: E2, undoSteps: 0 }));
    assert.equal(after.reopen?.observed?.epoch, E1);
    assert.equal(noticeWords(after.reopen, { epoch: E2, undoSteps: 2 }), OUTCOME_APPLIED);
  });

  test("an empty Undo says it is applied in any epoch", () => {
    assert.equal(noticeWords(restoredIn({ epoch: E1, undoSteps: 1 }).reopen, { epoch: E1, undoSteps: 0 }), OUTCOME_APPLIED);
    assert.equal(noticeWords(restoredIn().reopen, { epoch: E1, undoSteps: 0 }), OUTCOME_APPLIED, "with no epoch known");
  });

  test("a page restored before the summary came takes its epoch once it does, once, and keeps it through a reload", () => {
    const redone = restoredIn();
    assert.equal(redone.reopen?.observed?.restored, true);
    assert.equal(redone.reopen?.observed?.epoch, undefined);
    const known = reconcileSave(redone, withHistory({ [A]: record("applied", 3) }, { epoch: E1, undoSteps: 1 }));
    assert.equal(known.reopen?.observed?.epoch, E1);
    assert.equal(known.reopen?.notice, OUTCOME_RESTORED);
    const again = reconcileSave(known, withHistory({ [A]: record("applied", 3) }, { epoch: E1, undoSteps: 1 }));
    assert.equal(again.reopen, known.reopen, "nothing new, so the same session and no draft write");
    // Reloaded after a restart: the draft keeps the epoch, and the new history's first step is not the outcome's.
    const reloaded = reconcileSave(sessionOfDraft(saveDraftSchema.parse(draftOf(known))), withHistory({ [A]: record("applied", 3) }, { epoch: E2, undoSteps: 1 }));
    assert.equal(reloaded.reopen?.observed?.epoch, E1);
    assert.equal(reloaded.reopen?.notice, OUTCOME_RESTORED);
    assert.equal(noticeWords(reloaded.reopen, { epoch: E2, undoSteps: 1 }), OUTCOME_APPLIED);
  });

  test("other notices read as they are, and a second Undo after it brings Outcome undone back", () => {
    const redone = restoredIn({ epoch: E1, undoSteps: 1 });
    const undone = reconcileSave(redone, withHistory({ [A]: record("undone", 4) }, { epoch: E1, undoSteps: 0 }));
    assert.equal(noticeWords(undone.reopen, { epoch: E2, undoSteps: 0 }), OUTCOME_UNDONE);
    assert.equal(undone.reopen?.observed?.epoch, undefined, "an undone outcome keeps no epoch");
    assert.equal(noticeWords({ check: "unavailable", notice: OUTCOME_UNAVAILABLE }, { epoch: E2, undoSteps: 0 }), OUTCOME_UNAVAILABLE);
  });
});

test("a saved page keeps a selection of every token a scene can hold with players' seats full, and no more", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `019a3df0-1000-7000-8000-${String(i).padStart(12, "0")}`);
  const withSelection = (tokenIds: string[]) => {
    const saved = start();
    return draftOf({ ...saved, page: { ...saved.page, source: { kind: "selection", tokenIds } } });
  };
  assert.equal(saveDraftSchema.safeParse(withSelection(many(HARD.groupSaveTokens))).success, true);
  assert.equal(saveDraftSchema.safeParse(withSelection(many(HARD.groupSaveTokens + 1))).success, false);
});

describe("a fall card's page names its creature, its riders and a settled character's other tokens (LP46A-FALL-1)", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `019a3df0-2000-7000-8000-${String(i).padStart(12, "0")}`);
  const fallPage = (tokenIds: string[], rows: string[] = tokenIds): Page => {
    const base = page();
    return {
      ...base,
      source: { kind: "fall", fallId: "12:1", tokenIds },
      rows: rows.map((tokenId) => ({ holder: `token:${tokenId}`, tokenId, target: { tokenId }, name: tokenId, ways: ["fails"], bonus: null, skip: false })),
      states: Object.fromEntries(rows.map((tokenId) => [`token:${tokenId}`, { way: "fails" as const }])),
      rolls: [],
      requests: [],
    };
  };
  const applies = (p: Page) => prepareSave({ page: p, reopen: null }, plan(), authority());

  test("a card with the most riders applies", () => {
    const sent = applies(fallPage(many(FALL_RIDERS_MOST + 1)));
    assert.equal(sent.error, undefined);
    assert.equal(sent.send.length > 0, true);
    assert.equal(saveDraftSchema.safeParse(draftOf(sent)).success, true);
  });

  test("a character that shows two tokens applies with its one row", () => {
    const [mount, first, second] = many(3) as [string, string, string];
    const sent = applies(fallPage([mount, first, second], [mount, first]));
    assert.equal(sent.error, undefined);
    assert.equal(sent.send.length > 0, true);
  });

  test("one over the most a card names is refused and kept from storage", () => {
    const over = fallPage(many(FALL_RIDERS_MOST + 2));
    const sent = applies(over);
    assert.deepEqual(sent.send, []);
    assert.match(sent.error ?? "", /could not be kept/u);
    const saved = start();
    assert.equal(saveDraftSchema.safeParse(draftOf({ ...saved, page: { ...saved.page, source: over.source } })).success, false);
  });
});
