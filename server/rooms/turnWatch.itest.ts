import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { uuidv7 } from "#shared/ids.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { Op } from "#shared/protocol.ts";
import { CLOSE, type Connection } from "./connection.ts";
import { startEngine, Socket, type Engine } from "./testing.ts";
import { TURN_DEADLINE_MS, TURN_GRACE_MS } from "./turnWatch.ts";
import { recordingSink } from "./turnWatchTesting.ts";

/**
 * Turn alerts from a live room (docs/design/design-v1-turn-alerts.md 4.5):
 * the real actor and sockets on Postgres with a recording sink, never the
 * push sender. The DM's Next reaches the sink after the 5 s grace unless the
 * player's page sent `turnSeen` for that turn, a wrong `turnSeen` is ignored
 * with the socket left open and unanswered, a DM's view as a player may not
 * speak for the player, and a room loaded mid-turn sends nothing.
 */

const sink = recordingSink();
const inline = { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };

describe("turn alerts from a live room", () => {
  let t: Engine;
  before(async () => {
    t = await startEngine({ rooms: { actor: { turnAlerts: sink } } });
  });
  after(() => t.close());

  /** A room where the goblin acts first and Bree, Pip's character, second. */
  async function table(name: string) {
    const dmClient = t.client();
    const { roomId } = await dmClient.createRoom(name);
    const playerClient = t.client();
    const bree = await playerClient.join(roomId, "Pip");
    const dm = await t.connect(roomId, dmClient);
    const sceneId = ((await dm.snapshot(uuidv7())).state as ProjectedState).meta.playerSceneId!;
    const player = await t.connect(roomId, playerClient);
    await player.snapshot(uuidv7());
    const [gob, breeToken, gobRow, breeRow] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    await dm.apply({ t: "token.create", token: { id: gob, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 6, y: 6, actor: { inline } } } as Op);
    await dm.apply({ t: "token.create", token: { id: breeToken, sceneId, kind: "pc", name: "Bree", size: "medium", x: 2, y: 2, ownerIds: [bree], actor: { inline } } } as Op);
    await dm.apply({ t: "encounter.start", entries: [{ id: gobRow, tokenId: gob, value: 20 }, { id: breeRow, tokenId: breeToken, value: 10 }] } as Op);
    await dm.apply({ t: "encounter.next" });
    return { roomId, dmClient, playerClient, dm, player, bree, gobRow, breeRow };
  }

  const alertsOf = (roomId: string) => sink.sent.filter((s) => s.alert.roomId === roomId);

  /** Next to Bree, and the frame that shows her page her turn. */
  async function toBree(tb: Awaited<ReturnType<typeof table>>): Promise<number> {
    await tb.dm.apply({ t: "encounter.next" });
    await tb.player.next("ev", (m) => m.changes.some((c) => c.key === "encounter" && "value" in c && (c.value as { activeEntryId?: string } | null)?.activeEntryId === tb.breeRow));
    return Date.now();
  }

  /** Whether the socket still answers: a `ping` gets its `pong`, so nothing closed it. */
  async function stillOpen(socket: Socket): Promise<void> {
    const k = Math.floor(Math.random() * 1_000_000);
    socket.send({ t: "ping", k });
    await socket.next("pong", (m) => m.k === k);
    assert.equal(socket.closeCode, null);
  }

  test("Next to Bree with her page hidden alerts her once, after the grace, and the DM's next Next makes it unwanted", async () => {
    const tb = await table("Curse of Strahd");
    assert.equal(alertsOf(tb.roomId).length, 0, "the goblin's turn alerts nobody");
    const at = await toBree(tb);
    await delay(TURN_GRACE_MS - 1_000);
    assert.equal(alertsOf(tb.roomId).length, 0, "nothing within the grace");
    await delay(2_000);
    const sent = alertsOf(tb.roomId);
    assert.equal(sent.length, 1);
    const { alert, still } = sent[0]!;
    assert.deepEqual({ ...alert, deadline: 0 }, { roomId: tb.roomId, memberId: tb.bree, roomName: "Curse of Strahd", turn: alert.turn, deadline: 0 });
    assert.ok(alert.deadline >= at + TURN_GRACE_MS + TURN_DEADLINE_MS - 50 && alert.deadline <= Date.now() + TURN_DEADLINE_MS, "a deadline 30 s past the grace");
    assert.equal(still(), true);
    await tb.dm.apply({ t: "encounter.next" });
    assert.equal(still(), false);
  });

  test("Bree's visible page sends turnSeen, and none of her devices is alerted", async () => {
    const tb = await table("Seen");
    await toBree(tb);
    tb.player.send({ t: "turnSeen", round: 1, entry: tb.breeRow });
    await delay(TURN_GRACE_MS + 1_000);
    assert.equal(alertsOf(tb.roomId).length, 0);
    await stillOpen(tb.player);
  });

  test("a turnSeen for an unknown row, a row Bree cannot see, an old turn or from the DM is ignored, the socket left open and unanswered", async () => {
    const tb = await table("Wrong");
    await tb.dm.apply({ t: "encounter.update", entryId: tb.gobRow, patch: { hidden: true } } as Op);
    await toBree(tb);
    await tb.player.reached();
    tb.player.received.splice(0);
    tb.player.send({ t: "turnSeen", round: 1, entry: uuidv7() });
    tb.player.send({ t: "turnSeen", round: 1, entry: tb.gobRow });
    tb.player.send({ t: "turnSeen", round: 2, entry: tb.breeRow });
    tb.dm.send({ t: "turnSeen", round: 1, entry: tb.breeRow });
    await tb.player.reached();
    await tb.dm.reached();
    assert.deepEqual(tb.player.received, [], "no answer to any of them");
    await delay(TURN_GRACE_MS + 1_000);
    assert.equal(alertsOf(tb.roomId).length, 1, "Bree is still alerted");
    await stillOpen(tb.player);
    await stillOpen(tb.dm);
  });

  test("a DM's view as Bree is closed for a turnSeen, and the room itself ignores one from such a socket", async () => {
    const tb = await table("Preview");
    const preview = await Socket.open(`${t.url}/ws?room=${tb.roomId}&as=${tb.bree}`, {
      origin: t.config.publicOrigin,
      cookie: tb.dmClient.token ? `rvtt=${tb.dmClient.token}` : "",
      "cf-connecting-ip": tb.dmClient.ip,
    });
    await preview.snapshot(uuidv7());
    await toBree(tb);
    preview.send({ t: "turnSeen", round: 1, entry: tb.breeRow });
    assert.deepEqual(await preview.waitClosed(), { code: CLOSE.authFailure, reason: "a preview sends nothing" });
    // The room's own guard, behind the socket's: a preview carries the player's member id.
    const actor = await t.manager.acquire(tb.roomId);
    actor.turnSeen({ display: false, previewBy: "dm", memberId: tb.bree, role: "player" } as Connection, { round: 1, entry: tb.breeRow });
    actor.turnSeen({ display: true, previewBy: null, memberId: tb.bree, role: "player" } as Connection, { round: 1, entry: tb.breeRow });
    await delay(TURN_GRACE_MS + 1_000);
    assert.equal(alertsOf(tb.roomId).length, 1, "Bree is still alerted");
  });

  test("a room loaded on Bree's turn sends nothing, and its close makes a handed-out alert unwanted", async () => {
    const tb = await table("Reload");
    await toBree(tb);
    await delay(TURN_GRACE_MS + 1_000);
    const sent = alertsOf(tb.roomId);
    assert.equal(sent.length, 1);
    await t.manager.unload(tb.roomId);
    assert.equal(sent[0]!.still(), false, "the room closed");
    const dm = await t.connect(tb.roomId, tb.dmClient);
    await dm.snapshot(uuidv7());
    const player = await t.connect(tb.roomId, tb.playerClient);
    await player.snapshot(uuidv7());
    await delay(TURN_GRACE_MS + 1_000);
    assert.equal(alertsOf(tb.roomId).length, 1, "the load and its replay alert nobody");
    // A turn of hers after the load alerts as before.
    await dm.apply({ t: "encounter.next" });
    await dm.apply({ t: "encounter.next" });
    await delay(TURN_GRACE_MS + 1_000);
    assert.equal(alertsOf(tb.roomId).length, 2);
  });

  test("a member the load turns from DM to player, on their creature's turn, is not alerted by the load", async () => {
    const dmClient = t.client();
    const { roomId, dmKey } = await dmClient.createRoom("Demoted");
    const coClient = t.client();
    const co = await coClient.claimDm(roomId, dmKey);
    const dm = await t.connect(roomId, dmClient);
    const sceneId = ((await dm.snapshot(uuidv7())).state as ProjectedState).meta.playerSceneId!;
    const [token, row] = [uuidv7(), uuidv7()];
    await dm.apply({ t: "token.create", token: { id: token, sceneId, kind: "pc", name: "Ash", size: "medium", x: 2, y: 2, ownerIds: [co], actor: { inline } } } as Op);
    await dm.apply({ t: "encounter.start", entries: [{ id: row, tokenId: token, value: 10 }] } as Op);
    await dm.apply({ t: "encounter.next" });
    // The co-DM's grant goes to a player's, as a demotion would leave it: the next load's reconcile makes the member a player.
    await t.pool.query("update grants set role = 'player' where room_id = $1 and member_id = $2", [roomId, co]);
    dm.close();
    await t.manager.unload(roomId);
    const again = await t.connect(roomId, dmClient);
    const state = (await again.snapshot(uuidv7())).state as ProjectedState;
    assert.equal(state.members[co]?.kind, "player", "the load made the member a player");
    await delay(TURN_GRACE_MS + 1_000);
    assert.equal(alertsOf(roomId).length, 0);
  });
});
