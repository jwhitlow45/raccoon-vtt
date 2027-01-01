import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { compareLogIds, keys, type EntityKey } from "./keys.ts";
import { LIMITS, serializedBytes } from "./limits.ts";
import {
  cutLine,
  DM_LINE_BASE,
  dmNumbered,
  droppedLines,
  holdsOp,
  lineAudience,
  linesPastStart,
  liveStart,
  logsInIdOrder,
  MAX_LOG,
  memberRing,
  ownLines,
  PARTY_LINE_BASE,
  PARTY_SLOT,
  rosterRanks,
  takenBackLines,
  whisperParties,
  withCheck,
  type MemberRing,
} from "./logRings.ts";
import type { LogEntry, LogEvent, RoomState, Viewer } from "./model.ts";
import { applyChanges, dependents, diffProjection, heldOf, lineReach, projectArchivedLog, projectEntity, projectState, stableStringify, type HeldEntry, type ProjectedState } from "./project.ts";
import { MAX_CHAT, MAX_OWNERS, type Op } from "./protocol.ts";
import { applyOp } from "./reducer.ts";
import { TOO_MANY_LINES, Tx } from "./reducer/tx.ts";
import { markWritable } from "./writable.ts";
import { AT, DM, P1, P2, chance, effect, member, pick, randomState, rng, room, token } from "./testutil.ts";

/**
 * The room log's rings (shared/logRings.ts, design 7.3). The randomized
 * test writes long runs of mixed lines, several to an op as real ops do,
 * while members come and go, and checks after them what must always hold:
 *
 * 1. Bounds: the shared lines are at most MAX_LOG, the DM lines at most
 *    `dmLogLines`, each player's copies of party lines inside their ring
 *    (memberRing), no copy of a member gone, and the whispers inside the
 *    room's count and bytes.
 * 2. Own newest: the shared lines, the DM lines, each player's copies and
 *    each member's whispers are their ring's newest, less those older than
 *    the oldest shared line once the shared lines are full.
 * 3. Audience: every viewer's live log is the same as in a room that was
 *    never written a line they do not receive, by the real projection of
 *    the room the op left: a whisper they are not party to, a line about a
 *    creature only others play, or one no player could read.
 * 4. No gap: a viewer's live log holds every line they may read from its
 *    oldest on, so the archive's pages, which start before it, leave
 *    nothing out.
 * 5. Ids: in order, unique, and the lines a player gets in one op count 0,
 *    1, 2, and their party lines on from the start of their own run.
 * 6. Fan-out: each viewer's copy kept by the ev changes (touched keys,
 *    their dependents and the lines a live log's start passed) is their
 *    fresh projection.
 * 7. Lookups: whether the log in memory holds an op for a viewer (holdsOp)
 *    is the same as in the room never written a line they do not receive.
 */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const VIEWERS = [DM, DM2, P1, P2, DISPLAY];
const MEMBERS = ["dm1", "dm2", "p1", "p2"];
const GUESTS = ["g1", "g2", "g3", "g4", "g5", "g6"];

function base(): RoomState {
  const state = room();
  state.members.dm2 = { ...state.members.dm1!, id: "dm2", name: "dm2" };
  // A goblin no player owns or sees: its lines are the DM's.
  state.tokens.gob = token("gob", { visibility: "dm" });
  // P1's pet, and the mount P1 and P2 share, which players who do not own them never see: their lines are their players'.
  state.tokens.pet = token("pet", { visibility: "dm", ownerIds: ["p1"] });
  state.tokens.mount = token("mount", { visibility: "dm", ownerIds: ["p1", "p2"] });
  // P2's hero, whom everyone sees.
  state.tokens.hero = token("hero", { kind: "pc", ownerIds: ["p2"] });
  return state;
}

type Line = Omit<LogEntry, "id" | "at">;
type Step = { lines: Line[] } | { join: string } | { leave: string };

const roll = (tokenId: string, extra: Partial<Extract<LogEvent, { type: "roll" }>> = {}): LogEvent => ({ type: "roll", test: { kind: "save", choices: [{ ability: "dex" }] }, tokenId, total: 12, ...extra });
const die = (extra: Record<string, unknown> = {}) => ({ formula: "1d20", faces: [7], total: 7, ...extra });

function randomLine(r: () => number, state: RoomState): Line {
  const guests = GUESTS.filter((g) => state.members[g]);
  const roll100 = r();
  if (roll100 < 0.25) return { kind: "chat", from: pick(r, MEMBERS), text: "x".repeat(1 + Math.floor(r() * 30)) };
  if (roll100 < 0.6) {
    const about = pick(r, ["gob", "pet", "mount", "hero", ...guests.map((g) => `pet-${g}`)]);
    const events: LogEvent[] = [
      { type: "hp", tokenId: about, change: "damage", amount: 3, ...(about === "hero" ? { seen: true as const } : {}) },
      { type: "teleport", tokenId: "gob", past: "wall" },
      { type: "area", templateId: "glyph", tokenId: "gob", trigger: "enter", area: "Glyph", hidden: true },
      roll(about === "gob" ? "pet" : about),
      // A DM's mark with pass or fail hidden, which its own players never read.
      roll("hero", { result: "pass", tag: "t1", mark: true }),
      { type: "dice", by: "dm1", to: "all", rolls: [{ ...die(), tokenId: about, ...(about === "hero" ? { seen: true as const } : {}) }] },
      { type: "dice", by: "p2", to: "dm", rolls: [die()] },
    ];
    return { kind: "event", data: pick(r, events) };
  }
  const parties = [...MEMBERS, ...guests];
  const from = pick(r, parties);
  const to = parties.filter((m) => m !== from && chance(r, 0.3));
  return { kind: "whisper", from, to: to.length > 0 ? to : [pick(r, parties.filter((m) => m !== from))], text: "psst" };
}

function randomStep(r: () => number, state: RoomState): Step {
  const roll100 = r();
  const absent = GUESTS.filter((g) => !state.members[g]);
  const present = GUESTS.filter((g) => state.members[g]);
  if (roll100 < 0.03 && absent.length > 0) return { join: pick(r, absent) };
  if (roll100 < 0.05 && present.length > 0) return { leave: pick(r, present) };
  // Only `log.whisper` writes a whisper, and nothing else beside it, so an op of several lines holds none.
  const first = randomLine(r, state);
  if (first.kind === "whisper" || !chance(r, 0.3)) return { lines: [first] };
  const more = Array.from({ length: 1 + Math.floor(r() * 3) }, () => randomLine(r, state)).filter((l) => l.kind !== "whisper");
  return { lines: [first, ...more] };
}

/**
 * Writes lines as one op does, at `seq`: the room after it, what the op touched, every line it wrote and each line's
 * own, in the order written: the line, and a party line's copies after it.
 */
function write(state: RoomState, lines: readonly Line[], seq: number): { state: RoomState; touched: EntityKey[]; written: LogEntry[]; copies: LogEntry[][] } {
  const tx = new Tx(state, DM, { seq, at: AT });
  for (const line of lines) tx.addLog(line);
  tx.finish();
  const copies: LogEntry[][] = [];
  for (const e of tx.log) {
    if (lineAudience(e) === "party") copies.at(-1)!.push(e);
    else copies.push([e]);
  }
  assert.equal(copies.length, lines.length);
  return { state: tx.state, touched: tx.touched(), written: tx.log, copies };
}

/** A member joining or leaving, by the server's own ops, with a pet of their own for a guest who joins. */
function churn(state: RoomState, step: { join: string } | { leave: string }, seq: number): { state: RoomState; touched: EntityKey[]; written: LogEntry[] } {
  let start = state;
  if ("join" in step) start = { ...state, tokens: { ...state.tokens, [`pet-${step.join}`]: token(`pet-${step.join}`, { visibility: "dm", ownerIds: [step.join] }) } };
  const op: Op = "join" in step ? { t: "sys.memberJoin", member: { id: step.join, name: step.join, color: "#ff0000", kind: "player", createdAt: AT } } : { t: "sys.memberRemove", memberId: step.leave };
  const r = applyOp(start, op, DM, { seq, at: AT });
  assert.ok(r.ok, r.ok ? "" : r.message);
  return { state: r.state, touched: [...r.touched, ...("join" in step ? [keys.token(`pet-${step.join}`)] : [])], written: r.log };
}

