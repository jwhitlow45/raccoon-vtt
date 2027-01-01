import { fakeWindow, page as doc, PageElement, PageInput, place, pointer, press, settled, type } from "../../../components/testing/dom.ts";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import { resolveDiceOp } from "#shared/dice/resolve.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { actor, apply, character, customMonster, DM, effect, int, pick, rng, room, token } from "#shared/testutil.ts";
import { INITIAL_LOCAL } from "../../../state/panels.ts";
import type { LogEntry, RollRequest, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import type { SavePageAskFields } from "#shared/saveOutcomeContract.ts";
import { targetRef } from "../../rolls/logic.ts";
import type { DiceView } from "../creature.ts";
import type { Page } from "./chain.ts";
import type { GroupTest, Mark, RowBase, RowState, Way } from "./rows.ts";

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
const { creatureKey } = await import("../options.ts");
const { askAnswered, chooseForAll, mark, newPage, pickWay, roll, rollAgain, rollSettled, rollWords, setAmount, settleTag, stateOf, syncRequests, withState } = await import("./chain.ts");
const { readSaveDraft, writeSaveDraft } = await import("./draftStorage.ts");
const { buildPlan, seated } = await import("./plan.ts");
const { captureChoices, draftOf, restoreChoices } = await import("./reopen.ts");
const { askAgain, rerollSaves } = await import("./reroll.ts");
const { groupRows, neverRolled } = await import("./rows.ts");
const { GroupSave, setupWords } = await import("./GroupSave.tsx");
const { groupSaveSlot } = await import("./store.ts");

const wolf = (id: string, over: Parameters<typeof actor>[0] = {}) => token(id, { kind: "monster", name: "Wolf", number: Number(id.slice(1)), actor: { inline: actor({ monsterId: "wolf", ...over }) } });
/** Four wolves of the room's own, which add 2 to a Dexterity save, one of them Stunned and one dead, a creature with no stat block, a barrel, and three characters whom players play, Vex dead. */
const ROOM = {
  monsters: { wolf: customMonster("wolf") },
  characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }), bree: character("bree", { name: "Bree", ownerIds: ["p2"] }), vex: character("vex", { name: "Vex", ownerIds: ["p2"], actor: actor({ life: "dead" }) }) },
  tokens: {
    w1: wolf("w1"),
    w2: wolf("w2"),
    w3: wolf("w3", { effects: [effect("s", { key: "stunned" })] }),
    w4: wolf("w4", { life: "dead" }),
    barrel: token("barrel", { kind: "object", name: "Barrel" }),
    bree: token("bree", { kind: "pc", name: "Bree", ownerIds: ["p2"], actor: { ref: "bree" } }),
    vex: token("vex", { kind: "pc", name: "Vex", ownerIds: ["p2"], actor: { ref: "vex" } }),
    x: token("x", { kind: "monster", name: "Shape", actor: { inline: actor({}) } }),
    thorn: token("thorn", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }),
    // A goblin of the SRD, whose stat block loads as the page first reads it.
    g1: token("g1", { kind: "monster", name: "Goblin", actor: { inline: actor({ srdId: "goblin-warrior" }) } }),
  },
};

let leave = () => {};
afterEach(() => leave());

const NAMES: Record<string, string> = { w1: "Wolf (1)", w2: "Wolf (2)", w3: "Wolf (3)", w4: "Wolf (4)", x: "Shape", thorn: "Thorn", g1: "Goblin" };
const WIS: GroupTest = { kind: "save", ability: "wis" };
const DEX: GroupTest = { kind: "save", ability: "dex" };
const picks = (tokenIds: string[]): Pick<Page, "source"> => ({ source: { kind: "selection", tokenIds } });

async function opened(tokenIds: string[], roll: GroupTest = DEX, table = room(ROOM), over: Partial<Page> = {}) {
  const view = projectState(table, DM, { sceneId: "s1" });
  const store = createStore(() => ({ view, confirmed: view, confirmedReady: true, floorView: view, seq: 0, ended: null, roomId: "r1", connection: "open", sceneId: "s1", you: DM, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL }, history: { summary: null, ready: false, pending: 0, slow: false, result: null } }));
  const scope = new RoomScope();
  const saves = scope.get(groupSaveSlot);
  saves.setState({
    page: { ...newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds }, test: roll, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "", conditions: [] } }), ...over },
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
    /** A token leaves the table, by its deletion or for another scene. */
    remove: async (id: string) => {
      const { [id]: _gone, ...tokens } = store.getState().view.tokens;
      const next = { ...store.getState().view, tokens };
      store.setState({ view: next, confirmed: next, floorView: next } as never);
      await settled();
    },
    alerts: () => at.root.querySelectorAll('[role="alert"]').map((el) => el.textContent),
    /** What the page's end says, its buttons after its words. */
    foot: () => at.root.querySelectorAll("[data-foot]").at(-1)!.textContent,
    button: (words: string) => at.root.querySelectorAll("button").find((el) => el.textContent.startsWith(words)),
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

