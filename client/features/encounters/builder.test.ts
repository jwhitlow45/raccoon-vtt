import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { SavedEncounter, SavedEncounterMonster, Viewer } from "#shared/model.ts";
import type { ClientOp, Op, SavedEncounterPatch, ServerMessage } from "#shared/protocol.ts";
import { customMonster, DM, room as roomState } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { SAID_MS, SaidWords, type Said } from "../../lib/said.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { Draft } from "./draft.ts";
import type { PlaceChoices } from "./kept.ts";

/*
 * The encounter editor over a real room store and a server of its own,
 * while a second DM, or this DM's second device, changes the same
 * encounter: the label on Save, what a save sends, and the words, shown
 * and spoken. Server rendering keeps no state between renders and runs no
 * effects, so the editor's spoken region and its effect are kept here, and
 * it is drawn again after each step, as a commit would. The encounter
 * itself is kept by the Room page's scope, as in the app.
 */

const speechKey = Symbol.for("encounter-builder-speech");
type Effect = { run(): void; deps: readonly unknown[] };
let region: Said = { key: 0, text: "" };
let words = new SaidWords((next) => void (region = next));
let say = (text: string) => words.say(text);
let effects: Effect[] = [];
let committed: Effect[] = [];
(globalThis as Record<symbol, unknown>)[speechKey] = {
  said: () => [region, say],
  effect: (run: () => void, deps: readonly unknown[]) => void effects.push({ run, deps }),
  header: (now: Header) => void (header = now),
};
type Header = { onBack(): void; menu: { items: readonly { id: string; title: string }[]; onPick(id: string): void } | null };
let header: Header | null = null;
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/encounters/EncountersPanel.tsx")) return result;
    let source = String(result.source);
    for (const [hook, name] of [["useSaid(", "said("], ["useEffect(", "effect("], ["usePanelHeader(", "header("]] as const) {
      assert.ok(source.includes(hook), `the editor still uses ${hook}`);
      source = source.replaceAll(hook, `globalThis[Symbol.for("encounter-builder-speech")].${name}`);
    }
    return { ...result, source };
  },
});
(globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {} };

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { drawn } = await import("../../components/testing/drawn.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ActionRow, Foot, Main } = await import("../../components/kinds/index.ts");
const { Notice } = await import("../../components/Notice.tsx");
const { openKept } = await import("./keep.ts");
const { keptEncounterSlot } = await import("./kept.ts");
const { AddMonsters, Builder } = await import("./EncountersPanel.tsx");

const CO_DM: Viewer = { memberId: "dm2", role: "dm" };
const goblins = (count: number): SavedEncounterMonster => ({ monsterId: "goblin", count });
const ogre: SavedEncounterMonster = { monsterId: "ogre", count: 1 };
const wolf: SavedEncounterMonster = { monsterId: "wolf", count: 1 };

type El = ReactElement<Record<string, unknown>>;

function find(node: ReactNode, test: (el: El) => boolean, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const child of node) find(child as ReactNode, test, out);
  else if (isValidElement<Record<string, unknown>>(node)) {
    if (test(node)) out.push(node);
    // A row of buttons takes them as named props and not as children.
    for (const held of Object.values(node.props)) if (typeof held === "object") find(held as ReactNode, test, out);
  }
  return out;
}

