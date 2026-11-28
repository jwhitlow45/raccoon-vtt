import { Agent, type Dispatcher } from "undici";
import { pushEndpointProblem } from "#shared/pushServices.ts";
import type { StillWanted, TurnAlert, TurnAlertSink } from "./types.ts";
import type { LiveRow, Revision, RowOutcome, TurnAlertRows } from "./store.ts";
import { VapidSigner, type VapidKeys } from "./vapid.ts";
import { encryptPush, pushHeaders, sendPush, topicOf, turnPayload, type PushAnswer } from "./webPush.ts";

/**
 * The push sender (docs/design/design-v1-turn-alerts.md 4.6): the rooms'
 * turn watches hand it alerts, and it sends each to the member's devices.
 *
 * A late "Your turn" misleads more than none, so nothing here waits for
 * long. An alert is dropped once its deadline passes, once its room no
 * longer wants it (`still()`), and when the queue is full. Right before each
 * dispatch and its one retry, it rechecks both, then reads the member's
 * rows afresh, so a Next, a page that showed the turn, an unload, a kick or
 * a password change while the alert waits all stop it.
 *
 * Each row's limits, its key fingerprint and its own back-off are checked
 * at that moment too, and a row they rule out gets no request. A 401 or 403
 * backs off only its own row (D-261128-271), since anyone who can join a
 * room can store a subscription bound to another server's key. Only a row
 * that already succeeded under the current key can tell the server its own
 * token is wrong, so only such a row's refusal backs off its whole push
 * host (D-261128-273, 282).
 *
 * Logs name the room, the push service's host and the status, never an
 * endpoint, a key or a payload.
 */

export type SenderLog = { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };

/** One request to a push service, which the tests replace. `url` is where it goes, the endpoint's own unless the fake push service stands in. */
export type PushTransport = (url: string, headers: Record<string, string>, body: Buffer, stop: AbortSignal) => Promise<PushAnswer>;

export type Timers = { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };

export type SenderLimits = {
  /** Alerts waiting, past which the oldest is dropped. */
  queue: number;
  /** Alerts sent at once. */
  concurrency: number;
  /** One request's budget. */
  timeoutMs: number;
  /** The wait before the one retry of a 5xx or a request that failed. */
  retryMs: number;
  /** A row's pushes: at most one in this time, and `rowPerHour` an hour. */
  rowGapMs: number;
  rowPerHour: number;
  /** A room's pushes an hour. */
  roomPerHour: number;
  /** A 429 with no Retry-After skips its host this long, and a Retry-After is held to `retryAfterMaxS`. */
  retryAfterDefaultS: number;
  retryAfterMaxS: number;
  /** A proven row's 401 or 403 backs its host off this long, doubling while it repeats, to `hostDenialMaxMs`. */
  hostDenialMs: number;
  hostDenialMaxMs: number;
  /** One warning per host in this time for a 401 or 403. */
  warnEveryMs: number;
  /** The rows' sweep (D-261128-235). */
  sweepMs: number;
};

export const SENDER_LIMITS: SenderLimits = {
  queue: 200,
  concurrency: 4,
  timeoutMs: 10_000,
  retryMs: 5_000,
  rowGapMs: 15_000,
  rowPerHour: 40,
  roomPerHour: 300,
  retryAfterDefaultS: 60,
  retryAfterMaxS: 24 * 3600,
  hostDenialMs: 15 * 60_000,
  hostDenialMaxMs: 60 * 60_000,
  warnEveryMs: 60 * 60_000,
  sweepMs: 60 * 60_000,
};

export type TurnAlertSenderOptions = {
  rows: TurnAlertRows;
  keys: VapidKeys;
  /** The VAPID `sub`: the server's public origin. */
  subject: string;
  /** The strict egress port, read at each send (server/assets/egress.ts). */
  dispatcher: () => Dispatcher;
  /** The tests' fake push service (config TURN_ALERTS_FAKE_PUSH): every push goes to this origin, keeping its endpoint's path. */
  fakeOrigin?: string;
  log: SenderLog;
  now?: () => number;
  timers?: Timers;
  transport?: PushTransport;
  limits?: Partial<SenderLimits>;
};

