// The server's request and reply types, which its cookie plugin adds, for the room's own files these pages load.
import type {} from "@fastify/cookie";
import assert from "node:assert/strict";
import type { RoomState, Viewer } from "#shared/model.ts";
import type { Batch } from "#shared/oneRollTestutil.ts";
import { applyChanges, projectState, stableStringify, type ProjectedState } from "#shared/project.ts";
import type { Change, Op, ServerMessage } from "#shared/protocol.ts";
import { Connection } from "../../server/rooms/connection.ts";
import { buildSnapshot, publishBatch } from "../../server/rooms/fanout.ts";
import { LocalServer } from "./localServer.ts";
import { fakeSocket } from "../../server/rooms/socketTesting.ts";

/**
 * Open pages as each of the two fan-outs keeps them: the server's, which
 * hears a room's batches, and the development server's, which hears each op
 * as a batch of its own. `same` compares one with a page opened now.
 */

export const fresh = (state: RoomState, who: Viewer): ProjectedState => projectState(state, who, { sceneId: "s1" });
export const same = (held: ProjectedState, state: RoomState, who: Viewer, at: string) => {
  const now = fresh(state, who);
  if (stableStringify(held) === stableStringify(now)) return;
  assert.deepEqual(held.log, now.log, `${who.memberId}'s log ${at}`);
  assert.deepEqual(held, now, `${who.memberId} ${at}`);
};

/** One member's page on the server's fan-out. */
export class ServerPage {
  readonly who: Viewer;
  readonly conn: Connection;
  held: ProjectedState;
  /** The log keys each batch sent, newest last. */
  sent: string[][] = [];
  #inbox: ServerMessage[] = [];

  /** `previewBy` is the DM whose view as `who` it is. */
  constructor(state: RoomState, who: Viewer, previewBy?: string) {
    this.who = who;
    const socket = fakeSocket((text: string) => this.#inbox.push(JSON.parse(text) as ServerMessage));
    this.conn = new Connection(socket as never, { sessionId: `s-${who.memberId}`, roomId: "FANOUT00", ...(previewBy === undefined ? { memberId: who.memberId, role: who.role } : { memberId: previewBy, role: "dm", previewOf: who.memberId }) }, "203.0.113.4");
    this.conn.sceneId = "s1";
    const { message, held } = buildSnapshot(state, 0, this.conn, 0);
    this.conn.held = held;
    this.held = message.state as ProjectedState;
  }

  take(): void {
    const changes = this.#inbox.splice(0).flatMap((msg): Change[] => (msg.t === "ev" ? msg.changes : []));
    this.sent.push(changes.map((c) => c.key));
    this.held = applyChanges(this.held, changes);
  }
}

export function publish(pages: readonly ServerPage[], batch: Batch): void {
  publishBatch({ pub: 1, ...batch, acks: new Map(), rejects: new Map(), restored: new Map() }, pages.map((p) => p.conn), () => undefined);
  for (const page of pages) page.take();
}

/** One member's page on the development server, which hears each op as a batch of its own. */
export class LocalPage {
  readonly server: LocalServer;
  held: ProjectedState;
  constructor(state: RoomState, who: Viewer) {
    this.server = new LocalServer(state, who, "s1");
    this.held = this.server.hello({ resumeFrom: 1 }).state as ProjectedState;
  }
  hear({ op, who }: { op: Op; who: Viewer }): void {
    const ev = this.server.external(op, who);
    if (ev) this.held = applyChanges(this.held, ev.changes);
  }
}

/** A DM's preview on the development server, which hears each batch of its page's. */
export class LocalView {
  readonly who: Viewer;
  held: ProjectedState;
  constructor(server: LocalServer, who: Viewer) {
    this.who = who;
    const preview = server.openPreview(who.memberId, {
      send: (msg) => {
        if (msg.t === "ev") this.held = applyChanges(this.held, msg.changes);
        // The players went to another scene, and the page asks for a fresh copy.
        if (msg.t === "resync") this.held = preview!.hello()!.state as ProjectedState;
      },
      close: (code) => assert.fail(`${who.memberId}'s view closed with ${code}`),
    });
    assert.ok(preview, `${who.memberId} opens`);
    this.held = preview.hello()!.state as ProjectedState;
  }
}
