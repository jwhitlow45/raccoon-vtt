import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTIC, GROUND, tower, UPPER, withOpening } from "#shared/floorLinksTestutil.ts";
import type { RoomState } from "#shared/model.ts";
import type { SaveOutcomeRecord } from "#shared/saveOutcomeContract.ts";
import { actor, castAsk, character, room, template, token } from "#shared/testutil.ts";
import type { DiceView } from "../creature.ts";
import { castSeen, followSelection, mark, newPage, setupRows, sourceIds, type Page, type Source } from "./chain.ts";
import { applyWaits, buildPlan, NAMED_GONE_WORDS, nobodyWords, OFF_FLOOR_WORDS } from "./plan.ts";
import { draftOf, prepareSave, reconcileSave, sessionOfDraft, startedOver, type SaveSession } from "./reopen.ts";
import { storedDraftSchema } from "./reopenContract.ts";
import { groupRows } from "./rows.ts";
import { pageSource } from "./start.ts";

/*
 * Start over after an Undo: a save of the DM's own picks is the way to
 * other creatures and follows the map's selection again. One whose
 * creatures came from an area, a player's ask, a trap or a fall keeps those
 * its Apply named, whatever is selected on the map.
 */

const FIRST = "019a3df0-1000-7000-8000-000000000001";
const SECOND = "019a3df0-1000-7000-8000-000000000002";
const ROOM = room({
  characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }), vex: character("vex", { name: "Vex", ownerIds: ["p2"] }) },
  tokens: {
    ...Object.fromEntries(["g1", "g2", "dragon", "other"].map((id) => [id, token(id, { name: id, actor: { inline: actor() } })])),
    bree: token("bree", { kind: "pc", name: "Bree", ownerIds: ["p1"], actor: { ref: "bree" } }),
  },
});
const dice = (view: RoomState): DiceView => ({ you: { memberId: "dm1", role: "dm" }, view, srd: { monsters: [], rolls: {} } });
const HIT = ["bree", "g1", "g2"];

/** The page's rows as it draws them in setup, with these tokens selected on the map and the area catching these now. */
const listed = (page: Page, selected: string[], opts: { view?: RoomState; caught?: string[] } = {}) => {
  const followed = followSelection(page, selected);
  return setupRows(dice(opts.view ?? ROOM), followed, sourceIds(followed.source, selected, () => opts.caught ?? HIT), new Map()).map((row) => row.tokenId).sort();
};

const at = (state: SaveOutcomeRecord["state"], revision: number, plan: string) => ({
  ready: true, seq: 100, memberId: "dm1", sceneAvailable: true, rolls: {},
  ledger: { [FIRST]: { memberId: "dm1", plan, revision, state, firstAppliedAt: "2026-12-26T00:00:00.000Z", seq: revision } },
});
/** Rolls the page and applies it to all its creatures. */
function applied(page: Page, id = FIRST): SaveSession {
  const rows = setupRows(dice(ROOM), page, sourceIds(page.source, [], () => HIT), new Map());
  const rolled: Page = { ...page, rows, phase: page.test.kind === "none" ? "setup" : "rolled", states: Object.fromEntries(rows.map((row) => [row.holder, { way: "type" as const, typed: 4 }])) };
  const sent = prepareSave({ page: rolled, reopen: null }, { t: "actor.outcome", plan: id, targets: rows.map((row) => ({ target: row.target, amount: 3 })) }, { ...at("applied", 1, id), ledger: {} });
  assert.equal(sent.error, undefined);
  const record = at("applied", 1, id);
  return reconcileSave(sent, { ...record, ledger: { [id]: record.ledger[FIRST]! } });
}
const step = (session: SaveSession, state: SaveOutcomeRecord["state"], revision: number) => reconcileSave(session, at(state, revision, FIRST));
const undone = (page: Page) => step(applied(page), "undone", 2);
const reloaded = (session: SaveSession) => sessionOfDraft(storedDraftSchema.parse(JSON.parse(JSON.stringify(draftOf(session)))));

