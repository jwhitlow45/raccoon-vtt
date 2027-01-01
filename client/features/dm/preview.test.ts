import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { holderTileKey } from "#shared/keys.ts";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { PREVIEW_IDS, type ClientMessage, type ServerMessage } from "#shared/protocol.ts";
import { rasterizeFogOps } from "#shared/rules/fog.ts";
import { member, P1, room, scene } from "#shared/testutil.ts";
import { createFixtureState, FIXTURE_IDS } from "../../dev/fixture.ts";
import { api } from "../../lib/api.ts";
import { createRoomSocket, previewSocketUrl, SNAPSHOT_DEADLINE_MS, type SocketLike } from "../../state/socket.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock } from "../../state/testing.ts";
import type { Ended } from "../../state/types.ts";
import { EMPTY_EPHEMERAL, INITIAL_LOCAL, type RoomView } from "../../state/types.ts";
import { TOWER, tower, UPPER } from "../floors/testing.ts";
import { audienceScene, createPreview, playersSceneName, previewNotice, previewOfTarget, PREVIEW_REFUSED, previewRoom, PREVIEW_LOAD_MS, PREVIEW_SAVED, previewWords, watchPreviewLoad, type AudienceScene, type PreviewLoad } from "./preview.ts";

const { thorn, cave } = FIXTURE_IDS;

/** Thorn's own room as the server projects it for the preview socket. */
function playerView(): RoomState {
  return projectState(createFixtureState({ fog: "normal", blackout: false }), { memberId: thorn, role: "player" }, { sceneId: null }) as unknown as RoomState;
}

/** The preview socket's store once Thorn's snapshot is in. */
function source() {
  const view = playerView();
  return createStore<RoomView>()(() => ({
    roomId: "DEVR00M0",
    you: { memberId: thorn, role: "player" },
    view,
    floorView: view,
    sceneId: cave,
    projectedSceneId: cave,
    connection: "open",
    online: [thorn],
    accessVersion: 0,
    joinRequestsVersion: 0,
    ephemeral: EMPTY_EPHEMERAL,
    busy: {},
    toasts: [],
    ended: null,
    local: INITIAL_LOCAL,
    pending: [],
  }));
}

const byName = (view: RoomState, name: string) => Object.values(view.tokens).find((t) => t.name === name);

