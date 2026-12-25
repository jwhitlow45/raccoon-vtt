import "../../../components/testing/register.ts";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry, PcStats, RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, character, DM, room, scene, token } from "#shared/testutil.ts";
import type { NamedRoll } from "#shared/dice/bonus.ts";
import { theme } from "../../../lib/theme.ts";
import type { DiceView } from "../creature.ts";
import { diceFoldsSlot, severalKey } from "../diceFolds.ts";
import { receiptsSlot } from "../useReceipt.ts";

/*
 * Several selected creatures in the dice pass (docs/design/design-v1-dice-pass.md
 * 5.3): the card with their pictures and names, the groups under it, the
 * cells that say once what their label says, and a shared attack's state
 * kept in a slot by the attack's name, so a fold that unmounts its row, or
 * a selection that changes while the attack stays shared, keeps the hits.
 */

let menuSources: { name: string; source: string }[] = [];
(globalThis as Record<symbol, unknown>)[Symbol.for("group-options-sources")] = (options: { name: string; source: string }) => menuSources.push(options);
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith("/dice/useRollModeMenu.tsx")) return result;
  return { ...result, source: String(result.source).replace(/(function useRollModeMenu\(options\) \{)/, '$1\nglobalThis[Symbol.for("group-options-sources")](options);') };
} });

const panelModule = await import("../useDicePanel.ts");
const saveStoreModule = await import("./store.ts");
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { optionSlot } = await import("../optionState.ts");
const { attackPanelRolls, attackSummary, GroupOptions, keepShared, NO_ATTACK, patchShared, sharedAttackNote, sharedAttacksOf, sharedAttacksSlot, unsentAc, watchSelection, watchShared } = await import("./GroupOptions.tsx");

const STATS: PcStats = {
  abilities: { str: 10, dex: 18, con: 12, int: 10, wis: 12, cha: 10 },
  saves: ["dex"],
  skills: {},
  adjust: {},
  defenses: {},
  rolls: [
    { id: "r1", name: "Rapier", kind: "weapon", ability: "dex", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", mod: true, type: "piercing" }] },
    { id: "r2", name: "Dagger", kind: "weapon", ability: "dex", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d4", mod: true, type: "piercing" }] },
  ],
};

/** Three characters with a Rapier each, on tokens ta, tb and tc. */
function table(): RoomState {
  const state = room();
  for (const [id, name, owner] of [["a", "Thorn", "p1"], ["b", "Bree", "p2"], ["c", "Vex", "p1"]] as const) {
    state.characters[id] = { ...character(id, { name, ownerIds: [owner], level: 5 }), stats: STATS };
    state.tokens[`t${id}`] = token(`t${id}`, { kind: "pc", name, ownerIds: [owner], actor: { ref: id } });
  }
  return state;
}

const TAG = "tag-rapier";

/** The DM's view, the Rapier's two attacks landed against AC 12 at 15 and 20 (by default), and a scope to render in. */
function setup(faces: readonly [number, number] = [8, 13]) {
  const view = projectState(table(), DM, { sceneId: "s1" }) as unknown as RoomState;
  const dice: DiceView = { you: DM, view, srd: { monsters: null, rolls: null } };
  const shared = sharedAttacksOf(dice, [{ tokenId: "ta" }, { tokenId: "tb" }]);
  const log: LogEntry[] = [
    {
      id: "7:0",
      at: "2026-10-23T20:00:00.000Z",
      kind: "event",
      data: {
        type: "dice",
        tag: TAG,
        by: "dm1",
        to: "all",
        ac: 12,
        rolls: [
          { formula: "1d20+7", faces: [faces[0]], total: faces[0] + 7, label: "Rapier", tokenId: "ta" },
          { formula: "1d20+7", faces: [faces[1]], total: faces[1] + 7, label: "Rapier", tokenId: "tb" },
        ],
      },
    },
  ];
  const scope = new RoomScope();
  const tracker = scope.get(receiptsSlot);
  tracker.env = { lookup: async () => ({ parts: [] }), log: () => log };
  tracker.sending(TAG, 0);
  tracker.answer(TAG, 0, "taken");
  return { view: { ...view, log }, dice, shared, scope };
}

function render(s: ReturnType<typeof setup>, tokenIds: readonly string[]): string {
  const store = createStore(() => ({ view: s.view, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: tokenIds, multi: false } }));
  return renderToStaticMarkup(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1 } as never,
      ui: {} as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: s.scope, children: createElement(GroupOptions, { tokenIds }) }),
    }),
  );
}

/** The Rapier sent at Thorn and Bree against AC 12, as its tap leaves the slot. */
function sentAttack(s: ReturnType<typeof setup>): void {
  const rapier = s.shared.find((a) => a.name === "Rapier");
  assert.ok(rapier, "the two share the Rapier");
  const slot = s.scope.get(sharedAttacksSlot).store;
  slot.setState({ byName: { Rapier: { ac: 12, acSent: 12, sent: { tag: TAG, each: rapier.each, ac: 12 }, damageTag: null } } });
  // A server render reads a zustand store's first state.
  slot.getInitialState = slot.getState;
}

