import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { TURN_GRACE_MS, TurnWatch } from "#server/rooms/turnWatch.ts";
import { FakeTimers, recordingSink } from "#server/rooms/turnWatchTesting.ts";
import { ORDER_REVEALS, type InitEntry, type RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { character, deepClone, entry, member, reveal, room, token } from "#shared/testutil.ts";
import { answersFor } from "#shared/turnAlert.ts";
import { ownsEntry, sortedEntries, turnAlert, turnMark, turnStatus, type TrackerView, type TurnMark } from "./logic.ts";

/**
 * The server's turn alert against the page's own "Your turn"
 * (docs/design/design-v1-turn-alerts.md 4.5 and 9, D-261128-261, 269). Over
 * random rooms and random commits, for each member: the server alerts at a
 * step exactly when the strip's turnAlert, run over that member's projected
 * copy, fires loud, unless that member's page sent `turnSeen` for the turn
 * since it became current. The page sends it each time its notice fires
 * while visible, and when it becomes visible on its own turn (D-261128-274).
 *
 * The rooms hold a character with several owners, its companion, a second
 * character, a row with no token, a row whose token is gone, a row naming one
 * creature's token and another's character, a monster lent to players and
 * one the DM runs. The steps are Next, Previous (round wraps
 * both ways), the DM jumping the turn, ending and starting the fight,
 * blackouts, the party's scene, creatures moving scenes, hidden rows, fog,
 * a token the DM hides, owners and member kinds changing, pages shown and
 * hidden, and commits that change nothing about the turn. Each commit is
 * followed by the grace, so a step's alert has gone before the next.
 */

const PLAYERS = ["p1", "p2", "p3"] as const;
type Player = (typeof PLAYERS)[number];
const TOKENS = ["tA", "tW", "tB", "tM", "tG"] as const;
type TokenKey = (typeof TOKENS)[number];
const SCENES = ["s1", "s2"] as const;

type Setup = {
  ownersA: Player[];
  ownersB: Player[];
  directA: Player[];
  lent: Player[];
  sceneOf: Record<TokenKey, (typeof SCENES)[number]>;
  fog: boolean;
  order: (typeof ORDER_REVEALS)[number];
};

type Act =
  | { k: "next" }
  | { k: "prev" }
  | { k: "jump"; at: number }
  | { k: "end" }
  | { k: "blackout" }
  | { k: "party"; scene: (typeof SCENES)[number] | null }
  | { k: "move"; t: TokenKey; scene: (typeof SCENES)[number] }
  | { k: "hide"; at: number }
  | { k: "fog"; scene: (typeof SCENES)[number] }
  | { k: "owners"; t: TokenKey; who: Player[] }
  | { k: "charOwners"; c: "cA" | "cB"; who: Player[] }
  | { k: "dmOnly"; t: TokenKey }
  | { k: "kind"; m: Player }
  | { k: "look"; m: Player }
  | { k: "other" };

const owners = fc.subarray([...PLAYERS]);
const scene = fc.constantFrom(...SCENES);
const setup: fc.Arbitrary<Setup> = fc.record({
  ownersA: fc.subarray([...PLAYERS], { minLength: 1 }),
  ownersB: owners,
  directA: owners,
  lent: owners,
  sceneOf: fc.record({ tA: scene, tW: scene, tB: scene, tM: scene, tG: scene }),
  fog: fc.boolean(),
  order: fc.constantFrom(...ORDER_REVEALS),
});

const ROWS = 8;
const act: fc.Arbitrary<Act> = fc.oneof(
  { weight: 8, arbitrary: fc.constant<Act>({ k: "next" }) },
  { weight: 4, arbitrary: fc.constant<Act>({ k: "prev" }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("jump" as const), at: fc.nat({ max: ROWS - 1 }) }) },
  { weight: 1, arbitrary: fc.constant<Act>({ k: "end" }) },
  { weight: 3, arbitrary: fc.constant<Act>({ k: "blackout" }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("party" as const), scene: fc.option(scene, { nil: null }) }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("move" as const), t: fc.constantFrom(...TOKENS), scene }) },
  { weight: 3, arbitrary: fc.record({ k: fc.constant("hide" as const), at: fc.nat({ max: ROWS - 1 }) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("fog" as const), scene }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("owners" as const), t: fc.constantFrom(...TOKENS), who: owners }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("charOwners" as const), c: fc.constantFrom("cA" as const, "cB" as const), who: owners }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("dmOnly" as const), t: fc.constantFrom(...TOKENS) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("kind" as const), m: fc.constantFrom(...PLAYERS) }) },
  { weight: 4, arbitrary: fc.record({ k: fc.constant("look" as const), m: fc.constantFrom(...PLAYERS) }) },
  { weight: 2, arbitrary: fc.constant<Act>({ k: "other" }) },
);

