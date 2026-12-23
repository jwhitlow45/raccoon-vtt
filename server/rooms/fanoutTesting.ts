import type { RoomState, Viewer } from "#shared/model.ts";
import type { Op, ServerMessage } from "#shared/protocol.ts";
import { Connection } from "./connection.ts";
import { buildSnapshot, publishBatch } from "./fanout.ts";
import { UndoTable } from "./undoTesting.ts";

/**
 * A room and the pages open on it, for client tests of what a page makes of
 * the server's messages (turnOver.test.ts, turnOver.prop.test.ts). Every
 * page gets the server's own snapshot and fan-out, so a line or a row the
 * server keeps from a player is missing there too. Nothing here runs in the
 * app.
 */

export type SnapshotMessage = Extract<ServerMessage, { t: "snapshot" }>;
export type EvMessage = Extract<ServerMessage, { t: "ev" }>;

/** What a page does with the server's messages. */
export interface FedPage {
  readonly who: Viewer;
  /** A first load's snapshot, and a reconnect's. */
  snapshot(message: SnapshotMessage): void;
  ev(message: EvMessage): void;
}

const ROOM = "FANOUT00";

export class FanoutTable {
  readonly table: UndoTable;
  readonly #feeds = new Map<FedPage, { conn: Connection; inbox: ServerMessage[] }>();

  constructor(state: RoomState, pages: readonly FedPage[]) {
    this.table = new UndoTable(state);
    for (const page of pages) this.connect(page);
  }

  get state(): RoomState {
    return this.table.state;
  }

  /** Opens a socket for the page and gives it the room's snapshot, as a first load and a reconnect do. */
  connect(page: FedPage): void {
    const { who } = page;
    const { state, seq } = this.table;
    const inbox: ServerMessage[] = [];
    const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => inbox.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    const conn = new Connection(socket as never, { sessionId: `s-${who.memberId}`, roomId: ROOM, memberId: who.memberId, role: who.role }, "203.0.113.4");
    conn.sceneId = state.meta.playerSceneId;
    const { message, held } = buildSnapshot(state, seq, conn, 0);
    conn.held = held;
    this.#feeds.set(page, { conn, inbox });
    page.snapshot(structuredClone(message) as SnapshotMessage);
  }

  /** Closes the page's socket, as a page that sleeps or is left does: it hears nothing until it connects again. */
  disconnect(page: FedPage): void {
    this.#feeds.delete(page);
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
    publishBatch({ pub: this.table.seq, before, after: this.table.state, touched: touched as never, global, acks: new Map(), rejects: new Map(), restored: new Map() }, [...this.#feeds.values()].map((f) => f.conn), () => undefined);
    for (const [page, { inbox }] of this.#feeds)
      for (const msg of inbox.splice(0)) {
        if (msg.t !== "ev") throw new Error(`unexpected ${msg.t}`);
        page.ev(msg);
      }
    return answers;
  }

  play(who: Viewer, op: Op): string {
    return this.batch((t) => t.play(who, op))[0]!;
  }

  undo(who: Viewer): string {
    return this.batch((t) => t.undo(who))[0]!;
  }
}
