import { fakeWindow, page as doc, PageElement, PageInput, place, pointer, press, settled, type } from "../../../components/testing/dom.ts";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import { actor, character, customMonster, DM, effect, int, pick, rng, room, token } from "#shared/testutil.ts";
import { INITIAL_LOCAL } from "../../../state/types.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { targetRef } from "../../rolls/logic.ts";
import type { DiceView } from "../creature.ts";
import type { Page } from "./chain.ts";
import type { GroupTest, RowBase, RowState, Way } from "./rows.ts";

/*
 * Before a group save's roll, one choice over the list says how the
 * monsters roll. A creature that rolls otherwise says so beside its name
 * and is set in its own dots. The choice is kept once, on the page, so it
 * counts for whoever is in the list and whatever they roll, in any order.
 */

// The test page has no layout and draws nothing.
Object.assign(globalThis, {
  HTMLInputElement: PageInput,
  CSS: { escape: (id: string) => id },
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
// A menu closes where its button has no box.
Object.assign(PageElement.prototype, { getContext: () => null, getBoundingClientRect: () => ({ left: 10, top: 10, right: 90, bottom: 54, width: 80, height: 44 }) });
Object.assign(fakeWindow, { innerWidth: 1440, innerHeight: 900 });

// The SRD's chunks wait until a test lets them land.
let land = () => {};
const held = Symbol.for("srd-chunks-held");
(globalThis as Record<symbol, unknown>)[held] = new Promise<void>((done) => (land = done));
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!/\/shared\/srd\/(rolls|monsters)\.ts$/.test(url)) return result;
    const source = Buffer.from(result.source as Uint8Array).toString().replace(/import\("\.\/\w+\.json", \{ with: \{ type: "json" \} \}\)/, (load) => `(globalThis as any)[Symbol.for("srd-chunks-held")].then(() => ${load})`);
    return { ...result, source };
  },
});

// The panel module first, as GroupSave.test.ts does: loaded from the page alone, panels.ts and Sheet.tsx meet in a cycle.
await import("../useDicePanel.ts");
const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PRESS_AGAIN_MS } = await import("../../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { chooseForAll, mark, newPage, roll, setAmount, stateOf, withState } = await import("./chain.ts");
const { groupRows } = await import("./rows.ts");
const { GroupSave, setupWords } = await import("./GroupSave.tsx");
const { groupSaveSlot } = await import("./store.ts");

const wolf = (id: string, over: Parameters<typeof actor>[0] = {}) => token(id, { kind: "monster", name: "Wolf", number: Number(id.slice(1)), actor: { inline: actor({ monsterId: "wolf", ...over }) } });
/** Three wolves of the room's own, which add 2 to a Dexterity save, one of them Stunned, a creature with no stat block, and Thorn, whom a player plays. */
const ROOM = {
  monsters: { wolf: customMonster("wolf") },
  characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }) },
  tokens: {
    w1: wolf("w1"),
    w2: wolf("w2"),
    w3: wolf("w3", { effects: [effect("s", { key: "stunned" })] }),
    x: token("x", { kind: "monster", name: "Shape", actor: { inline: actor({}) } }),
    thorn: token("thorn", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }),
    // A goblin of the SRD, whose stat block loads as the page first reads it.
    g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor({ srdId: "goblin-warrior" }) } }),
  },
};

let leave = () => {};
afterEach(() => leave());

const NAMES: Record<string, string> = { w1: "Wolf (1)", w2: "Wolf (2)", w3: "Wolf (3)", x: "Shape", thorn: "Thorn", g1: "Goblin" };
const WIS: GroupTest = { kind: "save", ability: "wis" };
const DEX: GroupTest = { kind: "save", ability: "dex" };
const picks = (tokenIds: string[]): Pick<Page, "source"> => ({ source: { kind: "selection", tokenIds } });

