import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderLogExport } from "#server/http/logExport.ts";
import { previewOmits } from "#server/rooms/fanout.ts";
import { remapState } from "#server/rooms/remap.ts";
import { parseRoomState } from "#server/rooms/stateSchema.ts";
import { EDIT_GONE, EDIT_TOO_MANY, EDIT_TOO_OLD, sameAudience } from "./chatEdits.ts";
import { compareLogIds } from "./keys.ts";
import { inLiveLog, liveStart, MAX_LOG, PARTY_LINE_BASE } from "./logRings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import { projectArchivedLog, projectState, stableStringify } from "./project.ts";
import type { Op, OpOf } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { AT, chance, int, member, pick, rng, room } from "./testutil.ts";

/*
 * Who reads an edited message, over random runs of chats, whispers, edits,
 * people joining and leaving, and players made DMs and back, from rooms a
 * backup may have brought private chats and earlier edits into.
 *
 * Each run plays two rooms with the same ops, but the second never gets the
 * edits of whispers. Whoever is no party to those must hold the same bytes
 * in both, live, from the archive, in their file and in a DM's View as a
 * player. What an edit is answered is held against the rules written out
 * plainly here, not against the code that decides them.
 */

const MEMBERS = ["d1", "d2", "p1", "p2", "p3"];
const SEATS = 8;
const STRANGER: Viewer = { memberId: "stranger", role: "player" };
const MINUTE = 60_000;
const START = Date.parse(AT);
const SHORT = { seeds: 40, steps: 60 };
const LONG = { seeds: 3, steps: 900 };
const deps = { canUseAsset: () => true };

/** A room's committed state and every line its archive took. */
type Table = { state: RoomState; archive: LogEntry[] };

const viewerOf = (state: RoomState, id: string): Viewer => ({ memberId: id, role: state.members[id]!.kind === "dm" ? "dm" : "player" });
const everyone = (state: RoomState): Viewer[] => [...Object.keys(state.members).map((id) => viewerOf(state, id)), STRANGER];
const live = (state: RoomState, viewer: Viewer): LogEntry[] => projectState(state, viewer, { sceneId: null }).log;
const pages = (t: Table, viewer: Viewer): LogEntry[] => projectArchivedLog(t.state, t.archive, viewer, { sceneId: null });
const party = (line: LogEntry): string[] => [line.from!, ...(line.to ?? [])];
const others = (r: () => number, state: RoomState, from: string): string[] => {
  const rest = Object.keys(state.members).filter((id) => id !== from);
  const to = rest.filter(() => chance(r, 0.4));
  return to.length > 0 ? to : [pick(r, rest)];
};

/** A room as a backup leaves it: private chats of both kinds, whispers and edits, under their new ids. */
function start(r: () => number): Table {
  const log: LogEntry[] = [];
  if (chance(r, 0.7)) {
    for (let seq = 1; seq <= int(r, 3, 12); seq++) {
      const from = pick(r, MEMBERS);
      const base = { at: AT, from, text: `old ${seq}` };
      const roots = log.filter((e) => e.revises === undefined && e.from === from && (e.kind === "whisper" || (e.to === undefined && e.id.endsWith(":0"))));
      const kind = int(r, 0, 5);
      if (kind === 0) log.push({ ...base, id: `${seq}:0`, kind: "chat", to: [pick(r, MEMBERS)] });
      else if (kind === 1) log.push({ ...base, id: `${seq}:900000`, kind: "chat" });
      else if (kind === 2) log.push({ ...base, id: `${seq}:0`, kind: "whisper", to: [pick(r, MEMBERS.filter((id) => id !== from))] });
      else if (kind === 3 && roots.length > 0) {
        const root = pick(r, roots);
        log.push({ ...base, id: `${seq}:0`, kind: root.kind, ...(root.to ? { to: root.to } : {}), revises: root.id });
      } else log.push({ ...base, id: `${seq}:0`, kind: "chat" });
    }
  }
  const members = Object.fromEntries(MEMBERS.map((id) => [id, member(id, id.startsWith("d") ? "dm" : "player")]));
  const parsed = parseRoomState(JSON.parse(JSON.stringify(room({ members, log }))));
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
  let n = 0;
  const state = remapState(parsed.state, { assets: new Map(), memberIds: new Map(MEMBERS.map((id) => [id, id])), newId: () => `new-${n++}` });
  return { state, archive: [...state.log] };
}

