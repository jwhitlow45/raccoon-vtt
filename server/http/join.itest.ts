import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, describe, test } from "node:test";
import { MockAgent } from "undici";
import type { RoomState } from "#shared/model.ts";
import { ipKey } from "../auth/ipKey.ts";
import { randomToken, sha256 } from "#core/server/tokens.ts";
import { BusyError, PasswordHasher } from "../auth/passwords.ts";
import { hookClients, loseNextCommit, startTestApp, type TestApp, type TestClient } from "../auth/testing.ts";
import { setTurnstileDispatcherForTests } from "../auth/turnstile.ts";
import { DirectGateway, RoomFullError } from "../rooms/gateway.ts";

const PASSWORD = "owlbear-druid-wand";

/** Counts password checks, so a test can tell whether a request reached the argon2 queue. */
class CountingHasher extends PasswordHasher {
  verifies = 0;

  override verify(phc: string, ...spellings: string[]): Promise<boolean> {
    this.verifies++;
    return super.verify(phc, ...spellings);
  }
}

/**
 * What a request does on its way, in order: each statement by its verb and
 * table, each password check, and each call into the room gateway, which is
 * the only way to a room's members and sockets. How long a refusal takes is
 * the sum of these steps, so comparing the lists says what a clock on a
 * loaded machine cannot: a refused password does no more than it ever did.
 */
async function stepsOf<T>(t: TestApp, hasher: PasswordHasher, run: () => Promise<T>): Promise<{ steps: string[]; answer: T }> {
  const steps: string[] = [];
  const unhook = hookClients(t.pool, (_client, query, args) => {
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text: string }).text;
    const verb = /^\s*(\w+)/.exec(text)?.[1] ?? "";
    // Never `from min(at)`, which is inside an extract.
    const table = /\b(?:from|into|update)\s+(\w+)\b(?!\()/.exec(text)?.[1];
    steps.push(table ? `${verb} ${table}` : verb);
    return query(...args);
  });
  const hadVerify = Object.hasOwn(hasher, "verify");
  const verify = hasher.verify;
  hasher.verify = function (this: PasswordHasher, phc, ...spellings) {
    steps.push("hash");
    return verify.call(this, phc, ...spellings);
  };
  // Over whatever a test put on the gateway, and back to it after.
  const gateway = t.gateway as unknown as Record<string, unknown>;
  const own = new Map<string, unknown>();
  for (const name of new Set([...Object.getOwnPropertyNames(DirectGateway.prototype), ...Object.keys(gateway)])) {
    const call = gateway[name];
    if (name === "constructor" || typeof call !== "function") continue;
    own.set(name, Object.hasOwn(gateway, name) ? call : undefined);
    gateway[name] = (...args: unknown[]) => {
      steps.push(`gateway ${name}`);
      return (call as (...a: unknown[]) => unknown).apply(gateway, args);
    };
  }
  try {
    return { steps, answer: await run() };
  } finally {
    unhook();
    if (hadVerify) hasher.verify = verify;
    else delete (hasher as { verify?: unknown }).verify;
    for (const [name, was] of own) {
      if (was === undefined) delete gateway[name];
      else gateway[name] = was;
    }
  }
}

