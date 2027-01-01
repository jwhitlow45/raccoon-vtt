// The server's request and reply types, which its cookie plugin adds, for the room's own files this kit loads.
import type {} from "@fastify/cookie";
import assert from "node:assert/strict";
import { createStore } from "zustand/vanilla";
import { changedFor } from "#shared/changedFor.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { canApply, landingsMet } from "#shared/permissions.ts";
import { projectState, type ProjectedState } from "#shared/project.ts";
import { clientOpSchema, type ClientOp, type Op } from "#shared/protocol.ts";
import type { DamageType } from "#shared/rules/damage.ts";
import { applyOp } from "#shared/reducer.ts";
import { AT, env as opEnv } from "#shared/testutil.ts";
import { uuidv7 } from "#shared/ids.ts";
import { UndoTable } from "../../../server/rooms/undoTesting.ts";
import type { ReceiptLookup } from "../../lib/api.ts";
import { hpLeftAsItWas } from "../../state/hpAnswer.ts";
import type { OnAnswer, OpAnswer, OpRefusal, RoomView } from "../../state/types.ts";
import type { Applies, ApplyEnv } from "./apply.ts";
import type { DiceView } from "./creature.ts";
import type { Page } from "./groupSave/chain.ts";
import { pressApply, sendOutcome } from "./groupSave/landings.ts";
import { authorityOf, bindSaveLifecycle } from "./groupSave/lifecycle.ts";
import { amountsOf, applyWaits, asPressed, buildPlan } from "./groupSave/plan.ts";
import { saveEditable } from "./groupSave/reopen.ts";
import { askOf, type GroupSaveState } from "./groupSave/store.ts";
import { ReceiptTracker } from "./useReceipt.ts";

/*
 * One room with the server's own rules and the pages around it, for the
 * tests of one roll that lands once on a creature
 * (docs/design/design-v1-one-roll-once.md): what a page presses waits until
 * the test has the room take it, lets it get lost, or answers it itself.
 */

/** An op a page sent, and how it is to hear of it. */
export type Sent = { op: ClientOp; quiet: boolean; group: string | undefined; answer: OnAnswer; waits: boolean };

/** One roll of a line, and who made it: a token or a character. */
export type Die = { total: number; label?: string; type?: DamageType; formula?: string; crit?: "doubleDice"; tokenId?: string; characterId?: string };
export type Rolled = { by: Viewer; rolls: Die[]; to?: "all" | "dm"; tag?: string; batch?: string; part?: number };

const deps = { canUseAsset: () => true };
/** A refusal as the page's store tells it (client/state/store.ts refusalText). */
export const refusalOf = (message: string, ids?: string[]): OpRefusal => ({ code: "invalid", message, text: `Not saved. ${message[0]!.toUpperCase()}${message.slice(1).replace(/\.$/, "")}.`, ...(ids ? { ids } : {}) });

export class RollTable {
  readonly t: UndoTable;
  readonly pages: RollPage[] = [];
  /** What the server keeps of each outcome it answered, by plan. */
  readonly receipts = new Map<string, ReceiptLookup["parts"][number]>();
  /** Whether the last op it took changed nothing for its sender, as the room's answer says. */
  idle = false;

  constructor(state: RoomState, rolled: readonly Rolled[] = []) {
    this.t = new UndoTable(state);
    for (const roll of rolled) this.roll(roll);
  }

  get state(): RoomState {
    return this.t.state;
  }

  page(who: Viewer): RollPage {
    const page = new RollPage(this, who);
    this.pages.push(page);
    return page;
  }

  /** A free roll as the server logs it, and its line's id. Its batch is its own unless it names one. */
  roll({ by, rolls, to = "all", tag, batch, part }: Rolled): string {
    const n = this.t.seq + 1;
    const op = {
      t: "sys.dice",
      asked: {
        t: "dice.roll", tag: tag ?? `tag-${n}`, to, ...(part === undefined ? {} : { part }),
        rolls: rolls.map(({ formula = "1d8", label, type, tokenId, characterId }) => ({ formula, ...(label ? { label } : {}), ...(type ? { type } : {}), ...(tokenId ? { creature: { tokenId } } : characterId ? { creature: { characterId } } : {}) })),
      },
      batch: (batch ?? `b${n}`).padEnd(16, "0"),
      results: rolls.map(({ formula = "1d8", total, crit }) => ({ formula, faces: [total], total, ...(crit ? { crit } : {}) })),
    } as unknown as Op;
    assert.equal(this.t.play(by, op), "ok");
    this.tell();
    return this.t.state.log.at(-1)!.id;
  }