const page = (source: Source, over: Partial<Parameters<typeof newPage>[0]> = {}) =>
  newPage({ id: "p", sceneId: "s1", source, test: { kind: "save", ability: "dex" }, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "3 fire" }, ...over });
const ask = { ask: castAsk("ask1"), who: "Bree" };
const NAMED: Record<string, Page> = {
  "an area": page({ kind: "area", templateId: "a1" }),
  "an area with no save": page({ kind: "area", templateId: "a1" }, { test: { kind: "none" } }),
  "a player's spell area": page({ kind: "area", templateId: "a1" }, { cast: ask }),
  "a player's targets": page({ kind: "selection", tokenIds: HIT }, { cast: { ...ask, ask: castAsk("ask1", { area: undefined, targets: HIT }) } }),
  "a player's targets, the ask withdrawn": castSeen(page({ kind: "selection", tokenIds: HIT }, { cast: { ...ask, ask: castAsk("ask1", { area: undefined, targets: HIT }) } }), { present: false, end: "withdrawn" }),
  "a trap that names whom it hit": page({ kind: "trap", trapId: "pit", due: "20:0", tokenIds: HIT }),
  "a fall": page({ kind: "fall", fallId: "120:0", tokenIds: HIT }),
};

describe("Start over keeps the creatures an Apply named", () => {
  for (const [from, first] of Object.entries(NAMED)) {
    test(`${from}: whatever is selected on the map, and whom an area catches now`, () => {
      const back = undone(first);
      const over = startedOver(back.page, "p2");
      assert.equal(over.phase, "setup");
      assert.deepEqual(over.states, {});
      for (const selected of [[], ["other"], ["g1"], ["dragon", "other"]]) assert.deepEqual(listed(over, selected, { caught: ["other"] }), HIT, `with ${selected.join() || "nothing"} selected`);
      // A reload at any point between, and a Redo with its Undo, end the same.
      assert.deepEqual(listed(startedOver(reloaded(back).page, "p2"), ["other"]), HIT);
      assert.deepEqual(listed(reloaded({ page: over, reopen: null }).page, ["other"]), HIT);
      const twice = step(step(reloaded(back), "applied", 3), "undone", 4);
      assert.deepEqual(startedOver(twice.page, "p2"), over);
      // So does an Apply whose record the server no longer holds, which was never undone here.
      assert.deepEqual(listed(startedOver(applied(first).page, "p2"), ["other"], { caught: ["other"] }), HIT);
    });

    test(`${from}: a second Apply, its Undo and another Start over still name them`, () => {
      const over = startedOver(undone(first).page, "p2");
      const again = applied(over, SECOND);
      assert.deepEqual(again.page.rows.map((row) => row.tokenId).sort(), HIT);
      const record = at("undone", 2, SECOND);
      const back = reconcileSave(again, { ...record, ledger: { [SECOND]: record.ledger[FIRST]! } });
      assert.equal(back.reopen?.check, "undone");
      assert.deepEqual(listed(startedOver(back.page, "p3"), ["other"], { caught: ["other"] }), HIT);
    });

    test(`${from}: a token that stands for another creature by then is left out, and is back once it is the same one`, () => {
      const over = startedOver(undone(first).page, "p2");
      const view = structuredClone(ROOM);
      view.tokens.bree!.actor = { ref: "vex" };
      assert.deepEqual(listed(over, ["other"], { view }), ["g1", "g2"]);
      assert.deepEqual(listed(over, ["other"]), HIT);
      delete view.tokens.g1;
      assert.deepEqual(listed(over, [], { view }), ["g2"], "one that left the scene has no row");
    });
  }

  test("a trap's and a fall's own source stays, so its next Apply settles the same springing or card", () => {
    for (const from of ["a trap that names whom it hit", "a fall"]) assert.deepEqual(startedOver(undone(NAMED[from]!).page, "p2").source, NAMED[from]!.source);
  });
});

