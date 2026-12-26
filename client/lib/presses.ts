/** Whether a mouse button, a finger or a pen is down anywhere on the page, for what must not cut a press short, such as the page's own reload. */
export type Presses = {
  /** One is down, or was lifted so lately that what listens for the lift has yet to run. Always false while nobody watches. */
  down(): boolean;
  /** Calls `lifted` each time the last one ends. Returns what stops the watch. */
  watch(lifted: () => void): () => void;
};

export function browserPresses(page: () => EventTarget = () => window): Presses {
  /** Each press by its pointer. A press that goes on gets an object anew, so an end told just before it ends nothing. */
  const presses = new Map<number, { type: string }>();
  return {
    down: () => presses.size > 0,
    watch(lifted) {
      const target = page();
      const press = (ev: Event) => {
        const e = ev as PointerEvent;
        presses.set(e.pointerId, { type: e.pointerType });
      };
      const down = (ev: Event) => {
        const e = ev as PointerEvent;
        // A first finger's press means none is down before it, so a lift the page never heard ends with the next press.
        if (e.isPrimary) for (const [id, { type }] of presses) if (type === e.pointerType) presses.delete(id);
        press(e);
      };
      const end = (pointerId: number) => {
        const ending = presses.get(pointerId);
        if (!ending) return;
        // Once everything that listens for the lift has run: a drop or a click makes its edit there, which then holds by itself.
        setTimeout(() => {
          if (presses.get(pointerId) !== ending) return;
          presses.delete(pointerId);
          if (presses.size === 0) lifted();
        }, 0);
      };
      const up = (ev: Event) => end((ev as PointerEvent).pointerId);
      const move = (ev: Event) => {
        // A right click's menu or a select's list can take the lift for itself. The mouse then moves on with no button down.
        // One that moves on with a button down is a press, also where the window lost the focus under it.
        if ((ev as PointerEvent).buttons === 0) up(ev);
        else press(ev);
      };
      // A lift in another window or app is never heard here, and whoever comes back by keyboard moves no mouse.
      const away = () => {
        for (const id of presses.keys()) end(id);
      };
      const listeners = [
        ["pointerdown", down],
        ["pointerup", up],
        ["pointercancel", up],
        // The last word of a finger on a button that turns off under it, whose lift iPhone Safari never tells (lib/holdRepeat.ts).
        ["lostpointercapture", up],
        // Right behind it where another part of the page takes the pointer over, and the press goes on.
        ["gotpointercapture", press],
        ["pointermove", move],
        ["visibilitychange", away],
      ] as const;
      // On the way down, since a control may keep its own events from bubbling.
      for (const [name, listener] of listeners) target.addEventListener(name, listener, { capture: true });
      // Not on the way down, where every field that loses the focus would tell it too.
      target.addEventListener("blur", away);
      return () => {
        for (const [name, listener] of listeners) target.removeEventListener(name, listener, { capture: true });
        target.removeEventListener("blur", away);
        presses.clear();
      };
    },
  };
}
