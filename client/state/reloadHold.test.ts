import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { LogEntry } from "#shared/model.ts";
import type { ReactNode } from "react";
import type { RollRequest, RollTarget } from "#shared/model.ts";
import type { ReloadHeld } from "./types.ts";
import { namesUnder } from "../../scripts/source-paths.ts";

/*
 * What holds the page's own reload for an update goes with the form that
 * reported it: one that never let go would keep a page on old code for
 * days. Server rendering runs no effects, so the hook's effect is caught as
 * it renders and run here, as a mount and an unmount would.
 */

const captureKey = Symbol.for("reload-hold-effect");
type Effect = { run(): void | (() => void); deps: readonly unknown[] };
let effects: Effect[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: Effect["run"], deps: readonly unknown[]) => {
  effects.push({ run, deps });
};
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/state/reloadHold.ts") && !url.endsWith("/encounters/kept.ts")) return result;
    const source = Buffer.from(result.source as Uint8Array).toString();
    const replaced = source.replaceAll("useEffect(", 'globalThis[Symbol.for("reload-hold-effect")](');
    assert.notEqual(source, replaced, "the hold is an effect to catch");
    return { ...result, source: replaced };
  },
});

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Field, Input } = await import("../components/Field.tsx");
const { UnsavedInput, useUnsavedInput, useUnsavedSince } = await import("../lib/sheetSwipe.ts");
const { TYPED_CHECK_MS, watchTyped } = await import("../pages/typedHold.ts");
const { pdfJobSlot } = await import("../features/handouts/pdf/job.ts");
const { usePdfJobRoom } = await import("../features/handouts/pdf/live.ts");
const { stepRuns } = await import("../features/sound/upload/words.ts");
const { EncounterHold, keptEncounterSlot } = await import("../features/encounters/kept.ts");
const { GridHold } = await import("../features/grid/hold.ts");
const { gridSlot } = await import("../features/grid/store.ts");
const { EMPTY_DRAFT, handoutDraftSlot } = await import("../features/handouts/draft.ts");
const { leaveQuestion } = await import("../panels/leaveQuestion.ts");
const { HandoutHold, handoutUploadSlot, useHandoutHold } = await import("../features/handouts/hold.ts");
const { CharacterFormHold } = await import("../features/tokens/characterFormHold.ts");
const { characterPageSlot } = await import("../features/tokens/characterPage.ts");
const { PlaylistHold } = await import("../features/sound/music/makerDraft.ts");
const { MAKER_CLOSED, makerSlot, newDraft } = await import("../features/sound/music/open.ts");
const { HpEntry } = await import("../features/tokens/HpSection.tsx");
const { hpDraftKey, hpDraftSlot } = await import("../features/tokens/hpDraft.ts");
const { useMaxHpChoice } = await import("../features/tokens/MaxHpChoice.tsx");
const { AnswersHold } = await import("../features/rolls/PlayerRolls.tsx");
const { answerKey, draftKey } = await import("../features/rolls/logic.ts");
const { EMPTY_PC_STATS } = await import("#shared/rules/pcStats.ts");
const { character } = await import("#shared/testutil.ts");
const { setModuleShown } = await import("../features/modules/store.ts");
const { ChatHold } = await import("../features/log/chatHold.ts");
const { chatComposerSlot, COMPOSER_WAITS, replying, typed, writtenBy, EMPTY_COMPOSER } = await import("../features/log/composer.ts");
const { editing } = await import("../features/log/editSession.ts");
const { followReloadHold, useReloadHold } = await import("./reloadHold.ts");
const { createRoomStore } = await import("./store.ts");
const { RoomProvider } = await import("./view.ts");
const { RoomScope, RoomScopeProvider } = await import("./scope.ts");
const { createStore } = await import("zustand");
const { FakeClock } = await import("./testing.ts");
type RowStep = import("../features/sound/upload/words.ts").RowStep;

