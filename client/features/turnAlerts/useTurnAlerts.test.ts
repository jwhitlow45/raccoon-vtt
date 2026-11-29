import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { projectState } from "#shared/project.ts";
import type { ClientMessage, ServerMessage } from "#shared/protocol.ts";
import { P1, room } from "#shared/testutil.ts";
import { turnMark, type TurnStatus } from "../encounter/logic.ts";
import { createRoomSocket, turnSeenLink, type SocketLike } from "../../state/socket.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock } from "../../state/testing.ts";
import { leaveWaits, syncTurnAlerts } from "./status.ts";
import type { Outcome, RoomPage, TurnAlerts } from "./subscription.ts";
import { isShownMessage, roomPageGuard, TurnSeenPage, type PageVisibility, type SeenTurn } from "./useTurnAlerts.ts";

/*
 * A page's part in turn alerts (docs/design/design-v1-turn-alerts.md 4.1
 * and 4.5 step 4, D-261128-265, 274): what it sends of its own turns and
 * when it closes its room's notification, the socket's rule that a
 * turnSeen goes only after a config read begun after that socket opened
 * said turn alerts are on, and the room page's guard on an Open that waits
 * for the store.
 */

function page(opts: { visible?: boolean; accepts?: boolean } = {}) {
  const sent: SeenTurn[] = [];
  const state = { visible: opts.visible ?? true, accepts: opts.accepts ?? true, closed: 0 };
  const p = new TurnSeenPage({
    send: (turn) => {
      if (!state.accepts) return false;
      sent.push(turn);
      return true;
    },
    visible: () => state.visible,
    close: () => void state.closed++,
  });
  /** The strip's mark for round `round` with `entry` acting, the player's or not. */
  const at = (round: number, entry: string, status: TurnStatus) => p.mark(turnMark({ round, activeEntryId: entry }, status), { round, entry });
  return { p, sent, state, at };
}

describe("what a page sends of its own turns", () => {
  test("its own turn notice fires while visible: one turnSeen naming the round and the row", () => {
    const s = page();
    s.at(1, "goblin", "none");
    s.at(1, "bree", "yours");
    s.at(1, "bree", "yours");
    assert.deepEqual(s.sent, [{ round: 1, entry: "bree" }]);
  });

  test("the first look after the page opens on the player's turn mutes it too", () => {
    const s = page();
    s.at(3, "bree", "yours");
    assert.deepEqual(s.sent, [{ round: 3, entry: "bree" }]);
  });

  test("hidden, nothing goes until the page shows during that turn, and once only", () => {
    const s = page({ visible: false });
    s.at(1, "bree", "yours");
    assert.deepEqual(s.sent, []);
    s.state.visible = true;
    s.p.shown();
    s.p.shown();
    assert.deepEqual(s.sent, [{ round: 1, entry: "bree" }]);
  });

  test("shown on another's turn sends nothing", () => {
    const s = page({ visible: false });
    s.at(1, "bree", "yours");
    s.at(1, "goblin", "none");
    s.state.visible = true;
    s.p.shown();
    assert.deepEqual(s.sent, []);
  });

  test("Next, Next and Previous back to the player, visible throughout, send it twice (D-261128-274)", () => {
    const s = page();
    s.at(1, "goblin", "none");
    s.at(1, "bree", "yours");
    s.at(1, "cara", "none");
    s.at(1, "bree", "yours");
    assert.deepEqual(s.sent, [
      { round: 1, entry: "bree" },
      { round: 1, entry: "bree" },
    ]);
  });

  test("hidden through Next and Previous back to the player, the page names the turn again when it shows, as the server began a new one", () => {
    const s = page();
    s.at(1, "bree", "yours");
    s.state.visible = false;
    s.at(1, "cara", "none");
    s.at(1, "bree", "yours");
    s.state.visible = true;
    s.p.shown();
    assert.deepEqual(s.sent, [
      { round: 1, entry: "bree" },
      { round: 1, entry: "bree" },
    ]);
  });

  test("the round wrapping back to the player's row is a new turn", () => {
    const s = page();
    s.at(1, "bree", "yours");
    s.at(1, "goblin", "none");
    s.at(2, "bree", "yours");
    assert.deepEqual(s.sent, [
      { round: 1, entry: "bree" },
      { round: 2, entry: "bree" },
    ]);
  });

  test("a character then its companion, one owner's rows in a row, send for each", () => {
    const s = page();
    s.at(1, "bree", "yours");
    s.at(1, "wolf", "yours");
    assert.deepEqual(s.sent.map((t) => t.entry), ["bree", "wolf"]);
  });

  test("a blackout lifted on the player's turn fires the notice again, and it is said again", () => {
    const s = page();
    s.at(1, "bree", "yours");
    s.at(1, "bree", "none");
    s.at(1, "bree", "yours");
    assert.equal(s.sent.length, 2);
  });

  test("a turnSeen the socket dropped is not remembered, so the page's next showing names the turn", () => {
    const s = page({ accepts: false });
    s.at(1, "bree", "yours");
    assert.deepEqual(s.sent, []);
    s.state.accepts = true;
    s.p.shown();
    assert.deepEqual(s.sent, [{ round: 1, entry: "bree" }]);
  });

  test("a socket come to send names the visible page's own turn its socket dropped, once, and nothing else (TURNALERTB-OPUS-05)", () => {
    const s = page({ accepts: false });
    s.at(1, "bree", "yours");
    assert.deepEqual(s.sent, [], "the read was out, so the notice's turnSeen was dropped");
    s.state.accepts = true;
    s.p.sendable();
    s.p.sendable();
    assert.deepEqual(s.sent, [{ round: 1, entry: "bree" }], "named once");
    s.at(1, "goblin", "none");
    s.p.sendable();
    assert.equal(s.sent.length, 1, "another's turn is not named");
  });

  test("a socket come to send names nothing for a hidden page, nor a turn already named", () => {
    const hidden = page({ visible: false });
    hidden.at(1, "bree", "yours");
    hidden.p.sendable();
    assert.deepEqual(hidden.sent, [], "hidden: the alert still goes");
    const named = page();
    named.at(1, "bree", "yours");
    named.p.sendable();
    assert.deepEqual(named.sent, [{ round: 1, entry: "bree" }]);
  });

  test("the notification closes when the page shows and when the turn leaves the player, never on another's turn changing", () => {
    const s = page();
    s.at(1, "goblin", "none");
    s.at(1, "orc", "none");
    assert.equal(s.state.closed, 0);
    s.at(1, "bree", "yours");
    s.at(1, "cara", "none");
    assert.equal(s.state.closed, 1, "the turn left the player");
    s.p.shown();
    assert.equal(s.state.closed, 2);
  });
});

