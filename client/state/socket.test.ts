import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { FrameBudget } from "#server/rooms/budgets.ts";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { OP_VERSION } from "#shared/migrate.ts";
import { projectState } from "#shared/project.ts";
import { FORGET_ASK, type ClientMessage, type ClientOp, type ServerMessage } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { DM, P1, rng, room, scene, token } from "#shared/testutil.ts";
import { TOWER, tower, UPPER } from "../features/floors/testing.ts";
import { serverTime } from "../features/dice/groupSave/lifecycle.ts";
import {
  BUILD_RELOAD_NOTE_MS,
  createRoomSocket,
  EPH_PER_SECOND,
  OPEN_TIMEOUT_MS,
  PING_INTERVAL_MS,
  PONG_TIMEOUT_MS,
  roomSocketUrl,
  SCENE_RETRY_MS,
  SEND_BYTES_BURST,
  SEND_BYTES_PER_SEC,
  SEND_FRAMES_BURST,
  SNAPSHOT_DEADLINE_MS,
  STALE_SNAPSHOT_MS,
  UNLOADED_WAIT_MS,
  type ConnectionEnv,
  type SocketLike,
} from "./socket.ts";
import { LocalServer } from "../dev/localServer.ts";
import { browserBuildReload, type AppBuild, type BuildReload } from "../lib/buildReload.ts";
import { handPresses, leaveTab, memoryStorage, useScripts, useStorage } from "../lib/buildReload.testutil.ts";
import { sceneGate } from "../lib/scene.ts";
import { createRoomActions } from "./actions.ts";
import { randomTag } from "./ids.ts";
import { createRoomStore, OP_ANSWER_MS, refusalText } from "./store.ts";
import { FakeClock } from "./testing.ts";
import { backoffDelay, BACKOFF_CAP_MS } from "./timing.ts";
import type { OpAnswer, OpRefusal, UnknownCause, You } from "./types.ts";

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  sent: ClientMessage[] = [];
  closedWith: number | null = null;
  /** Hears each frame as the server would, raw. */
  onSend: ((data: string) => void) | null = null;

  send(data: string): void {
    if (this.readyState !== 1) throw new Error("not open");
    this.onSend?.(data);
    this.sent.push(JSON.parse(data) as ClientMessage);
  }
  close(code = 1000): void {
    this.closedWith = code;
    this.readyState = 3;
  }

  // Server side.
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  emit(msg: ServerMessage): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop(code: number): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  take(t?: ClientMessage["t"]): ClientMessage[] {
    const out = t ? this.sent.filter((m) => m.t === t) : this.sent;
    this.sent = t ? this.sent.filter((m) => m.t !== t) : [];
    return out;
  }
}

class FakeEnv implements ConnectionEnv {
  online = true;
  handlers: { wake(): void; online(): void; offline(): void } | null = null;
  isOnline(): boolean {
    return this.online;
  }
  subscribe(handlers: { wake(): void; online(): void; offline(): void }): () => void {
    this.handlers = handlers;
    return () => {
      this.handlers = null;
    };
  }
}

/** A page's own build and what its tab kept across reloads, which `kept` stands in for. */
function fakeBuild(own: number, kept: { tried: number | null | "unknown" } = { tried: null }, keeps = true) {
  const reloads: number[] = [];
  const reads = { tried: 0 };
  const build: BuildReload = {
    own: { op: own, page: null },
    tried: () => {
      reads.tried++;
      return kept.tried === "unknown" ? "unknown" : { op: kept.tried, pages: [], agreed: false };
    },
    agree: () => {},
    presses: handPresses(),
    remember: (server) => {
      if (!keeps || kept.tried === "unknown") return false;
      kept.tried = server.op;
      return true;
    },
    reload: () => reloads.push(1),
  };
  return { build, reloads, kept, reads };
}

function setup(opts: { viewer?: Viewer; state?: RoomState; random?: number; recheck?: () => Promise<You | null>; ephPerSecond?: () => number; buildReload?: BuildReload; onOtherMember?: () => void; startScene?: string } = {}) {
  const viewer = opts.viewer ?? DM;
  const state = opts.state ?? room({ tokens: { g1: token("g1") } });
  const clock = new FakeClock();
  const env = new FakeEnv();
  const sockets: FakeSocket[] = [];
  const frames: (() => void)[] = [];
  const room_ = createRoomStore({ roomId: "R1", you: viewer, clock, random: () => opts.random ?? 0.5, clientId: "c1" });
  const socket = createRoomSocket({
    url: "ws://test/ws?room=R1",
    room: room_,
    clock,
    random: () => opts.random ?? 0.5,
    env,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    frame: (cb) => frames.push(cb),
    ...(opts.recheck ? { recheck: opts.recheck } : {}),
    ...(opts.ephPerSecond ? { ephPerSecond: opts.ephPerSecond } : {}),
    ...(opts.buildReload ? { buildReload: opts.buildReload } : {}),
    ...(opts.onOtherMember ? { onOtherMember: opts.onOtherMember } : {}),
    ...(opts.startScene ? { startScene: opts.startScene } : {}),
  });
  const last = () => sockets.at(-1)!;
  const snapshot = (sceneId = "s1", watermark = 0): ServerMessage => ({
    t: "snapshot",
    seq: 0,
    state: projectState(state, viewer, { sceneId }),
    you: { ...viewer, sceneId },
    watermark,
  });
  /** Opens the newest socket and answers its hello with a snapshot. */
  const connect = (sceneId = "s1") => {
    last().open();
    last().take("hello");
    last().emit(snapshot(sceneId));
  };
  const runFrames = () => {
    const due = frames.splice(0);
    for (const f of due) f();
  };
  return { clock, env, sockets, last, socket, room: room_, snapshot, connect, runFrames, conn: () => room_.store.getState().connection };
}

// docs/design/design-v1-reload-keeps.md 7
describe("the scene a DM's page showed before it reloaded", () => {
  const scenes = () => room({ scenes: { s1: scene("s1"), s2: scene("s2") } });
  const asks = (s: ReturnType<typeof setup>) => s.last().take("hello").map((m) => (m.t === "hello" ? (m.sceneId ?? null) : m.t));

  test("is asked for with the first message, also by a socket that had to try again, and once", () => {
    const s = setup({ startScene: "s2", state: scenes() });
    s.socket.start();
    s.last().open();
    assert.deepEqual(asks(s), ["s2"]);
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.last().open();
    assert.deepEqual(asks(s), ["s2"]);
    s.last().emit(s.snapshot("s2"));
    assert.deepEqual([s.room.store.getState().sceneId, s.room.store.getState().sceneLoad], ["s2", { requested: null, slow: false }]);
    assert.deepEqual(s.last().take("scene"), [], "nothing is asked again");
  });

  test("one that is gone gives the players' scene with no failure told, and the next hello asks for that", () => {
    const s = setup({ startScene: "gone", state: scenes() });
    s.socket.start();
    s.last().open();
    assert.deepEqual(asks(s), ["gone"]);
    s.last().emit(s.snapshot("s1"));
    const { sceneId, toasts, sceneLoad } = s.room.store.getState();
    assert.deepEqual([sceneId, toasts, sceneLoad], ["s1", [], { requested: null, slow: false }]);
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.last().open();
    assert.deepEqual(asks(s), ["s1"]);
  });

  test("once it came, a switch back to it that got no answer in time shows as under way again on the next socket", () => {
    const s = setup({ startScene: "s2", state: scenes() });
    s.socket.start();
    s.connect("s2");
    s.socket.switchScene("s1");
    s.last().emit(s.snapshot("s1"));
    s.socket.switchScene("s2");
    const sockets = s.sockets.length;
    while (s.sockets.length === sockets) s.clock.advance(250);
    assert.equal(s.room.store.getState().sceneLoad.requested, null, "the switch failed");
    s.last().open();
    assert.equal(s.room.store.getState().sceneLoad.requested, "s2");
  });

  test("a player's page asks for none", () => {
    const s = setup({ startScene: "s2", viewer: P1, state: scenes() });
    s.socket.start();
    s.last().open();
    assert.deepEqual(asks(s), [null]);
  });
});

describe("backoff", () => {
  test("250 ms doubling to a 5 s cap", () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 12].map((a) => backoffDelay(a, () => 0.5));
    assert.deepEqual(delays, [250, 500, 1000, 2000, 4000, 5000, 5000, 5000]);
  });

  test("jitter stays within plus or minus 30%", () => {
    assert.equal(backoffDelay(0, () => 0), 175);
    assert.equal(backoffDelay(0, () => 0.999999), 325);
    assert.equal(backoffDelay(10, () => 0), BACKOFF_CAP_MS * 0.7);
    assert.equal(backoffDelay(10, () => 0.999999), BACKOFF_CAP_MS * 1.3);
    for (let i = 0; i < 200; i++) {
      const d = backoffDelay(3, Math.random);
      assert.ok(d >= 1400 && d <= 2600, `${d}`);
    }
  });

  test("failed attempts back off in sequence, and a snapshot resets it", () => {
    const s = setup();
    s.socket.start();
    const at: number[] = [];
    for (let i = 0; i < 7; i++) {
      at.push(s.clock.now());
      s.last().drop(1006);
      s.clock.advance(10_000);
    }
    assert.equal(s.sockets.length, 8);
    assert.equal(s.socket.debug.attempt, 7);
    s.connect();
    assert.equal(s.socket.debug.attempt, 0);
    s.last().drop(1006);
    const before = s.sockets.length;
    s.clock.advance(249);
    assert.equal(s.sockets.length, before);
    s.clock.advance(1);
    assert.equal(s.sockets.length, before + 1);
  });

  test("the URL follows the page's scheme", () => {
    assert.equal(roomSocketUrl("K7QH2MXA", { protocol: "https:", host: "vtt.example" }), "wss://vtt.example/ws?room=K7QH2MXA");
    assert.equal(roomSocketUrl("K7QH2MXA", { protocol: "http:", host: "localhost:5173" }), "ws://localhost:5173/ws?room=K7QH2MXA");
  });
});

describe("states", () => {
  test("open only after the snapshot, with hello always carrying resumeFrom", () => {
    const s = setup();
    s.socket.start();
    assert.equal(s.conn(), "connecting");
    s.last().open();
    const [hello] = s.last().take("hello");
    assert.deepEqual(hello, { t: "hello", clientId: "c1", resumeFrom: 1, ackDetails: true, sealIds: true, opVersion: OP_VERSION });
    assert.equal(s.conn(), "connecting", "an open socket without its snapshot is not connected");
    s.last().emit(s.snapshot());
    assert.equal(s.conn(), "open");
    s.last().drop(1006);
    assert.equal(s.conn(), "reconnecting");
  });

  test("offline when the browser says so, and back on the online event at once", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.env.online = false;
    s.last().drop(1006);
    assert.equal(s.conn(), "offline");
    s.clock.advance(100);
    const count = s.sockets.length;
    s.env.online = true;
    s.env.handlers?.online();
    assert.equal(s.sockets.length, count + 1, "an immediate attempt");
    assert.equal(s.conn(), "reconnecting");
  });

  test("a socket that never opens is abandoned", () => {
    const s = setup();
    s.socket.start();
    s.clock.advance(OPEN_TIMEOUT_MS);
    assert.equal(s.sockets[0]!.closedWith, 4000);
    s.clock.advance(250);
    assert.equal(s.sockets.length, 2);
  });
});

describe("a page load while the room's database is out", () => {
  test("the hello gets no frame, the map shows its loading indicator through each reconnect, and the snapshot after the commit lands opens the room", () => {
    const s = setup();
    const gate = () => {
      const state = s.room.store.getState();
      return sceneGate({ view: state.view, sceneId: state.sceneId, role: "dm" }).kind;
    };
    s.socket.start();
    s.last().open();
    const [hello] = s.last().take("hello");
    assert.ok(hello?.t === "hello");
    // The server answers a hello only once the commit before it lands, so while the database is out nothing comes.
    assert.equal(gate(), "wait", "the map area draws Loading the scene…");
    for (let i = 0; i < 3; i++) {
      s.clock.advance(SNAPSHOT_DEADLINE_MS);
      assert.equal(s.last().closedWith, 4000, "a hello unanswered for 5 s asks again on a new socket");
      assert.equal(gate(), "wait");
      assert.notEqual(s.conn(), "open");
      s.clock.advance(10_000);
      s.last().open();
      const [again] = s.last().take("hello");
      assert.equal(again?.t === "hello" ? again.clientId : null, hello.clientId, "the same client asks again");
    }
    assert.deepEqual(s.room.store.getState().toasts, [], "nothing reads as an error while it waits");
    s.last().emit(s.snapshot());
    assert.equal(s.conn(), "open");
    assert.equal(gate(), "ready");
  });
});

describe("heartbeat", () => {
  test("a ping every 25 s, and no pong within 10 s closes and reconnects", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.clock.advance(PING_INTERVAL_MS - 1);
    assert.deepEqual(s.last().take("ping"), []);
    s.clock.advance(1);
    const [ping] = s.last().take("ping");
    assert.equal(ping?.t, "ping");
    s.last().emit({ t: "pong", k: ping?.t === "ping" ? ping.k : 0 });
    s.clock.advance(PING_INTERVAL_MS);
    assert.equal(s.last().take("ping").length, 1);
    const dead = s.last();
    s.clock.advance(PONG_TIMEOUT_MS - 1);
    assert.equal(dead.closedWith, null);
    s.clock.advance(1);
    assert.equal(dead.closedWith, 4000);
    assert.equal(s.conn(), "reconnecting");
    s.clock.advance(250);
    assert.equal(s.sockets.length, 2);
  });

  test("waking an open page probes the socket at once", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.env.handlers?.wake();
    assert.equal(s.last().take("ping").length, 1);
    s.clock.advance(PONG_TIMEOUT_MS);
    assert.equal(s.sockets[0]!.closedWith, 4000);
  });

  test("waking a page that waits on backoff connects now and resets the backoff", () => {
    const s = setup();
    s.socket.start();
    for (let i = 0; i < 4; i++) {
      s.last().drop(1006);
      s.clock.advance(5_000);
    }
    s.last().drop(1006);
    const count = s.sockets.length;
    s.env.handlers?.wake();
    assert.equal(s.sockets.length, count + 1);
    assert.equal(s.socket.debug.attempt, 0);
  });
});

