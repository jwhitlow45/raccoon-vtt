import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { createInitialState } from "#shared/initial.ts";
import { keys } from "#shared/keys.ts";
import { OP_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { Character, Member, RoomState, Token } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { ServerMessage } from "#shared/protocol.ts";
import { actor as sheet, character } from "#shared/testutil.ts";
import { RoomActor, type ActorDeps } from "./actor.ts";
import { SnapshotBudget } from "./budgets.ts";
import { Connection } from "./connection.ts";
import type { RoomGateway } from "./gateway.ts";
import type { Pool } from "./persistence.ts";
import { STANDING_CLOCK } from "./undoScopeTesting.ts";

/*
 * A page of a build from before op version 73 keeps the pages of the Log it
 * loaded when the server's version changes, and drops them at a pause. So
 * its first snapshot on a socket goes right behind one (actor.ts
 * rereadsLogPages).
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
type Ev = Extract<ServerMessage, { t: "ev" }>;
type Snapshot = Extract<ServerMessage, { t: "snapshot" }>;

async function table(characters: Character[] = []) {
  const dm = member("DM", "dm");
  const pip = member("Pip", "player");
  const state = createInitialState({ roomName: "Harbor", dm });
  state.members[pip.id] = pip;
  for (const c of characters) state.characters[c.id] = c;
  const deps: ActorDeps = {
    pool: memoryPool(state, dm.id),
    info: { roomId: "OLDPAGE1", pinned: false, createdIp: null, readOnly: false },
    log: quiet,
    budget: new SnapshotBudget(),
    gateway: {} as RoomGateway,
    options: { batchMs: 1, snapshotIdleMs: 60_000, grantRecheckMs: 60_000, numberClock: STANDING_CLOCK, standingClock: true },
  };
  const actor = await RoomActor.load(deps);
  assert.ok(actor);
  /** Opens a socket and gives what came before each snapshot of as many hellos as asked for. */
  const open = async (grant: { memberId: string; role: "dm" | "player"; previewOf?: string; display?: true }, opVersion: number | undefined, hellos = 1) => {
    const sent: ServerMessage[] = [];
    const raw = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    const conn = new Connection(raw as never, { roomId: "OLDPAGE1", sessionId: uuidv7(), ...grant }, "203.0.113.5");
    actor.attach(conn);
    for (let i = 0; i < hellos; i++) {
      await actor.hello(conn, { clientId: "dev", resumeFrom: 1, ...(opVersion !== undefined ? { opVersion } : {}) });
      await settle();
    }
    const snapshots = sent.flatMap((m, i) => (m.t === "snapshot" ? [i] : []));
    assert.equal(snapshots.length, hellos);
    return { conn, sent, pauses: snapshots.map((at, i) => sent.slice(i === 0 ? 0 : snapshots[i - 1]! + 1, at).filter((m): m is Ev => m.t === "ev")), snapshot: sent[snapshots[0]!] as Snapshot };
  };
  return { actor, dm, pip, open };
}

describe("a page's first snapshot", () => {
  test("goes behind a pause for an older player's page and a preview of one, once a socket", async () => {
    const { actor, dm, pip, open } = await table();
    for (const [who, grant] of [["the player's page", { memberId: pip.id, role: "player" as const }], ["a preview", { memberId: dm.id, role: "dm" as const, previewOf: pip.id }]] as const) {
      for (const opVersion of [undefined, 71, 72]) {
        const { pauses, snapshot } = await open(grant, opVersion, 2);
        assert.deepEqual(pauses.map((p) => p.length), [1, 0], `${who}, op version ${opVersion ?? "unsaid"}`);
        const [pause] = pauses[0]!;
        const state = snapshot.state as ProjectedState;
        assert.equal(pause!.seq, snapshot.seq);
        assert.deepEqual(pause!.changes?.map((c) => c.key), [keys.meta], "its own room and nothing else");
        const [change] = pause!.changes!;
        assert.ok(change && "value" in change);
        const meta = change.value as ProjectedState["meta"];
        assert.deepEqual(meta, { ...state.meta, view: { ...state.meta.view, blackout: true } });
        assert.equal(state.meta.view.blackout, false, "and the snapshot ends the pause");
      }
    }
    await actor.shutdown({ code: 1012, snapshot: false });
  });

  test("goes alone for a page from op version 73, for the DM's and for a table display", async () => {
    const { actor, dm, pip, open } = await table();
    const player = { memberId: pip.id, role: "player" as const };
    for (const [who, grant, opVersion] of [
      ["the player's page, 73", player, 73],
      ["the player's page of today", player, OP_VERSION],
      ["the DM's older page", { memberId: dm.id, role: "dm" as const }, 71],
      ["an older table display", { memberId: "display:abcdefghijkl", role: "player" as const, display: true as const }, 71],
    ] as const) {
      const { pauses } = await open(grant, opVersion);
      assert.deepEqual(pauses, [[]], who);
    }
    await actor.shutdown({ code: 1012, snapshot: false });
  });
});

describe("a creature an older DM's page places", () => {
  test("starts at HP in words where its token plays a character without saying so, and a page of today places it as the DM set it", async () => {
    const [korvath, thorn] = [character(uuidv7(), { ownerIds: [] }), character(uuidv7(), { ownerIds: [], party: true })];
    const { actor, dm, open } = await table([korvath, thorn]);
    const sceneId = Object.keys(((await open({ memberId: dm.id, role: "dm" }, OP_VERSION)).snapshot.state as ProjectedState).scenes)[0]!;
    const page = { memberId: dm.id, role: "dm" as const };
    const placed = async (opVersion: number | undefined, over: object) => {
      const { conn, sent } = await open(page, opVersion);
      const id = uuidv7();
      await actor.op(conn, 1, { t: "token.create", token: { id, sceneId, kind: "pc", name: "Korvath", size: "medium", x: 0, y: 0, actor: { ref: korvath.id }, ...over } });
      await settle();
      const change = sent.flatMap((m) => (m.t === "ev" ? (m.changes ?? []) : [])).find((c) => c.key === keys.token(id));
      assert.ok(change && "value" in change, JSON.stringify(sent.filter((m) => m.t !== "snapshot")));
      return (change.value as Token).hpVisibility;
    };
    for (const opVersion of [undefined, 73]) {
      const says = `op version ${opVersion ?? "unsaid"}`;
      for (const hpVisibility of ["exact", "bar", undefined] as const) assert.equal(await placed(opVersion, { hpVisibility }), "label", `${says}, sent ${hpVisibility}`);
      assert.equal(await placed(opVersion, { hpVisibility: "hidden" }), "hidden", says);
      assert.equal(await placed(opVersion, { hpVisibility: "exact", actor: { ref: thorn.id } }), "exact", `${says}, a character of the party's`);
      assert.equal(await placed(opVersion, { hpVisibility: "exact", nameHidden: true, actor: { ref: thorn.id } }), "label", `${says}, its name hidden`);
      assert.equal(await placed(opVersion, { hpVisibility: "exact", kind: "monster", actor: { inline: sheet() } }), "exact", `${says}, a creature of its own`);
    }
    assert.equal(await placed(OP_VERSION, { hpVisibility: "exact" }), "exact");
    await actor.shutdown({ code: 1012, snapshot: false });
  });
});