describe("Start over follows the DM's own picks", () => {
  const PICKED: Record<string, Page> = {
    "a save set up from the selection": page({ kind: "selection", tokenIds: HIT, live: true }),
    "a quick tap": page({ kind: "selection", tokenIds: HIT }),
    "a trap that counts whom it hit and names nobody": page({ kind: "trap", trapId: "pit", due: "20:0", tokenIds: HIT, live: true }),
  };
  for (const [from, first] of Object.entries(PICKED)) {
    test(`${from}: the creatures its Apply named while nothing is selected, then those selected`, () => {
      for (const back of [undone(first), reloaded(undone(first))]) {
        const over = startedOver(back.page, "p2");
        assert.equal(over.named, undefined);
        assert.deepEqual(listed(over, []), HIT);
        assert.deepEqual(listed(over, ["other"]), ["other"]);
        assert.deepEqual(listed(over, ["g1", "other"]), ["g1", "other"]);
      }
    });
  }

  test("a save action's never takes in the creature acting", () => {
    const over = startedOver(undone(page({ kind: "selection", tokenIds: HIT, live: true, except: "dragon" })).page, "p2");
    assert.deepEqual(listed(over, ["dragon"]), [], "selected alone, to look at it");
    assert.deepEqual(listed(over, ["dragon", "g1"]), ["g1"]);
  });
});

test("Start over keeps the test, the DC, the outcome and the choice for all, and lets go of an ask that is closed for good", () => {
  const back = undone(page({ kind: "area", templateId: "a1" }, { monstersRoll: "type", cast: ask, spell: true })).page;
  const over = startedOver(back, "p2");
  assert.deepEqual([over.id, over.test, over.dc, over.outcome, over.spell, over.monstersRoll, over.cast], ["p2", back.test, 13, back.outcome, true, "type", ask]);
  assert.deepEqual([over.rolls, over.requests, over.damage, over.plan, over.apply], [[], [], null, null, "idle"]);
  assert.equal(startedOver({ ...back, cast: { ...ask, blocked: "Resolved on another device." } }, "p2").cast, undefined);
});

/*
 * An area's save reaches its area's floor and those an opening joined to
 * it, after an Undo and a Start over as before its Apply. Three goblins
 * under a fireball upstairs: two on its floor and one below.
 */
