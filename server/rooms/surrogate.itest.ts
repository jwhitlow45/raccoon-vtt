import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import fc from "fast-check";
import yauzl from "yauzl";
import yazl from "yazl";
import { uuidv7 } from "#shared/ids.ts";
import { OP_VERSION } from "#shared/migrate.ts";
import { clientMessageSchema, clientOpSchema, type Op } from "#shared/protocol.ts";
import { historyMessageSchema } from "#shared/undoContract.ts";
import { BROKEN_CHARACTER, UNSTORABLE_TEXT } from "#shared/storable.ts";
import { accepted, plantedFrame } from "#shared/storableTestutil.ts";
import { startEngine, type Engine, type Socket } from "./testing.ts";

/*
 * Text that jsonb cannot store (shared/storable.ts): half of a surrogate
 * pair alone, and U+0000. Each case here shows such text refused to its
 * sender alone and the room's commits still working, on a real database.
 */

const LONE = "a\ud800b";
const NUL = "a\u0000b";
const ID_WORDS = "not an id the room can store";

type Outcome = "taken" | "unanswered" | { refused: string } | { closed: string };

async function outcome(socket: Socket, op: Op | Record<string, unknown>, ms = 5_000): Promise<Outcome> {
  const n = socket.nextN();
  socket.op(op, n);
  const ev = await Promise.race([
    socket.next("ev", (m) => (m.acks?.includes(n) ?? false) || (m.rejects?.some((r) => r.n === n) ?? false), ms).catch(() => null),
    socket.closed.then((c) => ({ closedWith: c })),
  ]);
  if (ev && "closedWith" in ev) return { closed: `${ev.closedWith.code} ${ev.closedWith.reason}` };
  if (!ev) return "unanswered";
  const r = ev.rejects?.find((x) => x.n === n);
  return r ? { refused: `${r.code}: ${r.message}` } : "taken";
}

async function unzip(buffer: Buffer): Promise<Map<string, Buffer>> {
  const zip = await yauzl.fromBufferPromise(buffer);
  const out = new Map<string, Buffer>();
  for await (const entry of zip.eachEntry()) {
    const chunks: Buffer[] = [];
    for await (const chunk of (await zip.openReadStreamPromise(entry)) as AsyncIterable<Buffer>) chunks.push(chunk);
    out.set(entry.fileName, Buffer.concat(chunks));
  }
  return out;
}

function zipOf(entries: Record<string, string>): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  for (const [name, data] of Object.entries(entries)) zip.addBuffer(Buffer.from(data), name);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