/** Each button's words, by its name. */
function cells(markup: string): Map<string, string> {
  return new Map([...markup.matchAll(/<button[^>]*aria-label="([^"]+)"[^>]*>(.*?)<\/button>/g)].map((m) => [m[1]!, m[2]!.replace(/<[^>]*>/g, "")]));
}

describe("several selected: the card and the groups (5.3)", () => {
  test("the card: their pictures, the count as its heading and their names as its line, then the DC and Set up a group save", () => {
    const markup = render(setup(), ["ta", "tb", "tc"]);
    assert.match(markup, /^<section aria-label="Group rolls"/, "the region the e2e suites find");
    assert.match(markup, /<div data-dice-card=""/);
    assert.match(markup, /<h3[^>]*>3 selected<\/h3>/);
    assert.match(markup, /<p data-kind-line=""[^>]*>Thorn, Bree, Vex<\/p>/);
    assert.equal([...markup.matchAll(/width:32px;height:32px/g)].length, 3, "three pictures at the several size");
    const card = markup.slice(markup.indexOf("data-dice-card"), markup.indexOf("data-panel-group"));
    assert.match(card, /aria-label="DC for the group"/);
    // Spanning the card, its words in the middle, so the card's rows keep one left edge.
    assert.match(card, /<button type="button" aria-label="Set up a group save"[^>]*style="display:flex;align-items:center;justify-content:center;/);
    assert.match(markup, /<button type="button" aria-label="DEX save for 3"[^>]*style="display:flex;align-items:center;justify-content:flex-start;/, "the groups' cells keep their words at the start");
  });

  test("under the card, the groups in order: Saves and checks, Skills, Shared attacks", () => {
    const markup = render(setup(), ["ta", "tb"]);
    const groups = [...markup.matchAll(/<span id="[^"]+"[^>]*>(Saves and checks|Skills|Shared attacks)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(groups, ["Saves and checks", "Skills", "Shared attacks"]);
    assert.ok(markup.indexOf("data-dice-card") < markup.indexOf("data-panel-group"));
  });

  test("a save's cell says DEX under the label Saves for 2, and keeps the whole name, DEX save for 2", () => {
    const markup = render(setup(), ["ta", "tb"]);
    const named = cells(markup);
    for (const a of ["STR", "DEX", "CON", "INT", "WIS", "CHA"]) {
      assert.equal(named.get(`${a} save for 2`), a);
      assert.equal(named.get(`${a} check for 2`), a);
    }
    const label = /<h4 id="([^"]+)" data-section-label="" style="([^"]*)">Saves for 2<\/h4>/.exec(markup);
    assert.ok(label, "the saves' label, an h4 under the group's h3");
    assert.match(label[2]!, new RegExp(`font-size:${theme.font.small}px;font-weight:${theme.weight.bold}`));
    assert.doesNotMatch(label[2]!, /text-transform/, "bold words, as every heading");
    assert.match(markup, new RegExp(`<div role="group" aria-labelledby="${label[1]}"`), "the grid named by its label");
    assert.match(markup, /<h4[^>]*>Checks for 2<\/h4>/);
  });

  test("one character's two tokens and two goblins read 3 in the card's labels and cell names", () => {
    const s = setup();
    const view = structuredClone(s.view);
    view.tokens.ta2 = token("ta2", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "a" } });
    for (const id of ["g1", "g2"]) view.tokens[id] = token(id, { name: "Goblin", actor: { inline: actor({}) } });
    const markup = render({ ...s, view }, ["ta", "ta2", "g1", "g2"]);
    const named = cells(markup);
    assert.equal(named.get("DEX save for 3"), "DEX");
    assert.equal(named.get("DEX save for 4"), undefined, "tokens are not counted");
    assert.match(markup, /<h4[^>]*>Saves for 3<\/h4>/);
    assert.match(markup, /<h4[^>]*>Checks for 3<\/h4>/);
  });

  test("the cells take a creature's option look: the control outline on the raised fill, a touch target tall", () => {
    const tag = /<button type="button" aria-label="DEX save for 2"[^>]*style="([^"]*)"/.exec(render(setup(), ["ta", "tb"]));
    assert.ok(tag);
    assert.ok(tag[1]!.includes(`border:1px solid ${theme.color.controlBorder}`));
    assert.ok(tag[1]!.includes(`background:${theme.color.surfaceRaised}`));
    assert.match(tag[1]!, new RegExp(`min-height:${theme.touch}px`));
  });

  test("Skills starts folded, so its cells are not drawn, and open its cells keep their names for 2", () => {
    const s = setup();
    assert.doesNotMatch(render(s, ["ta", "tb"]), /Athletics/);
    s.scope.get(diceFoldsSlot).tap(severalKey("skills"), true, false);
    const named = cells(render(s, ["ta", "tb"]));
    assert.equal(named.get("Athletics for 2"), "Athletics");
    assert.equal(named.get("Sleight of Hand for 2"), "Sleight of Hand");
  });

  test("folded, Saves and checks says its DC, or that there is none, and draws no cells", () => {
    const s = setup();
    s.scope.get(diceFoldsSlot).tap(severalKey("saves"), false, false);
    const markup = render(s, ["ta", "tb"]);
    assert.doesNotMatch(markup, /DEX save for 2/);
    assert.match(markup, />No DC<\/span>/);
  });

  test("a group with nothing in it is not drawn: two with no attack in common show no Shared attacks", () => {
    const s = setup();
    s.view.characters.b = { ...s.view.characters.b!, stats: { ...STATS, rolls: [] } };
    assert.doesNotMatch(render(s, ["ta", "tb"]), /Shared attacks/);
  });
});