describe("view as a player (docs/design/design-v1-per-player-vision.md 7.4)", () => {
  test("follows the player's own store as the server sent it, and stays read-only", () => {
    const src = source();
    const preview = createPreview(src, thorn, { name: "Thorn" });
    try {
      const first = preview.store.getState();
      assert.deepEqual(first.you, { memberId: thorn, role: "player" });
      assert.equal(first.sceneId, cave);
      assert.equal(first.view, src.getState().view, "the server's projection as it came, never made again on the device");

      // A change the server sent shows up in the preview, and what did not change keeps its identity.
      const before = first.view!;
      const own = byName(src.getState().view!, "Thorn")!;
      const view = src.getState().view!;
      src.setState({ view: { ...view, tokens: { ...view.tokens, [own.id]: { ...own, x: own.x + 1 } } } });
      const after = preview.store.getState().view!;
      assert.equal(after.tokens[own.id]?.x, own.x + 1);
      assert.equal(after.characters, before.characters);
      const eph = { ...EMPTY_EPHEMERAL };
      src.setState({ ephemeral: eph });
      assert.equal(preview.store.getState().ephemeral, eph, "what the player's socket hears live, the preview shows");

      // Every action is refused locally, with one toast that says whispers between players are not shown.
      assert.equal(preview.actions.dispatch({ t: "log.chat", text: "hi" }), null);
      preview.actions.undo();
      assert.deepEqual(
        preview.store.getState().toasts.map((t) => t.text),
        ["You are viewing as Thorn. Nothing you do here is saved. Whispers between players are not shown."],
      );
      assert.equal(src.getState().toasts.length, 0);

      // Its own panels and selection.
      preview.ui.openPanel("log");
      assert.equal(preview.store.getState().local.panel, "log");
      assert.equal(src.getState().local.panel, null);
      preview.ui.openPanel("ambiance");
      assert.equal(preview.store.getState().local.panel, "sound", "a stale caller's old id opens the panel that took its place");

      // The socket's state shows, and what it held stays.
      src.setState({ connection: "reconnecting" });
      assert.equal(preview.store.getState().connection, "reconnecting");
      assert.ok(preview.store.getState().view);
    } finally {
      preview.dispose();
    }
    assert.equal(previewNotice(undefined), "You are viewing as a player. Nothing you do here is saved. Whispers between players are not shown.");
  });

  test("a floor pick goes to the preview socket's own store, which follows the player as their device does, and sends nothing (design-v1-floors.md 7.3)", () => {
    const src = source();
    const picked: (string | null)[] = [];
    const preview = createPreview(src, thorn, {
      name: "Thorn",
      showFloor: (sceneId) => {
        picked.push(sceneId);
        src.setState({ sceneId: sceneId ?? cave, floorFollow: { sceneId: cave, tokenId: "t-thorn" }, floorShift: { n: 1, tokenId: null, byItself: false } });
      },
    });
    try {
      preview.actions.showFloor("upper");
      preview.actions.showFloor(null);
      assert.deepEqual(picked, ["upper", null]);
      const state = preview.store.getState();
      assert.equal(state.sceneId, cave);
      assert.deepEqual(state.floorFollow, { sceneId: cave, tokenId: "t-thorn" }, "Floors marks the player's own floor by it");
      assert.deepEqual(state.floorShift, { n: 1, tokenId: null, byItself: false });
      assert.deepEqual(state.toasts, [], "a pick is not refused");
    } finally {
      preview.dispose();
    }
  });

  test("a dropped token snaps back, and the banner hears about it", async () => {
    const src = source();
    let refused = 0;
    const preview = createPreview(src, thorn, { onRefuse: () => refused++ });
    try {
      const thornToken = byName(preview.store.getState().view!, "Thorn")!;
      preview.actions.moveToken(thornToken.id, thornToken.x + 3, thornToken.y);
      assert.equal(preview.store.getState().view!.tokens[thornToken.id]?.x, thornToken.x + 3);
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(preview.store.getState().view!.tokens[thornToken.id]?.x, thornToken.x);
      assert.equal(src.getState().view!.tokens[thornToken.id]?.x, thornToken.x, "the player's view never moved");
      assert.equal(refused, 1);
      assert.equal(preview.store.getState().toasts.length, 0);
    } finally {
      preview.dispose();
    }
  });

  test("through its socket, against a stubbed server: a per-player scene's own map, whatever scene the DM looks at, and nothing sent", () => {
    // p1 alone remembers a crypt with a label, which only the server's projection for p1 can show: the DM's view holds no player's map.
    const s = room({ members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") } });
    s.scenes.s1 = scene("s1", { fogEnabled: true, vision: { on: false, light: "dark", perPlayer: true } });
    s.holders.s1 = { sceneId: "s1", rev: 1, entries: [{ memberId: "p1", on: true }] };
    const own = Object.values(rasterizeFogOps({}, "s1", s.scenes.s1.bounds, [{ id: "r", mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 4, h: 4 } }]))[0]!;
    s.exploredBy[holderTileKey("s1", "p1", own.tx, own.ty)] = { ...own, memberId: "p1" };
    s.labels.crypt = { id: "crypt", rev: 0, sceneId: "s1", x: 1.5, y: 1.5, text: "Crypt", size: 1 };

    const sent: ClientMessage[] = [];
    const sockets: (SocketLike & { readyState: number })[] = [];
    const clock = new FakeClock();
    const store = createRoomStore({ roomId: "R1", you: { memberId: "p1", role: "player" }, clock, random: () => 0.5, clientId: "preview" });
    const socket = createRoomSocket({
      url: previewSocketUrl("R1", "p1", { protocol: "https:", host: "vtt.example" }),
      room: store,
      clock,
      previewOf: "p1",
      frame: (cb) => cb(),
      createSocket: () => {
        const sock = { readyState: 0, send: (data: string) => void sent.push(JSON.parse(data) as ClientMessage), close: () => {}, onopen: null, onmessage: null, onclose: null, onerror: null } as SocketLike & { readyState: number };
        sockets.push(sock);
        return sock;
      },
    });
    socket.start();
    const sock = sockets[0]!;
    sock.readyState = 1;
    sock.onopen?.({});
    const snapshot: ServerMessage = { t: "snapshot", seq: 0, state: projectState(s, P1, { sceneId: null }), you: { memberId: "p1", role: "player", sceneId: "s1" }, watermark: 0 };
    sock.onmessage?.({ data: JSON.stringify(snapshot) });
    const preview = createPreview(store.store, "p1", { name: "Pat" });
    try {
      assert.ok(preview.store.getState().view?.labels.crypt, "p1's own map, with the label only it holds");
      assert.equal(projectState(s, { memberId: "dm1", role: "dm" }, { sceneId: "s2" }).labels.crypt, undefined, "the DM on another scene holds none of it");
      assert.equal(preview.store.getState().sceneId, "s1");
      preview.actions.dispatch({ t: "log.chat", text: "hi" });
      preview.actions.sendEph({ k: "ping", x: 1, y: 1 });
      assert.deepEqual(sent.map((m) => m.t), ["hello"]);
    } finally {
      preview.dispose();
      socket.dispose();
      store.dispose();
    }
  });

  test("its older log pages are asked for as the player, as its socket is", async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ entries: [], nextBefore: null }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      await api.getLog("ABCD2345", { before: "9:0", as: "m 1" });
      await api.getLog("ABCD2345", { before: "9:0" });
      assert.deepEqual(urls, ["/api/rooms/ABCD2345/log?before=9%3A0&as=m+1", "/api/rooms/ABCD2345/log?before=9%3A0"]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("its wait: loaded when the snapshot lands, failed after 10 s without one or once its socket ends, and failed stays, stopping the socket (7.4)", () => {
    const run = (steps: (src: ReturnType<typeof source>, clock: FakeClock) => void) => {
      const src = source();
      src.setState({ view: null });
      const clock = new FakeClock();
      const seen: PreviewLoad[] = [];
      let stops = 0;
      const wait = watchPreviewLoad(src, { clock, stop: () => stops++, onChange: (load) => seen.push(load) });
      steps(src, clock);
      const out = { seen, stops, load: wait.load };
      wait.dispose();
      return out;
    };
    const DENIED: Ended = { kind: "denied", code: 4003 };
    // No snapshot: failed at 10 s, not a moment before, and the socket stopped once.
    assert.deepEqual(
      run((_src, clock) => {
        clock.advance(PREVIEW_LOAD_MS - 1);
      }),
      { seen: [], stops: 0, load: "loading" },
    );
    assert.deepEqual(run((_src, clock) => clock.advance(PREVIEW_LOAD_MS)), { seen: ["failed"], stops: 1, load: "failed" });
    // A snapshot just in time loads, and the timer then changes nothing.
    assert.deepEqual(
      run((src, clock) => {
        clock.advance(PREVIEW_LOAD_MS - 1);
        src.setState({ view: playerView() });
        clock.advance(10_000);
      }),
      { seen: ["loaded"], stops: 0, load: "loaded" },
    );
    // A snapshot after the wait failed draws nothing.
    assert.deepEqual(
      run((src, clock) => {
        clock.advance(PREVIEW_LOAD_MS);
        src.setState({ view: playerView() });
      }),
      { seen: ["failed"], stops: 1, load: "failed" },
    );
    // A socket that ends, before or after its view, fails it.
    assert.deepEqual(run((src) => src.setState({ ended: DENIED })), { seen: ["failed"], stops: 1, load: "failed" });
    assert.deepEqual(
      run((src) => {
        src.setState({ view: playerView() });
        src.setState({ ended: DENIED });
      }),
      { seen: ["loaded", "failed"], stops: 1, load: "failed" },
    );
    // A store that already holds the view is loaded at once.
    const ready = source();
    const seen: PreviewLoad[] = [];
    const wait = watchPreviewLoad(ready, { clock: new FakeClock(), stop: () => {}, onChange: (load) => seen.push(load) });
    assert.deepEqual([seen, wait.load], [["loaded"], "loaded"]);
    wait.dispose();
  });

  test("its wait follows a wait the server names past the snapshot budget: loading past 10 s while the server counts down, loaded when the snapshot comes, failed only once that wait and the socket's grace pass with nothing (D-261029-150, LP25-B-VIEWAS-2)", () => {
    // `tick` moves the clock a second at a time and answers the socket's pings, as the server does, so only the snapshot's deadline can end it.
    const run = (steps: (send: (m: ServerMessage) => void, tick: (ms: number) => void) => void) => {
      const clock = new FakeClock();
      const pings: number[] = [];
      const store = createRoomStore({ roomId: "R1", you: { memberId: "p1", role: "player" }, clock, random: () => 0.5, clientId: "preview" });
      const seen: PreviewLoad[] = [];
      let socket: ReturnType<typeof createRoomSocket> | null = null;
      const wait = watchPreviewLoad(store.store, { clock, stop: () => socket?.dispose(), onChange: (load) => seen.push(load) });
      const sockets: (SocketLike & { readyState: number })[] = [];
      socket = createRoomSocket({
        url: previewSocketUrl("R1", "p1", { protocol: "https:", host: "vtt.example" }),
        room: previewRoom(store, wait),
        clock,
        previewOf: "p1",
        frame: (cb) => cb(),
        createSocket: () => {
          const sock = {
            readyState: 0,
            send: (data: string) => {
              const m = JSON.parse(data) as ClientMessage;
              if (m.t === "ping") pings.push(m.k);
            },
            close: () => {},
            onopen: null,
            onmessage: null,
            onclose: null,
            onerror: null,
          } as SocketLike & { readyState: number };
          sockets.push(sock);
          return sock;
        },
      });
      socket.start();
      const sock = sockets[0]!;
      sock.readyState = 1;
      sock.onopen?.({});
      const send = (m: ServerMessage) => sock.onmessage?.({ data: JSON.stringify(m) });
      const tick = (ms: number) => {
        for (let left = ms; left > 0; left -= 1_000) {
          clock.advance(Math.min(1_000, left));
          for (const k of pings.splice(0)) send({ t: "pong", k });
        }
      };
      try {
        steps(send, tick);
        return { seen, load: wait.load, sockets: sockets.length };
      } finally {
        wait.dispose();
        socket.dispose();
        store.dispose();
      }
    };
    const s = room({ members: { dm1: member("dm1", "dm"), p1: member("p1") } });
    s.scenes.s1 = scene("s1");
    const snapshot: ServerMessage = { t: "snapshot", seq: 0, state: projectState(s, P1, { sceneId: null }), you: { memberId: "p1", role: "player", sceneId: "s1" }, watermark: 0 };
    // The server waits 49 s and says so every 2 s, as the snapshot budget does (server/rooms/actor.ts #sendWaits): no failure at 10 s, nor at 40.
    assert.deepEqual(
      run((send, tick) => {
        for (let left = 49_000; left > 9_000; left -= 2_000) {
          send({ t: "wait", ms: left });
          tick(2_000);
        }
      }),
      { seen: [], load: "loading", sockets: 1 },
    );
    // The snapshot when the wait runs out: loaded, never failed.
    assert.deepEqual(
      run((send, tick) => {
        send({ t: "wait", ms: 30_000 });
        tick(PREVIEW_LOAD_MS);
        tick(20_000);
        send(snapshot);
      }),
      { seen: ["loaded"], load: "loaded", sockets: 1 },
    );
    // Nothing when the wait has run out: failed with Try again once the socket's grace passes too, not before, and no new socket.
    assert.deepEqual(
      run((send, tick) => {
        send({ t: "wait", ms: 30_000 });
        tick(30_000 + SNAPSHOT_DEADLINE_MS - 1);
      }),
      { seen: [], load: "loading", sockets: 1 },
    );
    assert.deepEqual(
      run((send, tick) => {
        send({ t: "wait", ms: 30_000 });
        tick(30_000 + SNAPSHOT_DEADLINE_MS);
      }),
      { seen: ["failed"], load: "failed", sockets: 1 },
    );
    // A preview the server has not answered still fails at 10 s (design 7.4), its socket's own deadline aside.
    assert.deepEqual(
      run((_send, tick) => {
        tick(PREVIEW_LOAD_MS - 1);
      }).load,
      "failed",
      "a socket with no frame gives up at its own 5 s deadline first",
    );
  });
});

describe("whose view a preview is, and what it says (docs/design/design-v1-audience-previews.md 4)", () => {
  const on = (name: string, apart = false): AudienceScene => ({ at: "scene", name, apart });
  /** The banner as it reads, at rest and just after a refused tap. */
  const banner = (kind: "member" | "party" | "tv", scene: AudienceScene, refused = false) => {
    const w = previewWords(previewOfTarget(kind === "member" ? { kind, memberId: "p1", name: "Ana", returnFocus: null } : { kind, returnFocus: null }), scene);
    return [w.title, w.about, refused ? PREVIEW_REFUSED : PREVIEW_SAVED, w.after].filter((part) => part !== null).join(" ");
  };

  test("the party's and the TV's banners name the players' scene, and a player's reads as it did", () => {
    assert.equal(banner("party", on("Crypt of Bones")), "Viewing as the party on Crypt of Bones. What every player sees without a character of their own. Nothing here is saved.");
    assert.equal(banner("tv", on("Crypt of Bones")), "Viewing as the TV on Crypt of Bones. Framed for this screen, not the TV's. Nothing here is saved.");
    assert.equal(banner("member", on("Crypt of Bones")), "Viewing as Ana. Nothing here is saved. Whispers between players are not shown.");
  });

  test("without one it says why, and while the preview loads it says nothing of a scene", () => {
    for (const [kind, name] of [["party", "the party"], ["tv", "the TV"]] as const) {
      assert.equal(banner(kind, { at: "none" }), `Viewing as ${name}. No scene is shown to players yet. Nothing here is saved.`);
      assert.equal(banner(kind, { at: "black" }), `Viewing as ${name}. The players' screens are black. Nothing here is saved.`);
      assert.equal(banner(kind, { at: "wait" }), `Viewing as ${name}. Nothing here is saved.`);
    }
  });

  test("where each player sees through their own creatures, the party's banner says that they see more than this, and the others stay as they are", () => {
    const words = (kind: "member" | "party" | "tv") => previewWords(previewOfTarget(kind === "member" ? { kind, memberId: "p1", name: "Ana", returnFocus: null } : { kind, returnFocus: null }), on("Crypt", true)).about;
    assert.deepEqual([words("party"), words("tv"), words("member")], ["What every player sees. Here each also sees through their own creatures.", "Framed for this screen, not the TV's.", null]);
  });

  /** What the party is sent of a room, as its preview holds it. */
  const sent = (change: (state: RoomState) => void) => {
    const state = room();
    state.scenes = { s1: scene("s1", { name: "Crypt" }), s2: scene("s2", { name: "Ambush" }) };
    change(state);
    return audienceScene(projectState(state, { memberId: PREVIEW_IDS.party, role: "player" }, { sceneId: "s1" }));
  };
  const vision = (perPlayer: boolean, lit = true) => ({ vision: { on: lit, light: "dark" as const, ...(perPlayer ? { perPlayer: true as const } : {}) } });

  test("the scene is the one the previewed page was sent: none of it behind a blackout, whatever the DM has set up", () => {
    assert.deepEqual(sent(() => {}), on("Crypt"));
    assert.deepEqual(sent((s) => void (s.meta.playerSceneId = "s2")), on("Ambush"));
    assert.deepEqual(sent((s) => void ((s.meta.playerSceneId = "s2"), (s.meta.view.blackout = true))), { at: "black" });
    assert.deepEqual(sent((s) => void (s.meta.playerSceneId = null)), { at: "none" });
    assert.deepEqual(audienceScene(null), { at: "wait" });
  });

  test("players see apart where a floor they have reached has Sight on Per player and party vision on, and a floor they have not says nothing", () => {
    const at = (s1: Parameters<typeof scene>[1], s2: Parameters<typeof scene>[1] = {}) => {
      const found = sent((s) => void (s.scenes = { s1: scene("s1", s1), s2: scene("s2", s2) }));
      return found.at === "scene" && found.apart;
    };
    assert.deepEqual([at({}), at(vision(false)), at(vision(true, false)), at(vision(true))], [false, false, false, true]);
    assert.equal(at(vision(false), vision(true)), false, "another scene's is its own");
    const upper = (opened: boolean) => (s: RoomState) => {
      const { scenes } = tower();
      Object.assign(s, { scenes: { ...scenes, [UPPER]: { ...scenes[UPPER]!, ...vision(true) } }, openFloors: opened ? { [UPPER]: { sceneId: UPPER, rev: 0 } } : {} });
      s.meta.playerSceneId = TOWER;
    };
    assert.deepEqual([sent(upper(false)), sent(upper(true))].map((found) => found.at === "scene" && found.apart), [false, true]);
  });

  test("a refused tap says so in the place of the line about saving", () => {
    assert.equal(banner("party", on("Crypt"), true), "Viewing as the party on Crypt. What every player sees without a character of their own. Read-only: nothing you do here is saved.");
    assert.equal(banner("member", { at: "wait" }, true), "Viewing as Ana. Read-only: nothing you do here is saved. Whispers between players are not shown.");
  });

  test("the dialog's name, the wait and the failure of each", () => {
    const say = (kind: "party" | "tv") => {
      const w = previewWords(previewOfTarget({ kind, returnFocus: null }));
      return [w.dialog, w.loading, w.failed];
    };
    assert.deepEqual(say("party"), ["Viewing as the party", "Loading what the party sees…", "Could not load what the party sees."]);
    assert.deepEqual(say("tv"), ["Viewing as the TV", "Loading what the TV shows…", "Could not load what the TV shows."]);
    const ana = previewWords({ kind: "member", name: "Ana" });
    assert.deepEqual([ana.dialog, ana.loading, ana.failed], ["Viewing as Ana", "Loading what Ana sees…", "Could not load what Ana sees."]);
  });

  test("a player's name follows the room, and the party and the TV go by ids no member holds", () => {
    const target = { kind: "member" as const, memberId: "p1", name: "Ana", returnFocus: null };
    assert.deepEqual(previewOfTarget(target, "Anna"), { kind: "member", memberId: "p1", name: "Anna" });
    assert.deepEqual(previewOfTarget(target), { kind: "member", memberId: "p1", name: "Ana" }, "one who left keeps the name they were opened by");
    assert.deepEqual(previewOfTarget({ kind: "party", returnFocus: null }), { kind: "party", memberId: "preview:party", name: "the party" });
    assert.deepEqual(previewOfTarget({ kind: "tv", returnFocus: null }), { kind: "tv", memberId: "preview:tv", name: "the TV" });
  });

  test("the players' scene is named by itself, not by a floor of it, and is none where players have none or it is gone", () => {
    const state = room();
    state.scenes.s1 = scene("s1", { name: "Tower", floor: { of: "s1", name: "Ground floor", index: 0 } as never });
    state.meta.playerSceneId = "s1";
    assert.equal(playersSceneName(state), "Tower");
    state.meta.playerSceneId = "gone";
    assert.equal(playersSceneName(state), null);
    state.meta.playerSceneId = null;
    assert.equal(playersSceneName(state), null);
    assert.equal(playersSceneName(null), null);
  });
});
