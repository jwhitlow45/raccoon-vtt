import { Connection } from "#server/rooms/connection.ts";
import { buildSnapshot, publishBatch } from "#server/rooms/fanout.ts";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { Op, ServerMessage } from "#shared/protocol.ts";
import { createRoomStore, type RoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import { watchTurnOver } from "./turnOver.ts";

/**
 * A room and the pages open on it, for the tests of "Morgan's turn is
 * over." (turnOver.ts). Every state a page holds came to its real store
 * from the real reducer through the server's own snapshot and fan-out, so a
 * line or a row the server keeps from a player is missing here too.
 */

type Snapshot = Extract<ServerMessage, { t: "snapshot" }>;

export class Page {
  readonly who: Viewer;
  readonly room: RoomStore;
  /** Every notice this page was given, in order. */
  notices: string[] = [];
  #conn!: Connection;
  #inbox: ServerMessage[] = [];
  #stop: () => void = () => undefined;

  constructor(who: Viewer) {
    this.who = who;
    this.room = createRoomStore({ roomId: "TURNS000", you: who, clock: new FakeClock(), random: () => 0.5, clientId: `c-${who.memberId}` });
    this.room.setOutbox(new FakeOutbox());
    this.watch();
  }

  get conn(): Connection {
    return this.#conn;
  }

  /** The notices standing on the page now. */
  get standing(): string[] {
    return this.room.store.getState().toasts.map((t) => t.text);
  }

  get acting(): string | null {
    return this.room.store.getState().confirmed?.encounter?.activeEntryId ?? null;
  }

  watch(): void {
    this.#stop = watchTurnOver(this.room.store, {
      notify: (text, tone) => {
        this.notices.push(text);
        this.room.ui.notify(text, tone);
      },
      dismissToast: (id) => this.room.ui.dismissToast(id),
    });
  }

  /** As FightWatch leaves the screen, such as behind the pause screen. */
  unwatch(): void {
    this.#stop();
  }

  /** Opens a socket and takes the room's snapshot, as a first load and a reconnect do. */
  connect(state: RoomState, seq: number): void {
    this.#inbox = [];
    const inbox = this.#inbox;
    const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => inbox.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    this.#conn = new Connection(socket as never, { sessionId: `s-${this.who.memberId}`, roomId: "TURNS000", memberId: this.who.memberId, role: this.who.role }, "203.0.113.4");
    this.#conn.sceneId = state.meta.playerSceneId;
    const { message, held } = buildSnapshot(state, seq, this.#conn, 0);
    this.#conn.held = held;
    this.room.setConnection("open");
    this.room.applySnapshot(structuredClone(message) as Snapshot);
  }

  take(): void {
    for (const msg of this.#inbox.splice(0)) {
      if (msg.t !== "ev") throw new Error(`unexpected ${msg.t}`);
      this.room.applyEv(msg);
    }
  }
}

export class TurnTable {
  readonly table: UndoTable;
  readonly pages: Page[];

  constructor(state: RoomState, pages: readonly Page[]) {
    this.table = new UndoTable(state);
    this.pages = [...pages];
    for (const page of pages) page.connect(state, 0);
  }

  get state(): RoomState {
    return this.table.state;
  }

  /** Runs `steps` as one batch, each answering "ok" or why not, and sends every page what the server would. */
  batch(...steps: ((table: UndoTable) => string)[]): string[] {
    const before = this.table.state;
    const touched = new Set<string>();
    let global = false;
    const answers = steps.map((step) => {
      const answer = step(this.table);
      const { last } = this.table;
      if (last) {
        for (const key of last.applied.touched) touched.add(key);
        global ||= last.applied.global;
      }
      return answer;
    });
    publishBatch({ pub: this.table.seq, before, after: this.table.state, touched: touched as never, global, acks: new Map(), rejects: new Map(), restored: new Map() }, this.pages.map((p) => p.conn), () => undefined);
    for (const page of this.pages) page.take();
    return answers;
  }

  play(who: Viewer, op: Op): string {
    return this.batch((t) => t.play(who, op))[0]!;
  }

  undo(who: Viewer): string {
    return this.batch((t) => t.undo(who))[0]!;
  }

  reconnect(page: Page): void {
    page.connect(this.table.state, this.table.seq);
  }
}
