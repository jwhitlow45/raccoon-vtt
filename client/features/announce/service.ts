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
 *
 * The room's news of one moment is one message (D-261222-747). A polite
 * region is read whole at each change, and a toast comes from an effect
 * just after the lines it belongs with, so words said at once would wipe
 * each other before a screen reader reads them. News therefore waits
 * TOGETHER_MS, and everything that hides it is checked as it is said, not
 * only as it came: the wait must never name what the page no longer shows.
 */

export type Channel = "room" | "tool" | "alert";

/**
 * One thing to say. `key` names the occurrence (line:<id>, move:<token>:<seq>,
 * notice:<card>#<mark>, toast:<id>), so the same occurrence is said once
 * however often it is offered. A move names its token in `settle` and its
 * place in `where`, and waits for the token to stand still. A change of
 * height alone also gives `movedText`, the words that take in the cell, for
 * when it meets a move of the same token still waiting. A line gives
 * `read`, its words as the Log holds them at the moment it is said, or null
 * once the Log no longer does, as when its creature went out of sight. A
 * move gives it too, with the name its token shows at that moment, since
 * the DM may hide a creature's name meanwhile. A note explains a move and
 * comes with it (`follow`), so it is said last.
 */
export type Item = {
  key: string;
  text: string;
  channel: Channel;
  kind: "line" | "move" | "toast" | "tool" | "notice" | "note";
  settle?: string;
  where?: string;
  movedText?: string;
  movedRead?: () => string | null;
  read?: () => string | null;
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
/** How long the room's news waits for more of the same moment: a toast with its HP line, the moves of a group. */
export const TOGETHER_MS = 50;
/**
 * How long said words stay in their region. A reader takes them as they
 * come, and after that they are only a hidden copy to walk into: of a toast
 * that has gone, or a hit its Log no longer shows. A toast's own time.
 */
export const KEPT_MS = 5_000;
/** The most HP or life lines one utterance names before "And 4 more in the Log." */
export const MAX_LINES = 3;
/** The most moves one utterance names before "5 tokens moved." */
export const MAX_MOVES = 3;
/** Occurrence keys remembered, far past what one burst of play brings. */
const KEPT_KEYS = 600;

/** Room news not said yet, and since when it has been ready to say: a move once its token has stood still, anything else as it came. */
type Waiting = { item: Item; ready: number };

export class Announcer {
  readonly #clock: Pick<Clock, "now" | "setTimeout" | "clearTimeout">;
  readonly #listeners: Record<Channel, Set<(said: Said) => void>> = { room: new Set(), tool: new Set(), alert: new Set() };
  readonly #said = new Set<string>();
  /** The last place said for each token, or where it stood at the baseline. */
  #where = new Map<string, string>();
  #waiting = new Map<string, Waiting>();
  /** What explains each token's next move, asked as that move is said. */
  readonly #followers = new Map<string, () => string | null>();
  /** The items of the words now in the room's region, for a region that moved before it held them (again), and to see when the page no longer holds them (#recommit). */
  #last: readonly Item[] = [];
  /** The words in the room's region, "" while it is empty. */
  #held = "";
  #timer: unknown = null;
  /** What empties each region once its words were heard. */
  readonly #emptiers = new Map<Channel, unknown>();
  #gate: Gate = "all";
  #n = 0;

  constructor(clock: Pick<Clock, "now" | "setTimeout" | "clearTimeout"> = realClock) {
    this.#clock = clock;
  }

  /** Says the items: an alert at once, the room's news with the rest of its moment, and a move once its token has settled. */
  say(items: readonly Item[]): void {
    const at = this.#clock.now();
    const now: Item[] = [];
    for (const item of items) {
      if (!this.#allows(item)) continue;
      if (item.kind === "move" && item.settle !== undefined) {
        // A newer place replaces the one still waiting, and the wait starts again.
        this.#waiting.set(item.settle, { item: this.#afterMove(item), ready: at + SETTLE_MS });
        continue;
      }
      if (this.#said.has(item.key)) continue;
      this.#remember(item.key);
      if (item.channel === "room") this.#waiting.set(item.key, { item, ready: at });
      else now.push(item);
    }
    this.#arm();
    for (const channel of ["alert", "tool"] as const) this.#speak(channel, now.filter((i) => i.channel === channel));
  }

  /**
   * Takes where every token stands now as already said, and drops the lines
   * and moves that wait: a snapshot, a scene or floor change and a reopened
   * gate say nothing of what came before them (A6). Words of them already
   * said leave the region too, since nothing checks them against the page
   * any more. A toast stays, since it still shows.
   */
  baseline(where: ReadonlyMap<string, string>): void {
    this.#where = new Map(where);
    this.#keep((item) => item.kind !== "line" && item.kind !== "move");
  }

  /**
   * Takes where tokens that came into this device's copy stand as said, and
   * forgets those that left it (null) with any move of theirs still waiting:
   * a creature gone under fog or hidden is not named after it left, and one
   * that comes back elsewhere is not said where it was.
   */
  stand(changed: ReadonlyMap<string, string | null>): void {
    if (changed.size === 0) return;
    for (const [token, where] of changed) {
      if (where === null) this.#where.delete(token);
      else this.#where.set(token, where);
    }
    this.#keep((item) => item.settle === undefined || !changed.has(item.settle));
  }

  /**
   * Drops the lines the Log no longer holds, at each confirmed update and not
   * only as they are said: a creature that goes and comes back within the
   * wait brings its line back with it, and is not to be named by its old hit.
   * Words already said go with a line that left the Log or reads another way
   * now, as when the DM hides a creature's HP.
   */
  recheck(): void {
    this.#keep((item) => !item.read || item.read() !== null);
  }

  /** Sets what may be said. A closed gate drops what waits for it. */
  gate(gate: Gate): void {
    const was = this.#gate;
    this.#gate = gate;
    if (gate !== "all") this.#keep((item) => this.#allows(item));
    // Words left in a region would be read again by a reader that walks the page once the gate opens.
    if (gate === "none" && was !== "none") for (const channel of ["room", "alert"] as const) this.#empty(channel);
  }

  current(): Gate {
    return this.#gate;
  }

  /** The room's last message as it reads now, for a region that moved before the page held the words: "" once nothing of it may be said. */
  again(): string {
    return utterance(asRead(this.#last));
  }

  /**
   * Takes words the page withdrew out of the region, such as a toast that was
   * answered or dismissed, so they are not there to be read again. News still
   * waiting is said all the same: a toast pushed out by newer ones was news.
   */
  withdraw(keys: ReadonlySet<string>): void {
    this.#last = this.#last.filter((item) => !keys.has(item.key));
    this.#recommit();
  }

  /**
   * Asks `note` for words on the token's next move as that move is said, so
   * the two are one message and neither wipes the other, however long the
   * page takes to draw anything. It is not asked where no move is said, as
   * with Say token moves off. Returns what takes it back.
   */
  follow(token: string, note: () => string | null): () => void {
    this.#followers.set(token, note);
    return () => {
      if (this.#followers.get(token) === note) this.#followers.delete(token);
    };
  }

  /** Whether a move of the token still waits to be said, however late a page that stalled runs its timers. */
  awaits(token: string): boolean {
    return this.#waiting.has(token);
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
    for (const timer of this.#emptiers.values()) this.#clock.clearTimeout(timer);
    this.#emptiers.clear();
    this.#followers.clear();
    this.#waiting.clear();
    this.#last = [];
    this.#held = "";
  }

  /** A height change that meets a waiting move says the move with the new height, or the cell it ended on would never be said. */
  #afterMove(item: Item): Item {
    const { movedText, movedRead, ...rest } = item;
    const before = this.#waiting.get(item.settle!)?.item;
    return movedText !== undefined && before && before.movedText === undefined ? { ...rest, text: movedText, ...(movedRead ? { read: movedRead } : null) } : item;
  }

  /** Drops the room news that may no longer be said, waiting or just said. */
  #keep(may: (item: Item) => boolean): void {
    this.#waiting = new Map([...this.#waiting].filter(([, w]) => may(w.item)));
    this.#last = this.#last.filter(may);
    this.#recommit();
    this.#arm();
  }

  /**
   * Empties the region as soon as its words are not what the page would say
   * of them now: a line, a move or a toast went, or a line reads another
   * way. What is left of the message is not put in their place, since a
   * reader would hear it as news.
   */
  #recommit(): void {
    if (this.#held !== "" && this.again() !== this.#held) this.#empty("room");
  }

  #empty(channel: Channel): void {
    this.#clock.clearTimeout(this.#emptiers.get(channel));
    this.#emptiers.delete(channel);
    if (channel === "room") {
      this.#last = [];
      if (this.#held === "") return;
      this.#held = "";
    }
    for (const fn of this.#listeners[channel]) fn({ n: ++this.#n, text: "" });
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
    for (const w of this.#waiting.values()) first = Math.min(first, w.ready);
    if (first === Infinity) return;
    this.#timer = this.#clock.setTimeout(() => this.#moment(), Math.max(0, first + TOGETHER_MS - this.#clock.now()));
  }

  /** Says all the room news that is ready, TOGETHER_MS after the first of it was. */
  #moment(): void {
    this.#timer = null;
    const now = this.#clock.now();
    const ready: Item[] = [];
    const moved: string[] = [];
    for (const [id, w] of this.#waiting) {
      if (w.ready > now) continue;
      this.#waiting.delete(id);
      const { settle, where } = w.item;
      if (settle !== undefined && where !== undefined) {
        // Back where it was last said, as a walk that ends where it began, says nothing.
        if (this.#where.get(settle) === where) continue;
        this.#where.set(settle, where);
        moved.push(settle);
      }
      ready.push(w.item);
    }
    // After the loop, since a note also shows a toast, whose store update may bring this service more to say.
    for (const token of moved) {
      const text = this.#followers.get(token)?.() ?? null;
      if (text !== null) ready.push({ key: `note:${token}`, text, channel: "room", kind: "note" });
    }
    this.#arm();
    this.#speak("room", ready);
  }

  /** One message, numbered so that words that repeat are said again. */
  #speak(channel: Channel, items: readonly Item[]): void {
    const text = utterance(asRead(items));
    if (text === "") return;
    if (channel === "room") {
      this.#last = items;
      this.#held = text;
    }
    const said = { n: ++this.#n, text };
    for (const fn of this.#listeners[channel]) fn(said);
    if (channel === "tool") return;
    this.#clock.clearTimeout(this.#emptiers.get(channel));
    this.#emptiers.set(channel, this.#clock.setTimeout(() => this.#empty(channel), KEPT_MS));
  }
}

/** The items with their words as they read now, without those that no longer read. */
function asRead(items: readonly Item[]): Item[] {
  return items.flatMap((item) => {
    const text = item.read ? item.read() : item.text;
    return text === null ? [] : [{ ...item, text }];
  });
}

/** The words of one message: lines first and capped, then toasts and tool words, then moves, capped, then what explains them. */
export function utterance(items: readonly Item[]): string {
  const lines = items.filter((i) => i.kind === "line");
  const moves = items.filter((i) => i.kind === "move");
  const notes = items.filter((i) => i.kind === "note");
  const rest = items.filter((i) => i.kind !== "line" && i.kind !== "move" && i.kind !== "note");
  const words: string[] = [];
  words.push(...lines.slice(0, MAX_LINES).map((i) => i.text));
  if (lines.length > MAX_LINES) words.push(moreLinesText(lines.length - MAX_LINES));
  words.push(...rest.map((i) => i.text));
  if (moves.length > MAX_MOVES) words.push(manyMovesText(moves.length));
  else words.push(...moves.map((i) => i.text));
  words.push(...notes.map((i) => i.text));
  return words.filter((w) => w !== "").join(" ");
}

/** The Room's one Announcer (state/scope.ts), so "view as a player" never shares the DM's. */
export const announcerSlot = scopeSlot(
  () => new Announcer(),
  (a) => a.dispose(),
);
