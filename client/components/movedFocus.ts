import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Keeps the focus on an arrow that moves its own row. The browser takes the
 * focus from an element that changes its place in the page, and which of the
 * rows between two orders does is React's choice, so an arrow pressed by its
 * key would lose it one time and keep it another. `rows` names the rows in
 * their order. Call what it returns as the arrow is pressed.
 */
export function useMovedFocus(rows: readonly string[]): () => void {
  const pressed = useRef<Element | null>(null);
  const order = rows.join("|");
  useLayoutEffect(() => {
    const el = pressed.current;
    pressed.current = null;
    if (el instanceof HTMLElement && el.isConnected && (document.activeElement === null || document.activeElement === document.body)) el.focus({ preventScroll: true });
  }, [order]);
  return useCallback(() => {
    pressed.current = document.activeElement === document.body ? null : document.activeElement;
  }, []);
}

/**
 * Keeps the focus in a list whose row goes with the button pressed in it,
 * such as its Remove: the same button of the row that took its place gets
 * it, or of the last row, and with none left the first `rest` in the box
 * of the list or around it. Put `list` on the list and call `going` with the row's number as the
 * button is pressed. `button` and `rest` are selectors.
 */
export function useGoneFocus<T extends HTMLElement>(rows: readonly string[], button: string, rest: string): { list: RefObject<T | null>; going(index: number): void } {
  const list = useRef<T | null>(null);
  // The page or dialog around it too, since the list may go with its last row.
  const gone = useRef<{ at: number; around: Element | null } | null>(null);
  const order = rows.join("|");
  useLayoutEffect(() => {
    const pressed = gone.current;
    gone.current = null;
    if (pressed === null || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const left = list.current?.querySelectorAll<HTMLElement>(button) ?? [];
    (left[Math.min(pressed.at, left.length - 1)] ?? list.current?.querySelector<HTMLElement>(rest) ?? pressed.around?.querySelector<HTMLElement>(rest))?.focus({ preventScroll: true });
  }, [order, button, rest]);
  return { list, going: useCallback((at: number) => void (gone.current = { at, around: list.current?.closest("dialog, [data-pane-body]") ?? null }), []) };
}
