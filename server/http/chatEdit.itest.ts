import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { EDIT_GONE } from "#shared/chatEdits.ts";
import { CHAT_EDIT_OP_VERSION } from "#shared/migrate.ts";
import type { LogEntry } from "#shared/model.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { loadRoom } from "../rooms/persistence.ts";
import { Socket, startEngine, type Engine, type TestClient } from "../rooms/testing.ts";

/**
 * An edited chat message through the whole server (shared/chatEdits.ts): who
 * gets it live, on a fresh snapshot, from the archive's pages, in a DM's View
 * as a player and in the session's file, what a refused edit is told, and the
 * stored op's replay.
 */

type Seat = { client: TestClient; id: string; socket: Socket };
type Ev = Extract<ServerMessage, { t: "ev" }>;

/** The log lines a frame carries. */
const linesOf = (ev: Ev | null): LogEntry[] => (ev?.changes ?? []).flatMap((c) => (c.key.startsWith("log:") && "value" in c ? [c.value as LogEntry] : []));
const logOf = (snapshot: Extract<ServerMessage, { t: "snapshot" }>): LogEntry[] => (snapshot.state as { log: LogEntry[] }).log;
const words = (lines: LogEntry[]) => lines.filter((e) => e.kind !== "event").map((e) => e.text);