describe("close codes", () => {
  test("4003 and 4009 end the room for good", () => {
    for (const [code, kind] of [
      [4003, "denied"],
      [4009, "deleted"],
    ] as const) {
      const s = setup();
      s.socket.start();
      s.connect();
      s.last().drop(code);
      s.clock.advance(120_000);
      s.env.handlers?.wake();
      assert.equal(s.sockets.length, 1, `${code}: never reconnects`);
      assert.deepEqual(s.room.store.getState().ended, { kind, code });
      assert.equal(s.conn(), "offline");
    }
  });

  test("a device that is another member by now sends nothing of what the first one did, and never shows it in the other's room", async () => {
    // Offline, the DM writes a note. Another tab signs out and joins as a player, and this one's connection comes back as that player's.
    const written = (s: ReturnType<typeof setup>) => {
      s.socket.start();
      s.connect();
      s.last().drop(1006);
      const answers: string[] = [];
      s.room.dispatch({ t: "token.update", tokenId: "g1", patch: { notes: "the duke is in the cellar" } }, { onAnswer: (answer) => answers.push(answer) });
      return answers;
    };
    let others = 0;
    const s = setup({ onOtherMember: () => others++ });
    const answers = written(s);
    s.clock.advance(1_000);
    s.last().open();
    s.last().take("hello");
    s.last().emit({ ...s.snapshot(), you: { ...P1, sceneId: "s1" } } as ServerMessage);
    const { you, connection } = s.room.store.getState();
    assert.deepEqual([others, s.last().sent.filter((m) => m.t === "op"), you?.memberId, connection, answers], [1, [], DM.memberId, "reconnecting", []]);
    s.clock.advance(60_000);
    assert.equal(s.sockets.length, 2, "this page's room is over");

    const closed = setup({ onOtherMember: () => others++, recheck: async () => ({ memberId: "p1", role: "player" }) });
    written(closed);
    closed.clock.advance(1_000);
    closed.last().drop(4001);
    await Promise.resolve();
    await Promise.resolve();
    closed.clock.advance(60_000);
    assert.deepEqual([others, closed.sockets.length, closed.room.store.getState().you?.memberId], [2, 2, DM.memberId]);
  });

  test("4001 ends the room when GET /me finds no grant, and reconnects as the new role when it does", async () => {
    const gone = setup({ recheck: async () => null });
    gone.socket.start();
    gone.connect();
    gone.last().drop(4001);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(gone.room.store.getState().ended, { kind: "revoked", code: 4001 });

    const promoted = setup({ viewer: P1, recheck: async () => ({ memberId: "p1", role: "dm" }) });
    promoted.socket.start();
    promoted.connect();
    promoted.last().drop(4001);
    await Promise.resolve();
    await Promise.resolve();
    promoted.clock.advance(0);
    assert.equal(promoted.sockets.length, 2);
    assert.equal(promoted.room.store.getState().you?.role, "dm");
    assert.equal(promoted.room.store.getState().ended, null);

    const terminal = setup();
    terminal.socket.start();
    terminal.connect();
    terminal.last().drop(4001);
    assert.equal(terminal.room.store.getState().ended?.kind, "revoked", "without a recheck, 4001 is terminal at once");
  });

  test("a socket that never opens asks GET /me: no grant ends the room, and any other answer leaves the waiting as it was", async () => {
    const away = async (recheck: () => Promise<{ memberId: string; role: "dm" | "player" } | null>) => {
      const s = setup({ viewer: P1, recheck });
      s.socket.start();
      s.connect();
      s.last().drop(1006);
      s.clock.advance(250);
      assert.equal(s.sockets.length, 2);
      s.last().drop(1006);
      await Promise.resolve();
      await Promise.resolve();
      return s;
    };
    const gone = await away(async () => null);
    assert.deepEqual(gone.room.store.getState().ended, { kind: "revoked", code: 4001 });
    gone.clock.advance(120_000);
    assert.equal(gone.sockets.length, 2, "never reconnects");

    let asked = 0;
    for (const answer of [async () => (asked++, { memberId: "p1", role: "player" as const }), async () => (asked++, Promise.reject(new Error("no network")))]) {
      const s = await away(answer);
      assert.deepEqual([s.room.store.getState().ended, s.conn(), s.sockets.length], [null, "reconnecting", 2]);
      s.clock.advance(5_000);
      assert.equal(s.sockets.length, 3, "after the wait, not at once");
    }
    assert.equal(asked, 2);
  });

  test("a socket closed before it opened with a code from the server asks nothing, however often it is tried", async () => {
    let asked = 0;
    const s = setup({ viewer: P1, recheck: async () => (asked++, null) });
    s.socket.start();
    s.connect();
    s.last().drop(1012);
    for (let tries = 0; tries < 20; tries++) {
      s.clock.advance(0);
      s.last().drop(1012);
      await Promise.resolve();
    }
    assert.deepEqual([asked, s.sockets.length, s.room.store.getState().ended], [0, 21, null]);
  });

  test("1012 reconnects at once", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.last().drop(1012);
    s.clock.advance(0);
    assert.equal(s.sockets.length, 2);
  });

  test("4010 waits 30 s plus backoff, and waking the page does not cut it short", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.last().drop(4010);
    s.env.handlers?.wake();
    s.env.handlers?.online();
    s.clock.advance(UNLOADED_WAIT_MS + 249);
    assert.equal(s.sockets.length, 1);
    s.clock.advance(1);
    assert.equal(s.sockets.length, 2);
  });

  test("4011 backs off up to 60 s instead of 5 s", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    let delay = 0;
    for (let i = 0; i < 10; i++) {
      s.last().drop(4011);
      const start = s.clock.now();
      const count = s.sockets.length;
      while (s.sockets.length === count) s.clock.advance(250);
      delay = s.clock.now() - start;
    }
    assert.equal(delay, 60_000);
  });
});

describe("snapshot deadline", () => {
  test("no snapshot within 5 s of hello closes and reconnects with the same clientId", () => {
    const s = setup();
    s.socket.start();
    s.last().open();
    s.clock.advance(SNAPSHOT_DEADLINE_MS - 1);
    assert.equal(s.last().closedWith, null);
    s.clock.advance(1);
    assert.equal(s.sockets[0]!.closedWith, 4000);
    s.clock.advance(250);
    s.last().open();
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.clientId : null, "c1");
  });

  test("each wait moves the deadline to ms plus 5 s from its arrival", () => {
    const s = setup();
    s.socket.start();
    s.last().open();
    s.clock.advance(3_000);
    s.last().emit({ t: "wait", ms: 8_000 });
    s.clock.advance(8_000 + SNAPSHOT_DEADLINE_MS - 1);
    assert.equal(s.last().closedWith, null);
    s.last().emit({ t: "wait", ms: 2_000 });
    s.clock.advance(2_000 + SNAPSHOT_DEADLINE_MS - 1);
    assert.equal(s.last().closedWith, null);
    s.last().emit(s.snapshot());
    s.clock.advance(SNAPSHOT_DEADLINE_MS * 2);
    assert.equal(s.sockets.length, 1);
    assert.equal(s.conn(), "open");
  });

  test("a scene switch is covered from scene to snapshot, and a slow one shows as reconnecting after 3 s", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    assert.deepEqual(s.last().take("scene"), [{ t: "scene", sceneId: "s2" }]);
    s.clock.advance(1_000);
    s.last().emit({ t: "resync", reason: "scene" });
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.sceneId : null, "s2");
    assert.equal(s.conn(), "open", "a scene switch does not flash the dot");
    s.clock.advance(STALE_SNAPSHOT_MS - 1);
    assert.equal(s.conn(), "open");
    s.clock.advance(1);
    assert.equal(s.conn(), "reconnecting");
    s.clock.advance(SNAPSHOT_DEADLINE_MS - 1_000 - STALE_SNAPSHOT_MS - 1);
    assert.equal(s.last().closedWith, null);
    s.clock.advance(1);
    assert.equal(s.sockets[0]!.closedWith, 4000, "the deadline started when the scene was sent");
    s.clock.advance(250);
    s.last().open();
    const [again] = s.last().take("hello");
    assert.equal(again?.t === "hello" ? again.sceneId : null, "s2", "the reconnect asks for the scene the DM wants");
  });
});

describe("a snapshot the server holds (wait)", () => {
  test("a scene switch whose snapshot waits keeps the open socket open until the snapshot, and the map says it is still loading", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.last().take("scene");
    s.last().emit({ t: "resync", reason: "scene" });
    s.last().take("hello");
    s.clock.advance(2_000);
    s.last().emit({ t: "wait", ms: 8_000 });
    s.clock.advance(2_000);
    s.last().emit({ t: "wait", ms: 6_000 });
    for (let t = 0; t < 6_000; t += 500) {
      s.clock.advance(500);
      assert.equal(s.conn(), "open", `at ${4_000 + t + 500} ms`);
    }
    assert.deepEqual(s.room.store.getState().sceneLoad, { requested: "s2", slow: true });
    s.last().emit(s.snapshot("s2"));
    assert.equal(s.conn(), "open");
    assert.equal(s.sockets.length, 1);
  });

  test("a resync whose wait comes after the dot turned amber turns it back", () => {
    const s = setup({ viewer: P1 });
    s.socket.start();
    s.connect();
    s.last().emit({ t: "resync", reason: "watermark" });
    s.clock.advance(STALE_SNAPSHOT_MS);
    assert.equal(s.conn(), "reconnecting");
    s.last().emit({ t: "wait", ms: 4_000 });
    assert.equal(s.conn(), "open");
    s.clock.advance(STALE_SNAPSHOT_MS * 2);
    assert.equal(s.conn(), "open");
  });

  test("a first load the server holds reads as connecting and still loading, and a lost socket ends the hold", () => {
    const s = setup();
    s.socket.start();
    s.last().open();
    s.last().take("hello");
    s.clock.advance(2_000);
    s.last().emit({ t: "wait", ms: 40_000 });
    assert.equal(s.conn(), "connecting");
    assert.deepEqual(s.room.store.getState().sceneLoad, { requested: null, slow: true });
    s.last().drop(1006);
    assert.deepEqual(s.room.store.getState().sceneLoad, { requested: null, slow: false });
    s.clock.advance(1_000);
    s.last().open();
    s.last().take("hello");
    s.last().emit({ t: "wait", ms: 4_000 });
    s.last().emit(s.snapshot());
    assert.equal(s.conn(), "open");
    assert.deepEqual(s.room.store.getState().sceneLoad, { requested: null, slow: false });
  });
});

describe("scene switching", () => {
  test("one scene in flight, and the latest pick wins", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.socket.switchScene("s3");
    s.socket.switchScene("s4");
    assert.deepEqual(s.last().take("scene"), [{ t: "scene", sceneId: "s2" }]);
    s.last().emit({ t: "resync", reason: "scene" });
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.sceneId : null, "s4", "the hello carries the latest pick");
    s.last().emit(s.snapshot("s4"));
    assert.deepEqual(s.last().take("scene"), []);
    assert.equal(s.room.store.getState().sceneId, "s4");
  });

  test("a pick made after the hello went out is sent once the snapshot lands", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.last().take("scene");
    s.last().emit({ t: "resync", reason: "scene" });
    s.last().take("hello");
    s.socket.switchScene("s1");
    s.last().emit(s.snapshot("s2"));
    assert.deepEqual(s.last().take("scene"), [{ t: "scene", sceneId: "s1" }]);
  });

  test("a scene retry leaves ops alone and resends the latest pick after 2 s", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.last().take("scene");
    s.last().emit({ t: "retry", code: "busy" });
    s.room.dispatch({ t: "token.move", tokenId: "g1", x: 5, y: 5 });
    assert.equal(s.last().take("op").length, 1, "ops keep flowing");
    s.socket.switchScene("s3");
    s.clock.advance(SCENE_RETRY_MS - 1);
    assert.deepEqual(s.last().take("scene"), []);
    s.clock.advance(1);
    assert.deepEqual(s.last().take("scene"), [{ t: "scene", sceneId: "s3" }]);
    // The deadline was stopped by the retry and restarted by this send.
    s.clock.advance(SNAPSHOT_DEADLINE_MS - 1);
    assert.equal(s.last().closedWith, null);
    s.clock.advance(1);
    assert.equal(s.sockets[0]!.closedWith, 4000);
  });

  test("a scene retry with no scene in flight leaves the hello's deadline running", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.last().emit({ t: "resync", reason: "other" });
    s.last().take("hello");
    s.last().emit({ t: "retry", code: "busy" });
    s.clock.advance(SNAPSHOT_DEADLINE_MS - 1);
    assert.equal(s.last().closedWith, null);
    s.clock.advance(1);
    assert.equal(s.sockets[0]!.closedWith, 4000, "the snapshot deadline still fires");
  });

  test("players never send scene", () => {
    const s = setup({ viewer: P1 });
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    assert.deepEqual(s.last().take("scene"), []);
  });

  test("a resync for players sends a fresh hello and holds ops until the snapshot", () => {
    const s = setup({ viewer: P1 });
    s.socket.start();
    s.connect();
    s.last().emit({ t: "resync", reason: "scene" });
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.sceneId : "none", undefined);
    s.room.dispatch({ t: "member.update", memberId: "p1", name: "Thorn" });
    assert.equal(s.last().take("op").length, 0);
    s.last().emit(s.snapshot());
    assert.equal(s.last().take("op").length, 1);
  });
});