/** Whether a viewer receives a line: the real projection for them of the room the op left carries one of its copies. */
function receives(viewer: Viewer, copies: readonly LogEntry[], after: RoomState): boolean {
  return copies.some((c) => projectArchivedLog(after, [c], viewer, { sceneId: "s1" }).length > 0);
}

type Copy = { viewer: Viewer; held: Map<EntityKey, HeldEntry>; view: ProjectedState };

function liveLog(state: RoomState, viewer: Viewer): LogEntry[] {
  return projectState(state, viewer, { sceneId: "s1" }).log;
}

const index = (id: string) => Number(id.slice(id.indexOf(":") + 1));

const bytesOf = (lines: readonly LogEntry[]) => lines.reduce((n, e) => n + serializedBytes(e), 0);

const seqOf = (id: string) => Number(id.slice(0, id.indexOf(":")));

/** The lines a lookup's answer would give the viewer, by its projection, as the server's lookup reads them (logHistory.ts heldOpLines). */
const readBy = (state: RoomState, viewer: Viewer) => (lines: readonly LogEntry[]) => new Set(projectArchivedLog(state, lines, viewer, { sceneId: null }).map((e) => e.id));

/**
 * The ops whose lookup the random run asks about: those just before and
 * after every room's oldest line, where the viewer's live log starts and
 * its oldest line, the newest ops, and every fifth op between.
 */
function lookupSeqs(rooms: readonly RoomState[], viewer: Viewer, newest: number): number[] {
  const out = new Set<number>([newest, newest + 1]);
  for (const r of rooms) {
    const start = liveStart(r, viewer);
    const first = liveLog(r, viewer)[0]?.id;
    for (const id of [r.log[0]?.id, start ?? undefined, first]) {
      if (id === undefined) continue;
      for (const d of [-1, 0, 1, 2]) out.add(seqOf(id) + d);
    }
  }
  for (let s = newest; s > 0 && s > newest - 300; s -= 5) out.add(s);
  return [...out].filter((s) => s > 0);
}

/** A member's ring of `lines`, theirs in id order: the newest while their count and bytes stay inside `bound`. */
function ringOf(lines: readonly LogEntry[], bound: MemberRing): LogEntry[] {
  const out: LogEntry[] = [];
  let bytes = 0;
  for (let i = lines.length - 1; i >= 0 && out.length < bound.lines; i--) {
    const size = serializedBytes(lines[i]!);
    if (bytes + size > bound.bytes) break;
    bytes += size;
    out.unshift(lines[i]!);
  }
  return out;
}

