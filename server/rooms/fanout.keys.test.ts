import assert from "node:assert/strict";
import { test } from "node:test";
import { ID_TIME_REFUSED, sealedId, sealedTime } from "#shared/ids.ts";
import type { LogEntry } from "#shared/model.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { named, sourceOf, sourceTable } from "#shared/sourceTestutil.ts";
import { room, token } from "#shared/testutil.ts";
import { DEVELOPMENT_ROOM_SECRET_KEY } from "../config.ts";
import { clientKey, Connection } from "./connection.ts";
import { publishBatch, rejectsFor, takeKeptRejects } from "./fanout.ts";
import { RoomIdKeys } from "./idKeys.ts";
import { scopeActor, scopeObserver, until, type ScopeClient } from "./undoScopeTesting.ts";

/** The `you` of each snapshot a socket was sent. */
function yous(sent: readonly unknown[]): { memberId: string; idKey?: string }[] {
  return sent.flatMap((m) => ((m as { t?: string }).t === "snapshot" ? [(m as { you: { memberId: string; idKey?: string } }).you] : []));
}

test("a member's socket that asks gets its own member's id key with every snapshot, and a display, a preview and a socket that did not ask get none", async (t) => {
  const state = room();
  const { actor, connect } = await scopeActor(t, state);
  const keys = new RoomIdKeys(DEVELOPMENT_ROOM_SECRET_KEY, "UNDOSCOPE");
  const p1 = await connect(state.members.p1!, "player", undefined, undefined, true);
  const dm = await connect(state.members.dm1!, "dm", undefined, undefined, true);
  const old: ScopeClient = await connect(state.members.p2!, "player");
  const display = await scopeObserver(actor, { memberId: "display:abcdefghijkl", role: "player", display: true }, undefined, true);
  const preview = await scopeObserver(actor, { memberId: state.members.dm1!.id, role: "dm", previewOf: state.members.p1!.id }, undefined, true);

  assert.deepEqual(yous(p1.sent).map((y) => y.idKey), [keys.member("p1").text]);
  assert.deepEqual(yous(dm.sent).map((y) => y.idKey), [keys.member("dm1").text]);
  for (const [what, sent] of [["a socket that did not ask", old.sent], ["a display", display.sent], ["a preview", preview.sent]] as const) {
    assert.deepEqual(yous(sent).map((y) => y.idKey), [undefined], what);
    assert.ok(!JSON.stringify(sent).includes(keys.member("p1").text), `${what}: no frame holds P1's key`);
    assert.ok(!JSON.stringify(sent).includes(keys.server.text), `${what}: no frame holds the server's key`);
  }
  assert.ok(!JSON.stringify(p1.sent).includes(keys.member("p2").text) && !JSON.stringify(p1.sent).includes(keys.server.text), "P1 holds no other key");

  // A key read from the snapshot seals ids the room reads under P1's key alone.
  const id = sealedId(p1.idKey!, 1_700_000_000_000);
  assert.equal(sealedTime(keys.member("p1").key, id), 1_700_000_000_000);
  assert.equal(sealedTime(keys.member("p2").key, id), null);
});

test("a refusal's ids reach a keyed socket, live and kept for its next snapshot, and never a socket that did not ask", () => {
  const state = room();
  const sent = new Map<string, unknown[]>();
  const socket = (name: string) => {
    const frames: unknown[] = [];
    sent.set(name, frames);
    const raw = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => frames.push(JSON.parse(text)), close() {}, terminate() {} };
    return new Connection(raw as never, { sessionId: name, roomId: "UNDOSCOPE", memberId: "dm1", role: "dm" }, "203.0.113.9");
  };
  const keyed = socket("keyed");
  keyed.sealIds = true;
  const older = socket("older");
  for (const conn of [keyed, older]) {
    conn.clientId = conn.sessionId;
    conn.held = null;
  }
  const refusal = { n: 3, code: "invalid" as const, message: ID_TIME_REFUSED, ids: ["0190f0a8-6c1e-7a4b-9c3d-000000000001"] };
  const batch = { pub: 1, before: state, after: state, touched: [], global: false, acks: new Map(), restored: new Map(), rejects: new Map([[clientKey("keyed", "keyed"), [refusal]], [clientKey("older", "older"), [refusal]]]) };
  const current = (key: string) => (key === clientKey("keyed", "keyed") ? keyed : key === clientKey("older", "older") ? older : undefined);
  // Neither socket holds a snapshot: each keeps the refusal for the one it waits on.
  publishBatch(batch, [keyed, older], current);
  assert.deepEqual(takeKeptRejects(keyed), [refusal]);
  assert.deepEqual(takeKeptRejects(older), [{ n: 3, code: "invalid", message: ID_TIME_REFUSED }]);
  assert.deepEqual(rejectsFor({ sealIds: false }, [refusal]), [{ n: 3, code: "invalid", message: ID_TIME_REFUSED }]);
  assert.deepEqual(rejectsFor({ sealIds: true }, [refusal]), [refusal]);
});