const inline = { hp: { cur: 7, max: 7, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

describe("text the database cannot store is refused, and the room keeps committing", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine({ rooms: { idleUnloadMs: 60_000, actor: { snapshotOps: 5_000, snapshotIdleMs: 60_000, retryBaseMs: 50, retryMaxMs: 300 } } });
  });
  after(() => t.close());

  /** A room with its DM and a player Pat, who owns the character Hero and its token on the players' scene. */
  async function table(name: string) {
    const dm = t.client();
    const { roomId, dmKey } = await dm.createRoom(name);
    const dmSocket = await t.connect(roomId, dm);
    await dmSocket.snapshot("dm", undefined, undefined, OP_VERSION);
    const player = t.client();
    const pid = await player.join(roomId, "Pat");
    const pSocket = await t.connect(roomId, player);
    await pSocket.snapshot("pat", undefined, undefined, OP_VERSION);
    const state = () => t.manager.get(roomId)!.committed.state;
    const mat = state().meta.playerSceneId!;
    const cid = uuidv7();
    const tid = uuidv7();
    assert.equal(await outcome(dmSocket, { t: "character.create", character: { id: cid, name: "Hero", size: "medium", ownerIds: [pid], actor: inline } }), "taken");
    assert.equal(await outcome(dmSocket, { t: "token.create", token: { id: tid, sceneId: mat, kind: "pc", name: "Hero", size: "medium", x: 2, y: 2, actor: { ref: cid }, ownerIds: [pid] } }), "taken");
    const ops = async () => Number((await t.pool.query<{ n: string }>("select count(*)::text n from room_ops where room_id = $1", [roomId])).rows[0]!.n);
    return { dm, dmKey, roomId, dmSocket, player, pid, pSocket, state, mat, cid, tid, ops };
  }
  type Table = Awaited<ReturnType<typeof table>>;

  /** The DM's chat is taken and stored, and no commit is being retried. */
  async function keepsCommitting(r: Table, what: string): Promise<void> {
    const before = await r.ops();
    assert.equal(await outcome(r.dmSocket, { t: "log.chat", text: `after ${what}` }), "taken", `${what}: the DM's chat after it is taken`);
    assert.equal(t.manager.get(r.roomId)?.retrying, false, `${what}: no commit is retrying`);
    assert.equal(await r.ops(), before + 1, `${what}: the DM's chat is stored`);
  }

  test("a player's chat with half a character is refused to the player alone, and the room goes on", async () => {
    const r = await table("Whole chat");
    assert.equal(await outcome(r.pSocket, { t: "log.chat", text: "fine" }), "taken");
    const before = await r.ops();
    assert.deepEqual(await outcome(r.pSocket, { t: "log.chat", text: LONE }), { refused: `invalid: ${BROKEN_CHARACTER}` });
    assert.equal(await r.ops(), before, "nothing stored for it");
    assert.equal(
      r.dmSocket.received.some((m) => m.t === "ev" && (m.rejects?.length ?? 0) > 0),
      false,
      "the DM is told of no refusal",
    );
    await keepsCommitting(r, "the refused chat");
    assert.equal((await r.dm.get("/healthz")).json<{ status: string }>().status, "ok");
    // The player's next op follows on at once: the refusal took its number, so there is no gap.
    assert.equal(await outcome(r.pSocket, { t: "log.chat", text: "again" }), "taken");
    // A reconnecting device and a new player both get in.
    const dmTwo = await t.connect(r.roomId, r.dm);
    assert.ok(await dmTwo.snapshot("dm-two"));
    await t.client().join(r.roomId, "Late");
    // A restart loads the room with every chat that was taken.
    await t.restart();
    const dm3 = await t.connect(r.roomId, r.dm);
    const s = JSON.stringify((await dm3.snapshot("dm")).state);
    for (const text of ["fine", "after the refused chat", "again"]) assert.ok(s.includes(text), `${text} is in the room after a restart`);
  });

  test("every player text field refuses half a character, an id also U+0000, and the room goes on", async () => {
    const cases: Array<{ what: string; words: string; op: (r: Table, text: string) => Op | Record<string, unknown> }> = [
      { what: "log.chat text", words: BROKEN_CHARACTER, op: (_r, text) => ({ t: "log.chat", text }) },
      { what: "log.whisper text", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "log.whisper", to: [Object.values(r.state().members).find((m) => m.kind === "dm")!.id], text }) },
      { what: "member.update name", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "member.update", memberId: r.pid, name: `Pat ${text}` }) },
      { what: "character.update name", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "character.update", characterId: r.cid, patch: { name: `Hero ${text}` } }) },
      { what: "character.update actor.notes", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "character.update", characterId: r.cid, patch: { actor: { notes: text } } }) },
      { what: "character.update actor.senses", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "character.update", characterId: r.cid, patch: { actor: { senses: text } } }) },
      { what: "token.update name", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "token.update", tokenId: r.tid, patch: { name: `Hero ${text}` } }) },
      { what: "token.update notes", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "token.update", tokenId: r.tid, patch: { notes: text } }) },
      {
        what: "template.create label",
        words: BROKEN_CHARACTER,
        op: (r, text) => ({ t: "template.create", template: { id: uuidv7(), sceneId: r.mat, shape: "sphere", size: 10, origin: { x: 2.5, y: 2.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#ff8800", ownerId: r.pid, visibility: "all", label: text } }),
      },
      {
        what: "drawing.create text",
        words: BROKEN_CHARACTER,
        op: (r, text) => ({ t: "drawing.create", drawing: { id: uuidv7(), sceneId: r.mat, kind: "text", points: [3, 3, 4, 4], style: { stroke: "#30a46c", width: 2, opacity: 1 }, text, ownerId: r.pid, visibility: "all" } }),
      },
      { what: "actor.effect.add label", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "actor.effect.add", target: { characterId: r.cid }, effect: { id: uuidv7(), key: "custom", label: text } }) },
      { what: "dice.roll label", words: BROKEN_CHARACTER, op: (_r, text) => ({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d20", label: text }] }) },
      { what: "character.create name", words: BROKEN_CHARACTER, op: (r, text) => ({ t: "character.create", character: { id: uuidv7(), name: `Cade ${text}`, size: "medium", ownerIds: [r.pid], actor: inline } }) },
      { what: "dice.roll tag, half a character", words: ID_WORDS, op: (_r, text) => ({ t: "dice.roll", tag: `${uuidv7().slice(0, 30)}${text}`, to: "all", rolls: [{ formula: "1d20" }] }) },
      { what: "dice.roll tag, U+0000", words: ID_WORDS, op: (_r, text) => ({ t: "dice.roll", tag: `${uuidv7().slice(0, 30)}${text === LONE ? NUL : text}`, to: "all", rolls: [{ formula: "1d20" }] }) },
    ];
    const r = await table("Whole fields");
    for (const k of cases) {
      assert.equal(await outcome(r.pSocket, k.op(r, "plain")), "taken", `${k.what}: plain text is taken`);
      assert.deepEqual(await outcome(r.pSocket, k.op(r, LONE)), { refused: `invalid: ${k.words}` }, `${k.what}: refused in its own words`);
      await keepsCommitting(r, k.what);
    }
  });

  test("a DM step whose label cuts a name inside an emoji is recorded and undone", async () => {
    const r = await table("Whole undo labels");
    // A step's label cuts a name at 39 units, here inside the emoji. The player names their own token so, as a player may.
    const named = `${"x".repeat(38)}\ud83d\ude00tail`;
    assert.equal(await outcome(r.pSocket, { t: "token.update", tokenId: r.tid, patch: { name: named } }), "taken", "the player's rename");
    const steps: Array<[string, Op, (t: { name: string; locked?: boolean }) => boolean]> = [
      ["the DM's rename", { t: "token.update", tokenId: r.tid, patch: { name: "Hero" } } as Op, (t) => t.name === named],
      ["the DM's lock", { t: "token.update", tokenId: r.tid, patch: { locked: true } } as Op, (t) => t.locked !== true],
    ];
    for (const [what, op, undoneWell] of steps) {
      assert.equal(await outcome(r.dmSocket, op), "taken", what);
      // Read in place, since step() reads the same summaries for the head it names.
      const covered = () => r.dmSocket.received.find((m) => m.t === "history" && m.watermark >= r.dmSocket.n);
      for (const until = Date.now() + 5_000; !covered() && Date.now() < until; ) await delay(50);
      const history = covered();
      assert.equal(historyMessageSchema.safeParse(history).success, true, `${what}: the history frame reads`);
      const scope = history?.t === "history" && history.setup?.undo.head?.label.includes("x".repeat(38)) ? "setup" : "play";
      const label = history?.t === "history" ? (scope === "setup" ? history.setup?.undo.head?.label : history.play.undo.head?.label) : undefined;
      assert.equal(label?.includes(`${"x".repeat(38)}…`), true, `${what}: the label cuts before the emoji: ${label}`);
      const undone = await r.dmSocket.step("undo", scope);
      assert.equal(undone.rejects?.length ?? 0, 0, `${what}: undo is taken ${JSON.stringify(undone.rejects)}`);
      assert.equal(undoneWell(r.state().tokens[r.tid]!), true, `${what}: undone`);
    }
    await keepsCommitting(r, "the undone steps");
  });

  test("a join name, an ask name, a co-DM name and a new room's names with half a character are refused before any write", async () => {
    const dm = t.client();
    const { roomId, dmKey } = await dm.createRoom("Whole names");
    const p = t.client();
    const first = await p.post(`/api/rooms/${roomId}/join`, { password: "owlbear-druid-wand" });
    const { ticket } = first.json<{ ticket: string }>();
    const join = await p.post(`/api/rooms/${roomId}/join/complete`, { ticket, name: `Pat ${LONE}`, color: "#3e8ef7" });
    assert.equal(join.statusCode, 400, join.body);
    assert.deepEqual(join.json(), { error: "invalid_body", field: "name" });
    const ask = await t.client().post(`/api/rooms/${roomId}/join-requests`, { name: `Pat ${LONE}`, color: "#3e8ef7" });
    assert.equal(ask.statusCode, 400, ask.body);
    assert.equal(ask.json<{ field: string }>().field, "name");
    const claim = await t.client().post(`/api/rooms/${roomId}/dm`, { key: dmKey, name: `Co ${LONE}` });
    assert.equal(claim.statusCode, 400, claim.body);
    assert.equal(claim.json<{ field: string }>().field, "name");
    for (const body of [
      { name: `Room ${LONE}`, playerPassword: "owlbear-druid-wand", dmName: "DM" },
      { name: "Room plain", playerPassword: "owlbear-druid-wand", dmName: `DM ${LONE}` },
    ]) {
      const res = await t.client().post("/api/rooms", body);
      assert.equal(res.statusCode, 400, res.body);
      assert.equal(res.json<{ error: string }>().error, "invalid_body");
    }
    // The room goes on: the DM says hello, chats, and a plain join gets in.
    const dmSocket = await t.connect(roomId, dm);
    await dmSocket.snapshot("dm");
    assert.equal(await outcome(dmSocket, { t: "log.chat", text: "hi" }), "taken");
    await p.join(roomId, "Pat");
    assert.equal(t.manager.get(roomId)?.retrying, false);
  });

  test("every planted frame the schemas accept is one Postgres stores as jsonb, and the planted frames themselves often are not (property)", async () => {
    const frames = fc.sample(plantedFrame, { seed: 20_261_201, numRuns: 600 });
    let taken = 0;
    let refusedRaw = 0;
    for (const raw of frames) {
      const rawStored = await t.pool.query("select $1::jsonb", [JSON.stringify(raw)]).then(() => true, () => false);
      if (!rawStored) refusedRaw++;
      const value = accepted(raw);
      if (value === null) continue;
      taken++;
      await t.pool.query("select $1::jsonb", [JSON.stringify(value)]);
    }
    assert.ok(taken > 0 && refusedRaw > frames.length / 2, `${taken} accepted, ${refusedRaw} of ${frames.length} planted frames refused by jsonb as sent`);
  });

  test("an imported room file with half a character in it is refused as that entry, before its schema", async () => {
    const dm = t.client();
    const { roomId } = await dm.createRoom("Whole import");
    const res = await dm.get(`/api/rooms/${roomId}/export`);
    assert.equal(res.statusCode, 200, res.body);
    const file = JSON.parse((await unzip(res.rawPayload)).get("room.json")!.toString()) as { state: { meta: { name: string } } };
    file.state.meta.name = `Room ${LONE}`;
    const fields = { playerPassword: "owlbear-druid-wand", dmName: "Importer" };
    const headers = { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify(fields)).toString("base64url") };
    const imported = await t.client().request("POST", "/api/rooms/import", undefined, headers, await zipOf({ "room.json": JSON.stringify(file) }));
    assert.equal(imported.statusCode, 400, imported.body);
    assert.deepEqual(imported.json(), { error: "bad_zip", entry: "room.json" });
  });

  test("a half character in a socket frame is refused, as raw bytes or as an escape", async () => {
    const r = await table("Whole frames");
    // CESU-8 bytes of U+D800 (ED A0 80) inside a JSON string, sent as a text frame.
    const raw = Buffer.concat([Buffer.from('{"t":"op","n":99,"op":{"t":"log.chat","text":"'), Buffer.from([0xed, 0xa0, 0x80]), Buffer.from('"}}')]);
    r.pSocket.ws.send(raw, { binary: false });
    assert.equal((await r.pSocket.waitClosed()).code, 1007);
    const p2 = await t.connect(r.roomId, r.player);
    await p2.snapshot("pat2");
    p2.sendRaw('{"t":"op","n":1,"op":{"t":"log.chat","text":"\\ud800"}}');
    const ev = await p2.next("ev", (m) => m.rejects?.some((x) => x.n === 1) ?? false);
    assert.equal(ev.rejects?.find((x) => x.n === 1)?.message, BROKEN_CHARACTER);
    await keepsCommitting(r, "the escaped frame");
  });

  test("a hello whose clientId holds U+0000 or half a character closes as an invalid message", async () => {
    const r = await table("Whole client ids");
    for (const clientId of [NUL, LONE]) {
      const s = await t.connect(r.roomId, r.player);
      s.hello(clientId);
      const closed = await s.waitClosed();
      assert.deepEqual([closed.code, closed.reason], [4003, "invalid message"], JSON.stringify(clientId));
    }
    await keepsCommitting(r, "the refused hellos");
  });

  test("the server's own walk refuses what a schema that missed a field lets through", async (c) => {
    const r = await table("Whole backstop");
    // A schema that misses a text rule, as a future field might: it judges the message by a storable copy of its text,
    // then hands on the message as it came. The walk after the parse must still refuse it.
    const storableCopy = (v: unknown): unknown =>
      JSON.parse(
        JSON.stringify(v)
          .replace(/\\u0000/g, " ")
          .replace(/\\ud[89ab][0-9a-f]{2}/g, "?")
          .replace(/\\ud[c-f][0-9a-f]{2}/g, "?"),
      );
    const missing = (schema: { safeParse: (v: unknown) => { success: boolean } }): (() => void) => {
      const own = schema.safeParse.bind(schema);
      (schema as { safeParse: (v: unknown) => unknown }).safeParse = (v: unknown) => {
        const judged = own(storableCopy(v));
        return judged.success ? { success: true, data: v } : judged;
      };
      return () => {
        delete (schema as { safeParse?: unknown }).safeParse;
      };
    };
    const restoreOps = missing(clientOpSchema);
    c.after(restoreOps);
    assert.deepEqual(await outcome(r.pSocket, { t: "log.chat", text: LONE }), { refused: `invalid: ${UNSTORABLE_TEXT}` });
    assert.deepEqual(await outcome(r.pSocket, { t: "dice.roll", tag: `${uuidv7().slice(0, 30)}${NUL}`, to: "all", rolls: [{ formula: "1d20" }] }), { refused: `invalid: ${UNSTORABLE_TEXT}` });
    restoreOps();
    await keepsCommitting(r, "the walk's refusals");

    const restoreMessages = missing(clientMessageSchema);
    c.after(restoreMessages);
    const s = await t.connect(r.roomId, r.player);
    s.hello(NUL);
    const closed = await Promise.race([s.waitClosed(), delay(3_000).then(() => null)]);
    restoreMessages();
    assert.deepEqual(closed && [closed.code, closed.reason], [4003, "invalid message"], "the hello closes");
    await keepsCommitting(r, "the walk's closed hello");
  });
});
