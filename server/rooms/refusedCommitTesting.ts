import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import type { Op, ServerMessage } from "#shared/protocol.ts";
import { CLOSE } from "./connection.ts";
import { startEngine, TEST_DATABASE_URL, type Engine, type EngineOptions, type Socket, type TestClient } from "./testing.ts";
import { STANDING_CLOCK } from "./undoScopeTesting.ts";

/**
 * The kit of the refused-commit tests (refusedCommit.itest.ts and its
 * random twin): a database of their own with a hook below every schema
 * that makes Postgres refuse chosen rows, an engine whose log lines are
 * kept, and devices that reconnect and resend as the client does.
 *
 * The hook, rcd_refuse(), raises the SQLSTATE a row of rcd_markers names
 * when a new row's text holds that row's marker, with the matching text in
 * its message, detail and hint, so a log line that leaked it would show.
 * A marker acts on room_ops' op, room_log's entry, the rooms row's name or
 * room_snapshots' state, and on room_ops only for an op type when it names
 * one. Its mode: `always`, `once` (only while nextval of rcd_once is 1,
 * since a sequence does not roll back), `onceThenSleep` (once, then the
 * next row sleeps 6 s), or `wait` (waits for the advisory lock RCD_LOCK).
 */

export const RCD_LOCK = 72_431;

export type Mode = "always" | "once" | "onceThenSleep" | "wait";
export type Target = "room_ops" | "room_log" | "rooms" | "room_snapshots";

const HOOK = `
create table if not exists rcd_markers (marker text not null, target text not null, code text not null, op_type text, mode text not null);
create sequence if not exists rcd_once;
create or replace function rcd_refuse() returns trigger language plpgsql as $$
declare
  row jsonb;
  body text;
  m record;
  turn bigint;
begin
  row := to_jsonb(NEW);
  body := case TG_TABLE_NAME
    when 'room_ops' then (row->'op')::text
    when 'room_log' then (row->'entry')::text
    when 'rooms' then coalesce(row->>'name', '')
    else (row->'state')::text
  end;
  for m in select * from rcd_markers r where r.target = TG_TABLE_NAME and position(r.marker in body) > 0
    and (r.op_type is null or row->'op'->>'t' = r.op_type) loop
    if m.mode = 'wait' then
      perform pg_advisory_xact_lock(${RCD_LOCK});
      continue;
    end if;
    if m.mode in ('once', 'onceThenSleep') then
      turn := nextval('rcd_once');
      if m.mode = 'onceThenSleep' and turn = 2 then
        perform pg_sleep(6);
        continue;
      end if;
      if turn <> 1 then continue; end if;
    end if;
    raise exception using errcode = m.code, message = 'rcd refused ' || body, detail = body, hint = body;
  end loop;
  return NEW;
end $$;
drop trigger if exists rcd_ops on room_ops;
create trigger rcd_ops before insert on room_ops for each row execute function rcd_refuse();
drop trigger if exists rcd_log on room_log;
create trigger rcd_log before insert or update on room_log for each row execute function rcd_refuse();
drop trigger if exists rcd_rooms on rooms;
create trigger rcd_rooms before update of name on rooms for each row execute function rcd_refuse();
drop trigger if exists rcd_snapshots on room_snapshots;
create trigger rcd_snapshots before insert or update on room_snapshots for each row execute function rcd_refuse();
`;

/** A database of the tests' own beside the shared one, so the hook's triggers reach no other test's rows. */
export async function ownDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const base = new URL(TEST_DATABASE_URL);
  const name = `${base.pathname.slice(1)}_rcd_${randomBytes(4).toString("hex")}`;
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  // Here and not by the engine: applySchema runs once a process, for whichever database came first.
  const own = new pg.Client({ connectionString: url.toString() });
  await own.connect();
  await own.query(await readFile(new URL("../../db/schema.sql", import.meta.url), "utf8"));
  await own.end();
  return {
    url: url.toString(),
    drop: async () => {
      const c = new pg.Client({ connectionString: TEST_DATABASE_URL });
      await c.connect();
      try {
        // pg-pool's end() resolves once it has told each connection to
        // close, before their backends have read it. A drop with force
        // ends such a backend with a fatal error, which its client, already
        // ended, then raises after the test is over. So the drop waits for
        // the backends to leave, and forces only past the bound.
        const backends = async () => (await c.query<{ n: number }>("select count(*)::int as n from pg_stat_activity where datname = $1", [name])).rows[0]?.n ?? 0;
        const deadline = Date.now() + 5_000;
        let open = await backends();
        while (open > 0 && Date.now() < deadline) {
          await delay(20);
          open = await backends();
        }
        await c.query(`drop database if exists ${name}${open > 0 ? " with (force)" : ""}`);
      } finally {
        await c.end();
      }
    },
  };
}

