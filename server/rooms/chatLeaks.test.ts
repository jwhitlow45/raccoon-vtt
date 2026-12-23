import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EDIT_GONE } from "#shared/chatEdits.ts";
import { DM_LINE_BASE } from "#shared/logRings.ts";
import type { LogEntry, RoomState, Viewer } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { projectArchivedLog, projectState, stableStringify } from "#shared/project.ts";
import type { Op, OpOf } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { AT, member, room } from "#shared/testutil.ts";
import { renderLogExport } from "../http/logExport.ts";
import { previewOmits } from "./fanout.ts";
import { remapState } from "./remap.ts";
import { measuredStateBytes } from "./sizeGuard.ts";
import { parseRoomState } from "./stateSchema.ts";

/*
 * The two ways private words could have become public through an edit
 * (D-261222-063), each held on the server's own checks one at a time, as no
 * page's good behavior is assumed:
 *
 * - A device numbers the lines it predicts, and the server may give such a
 *   number to another line. An edit of a whisper sent under a borrowed id
 *   then names the author's public chat (CHAT-PRIV-01).
 * - A hand-made backup may hold a chat for some readers only. An edit of it
 *   would be a chat everyone reads (CHAT-ASTRA-01).
 *
 * Both compare what every reader of the room holds: their live log, the
 * archive's pages, their session's file, and a DM's View as a player.
 */

const DM: Viewer = { memberId: "jake", role: "dm" };
const PAT: Viewer = { memberId: "pat", role: "player" };
const LEE: Viewer = { memberId: "lee", role: "player" };
const KIM: Viewer = { memberId: "kim", role: "player" };
const STRANGER: Viewer = { memberId: "stranger", role: "player" };
const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const EVERYONE = [DM, PAT, LEE, KIM, STRANGER, DISPLAY];
const GONE = { ok: false, code: "gone", message: EDIT_GONE };
const NEW_WORDS = "for Lee's eyes only";
const deps = { canUseAsset: () => true };

const table = (log: LogEntry[] = []) => room({ members: { jake: member("jake", "dm"), pat: member("pat"), lee: member("lee"), kim: member("kim") }, log });

/** A room's committed state and every line its archive took. */
type Table = { state: RoomState; archive: LogEntry[] };

/** One op the server commits at `seq`, all at one time, as ops of one batch may be. */
function commit(t: Table, op: Op, who: Viewer, seq: number): LogEntry {
  assert.deepEqual(canApply(op, who, t.state, deps), { ok: true });
  const result = applyOp(t.state, op, who, { seq, at: AT });
  assert.ok(result.ok, result.ok ? "" : result.message);
  t.state = result.state;
  t.archive.push(...result.log);
  return result.log[0]!;
}

/** Everything `viewer` can get of the room's log: live, the archive's pages, their file, and for the DM each player's preview. */
function held(t: Table, viewer: Viewer): string {
  const live = projectState(t.state, viewer, { sceneId: null }).log;
  const pages = projectArchivedLog(t.state, t.archive, viewer, { sceneId: null });
  const file = renderLogExport({ roomName: "Crypt", names: t.state, me: viewer.memberId, tz: "UTC", dm: viewer.role === "dm", entries: pages });
  const previews = viewer.role !== "dm" ? [] : [PAT, LEE, KIM].map((as) => projectArchivedLog(t.state, t.archive, as, { sceneId: null }).filter((line) => !previewOmits(line, viewer.memberId)));
  return stableStringify({ live, pages, file, previews });
}

/** Both of the server's checks refuse the op, each asked alone, with the same words. */
function goneTwice(t: Table, op: OpOf<"log.revise">, who: Viewer, what: string): void {
  assert.deepEqual(canApply(op, who, t.state, deps), GONE, `${what}: the permission check`);
  const result = applyOp(t.state, op, who, { seq: 90, at: AT });
  assert.deepEqual(result, GONE, `${what}: the reducer`);
}

const whisperTo = (id: string, ...to: string[]): OpOf<"log.revise"> => ({ t: "log.revise", id, kind: "whisper", to, text: NEW_WORDS });

