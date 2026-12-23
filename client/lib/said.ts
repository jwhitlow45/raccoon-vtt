import { useEffect, useState } from "react";

/**
 * Words a hidden live region speaks once, such as what a press just did.
 * A region that kept them would read them again to anyone who moves
 * through the page later, long after the press, so they go SAID_MS after
 * they were set. A reader queues the words as they appear, so emptying the
 * region cuts nothing off. A region that describes how things stand, such
 * as a connection, keeps its words and has no use for this.
 */

/**
 * How long words that say what just happened stay before they go, in such a
 * region or as a receipt in a line that then says what comes next. Long
 * enough to read twice, short enough that nobody takes it for how things
 * stand later.
 */
export const SAID_MS = 10_000;

/**
 * SAID_MS, or the page's `rvttSaidMs` where a run sets it: a test hook, so
 * an e2e run need not wait ten seconds, or can hold a receipt still to
 * measure it. Nothing in the app sets it.
 */
export function saidMs(): number {
  const hook = (globalThis as { rvttSaidMs?: unknown }).rvttSaidMs;
  return typeof hook === "number" && hook >= 0 ? hook : SAID_MS;
}

/** What the region holds. `key` keys the node with the words: a new one says repeated words again, and emptying keeps it. */
export type Said = { readonly key: number; readonly text: string };

/** One region's words and the timer that empties it. Free of React, so its clock is tested. */
export class SaidWords {
  readonly #set: (said: Said) => void;
  #key = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(set: (said: Said) => void) {
    this.#set = set;
  }

  say(text: string): void {
    clearTimeout(this.#timer);
    const key = ++this.#key;
    this.#set({ key, text });
    this.#timer = setTimeout(() => this.#set({ key, text: "" }), saidMs());
  }

  stop(): void {
    clearTimeout(this.#timer);
  }
}

/** The words for a component's own region, `<div role="status"><span key={said.key}>{said.text}</span></div>`, and the way to say new ones. */
export function useSaid(): [Said, (text: string) => void] {
  const [said, setSaid] = useState<Said>({ key: 0, text: "" });
  const [words] = useState(() => new SaidWords(setSaid));
  useEffect(() => () => words.stop(), [words]);
  const [say] = useState(() => (text: string) => words.say(text));
  return [said, say];
}
