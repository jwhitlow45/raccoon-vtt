import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { DM_CHARACTERS_OP_VERSION, DM_CHARACTERS_SNAPSHOT_VERSION, SNAPSHOT_VERSION, migrateSnapshot } from "#shared/migrate.ts";
import type { LogEntry, RoomState, Token } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { character, DM, member, token } from "#shared/testutil.ts";
import { exportableState, roomExport, type RoomExport } from "./exportRoom.ts";
import { withDmCharactersUpgrade } from "./importRoom.ts";
import { remapState } from "./remap.ts";
import { parseRoomState } from "./stateSchema.ts";
import { restartStored, scopeFixture, storedActor, StoredRoomDb, type StoredRow } from "./undoScopeTesting.ts";

/*
 * Where the DM's characters upgrade runs (shared/dmCharacters.ts): on a
 * stored room after every op from before version 74 and ahead of the first
 * later one, stored with the room's first commit, and on a file before its
 * members get new ids.
 */

const OLD = DM_CHARACTERS_SNAPSHOT_VERSION - 1;
const line = (id: string): LogEntry => ({ id, at: "2026-11-01T19:00:00.000Z", kind: "chat", text: id });

/** A room from before with Varo, whom nobody plays, on a token with numbers for HP. */
function older() {
  const f = scopeFixture();
  const varo = uuidv7();
  const harbor = uuidv7();
  f.state.characters[varo] = character(varo, { name: "Varo", ownerIds: [] });
  f.state.tokens[harbor] = token(harbor, { sceneId: f.sceneId, kind: "pc", name: "Harbor master", x: 3, y: 3, actor: { ref: varo }, hpVisibility: "exact" });
  f.state.log = [line("4:0")];
  return { ...f, varo, harbor };
}
type Older = ReturnType<typeof older>;

const row = (f: Older, seq: number, op: Op, opVersion: number): StoredRow => ({ seq, at: new Date(Date.UTC(2026, 10, 2, 12, 0, seq)).toISOString(), actorMemberId: f.dm.id, actorRole: "dm", op, opVersion, pub: seq });
const stored = (f: Older, rows: StoredRow[], version = OLD) => new StoredRoomDb(JSON.parse(JSON.stringify(f.state)) as RoomState, { version, seq: 10, pub: 10, rows });
const patch = (tokenId: string, over: Partial<Token>): Op => ({ t: "token.update", tokenId, patch: over }) as Op;
const chat: Op = { t: "log.chat", text: "Later" };

