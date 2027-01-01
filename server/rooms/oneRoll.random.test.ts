import assert from "node:assert/strict";
import { test } from "node:test";
import { ALREADY_APPLIED, creatureSeen, landings, ROLL_TOO_OLD, rollBatch } from "#shared/landings.ts";
import type { EntityKey } from "#shared/keys.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { namesARollersDie, oneRollTable } from "#shared/oneRollTestutil.ts";
import { canApply, landingsMet } from "#shared/permissions.ts";
import { applyChanges, projectState, stableStringify, type ProjectedState } from "#shared/project.ts";
import { clientOpSchema, PREVIEW_IDS, type Change, type Op, type ServerMessage } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { chance, DM, env, member, P1, P2, pick, rng } from "#shared/testutil.ts";
import { Connection } from "./connection.ts";
import { buildSnapshot, publishBatch } from "./fanout.ts";
import { UndoTable } from "./undoTesting.ts";

/**
 * Random tables of two DM devices, a player and a player's older page
 * (docs/design/design-v1-one-roll-once.md 9): rolls, presses made on what a
 * page last heard, go-aheads, group saves with requests to close, Undo and
 * Redo, creatures that hide and show, disguises, full logs, pages that hear
 * nothing for a while and pages that open again. What holds after each:
 * - no press lands beside a landing its sender could see and was not told
 *   of, but an older page's, which says nothing;
 * - a refusal names one, or its roll is too old for that sender, and changes
 *   no byte, no history and no request;
 * - a player is told a roll only while they read a die of it by someone the
 *   line names, by nothing but their own copies;
 * - an open page, a DM's view as a player, the party or the TV included,
 *   holds what one opened now would;
 * - the stored ops, replayed, make the room again.
 */

const DM2: Viewer = { memberId: "dm2", role: "dm" };
const SEEDS = Number(process.env.ONE_ROLL_SEEDS ?? 60);
const STEPS = 45;
const CREATURES = ["sk1", "sk2", "g1", "g2", "morgan", "thistle", "thistle2"];
const deps = { canUseAsset: () => true };
const fresh = (state: RoomState, who: Viewer): ProjectedState => projectState(state, who, { sceneId: "s1" });

class Page {
  readonly who: Viewer;
  /** A page from before the change format, which says nothing of landings. */
  readonly older: boolean;
  conn!: Connection;
  view!: ProjectedState;
  /** A DM's view as `who`, which hears what they would and sends nothing. */
  readonly preview: boolean;
  asleep = false;
  #inbox: ServerMessage[] = [];

  constructor(who: Viewer, state: RoomState, kind?: "older" | "preview") {
    this.who = who;
    this.older = kind === "older";
    this.preview = kind === "preview";
    this.open(state);
  }
  open(state: RoomState): void {
    this.#inbox = [];
    const inbox = this.#inbox;
    const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => inbox.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    this.conn = new Connection(socket as never, { sessionId: `s-${this.who.memberId}`, roomId: "RANDOM00", ...(this.preview ? { memberId: DM.memberId, role: "dm", previewOf: this.who.memberId } : { memberId: this.who.memberId, role: this.who.role }) }, "203.0.113.4");
    this.conn.sceneId = "s1";
    const { message, held } = buildSnapshot(state, 0, this.conn, 0);
    this.conn.held = held;
    this.view = message.state as ProjectedState;
    this.asleep = false;
  }
  /** Takes what came, unless its frames are still on their way. */
  hear(): void {
    if (this.asleep) return;
    const changes = this.#inbox.splice(0).flatMap((m): Change[] => (m.t === "ev" ? m.changes : []));
    this.view = applyChanges(this.view, changes);
  }
}

const met = { taken: 0, refused: 0, tooOld: 0, goAhead: 0, older: 0, saves: 0, saveRefused: 0, undone: 0, told: 0, withheld: 0, full: 0 };

