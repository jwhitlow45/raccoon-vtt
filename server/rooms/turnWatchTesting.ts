import type { StillWanted, TurnAlert, TurnAlertSink } from "../push/types.ts";
import type { TurnTimers } from "./turnWatch.ts";

/** The turn watch's test kit (turnWatch.test.ts, turnWatch.random.test.ts and the client's transition test). Nothing here runs in the app. */

export const T0 = Date.parse("2026-11-28T20:00:00.000Z");

/** Timers on a clock only the test moves. */
export class FakeTimers implements TurnTimers {
  now = T0;
  #due: Array<{ at: number; run: () => void; id: number }> = [];
  #ids = 0;
  set(run: () => void, ms: number): unknown {
    const id = ++this.#ids;
    this.#due.push({ at: this.now + ms, run, id });
    return id;
  }
  clear(handle: unknown): void {
    this.#due = this.#due.filter((d) => d.id !== handle);
  }
  get pending(): number {
    return this.#due.length;
  }
  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      this.#due.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = this.#due[0];
      if (!next || next.at > until) break;
      this.#due.shift();
      this.now = next.at;
      next.run();
    }
    this.now = until;
  }
}

/** A sink that keeps every alert with its `still()`. */
export function recordingSink(): TurnAlertSink & { sent: Array<{ alert: TurnAlert; still: StillWanted }> } {
  const sent: Array<{ alert: TurnAlert; still: StillWanted }> = [];
  return { sent, turn: (alert, still) => void sent.push({ alert, still }) };
}