/** The editor open on Crypt, two goblins, or on a new encounter. */
function editor(opened: "crypt" | "new" = "crypt") {
  /** The panel shows anew, so its spoken region starts empty and its effects run. */
  const mount = () => {
    region = { key: 0, text: "" };
    words = new SaidWords((next) => void (region = next));
    say = (text) => words.say(text);
    committed = [];
  };
  mount();
  const crypt: SavedEncounter = { id: "crypt", rev: 0, name: "Crypt", monsters: [goblins(2)] };
  const monsters = Object.fromEntries([["goblin", "Goblin"], ["ogre", "Ogre"], ["wolf", "Wolf"]].map(([id, name]) => [id!, customMonster(id!, { name: name! })]));
  const server = new LocalServer(roomState({ monsters, savedEncounters: { crypt } }), DM, "s1");
  const outbox = new FakeOutbox();
  const clock = new FakeClock();
  const store = createRoomStore({ roomId: "R1", you: DM, clock, random: () => 0.5, clientId: "c1" });
  store.setOutbox(outbox);
  const connect = () => {
    store.suspend();
    const hello = store.prepareHello();
    store.setConnection("open");
    store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
    applyTestHistory(store, hello.resumeFrom - 1);
  };
  connect();
  outbox.sent = [];

  // Server rendering reads a store's first state, so this one's first is its latest.
  let followers = 0;
  const latest = {
    ...store.store,
    getInitialState: store.store.getState,
    subscribe: (listener: Parameters<typeof store.store.subscribe>[0]) => {
      followers += 1;
      const stop = store.store.subscribe(listener);
      return () => ((followers -= 1), stop());
    },
  };
  const scope = new RoomScope();
  const kept = scope.get(keptEncounterSlot);
  const open = () => {
    const now = kept.store.getState().open;
    assert.ok(now, "an encounter is open");
    return now;
  };
  let shown = true;
  /** What each draw that differed showed in its notice and held in its spoken region. */
  const draws: { notice: string; region: Said }[] = [];
  const draw = () => {
    effects = [];
    const tree = render();
    const notice = find(tree, (el) => el.type === Notice).map((el) => String(el.props.children)).join();
    const [status, ...others] = find(tree, (el) => el.props.role !== undefined);
    assert.ok(status?.props.role === "status" && others.length === 0, "one live region, mounted from the first draw on");
    const said = status.props.children as ReactElement<{ children: string }>;
    const now = { notice, region: { key: Number(said.key), text: said.props.children } };
    if (JSON.stringify(now) !== JSON.stringify(draws.at(-1))) draws.push(now);
    effects.forEach((effect, i) => {
      if (!committed[i] || effect.deps.some((dep, d) => !Object.is(dep, committed[i]!.deps[d]))) effect.run();
    });
    committed = effects;
    return tree;
  };
  const render = () =>
    drawn(Builder, { open: open(), srd: { list: [], byId: new Map(), failed: false } as never, close: (() => {}) as never, }, (child) =>
      createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: latest, actions: store, ui: store.ui, children: child } as never) }),
    );
  /** Place on the map, then Save. */
  const steps = () => find(draw(), (el) => el.type === Main) as ReactElement<{ children: string; why?: string; players?: string; faces: readonly { words: string }[]; onClick(): void }>[];
  const saveButton = () => steps()[1]!;
  const receive = (msg: ServerMessage) => {
    if (msg.t === "ev") store.applyEv(msg);
    if (shown) draw();
  };
  const sent = () => {
    const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op as ClientOp }] : []));
    outbox.sent = [];
    return ops;
  };
  const external = (op: Op) => server.external(op, CO_DM)!;
  openKept(kept, latest, opened === "crypt" ? "crypt" : null);
  draw();
  return {
    server,
    connect: () => (connect(), draw()),
    /** Another panel tab, or the sheet's X: the panel unmounts. */
    shut: () => void (shown = false),
    comeBack() {
      shown = true;
      mount();
      draw();
    },
    /** One press on the header's back button. */
    back() {
      draw();
      header!.onBack();
    },
    remove() {
      draw();
      const [item, ...others] = header!.menu!.items;
      assert.deepEqual([item!.title, others], ["Delete encounter", []]);
      header!.menu!.onPick(item!.id);
    },
    open: () => kept.store.getState().open,
    /** The room's answer to a reconnect that asks whether a create landed. */
    recordOf(held: boolean) {
      const asks = outbox.sent.flatMap((m) => (m.t === "ids" ? [m] : []));
      assert.ok(asks.length > 0, "the page asks the room about its create");
      for (const { k, ids } of asks) store.receiveIds({ t: "ids", k, held: held ? ids : [], notHeld: held ? [] : ids, pending: [] });
      outbox.sent = outbox.sent.filter((m) => m.t !== "ids");
    },
    reconnect: connect,
    /** Offline until the next connect, for this long. */
    offline: (ms: number, work: () => void) => (store.suspend(), work(), clock.advance(ms)),
    /** How many listeners of the room's the editor has on. */
    followers: () => followers,
    end: () => scope.dispose(),
    unsaved: () => kept.store.getState().unsaved,
    choices: () => find(draw(), (el) => el.props.onChoose !== undefined)[0] as ReactElement<{ choices: PlaceChoices; onChoose(next: PlaceChoices): void }>,
    sent,
    receive,
    external,
    /** Another DM's save, its frame in at once. */
    coDm: (patch: SavedEncounterPatch) => receive(external({ t: "savedEncounter.update", encounterId: "crypt", patch } as Op)),
    answer: (ops = sent()) => server.batch(ops).forEach(receive),
    /** The server refuses the ops, which it reads as none it knows. */
    refuse: (ops = sent()) => server.batch(ops.map(({ n }) => ({ n, op: { t: "nothing" } }))).forEach(receive),
    edit(change: Partial<Draft>) {
      const list = find(draw(), (el) => el.type === AddMonsters)[0] as ReactElement<{ draft: Draft; onAdd(next: Draft): void }>;
      list.props.onAdd({ ...list.props.draft, ...change });
      draw();
    },
    save() {
      assert.equal(saveButton().props.why, undefined, "Save can be pressed");
      saveButton().props.onClick();
      draw();
    },
    /** The label on Save, and "off" where it can't be pressed. */
    label: () => `${saveButton().props.children}${saveButton().props.why ? " (off)" : ""}`,
    steps,
    /** Which of the two is solid. */
    turn: () => find(draw(), (el) => el.type === ActionRow && el.props.turn !== undefined)[0]!.props.turn,
    /** The words over them. */
    footWords: () => renderToStaticMarkup(createElement("p", null, find(draw(), (el) => el.type === Foot)[0]!.props.line as ReactNode)).replaceAll(/<\/?(?:p|strong)[^>]*>/g, ""),
    menu: () => (draw(), header!.menu),
    list: () => (find(draw(), (el) => el.type === AddMonsters)[0]!.props.draft as Draft).monsters,
    name: () => (find(draw(), (el) => el.type === AddMonsters)[0]!.props.draft as Draft).name,
    words: () => find(draw(), (el) => el.type === Notice).map((el) => String(el.props.children)),
    toasts: () => store.store.getState().toasts.map((t) => t.text),
    room: (of = "crypt") => server.state.savedEncounters[of],
    id: () => open().id,
    draw,
    draws: () => draws,
    /** Each utterance, in order: words that came into the region, once for each node that brought them. */
    heard: () => {
      draw();
      return draws.flatMap((d, i) => (d.region.text !== "" && d.region.key !== draws[i - 1]?.region.key ? [d.region.text] : []));
    },
  };
}