type Step = { op: Op; who: Viewer };

/** An edit of some line by someone: most often the author's own page's, else with one thing about it wrong. */
function drawEdit(r: () => number, t: Table, n: number): Step {
  const { state, archive } = t;
  const ids = Object.keys(state.members);
  const sent = archive.filter((e) => e.kind !== "event");
  const recent = sent.slice(-6);
  // Now and then the newest edit's message once more, so some message meets the most edits it may have.
  const again = sent.findLast((e) => e.revises !== undefined);
  const line = sent.length === 0 ? null : again && chance(r, 0.4) ? again : pick(r, chance(r, 0.7) ? recent : sent);
  if (line === null || chance(r, 0.05)) return { who: viewerOf(state, pick(r, ids)), op: { t: "log.revise", id: `${int(r, 1, n + 5)}:${pick(r, [0, 1, 100_000, 900_000])}`, kind: "chat", text: `edit ${n}` } };
  const root = line.revises !== undefined && chance(r, 0.7) ? (archive.find((e) => e.id === line.revises) ?? line) : line;
  const who = root.from !== undefined && state.members[root.from] && chance(r, 0.8) ? root.from : pick(r, ids);
  const kind = chance(r, 0.9) ? (root.kind as "chat" | "whisper") : root.kind === "chat" ? "whisper" : "chat";
  const to = kind === "chat" ? undefined : chance(r, 0.85) && root.to ? [...root.to].reverse() : others(r, state, who);
  const words = chance(r, 0.15) ? (archive.filter((e) => e.id === root.id || e.revises === root.id).at(-1)?.text ?? "x") : `edit ${n}`;
  return { who: viewerOf(state, who), op: { t: "log.revise", id: root.id, kind, ...(to ? { to } : {}), text: words } };
}

function draw(r: () => number, t: Table, n: number): Step {
  const { state } = t;
  const ids = Object.keys(state.members);
  const roll = r();
  if (roll < 0.5) return drawEdit(r, t, n);
  const from = pick(r, ids);
  if (roll < 0.68) return { who: viewerOf(state, from), op: { t: "log.chat", text: `chat ${n}` } };
  if (roll < 0.88) return { who: viewerOf(state, from), op: { t: "log.whisper", to: others(r, state, from), text: `whisper ${n}` } };
  const server: Viewer = { memberId: "server", role: "dm" };
  if (roll < 0.92 && ids.length < SEATS) {
    // Whoever joins is new: the server gives every member an id of their own, someone back after a removal too.
    const id = `g${n}`;
    return { who: server, op: { t: "sys.memberJoin", member: { id, name: id, color: "#ff0000", kind: "player", createdAt: AT } } };
  }
  if (roll < 0.95 && ids.length > 3) return { who: server, op: { t: "sys.memberRemove", memberId: from } };
  return { who: server, op: { t: "sys.memberSetKind", memberId: from, kind: state.members[from]!.kind === "dm" ? "player" : "dm" } };
}

type Answer = { ok: false; code: string; message: string } | { ok: true; line: boolean };
const GONE: Answer = { ok: false, code: "gone", message: EDIT_GONE };

/** What an edit must be answered, by the rules in plain words. */
function answerTo(t: Table, op: OpOf<"log.revise">, who: Viewer, now: number): Answer {
  const message = live(t.state, who).find((e) => e.id === op.id);
  const publicChat = message?.kind === "chat" && message.to === undefined && Number(op.id.split(":")[1]) < PARTY_LINE_BASE;
  const mine = message !== undefined && message.from === who.memberId && message.revises === undefined && (publicChat || message.kind === "whisper");
  const samePeople = mine && message.kind === op.kind && [...new Set(op.to)].sort().join() === [...new Set(message.to)].sort().join();
  if (!samePeople) return GONE;
  const edits = t.archive.filter((e) => e.revises === op.id);
  if ((edits.at(-1) ?? message).text === op.text) return { ok: true, line: false };
  if (now - Date.parse(message.at) > 15 * MINUTE) return { ok: false, code: "invalid", message: EDIT_TOO_OLD };
  if (edits.length >= 5) return { ok: false, code: "invalid", message: EDIT_TOO_MANY };
  return { ok: true, line: true };
}