describe("a stored room", () => {
  test("takes it after its last op when none is newer, on what those ops left", async (t) => {
    const f = older();
    const rows = [row(f, 11, patch(f.harbor, { name: "Varo", ownerIds: [f.player.id] }), 73), row(f, 12, chat, 73)];
    const { actor } = await storedActor(t, stored(f, rows));
    assert.equal(actor.replayFailed, false);
    const { characters, tokens } = actor.committed.state;
    assert.equal(characters[f.varo]!.party, true, "the player it was lent to by a stored op, under its own name");
    assert.equal(tokens[f.harbor]!.hpVisibility, "exact");

    const still = older();
    const kept = (await storedActor(t, stored(still, [row(still, 11, chat, 73)]))).actor.committed.state;
    assert.equal("party" in kept.characters[still.varo]!, false);
    assert.equal(kept.characters[still.varo]!.linesFrom, 11, "the line of its last op");
    assert.equal(kept.tokens[still.harbor]!.hpVisibility, "label");
    assert.equal("linesFrom" in kept.characters[still.bree]!, false, "nor one a player owns");
  });

  test("takes it ahead of the first op of version 74, whose own writes stay", async (t) => {
    const f = older();
    const rows = [row(f, 11, chat, 73), row(f, 12, patch(f.harbor, { hpVisibility: "exact" }), DM_CHARACTERS_OP_VERSION), row(f, 13, chat, DM_CHARACTERS_OP_VERSION)];
    const { actor } = await storedActor(t, stored(f, rows));
    assert.equal(actor.replayFailed, false);
    assert.equal(actor.committed.state.characters[f.varo]!.linesFrom, 11);
    assert.equal(actor.committed.state.tokens[f.harbor]!.hpVisibility, "exact");
  });

  test("stores it with its first commit, and loads the same room again before and after that", async (t) => {
    const f = older();
    const db = stored(f, [row(f, 11, chat, 73)]);
    const first = await storedActor(t, db);
    const twice = await storedActor(t, stored(f, [row(f, 11, chat, 73)]));
    assert.deepEqual(twice.actor.committed.state, first.actor.committed.state);
    const dm = await first.connect(f.dm);
    await dm.apply(chat);
    await dm.apply(patch(f.harbor, { hpVisibility: "bar" }));
    assert.deepEqual(db.versions, [SNAPSHOT_VERSION], "with the first commit, and no later one");
    const live = JSON.parse(JSON.stringify(first.actor.committed.state)) as RoomState;
    const again = await restartStored(t, first, { snapshot: false });
    assert.deepEqual(JSON.parse(JSON.stringify(again.actor.committed.state)), live);
    assert.equal(again.actor.committed.state.characters[f.varo]!.linesFrom, 11);
    assert.equal(again.actor.committed.state.tokens[f.harbor]!.hpVisibility, "bar", "what the DM chose since stays");
  });

  test("of today's format never takes it again", async (t) => {
    const f = older();
    const { actor } = await storedActor(t, stored(f, [], SNAPSHOT_VERSION));
    assert.equal("linesFrom" in actor.committed.state.characters[f.varo]!, false);
    assert.equal(actor.committed.state.tokens[f.harbor]!.hpVisibility, "exact");
  });

  test("a record with no id of its own, which an old op wrote, stops nothing", async (t) => {
    const f = older();
    const stray = row(f, 11, { t: "token.move", tokenId: "constructor", x: 3, y: 3 }, 40);
    const { actor } = await storedActor(t, new StoredRoomDb(JSON.parse(JSON.stringify(f.state)) as RoomState, { version: 43, seq: 10, pub: 10, rows: [{ ...stray, pub: null }, row(f, 12, chat, DM_CHARACTERS_OP_VERSION)] }));
    assert.equal(actor.replayFailed, false);
    // A room this old takes new ids for whatever no player's copy names (reid.ts), and Varo is the DM's own.
    assert.equal(Object.values(actor.committed.state.characters).find((c) => c.name === "Varo")!.linesFrom, 4);
  });
});

describe("a file", () => {
  /** What an import stores of the room, its members all players by then (importRoom.ts). */
  function throughFile(state: RoomState, version: number): RoomState {
    const file = JSON.parse(JSON.stringify({ ...roomExport("ABCDEFGH", 9, exportableState(state, DM), ["dm1"]), schemaVersion: version })) as RoomExport;
    const parsed = parseRoomState(migrateSnapshot(file.state, file.schemaVersion));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    return remapState(withDmCharactersUpgrade(parsed.state, version), { assets: new Map(), newId: () => uuidv7() });
  }
  const varo = (state: RoomState) => Object.values(state.characters).find((c) => c.name === "Varo")!;

  test("from before takes it on its own roster: a DM's token marks nobody, and a player's does", () => {
    for (const [kind, party] of [["dm", undefined], ["player", true]] as const) {
      const f = older();
      const lent = member(uuidv7(), kind);
      f.state.members[lent.id] = lent;
      f.state.tokens[f.harbor] = { ...f.state.tokens[f.harbor]!, name: "Varo", ownerIds: [lent.id] };
      const out = throughFile(f.state, OLD);
      assert.ok(Object.values(out.members).every((m) => m.kind === "player"), "every member arrives as a player");
      assert.equal(varo(out).party, party, kind);
      assert.equal(varo(out).linesFrom, party ? undefined : 4);
      assert.equal(Object.values(out.tokens).find((x) => x.name === "Varo")!.hpVisibility, party ? "exact" : "label");
    }
  });

  test("of today's format brings its marks, numbers and settings as they are", () => {
    const f = older();
    f.state.characters[f.varo] = { ...f.state.characters[f.varo]!, linesFrom: 2 };
    const out = throughFile(f.state, SNAPSHOT_VERSION);
    assert.equal(varo(out).linesFrom, 2);
    assert.equal(Object.values(out.tokens).find((x) => x.name === "Harbor master")!.hpVisibility, "exact");
  });
});