function newRoom() {
  return createRoomStore({ roomId: "R1", you: { memberId: "dm1", role: "dm" }, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
}

/**
 * Runs the effects caught, as React commits them: with each of a form's
 * `draws` its changed effects are all let go, then run anew. Returns the
 * unmount.
 */
function commit(caught: readonly Effect[], draws = 1): () => void {
  const perDraw = caught.length / draws;
  assert.ok(Number.isInteger(perDraw), "the same effects in every draw");
  const release: (void | (() => void))[] = [];
  let drawn: readonly Effect[] = [];
  for (let d = 0; d < draws; d++) {
    const next = caught.slice(d * perDraw, (d + 1) * perDraw);
    const changed = next.flatMap((effect, i) => (drawn[i] && effect.deps.every((dep, at) => Object.is(dep, drawn[i]!.deps[at])) ? [] : [i]));
    for (const i of changed) release[i]?.();
    for (const i of changed) release[i] = next[i]!.run();
    drawn = next;
  }
  return () => {
    for (const run of release) run?.();
  };
}

/** Mounts what `Form` draws in a room, and gives what holds that room's reload now and the unmount. */
function mount(Form: () => ReactNode, scope = new RoomScope(), as: { role?: "dm" | "player" | null; characters?: Record<string, object>; draws?: number; tool?: string; scene?: object } = {}) {
  const room = newRoom();
  if (as.tool) room.ui.setTool(as.tool);
  if (as.scene) room.store.setState({ sceneId: "s1", floorView: { scenes: { s1: as.scene } } } as never);
  room.store.setState({ you: as.role === null ? null : { memberId: "m1", role: as.role ?? "dm" }, view: { characters: as.characters ?? {}, sounds: {}, tokens: {}, log: [], meta: { settings: {} } } } as never);
  room.store.getInitialState = room.store.getState;
  effects = [];
  renderToStaticMarkup(createElement(RoomProvider, { store: room.store, actions: {} as never, ui: room.ui, children: createElement(RoomScopeProvider, { scope, children: createElement(Form) }) }));
  const unmount = commit(effects, as.draws);
  return { held: (): ReloadHeld | null | undefined => room.store.getState().reloadHeld, holds: () => room.ui.reloadHolds(), unmount };
}

/** `useUnsavedSince` from a first value, then on the one typed over it. */
function TypedOver(): null {
  const [text, setText] = useState("Cave");
  useUnsavedSince({ text });
  if (text === "Cave") setText("Cave of the Owl");
  return null;
}

/** The same form with its button pressed and its file on the way. */
function Sending(): null {
  const [text, setText] = useState("Cave");
  useUnsavedSince({ text }, true, "upload");
  if (text === "Cave") setText("Cave of the Owl");
  return null;
}

/** A Max HP field where 30 has just been typed over 20 and Enter pressed, its question on screen, `then` once it is there. */
function RaisedMaxHp(props: { then?(field: ReturnType<typeof useMaxHpChoice>): void }): ReactNode {
  const [step, setStep] = useState(0);
  const max = useMaxHpChoice({ characterId: "c1" }, { hp: { cur: 12, max: 20, temp: 0 } });
  if (step === 0) {
    max.field.onPending?.(30);
    max.field.onCommit?.(30, "key");
  } else if (step === 1) props.then?.(max);
  if (step < 2) setStep(step + 1);
  return null;
}

const thorn = { target: { tokenId: "t1" }, holder: "token:t1", name: "Thorn", access: "all", atZero: false } as never;

/** The panel's HP entry with this typed in it. */
function hpTyped(text: string) {
  const scope = new RoomScope();
  scope.get(hpDraftSlot).set(hpDraftKey("panel", [thorn]), { mode: "damage", text, crit: false });
  return scope;
}

/** A PDF whose pages are in the library and whose range the DM has still to pick. */
function uploading() {
  const scope = new RoomScope();
  const job = { fileName: "Map.pdf", docId: "d1", title: "Map", numPages: 3, from: "1", to: "3", range: null, pages: [], leftOut: [], phase: { k: "upload" }, uncertain: null, announce: "", announced: 0 };
  const { store } = scope.get(pdfJobSlot);
  store.setState({ job } as never);
  store.getInitialState = store.getState;
  return scope;
}

/** A room whose DM left an encounter unsaved. */
function unsavedEncounter() {
  const scope = new RoomScope();
  const { store } = scope.get(keptEncounterSlot);
  store.setState({ open: { id: null } as never, unsaved: true });
  store.getInitialState = store.getState;
  return scope;
}

type Store = { setState(state: never): void; getState(): unknown; getInitialState(): unknown };

/** A room that keeps this in one of its slots, whose panel is shut. */
function keeping<S extends Store>(slot: { create(): S }, state: object) {
  const scope = new RoomScope();
  const store = scope.get(slot as never) as Store;
  store.setState(state as never);
  store.getInitialState = store.getState;
  return scope;
}

/** Show a handout's form, for as long as its dialog is up. */
const HandoutForm = () => (useHandoutHold(true), null);

const kept = { typed: { name: "Thorn" }, start: '{"name":""}' };
const untouched = { typed: { name: "" }, start: '{"name":""}' };

/** A room whose DM has something in Chat: words not sent, an edit open, or an answer open and empty. */
function writing(what: "words" | "edit" | "reply") {
  const scope = new RoomScope();
  const store = scope.get(chatComposerSlot);
  const mine = writtenBy(EMPTY_COMPOSER, "m1");
  const sent: LogEntry = { id: "1:0", at: "2026-12-22T20:28:00.000Z", kind: "chat", from: "m1", text: "The bridge" };
  store.setState({ composer: { words: typed(mine, "message", "The bridge"), edit: editing(mine, sent, [sent]), reply: replying(mine, "p1", "Morgan") }[what] });
  store.getInitialState = store.getState;
  return scope;
}

describe("what holds the page's own reload goes with the form that reported it (D-261223-150)", () => {
  const kinds: { kind: string; what: ReloadHeld; Form(): ReactNode; scope?: InstanceType<typeof RoomScope> }[] = [
    { kind: "an editor or a dialog (useReloadHold)", what: "typed", Form: () => (useReloadHold(true), null) },
    { kind: "a form that says it holds something (useUnsavedInput)", what: "typed", Form: () => (useUnsavedInput(true), null) },
    { kind: "a form changed since it opened (useUnsavedSince)", what: "typed", Form: TypedOver },
    { kind: "a form sent, whose file still uploads (useUnsavedSince)", what: "upload", Form: Sending },
    { kind: "a dialog's report as an element (UnsavedInput)", what: "typed", Form: () => createElement(UnsavedInput, { unsaved: true }) },
    { kind: "an upload in a panel (useReloadHold)", what: "upload", Form: () => (useReloadHold(true, "upload"), null) },
    { kind: "a total typed that only a button sends, wherever the focus is (Input)", what: "typed", Form: () => createElement(Input, { value: "17", typedOver: "", readOnly: true }) },
    { kind: "a labeled field typed over (Field)", what: "typed", Form: () => createElement(Field, { label: "Dawn", value: "05:30", typedOver: "06:00", readOnly: true }) },
    { kind: "an HP change typed and not applied (HpEntry)", what: "typed", Form: () => createElement(HpEntry, { targets: [thorn], access: "all", place: "panel" }), scope: hpTyped("7 fire") },
    { kind: "a raised Max HP's question (useMaxHpChoice)", what: { until: "answer the Max HP question" }, Form: () => createElement(RaisedMaxHp) },
    { kind: "a PDF upload (usePdfJobRoom)", what: "upload", Form: () => (usePdfJobRoom(), null), scope: uploading() },
    { kind: "an encounter left unsaved, which names itself (EncounterHold)", what: { until: "save or discard your encounter" }, Form: () => createElement(EncounterHold), scope: unsavedEncounter() },
    { kind: "a handout picked or titled in its dialog (useHandoutHold)", what: { until: "show or cancel your handout" }, Form: HandoutForm, scope: keeping(handoutDraftSlot, { title: "The old map" }) },
    { kind: "a picture on its way into a handout, its form closed or not (HandoutHold)", what: "upload", Form: () => createElement(HandoutHold), scope: keeping(handoutUploadSlot, { status: "Uploading…" }) },
    { kind: "New character with its panel shut (CharacterFormHold)", what: { until: "create or cancel your new character" }, Form: () => createElement(CharacterFormHold), scope: keeping(characterPageSlot, { form: { kind: "new", id: "f1", opened: 0, kept } }) },
    { kind: "a playlist's draft with the Sound panel shut (PlaylistHold)", what: { until: "create or cancel your playlist" }, Form: () => createElement(PlaylistHold), scope: keeping(makerSlot, { ...MAKER_CLOSED, draft: newDraft("", "a") }) },
    { kind: "words not sent in Chat (ChatHold)", what: COMPOSER_WAITS.words, Form: () => createElement(ChatHold), scope: writing("words") },
    { kind: "an edit left open in Chat (ChatHold)", what: COMPOSER_WAITS.edit, Form: () => createElement(ChatHold), scope: writing("edit") },
    { kind: "a reply left open in Chat, which the next line would otherwise not go to (ChatHold)", what: COMPOSER_WAITS.reply, Form: () => createElement(ChatHold), scope: writing("reply") },
  ];
  for (const { kind, what, Form, scope } of kinds) {
    test(`${kind}: held while it is on the page, and let go as it closes`, () => {
      const form = mount(Form, scope);
      assert.deepEqual(form.held(), what);
      form.unmount();
      assert.equal(form.held(), null);
    });
  }

  test("a draft kept for its panel holds nothing once it is canceled, sent or as it opened, or while nobody here can reach it", () => {
    const held = (Form: () => null, scope: InstanceType<typeof RoomScope>, as?: Parameters<typeof mount>[2]) => mount(() => createElement(Form), scope, as).held() ?? null;
    const companion = (more: object = {}) => keeping(characterPageSlot, { form: { kind: "companion", characterId: "c1", id: "f1", opened: 0, kept, ...more } });
    const inView = { characters: { c1: {} } };
    assert.deepEqual(held(CharacterFormHold, companion(), inView), { until: "add or cancel your companion" });
    assert.equal(held(CharacterFormHold, companion({ sending: true }), inView), null, "sent");
    assert.equal(held(CharacterFormHold, companion(), {}), null, "its character left the view, and its form with it");
    assert.equal(held(CharacterFormHold, keeping(characterPageSlot, { form: { kind: "new", id: "f1", opened: 0, kept: untouched } })), null);
    assert.equal(held(CharacterFormHold, keeping(characterPageSlot, { form: null })), null);
    assert.equal(held(HandoutHold, keeping(handoutDraftSlot, { title: "The old map" })), null, "Cancel keeps the draft and lets the page go");
    assert.equal(held(HandoutForm, keeping(handoutDraftSlot, { ...EMPTY_DRAFT, title: "  " })), null);
    assert.equal(held(HandoutForm, keeping(handoutDraftSlot, { title: "The old map" }), { role: "player" }), null, "a DM made a player has no such form");
    assert.equal(held(PlaylistHold, keeping(makerSlot, { ...MAKER_CLOSED, draft: newDraft("") })), null);
    assert.equal(held(PlaylistHold, keeping(makerSlot, { ...MAKER_CLOSED, draft: newDraft("", "a") }), { role: "player" }), null);
  });

  test("Line up grid holds while it is open, and another tool or a player's page holds nothing", () => {
    const held = (tool: string, role: "dm" | "player" = "dm") => mount(() => createElement(GridHold), undefined, { tool, role }).held() ?? null;
    assert.deepEqual(held("grid"), { until: "finish lining up the grid", place: true });
    assert.equal(held("select"), null);
    assert.equal(held("grid", "player"), null);
  });

  test("Leave room asks about Line up grid once Apply has something to send, a moved box or the scene's size, and the notice's words stay", () => {
    const map = { assetId: "a1", widthPx: 1500, heightPx: 1000, cellPx: 50, originPx: { x: 0, y: 0 } };
    const asks = (box: object | null, bounds = { w: 30, h: 20 }, fitScene = true) => {
      const { held, holds } = mount(() => createElement(GridHold), keeping(gridSlot, { box, fitScene, sceneId: "s1" }), { tool: "grid", scene: { id: "s1", bounds, map } });
      assert.deepEqual({ ...(held() as object), place: true }, { until: "finish lining up the grid", place: true });
      return leaveQuestion({ pdf: false, unsavedEncounter: false, room: { pending: [] }, kept: 0, holds: holds() });
    };
    const question = "You still have to finish lining up the grid. Leave anyway? You lose what you typed or picked.";
    const onTheGrid = { x: 0, y: 0, size: 150 };
    assert.equal(asks(onTheGrid), null, "as the tool opens");
    assert.equal(asks({ x: 10, y: 0, size: 150 }), question, "nudged or dragged");
    assert.equal(asks(onTheGrid, { w: 40, h: 40 }), question, "a scene to be resized");
    assert.equal(asks(onTheGrid, { w: 40, h: 40 }, false), null, "Resize scene off");
    assert.equal(asks(null), null, "no box yet");
  });

  test("an encounter left unsaved holds nothing while Encounters is hidden in Features and is there again after, and one a DM made a player left is let go", () => {
    const scope = unsavedEncounter();
    const Hold = () => createElement(EncounterHold);
    const open = () => scope.get(keptEncounterSlot).store.getState().open;
    setModuleShown("encounters", "dm", false);
    try {
      assert.equal(mount(Hold, scope).held() ?? null, null);
      assert.ok(open(), "kept for when the part shows again");
    } finally {
      setModuleShown("encounters", "dm", true);
    }
    assert.deepEqual(mount(Hold, scope).held(), { until: "save or discard your encounter" });
    let following = true;
    scope.get(keptEncounterSlot).stop = () => (following = false);
    assert.equal(mount(Hold, scope, { role: null }).held() ?? null, null);
    assert.ok(open(), "the room has yet to say who this is");
    assert.equal(mount(Hold, scope, { role: "player" }).held() ?? null, null);
    assert.equal(open(), null);
    assert.equal(following, false, "and it follows the room no more");
  });

  test("of several, the one that names itself is told, then something typed, then an upload", () => {
    const { ui, store } = newRoom();
    const held = () => store.getState().reloadHeld;
    const [map, chat, encounter] = [Symbol("map"), Symbol("chat"), Symbol("encounter")];
    const words = { until: "save or discard your encounter" };
    ui.holdReload(encounter, words);
    ui.holdReload(map, "upload");
    ui.holdReload(chat, "typed");
    assert.equal(held(), words);
    ui.holdReload(encounter, null);
    assert.equal(held(), "typed");
    ui.holdReload(encounter, words);
    assert.equal(held(), words, "and one that comes last is still the one named");
    for (const key of [encounter, chat]) ui.holdReload(key, null);
    assert.equal(held(), "upload");
    ui.holdReload(map, null);
    assert.equal(held(), null);
  });

  test("Leave room hears of each on its own, a chat message as one", () => {
    const { ui, store } = newRoom();
    const [chat, scene] = [Symbol("chat"), Symbol("scene")];
    const made = { until: "finish lining up the grid", place: true } as const;
    ui.holdReload(chat, COMPOSER_WAITS.words);
    assert.equal(store.getState().reloadHeld, COMPOSER_WAITS.words);
    ui.holdReload(scene, made);
    assert.deepEqual(ui.reloadHolds(), [COMPOSER_WAITS.words, made]);
    ui.holdReload(chat, null);
    ui.holdReload(scene, null);
    assert.deepEqual([store.getState().reloadHeld, ui.reloadHolds()], [null, []]);
  });

  test("a form whose upload turns into something typed never lets go between, so no note promises a reload that stays away", () => {
    const { store, ui } = newRoom();
    const reported: (ReloadHeld | null | undefined)[] = [];
    store.subscribe((s, was) => {
      if (s.reloadHeld !== was.reloadHeld) reported.push(s.reloadHeld);
    });
    // Drawn again and again in one go, so each draw's effects are at hand with the hook's own state kept.
    const draws: [held: boolean, what: "typed" | "upload", until?: string][] = [
      [true, "upload"],
      [true, "typed"],
      [true, "typed", "show or cancel your handout"],
      [false, "typed"],
    ];
    const Form = () => {
      const [at, setAt] = useState(0);
      useReloadHold(...draws[at]!);
      if (at < draws.length - 1) setAt(at + 1);
      return null;
    };
    effects = [];
    renderToStaticMarkup(createElement(RoomProvider, { store, actions: {} as never, ui, children: createElement(Form) }));
    commit(effects, draws.length);
    assert.deepEqual(reported, ["upload", "typed", { until: "show or cancel your handout" }, null]);
  });

  test("a field lets go once its text is sent, cleared or as it was, and holds nothing where it saves by itself", () => {
    const held = (field: { value: string; typedOver?: string }) => mount(() => createElement(Input, { ...field, readOnly: true })).held() ?? null;
    assert.equal(held({ value: "20", typedOver: "" }), "typed");
    assert.equal(held({ value: "", typedOver: "" }), null);
    assert.equal(held({ value: " ", typedOver: "20" }), null, "cleared, as the notice asks");
    assert.equal(held({ value: "20", typedOver: "20" }), null, "sent, or put back");
    assert.equal(held({ value: "20" }), null);
    assert.equal(mount(() => createElement(HpEntry, { targets: [thorn], access: "all", place: "panel" }), hpTyped("")).held() ?? null, null);
  });

  test("a bonus typed for a roll holds until a stat block takes its field away, with its card folded too", () => {
    const target: RollTarget = { characterId: "wren" };
    const request: RollRequest = { id: "r1", rev: 0, at: "", dcShown: false, resultShown: false, test: { kind: "save", choices: [{ ability: "wis" }] }, targets: [target] };
    const drafts = new Map([[draftKey("r1", target), { text: "", choice: 0 as const, base: answerKey(target), inputs: { pressed: null, extra: "", bonus: "+2" } }]]);
    // No card is drawn here, as after Later.
    const held = (more: object) => mount(() => createElement(AnswersHold, { drafts, requests: [request], change: 1 }), undefined, { role: "player", characters: { wren: character("wren", { ownerIds: ["m1"], ...more }) } }).held() ?? null;
    assert.deepEqual(held({}), { until: "send or clear your roll" });
    assert.equal(held({ stats: structuredClone(EMPTY_PC_STATS) }), null);
  });

  test("the Max HP question lets go once the field holds another number", () => {
    assert.deepEqual(mount(() => createElement(RaisedMaxHp), undefined, { draws: 3 }).held(), { until: "answer the Max HP question" });
    assert.equal(mount(() => createElement(RaisedMaxHp, { then: (max) => max.field.onPending?.(31) }), undefined, { draws: 3 }).held(), null);
  });

  test("a form with nothing in it holds nothing, in a room or outside one", () => {
    const Empty = () => (useReloadHold(false), useUnsavedInput(false), useUnsavedSince("Cave"), null);
    assert.equal(mount(Empty).held(), null);
    effects = [];
    renderToStaticMarkup(createElement(() => (useReloadHold(true), null)));
    for (const effect of effects) assert.equal(effect.run(), undefined, "Home has no room to hold");
  });

  test("a queue of sounds holds until each file is added or refused, with its panel shut, and goes with its room", () => {
    const { store, ui } = newRoom();
    const queue = createStore(() => ({ rows: [] as { step: RowStep }[] }));
    const stop = followReloadHold(ui, queue, (s) => s.rows.some((row) => stepRuns(row.step)), "upload");
    const held = () => store.getState().reloadHeld;
    assert.equal(held(), null);
    for (const step of [{ t: "waiting" }, { t: "reading" }, { t: "converting", percent: 5 }, { t: "uploading", percent: 5 }, { t: "adding" }] as RowStep[]) {
      queue.setState({ rows: [{ step: { t: "added" } }, { step }] });
      assert.equal(held(), "upload", step.t);
    }
    queue.setState({ rows: [{ step: { t: "added" } }, { step: { t: "refused", text: "Too long." } }] });
    assert.equal(held(), null, "a refused file has nothing left to lose");
    queue.setState({ rows: [{ step: { t: "waiting" } }] });
    stop();
    assert.equal(held(), null);
    queue.setState({ rows: [{ step: { t: "reading" } }] });
    assert.equal(held(), null, "and hears nothing more");
  });

  test("only the hook, the queue's watch and the typed field report, so no form can report and forget to let go", () => {
    const client = fileURLToPath(new URL("..", import.meta.url));
    const callers = namesUnder(client)
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
      .filter((name) => /\.holdReload\(/.test(readFileSync(`${client}/${name}`, "utf8")));
    assert.deepEqual(callers.sort(), ["pages/typedHold.ts", "state/reloadHold.ts"]);
  });
});

describe("the field with focus holds what is typed in it", () => {
  type Field = { value: string; tagName: string; isContentEditable: boolean; getAttribute(name: string): string | null; type?: string };
  const field = (value: string, attributes: Record<string, string> = {}): Field => ({ value, tagName: "INPUT", isContentEditable: false, getAttribute: (name) => attributes[name] ?? null, ...attributes });

  function page() {
    const clock = new FakeClock();
    const listeners = new Map<string, () => void>();
    const root = {
      activeElement: null as Field | null,
      addEventListener: (type: string, run: () => void) => void listeners.set(type, run),
      removeEventListener: (type: string) => void listeners.delete(type),
    };
    let typed = false;
    const stop = watchTyped(root, (now) => (typed = now), clock);
    return {
      clock,
      root,
      listeners,
      stop,
      typed: () => typed,
      focus(to: Field | null) {
        root.activeElement = null;
        listeners.get("focusout")?.();
        root.activeElement = to;
        if (to) listeners.get("focusin")?.();
      },
      type(value: string) {
        root.activeElement!.value = value;
        listeners.get("input")?.();
      },
    };
  }

  test("from the first change until it is taken back, sent or left", () => {
    const p = page();
    const hp = field("7");
    p.focus(hp);
    assert.equal(p.typed(), false, "focus alone holds nothing");
    p.type("12");
    assert.equal(p.typed(), true);
    p.type("7");
    assert.equal(p.typed(), false);
    p.type("");
    assert.equal(p.typed(), false, "emptied, as the notice asks, with focus still in it");
    p.type("12");
    p.focus(null);
    assert.equal(p.typed(), false, "a field that saves as it is left has saved");
  });

  test("half-typed text still counts once the browser's window went behind another and came back, and a field left and focused again starts anew", () => {
    const p = page();
    const hp = field("7");
    p.focus(hp);
    p.type("75");
    // As Chrome sends them: the field stays the page's focused element while the window is away, and hears focusin again.
    p.listeners.get("focusout")!();
    assert.equal(p.typed(), true, "and it holds while the window is away");
    p.listeners.get("focusin")!();
    assert.equal(p.typed(), true);
    p.focus(null);
    p.focus(hp);
    assert.equal(p.typed(), false, "saved as it was left, so its text is the start now");
    p.type("7");
    assert.equal(p.typed(), true);
  });

  test("a field emptied by its own Enter, or taken off the page as its panel closes, lets go without an event", () => {
    const p = page();
    p.focus(field(""));
    p.type("Hello");
    p.root.activeElement!.value = "";
    p.clock.advance(TYPED_CHECK_MS);
    assert.equal(p.typed(), false, "sent");
    p.type("More");
    assert.equal(p.typed(), true);
    p.root.activeElement = null;
    p.clock.advance(TYPED_CHECK_MS);
    assert.equal(p.typed(), false, "closed");
  });

  test("a field that names its saved value lets go once that is what it holds, with the focus still in it", () => {
    const p = page();
    const attributes = { "data-saved-value": "Cave" };
    const name = { ...field("Cave"), getAttribute: (key: string) => (attributes as Record<string, string>)[key] ?? null };
    p.focus(name);
    p.type("Cave of the Owl");
    assert.equal(p.typed(), true);
    // Saved by Enter, or by the blur the field hears as the browser's window goes behind another.
    attributes["data-saved-value"] = "Cave of the Owl";
    p.listeners.get("focusout")!();
    p.listeners.get("focusin")!();
    assert.equal(p.typed(), false);
  });

  test("a search holds nothing, and neither does the watch once the page goes", () => {
    const p = page();
    p.focus(field("", { type: "search" }));
    p.type("owl");
    assert.equal(p.typed(), false);
    p.focus(field(""));
    p.type("Hello");
    p.stop();
    assert.equal(p.typed(), false);
    assert.equal(p.listeners.size, 0);
  });
});