/** Rook, whom no player owns, lent to a player by two tokens on a fall card and asked by the first. Rook adds 2 to a Dexterity save, and the page rolled while Rook added 1. `beside` stand on the card too. */
function rookAsked(beside: string[] = []) {
  const lent = (id: string) => token(id, { kind: "npc", name: "Rook", ownerIds: ["p1"], actor: { ref: "rook" } });
  const old: RollRequest = { id: "old", rev: 0, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 13, dcShown: true, resultShown: true, at: "2026-10-31T00:00:00.000Z", targets: [{ tokenId: "r1" }] };
  const others = Object.fromEntries(beside.map((id) => [id, ROOM.tokens[id as keyof typeof ROOM.tokens]]));
  const table = room({ ...ROOM, rolls: { old }, characters: { rook: character("rook", { name: "Rook", level: 1, ownerIds: [], stats: { ...structuredClone(EMPTY_PC_STATS), saves: ["dex"] } }) }, tokens: { ...others, r1: lent("r1"), r2: lent("r2") } });
  const source: Page["source"] = { kind: "fall", fallId: "120:0", tokenIds: [...beside, "r1", "r2"] };
  const rows = groupRows({ you: DM, view: table, srd: { monsters: [], rolls: {} } }, source.tokenIds, DEX, false, new Map());
  const page: Partial<Page> = { source, phase: "rolled", rows: rows.map((x) => (x.holder === "character:rook" ? { ...x, bonus: 1 } : x)), states: { "character:rook": { way: "ask", asked: { rollId: "old", dc: 13 } } }, requests: [{ rollId: "old", holders: ["character:rook"], state: "open" }] };
  return { table, page };
}

