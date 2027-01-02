import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, before, beforeEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState, Scene } from "#shared/model.ts";
import { pressValue } from "#shared/presses.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, room, scene, token } from "#shared/testutil.ts";
import { FakeClock } from "../../state/testing.ts";
import { Announcer, announcerSlot, TOGETHER_MS } from "../announce/service.ts";
import { RoomScope, RoomScopeProvider } from "../../state/scope.ts";
import { SCENE_LOAD_IDLE, type SceneLoad } from "../../state/sceneLoad.ts";
import type { OnAnswer, ReloadHold } from "../../state/types.ts";
import { RoomProvider } from "../../state/view.ts";
import { words as allWords, type Drawn } from "../party/table.testutil.ts";
import { describePending, placementSlot } from "../tokens/placement.ts";
import { arrivalRoomSlot, arrivalSlot, dismissArrival, movePressed, sceneMade } from "./arrival.ts";

// Server rendering runs no effects, so the notice's own are caught as they render and run by the test, as React runs them after a commit.
const captureKey = Symbol.for("arrival-notice-effects");
let effects: (() => void)[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: () => void) => void effects.push(run);
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/scenes/ArrivalNotice.tsx") && !url.endsWith("/lib/useHere.ts")) return result;
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    const replaced = source.replaceAll(/\buseEffect\(/g, 'globalThis[Symbol.for("arrival-notice-effects")](');
    assert.ok(replaced !== source, "the notice has effects to catch");
    return { ...result, source: replaced };
  },
});

const { createElement, useState } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ArrivalBox, ArrivalNotice, keepArrival } = await import("./ArrivalNotice.tsx");

/*
 * The notice as it draws and what its buttons do, in a room whose record
 * already holds a scene made or a move taken (arrival.test.ts keeps the
 * record's own rules).
 */

/** The words in some markup without those a kind draws unseen to keep a button's room (client/components/kinds/Press.tsx). */
function words(html: string): string {
  const unseen = /<span aria-hidden="true"[^>]*visibility:hidden/.exec(html);
  if (unseen === null) return allWords(html);
  let depth = 0;
  for (const tag of html.slice(unseen.index).matchAll(/<(\/?)span\b/g)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) return words(html.slice(0, unseen.index) + html.slice(unseen.index + tag.index));
  }
  throw new Error("a span with no end");
}

const REAL_WINDOW = Object.getOwnPropertyDescriptor(globalThis, "window");
const screen = { innerWidth: 390, innerHeight: 844 };
before(() => Object.defineProperty(globalThis, "window", { configurable: true, value: screen }));
after(() => (REAL_WINDOW ? Object.defineProperty(globalThis, "window", REAL_WINDOW) : Reflect.deleteProperty(globalThis, "window")));
beforeEach(() => Object.assign(screen, { innerWidth: 390, innerHeight: 844 }));

/** The DM on Crypt, just made with its fog on, so a move asks nothing, and the players on Battle mat. */
function table(over: (s: RoomState) => void = () => {}): RoomState {
  const state = room({
    scenes: { mat: scene("mat", { name: "Battle mat" }), crypt: scene("crypt", { name: "Crypt level 1", fogEnabled: true }) },
    characters: { thistle: character("thistle", { name: "Thistle", ownerIds: ["p1"] }), bree: character("bree", { name: "Bree", ownerIds: ["p2"] }) },
  });
  state.meta = { ...state.meta, playerSceneId: "mat" };
  over(state);
  return state;
}

/** The words the scope's announcer says, on a clock the test moves. */
function hear(scope: RoomScope): () => string[] {
  const clock = new FakeClock();
  const announcer = new Announcer(clock);
  const said: string[] = [];
  announcer.listen("room", (s) => said.push(s.text));
  const get = scope.get.bind(scope);
  scope.get = ((slot: unknown) => (slot === announcerSlot ? announcer : get(slot as never))) as typeof scope.get;
  return () => {
    clock.advance(TOGETHER_MS);
    return said;
  };
}

