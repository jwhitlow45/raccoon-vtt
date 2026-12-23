import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { heldScroll, lookedAt, shareShown, type CardSpan } from "./cardScroll.ts";

/** What stays put: the element, how far its top stands over the card's foot in screen px, and the foot and the layout it was read with. */
type Held = { el: HTMLElement; above: number; foot: number; layout: unknown };

/** What a finger aims at. */
const CONTROLS = "button, input, select, textarea, a[href], label, [role='button'], [role='radio']";

/**
 * Keeps what the player looks at in a roll card at a phone's foot where it
 * is on the screen while the card changes around it, so a tap on its way
 * never lands on another control, which could roll or fail for a creature
 * with no way back. The browser's own scroll anchoring does not do it: it
 * knows nothing of a card whose top moves, and iOS has none. The card turns
 * it off, so the two never both move it.
 *
 * What is held is the control last touched or given focus, until the player
 * scrolls, and then the field with focus if all of it shows, else the
 * answer that shows most. It is read again where the card's foot or
 * `layout` (the on-screen keyboard's view) changes, since useFieldInView
 * then places the field typed in.
 *
 * `scrolledOn` says whether the player scrolled since the card last came
 * up, and `placed` is for whoever scrolls the card on purpose.
 */
export function useHeldPlace(cardRef: RefObject<HTMLElement | null>, headerRef: RefObject<HTMLElement | null>, input: { on: boolean; sticks: boolean; zoom: number; layout: unknown }): { scrolledOn(): boolean; placed(): void } {
  const { on } = input;
  const now = useRef(input);
  now.current = input;
  const held = useRef<Held | null>(null);
  /** The scroll as last left here. One that differs is the player's, or a field's reveal. */
  const last = useRef(0);
  const scrolled = useRef(false);

  const take = useCallback(
    (touched: HTMLElement | null = null) => {
      const card = cardRef.current;
      held.current = null;
      if (!card || card.offsetHeight === 0) return;
      last.current = card.scrollTop;
      const { span, over, box } = spans(card, now.current.zoom);
      const cover = now.current.sticks && headerRef.current ? headerRef.current.offsetHeight : 0;
      const shows = { scroll: card.scrollTop, height: card.clientHeight, cover };
      const active = document.activeElement;
      const focused = active instanceof HTMLElement && active !== card && card.contains(active) && !headerRef.current?.contains(active) && shareShown(span(active), shows) > 0.99 ? active : null;
      const most = (selector: string) => {
        const parts = [...card.querySelectorAll<HTMLElement>(selector)];
        return parts[lookedAt(parts.map(span), shows)] ?? null;
      };
      const el = touched ?? focused ?? most("[data-answer]") ?? most("[data-roll-answer-row]");
      if (el) held.current = { el, above: over(el), foot: box.bottom, layout: now.current.layout };
    },
    [cardRef, headerRef],
  );

  const hold = useCallback(() => {
    const card = cardRef.current;
    if (!card) return;
    // Folded, the card has no size and loses its scroll: it comes up afresh.
    if (card.offsetHeight === 0) {
      held.current = null;
      last.current = 0;
      scrolled.current = false;
      return;
    }
    const was = held.current;
    if (!was || !card.contains(was.el)) return take();
    const { over, box } = spans(card, now.current.zoom);
    if (was.layout !== now.current.layout || Math.abs(box.bottom - was.foot) > 1) return take();
    // A scroll whose event is still to come. At its end the browser may have cut the scroll itself as the card grew.
    const atEnd = card.scrollTop + card.clientHeight >= card.scrollHeight - 1;
    if (Math.abs(card.scrollTop - last.current) > 1 && !atEnd) {
      scrolled.current = true;
      return take();
    }
    const next = heldScroll({ scroll: card.scrollTop, was: was.above, now: over(was.el), zoom: now.current.zoom });
    if (Math.abs(next - card.scrollTop) >= 0.5) card.scrollTop = next;
    last.current = card.scrollTop;
  }, [cardRef, take]);

  // After every render, and by the observer below for what changes with none of the card's own.
  useLayoutEffect(() => {
    if (on) hold();
  });

  useEffect(() => {
    const card = cardRef.current;
    if (!on || !card) return;
    const onScroll = () => {
      if (Math.abs(card.scrollTop - last.current) <= 1) return;
      scrolled.current = true;
      take();
    };
    const onTouch = (e: Event) => {
      const control = e.target instanceof Element ? e.target.closest<HTMLElement>(CONTROLS) : null;
      if (control && card.contains(control) && !headerRef.current?.contains(control)) take(control);
    };
    const sizes = new ResizeObserver(hold);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(card);
      for (const part of card.children) sizes.observe(part);
    };
    watch();
    // A sent total remounts its creature's rows.
    const parts = new MutationObserver(watch);
    parts.observe(card, { childList: true });
    card.addEventListener("scroll", onScroll, { passive: true });
    card.addEventListener("pointerdown", onTouch, { passive: true });
    card.addEventListener("focusin", onTouch);
    return () => {
      parts.disconnect();
      sizes.disconnect();
      card.removeEventListener("scroll", onScroll);
      card.removeEventListener("pointerdown", onTouch);
      card.removeEventListener("focusin", onTouch);
    };
  }, [on, cardRef, headerRef, hold, take]);

  return { scrolledOn: useCallback(() => scrolled.current, []), placed: take };
}

/** The card's box, how far a part's top stands over its foot on the screen, and where a part stands in all it holds, in its own px. By the boxes drawn: a field's offset is from the nearest positioned box and not from the card. */
function spans(card: HTMLElement, zoom: number): { box: DOMRect; over(el: Element): number; span(el: Element): CardSpan } {
  const box = card.getBoundingClientRect();
  return {
    box,
    over: (el) => box.bottom - el.getBoundingClientRect().top,
    span(el) {
      const r = el.getBoundingClientRect();
      const top = (r.top - box.top) / zoom - card.clientTop + card.scrollTop;
      return { top, bottom: top + r.height / zoom };
    },
  };
}
