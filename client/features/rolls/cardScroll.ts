/*
 * What a player reads or types in stays in view as a roll card at a phone's
 * foot changes under them (PlayerRolls.tsx RollCard): a lasting notice takes
 * room from it, or a creature's rows change. Plain numbers in the card's own px, so the arithmetic runs
 * under node --test.
 */

/** A part of the card, from the top of all it holds. */
export type CardSpan = { top: number; bottom: number };

export type CardView = {
  /** How far the card is scrolled. */
  scroll: number;
  /** The height it showed before the notice came, and the one it shows now. Its foot stays, so its last lines are the ones lost. */
  was: number;
  now: number;
  /** What its header covers of its top as it sticks. */
  cover: number;
  /** The answers still open, in the card's order. */
  answers: readonly CardSpan[];
  /** The field with focus, and which answer holds it. */
  focused: { answer: number; field: CardSpan } | null;
};

/**
 * Where the card scrolls to as its height changes: only ever down, by what
 * keeps the lines that showed of one answer in view. That is the answer
 * with focus if any of it showed, else the one that showed the largest
 * share, the first of equals, so a card scrolled on to its third creature
 * stays there. An answer taller than the room keeps its top, where Roll is,
 * unless its field with focus is further down.
 */
export function keepAnswer(view: CardView): number {
  const { scroll, was, now, cover, answers, focused } = view;
  if (now >= was) return scroll;
  const top = scroll + cover;
  const foot = scroll + was;
  const shown = (s: CardSpan) => Math.max(0, Math.min(s.bottom, foot) - Math.max(s.top, top)) / Math.max(1, s.bottom - s.top);
  let kept: CardSpan | null = null;
  let most = 0;
  for (const answer of answers) {
    if (shown(answer) <= most) continue;
    most = shown(answer);
    kept = answer;
  }
  const held = focused ? answers[focused.answer] : undefined;
  if (focused && held && shown(focused.field) > 0) kept = held.bottom - held.top > now - cover ? focused.field : held;
  if (!kept) return scroll;
  const down = Math.min(kept.bottom, foot) - now;
  // A top already under the header is given up already, so only one that showed holds the scroll back.
  return Math.max(scroll, kept.top >= top ? Math.min(down, kept.top - cover) : down);
}

/**
 * Whether the player went on from the first open answer: focus is in a
 * later one (`focused` counts from 0, and is -1 with none), or the first is
 * scrolled away under the header. The card then never scrolls itself back
 * to the first, where a tap meant for a later creature would roll for it.
 */
export function wentOn(view: { first: CardSpan; answers: number; focused: number; scroll: number; cover: number }): boolean {
  return view.focused > 0 || (view.answers > 1 && view.first.bottom <= view.scroll + view.cover);
}