function draw(first: RoomState, scope = new RoomScope(), sceneId: string | null = "crypt") {
  // A drawing on the server reads a store's first state, where the page reads its state now.
  const records = scope.get(arrivalSlot);
  records.getInitialState = records.getState;
  const calls: string[] = [];
  const sent: { op: ClientOp; quiet: boolean | undefined; onAnswer: OnAnswer | undefined }[] = [];
  const store = createStore(() => ({ view: first, confirmed: first, sceneId, you: { memberId: "dm1", role: "dm" }, roomId: "r1", pending: [], local: { selectedIds: [], tool: "select" } }));
  store.getInitialState = store.getState;
  const note = (name: string) => (...args: unknown[]) => void calls.push([name, ...args].join(" "));
  const room_ = {
    store,
    actions: { newId: () => "id", dispatch: (op: ClientOp, opts?: { quiet?: boolean; onAnswer?: OnAnswer }) => sent.push({ op, quiet: opts?.quiet, onAnswer: opts?.onAnswer }) },
    ui: { notify: note("notify"), setTool: note("setTool"), closeSheets: note("closeSheets"), hideSheet: note("hideSheet") },
    assets: { url: () => "" },
  };
  const inRoom = (child: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { ...(room_ as unknown as Parameters<typeof RoomProvider>[0]), children: child }) }));
  /** The buttons as drawn, pressed by their props as a tap would. */
  const found = (tree: unknown) => {
    const out: Drawn[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      const el = node as (Drawn & { $$typeof?: unknown }) | null;
      if (el === null || typeof el !== "object" || el.$$typeof === undefined) return;
      const name = typeof el.type === "function" ? el.type.name : "";
      if (name === "Main" || name === "Leave") out.push(el);
      if (name === "ArrivalBox") walk((el.type as (props: unknown) => unknown)(el.props));
      for (const part of ["children", "action", "leave", "main"]) walk(el.props[part]);
    };
    walk(tree);
    return out;
  };
  const tap = (drawn: readonly Drawn[], label: string) => {
    const button = drawn.find((b) => b.props.children === label);
    assert.ok(button, `${label} is drawn`);
    (button.props.onClick as (e: unknown) => void)({ detail: 1 });
  };
  const buttons = () => {
    let out: Drawn[] = [];
    effects = [];
    inRoom(
      createElement(function Probe() {
        out = found(ArrivalNotice());
        return null;
      }),
    );
    for (const run of effects) run();
    return out;
  };
  const press = (label: string) => tap(buttons(), label);
  /** The notice after some steps, a button's words or a change of the room, each on what the one before it left. A state set while it draws draws it again, so what a press asked still stands. */
  const after = (...steps: readonly (string | (() => void))[]) => {
    const left = [...steps];
    return words(
      inRoom(
        createElement(function Stepped() {
          const [n, again] = useState(0);
          const tree = ArrivalNotice();
          const step = left.shift();
          if (step !== undefined) {
            if (typeof step === "string") tap(found(tree), step);
            else step();
            again(n + 1);
          }
          return tree;
        }),
      ),
    );
  };
  return { scope, calls, sent, press, after, buttons, store, html: () => inRoom(createElement(ArrivalNotice)) };
}

/** What a move to the scene says it was pressed on. */
const drawnOn = (d: Pick<ReturnType<typeof draw>, "store">, sceneId: string) => ({ expect: pressValue(d.store.getState().view, { t: "room.setPlayerScene", sceneId }) });

/** A move but for the scene's sound in it, whose seed is another one each time (movePlayers.test.ts). */
function soundless(op: ClientOp): ClientOp {
  if (op.t !== "room.setPlayerScene") return op;
  const { sound: _sound, ...move } = op;
  return move;
}