describe("a shared attack's slot, by the attack's name (5.3)", () => {
  test("its hits and Roll damage come from the slot, so they draw on any render of the view", () => {
    const s = setup();
    sentAttack(s);
    const markup = render(s, ["ta", "tb"]);
    assert.match(markup, /15 hit, 20 hit/);
    assert.equal(cells(markup).get("Roll damage for 2 hits"), "Roll damage for 2 hits");
  });

  test("each attack reads its own name's state: the Dagger, never sent, shows no hits beside the Rapier's", () => {
    const s = setup();
    sentAttack(s);
    const markup = render(s, ["ta", "tb"]);
    assert.ok(cells(markup).has("Dagger for 2"), "both attacks are shared");
    assert.equal([...markup.matchAll(/data-roll-result-base=""[^>]*>15 hit, 20 hit/g)].length, 1);
    assert.equal([...markup.matchAll(/aria-label="Roll damage for 2 hits"/g)].length, 1);
    // Each row is its attack's own group, up to the next attack's group.
    const row = (name: string) => {
      const at = markup.indexOf(`role="group" aria-label="${name} for 2"`);
      assert.ok(at >= 0, `${name} has its own group`);
      const next = markup.indexOf('role="group" aria-label="', at + 1);
      return markup.slice(at, next < 0 ? undefined : next);
    };
    assert.match(row("Rapier"), /Roll damage for 2 hits/);
    assert.doesNotMatch(row("Dagger"), /Roll damage|hit/);
  });

  test("folded, the row unmounts and the group says the hits waiting, and reopened the hits and Roll damage are still there", () => {
    const s = setup();
    sentAttack(s);
    const folds = s.scope.get(diceFoldsSlot);
    folds.tap(severalKey("sharedAttacks"), false, false);
    const folded = render(s, ["ta", "tb"]);
    assert.doesNotMatch(folded, /Roll damage/);
    assert.doesNotMatch(folded, /Rapier for 2/);
    assert.match(folded, />(Dagger, Rapier: 2 hits|Rapier: 2 hits, Dagger)<\/span>/, "the folded line names the hits that wait for their damage");
    folds.tap(severalKey("sharedAttacks"), true, false);
    const open = render(s, ["ta", "tb"]);
    assert.match(open, /15 hit, 20 hit/);
    assert.equal(cells(open).get("Roll damage for 2 hits"), "Roll damage for 2 hits");
  });

  test("a selection that changes while the attack stays shared keeps its sent snapshot: the button counts three, the hits stay the two sent", () => {
    const s = setup();
    sentAttack(s);
    const markup = render(s, ["ta", "tb", "tc"]);
    const named = cells(markup);
    assert.equal(named.get("Rapier for 3"), "Rapier for 3");
    assert.match(markup, /15 hit, 20 hit/);
    assert.equal(named.get("Roll damage for 2 hits"), "Roll damage for 2 hits");
  });

  test("a selection that drops one sent and adds one not sent keeps the two sent, whose hits they are", () => {
    const s = setup();
    sentAttack(s);
    const markup = render(s, ["ta", "tc"]);
    assert.equal(cells(markup).get("Rapier for 2"), "Rapier for 2");
    assert.match(markup, /15 hit, 20 hit/);
    assert.equal(cells(markup).get("Roll damage for 2 hits"), "Roll damage for 2 hits");
  });

  test("a critical counts among the hits and a natural 1 misses, so one hit waits for its damage", () => {
    const s = setup([20, 1]);
    sentAttack(s);
    const markup = render(s, ["ta", "tb"]);
    assert.match(markup, /27 Critical Hit, 8 miss/);
    assert.equal(cells(markup).get("Roll damage for 1 hit"), "Roll damage for 1 hit");
    const state = s.scope.get(sharedAttacksSlot).store.getState().byName.Rapier!;
    assert.equal(attackSummary("Rapier", state, (tag) => s.scope.get(receiptsSlot).state(tag)), "Rapier: 1 hit");
  });

  /** The DM's room store over `state`, its selection as given, and the watch on it, the SRD never loaded. */
  function watched(state: RoomState, selectedIds: string[]) {
    const view = projectState(state, DM, { sceneId: "s1" }) as unknown as RoomState;
    const attacks = createStore(() => patchShared({ byName: {} }, "Rapier", { ac: 12 }));
    const room = createStore(() => ({ view, you: DM, local: { selectedIds } }));
    const stop = watchSelection(attacks, room as never, () => ({ monsters: null, rolls: null }));
    return { attacks, room, stop };
  }

  test("fewer than two selected clears every attack's state, drawn or not, and a selection of two or more keeps it", () => {
    const { attacks, room, stop } = watched(table(), ["ta", "tb"]);
    room.setState({ local: { selectedIds: ["ta", "tb", "tc"] } });
    assert.ok(attacks.getState().byName.Rapier, "three selected keep it");
    room.setState({ local: { selectedIds: ["ta", "tb"] } });
    assert.ok(attacks.getState().byName.Rapier, "two selected keep it");
    room.setState({ local: { selectedIds: ["ta"] } });
    assert.deepEqual(attacks.getState().byName, {}, "one selected clears it");
    attacks.setState(patchShared({ byName: {} }, "Rapier", { ac: 15 }));
    room.setState({ local: { selectedIds: [] } });
    assert.deepEqual(attacks.getState().byName, {}, "none selected clears it");
    stop();
    attacks.setState(patchShared({ byName: {} }, "Rapier", { ac: 15 }));
    room.setState({ local: { selectedIds: ["ta"] } });
    assert.ok(attacks.getState().byName.Rapier, "the watch ended");
  });

  test("a selection that stops sharing the attack drops its state, even while the view of several is away, and one sharing it all along keeps it", () => {
    // Dara and Eli carry a club, not a rapier. Fen carries a rapier and a dagger, Gil a rapier alone.
    const state = table();
    const CLUB: PcStats = { ...STATS, rolls: [{ id: "c1", name: "Club", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d4", mod: true, type: "bludgeoning" }] }] };
    const RAPIER: PcStats = { ...STATS, rolls: STATS.rolls.filter((r) => r.name === "Rapier") };
    for (const [id, name, stats] of [["d", "Dara", CLUB], ["e", "Eli", CLUB], ["f", "Fen", STATS], ["g", "Gil", RAPIER]] as const) {
      state.characters[id] = { ...character(id, { name, ownerIds: ["p1"], level: 5 }), stats };
      state.tokens[`t${id}`] = token(`t${id}`, { kind: "pc", name, ownerIds: ["p1"], actor: { ref: id } });
    }
    const through = watched(state, ["ta", "tb"]);
    through.room.setState({ local: { selectedIds: ["td", "te"] } });
    assert.deepEqual(through.attacks.getState().byName, {}, "Dara and Eli share no rapier");
    through.room.setState({ local: { selectedIds: ["tc", "tf"] } });
    assert.deepEqual(through.attacks.getState().byName, {}, "Vex and Fen's rapier starts afresh");
    through.stop();

    const along = watched(state, ["ta", "tb"]);
    along.room.setState({ local: { selectedIds: ["tc", "tf"] } });
    assert.ok(along.attacks.getState().byName.Rapier, "Vex and Fen share the rapier, so its state stays");
    along.stop();

    // A goblin's block waits for the SRD, so it alone says nothing of sharing yet, but a loaded block that lacks the attack drops it.
    state.tokens.gob = token("gob", { actor: { inline: { ...actor(), srdId: "goblin-warrior" } } });
    const waiting = watched(state, ["ta", "tb"]);
    waiting.room.setState({ local: { selectedIds: ["ta", "gob"] } });
    assert.ok(waiting.attacks.getState().byName.Rapier, "kept until the view of several reads the goblin's block");
    waiting.room.setState({ local: { selectedIds: ["td", "gob"] } });
    assert.deepEqual(waiting.attacks.getState().byName, {}, "Dara's loaded block has no rapier, whatever the goblin's holds");
    waiting.stop();

    // Two attacks kept: the one a loaded block lacks goes, and the one the loaded blocks hold waits on the goblin.
    const both = watched(state, ["ta", "tb"]);
    both.attacks.setState((a) => patchShared(a, "Dagger", { ac: 13 }));
    both.room.setState({ local: { selectedIds: ["ta", "gob", "tf"] } });
    assert.deepEqual(Object.keys(both.attacks.getState().byName), ["Rapier", "Dagger"], "Thorn and Fen hold both, and the goblin's block has yet to load");
    const rapierOnly = watched(state, ["ta", "tb"]);
    rapierOnly.attacks.setState((a) => patchShared(a, "Dagger", { ac: 13 }));
    rapierOnly.room.setState({ local: { selectedIds: ["ta", "gob", "tg"] } });
    assert.deepEqual(Object.keys(rapierOnly.attacks.getState().byName), ["Rapier"], "Gil has no dagger, so it goes while the rapier waits on the goblin");
    both.stop();
    rapierOnly.stop();
  });

  test("an AC typed for a shared attack holds the page's own reload with the Dice sheet closed, until an attack takes it, it is cleared, or its attacks go", () => {
    const attacks = createStore(() => ({ byName: {} }));
    const room = createStore(() => ({ view: null, you: DM as { memberId: string; role: "dm" | "player" }, local: { selectedIds: ["ta", "tb"] } }));
    const holds: unknown[] = [];
    const stop = watchShared(attacks, room as never, { holdReload: (_key, what) => void holds.push(what) }, () => ({ monsters: null, rolls: null }));
    const typed = () => attacks.setState((s) => patchShared(s, "Rapier", { ac: 15 }));
    const words = { until: "use or clear the AC you typed" };
    typed();
    attacks.setState((s) => patchShared(s, "Rapier", { acSent: 15 }));
    assert.deepEqual(holds.splice(0), [words, null], "an attack took it");
    attacks.setState((s) => patchShared(s, "Rapier", { ac: 16 }));
    attacks.setState((s) => patchShared(s, "Rapier", { ac: 15 }));
    assert.deepEqual(holds.splice(0), [words, null], "put back");
    attacks.setState((s) => patchShared(s, "Rapier", { ac: 17 }));
    room.setState({ local: { selectedIds: ["ta"] } });
    assert.deepEqual(holds.splice(0), [words, null], "the view of several went");
    room.setState({ local: { selectedIds: ["ta", "tb"] } });
    typed();
    room.setState({ you: { ...DM, role: "player" } });
    assert.deepEqual(holds.splice(0), [words, null], "a DM made a player has no such view");
    typed();
    stop();
    assert.deepEqual(holds.splice(0), [words, null], "and it goes with the room");
  });

  test("the slot's watch ends with its Room, and a Room used again after that watches anew", () => {
    let stopped = 0;
    const slot = sharedAttacksSlot.create();
    slot.stop = () => stopped++;
    sharedAttacksSlot.dispose?.(slot);
    assert.equal(stopped, 1);
    assert.equal(slot.stop, null);
  });

  test("an attack no longer shared drops its state, the others keep theirs, and with none to drop the state is the same object", () => {
    const one = patchShared({ byName: {} }, "Rapier", { ac: 12 });
    const two = patchShared(one, "Shortbow", { ac: 15 });
    assert.deepEqual(two.byName.Rapier, { ...NO_ATTACK, ac: 12 });
    assert.deepEqual(Object.keys(keepShared(two, ["Shortbow"]).byName), ["Shortbow"]);
    assert.deepEqual(keepShared(two, ["Shortbow"]).byName.Shortbow, two.byName.Shortbow);
    assert.equal(keepShared(two, ["Rapier", "Shortbow", "Dagger"]), two, "nothing to drop");
    assert.deepEqual(keepShared(two, []).byName, {});
  });

  test("one attack's change leaves the others as they were, and keeps its own other parts", () => {
    const s = patchShared(patchShared({ byName: {} }, "Rapier", { ac: 12, damageTag: "d1" }), "Shortbow", { ac: 15 });
    const next = patchShared(s, "Rapier", { ac: 14 });
    assert.equal(next.byName.Shortbow, s.byName.Shortbow);
    assert.deepEqual(next.byName.Rapier, { ...NO_ATTACK, ac: 14, damageTag: "d1" });
  });

  test("an AC typed since the last attack is unsaved until an attack sends it", () => {
    assert.equal(unsentAc(undefined), false);
    assert.equal(unsentAc(NO_ATTACK), false);
    assert.equal(unsentAc({ ...NO_ATTACK, ac: 12 }), true);
    assert.equal(unsentAc({ ...NO_ATTACK, ac: 12, acSent: 12 }), false);
    assert.equal(unsentAc({ ...NO_ATTACK, ac: null, acSent: 12 }), true, "a cleared AC is a change too");
  });

  test("the folded line: the name alone before an attack, after its damage, or with no hits, and the hits while they wait", () => {
    const s = setup();
    sentAttack(s);
    const state = s.scope.get(sharedAttacksSlot).store.getState().byName.Rapier!;
    const tracker = s.scope.get(receiptsSlot);
    const receipt = (tag: string) => tracker.state(tag);
    assert.equal(attackSummary("Rapier", undefined, receipt), "Rapier");
    assert.equal(attackSummary("Rapier", state, receipt), "Rapier: 2 hits");
    assert.equal(attackSummary("Rapier", { ...state, damageTag: "d1" }, receipt), "Rapier", "the damage rolled, nothing waits");
    assert.equal(attackSummary("Rapier", { ...state, sent: { ...state.sent!, ac: 16 } }, receipt), "Rapier: 1 hit", "judged by the AC it was sent with");
    assert.equal(attackSummary("Rapier", { ...state, sent: { ...state.sent!, ac: 25 } }, receipt), "Rapier");
    assert.equal(attackSummary("Rapier", { ...state, sent: { ...state.sent!, ac: null }, ac: 16 }, receipt), "Rapier: 1 hit", "with none sent, by the AC typed");
    assert.equal(attackSummary("Rapier", { ...state, sent: { ...state.sent!, tag: "not-yet" } }, () => ({ state: "sending" })), "Rapier", "no answer yet");
  });
});

test("one-roll group menus register actual server dice and leave ask-only openers alone", () => {
  const s = setup();
  const askOnly = render(s, ["ta", "tb"]);
  const setupButton = /<button[^>]*aria-label="Set up a group save"[^>]*>/.exec(askOnly)?.[0];
  assert.ok(setupButton);
  assert.doesNotMatch(setupButton, /aria-haspopup/);
  assert.doesNotMatch(/<button[^>]*aria-label="DEX save for 2"[^>]*>/.exec(askOnly)?.[0] ?? "", /aria-haspopup/, "players' ask-only save has no menu");
  const attack = /<button[^>]*aria-label="Rapier for 2"[^>]*>/.exec(askOnly)?.[0];
  assert.match(attack ?? "", /aria-haspopup="menu"/);
  assert.match(askOnly, /Hold, right-click or Shift\+F10 for Advantage, Disadvantage or Secret\./);
  sentAttack(s);
  const hits = render(s, ["ta", "tb"]);
  assert.match(/<button[^>]*aria-label="Roll damage for 2 hits"[^>]*>/.exec(hits)?.[0] ?? "", /aria-haspopup="menu"/);
  assert.match(hits, /Hold, right-click or Shift\+F10 for Secret\./);
  assert.doesNotMatch(hits, /tooltipHold=/);
});

test("group menu callbacks preserve panel choices through quick saves, shared attacks and hit damage", () => {
  const { diceChoicesSlot } = panelModule;
  for (const override of ["adv", "dis", "secret", "normal"] as const) {
    const s = setup();
    for (const id of ["a", "b"]) {
      s.view.characters[id]!.ownerIds = [];
      s.view.tokens[`t${id}`]!.ownerIds = [];
    }
    for (const each of s.shared.find((attack) => attack.name === "Rapier")!.each) each.named.damage[0] = { ...each.named.damage[0]!, formula: "1d20" };
    sentAttack(s);
    const choices = s.scope.get(diceChoicesSlot);
    const initial = { adv: false, dis: true, secret: false, secretFor: panelModule.panelKeyIn({ you: DM, local: { selectedIds: ["ta", "tb"] } } as never), version: 17, last: null };
    choices.setState(initial);
    choices.getInitialState = choices.getState;
    const sent: import("#shared/protocol.ts").ClientOp[] = [];
    const store = createStore(() => ({ view: s.view, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: ["ta", "tb"], multi: false } }));
    const cells: Record<string, { mode?: { capability: { d20: boolean }; onRoll(value: typeof override): void } }> = {};
    function collect(value: unknown): void {
      if (Array.isArray(value)) { value.forEach(collect); return; }
      if (!value || typeof value !== "object" || !("props" in value) || !("type" in value)) return;
      const element = value as { type: { name?: string } | string; props: { name?: string; children?: unknown } };
      if (typeof element.type === "function" && ["QuickGrid", "SharedAttack"].includes(element.type.name)) {
        collect((element.type as (p: never) => unknown)(element.props as never));
      } else if (typeof element.type !== "string" && element.type.name === "Cell") {
        cells[element.props.name!] = element.props as never;
      } else collect(element.props.children);
    }
    function Probe() { collect(GroupOptions({ tokenIds: ["ta", "tb"] })); return null; }
    renderToStaticMarkup(createElement(RoomProvider, {
      store: store as never, actions: { newId: () => "request", dispatch: (op: import("#shared/protocol.ts").ClientOp) => sent.push(op) } as never,
      ui: { openPanel() {}, notify() {} } as never, assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: s.scope, children: createElement(Probe) }),
    }));
    const save = cells["DEX save for 2"]?.mode;
    assert.equal(save?.capability.d20, true);
    save!.onRoll(override);
    const created = s.scope.get(saveStoreModule.groupSaveSlot).getState().page!;
    assert.deepEqual(created.rollNow?.sources, override === "normal" ? [] : override === "secret" ? [{ kind: "dis", from: "pressed" }] : [{ kind: override, from: "roll-menu" }]);
    assert.equal(created.secret, override === "secret" || override === "normal");
    assert.deepEqual({ ...choices.getState(), last: null }, initial, "quick rolls never consume choices");
    cells["Rapier for 2"]!.mode!.onRoll(override);
    const attack = sent.find((op) => op.t === "dice.roll");
    assert.ok(attack?.t === "dice.roll");
    assert.equal(attack.to, override === "secret" || override === "normal" ? "dm" : "all");
    const { each } = s.shared.find((of) => of.name === "Rapier")!;
    assert.deepEqual(s.scope.get(optionSlot).getState().attacks.map((a) => a.key), ["c:a", "c:b"].map((creature, i) => `${creature}|${each[i]!.named.key}|attack`), "an attack of each one's own row");
    assert.ok(attack.rolls.every((r) => r.mode === (override === "secret" ? "dis" : override === "normal" ? undefined : override)));
    assert.deepEqual({ ...choices.getState(), last: null }, initial, "attacks never consume choices");
    cells["Roll damage for 2 hits"]!.mode!.onRoll(override);
    const damage = sent.at(-1);
    assert.ok(damage?.t === "dice.roll");
    assert.equal(damage.to, override === "secret" || override === "normal" ? "dm" : "all");
    assert.ok(damage.rolls.every((r) => r.mode === undefined));
    assert.deepEqual({ ...choices.getState(), last: null }, initial, "damage never consumes choices");
  }
});