describe("joining as a player", () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp();
  });
  after(() => t.close());

  async function memberKinds(roomId: string): Promise<Record<string, string>> {
    const { rows } = await t.pool.query<{ state: RoomState }>("select state from room_snapshots where room_id = $1", [roomId]);
    const members = rows[0]?.state.members ?? {};
    return Object.fromEntries(Object.values(members).map((m) => [m.name, m.kind]));
  }

  test("two steps: the password gives a ticket and the player roster, the ticket gives a grant", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const first = t.client();
    const firstId = await first.join(roomId, "Ayla", PASSWORD, "#AABBCC");
    assert.equal((await first.me(roomId)).role, "player");
    assert.deepEqual(await memberKinds(roomId), { "Dungeon Master": "dm", Ayla: "player" });

    const phone = t.client();
    const step1 = await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    assert.equal(step1.statusCode, 200);
    const { ticket, players } = step1.json<{ ticket: string; players: unknown[] }>();
    assert.match(ticket, /^[A-Za-z0-9_-]{43}$/);
    // Players only, name, color and whether they are online, never the DM.
    assert.deepEqual(players, [{ id: firstId, name: "Ayla", color: "#aabbcc", online: false }]);
    assert.ok(phone.token, "a session is created when the password is right");
    assert.equal((await phone.me(roomId)).status, 403, "no grant before step two");

    const step2 = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: firstId });
    assert.equal(step2.statusCode, 200);
    const joined = step2.json<{ roomId: string; memberId: string; role: string; member: { id: string; name: string; color: string; kind: string } }>();
    assert.deepEqual(
      { roomId: joined.roomId, memberId: joined.memberId, role: joined.role },
      { roomId, memberId: firstId, role: "player" },
    );
    // The answer carries the member the way GET /me does, since the join page goes on with it.
    assert.deepEqual(
      { id: joined.member.id, name: joined.member.name, color: joined.member.color, kind: joined.member.kind },
      { id: firstId, name: "Ayla", color: "#aabbcc", kind: "player" },
    );
    const me = await phone.me(roomId);
    assert.equal(me.role, "player");
    assert.equal(me.memberId, firstId);

    // Single use.
    const again = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: firstId });
    assert.equal(again.statusCode, 403);
    assert.equal(again.json<{ error: string }>().error, "bad_ticket");
  });

  test("step one carries every DM's current color, and no DM name or id", async () => {
    const owner = t.client();
    const { roomId, dmKey } = await owner.createRoom();
    const ownerId = (await owner.me(roomId)).memberId;
    assert.ok(ownerId);
    await t.client().join(roomId, "Pip", PASSWORD, "#30a46c");
    const bram = t.client();
    const claim = await bram.post(`/api/rooms/${roomId}/dm`, { key: dmKey, name: "Bram" });
    assert.equal(claim.statusCode, 200, claim.body);
    const bramId = claim.json<{ memberId: string }>().memberId;

    const step1 = async () => {
      const res = await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
      assert.equal(res.statusCode, 200, res.body);
      return { body: res.body, json: res.json<{ ticket: string; players: Array<{ name: string }>; dmColors: string[] }>() };
    };

    // Both DMs start in the crest yellow: one entry per DM, in join order.
    const fresh = await step1();
    assert.deepEqual(Object.keys(fresh.json).sort(), ["dmColors", "players", "ticket"]);
    assert.deepEqual(fresh.json.dmColors, ["#f7df00", "#f7df00"]);
    assert.deepEqual(fresh.json.players.map((p) => p.name), ["Pip"]);

    // The owner picks blue in the Members color picker, a member.update the room writes to its snapshot.
    await t.pool.query(
      "update room_snapshots set state = jsonb_set(state, array['members', $2::text, 'color'], to_jsonb($3::text)) where room_id = $1",
      [roomId, ownerId, "#3e8ef7"],
    );
    const changed = await step1();
    assert.deepEqual(changed.json.dmColors, ["#3e8ef7", "#f7df00"]);
    for (const secret of [ownerId, bramId, "Dungeon Master", "Bram"]) {
      assert.ok(!changed.body.includes(secret), `step one names a DM: ${secret}`);
    }
  });

  test("a wrong password gives no ticket, no roster and no session", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const c = t.client();
    const res = await c.post(`/api/rooms/${roomId}/join`, { password: "wrong-password" });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), { error: "bad_password" });
    assert.equal(c.token, undefined);
    assert.equal((await c.post("/api/rooms/ZZZZZZZZ/join", { password: PASSWORD })).statusCode, 404);
  });

  test("a password the app made is taken with spaces for its hyphens and with capitals, one a person chose only as they wrote it", async () => {
    const room = async (password: string) => (await t.client().createRoom("Test room", password)).roomId;
    const status = async (roomId: string, password: string) => (await t.client().post(`/api/rooms/${roomId}/join`, { password })).statusCode;
    const made = await room(PASSWORD);
    for (const typed of [PASSWORD, "owlbear druid wand", "OWLBEAR-DRUID-WAND", " Owlbear  druid\u2014Wand "]) assert.equal(await status(made, typed), 200, typed);
    for (const typed of ["owlbear druid", "owlbeardruidwand", "druid owlbear wand", "owlbear druid wands"]) assert.equal(await status(made, typed), 403, typed);
    const chosen = await room("Our Tuesday Game");
    assert.equal(await status(chosen, "Our Tuesday Game"), 200);
    for (const typed of ["our tuesday game", "Our-Tuesday-Game", "OUR TUESDAY GAME"]) assert.equal(await status(chosen, typed), 403, typed);
    // Three of the list's words, but written by a person with spaces and capitals: still exactly theirs.
    const alike = await room("Owlbear Druid Wand");
    assert.equal(await status(alike, "Owlbear Druid Wand"), 200);
    for (const typed of ["owlbear druid wand", PASSWORD]) assert.equal(await status(alike, typed), 403, typed);
  });

  test("continuing as a DM member is refused", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const dmMemberId = (await dm.me(roomId)).memberId;
    assert.ok(dmMemberId);
    const c = t.client();
    const { ticket } = (await c.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    const res = await c.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: dmMemberId });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json<{ error: string }>().error, "not_a_player");
    assert.equal((await c.me(roomId)).status, 403);
    // A member no longer in the room reads as removed, as on the DM claim path.
    const unknown = await c.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: "no-such-member" });
    assert.equal(unknown.statusCode, 409);
    assert.equal(unknown.json<{ error: string }>().error, "member_removed");
    // A refused member does not use up the ticket.
    const ok = await c.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Bram", color: "#112233" });
    assert.equal(ok.statusCode, 200);
    const bram = ok.json<{ memberId: string; member: { id: string; name: string; kind: string } }>();
    assert.equal(bram.member.id, bram.memberId);
    assert.equal(bram.member.name, "Bram");
    assert.equal(bram.member.kind, "player");
  });

  test("a member the DM removed reads as removed, before or after the grant is written, and the ticket still joins someone new", async () => {
    const owner = t.client();
    const { roomId } = await owner.createRoom();
    const pipId = await t.client().join(roomId, "Pip");
    const quinId = await t.client().join(roomId, "Quin");
    const phone = t.client();
    const { ticket } = (await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();

    // Removed while the roster was open: refused before the ticket is used.
    assert.equal((await owner.delete(`/api/rooms/${roomId}/members/${pipId}`)).statusCode, 204);
    const before = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: pipId });
    assert.equal(before.statusCode, 409);
    assert.equal(before.json<{ error: string }>().error, "member_removed");

    // Removed while the grant was being written: the grant is given up and the ticket comes back.
    const getMember = t.gateway.getMember;
    t.gateway.getMember = async (room, member) => {
      t.gateway.getMember = getMember;
      await t.gateway.removeMember(room, member);
      return getMember.call(t.gateway, room, member);
    };
    try {
      const during = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: quinId });
      assert.equal(during.statusCode, 409);
      assert.equal(during.json<{ error: string }>().error, "member_removed");
    } finally {
      t.gateway.getMember = getMember;
    }
    assert.equal((await phone.me(roomId)).status, 403);

    const fresh = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Rook", color: "#112233" });
    assert.equal(fresh.statusCode, 200, fresh.body);
    assert.equal((await phone.me(roomId)).role, "player");
  });

  test("a member that was ever a DM cannot be continued, even once it is a player again", async () => {
    const owner = t.client();
    const { roomId, dmKey } = await owner.createRoom();
    // A player who claimed DM with the key, then had it removed.
    const ayla = t.client();
    const aylaId = await ayla.join(roomId, "Ayla");
    assert.equal((await ayla.post(`/api/rooms/${roomId}/dm`, { key: dmKey })).statusCode, 200);
    assert.equal((await owner.delete(`/api/rooms/${roomId}/dm/members/${aylaId}`)).statusCode, 204);
    // A co-DM made by the key, then kicked.
    const bram = t.client();
    const claim = await bram.post(`/api/rooms/${roomId}/dm`, { key: dmKey, name: "Bram" });
    assert.equal(claim.statusCode, 200, claim.body);
    const bramId = claim.json<{ memberId: string }>().memberId;
    assert.equal((await owner.delete(`/api/rooms/${roomId}/members/${bramId}/grants`)).statusCode, 204);
    assert.deepEqual(await memberKinds(roomId), { "Dungeon Master": "dm", Ayla: "player", Bram: "player" });
    const cato = t.client();
    const catoId = await cato.join(roomId, "Cato");

    const phone = t.client();
    const step1 = await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    const { ticket, players } = step1.json<{ ticket: string; players: Array<{ id: string }> }>();
    assert.deepEqual(players.map((p) => p.id), [catoId]);
    for (const formerDm of [aylaId, bramId]) {
      const res = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: formerDm });
      assert.equal(res.statusCode, 403);
      assert.equal(res.json<{ error: string }>().error, "not_a_player");
    }
    assert.equal((await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: catoId })).statusCode, 200);
  });

  test("a ticket from room A is refused at room B, and stays usable at A", async () => {
    const dm = t.client();
    const a = await dm.createRoom("A");
    const b = await dm.createRoom("B");
    const c = t.client();
    const { ticket } = (await c.post(`/api/rooms/${a.roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    const wrongRoom = await c.post(`/api/rooms/${b.roomId}/join/complete`, { ticket, name: "Cy", color: "#112233" });
    assert.equal(wrongRoom.statusCode, 403);
    assert.equal((await c.me(b.roomId)).status, 403);
    const right = await c.post(`/api/rooms/${a.roomId}/join/complete`, { ticket, name: "Cy", color: "#112233" });
    assert.equal(right.statusCode, 200);
  });

  test("a ticket presented by another session is refused", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const verified = t.client();
    const { ticket } = (await verified.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();

    // Another device with its own session, and one with no session at all.
    const other = t.client();
    await other.join(roomId, "Other");
    const stolen = await other.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Thief", color: "#112233" });
    assert.equal(stolen.statusCode, 403);
    const anonymous = await t.client().post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Thief", color: "#112233" });
    assert.equal(anonymous.statusCode, 401);

    const own = await verified.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Owner", color: "#112233" });
    assert.equal(own.statusCode, 200);
    assert.equal((await memberKinds(roomId)).Thief, undefined);
  });

  test("a ticket is refused after a password change", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const c = t.client();
    const { ticket } = (await c.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    // Change the epoch directly, as a password change racing this join would,
    // so the check under the row lock is what refuses it.
    await t.pool.query("update rooms set player_epoch = player_epoch + 1 where id = $1", [roomId]);
    const res = await c.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Late", color: "#112233" });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json<{ error: string }>().error, "stale_ticket");
    assert.equal((await c.me(roomId)).status, 403);
    // The refusal is answered at once, and its member comes off right behind it.
    for (let i = 0; i < 50 && (await memberKinds(roomId)).Late !== undefined; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal((await memberKinds(roomId)).Late, undefined);
  });

  test("an expired ticket is refused", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const c = t.client();
    const { ticket } = (await c.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    const realNow = Date.now;
    Date.now = () => realNow() + 5 * 60_000;
    try {
      const res = await c.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Slow", color: "#112233" });
      assert.equal(res.statusCode, 403);
    } finally {
      Date.now = realNow;
    }
  });

  test("a DM device cannot join as a player over its DM grant", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const { ticket } = (await dm.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    const res = await dm.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Sneaky", color: "#112233" });
    assert.equal(res.statusCode, 409);
    assert.equal((await dm.me(roomId)).role, "dm");
  });

  test("bad names and colors are refused", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const c = t.client();
    const { ticket } = (await c.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    for (const body of [
      { ticket, name: "", color: "#112233" },
      { ticket, name: "  ", color: "#112233" },
      { ticket, name: "Bell\u0007", color: "#112233" },
      { ticket, name: "DM\u202E Bram", color: "#112233" },
      { ticket, name: "Ok", color: "red" },
      { ticket, name: "x".repeat(81), color: "#112233" },
      { ticket },
    ]) {
      const res = await c.post(`/api/rooms/${roomId}/join/complete`, body);
      assert.equal(res.statusCode, 400, JSON.stringify(body));
    }
  });
});

describe("a join before its password is right, and who may continue as whom (docs/design/design-v1-join-requests.md 5.1)", () => {
  let t: TestApp;
  const hasher = new CountingHasher();
  before(async () => {
    t = await startTestApp({ hasher });
  });
  after(() => t.close());

  /** Who the room says is online, for one test. */
  function online(...ids: string[]): void {
    t.gateway.onlineMembers = () => new Set(ids);
  }
  afterEach(() => {
    delete (t.gateway as { onlineMembers?: unknown }).onlineMembers;
  });

  /** The steps up to and with the password check, then a wrong one's: its record and nothing more. */
  const REFUSED = ["select rooms", "select rate_events", "select rate_events", "select rate_events", "select rate_events", "hash", "insert rate_events"];

  test("a wrong password takes the same steps whether the room is empty or everyone is online, and never asks about its members", async () => {
    const empty = await t.client().createRoom();
    const full = await t.client().createRoom();
    const kimId = await t.client().join(full.roomId, "Kim");
    const leeId = await t.client().join(full.roomId, "Lee");
    online(kimId, leeId);
    for (const { roomId } of [empty, full]) {
      const phone = t.client();
      const { steps, answer } = await stepsOf(t, hasher, () => phone.post(`/api/rooms/${roomId}/join`, { password: "wrong-password" }));
      assert.equal(answer.statusCode, 403);
      assert.equal(answer.body, '{"error":"bad_password"}');
      assert.deepEqual(steps, REFUSED);
      assert.equal(phone.token, undefined, "no session minted");
    }
  });

  test("three words of the app's said with spaces are one wrong try: the steps, the answer and the record of any other", async () => {
    const { roomId } = await t.client().createRoom("Test room", "badger-lantern-quill");
    const { steps, answer } = await stepsOf(t, hasher, () => t.client().post(`/api/rooms/${roomId}/join`, { password: "Owlbear druid wand" }));
    assert.equal(answer.statusCode, 403);
    assert.equal(answer.body, '{"error":"bad_password"}');
    assert.deepEqual(steps, REFUSED);
  });

  test("no refusal of a password reaches the room or answers more than its code", async () => {
    const owner = t.client();
    const { roomId } = await owner.createRoom();
    const kimId = await t.client().join(roomId, "Kim");
    online(kimId);
    const row = (sql: string, id = roomId) => t.pool.query(sql, [id]);
    const askOnly = (id: string) => row("update rooms set join_mode = 'ask_only', player_pw_hash_held = player_pw_hash, player_pw_hash = 'ask-only' where id = $1", id);
    const during = (landing: () => Promise<unknown>) => async (phc: string, password: string) => {
      const ok = await PasswordHasher.prototype.verify.call(hasher, phc, password);
      await landing();
      return ok;
    };
    const asking = await t.client().createRoom();
    await t.client().join(asking.roomId, "Kim");
    await askOnly(asking.roomId);
    const switched = await t.client().createRoom();
    const gone = await t.client().createRoom();
    const guesser = t.client();
    await t.pool.query("insert into rate_events (key, at) select $1, now() from generate_series(1, 20)", [`fail:${roomId}:${ipKey(guesser.ip)}`]);
    const crowd = t.client();
    await t.pool.query("insert into rate_events (key, at) select $1, now() from generate_series(1, 30)", [`ok:ip:${ipKey(crowd.ip)}`]);

    const cases: { what: string; roomId?: string; password?: string; from?: TestClient; verify?: PasswordHasher["verify"]; status: number; code: string }[] = [
      { what: "a wrong password", password: "wrong-password", status: 403, code: "bad_password" },
      { what: "a room that does not exist", roomId: "ZZZZZZZZ", status: 404, code: "room_not_found" },
      { what: "Only by asking", roomId: asking.roomId, status: 403, code: "asks_only" },
      { what: "an address with too many wrong passwords", from: guesser, status: 429, code: "rate_limited" },
      { what: "an address with too many joins", from: crowd, status: 429, code: "rate_limited" },
      { what: "a full hashing queue", verify: () => Promise.reject(new BusyError()), status: 429, code: "busy" },
      { what: "a switch to Only by asking as the password is checked", roomId: switched.roomId, verify: during(() => askOnly(switched.roomId)), status: 403, code: "asks_only" },
      { what: "a room deleted as the password is checked", roomId: gone.roomId, verify: during(() => row("delete from rooms where id = $1", gone.roomId)), status: 404, code: "room_not_found" },
    ];
    for (const c of cases) {
      const phone = c.from ?? t.client();
      if (c.verify) hasher.verify = c.verify;
      try {
        const { steps, answer } = await stepsOf(t, hasher, () => phone.post(`/api/rooms/${c.roomId ?? roomId}/join`, { password: c.password ?? PASSWORD }));
        assert.equal(answer.statusCode, c.status, `${c.what}: ${answer.body}`);
        const { error, retryAfter: _wait, ...rest } = answer.json<{ error: string; retryAfter?: number }>();
        assert.equal(error, c.code, c.what);
        assert.deepEqual(rest, {}, `${c.what} answers more than its code`);
        assert.deepEqual(steps.filter((s) => s.startsWith("gateway")), [], `${c.what} asks the room`);
        assert.equal(phone.token, undefined, `${c.what} minted a session`);
      } finally {
        delete (hasher as { verify?: unknown }).verify;
      }
    }
  });

  test("who is listed, in which order, and who may be continued as is the same with nobody, some or everybody online", async () => {
    const owner = t.client();
    const { roomId, dmKey } = await owner.createRoom();
    const kim = t.client();
    const kimId = await kim.join(roomId, "Kim");
    const leeId = await t.client().join(roomId, "Lee");
    // Once a DM, a player again: never listed, never continued as.
    const bram = t.client();
    const bramId = await bram.join(roomId, "Bram");
    assert.equal((await bram.post(`/api/rooms/${roomId}/dm`, { key: dmKey })).statusCode, 200);
    assert.equal((await owner.delete(`/api/rooms/${roomId}/dm/members/${bramId}`)).statusCode, 204);
    const dmId = (await owner.me(roomId)).memberId!;

    for (const here of [[], [kimId], [kimId, leeId, bramId, dmId]]) {
      online(...here);
      const phone = t.client();
      const step1 = await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
      assert.equal(step1.statusCode, 200, step1.body);
      const { ticket, players } = step1.json<{ ticket: string; players: { id: string; name: string }[] }>();
      assert.deepEqual(players.map((p) => p.name), ["Kim", "Lee"]);
      assert.ok(!step1.body.includes(bramId) && !step1.body.includes(dmId), "a DM's id, now or before, is in the answer");
      for (const refused of [bramId, dmId]) {
        const res = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: refused });
        assert.deepEqual([res.statusCode, res.json()], [403, { error: "not_a_player" }]);
      }
      // An online player is continued as at once, and keeps the device they play on.
      const { steps } = await stepsOf(t, hasher, async () => {
        const done = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, memberId: kimId });
        assert.equal(done.statusCode, 200, done.body);
        assert.deepEqual(Object.keys(done.json<object>()).sort(), ["member", "memberId", "role", "roomId"]);
      });
      assert.ok(!steps.includes("gateway onlineMembers"), "the join itself asks who is online");
      assert.deepEqual(await phone.me(roomId).then((m) => [m.role, m.memberId]), ["player", kimId]);
      assert.deepEqual(await kim.me(roomId).then((m) => [m.role, m.memberId]), ["player", kimId]);
    }
    const { rows } = await t.pool.query<{ state: RoomState }>("select state from room_snapshots where room_id = $1", [roomId]);
    assert.equal(Object.keys(rows[0]!.state.members).length, 4, "continuing adds no member");
  });
});

describe("who is online, in the right password's answer", () => {
  let t: TestApp;
  const hasher = new CountingHasher();
  before(async () => {
    t = await startTestApp({ hasher });
  });
  after(() => t.close());
  afterEach(() => {
    delete (t.gateway as { onlineMembers?: unknown }).onlineMembers;
  });

  type Step1 = { ticket: string; players: Record<string, unknown>[]; dmColors: string[] };

  test("every listed player carries it and nobody else is named, and one answer records one join", async () => {
    const owner = t.client();
    const { roomId, dmKey } = await owner.createRoom();
    const kimId = await t.client().join(roomId, "Kim", PASSWORD, "#30a46c");
    const leeId = await t.client().join(roomId, "Lee", PASSWORD, "#3e8ef7");
    const bram = t.client();
    const bramId = await bram.join(roomId, "Bram");
    assert.equal((await bram.post(`/api/rooms/${roomId}/dm`, { key: dmKey })).statusCode, 200);
    assert.equal((await owner.delete(`/api/rooms/${roomId}/dm/members/${bramId}`)).statusCode, 204);
    const dmId = (await owner.me(roomId)).memberId!;
    const asked: string[] = [];
    let here: string[] = [kimId, bramId, dmId, "someone-gone"];
    t.gateway.onlineMembers = (room) => {
      asked.push(room);
      return new Set(here);
    };

    const phone = t.client();
    const joins = async () => (await t.pool.query("select 1 from rate_events where key = any($1::text[])", [[`ok:ip:${ipKey(phone.ip)}`]])).rowCount;
    const { steps, answer } = await stepsOf(t, hasher, () => phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD }));
    assert.equal(answer.statusCode, 200, answer.body);
    const step1 = answer.json<Step1>();
    assert.deepEqual(Object.keys(step1).sort(), ["dmColors", "players", "ticket"]);
    assert.deepEqual(step1.players, [
      { id: kimId, name: "Kim", color: "#30a46c", online: true },
      { id: leeId, name: "Lee", color: "#3e8ef7", online: false },
    ]);
    for (const unlisted of [bramId, dmId, "someone-gone"]) assert.ok(!answer.body.includes(unlisted), `the answer names ${unlisted}`);
    assert.deepEqual(asked, [roomId], "asked once, about this room alone");
    assert.equal(steps.filter((s) => s === "gateway onlineMembers").length, 1);
    assert.ok(steps.indexOf("gateway onlineMembers") > steps.indexOf("hash"), "after the password");
    assert.equal(await joins(), 1);

    // Read anew by each password answer, and by nothing else on the way in.
    here = [leeId];
    const again = (await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<Step1>();
    assert.deepEqual(again.players.map((p) => p.online), [false, true]);
    assert.equal(await joins(), 2);
    asked.length = 0;
    assert.equal((await phone.get(`/api/rooms/${roomId}`)).statusCode, 200);
    assert.equal((await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket: again.ticket, memberId: kimId })).statusCode, 200);
    assert.equal((await phone.me(roomId)).memberId, kimId);
    assert.deepEqual(asked, []);
  });

  test("with no room loaded everybody is offline", async () => {
    const { roomId } = await t.client().createRoom();
    await t.client().join(roomId, "Kim");
    const step1 = (await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<Step1>();
    assert.deepEqual(step1.players.map((p) => [p.name, p.online]), [["Kim", false]]);
  });

  test("asking to join, and the DM's own list of requests, say nothing about who is online", async () => {
    const owner = t.client();
    const { roomId } = await owner.createRoom();
    const kimId = await t.client().join(roomId, "Kim", PASSWORD, "#30a46c");
    await t.pool.query("update rooms set join_mode = 'ask' where id = $1", [roomId]);
    t.gateway.onlineMembers = () => new Set([kimId]);
    const phone = t.client();
    const { steps } = await stepsOf(t, hasher, async () => {
      const asked = await phone.post(`/api/rooms/${roomId}/join-requests`, { name: "Quinn", color: "#112233" });
      assert.ok(asked.statusCode < 300, asked.body);
      assert.ok(!asked.body.includes("online"), asked.body);
      const mine = await phone.get(`/api/rooms/${roomId}/join-requests/mine`);
      assert.equal(mine.statusCode, 200, mine.body);
      assert.ok(!mine.body.includes("online"), mine.body);
    });
    assert.ok(!steps.includes("gateway onlineMembers"));
    const listed = await owner.get(`/api/rooms/${roomId}/join-requests`);
    assert.deepEqual(listed.json<{ players: unknown[] }>().players, [{ id: kimId, name: "Kim", color: "#30a46c" }]);
  });
});

describe("join/complete through admitPlayer: the member first, the grant second", () => {
  let t: TestApp;
  // A short answer bound, for the tests that hold a member op past it. Any real op on this app races the
  // bound, and a loaded machine loses that race, so every answer the other tests wait for comes from `t`.
  let bounded: TestApp;
  before(async () => {
    t = await startTestApp();
    bounded = await startTestApp({ access: { admissions: { memberMs: 100 } } });
  });
  after(async () => {
    await t.close();
    await bounded.close();
  });

  async function ticketFor(c: TestClient, roomId: string): Promise<string> {
    const res = await c.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    assert.equal(res.statusCode, 200, res.body);
    return res.json<{ ticket: string }>().ticket;
  }

  async function memberNames(roomId: string): Promise<string[]> {
    const { rows } = await t.pool.query<{ state: RoomState }>("select state from room_snapshots where room_id = $1", [roomId]);
    return Object.values(rows[0]?.state.members ?? {}).map((m) => m.name).sort();
  }

  /** Asks GET /me until the device is in, as the join page does after a busy answer. */
  async function untilIn(phone: TestClient, roomId: string): Promise<void> {
    for (let i = 0; i < 250 && (await phone.me(roomId)).status !== 200; i++) await new Promise((r) => setTimeout(r, 20));
  }

  test("between the steps the member is in the roster and no grant exists yet", async () => {
    const { roomId } = await t.client().createRoom();
    const phone = t.client();
    const ticket = await ticketFor(phone, roomId);
    const addMember = t.gateway.addMember;
    let seen: { names: string[]; grants: number } | undefined;
    t.gateway.addMember = async (room, member) => {
      await addMember.call(t.gateway, room, member);
      const grants = await t.pool.query("select 1 from grants g join sessions s on s.id = g.session_id where g.room_id = $1 and g.role = 'player'", [room]);
      seen = { names: await memberNames(room), grants: grants.rowCount ?? 0 };
    };
    try {
      const done = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" });
      assert.equal(done.statusCode, 200, done.body);
    } finally {
      t.gateway.addMember = addMember;
    }
    assert.deepEqual(seen, { names: ["Dungeon Master", "Quinn"], grants: 0 });
    assert.equal((await phone.me(roomId)).role, "player");
  });

  test("a member that has not landed within the bound answers busy with its ticket reserved, then GET /me enters", async () => {
    const { roomId } = await bounded.client().createRoom();
    const phone = bounded.client();
    const ticket = await ticketFor(phone, roomId);
    const addMember = bounded.gateway.addMember;
    let land!: () => void;
    const landed = new Promise<void>((r) => (land = r));
    bounded.gateway.addMember = async (room, member) => {
      await landed;
      await addMember.call(bounded.gateway, room, member);
    };
    try {
      const first = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" });
      assert.equal(first.statusCode, 503, first.body);
      assert.equal(first.json<{ error: string }>().error, "busy");
      // TICKET-RESERVED: a retry with it is told to wait, never bad_ticket, and nobody else can use it.
      const retry = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" });
      assert.equal(retry.statusCode, 503);
      assert.equal((await phone.me(roomId)).status, 403);
      land();
      await untilIn(phone, roomId);
    } finally {
      bounded.gateway.addMember = addMember;
    }
    assert.equal((await phone.me(roomId)).role, "player");
    assert.deepEqual(await memberNames(roomId), ["Dungeon Master", "Quinn"]);
    // The ticket was spent by the join that went through.
    const spent = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Again", color: "#112233" });
    assert.equal(spent.json<{ error: string }>().error, "bad_ticket");
  });

  test("a member op that fails after the bound gives the ticket back, and the retry joins", async () => {
    const { roomId } = await bounded.client().createRoom();
    const phone = bounded.client();
    const ticket = await ticketFor(phone, roomId);
    const addMember = bounded.gateway.addMember;
    let fail!: () => void;
    const failed = new Promise<void>((r) => (fail = r));
    bounded.gateway.addMember = async () => {
      await failed;
      throw new RoomFullError();
    };
    try {
      assert.equal((await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" })).statusCode, 503);
      fail();
    } finally {
      bounded.gateway.addMember = addMember;
    }
    const complete = () => phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" });
    // The ticket comes back once the failed op's answer lands, which a loaded machine delays, and until then a
    // retry is told the ticket is held (retry-after 1). The device asks again, as the join page does.
    let retry = await complete();
    for (let i = 0; i < 250 && retry.statusCode === 503 && retry.headers["retry-after"] === "1"; i++) {
      await new Promise((r) => setTimeout(r, 20));
      retry = await complete();
    }
    // The retry's real member op races the short bound too, so it may answer pending and land after, as the
    // join page's GET /me then finds.
    if (retry.statusCode !== 200) {
      assert.deepEqual([retry.statusCode, retry.headers["retry-after"]], [503, "2"], retry.body);
      await untilIn(phone, roomId);
    }
    assert.equal((await phone.me(roomId)).role, "player");
    assert.deepEqual(await memberNames(roomId), ["Dungeon Master", "Quinn"]);
  });

  test("a grant refused under the lock takes its new member back off and keeps the ticket", async () => {
    const owner = t.client();
    const { roomId } = await owner.createRoom();
    const phone = t.client();
    const ticket = await ticketFor(phone, roomId);
    // The password changes between the member and the grant.
    const addMember = t.gateway.addMember;
    t.gateway.addMember = async (room, member) => {
      await addMember.call(t.gateway, room, member);
      await t.pool.query("update rooms set player_epoch = player_epoch + 1 where id = $1", [room]);
    };
    try {
      const res = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" });
      assert.equal(res.json<{ error: string }>().error, "stale_ticket");
    } finally {
      t.gateway.addMember = addMember;
    }
    for (let i = 0; i < 250 && (await memberNames(roomId)).length > 1; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await memberNames(roomId), ["Dungeon Master"]);
    assert.equal((await phone.me(roomId)).status, 403);
  });

  test("a device already in answers already_in, and a password join writes exactly the rate events /join did", async () => {
    const { roomId } = await t.client().createRoom();
    const phone = t.client();
    const ticket = await ticketFor(phone, roomId);
    const count = async () => (await t.pool.query("select key from rate_events where key = any($1::text[])", [[`ok:ip:${ipKey(phone.ip)}`, `ok:room:${roomId}`]])).rowCount;
    assert.equal(await count(), 2);
    assert.equal((await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Quinn", color: "#112233" })).statusCode, 200);
    assert.equal(await count(), 2, "join/complete records nothing more");
    const second = await ticketFor(phone, roomId);
    const again = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket: second, name: "Twin", color: "#112233" });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json<{ error: string }>().error, "already_in");
  });
});

describe("the join challenge after many wrong passwords", () => {
  const TURNSTILE = { TURNSTILE_SECRET: "test-secret", TURNSTILE_SITE_KEY: "site-key" };
  let t: TestApp;
  let hasher: CountingHasher;
  let cloudflare: MockAgent;
  /** What Cloudflare was asked to verify: the token and the address it was sent with. */
  let verified: { response: string; remoteip: string }[] = [];

  before(async () => {
    hasher = new CountingHasher();
    t = await startTestApp({ env: TURNSTILE, hasher });
    cloudflare = new MockAgent();
    cloudflare.disableNetConnect();
    cloudflare
      .get("https://challenges.cloudflare.com")
      .intercept({ path: "/turnstile/v0/siteverify", method: "POST" })
      .reply(200, (opts) => {
        const form = new URLSearchParams(String(opts.body));
        const response = form.get("response") ?? "";
        verified.push({ response, remoteip: form.get("remoteip") ?? "" });
        return { success: response === "solved" };
      })
      .persist();
    setTurnstileDispatcherForTests(cloudflare);
  });
  after(async () => {
    setTurnstileDispatcherForTests(null);
    await cloudflare.close();
    await t.close();
  });

  /** Creation needs the check too while Turnstile is on. Cloudflare's record of it is cleared. */
  async function createRoom(owner = t.client(), name = "Test room"): Promise<{ roomId: string; dmKey: string }> {
    const res = await owner.post("/api/rooms", { name, playerPassword: PASSWORD, dmName: "Dungeon Master", turnstileToken: "solved" });
    assert.equal(res.statusCode, 201, res.body);
    const { roomId, dmLink } = res.json<{ roomId: string; dmLink: string }>();
    t.track(roomId);
    verified = [];
    return { roomId, dmKey: dmLink.split("#dm=")[1] ?? "" };
  }

  /** Wrong passwords on a room, each from a new address, so no per-IP limit is near. */
  async function failFromManyIps(roomId: string, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
      const res = await t.client().post(`/api/rooms/${roomId}/join`, { password: `wrong-guess-${i}` });
      assert.equal(res.statusCode, 403, res.body);
      assert.equal(res.json<{ error: string }>().error, "bad_password");
    }
  }

  async function roomFailures(roomId: string): Promise<number> {
    const { rows } = await t.pool.query<{ n: number }>("select count(*)::int as n from rate_events where key = $1", [
      `fail:room:${roomId}`,
    ]);
    return rows[0]?.n ?? 0;
  }

  test("under the threshold, joining needs no token and Cloudflare is never asked", async () => {
    const { roomId } = await createRoom();
    await failFromManyIps(roomId, 19);
    assert.equal(await roomFailures(roomId), 19);
    const res = await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    assert.equal(res.statusCode, 200, res.body);
    assert.deepEqual(verified, []);
  });

  test("at the threshold, counted across addresses, a join without a token is refused before the hash", async () => {
    const { roomId } = await createRoom();
    const other = await createRoom(t.client(), "Other room");
    // Twenty addresses with one wrong guess each: no address is near its own limit.
    await failFromManyIps(roomId, 20);

    const before = hasher.verifies;
    const c = t.client();
    for (const password of [PASSWORD, "wrong-guess"]) {
      const res = await c.post(`/api/rooms/${roomId}/join`, { password });
      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.json(), { error: "turnstile_required" });
    }
    assert.equal(hasher.verifies, before, "a challenged guess never reaches argon2");
    assert.equal(c.token, undefined, "and mints no session");
    assert.equal(await roomFailures(roomId), 20, "and is not counted as a wrong password");
    assert.deepEqual(verified, []);

    // The count is per room: the other room is not challenged.
    assert.equal((await t.client().post(`/api/rooms/${other.roomId}/join`, { password: PASSWORD })).statusCode, 200);
  });

  test("a solved check lets the join go on: the right password joins, a wrong one still counts", async () => {
    const { roomId } = await createRoom();
    await failFromManyIps(roomId, 20);

    const guesser = t.client("2001:db8:c0:1:2:3:4:5");
    const wrong = await guesser.post(`/api/rooms/${roomId}/join`, { password: "wrong-guess", turnstileToken: "solved" });
    assert.equal(wrong.statusCode, 403);
    assert.deepEqual(wrong.json(), { error: "bad_password" });
    assert.equal(await roomFailures(roomId), 21);
    const { rows } = await t.pool.query<{ n: number }>("select count(*)::int as n from rate_events where key = $1", [
      `fail:${roomId}:${ipKey(guesser.ip)}`,
    ]);
    assert.equal(rows[0]?.n, 1, "the per-IP count goes on as before");

    const player = t.client();
    const before = hasher.verifies;
    const right = await player.post(`/api/rooms/${roomId}/join`, { password: PASSWORD, turnstileToken: "solved" });
    assert.equal(right.statusCode, 200, right.body);
    assert.equal(hasher.verifies, before + 1);
    const { ticket } = right.json<{ ticket: string }>();
    const done = await player.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Ayla", color: "#3e8ef7" });
    assert.equal(done.statusCode, 200, done.body);

    // Cloudflare is sent the visitor's own address, as for room creation, not the /64 the limits count.
    assert.deepEqual(verified, [
      { response: "solved", remoteip: "2001:db8:c0:1:2:3:4:5" },
      { response: "solved", remoteip: player.ip },
    ]);
  });

  test("a token Cloudflare rejects answers turnstile_failed, before the hash and without counting", async () => {
    const { roomId } = await createRoom();
    await failFromManyIps(roomId, 20);
    const before = hasher.verifies;
    const res = await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD, turnstileToken: "forged" });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), { error: "turnstile_failed" });
    assert.equal(hasher.verifies, before);
    assert.equal(await roomFailures(roomId), 20);
    assert.deepEqual(verified.map((v) => v.response), ["forged"]);
  });

  test("no refusal at the check hashes the password or asks who is online", async () => {
    const { roomId } = await createRoom();
    const kim = t.client();
    const { ticket } = (await kim.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>();
    assert.equal((await kim.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: "Kim", color: "#30a46c" })).statusCode, 200);
    await failFromManyIps(roomId, 20);
    for (const [turnstileToken, error] of [[undefined, "turnstile_required"], ["forged", "turnstile_failed"]] as const) {
      const { steps, answer } = await stepsOf(t, hasher, () => t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD, ...(turnstileToken ? { turnstileToken } : {}) }));
      assert.deepEqual(answer.json(), { error });
      assert.deepEqual(steps.filter((s) => s === "hash" || s.startsWith("gateway")), [], error);
    }
  });

  test("Cloudflare not answering refuses the challenged join with turnstile_unavailable", async () => {
    const { roomId } = await createRoom();
    await failFromManyIps(roomId, 20);
    const down = new MockAgent();
    down.disableNetConnect();
    down.get("https://challenges.cloudflare.com").intercept({ path: "/turnstile/v0/siteverify", method: "POST" }).reply(500, "");
    setTurnstileDispatcherForTests(down);
    const before = hasher.verifies;
    try {
      const res = await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD, turnstileToken: "solved" });
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.json(), { error: "turnstile_unavailable" });
      assert.equal(hasher.verifies, before, "an unverified join never reaches argon2");
      assert.equal(await roomFailures(roomId), 20, "and is not counted");
    } finally {
      setTurnstileDispatcherForTests(cloudflare);
      await down.close();
    }
  });

  test("a wrong DM key never counts toward the room's challenge", async () => {
    const { roomId } = await createRoom();
    const res = await t.client().post(`/api/rooms/${roomId}/dm`, { key: "A".repeat(43), name: "Mallory" });
    assert.equal(res.statusCode, 403, res.body);
    assert.equal(await roomFailures(roomId), 0);
  });

  test("a challenged room locks nobody out: devices with grants and the DM link work as before", async () => {
    const owner = t.client();
    const { roomId, dmKey } = await createRoom(owner);
    const player = t.client();
    await player.join(roomId, "Bram");
    await failFromManyIps(roomId, 20);
    const challenged = await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    assert.deepEqual(challenged.json(), { error: "turnstile_required" });

    assert.equal((await player.me(roomId)).role, "player");
    assert.equal((await owner.me(roomId)).role, "dm");
    const laptop = t.client();
    assert.equal((await laptop.post(`/api/rooms/${roomId}/dm`, { key: dmKey, name: "Laptop" })).statusCode, 200);
    assert.equal((await laptop.me(roomId)).role, "dm");
  });
});

describe("the join challenge without Turnstile configured", () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp();
  });
  after(() => t.close());

  test("no number of wrong passwords makes a join need a token", async () => {
    const { roomId } = await t.client().createRoom();
    for (let i = 0; i < 20; i++) {
      assert.equal((await t.client().post(`/api/rooms/${roomId}/join`, { password: `wrong-guess-${i}` })).statusCode, 403);
    }
    await t.pool.query("insert into rate_events (key, at) select $1, now() from generate_series(1, 200)", [`fail:room:${roomId}`]);
    assert.equal((await t.client().post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).statusCode, 200);
    const wrong = await t.client().post(`/api/rooms/${roomId}/join`, { password: "wrong-guess" });
    assert.deepEqual(wrong.json(), { error: "bad_password" });
  });
});

describe("Only by asking keeps the password from letting anyone new in, on this build and an older one", () => {
  let t: TestApp;
  let hasher: CountingHasher;
  before(async () => {
    hasher = new CountingHasher();
    t = await startTestApp({ hasher });
  });
  after(() => t.close());

  /** The mode switch's own statement (server/http/joinRequests.ts), for rooms set up before its route runs. */
  async function askOnly(roomId: string): Promise<void> {
    await t.pool.query("update rooms set join_mode = 'ask_only', player_pw_hash_held = player_pw_hash, player_pw_hash = 'ask-only' where id = $1", [roomId]);
  }

  async function hashes(roomId: string): Promise<{ hash: string; held: string | null; epoch: number }> {
    const { rows } = await t.pool.query<{ player_pw_hash: string; player_pw_hash_held: string | null; player_epoch: number }>(
      "select player_pw_hash, player_pw_hash_held, player_epoch from rooms where id = $1",
      [roomId],
    );
    const row = rows[0];
    assert.ok(row);
    return { hash: row.player_pw_hash, held: row.player_pw_hash_held, epoch: row.player_epoch };
  }

  test("the room says its join mode to anyone with its ID", async () => {
    const { roomId } = await t.client().createRoom("Tuesday");
    const res = await t.client().get(`/api/rooms/${roomId}`);
    assert.deepEqual(res.json(), { roomId, name: "Tuesday", joinMode: "password" });
    await askOnly(roomId);
    assert.equal((await t.client().get(`/api/rooms/${roomId}`)).json<{ joinMode: string }>().joinMode, "ask_only");
  });

  test("the right password is refused with asks_only before the limits and the hash, and counts nothing", async () => {
    const { roomId } = await t.client().createRoom();
    await askOnly(roomId);
    const phone = t.client();
    const before = hasher.verifies;
    const res = await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    assert.equal(res.statusCode, 403);
    assert.equal(res.json<{ error: string }>().error, "asks_only");
    assert.equal(hasher.verifies, before, "nothing hashed");
    assert.equal(phone.token, undefined, "no session minted");
    const counted = await t.pool.query("select 1 from rate_events where key like $1", [`%${roomId}%`]);
    assert.equal(counted.rowCount, 0);
  });

  test("a ticket minted before the switch is refused by join/complete, and a check in flight during it is refused with no ticket and no roster", async () => {
    const { roomId } = await t.client().createRoom();
    await t.client().join(roomId, "Pip");
    const early = t.client();
    const earlyTicket = (await early.post(`/api/rooms/${roomId}/join`, { password: PASSWORD })).json<{ ticket: string }>().ticket;
    // The switch lands while this device's password is being checked.
    const during = t.client();
    const verify = hasher.verify.bind(hasher);
    hasher.verify = async (phc, password) => {
      const ok = await verify(phc, password);
      await askOnly(roomId);
      return ok;
    };
    let refused;
    try {
      refused = await during.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
    } finally {
      hasher.verify = verify;
    }
    // The mode is read again after the hash (JBO1-04): Only by asking shows the roster and the DMs' colors to no one.
    assert.equal(refused.statusCode, 403, refused.body);
    assert.deepEqual(refused.json(), { error: "asks_only" });
    assert.equal(during.token, undefined, "no session minted");
    const res = await early.post(`/api/rooms/${roomId}/join/complete`, { ticket: earlyTicket, name: "Quinn", color: "#112233" });
    assert.equal(res.statusCode, 403, res.body);
    assert.equal(res.json<{ error: string }>().error, "asks_only");
    assert.equal((await early.me(roomId)).status, 403);
  });

  test("a password change in each mode is one statement: the new hash in the right column, the epoch bumped once", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom();
    const start = await hashes(roomId);
    assert.equal((await dm.post(`/api/rooms/${roomId}/password`, { password: "badger-lantern-quill" })).statusCode, 204);
    const open = await hashes(roomId);
    assert.notEqual(open.hash, start.hash);
    assert.equal(open.held, null);
    assert.equal(open.epoch, start.epoch + 1);

    await askOnly(roomId);
    assert.equal((await dm.post(`/api/rooms/${roomId}/password`, { password: "heron-saddle-crypt" })).statusCode, 204);
    const closed = await hashes(roomId);
    assert.equal(closed.hash, "ask-only", "the sentinel stays");
    assert.ok(closed.held?.startsWith("$argon2id$"));
    assert.notEqual(closed.held, open.hash);
    assert.equal(closed.epoch, open.epoch + 1);
    assert.equal(await new PasswordHasher().verify(closed.held ?? "", "heron-saddle-crypt"), true);
  });

  test("an older build refuses the right password, opens again after its own password change, and the boot statement closes it", async () => {
    const { roomId } = await t.client().createRoom();
    await askOnly(roomId);
    const older = new PasswordHasher();
    // The older build's join query and hash check, verbatim.
    const check = async (password: string) => {
      const { rows } = await t.pool.query<{ player_pw_hash: string }>("select player_pw_hash, player_epoch from rooms where id = $1", [roomId]);
      return older.verify(rows[0]?.player_pw_hash ?? "", password);
    };
    assert.equal(await check(PASSWORD), false);
    // The older build's password change.
    await t.pool.query("update rooms set player_pw_hash = $2, player_epoch = player_epoch + 1 where id = $1", [roomId, await older.hash("otter-bridge-flint")]);
    assert.equal(await check("otter-bridge-flint"), true);
    // The whole schema file, as every boot runs it.
    await t.pool.query(await readFile(new URL("../../db/schema.sql", import.meta.url), "utf8"));
    assert.equal(await check("otter-bridge-flint"), false);
    const after = await hashes(roomId);
    assert.equal(after.hash, "ask-only");
    assert.equal(await older.verify(after.held ?? "", "otter-bridge-flint"), true, "the password an older build wrote is kept");
  });
});

describe("ask tokens are adopted by every path that makes a room session", () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp();
  });
  after(() => t.close());

  /** An ask token as an admitted ask leaves it: a row in ask_sessions, its token in the room cookie. */
  async function askToken(c: TestClient): Promise<string> {
    const token = randomToken();
    const id = randomUUID();
    await t.pool.query("insert into ask_sessions (id, token_hash, expires_at) values ($1, $2, now() + interval '1 hour')", [id, sha256(token)]);
    c.token = token;
    return id;
  }

  async function sessionOf(token: string | undefined): Promise<{ id: string; user_agent: string | null } | undefined> {
    const { rows } = await t.pool.query<{ id: string; user_agent: string | null }>("select id, user_agent from sessions where token_hash = $1", [sha256(token ?? "")]);
    return rows[0];
  }

  async function askRows(id: string): Promise<number> {
    return (await t.pool.query("select 1 from ask_sessions where id = $1", [id])).rowCount ?? 0;
  }

  test("an older build's session lookup and this build's limiter read an ask token as no session", async () => {
    const c = t.client();
    await askToken(c);
    const older = await t.pool.query("select id from sessions where token_hash = $1 and expires_at > now()", [sha256(c.token ?? "")]);
    assert.equal(older.rowCount, 0);
    assert.equal((await c.post(`/api/rooms/ABCDEFGH/join/complete`, { ticket: randomToken(), name: "Quinn", color: "#112233" })).json<{ error: string }>().error, "no_session");
  });

  test("a password join adopts the token: the same id and cookie, no second session", async () => {
    const { roomId } = await t.client().createRoom();
    const phone = t.client();
    const id = await askToken(phone);
    const token = phone.token;
    // Warm the unknown cache with the token's miss first.
    assert.equal((await phone.me(roomId)).status, 403);
    await phone.join(roomId, "Quinn");
    assert.equal(phone.token, token, "the cookie is unchanged");
    assert.equal((await sessionOf(token))?.id, id);
    assert.equal(await askRows(id), 0);
    assert.equal((await phone.me(roomId)).role, "player");
  });

  test("a password join whose COMMIT answer is lost still authenticates the adopted session at once", async () => {
    const { roomId } = await t.client().createRoom();
    const phone = t.client();
    const id = await askToken(phone);
    // Warm the unknown cache with the token's miss.
    assert.equal((await phone.me(roomId)).status, 403);
    const restore = loseNextCommit(t.pool, (sql) => sql.includes("insert into sessions"));
    try {
      const res = await phone.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
      assert.equal(res.statusCode, 500);
    } finally {
      restore();
    }
    assert.equal((await sessionOf(phone.token))?.id, id, "the promotion landed");
    // A ticket check, not no_session: the after-commit callbacks ran on the unknown outcome too.
    const next = await phone.post(`/api/rooms/${roomId}/join/complete`, { ticket: randomToken(), name: "Quinn", color: "#112233" });
    assert.equal(next.json<{ error: string }>().error, "bad_ticket");
  });

  test("a DM link adopts the token and then rotates it, keeping the id", async () => {
    const { roomId, dmKey } = await t.client().createRoom();
    const laptop = t.client();
    const id = await askToken(laptop);
    const token = laptop.token;
    const res = await laptop.post(`/api/rooms/${roomId}/dm`, { key: dmKey, name: "Bram" });
    assert.equal(res.statusCode, 200, res.body);
    assert.notEqual(laptop.token, token, "a DM claim always rotates");
    assert.equal((await sessionOf(laptop.token))?.id, id);
    assert.equal(await sessionOf(token), undefined);
    assert.equal(await askRows(id), 0);
  });

  test("a new room adopts the token", async () => {
    const c = t.client();
    const id = await askToken(c);
    const { roomId } = await c.createRoom();
    assert.equal((await sessionOf(c.token))?.id, id);
    assert.equal((await c.me(roomId)).role, "dm");
  });

  test("a display session in the room cookie never counts as a room session to adoption", async () => {
    const { roomId } = await t.client().createRoom();
    const display = randomToken();
    const displayId = randomUUID();
    await t.pool.query("insert into sessions (id, token_hash, expires_at, purpose) values ($1, $2, now() + interval '1 day', 'display')", [displayId, sha256(display)]);
    const c = t.client();
    c.token = display;
    await c.join(roomId, "Quinn");
    assert.notEqual(c.token, display, "a fresh room session, never the display's");
    assert.notEqual((await sessionOf(c.token))?.id, displayId);
    await t.pool.query("delete from sessions where id = $1", [displayId]);
  });
});