describe("a scene made while the connection is down", () => {
  const made = (id: string) => ({ t: "scene.create", scene: { id, name: "Made offline", bounds: { w: 10, h: 10 } } }) as const;
  /** The kinds of the frames the last socket was sent since the last call, in order, without the pings. */
  const order = (s: ReturnType<typeof setup>) => s.last().sent.splice(0).map((m) => m.t).filter((t) => t !== "ping");
  const toasts = (s: ReturnType<typeof setup>) => s.room.store.getState().toasts.map((t) => t.text);

  /** A DM on s1 whose connection drops, makes a scene and opens it, and whose next socket is open with its hello sent, `away` later. */
  function offline(make: (s: ReturnType<typeof setup>, id: string) => void, away = 1_000) {
    const s = setup();
    s.socket.start();
    s.connect();
    s.last().drop(1006);
    const id = s.room.newId();
    make(s, id);
    s.socket.switchScene(id);
    s.clock.advance(away);
    // Between two tries there is no socket to open.
    while (s.last().readyState === 3) s.clock.advance(100);
    s.last().open();
    return { s, id };
  }

  for (const [what, make] of [
    ["made", (s: ReturnType<typeof setup>, id: string) => void s.room.dispatch(made(id))],
    ["copied", (s: ReturnType<typeof setup>, id: string) => void s.room.dispatch({ t: "scene.duplicate", sceneId: "s1", newSceneId: id, name: "Copy", include: { creatures: true, characters: false, fog: false, drawings: false } })],
  ] as const) {
    test(`the hello names the scene on screen, and one ${what} is asked for once its op has gone out`, () => {
      const { s, id } = offline(make);
      const [hello] = s.last().sent.filter((m) => m.t === "hello");
      assert.equal(hello?.t === "hello" ? hello.sceneId : null, "s1", "the server does not know the new scene yet");
      s.last().sent.length = 0;
      assert.deepEqual(s.room.store.getState().sceneLoad, { requested: id, slow: false }, "the map says it loads all along");
      s.last().emit(s.snapshot("s1"));
      assert.deepEqual(order(s), ["op", "scene"]);
      assert.deepEqual(toasts(s), []);
      assert.equal(s.room.store.getState().sceneLoad.requested, id);
      s.last().emit({ t: "resync", reason: "scene" });
      const next = s.last().sent.filter((m) => m.t === "hello").at(-1);
      assert.equal(next?.t === "hello" ? next.sceneId : null, id, "the server read the create before it, answered or not");
      s.last().emit(s.snapshot(id, 1));
      assert.deepEqual(s.room.store.getState().sceneLoad, { requested: null, slow: false });
      assert.deepEqual(toasts(s), []);
    });
  }

  test("a socket lost before the create is answered asks for the scene again only once the create has gone out again", () => {
    const { s, id } = offline((r, sceneId) => void r.room.dispatch(made(sceneId)));
    s.last().emit(s.snapshot("s1"));
    s.last().drop(1006);
    s.clock.advance(1_000);
    s.last().open();
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.sceneId : null, "s1");
    // This time the room had taken it before the socket went.
    s.last().emit(s.snapshot("s1", 1));
    assert.deepEqual(order(s), ["ids", "scene"]);
    assert.deepEqual(toasts(s), []);
    assert.equal(s.room.store.getState().sceneLoad.requested, id);
  });

  const MINUTE = 60_000;
  /** The ids the scenes went out under since the last call, and those asked for, in order. */
  const createdAndAsked = (s: ReturnType<typeof setup>) =>
    s.last().sent.splice(0).flatMap((m) => {
      if (m.t === "scene") return [["scene", m.sceneId]];
      const op = m.t === "op" ? (m.op as ClientOp) : null;
      return op?.t === "scene.create" ? [["create", op.scene.id]] : [];
    });

  test("made 40 minutes before the connection is back, it goes out under a fresh id and is asked for by that one", () => {
    const { s, id } = offline((r, sceneId) => void r.room.dispatch(made(sceneId)), 40 * MINUTE);
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.sceneId : null, "s1");
    s.last().emit(s.snapshot("s1"));
    const fresh = Object.values(s.room.store.getState().view!.scenes).find((scene) => scene?.name === "Made offline")!.id;
    assert.notEqual(fresh, id);
    assert.deepEqual(createdAndAsked(s), [["create", fresh], ["scene", fresh]]);
    assert.equal(s.room.store.getState().sceneLoad.requested, fresh);
    s.last().emit(s.snapshot(fresh, 1));
    assert.deepEqual(s.room.store.getState().sceneLoad, { requested: null, slow: false });
    assert.deepEqual(toasts(s), []);
    // Whoever waited for the create's answer, such as Duplicate, asks by the id it made.
    s.last().emit({ ...s.snapshot("s1", 1), seq: 1 } as ServerMessage);
    s.socket.switchScene(id);
    assert.deepEqual(createdAndAsked(s), [["scene", fresh]]);
  });

  test("the DM's later pick stands when the scene made before it takes a fresh id", () => {
    const { s } = offline((r, sceneId) => void r.room.dispatch(made(sceneId)), 40 * MINUTE);
    s.socket.switchScene("s2");
    s.last().emit(s.snapshot("s1"));
    assert.deepEqual(createdAndAsked(s).at(-1), ["scene", "s2"]);
  });

  test("one the room never recorded is made again under a fresh id, and that one opens", () => {
    const { s, id } = offline((r, sceneId) => void r.room.dispatch(made(sceneId)));
    s.last().emit(s.snapshot("s1"));
    s.last().drop(1006);
    s.clock.advance(1_000);
    s.last().open();
    s.last().emit(s.snapshot("s1", 1));
    const [ask] = s.last().take("ids");
    assert.ok(ask?.t === "ids");
    assert.deepEqual(createdAndAsked(s), [["scene", id]]);
    s.last().emit({ t: "ids", k: ask.k, held: [], notHeld: [id], pending: [] });
    const [[, fresh] = []] = createdAndAsked(s);
    assert.ok(fresh && fresh !== id);
    // The server knows no scene of the first id, so the players' own answers that request.
    s.last().emit(s.snapshot("s1", 2));
    assert.deepEqual(createdAndAsked(s), [["scene", fresh]]);
    assert.deepEqual(toasts(s), []);
  });

  test("a create behind more ops than one burst takes is waited for, and its scene asked for right behind it", () => {
    const { s, id } = offline((r, sceneId) => {
      for (let i = 0; i < SEND_FRAMES_BURST; i++) r.room.dispatch({ t: "scene.update", sceneId: "s1", patch: { name: `Crypt ${i}` } });
      r.room.dispatch(made(sceneId));
    });
    s.last().emit(s.snapshot("s1"));
    assert.deepEqual(s.last().take("scene"), []);
    assert.equal(s.room.store.getState().sceneLoad.requested, id);
    for (let i = 0; i < 40 && s.last().sent.every((m) => m.t !== "scene"); i++) s.clock.advance(250);
    const sent = s.last().sent.filter((m) => m.t !== "ping");
    const asked = sent.findIndex((m) => m.t === "scene");
    const before = sent[asked - 1];
    assert.equal(before?.t === "op" ? (before.op as ClientOp).t : null, "scene.create");
    assert.deepEqual(toasts(s), []);
  });
});

describe("scene loading indicator", () => {
  const load = (s: ReturnType<typeof setup>) => s.room.store.getState().sceneLoad;
  const toasts = (s: ReturnType<typeof setup>) => s.room.store.getState().toasts.map((t) => t.text);

  test("a DM's pick starts it, a wait marks it slow, and the snapshot clears it", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    assert.deepEqual(load(s), { requested: "s2", slow: false });
    s.last().emit({ t: "resync", reason: "scene" });
    s.last().emit({ t: "wait", ms: 4_000 });
    assert.deepEqual(load(s), { requested: "s2", slow: true });
    s.last().emit(s.snapshot("s2"));
    assert.deepEqual(load(s), { requested: null, slow: false });
    assert.deepEqual(toasts(s), []);
  });

  test("picking the scene on screen starts nothing", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s1");
    assert.equal(load(s).requested, null);
  });

  test("the latest pick stays up while the earlier one lands", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.last().emit({ t: "resync", reason: "scene" });
    s.socket.switchScene("s1");
    assert.equal(load(s).requested, "s1");
    s.last().emit(s.snapshot("s2"));
    assert.equal(load(s).requested, "s1", "s1 was sent straight after");
    s.last().emit({ t: "resync", reason: "scene" });
    s.last().emit(s.snapshot("s1"));
    assert.equal(load(s).requested, null);
  });

  test("a refused scene shows as slow, and going back to the scene on screen ends it", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.last().emit({ t: "retry", code: "busy" });
    assert.deepEqual(load(s), { requested: "s2", slow: true });
    s.socket.switchScene("s1");
    s.clock.advance(SCENE_RETRY_MS);
    assert.deepEqual(s.last().take("scene"), [{ t: "scene", sceneId: "s2" }], "only the first pick went out");
    assert.equal(load(s).requested, null);
  });

  test("a timeout clears it and says so, and the reconnect that asks again shows it again", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.clock.advance(SNAPSHOT_DEADLINE_MS);
    assert.equal(load(s).requested, null);
    assert.deepEqual(toasts(s), ["s2 did not load in time. Reconnecting to try again."]);
    s.clock.advance(250);
    s.last().open();
    assert.equal(load(s).requested, "s2");
    s.last().emit(s.snapshot("s2"));
    assert.equal(load(s).requested, null);
  });

  test("a snapshot of another scene, when the one asked for is gone, says it could not be opened", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    s.last().emit({ t: "resync", reason: "scene" });
    s.last().emit(s.snapshot("s1"));
    assert.equal(load(s).requested, null);
    assert.deepEqual(toasts(s), ["s2 could not be opened. It may have been deleted."]);
  });

  test("a reconnect for the scene on screen starts nothing", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.last().drop(1006);
    s.clock.advance(250);
    s.last().open();
    assert.equal(load(s).requested, null);
  });

  test("players never request a scene: their moves come in an ev, and only the map is waited on", () => {
    const s = setup({ viewer: P1 });
    s.socket.start();
    s.connect();
    s.socket.switchScene("s2");
    assert.equal(load(s).requested, null);
  });
});

describe("ephemeral sending", () => {
  test("frames coalesce to one per animation frame, latest wins per preview, ends are never lost", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.sendEph({ k: "dragStart", tokenId: "g1", x: 3, y: 3 });
    s.socket.sendEph({ k: "dragMove", tokenId: "g1", x: 3.2, y: 3 });
    s.socket.sendEph({ k: "dragMove", tokenId: "g1", x: 3.4, y: 3 });
    s.socket.sendEph({ k: "ping", x: 1, y: 1 });
    s.socket.sendEph({ k: "ping", x: 2, y: 2 });
    s.runFrames();
    assert.deepEqual(
      s.last().take("eph").map((m) => (m.t === "eph" ? m.e : null)),
      [
        { k: "dragMove", tokenId: "g1", x: 3.4, y: 3 },
        { k: "ping", x: 1, y: 1 },
        { k: "ping", x: 2, y: 2 },
      ],
    );
    s.clock.advance(40);
    s.socket.sendEph({ k: "dragMove", tokenId: "g1", x: 5, y: 3 });
    s.socket.sendEph({ k: "dragEnd", tokenId: "g1", x: 5, y: 3 });
    s.runFrames();
    assert.deepEqual(
      s.last().take("eph").map((m) => (m.t === "eph" ? [m.sceneId, m.e.k] : null)),
      [["s1", "dragEnd"]],
    );
  });

  test("at most 30 frames a second, however fast the display refreshes", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    const times: number[] = [];
    const record = () => {
      for (const _ of s.last().take("eph")) times.push(s.clock.now());
    };
    for (let i = 0; i < 240; i++) {
      s.socket.sendEph({ k: "dragMove", tokenId: "g1", x: 3 + i / 100, y: 3 });
      s.runFrames();
      record();
      s.clock.advance(1000 / 120);
      s.runFrames();
      record();
    }
    assert.ok(times.length >= EPH_PER_SECOND * 2 - 4, `${times.length} frames in 2 s`);
    for (let i = EPH_PER_SECOND; i < times.length; i++) {
      assert.ok(times[i]! - times[i - EPH_PER_SECOND]! >= 1000, "never more than 30 within one second");
    }
  });

  test("low power sends at most 15 a second, and the full rate again once it is off", () => {
    let rate = 15;
    const s = setup({ ephPerSecond: () => rate });
    s.socket.start();
    s.connect();
    const times: number[] = [];
    const drive = (ms: number) => {
      const end = s.clock.now() + ms;
      let i = 0;
      while (s.clock.now() < end) {
        s.socket.sendEph({ k: "dragMove", tokenId: "g1", x: 3 + i++ / 100, y: 3 });
        s.runFrames();
        for (const _ of s.last().take("eph")) times.push(s.clock.now());
        s.clock.advance(1000 / 120);
        s.runFrames();
        for (const _ of s.last().take("eph")) times.push(s.clock.now());
      }
    };
    drive(2_000);
    assert.ok(times.length >= 15 * 2 - 3 && times.length <= 15 * 2 + 1, `${times.length} frames in 2 s`);
    for (let i = 15; i < times.length; i++) assert.ok(times[i]! - times[i - 15]! >= 1000, "never more than 15 within one second");
    times.length = 0;
    rate = EPH_PER_SECOND;
    s.clock.advance(1_000);
    drive(1_000);
    assert.ok(times.length >= EPH_PER_SECOND - 3, `${times.length} frames in 1 s at the full rate`);
  });

  test("a preview held still is repeated so receivers keep it, and stops once ended", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.socket.sendEph({ k: "ruler", id: "r1", points: [{ x: 1, y: 1 }] });
    s.runFrames();
    assert.equal(s.last().take("eph").length, 1);
    s.clock.advance(1_000);
    s.runFrames();
    assert.equal(s.last().take("eph").length, 1);
    s.socket.sendEph({ k: "rulerEnd", id: "r1" });
    s.clock.advance(40);
    s.runFrames();
    assert.deepEqual(s.last().take("eph").map((m) => (m.t === "eph" ? m.e.k : null)), ["rulerEnd"]);
    s.clock.advance(5_000);
    s.runFrames();
    assert.equal(s.last().take("eph").length, 0);
  });

  test("nothing is sent before the snapshot", () => {
    const s = setup();
    s.socket.start();
    s.last().open();
    s.socket.sendEph({ k: "ping", x: 1, y: 1 });
    s.runFrames();
    assert.equal(s.last().take("eph").length, 0);
  });
});

