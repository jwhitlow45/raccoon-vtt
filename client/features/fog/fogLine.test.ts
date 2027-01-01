import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import type { ReactElement } from "react";
import { exploreOps, floorsExplored } from "#server/rooms/explore.ts";
import { GROUND, putOpeningOp, UPPER } from "#shared/floorLinksTestutil.ts";
import { sightOf } from "#shared/keys.ts";
import { FOG_SUBCELLS, type FogOp, type RoomState, type Scene, type SceneVision, type Viewer } from "#shared/model.ts";
import { lamp, openTower, pc } from "#shared/openingsTestutil.ts";
import { perPlayerState, playersOf } from "#shared/perPlayerTestutil.ts";
import { projectState } from "#shared/project.ts";
import type { Op, ServerMessage } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { ownedBy, playersSee } from "#shared/rules/floors.ts";
import { SQUARES } from "#shared/rules/grid.ts";
import { actor, character, DM, member, randomState, rng, room, scene, token } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { revealedMask } from "../../lib/fogTiles.ts";
import { SAID_MS } from "../../lib/said.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { FogPress } from "./store.ts";

type Ev = Extract<ServerMessage, { t: "ev" }>;

/*
 * The Fog tool's line (FE-35): what players get comes first, whatever keeps
 * the fog from them, and a press that changes their fog at once says what
 * they have now, until the next gesture.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { default: FogOptions, fogLine, fogOffLine, fogReach, shapeHint } = await import("./Options.tsx");
const { fogGround, fogReceipt, fogSlot, pressOps, resetFogGesture, saidOn } = await import("./store.ts");
const { drawn } = await import("../../components/testing/drawn.ts");
const { fogTool } = await import("./tool.tsx");
const { EXPLORED_UNDO_HINT } = await import("../vision/sightMode.ts");

type Line = Parameters<typeof fogLine>[0];
const DRAG = shapeHint("rect", SQUARES);
const LIVE: Line = { online: true, live: true, mode: "reveal", drafted: 0, vision: false, reach: "seen", said: null, gesture: DRAG };

const CLEARED: Line["said"] = { op: "reveal", hid: false };
const FOGGED: Line["said"] = { op: "hide", hid: true };
const SENT: Line["said"] = { op: "publish", hid: false };
const SENT_HIDING: Line["said"] = { op: "publish", hid: true };

describe("the Fog line's words", () => {
  const cases: [string, Partial<Line>, string][] = [
    ["Draft, nothing waiting", { live: false }, `Edits stay in your draft. ${DRAG}`],
    ["Draft, edits waiting", { live: false, drafted: 2 }, `Players don't see your draft. ${DRAG}`],
    ["Draft says where edits go, whatever players see", { live: false, reach: "scene" }, `Edits stay in your draft. ${DRAG}`],
    ["Live, seen", {}, `Players see each edit now. ${DRAG}`],
    ["Live, Add fog without party vision", { mode: "hide" }, `Players see each edit now. ${DRAG}`],
    ["Live, Add fog with party vision", { mode: "hide", vision: true }, `Players keep what's in sight. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Live, Remove fog with party vision", { vision: true }, `Players see each edit now. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Live, another scene", { reach: "scene" }, `Players aren't on this map. ${DRAG}`],
    ["Live, a floor not reached", { reach: "floor" }, `Players can't see this floor yet. ${DRAG}`],
    ["Live, a floor some player holds", { reach: "some" }, `Players on this floor see it. ${DRAG}`],
    ["Live, a blackout", { reach: "blackout", mode: "hide", vision: true }, `Players see black for now. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Remove all fog", { said: CLEARED }, "Players see the whole map."],
    ["Remove all fog, in Draft", { said: CLEARED, live: false, drafted: 3 }, "Players see the whole map."],
    ["Fog all", { said: FOGGED }, "Players see none of this map."],
    ["Fog all with party vision", { said: FOGGED, vision: true }, `Players keep what's in sight. ${EXPLORED_UNDO_HINT}`],
    ["publish", { said: SENT, live: false }, "Players have your changes."],
    ["publish with party vision", { said: SENT, live: false, vision: true }, `Players have your changes. ${EXPLORED_UNDO_HINT}`],
    ["publish a draft that adds fog", { said: SENT_HIDING, live: false }, "Players have your changes."],
    ["publish a draft that adds fog, with party vision", { said: SENT_HIDING, live: false, vision: true }, `Draft applied. Players keep what's in sight. ${EXPLORED_UNDO_HINT}`],
    ["Remove all fog on a private scene", { said: CLEARED, reach: "scene" }, "Map cleared. Players aren't on this map."],
    ["Fog all on a floor not reached", { said: FOGGED, reach: "floor", vision: true }, `Map fogged. Players can't see this floor yet. ${EXPLORED_UNDO_HINT}`],
    ["publish in a blackout", { said: SENT, reach: "blackout" }, "Draft applied. Players see black for now."],
    ["Remove all fog on a floor some player holds", { said: CLEARED, reach: "some" }, "Map cleared. Players on this floor see it."],
    ["Live, no connection", { online: false }, `No connection. Edits go out once you're back online. ${DRAG}`],
    ["Live, Add fog with party vision, no connection", { online: false, mode: "hide", vision: true }, `No connection. Edits go out once you're back online. ${DRAG} ${EXPLORED_UNDO_HINT}`],
    ["Live, a floor some player holds, no connection", { online: false, reach: "some" }, `No connection. Edits go out once you're back online. ${DRAG}`],
    ["Live, another scene, no connection", { online: false, reach: "scene" }, `No connection. Edits go out once you're back online. ${DRAG}`],
    ["Live, a floor not reached, no connection", { online: false, reach: "floor" }, `No connection. Edits go out once you're back online. ${DRAG}`],
    ["Live, a blackout, no connection", { online: false, reach: "blackout" }, `No connection. Edits go out once you're back online. ${DRAG}`],
    ["Draft, edits waiting, no connection", { online: false, live: false, drafted: 2 }, `Edits stay in your draft. ${DRAG}`],
    ["Draft, nothing waiting, no connection", { online: false, live: false }, `Edits stay in your draft. ${DRAG}`],
    ["a receipt, once the connection drops", { online: false, said: CLEARED }, `No connection. Edits go out once you're back online. ${DRAG}`],
  ];
  for (const [name, over, words] of cases) test(name, () => assert.equal(fogLine({ ...LIVE, ...over }), words));

  const off: [string, Parameters<typeof fogOffLine>[0], string][] = [
    ["fog off", { online: true, reach: "seen" }, "Fog is off for this scene, so players see all of it."],
    ["fog off, another scene", { online: true, reach: "scene" }, "Players aren't on this map."],
    ["fog off, a floor not reached", { online: true, reach: "floor" }, "Players can't see this floor yet."],
    ["fog off, a floor some player holds", { online: true, reach: "some" }, "Players on this floor see it."],
    ["fog off, a blackout", { online: true, reach: "blackout" }, "Players see black for now."],
    ["fog off, no connection", { online: false, reach: "seen" }, "No connection. Edits go out once you're back online."],
    ["fog off, another scene, no connection", { online: false, reach: "scene" }, "No connection. Edits go out once you're back online."],
  ];
  for (const [name, state, words] of off) test(name, () => assert.equal(fogOffLine(state), words));
});

/** A co-DM, whose ops the server may take beside this one's. */
const OTHER: Viewer = { memberId: "dm2", role: "dm" };
/** A table display, which owns nothing. */
const TV: Viewer = { memberId: "tv", role: "player" };