/** The clocks and switches the tests move: the rooms' clock ahead of real time, and the archive guard's next answer. */
export type Knobs = { skew: number; refuseArchive: number };

export type Rig = {
  t: Engine;
  lines: string[];
  knobs: Knobs;
  /** A marker that makes Postgres refuse rows holding it, until lifted. */
  mark(opts: { target: Target; code?: string; mode?: Mode; opType?: string; marker?: string }): Promise<string>;
  lift(marker?: string): Promise<void>;
  /** The kept log lines of one room with this message. */
  logged(roomId: string, msg: string): Array<Record<string, unknown>>;
  close(): Promise<void>;
};

/**
 * An engine on the tests' own database with the hook installed. Its rooms
 * take the standing number clock in both runs, so commands sent together
 * share a batch however the clock reads, and a batch closes `batchMs`
 * after it opens.
 */
export async function rig(db: { url: string }, opts: { rooms?: EngineOptions["rooms"]; access?: EngineOptions["access"]; knobs?: Knobs; lines?: string[] } = {}): Promise<Rig> {
  const knobs = opts.knobs ?? { skew: 0, refuseArchive: 0 };
  const lines = opts.lines ?? [];
  const t = await startEngine({
    env: { DATABASE_URL: db.url },
    logStream: { write: (line) => void lines.push(line) },
    ...(opts.access ? { access: opts.access } : {}),
    rooms: {
      idleUnloadMs: 60_000,
      ...opts.rooms,
      actor: {
        batchMs: 150,
        numberClock: STANDING_CLOCK,
        standingClock: true,
        retryBaseMs: 20,
        retryMaxMs: 100,
        snapshotEveryMs: Number.POSITIVE_INFINITY,
        now: () => Date.now() + knobs.skew,
        archiveGuard: async () => {
          if (knobs.refuseArchive <= 0) return true;
          knobs.refuseArchive--;
          return false;
        },
        ...opts.rooms?.actor,
      },
    },
  });
  await t.pool.query(HOOK);
  return {
    t,
    lines,
    knobs,
    async mark({ target, code = "22P02", mode = "always", opType, marker }) {
      const m = marker ?? `rcd${randomBytes(5).toString("hex")}`;
      if (mode !== "always" && mode !== "wait") await t.pool.query("alter sequence rcd_once restart");
      await t.pool.query("insert into rcd_markers (marker, target, code, op_type, mode) values ($1, $2, $3, $4, $5)", [m, target, code, opType ?? null, mode]);
      return m;
    },
    async lift(marker) {
      if (marker === undefined) await t.pool.query("delete from rcd_markers");
      else await t.pool.query("delete from rcd_markers where marker = $1", [marker]);
    },
    logged(roomId, msg) {
      return lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.roomId === roomId && l.msg === msg);
    },
    close: () => t.close(),
  };
}

export const RELOADED = "batch refused by the database, reloading the room";
export const RETRYING = (reason: string): string => `batch refused by the database, retrying: ${reason}`;

type Answer = { ack: true } | { reject: { code: string; message: string } };

/**
 * A device as the client is one (client/state/socket.ts): it keeps every op
 * it sent until answered, and on a close with 1012 opens a new socket at
 * once, says hello from its first unanswered op and sends those again in
 * order. Every answer it gets is kept by `n`, and every close code.
 */
export class Device {
  readonly answers = new Map<number, Answer[]>();
  readonly pending = new Map<number, Op | Record<string, unknown>>();
  readonly closes: number[] = [];
  snapshots: Array<Extract<ServerMessage, { t: "snapshot" }>> = [];
  socket!: Socket;
  next = 1;
  /** Whether a close with 1012 reconnects, as the page does. */
  auto = true;
  #opening: Promise<void> | null = null;
  readonly #engine: () => Engine;
  readonly roomId: string;
  readonly client: TestClient;
  readonly clientId: string;