describe("an op taken back, from the store to the wire", () => {
  const said = (id: string, text: string) => ({ id, at: new Date().toISOString(), kind: "chat" as const, from: "dm1", text });
  const edit = (id: string, text: string): ClientOp => ({ t: "log.revise", id, kind: "chat", text });
  type Op = Extract<ClientMessage, { t: "op" }>;
  const ops = (socket: FakeSocket) => (socket.take("op") as Op[]).map((m) => ({ n: m.n, op: m.op as { t: string; text?: string } }));
  const names = (sent: ReturnType<typeof ops>) => sent.map((m) => [m.n, m.op.t]);

  /** A DM's page on a room that answers only what it is given. */
  function table() {
    const state = room({ tokens: { g1: token("g1") }, log: [said("1:0", "One"), said("2:0", "Two")] });
    const server = new LocalServer(state, { memberId: "dm1", role: "dm" });
    const s = setup({ state });
    const meet = () => {
      s.last().open();
      const [hello] = s.last().take("hello") as { resumeFrom: number }[];
      s.last().emit(server.hello({ resumeFrom: hello!.resumeFrom }));
    };
    s.socket.start();
    meet();
    return {
      ...s,
      server,
      /** The line dies and another comes up. */
      again: () => {
        s.last().drop(1006);
        s.clock.advance(1_000);
        meet();
      },
      takes: (sent: ReturnType<typeof ops>) => server.batch(sent).forEach((msg) => s.last().emit(msg)),
      texts: () => server.state.log.map((l) => l.text ?? ""),
    };
  }

  const behind: Record<string, ClientOp[]> = {
    "a message, a move and a roll": [{ t: "log.chat", text: "Right behind it" }, { t: "token.move", tokenId: "g1", x: 5, y: 5 }, { t: "dice.roll", tag: randomTag(), to: "all", rolls: [{ formula: "1d20" }] } as ClientOp],
    "another edit": [edit("2:0", "Two, corrected")],
  };
  for (const [what, later] of Object.entries(behind)) {
    test(`on a line that is dead but looks open leaves ${what} behind it to go out after the reconnect, each once, in order and under its own number`, () => {
      const p = table();
      const heard: string[] = [];
      const gone = p.room.dispatch(edit("1:0", "Never"), { quiet: true })!;
      p.room.takeBack(gone);
      const ns = later.map((op) => p.room.dispatch(op, { quiet: true, onAnswer: (a) => heard.push(a) })!);
      assert.deepEqual(names(ops(p.last())), [[gone, "log.revise"], ...ns.map((n, i) => [n, later[i]!.t])], "out on the dead line");
      p.again();
      const expected = [[gone, "none"], ...ns.map((n, i) => [n, later[i]!.t])];
      const sent = ops(p.last());
      assert.deepEqual(names(sent), expected);
      p.clock.advance(OP_ANSWER_MS - 1);
      assert.deepEqual(ops(p.last()), []);
      p.clock.advance(1);
      assert.deepEqual(names(ops(p.last())), expected, "the answer timer runs for them");
      p.takes(sent);
      assert.deepEqual([p.room.store.getState().pending, heard], [[], later.map(() => "taken")]);
      assert.equal(p.texts()[0], "One");
      p.room.dispatch({ t: "log.chat", text: "And on" });
      p.takes(ops(p.last()));
      assert.equal(p.texts().at(-1), "And on");
    });
  }

  test("that the room was too busy for goes empty when it asks again, and what is behind it goes too", () => {
    const p = table();
    const gone = p.room.dispatch(edit("1:0", "Never"), { quiet: true })!;
    const next = p.room.dispatch({ t: "log.chat", text: "Right behind it" })!;
    ops(p.last());
    p.room.takeBack(gone);
    p.last().emit({ t: "retry", n: gone, code: "busy" });
    p.last().emit({ t: "retry", n: next, code: "gap" });
    p.clock.advance(1_000);
    const sent = ops(p.last());
    assert.deepEqual(names(sent), [[gone, "none"], [next, "log.chat"]]);
    p.takes(sent);
    assert.deepEqual([p.room.store.getState().pending, p.texts()], [[], ["One", "Two", "Right behind it"]]);
  });

  test("and a step after a send that fails holds up neither the ops behind it nor their answer timer", (t) => {
    const p = table();
    const errors = t.mock.method(console, "error", () => {});
    p.room.suspend();
    const made = p.room.newId();
    const { rev: _rev, fogExemptAuto: _auto, ...fields } = token(made);
    const ns = [{ t: "token.create", token: fields } as ClientOp, ...behind["a message, a move and a roll"]!].map((op) => p.room.dispatch(op)!);
    p.last().drop(1006);
    p.clock.advance(1_000);
    const broken = p.room.store.getState().pending[0]!.op as { token: { id: string } };
    // Read once more after it went, the op throws.
    p.last().onSend = (data) => {
      if (data.includes(made)) Object.defineProperty(broken, "token", { get: () => assert.fail("read after the send"), configurable: true });
    };
    p.last().open();
    p.last().emit(p.server.hello({ resumeFrom: 1 }));
    assert.deepEqual(names(ops(p.last())).map(([n]) => n), ns);
    assert.equal(errors.mock.callCount(), 1);
    p.last().onSend = null;
    Object.defineProperty(broken, "token", { value: fields, configurable: true, enumerable: true });
    p.clock.advance(OP_ANSWER_MS);
    assert.deepEqual(names(ops(p.last())).map(([n]) => n), ns, "the answer timer runs for them");
  });
});

describe("the outbox's pace (H3-FOG-BURST)", () => {
  const bytesOf = (data: string) => new TextEncoder().encode(data).length;

  /** A fog draft of about `kib` KiB, as a band of a Builder room on a large map is: parts of at most 2,000 cells (MAX_FOG_CELLS) of about 8 bytes each. */
  function fogDraft(k: number, kib: number): ClientOp {
    const cells = Array.from({ length: Math.max(1, Math.round((kib * 1024) / 8)) }, (_, i) => `${i % 40},${Math.floor(i / 40) % 30}`);
    const add = [];
    for (let at = 0; at < cells.length; at += 2_000) add.push({ id: `f${k}.${at}`, mode: "reveal" as const, shape: { kind: "cells" as const, cells: cells.slice(at, at + 2_000) } });
    return { t: "fog.draft", sceneId: "s1", add };
  }

  /** Each socket's frames as the server's own budget reads them, from the moment it opens: a frame it would drop is named. */
  function serverSide(s: ReturnType<typeof setup>) {
    const dropped: string[] = [];
    const frames: { socket: number; at: number; msg: ClientMessage }[] = [];
    const watch = (index: number) => {
      const socket = s.sockets[index]!;
      if (socket.onSend) return;
      const budget = new FrameBudget(() => s.clock.now());
      socket.onSend = (data) => {
        const msg = JSON.parse(data) as ClientMessage;
        frames.push({ socket: index, at: s.clock.now(), msg });
        if (budget.accept(bytesOf(data)) !== "ok") dropped.push(`socket ${index} at ${s.clock.now()} ms: ${msg.t}${msg.t === "op" ? ` ${msg.n}` : ""}, ${bytesOf(data)} bytes`);
      };
    };
    return { dropped, frames, watch: () => s.sockets.forEach((_, i) => watch(i)) };
  }

  test("two Builder rooms' ops at once go as the server's budget refills, each once and in order, the rest waiting as saving, and none waits for the answer timer", () => {
    const s = setup();
    s.socket.start();
    const server = serverSide(s);
    server.watch();
    s.connect();
    // 14 drafts of 60 KiB: 840 KiB, about two rooms' worth on a 200 by 200 scene.
    const ns = Array.from({ length: 14 }, (_, k) => s.room.dispatch(fogDraft(k, 60))!);
    const sentNow = server.frames.filter((f) => f.msg.t === "op").length;
    assert.ok(sentNow > 0 && sentNow < ns.length, `${sentNow} ops went at once`);
    // What waits is still pending, which the room reads as saving (lib/chunkLoad.ts reloadGate).
    assert.equal(s.room.store.getState().pending.length, ns.length);
    const wait = Math.ceil(((14 * 60 * 1024 - SEND_BYTES_BURST) / SEND_BYTES_PER_SEC) * 1000) + 500;
    for (let t = 0; t < wait; t += 50) s.clock.advance(50);
    const ops = server.frames.filter((f) => f.msg.t === "op").map((f) => (f.msg as { n: number }).n);
    assert.deepEqual(ops, ns, "every op once, in order");
    assert.ok(wait < OP_ANSWER_MS, `${wait} ms to send them all`);
    assert.deepEqual(server.dropped, []);
    assert.equal(s.last().closedWith, null);
  });

  test("a ping and a preview go however many frames the ops spent, and a new socket's budget starts full, as the server's does", () => {
    const s = setup();
    s.socket.start();
    const server = serverSide(s);
    server.watch();
    s.connect();
    s.clock.advance(PING_INTERVAL_MS - 10);
    // More small ops than the budget's frames, so the next ones wait on the frame count rather than bytes.
    for (let k = 0; k < 150; k++) s.room.dispatch({ t: "log.chat", text: `line ${k}` });
    assert.ok(s.last().take("op").length < 150, "the ops wait for frames");
    s.socket.sendEph({ k: "laser", x: 1, y: 1, on: true });
    s.runFrames();
    assert.equal(s.last().take("eph").length, 1, "the preview went with ops waiting");
    s.clock.advance(10);
    assert.equal(s.last().take("ping").length, 1, "the heartbeat's ping went with ops waiting");
    s.last().drop(1012);
    s.clock.advance(1);
    server.watch();
    s.connect();
    assert.ok(s.last().take("op").length >= 50, "the new socket sends a burst of the ops at once");
    assert.deepEqual(server.dropped, []);
  });

  test("an op larger than the whole burst goes once the budget is full, and the op after it once the budget has room again", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.room.dispatch(fogDraft(0, 60));
    // Bigger than any op the app sends (the server takes frames of 64 KiB at most), so only this rule moves it.
    const huge = s.room.dispatch(fogDraft(1, 300))!;
    const after = s.room.dispatch({ t: "log.chat", text: "after" })!;
    s.last().take("op");
    s.clock.advance(Math.ceil((60 * 1024 / SEND_BYTES_PER_SEC) * 1000) + 50);
    assert.deepEqual(s.last().take("op").map((m) => (m as { n: number }).n), [huge]);
    // It spent past the budget's floor, so the next op waits for that much to come back.
    s.clock.advance(Math.ceil(((300 - 256) * 1024 / SEND_BYTES_PER_SEC) * 1000) + 50);
    assert.deepEqual(s.last().take("op").map((m) => (m as { n: number }).n), [after]);
  });

  test("random sequences of ops of every size, previews, pings, acks and reconnects: the server never drops a frame, no op goes twice on a socket, and every op lands", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = rng(seed);
      const s = setup();
      s.socket.start();
      const server = serverSide(s);
      let acked = 0;
      let seq = 0;
      let live = -1;
      const open = () => {
        server.watch();
        live = s.sockets.length - 1;
        seq = 0;
        s.last().open();
        s.last().take("hello");
        s.last().emit(s.snapshot("s1", acked));
      };
      server.watch();
      open();
      let k = 0;
      const serve = () => {
        const socket = s.last();
        if (s.sockets.length - 1 !== live || socket.readyState !== 1) return;
        for (const m of socket.take()) {
          if (m.t === "ping") socket.emit({ t: "pong", k: m.k });
          if (m.t !== "op") continue;
          const n = m.n;
          // Answered after a short while, on the socket it came on only.
          s.clock.setTimeout(() => {
            if (socket !== s.last() || socket.readyState !== 1) return;
            acked = Math.max(acked, n);
            socket.emit({ t: "ev", seq: ++seq, changes: [], acks: [n] });
          }, Math.floor(r() * 300));
        }
      };
      for (let step = 0; step < 80; step++) {
        const roll = r();
        // Now and then a gesture's worth at once, as a Builder room is, past the server's burst.
        if (roll < 0.35) for (let i = 1 + Math.floor(r() ** 3 * 24); i > 0; i--) s.room.dispatch(fogDraft(k++, 0.2 + r() * 62));
        else if (roll < 0.5) s.socket.sendEph({ k: "laser", x: r() * 10, y: r() * 10, on: true });
        else if (roll < 0.53 && s.last().readyState === 1) {
          s.last().drop(1012);
          s.clock.advance(1);
          open();
        }
        s.runFrames();
        serve();
        s.clock.advance(Math.floor(r() * 400));
        serve();
      }
      for (let t = 0; t < 60_000; t += 100) {
        s.runFrames();
        serve();
        s.clock.advance(100);
      }
      serve();
      assert.deepEqual(server.dropped, [], `seed ${seed}: the server dropped a frame`);
      for (let i = 0; i < s.sockets.length; i++) {
        const ns = server.frames.filter((f) => f.socket === i && f.msg.t === "op").map((f) => (f.msg as { n: number }).n);
        assert.ok(ns.every((n, j) => j === 0 || n > ns[j - 1]!), `seed ${seed}: socket ${i} sent ${JSON.stringify(ns)}`);
      }
      assert.deepEqual(s.room.store.getState().pending, [], `seed ${seed}: ops still pending`);
      s.socket.dispose();
      s.room.dispose();
    }
  });
});

describe("teardown", () => {
  test("dispose closes the socket and leaves no timers", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    s.room.dispatch({ t: "token.move", tokenId: "g1", x: 5, y: 5 });
    s.socket.dispose();
    s.room.dispose();
    assert.equal(s.sockets[0]!.closedWith, 1000);
    assert.equal(s.env.handlers, null);
    s.clock.advance(600_000);
    assert.equal(s.sockets.length, 1);
    assert.equal(s.clock.pendingTimers, 0);
  });
});