describe("the log's rings (shared/logRings.ts)", () => {
  test("a line no player gets is one no player's projection carries, in any room", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const state = randomState(rng(seed));
      for (const line of state.log) {
        if (lineAudience(line) !== "dm") continue;
        for (const viewer of [P1, P2, DISPLAY]) assert.deepEqual(projectArchivedLog(state, [line], viewer, { sceneId: "s1" }), [], `seed ${seed}: ${line.data?.type} reached ${viewer.memberId}`);
      }
    }
  });

  test("a table display, which shows no log, gets no line of it, live or from the archive", () => {
    const lines: Line[] = [
      { kind: "chat", from: "p1", text: "hi" },
      { kind: "event", data: { type: "hp", tokenId: "hero", change: "damage", amount: 1, seen: true } },
      { kind: "event", data: { type: "dice", by: "p2", to: "all", rolls: [die()] } },
    ];
    const state = write(base(), lines, 3).state;
    assert.equal(liveLog(state, P1).length, lines.length, "every member reads each line");
    assert.deepEqual(liveLog(state, DISPLAY), []);
    assert.deepEqual(projectArchivedLog(state, state.log, DISPLAY, { sceneId: "s1" }), []);
  });

  test("random runs of mixed lines, while members come and go, keep every ring's invariants", () => {
    const steps = 900;
    for (const seed of [3, 17, 29]) {
      const r = rng(seed);
      let state = base();
      // What each viewer's room would be had it never been written a line they do not receive.
      const alone = new Map(VIEWERS.map((v) => [v, base()]));
      const copies: Copy[] = VIEWERS.map((viewer) => {
        const view = projectState(state, viewer, { sceneId: "s1" });
        return { viewer, held: heldOf(view), view };
      });
      const history: LogEntry[] = [];
      const joinedAt = new Map<string, number>();
      let joins = 0;
      for (let step = 0; step < steps; step++) {
        const seq = step + 1;
        const before = state;
        const drawn = randomStep(r, state);
        // The run opens on a line only the DM reads, so until the shared lines fill, the room's oldest line is one no player gets.
        const plan: Step = step === 0 ? { lines: [{ kind: "event", data: { type: "teleport", tokenId: "gob", past: "wall" } }] } : drawn;
        let out: { state: RoomState; touched: EntityKey[]; written: LogEntry[] };
        if ("lines" in plan) {
          const wrote = write(state, plan.lines, seq);
          out = wrote;
          for (const [viewer, room] of alone) alone.set(viewer, write(room, plan.lines.filter((_, i) => receives(viewer, wrote.copies[i]!, wrote.state)), seq).state);
        } else {
          out = churn(state, plan, seq);
          if ("join" in plan) {
            joins++;
            joinedAt.set(plan.join, seq);
          }
          for (const [viewer, room] of alone) alone.set(viewer, churn(room, plan, seq).state);
        }
        state = out.state;
        history.push(...out.written);
        const where = `seed ${seed}, step ${step}`;
        const roster = Object.keys(state.members);

        // 5. Ids.
        const ids = state.log.map((e) => e.id);
        assert.deepEqual(ids, [...ids].sort(compareLogIds), `${where}: in id order`);
        assert.equal(new Set(ids).size, ids.length, `${where}: unique`);
        for (const viewer of VIEWERS) {
          const got = out.written.filter((e) => projectArchivedLog(state, [e], viewer, { sceneId: "s1" }).length > 0).map((e) => index(e.id));
          const shared = got.filter((i) => i < PARTY_LINE_BASE);
          assert.deepEqual(shared, shared.map((_, i) => i), `${where}: ${viewer.memberId}'s ids in the op count on from 0`);
          if (viewer.role === "dm") continue;
          const own = got.filter((i) => i >= PARTY_LINE_BASE && i < DM_LINE_BASE);
          const run = PARTY_LINE_BASE + rosterRanks(before.members).get(viewer.memberId)! * PARTY_SLOT;
          assert.deepEqual(own, own.map((_, i) => run + i), `${where}: ${viewer.memberId}'s party lines count on from their own run`);
        }

        // 1 and 2. Bounds, and each ring its own newest.
        const shared = state.log.filter((e) => lineAudience(e) === "shared");
        const writtenShared = history.filter((e) => lineAudience(e) === "shared");
        assert.deepEqual(shared.map((e) => e.id), writtenShared.slice(-MAX_LOG).map((e) => e.id), `${where}: the shared lines are their newest`);
        const floor = shared.length >= MAX_LOG ? shared[0]!.id : null;
        const sinceFloor = (e: LogEntry) => floor === null || compareLogIds(e.id, floor) >= 0;
        const dm = state.log.filter((e) => lineAudience(e) === "dm");
        assert.deepEqual(dm.map((e) => e.id), history.filter((e) => lineAudience(e) === "dm").slice(-LIMITS.dmLogLines).filter(sinceFloor).map((e) => e.id), `${where}: the DM lines are their newest`);
        const party = state.log.filter((e) => lineAudience(e) === "party");
        const copyRing = memberRing("party", roster.length);
        for (const reader of roster) {
          const held = party.filter((e) => e.to![0] === reader);
          assert.ok(held.length <= copyRing.lines && bytesOf(held) <= copyRing.bytes, `${where}: ${reader} holds ${held.length} copies`);
          const theirs = history.filter((e) => lineAudience(e) === "party" && e.to![0] === reader && sinceFloor(e));
          assert.deepEqual(held.map((e) => e.id), theirs.slice(theirs.length - held.length).map((e) => e.id), `${where}: ${reader}'s copies are their newest`);
        }
        assert.ok(party.every((e) => e.to!.length === 1 && roster.includes(e.to![0]!)), `${where}: every copy names one current member`);
        assert.ok(party.every((e) => e.copyOf !== undefined && dmNumbered(e.copyOf) && e.copyOf.startsWith(e.id.slice(0, e.id.indexOf(":") + 1))), `${where}: every copy names a DM line of its op`);
        const whispers = state.log.filter((e) => e.kind === "whisper");
        assert.ok(whispers.length <= LIMITS.whispersPerRoom && bytesOf(whispers) <= LIMITS.whisperBytesPerRoom, `${where}: ${whispers.length} whispers`);
        // Each ring keeps at least its bound at the largest roster the run can have, of the lines since its member last joined.
        const largest = MEMBERS.length + GUESTS.length;
        for (const m of roster) {
          const since = (e: LogEntry) => sinceFloor(e) && Number(e.id.slice(0, e.id.indexOf(":"))) > (joinedAt.get(m) ?? 0);
          const newest = [
            ...ringOf(history.filter((e) => e.kind === "whisper" && whisperParties(e).includes(m) && since(e)), memberRing("whisper", largest)),
            ...ringOf(history.filter((e) => lineAudience(e) === "party" && e.to![0] === m && since(e)), memberRing("party", largest)),
          ];
          const held = new Set(state.log);
          assert.deepEqual(newest.filter((e) => !held.has(e)).map((e) => e.id), [], `${where}: ${m}'s newest whispers and copies stay`);
        }
        assert.deepEqual(droppedLines(state.log, state.members), [], `${where}: the rings hold what they keep`);

        // 6. Fan-out, every step, so each copy's held map stays the server's.
        const candidates = new Set([...out.touched, ...dependents(before, out.touched), ...dependents(state, out.touched), ...linesPastStart(before, state, VIEWERS).map((id) => keys.log(id))]);
        for (const copy of copies) {
          const next = new Map<EntityKey, unknown>();
          for (const key of candidates) next.set(key, projectEntity(key, state, copy.viewer, { sceneId: "s1" }));
          const diff = diffProjection(copy.held, next);
          copy.held = diff.held;
          copy.view = applyChanges(copy.view, diff.changes);
        }

        if (step % 10 !== 9 && step !== steps - 1) continue;
        for (const copy of copies) {
          const viewer = copy.viewer;
          const live = liveLog(state, viewer);
          const name = `${where}, ${viewer.memberId}`;
          assert.equal(stableStringify(copy.view.log), stableStringify(live), `${name}: the ev stream keeps the live log`);
          // 3. Audience.
          assert.deepEqual(live, liveLog(alone.get(viewer)!, viewer), `${name}: lines they never receive changed their log`);
          // 7. Lookups: whether memory holds an op of theirs reads only lines they receive.
          if (step % 50 === 49 || step === steps - 1) {
            const own = alone.get(viewer)!;
            for (const s of lookupSeqs([state, own], viewer, seq)) assert.equal(holdsOp(state, viewer, s, readBy(state, viewer)), holdsOp(own, viewer, s, readBy(own, viewer)), `${name}: op ${s} read from memory in one room and the archive in the other`);
          }
          // 4. No gap.
          const readable = projectArchivedLog(state, history, viewer, { sceneId: "s1" }).sort((a, b) => compareLogIds(a.id, b.id));
          if (viewer.role !== "dm") assert.ok([...live, ...readable].every((e) => e.parts === undefined && e.copyOf === undefined), `${name}: a DM's field reached a player`);
          const first = live[0];
          const fromFirst = first ? readable.filter((e) => compareLogIds(e.id, first.id) >= 0) : [];
          if (process.env.DEBUG_RINGS && stableStringify(live.map((e) => e.id)) !== stableStringify(fromFirst.map((e) => e.id))) {
            const a = new Set(live.map((e) => e.id));
            const missing = fromFirst.filter((e) => !a.has(e.id));
            console.log(name, "start", liveStart(state, viewer), "missing", missing.map((e) => [e.id, e.kind, e.to, e.data?.type]), "roster", Object.keys(state.members));
          }
          assert.deepEqual(live.map((e) => e.id), fromFirst.map((e) => e.id), `${name}: a gap in the live log`);
        }
      }
      // The run reached every bound, so each rule above was tested where it bites.
      assert.ok(history.filter((e) => lineAudience(e) === "shared").length > MAX_LOG, `seed ${seed}: shared lines`);
      assert.ok(VIEWERS.some((v) => liveStart(state, v) !== null), `seed ${seed}: a live log started at a ring's bound`);
      assert.ok(MEMBERS.some((m) => history.filter((e) => e.kind === "whisper" && whisperParties(e).includes(m)).length > LIMITS.whispersKept), `seed ${seed}: whispers`);
      assert.ok(history.filter((e) => lineAudience(e) === "party" && e.to![0] === "p1").length > LIMITS.partyLinesKept, `seed ${seed}: party lines`);
      const mounts = history.filter((e) => lineAudience(e) === "party" && e.data?.type === "hp" && e.data.tokenId === "mount");
      assert.ok(mounts.some((e) => e.to![0] === "p1") && mounts.some((e) => e.to![0] === "p2"), `seed ${seed}: a line two players read`);
      assert.ok(joins > 2 && history.some((e) => lineAudience(e) === "party" && GUESTS.includes(e.to![0]!)), `seed ${seed}: members came and went`);
    }
  });

  test("a whisper or a line a player cannot read never changes another viewer's log, even with the shared lines full", () => {
    let state = base();
    state.log = Array.from({ length: MAX_LOG }, (_, i) => ({ id: `1:${i}`, at: AT, kind: "chat" as const, from: "p1", text: `m${i}` }));
    const others: Line[] = [
      { kind: "whisper", from: "p1", to: ["dm1"], text: "only us" },
      { kind: "whisper", from: "dm1", to: ["p1", "dm2"], text: "and you" },
      { kind: "event", data: { type: "teleport", tokenId: "gob", past: "ledge" } },
      { kind: "event", data: { type: "area", templateId: "glyph", tokenId: "gob", trigger: "turnStart", area: "Glyph", hidden: true } },
      { kind: "event", data: { type: "hp", tokenId: "gob", change: "damage", amount: 4 } },
      { kind: "event", data: { type: "hp", tokenId: "pet", change: "heal", amount: 2 } },
      { kind: "event", data: roll("pet") },
      { kind: "event", data: roll("hero", { result: "fail", tag: "t2", mark: true }) },
    ];
    const p2 = liveLog(state, P2);
    for (let i = 0; i < 300; i++) {
      state = write(state, [others[i % others.length]!], 10 + i).state;
      assert.deepEqual(liveLog(state, P2), p2, `line ${i}: ${others[i % others.length]!.data?.type ?? "whisper"}`);
    }
    // Every ring is bounded on its own, so the room still holds every chat line.
    assert.equal(state.log.filter((e) => e.kind === "chat").length, MAX_LOG);
    assert.equal(state.log.filter((e) => lineAudience(e) === "dm").length, LIMITS.dmLogLines);
  });

  test("a line only the DM gets never moves the id of a line a player gets in the same op", () => {
    const hidden: Line = { kind: "event", data: { type: "area", templateId: "glyph", tokenId: "gob", trigger: "enter", area: "Glyph", hidden: true } };
    const chat: Line = { kind: "chat", from: "dm1", text: "The floor shakes." };
    const both = write(base(), [hidden, chat, hidden, chat], 7);
    const plain = write(base(), [chat, chat], 7);
    assert.deepEqual(liveLog(both.state, P1), liveLog(plain.state, P1));
    assert.deepEqual(both.written.map((e) => e.id), ["7:900000", "7:0", "7:900001", "7:1"]);
    assert.deepEqual(both.state.log.map((e) => e.id), ["7:0", "7:1", "7:900000", "7:900001"], "the DM lines sort after the op's shared lines");
  });

  test("the players' trap lines count with the shared lines, so a line that settles apart leaves no gap in either", () => {
    const tx = new Tx({ ...base(), trapSeen: [] }, DM, { seq: 5, at: AT });
    tx.addEvent({ type: "hp", tokenId: "gob", change: "damage", amount: 2 });
    tx.addTrapLine("trapSeen", { type: "trapSeen", by: [], message: "Darts fly from the wall." }, LIMITS.trapSeenLines);
    tx.addLog({ kind: "chat", from: "dm1", text: "Ouch." });
    tx.finish();
    assert.deepEqual(tx.state.trapSeen.map((e) => e.id), ["5:0"]);
    assert.deepEqual(tx.state.log.map((e) => [e.id, e.kind]), [["5:1", "chat"], ["5:900000", "event"]], "the goblin's line is the DM's, numbered when it was written");
    assert.deepEqual(tx.touched().filter((k) => k.startsWith("log:") || k.startsWith("trapSeen:")).sort(), ["log:5:1", "log:5:900000", "trapSeen:5:0"]);
  });

  test("a DM line too long for its ring is cut, as trap lines are, and keeps its place in the live log", () => {
    const vitals = (cur: number) => ({ hp: { cur, max: 7, temp: 0 }, life: "alive" as const, deathSaves: { ok: 0, fail: 0 } });
    const removed = Array.from({ length: 80 }, (_, i) => effect(`e${i}`, { key: "custom", label: "x".repeat(60) }));
    const hp: Line = { kind: "event", data: { type: "hp", tokenId: "gob", change: "damage", amount: 7, revert: { before: vitals(7), after: vitals(0), removed } } };
    const chat = (text: string): Line => ({ kind: "chat", from: "dm1", text });
    const out = write(base(), [chat("a"), hp, chat("b")], 3);
    const cut = out.state.log.find((e) => e.data?.type === "hp")!;
    assert.ok(serializedBytes(cut) <= LIMITS.apartLineBytes);
    assert.deepEqual(cut.data, { type: "hp", tokenId: "gob", change: "damage", amount: 7 }, "only the take-back's record went");
    assert.deepEqual(out.written.find((e) => e.id === cut.id), cut, "the archive holds the same line");
    assert.deepEqual(liveLog(out.state, DM).map((e) => e.id), ["3:0", "3:1", cut.id]);
    // Text no event line uses goes first, as from a hand-made file.
    const stray = cutLine({ id: "4:900000", at: AT, kind: "event", text: "x".repeat(9000), data: { type: "teleport", tokenId: "gob", past: "wall" } });
    assert.deepEqual(stray, { id: "4:900000", at: AT, kind: "event", data: { type: "teleport", tokenId: "gob", past: "wall" } });
  });

  test("a line outside the measures keeps no part readers, and one nothing else brings inside its bound keeps only its place", () => {
    const teleport: LogEvent = { type: "teleport", tokenId: "gob", past: "wall" };
    assert.deepEqual(cutLine({ id: "4:900000", at: AT, kind: "event", data: teleport, parts: { exact: ["p1"] } }), { id: "4:900000", at: AT, kind: "event", data: teleport }, "however small the line");
    const copy: LogEntry = { id: "4:802000", at: AT, kind: "chat", from: "dm1", to: ["p1"], copyOf: "4:900001", text: "x".repeat(9000), data: teleport };
    assert.deepEqual(cutLine(copy), { id: "4:802000", at: AT, kind: "chat", from: "dm1", to: ["p1"], copyOf: "4:900001" });
    const whisper: LogEntry = { id: "5:0", at: AT, kind: "whisper", from: "p1", to: ["dm1"], text: "x".repeat(9000) };
    assert.deepEqual(cutLine(whisper), { id: "5:0", at: AT, kind: "whisper", from: "p1", to: ["dm1"] }, "a whisper keeps who it is from and for, so its rings still hold it");
  });

  test("a check's line keeps what the room keeps of it, and once that is nothing holds no parts", () => {
    const line: LogEntry = { id: "4:900000", at: AT, kind: "event", data: { type: "concentration", tokenId: "gob", dc: 10 } };
    const asked: LogEntry = { ...line, parts: { check: { on: ["conc"], undone: true } } };
    assert.deepEqual(cutLine({ ...asked, parts: { ...asked.parts, exact: ["p1"] } }), asked);
    assert.deepEqual(withCheck(line, asked.parts!.check), asked);
    for (const none of [undefined, {}]) assert.deepEqual(withCheck(asked, none), line);
    assert.deepEqual(withCheck({ ...asked, parts: { ...asked.parts, exact: ["p1"] } }, {}), { ...line, parts: { exact: ["p1"] } });
  });

  test("an op's lines leave memory a ring at a time, so a lookup of them reads the archive once one the viewer reads may have gone", () => {
    const pet: Line = { kind: "event", data: { type: "hp", tokenId: "pet", change: "damage", amount: 1 } };
    let state = write(base(), [{ kind: "chat", from: "dm1", text: "first" }], 1).state;
    state = write(state, [{ kind: "chat", from: "dm1", text: "a" }, pet], 2).state;
    const keep = memberRing("party", Object.keys(state.members).length).lines;
    for (let i = 0; i < keep; i++) state = write(state, [pet], 3 + i).state;
    assert.ok(state.log.some((e) => e.id === "2:0"), "the op's chat line is still here");
    assert.ok(!state.log.some((e) => e.to?.[0] === "p1" && e.id.startsWith("2:")), "P1's copy of its line went");
    assert.equal(holdsOp(state, P1, 2), false);
    assert.equal(holdsOp(state, P2, 2), true, "P2 reads only the chat line, which is here");
    assert.equal(holdsOp(state, P1, 2 + keep), true);
    assert.equal(holdsOp(state, P2, 1), false, "the oldest op the log holds may have lost lines to the shared lines' floor");
  });

  test("a lookup reads which lines the viewer reads in a few widening runs, past many they no longer read", () => {
    const chat = (seq: number): LogEntry => ({ id: `${seq}:0`, at: AT, kind: "chat", from: "dm1", text: `c${seq}` });
    const state = { ...base(), log: Array.from({ length: 40 }, (_, i) => chat(i + 1)) };
    const asked: number[] = [];
    const reader = (read: ReadonlySet<string>) => (lines: readonly LogEntry[]) => {
      asked.push(lines.length);
      return new Set(lines.filter((e) => read.has(e.id)).map((e) => e.id));
    };
    // Only line 35 of the older ones is still read, and the op's own.
    assert.equal(holdsOp(state, P1, 40, reader(new Set(["35:0", "40:0"]))), true);
    assert.deepEqual(asked, [9, 16, 15], "the op's line with the oldest 8, then runs of 16 and the rest");
    asked.length = 0;
    assert.equal(holdsOp(state, P1, 40, reader(new Set(["40:0"]))), false, "none older is read: the op may have lost lines");
    asked.length = 0;
    assert.equal(holdsOp(state, P1, 40, reader(new Set(["1:0"]))), false, "the op wrote none the viewer reads");
    assert.deepEqual(asked, [9], "one read decides it");
  });

  test("a taken back change is one an Undo marked, or one a later take-back line names", () => {
    const hp = (id: string, over: object): LogEntry => ({ id, at: AT, kind: "event", data: { type: "hp", tokenId: "g1", change: "damage", ...over } });
    const log = [hp("1:0", {}), hp("2:0", { undone: true }), hp("3:0", {}), hp("4:0", { back: true, of: "3:0" }), { id: "5:0", at: AT, kind: "event", data: { type: "life", tokenId: "g1", life: "dead" } } as LogEntry];
    assert.deepEqual([...takenBackLines(log)].sort(), ["2:0", "3:0"]);
  });

  test("each log a room brings out of id order is put in order, and one in order is kept as it is", () => {
    const line = (id: string): LogEntry => ({ id, at: AT, kind: "event", data: { type: "trapSeen", by: [], message: id } });
    const state = { log: ["2:0", "1:0", "10:0"].map(line), trapLog: ["3:900001", "3:900000"].map(line), trapSeen: ["1:0", "2:0"].map(line) };
    const sorted = logsInIdOrder(state);
    assert.deepEqual(sorted.log.map((e) => e.id), ["1:0", "2:0", "10:0"]);
    assert.deepEqual(sorted.trapLog.map((e) => e.id), ["3:900000", "3:900001"]);
    assert.equal(sorted.trapSeen, state.trapSeen);
  });

  test("a trim of a log out of id order, which no load or import leaves, still ends and drops the lines first in place", () => {
    // In a process of its own, so a trim that never ends fails this test rather than hanging the run.
    const tx = new URL("./reducer/tx.ts", import.meta.url).href;
    const util = new URL("./testutil.ts", import.meta.url).href;
    const code = `
      const { Tx } = await import(${JSON.stringify(tx)});
      const { AT, DM, room } = await import(${JSON.stringify(util)});
      const line = (id) => ({ id, at: AT, kind: "event", data: { type: "trapSeen", by: [], message: id } });
      const chat = (id) => ({ id, at: AT, kind: "chat", from: "p1", text: id });
      const state = room({ trapSeen: Array.from({ length: 20 }, (_, i) => line("1:" + (19 - i))), log: Array.from({ length: 200 }, (_, i) => chat("1:" + (199 - i))) });
      const seen = new Tx(state, DM, { seq: 2, at: AT });
      seen.addTrapLine("trapSeen", { type: "trapSeen", by: [], message: "new" }, 20);
      seen.finish();
      const old = new Tx(state, DM, { seq: 2, at: AT, opVersion: 18 });
      old.addLog({ kind: "chat", from: "p1", text: "new" });
      old.finish();
      console.log(JSON.stringify({ seen: seen.state.trapSeen.map((e) => e.id), log: old.state.log.length, first: old.state.log[0].id }));
    `;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { timeout: 20_000, encoding: "utf8" });
    assert.equal(r.signal, null, "the trims ended");
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout) as { seen: string[]; log: number; first: string };
    assert.equal(out.seen.length, 20);
    assert.ok(!out.seen.includes("1:19"), "the line first in place went");
    assert.deepEqual([out.log, out.first], [MAX_LOG, "1:198"]);
  });

  test("dmNumbered tells the DM's count from the others, and every member's run of copies fits between them", () => {
    assert.equal(dmNumbered("12:899999"), false);
    assert.equal(dmNumbered("12:900000"), true);
    assert.equal(PARTY_SLOT * LIMITS.membersPerRoom, DM_LINE_BASE - PARTY_LINE_BASE, "every member's run fits below the DM's lines");
  });

  test("an op whose lines would count past their numbers' room is refused, by either count", () => {
    const state = base();
    const shared = new Tx(state, DM, { seq: 3, at: AT });
    for (let i = 0; i < PARTY_LINE_BASE; i++) shared.addLog({ kind: "chat", from: "dm1", text: "x" });
    assert.throws(() => shared.addLog({ kind: "chat", from: "dm1", text: "x" }), (err: Error) => err.message === TOO_MANY_LINES, "the shared count stops short of the copies' runs");
    const dm = new Tx(state, DM, { seq: 3, at: AT });
    const teleport: LogEvent = { type: "teleport", tokenId: "gob", past: "wall" };
    for (let i = DM_LINE_BASE; i <= 999_999; i++) dm.addEvent(teleport);
    assert.equal(dm.state.log.at(-1)!.id, "3:999999", "the DM's count runs to six digits");
    assert.throws(() => dm.addEvent(teleport), (err: Error) => err.message === TOO_MANY_LINES);
    const old = new Tx(state, DM, { seq: 3, at: AT, opVersion: 18 });
    for (let i = 0; i <= PARTY_LINE_BASE; i++) old.addLog({ kind: "chat", from: "dm1", text: "x" });
    assert.equal(old.state.log.length, MAX_LOG, "an op stored before op version 19 replays as it was");
  });
});