const floor = (id: string, level: number): Scene => scene(id, { name: "Tower", fogEnabled: true, floor: { of: "g", level, name: id, height: 10 } });
const tower = (over: Partial<RoomState> = {}): RoomState => room({ meta: { ...room().meta, playerSceneId: "g" }, scenes: { g: floor("g", 0), u: floor("u", 1), s2: scene("s2", { order: 1, fogEnabled: true }) }, ...over });
const dark = (state: RoomState): RoomState => ({ ...state, meta: { ...state.meta, view: { follow: false, blackout: true } } });

/** The scenes a viewer's page is sent. */
const sentTo = (state: RoomState, viewer: Viewer) => projectState(state, viewer, { sceneId: state.meta.playerSceneId });
/** The ground a viewer's page shows of a scene, one byte a sub-cell. */
const shownTo = (state: RoomState, viewer: Viewer, id: string) => revealedMask(state.scenes[id]!.bounds, id, sentTo(state, viewer).fogTiles).revealed;
/** The room with none of the DM's fog cleared and nothing explored but what is in sight now. */
const onlySight = (state: RoomState): RoomState => {
  let bare: RoomState = { ...state, fogTiles: {}, exploredTiles: {}, exploredBy: {} };
  for (const op of exploreOps(bare, floorsExplored(bare))) {
    const result = applyOp(bare, op, OTHER, { seq: 999, at: "2026-12-22T00:00:00.000Z" });
    assert.ok(result.ok);
    bare = result.state;
  }
  return bare;
};