describe("the access signal", () => {
  test("each one counts up, so the DM views showing the player link or the devices ask the server again", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    const version = () => s.room.store.getState().accessVersion;
    assert.equal(version(), 1, "the first snapshot");
    s.last().emit({ t: "access" });
    s.last().emit({ t: "access" });
    assert.equal(version(), 3);
  });

  test("every X-card the server sends counts once, and names no one", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    assert.equal(s.room.store.getState().xcard, undefined);
    s.last().emit({ t: "xcard", at: "2026-10-14T19:42:00.000Z" });
    assert.deepEqual(s.room.store.getState().xcard, { id: 1, at: "2026-10-14T19:42:00.000Z" });
    s.last().emit({ t: "xcard", at: "2026-10-14T19:43:00.000Z" });
    assert.equal(s.room.store.getState().xcard?.id, 2);
  });

  test("a dismissed X-card stays dismissed on this device, and the next card shows again", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    const showing = () => (s.room.store.getState().xcard?.id ?? 0) > (s.room.store.getState().xcardDismissed ?? 0);
    s.last().emit({ t: "xcard", at: "2026-10-14T19:42:00.000Z" });
    assert.equal(showing(), true);
    s.room.ui.dismissXcard(1);
    assert.equal(showing(), false);
    s.room.ui.dismissXcard(0);
    assert.equal(showing(), false, "an older dismissal never brings a card back");
    s.last().emit({ t: "xcard", at: "2026-10-14T19:43:00.000Z" });
    assert.equal(showing(), true);
  });

  test("a signal missed without a snapshot still counts: every snapshot counts as one, the first included", () => {
    const s = setup();
    s.socket.start();
    const version = () => s.room.store.getState().accessVersion;
    assert.equal(version(), 0);
    s.connect();
    // A DM view can fetch the link before the first snapshot, and a password changed meanwhile sends this socket nothing.
    assert.equal(version(), 1, "the first snapshot counts too");
    // The server signals only sockets holding a snapshot, so a password change while this device is offline never reaches it.
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.connect();
    assert.equal(version(), 2);
    // A scene switch goes through a resync, when the socket holds no snapshot either.
    s.socket.switchScene("s2");
    s.last().take("scene");
    s.last().emit({ t: "resync", reason: "scene" });
    s.last().take("hello");
    s.last().emit(s.snapshot("s2"));
    assert.equal(version(), 3);
  });
});

describe("the join requests signal", () => {
  test("each one counts up apart from the access signal, and every snapshot counts as one", () => {
    const s = setup();
    s.socket.start();
    const version = () => s.room.store.getState().joinRequestsVersion;
    assert.equal(version(), 0);
    s.connect();
    assert.equal(version(), 1, "the first snapshot");
    s.last().emit({ t: "joinRequests" });
    s.last().emit({ t: "joinRequests" });
    assert.equal(version(), 3);
    assert.equal(s.room.store.getState().accessVersion, 1, "a request never makes the player link fetch again");
    s.last().emit({ t: "access" });
    assert.equal(version(), 3, "and an access signal never makes the requests list fetch again");
    // A signal missed while offline is covered by the reconnect's snapshot.
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.connect();
    assert.equal(version(), 4);
  });
});

test("history waits for this connection's snapshot, rejects retired socket callbacks, and keeps captured heads on retry", () => {
  const s = setup();
  const head = "00000000-0000-4000-8000-000000000001";
  const history = { t: "history", epoch: "00000000-0000-4000-8000-000000000002", seq: 0, serial: 0, watermark: 0,
    play: { undo: { head: { id: head, label: "moving Bree" }, depth: 1 }, redo: { head: null, depth: 0 } } };
  const emit = (message: unknown) => s.last().onmessage?.({ data: JSON.stringify(message) });
  s.socket.start();
  s.last().open();
  emit(history);
  assert.equal(s.room.store.getState().history?.ready, false);
  s.last().emit(s.snapshot());
  emit(history);
  assert.equal(s.room.store.getState().history?.ready, true);
  s.room.activateHistory("undo");
  const first = s.last().take("op")[0]!;
  assert.equal(first.t, "op");
  if (first.t !== "op") throw new Error("missing op");
  assert.equal((first.op as { head: string }).head, head);
  emit({ ...history, serial: 1, play: { ...history.play, undo: { depth: 1, head: { id: "00000000-0000-4000-8000-000000000009", label: "another step" } } } });
  s.clock.advance(OP_ANSWER_MS);
  assert.deepEqual(s.last().take("op")[0], first, "retry preserves the captured head");
  const oldCallback = s.last().onmessage!;
  s.last().drop(1006);
  s.clock.advance(250);
  s.connect();
  oldCallback({ data: JSON.stringify(history) });
  assert.equal(s.room.store.getState().history?.ready, false);
  s.socket.dispose();
  s.room.dispose();
});


test("every hello requests op details, including scene resync and reconnect", () => {
  for (const viewer of [DM, P1]) {
    const s = setup({ viewer });
    const check = () => {
      const hello = s.last().take("hello");
      assert.equal(hello.length, 1);
      assert.equal(hello[0]?.t === "hello" && hello[0].ackDetails, true);
    };
    s.socket.start();
    s.last().open();
    check();
    s.last().emit(s.snapshot());
    s.last().emit({ t: "resync", reason: "scene" });
    check();
    s.last().emit(s.snapshot());
    s.last().drop(1012);
    s.clock.advance(0);
    s.last().open();
    check();
    s.socket.dispose();
    s.room.dispose();
  }
});

describe("the server's clock across a sleep (D-261031-181)", () => {
  test("a reconnect after this page's clock stood still for 13 hours re-anchors on the clock frame, with no new log line, and a first Apply is accepted", (t) => {
    const warn = t.mock.method(console, "warn", () => undefined);
    const s = setup();
    const stamped = Date.parse("2026-10-31T08:00:00.000Z");
    s.clock.t = stamped;
    s.socket.start();
    s.connect();
    s.last().emit({ t: "ev", seq: 1, changes: [{ key: "log:1:0", value: { id: "1:0", at: new Date(stamped).toISOString(), kind: "event", text: "Torch lit." } }] });
    assert.equal(s.room.store.getState().serverOffset, 0, "the offset is learned from the line");
    // The device sleeps for 13 hours. Its wall clock moves on, its monotonic clock does not, and the socket is gone.
    s.clock.jump(13 * 60 * 60 * 1000);
    s.last().drop(1006);
    s.clock.advance(10_000);
    const server = stamped + 13 * 60 * 60 * 1000 + 10_000;
    s.last().open();
    s.last().take("hello");
    s.last().emit({ t: "clock", at: new Date(server).toISOString() });
    s.last().emit(s.snapshot());
    assert.equal(s.room.store.getState().connection, "open");
    const now = serverTime(s.room.store.getState(), s.clock);
    const id = uuidv7(now);
    const first = applyOp(room({ tokens: { g1: token("g1") } }), { t: "actor.outcome", plan: id, page: { id, expectRevision: 0 }, label: "Fire", targets: [{ target: { tokenId: "g1" }, amount: 3 }] } as never, DM, { seq: 2, at: new Date(server).toISOString() });
    assert.ok(first.ok, first.ok ? "" : first.message);
    assert.equal(now, server, "the reckoning follows the server again");
    // A clock frame the network held up longer reads lower and never lowers the offset.
    s.last().emit({ t: "clock", at: new Date(server - 3_000).toISOString() });
    assert.equal(serverTime(s.room.store.getState(), s.clock), server);
    assert.equal(warn.mock.callCount(), 0, "this build knows the frame");
    s.socket.dispose();
    s.room.dispose();
  });
});

/**
 * A batch that commits while the page's socket waits on its snapshot,
 * after a resync, a delayed snapshot or a hello that waits on a batch: the
 * server sends that socket no `ev`, keeps its refusals and sends them as
 * `refusals` just ahead of the snapshot, whose watermark covers every op
 * of the batch (server/rooms/fanout.ts publishBatch). The real socket and
 * store, over the dev room's server.
 */
describe("refusals kept for a snapshot (RESYNC-REFUSAL-LOST)", () => {
  type Heard = { n: number; answer: OpAnswer; refusal: OpRefusal | undefined; cause: UnknownCause | undefined; ready: boolean; snapshots: number | undefined };

  function table(viewer: Viewer, state: RoomState) {
    const s = setup({ viewer, state });
    const server = new LocalServer(structuredClone(state), viewer, "s1");
    /** The newest socket's hello, answered with the server's snapshot, and the frames given to go just ahead of it. */
    const answerHello = (ahead: ServerMessage[] = [], watermark?: number) => {
      const [hello] = s.last().take("hello");
      assert.ok(hello?.t === "hello", "the page said hello");
      const snapshot = server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" });
      for (const frame of ahead) s.last().emit(frame);
      s.last().emit(watermark === undefined ? snapshot : { ...snapshot, watermark });
      return snapshot;
    };
    /** The ops the page sent, committed in one batch while its socket waits: what the server keeps of the batch's answers, its refusals alone. */
    const commitWhileWaiting = (): ServerMessage[] => {
      const ops = s.last().take("op").flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
      const rejects = server.batch(ops).flatMap((m) => (m.t === "ev" ? (m.rejects ?? []) : []));
      return rejects.length > 0 ? [{ t: "refusals", rejects }] : [];
    };
    s.socket.start();
    s.last().open();
    answerHello();
    const heard: Heard[] = [];
    const listen = (n: () => number, quiet = false) => ({
      quiet,
      onAnswer: (answer: OpAnswer, refusal?: OpRefusal, cause?: UnknownCause) => {
        const now = s.room.store.getState();
        heard.push({ n: n(), answer, refusal, cause, ready: now.confirmedReady === true, snapshots: now.snapshots });
      },
    });
    const toasts = () => s.room.store.getState().toasts.map((t) => t.text);
    return { ...s, server, answerHello, commitWhileWaiting, heard, listen, toasts };
  }

  const move = (tokenId: string, x: number, y: number): ClientOp => ({ t: "token.move", tokenId, x, y });
  const NOT_YOURS = { code: "forbidden" as const, message: "that is not yours", text: refusalText("forbidden", "that is not yours") };

  test("qfu2-1: an op refused while the socket waited says why, in its toast's words, before the snapshot settles the rest as unknown", () => {
    // P1 moves their own token, then one that is not theirs, and the server resyncs the socket before the batch commits.
    const t = table(P1, room({ tokens: { mine: token("mine", { ownerIds: ["p1"] }), g1: token("g1") } }));
    const before = t.room.store.getState().snapshots ?? 0;
    const taken: number = t.room.dispatch(move("mine", 4, 4), t.listen(() => taken))!;
    const refused: number = t.room.dispatch(move("g1", 3, 3), t.listen(() => refused))!;
    t.last().emit({ t: "resync", reason: "scene" });
    const kept = t.commitWhileWaiting();
    assert.deepEqual(kept, [{ t: "refusals", rejects: [{ n: refused, code: "forbidden", message: "that is not yours" }] }]);
    const snapshot = t.answerHello(kept);
    assert.ok(snapshot.watermark >= refused, "the snapshot settles both");
    assert.deepEqual(t.heard, [
      { n: refused, answer: "refused", refusal: NOT_YOURS, cause: undefined, ready: true, snapshots: before + 1 },
      { n: taken, answer: "unknown", refusal: undefined, cause: "snapshot", ready: true, snapshots: before + 1 },
    ]);
    const now = t.room.store.getState();
    assert.deepEqual(now.pending, []);
    assert.ok(now.toasts.some((toast) => toast.text === NOT_YOURS.text && toast.tone === "error"), "the refusal's toast");
    assert.ok(now.refused?.includes(refused));
    assert.equal(now.view?.tokens.g1?.x, token("g1").x, "the view is the snapshot's");
    assert.deepEqual(t.last().take("op"), [], "nothing settled is sent again");
  });

  test("qfu2-2: a kept refusal speaks only for an op this page still waits on, and holds until a snapshot settles it", () => {
    const t = table(P1, room({ tokens: { g1: token("g1") } }));
    // Refusals naming no op of this page say nothing and settle nothing, as an ev's would.
    t.last().emit({ t: "resync", reason: "scene" });
    t.answerHello([{ t: "refusals", rejects: [{ n: 40, code: "forbidden", message: "not here" }] }]);
    assert.deepEqual(t.toasts(), []);
    assert.equal(t.room.store.getState().connection, "open");
    // A quiet op's refusal shows no toast, and its sender still hears why. It comes for a hello whose socket is lost
    // before its snapshot, and the next socket's snapshot settles the op with it.
    const quiet: number = t.room.dispatch(move("g1", 2, 2), t.listen(() => quiet, true))!;
    t.last().emit({ t: "resync", reason: "scene" });
    t.last().take("hello");
    for (const frame of t.commitWhileWaiting()) t.last().emit(frame);
    t.last().drop(1006);
    t.clock.advance(10_000);
    t.last().open();
    t.answerHello();
    assert.deepEqual(t.heard, [{ n: quiet, answer: "refused", refusal: NOT_YOURS, cause: undefined, ready: true, snapshots: t.room.store.getState().snapshots }]);
    assert.deepEqual(t.toasts(), []);
  });

  test("qfu2-3: a builder op kept with a forget refusal asks the forget question once the snapshot is in", () => {
    const t = table(DM, room());
    const paint: ClientOp = { t: "build.paint", sceneId: "s1", terrain: "stone", cells: ["1,0"] };
    const n = t.room.dispatch(paint, { group: "g1" })!;
    t.last().emit({ t: "resync", reason: "scene" });
    t.last().take("op");
    // The dev room's server asks nothing about memory, so the server's forget refusal is written out.
    t.answerHello([{ t: "refusals", rejects: [{ n, code: "forget", message: FORGET_ASK }] }], n);
    const now = t.room.store.getState();
    assert.deepEqual(now.forgetAsk?.asks, [{ n, op: paint, group: "g1" }]);
    assert.deepEqual(now.pending, []);
    assert.ok(!now.toasts.some((toast) => toast.text === FORGET_ASK), "the question is not a toast");
  });
});