  /** Changes the room outside any op, for every page. */
  set(change: (state: RoomState) => RoomState): void {
    this.t.state = change(this.t.state);
    this.tell();
  }

  /** An op as the room actor takes it: null once it applied, or why not, with what the refusal names. */
  take(who: Viewer, op: Op): OpRefusal | null {
    const refusal = this.#judge(who, op);
    if (op.t === "actor.outcome") this.receipts.set(op.plan, refusal ? { part: 0, state: "refused", code: "invalid", message: refusal.message } : { part: 0, state: "committed", seq: this.t.seq, lines: [] });
    return refusal;
  }

  #judge(who: Viewer, op: Op): OpRefusal | null {
    assert.ok(clientOpSchema.safeParse(op).success, JSON.stringify(clientOpSchema.safeParse(op).error));
    const before = this.t.state;
    const allowed = canApply(op, who, before, deps);
    if (!allowed.ok) return refusalOf(allowed.message);
    const dry = applyOp(before, op, who, opEnv(this.t.seq + 1));
    const met = dry.ok ? landingsMet(before, who, op, dry.log) : null;
    if (met) return refusalOf(met.message, met.ids);
    const said = this.t.play(who, op);
    this.idle = said === "ok" && dry.ok && !changedFor(op, before, this.t.state, dry.touched);
    return said === "ok" ? null : refusalOf(said);
  }

  undo(who: Viewer): string {
    return this.#told(this.t.restore(who, "undo"));
  }

  redo(who: Viewer): string {
    return this.#told(this.t.restore(who, "redo"));
  }

  #told(said: string): string {
    this.tell();
    return said;
  }

  /** Every page that listens hears how the room stands. */
  tell(): void {
    for (const page of this.pages) page.hear();
  }
}

export class RollPage {
  readonly table: RollTable;
  readonly who: Viewer;
  /** What the page holds of the room, as the room last told it. */
  held: ProjectedState;
  /** Its frames are on their way: it hears nothing until this is false again. */
  away = false;
  readonly sent: Sent[] = [];
  readonly applies = createStore<Applies>(() => ({ rolls: {} }));
  /** Set by a test: the store queues nothing, as under "view as a player". */
  queues: (op: ClientOp) => boolean = () => true;
  /** Told each time it hears of the room. */
  onHeard: (held: ProjectedState) => void = () => undefined;
  readonly env: ApplyEnv;
  /** Runs each answer, for a page that draws. */
  settled: (run: () => void) => void = (run) => run();

  constructor(table: RollTable, who: Viewer) {
    this.table = table;
    this.who = who;
    this.held = this.#now();
    this.env = {
      room: () => ({ view: this.held as unknown as RoomState, confirmed: this.held, you: who }),
      applies: this.applies,
      actions: { newId: () => "g", dispatch: (op, opts) => this.dispatch(op, opts) },
    };
  }

  dispatch(op: ClientOp, opts?: { quiet?: boolean | undefined; group?: string | undefined; onAnswer?: OnAnswer | undefined }): number | null {
    if (!this.queues(op)) return null;
    return this.sent.push({ op, quiet: opts?.quiet === true, group: opts?.group, answer: opts?.onAnswer ?? (() => undefined), waits: true });
  }