test("shared result details use returned cancellation, mode and visibility", () => {
  const s = setup();
  const data = s.view.log[0]!.data;
  assert.ok(data?.type === "dice");
  data.to = "dm";
  data.rolls[0]!.mode = "adv";
  data.rolls[1]!.cancelled = true;
  sentAttack(s);
  const html = render(s, ["ta", "tb"]);
  assert.match(html, /data-roll-result-detail=""[^>]*>15 hit \(Advantage, Secret\), 20 hit \(Normal: Advantage and Disadvantage cancelled, Secret\)<\/span>/);
  assert.match(html, /20 hit \(Normal: Advantage and Disadvantage cancelled, Secret\)/);
  assert.match(html, /data-roll-result-missing=""[^>]*>; 15 hit \(Advantage, Secret\), 20 hit \(Normal: Advantage and Disadvantage cancelled, Secret\)<\/span>/);
});

test("shared attack compact words announce a common mode once", () => {
  const s = setup();
  const data = s.view.log[0]!.data;
  assert.ok(data?.type === "dice");
  data.to = "dm";
  sentAttack(s);
  const html = render(s, ["ta", "tb"]);
  assert.match(html, /data-roll-result-base=""[^>]*>15 hit, 20 hit<\/span>/);
  assert.match(html, /data-roll-result-missing=""[^>]*>, Secret<\/span>/);
  assert.doesNotMatch(html, /Secret, Secret/);
});