describe("the notice after a scene is made", () => {
  test("says who sees it, with its buttons described by the line, and no live region of its own", () => {
    const d = draw(table());
    assert.equal(d.html(), "", "nothing to say");
    sceneMade(d.scope, "crypt");
    const html = d.html();
    assert.match(words(html), /^Only you see Crypt level 1\. Players are on Battle mat\.Not nowMove players here/);
    assert.match(html, /<strong>Crypt level 1<\/strong>/);
    const line = /<span id="([^"]+)"/.exec(html)?.[1];
    assert.equal([...html.matchAll(/aria-describedby="([^"]+)"/g)].filter((m) => m[1] === line).length, 2);
    assert.doesNotMatch(html.replaceAll(/<span role="status"[^>]*><\/span>/g, ""), /role="(status|alert)"|aria-live/, "but for what its button says while it waits");
    assert.deepEqual(d.buttons().map((b) => b.props.children), ["Not now", "Move players here"]);
  });

  test("Move sends the move quietly, once, and the notice waits busy", () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    d.press("Move players here");
    assert.deepEqual(d.sent.map((s) => [soundless(s.op), s.quiet]), [[{ t: "room.setPlayerScene", sceneId: "crypt", ...drawnOn(d, "crypt") }, true]]);
    d.press("Move players here");
    assert.equal(d.sent.length, 1, "a second press while it waits sends nothing");
    assert.deepEqual(d.scope.get(arrivalSlot).getState().out.map((m) => [m.sceneId, m.live]), [["crypt", true]]);
  });

  test("a held Enter presses neither button again", () => {
    const shown = { t: "made", scene: table().scenes.crypt!, floor: table().scenes.crypt!, playersOn: null, blackout: false, busy: false, coDm: false } as const;
    let root: Drawn | undefined;
    renderToStaticMarkup(
      createElement(function Probe() {
        root = ArrivalBox({ shown, question: null, refused: null, moving: false, compact: false, onMove: () => {}, onPlace: () => {}, onLeave: () => {} }) as unknown as Drawn;
        return null;
      }),
    );
    const stopped = (key: string, repeat: boolean) => {
      let prevented = false;
      (root!.props.onKeyDown as (e: unknown) => void)({ key, repeat, preventDefault: () => (prevented = true) });
      return prevented;
    };
    assert.deepEqual([stopped("Enter", false), stopped("Enter", true), stopped("Tab", true)], [false, true, false]);
  });

  test("a scene that warns sends nothing at the first press", () => {
    const d = draw(table((s) => (s.scenes.crypt = scene("crypt", { name: "Crypt level 1" }))));
    sceneMade(d.scope, "crypt");
    d.press("Move players here");
    assert.equal(d.sent.length, 0);
    assert.ok(d.scope.get(arrivalSlot).getState().made, "the notice stands");
  });

  describe("on an upper floor of the scene", () => {
    /** Crypt with a loft above it, the DM on the loft. */
    const lofty = (ground: Partial<Scene>, loft: Partial<Scene>) =>
      table((s) => {
        s.scenes.crypt = scene("crypt", { name: "Crypt level 1", floor: { of: "crypt", level: 0, name: "Ground floor" }, ...ground });
        s.scenes.loft = scene("loft", { name: "Crypt level 1", floor: { of: "crypt", level: 1, name: "Loft", height: 10 }, ...loft });
      });

    test("Move sends the players to that floor", () => {
      const d = draw(lofty({}, { fogEnabled: true }), undefined, "loft");
      keepArrival(d.scope, d.store as never, { notify: () => {}, holdReload: () => {} });
      sceneMade(d.scope, "crypt");
      assert.match(words(d.html()), /^Only you see Crypt level 1\. /);
      d.press("Move players here");
      assert.deepEqual(d.sent.map((s) => soundless(s.op)), [{ t: "room.setPlayerScene", sceneId: "loft", ...drawnOn(d, "loft") }], "at once, though the ground floor would ask");
      assert.deepEqual(d.scope.get(arrivalSlot).getState().out.map((m) => m.sceneId), ["crypt"], "recorded by the scene");
    });

    test("it asks about that floor, as one on screen", () => {
      const scope = new RoomScope();
      const said = hear(scope);
      const d = draw(lofty({ fogEnabled: true }, { fogEnabled: true, vision: { on: true, light: "dark" } }), scope, "loft");
      keepArrival(scope, d.store as never, { notify: () => {}, holdReload: () => {} });
      sceneMade(scope, "crypt");
      d.press("Move players here");
      assert.equal(d.sent.length, 0);
      assert.match(said().join(), /No party creature on this scene can see\. Players will see only what they explored before\.$/);
    });

    test("another floor shown takes the question with it, and asks its own at its own press", () => {
      const make = () => {
        const d = draw(lofty({}, { fogEnabled: true, vision: { on: true, light: "dark" } }), undefined, "loft");
        sceneMade(d.scope, "crypt");
        return { ...d, look: (sceneId: string) => () => d.store.setState({ sceneId }) };
      };
      const ground = /^Fog is off here, so players will see the whole scene\.CancelMove players anyway$/;
      const asks = make();
      assert.match(asks.after("Move players here"), /^No party creature on this scene can see\. .*CancelMove players anyway$/);
      const other = make();
      assert.match(other.after("Move players here", other.look("crypt")), /^Only you see Crypt level 1\..*Not nowMove players here$/);
      const own = make();
      assert.match(own.after("Move players here", own.look("crypt"), "Move players here"), ground);
      const sure = make();
      sure.after("Move players here", "Move players anyway");
      assert.deepEqual(sure.sent.map((s) => soundless(s.op)), [{ t: "room.setPlayerScene", sceneId: "loft", ...drawnOn(sure, "loft") }]);
    });
  });

  test("a refusal once the notice is over is a toast", async () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    d.press("Move players here");
    d.press("Not now");
    assert.equal(d.html(), "");
    d.sent[0]!.onAnswer!("refused", { code: "gone", message: "scene is not here", text: "Not saved. Scene is not here." });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(d.calls.length, 1);
    assert.match(d.calls[0]!, /^notify Players not moved\. .* error$/);
  });

  test("on a short screen it has the same two in the same order beside its words, and one character's long name stays in the words", () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    Object.assign(screen, { innerWidth: 844, innerHeight: 320 });
    assert.match(words(d.html()), /MoreNot nowMove players here$/);
    const there = draw(table((s) => (delete s.characters.bree, void (s.meta = { ...s.meta, playerSceneId: "crypt" }))));
    movePressed(there.scope, "crypt")(true);
    assert.match(words(there.html()), /Thistle has no token here\.MoreNot nowPlace their token$/);
  });
});

