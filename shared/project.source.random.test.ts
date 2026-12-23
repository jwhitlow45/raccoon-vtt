import assert from "node:assert/strict";
import { test } from "node:test";
import { HP_SOURCE_OP_VERSION } from "./migrate.ts";
import { sourceRefs } from "./limits.ts";
import type { HpSource, LogEntry, RoomState, SourceRef, Viewer } from "./model.ts";
import { projectState, sourceNormalize } from "./project.ts";
import type { Op } from "./protocol.ts";
import { SourceTable } from "./sourceTestutil.ts";
import { character, chance, DM, int, member, pick, rng, room, scene, token } from "./testutil.ts";

/**
 * Random tables of rolls naming random sets of visible and hidden
 * creatures, citations by the DM and by players, sight changes, reveals,
 * joins, removals by this build and by an older one, and reloads
 * (docs/design/design-v1-damage-source.md 8). Three rooms run every step
 * alike: A as played, B with creatures no player could ever see added to
 * every DM roll, and C with every HP change typed by hand. Invariants after
 * each step:
 * - every player's whole projected log in A equals B's (creatures a player
 *   could not see change nothing they read, ids included);
 * - every player holds the same lines in A as in C, in the same order (a
 *   source never changes a line's audience);
 * - a player's line names a creature only if they could see it when the
 *   change was made and see it now, at most two, and never a count;
 * - who applied it, the DM mark and the roller are alike for every reader;
 * - a projected source holds no key outside the allowlist;
 * - a table display holds no line;
 * - every kept line stays within the roster's bound, and a reload
 *   (sourceNormalize) changes no reader's projection and is idempotent.
 */

const CREATURES = ["c0", "c1", "c2", "c3", "c4", "c5"];
const NEVER = ["n0", "n1", "n2"];
const DISPLAY: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const SERVER: Viewer = { memberId: "server", role: "dm" };
const KEYS = new Set(["by", "dm", "rolled", "roller", "creatures"]);