test("shared damage details name returned Secret", () => {
  const s = setup();
  sentAttack(s);
  const attacks = s.scope.get(sharedAttacksSlot).store;
  attacks.setState((state) => patchShared(state, "Rapier", { damageTag: "damage" }));
  const tracker = s.scope.get(receiptsSlot);
  const lines: LogEntry[] = [{ id: "8:0", at: "now", kind: "event", data: { type: "dice", tag: "damage", by: DM.memberId, to: "dm", rolls: [{ formula: "1d8", faces: [7], total: 7 }] } }];
  tracker.env = { lookup: async () => ({ parts: [] }), log: () => lines };
  tracker.sending("damage", 0);
  tracker.answer("damage", 0, "taken");
  assert.match(render(s, ["ta", "tb"]), /7 damage, Secret/);
  const choices = s.scope.get(panelModule.diceChoicesSlot);
  choices.setState({ secret: true, secretFor: "ta tb" });
  choices.getInitialState = choices.getState;
  assert.doesNotMatch(render(s, ["ta", "tb"]), /7 damage, Secret/);
});


test("ordinary shared results add no plain Normal to their text or name", () => {
  const s = setup();
  sentAttack(s);
  const html = render(s, ["ta", "tb"]);
  assert.match(html, /15 hit, 20 hit/);
  assert.doesNotMatch(html, /hit \(Normal/);
  assert.match(html, /data-roll-result-base=""[^>]*>15 hit, 20 hit<\/span>/);
});


test("shared results omit Secret when the panel already shows it", () => {
  const s = setup();
  const data = s.view.log[0]!.data;
  assert.ok(data?.type === "dice");
  data.to = "dm";
  data.rolls[0]!.mode = "adv";
  sentAttack(s);
  const choices = s.scope.get(panelModule.diceChoicesSlot);
  choices.setState({ secret: true, secretFor: "ta tb" });
  choices.getInitialState = choices.getState;
  const html = render(s, ["ta", "tb"]);
  assert.match(html, /data-roll-result-detail=""[^>]*>15 hit \(Advantage\), 20 hit<\/span>/);
  assert.doesNotMatch(html, /Advantage, Secret/);
});


test("group quick-roll and shared-attack sources depend on selected roll inputs only", () => {
  const s = setup();
  const sources = () => { menuSources = []; render(s, ["ta", "tb"]); return new Map(menuSources.map((m) => [m.name, m.source])); };
  const before = sources();
  s.view.tokens.tc!.x++;
  assert.deepEqual(sources(), before, "an unselected token moving leaves every source alone");
  s.view.characters.a!.actor.effects.push({ id: "bane", key: "baned" });
  const after = sources();
  assert.notEqual(after.get("DEX save for 2"), before.get("DEX save for 2"));
  assert.notEqual(after.get("Rapier for 2"), before.get("Rapier for 2"));
});

/*
 * FL17-ASTRA-04: the hit damage rolls only the recorded hits, so its menu
 * reads Secret against the hitters, not every attacker. A monster no
 * player plays starts Secret pressed, a player's creature in the open.
 */
test("a shared attack's hit damage judges Secret by its hits' creatures, also once the selection has changed, and its attack by every attacker", async () => {
  const { offersNormal } = await import("../rollMode.ts");
  const { diceChoicesSlot, panelKeyIn } = panelModule;
  const state = table();
  state.characters.d = { ...character("d", { name: "Grik", ownerIds: [], level: 5 }), stats: STATS };
  state.tokens.td = token("td", { kind: "pc", name: "Grik", ownerIds: [], actor: { ref: "d" } });
  const view = projectState(state, DM, { sceneId: "s1" }) as unknown as RoomState;
  const dice: DiceView = { you: DM, view, srd: { monsters: null, rolls: null } };
  const rapier = sharedAttacksOf(dice, [{ tokenId: "td" }, { tokenId: "ta" }]).find((a) => a.name === "Rapier");
  assert.ok(rapier, "Grik and Thorn share the Rapier");
  // Grik's 9 misses AC 12, Thorn's 20 hits.
  const log: LogEntry[] = [{ id: "7:0", at: "2026-10-23T20:00:00.000Z", kind: "event", data: { type: "dice", tag: TAG, by: "dm1", to: "dm", ac: 12, rolls: [
    { formula: "1d20+7", faces: [2], total: 9, label: "Rapier", tokenId: "td" },
    { formula: "1d20+7", faces: [13], total: 20, label: "Rapier", tokenId: "ta" },
  ] } }];
  const capabilities = (selectedIds: string[]) => {
    const scope = new RoomScope();
    const tracker = scope.get(receiptsSlot);
    tracker.env = { lookup: async () => ({ parts: [] }), log: () => log };
    tracker.sending(TAG, 0);
    tracker.answer(TAG, 0, "taken");
    const slot = scope.get(sharedAttacksSlot).store;
    slot.setState({ byName: { Rapier: { ac: 12, acSent: 12, sent: { tag: TAG, each: rapier.each, ac: 12 }, damageTag: null } } });
    slot.getInitialState = slot.getState;
    // Secret pressed on for this selection.
    const choices = scope.get(diceChoicesSlot);
    choices.setState({ secret: true, secretFor: panelKeyIn({ you: DM, local: { selectedIds } } as never) });
    choices.getInitialState = choices.getState;
    menuSources = [];
    const store = createStore(() => ({ view: { ...view, log }, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds, multi: false } }));
    renderToStaticMarkup(createElement(RoomProvider, {
      store: store as never, actions: { dispatch: () => 1 } as never, ui: {} as never, assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(GroupOptions, { tokenIds: selectedIds }) }),
    }));
    const of = (name: string) => (menuSources as unknown as { name: string; capability: import("../rollMode.ts").RollModeCapability }[]).find((m) => m.name === name)?.capability;
    return { attack: of("Rapier for 2"), damage: of("Roll damage for 1 hit") };
  };
  // Grik is a monster, so Secret starts pressed for the attack: pressed on is no change, and its menu offers no Normal.
  const both = capabilities(["td", "ta"]);
  assert.ok(both.attack && both.damage);
  assert.equal(offersNormal(both.attack), false, "the attack's Secret is where it starts for Grik and Thorn");
  // Thorn's damage alone starts in the open, so the pressed Secret sends it to the DM and Normal would send it to everyone.
  assert.equal(offersNormal(both.damage), true, "Thorn's hit damage: Secret pressed away from its start");
  // Bree and Grik selected now, Thorn's hit kept: the damage still rolls for Thorn.
  const changed = capabilities(["tb", "td"]);
  assert.ok(changed.damage);
  assert.equal(offersNormal(changed.damage), true, "Thorn's kept hit, judged by Thorn, not by the new selection");
});