describe("a line's readers, fixed when it is written (shared/project.ts lineReach)", () => {
  /** A room with 200 chat lines, every player's live log full. */
  function full(): RoomState {
    const state = base();
    state.log = Array.from({ length: MAX_LOG }, (_, i) => ({ id: `1:${i}`, at: AT, kind: "chat" as const, from: "p1", text: `m${i}` }));
    return state;
  }

  /** The lines P1 and P2 get, and the ids and drops, with and without `extra` between two chat lines of one op. */
  function paired(extra: Line): { with: ReturnType<typeof write>; without: ReturnType<typeof write> } {
    const chat = (text: string): Line => ({ kind: "chat", from: "dm1", text });
    return { with: write(full(), [chat("a"), extra, chat("b")], 5), without: write(full(), [chat("a"), chat("b")], 5) };
  }

  for (const [name, extra, reader] of [
    ["a DM's mark of a roll with pass or fail hidden", { kind: "event", data: roll("pet", { result: "pass", tag: "t3", mark: true }) }, null],
    ["an HP line about a creature no player plays or sees", { kind: "event", data: { type: "hp", tokenId: "gob", change: "damage", amount: 5 } }, null],
    ["an HP line about P1's pet, which no one else sees", { kind: "event", data: { type: "hp", tokenId: "pet", change: "damage", amount: 5 } }, "p1"],
  ] as const) {
    test(`${name}: every player who cannot read it gets the same copy, ids and drops as in a room without it`, () => {
      const pair = paired(extra as Line);
      for (const viewer of [P1, P2, DISPLAY]) {
        const got = liveLog(pair.with.state, viewer);
        const plain = liveLog(pair.without.state, viewer);
        if (viewer.memberId === reader) {
          assert.deepEqual(got.filter((e) => e.kind === "chat"), plain.filter((e) => e.kind === "chat"), `${viewer.memberId}: their chat`);
          assert.equal(got.length, plain.length + 1, `${viewer.memberId}: their line too`);
          assert.deepEqual(got.at(-1)!.to, [viewer.memberId], "a party line names only its reader");
        } else assert.deepEqual(got, plain, viewer.memberId);
      }
      assert.deepEqual(new Set(pair.with.state.log.filter((e) => e.kind === "chat").map((e) => e.id)), new Set(pair.without.state.log.filter((e) => e.kind === "chat").map((e) => e.id)), "it pushed out no chat line");
    });
  }

  for (const [name, op, only] of [
    ["actor.damageMany", (ids: string[]): Op => ({ t: "actor.damageMany", hits: ids.map((tokenId) => ({ target: { tokenId }, amount: 2 })) }), "a hit"],
    ["actor.outcome", (ids: string[]): Op => ({ t: "actor.outcome", plan: "pl1", label: "Fireball", targets: ids.map((tokenId) => ({ target: { tokenId }, amount: 2 })) }), "an outcome"],
  ] as const) {
    test(`${name} on seen and unseen creatures leaves no gap in any player's ids, and those who see one get what a room with that one alone gives`, () => {
      const all = applyOp(base(), op(["gob", "pet", "hero", "mount"]), DM, { seq: 3, at: AT });
      const seenOnly = applyOp(base(), op(["hero"]), DM, { seq: 3, at: AT });
      if (!all.ok || !seenOnly.ok) throw new Error("refused");
      assert.deepEqual(liveLog(all.state, P2).filter((e) => !e.to), liveLog(seenOnly.state, P2), `${only} on creatures P2 cannot see moved nothing of theirs`);
      for (const viewer of [P1, P2]) {
        const got: number[] = liveLog(all.state, viewer).map((e) => index(e.id));
        const run = PARTY_LINE_BASE + rosterRanks(base().members).get(viewer.memberId)! * PARTY_SLOT;
        const shared = got.filter((i) => i < PARTY_LINE_BASE);
        const own = got.filter((i) => i >= PARTY_LINE_BASE);
        assert.deepEqual(shared, shared.map((_, i) => i), `${viewer.memberId}: shared ids`);
        assert.deepEqual(own, own.map((_, i) => run + i), `${viewer.memberId}: their own run`);
      }
      assert.ok(liveLog(all.state, P1).some((e) => e.data?.type === "hp" && e.data.tokenId === "pet"), "P1 reads their pet's line");
      assert.ok(all.state.log.some((e) => dmNumbered(e.id) && e.data?.type === "hp" && e.data.tokenId === "gob"), "the goblin's line is the DM's");
    });
  }

  test("a line keeps the readers it had: a player who comes to own the creature later never gets it", () => {
    const state = write(base(), [{ kind: "event", data: { type: "hp", tokenId: "gob", change: "damage", amount: 5 } }, { kind: "event", data: { type: "hp", tokenId: "pet", change: "heal", amount: 1 } }], 4).state;
    // The DM lends both creatures to P2.
    const lent = { ...state, tokens: { ...state.tokens, gob: { ...state.tokens.gob!, ownerIds: ["p2"] }, pet: { ...state.tokens.pet!, ownerIds: ["p1", "p2"] } } };
    assert.deepEqual(liveLog(lent, P2), []);
    assert.equal(liveLog(lent, P1).length, 1, "P1, who played the pet then, keeps their line");
    // A line written now reaches its new players.
    const now = write(lent, [{ kind: "event", data: { type: "hp", tokenId: "gob", change: "damage", amount: 2 } }], 5).state;
    assert.equal(liveLog(now, P2).length, 1);
  });

  test("a line two players read is the DM's, with a copy for each reader as they read it, each player's ids counting on in their own run", () => {
    const out = write(base(), [{ kind: "event", data: { type: "hp", tokenId: "pet", change: "damage", amount: 1 } }, { kind: "event", data: { type: "hp", tokenId: "mount", change: "damage", amount: 2 } }, { kind: "event", data: { type: "hp", tokenId: "hero", change: "damage", amount: 3, seen: true } }], 9);
    const ranks = rosterRanks(base().members);
    const run = (id: string) => PARTY_LINE_BASE + ranks.get(id)! * PARTY_SLOT;
    assert.deepEqual(out.written.map((e) => [e.id, e.to]), [
      ["9:900000", undefined],
      [`9:${run("p1")}`, ["p1"]],
      ["9:900001", undefined],
      [`9:${run("p1") + 1}`, ["p1"]],
      [`9:${run("p2")}`, ["p2"]],
      ["9:0", undefined],
    ]);
    assert.deepEqual(liveLog(out.state, P2).map((e) => [e.id, e.to]), [["9:0", undefined], [`9:${run("p2")}`, ["p2"]]]);
    assert.deepEqual(liveLog(out.state, DM).map((e) => e.id), ["9:0", "9:900000", "9:900001"], "the DM reads the mount's line once");
    const reach = lineReach(out.state, { kind: "event", data: { type: "hp", tokenId: "mount", change: "damage" } });
    assert.deepEqual(reach.audience === "party" ? reach.views.map(([id]) => id) : reach, ["p1", "p2"]);
  });

  test("a copy holds only what its reader read, and the DM's line all of it", () => {
    const vitals = (cur: number) => ({ hp: { cur, max: 7, temp: 0 }, life: "alive" as const, deathSaves: { ok: 0, fail: 0 } });
    const out = write(base(), [{ kind: "event", data: { type: "hp", tokenId: "pet", change: "damage", amount: 4, left: { cur: 3, max: 7, temp: 0 }, label: "Bloodied", revert: { before: vitals(7), after: vitals(3) } } }], 4);
    const [dm, copy] = out.written;
    assert.ok(dm!.data?.type === "hp" && dm!.data.revert !== undefined, "the DM's line keeps the take-back's record");
    assert.deepEqual(copy!.data, { type: "hp", tokenId: "pet", change: "damage", amount: 4, left: { cur: 3, max: 7, temp: 0 }, label: "Bloodied" });
  });

  test("a player's own copies start their live log once they hold their bound, with no gap", () => {
    let state = base();
    const keep = memberRing("party", Object.keys(state.members).length).lines;
    for (let i = 0; i < keep + 10; i++) state = write(state, [{ kind: "chat", from: "dm1", text: `c${i}` }, { kind: "event", data: { type: "hp", tokenId: "pet", change: "damage", amount: 1 } }], i + 1).state;
    const own = state.log.filter((e) => e.to?.[0] === "p1");
    assert.equal(own.length, keep);
    const live = liveLog(state, P1);
    assert.equal(live[0]!.id, own[0]!.id, "it starts at the oldest they hold");
    assert.equal(live.length, keep * 2 - 1, "with every chat line since");
    assert.equal(liveLog(state, P2).length, keep + 10, "P2's, which holds none, keeps every chat line");
  });

  test("what a copy keeps of a check and never gives its reader never moves where their log starts", () => {
    const members = Object.fromEntries(Array.from({ length: LIMITS.membersPerRoom }, (_, i) => [`p${i}`, member(`p${i}`)]));
    const copy = (i: number, over: object): LogEntry => ({ id: `${i}:${PARTY_LINE_BASE}`, at: AT, kind: "event", to: ["p0"], copyOf: `${i}:${DM_LINE_BASE}`, ...over });
    const check = (over: object, parts?: LogEntry["parts"]) => copy(1, { data: { type: "concentration", tokenId: "g1", dc: 10, ...over }, ...(parts ? { parts } : {}) });
    // The two lines hold the last byte before the live log would start at the check.
    const room = memberRing("party", LIMITS.membersPerRoom).bytes - LIMITS.apartLineBytes;
    const text = "x".repeat(room - serializedBytes(check({})) - serializedBytes(copy(2, { text: "" })));
    const start = (over: object, parts?: LogEntry["parts"]) => liveStart({ log: [check(over, parts), copy(2, { text })], members }, { memberId: "p0", role: "player" });
    assert.equal(start({}), null);
    assert.equal(start({}, { check: { on: ["conc", "again"], undone: true } }), null);
    assert.equal(start({ dc: 100 }), `1:${PARTY_LINE_BASE}`, "a byte the reader gets does");
  });

  test("which roll an HP change came from, which a copy keeps and its reader may not be told, never moves where their log starts", () => {
    const members = Object.fromEntries(Array.from({ length: LIMITS.membersPerRoom }, (_, i) => [`p${i}`, member(`p${i}`)]));
    const copy = (i: number, over: object): LogEntry => ({ id: `${i}:${PARTY_LINE_BASE}`, at: AT, kind: "event", to: ["p0"], copyOf: `${i}:${DM_LINE_BASE}`, ...over });
    const hit = (over: object) => copy(1, { data: { type: "hp", tokenId: "g1", change: "damage", ...over } });
    const room = memberRing("party", LIMITS.membersPerRoom).bytes - LIMITS.apartLineBytes;
    const text = "x".repeat(room - serializedBytes(hit({})) - serializedBytes(copy(2, { text: "" })));
    const start = (over: object) => liveStart({ log: [hit(over), copy(2, { text })], members }, { memberId: "p0", role: "player" });
    assert.equal(start({}), null);
    assert.equal(start({ batch: "B000000000000001" }), null);
    assert.equal(start({ crit: true }), `1:${PARTY_LINE_BASE}`, "a byte the reader gets does");
  });

  test("a member who leaves takes their copies, and the DM keeps every line, with no gap", () => {
    let state = base();
    state.members.g1 = member("g1");
    state.tokens.gpet = token("gpet", { visibility: "dm", ownerIds: ["g1"] });
    state.tokens.shared = token("shared", { visibility: "dm", ownerIds: ["p1", "g1"] });
    let seq = 1;
    for (let i = 0; i < 40; i++) state = write(state, [{ kind: "event", data: { type: "hp", tokenId: i % 2 === 0 ? "gpet" : "shared", change: "damage", amount: 1 } }, { kind: "chat", from: "dm1", text: `c${i}` }], ++seq).state;
    assert.equal(state.log.filter((e) => e.to?.[0] === "g1").length, 40);
    const r = applyOp(state, { t: "sys.memberRemove", memberId: "g1" }, DM, { seq: ++seq, at: AT });
    assert.ok(r.ok);
    assert.equal(r.state.log.filter((e) => e.to?.[0] === "g1").length, 0, "a copy no one reads goes with its reader");
    assert.equal(r.state.log.filter((e) => e.to?.[0] === "p1").length, 20, "P1's copies of the shared creature's lines stay");
    assert.equal(r.state.log.filter((e) => dmNumbered(e.id)).length, 40, "the DM keeps every line");
    const live = liveLog(r.state, DM);
    assert.equal(live.filter((e) => e.kind === "chat").length, 40);
    assert.equal(live.filter((e) => e.data?.type === "hp").length, 40);
  });

  test("a copy is cut as a DM line is, by what its reader read", () => {
    const rolls = Array.from({ length: 20 }, (_, i) => ({ ...die(), label: `${"x".repeat(500)}${i}`, tokenId: "pet" }));
    const out = write(base(), [{ kind: "event", data: { type: "dice", by: "dm1", to: "all", rolls } }], 6);
    const copy = out.written.find((e) => e.to?.[0] === "p1")!;
    assert.ok(serializedBytes(copy) <= LIMITS.apartLineBytes);
    assert.ok(copy.data?.type === "dice" && copy.data.rolls.length < 20 && copy.data.rolls.length > 0, "rolls went from the end");
  });
});