/** Everything `viewer` can get of the room's log, and for a DM what each player's preview shows. */
function held(t: Table, viewer: Viewer): string {
  const theirs = pages(t, viewer);
  const file = renderLogExport({ roomName: "Crypt", names: t.state, me: viewer.memberId, tz: "UTC", dm: viewer.role === "dm", entries: theirs });
  return stableStringify({ live: live(t.state, viewer), pages: theirs, file, previews: previews(t, viewer).map((p) => p.pages) });
}

/**
 * Whether a DM's previews show the same live lines in two rooms. A player's
 * live log starts later once they hold more whispers than it keeps
 * (logRings.ts liveStart), and an edit counts there as any whisper does, so
 * the lines are compared from where the later of the two starts.
 */
function samePreviews(a: Table, b: Table, dm: Viewer): boolean {
  const theirs = previews(b, dm);
  return previews(a, dm).every((shown, i) => {
    const starts = [a, b].map((t) => liveStart(t.state, shown.as)).filter((id) => id !== null);
    const since = (lines: LogEntry[]) => lines.filter((line) => starts.every((id) => compareLogIds(line.id, id) >= 0));
    return stableStringify(since(shown.live)) === stableStringify(since(theirs[i]!.live));
  });
}

/** What a DM's View as each player shows, live and from the archive. */
function previews(t: Table, dm: Viewer): { as: Viewer; live: LogEntry[]; pages: LogEntry[] }[] {
  if (dm.role !== "dm") return [];
  const shown = (lines: LogEntry[]) => lines.filter((line) => !previewOmits(line, dm.memberId));
  return Object.values(t.state.members)
    .filter((m) => m.kind === "player")
    .map((m) => viewerOf(t.state, m.id))
    .map((as) => ({ as, live: shown(live(t.state, as)), pages: shown(pages(t, as)) }));
}

