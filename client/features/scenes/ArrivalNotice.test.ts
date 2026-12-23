import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { character, room, scene, token } from "#shared/testutil.ts";
import { FakeClock } from "../../state/testing.ts";
import { Announcer, announcerSlot, TOGETHER_MS } from "../announce/service.ts";
import { RoomScope, RoomScopeProvider } from "../../state/scope.ts";
import type { OnAnswer } from "../../state/types.ts";
import { RoomProvider } from "../../state/view.ts";
import { words, type Drawn } from "../party/table.testutil.ts";
import { placementSlot } from "../tokens/placement.ts";
import { arrivalRoomSlot, arrivalSlot, movePressed, sceneMade } from "./arrival.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ArrivalBox, ArrivalNotice, keepArrival } = await import("./ArrivalNotice.tsx");

/*
 * The notice as it draws and what its buttons do, in a room whose record
 * already holds a scene made or a move taken (arrival.test.ts keeps the
 * record's own rules).
 */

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

function draw(view: RoomState, scope = new RoomScope()) {
  // A drawing on the server reads a store's first state, where the page reads its state now.
  const records = scope.get(arrivalSlot);
  records.getInitialState = records.getState;
  const calls: string[] = [];
  const sent: { op: ClientOp; quiet: boolean | undefined; onAnswer: OnAnswer | undefined }[] = [];
  const store = createStore(() => ({ view, confirmed: view, sceneId: "crypt", you: { memberId: "dm1", role: "dm" }, roomId: "r1", pending: [], local: { selectedIds: [], tool: "select" } }));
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
  const buttons = () => {
    const out: Drawn[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      const el = node as (Drawn & { $$typeof?: unknown }) | null;
      if (el === null || typeof el !== "object" || el.$$typeof === undefined) return;
      const name = typeof el.type === "function" ? el.type.name : "";
      if (name === "Button") out.push(el);
      if (name === "ArrivalBox") walk((el.type as (props: unknown) => unknown)(el.props));
      walk(el.props.children);
      walk(el.props.action);
    };
    inRoom(
      createElement(function Probe() {
        walk(ArrivalNotice());
        return null;
      }),
    );
    return out;
  };
  const press = (label: string, detail = 1) => {
    const button = buttons().find((b) => b.props.children === label);
    assert.ok(button, `${label} is drawn`);
    (button.props.onClick as (e: unknown) => void)({ detail });
  };
  return { scope, calls, sent, press, buttons, html: () => inRoom(createElement(ArrivalNotice)) };
}

describe("the notice after a scene is made", () => {
  test("says who sees it, with its buttons described by the line, and no live region of its own", () => {
    const d = draw(table());
    assert.equal(d.html(), "", "nothing to say");
    sceneMade(d.scope, "crypt");
    const html = d.html();
    assert.match(words(html), /^Only you see Crypt level 1\. Players are on Battle mat\.Move players here/);
    assert.match(html, /<strong>Crypt level 1<\/strong>/);
    const line = /<span id="([^"]+)"/.exec(html)?.[1];
    assert.equal([...html.matchAll(/aria-describedby="([^"]+)"/g)].filter((m) => m[1] === line).length, 2);
    assert.doesNotMatch(html, /role="(status|alert)"|aria-live/);
    assert.deepEqual(d.buttons().map((b) => b.props.children), ["Move players here", "Not now"]);
  });

  test("Move sends the move quietly, once, and the notice waits busy", () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    d.press("Move players here");
    assert.deepEqual(d.sent.map((s) => [s.op, s.quiet]), [[{ t: "room.setPlayerScene", sceneId: "crypt" }, true]]);
    d.press("Move players here");
    assert.equal(d.sent.length, 1, "a second press while it waits sends nothing");
    assert.deepEqual(d.scope.get(arrivalSlot).getState().out.map((m) => [m.sceneId, m.live]), [["crypt", true]]);
  });

  test("the second click of a double click presses nothing", () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    d.press("Move players here", 2);
    d.press("Not now", 2);
    assert.equal(d.sent.length, 0);
    assert.ok(d.scope.get(arrivalSlot).getState().made);
  });

  test("a held Enter presses neither button again", () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    assert.equal(d.buttons().length, 2);
    for (const button of d.buttons()) {
      const stopped = (repeat: boolean) => {
        let prevented = false;
        (button.props.onKeyDown as (e: unknown) => void)({ key: "Enter", repeat, preventDefault: () => (prevented = true) });
        return prevented;
      };
      assert.deepEqual([stopped(false), stopped(true)], [false, true]);
    }
  });

  test("a scene that warns sends nothing at the first press", () => {
    const d = draw(table((s) => (s.scenes.crypt = scene("crypt", { name: "Crypt level 1" }))));
    sceneMade(d.scope, "crypt");
    d.press("Move players here");
    assert.equal(d.sent.length, 0);
    assert.ok(d.scope.get(arrivalSlot).getState().made, "the notice stands");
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

  test("on a short screen it is one line with its buttons in the row", () => {
    const d = draw(table());
    sceneMade(d.scope, "crypt");
    Object.assign(screen, { innerWidth: 844, innerHeight: 320 });
    const html = d.html();
    assert.match(html, /white-space:nowrap/);
    assert.match(words(html), /MoreMove players hereNot now$/);
  });
});