  constructor(engine: () => Engine, roomId: string, client: TestClient, clientId: string) {
    this.#engine = engine;
    this.roomId = roomId;
    this.client = client;
    this.clientId = clientId;
  }

  static async open(engine: () => Engine, roomId: string, client: TestClient, clientId: string): Promise<Device> {
    const device = new Device(engine, roomId, client, clientId);
    await device.connect();
    return device;
  }

  /** A new socket: hello from the first unanswered op, its snapshot, then every unanswered op again. */
  connect(): Promise<void> {
    this.#opening ??= (async () => {
      try {
        const socket = await this.#engine().connect(this.roomId, this.client);
        this.socket = socket;
        const snapshot = new Promise<void>((resolve) => {
          socket.ws.on("message", (data: Buffer) => {
            const m = JSON.parse(data.toString()) as ServerMessage;
            if (m.t === "snapshot") {
              this.snapshots.push(m);
              resolve();
            }
            this.#take(m);
          });
        });
        socket.ws.on("close", (code: number) => {
          this.closes.push(code);
          if (code === CLOSE.restarting && this.auto) void this.connect().catch(() => undefined);
        });
        const unanswered = [...this.pending.keys()].sort((a, b) => a - b);
        socket.hello(this.clientId, unanswered[0] ?? this.next);
        await snapshot;
        for (const n of unanswered) {
          const op = this.pending.get(n);
          if (op !== undefined) socket.op(op, n);
        }
      } finally {
        this.#opening = null;
      }
    })();
    return this.#opening;
  }

  /** Sends an op as the page does, kept until it is answered. */
  send(op: Op | Record<string, unknown>): number {
    const n = this.next++;
    this.pending.set(n, op);
    if (this.#opening === null && this.socket.closeCode === null) this.socket.op(op, n);
    return n;
  }

  #take(m: ServerMessage): void {
    if (m.t === "ev" || m.t === "refusals") {
      for (const n of m.t === "ev" ? (m.acks ?? []) : []) this.#answer(n, { ack: true });
      for (const r of m.rejects ?? []) this.#answer(r.n, { reject: { code: r.code, message: r.message } });
    } else if (m.t === "retry" && m.n !== undefined) {
      // Sent again a moment later, as the page does for `busy` and `gap`.
      const n = m.n;
      setTimeout(() => {
        const op = this.pending.get(n);
        if (op !== undefined && this.socket.closeCode === null) this.socket.op(op, n);
      }, 50).unref();
    }
  }

  #answer(n: number, answer: Answer): void {
    this.answers.set(n, [...(this.answers.get(n) ?? []), answer]);
    this.pending.delete(n);
  }

  /** Resolves once every op this device sent is answered, within `ms`. */
  async settled(ms = 15_000): Promise<void> {
    const until = Date.now() + ms;
    while (this.pending.size > 0 || this.#opening !== null) {
      if (Date.now() > until) throw new Error(`${this.clientId}: ops ${[...this.pending.keys()].join(",")} unanswered`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /** The one answer `n` got: it fails on none or on more than one. */
  only(n: number): Answer {
    const got = this.answers.get(n) ?? [];
    assert.equal(got.length, 1, `${this.clientId}: op ${n} answered once, got ${JSON.stringify(got)}`);
    return got[0]!;
  }

  rejects(): number[] {
    return [...this.answers].filter(([, a]) => a.some((x) => "reject" in x)).map(([n]) => n);
  }

  close(): void {
    this.auto = false;
    this.socket.terminate();
  }
}

/** Waits until `check` holds, within `ms`. */
export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Whether any stored row of any room holds the marker. */
export async function stored(t: Engine, marker: string): Promise<boolean> {
  const like = `%${marker}%`;
  const { rows } = await t.pool.query<{ n: number }>(
    `select (select count(*) from room_ops where op::text like $1)
          + (select count(*) from room_log where entry::text like $1)
          + (select count(*) from room_snapshots where state::text like $1)
          + (select count(*) from rooms where name like $1) as n`,
    [like],
  );
  return Number(rows[0]!.n) > 0;
}