describe("the notice as its move goes", () => {
  type Box = Parameters<typeof ArrivalBox>[0];
  const box = (over: Partial<Box> = {}, busy = false) =>
    renderToStaticMarkup(
      createElement(ArrivalBox, {
        shown: { t: "made", scene: table().scenes.crypt!, floor: table().scenes.crypt!, playersOn: "Battle mat", blackout: false, busy, coDm: false },
        question: null,
        refused: null,
        moving: false,
        compact: false,
        onMove: () => {},
        onPlace: () => {},
        onLeave: () => {},
        ...over,
      }),
    );

  test("a warning takes the line's place, and the two buttons keep their order", () => {
    assert.match(words(box({ question: "Players will see this whole map at once." })), /^Players will see this whole map at once\.CancelMove players anyway$/);
  });

  test("on a small phone too, the button that asks and the one that answers have words of their own", () => {
    const small = { compact: true, narrow: true };
    assert.match(words(box(small)), /Not nowMove here$/);
    const asked = { ...small, question: "Players will see this whole map at once." };
    assert.match(words(box(asked)), /CancelMove now$/);
    // The whole deed is their name, after the words that voice control finds them by.
    assert.match(box(small), /aria-label="Move here\. Move players here"/);
    assert.match(box(asked), /aria-label="Move now\. Move players anyway"/);
  });

  test("on a small phone the tap area of Not now ends where More or the card's edge is", () => {
    const line = /<div data-line="" data-follows=""/;
    assert.match(box({ compact: true }), line);
    assert.doesNotMatch(box(), line);
  });

  test("a refusal stands before the line and keeps the buttons", () => {
    assert.match(words(box({ refused: "Players not moved. That scene was deleted." })), /^Players not moved\. That scene was deleted\. Only you see Crypt level 1\..*Not nowMove players here$/);
  });

  test("busy shows only once the wait is long enough to say so", () => {
    assert.match(words(box({}, true)), /Not nowMove players here$/);
    const html = box({ moving: true }, true);
    assert.match(html, /aria-busy="true"/);
  });
});