describe("floors on the socket (docs/design/design-v1-floors.md 8.2, 10)", () => {
  // Tower's floors, and Keep's: Keep and its upper floor, each named by its main floor.
  const floors = () => {
    const state = tower({ tokens: { g1: token("g1", { sceneId: TOWER }) } });
    state.scenes.keep = scene("keep", { name: "Keep", floor: { of: "keep", level: 0, name: "Hall", height: 10 } });
    state.scenes.keepTop = scene("keepTop", { name: "Keep", floor: { of: "keep", level: 1, name: "Battlements", height: 10 } });
    return state;
  };

  test("a DM's switch to another floor of the scene projected sends no scene message, and a reconnect's hello names the main floor", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    s.socket.switchScene(UPPER);
    assert.deepEqual(s.last().take("scene"), [], "nothing sent");
    assert.deepEqual([s.room.store.getState().sceneId, s.room.store.getState().projectedSceneId], [UPPER, TOWER]);
    assert.equal(s.room.store.getState().sceneLoad.requested, null, "nothing to load");
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.last().open();
    const [hello] = s.last().take("hello");
    assert.equal(hello?.t === "hello" ? hello.sceneId : null, TOWER);
  });

  test("a switch to a floor of another scene asks for its main floor and shows the floor asked once the snapshot lands", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    s.socket.switchScene("keepTop");
    const [asked] = s.last().take("scene");
    assert.equal(asked?.t === "scene" ? asked.sceneId : null, "keep");
    assert.equal(s.room.store.getState().sceneLoad.requested, "keep");
    s.last().emit(s.snapshot("keep"));
    assert.deepEqual([s.room.store.getState().sceneId, s.room.store.getState().projectedSceneId], ["keepTop", "keep"]);
  });

  test("a DM's switch says what it is for once the scene or floor shows, whichever way it takes, and one for the DM alone is no pick of a floor", () => {
    for (const to of [undefined, "floor", ["g1"]] as const) {
      const s = setup({ state: floors() });
      s.socket.start();
      s.connect(TOWER);
      const now = () => s.room.store.getState();
      const aim = to === undefined ? {} : { to };
      s.socket.switchScene(UPPER, to);
      assert.deepEqual(now().floorShift, { n: 1, tokenId: null, byItself: false, ...aim }, "another floor held already");
      // Two presses while one scene is on its way: the latest is the one that opens.
      s.socket.switchScene("s2", to === undefined ? "floor" : undefined);
      s.socket.switchScene("keepTop", to);
      s.last().emit(s.snapshot("s2"));
      assert.equal(now().sceneId, "s2");
      s.last().emit(s.snapshot("keep"));
      assert.deepEqual([now().sceneId, now().opened], ["keepTop", { sceneId: "keepTop", ...aim }], "a floor of another scene");
      s.socket.switchScene("keepTop", to === undefined ? "floor" : undefined);
      assert.deepEqual(now().opened, { sceneId: "keepTop", ...aim }, "one already shown opens nothing");
      s.socket.switchScene(TOWER, to);
      s.last().emit(s.snapshot(TOWER));
      assert.deepEqual([now().sceneId, now().opened], [TOWER, { sceneId: TOWER, ...aim }], "a scene's main floor");
      // A press with no connection waits for the next one.
      s.last().drop(1006);
      s.socket.switchScene(UPPER, to);
      s.clock.advance(10_000);
      s.last().open();
      s.last().emit(s.snapshot(TOWER));
      assert.deepEqual([now().sceneId, now().floorShift], [UPPER, { n: 2, tokenId: null, byItself: false, ...aim }], "offline");
      // The server opens another scene by itself, as where this one is gone.
      s.last().emit(s.snapshot("s2"));
      assert.deepEqual([now().sceneId, now().opened], ["s2", null], "no press");
    }
  });

  test("a scene that another pick has overtaken shows for the DM alone, whatever either was for, and the later one opens for what it was picked for", () => {
    for (const [first, later] of [[undefined, "floor"], ["floor", undefined], ["floor", "floor"], [undefined, ["g1"]]] as const) {
      const s = setup({ state: floors() });
      s.socket.start();
      s.connect(TOWER);
      const opened = () => s.room.store.getState().opened;
      const aim = later === undefined ? {} : { to: later };
      s.socket.switchScene("s2", first);
      s.socket.switchScene("keepTop", later);
      s.last().emit(s.snapshot("s2"));
      assert.deepEqual(opened(), { sceneId: "s2" }, "the scene on the way");
      s.last().emit(s.snapshot("keep"));
      assert.deepEqual(opened(), { sceneId: "keepTop", ...aim }, "the later pick");
      // The scene asked for first is picked again last, so it is the one that opens.
      s.socket.switchScene("s2", first);
      s.socket.switchScene(TOWER, first);
      s.socket.switchScene("s2", later);
      s.last().emit(s.snapshot("s2"));
      assert.deepEqual(opened(), { sceneId: "s2", ...aim }, "picked again");
      // One that is gone, for which the server sends the players' scene.
      s.socket.switchScene("keep", "floor");
      s.last().emit(s.snapshot(TOWER));
      assert.deepEqual(opened(), { sceneId: TOWER }, "in place of one that is gone");
      s.last().emit(s.snapshot("s2"));
      assert.equal(opened(), null, "the server by itself, with nothing picked any more");
    }
  });

  test("a ruler carried over stairs goes out naming its creatures and ends, and shows here and comes back without them (docs/design/design-v1-floors.md phase 3, 4.2)", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    const actions = createRoomActions(s.room, s.socket);
    actions.sendEph({ k: "ruler", id: "r1", points: [{ x: 3, y: 3, tokenId: "g1" }, { x: 8.5, y: 3.5 }], shared: true, walk: true });
    s.runFrames();
    s.last().take();
    const prior = { ft: 35, diag: { h: 0, v: 0 }, walker: { size: "medium" as const }, anchors: ["g1"], ends: ["l1"] };
    s.room.showFloor(UPPER);
    s.clock.advance(40);
    actions.sendEph({ k: "ruler", id: "r1", points: [{ x: 8.5, y: 3.5 }], shared: true, walk: true, prior });
    s.runFrames();
    const out = s.last().take("eph");
    assert.deepEqual(
      out.map((m) => (m.t === "eph" ? [m.sceneId, m.e.k] : null)),
      [
        [TOWER, "rulerEnd"],
        [UPPER, "ruler"],
      ],
    );
    const carried = out[1]?.t === "eph" && out[1].e.k === "ruler" ? out[1].e.prior : undefined;
    assert.deepEqual(carried, prior, "the server is sent the creatures and ends it judges the frame by");
    const me = s.room.store.getState().you!.memberId;
    const local = s.room.store.getState().ephemeralFloors[UPPER]?.rulers[`${me}|r1`];
    assert.deepEqual(local?.prior, { ft: 35, diag: { h: 0, v: 0 }, walker: { size: "medium" } }, "recorded as receivers get it");
    // As the server forwards it, through JSON and the server message schema.
    const forwarded = { ft: 35, diag: { h: 0, v: 0 }, walker: { size: "custom" as const, w: 1, h: 3, squeeze: true as const } };
    s.last().emit({ t: "eph", from: "p1", sceneId: UPPER, e: { k: "ruler", id: "r2", points: [{ x: 8.5, y: 4.5 }], shared: true, walk: true, prior: forwarded } });
    assert.deepEqual(s.room.store.getState().ephemeralFloors[UPPER]?.rulers["p1|r2"]?.prior, forwarded);
    // One that names its creatures or ends never matches the outbound schema, and is dropped whole.
    s.last().emit({ t: "eph", from: "p1", sceneId: UPPER, e: { k: "ruler", id: "r3", points: [{ x: 8.5, y: 4.5 }], shared: true, walk: true, prior: { ...forwarded, anchors: ["g1"], ends: ["l1"] } } } as unknown as ServerMessage);
    assert.equal(s.room.store.getState().ephemeralFloors[UPPER]?.rulers["p1|r3"], undefined);
  });

  test("an event keeps the floor it was made on, though the floor shown changes before it goes out", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    s.socket.sendEph({ k: "ping", x: 1, y: 1 });
    s.room.showFloor(UPPER);
    s.socket.sendEph({ k: "ping", x: 2, y: 2 });
    s.runFrames();
    assert.deepEqual(
      s.last().take("eph").map((m) => (m.t === "eph" ? [m.sceneId, m.e.k === "ping" ? m.e.x : null] : null)),
      [
        [TOWER, 1],
        [UPPER, 2],
      ],
    );
  });

  test("an event the server sends lands on the floor it names", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().emit({ t: "eph", from: "p1", sceneId: UPPER, e: { k: "ping", x: 4, y: 4 } });
    assert.equal(s.room.store.getState().ephemeral.pings.length, 0, "not on the floor shown");
    assert.equal(s.room.store.getState().ephemeralFloors[UPPER]?.pings.length, 1);
  });

  const sent = (s: ReturnType<typeof setup>) => s.last().take("eph").map((m) => (m.t === "eph" ? [m.sceneId, m.e.k] : null));

  test("a ruler, an area or a drag that ends after a floor switch ends on the floor it was drawn on", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    s.socket.sendEph({ k: "ruler", id: "r1", points: [{ x: 1, y: 1 }] });
    s.socket.sendEph({ k: "aoe", id: "a1", shape: "sphere", origin: { x: 2, y: 2, z: 0 }, yaw: 0, size: 20 });
    s.socket.sendEph({ k: "dragStart", tokenId: "g1", x: 3, y: 3 });
    s.runFrames();
    assert.equal(s.last().take("eph").length, 3);
    s.room.showFloor(UPPER);
    s.clock.advance(40);
    s.socket.sendEph({ k: "rulerEnd", id: "r1" });
    s.socket.sendEph({ k: "aoeEnd", id: "a1" });
    s.socket.sendEph({ k: "dragCancel", tokenId: "g1" });
    s.runFrames();
    assert.deepEqual(sent(s), [
      [TOWER, "rulerEnd"],
      [TOWER, "aoeEnd"],
      [TOWER, "dragCancel"],
    ]);
  });

  test("a preview that goes on after a floor switch ends on the old floor first, then goes on and ends on the new one", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    s.socket.sendEph({ k: "ruler", id: "r1", points: [{ x: 1, y: 1 }] });
    s.runFrames();
    s.last().take();
    s.room.showFloor(UPPER);
    s.clock.advance(40);
    s.socket.sendEph({ k: "ruler", id: "r1", points: [{ x: 2, y: 2 }] });
    s.runFrames();
    assert.deepEqual(sent(s), [
      [TOWER, "rulerEnd"],
      [UPPER, "ruler"],
    ]);
    s.clock.advance(2_000);
    s.runFrames();
    assert.deepEqual(sent(s), [[UPPER, "ruler"]], "held still, it is repeated on the new floor only");
    s.socket.sendEph({ k: "rulerEnd", id: "r1" });
    s.clock.advance(40);
    s.runFrames();
    assert.deepEqual(sent(s), [[UPPER, "rulerEnd"]]);
  });

  test("a frame still queued when the floor switches gives way to the old floor's end, which goes first", () => {
    const s = setup({ state: floors() });
    s.socket.start();
    s.connect(TOWER);
    s.last().take();
    s.socket.sendEph({ k: "dragStart", tokenId: "g1", x: 3, y: 3 });
    s.room.showFloor(UPPER);
    s.socket.sendEph({ k: "dragMove", tokenId: "g1", x: 4, y: 3 });
    s.runFrames();
    assert.deepEqual(sent(s), [
      [TOWER, "dragCancel"],
      [UPPER, "dragMove"],
    ]);
  });
});

describe("ids through the socket (docs/design/design-v1-player-limits.md 3.4)", () => {
  test("a time answer dates the next new id, and an ids answer of not held sends the create again under a fresh id", () => {
    const s = setup();
    s.socket.start();
    s.connect();
    const at = Date.UTC(2026, 10, 13, 12);
    s.last().emit({ t: "time", k: 1, at });
    assert.equal(s.room.serverNow(), at);
    const id = uuidv7(s.room.serverNow());
    const { rev: _rev, fogExemptAuto: _auto, ...input } = token(id, { sceneId: "s1", name: "Goblin" });
    s.room.dispatch({ t: "token.create", token: input } as ClientOp);
    assert.equal(s.last().take("op").length, 1);
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.last().open();
    s.last().take("hello");
    // The server settled the create, and its refusal went with the old socket.
    s.last().emit(s.snapshot("s1", 1));
    const [ask] = s.last().take("ids") as Extract<ClientMessage, { t: "ids" }>[];
    assert.deepEqual(ask?.ids, [id]);
    s.last().emit({ t: "ids", k: ask!.k, held: [], notHeld: [id], pending: [] });
    const [again] = s.last().take("op") as Extract<ClientMessage, { t: "op" }>[];
    assert.equal(again?.n, 2);
    assert.notEqual((again!.op as Extract<ClientOp, { t: "token.create" }>).token.id, id);
  });
});