const CHANGED = "This encounter has changed.";

// The region's words wait ten seconds to go.
beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

describe("Save while the room's copy stands still", () => {
  test("Saved, Save for an edit and back once it is taken back, and Saved from the press on", () => {
    const e = editor();
    assert.equal(e.label(), "Saved (off)");
    e.edit({ monsters: [goblins(3)] });
    assert.equal(e.label(), "Save");
    e.edit({ monsters: [goblins(2)] });
    assert.equal(e.label(), "Saved (off)");
    e.edit({ monsters: [goblins(3)] });
    e.save();
    assert.equal(e.label(), "Saved (off)", "while the answer is out");
    e.answer();
    assert.equal(e.label(), "Saved (off)");
    assert.deepEqual(e.room()?.monsters, [goblins(3)]);
    assert.deepEqual(e.words(), []);
  });

  test("a new encounter reads Save, then Saved from the press on, and Save again if it was refused", () => {
    const e = editor("new");
    assert.equal(e.label(), "Save (off)");
    e.edit({ name: "Gate", monsters: [wolf] });
    assert.equal(e.label(), "Save");
    e.save();
    const id = e.id()!;
    assert.deepEqual([e.label(), e.words()], ["Saved (off)", []]);
    const first = e.sent();
    e.refuse(first);
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [wolf], []], "the draft stays, and nobody deleted anything");
    e.save();
    assert.notEqual(e.id(), id);
    e.answer();
    assert.deepEqual([e.label(), e.words(), e.room(e.id()!)?.name], ["Saved (off)", [], "Gate"]);
  });

  test("a refused save keeps the draft and offers Save again, which sends the same", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), ogre] });
    e.save();
    const first = e.sent();
    e.refuse(first);
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [goblins(2), ogre], []]);
    e.save();
    const again = e.sent();
    assert.deepEqual(again.map((s) => s.op), first.map((s) => s.op));
    e.answer(again);
    assert.deepEqual([e.label(), e.room()?.monsters], ["Saved (off)", [goblins(2), ogre]]);
  });

  test("an edit made while a save is out is offered on its own, and a refusal of the first offers both", () => {
    const e = editor();
    e.edit({ name: "Gate" });
    e.save();
    e.edit({ monsters: [goblins(2), wolf] });
    assert.equal(e.label(), "Save");
    e.refuse();
    e.save();
    assert.deepEqual(e.sent().map((s) => (s.op as { patch?: unknown }).patch), [{ name: "Gate", monsters: [goblins(2), wolf] }]);
  });

  test("a second save waits for the first and sends only what that one did not", () => {
    const e = editor();
    e.edit({ name: "Gate" });
    e.save();
    e.edit({ monsters: [goblins(2), wolf] });
    e.save();
    const patches = (ops: { op: unknown }[]) => ops.map((s) => (s.op as { patch?: unknown }).patch);
    const first = e.sent();
    assert.deepEqual([patches(first), e.label()], [[{ name: "Gate" }], "Saved (off)"]);
    e.answer(first);
    const second = e.sent();
    assert.deepEqual([patches(second), e.label()], [[{ monsters: [goblins(2), wolf] }], "Saved (off)"]);
    e.answer(second);
    assert.deepEqual([e.label(), e.words(), e.room()?.name, e.room()?.monsters], ["Saved (off)", [], "Gate", [goblins(2), wolf]]);
  });

  test("a name with half a character in it is saved whole, and reads Saved", () => {
    const e = editor();
    e.edit({ name: "Gate \ud83d" });
    e.save();
    e.answer();
    assert.deepEqual([e.label(), e.room()?.name], ["Saved (off)", "Gate \ufffd"]);
  });

  test("a save whose answer was lost with the connection reads by what the room holds", () => {
    for (const reached of [true, false]) {
      const e = editor();
      e.edit({ monsters: [goblins(2), ogre] });
      e.save();
      const ops = e.sent();
      if (reached) e.server.batch(ops);
      e.connect();
      if (!reached) e.answer();
      assert.deepEqual([e.label(), e.list(), e.words(), e.room()?.monsters], ["Saved (off)", [goblins(2), ogre], [], [goblins(2), ogre]]);
    }
  });
});