describe("whispers, bounded by the room (shared/logRings.ts)", () => {
  /** A room of the DM and `players` players, p1 to pN. */
  function roster(players: number): RoomState {
    const state = room();
    state.members = { dm1: member("dm1", "dm") };
    for (let i = 1; i <= players; i++) state.members[`p${i}`] = member(`p${i}`);
    return state;
  }

  const whisper = (n: number, from: string, to: string, text = `w${n}`): LogEntry => ({ id: `${n}:0`, at: AT, kind: "whisper", from, to: [to], text });

  test("each member keeps 50, fewer past 8 members, so a room never holds more than 400", () => {
    assert.equal(memberRing("whisper", 8).lines, 50);
    assert.equal(memberRing("whisper", 9).lines, 44);
    assert.equal(memberRing("whisper", 50).lines, 8);
    for (const players of [3, 7, 19, 49]) {
      const state = roster(players);
      const keep = memberRing("whisper", players + 1).lines;
      // Every player whispers the DM, and the next player, more than they keep.
      state.log = [];
      let n = 0;
      for (let round = 0; round < 60; round++) {
        for (let i = 1; i <= players; i++) {
          state.log.push(whisper(++n, `p${i}`, "dm1"));
          state.log.push(whisper(++n, `p${i}`, `p${(i % players) + 1}`));
        }
      }
      const dropped = new Set(droppedLines(state.log, state.members));
      const held = state.log.filter((e) => !dropped.has(e.id));
      assert.ok(held.length <= LIMITS.whispersPerRoom, `${players} players: ${held.length} whispers`);
      for (const id of Object.keys(state.members)) {
        const theirs = state.log.filter((e) => whisperParties(e).includes(id));
        for (const e of theirs.slice(-keep)) assert.ok(!dropped.has(e.id), `${players} players: ${id}'s newest ${keep} stay`);
        const start = liveStart({ log: held, members: state.members }, { memberId: id, role: id === "dm1" ? "dm" : "player" });
        assert.equal(start, theirs.at(-keep)!.id, `${players} players: ${id}'s live log starts at their own bound`);
      }
    }
  });

  test("each member keeps their share of the room's bytes too, so long letters never hold more than the old ring did", () => {
    // 1,000 letters of three bytes each, the longest text a whisper takes.
    const long = "\u4e00".repeat(1000);
    for (const players of [1, 7, 19, 49]) {
      const state = roster(players);
      const ring = memberRing("whisper", players + 1);
      state.log = [];
      let n = 0;
      for (let round = 0; round < 60; round++) for (let i = 1; i <= players; i++) state.log.push(whisper(++n, `p${i}`, "dm1", long));
      const dropped = new Set(droppedLines(state.log, state.members));
      const held = state.log.filter((e) => !dropped.has(e.id));
      assert.ok(bytesOf(held) <= LIMITS.whisperBytesPerRoom, `${players} players: ${bytesOf(held)} bytes`);
      for (const id of Object.keys(state.members)) {
        const theirs = state.log.filter((e) => whisperParties(e).includes(id));
        const newest = ringOf(theirs, ring);
        assert.ok(newest.length > 0 && newest.every((e) => !dropped.has(e.id)), `${players} players: ${id}'s newest stay`);
        assert.ok(bytesOf(newest) <= ring.bytes);
        // The live log starts where the ring's bytes pass its bound less the longest line, so a whisper it dropped is never inside it.
        const start = liveStart({ log: held, members: state.members }, { memberId: id, role: id === "dm1" ? "dm" : "player" });
        const live = start === null ? theirs : theirs.filter((e) => compareLogIds(e.id, start) >= 0);
        assert.ok(live.every((e) => !dropped.has(e.id)), `${players} players: ${id}'s live log holds no whisper the ring dropped`);
      }
    }
  });

  test("a ring holds its newest while they fit and none older, so a short whisper behind a long one that did not fit goes too", () => {
    const state = roster(49);
    const long = "\u4e00".repeat(1000);
    state.log = [whisper(1, "p1", "dm1", "short"), ...Array.from({ length: 5 }, (_, i) => whisper(2 + i, "p1", "dm1", long))];
    const ring = memberRing("whisper", 50);
    assert.ok(4 * serializedBytes(state.log[1]!) <= ring.bytes && 5 * serializedBytes(state.log[1]!) > ring.bytes, "four long ones fit, five do not");
    assert.deepEqual(droppedLines(state.log, state.members).sort(), ["1:0", "2:0"]);
  });

  test("the longest whisper the protocol takes fits a line apart, so a ring always holds its newest", () => {
    const id = "m".repeat(64);
    const longest: LogEntry = { id: `${"9".repeat(18)}:999999`, at: AT, kind: "whisper", from: id, to: Array.from({ length: MAX_OWNERS }, (_, i) => `${id.slice(2)}${String(i).padStart(2, "0")}`), text: "\u4e00".repeat(MAX_CHAT) };
    assert.ok(serializedBytes(longest) <= LIMITS.apartLineBytes, `${serializedBytes(longest)} bytes`);
    assert.ok(memberRing("whisper", LIMITS.membersPerRoom).bytes > LIMITS.apartLineBytes);
    assert.ok(memberRing("party", LIMITS.membersPerRoom).bytes > LIMITS.apartLineBytes);
  });

  test("a removed member keeps none, so each whisper stays by the members left, and one only those gone were party to goes", () => {
    const state = roster(3);
    state.log = [];
    let n = 0;
    for (let i = 0; i < 60; i++) state.log.push(whisper(++n, "p1", "dm1"));
    for (let i = 0; i < 10; i++) state.log.push(whisper(++n, "p1", "p2"));
    for (let i = 0; i < 5; i++) state.log.push(whisper(++n, "p1", "p3"));
    const before = new Set(droppedLines(state.log, state.members));
    // The DM's 10 oldest are outside both the DM's newest 50 and P1's, and P2's and P3's are each one's own newest.
    assert.deepEqual([...before], state.log.slice(0, 10).map((e) => e.id).reverse());
    const { p1: _p1, p3: _p3, ...left } = state.members;
    const dropped = new Set(droppedLines(state.log, left));
    const kept = state.log.filter((e) => !dropped.has(e.id));
    assert.deepEqual(kept.map((e) => e.id), [...state.log.slice(10, 60), ...state.log.slice(60, 70)].map((e) => e.id), "the DM's newest 50 and P2's 10, and none of P3's");
  });
});