describe("a reopened area's save reaches its own floors alone (SP-12)", () => {
  const AMOUNTS = [{ amount: 28, type: "fire" as const }];
  const IDS = { plan: FIRST, newId: () => SECOND };
  const goblin = (id: string, sceneId: string) => token(id, { kind: "monster", name: id, sceneId, actor: { inline: actor({ hp: { cur: 60, max: 60, temp: 0 } }) } });
  const house = (opening: boolean): RoomState => {
    const view = tower({ tokens: { near: goblin("near", UPPER), mover: goblin("mover", UPPER), below: goblin("below", GROUND) }, templates: { a1: template("a1", { sceneId: UPPER }) }, openFloors: { [UPPER]: { sceneId: UPPER, rev: 1 } } });
    return opening ? withOpening(view) : view;
  };
  const moved = (view: RoomState, id: string, sceneId: string): RoomState => ({ ...view, tokens: { ...view.tokens, [id]: { ...view.tokens[id]!, sceneId } } });
  const caughtBy = (opening: boolean) => (opening ? ["below", "mover", "near"] : ["mover", "near"]);
  const start = (opening: boolean) => newPage({ id: "p", sceneId: UPPER, source: pageSource({ kind: "area", templateId: "a1" }, house(opening), UPPER), test: { kind: "save", ability: "dex" }, dc: 15, secret: true, spell: true, switches: { dcShown: true, resultShown: true }, outcome: { damage: "28 fire" } });
  /** The page rolled over what it lists, everyone failed. */
  const rolled = (page: Page, view: RoomState, ids: string[]): Page => {
    const rows = page.named ? setupRows(dice(view), page, ids, new Map()) : groupRows(dice(view), ids, page.test, page.spell, new Map());
    return rows.reduce<Page>((p, row) => mark(p, row.holder, "fail"), { ...page, rows, phase: "rolled" });
  };
  const hit = (page: Page, view: RoomState) => (buildPlan(page, dice(view), AMOUNTS, IDS)?.targets ?? []).map(({ target }) => ("tokenId" in target ? target.tokenId : target.characterId)).sort();
  /** An Apply of the page as the view stands, and its Undo. */
  const appliedAndUndone = (page: Page, view: RoomState): SaveSession => {
    const sent = prepareSave({ page, reopen: null }, buildPlan(page, dice(view), AMOUNTS, IDS)!, { ...at("applied", 1, FIRST), ledger: {} });
    assert.equal(sent.error, undefined);
    return step(step(sent, "applied", 1), "undone", 2);
  };

  for (const opening of [false, true]) {
    test(`${opening ? "with a floor joined by an opening" : "on one floor"}: the creature its Apply left out stays left out, until it is back`, () => {
      const away = moved(house(opening), "mover", ATTIC);
      const first = rolled(start(opening), house(opening), caughtBy(opening));
      const kept = caughtBy(opening).filter((id) => id !== "mover");
      assert.deepEqual(hit(first, away), kept, "the first Apply");
      const back = appliedAndUndone(first, away);
      const redone = step(step(reloaded(back), "applied", 3), "undone", 4);
      for (const [when, { page }] of Object.entries({ "after its Undo": back, "after a reload": reloaded(back), "after a Redo and its Undo": redone })) {
        assert.equal(page.rows.length, caughtBy(opening).length, "every row stays on the page");
        assert.deepEqual(hit(page, away), kept, when);
        assert.deepEqual(hit(page, house(opening)), caughtBy(opening), `${when}, once it is back`);
        const over = startedOver(page, "p2");
        for (const again of [over, reloaded({ page: over, reopen: null }).page]) {
          const listedNow = (view: RoomState) => setupRows(dice(view), again, sourceIds(again.source, ["other"], () => ["other"]), new Map()).map((row) => row.tokenId).sort();
          assert.deepEqual(listedNow(away), kept, `${when} and a Start over, it makes no save`);
          assert.deepEqual(listedNow(house(opening)), caughtBy(opening));
          // It leaves only once the saves are rolled.
          assert.deepEqual(hit(rolled(again, house(opening), caughtBy(opening)), away), kept);
        }
      }
    });
  }

  test("a page whose creatures all left its floors says so, reopened and started over", () => {
    const first = rolled(start(false), house(false), caughtBy(false));
    const gone = caughtBy(false).reduce((view, id) => moved(view, id, ATTIC), house(false));
    const { page } = appliedAndUndone(first, house(false));
    assert.equal(applyWaits(page, dice(gone), AMOUNTS), OFF_FLOOR_WORDS);
    assert.equal(buildPlan(page, dice(gone), AMOUNTS, IDS), null);
    const over = startedOver(page, "p2");
    assert.deepEqual(setupRows(dice(gone), over, sourceIds(over.source, []), new Map()), []);
    assert.equal(nobodyWords(over, dice(gone)), OFF_FLOOR_WORDS);
    assert.equal(nobodyWords(over, dice({ ...gone, tokens: {} })), NAMED_GONE_WORDS);
    assert.match(nobodyWords(start(false), dice(gone)), /^Select the creatures/);
  });

  test("a save kept before its area was, with the creatures alone, reaches every floor of the scene as it did", () => {
    const first = rolled(start(false), house(false), caughtBy(false));
    const old: Page = { ...first, source: { kind: "selection", tokenIds: caughtBy(false) }, named: first.rows.map((row) => row.holder) };
    const read = reloaded({ page: old, reopen: null }).page;
    assert.deepEqual(hit(read, moved(house(false), "mover", ATTIC)), ["mover", "near"]);
  });
});