describe("a shared attack in weather (docs/design/design-v1-weather.md 2.1)", () => {
  const named = (name: string, over: Partial<NamedRoll>): NamedRoll => ({ key: name, name, section: "actions", attack: 4, damage: [], ...over });
  const goblins = (weather: RoomState["scenes"][string]["weather"]): DiceView => {
    const state = room();
    state.scenes.s1 = scene("s1", weather ? { weather } : {});
    for (const id of ["g1", "g2", "g3"]) state.tokens[id] = token(id, { kind: "monster", name: "Goblin Warrior", actor: { inline: actor() } });
    return { you: DM, view: state, sceneId: "s1", srd: { monsters: null, rolls: null } };
  };
  const bows = (names: readonly NamedRoll[]) => names.map((n, i) => ({ creature: { tokenId: `g${i + 1}` }, named: n }));
  const shortbow = named("Shortbow", { range: "ranged", weapon: true });

  test("three Goblin Warriors' Shortbows in strong wind each take its Disadvantage", () => {
    const rolls = attackPanelRolls(bows([shortbow, shortbow, shortbow]), goblins({ kind: "clear", wind: "strong" }));
    assert.deepEqual(rolls.map((r) => r.sources), Array(3).fill([{ kind: "dis", from: "strong-wind" }]));
  });

  test("each creature's attack carries its own test: a Scimitar and a spell attack take nothing", () => {
    const rolls = attackPanelRolls(bows([shortbow, named("Scimitar", { range: "melee", weapon: true }), named("Force Bolt", { range: "ranged", spell: true })]), goblins({ kind: "clear", wind: "strong" }));
    assert.deepEqual(rolls.map((r) => r.sources?.length), [1, 0, 0]);
  });

  test("no weather, no source", () => {
    assert.deepEqual(attackPanelRolls(bows([shortbow]), goblins(undefined))[0]!.sources, []);
  });

  test("drawn under the attack it bears on, and in its name", () => {
    const state = table();
    state.scenes.s1 = scene("s1", { weather: { kind: "clear", wind: "strong" } });
    const view = projectState(state, DM, { sceneId: "s1" }) as unknown as RoomState;
    const scope = new RoomScope();
    scope.get(diceFoldsSlot).tap(severalKey("sharedAttacks"), true, false);
    const store = createStore(() => ({ view, roomId: "r1", connection: "open", you: DM, sceneId: "s1", local: { selectedIds: ["ta", "tb"], multi: false } }));
    const html = renderToStaticMarkup(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1 } as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(GroupOptions, { tokenIds: ["ta", "tb"] }) }),
      }),
    );
    const words = "Strong wind: Disadvantage on ranged attack rolls with weapons.";
    assert.match(html, new RegExp(`aria-label="Rapier for 2, ${words.replace(".", "\\.")}"`));
    assert.match(html, new RegExp(`<p[^>]*>${words.replace(".", "\\.")}</p>`));
  });

  test("the shared attack's note says the preset once for three Shortbows, a thrown weapon's reminder, and nothing in calm air", () => {
    assert.equal(sharedAttackNote(bows([shortbow, shortbow, shortbow]), goblins({ kind: "clear", wind: "strong" }), new Map()), "Dis: Strong wind");
    const javelin = named("Javelin", { range: "either", weapon: true });
    assert.equal(sharedAttackNote(bows([javelin, javelin]), goblins({ kind: "clear", wind: "strong" }), new Map()), "Strong wind: Disadvantage on ranged attack rolls with weapons.");
    assert.equal(sharedAttackNote(bows([shortbow, shortbow]), goblins(undefined), new Map()), "");
  });

  test("words that bear on only some of the attackers name them, and on all of them name no one (GS-MIXED-NOTE)", () => {
    const view = goblins(undefined);
    const attackers = [1, 2, 3].map((n) => ({ creature: { tokenId: `g${n}` }, named: named("Scimitar", { range: "melee", weapon: true }) }));
    for (const [id, number] of [["g1", 1], ["g2", 2], ["g3", 3]] as const) {
      view.view.tokens[id] = token(id, { kind: "monster", name: "Goblin Warrior", number, actor: { inline: actor(id === "g3" ? {} : { effects: [{ id: `e-${id}`, key: "poisoned" }] }) } });
    }
    assert.equal(sharedAttackNote(attackers, view, new Map()), "Dis: Poisoned for Goblin Warrior 1 and Goblin Warrior 2");
    assert.equal(sharedAttackNote(attackers.slice(0, 2), view, new Map()), "Dis: Poisoned", "both of two carry it, so it is said of the attack");
    view.view.tokens.g3 = token("g3", { kind: "monster", name: "Goblin Warrior", number: 3, actor: { inline: actor({ effects: [{ id: "e-g3", key: "poisoned" }] }) } });
    assert.equal(sharedAttackNote(attackers, view, new Map()), "Dis: Poisoned");
  });
});