async function opened(tokenIds: string[], roll: GroupTest = DEX) {
  const view = projectState(room(ROOM), DM, { sceneId: "s1" });
  const store = createStore(() => ({ view, confirmed: view, confirmedReady: true, floorView: view, seq: 0, ended: null, roomId: "r1", connection: "open", sceneId: "s1", you: DM, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL }, history: { summary: null, ready: false, pending: 0, slow: false, result: null } }));
  const scope = new RoomScope();
  const saves = scope.get(groupSaveSlot);
  saves.setState({
    page: newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds }, test: roll, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "", conditions: [] } }),
    reopen: null,
  });
  const sent: ClientOp[] = [];
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "x" } as never,
      ui: { notify() {}, holdReload: () => () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(GroupSave, { parent: "Dice", onBack() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  let clock = 0;
  const named = (selector: string, name: string) => at.root.querySelectorAll(selector).find((el) => (el.getAttribute("aria-label") ?? "") === name);
  /** The words beside a creature's name. */
  const beside = (name: string) => {
    const row = named('[role="group"]', "Creatures")!.children.find((el) => el.textContent.startsWith(name));
    return row!.children[0]!.children[0]!.textContent.replace(name, "").trim();
  };
  const press = async (el: ReturnType<typeof named>) => {
    assert.ok(el, "nothing to press");
    // No guard takes it for the end of a double tap.
    await pointer(el, { at: performance.now() + (clock += 2 * (PRESS_AGAIN_MS + 50)) });
    await settled();
  };
  const options = () => named('[role="radiogroup"]', "Monsters roll")!.querySelectorAll("input").map((el) => ({ el, words: el.closest("label")!.textContent, picked: (el as PageInput).checked }));
  const page = () => saves.getState().page!;
  return {
    named,
    beside,
    press,
    page,
    sent,
    /** What the choice over the list shows, or null for nothing picked. */
    choice: () => options().find((o) => o.picked)?.words ?? null,
    choose: (words: "Server" | "Type") => press(options().find((o) => o.words === words)?.el),
    /** One creature's own way, picked in its dots. */
    pickFor: async (name: string, words: string) => {
      await press(named("button", `How ${name} rolls`));
      await press(doc.querySelectorAll('[role="menuitemradio"]').find((el) => el.textContent === words));
    },
    turn: async (patch: Partial<Page>) => {
      saves.setState({ page: { ...page(), ...patch } });
      await settled();
    },
    /** The ways the page shows: the words beside each name, or the choice for all where they name none. */
    shown: () => Object.fromEntries(page().source.kind === "selection" ? (page().source as { tokenIds: string[] }).tokenIds.map((id) => {
      const name = NAMES[id]!;
      return [id, ["Fails", "Ask", "Server", "Type"].find((way) => beside(name).endsWith(way)) ?? options().find((o) => o.picked)?.words];
    }) : []),
    /** Presses the page's own button, and says which creatures the server rolls and which are asked. */
    rolled: async () => {
      await press(at.root.querySelectorAll("button").find((el) => /^(Roll \d|Ask \d|Freeze)/.test(el.textContent)));
      return {
        server: sent.flatMap((op) => (op.t === "dice.roll" ? op.rolls.map((r) => (r.creature as { tokenId: string }).tokenId) : [])).sort(),
        asked: sent.flatMap((op) => (op.t === "roll.ask" ? op.request.targets.map((x) => Object.values(targetRef(x))[0]) : [])),
      };
    },
  };
}

describe("how the monsters of a group save roll", () => {
  // First, since the page keeps a stat block it has loaded.
  test("a press while a stat block is still loading counts for its creature once it is here", async () => {
    const save = await opened(["g1"]);
    assert.equal(save.beside("Goblin"), "Loading");
    assert.equal(save.choice(), null, "nothing is known of how it rolls");
    await save.choose("Type");
    assert.equal(save.choice(), "Type");
    land();
    for (let i = 0; i < 200 && save.beside("Goblin") === "Loading"; i++) await new Promise((done) => setTimeout(done, 10));
    assert.equal(save.beside("Goblin"), "+2");
    assert.equal(save.choice(), "Type");
    assert.deepEqual(await save.rolled(), { server: [], asked: [] });
  });

  test("one choice over the list sets every monster nobody is asked for, and leaves the others as they were", async () => {
    const save = await opened(["w1", "w2", "w3", "x", "thorn"]);
    assert.equal(save.beside("Wolf (1)"), "+2");
    assert.equal(save.beside("Wolf (3)"), "+2, Fails");
    assert.equal(save.beside("Shape"), "Type");
    assert.equal(save.beside("Thorn"), "Ask");
    await save.choose("Type");
    assert.deepEqual(save.page().states, {}, "the choice is the page's, and no row holds a copy");
    assert.equal(save.beside("Wolf (1)"), "+2", "a row that rolls as the list says need not say it");
    assert.deepEqual(save.shown(), { w1: "Type", w2: "Type", w3: "Fails", x: "Type", thorn: "Ask" });
    assert.deepEqual(await save.rolled(), { server: [], asked: ["thorn"] });
  });

  test("a creature's own dots set it alone, its name then says how it rolls, and the choice for all stays as it is", async () => {
    const save = await opened(["w1", "w2", "x"]);
    const dots = save.named("button", "How Wolf (2) rolls");
    assert.ok(dots, "no dots");
    assert.equal(dots.getAttribute("aria-expanded"), "false");
    await save.press(dots);
    const items = doc.querySelectorAll('[role="menuitemradio"]');
    assert.deepEqual(items.map((el) => [el.textContent, el.getAttribute("aria-checked")]), [["Server +2", "true"], ["Type", "false"]]);
    await save.press(items[1]);
    assert.deepEqual(save.page().states, { "token:w2": { way: "type" } });
    assert.equal(save.beside("Wolf (2)"), "+2, Type");
    assert.equal(save.beside("Wolf (1)"), "+2");
    await save.pickFor("Wolf (1)", "Type");
    assert.equal(save.choice(), "Server", "two of two went their own way, and the choice for all is still what it was");
    assert.deepEqual(save.shown(), { w1: "Type", w2: "Type", x: "Type" });
  });

  test("the choice pressed again on the way it has takes back the ways picked one by one, but not a player's", async () => {
    const save = await opened(["w1", "w2", "w3", "thorn"]);
    await save.pickFor("Wolf (1)", "Type");
    await save.pickFor("Wolf (3)", "Type");
    await save.pickFor("Thorn", "Type");
    assert.deepEqual(save.shown(), { w1: "Type", w2: "Server", w3: "Type", thorn: "Type" });
    assert.equal(save.choice(), "Server");
    await save.choose("Server");
    assert.equal(save.choice(), "Server");
    assert.deepEqual(save.shown(), { w1: "Server", w2: "Server", w3: "Fails", thorn: "Type" });
    assert.deepEqual(await save.rolled(), { server: ["w1", "w2"], asked: [] });
  });

  test("Type for all, then an ability that one creature fails outright: it fails, and is never asked for a total", async () => {
    const save = await opened(["w1", "w3"], WIS);
    assert.equal(save.beside("Wolf (3)"), "+3");
    await save.choose("Type");
    await save.turn({ test: DEX });
    assert.deepEqual(save.shown(), { w1: "Type", w3: "Fails" });
    await save.rolled();
    assert.equal(save.named("input", "Wolf (3)'s total"), undefined);
    assert.ok(save.named("input", "Wolf (1)'s total"));
  });

  test("the other way around: an ability that no longer fails it leaves the choice for all, also where Fails was picked by hand", async () => {
    for (const byHand of [false, true]) {
      const save = await opened(["w1", "w3"], DEX);
      if (byHand) await save.pickFor("Wolf (3)", "Fails");
      await save.choose("Type");
      if (byHand) await save.pickFor("Wolf (3)", "Fails");
      await save.turn({ test: WIS });
      assert.deepEqual(save.shown(), { w1: "Type", w3: "Type" });
      assert.equal(save.choice(), "Type");
      assert.deepEqual(await save.rolled(), { server: [], asked: [] });
      leave();
    }
  });

  test("a monster that joins later follows the choice for all, one that was away at the press too", async () => {
    const save = await opened(["w1"]);
    await save.choose("Type");
    await save.turn(picks(["w1", "w2", "thorn"]));
    assert.deepEqual(save.shown(), { w1: "Type", w2: "Type", thorn: "Ask" });
    await save.pickFor("Wolf (2)", "Server +2");
    await save.turn(picks(["w1"]));
    await save.choose("Type");
    await save.turn(picks(["w1", "w2"]));
    assert.deepEqual(save.shown(), { w1: "Type", w2: "Type" });
    assert.deepEqual(await save.rolled(), { server: [], asked: [] });
  });

  test("a bonus typed for a creature with no stat block outlives a change of mind, and its field stays while the number is typed anew", async () => {
    const save = await opened(["w1", "x"]);
    await save.pickFor("Shape", "Server d20");
    const field = () => save.named("input", "Bonus for Shape");
    await pointer(field()!);
    await type("+3");
    assert.equal(save.beside("Shape"), "d20+3, Server");
    await save.choose("Type");
    assert.equal(save.beside("Shape"), "Type");
    await save.choose("Server");
    assert.equal(save.beside("Shape"), "d20+3, Server");
    await pointer(field()!);
    await press("Backspace");
    await press("Backspace");
    assert.ok(field(), "the field went as it was emptied");
    await type("4");
    assert.deepEqual(await save.rolled(), { server: ["w1", "x"], asked: [] });
  });

  test("All fail and All pass keep no way either, so a mark taken off again leaves the row to the ability asked for now", async () => {
    const save = await opened(["w1", "w3", "thorn"], { kind: "none" });
    await save.press(save.named('[role="group"]', "Creatures")!.querySelectorAll("button").find((el) => el.textContent === "All fail"));
    assert.deepEqual(Object.values(save.page().states), [{ mark: "fail" }, { mark: "fail" }, { mark: "fail" }]);
    const off = Object.keys(save.page().states).reduce((p, holder) => mark(p, holder, null), save.page());
    await save.turn({ test: DEX, states: off.states });
    assert.deepEqual(save.shown(), { w1: "Server", w3: "Fails", thorn: "Ask" });
    assert.deepEqual(await save.rolled(), { server: ["w1"], asked: ["thorn"] });
  });
});

test("the roll freezes every row with its way, and what the choice for all says later moves none", () => {
  const { dice, rows, page } = setup(["w1", "w3", "thorn"], DEX);
  const step = roll(page, input(rows(dice)));
  assert.equal(step.error, undefined);
  const ways = (p: Page) => step.page.rows.map((r) => stateOf(p, r).way);
  assert.deepEqual(ways(step.page), ["ask", "server", "fails"]);
  assert.deepEqual(ways({ ...step.page, monstersRoll: "type" }), ["ask", "server", "fails"]);
});

test("a creature with no stat block: Type for all reaches it, Server only once its bonus is typed or nobody in the list has one", () => {
  const { rows, dice, page: alone } = setup(["x"], DEX);
  const shape = rows(dice)[0]!;
  const way = (p: Page) => stateOf(p, shape).way;
  assert.equal(way(alone), "type");
  assert.equal(way(chooseForAll(alone, "server")), "server");
  const beside = setup(["w1", "x"], DEX).page;
  assert.equal(way(chooseForAll(beside, "server")), "type");
  const set = withState(beside, shape.holder, { way: "server" });
  assert.equal(way(chooseForAll(set, "server")), "server", "the DM set it to the server already");
  assert.equal(way(chooseForAll(set, "type")), "type");
  const typed = withState(set, shape.holder, { typedBonus: 3 });
  assert.equal(way(chooseForAll(chooseForAll(typed, "type"), "server")), "server");
  // Two of them were set to the server, and a wolf joins: what the DM typed for them still counts.
  const joined = { ...withState(chooseForAll(alone, "server"), shape.holder, { typedBonus: 3 }), rows: beside.rows };
  assert.equal(way(joined), "server");
});

test("the dead and objects start on Skip, are asked nothing on their own, and follow the choice for all once the Skip is taken off", () => {
  const dead: RowBase = { ...setup(["w1"], DEX).page.rows[0]!, skip: true };
  const page = { ...setup(["w1"], DEX).page, rows: [dead] };
  assert.deepEqual(stateOf(page, dead), { way: "type", mark: "skip" });
  assert.equal(stateOf(chooseForAll(page, "server"), dead).mark, "skip", "the choice for all takes nobody in");
  const back = mark(page, dead.holder, null);
  assert.deepEqual(stateOf(back, dead), { way: "type" });
  assert.deepEqual(stateOf(chooseForAll(back, "server"), dead), { way: "server" });
  assert.deepEqual(stateOf(setAmount(page, dead.holder, 4), dead), { way: "type", mark: "skip", amount: 4 });
  // A living creature with a way of its own dies before the roll.
  const own = withState(setup(["w1"], DEX).page, dead.holder, { way: "server" });
  assert.equal(stateOf(own, dead).mark, "skip");
  const player: RowBase = { ...dead, ways: ["ask", "server", "type"] };
  assert.equal(stateOf(mark({ ...page, rows: [player] }, dead.holder, null), player).way, "type", "a dead creature's player is asked only once the DM picks Ask");
});

const DICE: DiceView = { you: { memberId: "dm1", role: "dm" }, view: room(ROOM), srd: { monsters: [], rolls: {} } };
function setup(tokenIds: string[], save: GroupTest) {
  const rows = (dice: DiceView) => groupRows(dice, tokenIds, save, false, new Map());
  return { dice: DICE, rows, page: { ...newPage({ id: "p", sceneId: "s1", ...picks(tokenIds), test: save, dc: 13, secret: true, spell: false, switches: { dcShown: false, resultShown: false } }), rows: rows(DICE) } };
}
const input = (rows: RowBase[], page?: Page) => ({
  rows,
  server: rows.flatMap((r) => {
    const bonus = r.bonus ?? page?.states[r.holder]?.typedBonus;
    return bonus === undefined ? [] : [{ holder: r.holder, target: r.target, bonus, sources: [], extra: [] }];
  }),
  tag: "t",
  requestIds: () => "ask",
  openRequests: 0,
  taken: [],
  at: "2026-12-26T12:00:00.000Z",
});

test("in any order of presses, picks, marks, abilities and creatures, each row's way follows from what holds now, and the batch is what the rows say", () => {
  const ALL = ["w1", "w2", "w3", "x", "thorn"];
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    let ids = ALL.filter(() => int(r, 0, 1) === 1);
    let save: GroupTest = DEX;
    let { page } = setup(ids, save);
    /** What the DM did last, apart from the page: the choice for all, and the ways picked since. */
    let all: "server" | "type" | undefined;
    let own: Record<string, Way> = {};
    const typed: Record<string, number> = {};
    const did: string[] = [];
    for (let step = 0; step < 14; step++) {
      const row = page.rows.length > 0 ? pick(r, page.rows) : null;
      switch (pick(r, ["all", "all", "own", "own", "mark", "bonus", "ability", "creatures"] as const)) {
        case "all": {
          all = pick(r, ["server", "type"] as const);
          own = Object.fromEntries(Object.entries(own).filter(([holder, way]) => page.rows.some((x) => x.holder === holder && (x.ways.includes("ask") || (x.bonus === null && way === "server" && all === "server")))));
          page = chooseForAll(page, all);
          did.push(`all ${all}`);
          break;
        }
        case "own": {
          if (!row) break;
          own[row.holder] = pick(r, row.ways);
          page = withState(page, row.holder, { way: own[row.holder]! });
          did.push(`${row.holder} ${own[row.holder]}`);
          break;
        }
        case "mark":
          if (row) page = mark(page, row.holder, pick(r, ["fail", "pass", null] as const));
          break;
        case "bonus":
          if (row?.bonus === null && save.kind !== "none") page = withState(page, row.holder, { typedBonus: (typed[row.holder] = int(r, 1, 5)) });
          break;
        case "ability":
          save = pick(r, [DEX, WIS, { kind: "none" }] as const);
          did.push(JSON.stringify(save));
          break;
        case "creatures":
          ids = ALL.filter(() => int(r, 0, 1) === 1);
          did.push(ids.join());
          break;
      }
      page = { ...page, test: save, rows: setup(ids, save).page.rows };
      const at = `seed ${seed}: ${did.join(", ")}`;
      const known = page.rows.some((x) => x.bonus !== null && !x.ways.includes("ask") && !x.ways.includes("fails"));
      const expected = page.rows.map((x): Way => {
        const mine = own[x.holder];
        if (mine && x.ways.includes(mine)) return mine;
        if (x.ways[0] === "fails" || x.ways[0] === "ask") return x.ways[0];
        if (all === "type" || (all === "server" && x.ways.includes("server") && (x.bonus !== null || typed[x.holder] !== undefined || !known))) return all;
        return x.ways[0]!;
      });
      assert.deepEqual(page.rows.map((x) => stateOf(page, x).way), expected, at);
      const sent = roll(page, input(page.rows, page));
      if (sent.error) {
        assert.match(sent.error, /^Type (Shape|Thorn)'s bonus/, at);
        assert.ok(page.rows.some((x, i) => x.bonus === null && expected[i] === "server" && typed[x.holder] === undefined), at);
        continue;
      }
      const of = (way: Way) => (save.kind === "none" ? [] : page.rows.filter((_, i) => expected[i] === way).map((x) => (way === "ask" ? "thorn" : x.tokenId)).sort());
      assert.deepEqual(sent.send.flatMap((c) => (c.kind === "dice" ? c.rolls.map((x) => (x.creature as { tokenId: string }).tokenId) : [])).sort(), of("server"), at);
      assert.deepEqual(sent.send.flatMap((c) => (c.kind === "op" && c.op.t === "roll.ask" ? c.op.request.targets.map((x) => Object.values(targetRef(x))[0]) : [])), of("ask"), at);
    }
  }
});

test("the words beside a name are the bonus, and the way only where the list does not say it", () => {
  const s = (over: Partial<RowState>): RowState => ({ way: "server", ...over });
  assert.equal(setupWords({ bonus: -1 }, s({}), "server"), "−1");
  assert.equal(setupWords({ bonus: 5 }, s({ way: "ask" }), null), "+5, Ask");
  assert.equal(setupWords({ bonus: null }, s({ way: "type" }), "type"), "");
  assert.equal(setupWords({ bonus: null }, s({}), null), "d20, Server");
  assert.equal(setupWords({ bonus: null }, s({ typedBonus: 3 }), "server"), "d20+3");
  assert.equal(setupWords({ bonus: 2 }, s({ way: "type", mark: "skip" }), "server"), "+2", "a creature that takes no part rolls no way");
});