describe("whether the fog reaches the players", () => {
  test("the scene speaks before the floor, and the floor before the blackout", () => {
    assert.equal(fogReach(tower(), "g"), "seen");
    assert.equal(fogReach(tower(), "u"), "floor");
    assert.equal(fogReach(tower(), "s2"), "scene");
    assert.equal(fogReach(dark(tower()), "g"), "blackout");
    assert.equal(fogReach(dark(tower()), "u"), "floor");
    assert.equal(fogReach(dark(tower()), "s2"), "scene");
    assert.equal(fogReach(room({ meta: { ...room().meta, playerSceneId: null } }), "s1"), "scene", "players on no scene at all");
  });

  test("a floor not reached that a player holds through a hidden creature of their own has words of its own, but not in a blackout", () => {
    const held = tower({ tokens: { t1: token("t1", { sceneId: "u", ownerIds: ["p1"], visibility: "dm" }) } });
    assert.equal(fogReach(held, "u"), "some");
    assert.equal(fogReach(dark(held), "u"), "floor");
    const byCharacter = tower({ characters: { c1: character("c1", { ownerIds: ["p2"] }) }, tokens: { t1: token("t1", { sceneId: "u", visibility: "dm", actor: { ref: "c1" } }) } });
    assert.equal(fogReach(byCharacter, "u"), "some");
    assert.equal(fogReach(tower({ tokens: { t1: token("t1", { sceneId: "u", ownerIds: ["dm1"], visibility: "dm" }) } }), "u"), "floor", "a DM's own creature");
    assert.equal(fogReach(tower({ tokens: { t1: token("t1", { sceneId: "s2", ownerIds: ["p1"] }) } }), "s2"), "scene", "a creature left on another scene");
  });

  test("the DM's copy says of each scene what every player's page and the TV are sent of it, edits with it", () => {
    const r = rng(261222);
    const seen: Record<string, number> = {};
    const bounds = { w: 4, h: 4 };
    for (let i = 0; i < 600; i++) {
      let state: RoomState;
      if (i % 3 === 0) state = randomState(r);
      else if (i % 3 === 1) state = perPlayerState(r);
      else {
        state = tower({ openFloors: r() < 0.2 ? { u: true } : {}, characters: { c1: character("c1", { ownerIds: r() < 0.5 ? ["p2"] : [] }) } } as Partial<RoomState>);
        for (let k = 0; k < 3; k++) {
          const owner = [[], ["p1"], ["p2"], ["dm1"]][Math.floor(r() * 4)]!;
          const actor = r() < 0.3 ? { actor: { ref: "c1" } as const } : {};
          state.tokens[`t${k}`] = token(`t${k}`, { sceneId: ["g", "u", "u", "s2"][Math.floor(r() * 4)]!, ownerIds: owner, visibility: r() < 0.8 ? "dm" : "all", ...actor });
        }
      }
      if (r() < 0.2) state = dark(state);
      for (const id of Object.keys(state.scenes)) {
        const reach = fogReach(projectState(state, DM, { sceneId: id }) as RoomState, id);
        seen[reach] = (seen[reach] ?? 0) + 1;
        const at = `${i} ${id}: ${reach}`;
        const holds = (v: Viewer) => sentTo(state, v).scenes[id] !== undefined;
        const players = playersOf(state);
        const holders = players.filter(holds);
        assert.equal(reach === "seen", playersSee(state, id), at);
        assert.equal(holds(TV), reach === "seen", `${at}, on the TV`);
        if (reach === "seen") assert.equal(holders.length, players.length, at);
        else if (reach === "some") {
          assert.ok(holders.length > 0, at);
          // The words name them: the players with a creature of their own there.
          const there = players.filter((p) => Object.values(state.tokens).some((t) => t.sceneId === id && ownedBy(state, p.memberId, t)));
          assert.deepEqual(holders, there, at);
        } else assert.deepEqual(holders, [], at);
        // With fog off the words say it of the whole scene.
        const words = fogOffLine({ online: true, reach });
        assert.equal(words.includes("players see all of it"), [...players, TV].every(holds), `${at}: ${words}`);
        assert.equal(words === "Players on this floor see it.", holders.length > 0 && !holds(TV), `${at}: ${words}`);
        // A Live edit then shows on their pages, and on no one else's.
        if (i % 6 > 2) continue;
        const cleared = applyOp({ ...state, scenes: { ...state.scenes, [id]: { ...state.scenes[id]!, fogEnabled: true, bounds } }, fogTiles: {} }, { t: "fog.reset", sceneId: id, to: "revealed" }, DM, { seq: 9, at: "2026-12-22T00:00:00.000Z" });
        assert.ok(cleared.ok);
        for (const p of [...players, TV]) assert.equal(shownTo(cleared.state, p, id).every((b) => b === 1), reach === "seen" || holders.includes(p), `${at}, ${p.memberId}`);
      }
    }
    assert.deepEqual(Object.keys(seen).sort(), ["blackout", "floor", "scene", "seen", "some"], "every answer came up");
    for (const [reach, n] of Object.entries(seen)) assert.ok(n > 20, `${reach} came up ${n} times`);
  });
});