// This deliberately retains the per-viewer calculation as an independent oracle.
function referenceStart(state: Pick<RoomState, "log" | "members">, viewer: Viewer): string | null {
  const largest = Math.min(LIMITS.membersPerRoom, Object.keys(state.members).length + state.log.filter((e) => e.data?.type === "member" && e.data.action === "remove").length);
  const counts = { whisper: { lines: 0, bytes: 0 }, party: { lines: 0, bytes: 0 } };
  let dm = 0;
  for (const e of [...state.log].reverse()) {
    const audience = lineAudience(e);
    if (audience === "dm") {
      if (viewer.role === "dm" && ++dm === LIMITS.dmLogLines) return e.id;
    } else if (audience === "whisper" || audience === "party") {
      const readers = audience === "whisper" ? whisperParties(e) : e.to!.slice(0, 1);
      if (!readers.includes(viewer.memberId)) continue;
      const ring = counts[audience];
      const bound = memberRing(audience, largest);
      ring.lines++;
      ring.bytes += serializedBytes(e);
      if (ring.lines === bound.lines || ring.bytes > bound.bytes - LIMITS.apartLineBytes) return e.id;
    }
  }
  return null;
}

function referencePassed(before: Pick<RoomState, "log" | "members">, after: Pick<RoomState, "log" | "members">, viewers: Viewer[]): Set<string> {
  const out = new Set<string>();
  for (const viewer of viewers) {
    const a = referenceStart(before, viewer);
    const b = referenceStart(after, viewer);
    if (a === b) continue;
    const [lo, hi] = a === null ? [null, b!] : b === null ? [null, a] : compareLogIds(a, b) < 0 ? [a, b] : [b, a];
    for (const e of [...before.log, ...after.log]) if (compareLogIds(e.id, hi) < 0 && (lo === null || compareLogIds(e.id, lo) >= 0)) out.add(e.id);
  }
  return out;
}