type Job = { alert: TurnAlert; still: StillWanted; payload: Buffer; retry: ReadonlySet<string> | null };

const HOUR = 3_600_000;

const REAL_TIMERS: Timers = {
  set(fn, ms) {
    const t = setTimeout(fn, ms);
    t.unref();
    return t;
  },
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout);
  },
};

function revisionKey(r: Revision): string {
  return `${r.sessionId}|${r.roomId}|${r.endpointHash.toString("hex")}|${r.vapidKey.toString("hex")}`;
}

/** The sends of the last hour, oldest first, pruned in place. */
function recent(times: number[] | undefined, now: number): number[] {
  if (!times) return [];
  while (times.length > 0 && times[0]! <= now - HOUR) times.shift();
  return times;
}

export class TurnAlertSender implements TurnAlertSink {
  readonly #rows: TurnAlertRows;
  readonly #keys: VapidKeys;
  readonly #signer: VapidSigner;
  readonly #log: SenderLog;
  readonly #now: () => number;
  readonly #timers: Timers;
  readonly #limits: SenderLimits;
  readonly #transport: PushTransport;
  readonly #fakeAgent: Agent | null;
  /** Where a request for an endpoint goes: the endpoint, or the fake push service at the endpoint's path. */
  readonly #target: (endpoint: string) => string;
  readonly #stop = new AbortController();
  readonly #queue: Job[] = [];
  readonly #running = new Set<Promise<void>>();
  readonly #retryTimers = new Set<unknown>();
  #active = 0;
  #closed = false;
  #sweepTimer: unknown;

  /** Each row's sends by room and endpoint, and each room's, for the rate limits. */
  readonly #rowSends = new Map<string, number[]>();
  readonly #roomSends = new Map<string, number[]>();
  /** A push host skipped until then, on the `now` clock. */
  readonly #hostUntil = new Map<string, number>();
  /** Proven rows' refusals from a host in a row, for its doubling back-off. */
  readonly #hostDenials = new Map<string, number>();
  readonly #warnedAt = new Map<string, number>();