describe("an edit sent under an id the server gave another line (CHAT-PRIV-01, CHAT-ASTRA-10)", () => {
  /**
   * Pat's page wrote a chat and a whisper to Lee and numbered them 1:0 and
   * 2:0. A line of someone else's landed first, so the server's 2:0 is the
   * chat and the whisper is 3:0. Every line carries one time.
   */
  function slowLine(first: [Op, Viewer]): { t: Table; chat: LogEntry; whisper: LogEntry } {
    const t: Table = { state: table(), archive: [] };
    commit(t, ...first, 1);
    const chat = commit(t, { t: "log.chat", text: "Hello, all" }, PAT, 2);
    const whisper = commit(t, { t: "log.whisper", to: ["lee"], text: "meet me at the docks" }, PAT, 3);
    assert.deepEqual([chat.id, whisper.id], ["2:0", "3:0"]);
    assert.equal(chat.at, whisper.at);
    return { t, chat, whisper };
  }

  for (const [who, first] of [
    ["the DM's line", [{ t: "log.chat", text: "Roll initiative" }, DM]],
    ["Pat's second device's line", [{ t: "log.chat", text: "brb" }, PAT]],
  ] as const satisfies [string, [Op, Viewer]][]) {
    test(`after ${who} took the first number, words for Lee never land on the public chat, and no one reads them`, () => {
      const { t, whisper } = slowLine(first);
      const before = EVERYONE.map((v) => held(t, v));
      goneTwice(t, whisperTo("2:0", "lee"), PAT, "the borrowed id");
      assert.deepEqual(EVERYONE.map((v) => held(t, v)), before);
      // The same words under the whisper's own id reach Pat and Lee, everywhere they read, and nobody else anywhere.
      commit(t, whisperTo(whisper.id, "lee"), PAT, 4);
      EVERYONE.forEach((viewer, i) => {
        const now = held(t, viewer);
        if (viewer === PAT || viewer === LEE) assert.equal(now.split(NEW_WORDS).length - 1, 3, `${viewer.memberId}: live, on a page and in the file`);
        else assert.equal(now, before[i], `${viewer.memberId} holds what they held`);
      });
    });
  }

  test("the edit of a whisper moves nothing the room measures, so no size tells anyone else of it", () => {
    const { t, whisper } = slowLine([{ t: "log.chat", text: "Roll initiative" }, DM]);
    const bytes = measuredStateBytes(t.state);
    commit(t, whisperTo(whisper.id, "lee"), PAT, 4);
    assert.equal(measuredStateBytes(t.state), bytes);
  });

  test("words for one person never land on a whisper to another that carries the same time", () => {
    const t: Table = { state: table(), archive: [] };
    const toLee = commit(t, { t: "log.whisper", to: ["lee"], text: "one" }, PAT, 1);
    const toDm = commit(t, { t: "log.whisper", to: ["jake"], text: "two" }, PAT, 2);
    const toBoth = commit(t, { t: "log.whisper", to: ["lee", "jake"], text: "three" }, PAT, 3);
    const before = EVERYONE.map((v) => held(t, v));
    for (const [line, to] of [[toDm, ["lee"]], [toLee, ["jake"]], [toBoth, ["lee"]], [toBoth, ["jake"]], [toLee, ["lee", "jake"]]] as const) goneTwice(t, whisperTo(line.id, ...to), PAT, `${line.id} to ${to.join()}`);
    assert.deepEqual(EVERYONE.map((v) => held(t, v)), before);
  });
});

describe("an edit of a chat a backup brought in for some readers only (CHAT-ASTRA-01)", () => {
  const roots: [string, Partial<LogEntry> & { id: string }, Viewer[]][] = [
    ["to Lee alone", { id: "5:0", to: ["lee"] }, [LEE]],
    ["to Pat alone", { id: "5:0", to: ["pat"] }, [PAT]],
    ["numbered with the DM's lines", { id: `5:${DM_LINE_BASE}` }, [DM]],
  ];
  const lineOf = (root: Partial<LogEntry> & { id: string }): LogEntry => ({ at: AT, kind: "chat", from: "pat", text: "the old private words", ...root });
  const MEMBERS = new Map(["jake", "pat", "lee", "kim"].map((id) => [id, id]));

  for (const [what, root, readers] of roots) {
    test(`a chat ${what} comes in as before, and no edit of it is taken from its own sender`, () => {
      const parsed = parseRoomState(JSON.parse(JSON.stringify(table([lineOf(root)]))));
      assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
      let n = 0;
      const state = remapState(parsed.state, { assets: new Map(), memberIds: MEMBERS, newId: () => `new-${n++}` });
      const t: Table = { state, archive: [...state.log] };
      const [stored] = state.log;
      const before = EVERYONE.map((v) => held(t, v));
      for (const v of EVERYONE) assert.equal(projectArchivedLog(state, t.archive, v, { sceneId: null }).length, readers.includes(v) ? 1 : 0, v.memberId);
      const ops: OpOf<"log.revise">[] = [{ t: "log.revise", id: stored!.id, kind: "chat", text: NEW_WORDS }, whisperTo(stored!.id, "lee"), whisperTo(stored!.id, "pat")];
      for (const op of ops) for (const who of [PAT, LEE, KIM, DM]) goneTwice(t, op, who, `${who.memberId}, as a ${op.kind}`);
      assert.deepEqual(EVERYONE.map((v) => held(t, v)), before);
    });

    test(`a file whose edit names a chat ${what} is refused, public or as private as the chat`, () => {
      const line = lineOf(root);
      const edits: LogEntry[] = [
        { id: "6:0", at: AT, kind: "chat", from: "pat", text: NEW_WORDS, revises: line.id },
        { ...line, id: line.id.replace("5:", "6:"), text: NEW_WORDS, revises: line.id },
        { id: "6:0", at: AT, kind: "whisper", from: "pat", to: ["lee"], text: NEW_WORDS, revises: line.id },
      ];
      for (const edit of edits) {
        const answer = parseRoomState(JSON.parse(JSON.stringify(table([line, edit]))));
        assert.ok(!answer.ok);
        assert.equal(answer.message, "log.1.revises: a message edit does not match its message");
      }
    });
  }
});