describe("the notice once the players are there", () => {
  const moved = (over?: (s: RoomState) => void) => {
    const d = draw(
      table((s) => {
        s.meta = { ...s.meta, playerSceneId: "crypt" };
        over?.(s);
      }),
    );
    movePressed(d.scope, "crypt")(true);
    return d;
  };

  test("Place starts Add token with the whole party, closes a phone's sheet and ends the notice", () => {
    const d = moved();
    assert.match(words(d.html()), /^Players are on Crypt level 1\. (Thistle and Bree|Bree and Thistle) have no token here\.Not nowPlace their tokens$/);
    d.press("Place their tokens");
    const { pending } = d.scope.get(placementSlot).store.getState();
    assert.equal(describePending(pending, null).split(" and ").sort().join(), "Bree,Thistle");
    assert.deepEqual(d.calls, ["setTool add-token", "closeSheets"]);
    assert.equal(d.html(), "");
  });

  test("one character is named on its button, and a computer's side panel stays", () => {
    Object.assign(screen, { innerWidth: 1440, innerHeight: 900 });
    const d = moved((s) => delete s.characters.bree);
    d.press("Place Thistle");
    assert.deepEqual(d.calls, ["setTool add-token", "hideSheet true"]);
  });
});

describe("the record kept in step with the DM's room", () => {
  type Held = { view: RoomState; confirmed: RoomState; sceneId: string | null; sceneLoad?: SceneLoad; toasts?: number };
  const kept = (first: RoomState, sceneId = "crypt") => {
    const scope = new RoomScope();
    const said = hear(scope);
    const toasts: string[] = [];
    const store = createStore<Held>(() => ({ view: first, confirmed: first, sceneId }));
    let listening = 0;
    const heard = {
      ...store,
      subscribe: (fn: Parameters<typeof store.subscribe>[0]) => {
        const stop = store.subscribe(fn);
        listening += 1;
        return () => (stop(), void (listening -= 1));
      },
    };
    const holds = new Map<symbol, ReloadHold>();
    const holdReload = (key: symbol, what: ReloadHold | null) => void (what === null ? holds.delete(key) : holds.set(key, what));
    const end = keepArrival(scope, heard as never, { notify: (text: string) => void toasts.push(text), holdReload });
    return {
      scope,
      store,
      toasts,
      end,
      listening: () => listening,
      record: () => scope.get(arrivalSlot).getState(),
      held: () => [...holds.values()],
      said,
    };
  };
  const placed = (s: RoomState) => {
    for (const id of ["thistle", "bree"]) s.tokens[id] = token(id, { sceneId: "crypt", kind: "pc", actor: { ref: id } });
  };
  const there = (s: RoomState) => void (s.meta = { ...s.meta, playerSceneId: "crypt" });

  test("each change of what the DM holds steps it, and leaving the scene ends the notice", () => {
    const d = kept(table());
    sceneMade(d.scope, "crypt");
    assert.ok(d.record().made);
    d.store.setState({ toasts: 1 });
    assert.ok(d.record().made);
    d.store.setState({ sceneId: "mat" });
    assert.equal(d.record().made, null);
  });

  test("the scene deleted ends it, before the view has left it", () => {
    const d = kept(table());
    sceneMade(d.scope, "crypt");
    d.store.setState({ view: table((s) => delete s.scenes.crypt) });
    assert.equal(d.record().made, null);
  });

  test("players another DM moved there end it, as the confirmed room says", () => {
    const d = kept(table());
    sceneMade(d.scope, "crypt");
    d.store.setState({ view: table(there) });
    assert.ok(d.record().made, "only predicted");
    d.store.setState({ confirmed: table(there) });
    assert.equal(d.record().made, null);
  });

  test("players who came to a scene where nobody is missing are said, once, with no toast", () => {
    const d = kept(table(placed));
    sceneMade(d.scope, "crypt");
    const arrived = movePressed(d.scope, "crypt");
    const now = table((s) => (placed(s), there(s)));
    d.store.setState({ view: now, confirmed: now });
    arrived(true);
    d.store.setState({ view: { ...now } });
    assert.deepEqual(d.said(), ["Players are on Crypt level 1."]);
    assert.deepEqual(d.toasts, []);
  });

  test("players who went on before it was said are not said to be there, and once where they came back", () => {
    const run = (...moves: readonly string[]) => {
      const d = kept(table(placed));
      sceneMade(d.scope, "crypt");
      for (const to of moves) {
        const arrived = movePressed(d.scope, to);
        const now = table((s) => (placed(s), void (s.meta = { ...s.meta, playerSceneId: to })));
        d.store.setState({ view: now, confirmed: now });
        arrived(true);
      }
      return d.said();
    };
    assert.deepEqual(run("crypt"), ["Players are on Crypt level 1."]);
    assert.deepEqual(run("crypt", "mat"), []);
    assert.deepEqual(run("crypt", "mat", "crypt"), ["Players are on Crypt level 1."]);
  });

  test("companions left behind make it a toast", () => {
    const wolf = (s: RoomState) => {
      placed(s);
      s.tokens.wolf = token("wolf", { sceneId: "mat", name: "Wolf", companion: { of: "thistle", turn: "shared" } });
    };
    const d = kept(table(wolf), "mat");
    const arrived = movePressed(d.scope, "crypt");
    const now = table((s) => (placed(s), there(s)));
    d.store.setState({ view: now, confirmed: now, sceneId: "crypt" });
    arrived(true);
    assert.deepEqual(d.toasts, ["Players are on Crypt level 1. Thistle's companion Wolf stays on Battle mat."]);
    assert.deepEqual(d.said(), []);
  });

  test("the page's own reload waits for the scene made here, on its way and then with its notice, until Not now, the move or another scene", () => {
    const wait = [{ until: "move the players to your new scene or press Not now", place: true }];
    /** Made from the players' scene, asked for and not here yet. */
    const made = () => {
      const d = kept(table(), "mat");
      d.store.setState({ sceneLoad: { requested: "crypt", slow: false } });
      assert.deepEqual(d.held(), []);
      sceneMade(d.scope, "crypt");
      assert.deepEqual(d.held(), wait, "on its way");
      return d;
    };
    const open = () => {
      const d = made();
      d.store.setState({ sceneId: "crypt", sceneLoad: SCENE_LOAD_IDLE });
      assert.deepEqual(d.held(), wait, "open with its notice");
      return d;
    };
    const over = (d: ReturnType<typeof made>, how: string) => assert.deepEqual(d.held(), [], how);

    const answered = open();
    dismissArrival(answered.scope);
    over(answered, "Not now");
    const moved = open();
    moved.store.setState({ view: table(there), confirmed: table(there) });
    over(moved, "the players came");
    const left = open();
    left.store.setState({ sceneId: "mat" });
    over(left, "left");
    const refused = made();
    refused.store.setState({ view: table((s) => delete s.scenes.crypt) });
    over(refused, "the server refused the scene");
    const elsewhere = made();
    elsewhere.store.setState({ sceneLoad: SCENE_LOAD_IDLE });
    over(elsewhere, "it never opened, so there is no notice to answer");
    const gone = open();
    gone.end();
    over(gone, "the page went");
  });

  test("it stops with the page", () => {
    const d = kept(table());
    sceneMade(d.scope, "crypt");
    d.end();
    assert.deepEqual([d.scope.get(arrivalRoomSlot).room, d.listening()], [null, 0]);
    d.store.setState({ sceneId: "mat" });
    assert.ok(d.record().made);
  });
});

