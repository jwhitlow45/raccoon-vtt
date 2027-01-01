import { useEffect, useRef, type RefObject } from "react";
import { isComposing } from "../../lib/composing.ts";
import { paneEscape } from "./labelEdit.ts";

/**
 * Escape closes a map pane (labelEdit.ts paneEscape), wherever the focus is.
 * The room's own Escape handler runs first, since it listened first, and
 * marks an Escape it used, so one press closes one thing.
 */
export function usePaneEscape(paneRef: RefObject<HTMLElement | null>, close: () => void, open = true): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const editing = target !== null && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      const escape = paneEscape({
        key: e.key,
        handled: e.defaultPrevented,
        dialogOpen: document.querySelector('[aria-modal="true"]') !== null,
        editingElsewhere: editing && !paneRef.current?.contains(target),
        composing: isComposing(e),
      });
      if (!escape) return;
      e.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paneRef, open]);
}