describe("an edited chat message", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine();
  });
  after(() => t.close());

  async function seated(roomId: string, client: TestClient, id: string, device = id): Promise<Seat> {
    const socket = await t.connect(roomId, client);
    await socket.snapshot(device);
    return { client, id, socket };
  }

  /** A DM and the players Pip, Quin and Rho, every one of them connected. */
  async function table(name: string): Promise<{ roomId: string; dm: Seat; pip: Seat; quin: Seat; rho: Seat }> {
    const owner = t.client();
    const { roomId } = await owner.createRoom(name);
    const dm = await seated(roomId, owner, (await owner.me(roomId)).memberId!);
    const seats: Seat[] = [];
    for (const player of ["Pip", "Quin", "Rho"]) {
      const client = t.client();
      seats.push(await seated(roomId, client, await client.join(roomId, player)));
    }
    const [pip, quin, rho] = seats as [Seat, Seat, Seat];
    await quiet(dm, pip, quin);
    return { roomId, dm, pip, quin, rho };
  }

  /** Reads away what the seats were sent so far. */
  async function quiet(...seats: Seat[]): Promise<void> {
    for (const seat of seats) while (await seat.socket.maybe("ev"));
  }

  /** The one line an op of the seat's wrote, as its own answer carries it. */
  async function sent(seat: Seat, op: Record<string, unknown>): Promise<LogEntry> {
    const ev = await seat.socket.apply(op);
    assert.deepEqual(ev.rejects ?? [], []);
    const lines = linesOf(ev);
    assert.equal(lines.length, 1);
    return lines[0]!;
  }

  /** The live log a fresh device of the seat's gets, and all of the archive's pages, which must agree. */
  async function reads(roomId: string, client: TestClient): Promise<LogEntry[]> {
    const socket = await t.connect(roomId, client);
    const live = logOf(await socket.snapshot("fresh"));
    socket.close();
    const page = await client.get(`/api/rooms/${roomId}/log?limit=100`);
    assert.equal(page.statusCode, 200, page.body);
    const entries = page.json<{ entries: LogEntry[] }>().entries;
    const byId = (lines: readonly LogEntry[]) => new Map(lines.map((e) => [e.id, e]));
    assert.deepEqual(byId(live), byId(entries));
    return live;
  }

  async function file(roomId: string, client: TestClient): Promise<string[]> {
    const res = await client.get(`/api/rooms/${roomId}/log/export?tz=UTC`);
    assert.equal(res.statusCode, 200, res.body);
    return res.body.split("\n").filter((l) => /^- .*\*\*/.test(l)).map((l) => l.replace(/\d+:\d\d [AP]M/g, "TIME"));
  }

  test("reaches everyone who got the message and nobody else: live, on a reload, in the archive, in a preview and in the file", async () => {
    const { roomId, dm, pip, quin, rho } = await table("Slips");
    const everyone = [dm, pip, quin, rho];
    const chat = await sent(pip, { t: "log.chat", text: "I got 51" });
    const whisper = await sent(pip, { t: "log.whisper", to: [quin.id], text: "meet at the dock" });
    for (const seat of [dm, quin, rho]) await seat.socket.next("ev", (ev) => linesOf(ev).some((e) => e.id === chat.id));
    await quin.socket.next("ev", (ev) => linesOf(ev).some((e) => e.id === whisper.id));

    const publicEdit = await sent(pip, { t: "log.revise", id: chat.id, kind: "chat", text: "I got 15" });
    assert.deepEqual(publicEdit, { id: publicEdit.id, at: publicEdit.at, kind: "chat", from: pip.id, text: "I got 15", revises: chat.id });
    for (const seat of [dm, quin, rho]) assert.deepEqual(linesOf(await seat.socket.next("ev", (ev) => linesOf(ev).some((e) => e.id === publicEdit.id))), [publicEdit]);

    const privateEdit = await sent(pip, { t: "log.revise", id: whisper.id, kind: "whisper", to: [quin.id], text: "meet at the docks" });
    assert.deepEqual(privateEdit, { id: privateEdit.id, at: privateEdit.at, kind: "whisper", from: pip.id, to: [quin.id], text: "meet at the docks", revises: whisper.id });
    assert.deepEqual(linesOf(await quin.socket.next("ev", (ev) => linesOf(ev).some((e) => e.id === privateEdit.id))), [privateEdit]);
    // The others get no frame at all, so nothing tells them someone whispered.
    for (const seat of [dm, rho]) assert.equal(await seat.socket.maybe("ev"), null);

    const publicWords = ["I got 51", "I got 15"];
    const allWords = ["I got 51", "meet at the dock", "I got 15", "meet at the docks"];
    for (const seat of everyone) assert.deepEqual(words(await reads(roomId, seat.client)), seat === pip || seat === quin ? allWords : publicWords);

    const asQuin = await Socket.open(`${t.url}/ws?room=${roomId}&as=${quin.id}`, { origin: t.config.publicOrigin, cookie: `rvtt=${dm.client.token}`, "cf-connecting-ip": dm.client.ip, "user-agent": "chat-edit-itest" });
    assert.deepEqual(words(logOf(await asQuin.snapshot("preview"))), publicWords, "View as a player");
    asQuin.close();
    const previewed = await dm.client.get(`/api/rooms/${roomId}/log?limit=100&as=${quin.id}`);
    assert.equal(previewed.statusCode, 200, previewed.body);
    assert.deepEqual(words(previewed.json<{ entries: LogEntry[] }>().entries), publicWords, "View as a player's older messages");

    const publicFile = ["- TIME **Pip**: I got 51", "- TIME **Pip** (edited the TIME message): I got 15"];
    for (const seat of [dm, rho]) assert.deepEqual(await file(roomId, seat.client), publicFile);
    assert.deepEqual(await file(roomId, pip.client), [publicFile[0], "- TIME **Pip** (whisper to Quin): meet at the dock", publicFile[1], "- TIME **Pip** (whisper to Quin, edited the TIME whisper): meet at the docks"]);
    assert.deepEqual(await file(roomId, quin.client), [publicFile[0], "- TIME **Pip** (whisper to you): meet at the dock", publicFile[1], "- TIME **Pip** (whisper to you, edited the TIME whisper): meet at the docks"]);
  });

  test("a refused edit reads the same for another's whisper, another's chat, an edit and an id never written, and nobody hears of it", async () => {
    const { roomId, dm, pip, quin, rho } = await table("Refusals");
    const chat = await sent(pip, { t: "log.chat", text: "hello" });
    const whisper = await sent(pip, { t: "log.whisper", to: [quin.id], text: "psst" });
    const edit = await sent(pip, { t: "log.revise", id: chat.id, kind: "chat", text: "hello!" });
    const everyone = async () => {
      const held: LogEntry[][] = [];
      for (const seat of [dm, pip, quin, rho]) held.push(await reads(roomId, seat.client));
      return held;
    };
    const before = await everyone();
    await quiet(dm, quin, rho);

    const asked = [
      { id: whisper.id, kind: "whisper", to: [quin.id] },
      { id: whisper.id, kind: "chat" },
      { id: chat.id, kind: "chat" },
      { id: chat.id, kind: "whisper", to: [quin.id] },
      { id: edit.id, kind: "chat" },
      { id: "999999:0", kind: "chat" },
      { id: "999999:0", kind: "whisper", to: [quin.id] },
    ];
    const refusal = (ev: Ev) => (ev.rejects ?? []).map(({ n: _n, ...rest }) => rest);
    for (const seat of [rho, dm]) {
      for (const names of asked) {
        const ev = await seat.socket.apply({ t: "log.revise", ...names, text: "mine now" });
        assert.deepEqual(refusal(ev), [{ code: "gone", message: EDIT_GONE }], `${seat === dm ? "the DM" : "Rho"}: ${JSON.stringify(names)}`);
        assert.deepEqual(ev.changes ?? [], []);
      }
    }
    // The sender's own page, with one message's id and the other's people.
    for (const names of [asked[1]!, asked[3]!, asked[4]!, { id: whisper.id, kind: "whisper", to: [quin.id, dm.id] }]) {
      assert.deepEqual(refusal(await pip.socket.apply({ t: "log.revise", ...names, text: "for Quin alone" })), [{ code: "gone", message: EDIT_GONE }], JSON.stringify(names));
    }
    for (const seat of [dm, pip, quin, rho]) assert.equal(await seat.socket.maybe("ev"), null);
    assert.deepEqual(await everyone(), before);
  });

  test("a whisper whose recipient was removed takes its edit for its sender alone, and a stored edit replays the same", async () => {
    const { roomId, dm, pip, quin, rho } = await table("Gone home");
    const whisper = await sent(pip, { t: "log.whisper", to: [quin.id], text: "psst" });
    assert.equal((await dm.client.delete(`/api/rooms/${roomId}/members/${quin.id}`)).statusCode, 204);
    await quin.socket.closed;
    const edit = await sent(pip, { t: "log.revise", id: whisper.id, kind: "whisper", to: [quin.id], text: "psst!" });
    assert.deepEqual(edit.to, [quin.id], "its people stay the message's own");
    assert.equal((await quin.client.get(`/api/rooms/${roomId}/log?limit=100`)).statusCode, 403);
    const late = t.client();
    await late.join(roomId, "Quin");
    for (const client of [dm.client, rho.client, late]) assert.deepEqual(words(await reads(roomId, client)), []);
    const mine = await reads(roomId, pip.client);
    assert.deepEqual(words(mine), ["psst", "psst!"]);

    // The room as a crash leaves it: its last snapshot and the ops since, played again.
    const { rows } = await t.pool.query<{ op_version: number }>("select op_version from room_ops where room_id = $1 and op->>'t' = 'log.revise'", [roomId]);
    assert.deepEqual(rows, [{ op_version: CHAT_EDIT_OP_VERSION }]);
    const replayed = await loadRoom(t.pool, roomId);
    assert.ok(replayed && !replayed.replayFailed);
    assert.deepEqual(replayed.state.log.find((e) => e.id === edit.id), edit);
    // And after a clean stop, from the snapshot it writes, where the next edit counts the one before.
    await t.restart();
    assert.deepEqual(await reads(roomId, pip.client), mine);
    const again = await seated(roomId, pip.client, pip.id, "another device");
    assert.equal((await sent(again, { t: "log.revise", id: whisper.id, kind: "whisper", to: [quin.id], text: "psst?" })).revises, whisper.id);
    assert.deepEqual((await again.socket.apply({ t: "log.revise", id: whisper.id, kind: "whisper", to: [quin.id], text: "psst?" })).changes ?? [], [], "the same words again write nothing");
  });
});
