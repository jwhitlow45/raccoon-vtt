import { useCallback, useLayoutEffect, useRef } from "react";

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