describe("the two steps in the editor's foot", () => {
  test("Save is solid while there is something to save, and Place on the map once it is saved, each with room for all its words", () => {
    const e = editor("new");
    assert.equal(e.turn(), "second");
    e.edit({ name: "Gate", monsters: [wolf] });
    assert.equal(e.turn(), "second");
    e.save();
    assert.equal(e.turn(), "first");
    e.edit({ monsters: [goblins(1)] });
    assert.equal(e.turn(), "second");
    assert.deepEqual(e.steps().map((b) => b.props.faces.map((f) => f.words)), [["Place on the map", "Place on the map"], ["Save", "Saved"]]);
  });

  test("each that can't be pressed says why", () => {
    const e = editor("new");
    const why = () => e.steps().map((b) => b.props.why);
    assert.deepEqual(why(), ["Add monsters to place them.", "Name it to save it."]);
    e.edit({ monsters: [wolf] });
    assert.deepEqual(why(), [undefined, "Name it to save it."]);
    assert.ok(e.footWords().endsWith("<div>Name it to save it.</div>"), "in sight too");
    e.edit({ name: "Gate" });
    assert.deepEqual(why(), [undefined, undefined]);
    assert.ok(!e.footWords().includes("Name it"));
    e.save();
    assert.deepEqual(why(), [undefined, "Every change is saved."]);
  });

  test("Place on the map wears the eye until the encounter is placed hidden", () => {
    const e = editor();
    assert.equal(e.steps()[0]!.props.players, "show");
    e.choices().props.onChoose({ hidden: true, addToFight: true });
    assert.equal(e.steps()[0]!.props.players, undefined);
  });

  test("the foot says what the monsters cost, and a save that failed in its place", () => {
    const e = editor();
    assert.equal(e.footWords(), "900 XP · no party level to weigh it by");
    e.edit({ party: [{ count: 4, level: 5 }] });
    assert.equal(e.footWords(), "900 XP · Low, 1,100 XP left");
    e.edit({ party: null, monsters: [goblins(1), { monsterId: "gone", count: 2 }] });
    assert.equal(e.footWords(), "450 XP · without 2 creatures");
  });

  test("the page's menu deletes a saved encounter, and a new one has none", () => {
    assert.equal(editor("new").menu(), null);
    assert.equal(editor().menu()?.items[0]?.title, "Delete encounter");
  });
});

