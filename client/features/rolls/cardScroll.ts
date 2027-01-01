/*
 * A roll card at a phone's foot never moves under a finger as it changes
 * (heldPlace.ts useHeldPlace): a lasting notice takes room from its top or
 * gives it back, or a creature's rows change over the one being answered.
 * Plain numbers in the card's own px, so the arithmetic runs under
 * node --test.
 */

/** A part of the card, from the top of all it holds. */
export type CardSpan = { top: number; bottom: number };

/** What of the card shows: how far it is scrolled, its height, and what its header covers of its top as it sticks. */
export type CardWindow = { scroll: number; height: number; cover: number };

/** The share of a part that shows, from 0 to 1. */
export function shareShown(part: CardSpan, card: CardWindow): number {
  const top = Math.max(part.top, card.scroll + card.cover);
  const bottom = Math.min(part.bottom, card.scroll + card.height);
  return Math.max(0, bottom - top) / Math.max(1, part.bottom - part.top);
}

/** Which part the player looks at: the one that shows the largest share, the first of equals, or -1 where none shows. */
export function lookedAt(parts: readonly CardSpan[], card: CardWindow): number {
  let found = -1;
  let most = 0;
  parts.forEach((part, i) => {
    const share = shareShown(part, card);
    if (share <= most) return;
    most = share;
    found = i;
  });
  return found;
}

/**
 * Where the card scrolls to so a part stays where it is on the screen. The
 * card's foot stands still, so the part's place is how far its top stands
 * over it: `was` when read, `now` after whatever changed, both in screen px
 * at the interface size `zoom`. Only their difference counts, so nothing
 * rounded adds up over a long card. With no more to scroll back, 0.
 */
export function heldScroll(input: { scroll: number; was: number; now: number; zoom: number }): number {
  return Math.max(0, input.scroll + (input.was - input.now) / input.zoom);
}

/**
 * Where a card too short for all of it opens: its answer, from the roll row
 * down to the total, whole under the header, and where that is taller than
 * the room, its top. With two choices, the lit one stands over the answer,
 * and Roll by itself never says what it rolls. So where that one would be
 * out of sight it shows as well, and the total follows a scroll, as long as
 * Roll (`rolls`, its foot) keeps its place in view.
 */
export function openingScroll(card: CardWindow, answer: CardSpan, lit: CardSpan | null, rolls: number): number {
  const whole = Math.max(0, Math.min(Math.max(card.scroll, answer.bottom - card.height), answer.top - card.cover));
  if (lit === null || lit.top - card.cover >= whole) return whole;
  const withLit = Math.max(0, lit.top - card.cover);
  return rolls <= withLit + card.height ? withLit : whole;
}