function build(s: Setup): RoomState {
  const state = room();
  state.meta.settings.playersSeeOrder = s.order;
  state.members.p3 = member("p3");
  state.characters.cA = character("cA", { ownerIds: [...s.ownersA], name: "Bree" });
  state.characters.cB = character("cB", { ownerIds: [...s.ownersB], name: "Cara" });
  const friend = { disposition: "ally" as const };
  state.tokens.tA = token("tA", { ...friend, kind: "pc", name: "Bree", ownerIds: [...s.directA], actor: { ref: "cA" }, sceneId: s.sceneOf.tA, x: 2, y: 2 });
  state.tokens.tW = token("tW", { ...friend, kind: "npc", name: "Wolf", ownerIds: [...s.ownersA], companion: { of: "cA", turn: "own" }, sceneId: s.sceneOf.tW, x: 3, y: 2 });
  state.tokens.tB = token("tB", { ...friend, kind: "pc", name: "Cara", actor: { ref: "cB" }, sceneId: s.sceneOf.tB, x: 12, y: 12 });
  state.tokens.tM = token("tM", { name: "Ogre", ownerIds: [...s.lent], sceneId: s.sceneOf.tM, x: 20, y: 20 });
  state.tokens.tG = token("tG", { name: "Goblin", sceneId: s.sceneOf.tG, x: 25, y: 20 });
  if (s.fog) {
    for (const id of SCENES) state.scenes[id]!.fogEnabled = true;
    reveal(state, "s1", { x: 0, y: 0, w: 6, h: 6 });
  }
  const rows: InitEntry[] = [
    entry("e-A", { tokenId: "tA", value: 22 }),
    entry("e-W", { tokenId: "tW", value: 20 }),
    entry("e-M", { tokenId: "tM", value: 18 }),
    entry("e-B", { tokenId: "tB", value: 16 }),
    entry("e-C", { characterId: "cB", value: 14 }),
    entry("e-G", { tokenId: "tG", value: 12 }),
    entry("e-X", { tokenId: "gone", characterId: "cA", value: 10 }),
    // A row naming Cara's token and Bree's character goes by the token (D-261128-269), where the reducer's rule takes either.
    entry("e-Y", { tokenId: "tB", characterId: "cA", value: 8 }),
  ];
  state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: rows };
  return state;
}

/** The DM's commit, as a state: each step changes what the reducer's op would. */
function step(prev: RoomState, a: Act): RoomState {
  const state = deepClone(prev);
  const enc = state.encounter!;
  const at = enc.activeEntryId === null ? -1 : enc.entries.findIndex((e) => e.id === enc.activeEntryId);
  switch (a.k) {
    case "next":
      if (at < 0) {
        enc.activeEntryId = enc.entries[0]!.id;
      } else if (at === enc.entries.length - 1) {
        enc.activeEntryId = enc.entries[0]!.id;
        enc.round++;
      } else {
        enc.activeEntryId = enc.entries[at + 1]!.id;
      }
      break;
    case "prev":
      if (at > 0) enc.activeEntryId = enc.entries[at - 1]!.id;
      else if (at === 0 && enc.round > 1) {
        enc.activeEntryId = enc.entries.at(-1)!.id;
        enc.round--;
      }
      break;
    case "jump":
      enc.activeEntryId = enc.entries[a.at]!.id;
      break;
    case "end":
      enc.activeEntryId = null;
      enc.round = 1;
      break;
    case "blackout":
      state.meta.view.blackout = !state.meta.view.blackout;
      break;
    case "party":
      state.meta.playerSceneId = a.scene;
      break;
    case "move":
      state.tokens[a.t]!.sceneId = a.scene;
      break;
    case "hide":
      enc.entries[a.at]!.hidden = !enc.entries[a.at]!.hidden;
      break;
    case "fog":
      state.scenes[a.scene]!.fogEnabled = !state.scenes[a.scene]!.fogEnabled;
      break;
    case "owners":
      // A companion's owners are its character's, so a step that changes them changes the character.
      if (a.t === "tW") state.characters.cA!.ownerIds = [...a.who];
      state.tokens[a.t]!.ownerIds = [...a.who];
      break;
    case "charOwners":
      state.characters[a.c]!.ownerIds = [...a.who];
      if (a.c === "cA") state.tokens.tW!.ownerIds = [...a.who];
      break;
    case "dmOnly":
      state.tokens[a.t]!.visibility = state.tokens[a.t]!.visibility === "dm" ? "all" : "dm";
      break;
    case "kind":
      state.members[a.m]!.kind = state.members[a.m]!.kind === "dm" ? "player" : "dm";
      break;
    case "other":
      state.tokens.tG!.x = state.tokens.tG!.x === 25 ? 26 : 25;
      break;
    case "look":
      break;
  }
  return state;
}