describe("Save after another DM saved the same encounter", () => {
  test("an editor with nothing changed takes the new copy and stays on Saved, and says so only for what went", () => {
    const e = editor();
    e.coDm({ monsters: [goblins(2), ogre], name: "Crypt gate" });
    assert.deepEqual([e.label(), e.list(), e.name(), e.words()], ["Saved (off)", [goblins(2), ogre], "Crypt gate", []]);
    e.coDm({ monsters: [goblins(1)] });
    assert.deepEqual([e.label(), e.list(), e.words()], ["Saved (off)", [goblins(1)], [`${CHANGED} No longer in it: Goblin ×1, Ogre ×1.`]]);
    e.coDm({ monsters: [goblins(2), ogre] });
    assert.deepEqual(e.words(), [], "they are back");
    e.edit({ monsters: [goblins(2), ogre, wolf] });
    assert.deepEqual(e.words(), [], "an edit made since is no clash");
  });

  test("what went is named over several saves, until this DM's next save", () => {
    const e = editor();
    e.coDm({ monsters: [ogre] });
    e.coDm({ monsters: [wolf] });
    assert.deepEqual(e.words(), [`${CHANGED} No longer in it: Goblin ×2, Ogre ×1.`]);
    e.edit({ name: "Gate" });
    assert.deepEqual(e.words(), [`${CHANGED} No longer in it: Goblin ×2, Ogre ×1.`]);
    e.save();
    assert.deepEqual(e.words(), []);
  });

  test("a monster counts over its lines, in its lair and out", () => {
    const e = editor();
    e.edit({ monsters: [goblins(3)] });
    e.coDm({ monsters: [goblins(2), { ...goblins(3), inLair: true }] });
    assert.deepEqual(e.words(), [`${CHANGED} Saved but not in your list: Goblin ×2. Saving replaces that with yours.`]);
  });

  test("a rename sends only the name, and the other DM's ogre shows and stays", () => {
    const e = editor();
    e.edit({ name: "Crypt gate" });
    e.coDm({ monsters: [goblins(2), ogre] });
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [goblins(2), ogre], [`${CHANGED} Saving keeps those changes and adds yours.`]]);
    e.save();
    const ops = e.sent();
    assert.deepEqual(ops.map((s) => s.op), [{ t: "savedEncounter.update", encounterId: "crypt", patch: { name: "Crypt gate" } }]);
    e.answer(ops);
    assert.deepEqual([e.label(), e.words(), e.room()?.monsters], ["Saved (off)", [], [goblins(2), ogre]]);
    e.edit({ name: "Crypt" });
    assert.deepEqual([e.label(), e.words()], ["Save", []], "a later edit has nothing to do with it");
  });

  test("the words stop promising to keep their changes once this DM edits a part that took one", () => {
    const e = editor();
    e.edit({ name: "Gate" });
    e.coDm({ monsters: [goblins(5), ogre], party: [{ count: 5, level: 3 }] });
    assert.deepEqual(e.words(), [`${CHANGED} Saving keeps those changes and adds yours.`]);
    e.edit({ name: "Gate at dusk" });
    assert.deepEqual(e.words(), [`${CHANGED} Saving keeps those changes and adds yours.`], "the name took nothing");
    e.edit({ monsters: [goblins(4)] });
    assert.deepEqual([e.label(), e.words()], ["Save", []]);
    e.edit({ monsters: [goblins(5), ogre] });
    assert.deepEqual(e.words(), []);
    e.coDm({ party: [{ count: 4, level: 3 }] });
    assert.deepEqual(e.words(), [`${CHANGED} Saving keeps those changes and adds yours.`], "a change since is kept");
  });

  test("both lists changed: this one stays, the words name what a save takes out before it and after it", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.coDm({ monsters: [goblins(3), ogre] });
    assert.deepEqual([e.label(), e.list()], ["Save", [goblins(2), wolf]]);
    assert.deepEqual(e.words(), [`${CHANGED} Saved but not in your list: Goblin ×1, Ogre ×1. Saving replaces that with yours.`]);
    e.edit({ monsters: [goblins(3), wolf] });
    assert.deepEqual(e.words(), [`${CHANGED} Saved but not in your list: Ogre ×1. Saving replaces that with yours.`], "as the list stands now");
    e.save();
    e.answer();
    assert.deepEqual([e.label(), e.room()?.monsters], ["Saved (off)", [goblins(3), wolf]]);
    assert.deepEqual(e.words(), [`${CHANGED} No longer in it: Ogre ×1.`]);
  });

  test("a list made the same as the other DM's leaves nothing to save or say", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.coDm({ monsters: [goblins(2), wolf, ogre] });
    e.edit({ monsters: [goblins(2), wolf, ogre] });
    assert.deepEqual([e.label(), e.words()], ["Saved (off)", []]);
  });

  test("two names and two parties: each clash is named, and a list with nothing missing is only different", () => {
    const e = editor();
    e.edit({ name: "Gate", party: [{ count: 4, level: 3 }], monsters: [goblins(4)] });
    e.coDm({ name: "Tomb", party: [{ count: 5, level: 3 }], monsters: [goblins(1)] });
    assert.deepEqual(e.words(), [`${CHANGED} Its saved name is "Tomb". Its saved monsters are different. Its saved party is different. Saving replaces that with yours.`]);
  });

  test("their save reaches the server just before this one: theirs stands, and the words name what the next press takes out", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    const theirs = e.external({ t: "savedEncounter.update", encounterId: "crypt", patch: { monsters: [goblins(2), ogre] } } as Op);
    e.save();
    const ops = e.sent();
    e.receive(theirs);
    assert.deepEqual([e.label(), e.list()], ["Saved (off)", [goblins(2), wolf]], "the save is on its way");
    e.answer(ops);
    const short = `${CHANGED} Saved but not in your list: Ogre ×1. Saving replaces that with yours.`;
    assert.deepEqual([e.label(), e.words(), e.room()?.monsters], ["Save", [short], [goblins(2), ogre]]);
    assert.deepEqual([e.sent(), e.toasts()], [[], []], "nothing goes out by itself, and nothing is said twice");
    e.save();
    e.answer();
    assert.deepEqual([e.label(), e.words(), e.room()?.monsters], ["Saved (off)", [`${CHANGED} No longer in it: Ogre ×1.`], [goblins(2), wolf]]);
  });

  test("their save crosses one whose editor was left since: both lists' monsters are saved", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.save();
    const ops = e.sent();
    e.back();
    assert.equal(e.open(), null);
    e.shut();
    e.receive(e.external({ t: "savedEncounter.update", encounterId: "crypt", patch: { monsters: [goblins(2), ogre] } } as Op));
    e.answer(ops);
    e.answer();
    assert.deepEqual([e.room()?.monsters, e.toasts()], [[goblins(2), ogre, wolf], ["Encounter Crypt had changed meanwhile. Both changes are saved."]]);
  });

  test("a save refused for another reason says why, with the panel shut too", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.save();
    e.shut();
    e.refuse();
    assert.deepEqual([e.toasts().length, e.unsaved()], [1, true]);
  });

  test("a list edited again after the press is no clash with this DM's own save", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.coDm({ monsters: [goblins(2), ogre] });
    e.save();
    const ops = e.sent();
    e.edit({ monsters: [goblins(2)] });
    e.answer(ops);
    assert.deepEqual([e.label(), e.words()], ["Save", [`${CHANGED} No longer in it: Ogre ×1.`]]);
  });

  test("a new encounter another DM changed before the answer to its first save: the words name what theirs holds", () => {
    const e = editor("new");
    e.edit({ name: "Gate", monsters: [wolf] });
    e.save();
    const [mine] = e.server.batch(e.sent());
    assert.ok(mine?.t === "ev");
    const theirs = e.external({ t: "savedEncounter.update", encounterId: e.id()!, patch: { monsters: [ogre] } } as Op);
    assert.ok(theirs.t === "ev");
    e.receive({ ...theirs, acks: mine.acks! });
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [wolf], [`${CHANGED} Saved but not in your list: Ogre ×1. Saving replaces that with yours.`]]);
  });

  test("their save reaches the server just after this one: their list shows, and the words name this DM's wolf", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.save();
    e.answer();
    e.coDm({ monsters: [goblins(2), ogre] });
    assert.deepEqual([e.label(), e.list(), e.words()], ["Saved (off)", [goblins(2), ogre], [`${CHANGED} No longer in it: Wolf ×1.`]]);
  });

  test("a save refused after theirs came in keeps this list, offers Save and says what it would take out", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.save();
    const ops = e.sent();
    e.coDm({ monsters: [goblins(2), ogre] });
    e.refuse(ops);
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [goblins(2), wolf], [`${CHANGED} Saved but not in your list: Ogre ×1. Saving replaces that with yours.`]]);
  });
});