describe("the notice as its move goes", () => {
  type Box = Parameters<typeof ArrivalBox>[0];
  const box = (over: Partial<Box> = {}, busy = false) =>
    renderToStaticMarkup(
      createElement(ArrivalBox, {
        shown: { t: "made", scene: table().scenes.crypt!, playersOn: "Battle mat", blackout: false, busy },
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

  test("a warning takes the line's place, with Cancel where Move players here was", () => {
    assert.match(words(box({ question: "Players will see this whole map at once." })), /^Players will see this whole map at once\.CancelMove players anyway$/);
  });

  test("a refusal stands before the line and keeps the buttons", () => {
    assert.match(words(box({ refused: "Players not moved. That scene was deleted." })), /^Players not moved\. That scene was deleted\. Only you see Crypt level 1\..*Move players hereNot now$/);
  });

  test("busy shows only once the wait is long enough to say so", () => {
    assert.match(words(box({}, true)), /Move players hereNot now$/);
    const html = box({ moving: true }, true);
    assert.match(words(html), /Moving players…/);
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
    assert.match(words(d.html()), /^Players are on Crypt level 1\. (Thistle and Bree|Bree and Thistle) have no token here\.Place their tokensNot now$/);
    d.press("Place their tokens");
    const { pending } = d.scope.get(placementSlot).store.getState();
    assert.equal(pending.kind === "batch" && pending.what.split(" and ").sort().join(), "Bree,Thistle");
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
  type Held = { view: RoomState; confirmed: RoomState; sceneId: string | null; toasts?: number };
  const kept = (first: RoomState, sceneId = "crypt") => {
    const scope = new RoomScope();
    const clock = new FakeClock();
    const announcer = new Announcer(clock);
    const said: string[] = [];
    announcer.listen("room", (s) => said.push(s.text));
    const get = scope.get.bind(scope);
    scope.get = ((slot: unknown) => (slot === announcerSlot ? announcer : get(slot as never))) as typeof scope.get;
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
    const end = keepArrival(scope, heard as never, { notify: (text: string) => void toasts.push(text) });
    return {
      scope,
      store,
      toasts,
      end,
      listening: () => listening,
      record: () => scope.get(arrivalSlot).getState(),
      said: () => {
        clock.advance(TOGETHER_MS);
        return said;
      },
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

  test("it stops with the page", () => {
    const d = kept(table());
    sceneMade(d.scope, "crypt");
    d.end();
    assert.deepEqual([d.scope.get(arrivalRoomSlot).room, d.listening()], [null, 0]);
    d.store.setState({ sceneId: "mat" });
    assert.ok(d.record().made);
  });
});
