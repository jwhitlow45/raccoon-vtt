import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import type { LogEntry } from "#shared/model.ts";
import { applyChanges, stableStringify, type ProjectedState } from "#shared/project.ts";
import { PREVIEW_IDS, type Change, type Op, type PreviewAudience, type ServerMessage } from "#shared/protocol.ts";
import { formatDisplayCode } from "../auth/displaySessions.ts";
import { Socket, startEngine, type Engine, type TestClient } from "./testing.ts";

/**
 * The DM's view as the party and as the TV, over real sockets
 * (docs/design/design-v1-audience-previews.md 5 and 7): `/ws?preview=party`
 * and `preview=tv` open for the DM's grant alone, with nobody joined, hold
 * what a real table display's socket holds and none of the DM's secrets,
 * can do nothing in the room, and end with the DM's grant.
 */

const actor = (dmNotes = "") => ({ hp: { cur: 12, max: 12, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 2, passivePerception: 12, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes });
const KINDS = Object.keys(PREVIEW_IDS) as PreviewAudience[];

/** A socket and the view its page would hold: its snapshot with every `ev` since folded in. */
type Seat = { socket: Socket; you: Extract<ServerMessage, { t: "snapshot" }>["you"]; watermark: number; view: ProjectedState };

/** Says hello as the app's page does, which asks for an id key: only a member's own socket is given one. */
async function seat(socket: Socket, clientId: string): Promise<Seat> {
  socket.send({ t: "hello", clientId, resumeFrom: 1, sealIds: true });
  const snap = await socket.next("snapshot");
  return { socket, you: snap.you, watermark: snap.watermark, view: snap.state as ProjectedState };
}

/** A socket at `query`, with everything the client's browser holds: its room cookie and a display's. */
function open(t: Engine, client: TestClient, roomId: string, query: string): Promise<Socket> {
  return Socket.open(`${t.url}/ws?room=${roomId}&${query}`, { origin: t.config.publicOrigin, cookie: client.cookieHeader(), "cf-connecting-ip": client.ip, "user-agent": "preview-party-itest" });
}

/** Folds every `ev` the seat was sent, up to the first that writes `key`, to `x` when one is given. */
async function until(s: Seat, key: string, x?: number): Promise<void> {
  for (;;) {
    const msg = s.socket.received.shift() ?? (await s.socket.next("ev"));
    if (msg.t !== "ev") continue;
    s.view = applyChanges(s.view, msg.changes as Change[]);
    if (msg.changes.some((c) => c.key === key && (x === undefined || ("value" in c && (c.value as { x?: number }).x === x)))) return;
  }
}

async function ok(socket: Socket, op: Op | Record<string, unknown>): Promise<void> {
  assert.deepEqual((await socket.apply(op)).rejects ?? [], [], String(op.t));
}

/** A room where nobody joined: a dark scene with fog, on it Thorn with a torch, whom nobody plays and the DM put in the party, a goblin in the dark and one the DM hid, and lines in the log. */
async function prepared(t: Engine, name: string) {
  const dm = t.client();
  const { roomId } = await dm.createRoom(name);
  const dmSocket = await t.connect(roomId, dm);
  const snap = await dmSocket.snapshot("dm-device");
  const sceneId = (snap.state as ProjectedState).meta.playerSceneId!;
  const ids = { thorn: uuidv7(), token: uuidv7(), goblin: uuidv7(), lurker: uuidv7(), marker: uuidv7() };
  const token = (id: string, over: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId, kind: "monster", size: "medium", name: "Goblin", x: 25, y: 15, actor: { inline: actor("Fears fire.") }, ...over } });
  for (const op of [
    { t: "scene.update", sceneId, patch: { fogEnabled: true, vision: { on: true, light: "dark" } } },
    { t: "character.create", character: { id: ids.thorn, name: "Thorn", size: "medium", ownerIds: [], party: true, actor: actor("The lost heir.") } },
    token(ids.token, { kind: "pc", name: "Thorn", x: 4, y: 5, actor: { ref: ids.thorn }, light: { bright: 10, dim: 10 } }),
    token(ids.goblin, {}),
    token(ids.lurker, { name: "Lurker", x: 5, y: 5, visibility: "dm" }),
    token(ids.marker, { kind: "object", name: "Marker", x: 15, y: 18, fogExempt: true }),
    { t: "log.chat", text: "Welcome, everyone" },
    { t: "dice.roll", tag: uuidv7(), to: "dm", rolls: [{ formula: "1d20", label: "Secret check" }] },
    { t: "actor.hp", target: { characterId: ids.thorn }, change: { kind: "damage", amount: 3 } },
  ]) await ok(dmSocket, op);
  let x = 15;
  return {
    roomId,
    sceneId,
    ids,
    dm,
    dmId: snap.you.memberId,
    dmSocket,
    view: async (kind: PreviewAudience) => seat(await open(t, dm, roomId, `preview=${kind}`), `view-${kind}`),
    /** The table display, paired and connected. */
    tv: async () => {
      const client = t.client();
      const code = await dm.post(`/api/rooms/${roomId}/display/code`);
      assert.equal((await client.post("/api/display/redeem", { code: formatDisplayCode(code.json<{ code: string }>().code) })).statusCode, 200);
      return { client, ...(await seat(await t.connectDisplay(roomId, client), "tv")) };
    },
    /** Moves the marker, which every seat holds, and folds each seat's events up to the move. */
    sync: async (seats: Seat[]) => {
      x = x === 15 ? 16 : 15;
      await ok(dmSocket, { t: "token.move", tokenId: ids.marker, x, y: 18 });
      for (const s of seats) await until(s, `token:${ids.marker}`, x);
    },
  };
}

