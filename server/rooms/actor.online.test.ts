import assert from "node:assert/strict";
import { test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { createInitialState } from "#shared/initial.ts";
import { SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { Member, RoomState } from "#shared/model.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { RoomActor } from "./actor.ts";
import { SnapshotBudget } from "./budgets.ts";
import { Connection } from "./connection.ts";
import type { RoomGateway } from "./gateway.ts";
import type { Pool } from "./persistence.ts";
import { STANDING_CLOCK } from "./undoScopeTesting.ts";

/**
 * Who the join page says is online (RoomActor.onlineMemberIds) is who every
 * device's `presence` message lists, over random arrivals and departures of
 * players, table displays and DMs viewing as a player.
 */

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };

function member(name: string, kind: Member["kind"]): Member {
  return { id: uuidv7(), rev: 0, name, color: "#336699", kind, createdAt: new Date().toISOString() };
}

function memoryPool(state: RoomState, dmId: string): Pool {
  const run = (sql: string): Promise<{ rows: unknown[]; rowCount?: number }> =>
    Promise.resolve().then(() => {
      if (sql.includes("from room_snapshots")) return { rows: [{ seq: "0", state, schema_version: SNAPSHOT_VERSION }] };
      if (sql.includes("from grants")) return { rows: [{ member_id: dmId }] };
      return { rows: [], rowCount: 0 };
    });
  return { query: run, connect: () => Promise.resolve({ query: run, release: () => undefined }) } as unknown as Pool;
}

/** A small seeded generator, so a failure names the run that shows it. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Kind = "player" | "dm" | "display" | "preview";
type Open = { kind: Kind; memberId: string; conn: Connection; sent: ServerMessage[] };

async function sit(): Promise<{ actor: RoomActor; dm: Member; players: Member[]; open(kind: Kind, memberId: string): Promise<Open> }> {
  const dm = member("DM", "dm");
  const players = ["Kim", "Lee", "Pat"].map((name) => member(name, "player"));
  const state = createInitialState({ roomName: "Online", dm });
  for (const p of players) state.members[p.id] = p;
  const actor = await RoomActor.load({
    pool: memoryPool(state, dm.id),
    info: { roomId: "ONLINE01", pinned: false, createdIp: null, readOnly: false },
    log: quiet,
    budget: new SnapshotBudget({ windowMs: 1, sessionCount: 1000 }),
    gateway: {} as RoomGateway,
    options: { batchMs: 1, snapshotIdleMs: 60_000, grantRecheckMs: 60_000, numberClock: STANDING_CLOCK, standingClock: true },
  });
  assert.ok(actor);
  return {
    actor,
    dm,
    players,
    async open(kind, memberId) {
      const sent: ServerMessage[] = [];
      const raw = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
      const grant =
        kind === "preview"
          ? { memberId: dm.id, role: "dm" as const, previewOf: memberId }
          : kind === "display"
            ? { memberId: "display:abcdefghijkl", role: "player" as const, display: true }
            : { memberId, role: kind };
      const conn = new Connection(raw as never, { roomId: "ONLINE01", sessionId: uuidv7(), ...grant }, "203.0.113.5");
      actor.attach(conn);
      await actor.hello(conn, { clientId: uuidv7(), resumeFrom: 1 });
      return { kind, memberId, conn, sent };
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const lastPresence = (o: Open) => o.sent.findLast((m): m is Extract<ServerMessage, { t: "presence" }> => m.t === "presence")?.online;

test("a table display and a DM viewing as a player put nobody online, and a player is online until their last socket goes", async () => {
  const { actor, dm, players, open } = await sit();
  const [kim, lee] = players as [Member, Member];
  const ids = () => [...actor.onlineMemberIds()].sort();
  assert.deepEqual(ids(), []);
  await open("display", "");
  await open("preview", lee.id);
  assert.deepEqual(ids(), [], "neither is a member's own socket");
  await open("dm", dm.id);
  const phone = await open("player", kim.id);
  const laptop = await open("player", kim.id);
  assert.deepEqual(ids(), [dm.id, kim.id].sort());
  phone.conn.close(4003, "test");
  assert.deepEqual(ids(), [dm.id, kim.id].sort(), "the laptop still plays Kim");
  laptop.conn.close(4003, "test");
  assert.deepEqual(ids(), [dm.id], "a socket the room closed counts no more, before its close arrives");
  await actor.shutdown({ code: 1012, snapshot: false });
  assert.deepEqual(ids(), [], "a room that closed has nobody");
});

test("over random arrivals and departures it lists exactly whom presence lists", async () => {
  for (let seed = 1; seed <= 12; seed++) {
    const next = random(seed);
    const { actor, dm, players, open } = await sit();
    // Always here, so every step has a device to read presence from.
    const watcher = await open("dm", dm.id);
    const opened: Open[] = [];
    for (let step = 0; step < 25; step++) {
      const live = opened.filter((o) => !o.conn.closed);
      if (live.length === 0 || next() < 0.6) {
        const kind = (["player", "player", "dm", "display", "preview"] as const)[Math.floor(next() * 5)]!;
        const player = players[Math.floor(next() * players.length)]!;
        opened.push(await open(kind, kind === "dm" ? dm.id : player.id));
      } else {
        const gone = live[Math.floor(next() * live.length)]!;
        gone.conn.close(4003, "test");
        actor.detach(gone.conn);
      }
      await settle();
      const expected = new Set([dm.id, ...opened.filter((o) => !o.conn.closed && (o.kind === "player" || o.kind === "dm")).map((o) => o.memberId)]);
      assert.deepEqual([...actor.onlineMemberIds()].sort(), [...expected].sort(), `seed ${seed}, step ${step}`);
      assert.deepEqual([...actor.onlineMemberIds()].sort(), lastPresence(watcher), `seed ${seed}, step ${step}: presence`);
    }
    await actor.shutdown({ code: 1012, snapshot: false });
  }
});

test("a player and a table display are sent who is online only when that changed, and a DM each time a socket comes or goes, for the list of DM devices", async () => {
  const { actor, dm, players, open } = await sit();
  const [kim, lee] = players as [Member, Member];
  const here = { "the DM": await open("dm", dm.id), Kim: await open("player", kim.id), "the TV": await open("display", "") };
  await settle();
  const read = new Map(Object.values(here).map((o) => [o, o.sent.length]));
  /** What each was sent since the last look: every frame, and of a DM's, who hears a table display come and then show, the last. */
  const heard = async (what: string, expected: Partial<Record<keyof typeof here, object>>) => {
    await settle();
    for (const [who, o] of Object.entries(here) as [keyof typeof here, Open][]) {
      const news = o.sent.slice(read.get(o)).slice(o.kind === "dm" ? -1 : 0);
      read.set(o, o.sent.length);
      assert.deepEqual(news, expected[who] ? [{ t: "presence", ...expected[who] }] : [], `${who}, ${what}`);
    }
  };
  const gone = (o: Open) => {
    o.conn.close(4003, "test");
    actor.detach(o.conn);
  };
  const two = [dm.id, kim.id].sort();
  const three = [...two, lee.id].sort();
  const second = await open("display", "");
  await heard("as a second TV connects", { "the DM": { online: two, displays: 2 } });
  gone(second);
  await heard("as it goes", { "the DM": { online: two, displays: 1 } });
  const same = { "the DM": { online: two, displays: 1 } };
  for (const [whose, kind, id] of [["Kim's tablet", "player", kim.id], ["the DM's phone", "dm", dm.id]] as const) {
    const device = await open(kind, id);
    await heard(`as ${whose} connects`, same);
    gone(device);
    await heard("as it goes", same);
  }
  const other = await open("player", lee.id);
  await heard("as Lee connects", { "the DM": { online: three, displays: 1 }, Kim: { online: three }, "the TV": { online: three } });
  gone(other);
  await heard("as Lee goes", { "the DM": { online: two, displays: 1 }, Kim: { online: two }, "the TV": { online: two } });
  await actor.shutdown({ code: 1012, snapshot: false });
});

test("a DM made a player on an open socket is sent a list like the one they had as a player, once it is not the last they were sent", async () => {
  const { actor, players, open } = await sit();
  const [kim, lee] = players as [Member, Member];
  const page = await open("player", kim.id);
  await settle();
  page.conn.role = "dm";
  const other = await open("player", lee.id);
  await settle();
  assert.deepEqual(lastPresence(page), [kim.id, lee.id].sort());
  page.conn.role = "player";
  other.conn.close(4003, "test");
  actor.detach(other.conn);
  await settle();
  assert.deepEqual(lastPresence(page), [kim.id], "or their page shows Lee as online from then on");
  await actor.shutdown({ code: 1012, snapshot: false });
});