  #now(): ProjectedState {
    return projectState(this.table.state, this.who, { sceneId: "s1" });
  }

  hear(): void {
    if (this.away) return;
    this.held = this.#now();
    this.onHeard(this.held);
  }

  /** Answers a press with no word from the room. */
  answer(i: number, answer: OpAnswer, refusal?: OpRefusal, idle?: true): void {
    const sent = this.sent[i]!;
    assert.ok(sent.waits, "a press is answered once");
    sent.waits = false;
    this.settled(() => {
      this.hear();
      sent.answer(answer, refusal, undefined, idle && { idle });
    });
  }

  /** The room takes a press and answers it, `meanwhile` coming in the same message. Why it refused, or null. */
  take(i: number = this.sent.findIndex((s) => s.waits), meanwhile?: () => void): string | null {
    const [op, before] = [this.sent[i]!.op as Op, this.held];
    const refusal = this.table.take(this.who, op);
    const told = this.table.idle;
    meanwhile?.();
    const now = this.#now();
    const lines = now.log.filter((line) => !before.log.some(({ id }) => id === line.id)).map((line) => ({ key: `log:${line.id}`, value: line }));
    // The room tells a DM, and a player's page reads it off its two copies, as the store does.
    const idle = refusal === null && (this.who.role === "dm" ? told : op.t === "actor.hp" && hpLeftAsItWas(op.target, before, now, lines, [op.target])) ? true : undefined;
    this.answer(i, refusal ? "refused" : "taken", refusal ?? undefined, idle);
    for (const page of this.table.pages) if (page !== this) page.hear();
    return refusal?.message ?? null;
  }

  /** The connection drops before the answer of a press comes. `reached` says whether the room took it first. */
  lose(i: number, reached = false): void {
    if (reached) assert.equal(this.table.take(this.who, this.sent[i]!.op as Op), null, "the case under test: the room took it");
    this.answer(i, "unknown");
    this.table.tell();
  }

  /** The HP ops it sent, by the token each names. */
  targets(from = 0): string[] {
    return this.sent.slice(from).flatMap(({ op }) => (op.t === "actor.hp" && "tokenId" in op.target ? [op.target.tokenId] : []));
  }
}

/**
 * A group save on a page, with the room's own part of it (lifecycle.ts):
 * what a press of Apply does, apart from what draws it (GroupSave.tsx).
 * `damage` is the roll it applies and `rows` what each creature takes.
 */
export function saveOn(device: RollPage, page: Page) {
  const store = createStore<GroupSaveState>(() => ({ page, reopen: null, shownIn: "dice", asking: null, ask: null, restored: false }));
  const view = () => ({
    ...device.env.room(), confirmedReady: !device.away, seq: device.table.t.seq, serverOffset: Date.parse(AT), connection: "open", ended: null, roomId: "r1", sceneId: "s1", history: null,
    pending: device.sent.flatMap((s, n) => (s.waits ? [{ n, at: 0, op: s.op }] : [])),
  });
  const room = createStore(() => view() as unknown as RoomView);
  const heard = device.onHeard;
  device.onHeard = (held) => {
    heard(held);
    room.setState(view() as unknown as RoomView);
  };
  const receipts = new ReceiptTracker();
  receipts.env = {
    lookup: async (plan) => ({ parts: device.table.receipts.has(plan) ? [device.table.receipts.get(plan)!] : [] }),
    log: () => device.held.log,
    seq: () => device.table.t.seq,
  };
  const me = device.who.memberId;
  const stop = bindSaveLifecycle({ store, room, memberId: me, receipts, persist: () => true });
  let made = 0;
  return {
    store, stop,
    page: () => store.getState().page!,
    ask: () => askOf(store.getState()),
    /** Apply, pressed at this time: what it came to. */
    apply(at: number): "asked" | "sent" | { error: string } {
      const held = device.held as unknown as RoomState;
      const { page: now, reopen } = store.getState();
      const dice = { view: held, you: device.who, srd: { monsters: [], rolls: {} } } as DiceView;
      const waits = applyWaits(now!, dice, amountsOf(now!));
      const authority = authorityOf(room.getState(), now!);
      if (waits !== null || !saveEditable({ page: now!, reopen }, authority)) return { error: waits ?? "locked" };
      const op = buildPlan(now!, dice, amountsOf(now!), { plan: uuidv7(Date.parse(AT)), newId: () => `e${++made}` });
      if (!op) return { error: "nothing" };
      const step = pressApply(device.env, held, me, { page: asPressed(now!, dice), reopen }, op, authority, askOf(store.getState())?.told ?? null);
      if ("error" in step) return step;
      if ("ask" in step) {
        store.setState((s) => ({ ask: { ...step.ask, page: s.page!, at } }));
        return "asked";
      }
      store.setState({ page: step.page, reopen: step.reopen });
      sendOutcome(device.env, me, step.page, step.outcome, receipts);
      return "sent";
    },
  };
}