test("the worker's word is read for this room only", () => {
  assert.equal(isShownMessage({ t: "turnAlertShown", room: "K7QH1MX0" }, "K7QH1MX0"), true);
  assert.equal(isShownMessage({ t: "turnAlertShown", room: "AAAABBBB" }, "K7QH1MX0"), false);
  assert.equal(isShownMessage({ t: "other", room: "K7QH1MX0" }, "K7QH1MX0"), false);
  assert.equal(isShownMessage(null, "K7QH1MX0"), false);
  assert.equal(isShownMessage("turnAlertShown", "K7QH1MX0"), false);
});

// ---------------------------------------------------------------- the socket's rule

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  sent: ClientMessage[] = [];
  send(data: string): void {
    if (this.readyState !== 1) throw new Error("not open");
    this.sent.push(JSON.parse(data) as ClientMessage);
  }
  close(): void {
    this.readyState = 3;
  }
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
}

/** A read the test answers by hand, one per socket open. */
type Read = { resolve(on: boolean): void; reject(): void };

function socketSetup() {
  const clock = new FakeClock();
  const sockets: FakeSocket[] = [];
  const store = createRoomStore({ roomId: "R1", you: P1, clock, random: () => 0.5, clientId: "c1" });
  const socket = createRoomSocket({
    url: "ws://test/ws?room=R1",
    room: store,
    clock,
    random: () => 0.5,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    frame: () => undefined,
  });
  const reads: Read[] = [];
  const check = () =>
    new Promise<boolean>((resolve, reject) => {
      reads.push({ resolve, reject: () => reject(new Error("config read failed")) });
    });
  const last = () => sockets.at(-1)!;
  const connect = () => {
    last().open();
    last().emit({ t: "snapshot", seq: 0, state: projectState(room(), P1, { sceneId: "s1" }), you: { ...P1, sceneId: "s1" }, watermark: 0 });
  };
  const link = turnSeenLink(store.store)!;
  const seen = () => last().sent.filter((m) => m.t === "turnSeen");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** Each time the socket told the page it came to send. */
  const told = { n: 0 };
  const ready = () => void told.n++;
  return { clock, socket, store, reads, check, ready, told, last, connect, link, seen, settle };
}