function world(r: () => number, never: boolean): RoomState {
  const state = room({ members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2"), p3: member("p3") }, scenes: { s1: scene("s1"), s2: scene("s2", { order: 1 }) } });
  state.meta.settings.playersApplyDamage = true;
  for (const [i, id] of CREATURES.entries()) {
    const owner = pick(r, [[], [], ["p1"], ["p2"], ["p3"]]);
    state.tokens[id] = token(id, { name: `Creature ${i}`, x: i, y: 1, visibility: chance(r, 0.4) ? "dm" : "all", ownerIds: owner });
  }
  state.characters.hero = character("hero", { name: "Hero", ownerIds: ["p1"] });
  state.characters.sage = character("sage", { name: "Sage", ownerIds: ["p2"] });
  state.tokens.heroT = token("heroT", { kind: "pc", name: "Hero", x: 8, y: 1, ownerIds: ["p1"], actor: { ref: "hero" }, visibility: chance(r, 0.3) ? "dm" : "all" });
  if (never) for (const id of NEVER) state.tokens[id] = token(id, { name: "Never", x: 9, y: 9, visibility: "dm" });
  return state;
}

/** The oracle of what a player may name (S3), on this world: no fog, so sight is visibility and ownership alone. */
function sees(state: RoomState, memberId: string, ref: SourceRef): boolean {
  if ("tokenId" in ref) {
    const t = state.tokens[ref.tokenId];
    if (!t) return false;
    const owns = t.ownerIds.includes(memberId) || ("ref" in t.actor && (state.characters[t.actor.ref]?.ownerIds.includes(memberId) ?? false));
    return t.visibility === "all" || owns;
  }
  const c = state.characters[ref.characterId];
  if (!c) return false;
  return c.ownerIds.includes(memberId) || Object.values(state.tokens).some((t) => "ref" in t.actor && t.actor.ref === c.id && sees(state, memberId, { tokenId: t.id }));
}

const keyOf = (ref: SourceRef) => ("tokenId" in ref ? `t:${ref.tokenId}` : `c:${ref.characterId}`);
const players = (state: RoomState): Viewer[] => Object.values(state.members).filter((m) => m.kind === "player").map((m) => ({ memberId: m.id, role: "player" as const }));
const logOf = (state: RoomState, v: Viewer): LogEntry[] => projectState(state, v, { sceneId: "s1" }).log;

/** How often the cases the invariants guard came up, so a run that stopped meeting them fails. */
const met = { views: 0, named: 0, apart: 0, older: 0, pruned: 0, dropped: 0 };

test("random rolls, citations and sight changes keep every reader's source their own", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    const base = world(r, false);
    const withNever = structuredClone(base);
    for (const id of NEVER) withNever.tokens[id] = token(id, { name: "Never", x: 9, y: 9, visibility: "dm" });
    const a = new SourceTable(base);
    const b = new SourceTable(withNever);
    const c = new SourceTable(structuredClone(base));
    const rolls: string[] = [];
    // What each player could name when each HP line was written, by the line's id.
    const sawAt = new Map<string, Map<string, Set<string>>>();
    let joined = 3;
    for (let step = 0; step < 30; step++) {
      const what = r();
      const at = `seed ${seed} step ${step}`;
      if (what < 0.3) {
        const who = chance(r, 0.6) ? DM : pick(r, players(a.state));
        const names = CREATURES.filter(() => chance(r, 0.4)).map((id) => ({ formula: "1d6", creature: { tokenId: id } }));
        const creatureless = chance(r, 0.3) ? [{ formula: "1d6" }] : [];
        const charRoll = chance(r, 0.2) ? [{ formula: "1d6", creature: { characterId: "hero" } }] : [];
        const asked = [...names, ...creatureless, ...charRoll];
        if (asked.length === 0) asked.push({ formula: "1d6" });
        const to = chance(r, 0.5) ? "all" : "dm";
        const batch = `R${String(seed).padStart(3, "0")}${String(step).padStart(12, "0")}`;
        const id = a.roll(who, to, asked, { batch, tag: `t${step}` });
        // B rolls the same, with the creatures no player could ever see before, among or after the others.
        const extra = who.role === "dm" ? NEVER.filter(() => chance(r, 0.6)).map((n) => ({ formula: "1d6", creature: { tokenId: n } })) : [];
        const place = int(r, 0, asked.length);
        b.roll(who, to, [...asked.slice(0, place), ...extra, ...asked.slice(place)], { batch, tag: `t${step}` });
        c.roll(who, to, asked, { batch, tag: `t${step}` });
        rolls.push(id);
      } else if (what < 0.65) {
        const who = chance(r, 0.5) ? DM : pick(r, players(a.state));
        const target = pick(r, [{ tokenId: pick(r, CREATURES) }, { characterId: "hero" }, { characterId: "sage" }]);
        const cited = rolls.length > 0 && chance(r, 0.9) ? pick(r, rolls) : `${int(r, 1, 99)}:0`;
        const change = chance(r, 0.8) ? { kind: "damage", amount: int(r, 1, 5) } : { kind: "heal", amount: int(r, 1, 5) };
        const op = { t: "actor.hp", target, change, roll: cited } as Op;
        const ra = applyEither(a, op, who);
        const rb = applyEither(b, op, who);
        const rc = applyEither(c, { t: "actor.hp", target, change } as Op, who);
        assert.equal(ra, rb, `${at}: A and B answer alike`);
        assert.equal(ra, rc, `${at}: A and C answer alike`);
        if (ra) {
          for (const line of a.state.log.filter((l) => l.id.startsWith(`${a.seq - 1}:`) && l.data?.type === "hp")) {
            const seen = new Map(players(a.state).map((p) => [p.memberId, new Set(CREATURES.concat(["heroT"]).flatMap((id) => (sees(a.state, p.memberId, { tokenId: id }) ? [`t:${id}`] : [])).concat(sees(a.state, p.memberId, { characterId: "hero" }) ? ["c:hero"] : []))]));
            sawAt.set(line.id, seen);
          }
        }
      } else if (what < 0.85) {
        const id = pick(r, [...CREATURES, "heroT"]);
        const visibility = chance(r, 0.5) ? "dm" : "all";
        for (const t of [a, b, c]) t.apply({ t: "token.update", tokenId: id, patch: { visibility } } as Op);
      } else if (what < 0.9) {
        const id = `p${++joined}`;
        for (const t of [a, b, c]) t.apply({ t: "sys.memberJoin", member: { ...member(id), createdAt: "2026-10-12T20:00:00.000Z" } } as Op, SERVER);
      } else if (what < 0.97) {
        const leaving = players(a.state).filter((p) => p.memberId !== "p1");
        if (leaving.length > 0) {
          const id = pick(r, leaving).memberId;
          // An older build's removal keeps every line whole, then a reload of this build normalizes it (D-261222-277).
          const older = chance(r, 0.5);
          if (older) met.older++;
          if (a.state.log.some((l) => l.parts?.source !== undefined && Object.hasOwn(l.parts.source, id))) met.pruned++;
          for (const t of [a, b, c]) {
            const removal = new SourceTable(t.state, older ? HP_SOURCE_OP_VERSION - 1 : undefined, t.seq);
            removal.apply({ t: "sys.memberRemove", memberId: id } as Op, SERVER);
            t.state = older ? sourceNormalize(removal.state) : removal.state;
            t.seq = removal.seq;
          }
        }
      } else {
        // A reload: normalizing changes no reader's projection, and twice is once.
        for (const t of [a, b]) {
          const before = [DM, ...players(t.state)].map((v) => logOf(t.state, v));
          const loaded = sourceNormalize(t.state);
          assert.equal(sourceNormalize(loaded), loaded, `${at}: idempotent`);
          assert.deepEqual([...players(t.state)].map((v) => logOf(loaded, v)), before.slice(1), `${at}: a reload changes no player's log`);
          t.state = loaded;
        }
      }
      check(a, b, c, sawAt, at);
    }
    met.apart += a.state.log.filter((l, i) => l.data?.type === "hp" && JSON.stringify(l) !== JSON.stringify(b.state.log.find((m) => m.id === l.id) ?? null) && i >= 0).length;
  }
  assert.ok(met.views >= 200, `lines with views by reader: ${met.views}`);
  assert.ok(met.named >= 1000, `player lines naming a creature: ${met.named}`);
  assert.ok(met.apart >= 30, `HP lines stored apart in A and B: ${met.apart}`);
  assert.ok(met.older >= 10 && met.pruned >= 3, `removals by an older build ${met.older}, of a member with a view ${met.pruned}`);
  assert.ok(met.dropped >= 50, `named creatures a player no longer sees: ${met.dropped}`);
});