describe("an undo, and a deletion elsewhere", () => {
  test("a save taken back shows the list as it was, and says what went in words that hold for this DM's own Undo setup too", () => {
    for (const by of [DM, CO_DM]) {
      const e = editor();
      e.edit({ monsters: [goblins(2), ogre] });
      e.save();
      e.answer();
      e.receive(e.server.external({ t: "savedEncounter.update", encounterId: "crypt", patch: { monsters: [goblins(2)] } } as Op, by)!);
      assert.deepEqual([e.label(), e.list(), e.words()], ["Saved (off)", [goblins(2)], ["This encounter has changed. No longer in it: Ogre ×1."]]);
    }
  });

  test("a deleted encounter keeps the draft, says so, and saving makes it again under an id of its own", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.receive(e.external({ t: "savedEncounter.delete", encounterId: "crypt" } as Op));
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [goblins(2), wolf], ["This encounter was deleted. Saving makes it again."]]);
    e.save();
    assert.notEqual(e.id(), "crypt");
    e.answer();
    assert.deepEqual([e.label(), e.words(), e.room(e.id()!)?.monsters, e.room()], ["Saved (off)", [], [goblins(2), wolf], undefined]);
  });

  test("a deletion taken back goes on from there: an unchanged draft reads Saved, a changed one Save", () => {
    for (const changed of [false, true]) {
      const e = editor();
      const before = e.room()!;
      if (changed) e.edit({ monsters: [goblins(2), wolf] });
      e.receive(e.external({ t: "savedEncounter.delete", encounterId: "crypt" } as Op));
      const { rev: _rev, ...encounter } = before;
      e.receive(e.external({ t: "savedEncounter.create", encounter } as Op));
      assert.deepEqual([e.label(), e.words()], [changed ? "Save" : "Saved (off)", []]);
    }
  });

  test("a save already on its way when the encounter goes is refused, and the draft can be saved again", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.save();
    const ops = e.sent();
    e.receive(e.external({ t: "savedEncounter.delete", encounterId: "crypt" } as Op));
    e.answer(ops);
    assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [goblins(2), wolf], ["This encounter was deleted. Saving makes it again."]]);
  });
});

