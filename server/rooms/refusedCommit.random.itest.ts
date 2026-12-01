import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { OP_FAULT_WORDS } from "./actor.ts";
import { CLOSE } from "./connection.ts";
import { Device, ownDatabase, RELOADED, RETRYING, rig, stored, until, type Rig } from "./refusedCommitTesting.ts";
import { failCommits, type Engine } from "./testing.ts";

/*
 * The random twin of refusedCommit.itest.ts: a seeded run of events against
 * one room, clean and refused ops by a DM and two players, joins, lost
 * commits, dropped sockets, crash-style unloads and clock steps, beside a
 * model of how the room reads each refused batch (docs/design/design.md
 * 7.2): the strike, the room's bound, the systematic rule and the list's
 * cap. Each event runs to a quiet point before the next.
 *
 * Invariants, checked as it goes:
 * - I1: every clean op of a member not struck is answered once and stored
 *   once, and a struck member's ops are refused in the fault words.
 * - I2: every refused op ends as the model says: refused, only to its
 *   sender and never stored, or a stall the twin ends by lifting its
 *   marker, after which it is stored.
 * - I3: no other member is refused anything.
 * - I4: at each quiet point checked, the loaded room equals a fresh load.
 * - I5: no commit is retrying soon after the last fault or lifted marker.
 */

const SEED = Number(process.env.RCD_SEED ?? 20261201);
const EVENTS = Number(process.env.RCD_EVENTS ?? 200);
const WINDOW = 10 * 60_000;
const CODES = ["22P02", "22001", "54000", "23514"] as const;
const FAULT = { reject: { code: "invalid", message: OP_FAULT_WORDS } };

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The room's reading of refused batches as the design states it, kept beside the real one. */
class Model {
  reloads: number[] = [];
  caused = new Map<string, number[]>();
  struck = new Map<string, number>();
  last: { at: number; signature: string; sender: string } | null = null;
  listed = 0;
  /** Every reload so far. */
  total = 0;

  isStruck(member: string, player: boolean, now: number): boolean {
    const until = this.struck.get(member);
    return player && until !== undefined && now < until;
  }

  /** A refused op of `member`'s with `code`, alone in its batch: whether the room reloads, or why it keeps retrying. */
  judge(member: string, player: boolean, code: string, now: number, cap: number): { reload: true } | { reload: false; reason: string } {
    const signature = code;
    const last = this.last;
    this.last = { at: now, signature, sender: member };
    if (last !== null && now - last.at <= WINDOW && last.signature === signature && last.sender !== member) return { reload: false, reason: "the same refusal from two senders" };
    this.reloads = this.reloads.filter((at) => now - at < WINDOW);
    if (this.reloads.length >= 5) return { reload: false, reason: "reload bound reached" };
    if (this.listed + 1 > cap) return { reload: false, reason: "refusal list full" };
    this.reloads.push(now);
    this.total++;
    if (player) {
      const caused = [...(this.caused.get(member) ?? []).filter((at) => now - at < WINDOW), now];
      this.caused.set(member, caused);
      if (caused.length >= 3) {
        this.caused.delete(member);
        this.struck.set(member, now + WINDOW);
      }
    }
    return { reload: true };
  }
}