test("an HP line goes again, live, when a creature its source names leaves or enters a player's sight, and only to players whose words it changes (docs/design/design-v1-damage-source.md 3.4)", async (t) => {
  const state = sourceTable();
  state.tokens.wolf = token("wolf", { name: "Wolf", x: 5, y: 5, visibility: "dm", ownerIds: ["p2"] });
  const { actor, connect } = await scopeActor(t, state);
  const [dm, p1, p2] = [await connect(state.members.dm1!, "dm"), await connect(state.members.p1!, "player"), await connect(state.members.p2!, "player")];
  const newest = (type: string) => actor.committed.state.log.findLast((l) => l.data?.type === type)!;
  // The DM's pair is the Shadow and Skeleton 1, so the wolf is a creature past it that only P2's own entry points at.
  await dm.apply({ t: "dice.roll", tag: "0192f0a8-6c1e-7a4b-9c3d-2e1f0a9b8c7d", to: "all", rolls: ["shadow", "sk1", "wolf"].map((id) => ({ formula: "1d4", creature: { tokenId: id } })) });
  await dm.apply({ t: "actor.hp", target: { characterId: "morgan-c" }, change: { kind: "damage", amount: 8 }, roll: newest("dice").id });
  const line = newest("hp");
  assert.deepEqual(line.parts?.source, { "": [1], p2: [1, 2] });

  /** The newest copy of the line `client` was sent since `from`, or undefined when no event carried it. */
  const sentAgain = (client: ScopeClient, from: number): LogEntry | undefined => {
    const changes = client.sent.slice(from).flatMap((m) => (m.t === "ev" ? (m as Extract<ServerMessage, { t: "ev" }>).changes : []));
    const newest = changes.findLast((c) => c.key === `log:${line.id}`);
    return newest && "value" in newest ? (newest.value as LogEntry) : undefined;
  };
  // A player whose copy an op leaves alone gets no event for it, so a chat line everyone reads marks the end of each step.
  const after = async (op: unknown) => {
    const from = [p1.sent.length, p2.sent.length];
    await dm.apply(op);
    const mark = `mark ${from.join(" ")}`;
    await dm.apply({ t: "log.chat", text: mark });
    await Promise.all([p1, p2].map((client) => until(() => client.sent.find((m) => m.t === "ev" && JSON.stringify(m).includes(mark)), mark)));
    return [sentAgain(p1, from[0]!), sentAgain(p2, from[1]!)] as const;
  };

  const [hid1, hid2] = await after({ t: "token.update", tokenId: "sk1", patch: { visibility: "dm" } });
  assert.deepEqual(sourceOf(hid1), { by: "dm1", dm: true }, "P1's words lose the skeleton");
  assert.deepEqual(named(sourceOf(hid2)), ["wolf"], "and P2 keeps the wolf");
  const [shown1, shown2] = await after({ t: "token.update", tokenId: "sk1", patch: { visibility: "all" } });
  assert.deepEqual([named(sourceOf(shown1)), named(sourceOf(shown2))], [["sk1"], ["sk1", "wolf"]]);
  const [gone1, gone2] = await after({ t: "token.delete", tokenId: "wolf" });
  assert.equal(gone1, undefined, "nothing of P1's line changed");
  assert.deepEqual(named(sourceOf(gone2)), ["sk1"]);
});