describe("a socket's turnSeen waits for its own config read (D-261128-265)", () => {
  test("nothing goes while the read is out, and the frame goes once it says on", async () => {
    const s = socketSetup();
    s.socket.start();
    s.link.gate(s.check, s.ready);
    s.connect();
    assert.equal(s.reads.length, 1, "the read begins as the socket opens");
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false, "pending: dropped, not queued");
    s.reads[0]!.resolve(true);
    await s.settle();
    assert.equal(s.link.send({ round: 2, entry: "e2" }), true);
    assert.deepEqual(s.seen(), [{ t: "turnSeen", round: 2, entry: "e2" }]);
    s.socket.dispose();
  });

  test("a read that fails or says off lets nothing go, and is never taken as on", async () => {
    for (const answer of ["fail", "off"] as const) {
      const s = socketSetup();
      s.socket.start();
      s.link.gate(s.check, s.ready);
      s.connect();
      if (answer === "fail") s.reads[0]!.reject();
      else s.reads[0]!.resolve(false);
      await s.settle();
      assert.equal(s.link.send({ round: 1, entry: "e1" }), false, answer);
      assert.deepEqual(s.seen(), []);
      s.socket.dispose();
    }
  });

  test("a reconnect starts over: the old socket's yes never carries, and a late answer for it lets nothing go on the new one", async () => {
    const s = socketSetup();
    s.socket.start();
    s.link.gate(s.check, s.ready);
    s.connect();
    s.reads[0]!.resolve(true);
    await s.settle();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), true);
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.connect();
    assert.equal(s.reads.length, 2, "a read for the new socket, begun after it opened");
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false, "the new socket's read is out");
    s.reads[1]!.reject();
    await s.settle();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false, "after a reconnect to a server whose read failed");
    assert.deepEqual(s.seen(), []);
    s.socket.dispose();
  });

  test("a yes that lands after its socket closed lets nothing go on the next", async () => {
    const s = socketSetup();
    s.socket.start();
    s.link.gate(s.check, s.ready);
    s.connect();
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.connect();
    s.reads[0]!.resolve(true);
    await s.settle();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false);
    s.reads[1]!.resolve(true);
    await s.settle();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), true);
    s.socket.dispose();
  });

  test("a gate set on an open socket begins its read then, and nothing goes before the snapshot or without a gate", async () => {
    const s = socketSetup();
    s.socket.start();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false, "no gate");
    s.last().open();
    s.link.gate(s.check, s.ready);
    assert.equal(s.reads.length, 1, "read at once for the open socket");
    s.reads[0]!.resolve(true);
    await s.settle();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false, "no snapshot yet");
    s.last().emit({ t: "snapshot", seq: 0, state: projectState(room(), P1, { sceneId: "s1" }), you: { ...P1, sceneId: "s1" }, watermark: 0 });
    assert.equal(s.link.send({ round: 1, entry: "e1" }), true);
    s.socket.dispose();
  });

  test("the page hears when a socket comes to send: its own read says on after its snapshot, or its snapshot comes after the yes (TURNALERTB-OPUS-05)", async () => {
    const s = socketSetup();
    s.socket.start();
    s.link.gate(s.check, s.ready);
    s.connect();
    assert.equal(s.told.n, 0, "the read is out");
    s.reads[0]!.resolve(true);
    await s.settle();
    assert.equal(s.told.n, 1, "the yes after the snapshot");
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.last().open();
    s.reads[1]!.resolve(true);
    await s.settle();
    assert.equal(s.told.n, 1, "a yes before the snapshot: the socket cannot send yet");
    s.last().emit({ t: "snapshot", seq: 0, state: projectState(room(), P1, { sceneId: "s1" }), you: { ...P1, sceneId: "s1" }, watermark: 0 });
    assert.equal(s.told.n, 2, "the snapshot after the yes");
    s.socket.dispose();
  });

  test("the page hears nothing of a read that says off or fails, of a socket gone, or of a gate taken away", async () => {
    const s = socketSetup();
    s.socket.start();
    const undo = s.link.gate(s.check, s.ready);
    s.connect();
    s.reads[0]!.resolve(false);
    await s.settle();
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.connect();
    s.reads[1]!.reject();
    await s.settle();
    s.last().drop(1006);
    s.clock.advance(10_000);
    s.connect();
    s.last().drop(1006);
    s.reads[2]!.resolve(true);
    await s.settle();
    s.clock.advance(10_000);
    s.connect();
    undo();
    s.reads[3]!.resolve(true);
    await s.settle();
    assert.equal(s.told.n, 0);
    s.socket.dispose();
  });

  test("taking the gate away stops turnSeen", async () => {
    const s = socketSetup();
    s.socket.start();
    const undo = s.link.gate(s.check, s.ready);
    s.connect();
    s.reads[0]!.resolve(true);
    await s.settle();
    undo();
    assert.equal(s.link.send({ round: 1, entry: "e1" }), false);
    s.socket.dispose();
    assert.equal(turnSeenLink(s.store.store), null, "a disposed socket leaves no link");
  });
});