describe("refused batches, at random", () => {
  let db: { url: string; drop: () => Promise<void> };
  let r: Rig;
  const clock = { base: Date.UTC(2026, 11, 1, 12), skew: 0 };
  before(async () => {
    db = await ownDatabase();
    // A clock that moves only as the twin moves it, so the model's ten-minute windows read the times the room reads.
    r = await rig(db, { rooms: { actor: { batchMs: 40, now: () => clock.base + clock.skew } } });
  });
  after(async () => {
    await r?.close();
    await db?.drop();
  });

  test(`${EVENTS} events, seed ${SEED}`, { timeout: 30 * 60_000 }, async (ctx) => {
    const random = mulberry32(SEED);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const t = (): Engine => r.t;
    const model = new Model();
    const dm = t().client();
    const { roomId } = await dm.createRoom("Twin");
    const members: Array<{ name: string; id: string; player: boolean; device: Device }> = [];
    const dmId = Object.values((await t().manager.acquire(roomId)).committed.state.members).find((m) => m.kind === "dm")!.id;
    members.push({ name: "dm", id: dmId, player: false, device: await Device.open(t, roomId, dm, "dm") });
    for (const name of ["ana", "bo"]) {
      const client = t().client();
      const id = await client.join(roomId, name);
      members.push({ name, id, player: true, device: await Device.open(t, roomId, client, name) });
    }
    /** What each sent op must end as, by device and n. */
    const expected = new Map<Device, Map<number, "ack" | "fault">>();
    const expect = (device: Device, n: number, end: "ack" | "fault") => {
      let ends = expected.get(device);
      if (!ends) expected.set(device, (ends = new Map()));
      ends.set(n, end);
    };
    const cleanTexts: string[] = [];
    const storedMarkers: string[] = [];
    const refusedMarkers: string[] = [];
    let joins = 0;
    /** What the run met, so a seed that meets none of a rule's ends is seen. */
    const tally = { clean: 0, reloads: 0, struckOps: 0, faults: 0, drops: 0, crashes: 0, steps: 0, stalls: new Map<string, number>() };
    const now = () => clock.base + clock.skew;
    const quiet = async (what: string) => {
      for (const m of members) await m.device.settled(20_000).catch((err: unknown) => assert.fail(`${what}: ${String(err)}`));
      // I5: nothing is left retrying once the cause is gone.
      await until(() => t().manager.get(roomId)?.retrying !== true, `${what}: no commit retrying`, 10_000);
    };
    const reconnectAll = async () => {
      await until(() => members.every((m) => m.device.socket.closeCode !== null), "every socket closed");
      for (const m of members) await m.device.connect();
    };
    const sameAsFresh = async (what: string) => {
      // I4: memory equals storage.
      const before = JSON.stringify(t().manager.get(roomId)!.committed.state);
      for (const m of members) m.device.auto = false;
      await t().manager.unload(roomId, CLOSE.evicted, false);
      const actor = await t().manager.acquire(roomId);
      assert.equal(JSON.stringify(actor.committed.state), before, `${what}: the room loads as it was in memory`);
      for (const m of members) m.device.auto = true;
      await reconnectAll();
    };

    for (let event = 0; event < EVENTS; event++) {
      const what = `event ${event} (seed ${SEED})`;
      clock.skew += 1_000;
      const roll = random();
      const member = pick(members);
      if (roll < 0.4) {
        const text = `clean ${event} by ${member.name}`;
        const n = member.device.send({ t: "log.chat", text });
        const struck = model.isStruck(member.id, member.player, now());
        expect(member.device, n, struck ? "fault" : "ack");
        if (!struck) cleanTexts.push(text);
        else tally.struckOps++;
        tally.clean++;
        await quiet(what);
      } else if (roll < 0.7) {
        const code = pick(CODES);
        const marker = await r.mark({ target: "room_ops", code });
        const n = member.device.send({ t: "log.chat", text: `refused ${event} ${marker}` });
        if (model.isStruck(member.id, member.player, now())) {
          expect(member.device, n, "fault");
          tally.struckOps++;
          refusedMarkers.push(marker);
          await quiet(what);
        } else {
          const judged = model.judge(member.id, member.player, code, now(), 128);
          if (judged.reload) {
            tally.reloads++;
            expect(member.device, n, "fault");
            refusedMarkers.push(marker);
            await quiet(what);
          } else {
            const before = r.logged(roomId, RETRYING(judged.reason)).length;
            await until(() => r.logged(roomId, RETRYING(judged.reason)).length === before + 1, `${what}: stalls for ${judged.reason}`);
            expect(member.device, n, "ack");
            tally.stalls.set(judged.reason, (tally.stalls.get(judged.reason) ?? 0) + 1);
            storedMarkers.push(marker);
            await r.lift(marker);
            await quiet(what);
          }
        }
        await r.lift(marker);
      } else if (roll < 0.75 && joins < 6) {
        joins++;
        const id = await t().client().join(roomId, `Guest ${joins}`);
        assert.ok(id, `${what}: the join is answered`);
      } else if (roll < 0.83) {
        const mode = pick(["before", "committed", "rolledBack"] as const);
        const faults = failCommits(t().pool, [mode]);
        tally.faults++;
        const text = `through ${mode} ${event}`;
        const n = member.device.send({ t: "log.chat", text });
        const struck = model.isStruck(member.id, member.player, now());
        expect(member.device, n, struck ? "fault" : "ack");
        if (!struck) cleanTexts.push(text);
        try {
          await quiet(what);
        } finally {
          faults.restore();
        }
      } else if (roll < 0.88) {
        tally.drops++;
        member.device.auto = false;
        member.device.socket.terminate();
        await until(() => member.device.socket.closeCode !== null, `${what}: the socket closed`);
        member.device.auto = true;
        await member.device.connect();
      } else if (roll < 0.92) {
        tally.crashes++;
        await sameAsFresh(what);
      } else {
        tally.steps++;
        clock.skew += Math.floor(random() * 6 * 60_000);
      }
      if (event % 25 === 24) await sameAsFresh(what);
    }
    await quiet("the end");
    await sameAsFresh("the end");

    // I1, I2 and I3: every op ended as expected, and nothing else was refused.
    for (const m of members) {
      const ends = expected.get(m.device) ?? new Map();
      for (const [n, end] of ends) assert.deepEqual(m.device.only(n), end === "ack" ? { ack: true } : FAULT, `${m.name} op ${n}`);
      for (const n of m.device.rejects()) assert.equal(ends.get(n), "fault", `${m.name} op ${n} refused only where expected`);
    }
    const log = await t().pool.query<{ text: string }>("select entry->>'text' as text from room_log where room_id = $1 and entry->>'kind' = 'chat'", [roomId]);
    const texts = log.rows.map((row) => row.text);
    for (const text of cleanTexts) assert.equal(texts.filter((x) => x === text).length, 1, `${text} is stored once`);
    for (const marker of refusedMarkers) assert.equal(await stored(t(), marker), false, `${marker} was refused and is not stored`);
    for (const marker of storedMarkers) assert.equal(texts.filter((x) => x.includes(marker)).length, 1, `${marker} stalled and then was stored once`);
    assert.ok(!r.lines.some((l) => refusedMarkers.some((m) => l.includes(m)) || storedMarkers.some((m) => l.includes(m))), "no log line holds a marker");
    assert.equal(r.logged(roomId, RELOADED).length, model.total, "the room reloaded as often as the model");
    ctx.diagnostic(JSON.stringify({ ...tally, stalls: Object.fromEntries(tally.stalls) }));
  });
});
