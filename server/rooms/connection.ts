import type { WebSocket } from "ws";
import type { EntityKey } from "#shared/keys.ts";
import type { HeldEntry } from "#shared/project.ts";
import type { Viewer } from "#shared/model.ts";
import type { EphEvent, PreviewPace, ServerMessage } from "#shared/protocol.ts";
import { inSortedOrder } from "#shared/sortedJson.ts";
import { EphRate, FrameBudget, OP_RATE, OpRate, TokenBucket, type Clock } from "./budgets.ts";
import { GestureVersions } from "./gestures.ts";

/** Close codes from design section 7.1. */
export const CLOSE = {
  grantRevoked: 4001,
  authFailure: 4003,
  abuse: 4008,
  roomClosed: 4009,
  evicted: 4010,
  tooBusy: 4011,
  restarting: 1012,
  /** A socket whose send buffer stayed full (design 10.4). Not an abuse code: the client reconnects normally. */
  stalled: 1013,
  /**
   * A socket a newer one of its client took the place of, or a hello older
   * than its client's current socket (RoomActor #processHello). A page
   * reconnects from it as from any code it does not know.
   */
  replaced: 4012,
} as const;

export type ClientKey = string;

export function clientKey(sessionId: string, clientId: string): ClientKey {
  return `${sessionId}|${clientId}`;
}

/** The session a client key was made for. The session id is the server's own, so it never holds the separator. */
export function sessionOfKey(key: ClientKey): string {
  return key.slice(0, key.indexOf("|"));
}

/** What a socket sends through the ephemeral channel and may still be showing on other screens. */
export type PreviewKind = "drag" | "ruler" | "aoe";

/**
 * A preview other screens hold from a socket: the scene it was sent for, its
 * last frame and when that came. A group drag's entry is its pressed
 * token's (`id`, `last`) and its members': their ids in roster order and
 * the last point each was shown at, x then y, NaN for one never shown.
 */
export type SentPreview = { kind: PreviewKind; id: string; sceneId: string; last: EphEvent; at: number; members?: { ids: readonly string[]; points: Float64Array } };

export type ConnectionOptions = {
  now?: Clock;
  /** Per-socket ephemeral rate (design 7.6): 100 per second, burst 400, whatever each one's size. */
  ephPerSec?: number;
  ephBurst?: number;
};

let nextId = 1;

/**
 * A message's text for a socket that is not a DM's own: a player's, a
 * table display's or a DM's view as a player. The message's own fields
 * keep the order the server writes them in, and every value they carry
 * lists its keys in sorted order at every depth (shared/sortedJson.ts), so
 * the same values always give the same text, whatever order the room's
 * records were made in. A DM's own socket is sent JSON.stringify's text.
 */
function playerFrame(msg: ServerMessage): string {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(msg)) out[field] = inSortedOrder(value, field);
  return JSON.stringify(out);
}

/**
 * One WebSocket bound to a grant (design 10.2): the session, the member and
 * the role read when the socket was upgraded. The held map (design 7.3) is
 * null until the first snapshot and again after every `resync`, which is
 * also the rule for whether events may be sent on this socket at all.
 */
