/** Whether a mouse button, a finger or a pen is down anywhere on the page, for what must not cut a press short, such as the page's own reload. */
export type Presses = {
  /** One is down, or was lifted so lately that what listens for the lift has yet to run. Always false while nobody watches. */
  down(): boolean;
  /** Calls `lifted` each time the last one is lifted. Returns what stops the watch. */
  watch(lifted: () => void): () => void;
};

export function browserPresses(page: () => EventTarget = () => window): Presses {
  /** Each press by its pointer. */
  const presses = new Map<number, { type: string }>();
  return {
    down: () => presses.size > 0,
    watch(lifted) {
      const target = page();
      const down = (ev: Event) => {
        const e = ev as PointerEvent;
        // A first finger's press means none is down before it, so a lift the page never heard ends with the next press.
        if (e.isPrimary) for (const [id, { type }] of presses) if (type === e.pointerType) presses.delete(id);
        presses.set(e.pointerId, { type: e.pointerType });
      };
      const up = (ev: Event) => {
        const { pointerId } = ev as PointerEvent;
        const press = presses.get(pointerId);
        if (!press) return;
        // Once everything that listens for the lift has run: a drop or a click makes its edit there, which then holds by itself.
        setTimeout(() => {
          if (presses.get(pointerId) !== press) return;
          presses.delete(pointerId);
          if (presses.size === 0) lifted();
        }, 0);
      };
      const move = (ev: Event) => {
        // A right click's menu or a select's list can take the lift for itself. The mouse then moves on with no button down.
        if ((ev as PointerEvent).buttons === 0) up(ev);
      };
      const listeners = [["pointerdown", down], ["pointerup", up], ["pointercancel", up], ["pointermove", move]] as const;
      // On the way down, since a control may keep its own events from bubbling.
      for (const [name, listener] of listeners) target.addEventListener(name, listener, { capture: true });
      return () => {
        for (const [name, listener] of listeners) target.removeEventListener(name, listener, { capture: true });
        presses.clear();
      };
    },
  };
}
