import type { RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp, Op } from "#shared/protocol.ts";
import { WorkBudget } from "#shared/rules/walk.ts";
import { apply, DM } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import type { FakeClock } from "../../state/testing.ts";
import type { OnAnswer } from "../../state/types.ts";
import { announcerSlot } from "../announce/service.ts";
import { Device } from "../announce/testutil.ts";
import { MoveNotes, moveNotesSlot } from "./moveHelp.ts";
import { RouteWork, type Frames } from "./routeWork.ts";
import { dragStops, type DragDeps, type DragStops } from "./stageHooks.ts";

/** Frames by hand, as dragTesting.ts drives them. */
class Hand implements Frames {
  queue: (() => void)[] = [];
  now(): number {
    return 0;
  }
  request(run: () => void): number {
    this.queue.push(run);
    return this.queue.length;
  }
  cancel(): void {}
}

/**
 * One device at a table, for the notes after a move: the room as the server
 * holds it, this viewer's projected copy of it, the board's own drag stops,
 * whose ops wait in `pending` until the test answers them, and the device's
 * announcer, with a toast's own voice after the time a page takes to draw
 * it. Time is a fake clock. Never imported by production code.
 */
export class Table {
  readonly device: Device;
  readonly clock: FakeClock;
  readonly notes: MoveNotes;
  readonly toasts: string[] = [];
  readonly pending: { op: ClientOp; onAnswer?: OnAnswer | undefined }[] = [];
  /** The floor this device shows. */
  sceneId = "s1";
  onNote: (text: string) => void = () => {};
  /** How long the page takes to draw a toast, after which its own voice says it. */
  drawMs = 10;
  /** The room as the server holds it. */
  state: RoomState;
  readonly #viewer: Viewer;
  readonly #stops: DragStops;
  readonly #frames = new Hand();
  readonly #listeners = new Set<() => void>();
  #confirmed: RoomState;
  #seq = 100;
  #shown = 0;

  constructor(state: RoomState, viewer: Viewer) {
    this.state = state;
    this.#viewer = viewer;
    this.device = new Device(viewer);
    this.clock = this.device.clock;
    this.notes = new MoveNotes(this.clock);
    this.#confirmed = this.#copy();
    this.device.snapshot(state);
    const inner = new RoomScope();
    this.#stops = dragStops({
      store: { getState: () => this.#view(), subscribe: (fn: () => void) => this.#subscribe(fn) } as unknown as DragDeps["store"],
      actions: { dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => this.pending.push({ op, onAnswer: opts?.onAnswer }), newId: () => `id-${this.pending.length}` } as unknown as DragDeps["actions"],
      ui: { notify: ((text, _tone, _die, _action, _logged, quiet) => this.#note(text, quiet === true)) as DragDeps["ui"]["notify"], showActions: () => {} } as unknown as DragDeps["ui"],
      scope: { get: ((slot: never) => (slot === moveNotesSlot ? this.notes : slot === announcerSlot ? this.device.announcer : inner.get(slot))) as DragDeps["scope"]["get"] },
      role: viewer.role === "dm" ? "dm" : "player",
      work: new RouteWork(this.#frames, () => new WorkBudget({ limit: 1e9 })),
    });
  }

  /** The page stalls: time passes, and no timer runs until the clock next moves on. */
  stall(ms: number): void {
    this.clock.t += ms;
  }

  /** An arrow key's press of the token, and of the rest of `group`, by one square. */
  press(id: string, dx: number, dy: number, group: readonly string[] = [id]): void {
    const tokens = this.#view().view.tokens;
    const token = tokens[id]!;
    this.#stops.press({ x: () => token.x + dx, y: () => token.y + dy, position: () => {} }, token, group.map((g) => tokens[g]!));
    this.#settleFrames();
  }

  /** A drag of the token, or of `group` led by it, dropped at `to`, pressed on `pressed` where a rider's drag moves its mount. */
  drag(id: string, to: { x: number; y: number }, group: readonly string[] = [id], pressed?: string): void {
    const tokens = this.#view().view.tokens;
    const token = tokens[id]!;
    const node = { x: () => to.x, y: () => to.y, position: () => {} };
    this.#stops.start(id, pressed === undefined ? undefined : tokens[pressed]);
    for (let k = 0; k < 20 && group.length === 1; k++) {
      this.#stops.frame(node, token);
      this.#settleFrames(1);
    }
    this.#stops.drop(node, token, group.map((g) => tokens[g]!), (plan) => this.#stops.send(plan));
    this.#settleFrames();
  }

  /** The server takes the oldest op waiting, or stops its walk short at `at`. */
  take(at?: { x: number; y: number }): void {
    const { op, onAnswer } = this.pending.shift()!;
    this.state = apply(this.state, (at ? { ...op, ...at, route: undefined } : op) as Op, this.#viewer, ++this.#seq);
    this.#commit();
    if (at) onAnswer?.("taken", undefined, undefined, { blocked: true });
    else onAnswer?.("taken");
  }

  refuse(answer: "refused" | "unknown" = "refused"): void {
    const { onAnswer } = this.pending.shift()!;
    this.#commit();
    onAnswer?.(answer);
  }

  /** Anyone else's change, which this device hears of. */
  others(op: Op, who: Viewer = DM): void {
    this.state = apply(this.state, op, who, ++this.#seq);
    this.#commit();
  }

  /** The room changed outside any op a test writes out, such as its fog. */
  changed(change: (state: RoomState) => RoomState): void {
    this.state = change(this.state);
    this.#commit();
  }

  /** The notes shown since the last call. */
  said(): string[] {
    return this.toasts.splice(0);
  }

  /** How many read the room's changes. */
  get listeners(): number {
    return this.#listeners.size;
  }

  /** The messages a screen reader heard since the last call. */
  heard(): string[] {
    return this.device.room.splice(0).filter((text) => text !== "");
  }

  copy(): RoomState {
    return this.#confirmed;
  }

  #copy(): RoomState {
    return projectState(this.state, this.#viewer, { sceneId: this.#viewer.role === "dm" ? this.sceneId : null }) as unknown as RoomState;
  }

  #commit(): void {
    this.#confirmed = this.#copy();
    this.device.sceneId = this.sceneId;
    this.device.ev(this.state);
    for (const fn of [...this.#listeners]) fn();
  }

  /** The store's state: the confirmed copy, and the view with the moves still waiting shown where they go. */
  #view() {
    let view = this.#confirmed;
    for (const { op } of this.pending) {
      const moves = op.t === "token.move" ? [op] : op.t === "token.moveMany" ? op.moves : [];
      for (const m of moves) {
        const token = view.tokens[m.tokenId];
        if (token) view = { ...view, tokens: { ...view.tokens, [m.tokenId]: { ...token, x: m.x, y: m.y, ...(m.elevation === undefined ? {} : { elevation: m.elevation }) } } };
      }
    }
    return { view, floorView: view, confirmed: this.#confirmed, you: this.#viewer, sceneId: this.sceneId };
  }

  #subscribe(fn: () => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #note(text: string, quiet: boolean): void {
    const key = `toast:${++this.#shown}`;
    this.toasts.push(text);
    this.onNote(text);
    if (!quiet) this.clock.setTimeout(() => this.device.announcer.say([{ key, text, channel: "room", kind: "toast" }]), this.drawMs);
  }

  #settleFrames(most = 200): void {
    for (let k = 0; k < most && this.#frames.queue.length > 0; k++) for (const run of this.#frames.queue.splice(0)) run();
  }
}