// ---------------------------------------------------------------- an Open that waits for the store

/** A document whose visibility the test sets, counting the listeners it holds. */
class FakeDocument extends EventTarget implements PageVisibility {
  visibilityState: DocumentVisibilityState;
  listening = 0;
  constructor(state: DocumentVisibilityState) {
    super();
    this.visibilityState = state;
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    this.listening++;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
    this.listening--;
    super.removeEventListener(...args);
  }
  set(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

/**
 * A controller whose store opens when the test says, and whose sync writes
 * the room's Open at readiness as subscription.ts does: only while the
 * page shows the room, once the page is visible.
 */
function waitingStore() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const written: string[] = [];
  const sync = async (roomId: string, page?: RoomPage): Promise<Outcome> => {
    await opened;
    if (!page?.shown()) return { kind: "synced" };
    await page.visible();
    if (page.shown()) written.push(roomId);
    return { kind: "synced" };
  };
  const unused = async (): Promise<Outcome> => ({ kind: "synced" });
  const c: TurnAlerts = { sync, turnOn: unused, turnOff: unused, dropIfOff: unused, reconcile: unused, forget: async () => "saved", storage: () => "loading", watchStorage: () => () => {}, waiting: () => ({ rooms: [], readable: true }), watchWaiting: () => () => {} };
  return { c, written, open: () => open() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a room open's Open that waits for the store (TURNALERTB-SOL-14)", () => {
  test("a page that went elsewhere before the store opened writes nothing, and the room it shows now is written", async () => {
    const doc = new FakeDocument("visible");
    const k = waitingStore();
    const left = roomPageGuard(doc);
    const leftSync = syncTurnAlerts("R1", left, k.c);
    left.close();
    const next = roomPageGuard(doc);
    const nextSync = syncTurnAlerts("R2", next, k.c);
    k.open();
    await Promise.all([leftSync, nextSync]);
    assert.equal(left.shown(), false);
    assert.equal(next.shown(), true);
    assert.deepEqual(k.written, ["R2"]);
  });

  test("a hidden page's Open waits for the page to show, and a closed page's never comes", async () => {
    const doc = new FakeDocument("hidden");
    const k = waitingStore();
    const page = roomPageGuard(doc);
    const done = syncTurnAlerts("R1", page, k.c);
    k.open();
    await settle();
    assert.deepEqual(k.written, [], "hidden: nothing yet");
    doc.set("hidden");
    await settle();
    assert.deepEqual(k.written, [], "another hidden change is not visible");
    doc.set("visible");
    await done;
    assert.deepEqual(k.written, ["R1"]);
    assert.equal(doc.listening, 0, "no listener left");

    const hidden = new FakeDocument("hidden");
    const gone = roomPageGuard(hidden);
    const waits = syncTurnAlerts("R3", gone, k.c);
    await settle();
    gone.close();
    hidden.set("visible");
    let ended = false;
    void waits.then(() => (ended = true));
    await settle();
    assert.equal(ended, false, "a closed page's wait for visible never ends");
    assert.deepEqual(k.written, ["R1"]);
    assert.equal(hidden.listening, 0, "closing let go of its listener");
  });

  test("visible resolves at once on a visible page, and never once the page is closed", async () => {
    const doc = new FakeDocument("visible");
    const page = roomPageGuard(doc);
    let now = false;
    void page.visible().then(() => (now = true));
    await settle();
    assert.equal(now, true);
    page.close();
    let after = false;
    void page.visible().then(() => (after = true));
    await settle();
    assert.equal(after, false);
    assert.equal(doc.listening, 0);
  });
});

test("Home's Leave notice counts waits that cannot be read as possibly pending (TURNALERTB-SOL-17)", () => {
  assert.equal(leaveWaits({ waiting: () => ({ rooms: [], readable: false }) }), true, "unreadable may hold another tab's");
  assert.equal(leaveWaits({ waiting: () => ({ rooms: ["ROOM0001"], readable: true }) }), true);
  assert.equal(leaveWaits({ waiting: () => ({ rooms: [], readable: true }) }), false);
});