describe("the DM's view as the party and as the TV", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine({ rooms: { idleUnloadMs: 60_000, actor: { grantRecheckMs: 300 } } });
  });
  after(() => t.close());

  test("both open with nobody joined, on the players' scene, with what a real display holds and nothing of the DM's", async () => {
    const r = await prepared(t, "Prepared alone");
    const [party, tv] = [await r.view("party"), await r.view("tv")];
    for (const [kind, s] of [["party", party], ["tv", tv]] as const) {
      assert.deepEqual(s.you, { memberId: PREVIEW_IDS[kind], role: "player", sceneId: r.sceneId }, "no id key, and never a real display's role");
      assert.equal(s.watermark, 0);
      assert.deepEqual(Object.keys(s.view.members), [r.dmId], "the roster is the DM's alone");
      assert.deepEqual(s.view.log, [], "no line, whoever it is for");
      assert.deepEqual(Object.keys(s.view.tokens).sort(), [r.ids.token, r.ids.marker].sort(), "Thorn by torchlight, and neither goblin");
      assert.ok(Object.keys(s.view.sight ?? {}).length > 0, "what the torch lights");
      const text = JSON.stringify(s.view);
      for (const secret of ["dmNotes", "The lost heir.", "Fears fire.", "Lurker", r.ids.lurker, r.ids.goblin, "Secret check"]) assert.ok(!text.includes(secret), `${kind}: ${secret}`);
    }
    const member = await seat(await t.connect(r.roomId, r.dm), "dm-tablet");
    assert.equal(typeof member.you.idKey, "string", "a member's own socket that asks is given one");
    member.socket.close();
    const real = await r.tv();
    const seats = [party, tv, real];
    const same = (when: string) => {
      for (const s of [party, tv]) assert.equal(stableStringify(s.view), stableStringify(real.view), `${when}: a real display holds the same`);
    };
    same("as it opened");
    await ok(r.dmSocket, { t: "token.move", tokenId: r.ids.token, x: 24, y: 14 });
    await r.sync(seats);
    assert.ok(r.ids.goblin in party.view.tokens, "the goblin by torchlight");
    same("after the torch moved to the goblin");
    await ok(r.dmSocket, { t: "character.update", characterId: r.ids.thorn, patch: { party: false } });
    await r.sync(seats);
    assert.deepEqual(Object.keys(party.view.tokens), [r.ids.marker], "dark again, as Thorn left the party");
    same("after Thorn left the party");
    for (const s of seats) s.socket.close();
  });

  test("a blackout withholds the table, and both follow the players to another scene while the DM looks elsewhere", async () => {
    const r = await prepared(t, "Elsewhere");
    const seats = [await r.view("party"), await r.view("tv")];
    await ok(r.dmSocket, { t: "view.blackout", blackout: true });
    for (const s of seats) {
      await until(s, "meta");
      assert.equal(s.view.meta.view.blackout, true);
      assert.deepEqual([Object.keys(s.view.tokens), Object.keys(s.view.fogTiles), Object.keys(s.view.sight ?? {})], [[], [], []], "nothing of the table behind it");
    }
    const late = await r.view("party");
    assert.deepEqual([late.view.meta.view.blackout, Object.keys(late.view.tokens)], [true, []], "one opened behind it too");
    await ok(r.dmSocket, { t: "view.blackout", blackout: false });
    await r.sync(seats);
    for (const s of seats) assert.ok(r.ids.token in s.view.tokens);

    const mat = uuidv7();
    await ok(r.dmSocket, { t: "scene.create", scene: { id: mat, name: "Battle mat", bounds: { w: 20, h: 20 } } });
    await r.sync(seats);
    for (const s of seats) assert.ok(!(mat in s.view.scenes), "a scene players are not on");
    await ok(r.dmSocket, { t: "room.setPlayerScene", sceneId: mat });
    for (const s of seats) {
      await until(s, "meta");
      assert.deepEqual([s.view.meta.playerSceneId, Object.keys(s.view.scenes), Object.keys(s.view.tokens)], [mat, [mat], []]);
    }
    for (const s of [...seats, late]) s.socket.close();
  });

  test("players come and go beside them, and nobody is told of them", async () => {
    const r = await prepared(t, "Nobody extra");
    const pip = t.client();
    const pipId = await pip.join(r.roomId, "Pip");
    const pipSocket = await t.connect(r.roomId, pip);
    await pipSocket.snapshot("pip-device");
    assert.deepEqual((await pipSocket.next("presence")).online, [r.dmId, pipId].sort());
    const real = await r.tv();
    await r.dmSocket.next("presence", (m) => m.displays === 1);
    await Promise.all([r.dmSocket, pipSocket, real.socket].map((s) => s.reached()));
    for (const s of [r.dmSocket, pipSocket, real.socket]) s.received.length = 0;

    for (let i = 0; i < 3; i++) {
      for (const kind of KINDS) {
        const s = await r.view(kind);
        assert.deepEqual((await s.socket.next("presence")).online, [r.dmId, pipId].sort(), "the preview itself is told who is online");
        s.socket.close();
        await s.socket.closed;
      }
    }
    const [party, tv] = [await r.view("party"), await r.view("tv")];
    await Promise.all([r.dmSocket, pipSocket, real.socket].map((s) => s.reached()));
    for (const [who, s] of [["the DM", r.dmSocket], ["Pip", pipSocket], ["the display", real.socket]] as const) assert.deepEqual(s.received.map((m) => m.t), [], `${who} was sent nothing`);
    const state = await (await t.manager.acquire(r.roomId)).read((s) => s);
    assert.deepEqual(Object.keys(state.members).sort(), [r.dmId, pipId].sort());

    // Pip leaves: a view as Pip ends, and these stand.
    const asPip = await seat(await open(t, r.dm, r.roomId, `as=${pipId}`), "as-pip");
    assert.equal((await r.dm.delete(`/api/rooms/${r.roomId}/members/${pipId}`)).statusCode, 204);
    assert.equal((await asPip.socket.waitClosed()).code, 4003);
    await r.sync([party, tv]);
    for (const s of [party, tv]) {
      assert.deepEqual(Object.keys(s.view.members), [r.dmId]);
      assert.equal(s.socket.closeCode, null);
      s.socket.close();
    }
  });

  test("only the DM may open one, by `preview=` and no other way", async () => {
    const r = await prepared(t, "Who may");
    const pip = t.client();
    await pip.join(r.roomId, "Pip");
    const { client: tv } = await r.tv();
    // A player whose browser is the table's TV too.
    pip.displayToken = tv.displayToken;
    for (const kind of KINDS) {
      for (const [who, client] of [["a player and the TV", pip], ["the TV", tv], ["nobody", t.client()]] as const) await assert.rejects(open(t, client, r.roomId, `preview=${kind}`), /upgrade refused: 403/, `${kind} by ${who}`);
      const id = encodeURIComponent(PREVIEW_IDS[kind]);
      await assert.rejects(open(t, r.dm, r.roomId, `as=${id}`), /upgrade refused: 403/, `${kind} as a member`);
      await assert.rejects(open(t, r.dm, r.roomId, `preview=${kind}&as=display`), /upgrade refused: 403/, `${kind} as a display`);
      assert.equal((await r.dm.get(`/api/rooms/${r.roomId}/log?as=${id}`)).statusCode, 403, `${kind} has no log pages`);
    }
    await assert.rejects(open(t, r.dm, r.roomId, "preview=dm"), /upgrade refused: 403/);
    // Another room's DM.
    const other = t.client();
    await other.createRoom("Another table");
    await assert.rejects(open(t, other, r.roomId, "preview=party"), /upgrade refused: 403/, "another room's DM");
  });

  for (const kind of KINDS) {
    for (const [what, msg] of [
      ["an op", { t: "op", n: 1, op: { t: "log.chat", text: "from the preview" } }],
      ["a live frame", { t: "eph", sceneId: "nowhere", e: { k: "ping", x: 1, y: 1 } }],
      ["a scene request", { t: "scene", sceneId: "nowhere" }],
      ["a turn notice", { t: "turnSeen", round: 1, entry: "row" }],
    ] as const) {
      test(`${what} from the ${kind} preview closes it with 4003, and nothing comes of it`, async () => {
        const r = await prepared(t, `Read only ${kind}`);
        const s = await r.view(kind);
        s.socket.send(msg);
        assert.equal((await s.socket.waitClosed()).code, 4003);
        const log = await (await t.manager.acquire(r.roomId)).read((state) => state.log);
        assert.ok(!log.some((l: LogEntry) => l.text === "from the preview"));
      });
    }
  }

  test("both take the DM's live frames as a player does, and never the camera meant for displays", async () => {
    const r = await prepared(t, "Live");
    const real = await r.tv();
    const seats = [await r.view("party"), await r.view("tv")];
    r.dmSocket.send({ t: "eph", sceneId: r.sceneId, e: { k: "view", x: 10, y: 8, w: 20, h: 12 } });
    r.dmSocket.send({ t: "eph", sceneId: r.sceneId, e: { k: "ping", x: 5, y: 5 } });
    assert.equal((await real.socket.next("eph")).e.k, "view", "the display follows the DM's camera");
    for (const s of seats) assert.equal((await s.socket.next("eph")).e.k, "ping", "the ping came with no camera ahead of it");
    for (const s of [real, ...seats]) s.socket.close();
  });

  test("both end with the DM's grant: signed out, or made a player", async () => {
    const r = await prepared(t, "Grant");
    const { rows } = await t.pool.query<{ session_id: string }>("select session_id from grants where room_id = $1 and member_id = $2", [r.roomId, r.dmId]);
    const seats = [await r.view("party"), await r.view("tv")];
    await t.pool.query("update grants set role = 'player' where room_id = $1 and session_id = $2", [r.roomId, rows[0]!.session_id]);
    for (const s of seats) assert.equal((await s.socket.waitClosed()).code, 4001, "made a player");
    await t.pool.query("update grants set role = 'dm' where room_id = $1 and session_id = $2", [r.roomId, rows[0]!.session_id]);
    const again = [await r.view("party"), await r.view("tv")];
    await t.pool.query("delete from grants where room_id = $1 and session_id = $2", [r.roomId, rows[0]!.session_id]);
    for (const s of again) assert.equal((await s.socket.waitClosed()).code, 4001, "signed out");
  });
});