describe("a page of another build than the client the server serves (page frame)", () => {
  const A = "index-AAAAAAAA.js";
  const B = "index-BBBBBBBB.js";
  const C = "index-CCCCCCCC.js";
  const NOTE = "RaccoonVTT was updated. Reloading…";
  after(leaveTab);

  /** A page of the build `own` in a tab that kept `storage`, with the tab's real record (lib/buildReload.ts). */
  function pageIn(storage: ReturnType<typeof memoryStorage>, own: AppBuild, viewer?: Viewer) {
    useStorage(storage);
    useScripts(own.page === null ? "/main.tsx" : `/assets/${own.page}`);
    const build = browserBuildReload();
    const presses = handPresses();
    let reads = 0;
    let reloads = 0;
    const s = setup({
      ...(viewer ? { viewer } : {}),
      buildReload: { ...build, presses, own: { op: own.op, page: build.own.page }, tried: () => (reads++, build.tried()), reload: () => void reloads++ },
    });
    s.socket.start();
    const notes = () => s.room.store.getState().toasts.filter((t) => t.text === NOTE).length;
    return { ...s, presses, notes, reads: () => reads, reloads: () => reloads };
  }

  /** The server's answer to a hello as it orders its frames. One from before `page` names no build of the client, and one from before `build` nothing at all. */
  function answer(s: ReturnType<typeof setup>, server: AppBuild | null): void {
    s.last().take("hello");
    if (server) s.last().emit({ t: "build", opVersion: server.op });
    if (server && server.page !== null) s.last().emit({ t: "page", script: server.page });
    s.last().emit(s.snapshot());
  }
  function openOn(s: ReturnType<typeof setup>, server: AppBuild | null): void {
    s.last().open();
    answer(s, server);
  }
  function reconnectTo(s: ReturnType<typeof setup>, server: AppBuild | null): void {
    s.last().drop(1006);
    s.clock.advance(10_000);
    openOn(s, server);
  }

  test("a deploy at the same op version notes the update and reloads once, and the page it brings stays", () => {
    const storage = memoryStorage();
    const p = pageIn(storage, { op: 10, page: A });
    openOn(p, { op: 10, page: A });
    // Short of the heartbeat that would end a socket no server answers.
    p.clock.advance(20_000);
    assert.deepEqual([p.notes(), p.reloads()], [0, 0], "its own build");
    reconnectTo(p, { op: 10, page: B });
    assert.deepEqual([p.notes(), p.reloads()], [1, 0], "the reload waits for the note");
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
    const next = pageIn(storage, { op: 10, page: B });
    openOn(next, { op: 10, page: B });
    next.clock.advance(20_000);
    assert.deepEqual([next.notes(), next.reloads()], [0, 0]);
  });

  test("a reload that brings the same old page back says nothing more and starts no other, for a higher op version too", () => {
    for (const server of [{ op: 10, page: B }, { op: 11, page: B }]) {
      const storage = memoryStorage();
      const p = pageIn(storage, { op: 10, page: A });
      openOn(p, server);
      p.clock.advance(BUILD_RELOAD_NOTE_MS);
      assert.equal(p.reloads(), 1);
      const cached = pageIn(storage, { op: 10, page: A });
      openOn(cached, server);
      cached.clock.advance(20_000);
      reconnectTo(cached, server);
      cached.clock.advance(20_000);
      assert.deepEqual([cached.notes(), cached.reloads()], [0, 0]);
    }
  });

  test("a server set back and later updated again is followed both ways, though the tab tried that build and its version before", () => {
    const storage = memoryStorage();
    const [old, update] = [{ op: 10, page: A }, { op: 11, page: B }];
    let own: AppBuild = old;
    for (const server of [update, old, update, old]) {
      const p = pageIn(storage, own);
      openOn(p, own);
      reconnectTo(p, server);
      p.clock.advance(BUILD_RELOAD_NOTE_MS);
      assert.equal(p.reloads(), 1, `from ${own.page} to ${server.page}`);
      own = server;
    }
  });

  test("the page asks for its reload once, however long the new page takes and whatever changes on this one meanwhile", () => {
    const storage = memoryStorage();
    const p = pageIn(storage, { op: 10, page: A });
    openOn(p, { op: 10, page: B });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    for (let i = 0; i < 5; i++) {
      p.room.ui.notify(`the game goes on ${i}`);
      p.clock.advance(BUILD_RELOAD_NOTE_MS);
    }
    reconnectTo(p, { op: 10, page: C });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.notes(), p.reloads(), storage.kept.get("raccoon.pageReloadsFor")], [1, 1, B]);
  });

  test("a server that says nothing about its build is never taken for the one before it", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    const form = Symbol("a form");
    p.room.ui.holdReload(form, "typed");
    openOn(p, { op: 11, page: B });
    const told = () => [p.room.store.getState().updateWaiting, p.room.store.getState().serverVersion];
    assert.deepEqual(told(), [true, 11]);
    p.last().drop(1006);
    assert.deepEqual(told(), [true, 11], "the wait stands until another server answers");
    p.clock.advance(10_000);
    openOn(p, null);
    assert.deepEqual(told(), [false, undefined]);
    p.room.ui.holdReload(form, null);
    p.clock.advance(20_000);
    assert.deepEqual([p.notes(), p.reloads()], [0, 0]);
    reconnectTo(p, { op: 11, page: B });
    assert.deepEqual(told(), [true, 11]);
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
  });

  test("a server from before `page`, one with no built client and a page that cannot name its build all go by the op version alone", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    openOn(p, { op: 10, page: null });
    p.clock.advance(20_000);
    assert.equal(p.reloads(), 0);
    reconnectTo(p, { op: 11, page: null });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
    const dev = pageIn(memoryStorage(), { op: 10, page: null });
    openOn(dev, { op: 10, page: B });
    dev.clock.advance(20_000);
    assert.equal(dev.reloads(), 0);
  });

  test("a server set back to one that names no build ends the wait for the one before", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    const form = Symbol("a form");
    p.room.ui.holdReload(form, "typed");
    openOn(p, { op: 10, page: B });
    assert.equal(p.room.store.getState().updateWaiting, true);
    reconnectTo(p, { op: 10, page: null });
    assert.equal(p.room.store.getState().updateWaiting, false);
    p.room.ui.holdReload(form, null);
    p.clock.advance(20_000);
    assert.equal(p.reloads(), 0);
    // Waited for, answered no in between, and wanted again.
    reconnectTo(p, { op: 10, page: B });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
  });

  test("a wait ends as the server goes back to the page's own build, though the page had said no to it before", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    const form = Symbol("a form");
    openOn(p, { op: 10, page: A });
    p.room.ui.holdReload(form, "typed");
    reconnectTo(p, { op: 10, page: B });
    assert.equal(p.room.store.getState().updateWaiting, true);
    reconnectTo(p, { op: 10, page: A });
    assert.equal(p.room.store.getState().updateWaiting, false);
    p.room.ui.holdReload(form, null);
    p.clock.advance(20_000);
    assert.equal(p.reloads(), 0);
  });

  test("something typed, an unanswered change and View as a player each hold it, as they hold one for a higher op version", () => {
    const form = Symbol("a form");
    const holds: [string, (p: ReturnType<typeof pageIn>) => void, (p: ReturnType<typeof pageIn>) => void][] = [
      ["a form", (p) => p.room.ui.holdReload(form, "typed"), (p) => p.room.ui.holdReload(form, null)],
      ["View as a player", (p) => p.room.ui.setViewingAs(true), (p) => p.room.ui.setViewingAs(false)],
      ["a press", (p) => p.presses.press(), (p) => p.presses.lift()],
      ["a change", (p) => void p.room.dispatch({ t: "token.move", tokenId: "g1", x: 5, y: 5 }), (p) => p.last().emit({ t: "ev", seq: 1, changes: [], acks: [1] })],
    ];
    for (const [name, hold, free] of holds) {
      const p = pageIn(memoryStorage(), { op: 10, page: A });
      openOn(p, { op: 10, page: A });
      hold(p);
      p.last().drop(1006);
      p.clock.advance(10_000);
      openOn(p, { op: 10, page: B });
      p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
      assert.deepEqual([p.notes(), p.reloads()], [0, 0], name);
      free(p);
      assert.equal(p.notes(), 1, name);
      p.clock.advance(BUILD_RELOAD_NOTE_MS);
      assert.equal(p.reloads(), 1, name);
    }
  });

  test("a press holds it, then the drop until its move is queued, however long the route search takes and whatever window has the focus, and the move until its answer", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    openOn(p, { op: 10, page: A });
    p.presses.press();
    const drag = p.socket.startDrag("g1", { x: 0, y: 0 }, []);
    p.last().drop(1006);
    p.clock.advance(10_000);
    openOn(p, { op: 10, page: B });
    p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.notes(), p.reloads()], [0, 0], "the token is in hand");
    drag.drop();
    p.presses.lift();
    p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.notes(), p.reloads()], [0, 0], "the route is still searched");
    assert.equal(p.room.store.getState().reloadHeld, null, "the notice of a page that waits says nothing of it");
    p.room.dispatch({ t: "token.move", tokenId: "g1", x: 5, y: 5 });
    drag.end([{ x: 5, y: 5 }]);
    p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.notes(), p.reloads()], [0, 0], "the move waits for its answer");
    p.last().emit({ t: "ev", seq: 1, changes: [], acks: [1] });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.notes(), p.reloads()], [1, 1]);
  });

  test("a drag whose lift the page never heard holds nothing once the press has ended, and its end later counts for nothing", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    openOn(p, { op: 10, page: A });
    p.presses.press();
    const [lost, other] = [p.socket.startDrag("g1", { x: 0, y: 0 }, []), p.socket.startDrag("g1", { x: 0, y: 0 }, [])];
    // The mouse is let go over another app, and the person comes back by keyboard.
    p.presses.lift();
    reconnectTo(p, { op: 10, page: B });
    assert.equal(p.notes(), 1);
    other.drop();
    lost.cancel();
    lost.drop();
    p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 0, "a drop on its way still holds it");
    other.end([null]);
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
  });

  test("two drops hold it until both are over, one put back as well as one that ends with no move", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    openOn(p, { op: 10, page: B });
    const [first, second] = [p.socket.startDrag("g1", { x: 0, y: 0 }, []), p.socket.startDrag("g1", { x: 0, y: 0 }, [])];
    for (const drag of [first, first, second]) drag.drop();
    first.cancel();
    first.cancel();
    p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.notes(), p.reloads()], [1, 0], "the note was up before the drops, and nothing new is said during them");
    second.end([null]);
    p.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(p.reloads(), 0, "the note gets its whole time again");
    p.clock.advance(1);
    assert.equal(p.reloads(), 1);
  });

  test("a press as the note counts down stops that reload, and the note starts over at the lift", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    openOn(p, { op: 10, page: B });
    p.presses.press();
    p.clock.advance(3 * BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 0);
    p.presses.lift();
    p.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(p.reloads(), 0);
    p.clock.advance(1);
    assert.equal(p.reloads(), 1);
  });

  test("a resync while the note shows asks the storage nothing more and reloads for that build all the same", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A });
    openOn(p, { op: 10, page: B });
    p.last().emit({ t: "resync", reason: "a scene switch" });
    answer(p, { op: 10, page: B });
    assert.deepEqual([p.notes(), p.reads()], [1, 1]);
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
  });

  test("a build told while the note for another shows ends that reload, with nothing else changing on the page", () => {
    const storage = memoryStorage();
    const p = pageIn(storage, { op: 10, page: A });
    openOn(p, { op: 10, page: B });
    p.last().emit({ t: "page", script: C });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.reloads(), storage.kept.size], [0, 0]);
    p.room.ui.notify("the room goes on");
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.deepEqual([p.reloads(), storage.kept.get("raccoon.pageReloadsFor")], [1, C]);
  });

  test("a table display reloads for another build as every page does", () => {
    const p = pageIn(memoryStorage(), { op: 10, page: A }, { memberId: "display1", role: "player" });
    openOn(p, { op: 10, page: B });
    p.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(p.reloads(), 1);
  });

  test("random runs of deploys, two servers at once, drops, holds and pages out of a cache reload at most three times for one build, never for one no server runs, nor over a hold", () => {
    const builds: AppBuild[] = [{ op: 10, page: A }, { op: 10, page: B }, { op: 11, page: C }, { op: 9, page: "index-DDDDDDDD.js" }, { op: 10, page: null }];
    const key = (b: AppBuild) => `${b.op} ${b.page}`;
    let total = 0;
    let most = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const pick = () => builds[Math.floor(r() * builds.length)]!;
      const storage = memoryStorage();
      const seen = new Map<string, number>();
      let own = builds[0]!;
      let told: AppBuild | null = own;
      let p = pageIn(storage, own);
      const form = Symbol("a form");
      let held = false;
      for (let step = 0; step < 120; step++) {
        const reloadsBefore = p.reloads();
        if (p.last().readyState !== 1) {
          p.clock.advance(10_000);
          told = r() < 0.1 ? null : pick();
          openOn(p, told);
        } else if (r() < 0.4) {
          p.last().drop(1006);
        }
        if (r() < 0.3) {
          held = !held;
          if (r() < 0.5) p.room.ui.holdReload(form, held ? "typed" : null);
          else if (held) p.presses.press();
          if (!held) {
            p.room.ui.holdReload(form, null);
            p.presses.lift();
          }
        }
        const free: boolean = !held;
        p.clock.advance(Math.floor(r() * 3_000));
        if (p.reloads() === reloadsBefore) continue;
        assert.equal(p.reloads(), reloadsBefore + 1, `seed ${seed}`);
        assert.equal(free, true, `seed ${seed}: reloaded over a hold`);
        assert.ok(told, `seed ${seed}: reloaded for a build no server runs`);
        const count = (seen.get(key(told)) ?? 0) + 1;
        seen.set(key(told), count);
        assert.ok(count <= (told.page === null ? 1 : 3), `seed ${seed}: ${count} reloads for ${key(told)}`);
        most = Math.max(most, count);
        total++;
        // The same old page out of a cache, the build it was for, or another server's.
        const roll = r();
        own = roll < 0.4 ? own : roll < 0.8 ? told : pick();
        held = false;
        p = pageIn(storage, own);
      }
    }
    assert.ok(total > 100 && most === 3, `${total} reloads in all, ${most} at most for one build: the runs met too few`);
  });
});