describe("the words as a screen reader hears them", () => {
  const short = `${CHANGED} Saved but not in your list: Ogre ×1. Saving replaces that with yours.`;

  test("the notice shows first with the region still empty, then its words come into the region, once however often the editor is drawn", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.coDm({ monsters: [goblins(2), ogre] });
    e.draw();
    e.draw();
    const [first, second, ...more] = e.draws().filter((d) => d.notice !== "");
    assert.deepEqual([first!.notice, first!.region.text], [short, ""]);
    assert.deepEqual([second!.notice, second!.region.text, more], [short, short, []]);
    assert.deepEqual(e.heard(), [short]);
    assert.ok(e.draws().every((d) => d.notice !== "" || d.region.text === ""), "nothing is said without a notice");
  });

  test("they leave the region after ten seconds while the notice stays, and an edit that keeps them says nothing again", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.coDm({ monsters: [goblins(2), ogre] });
    e.draw();
    mock.timers.tick(SAID_MS);
    e.draw();
    const { notice, region: now } = e.draws().at(-1)!;
    assert.deepEqual([notice, now.text], [short, ""]);
    e.edit({ monsters: [goblins(2), { ...wolf, count: 2 }] });
    assert.deepEqual([e.words(), e.heard()], [[short], [short]]);
  });

  test("changed words are said, words that no longer hold go at once, and the same words are said again when they are true again", () => {
    const e = editor();
    e.edit({ monsters: [goblins(1), wolf] });
    e.coDm({ monsters: [goblins(2), ogre] });
    e.edit({ monsters: [goblins(2), wolf] });
    e.edit({ monsters: [goblins(2), ogre] });
    e.draw();
    assert.deepEqual([e.words(), e.draws().at(-1)!.region.text], [[], ""]);
    e.edit({ monsters: [goblins(2), wolf] });
    e.coDm({ monsters: [goblins(2)] });
    e.coDm({ monsters: [goblins(2), ogre] });
    const both = `${CHANGED} Saved but not in your list: Goblin ×1, Ogre ×1. Saving replaces that with yours.`;
    const none = `${CHANGED} Its saved monsters are different. Saving replaces that with yours.`;
    assert.deepEqual(e.heard(), [both, short, none, short]);
  });

  test("a deletion is said too", () => {
    const e = editor();
    e.receive(e.external({ t: "savedEncounter.delete", encounterId: "crypt" } as Op));
    assert.deepEqual(e.heard(), ["This encounter was deleted. Saving makes it again."]);
  });
});

