import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { createInitialState } from "#shared/initial.ts";
import { keys } from "#shared/keys.ts";
import { OP_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import type { Character, ImageRef, Member, RoomState, Token } from "#shared/model.ts";
import type { ProjectedState } from "#shared/project.ts";
import type { ClientOp, ServerMessage } from "#shared/protocol.ts";
import { actor as sheet, character, token } from "#shared/testutil.ts";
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
/** Pip in a test's own characters, whose id the table makes. */
const PIP = "pip";
type Snapshot = Extract<ServerMessage, { t: "snapshot" }>;

async function table(characters: Character[] = [], tokens: Token[] = []) {
  const dm = member("DM", "dm");
  const pip = member("Pip", "player");
  const state = createInitialState({ roomName: "Harbor", dm });
  state.members[pip.id] = pip;
  for (const c of characters) state.characters[c.id] = c.ownerIds.includes(PIP) ? { ...c, ownerIds: [pip.id] } : c;
  for (const t of tokens) state.tokens[t.id] = { ...t, sceneId: state.meta.playerSceneId! };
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
  const open = async (grant: { memberId: string; role: "dm" | "player"; previewOf?: string; display?: true }, opVersion: number | undefined, hellos = 1, clientId = "dev") => {
    const sent: ServerMessage[] = [];
    const raw = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    const conn = new Connection(raw as never, { roomId: "OLDPAGE1", sessionId: uuidv7(), ...grant }, "203.0.113.5");
    actor.attach(conn);
    for (let i = 0; i < hellos; i++) {
      await actor.hello(conn, { clientId, resumeFrom: 1, ...(opVersion !== undefined ? { opVersion } : {}) });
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
    let kind = "";
    const placed = async (opVersion: number | undefined, over: object) => {
      const { conn, sent } = await open(page, opVersion);
      const id = uuidv7();
      await actor.op(conn, 1, { t: "token.create", token: { id, sceneId, kind: "pc", name: "Korvath", size: "medium", x: 0, y: 0, actor: { ref: korvath.id }, ...over } });
      await settle();
      const change = sent.flatMap((m) => (m.t === "ev" ? (m.changes ?? []) : [])).find((c) => c.key === keys.token(id));
      assert.ok(change && "value" in change, JSON.stringify(sent.filter((m) => m.t !== "snapshot")));
      const made = change.value as Token;
      kind = made.kind;
      return made.hpVisibility;
    };
    for (const opVersion of [undefined, 73]) {
      const says = `op version ${opVersion ?? "unsaid"}`;
      for (const hpVisibility of ["exact", "bar", undefined] as const) assert.equal(await placed(opVersion, { hpVisibility }), "label", `${says}, sent ${hpVisibility}`);
      assert.equal(kind, "npc", says);
      assert.equal(await placed(opVersion, { hpVisibility: "hidden" }), "hidden", says);
      assert.equal(await placed(opVersion, { hpVisibility: "exact", actor: { ref: thorn.id } }), "exact", `${says}, a character of the party's`);
      assert.equal(await placed(opVersion, { hpVisibility: "exact", nameHidden: true, actor: { ref: thorn.id } }), "label", `${says}, its name hidden`);
      assert.equal(kind, "pc", `${says}, its name hidden`);
      assert.equal(await placed(opVersion, { hpVisibility: "exact", kind: "monster", actor: { inline: sheet() } }), "exact", `${says}, a creature of its own`);
    }
    assert.equal(await placed(OP_VERSION, { hpVisibility: "exact" }), "exact");
    await actor.shutdown({ code: 1012, snapshot: false });
  });
});