describe("shared live-log scans", () => {
  test("a maximum roster shares scans and preserves every viewer's start and touched lines", (t) => {
    const before = room();
    before.members = Object.fromEntries(Array.from({ length: LIMITS.membersPerRoom }, (_, i) => [`m${i}`, member(`m${i}`, i % 10 === 0 ? "dm" : "player")]));
    const viewers: Viewer[] = Object.values(before.members).map((m) => ({ memberId: m.id, role: m.kind === "dm" ? "dm" : "player" }));
    viewers.push(DISPLAY, viewers[0]!);
    before.log = Array.from({ length: 1000 }, (_, i): LogEntry => i % 5 === 0
      ? { id: `${i + 1}:${DM_LINE_BASE}`, at: AT, kind: "chat", text: "dm" }
      : i % 5 === 1 ? { id: `${i + 1}:0`, at: AT, kind: "chat", to: [`m${i % viewers.length}`], text: "copy" }
      : { id: `${i + 1}:0`, at: AT, kind: "whisper", from: `m${i % LIMITS.membersPerRoom}`, to: [`m${(i + 7) % LIMITS.membersPerRoom}`], text: i % 7 ? "short" : "x".repeat(2500) });
    const added = Array.from({ length: LIMITS.membersPerRoom }, (_, i): LogEntry => ({ id: `${1001 + i}:0`, at: AT, kind: "whisper", from: `m${i}`, to: [`m${(i + 7) % LIMITS.membersPerRoom}`], text: "new" }));
    const after = { log: before.log.slice(80).concat(added, { id: `${1001 + added.length}:0`, at: AT, kind: "event", data: { type: "member", memberId: "m2", action: "remove" } }), members: { ...before.members } };
    delete after.members.m2;
    const expected = referencePassed(before, after, viewers);
    assert.ok(expected.size > 0, "the new lines move viewer starts");
    const starts = viewers.map((viewer) => [referenceStart(before, viewer), referenceStart(after, viewer)]);
    let reads = 0;
    const watched = (log: LogEntry[]) => new Proxy(log, { get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    } });
    before.log = watched(before.log);
    after.log = watched(after.log);
    assert.deepEqual(new Set(linesPastStart(before, after, viewers)), expected);
    viewers.forEach((viewer, i) => assert.deepEqual([liveStart(before, viewer), liveStart(after, viewer)], starts[i]));
    t.diagnostic(`${reads} shared entry reads`);
    assert.ok(reads <= 3 * (before.log.length + after.log.length), `${reads} entry reads must fit three shared passes per log`);
    reads = 0;
    assert.deepEqual(linesPastStart(after, after, viewers), []);
    viewers.forEach((viewer) => liveStart(after, viewer));
    assert.equal(reads, 0, "unchanged log and roster reuse all starts");
    const smaller = { log: after.log, members: { m0: after.members.m0!, m1: after.members.m1! } };
    for (const viewer of viewers) assert.equal(liveStart(smaller, viewer), referenceStart(smaller, viewer));
  });

  test("a removed member preserves the earlier full-ring bound", () => {
    const before = room();
    before.members = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, member(`p${i}`)]));
    before.log = Array.from({ length: 40 }, (_, i) => ({ id: `${i + 1}:0`, at: AT, kind: "whisper" as const, from: "p1", to: ["p2"], text: "hi" }));
    const after = { members: { ...before.members }, log: before.log.concat({ id: "41:0", at: AT, kind: "event", data: { type: "member", memberId: "p9", action: "remove" } }) };
    delete after.members.p9;
    assert.equal(liveStart(before, P1), "1:0");
    assert.equal(liveStart(after, P1), referenceStart(after, P1));
    assert.equal(liveStart(after, P1), "1:0", "leaving does not reveal older lines the smaller ring dropped");
    assert.deepEqual(new Set(linesPastStart(before, after, [P1, P2])), referencePassed(before, after, [P1, P2]));
  });

  test("writable logs and rosters never reuse shared answers", () => {
    for (const writable of ["log", "members"] as const) {
      const state = room();
      state.log = Array.from({ length: 50 }, (_, i) => ({ id: `${i + 1}:0`, at: AT, kind: "whisper" as const, from: "p1", to: ["p2"], text: "hi" }));
      markWritable(state[writable]);
      assert.equal(liveStart(state, P1), referenceStart(state, P1));
      if (writable === "log") state.log.splice(0, 30);
      else for (let i = 0; i < 40; i++) state.members[`new${i}`] = member(`new${i}`);
      assert.equal(liveStart(state, P1), referenceStart(state, P1));
    }
  });
});

