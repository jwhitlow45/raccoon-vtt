import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { uuidv7 } from "#shared/ids.ts";
import type { Op } from "#shared/protocol.ts";
import { OP_FAULT_WORDS } from "./actor.ts";
import { CLOSE } from "./connection.ts";
import { Device, ownDatabase, RCD_LOCK, RELOADED, RETRYING, rig, stored, until, type Rig } from "./refusedCommitTesting.ts";
import { failCommits, type Engine } from "./testing.ts";

/*
 * A batch Postgres refuses for what a member sent (docs/design/design.md
 * 7.2, "The database refuses what the batch holds"): the probe finds the
 * culprit, the room drops the batch and reloads, the culprit is refused to
 * its sender alone, and everyone else's changes land. Where the refusal
 * reads as the build's, or past a bound, the room keeps retrying as before.
 * Postgres refuses real rows here, by a trigger in the tests' own database
 * (refusedCommitTesting.ts).
 */

const FAULT = { reject: { code: "invalid", message: OP_FAULT_WORDS } };
const chat = (text: string): Op => ({ t: "log.chat", text });

describe("a batch the database refuses never stalls its room", () => {
  let db: { url: string; drop: () => Promise<void> };
  let r: Rig;
  const t = (): Engine => r.t;
  before(async () => {
    db = await ownDatabase();
    r = await rig(db);
  });
  after(async () => {
    await r?.close();
    await db?.drop();
  });

  /** A room with its DM's device, a player Pat's device, and a token the DM moves. */
  async function table(name: string) {
    const dm = t().client();
    const { roomId, dmKey } = await dm.createRoom(name);
    const dmDevice = await Device.open(t, roomId, dm, "dm-a");
    const player = t().client();
    const pid = await player.join(roomId, "Pat");
    const pat = await Device.open(t, roomId, player, "pat-a");
    const state = () => t().manager.get(roomId)!.committed.state;
    const tokenId = uuidv7();
    const made = dmDevice.send({ t: "token.create", token: { id: tokenId, sceneId: state().meta.playerSceneId!, kind: "monster", name: "Goblin", size: "medium", x: 2, y: 2, actor: { inline: { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } } } });
    await dmDevice.settled();
    assert.deepEqual(dmDevice.only(made), { ack: true });
    return { roomId, dm, dmKey, dmDevice, player, pid, pat, state, tokenId };
  }
  type Table = Awaited<ReturnType<typeof table>>;

  const count = (roomId: string) => t().manager.refusalCounts(roomId);
  const health = async (): Promise<string> => (await t().client().get("/healthz")).json<{ status: string }>().status;
  const lines = (roomId: string, text: string) => t().manager.get(roomId)!.committed.state.log.filter((e) => JSON.stringify(e).includes(text)).length;

  /** The room after a refused batch: it commits again, nothing holds the marker, and a crash-style reload gives the same room. */
  async function recovered(x: Table, marker: string, what: string): Promise<void> {
    const n = x.dmDevice.send(chat(`after ${what}`));
    await x.dmDevice.settled();
    assert.deepEqual(x.dmDevice.only(n), { ack: true }, `${what}: the DM's chat after it is taken`);
    assert.equal(t().manager.get(x.roomId)?.retrying, false, `${what}: no commit retrying`);
    assert.equal(await health(), "ok", `${what}: health is ok`);
    assert.equal(await stored(t(), marker), false, `${what}: no row holds the marker`);
    assert.ok(!r.lines.some((l) => l.includes(marker)), `${what}: no log line holds the marker`);
    // Memory equals storage: a crash-style reload loads the same room.
    const before = JSON.stringify(t().manager.get(x.roomId)!.committed.state);
    x.dmDevice.auto = false;
    x.pat.auto = false;
    await t().manager.unload(x.roomId, CLOSE.evicted, false);
    const actor = await t().manager.acquire(x.roomId);
    assert.equal(JSON.stringify(actor.committed.state), before, `${what}: the room loads as it was in memory`);
  }

  /** One refused op of the player's, beside the DM's chat and move in the same tick. */
  async function playerRefused(x: Table, op: Op, marker: string, what: string): Promise<number> {
    const culprit = x.pat.send(op);
    const dmChat = x.dmDevice.send(chat(`dm beside ${what}`));
    const move = x.dmDevice.send({ t: "token.move", tokenId: x.tokenId, x: 4, y: 3 });
    await x.pat.settled();
    await x.dmDevice.settled();
    assert.deepEqual(x.pat.only(culprit), FAULT, `${what}: the player is refused in the fault words`);
    assert.deepEqual(x.pat.rejects(), [culprit], `${what}: and refused nothing else`);
    assert.deepEqual(x.dmDevice.rejects(), [], `${what}: the DM is refused nothing`);
    assert.deepEqual(x.dmDevice.only(dmChat), { ack: true }, `${what}: the DM's chat is taken once`);
    assert.deepEqual(x.dmDevice.only(move), { ack: true }, `${what}: the DM's move is taken once`);
    assert.equal(lines(x.roomId, `dm beside ${what}`), 1, `${what}: the DM's chat is one line`);
    assert.deepEqual(x.dmDevice.closes, [CLOSE.restarting], `${what}: the DM's socket closed once, with 1012`);
    assert.deepEqual(x.pat.closes, [CLOSE.restarting], `${what}: the player's socket closed once, with 1012`);
    assert.equal(r.logged(x.roomId, RELOADED).length, 1, `${what}: one reload`);
    assert.equal(count(x.roomId).refused, 1, `${what}: one refused batch counted`);
    // The refusal took the culprit's number: the player's next op follows with no gap.
    const next = x.pat.send(chat(`pat after ${what}`));
    await x.pat.settled();
    assert.deepEqual(x.pat.only(next), { ack: true }, `${what}: the player's next op is taken`);
    assert.equal(count(x.roomId).listed, 0, `${what}: the refusal settled`);
    return culprit;
  }

  test("1: a player's op row refused is refused to the player alone, and the room reloads and goes on", async () => {
    const x = await table("Op row");
    const marker = await r.mark({ target: "room_ops" });
    await playerRefused(x, chat(`hello ${marker}`), marker, "the op row");
    const line = r.logged(x.roomId, RELOADED)[0]!;
    assert.deepEqual(
      { code: line.code, pieces: line.pieces, kinds: line.kinds, memberIds: line.memberIds, count: line.count },
      { code: "22P02", pieces: ["op"], kinds: ["log.chat"], memberIds: [x.pid], count: 1 },
    );
    await r.lift(marker);
    await recovered(x, marker, "the op row");
  });

  test("2: only the op's log line refused is the same", async () => {
    const x = await table("Log line");
    const marker = await r.mark({ target: "room_log" });
    await playerRefused(x, chat(`hello ${marker}`), marker, "the log line");
    assert.deepEqual(r.logged(x.roomId, RELOADED)[0]!.pieces, ["log"]);
    await r.lift(marker);
    await recovered(x, marker, "the log line");
  });

  test("3: only the room's name refused refuses the DM's rename, and the rest lands", async () => {
    const x = await table("Name");
    const marker = await r.mark({ target: "rooms" });
    const rename = x.dmDevice.send({ t: "room.update", name: `Keep ${marker}` });
    const patChat = x.pat.send(chat("pat beside the rename"));
    const dmChat = x.dmDevice.send(chat("dm beside the rename"));
    await x.dmDevice.settled();
    await x.pat.settled();
    assert.deepEqual(x.dmDevice.only(rename), FAULT, "the rename is refused");
    assert.deepEqual(x.dmDevice.rejects(), [rename]);
    assert.deepEqual(x.dmDevice.only(dmChat), { ack: true });
    assert.deepEqual(x.pat.only(patChat), { ack: true });
    assert.deepEqual(x.pat.rejects(), []);
    assert.deepEqual(r.logged(x.roomId, RELOADED).map((l) => l.pieces), [["name"]]);
    assert.equal(x.state().meta.name, "Name");
    await r.lift(marker);
    await recovered(x, marker, "the name");
  });

  test("4: a resend after the refusal is answered from the watermark, and the list keeps nothing", async () => {
    const x = await table("Resend");
    const marker = await r.mark({ target: "room_ops" });
    // The player's device stays away after the reload, so the culprit waits on the list.
    x.pat.auto = false;
    const culprit = x.pat.send(chat(`hello ${marker}`));
    await until(() => x.pat.closes.length === 1 && count(x.roomId).listed === 1, "the culprit is listed");
    await x.dmDevice.settled();
    // The device comes back and sends the culprit twice: refused once, the second an op of the open batch.
    const raw = await t().connect(x.roomId, x.player);
    raw.hello("pat-a", culprit);
    await raw.next("snapshot");
    raw.op(chat(`hello ${marker}`), culprit);
    raw.op(chat(`hello ${marker}`), culprit);
    const ev = await raw.next("ev", (m) => (m.rejects ?? []).some((j) => j.n === culprit));
    assert.deepEqual(ev.rejects?.filter((j) => j.n === culprit), [{ n: culprit, ...FAULT.reject }], "refused once: the second send is an op of the open batch");
    await until(() => count(x.roomId).listed === 0, "the refusal settles once it commits");
    assert.equal(await raw.maybe("ev", (m) => (m.rejects ?? []).length > 0 || (m.acks ?? []).includes(culprit), 500), null, "the second send gets nothing more");
    raw.terminate();
    // A crash, then a stale resend: answered from the stored watermark, with no reload.
    x.dmDevice.auto = false;
    await t().manager.unload(x.roomId, CLOSE.evicted, false);
    const late = await t().connect(x.roomId, x.player);
    late.hello("pat-a", culprit);
    await late.next("snapshot");
    late.op(chat(`hello ${marker}`), culprit);
    await late.next("ev", (m) => (m.acks ?? []).includes(culprit));
    assert.equal(r.logged(x.roomId, RELOADED).length, 1, "no more reloads");
    assert.equal(count(x.roomId).listed, 0);
    late.terminate();
    await r.lift(marker);
  });

  test("5: a new server, its list lost, reloads once more for the resend and then refuses it", async () => {
    const x = await table("Lost list");
    const marker = await r.mark({ target: "room_ops" });
    x.pat.auto = false;
    const culprit = x.pat.send(chat(`hello ${marker}`));
    await until(() => count(x.roomId).listed === 1, "the culprit is listed");
    await x.dmDevice.settled();
    x.dmDevice.auto = false;
    await t().restart();
    assert.equal(t().manager.refusalCounts(x.roomId).listed, 0, "the new server lists nothing");
    x.pat.auto = true;
    await x.pat.connect();
    await x.pat.settled();
    assert.deepEqual(x.pat.only(culprit), FAULT);
    assert.equal(r.logged(x.roomId, RELOADED).length, 2, "one reload on each server");
    assert.equal(t().manager.refusalCounts(x.roomId).refused, 1, "the new server counts its own");
    await r.lift(marker);
  });

  test("6: 65 culprits from one DM's two devices are each refused once, with no loop", async () => {
    const x = await table("Many");
    const second = await Device.open(t, x.roomId, x.dm, "dm-b");
    const marker = await r.mark({ target: "room_ops" });
    const sent: Array<[Device, number]> = [];
    for (let i = 0; i < 65; i++) {
      const device = i % 2 === 0 ? x.dmDevice : second;
      sent.push([device, device.send(chat(`burst ${i} ${marker}`))]);
    }
    await x.dmDevice.settled(30_000);
    await second.settled(30_000);
    for (const [device, n] of sent) assert.deepEqual(device.only(n), FAULT, `${device.clientId} ${n}`);
    const reloads = r.logged(x.roomId, RELOADED).length;
    assert.ok(reloads >= 1 && reloads <= 5, `between one and five reloads, got ${reloads}`);
    await until(() => count(x.roomId).listed === 0, "every refusal settles");
    await r.lift(marker);
    second.close();
    await recovered(x, marker, "the burst");
  });

  test("7: a probe whose culprits would pass the list's cap keeps retrying", async () => {
    const small = await rig(db, { rooms: { refusalCap: 4 } });
    try {
      const dm = small.t.client();
      const { roomId } = await dm.createRoom("Capped");
      const player = small.t.client();
      await player.join(roomId, "Pat");
      const pat = await Device.open(() => small.t, roomId, player, "pat-a");
      const marker = await small.mark({ target: "room_ops" });
      for (let i = 0; i < 5; i++) pat.send(chat(`five ${i} ${marker}`));
      await until(() => small.logged(roomId, RETRYING("refusal list full")).length === 1, "the cap's line");
      assert.equal(small.t.manager.get(roomId)?.retrying, true);
      assert.deepEqual(small.t.manager.refusalCounts(roomId), { refused: 1, listed: 0 });
      assert.equal(small.logged(roomId, RELOADED).length, 0);
      assert.deepEqual(pat.closes, []);
      await small.lift(marker);
      await pat.settled();
      assert.equal(pat.rejects().length, 0, "once the marker goes, all five are taken");
    } finally {
      await small.close();
    }
  });

  test("8: a refusal every row meets, or two members meet, keeps retrying", async () => {
    const x = await table("Systematic");
    await t().pool.query("alter table room_ops add constraint rcd_check check (actor_role = 'nobody') not valid");
    try {
      x.dmDevice.send(chat("dm under the check"));
      x.pat.send(chat("pat under the check"));
      await until(() => r.logged(x.roomId, RETRYING("the same refusal from two senders")).length === 1, "the systematic line");
      assert.equal(await health(), "degraded");
      assert.equal(r.logged(x.roomId, RELOADED).length, 0);
    } finally {
      await t().pool.query("alter table room_ops drop constraint rcd_check");
    }
    await x.dmDevice.settled();
    await x.pat.settled();
    assert.deepEqual([...x.dmDevice.rejects(), ...x.pat.rejects()], [], "nothing refused");
    assert.equal(count(x.roomId).refused, 1);
    // The same refusal from one player, then from another two minutes later: the first reloads, the second stalls.
    const other = t().client();
    await other.join(x.roomId, "Quinn");
    const quinn = await Device.open(t, x.roomId, other, "quinn-a");
    const marker = await r.mark({ target: "room_ops" });
    const first = x.pat.send(chat(`one ${marker}`));
    await x.pat.settled();
    assert.deepEqual(x.pat.only(first), FAULT);
    assert.equal(r.logged(x.roomId, RELOADED).length, 1);
    r.knobs.skew += 2 * 60_000;
    try {
      quinn.send(chat(`two ${marker}`));
      await until(() => r.logged(x.roomId, RETRYING("the same refusal from two senders")).length === 2, "the second member's stall");
      assert.equal(r.logged(x.roomId, RELOADED).length, 1, "no second reload");
      await r.lift(marker);
      await quinn.settled();
      assert.deepEqual(quinn.rejects(), []);
    } finally {
      r.knobs.skew = 0;
    }
  });

  test("9: a player whose ops cause three reloads is struck for ten minutes, and the room's bound holds a DM", async () => {
    const x = await table("Strike");
    const marker = await r.mark({ target: "room_ops" });
    try {
      for (let i = 0; i < 3; i++) {
        const n = x.pat.send(chat(`strike ${i} ${marker}`));
        await x.pat.settled();
        assert.deepEqual(x.pat.only(n), FAULT, `culprit ${i}`);
        r.knobs.skew += 60_000;
      }
      assert.equal(r.logged(x.roomId, RELOADED).length, 3);
      assert.equal(r.logged(x.roomId, "player's ops refused for 10 minutes: 3 reloads").length, 1);
      const clean = x.pat.send(chat("clean while struck"));
      await x.pat.settled();
      assert.deepEqual(x.pat.only(clean), FAULT, "a clean op while struck is refused");
      assert.equal(r.logged(x.roomId, RELOADED).length, 3, "with no reload");
      r.knobs.skew += 10 * 60_000;
      const later = x.pat.send(chat("clean ten minutes later"));
      await x.pat.settled();
      assert.deepEqual(x.pat.only(later), { ack: true });
    } finally {
      r.knobs.skew = 0;
    }
    // A second room: five reloads for the DM, never struck, then the sixth stalls.
    const y = await table("Bound");
    try {
      for (let i = 0; i < 5; i++) {
        const n = y.dmDevice.send(chat(`bound ${i} ${marker}`));
        await y.dmDevice.settled();
        assert.deepEqual(y.dmDevice.only(n), FAULT, `DM culprit ${i}`);
        r.knobs.skew += 60_000;
      }
      const clean = y.dmDevice.send(chat("the DM is not struck"));
      await y.dmDevice.settled();
      assert.deepEqual(y.dmDevice.only(clean), { ack: true });
      const sixth = y.dmDevice.send(chat(`bound 5 ${marker}`));
      await until(() => r.logged(y.roomId, RETRYING("reload bound reached")).length === 1, "the bound's line");
      assert.equal(r.logged(y.roomId, RELOADED).length, 5);
      await r.lift(marker);
      await y.dmDevice.settled();
      assert.deepEqual(y.dmDevice.only(sixth), { ack: true });
    } finally {
      r.knobs.skew = 0;
    }
  });

  test("10: a join name refused answers 500 with one reload, and a server step refused at load holds the load", async () => {
    const x = await table("Joins");
    const marker = await r.mark({ target: "room_ops", opType: "sys.memberJoin" });
    const joiner = t().client();
    const first = await joiner.post(`/api/rooms/${x.roomId}/join`, { password: "owlbear-druid-wand" });
    const done = await joiner.post(`/api/rooms/${x.roomId}/join/complete`, { ticket: first.json<{ ticket: string }>().ticket, name: `Rex ${marker}`, color: "#3e8ef7" });
    assert.equal(done.statusCode, 500, done.body);
    assert.equal(r.logged(x.roomId, RELOADED).length, 1, "one reload, the join not tried again");
    // The same join again by hand, a new member id: refused before it reaches the database, with no reload and no stall.
    const again = await joiner.post(`/api/rooms/${x.roomId}/join`, { password: "owlbear-druid-wand" });
    const retried = await joiner.post(`/api/rooms/${x.roomId}/join/complete`, { ticket: again.json<{ ticket: string }>().ticket, name: `Rex ${marker}`, color: "#3e8ef7" });
    assert.equal(retried.statusCode, 500, retried.body);
    assert.equal(r.logged(x.roomId, RELOADED).length, 1, "the retry reloads nothing");
    assert.equal(r.logged(x.roomId, RETRYING("the same refusal from two senders")).length, 0, "nor stalls the room");
    await r.lift(marker);
    await t().client().join(x.roomId, "Rex");
    await x.dmDevice.settled();
    // A co-DM whose grant went: the load's reconcile makes them a player, and that op is refused while the marker stays.
    const co = t().client();
    const coId = await co.claimDm(x.roomId, x.dmKey);
    x.dmDevice.auto = false;
    x.pat.auto = false;
    await t().manager.unload(x.roomId);
    await t().pool.query("delete from grants where room_id = $1 and member_id = $2", [x.roomId, coId]);
    const stall = await r.mark({ target: "room_ops", opType: "sys.memberSetKind", marker: coId });
    const hello = await t().connect(x.roomId, x.dm);
    hello.hello("dm-c");
    await until(() => r.logged(x.roomId, RETRYING("no member's change to refuse")).length === 1, "the step's stall");
    assert.equal(await hello.maybe("snapshot", () => true, 500), null, "the hello waits on the load");
    await r.lift(stall);
    await hello.next("snapshot", () => true, 10_000);
    const { rows } = await t().pool.query("select 1 from room_ops where room_id = $1 and op->>'t' = 'sys.memberSetKind' and op->>'memberId' = $2", [x.roomId, coId]);
    assert.equal(rows.length, 1, "the step is stored");
    assert.equal(r.logged(x.roomId, RELOADED).length, 1, "no reload for the step");
    hello.terminate();
  });

  test("11: a server step refused keeps retrying with its line and health degraded", async () => {
    const x = await table("Steps");
    const sceneId = x.state().meta.playerSceneId!;
    await x.dmDevice.settled();
    const dark = x.dmDevice.send({ t: "scene.update", sceneId, patch: { vision: { on: true, light: "dark" } } });
    const pc = uuidv7();
    const made = x.dmDevice.send({ t: "token.create", token: { id: pc, sceneId, kind: "pc", name: "Pip", size: "medium", x: 2, y: 2, disposition: "ally", ownerIds: [x.pid], actor: { inline: { hp: { cur: 12, max: 12, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 2, passivePerception: 12, senses: "Darkvision 30 ft.", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" } } } });
    await x.dmDevice.settled();
    assert.deepEqual([x.dmDevice.only(dark), x.dmDevice.only(made)], [{ ack: true }, { ack: true }]);
    const marker = await r.mark({ target: "room_ops", opType: "sys.explore", marker: "" });
    const walk = x.pat.send({ t: "token.move", tokenId: pc, x: 9, y: 2 });
    await until(() => r.logged(x.roomId, RETRYING("no member's change to refuse")).length === 1, "the step's line");
    assert.equal(t().manager.get(x.roomId)?.retrying, true);
    assert.equal(await health(), "degraded");
    assert.equal(count(x.roomId).refused, 1);
    assert.equal(r.logged(x.roomId, RELOADED).length, 0);
    await r.lift(marker);
    await x.pat.settled();
    assert.deepEqual(x.pat.only(walk), { ack: true });
    assert.deepEqual(x.pat.closes, []);
  });

  test("12: a reload waits for a snapshot write already running", async () => {
    const writes = await rig(db, { rooms: { actor: { snapshotOps: 1 } } });
    const holder = new pg.Client({ connectionString: db.url });
    await holder.connect();
    try {
      const dm = writes.t.client();
      const { roomId } = await dm.createRoom("Paused write");
      const player = writes.t.client();
      await player.join(roomId, "Pat");
      const dmDevice = await Device.open(() => writes.t, roomId, dm, "dm-a");
      const pat = await Device.open(() => writes.t, roomId, player, "pat-a");
      await holder.query("select pg_advisory_lock($1)", [RCD_LOCK]);
      await writes.mark({ target: "room_snapshots", mode: "wait", marker: "" });
      dmDevice.send(chat("a write starts"));
      await until(async () => (await holder.query("select 1 from pg_locks where locktype = 'advisory' and not granted and objid = $1 and database = (select oid from pg_database where datname = current_database())", [RCD_LOCK])).rows.length > 0, "the write waits on the lock");
      const marker = await writes.mark({ target: "room_ops" });
      const culprit = pat.send(chat(`hello ${marker}`));
      await until(() => writes.logged(roomId, RELOADED).length === 1, "the reload starts");
      const hello = await writes.t.connect(roomId, dm);
      hello.hello("dm-z");
      assert.equal(await hello.maybe("snapshot", () => true, 800), null, "no hello is answered while the write runs");
      await holder.query("select pg_advisory_unlock($1)", [RCD_LOCK]);
      await hello.next("snapshot", () => true, 10_000);
      await pat.settled();
      assert.deepEqual(pat.only(culprit), FAULT);
      const actor = writes.t.manager.get(roomId)!;
      assert.equal(actor.readOnly, false);
      const { rows } = await writes.t.pool.query<{ seq: string }>("select max(seq)::text seq from room_ops where room_id = $1", [roomId]);
      assert.equal(actor.committed.seq, Number(rows[0]!.seq), "the load holds every stored row");
      hello.terminate();
      await writes.lift();
    } finally {
      await holder.end();
      await writes.close();
    }
  });

  test("13: a content code that does not repeat, or a probe past its deadline, retries and commits", async () => {
    const x = await table("Misread");
    const once = await r.mark({ target: "room_ops", mode: "once" });
    const a = x.pat.send(chat(`once ${once}`));
    await x.pat.settled();
    assert.deepEqual(x.pat.only(a), { ack: true });
    await r.lift(once);
    const slow = await r.mark({ target: "room_ops", mode: "onceThenSleep" });
    const b = x.pat.send(chat(`slow ${slow}`));
    await x.pat.settled(20_000);
    assert.deepEqual(x.pat.only(b), { ack: true });
    assert.equal(r.logged(x.roomId, "batch refused by the database, probe ended").length, 1, "the probe past its deadline is told once");
    await r.lift(slow);
    assert.equal(count(x.roomId).refused, 0);
    assert.equal(r.logged(x.roomId, RELOADED).length, 0);
    assert.deepEqual(x.pat.closes, []);
  });

  test("14: a lost connection, 40001 and 57P01 retry as before, with one line from the 10th attempt", async () => {
    const x = await table("Transient");
    const actor = t().manager.get(x.roomId);
    const faults = failCommits(t().pool, Array.from({ length: 10 }, () => "before" as const));
    try {
      const n = x.dmDevice.send(chat("through ten faults"));
      await x.dmDevice.settled();
      assert.deepEqual(x.dmDevice.only(n), { ack: true });
    } finally {
      faults.restore();
    }
    const failing = r.logged(x.roomId, "batch commit keeps failing");
    assert.deepEqual(failing.map((l) => [l.code, l.attempt]), [["ECONNRESET", 10]]);
    for (const code of ["40001", "57P01"]) {
      const marker = await r.mark({ target: "room_ops", mode: "once", code });
      const n = x.pat.send(chat(`${code} ${marker}`));
      await x.pat.settled();
      assert.deepEqual(x.pat.only(n), { ack: true }, code);
      await r.lift(marker);
    }
    assert.equal(t().manager.get(x.roomId), actor, "the same actor throughout");
    assert.equal(count(x.roomId).refused, 0);
    // A content refusal with a lost connection queued for the probe's own insert: that probe ends, the next one reads it.
    const marker = await r.mark({ target: "room_ops" });
    const inserts = { seen: 0 };
    const restore = failNthOpInsert(t().pool, inserts, 2);
    try {
      const culprit = x.pat.send(chat(`hello ${marker}`));
      await x.pat.settled();
      assert.deepEqual(x.pat.only(culprit), FAULT);
      assert.equal(r.logged(x.roomId, RELOADED).length, 1);
    } finally {
      restore();
      await r.lift(marker);
    }
  });

  test("15: log rows the guard admits after a cleared probe are probed again", async () => {
    const x = await table("Archive");
    const marker = `rcd${uuidv7().replaceAll("-", "").slice(-10)}`;
    await r.mark({ target: "room_ops", mode: "once", marker });
    await r.mark({ target: "room_log", marker });
    r.knobs.refuseArchive = 1;
    const culprit = x.pat.send(chat(`hello ${marker}`));
    await x.pat.settled();
    assert.equal(r.knobs.refuseArchive, 0, "the first attempt was refused its log rows");
    assert.deepEqual(x.pat.only(culprit), FAULT);
    assert.deepEqual(r.logged(x.roomId, RELOADED).map((l) => l.pieces), [["log"]]);
    await r.lift(marker);
  });
});

describe("a join the database refused, sent again", () => {
  let db: { url: string; drop: () => Promise<void> };
  let r: Rig;
  before(async () => {
    db = await ownDatabase();
    // The admission answers pending before a batch could close, so the page hears busy first and tries again, as it does.
    r = await rig(db, { access: { admissions: { answerMs: 140 } } });
  });
  after(async () => {
    await r?.close();
    await db?.drop();
  });

  /** A room with no socket open, loaded once already, so each load after starts the same. */
  async function quietRoom(name: string): Promise<{ dm: ReturnType<Engine["client"]>; roomId: string; dmKey: string }> {
    const dm = r.t.client();
    const { roomId, dmKey } = await dm.createRoom(name);
    await r.t.manager.acquire(roomId);
    await r.t.manager.unload(roomId);
    return { dm, roomId, dmKey };
  }

  const ticket = async (c: ReturnType<Engine["client"]>, roomId: string): Promise<string> => (await c.post(`/api/rooms/${roomId}/join`, { password: "owlbear-druid-wand" })).json<{ ticket: string }>().ticket;

  test("16: the page's own retry after a late refusal answers 500, with one reload and no stall", async () => {
    const { roomId } = await quietRoom("Pending join");
    const marker = await r.mark({ target: "room_ops", opType: "sys.memberJoin" });
    try {
      const joiner = r.t.client();
      const held = await ticket(joiner, roomId);
      const first = await joiner.post(`/api/rooms/${roomId}/join/complete`, { ticket: held, name: `Rex ${marker}`, color: "#3e8ef7" });
      assert.equal(first.statusCode, 503, `the first try is still settling: ${first.body}`);
      await until(() => r.logged(roomId, RELOADED).length === 1, "the refused join reloads the room");
      await until(() => !r.t.manager.loadedRoomIds.includes(roomId), "the reload unloads the room");
      // The page asks where it stands, then sends the same join with the same ticket, by then to the room loaded afresh.
      assert.notEqual((await joiner.me(roomId)).status, 200, "the first try did not get in");
      await r.t.manager.acquire(roomId);
      const second = await joiner.post(`/api/rooms/${roomId}/join/complete`, { ticket: held, name: `Rex ${marker}`, color: "#3e8ef7" });
      assert.equal(second.statusCode, 500, second.body);
      assert.equal(r.logged(roomId, RELOADED).length, 1, "one reload in all");
      assert.equal(r.logged(roomId, RETRYING("the same refusal from two senders")).length, 0, "no stall");
      assert.equal(r.t.manager.get(roomId)?.retrying ?? false, false);
    } finally {
      await r.lift(marker);
    }
  });

  test("17: a DM claim and a let-in the database refused are refused again with no reload", async () => {
    const { roomId: claimed, dmKey } = await quietRoom("Claims");
    const marker = await r.mark({ target: "room_ops", opType: "sys.memberJoin" });
    try {
      const claim = (c: ReturnType<Engine["client"]>) => c.post(`/api/rooms/${claimed}/dm`, { key: dmKey, name: `Co ${marker}` });
      assert.equal((await claim(r.t.client())).statusCode, 500);
      await until(() => r.logged(claimed, RELOADED).length === 1, "the claim reloads once");
      assert.equal((await claim(r.t.client())).statusCode, 500, "a second claim with the same name");
      assert.equal(r.logged(claimed, RELOADED).length, 1, "with no reload");
      // A let-in in a room of its own, since another join meeting the same refusal there would read as the build's.
      const { dm, roomId } = await quietRoom("Let in");
      assert.equal((await dm.post(`/api/rooms/${roomId}/join-mode`, { mode: "ask" })).statusCode, 200);
      const letIn = async (): Promise<number> => {
        const phone = r.t.client();
        const asked = await phone.post(`/api/rooms/${roomId}/join-requests`, { name: `Ida ${marker}`, color: "#3e8ef7" });
        assert.equal(asked.statusCode, 201, asked.body);
        const res = await dm.post(`/api/rooms/${roomId}/join-requests/${asked.json<{ requestId: string }>().requestId}/let-in`, { as: { kind: "new" } });
        return res.statusCode;
      };
      const first = await letIn();
      assert.ok(first === 500 || first === 202, `the first let-in fails or is still settling: ${first}`);
      await until(() => r.logged(roomId, RELOADED).length === 1, "the let-in reloads once");
      await until(async () => (await r.t.manager.acquire(roomId)).retrying === false, "the room is back");
      assert.equal(await letIn(), 500, "the same person let in again");
      assert.equal(r.logged(roomId, RELOADED).length, 1, "with no reload");
      assert.equal(r.logged(roomId, RETRYING("the same refusal from two senders")).length, 0);
    } finally {
      await r.lift(marker);
    }
  });

  test("18: two joins on successive loads are two senders, so the second reads as the build's", async () => {
    const { roomId } = await quietRoom("Two loads");
    const marker = await r.mark({ target: "room_ops", opType: "sys.memberJoin" });
    try {
      // Each join is the first command its load handles, so their places in handling order are the same.
      const ann = r.t.client();
      const first = await ann.post(`/api/rooms/${roomId}/join/complete`, { ticket: await ticket(ann, roomId), name: `Ann ${marker}`, color: "#3e8ef7" });
      assert.ok(first.statusCode === 500 || first.statusCode === 503, first.body);
      await until(() => r.logged(roomId, RELOADED).length === 1, "the first join reloads the room");
      await until(() => !r.t.manager.loadedRoomIds.includes(roomId), "the reload unloads the room");
      const bea = r.t.client();
      const second = bea.post(`/api/rooms/${roomId}/join/complete`, { ticket: await ticket(bea, roomId), name: `Bea ${marker}`, color: "#e3a33e" });
      await until(() => r.logged(roomId, RETRYING("the same refusal from two senders")).length === 1, "the second join stalls");
      assert.equal(r.logged(roomId, RELOADED).length, 1, "with no second reload");
      await r.lift(marker);
      assert.ok([200, 503].includes((await second).statusCode));
      await until(async () => Object.values((await r.t.manager.acquire(roomId)).committed.state.members).some((m) => m.name === `Bea ${marker}`), "the stalled join lands once lifted");
    } finally {
      await r.lift(marker);
    }
  });
});

/** Makes the `nth` insert into room_ops from now on fail as a lost connection would, once. */
function failNthOpInsert(pool: pg.Pool, seen: { seen: number }, nth: number): () => void {
  type Connect = (cb?: unknown) => Promise<pg.PoolClient> | void;
  const original = pool.connect.bind(pool) as Connect;
  (pool as { connect: unknown }).connect = (cb?: unknown) => {
    if (typeof cb === "function") return original(cb);
    return (original() as Promise<pg.PoolClient>).then((client) => {
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<pg.QueryResult>;
      return new Proxy(client, {
        get(target, prop, receiver) {
          if (prop !== "query") return Reflect.get(target, prop, receiver);
          return (text: string, values?: unknown[]) => {
            if (typeof text === "string" && /^insert into room_ops/i.test(text) && ++seen.seen === nth) {
              return Promise.reject(Object.assign(new Error("simulated failure before commit"), { code: "ECONNRESET" }));
            }
            return query(text, values);
          };
        },
      });
    });
  };
  return () => {
    (pool as { connect: unknown }).connect = original;
  };
}

