import { popoverTakesEscape } from "../components/Popover.tsx";
import { isComposing } from "../lib/composing.ts";
import { escapeIsTaken } from "../lib/escapeFirst.ts";

type EscapeKey = Pick<KeyboardEvent, "key" | "defaultPrevented" | "preventDefault"> & Partial<Pick<KeyboardEvent, "isComposing" | "keyCode">>;

/** A popover that will consume Escape owns it before the toast, regardless of listener order, and so does a control with a question of its own to take back. */
export function toastEscape(event: EscapeKey, target: unknown, shrink: () => void): void {
  if (event.key !== "Escape" || event.defaultPrevented || isComposing(event) || popoverTakesEscape(target) || escapeIsTaken(target)) return;
  event.preventDefault();
  shrink();
}

/** Capture runs before the room's Escape listener, while the shared predicate preserves popover ownership. */
export function listenToastEscape(shrink: () => void): () => void {
  const onKey = (event: KeyboardEvent) => toastEscape(event, event.target, shrink);
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