/**
 * The member's strip as client/features/encounter/InitiativeStrip.tsx
 * useTurnNotice computes it, from their own projected copy. A DM's strip
 * fires nothing.
 */
function stripMark(state: RoomState, memberId: Player): TurnMark {
  if (state.members[memberId]!.kind !== "player") return turnMark(null, "none");
  const view = projectState(state, { memberId, role: "player" }, { sceneId: null });
  const encounter = view.encounter;
  const tracker = { tokens: view.tokens, characters: view.characters } as unknown as TrackerView;
  const status = encounter ? turnStatus({ entries: sortedEntries(encounter.entries), activeEntryId: encounter.activeEntryId, mine: (e) => ownsEntry(tracker, memberId, e) }) : "none";
  return turnMark(encounter, status);
}

/** The turn a page names in `turnSeen`: its own copy's round and acting row. */
function pageTurn(state: RoomState, memberId: Player): { round: number; entry: string } {
  const encounter = projectState(state, { memberId, role: "player" }, { sceneId: null }).encounter!;
  return { round: encounter.round, entry: encounter.activeEntryId! };
}

function play(start: Setup, acts: Act[]): void {
  let state = build(start);
  const timers = new FakeTimers();
  const sink = recordingSink();
  const watch = new TurnWatch({ roomId: "K7QHMXA2", sink, now: () => timers.now, log: { warn: () => assert.fail("the watch warned") }, timers }, state);
  // The page's first look is with the room loaded, and it is quiet.
  const prev = new Map<Player, TurnMark>(PLAYERS.map((m) => [m, stripMark(state, m)]));
  const visible = new Map<Player, boolean>(PLAYERS.map((m) => [m, false]));
  // Which turn each member's page sent turnSeen in, counted by the room's own turns: a new one each time the round or acting row changes.
  let turn = 0;
  const seenIn = new Map<Player, number>();
  const send = (m: Player) => {
    watch.seen(m, pageTurn(state, m));
    seenIn.set(m, turn);
  };
  for (const [i, a] of acts.entries()) {
    const before = state.encounter!;
    if (a.k === "look") {
      const now = !visible.get(a.m);
      visible.set(a.m, now);
      if (now && prev.get(a.m)!.status === "yours") send(a.m);
      continue;
    }
    state = step(state, a);
    if (state.encounter!.round !== before.round || state.encounter!.activeEntryId !== before.activeEntryId) turn++;
    const sentBefore = sink.sent.length;
    watch.commit(state);
    const answers = answersFor(state);
    const expected: string[] = [];
    for (const m of PLAYERS) {
      const mark = stripMark(state, m);
      assert.equal(answers.get(m) === true, mark.status === "yours", `step ${i} (${a.k}): the server's answer for ${m} is the strip's`);
      const alert = turnAlert(prev.get(m)!, mark);
      prev.set(m, mark);
      if (!alert) continue;
      if (visible.get(m)) send(m);
      if (alert.loud && seenIn.get(m) !== turn) expected.push(m);
    }
    timers.advance(TURN_GRACE_MS);
    const got = sink.sent.slice(sentBefore).map((s) => s.alert.memberId);
    assert.deepEqual(got.sort(), expected.sort(), `step ${i} (${a.k}): who the server alerted`);
  }
}

test("the server alerts a member exactly where their strip fires loud and their page sent no turnSeen for that turn", () => {
  fc.assert(fc.property(setup, fc.array(act, { minLength: 5, maxLength: 50 }), play), { numRuns: 300 });
});

test("the named cases: a companion after its character, a lifted blackout, the party reaching the fight, a turn seen and then darkened", () => {
  const start: Setup = { ownersA: ["p1"], ownersB: ["p2"], directA: [], lent: [], sceneOf: { tA: "s1", tW: "s1", tB: "s1", tM: "s1", tG: "s2" }, fog: false, order: "all" };
  play(start, [{ k: "next" }, { k: "next" }]);
  play(start, [{ k: "blackout" }, { k: "next" }, { k: "blackout" }]);
  play({ ...start, sceneOf: { ...start.sceneOf, tA: "s2" } }, [{ k: "next" }, { k: "party", scene: "s2" }]);
  play(start, [{ k: "look", m: "p1" }, { k: "next" }, { k: "look", m: "p1" }, { k: "blackout" }, { k: "blackout" }]);
});