describe("an encounter left open while its panel is shut", () => {
  test("a changed one and a new one come back as they were left, and count as unsaved meanwhile", () => {
    for (const opened of ["crypt", "new"] as const) {
      const e = editor(opened);
      assert.equal(e.unsaved(), false, "nothing changed yet");
      e.edit({ name: "Gate", monsters: [goblins(3), wolf] });
      e.shut();
      assert.equal(e.unsaved(), true);
      e.comeBack();
      assert.deepEqual([e.label(), e.name(), e.list()], ["Save", "Gate", [goblins(3), wolf]]);
      e.back();
      assert.ok(e.open(), "Back still asks before it leaves");
    }
  });

  test("one with nothing changed comes back too, counts for nothing, and one press on Back leaves it", () => {
    for (const opened of ["crypt", "new"] as const) {
      const e = editor(opened);
      e.shut();
      e.comeBack();
      assert.deepEqual([e.id(), e.unsaved()], [opened === "new" ? null : "crypt", false]);
      e.back();
      assert.equal(e.open(), null);
    }
  });

  test("a save that lands counts no more, and one refused while the panel is shut counts again", () => {
    for (const opened of ["crypt", "new"] as const) {
      const e = editor(opened);
      e.edit({ name: "Gate", monsters: [wolf] });
      e.save();
      e.shut();
      const first = e.sent();
      assert.equal(e.unsaved(), false, "the save is on its way");
      e.refuse(first);
      assert.equal(e.unsaved(), true);
      e.comeBack();
      assert.deepEqual([e.label(), e.list(), e.words()], ["Save", [wolf], []]);
      e.save();
      e.shut();
      e.answer();
      assert.equal(e.unsaved(), false);
      e.comeBack();
      assert.deepEqual([e.label(), e.words(), e.room(e.id()!)?.name], ["Saved (off)", [], "Gate"]);
    }
  });

  test("another DM's save meanwhile shows in the words, said once as the panel comes back", () => {
    const e = editor();
    e.edit({ monsters: [goblins(2), wolf] });
    e.shut();
    e.coDm({ monsters: [goblins(2), ogre] });
    e.comeBack();
    const short = `${CHANGED} Saved but not in your list: Ogre ×1. Saving replaces that with yours.`;
    assert.deepEqual([e.label(), e.list(), e.words(), e.heard()], ["Save", [goblins(2), wolf], [short], [short]]);
  });

  test("one deleted meanwhile says so, and counts as unsaved only where this DM changed it", () => {
    for (const changed of [true, false]) {
      const e = editor();
      if (changed) e.edit({ monsters: [goblins(2), wolf] });
      e.shut();
      e.receive(e.external({ t: "savedEncounter.delete", encounterId: "crypt" } as Op));
      assert.equal(e.unsaved(), changed);
      e.comeBack();
      assert.deepEqual([e.label(), e.words()], ["Save", ["This encounter was deleted. Saving makes it again."]]);
    }
  });

  test("changes taken back by hand count no more, and Delete encounter leaves nothing open", () => {
    const e = editor();
    e.edit({ monsters: [wolf] });
    e.edit({ monsters: [goblins(2)] });
    assert.equal(e.unsaved(), false);
    e.edit({ monsters: [wolf] });
    e.remove();
    assert.deepEqual([e.open(), e.unsaved(), e.sent().map((s) => s.op.t)], [null, false, ["savedEncounter.delete"]]);
  });

  test("Placement's choices come back, and stay through a new encounter's first save", () => {
    const e = editor("new");
    assert.deepEqual(e.choices().props.choices, { hidden: false, addToFight: true });
    e.choices().props.onChoose({ hidden: true, addToFight: false });
    assert.equal(e.unsaved(), false, "a choice is nothing Save would send");
    e.shut();
    e.comeBack();
    assert.deepEqual(e.choices().props.choices, { hidden: true, addToFight: false });
    e.edit({ name: "Gate", monsters: [wolf] });
    e.save();
    e.answer();
    assert.deepEqual(e.choices().props.choices, { hidden: true, addToFight: false });
  });

  test("a new encounter whose answer was lost with the connection stays on its way until the room says, and follows its fresh id", () => {
    for (const landed of [true, false]) {
      const e = editor("new");
      e.edit({ name: "Gate", monsters: [wolf] });
      e.save();
      const id = e.id()!;
      e.shut();
      const ops = e.sent();
      e.server.batch(landed ? ops : ops.map(({ n }) => ({ n, op: { t: "nothing" } })));
      e.reconnect();
      assert.equal(e.unsaved(), false);
      e.recordOf(landed);
      if (!landed) {
        assert.notEqual(e.id(), id);
        assert.equal(e.unsaved(), false);
        e.answer();
      }
      e.comeBack();
      assert.deepEqual([e.label(), e.words(), e.room(e.id()!)?.name], ["Saved (off)", [], "Gate"]);
      e.edit({ monsters: [ogre] });
      e.save();
      assert.deepEqual(e.sent().map((s) => s.op.t), ["savedEncounter.update"], "the next save changes that one");
    }
  });

  test("a new encounter saved offline goes under a fresh id forty minutes later, and the editor reads Saved under it before the answer", () => {
    const e = editor("new");
    let id: string | null = null;
    e.offline(40 * 60_000, () => {
      e.edit({ name: "Gate", monsters: [wolf] });
      e.save();
      id = e.id();
    });
    e.connect();
    assert.notEqual(e.id(), id);
    assert.deepEqual([e.label(), e.unsaved()], ["Saved (off)", false]);
    e.answer();
    assert.equal(e.room(e.id()!)?.name, "Gate");
  });

  test("the editor follows the room once however often it opens and saves, and not at all once left", () => {
    const e = editor("new");
    const { key } = e.open()!;
    e.edit({ name: "Gate", monsters: [wolf] });
    e.save();
    assert.notEqual(e.open()!.key, key, "a new encounter's save starts the search and the focus over");
    assert.equal(e.followers(), 1);
    e.answer();
    e.back();
    assert.equal(e.followers(), 0);
  });

  test("a second Room page, such as View as a player, holds none of it", () => {
    const e = editor();
    e.edit({ monsters: [wolf] });
    assert.deepEqual(new RoomScope().get(keptEncounterSlot).store.getState(), { open: null, unsaved: false });
  });

  test("the page's end stops the following", () => {
    const e = editor();
    e.edit({ monsters: [wolf] });
    e.end();
    const before = e.open();
    e.shut();
    e.coDm({ name: "Crypt gate" });
    assert.equal(e.open(), before);
  });
});