describe("what the notice says aloud, a moment after it shows", () => {
  const warns = (s: RoomState) => void (s.scenes.crypt = scene("crypt", { name: "Crypt level 1" }));
  const ASKS = "Fog is off here, so players will see the whole scene.";
  const LINE = "Only you see Crypt level 1. Players are on Battle mat.";
  const REFUSED = { code: "gone", message: "scene is not here", text: "Not saved. Scene is not here." } as const;

  /** The notice drawn over a room that changes, its effects run. */
  function live(over?: (s: RoomState) => void) {
    const scope = new RoomScope();
    const said = hear(scope);
    const d = draw(table(over), scope);
    keepArrival(scope, d.store as never, { notify: () => {}, holdReload: () => {} });
    sceneMade(scope, "crypt");
    d.buttons();
    return { ...d, said, room: (next: (s: RoomState) => void) => d.store.setState({ view: table(next), confirmed: table(next) }) };
  }
  const settled = () => new Promise((r) => setTimeout(r, 0));

  test("the line as it reads by then, and nothing once the notice is gone", () => {
    assert.deepEqual(live().said(), [LINE]);

    const renamed = live();
    renamed.room((s) => (s.scenes.mat = scene("mat", { name: "Road" })));
    assert.deepEqual(renamed.said(), ["Only you see Crypt level 1. Players are on Road."]);

    const answered = live();
    answered.press("Not now");
    assert.deepEqual(answered.said(), []);

    const left = live();
    left.store.setState({ sceneId: "mat" });
    assert.deepEqual(left.said(), []);
  });

  test("the question, while the notice asks it", () => {
    const asks = live(warns);
    asks.said();
    asks.press("Move players here");
    assert.deepEqual(asks.said(), [LINE, ASKS]);

    const moot = live(warns);
    moot.said();
    moot.press("Move players here");
    moot.room(() => {});
    assert.deepEqual(moot.said(), [LINE], "the fog came on, so there is nothing to ask");

    const gone = live(warns);
    gone.said();
    gone.press("Move players here");
    gone.store.setState({ sceneId: "mat" });
    assert.deepEqual(gone.said(), [LINE]);

    const cancelled = live(warns);
    cancelled.said();
    cancelled.after("Move players here", "Cancel");
    assert.deepEqual(cancelled.said(), [LINE]);

    const floors = live((s) => {
      s.scenes.crypt = scene("crypt", { name: "Crypt level 1", floor: { of: "crypt", level: 0, name: "Ground floor" } });
      s.scenes.loft = scene("loft", { name: "Crypt level 1", floor: { of: "crypt", level: 1, name: "Loft", height: 10 } });
    });
    floors.said();
    floors.press("Move players here");
    floors.store.setState({ sceneId: "loft" });
    assert.deepEqual(floors.said(), [LINE], "the loft would ask the same, and was not asked");
  });

  test("a refusal, while it stands in the notice", async () => {
    const refuse = async (then?: (d: ReturnType<typeof live>) => void) => {
      const d = live();
      d.said();
      d.press("Move players here");
      d.sent[0]!.onAnswer!("refused", REFUSED);
      await settled();
      assert.deepEqual(d.calls, [], "in the notice, not a toast");
      then?.(d);
      return d.said().slice(1);
    };
    assert.match((await refuse()).join(), /^Players not moved\./);
    assert.deepEqual(await refuse((d) => d.press("Not now")), []);
    assert.deepEqual(await refuse((d) => d.press("Move players here")), [], "pressed again, it has left the notice");
  });
});