describe("a receipt", () => {
  function setup(state: RoomState = room({ scenes: { s1: scene("s1", { fogEnabled: true }), s2: scene("s2", { order: 1, fogEnabled: true }) } })) {
    const clock = new FakeClock();
    const outbox = new FakeOutbox();
    const server = new LocalServer(structuredClone(state), DM, "s1");
    const live = createRoomStore({ roomId: "R1", you: DM, clock, random: () => 0.5, clientId: "c1" });
    live.setOutbox(outbox);
    /** The socket opening, at first and after a drop, with the server's snapshot. */
    const connect = () => {
      const hello = live.prepareHello();
      live.setConnection("open");
      live.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
      applyTestHistory(live, hello.resumeFrom - 1);
    };
    connect();
    /** The explore step, on every floor players see, as the actor runs it. */
    const explored = () => exploreOps(server.state, floorsExplored(server.state)).map((op) => server.external(op, OTHER));
    /** What the server sends of these, as one event. */
    const told = (evs: (Ev | null)[]) => {
      const some = evs.filter((ev) => ev !== null);
      if (some.length > 0) live.applyEv(some.reduce((a, b) => ({ ...a, ...b, changes: [...a.changes, ...b.changes] })));
    };
    /**
     * The server's answer to everything sent, with a co-DM's ops it took
     * `before` and `after` in the same batch, as one event. Party vision
     * explores at a batch's end, as on the server.
     */
    const deliver = (before: Op[] = [], after: Op[] = []) => {
      const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
      outbox.sent = [];
      const evs = before.map((op) => server.external(op, OTHER)).concat((server.batch(ops) as ServerMessage[]).filter((m): m is Ev => m.t === "ev"));
      evs.push(...after.map((op) => server.external(op, OTHER)));
      evs.push(...explored());
      told(evs);
    };
    const scope = new RoomScope();
    const fog = scope.get(fogSlot).store;
    const store = live.store;
    /** A server render reads a store's first state, so each hands it the one it holds. */
    const around = (child: ReactElement) => {
      fog.getInitialState = fog.getState;
      const held = { ...store, getInitialState: store.getState };
      return createElement(RoomProvider, { store: held as never, actions: live as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: child }) });
    };
    /** Remove all fog, Fog all or the draft's Reveal, by the button's own handler. */
    const press = (op: FogPress) => {
      const strip = drawn(FogOptions, {}, around) as ReactElement<{ slots: ({ id: string; control: ReactElement<{ onRemove?: () => void; onClick?: () => void }> } | false)[] }>;
      const slot = strip.props.slots.find((x) => x && x.id === { reveal: "revealAll", hide: "fogAll", publish: "publish" }[op]);
      assert.ok(slot, `${op} is on the row`);
      const { onRemove, onClick } = slot.control.props;
      (onRemove ?? onClick)!();
    };
    /** The line as the options draw it now. */
    const line = () => {
      const html = renderToStaticMarkup(around(createElement(FogOptions)));
      const found = /data-options-line="shown"[^>]*><span[^>]*>(.*?)<\/span>/.exec(html);
      assert.ok(found, "the line is drawn");
      return found[1]!.replaceAll("&#x27;", "'");
    };
    const ctx = { scope, camera: () => ({ x: 0, y: 0, scale: 40 }), getState: () => store.getState(), scene: state.scenes.s1!, actions: live } as unknown as Parameters<NonNullable<typeof fogTool.activate>>[0];
    const down = () => fogTool.pointer!.down!({ world: { x: 1, y: 1 }, screen: { x: 40, y: 40 } } as never, ctx);
    return { live, store, outbox, connect, deliver, explored, told, fog, press, line, ctx, down, server };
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

  test("a refused press leaves none", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("reveal");
    // Another DM deleted the scene meanwhile, so the server refuses the press.
    delete s.server.state.scenes.s1;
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
    s.press("reveal");
    s.deliver();
    const ground = fogGround(s.store.getState());
    const shown = () => ground;
    resetFogGesture(s.fog);
    fogReceipt(s.fog, { op: "reveal", sceneId: "s2", ops: pressOps("reveal") }, shown)("taken");
    assert.equal(s.fog.getState().said, null, "a press for a scene no longer shown");
    fogReceipt(s.fog, { op: "reveal", sceneId: "s1", ops: pressOps("reveal") }, shown)("taken");
    assert.notEqual(s.fog.getState().said, null);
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

  const RECT = { id: "f1", shape: { kind: "rect", x: 0, y: 0, w: 2, h: 2 } } as const;
  const fogAll: Op = { t: "fog.reset", sceneId: "s1", to: "hidden" };
  const revealAll: Op = { t: "fog.reset", sceneId: "s1", to: "revealed" };
  const wider: Op = { t: "scene.update", sceneId: "s1", patch: { bounds: { w: 8, h: 4 } } };
  const DRAFT = `Edits stay in your draft. ${DRAG}`;
  const KEPT = "Players keep what's in sight.";
  const DARKVISION = "Darkvision 10 ft";
  const DOOR = "3,2,w";
  /** A wall down the map at x 3, with a closed door in it. */
  const wall = (h: number): Op => ({ t: "build.edge", sceneId: "s1", edges: Array.from({ length: h }, (_, y) => ({ key: `3,${y},w`, feature: `3,${y},w` === DOOR ? { kind: "door", state: "closed", secret: false, discovered: false } : { kind: "wall" } })) });
  /** Pat's creature by the door of a dark cave, where it sees 10 ft. */
  const cave = (over: Partial<RoomState> = {}, vision: Partial<SceneVision> = {}) =>
    room({
      scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 12, h: 6 }, vision: { on: true, light: "dark", ...vision } }) },
      members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
      tokens: { t1: pc("t1", "p1", "s1", 1, 2, {}, DARKVISION) },
      ...over,
    });
  const PAT: Viewer = { memberId: "p1", role: "player" };
  const step = (tokenId: string, x: number, y: number): Op => ({ t: "token.move", tokenId, x, y });
  const small = () => room({ scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 4, h: 4 } }) } });

  test("another DM's edit in the same batch leaves one only where it came first, in either order", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const [op, theirs, words] of [
      ["reveal", fogAll, "Players see the whole map."],
      ["hide", revealAll, "Players see none of this map."],
    ] as const) {
      const first = setup();
      first.press(op);
      first.deliver([theirs]);
      assert.equal(first.line(), words, `${op} after theirs`);
      const last = setup();
      last.press(op);
      last.deliver([], [theirs]);
      assert.equal(last.line(), DRAFT, `${op} before theirs`);
    }
  });

  test("the draft's Reveal stands beside another DM's edit elsewhere, and not once theirs undid it", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const theirs = (x: number): Op => ({ t: "fog.live", sceneId: "s1", ops: [{ id: "o1", mode: "hide", shape: { kind: "rect", x, y: 0, w: 1, h: 1 } }] });
    const publish = (before: Op[], after: Op[]) => {
      const s = setup();
      s.live.dispatch({ t: "fog.draft", sceneId: "s1", add: [{ ...RECT, mode: "reveal" }] });
      s.deliver([revealAll]);
      s.press("publish");
      s.deliver(before, after);
      return s.line();
    };
    assert.equal(publish([], []), "Players have your changes.");
    assert.equal(publish([], [theirs(3)]), "Players have your changes.");
    assert.equal(publish([theirs(1)], []), "Players have your changes.", "theirs came first");
    assert.equal(publish([], [theirs(1)]), DRAFT);
    // Another DM changed the draft before it went to the players, so nothing did, and it stands as they left it.
    assert.equal(publish([fogAll, { t: "fog.draft", sceneId: "s1", add: [{ id: "f2", mode: "hide", shape: RECT.shape }], remove: ["f1"] }], []), `Players don't see your draft. ${DRAG}`);
  });

  test("goes when the scene's size changes, whichever came first, since new ground is hidden", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup(small());
    s.press("reveal");
    s.deliver();
    assert.equal(s.line(), "Players see the whole map.");
    s.deliver([wider]);
    assert.equal(s.line(), DRAFT);
    const after = setup(small());
    after.press("reveal");
    after.deliver([], [wider]);
    assert.equal(after.line(), DRAFT, "in the same batch, after the press");
    const before = setup(small());
    before.press("reveal");
    before.deliver([wider]);
    assert.equal(before.line(), "Players see the whole map.", "in the same batch, before it");
  });

  test("only a taken press leaves one, though the fog holds what a refused or an unanswered one asked for, and only on its own floor", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.press("hide");
    s.deliver();
    const ground = fogGround(s.store.getState())!;
    const answered = (how: "taken" | "refused" | "unknown") => {
      resetFogGesture(s.fog);
      fogReceipt(s.fog, { op: "hide", sceneId: "s1", ops: pressOps("hide") }, () => ground)(how);
      return s.fog.getState().said;
    };
    assert.equal(answered("refused"), null);
    assert.equal(answered("unknown"), null);
    const said = answered("taken");
    assert.equal(saidOn(said, ground), said);
    // Two floors with no fog tiles at all share one empty map.
    assert.equal(saidOn(said, { ...ground, scene: { ...ground.scene, id: "u" } }), null);
    assert.equal(saidOn(said, null), null, "no scene shown");
  });

  test("goes when party vision is turned off, since what the party kept in sight stays", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const hero = token("t1", { ownerIds: ["p1"], x: 1, y: 1 });
    const s = setup(room({ scenes: { s1: scene("s1", { fogEnabled: true, vision: { on: true, light: "bright" } }) }, tokens: { t1: hero } }));
    s.press("hide");
    s.deliver();
    assert.equal(s.line(), `Players keep what's in sight. ${EXPLORED_UNDO_HINT}`);
    s.deliver([{ t: "scene.update", sceneId: "s1", patch: { vision: { on: false, light: "bright" } } }]);
    assert.ok(shownTo(s.server.state, { memberId: "p1", role: "player" }, "s1").includes(1), "players keep that ground");
    assert.equal(s.line(), DRAFT);
  });

  test("of two quick presses only the last speaks, and not before its own answer, while the first one's fog is gone from players", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const [second, words] of [["hide", "Players see none of this map."], ["reveal", "Players see the whole map."]] as const) {
      const s = setup();
      s.press("reveal");
      const first = [...s.outbox.sent];
      s.press(second);
      const rest = s.outbox.sent.slice(first.length);
      s.outbox.sent = first;
      // A co-DM's Fog all came between the two, which this page's own second press hides from it.
      s.deliver([], [fogAll]);
      assert.equal(s.store.getState().pending.length, 1, "one answer is in");
      assert.equal(s.line(), DRAFT, second);
      s.outbox.sent = rest;
      s.deliver();
      assert.equal(s.line(), words);
    }
  });

  test("with no connection Live says when the edits go, and no receipt speaks for players, until it is back", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.fog.setState({ live: true });
    s.press("reveal");
    s.deliver();
    assert.equal(s.line(), "Players see the whole map.");
    for (const state of ["reconnecting", "offline", "connecting"] as const) {
      s.live.setConnection(state);
      assert.equal(s.line(), `No connection. Edits go out once you're back online. ${DRAG}`, state);
    }
    s.live.setConnection("open");
    s.down();
    assert.equal(s.line(), `Players see each edit now. ${DRAG}`);
  });

  test("a blackout or a move queued without a connection, or made by another DM meanwhile, says nothing of players until it is back", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const offline = `No connection. Edits go out once you're back online. ${DRAG}`;
    const pat: Viewer = { memberId: "p1", role: "player" };
    for (const [op, words] of [
      [{ t: "view.blackout", blackout: true }, "Players see black for now."],
      [{ t: "room.setPlayerScene", sceneId: "s2" }, "Players aren't on this map."],
    ] as const) {
      const s = setup();
      s.fog.setState({ live: true });
      s.live.setConnection("offline");
      s.live.dispatch(op);
      assert.equal(s.store.getState().pending.length, 1, "it waits");
      assert.ok(sentTo(s.server.state, pat).scenes.s1, "players still see the map");
      assert.equal(s.line(), offline);
      s.connect();
      s.deliver();
      assert.equal(sentTo(s.server.state, pat).scenes.s1, undefined);
      assert.equal(s.line(), `${words} ${DRAG}`);
      // The other DM takes it back while this page has no connection.
      s.live.setConnection("reconnecting");
      s.server.external(op.t === "view.blackout" ? { t: "view.blackout", blackout: false } : { t: "room.setPlayerScene", sceneId: "s1" }, OTHER);
      assert.equal(s.line(), offline);
      s.connect();
      assert.equal(s.line(), `Players see each edit now. ${DRAG}`);
    }
  });

  test("without a connection Draft says nothing of players, who may see the draft once another DM sent it", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup();
    s.live.dispatch({ t: "fog.draft", sceneId: "s1", add: [{ ...RECT, mode: "reveal" }] });
    s.deliver();
    assert.equal(s.line(), `Players don't see your draft. ${DRAG}`);
    s.live.setConnection("offline");
    s.server.external({ t: "fog.publish", sceneId: "s1" }, OTHER);
    assert.ok(shownTo(s.server.state, PAT, "s1").includes(1));
    assert.equal(s.line(), DRAFT);
    s.connect();
    assert.equal(s.line(), DRAFT);
  });

  test("without a connection a scene with fog off says nothing of players, since another DM may have turned it on", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup(room({ scenes: { s1: scene("s1") } }));
    assert.equal(s.line(), "Fog is off for this scene, so players see all of it.");
    s.live.setConnection("reconnecting");
    s.server.external({ t: "scene.update", sceneId: "s1", patch: { fogEnabled: true } }, OTHER);
    assert.ok(shownTo(s.server.state, PAT, "s1").every((b) => b === 0));
    assert.equal(s.line(), "No connection. Edits go out once you're back online.");
    s.connect();
    assert.equal(s.line(), DRAFT);
  });

  /** What can show players more of a map, or less: the room, and the op. `same` marks one that leaves Pat's page as it was. */
  const looks: { name: string; state: () => RoomState; op: Op; same?: true }[] = [
    { name: "a move", state: cave, op: step("t1", 8, 4) },
    { name: "a light", state: cave, op: { t: "build.lights", sceneId: "s1", put: [lamp("l1", "s1", 1, 5, { bright: 5, dim: 5 })] } },
    { name: "a door", state: () => cave({ tokens: { t1: pc("t1", "p1", "s1", 2, 2, {}, DARKVISION) } }), op: { t: "door.set", sceneId: "s1", door: { edge: DOOR }, state: "open" } },
    { name: "a height", state: () => cave({ tokens: { t1: pc("t1", "p1", "s1", 7, 2, {}, DARKVISION) } }), op: { t: "build.height", sceneId: "s1", cells: ["8,1", "8,2", "8,3"], height: 20 }, same: true },
    { name: "the scene's light", state: cave, op: { t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "bright" } } } },
    { name: "Per player", state: cave, op: { t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "dark", perPlayer: true } } }, same: true },
    { name: "who sees for themselves", state: () => cave({}, { perPlayer: true }), op: { t: "vision.holders", sceneId: "s1", on: [] } },
    { name: "a condition on a sheet", state: () => cave({ characters: { c1: character("c1", { actor: actor({ senses: DARKVISION }) }) }, tokens: { t1: token("t1", { kind: "pc", x: 1, y: 2, actor: { ref: "c1" } }) } }), op: { t: "actor.effect.add", target: { characterId: "c1" }, effect: { id: "fx1", key: "blinded" } }, same: true },
    { name: "feet per square", state: cave, op: { t: "room.update", settings: { feetPerCell: 2 } } },
    { name: "a move on the floor above, by an opening", state: () => openTower({}, {}, { tokens: { t1: pc("t1", "p1", UPPER, 15, 15, {}, DARKVISION) } }), op: step("t1", 6, 5) },
    { name: "a bright floor above opened to players", state: () => openTower({ upper: "bright" }, { reached: false }, { tokens: { t1: pc("t1", "p1", GROUND, 11, 6, {}, DARKVISION) } }), op: { t: "floor.open", sceneId: UPPER, open: true } },
    { name: "an opening made", state: () => openTower({}, { opening: false }, { tokens: { t1: pc("t1", "p1", UPPER, 6, 5, {}, DARKVISION) } }), op: putOpeningOp() },
  ];

  test("words on ground in sight go with whatever changes what players see or have explored, whichever came first", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const { name, state, op, same } of looks) {
      const ready = () => {
        const s = setup(state());
        assert.equal(s.store.getState().sceneId, GROUND);
        s.told([s.server.external(wall(6), OTHER), ...s.explored()]);
        s.press("hide");
        return s;
      };
      const s = ready();
      s.deliver();
      assert.equal(s.line(), `${KEPT} ${EXPLORED_UNDO_HINT}`, name);
      const kept = shownTo(s.server.state, PAT, "s1");
      assert.deepEqual(kept, shownTo(onlySight(s.server.state), PAT, "s1"), name);
      s.deliver([op]);
      assert.equal(s.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`, name);
      const now = shownTo(s.server.state, PAT, "s1");
      if (same) assert.deepEqual(now, kept, name);
      else assert.notDeepEqual(now, kept, `${name} matters`);
      // In the press's own batch the server may have shown players the ground between the two.
      const after = ready();
      after.deliver([], [op]);
      assert.equal(after.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`, `${name}, in the same batch`);
    }
  });

  test("a draft that adds fog says so of what's in sight, and goes the same way", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const { name, state, op } of looks) {
      const s = setup(state());
      s.told([s.server.external(wall(6), OTHER), ...s.explored()]);
      s.live.dispatch({ t: "fog.draft", sceneId: "s1", add: [{ id: "f1", mode: "hide", shape: { kind: "all" } }] });
      s.deliver([revealAll]);
      s.press("publish");
      s.deliver();
      assert.equal(s.line(), `Draft applied. ${KEPT} ${EXPLORED_UNDO_HINT}`, name);
      s.deliver([op]);
      assert.equal(s.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`, name);
    }
  });

  test("words that rest on the DM's fog alone stand through every one of them", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const { name, state, op } of looks) {
      for (const press of ["reveal", "publish"] as const) {
        const s = setup(state());
        s.told([s.server.external(wall(6), OTHER), ...s.explored()]);
        s.live.dispatch({ t: "fog.draft", sceneId: "s1", add: [{ ...RECT, mode: "reveal" }] });
        s.deliver();
        s.press(press);
        s.deliver([], [op]);
        const words = `${press === "reveal" ? "Players see the whole map." : "Players have your changes."} ${EXPLORED_UNDO_HINT}`;
        assert.equal(s.line(), words, `${name}, in the same batch`);
        s.deliver([step("t1", 9, 3)]);
        assert.equal(s.line(), words, name);
      }
    }
    // Without party vision a move shows players nothing.
    const s = setup(cave({}, { on: false }));
    s.press("hide");
    s.deliver();
    s.deliver([step("t1", 8, 4)]);
    assert.ok(shownTo(s.server.state, PAT, "s1").every((b) => b === 0));
    assert.equal(s.line(), "Players see none of this map.");
    s.deliver([{ t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "dark" } } }]);
    assert.ok(shownTo(s.server.state, PAT, "s1").includes(1));
    assert.equal(s.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`, "party vision turned on");
  });

  test("a creature that steps out and back leaves none, in one event or while the connection was down", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    for (const down of [false, true]) {
      const s = setup(cave());
      s.press("hide");
      s.deliver();
      assert.equal(s.line(), `${KEPT} ${EXPLORED_UNDO_HINT}`);
      if (down) s.live.setConnection("reconnecting");
      const evs = [s.server.external(step("t1", 8, 4), OTHER), ...s.explored(), s.server.external(step("t1", 1, 2), OTHER), ...s.explored()];
      if (down) s.connect();
      else s.told(evs);
      assert.notDeepEqual(shownTo(s.server.state, PAT, "s1"), shownTo(onlySight(s.server.state), PAT, "s1"), "Pat keeps what the creature saw on the way");
      assert.equal(s.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`, down ? "back online" : "in one event");
    }
  });

  test("a move this DM makes before the answer keeps the receipt from showing, and one made before the press doesn't", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup(cave());
    s.press("hide");
    const first = [...s.outbox.sent];
    s.live.dispatch({ t: "token.move", tokenId: "t1", x: 8, y: 4 });
    const rest = s.outbox.sent.slice(first.length);
    s.outbox.sent = first;
    s.deliver();
    s.outbox.sent = rest;
    s.deliver();
    assert.notDeepEqual(shownTo(s.server.state, PAT, "s1"), shownTo(onlySight(s.server.state), PAT, "s1"));
    assert.equal(s.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`);
    s.live.dispatch({ t: "token.move", tokenId: "t1", x: 1, y: 2 });
    s.press("hide");
    s.deliver();
    assert.equal(s.line(), `${KEPT} ${EXPLORED_UNDO_HINT}`);
  });

  test("on a Per player scene it goes when one player comes to see what another saw already, which the DM's own page draws the same", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup(cave({ tokens: { t1: pc("t1", "p1", "s1", 1, 2), t2: pc("t2", "p2", "s1", 1, 2), t3: pc("t3", "p2", "s1", 8, 2) } }, { light: "bright", perPlayer: true }));
    s.told([s.server.external(wall(6), OTHER), ...s.explored()]);
    s.press("hide");
    s.deliver();
    assert.equal(s.line(), `${KEPT} ${EXPLORED_UNDO_HINT}`);
    const drawn = sightOf(s.store.getState().view!);
    const kept = shownTo(s.server.state, PAT, "s1");
    s.deliver([{ t: "door.set", sceneId: "s1", door: { edge: DOOR }, state: "open" }]);
    assert.equal(sightOf(s.store.getState().view!), drawn, "every player's sight joined is as it was");
    assert.notDeepEqual(shownTo(s.server.state, PAT, "s1"), kept);
    assert.equal(s.line(), `${DRAFT} ${EXPLORED_UNDO_HINT}`);
  });

  test("the line reads what sight is drawn from only while a receipt stands", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const s = setup(cave());
    const reads = () => {
      const { view } = s.store.getState();
      const { lights } = view!;
      let n = 0;
      Object.defineProperty(view, "lights", { configurable: true, enumerable: true, get: () => (n++, lights) });
      s.line();
      Object.defineProperty(view, "lights", { configurable: true, enumerable: true, writable: true, value: lights });
      return n;
    };
    assert.equal(reads(), 0);
    s.press("hide");
    s.deliver();
    assert.ok(reads() > 0);
    mock.timers.tick(SAID_MS);
    assert.equal(reads(), 0);
  });

  test("whatever two DMs do, no words claim more than every player's page shows, and a press alone is always answered", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const r = rng(972);
    const some = <T>(of: readonly T[]): T => of[Math.floor(r() * of.length)]!;
    const said: Record<string, number> = {};
    let gone = 0;
    for (let trial = 0; trial < 400; trial++) {
      const vision = r() < 0.6 ? { vision: { on: true, light: some(["bright", "dark"] as const), ...(r() < 0.5 ? { perPlayer: true as const } : {}) } } : {};
      const s = setup(
        room({
          scenes: { s1: scene("s1", { fogEnabled: true, bounds: { w: 6, h: 6 }, ...vision }), s2: scene("s2", { order: 1, fogEnabled: true }) },
          members: { dm1: member("dm1", "dm"), dm2: member("dm2", "dm"), p1: member("p1"), p2: member("p2") },
          tokens: { t1: pc("t1", "p1", "s1", 1, 1, {}, DARKVISION), t2: pc("t2", "p2", "s1", 4, 4, {}, DARKVISION) },
        }),
      );
      s.told([s.server.external(wall(6), OTHER)]);
      const at = () => ({ kind: "rect" as const, x: Math.floor(r() * 5), y: Math.floor(r() * 5), w: 1 + Math.floor(r() * 3), h: 1 + Math.floor(r() * 3) });
      const edits = (n: number): FogOp[] => Array.from({ length: n }, (_, k) => ({ id: `e${trial}-${k}-${Math.floor(r() * 1e6)}`, mode: some(["reveal", "hide"] as const), shape: at() }));
      const step = (): Op => ({ t: "token.move", tokenId: some(["t1", "t2"]), x: Math.floor(r() * 6), y: Math.floor(r() * 6) });
      const theirs = (): Op[] =>
        Array.from({ length: some([0, 0, 1, 2]) }, () =>
          some<() => Op>([
            () => fogAll,
            () => revealAll,
            () => ({ t: "fog.live", sceneId: "s1", ops: edits(1) }),
            () => ({ t: "scene.update", sceneId: "s1", patch: { bounds: { w: some([5, 6, 8]), h: 6 } } }),
            () => ({ t: "scene.update", sceneId: "s1", patch: { vision: { on: r() < 0.7, light: some(["bright", "dark"] as const) } } }),
            step,
            step,
            () => ({ t: "door.set", sceneId: "s1", door: { edge: DOOR }, state: some(["open", "closed"] as const) }),
            () => ({ t: "build.lights", sceneId: "s1", put: [lamp("l1", "s1", Math.floor(r() * 6), Math.floor(r() * 6), { bright: some([5, 10]), dim: 5 })] }),
            () => ({ t: "scene.update", sceneId: "s1", patch: { name: `Crypt ${trial}` } }),
          ])(),
        );
      const draft = edits(1 + Math.floor(r() * 3));
      s.live.dispatch({ t: "fog.draft", sceneId: "s1", add: draft });
      s.deliver([some([fogAll, revealAll])]);
      const op = some(["reveal", "hide", "publish"] as const);
      s.press(op);
      const before = theirs();
      const after = theirs();
      // This DM moves a creature on before the answer is in, which the server takes in a batch of its own.
      const hurried = r() < 0.15;
      const sent = [...s.outbox.sent];
      if (hurried) s.live.dispatch(step() as Parameters<typeof s.live.dispatch>[0]);
      const rest = s.outbox.sent.slice(sent.length);
      s.outbox.sent = sent;
      s.deliver(before, after);

      /** The words checked against the pages of both players, from what the server sends them. */
      const check = (when: string) => {
        const words = s.line().replace(` ${EXPLORED_UNDO_HINT}`, "");
        const state = s.server.state;
        const open = s.store.getState().connection === "open";
        const fogOff = !s.store.getState().view!.scenes.s1!.fogEnabled;
        const { w, h } = state.scenes.s1!.bounds;
        const bare = onlySight(state);
        for (const p of playersOf(state)) {
          const shown = shownTo(state, p, "s1");
          const inSight = shownTo(bare, p, "s1");
          const where = `${trial} ${op} ${when}, ${p.memberId}: ${words}`;
          const here = sentTo(state, p).scenes.s1 !== undefined;
          if (words.startsWith("Players don't see your draft.")) assert.ok(state.fogDrafts.s1!.ops.length > 0, where);
          if (!open) {
            const offline = "No connection. Edits go out once you're back online.";
            assert.equal(words, fogOff ? offline : s.fog.getState().live ? `${offline} ${DRAG}` : DRAFT, where);
            continue;
          }
          if (words === "Fog is off for this scene, so players see all of it.") {
            assert.equal(sentTo(state, p).scenes.s1?.fogEnabled, false, where);
            continue;
          }
          // Words of another map or a blackout may follow what the press did. Any other word on what players have needs them on this map.
          if (words.includes("Players aren't on this map.")) assert.ok(!here && state.meta.playerSceneId !== "s1", where);
          else if (words.includes("Players see black for now.")) assert.ok(!here && state.meta.view?.blackout === true, where);
          else if (s.fog.getState().live || !words.endsWith(DRAG)) assert.ok(here, where);
          if (words === "Players see the whole map.") assert.ok(shown.every((b) => b === 1), where);
          else if (words === "Players see none of this map.") assert.ok(shown.every((b) => b === 0), where);
          else if (words === "Players keep what's in sight.") assert.deepEqual(shown, inSight, where);
          else if (words === "Players have your changes." || words === "Draft applied. Players keep what's in sight.") {
            for (let y = 0; y < h; y++) {
              for (let x = 0; x < w; x++) {
                const last = draft.findLast(({ shape }) => shape.kind === "rect" && x >= shape.x && x < shape.x + shape.w && y >= shape.y && y < shape.y + shape.h);
                if (!last) continue;
                const i = y * FOG_SUBCELLS * w * FOG_SUBCELLS + x * FOG_SUBCELLS;
                assert.equal(shown[i], last.mode === "reveal" ? 1 : inSight[i], `${where}, ${x},${y}`);
              }
            }
          } else assert.ok(words.endsWith(DRAG) || !here, where);
        }
        const kind = fogOff ? `Fog off: ${words.split(". ")[0]!}` : s.fog.getState().live ? `Live: ${words.split(". ")[0]!}` : !open ? "Draft: no connection" : words.endsWith(DRAG) ? "no receipt" : words;
        said[kind] = (said[kind] ?? 0) + 1;
        return kind;
      };
      const words = check("at the answer");
      if (before.length + after.length === 0 && !hurried) assert.notEqual(words, "no receipt", `${trial} ${op}`);
      s.outbox.sent = rest;
      s.deliver();
      check("after a move made meanwhile");
      s.deliver(theirs());
      check("after another DM's edit");

      // Then each DM turns the players' view about, this one without a connection.
      const view = (): Op => (r() < 0.5 ? { t: "view.blackout", blackout: r() < 0.6 } : { t: "room.setPlayerScene", sceneId: some(["s1", "s2"]) });
      s.fog.setState({ live: true });
      s.deliver([view()]);
      check("in Live");
      s.fog.setState({ live: r() < 0.5 });
      check("in either");
      const waiting = s.store.getState().view!.fogDrafts.s1 !== undefined;
      s.live.setConnection(some(["reconnecting", "offline"]));
      for (const change of [view(), view()].slice(some([0, 1]))) s.live.dispatch(change as Parameters<typeof s.live.dispatch>[0]);
      check("with a change of view queued");
      s.server.external(view(), OTHER);
      check("after another DM's change of view");
      if (r() < 0.5) s.server.external({ t: some(["fog.publish", "fog.discard"] as const), sceneId: "s1" }, OTHER);
      if (waiting && !s.fog.getState().live && s.server.state.fogDrafts.s1 === undefined) gone++;
      check("after another DM sent or threw away the draft");
      s.connect();
      s.deliver();
      check("back online");

      // And with fog off, which either DM may turn on again.
      const fog = (on: boolean): Op => ({ t: "scene.update", sceneId: "s1", patch: { fogEnabled: on } });
      s.deliver([fog(false), view()]);
      check("with fog off");
      s.live.setConnection("reconnecting");
      s.server.external(fog(r() < 0.5), OTHER);
      s.server.external(view(), OTHER);
      check("after another DM's change with fog off");
      s.connect();
      check("back online after fog off");
    }
    for (const words of ["Players see the whole map.", "Players see none of this map.", "Players keep what's in sight.", "Players have your changes.", "Draft applied. Players keep what's in sight.", "no receipt", "Live: Players see each edit now", "Live: Players see black for now", "Live: Players aren't on this map", "Live: No connection", "Draft: no connection", "Fog off: Fog is off for this scene, so players see all of it.", "Fog off: Players see black for now.", "Fog off: Players aren't on this map.", "Fog off: No connection"]) assert.ok((said[words] ?? 0) > 15, `${words} came up ${said[words] ?? 0} times`);
    assert.ok(gone > 15, `another DM took the draft of a page with no connection ${gone} times`);
  });
});