describe("how the monsters of a group save roll", () => {
  // These two first, since the page keeps a stat block it has loaded.
  test("a stat block still loading for one creature keeps no other from the bonus it has now (US-19)", async () => {
    const { table, page } = rookAsked(["x", "g1"]);
    const byServer = { "token:x": { way: "server" as const }, "token:g1": { way: "server" as const } };
    const save = await opened([], DEX, table, { ...page, states: { ...page.states, ...byServer } });
    assert.ok(save.named("input", "Bonus for Shape"), "it has no stat block to wait for");
    assert.equal(save.named("input", "Bonus for Goblin"), undefined, "its stat block is on its way");
    await save.remove("r1");
    await save.press(save.button("Roll +2"));
    const [op] = save.sent;
    assert.deepEqual(op?.t === "roll.dice" && op.bonus, 2);
  });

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

  test("a player's creature that was out of the list at the press keeps its own way, and its player is not asked", async () => {
    const save = await opened(["w1", "thorn"]);
    await save.pickFor("Thorn", "Type");
    await save.turn(picks(["w1"]));
    await save.choose("Type");
    await save.turn(picks(["w1", "thorn"]));
    assert.deepEqual(save.shown(), { w1: "Type", thorn: "Type" });
    assert.deepEqual(await save.rolled(), { server: [], asked: [] });
  });

  test("Server for all reaches the living with no stat block beside a dead monster that has one, until the DM takes that one in", async () => {
    const save = await opened(["w4", "x"]);
    assert.equal(save.choice(), "Type");
    await save.choose("Server");
    assert.equal(save.beside("Shape"), "d20");
    assert.ok(save.named("input", "Bonus for Shape"), "no field for its bonus");
    // The test page reports a press on a picked radio as a change too, so the Skip is taken off on the page itself.
    await save.turn({ states: { "token:w4": { mark: null } } });
    assert.equal(save.beside("Shape"), "Type");
    assert.deepEqual(await save.rolled(), { server: ["w4"], asked: [] });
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

  test("a roll refused for a missing bonus says so over the button that was pressed, until the bonus is typed (LP117-6)", async () => {
    const save = await opened(["w1", "x"]);
    await save.pickFor("Shape", "Server d20");
    const why = "Type Shape's bonus, or pick Type.";
    assert.deepEqual((await save.rolled()).server, []);
    assert.deepEqual(save.alerts(), [why]);
    assert.ok(save.foot().startsWith(why), `at the page's foot: ${save.foot()}`);
    const field = () => save.named("input", "Bonus for Shape")!;
    await pointer(field());
    await type("+3");
    await press("Enter");
    assert.deepEqual(save.alerts(), [], "the bonus is there");
    await pointer(field());
    await press("Backspace");
    await press("Backspace");
    await press("Enter");
    assert.deepEqual(save.alerts(), [], "emptied again, nothing was pressed since");
    await type("3");
    assert.deepEqual(await save.rolled(), { server: ["w1", "x"], asked: [] });
  });

  test("a quick roll that was refused says why too, and picking Type takes the words away (LP117-6)", async () => {
    const save = await opened(["w1", "x"], DEX, room(ROOM), { rollNow: { sources: [] }, states: { "token:x": { way: "server" } } });
    assert.deepEqual([save.alerts(), save.sent.length], [["Type Shape's bonus, or pick Type."], 0]);
    await save.pickFor("Shape", "Type");
    assert.deepEqual(save.alerts(), []);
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
  const set = pickWay(beside, shape, "server");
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
  assert.deepEqual(stateOf(page, dead), { way: "server", mark: "skip" });
  assert.equal(stateOf(chooseForAll(page, "server"), dead).mark, "skip", "the choice for all takes nobody in");
  const back = mark(page, dead.holder, null);
  assert.deepEqual(stateOf(back, dead), { way: "server" }, "at once the way the choice shows, before anyone pressed it");
  assert.deepEqual(stateOf(chooseForAll(back, "type"), dead), { way: "type" });
  assert.deepEqual(stateOf(setAmount(page, dead.holder, 4), dead), { way: "server", mark: "skip", amount: 4 });
  // A living creature with a way of its own dies before the roll.
  const own = pickWay(setup(["w1"], DEX).page, dead, "server");
  assert.equal(stateOf(own, dead).mark, "skip");
  const player: RowBase = { ...dead, ways: ["ask", "server", "type"] };
  assert.equal(stateOf(mark({ ...page, rows: [player] }, dead.holder, null), player).way, "server", "a dead creature's player is asked only once the DM picks Ask");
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

/** A tab's storage, as the page's draft uses it. */
function withStorage(run: () => void) {
  const stored = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) } });
  try {
    run();
  } finally {
    if (before) Object.defineProperty(globalThis, "sessionStorage", before);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
}
const reloaded = (page: Page): Page => {
  assert.ok(writeSaveDraft("room", "dm", draftOf({ page, reopen: null })));
  return readSaveDraft("room", "dm")!.page;
};
const key = (t: { tokenId?: string; characterId?: string }) => creatureKey(DICE.view, t);
const only = (t: { tokenId?: string; characterId?: string }) => t.tokenId ?? t.characterId!;

/**
 * What the DM did, kept apart from the page: the choice for all, the ways
 * picked since, the bonuses typed and the marks. A mark that is not here is
 * the creature's usual one, and null is none.
 */
type Did = { all?: "server" | "type"; own: Record<string, Way>; typed: Record<string, number>; marks: Record<string, Mark | null> };
const inForce = (did: Did, x: RowBase): Mark | null => (did.marks[x.holder] === undefined ? (x.skip ? "skip" : null) : did.marks[x.holder]!);
const takesPart = (did: Did, x: RowBase) => inForce(did, x) !== "skip";
function expectedWay(did: Did, rows: readonly RowBase[], x: RowBase): Way {
  const mine = did.own[x.holder];
  if (mine && x.ways.includes(mine)) return mine;
  if (x.ways[0] === "fails" || (x.ways[0] === "ask" && !x.skip)) return x.ways[0];
  const monsters = rows.filter((r) => r.ways.includes("server") && !r.ways.includes("ask") && !r.ways.includes("fails"));
  const taking = monsters.filter((r) => takesPart(did, r));
  const known = (taking.length > 0 ? taking : monsters).some((r) => r.bonus !== null);
  if (did.all === "type" || (did.all === "server" && x.ways.includes("server") && (x.bonus !== null || did.typed[x.holder] !== undefined || !known))) return did.all;
  return x.ways[0] === "ask" ? x.ways[1]! : x.ways[0]!;
}
/** The rows as the page shows them against what the DM did. */
function agree(page: Page, did: Did, ways: ReadonlyMap<string, Way>, at: string) {
  assert.deepEqual(page.rows.map((x) => [x.name, stateOf(page, x).way, stateOf(page, x).mark ?? null]), page.rows.map((x) => [x.name, ways.get(x.holder), inForce(did, x)]), at);
}

/** What a page that rolled goes through until Apply: marks, a Skip taken off, first rolls, answers, Roll again, Ask again, a reload and an Undo, in any order. */
function afterTheRoll(r: () => number, first: ReturnType<typeof roll>, before: Did, ways: ReadonlyMap<string, Way>, setupAt: string) {
  const did: Did = { ...before, marks: { ...before.marks } };
  let page = first.page;
  let n = 0;
  let open: Record<string, RollRequest> = {};
  const log: string[] = [];
  /** Who has been rolled or asked for so far. */
  const had = new Set(page.rows.filter((x) => takesPart(did, x) && ["server", "ask"].includes(ways.get(x.holder)!)).map((x) => x.holder));
  /** The server takes all that went: every roll lands, and every request stands in place of those it replaces. */
  const taken = (send: ReturnType<typeof roll>["send"]) => {
    for (const c of send) {
      if (c.kind === "dice") {
        const rolls = c.rolls.map((x) => ({ ...x.creature, formula: "1d20", faces: [10], total: 10 }));
        page = settleTag(page, c.tag, { state: "committed", lines: [{ data: { type: "dice", tag: c.tag, to: "dm", by: "dm1", rolls } } as unknown as LogEntry] }, key);
      } else if (c.kind === "op" && c.op.t === "roll.ask") {
        for (const old of (c.op as SavePageAskFields).replaces ?? []) delete open[old.id];
        open = { ...open, [c.op.request.id]: { ...c.op.request, rev: 1, at: "2026-12-26T12:00:00.000Z" } as RollRequest };
        page = askAnswered(page, c.op.request.id, { ok: true });
      }
    }
  };
  taken(first.send);
  for (let step = 0; step < 8; step++) {
    const row = pick(r, page.rows);
    const holders = int(r, 0, 1) ? [row.holder] : page.rows.map((x) => x.holder);
    const chosen = (way: Way) => page.rows.filter((x) => holders.includes(x.holder) && ways.get(x.holder) === way && takesPart(did, x));
    const at = () => `${setupAt}; rolled: ${log.join(", ")}`;
    /** A fresh roll clears the row's result with its Fail or Pass, and never who takes part. */
    const cleared = (rows: readonly RowBase[]) => rows.forEach((x) => (did.marks[x.holder] = null));
    switch (pick(r, ["mark", "mark", "skip off", "first", "first", "answer", "roll again", "roll again", "ask again", "ask again", "reload", "undone"] as const)) {
      case "mark": {
        did.marks[row.holder] = pick(r, ["fail", "pass", "skip", null] as const);
        page = mark(page, row.holder, did.marks[row.holder]!);
        log.push(`${row.name} ${did.marks[row.holder]}`);
        break;
      }
      case "skip off": {
        const off = page.rows.filter((x) => !takesPart(did, x));
        for (const x of off) page = mark(page, x.holder, null);
        cleared(off);
        log.push("every Skip off");
        break;
      }
      case "first": {
        const waiting = (way: Way) => page.rows.filter((x) => holders.includes(x.holder) && ways.get(x.holder) === way && inForce(did, x) === null && !had.has(x.holder));
        const typed = waiting("server").filter((x) => x.bonus !== null || did.typed[x.holder] !== undefined);
        const sent = rollAgain(page, { holders, server: input(page.rows, page).server, tag: `first${n++}` });
        log.push(`first ${holders.length > 1 ? "all" : row.name}`);
        assert.deepEqual(sent.send.flatMap((c) => (c.kind === "dice" ? c.rolls.map((x) => only(x.creature!)) : [])).sort(), typed.map((x) => x.tokenId).sort(), at());
        page = sent.page;
        taken(sent.send);
        for (const x of waiting("ask")) {
          const asked = askAgain(page, { holders: [x.holder], requests: open, requestIds: () => `ask${n++}` });
          assert.equal(asked.send.length, 1, at());
          page = asked.page;
          taken(asked.send);
          had.add(x.holder);
        }
        typed.forEach((x) => had.add(x.holder));
        break;
      }
      case "answer": {
        const request = Object.values(open)[0];
        const waiting = request?.targets.filter((t) => t.total === undefined) ?? [];
        if (!request || waiting.length === 0) break;
        const answered = pick(r, waiting);
        open = { ...open, [request.id]: { ...request, targets: request.targets.map((t) => (t === answered ? { ...t, total: 12 } : t)) } };
        page = syncRequests(page, open, key);
        log.push(`${only(answered)} answers`);
        break;
      }
      case "roll again": {
        const rows = chosen("server");
        const again = rerollSaves(page, { holders, server: input(page.rows, page).server, tag: `again${n++}` });
        log.push(`roll again ${holders.length > 1 ? "all" : row.name}`);
        if (rows.some((x) => x.bonus === null && did.typed[x.holder] === undefined)) {
          assert.match(again.error ?? "", /'s bonus/, at());
          break;
        }
        assert.equal(again.error, undefined, at());
        assert.deepEqual(again.send.flatMap((c) => (c.kind === "dice" ? c.rolls.map((x) => only(x.creature!)) : [])).sort(), rows.map((x) => x.tokenId).sort(), at());
        page = again.page;
        taken(again.send);
        cleared(rows);
        rows.forEach((x) => had.add(x.holder));
        break;
      }
      case "ask again": {
        const rows = chosen("ask");
        const waiting = Object.values(open).flatMap((q) => q.targets.filter((t) => t.total === undefined).map(only));
        const again = askAgain(page, { holders, requests: open, requestIds: () => `ask${n++}` });
        log.push(`ask again ${holders.length > 1 ? "all" : row.name}`);
        assert.equal(again.error, undefined, at());
        const asked = again.send.flatMap((c) => (c.kind === "op" && c.op.t === "roll.ask" ? c.op.request.targets.map(only) : []));
        const meant = rows.map((x) => only(x.askRef!));
        assert.deepEqual(asked.filter((id) => meant.includes(id) || !waiting.includes(id)).sort(), meant.sort(), `${at()}: beside who waits already`);
        page = again.page;
        taken(again.send);
        cleared(rows);
        rows.forEach((x) => had.add(x.holder));
        break;
      }
      case "reload":
        page = reloaded(page);
        log.push("reload");
        break;
      case "undone":
        page = restoreChoices(page.id, captureChoices(page));
        log.push("undone");
        break;
    }
    agree(page, did, ways, at());
    // Whoever still waits has something to wait for or a way to go: a total to type, a roll, an ask, or an answer on its way.
    assert.deepEqual(page.rows.filter((x) => neverRolled(stateOf(page, x))).map((x) => x.holder), page.rows.filter((x) => inForce(did, x) === null && ways.get(x.holder) !== "fails" && !had.has(x.holder)).map((x) => x.holder), at());
  }
}

test("in any order of presses, picks, marks, abilities, creatures and reloads, each row follows from what holds now, and what goes out, first and again, is what the rows say", () => withStorage(() => {
  const ALL = ["w1", "w2", "w3", "w4", "x", "barrel", "thorn", "bree", "vex"];
  const PLAYED = ["character:thorn", "character:bree", "character:vex"];
  const seen = { rolled: 0, included: 0 };
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    let ids = ALL.filter(() => int(r, 0, 1) === 1);
    let save: GroupTest = DEX;
    let { page } = setup(ids, save);
    const did: Did = { own: {}, typed: {}, marks: {} };
    const log: string[] = [];
    for (let step = 0; step < 16; step++) {
      const row = page.rows.length > 0 ? pick(r, page.rows) : null;
      switch (pick(r, ["all", "all", "own", "own", "mark", "take in", "bonus", "ability", "creatures", "one", "one", "reload"] as const)) {
        case "all": {
          const all = pick(r, ["server", "type"] as const);
          did.all = all;
          did.own = Object.fromEntries(Object.entries(did.own).filter(([holder, way]) => PLAYED.includes(holder) || page.rows.some((x) => x.holder === holder && x.bonus === null && way === "server" && all === "server")));
          page = chooseForAll(page, all);
          log.push(`all ${all}`);
          break;
        }
        case "own": {
          if (!row) break;
          did.own[row.holder] = pick(r, row.ways);
          page = pickWay(page, row, did.own[row.holder]!);
          log.push(`${row.name} ${did.own[row.holder]}`);
          break;
        }
        case "mark": {
          if (!row) break;
          did.marks[row.holder] = pick(r, ["fail", "pass", "skip", null] as const);
          page = mark(page, row.holder, did.marks[row.holder]!);
          log.push(`${row.name} ${did.marks[row.holder]}`);
          break;
        }
        case "take in": {
          for (const x of page.rows.filter((x) => x.skip)) {
            did.marks[x.holder] = null;
            page = mark(page, x.holder, null);
          }
          log.push("the dead are in");
          break;
        }
        case "bonus":
          if (row?.bonus === null && save.kind !== "none") page = withState(page, row.holder, { typedBonus: (did.typed[row.holder] = int(r, 1, 5)) });
          break;
        case "ability":
          save = pick(r, [DEX, WIS, { kind: "none" }] as const);
          log.push(JSON.stringify(save));
          break;
        case "creatures":
          ids = ALL.filter(() => int(r, 0, 1) === 1);
          log.push(ids.join());
          break;
        case "one": {
          const id = pick(r, ALL);
          ids = ids.includes(id) ? ids.filter((x) => x !== id) : ALL.filter((x) => x === id || ids.includes(x));
          log.push(`${ids.includes(id) ? "in" : "out"} ${id}`);
          break;
        }
        case "reload":
          page = reloaded(page);
          log.push("reload");
          break;
      }
      page = { ...page, test: save, rows: setup(ids, save).page.rows };
      const at = `seed ${seed}: ${log.join(", ")}`;
      const ways = new Map(page.rows.map((x) => [x.holder, expectedWay(did, page.rows, x)]));
      agree(page, did, ways, at);
      const sent = roll(page, input(page.rows, page));
      const part = page.rows.filter((x) => takesPart(did, x) && save.kind !== "none");
      const untyped = part.some((x) => x.bonus === null && ways.get(x.holder) === "server" && did.typed[x.holder] === undefined);
      assert.equal(sent.error !== undefined, untyped, at);
      if (sent.error) continue;
      const of = (way: Way) => part.filter((x) => ways.get(x.holder) === way).map((x) => (way === "ask" ? only(x.askRef!) : x.tokenId)).sort();
      assert.deepEqual(sent.send.flatMap((c) => (c.kind === "dice" ? c.rolls.map((x) => only(x.creature!)) : [])).sort(), of("server"), at);
      assert.deepEqual(sent.send.flatMap((c) => (c.kind === "op" && c.op.t === "roll.ask" ? c.op.request.targets.map((x) => only(targetRef(x))) : [])).sort(), of("ask"), at);
      if (save.kind === "none" || page.rows.length === 0 || int(r, 0, 2) > 0) continue;
      seen.rolled++;
      if (part.some((x) => x.skip)) seen.included++;
      afterTheRoll(r, sent, did, ways, at);
    }
  }
  assert.ok(seen.rolled > 500 && seen.included > 100, JSON.stringify(seen));
}));

test("a creature the page does not reach freezes with the others and is neither counted nor rolled for", () => {
  const { page } = setup(["w1", "w2", "thorn"], DEX);
  const away = new Set(["token:w2", "character:thorn"]);
  assert.equal(rollWords(page), "Roll 2 saves and ask 1 player");
  assert.equal(rollWords(page, away), "Roll 1 save");
  const sent = roll(page, { ...input(page.rows, page), away });
  assert.deepEqual(sent.send.map((c) => (c.kind === "dice" ? c.rolls.map((x) => only(x.creature!)) : c.kind)), [["w1"]]);
  assert.equal(sent.page.rows.length, 3);
  assert.deepEqual(sent.page.rows.filter((x) => neverRolled(stateOf(sent.page, x))).map((x) => x.holder).sort(), [...away].sort(), "each rolls or is asked once it is back");
});

test("a fall's save rolls for a creature whose own token was deleted by the token Apply lands on, with that one's bonus (US-06)", async () => {
  const rider = (id: string) => token(id, { kind: "npc", name: "Rook", actor: { ref: "rook" } });
  const table = room({ ...ROOM, characters: { rook: character("rook", { name: "Rook", level: 1, ownerIds: [], stats: { ...structuredClone(EMPTY_PC_STATS), saves: ["dex"] }, actor: actor({ hp: { cur: 9, max: 9, temp: 0 } }) }) }, tokens: { r1: rider("r1"), r2: rider("r2") } });
  const dice: DiceView = { you: DM, view: table, srd: { monsters: [], rolls: {} } };
  const source: Page["source"] = { kind: "fall", fallId: "120:0", tokenIds: ["r1", "r2"] };
  const fallen = { source, phase: "rolled" as const, rows: groupRows(dice, source.tokenIds, DEX, false, new Map()), states: { "character:rook": { way: "server" as const } } };
  assert.deepEqual(fallen.rows.map((x) => [x.tokenId, x.bonus]), [["r1", 2]]);
  const save = await opened([], DEX, table, fallen);
  await save.remove("r1");
  assert.equal(save.page().states["character:rook"]?.gone ?? false, false);
  await save.press(save.button("Roll +2"));
  const [op] = save.sent;
  assert.ok(op?.t === "dice.roll");
  assert.deepEqual(op.rolls.map((x) => [x.creature, x.formula]), [[{ tokenId: "r2" }, "1d20+2"]]);
  const view: RoomState = { ...table, tokens: { r2: table.tokens.r2! } };
  const plan = buildPlan(mark(save.page(), "character:rook", "fail"), { ...dice, view }, [{ amount: 6 }], { plan: "plan", newId: () => "e" })!;
  assert.deepEqual(plan.targets.map((x) => x.target), [{ tokenId: "r2" }]);
  assert.deepEqual(plan.fall?.tokenIds, ["r2"]);
});

test("the DM's roll for a player who was asked by a token deleted since gives the bonus that the server no longer knows (US-12)", async () => {
  // The page's rows hold the bonus Rook had as they rolled, and the roll takes the one of now (US-16).
  const { table, page } = rookAsked();
  const { r1: _gone, ...tokens } = table.tokens;
  for (const lost of [false, true]) {
    const save = await opened([], DEX, table, page);
    if (lost) await save.remove("r1");
    await save.press(save.button("Roll +2"));
    const [op] = save.sent;
    assert.ok(op?.t === "roll.dice");
    assert.deepEqual([op.rollId, op.target, op.bonus], ["old", { tokenId: "r1" }, lost ? 2 : undefined]);
    const rolled = resolveDiceOp(op, lost ? { ...table, tokens } : table, { draw: () => 12, batch: "b" });
    assert.ok(rolled.ok);
    const after = apply(lost ? { ...table, tokens } : table, rolled.op, DM, 9);
    assert.deepEqual([after.rolls.old!.targets[0]!.total, after.rolls.old!.targets[0]!.dice?.formula], [14, "1d20+2"]);
    leave();
  }
});

test("a row whose roll is on its way keeps the token that the roll names until it lands, then takes the one Apply lands on (US-06)", () => {
  const rider = (id: string) => token(id, { kind: "npc", name: "Rook", actor: { ref: "rook" } });
  const table = room({ ...ROOM, characters: { rook: character("rook", { name: "Rook", ownerIds: [] }) }, tokens: { r1: rider("r1"), r2: rider("r2") } });
  const rows = groupRows({ you: DM, view: table, srd: { monsters: [], rolls: {} } }, ["r1", "r2"], DEX, false, new Map());
  const page: Page = { ...newPage({ id: "p", sceneId: "s1", source: { kind: "fall", fallId: "120:0", tokenIds: ["r1", "r2"] }, test: DEX, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true } }), phase: "rolled", rows, states: { "character:rook": { way: "server", batch: { tag: "t", part: 0 } } }, rolls: [{ tag: "t", holders: ["character:rook"], state: "sending" }] };
  const view: RoomState = { ...table, tokens: { r2: table.tokens.r2! } };
  assert.equal(seated(page, view), page);
  const line = { id: "l", seq: 1, at: "2026-10-31T00:00:00.000Z", data: { type: "dice", by: "dm1", to: "dm", tag: "t", rolls: [{ formula: "1d20+2", faces: [15], total: 17, tokenId: "r1" }] } } as unknown as LogEntry;
  const landed = rollSettled(page, "t", { state: "committed", lines: [line] }, (t) => creatureKey(view, t));
  assert.equal(stateOf(landed, rows[0]!).rolled?.total, 17);
  assert.deepEqual(seated(landed, view).rows.map((x) => [x.tokenId, x.target]), [["r2", { tokenId: "r2" }]]);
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