/** Runs one random room, and returns how often each answer came, so the runs prove they reached every rule. */
function run(seed: number, steps: number, every: number, counts: Record<string, number>): void {
  const r = rng(seed);
  const t = start(r);
  // The same room, but for the edits of whispers, which it never gets.
  const without: Table = { state: t.state, archive: [...t.archive] };
  /** Who read each line as it was written, or as the room was imported. */
  const readers = new Map<string, Set<string>>();
  const readNow = (id: string) => new Set(Object.keys(t.state.members).filter((m) => live(t.state, viewerOf(t.state, m)).some((e) => e.id === id)));
  for (const line of t.archive) readers.set(line.id, readNow(line.id));
  /** Everyone who took part in a whisper that was edited in the first room alone. */
  const partyToEdits = new Set<string>();
  let now = START;
  for (let n = 0; n < steps; n++) {
    const seq = 100 + n;
    // In a long run the clock all but stands still, so edits reach for lines the rings have dropped.
    if (steps === SHORT.steps ? chance(r, 0.15) : chance(r, 0.01)) now += pick(r, [1, MINUTE, 5 * MINUTE, 15 * MINUTE]);
    const { op, who } = draw(r, t, n);
    const where = `seed ${seed}, step ${n}, ${who.memberId}: ${JSON.stringify(op)}`;
    const at = new Date(now).toISOString();
    const allowed = canApply(op, who, t.state, deps);
    const result = applyOp(t.state, op, who, { seq, at });
    if (op.t === "log.revise") {
      const expected = answerTo(t, op, who, now);
      if (expected.ok) {
        assert.deepEqual(allowed, { ok: true }, where);
        assert.ok(result.ok, where);
        assert.equal(result.log.length, expected.line ? 1 : 0, where);
        counts[expected.line ? `edited a ${op.kind}` : "same words"]! += 1;
      } else {
        // The permission check knows the message and not the clock, so it refuses nothing but what is gone.
        assert.deepEqual(allowed, expected === GONE ? GONE : { ok: true }, where);
        assert.deepEqual(result, expected, where);
        counts[expected.message]! += 1;
      }
    }
    if (!result.ok) continue;
    const before = t.state;
    t.state = result.state;
    t.archive.push(...result.log);
    for (const line of result.log) {
      readers.set(line.id, readNow(line.id));
      if (line.revises === undefined) continue;
      const message = t.archive.find((e) => e.id === line.revises)!;
      assert.deepEqual([line.kind, line.from, line.to], [message.kind, message.from, message.to], where);
      assert.ok(sameAudience(line, message), where);
      const joined = Object.keys(before.members).filter((id) => !readers.get(message.id)!.has(id));
      for (const id of readers.get(line.id)!) {
        assert.ok(readers.get(message.id)!.has(id) || (line.kind === "chat" && joined.includes(id)), `${where}: ${id} reads an edit of a message they never got`);
      }
      if (line.kind === "whisper") for (const id of party(line)) partyToEdits.add(id);
    }
    if (op.t !== "log.revise" || op.kind !== "whisper") {
      const twin = applyOp(without.state, op, who, { seq, at });
      assert.ok(twin.ok, `${where}: the room without whispers' edits refuses it`);
      without.state = twin.state;
      without.archive.push(...twin.log);
    }
    if (n % every !== every - 1 && n !== steps - 1) continue;

    for (const viewer of everyone(t.state)) {
      const mine = live(t.state, viewer);
      const theirs = pages(t, viewer);
      if (viewer !== STRANGER) {
        const kept = new Set(t.state.log.map((e) => e.id));
        assert.deepEqual(theirs.filter((e) => kept.has(e.id) && inLiveLog(t.state, viewer, e.id)), mine, `${where}: ${viewer.memberId}'s live log and pages differ`);
      }
      for (const lines of [mine, theirs, ...previews(t, viewer).flatMap((p) => [p.live, p.pages])]) {
        for (const line of lines) if (line.kind === "whisper") assert.ok(party(line).includes(viewer.memberId), `${where}: ${viewer.memberId} holds ${line.id}`);
      }
      // A reader whose live log starts after the message gets the edit alone there, and the message on an older page.
      for (const lines of [theirs, ...previews(t, viewer).map((p) => p.pages)]) {
        const ids = new Set(lines.map((e) => e.id));
        for (const line of lines) if (line.revises !== undefined) assert.ok(ids.has(line.revises), `${where}: ${viewer.memberId} gets ${line.id} without its message`);
      }
      if (!partyToEdits.has(viewer.memberId)) {
        assert.ok(held(t, viewer) === held(without, viewer) && samePreviews(t, without, viewer), `${where}: ${viewer.memberId} can tell a whisper was edited`);
        counts.paired! += 1;
      }
    }
  }
  for (const message of t.archive) {
    const edits = t.archive.filter((e) => e.revises === message.id);
    assert.ok(edits.length <= 5, `seed ${seed}: ${message.id} has ${edits.length} edits`);
    for (const edit of edits) assert.ok(Date.parse(edit.at) - Date.parse(message.at) <= 15 * MINUTE, `seed ${seed}: ${edit.id} came late`);
  }
  if (steps === LONG.steps) assert.ok(t.archive.filter((e) => e.kind === "chat" && !live(t.state, viewerOf(t.state, Object.keys(t.state.members)[0]!)).some((l) => l.id === e.id)).length > MAX_LOG / 4, "the run outgrew the shared ring");
}

const none = (): Record<string, number> => ({ "edited a chat": 0, "edited a whisper": 0, "same words": 0, [EDIT_GONE]: 0, [EDIT_TOO_OLD]: 0, [EDIT_TOO_MANY]: 0, paired: 0 });

describe("who reads an edited message (shared/chatEdits.ts)", () => {
  test("random tables: only a message's own readers get its edit, live, archived, in a file and in a preview, and every refusal reads alike", () => {
    const counts = none();
    for (let seed = 1; seed <= SHORT.seeds; seed++) run(seed, SHORT.steps, 1, counts);
    for (const [what, n] of Object.entries(counts)) assert.ok(n >= 10, `${what}: ${n} times is too few to mean anything`);
  });

  test("random long tables, past what the live log keeps: a message out of its author's live log is gone, and the rest holds", () => {
    const counts = none();
    for (let seed = 1; seed <= LONG.seeds; seed++) run(1_000 + seed, LONG.steps, 60, counts);
    assert.ok(counts["edited a chat"]! > 50 && counts["edited a whisper"]! > 50 && counts[EDIT_GONE]! > 50, JSON.stringify(counts));
  });
});