describe("a name or a picture an older page copies between a character and its tokens", () => {
  const OUT = "This page is out of date. Reload it and try again.";
  const PICTURE: ImageRef = { icon: "lorc/wolf-head", color: "#336699" };

  /** Korvath the DM keeps out of the party with a token of his name and one of another, and Bree, whom Pip plays, with an open token and one that may hide its name. */
  async function room(hood: boolean) {
    const id = { korvath: uuidv7(), face: uuidv7(), sailor: uuidv7(), bree: uuidv7(), pc: uuidv7(), hood: uuidv7() };
    const plays = (tokenId: string, ref: string, over: Partial<Token> = {}) => token(tokenId, { kind: "pc", name: ref === id.bree ? "Bree" : "Korvath", actor: { ref }, ...over });
    const at = await table(
      [character(id.korvath, { name: "Korvath", ownerIds: [] }), character(id.bree, { name: "Bree", ownerIds: [PIP] })],
      [plays(id.face, id.korvath), plays(id.sailor, id.korvath, { name: "Old sailor" }), plays(id.pc, id.bree), plays(id.hood, id.bree, hood ? { nameHidden: true, publicName: "Masked guard" } : {})],
    );
    let device = 0;
    /** What each op of one gesture got, as a page of `opVersion` sends them. */
    const send = async (who: "dm" | "player", opVersion: number | undefined, ops: ClientOp[]) => {
      const { conn, sent } = await at.open({ memberId: who === "dm" ? at.dm.id : at.pip.id, role: who }, opVersion, 1, `dev-${++device}`);
      const group = uuidv7();
      for (const [i, op] of ops.entries()) await at.actor.op(conn, i + 1, op, group);
      await settle();
      const refused = new Map(sent.flatMap((m) => (m.t === "ev" ? (m.rejects ?? []).map((r) => [r.n, r.message] as const) : [])));
      return ops.map((_, i) => refused.get(i + 1) ?? "taken");
    };
    const state = () => at.actor.committed.state;
    const names = () => [state().characters[id.korvath], state().tokens[id.face], state().tokens[id.sailor], state().characters[id.bree], state().tokens[id.pc], state().tokens[id.hood]].map((x) => x!.name);
    /** What a page of op version 73 sends for a new name: the character's, then each token's of the old one. */
    const rename = (characterId: string, name: string, tokenIds: string[]): ClientOp[] => [{ t: "character.update", characterId, patch: { name } }, ...tokenIds.map((tokenId): ClientOp => ({ t: "token.update", tokenId, patch: { name } }))];
    const picture = (characterId: string, image: ImageRef | null, tokenIds: string[]): ClientOp[] => [{ t: "character.update", characterId, patch: { defaultImage: image } }, ...tokenIds.map((tokenId): ClientOp => ({ t: "token.update", tokenId, patch: { image } }))];
    return { ...at, id, send, state, names, rename, picture };
  }
  const NAMES = ["Korvath", "Korvath", "Old sailor", "Bree", "Bree", "Bree"];

  test("a rename is refused in every part where a token of that name keeps its own, and goes through where none does", async () => {
    for (const opVersion of [undefined, 73]) {
      const r = await room(true);
      assert.deepEqual(await r.send("dm", opVersion, r.rename(r.id.korvath, "Vess", [r.id.face])), [OUT, OUT]);
      assert.deepEqual(await r.send("dm", opVersion, r.rename(r.id.bree, "Vess", [r.id.pc, r.id.hood])), [OUT, OUT, OUT]);
      assert.deepEqual(await r.send("player", opVersion, r.rename(r.id.bree, "Vess", [r.id.pc, r.id.hood])), [OUT, OUT, OUT]);
      assert.deepEqual(r.names(), NAMES);
      // So is a name of the token's own, since the op does not say. A re-sync's comes with other changes and goes to the page alone.
      assert.deepEqual(await r.send("dm", opVersion, [{ t: "token.update", tokenId: r.id.sailor, patch: { name: "Harbor master" } }, { t: "character.update", characterId: r.id.korvath, patch: { name: "Vess", level: 3 } }]), [OUT, "taken"]);
      assert.deepEqual(r.names(), ["Vess", ...NAMES.slice(1)]);
      await r.actor.shutdown({ code: 1012, snapshot: false });

      const open = await room(false);
      assert.deepEqual(await open.send("player", opVersion, open.rename(open.id.bree, "Bryn", [open.id.pc, open.id.hood])), ["taken", "taken", "taken"]);
      assert.deepEqual(open.names(), ["Korvath", "Korvath", "Old sailor", "Bryn", "Bryn", "Bryn"]);
      await open.actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a rename whose character another DM takes out of the party between its parts stays on the page", async () => {
    const r = await room(false);
    const [first, ...rest] = r.rename(r.id.bree, "Vess", [r.id.pc, r.id.hood]);
    assert.deepEqual(await r.send("dm", 73, [first!]), ["taken"]);
    assert.deepEqual(await r.send("dm", OP_VERSION, [{ t: "character.update", characterId: r.id.bree, patch: { ownerIds: [], party: false } }]), ["taken"]);
    assert.deepEqual(await r.send("dm", 73, rest), [OUT, OUT]);
    assert.deepEqual(r.names(), ["Korvath", "Korvath", "Old sailor", "Vess", "Bree", "Bree"]);
    await r.actor.shutdown({ code: 1012, snapshot: false });
  });

  test("a rename's or a picture's second part is refused though another DM changed the page in between", async () => {
    const r = await room(false);
    assert.deepEqual(await r.send("dm", OP_VERSION, [{ t: "character.update", characterId: r.id.bree, patch: { ownerIds: [], party: false, name: "Someone", defaultImage: null } }]), ["taken"]);
    assert.deepEqual(await r.send("dm", 73, [{ t: "token.update", tokenId: r.id.pc, patch: { name: "Vess" } }]), [OUT]);
    assert.deepEqual(await r.send("dm", 73, [{ t: "token.update", tokenId: r.id.pc, patch: { image: PICTURE } }]), [OUT]);
    assert.deepEqual([r.state().tokens[r.id.pc]!.name, r.state().tokens[r.id.pc]!.image], ["Bree", undefined]);
    await r.actor.shutdown({ code: 1012, snapshot: false });
  });

  test("a picture is refused for a token that keeps its own, whatever the page holds by now, and taken for the others", async () => {
    for (const who of ["dm", "player"] as const) {
      const r = await room(true);
      const pictures = () => [r.state().characters[r.id.bree]!.defaultImage, r.state().tokens[r.id.pc]!.image, r.state().tokens[r.id.hood]!.image];
      assert.deepEqual(await r.send(who, 73, r.picture(r.id.bree, PICTURE, [r.id.hood, r.id.pc])), ["taken", OUT, "taken"]);
      assert.deepEqual(pictures(), [PICTURE, PICTURE, undefined]);
      const other: ImageRef = { ...PICTURE, color: "#000000" };
      assert.deepEqual(await r.send(who, 73, [{ t: "token.update", tokenId: r.id.hood, patch: { image: other } }]), [OUT]);
      assert.deepEqual(await r.send(who, OP_VERSION, [{ t: "token.update", tokenId: r.id.hood, patch: { image: other } }]), ["taken"]);
      assert.deepEqual(pictures(), [PICTURE, PICTURE, other]);
      await r.actor.shutdown({ code: 1012, snapshot: false });
    }
    const r = await room(true);
    assert.deepEqual(await r.send("dm", 73, r.picture(r.id.korvath, PICTURE, [r.id.face, r.id.sailor])), ["taken", OUT, OUT]);
    await r.actor.shutdown({ code: 1012, snapshot: false });
  });

  test("a player hears nothing of a token of their character that they do not see", async () => {
    const r = await room(true);
    const cellar = uuidv7();
    const away: ClientOp[] = [{ t: "scene.create", scene: { id: cellar, name: "Cellar", bounds: { w: 20, h: 20 } } }, { t: "token.update", tokenId: r.id.hood, patch: { sceneId: cellar } }];
    for (const op of away) assert.deepEqual(await r.send("dm", OP_VERSION, [op]), ["taken"]);
    assert.deepEqual(await r.send("player", 73, r.rename(r.id.bree, "Bryn", [r.id.pc])), ["taken", "taken"]);
    assert.deepEqual(r.names(), ["Korvath", "Korvath", "Old sailor", "Bryn", "Bryn", "Bree"]);
    const [[unseen], [gone]] = [await r.send("player", 73, [{ t: "token.update", tokenId: r.id.hood, patch: { name: "Bree" } }]), await r.send("player", 73, [{ t: "token.update", tokenId: uuidv7(), patch: { name: "Bree" } }])];
    assert.equal(unseen, gone);
    await r.actor.shutdown({ code: 1012, snapshot: false });
  });
});