function applyEither(t: SourceTable, op: Op, who: Viewer): boolean {
  try {
    t.apply(op, who);
    return true;
  } catch {
    return false;
  }
}

function check(a: SourceTable, b: SourceTable, c: SourceTable, sawAt: Map<string, Map<string, Set<string>>>, at: string): void {
  assert.equal(logOf(a.state, DISPLAY).length, 0, `${at}: a table display holds no line`);
  const members = Object.keys(a.state.members).length;
  for (const line of a.state.log) {
    if (line.data?.type !== "hp" || line.data.source === undefined) continue;
    const stored = line.data.source;
    if (line.parts?.source !== undefined) met.views++;
    assert.ok((stored.creatures?.length ?? 0) <= sourceRefs(members), `${at}: ${line.id} within the roster's bound`);
    for (const [key, indices] of Object.entries(line.parts?.source ?? {})) {
      assert.ok(key === "" || Object.hasOwn(a.state.members, key), `${at}: ${line.id} keeps no view of ${key}`);
      assert.ok(indices.length <= 2 && indices.every((i) => i < (stored.creatures?.length ?? 0)), `${at}: ${line.id} views name its creatures`);
    }
  }
  const common = new Map<string, Pick<HpSource, "by" | "dm" | "roller">>();
  // A party line's copies are each reader's own line, of the DM line they copy.
  const copyOf = new Map(a.state.log.flatMap((l) => (l.copyOf !== undefined ? [[l.id, l.copyOf] as const] : [])));
  for (const v of players(a.state)) {
    const mine = logOf(a.state, v);
    assert.deepEqual(logOf(b.state, v), mine, `${at}: ${v.memberId}'s whole log alike in A and B`);
    assert.deepEqual(logOf(c.state, v).map((l) => l.id), mine.map((l) => l.id), `${at}: ${v.memberId} holds the same lines in A and C`);
    for (const line of mine) {
      if (line.data?.type !== "hp" || line.data.source === undefined) continue;
      const source = line.data.source;
      for (const key of Object.keys(source)) assert.ok(KEYS.has(key), `${at}: ${v.memberId} gets ${key}`);
      const creatures = source.creatures ?? [];
      assert.ok(creatures.length <= 2, `${at}: at most two`);
      if (creatures.length > 0) met.named++;
      const id = copyOf.get(line.id) ?? line.id;
      const saw = sawAt.get(line.id)?.get(v.memberId);
      for (const ref of creatures) {
        assert.ok(sees(a.state, v.memberId, ref), `${at}: ${v.memberId} sees ${keyOf(ref)} now on ${line.id}`);
        if (saw) assert.ok(saw.has(keyOf(ref)), `${at}: ${v.memberId} saw ${keyOf(ref)} when ${line.id} was written`);
      }
      const stored = a.state.log.find((l) => l.id === id);
      if (stored?.data?.type === "hp" && (stored.data.source?.creatures ?? []).some((ref) => saw?.has(keyOf(ref)) && !sees(a.state, v.memberId, ref))) met.dropped++;
      if (source.rolled) assert.ok(creatures.length > 0 || source.roller !== undefined, `${at}: rolled only with a creature or the roller`);
      const facts = { by: source.by, dm: source.dm, roller: source.roller };
      const was = common.get(id);
      if (was) assert.deepEqual(facts, was, `${at}: who applied it alike for every reader of ${id}`);
      else common.set(id, facts);
    }
  }
}