export class Connection {
  readonly id = nextId++;
  readonly socket: WebSocket;
  readonly sessionId: string;
  readonly roomId: string;
  readonly ip: string;
  /**
   * A table display (docs/design/design-v1-dm-tools.md 3.1). Its role stays
   * `'player'`, the role every projection and routing rule reads, so it
   * receives what a player who owns nothing receives. This flag is read
   * only where a display differs: it sends nothing but `hello` and `ping`,
   * it is left out of `online`, it alone receives `view`, it is sent no
   * focus from before it arrived (RoomActor #catchUp), and its snapshot
   * says `'display'`.
   */
  readonly display: boolean;
  /**
   * The DM who opened this socket to view as a player
   * (docs/design/design-v1-per-player-vision.md 7.4), or as the party or the TV
   * (docs/design/design-v1-audience-previews.md 5), or null. Its `memberId` is
   * then the player's, or one no member has (shared/protocol.ts PREVIEW_IDS),
   * and its role `'player'`, so every projection and routing rule treats it
   * as that player's socket, or as one of nobody on the roster, who owns
   * nothing. It sends nothing but
   * `hello` and `ping`, never takes acknowledgments, is in no presence
   * list, and every message it is sent leaves out whispers its DM is not
   * party to. As it arrives it is sent no focus from before (RoomActor
   * #catchUp).
   */
  readonly previewBy: string | null;
  memberId: string;
  role: Viewer["role"];
  clientId: string | null = null;
  /** Negotiated by hello so an older client's strict event schema still accepts its acknowledgments. */
  ackDetails = false;
  /**
   * The page asked for its member's id key (`hello.sealIds`): its snapshots
   * carry it, its refusals may name ids, and the id gate reads it as keyed
   * (createIds.ts). False for an older page's socket.
   */
  sealIds = false;
  /** A DM's chosen scene. Players follow the room's player scene and ignore this. */
  sceneId: string | null = null;
  held: Map<EntityKey, HeldEntry> | null = null;
  /** `hello` is accepted first, then once after each `resync`. */
  helloAllowed = true;
  /** A hello that is being answered: the socket must not send another before the snapshot. */
  helloPending = false;
  /** How many hellos this socket has sent. The first one is a new request for the snapshot budget's abuse rule. */
  helloCount = 0;
  closed = false;
  /** The code the server closed this socket with, if it did. A table display's session is renewed on close unless it was 4001. */
  closedWith: number | null = null;
  /**
   * The server will close this socket once it is sent the batch it waits
   * on (RoomActor #closeOnPublish). Until then nothing the socket sends is
   * read, as if it had closed, while what the room sends still reaches it.
   */
  closing = false;
  alive = true;
  bytesSent = 0;
  readonly frames: FrameBudget;
  readonly opRate: OpRate;
  /**
   * The asset lookups this socket's ops start before they are queued, at
   * OP_RATE: read and spent as each such op arrives, by its own arrivals
   * alone, so the check never reads how far the queue has got.
   */
  readonly lookupRate: TokenBucket;
  readonly eph: EphRate;
  /**
   * How this socket may send previews (design 7.6), from the preview pool
   * at its hello (budgets.ts PreviewPool): null until then, and for a table
   * display or a preview, which send none. It only ever rises.
   */
  pace: PreviewPace | null = null;
  /** The hello carried `opVersion`, so the page reads `takes` and may send group frames. */
  takesFrames = false;
  /** The op version its page's build writes, as its hello says, or undefined from a build older than the field (olderPage.ts). */
  opVersion: number | undefined = undefined;
  /**
   * A player's page, or a preview, of a build that keeps the pages of the
   * Log it loaded when the server's version changes (actor.ts
   * rereadsLogPages): its first snapshot on this socket goes right behind a
   * pause, which empties them.
   */
  pausesFirst = false;
  /**
   * Gives back this socket's share of the preview pool. Its room calls it as
   * it detaches the socket, once the socket's previews, held frames and
   * rosters are gone, and the socket layer again on the close event.
   */
  releasePreviews: (() => void) | null = null;
  /** The rosters of this socket's group drags (gestures.ts). */
  readonly gestures = new GestureVersions();
  /**
   * Which of this socket's drag entries each token it drags belongs to: the
   * newest that framed it (ephemeral.ts). Only tokens of kept entries.
   */
  readonly dragOwners = new Map<string, string>();
  /** The socket's clock, which its budgets read and its previews are timed by. */
  readonly now: Clock;
  /**
   * Previews other viewers hold from this socket, keyed `kind:id`, a group
   * drag's by its gesture as `drag#g`, with the scene they were sent for,
   * the last frame, by which every batch while a screen holds a preview
   * judges each receiver's again (ephemeral.ts rejudgePreviews), and when it
   * came. Only previews some viewer holds, at most MOST_PREVIEWS_SENT, the
   * one framed least recently first.
   */
  readonly previewsSent = new Map<string, SentPreview>();
  /**
   * Previews this viewer currently shows, keyed `from|kind:id`, each with
   * the id of the socket that sent its current frame. A screen shows one
   * preview per member and id, so of two sockets of one member previewing
   * the same thing only the one that sent the latest frame may cancel it
   * when its own entry goes (review PV3-ASTRA-3). An id rather than the
   * socket, so an entry nothing cleans up never keeps a closed socket
   * reachable (review PV3-ASTRA-4).
   */
  readonly previewsHeld = new Map<string, number>();
  /** Whom the last `presence` frame it was sent listed, so that a player or a table display is not sent one like it again (RoomActor). */
  presenceSaid: string | null = null;
  /** Timers that belong to this socket and die with it. */
  readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    socket: WebSocket,
    grant: { sessionId: string; roomId: string; memberId: string; role: Viewer["role"]; display?: boolean; previewOf?: string },
    ip: string,
    opts: ConnectionOptions = {},
  ) {
    this.socket = socket;
    this.sessionId = grant.sessionId;
    this.roomId = grant.roomId;
    this.previewBy = grant.previewOf === undefined ? null : grant.memberId;
    this.memberId = grant.previewOf ?? grant.memberId;
    this.role = grant.previewOf === undefined ? grant.role : "player";
    this.display = grant.display === true;
    this.ip = ip;
    const now = opts.now ?? Date.now;
    this.now = now;
    this.frames = new FrameBudget(now);
    this.opRate = new OpRate(now);
    this.lookupRate = new TokenBucket(OP_RATE.perSec, OP_RATE.burst, now);
    this.eph = new EphRate(now, { perSec: opts.ephPerSec, burst: opts.ephBurst });
  }

  get viewer(): Viewer {
    return { memberId: this.memberId, role: this.role };
  }

  /**
   * The client the socket speaks for, which acknowledgments and the
   * watermark follow. A preview's is its own and names no client
   * (R2-SEC-6): its DM's device may send the same `clientId` from the same
   * session, and the preview must never take that device's answers.
   */
  get key(): ClientKey | null {
    if (this.previewBy !== null) return this.clientId === null ? null : `preview|${this.id}`;
    return this.clientId === null ? null : clientKey(this.sessionId, this.clientId);
  }

  /** Sends one message, returning its size in UTF-8 bytes as it goes on the wire, or 0 when the socket is gone. */
  send(msg: ServerMessage): number {
    if (this.closed || this.socket.readyState !== this.socket.OPEN) return 0;
    const text = this.role === "dm" ? JSON.stringify(msg) : playerFrame(msg);
    this.socket.send(text);
    const bytes = Buffer.byteLength(text);
    this.bytesSent += bytes;
    return bytes;
  }

  close(code: number, reason = ""): void {
    if (this.closed) return;
    this.closed = true;
    this.closedWith = code;
    this.clearTimers();
    try {
      if (this.socket.readyState === this.socket.OPEN || this.socket.readyState === this.socket.CONNECTING) {
        this.socket.close(code, reason);
      }
    } catch {
      this.socket.terminate();
    }
  }

  terminate(): void {
    if (!this.closed) {
      this.closed = true;
      this.clearTimers();
    }
    this.socket.terminate();
  }

  after(ms: number, fn: () => void): NodeJS.Timeout {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.closed) fn();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  every(ms: number, fn: () => void): NodeJS.Timeout {
    const timer = setInterval(() => {
      if (this.closed) {
        clearInterval(timer);
        this.timers.delete(timer);
        return;
      }
      fn();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  cancel(timer: NodeJS.Timeout): void {
    clearTimeout(timer);
    clearInterval(timer);
    this.timers.delete(timer);
  }

  clearTimers(): void {
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers.clear();
  }
}