  constructor(opts: TurnAlertSenderOptions) {
    this.#rows = opts.rows;
    this.#keys = opts.keys;
    this.#log = opts.log;
    this.#now = opts.now ?? Date.now;
    this.#timers = opts.timers ?? REAL_TIMERS;
    this.#limits = { ...SENDER_LIMITS, ...opts.limits };
    this.#signer = new VapidSigner(opts.keys, opts.subject, this.#now);
    // The fake push service is on loopback, which the guarded agent refuses as it should, so it has an agent of its own.
    this.#fakeAgent = opts.fakeOrigin === undefined || opts.transport ? null : new Agent();
    const fake = opts.fakeOrigin;
    const agent = this.#fakeAgent;
    this.#transport =
      opts.transport ??
      ((url, headers, body, stop) => sendPush(agent ?? opts.dispatcher(), url, headers, body, stop, this.#limits.timeoutMs, this.#now));
    this.#target = fake === undefined ? (endpoint) => endpoint : (endpoint) => {
      const u = new URL(endpoint);
      return `${fake}${u.pathname}${u.search}`;
    };
    this.#sweepTimer = this.#timers.set(() => this.#sweepAndRearm(), this.#limits.sweepMs);
  }

  turn(alert: TurnAlert, still: StillWanted): void {
    if (this.#closed) return;
    this.#enqueue({ alert, still, payload: turnPayload(alert.roomId, alert.roomName), retry: null });
  }

  /** Alerts waiting and in flight, for tests. */
  get pending(): number {
    return this.#queue.length + this.#active;
  }

  /** Ends every send in flight at once, so a server stop never waits on a push service (design 15.4). */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#stop.abort();
    this.#timers.clear(this.#sweepTimer);
    for (const t of this.#retryTimers) this.#timers.clear(t);
    this.#retryTimers.clear();
    this.#queue.length = 0;
    await Promise.allSettled([...this.#running]);
    await this.#fakeAgent?.destroy();
  }

  /** The rows' hourly sweep, and the limits' memory of hours past. */
  async sweep(): Promise<number> {
    const now = this.#now();
    for (const map of [this.#rowSends, this.#roomSends]) for (const [key, times] of map) if (recent(times, now).length === 0) map.delete(key);
    for (const [host, until] of this.#hostUntil) if (until <= now) this.#hostUntil.delete(host);
    for (const [host, at] of this.#warnedAt) if (at <= now - this.#limits.warnEveryMs) this.#warnedAt.delete(host);
    return this.#rows.sweep();
  }

  #sweepAndRearm(): void {
    if (this.#closed) return;
    // Held with the sends, so close waits for it before the pool ends.
    const run: Promise<void> = this.sweep()
      .then((n) => {
        if (n > 0) this.#log.info({ rows: n }, "turn alert rows swept");
      })
      .catch((err: unknown) => this.#log.warn({ code: codeOf(err) }, "turn alert sweep failed"))
      .finally(() => this.#running.delete(run));
    this.#running.add(run);
    // Rearmed at once, so a slow sweep never shifts the next.
    this.#sweepTimer = this.#timers.set(() => this.#sweepAndRearm(), this.#limits.sweepMs);
  }

  /** Past the queue's size the oldest alert goes, since it is the likeliest to be late already. */
  #enqueue(job: Job): void {
    this.#queue.push(job);
    while (this.#queue.length > this.#limits.queue) this.#dropped(this.#queue.shift()!.alert.roomId, "queue full");
    this.#pump();
  }

  /** An alert or a row's push the limits dropped, so an operator can tell a missed alert from one never asked for. */
  #dropped(roomId: string, reason: "queue full" | "late" | "rate limit", host?: string): void {
    this.#log.info({ roomId, ...(host === undefined ? {} : { host }), reason }, "turn alert dropped");
  }

  #pump(): void {
    while (!this.#closed && this.#active < this.#limits.concurrency && this.#queue.length > 0) {
      const job = this.#queue.shift()!;
      this.#active++;
      const run: Promise<void> = this.#run(job)
        .catch((err: unknown) => this.#log.warn({ roomId: job.alert.roomId, code: codeOf(err) }, "turn alert failed"))
        .finally(() => {
          this.#active--;
          this.#running.delete(run);
          this.#pump();
        });
      this.#running.add(run);
    }
  }

  #wanted(job: Job): boolean {
    if (this.#closed) return false;
    if (this.#now() > job.alert.deadline) {
      this.#dropped(job.alert.roomId, "late");
      return false;
    }
    return job.still();
  }

  async #run(job: Job): Promise<void> {
    if (!this.#wanted(job)) return;
    const live = await this.#rows.liveRows(job.alert.roomId, job.alert.memberId);
    // The read took time, in which the turn may have moved on.
    if (!this.#wanted(job)) return;
    const now = this.#now();
    const first = job.retry === null;
    const targets = live.filter((row) => (job.retry === null || job.retry.has(revisionKey(row))) && this.#allowed(row, now, first));
    // Each row's retry waits from its own answer, never for a slower row of the same member.
    await Promise.all(
      targets.map(async (row) => {
        if ((await this.#send(job, row)) === "retry" && first && !this.#closed) this.#retryLater({ ...job, retry: new Set([revisionKey(row)]) });
      }),
    );
  }

  #retryLater(job: Job): void {
    const timer = this.#timers.set(() => {
      this.#retryTimers.delete(timer);
      if (this.#closed) return;
      this.#enqueue(job);
    }, this.#limits.retryMs);
    this.#retryTimers.add(timer);
  }

  /**
   * Whether a row gets a request now, charging the rate limits when it
   * does. A retry was charged with its first send.
   */
  #allowed(row: LiveRow, now: number, first: boolean): boolean {
    // Rows under another key were offered another key at their PUT, and would only answer 403 (D-261128-272).
    if (!row.vapidKey.equals(this.#keys.fingerprint) || row.backedOff) return false;
    // Checked again at send: the list may have changed since the row was stored.
    if (pushEndpointProblem(row.endpoint) !== null) return false;
    if ((this.#hostUntil.get(new URL(row.endpoint).hostname) ?? 0) > now) return false;
    if (!first) return true;
    const rowKey = `${row.roomId}|${row.endpointHash.toString("hex")}`;
    const rowSends = recent(this.#rowSends.get(rowKey), now);
    const last = rowSends.at(-1);
    const roomSends = recent(this.#roomSends.get(row.roomId), now);
    if (rowSends.length >= this.#limits.rowPerHour || (last !== undefined && now - last < this.#limits.rowGapMs) || roomSends.length >= this.#limits.roomPerHour) {
      this.#dropped(row.roomId, "rate limit", new URL(row.endpoint).hostname);
      return false;
    }
    this.#rowSends.set(rowKey, [...rowSends, now]);
    this.#roomSends.set(row.roomId, [...roomSends, now]);
    return true;
  }

  async #send(job: Job, row: LiveRow): Promise<"retry" | "done"> {
    const roomId = job.alert.roomId;
    const host = new URL(row.endpoint).hostname;
    let answer: PushAnswer;
    try {
      const headers = pushHeaders(this.#signer.authorization(row.endpoint), topicOf(this.#keys.topicKey, roomId, row.endpointHash));
      answer = await this.#transport(this.#target(row.endpoint), headers, encryptPush(job.payload, row.p256dh, row.auth), this.#stop.signal);
    } catch {
      answer = { kind: "failed" };
    }
    if (answer.kind === "aborted") return "done";
    this.#log.info({ roomId, host, status: answer.kind === "status" ? answer.status : "failed" }, "turn alert sent");
    if (answer.kind === "failed") return "retry";
    const status = answer.status;
    if (status >= 200 && status < 300) {
      this.#hostDenials.delete(host);
      await this.#outcome(row, "ok");
    } else if (status === 404 || status === 410) {
      await this.#outcome(row, "gone");
    } else if (status === 401 || status === 403) {
      this.#denied(row, host, status);
      await this.#outcome(row, "denied");
    } else if (status === 400 || status === 413) {
      await this.#outcome(row, "failed");
    } else if (status === 429) {
      const wait = Math.min(answer.retryAfterS ?? this.#limits.retryAfterDefaultS, this.#limits.retryAfterMaxS);
      this.#hostUntil.set(host, Math.max(this.#hostUntil.get(host) ?? 0, this.#now() + wait * 1000));
    } else if (status >= 500) {
      return "retry";
    }
    return "done";
  }

  /**
   * A 401 or 403. The row backs off on its own (its outcome write). Only a
   * row the read at dispatch found proven under the current key backs off
   * the host, since a proven row's binding to this key is known and only
   * this server's own token can make it refuse.
   */
  #denied(row: LiveRow, host: string, status: number): void {
    const now = this.#now();
    if ((this.#warnedAt.get(host) ?? -Infinity) <= now - this.#limits.warnEveryMs) {
      this.#warnedAt.set(host, now);
      this.#log.warn({ roomId: row.roomId, host, status }, "a push service refused a turn alert");
    }
    if (!row.proven || !row.vapidKey.equals(this.#keys.fingerprint)) return;
    const denials = this.#hostDenials.get(host) ?? 0;
    this.#hostDenials.set(host, denials + 1);
    const wait = Math.min(this.#limits.hostDenialMs * 2 ** denials, this.#limits.hostDenialMaxMs);
    this.#hostUntil.set(host, Math.max(this.#hostUntil.get(host) ?? 0, now + wait));
  }

  async #outcome(row: LiveRow, outcome: RowOutcome): Promise<void> {
    try {
      await this.#rows.outcome(row, outcome);
    } catch (err) {
      this.#log.warn({ roomId: row.roomId, code: codeOf(err) }, "turn alert outcome not written");
    }
  }
}

/** An error's code alone: a database or network error's message can carry a value the log must not. */
function codeOf(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}