/** One table and its pages. */
class Game {
  readonly t: UndoTable;
  readonly pages: Page[];
  /** A DM's views as Morgan's player, the party and the TV. */
  readonly views: Page[];
  readonly start: RoomState;
  #open: { before: RoomState; touched: EntityKey[]; global: boolean } | null = null;
  #plans = 0;

  constructor() {
    const state = oneRollTable();
    state.members.dm2 = member("dm2", "dm");
    this.start = structuredClone(state);
    this.t = new UndoTable(state);
    this.pages = [new Page(DM, state), new Page(DM2, state), new Page(P1, state), new Page(P2, state, "older")];
    this.views = [P1.memberId, ...Object.values(PREVIEW_IDS)].map((memberId) => new Page({ memberId, role: "player" }, state, "preview"));
  }

  close(): void {
    if (!this.#open) return;
    publishBatch({ pub: this.t.seq, ...this.#open, after: this.t.state, acks: new Map(), rejects: new Map(), restored: new Map() }, [...this.pages, ...this.views].map((p) => p.conn), () => undefined);
    this.#open = null;
    for (const page of [...this.pages, ...this.views]) page.hear();
  }

  #count(before: RoomState): void {
    const { last } = this.t;
    if (!last) return;
    this.#open ??= { before, touched: [], global: false };
    this.#open.touched.push(...last.applied.touched);
    this.#open.global ||= last.applied.global;
  }

  /** An op as the actor takes it, its batch closed first for a player's press that says what its roll did. */
  send(who: Viewer, op: Op): string {
    assert.ok(op.t === "sys.dice" || clientOpSchema.safeParse(op).success, JSON.stringify(op));
    if (who.role === "player" && op.t === "actor.hp" && op.landed !== undefined) this.close();
    const before = this.t.state;
    const allowed = canApply(op, who, before, deps);
    if (!allowed.ok) return allowed.message;
    const dry = applyOp(before, op, who, env(this.t.seq + 1));
    const landed = dry.ok ? landingsMet(before, who, op, dry.log) : [];
    if (landed.length > 0) return `${ALREADY_APPLIED} ${landed.join()}`;
    const said = this.t.play(who, op);
    this.#count(before);
    return said;
  }

  restore(who: Viewer, from: "undo" | "redo"): string {
    const before = this.t.state;
    const said = this.t.restore(who, from);
    this.#count(before);
    return said;
  }

  plan = () => `plan-${++this.#plans}`;
}

/** What the room should answer a press by what its sender holds now, worked out from their whole projection. */
function expected(state: RoomState, who: Viewer, op: Op & { roll?: string; landed?: string[] }, on: (view: ProjectedState) => Set<string>): { old: boolean; unknown: string[] } {
  const view = fresh(state, who);
  const batch = rollBatch(view.log, op.roll!);
  if (batch === null) return { old: true, unknown: [] };
  const hit = on(view);
  // Read off the lines themselves, as somebody reading the Log would: a hit by this roll, on one of those, that no Undo took back.
  const unknown = view.log.filter(({ id, data }) => data?.type === "hp" && data.batch === batch && data.undone === undefined && data.back === undefined && hit.has(creatureSeen(view.tokens, data)) && !op.landed!.includes(id));
  return { old: false, unknown: unknown.map((l) => l.id) };
}

test(`random tables of two DM devices, a player and an older page, ${SEEDS} of them`, () => {
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rng(79_000 + seed);
    const game = new Game();
    let asks = 0;
    for (let step = 0; step < STEPS; step++) {
      const at = `seed ${seed}, step ${step}`;
      const page = pick(r, game.pages);
      const { who } = page;
      const dice = page.view.log.filter((l) => l.data?.type === "dice" && l.data.rolls.length > 0);
      const held = { state: game.t.state, undo: game.t.stacks.peek(who.memberId, "undo", "play")?.id };
      const unchanged = () => {
        assert.equal(game.t.state, held.state, `${at}: a refusal changes nothing`);
        assert.equal(game.t.stacks.peek(who.memberId, "undo", "play")?.id, held.undo, `${at}: nor the history`);
      };
      const x = r();
      if (x < 0.16 || dice.length === 0) {
        const on = CREATURES.filter((id) => page.view.tokens[id] && chance(r, 0.35));
        const rolls = (on.length > 0 ? on : [null]).map((id) => ({ formula: "1d8", ...(id === null ? {} : { creature: { tokenId: id } }) }));
        game.send(who, { t: "sys.dice", asked: { t: "dice.roll", tag: `t${step}`, to: chance(r, 0.75) ? "all" : "dm", rolls }, batch: `R${String(seed).padStart(5, "0")}${String(step).padStart(10, "0")}`, results: rolls.map(() => ({ formula: "1d8", faces: [4], total: 4 })) } as unknown as Op);
      } else if (x < 0.5) {
        // A press on what the page last heard: with nothing landed there, or as the go-ahead for what it shows.
        const roll = chance(r, 0.9) ? pick(r, dice).id : "1:0";
        const target = pick(r, CREATURES);
        if (!page.view.tokens[target]) continue;
        const batch = rollBatch(page.view.log, roll);
        const mine = batch === null ? [] : landings(page.view, batch).filter((l) => l.creature === creatureSeen(page.view.tokens, { tokenId: target })).map((l) => l.id);
        const told = mine.length > 0 && chance(r, 0.6);
        const op = { t: "actor.hp", target: { tokenId: target }, change: { kind: chance(r, 0.5) ? "heal" : "damage", amount: 1 }, roll, ...(page.older ? {} : { landed: told ? mine : [] }) } as Op & { landed?: string[] };
        // What its sender holds as the press is judged, its own batch closed first.
        if (!page.older && who.role === "player") game.close();
        const want = page.older ? { old: false, unknown: [] } : expected(game.t.state, who, op, (view) => new Set([creatureSeen(view.tokens, { tokenId: target })]));
        held.state = game.t.state;
        const said = game.send(who, op);
        if (said === "that is not here" || said === "that is not yours") {
          unchanged();
          continue;
        }
        if (want.old) assert.equal(said, ROLL_TOO_OLD, at);
        else assert.equal(said, want.unknown.length > 0 ? ALREADY_APPLIED : "ok", `${at}: ${want.unknown.join()} not told of`);
        if (said !== "ok") unchanged();
        if (page.older) met.older++;
        else if (said === ROLL_TOO_OLD) met.tooOld++;
        else if (said === ALREADY_APPLIED) met.refused++;
        else {
          met.taken++;
          if (told) met.goAhead++;
        }
      } else if (x < 0.62) {
        if (who.role !== "dm") continue;
        const roll = pick(r, dice).id;
        const targets = CREATURES.filter((id) => id !== "thistle2" && chance(r, 0.4));
        if (targets.length === 0) continue;
        const id = `ask-${++asks}`;
        if (Object.keys(game.t.state.rolls).length < 15) game.send(who, { t: "roll.ask", reason: "savePage", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ tokenId: "morgan" }] } } as Op);
        const batch = rollBatch(page.view.log, roll);
        const landed = batch === null || chance(r, 0.4) ? [] : landings(page.view, batch).map((l) => l.id);
        const open = Object.keys(game.t.state.rolls);
        const op = { t: "actor.outcome", plan: game.plan(), roll, landed, targets: targets.map((tokenId) => (chance(r, 0.25) ? { target: { tokenId }, effects: [{ id: `fx-${step}-${tokenId}`, key: "prone" }] } : { target: { tokenId }, amount: 1 })), ...(open.length > 0 ? { closes: open } : {}), ...(chance(r, 0.5) ? { origin: { tokenId: pick(r, CREATURES) } } : {}) } as Op & { landed: string[]; targets: { target: { tokenId: string }; amount?: number }[] };
        held.state = game.t.state;
        held.undo = game.t.stacks.peek(who.memberId, "undo", "play")?.id;
        // A creature that is dead takes no line, and so meets no landing.
        const dry = applyOp(game.t.state, { ...op, landed: undefined } as unknown as Op, who, env(game.t.seq + 1));
        const want = expected(game.t.state, who, op, (view) => new Set(dry.ok ? dry.log.flatMap((l) => (l.data?.type === "hp" && l.copyOf === undefined ? [creatureSeen(view.tokens, l.data)] : [])) : []));
        const said = game.send(who, op);
        met.saves++;
        if (want.old) assert.equal(said, ROLL_TOO_OLD, at);
        else if (want.unknown.length > 0) {
          met.saveRefused++;
          const named = said.replace(`${ALREADY_APPLIED} `, "").split(",");
          assert.ok(said.startsWith(ALREADY_APPLIED) && named.every((l) => want.unknown.includes(l)), `${at}: ${said}`);
          const view = fresh(game.t.state, who);
          const on = (ids: string[]) => new Set(view.log.filter((l) => ids.includes(l.id)).map((l) => creatureSeen(view.tokens, l.data as { tokenId?: string })));
          assert.deepEqual(on(named), on(want.unknown), `${at}: one for each creature it met`);
          assert.equal(named.length, on(named).size, at);
        } else assert.equal(said, "ok", at);
        if (said === "ok") assert.equal(Object.keys(game.t.state.rolls).length, 0, `${at}: its requests are closed`);
        else unchanged();
      } else if (x < 0.72) {
        if (game.restore(who, chance(r, 0.6) ? "undo" : "redo") === "ok") met.undone++;
      } else if (x < 0.86) {
        const id = pick(r, CREATURES);
        const patch = id.startsWith("thistle") && chance(r, 0.6) ? { nameHidden: chance(r, 0.5) } : { visibility: chance(r, 0.5) ? "all" : "dm" };
        game.send(pick(r, [DM, DM2]), { t: "token.update", tokenId: id, patch } as Op);
      } else if (x < 0.88) {
        for (let i = 0; i < 90; i++) game.send(DM, (chance(r, 0.5) ? { t: "log.chat", text: `c${i}` } : { t: "log.whisper", to: ["p1"], text: `w${i}` }) as Op);
        met.full++;
      } else if (x < 0.94) page.asleep = !page.asleep;
      else page.open(game.t.state);
      if (chance(r, 0.6)) game.close();

      for (const p of game.pages) if (!p.asleep) p.hear();
    }
    game.close();
    for (const page of [...game.pages, ...game.views]) {
      page.asleep = false;
      page.hear();
      const now = fresh(game.t.state, page.who);
      assert.equal(stableStringify(page.view), stableStringify(now), `seed ${seed}: ${page.who.memberId}'s page`);
      for (const line of now.log) {
        if (line.data?.type !== "hp") continue;
        const stored = game.t.state.log.find((l) => l.id === line.id)!.data as { batch?: string };
        const told = stored.batch !== undefined && (page.who.role === "dm" || namesARollersDie(now, line, stored.batch));
        assert.equal(line.data.batch, told ? stored.batch : undefined, `seed ${seed}: ${page.who.memberId}'s line ${line.id}`);
        if (told) met.told++;
        else if (stored.batch !== undefined) met.withheld++;
      }
    }
    const replayed = game.t.played.reduce((state, { op, who, seq }) => {
      const result = applyOp(state, op, who, { ...env(seq), opVersion: 79 });
      assert.ok(result.ok, `seed ${seed}: ${op.t} replays`);
      return result.state;
    }, game.start);
    assert.equal(stableStringify(replayed), stableStringify(game.t.state), `seed ${seed}: the stored ops make the room again`);
  }
  for (const [what, n] of Object.entries(met)) assert.ok(n >= Math.min(SEEDS, 20) / 4, `${what} came up ${n} times`);
});
