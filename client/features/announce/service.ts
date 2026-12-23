import { realClock, type Clock } from "../../state/timing.ts";
import { scopeSlot } from "../../state/scope.ts";
import { manyMovesText, moreLinesText } from "./words.ts";

/*
 * The Announcements contract's one service (designs: fresh-eyes announce A1,
 * A8, A9): every room-wide spoken update goes through the Room's one
 * Announcer, which orders, paces and hands each update to one of three
 * channels. The readers (readers.ts) decide what happened from confirmed
 * state. This file decides only when and how it is said, so the same rules
 * hold for a toast, a move and an HP line alike.
 */

export type Channel = "room" | "tool" | "alert";

/**
 * One thing to say. `key` names the occurrence (line:<id>, move:<token>:<seq>,
 * notice:<card>#<mark>, toast:<id>), so the same occurrence is said once
 * however often it is offered. A move names its token in `settle` and its
 * place in `where`, and waits for the token to stand still.
 */
export type Item = {
  key: string;
  text: string;
  channel: Channel;
  kind: "line" | "move" | "toast" | "tool" | "notice";
  settle?: string;
  where?: string;
};

/**
 * What may be said now (A11): `all`, `noMoves` while the page shows no
 * board (`wait`, `noScene`) or the device's Say token moves is off, and
 * `none` while the page has ended, a blackout holds a player, or the DM
 * previews a player.
 */
export type Gate = "all" | "noMoves" | "none";

export type Said = { n: number; text: string };

/** How long a token stands still before its move is said, so five arrow presses say one line. */
export const SETTLE_MS = 500;
/** Moves that settle this close together are said in one breath, as a group move is. */
const TOGETHER_MS = 50;
/** The most HP or life lines one utterance names before "And 4 more in the Log." */
export const MAX_LINES = 3;
/** The most moves one utterance names before "5 tokens moved." */
export const MAX_MOVES = 3;
/** Occurrence keys remembered, far past what one burst of play brings. */
const KEPT_KEYS = 600;

type Waiting = { item: Item; at: number };

export class Announcer {
  readonly #clock: Pick<Clock, "now" | "setTimeout" | "clearTimeout">;
  readonly #listeners: Record<Channel, Set<(said: Said) => void>> = { room: new Set(), tool: new Set(), alert: new Set() };
  readonly #said = new Set<string>();
  /** The last place said for each token, or where it stood at the baseline. */
  #where = new Map<string, string>();
  readonly #waiting = new Map<string, Waiting>();
  #timer: unknown = null;
  #gate: Gate = "all";
  #n = 0;

  constructor(clock: Pick<Clock, "now" | "setTimeout" | "clearTimeout"> = realClock) {
    this.#clock = clock;
  }

  /** Says the items, at once but for moves, which wait for their token to settle. */
  say(items: readonly Item[]): void {
    const now: Item[] = [];
    for (const item of items) {
      if (!this.#allows(item)) continue;
      if (item.kind === "move" && item.settle !== undefined) {
        // A newer place replaces the one still waiting, and the wait starts again.
        this.#waiting.set(item.settle, { item, at: this.#clock.now() + SETTLE_MS });
        continue;
      }
      if (this.#said.has(item.key)) continue;
      this.#remember(item.key);
      now.push(item);
    }
    this.#arm();
    if (now.length > 0) this.#flush(now);
  }

  /**
   * Takes where every token stands now as already said, and drops what
   * waits: a snapshot, a scene or floor change and a reopened gate say
   * nothing of what came before them (A6).
   */
  baseline(where: ReadonlyMap<string, string>): void {
    this.#where = new Map(where);
    this.#waiting.clear();
    this.#arm();
  }

  /**
   * Takes where tokens that came into this device's copy stand as said, and
   * forgets those that left it (null) with any move of theirs still waiting:
   * a creature gone under fog or hidden is not named after it left, and one
   * that comes back elsewhere is not said where it was.
   */
  stand(changed: ReadonlyMap<string, string | null>): void {
    for (const [token, where] of changed) {
      this.#waiting.delete(token);
      if (where === null) this.#where.delete(token);
      else this.#where.set(token, where);
    }
    this.#arm();
  }

  /** Sets what may be said. A closed gate drops what waits for it. */
  gate(gate: Gate): void {
    const was = this.#gate;
    this.#gate = gate;
    if (gate !== "all") {
      this.#waiting.clear();
      this.#arm();
    }
    // Words left in a region would be read again by a reader that walks the page once the gate opens.
    if (gate === "none" && was !== "none") for (const channel of ["room", "alert"] as const) for (const fn of this.#listeners[channel]) fn({ n: ++this.#n, text: "" });
  }

  current(): Gate {
    return this.#gate;
  }

  listen(channel: Channel, fn: (said: Said) => void): () => void {
    this.#listeners[channel].add(fn);
    return () => {
      this.#listeners[channel].delete(fn);
    };
  }

  dispose(): void {
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    this.#waiting.clear();
  }

  #allows(item: Item): boolean {
    if (this.#gate === "none") return false;
    return this.#gate === "all" || item.kind !== "move";
  }

  #remember(key: string): void {
    this.#said.add(key);
    if (this.#said.size > KEPT_KEYS) this.#said.delete(this.#said.values().next().value!);
  }

  #arm(): void {
    if (this.#timer !== null) this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    let first = Infinity;
    for (const w of this.#waiting.values()) first = Math.min(first, w.at);
    if (first === Infinity) return;
    this.#timer = this.#clock.setTimeout(() => this.#settled(), Math.max(0, first - this.#clock.now()));
  }

  #settled(): void {
    this.#timer = null;
    const until = this.#clock.now() + TOGETHER_MS;
    const ready: Item[] = [];
    for (const [token, w] of this.#waiting) {
      if (w.at > until) continue;
      this.#waiting.delete(token);
      // Back where it was last said, as a walk that ends where it began, says nothing.
      if (w.item.where !== undefined && this.#where.get(token) === w.item.where) continue;
      if (w.item.where !== undefined) this.#where.set(token, w.item.where);
      ready.push(w.item);
    }
    this.#arm();
    if (ready.length > 0) this.#flush(ready);
  }

  /** One utterance per channel, in a new node each, so words that repeat are said again. */
  #flush(items: readonly Item[]): void {
    const by: Record<Channel, Item[]> = { room: [], tool: [], alert: [] };
    for (const item of items) by[item.channel].push(item);
    for (const channel of ["alert", "room", "tool"] as const) {
      const text = utterance(by[channel]);
      if (text === "") continue;
      const said = { n: ++this.#n, text };
      for (const fn of this.#listeners[channel]) fn(said);
    }
  }
}

/** The words of one flush: lines first and capped, then toasts and tool words, then moves, capped. */
export function utterance(items: readonly Item[]): string {
  const lines = items.filter((i) => i.kind === "line");
  const moves = items.filter((i) => i.kind === "move");
  const rest = items.filter((i) => i.kind !== "line" && i.kind !== "move");
  const words: string[] = [];
  words.push(...lines.slice(0, MAX_LINES).map((i) => i.text));
  if (lines.length > MAX_LINES) words.push(moreLinesText(lines.length - MAX_LINES));
  words.push(...rest.map((i) => i.text));
  if (moves.length > MAX_MOVES) words.push(manyMovesText(moves.length));
  else words.push(...moves.map((i) => i.text));
  return words.filter((w) => w !== "").join(" ");
}

/** The Room's one Announcer (state/scope.ts), so "view as a player" never shares the DM's. */
export const announcerSlot = scopeSlot(
  () => new Announcer(),
  (a) => a.dispose(),
);