describe("the lines a player holds (shared/logRings.ts ownLines)", () => {
  test("the shared lines and the player's own copies, in id order, never a DM line, another's copy or a whisper", () => {
    // A DM line one player reads: the DM's line and one copy for its reader, as Tx.addLog writes them.
    const pet: Line = { kind: "event", data: { type: "hp", tokenId: "pet", change: "damage", amount: 3 } };
    const mount: Line = { kind: "event", data: { type: "hp", tokenId: "mount", change: "damage", amount: 2 } };
    const shared: Line = { kind: "event", data: { type: "hp", tokenId: "hero", change: "damage", amount: 1, seen: true } };
    const gob: Line = { kind: "event", data: { type: "hp", tokenId: "gob", change: "damage", amount: 4 } };
    let state = write(base(), [shared, pet, gob], 1).state;
    state = write(state, [mount], 2).state;
    state = write(state, [{ kind: "whisper", from: "p2", to: ["p1"], text: "psst" }], 3).state;
    const ids = (lines: readonly LogEntry[]) => lines.map((e) => e.id);
    const audiences = (memberId: string) => ownLines(state, memberId).map((e) => (lineAudience(e) === "party" ? `party ${e.to!.join()}` : lineAudience(e)));
    assert.deepEqual(audiences("p1"), ["shared", "party p1", "party p1"]);
    assert.deepEqual(audiences("p2"), ["shared", "party p2"]);
    assert.ok(ownLines(state, "p1").every((e) => !dmNumbered(e.id) && e.kind !== "whisper"));
    assert.deepEqual(ids(ownLines(state, "p1")), ids(state.log.filter((e) => ownLines(state, "p1").includes(e))), "in the log's order");
    assert.deepEqual(ownLines(state, "dm1"), state.log.filter((e) => lineAudience(e) === "shared"), "a member with no copies holds the shared lines alone");
  });

  test("on a player's own projection it keeps what they read of the same lines", () => {
    for (const seed of [5, 11, 23]) {
      const r = rng(seed);
      let state = base();
      for (let seq = 1; seq <= 120; seq++) {
        const step = randomStep(r, state);
        state = "lines" in step ? write(state, step.lines, seq).state : churn(state, step, seq).state;
      }
      for (const viewer of [P1, P2]) {
        const held = ownLines(state, viewer.memberId).map((e) => e.id);
        const copy = liveLog(state, viewer);
        const own = ownLines({ log: copy, members: state.members }, viewer.memberId);
        assert.deepEqual(own.map((e) => e.id), held, `seed ${seed}: ${viewer.memberId}'s copy holds the server's lines`);
        assert.deepEqual(own.map((e) => e.id), copy.filter((e) => e.kind !== "whisper").map((e) => e.id), `seed ${seed}: every line of the copy but a whisper`);
      }
    }
  });
});
