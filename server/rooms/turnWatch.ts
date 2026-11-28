import type { RoomState } from "#shared/model.ts";
import { answersFor, sameMark, turnMark, type TurnMark } from "#shared/turnAlert.ts";
import type { StillWanted, TurnAlertSink } from "../push/types.ts";

/** How long a turn waits for a visible page's `turnSeen` before it alerts (D-261128-222). */
export const TURN_GRACE_MS = 5_000;
/** How long after the grace a queued alert may still go (D-261128-260): a late "Your turn" is worse than none. */
export const TURN_DEADLINE_MS = 30_000;

export type TurnTimers = { set(run: () => void, ms: number): unknown; clear(handle: unknown): void };

const NODE_TIMERS: TurnTimers = {
  set(run, ms) {
    const timer = setTimeout(run, ms);
    // A grace timer never holds the process open: the room's close clears it anyway.
    timer.unref();
    return timer;
  },
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

export type TurnWatchDeps = {
  roomId: string;
  sink: TurnAlertSink;
  /** Epoch milliseconds, which the deadline is read against. */
  now: () => number;
  log: { warn(obj: object, message: string): void };
  timers?: TurnTimers;
};

/**
 * One rise of a member's `yours`: from false or absent to true. The grace
 * timer and every `still()` handed out hold the rise they were made in, and
 * a rise lives at most as long as its generation, so a Previous that brings
 * the (round, entry) pair back never brings an old alert back. An alert
 * whose row went out of the member's sight and came back stays dropped too,
 * and the later rise alerts on its own.
 */
type Rise = { timer: unknown };

/**
 * A room's turn alerts (docs/design/design-v1-turn-alerts.md 4.5): after each
 * live commit, which player now answers for the acting row where their
 * strip shows it, and a 5 s grace before the sink is told, unless a visible
 * page of theirs said it showed the turn.
 *
 * The turn generation steps whenever a commit changes the mark (round and
 * acting row), a round wrap and a Previous included, and takes every timer,
 * seen state and rise with it. Each of those holds its generation, never
 * the (round, entry) pair, which a Previous brings back (D-261128-270).
 *
 * A member alerts at each rise of `yours` within a generation, as the
 * client's own turnAlert fires at each change from "none" to "yours"
 * (client/features/encounter/logic.ts), so a lifted blackout or the party
 * moved onto the fight's scene alerts, and a row lost from sight drops its
 * pending alert (D-261128-300). A seen member gets nothing more in that
 * generation. The load's state is read without a timer, as a page's first
 * look is quiet, so a restart or a load mid-turn sends nothing.
 */
export class TurnWatch {
  readonly #deps: TurnWatchDeps;
  readonly #timers: TurnTimers;
  #generation = 0;
  #mark: TurnMark | null;
  /** Each member whose `yours` is true now, by the rise it holds. A member absent here answers false or owns nothing. */
  #yours = new Map<string, Rise>();
  /** The members a `turnSeen` named this generation's mark for while theirs. */
  #seen = new Set<string>();
  #roomName: string;
  #closed = false;

  constructor(deps: TurnWatchDeps, loaded: RoomState) {
    this.#deps = deps;
    this.#timers = deps.timers ?? NODE_TIMERS;
    this.#mark = turnMark(loaded);
    this.#roomName = loaded.meta.name;
    for (const [memberId, yours] of answersFor(loaded)) if (yours) this.#yours.set(memberId, { timer: null });
  }

  /** The turn generation, for tests. */
  get generation(): number {
    return this.#generation;
  }

  /** The committed state of a live batch. Never throws: the commit that calls it has already stored and published. */
  commit(state: RoomState): void {
    if (this.#closed) return;
    try {
      this.#roomName = state.meta.name;
      const mark = turnMark(state);
      if (!sameMark(mark, this.#mark)) this.#step(mark);
      // Live commits only, which take today's rules (shared/migrate.ts), so no op version is passed.
      const answers = answersFor(state);
      for (const [memberId, rise] of this.#yours) {
        if (answers.get(memberId) === true) continue;
        // The row left the member's sight or hands: its pending alert goes, and a later rise starts a grace of its own.
        this.#timers.clear(rise.timer);
        this.#yours.delete(memberId);
      }
      for (const [memberId, yours] of answers) if (yours && !this.#yours.has(memberId)) this.#rise(memberId);
    } catch (err) {
      this.#deps.log.warn({ err, roomId: this.#deps.roomId }, "turn alert watch failed");
    }
  }

  /**
   * A page's `turnSeen`: it showed the member's own turn notice while
   * visible. Only one naming the current mark while the member's `yours` is
   * true counts. Any other, an unknown, hidden or old row's, changes
   * nothing, and the socket hears nothing back (D-261128-261).
   */
  seen(memberId: string, mark: TurnMark): void {
    if (!sameMark(mark, this.#mark)) return;
    const rise = this.#yours.get(memberId);
    if (!rise) return;
    this.#timers.clear(rise.timer);
    this.#seen.add(memberId);
  }

  /** The room closes: no timer fires, no commit is read, and every `still()` handed out answers false from now on. */
  close(): void {
    this.#closed = true;
    for (const rise of this.#yours.values()) this.#timers.clear(rise.timer);
  }

  #step(mark: TurnMark | null): void {
    for (const rise of this.#yours.values()) this.#timers.clear(rise.timer);
    this.#yours = new Map();
    this.#seen = new Set();
    this.#generation++;
    this.#mark = mark;
  }

  #rise(memberId: string): void {
    const rise: Rise = { timer: null };
    this.#yours.set(memberId, rise);
    if (this.#seen.has(memberId)) return;
    const generation = this.#generation;
    rise.timer = this.#timers.set(() => {
      // A step drops every rise with its generation, so a rise still held is one of the generation now.
      const still: StillWanted = () => !this.#closed && this.#yours.get(memberId) === rise && !this.#seen.has(memberId);
      const alert = { roomId: this.#deps.roomId, memberId, roomName: this.#roomName, turn: generation, deadline: this.#deps.now() + TURN_DEADLINE_MS };
      try {
        this.#deps.sink.turn(alert, still);
      } catch (err) {
        this.#deps.log.warn({ err, roomId: this.#deps.roomId }, "turn alert hand-off failed");
      }
    }, TURN_GRACE_MS);
  }
}