describe("a page on older code than the server (build frame)", () => {
  /** Opens the socket, takes the hello, sends the server's build, then the snapshot, as the server orders them. */
  function openWith(s: ReturnType<typeof setup>, serverOp: number): void {
    s.last().open();
    s.last().take("hello");
    s.last().emit({ t: "build", opVersion: serverOp });
    s.last().emit(s.snapshot());
  }

  test("a newer server makes the page note the update and reload once, after the note's wait", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    assert.equal(b.reloads.length, 0, "the reload waits for the note");
    assert.ok(s.room.store.getState().toasts.some((t) => t.text === "RaccoonVTT was updated. Reloading…"));
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1);
    assert.equal(b.kept.tried, 11);
  });

  test("the same or an older server never reloads", () => {
    for (const serverOp of [10, 9]) {
      const b = fakeBuild(10);
      const s = setup({ buildReload: b.build });
      s.socket.start();
      openWith(s, serverOp);
      s.clock.advance(60_000);
      assert.equal(b.reloads.length, 0, `server ${serverOp}`);
    }
  });

  test("a page without buildReload never reloads, and every hello carries its version", () => {
    const s = setup();
    s.socket.start();
    s.last().open();
    const [hello] = s.last().take("hello") as Extract<ClientMessage, { t: "hello" }>[];
    assert.equal(hello?.opVersion, OP_VERSION);
    s.last().emit({ t: "build", opVersion: OP_VERSION + 1 });
    s.last().emit(s.snapshot());
    assert.equal(s.conn(), "open", "no buildReload option, so nothing reloads and nothing breaks");
    assert.equal(s.room.store.getState().toasts.length, 0);
  });

  test("a reload that lands on the same old code does not reload again, and a later server version does", () => {
    const kept = { tried: null as number | null | "unknown" };
    const first = fakeBuild(10, kept);
    const s1 = setup({ buildReload: first.build });
    s1.socket.start();
    openWith(s1, 11);
    s1.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(first.reloads.length, 1);
    // The page comes back from a cache with the same code and the same tab record.
    const second = fakeBuild(10, kept);
    const s2 = setup({ buildReload: second.build });
    s2.socket.start();
    openWith(s2, 11);
    s2.clock.advance(60_000);
    assert.equal(second.reloads.length, 0, "the loop guard stops the second reload");
    s2.last().drop(1006);
    s2.clock.advance(10_000);
    openWith(s2, 11);
    s2.clock.advance(60_000);
    assert.equal(second.reloads.length, 0, "a reconnect says the same again and still does not reload");
    s2.last().drop(1006);
    s2.clock.advance(10_000);
    openWith(s2, 12);
    s2.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(second.reloads.length, 1, "a newer deploy is another reason");
  });

  test("a tab that keeps no record never reloads, so it cannot loop", () => {
    const b = fakeBuild(10, { tried: "unknown" });
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(60_000);
    assert.equal(b.reloads.length, 0);
  });

  test("an edit still unanswered when the room opens gets no update note until it is answered", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    const n = s.room.dispatch({ t: "token.move", tokenId: "g1", x: 5, y: 5 })!;
    s.last().open();
    s.last().take("hello");
    s.last().emit({ t: "build", opVersion: 11 });
    s.last().emit(s.snapshot());
    assert.equal(s.room.store.getState().toasts.length, 0);
    s.last().emit({ t: "ev", seq: 1, changes: [], acks: [n] });
    assert.equal(s.room.store.getState().toasts.length, 1, "the answer starts the note");
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1);
  });

  test("queued edits go first: the reload waits until the server has answered them", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    s.last().open();
    s.last().take("hello");
    s.last().emit({ t: "build", opVersion: 11 });
    s.last().emit(s.snapshot());
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    const n = s.room.dispatch({ t: "token.move", tokenId: "g1", x: 5, y: 5 })!;
    s.clock.advance(1);
    assert.equal(b.reloads.length, 0, "an edit queued during the note holds the reload");
    s.last().emit({ t: "ev", seq: 1, changes: [], acks: [n] });
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1, "the answer lets it go");
  });

  test("a tab whose storage reads but keeps nothing never reloads, and says no once, not at every store change", () => {
    const b = fakeBuild(10, { tried: null }, false);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 0, "the write failed, so there would be nothing to stop the next reload");
    s.last().drop(1006);
    s.clock.advance(10_000);
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 0);
    const readsAfter = b.reads.tried;
    for (let i = 0; i < 5; i++) s.room.ui.notify(`unrelated ${i}`);
    assert.equal(b.reads.tried, readsAfter, "a version already answered is not asked of the storage at every store change");
  });

  test("a create still waiting on the room's answer about its ids holds the reload until the answer comes", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    s.connect();
    const id = uuidv7(s.room.serverNow());
    const { rev: _rev, fogExemptAuto: _auto, ...input } = token(id, { sceneId: "s1", name: "Goblin" });
    s.room.dispatch({ t: "token.create", token: input } as ClientOp);
    assert.equal(s.last().take("op").length, 1);
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.last().open();
    s.last().take("hello");
    s.last().emit({ t: "build", opVersion: 11 });
    // The server settled the create and its answer was lost: nothing is pending, and the room is asked about its id.
    s.last().emit(s.snapshot("s1", 1));
    assert.equal(s.room.store.getState().pending.length, 0);
    assert.equal(s.room.store.getState().idsSettling, 1);
    const [ask] = s.last().take("ids") as Extract<ClientMessage, { t: "ids" }>[];
    assert.deepEqual(ask?.ids, [id]);
    s.clock.advance(BUILD_RELOAD_NOTE_MS * 3);
    assert.equal(b.reloads.length, 0, "no reload while the answer is out");
    assert.equal(s.room.store.getState().toasts.some((t) => t.text.startsWith("RaccoonVTT was updated")), false);
    s.last().emit({ t: "ids", k: ask!.k, held: [id], notHeld: [], pending: [] });
    assert.equal(s.room.store.getState().idsSettling, 0);
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1, "the answer lets it go");
  });

  const noted = (s: ReturnType<typeof setup>): number => s.room.store.getState().toasts.filter((t) => t.text === "RaccoonVTT was updated. Reloading…").length;

  test("View as a player holds the reload while it is open, and it runs once, with its note, as the DM leaves the view", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    s.connect();
    s.room.ui.setViewingAs(true);
    // The update restarts the server, so the room's own socket behind the view connects again and hears of it there.
    s.last().drop(1006);
    s.clock.advance(10_000);
    openWith(s, 11);
    // Well past the note, and short of the heartbeat that would end a socket no server answers.
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    s.room.ui.notify("the room goes on behind the view");
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(s.room.store.getState().connection, "open", "nothing but the view holds it");
    assert.equal(b.reloads.length, 0, "no reload while the view is open");
    assert.equal(noted(s), 0, "and no note that promises one");
    s.room.ui.setViewingAs(false);
    assert.equal(noted(s), 1);
    assert.equal(b.reloads.length, 0, "the note shows first, as ever");
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1);
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1, "once");
  });

  test("a view opened during the note stops the reload already counted down, and leaving it starts the note and its wait again", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    s.room.ui.setViewingAs(true);
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 0);
    assert.equal(s.room.store.getState().connection, "open");
    s.room.ui.setViewingAs(false);
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(b.reloads.length, 0);
    s.clock.advance(1);
    assert.equal(b.reloads.length, 1);
  });

  const waiting = (s: ReturnType<typeof setup>) => {
    const { updateWaiting, reloadHeld } = s.room.store.getState();
    return { updateWaiting, reloadHeld };
  };

  for (const what of ["typed", "upload"] as const) {
    test(`a form or an upload that holds the page (${what}) keeps the reload waiting, and it runs once, with its note, when the hold ends`, () => {
      const b = fakeBuild(10);
      const s = setup({ buildReload: b.build });
      const form = Symbol("a form");
      s.socket.start();
      s.room.ui.holdReload(form, what);
      openWith(s, 11);
      s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
      const readsAfter = b.reads.tried;
      for (let i = 0; i < 5; i++) s.room.ui.notify(`the game goes on ${i}`);
      assert.equal(b.reads.tried, readsAfter, "the wait asks the tab's storage once, not at every change");
      assert.equal(s.room.store.getState().connection, "open");
      assert.equal(b.reloads.length, 0);
      assert.equal(noted(s), 0, "no note promises a reload that waits");
      assert.deepEqual(waiting(s), { updateWaiting: true, reloadHeld: what }, "what the lasting notice shows");
      s.room.ui.holdReload(form, null);
      assert.equal(noted(s), 1);
      s.clock.advance(BUILD_RELOAD_NOTE_MS);
      assert.equal(b.reloads.length, 1);
      s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
      assert.equal(b.reloads.length, 1, "once");
    });
  }

  test("two forms each hold for themselves, and something typed is named over an upload", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    const [chat, map] = [Symbol("chat"), Symbol("map")];
    s.socket.start();
    openWith(s, 11);
    s.room.ui.holdReload(map, "upload");
    s.room.ui.holdReload(chat, "typed");
    assert.equal(s.room.store.getState().reloadHeld, "typed");
    s.room.ui.holdReload(chat, null);
    assert.equal(s.room.store.getState().reloadHeld, "upload");
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 0, "the upload still holds it");
    s.room.ui.holdReload(map, null);
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1);
  });

  test("typing begun while the note counts down stops that reload, and the note comes again once it is sent", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    const chat = Symbol("chat");
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    s.room.ui.holdReload(chat, "typed");
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 0);
    s.room.ui.holdReload(chat, null);
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(b.reloads.length, 0);
    s.clock.advance(1);
    assert.equal(b.reloads.length, 1);
  });

  test("a token dragged while the page waits goes back with why, if the newer server refuses it, and the wait goes on", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    s.room.ui.holdReload(Symbol("a form"), "typed");
    openWith(s, 11);
    const at = () => s.room.store.getState().view!.tokens.g1!;
    const from = { x: at().x, y: at().y };
    const n = s.room.dispatch({ t: "token.move", tokenId: "g1", x: from.x + 3, y: from.y })!;
    assert.equal(at().x, from.x + 3, "shown at once, as ever");
    s.last().emit({ t: "ev", seq: 1, changes: [], rejects: [{ n, code: "invalid", message: "this page is too old for that" }] });
    assert.deepEqual({ x: at().x, y: at().y }, from, "back where the room has it");
    const toast = s.room.store.getState().toasts.at(-1)!;
    assert.deepEqual([toast.text, toast.tone], ["Not saved. This page is too old for that.", "error"]);
    assert.deepEqual(waiting(s), { updateWaiting: true, reloadHeld: "typed" });
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 0);
  });

  test("a page that will not reload for the update never says it waits, whatever its forms hold", () => {
    for (const b of [fakeBuild(11), fakeBuild(10, { tried: 11 }), fakeBuild(10, { tried: "unknown" })]) {
      const s = setup({ buildReload: b.build });
      s.socket.start();
      s.room.ui.holdReload(Symbol("a form"), "typed");
      openWith(s, 11);
      assert.equal(s.room.store.getState().updateWaiting, false);
    }
    const none = setup();
    none.socket.start();
    none.room.ui.holdReload(Symbol("a form"), "typed");
    openWith(none, 11);
    assert.equal(none.room.store.getState().updateWaiting, false);
  });

  test("a server put back to the page's own version ends the wait, and a tab that cannot record its reload stops saying it waits", () => {
    const back = fakeBuild(10);
    const s = setup({ buildReload: back.build });
    const form = Symbol("a form");
    s.socket.start();
    s.room.ui.holdReload(form, "typed");
    openWith(s, 11);
    s.last().drop(1006);
    s.clock.advance(10_000);
    openWith(s, 10);
    assert.equal(s.room.store.getState().updateWaiting, false);
    s.room.ui.holdReload(form, null);
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(back.reloads.length, 0);
    const keepsNothing = fakeBuild(10, { tried: null }, false);
    const t = setup({ buildReload: keepsNothing.build });
    t.socket.start();
    openWith(t, 11);
    t.clock.advance(BUILD_RELOAD_NOTE_MS);
    t.room.ui.holdReload(form, "typed");
    assert.equal(t.room.store.getState().updateWaiting, false);
    assert.equal(keepsNothing.reloads.length, 0);
  });

  test("an update put back while the note counts down reloads nothing and records nothing, and the next one reloads after a whole note of its own", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS / 2);
    // The restart closes the socket and asks for a reconnect at once.
    s.last().drop(1012);
    s.clock.advance(1);
    openWith(s, 10);
    s.clock.advance(4 * BUILD_RELOAD_NOTE_MS);
    assert.equal(s.room.store.getState().connection, "open");
    assert.equal(b.reloads.length, 0, "the server runs this page's own version");
    assert.equal(b.kept.tried, null, "and 11 counts as never tried");
    assert.equal(s.room.store.getState().updateWaiting, false);
    s.last().drop(1012);
    s.clock.advance(1);
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS / 2);
    s.last().drop(1012);
    s.clock.advance(1);
    openWith(s, 12);
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(b.reloads.length, 0, "11's note does not run out for 12");
    s.clock.advance(1);
    assert.deepEqual([b.reloads.length, b.kept.tried], [1, 12]);
  });

  test("a connection lost while the note counts down starts the note over, whole, once the room is open again", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS / 2);
    s.last().drop(1012);
    s.clock.advance(1);
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(b.reloads.length, 0, "the first note's time does not run on");
    s.clock.advance(1);
    assert.deepEqual([b.reloads.length, b.kept.tried], [1, 11]);
  });

  test("another version told on the same connection ends the note for the one before, and gets a whole one", () => {
    const b = fakeBuild(10);
    const s = setup({ buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    s.clock.advance(BUILD_RELOAD_NOTE_MS / 2);
    s.last().emit({ t: "build", opVersion: 12 });
    s.room.ui.notify("the room goes on");
    s.clock.advance(BUILD_RELOAD_NOTE_MS - 1);
    assert.equal(b.reloads.length, 0);
    s.clock.advance(1);
    assert.deepEqual([b.reloads.length, b.kept.tried], [1, 12]);
  });

  test("a table display, whose room reads as a player's and has no such view, still reloads", () => {
    const b = fakeBuild(10);
    // As DisplayRoom.tsx makes its store: a member of its own, in the player role.
    const s = setup({ viewer: { memberId: "display1", role: "player" }, buildReload: b.build });
    s.socket.start();
    openWith(s, 11);
    assert.equal(noted(s), 1);
    s.clock.advance(BUILD_RELOAD_NOTE_MS);
    assert.equal(b.reloads.length, 1);
  });

  test("random runs of builds, drops, views as a player, forms and reloads back on old code never reload twice for one server version, nor over an open view or a form with something in it", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const kept = { tried: null as number | null | "unknown" };
      const seen = new Map<number, number>();
      let server = 10;
      let newest = 10;
      /** The version the page was last told, which its reload is for. */
      let told: number | null = 10;
      let s = setup();
      let b = fakeBuild(10, kept);
      let viewing = false;
      let typed = false;
      const form = Symbol("a form");
      const fresh = (): void => {
        b = fakeBuild(10, kept);
        const { reload } = b.build;
        b.build.reload = () => {
          assert.equal(viewing, false, `seed ${seed}: reloaded over an open view`);
          assert.equal(typed, false, `seed ${seed}: reloaded over a form with something in it`);
          assert.equal(kept.tried, told, `seed ${seed}: reloaded for a version the server no longer runs`);
          reload();
        };
        viewing = typed = false;
        s = setup({ buildReload: b.build });
        s.socket.start();
      };
      fresh();
      for (let step = 0; step < 40; step++) {
        const roll = r();
        if (roll < 0.2) server = newest += Math.floor(r() * 2);
        // A deploy put back.
        else if (roll < 0.3) server = 10;
        if (roll < 0.7) {
          if (s.last().readyState !== 1) {
            s.clock.advance(10_000);
            s.last().open();
            s.last().take("hello");
            told = r() < 0.9 ? server : null;
            if (told !== null) s.last().emit({ t: "build", opVersion: told });
            s.last().emit(s.snapshot());
          } else {
            s.last().drop(1006);
          }
        }
        if (r() < 0.3) {
          viewing = !viewing;
          s.room.ui.setViewingAs(viewing);
        }
        if (r() < 0.3) {
          typed = !typed;
          s.room.ui.holdReload(form, typed ? "typed" : null);
        }
        s.clock.advance(Math.floor(r() * 3_000));
        if (b.reloads.length > 0) {
          const count = (seen.get(told!) ?? 0) + 1;
          seen.set(told!, count);
          // The tab comes back with the same old code.
          fresh();
        }
      }
      for (const [version, count] of seen) assert.ok(count <= 1, `seed ${seed}: ${count} reloads for server ${version}`);
    }
  });
});
