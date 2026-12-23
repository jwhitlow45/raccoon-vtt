import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, mock, test } from "node:test";
import type { RoomState, Scene } from "#shared/model.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { SQUARES } from "#shared/rules/grid.ts";
import { playersSee } from "#shared/rules/floors.ts";
import { DM, randomState, rng, room, scene } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { SAID_MS } from "../../lib/said.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { FogPress } from "./store.ts";

/*
 * The Fog tool's line (FE-35): what players get comes first, whatever keeps
 * the fog from them, and a press that changes their fog at once says what
 * they have now, until the next gesture.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { default: FogOptions, fogLine, fogReach, shapeHint } = await import("./Options.tsx");
const { fogReceipt, fogSlot, resetFogGesture } = await import("./store.ts");
const { fogTool } = await import("./tool.tsx");
const { EXPLORED_UNDO_HINT } = await import("../vision/sightMode.ts");

type Line = Parameters<typeof fogLine>[0];
const DRAG = shapeHint("rect", SQUARES);
const LIVE: Line = { live: true, mode: "reveal", drafted: 0, vision: false, reach: "seen", said: null, gesture: DRAG };

describe("the Fog line's words", () => {
  const cases: [string, Partial<Line>, string][] = [
    ["Draft, nothing waiting", { live: false }, `Edits stay in your draft. ${DRAG}`],
    ["Draft, edits waiting", { live: false, drafted: 2 }, `Players don't see your draft. ${DRAG}`],
    ["Draft says where edits go, whatever players see", { live: false, reach: "scene" }, `Edits stay in your draft. ${DRAG}`],
    ["Live, seen", {}, `Players see each edit now. ${DRAG}`],
    ["Live, Add fog without party vision", { mode: "hide" }, `Players see each edit now. ${DRAG}`],
    ["Live, Add fog with party vision", { mode: "hide", vision: true }, `Players keep what's in sight. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Live, Clear fog with party vision", { vision: true }, `Players see each edit now. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Live, another scene", { reach: "scene" }, `Players aren't on this map. ${DRAG}`],
    ["Live, a floor not reached", { reach: "floor" }, `Players can't see this floor yet. ${DRAG}`],
    ["Live, a blackout", { reach: "blackout", mode: "hide", vision: true }, `Players see black for now. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Reveal all", { said: "reveal" }, "Players see the whole map."],
    ["Reveal all, in Draft", { said: "reveal", live: false, drafted: 3 }, "Players see the whole map."],
    ["Fog all", { said: "hide" }, "Players see none of this map."],
    ["Fog all with party vision", { said: "hide", vision: true }, `Players keep what's in sight. ${EXPLORED_UNDO_HINT}`],
    ["publish", { said: "publish", live: false }, "Players have your changes."],
    ["Reveal all on a private scene", { said: "reveal", reach: "scene" }, "Map cleared. Players aren't on this map."],
    ["Fog all on a floor not reached", { said: "hide", reach: "floor", vision: true }, `Map fogged. Players can't see this floor yet. ${EXPLORED_UNDO_HINT}`],
    ["publish in a blackout", { said: "publish", reach: "blackout" }, "Draft applied. Players see black for now."],
  ];
  for (const [name, over, words] of cases) test(name, () => assert.equal(fogLine({ ...LIVE, ...over }), words));
});

describe("whether the fog reaches the players", () => {
  const floor = (id: string, level: number): Scene => scene(id, { name: "Tower", floor: { of: "g", level, name: id, height: 10 } });
  const tower = (over: Partial<RoomState> = {}): RoomState => room({ meta: { ...room().meta, playerSceneId: "g" }, scenes: { g: floor("g", 0), u: floor("u", 1), s2: scene("s2", { order: 1 }) }, ...over });
  const dark = (state: RoomState): RoomState => ({ ...state, meta: { ...state.meta, view: { follow: false, blackout: true } } });

  test("the scene speaks before the floor, and the floor before the blackout", () => {
    assert.equal(fogReach(tower(), "g"), "seen");
    assert.equal(fogReach(tower(), "u"), "floor");
    assert.equal(fogReach(tower(), "s2"), "scene");
    assert.equal(fogReach(dark(tower()), "g"), "blackout");
    assert.equal(fogReach(dark(tower()), "u"), "floor");
    assert.equal(fogReach(dark(tower()), "s2"), "scene");
    assert.equal(fogReach(room({ meta: { ...room().meta, playerSceneId: null } }), "s1"), "scene", "players on no scene at all");
  });

  test("it says seen exactly where the shared rule says players see the floor", () => {
    const r = rng(261222);
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const base = i % 2 === 0 ? randomState(r) : tower({ openFloors: r() < 0.5 ? { u: true } : {} } as Partial<RoomState>);
      const state = r() < 0.3 ? dark(base) : base;
      for (const id of Object.keys(state.scenes)) {
        const reach = fogReach(state, id);
        seen.add(reach);
        assert.equal(reach === "seen", playersSee(state, id), `${id}: ${reach}`);
      }
    }
    assert.deepEqual([...seen].sort(), ["blackout", "floor", "scene", "seen"], "every answer came up");
  });
});

describe("a receipt", () => {
  function setup(state: RoomState = room({ scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1, fogEnabled: true }) } })) {
    const clock = new FakeClock();
    const outbox = new FakeOutbox();
    const server = new LocalServer(structuredClone(state), DM, "s1");
    const live = createRoomStore({ roomId: "R1", you: DM, clock, random: () => 0.5, clientId: "c1" });
    live.setOutbox(outbox);
    const hello = live.prepareHello();
    live.setConnection("open");
    live.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
    applyTestHistory(live, hello.resumeFrom - 1);
    const deliver = () => {
      const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
      outbox.sent = [];
      for (const msg of server.batch(ops) as ServerMessage[]) if (msg.t === "ev") live.applyEv(msg);
    };
    const scope = new RoomScope();
    const fog = scope.get(fogSlot).store;
    const store = live.store;
    const press = (op: FogPress, sceneId = "s1") => {
      const v = () => store.getState();
      const onAnswer = fogReceipt(fog, op, sceneId, () => ({ sceneId: v().sceneId, tiles: v().floorView?.fogTiles }));
      live.dispatch(op === "publish" ? { t: "fog.publish", sceneId } : { t: "fog.reset", sceneId, to: op === "hide" ? "hidden" : "revealed" }, { onAnswer });
    };
    /** The line as the options draw it now. A server render reads a store's first state, so both hand it the one they hold. */
    const line = () => {
      const read = <T extends object>(s: T & { getState: () => unknown }) => ({ ...s, getInitialState: s.getState });
      fog.getInitialState = fog.getState;
      const html = renderToStaticMarkup(
        createElement(RoomProvider, { store: read(store) as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(FogOptions) }) }),
      );
      const found = /data-options-line="shown"[^>]*><span[^>]*>(.*?)<\/span>/.exec(html);
      assert.ok(found, "the line is drawn");
      return found[1]!.replaceAll("&#x27;", "'");
    };
    const ctx = { scope, camera: () => ({ x: 0, y: 0, scale: 40 }), getState: () => store.getState(), scene: state.scenes.s1!, actions: live } as unknown as Parameters<NonNullable<typeof fogTool.activate>>[0];
    const down = () => fogTool.pointer!.down!({ world: { x: 1, y: 1 }, screen: { x: 40, y: 40 } } as never, ctx);
    return { live, store, deliver, fog, press, line, ctx, down, server };
  }

  afterEach(() => {
    mock.timers.reset();
    delete (globalThis as { rvttSaidMs?: number }).rvttSaidMs;
  });

  test("comes with the server's answer and not before it, and goes after 10 s", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    assert.equal(s.line(), `Edits stay in your draft. ${DRAG}`);
    s.press("reveal");
    assert.equal(s.line(), `Edits stay in your draft. ${DRAG}`, "nothing is said ahead of the answer");
    s.deliver();
    assert.equal(s.line(), "Players see the whole map.");
    mock.timers.tick(SAID_MS - 1);
    assert.equal(s.line(), "Players see the whole map.");
    mock.timers.tick(1);
    assert.equal(s.line(), `Edits stay in your draft. ${DRAG}`);
    assert.equal(SAID_MS, 10_000);
  });

  test("a second press's receipt keeps its own 10 s", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("reveal");
    s.deliver();
    mock.timers.tick(6_000);
    s.press("hide");
    s.deliver();
    assert.equal(s.line(), "Players see none of this map.");
    mock.timers.tick(6_000);
    assert.equal(s.line(), "Players see none of this map.", "the first press's timer took nothing away");
    mock.timers.tick(4_000);
    assert.equal(s.line(), `Edits stay in your draft. ${DRAG}`);
  });

  test("the page's hook sets another time", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    (globalThis as { rvttSaidMs?: number }).rvttSaidMs = 50;
    const s = setup();
    s.press("reveal");
    s.deliver();
    mock.timers.tick(50);
    assert.equal(s.fog.getState().said, null);
  });

  test("each of the three buttons asks for the receipt of what it sends", () => {
    const options = readFileSync(new URL("./Options.tsx", import.meta.url), "utf8");
    const sent = [...options.matchAll(/dispatch\(\{ t: "(fog\.(?:publish|reset))", sceneId(?:, to: "(\w+)")? \}(?:, answered\("(\w+)"\))?\)/g)].map((m) => m.slice(1));
    assert.deepEqual(sent, [
      ["fog.publish", undefined, "publish"],
      ["fog.reset", "hidden", "hide"],
      ["fog.reset", "revealed", "reveal"],
    ]);
  });

  test("a refused press leaves none", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    // Another DM deleted the scene meanwhile, so the server refuses the press.
    delete s.server.state.scenes.s1;
    s.press("reveal");
    assert.equal(s.store.getState().pending.length, 1);
    s.deliver();
    assert.equal(s.store.getState().pending.length, 0, "the server answered");
    assert.equal(s.fog.getState().said, null);
  });

  test("a press on the map takes it away, and one made before the answer keeps it from showing", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("hide");
    s.deliver();
    assert.equal(s.line(), "Players see none of this map.");
    s.down();
    assert.equal(s.line(), `Edits stay in your draft. ${DRAG}`);
    s.press("reveal");
    s.down();
    s.deliver();
    assert.equal(s.fog.getState().said, null, "the answer came after a new gesture");
  });

  test("the tool or the scene changing takes it away, and an answer that comes after either shows nothing", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("reveal");
    s.deliver();
    fogTool.deactivate!(s.ctx);
    assert.equal(s.fog.getState().said, null);
    s.press("hide");
    resetFogGesture(s.fog);
    s.deliver();
    assert.equal(s.fog.getState().said, null);
    // The scene shown can change before the tool hears of it.
    s.press("reveal", "s2");
    s.deliver();
    assert.equal(s.fog.getState().said, null, "a press for a scene no longer shown");
  });

  test("the fog changing again takes it away, since its words would no longer be so, and another op does not", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("hide");
    s.deliver();
    s.press("reveal");
    s.deliver();
    s.live.dispatch({ t: "scene.update", sceneId: "s1", patch: { name: "Crypt" } });
    s.deliver();
    assert.equal(s.line(), "Players see the whole map.", "a new name leaves the fog as it was");
    s.live.dispatch({ t: "fog.live", sceneId: "s1", ops: [{ id: "f1", mode: "hide", shape: { kind: "rect", x: 0, y: 0, w: 4, h: 4 } }] });
    s.deliver();
    assert.equal(s.line(), `Edits stay in your draft. ${DRAG}`);
  });

  test("its words follow the state: a blackout while it shows changes them, and a warning wins over it", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("reveal");
    s.deliver();
    s.live.dispatch({ t: "view.blackout", blackout: true });
    s.deliver();
    assert.equal(s.line(), "Map cleared. Players see black for now.");
    s.fog.setState({ note: "The draft is full." });
    assert.equal(s.line(), "The draft is full.");
  });
});
