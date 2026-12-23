import { useEffect } from "react";
import { usePreview } from "../features/dm/previewContext.ts";
import { TypedValues, type FieldNode } from "../lib/sheetSwipe.ts";
import { realClock, Timer, type Clock } from "../state/timing.ts";
import { useRoomUi } from "../state/view.ts";

/** How often a field with something typed in it is read again, for one that left the page with no event of its own. */
export const TYPED_CHECK_MS = 2_000;

type TypedRoot = {
  readonly activeElement: unknown;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

/**
 * Tells whether the field with focus holds something typed since it took
 * focus: many fields save as they lose it, so until then only the field has
 * it, and no form reports it. A search counts for nothing, as for a sheet's
 * swipe (lib/sheetSwipe.ts TypedValues), and neither does a field emptied,
 * since the page's notice says that clearing it lets the page reload
 * (UpdateNotice.tsx). Returns what stops it.
 */
export function watchTyped(root: TypedRoot, report: (typed: boolean) => void, clock: Clock = realClock): () => void {
  const values = new TypedValues();
  const again = new Timer(clock);
  const read = () => {
    const active = root.activeElement as FieldNode | null;
    const typed = values.changed(active) && (active?.value ?? active?.textContent ?? "").trim() !== "";
    report(typed);
    if (typed) again.set(TYPED_CHECK_MS, read);
    else again.clear();
  };
  const onFocus = () => {
    values.remember(root.activeElement as FieldNode | null);
    read();
  };
  const onLeave = () => {
    values.left(root.activeElement as FieldNode | null);
    read();
  };
  const listeners = { focusin: onFocus, input: read, focusout: onLeave };
  onFocus();
  for (const [type, listener] of Object.entries(listeners)) root.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of Object.entries(listeners)) root.removeEventListener(type, listener);
    again.clear();
    report(false);
  };
}

/** Holds the page's own reload for an update while the field with focus holds something typed (state/reloadHold.ts). Mounted once by the Room page. */
export function useTypedHold(): void {
  const ui = useRoomUi();
  const preview = usePreview() !== null;
  useEffect(() => {
    if (preview) return;
    const key = Symbol("typed field");
    return watchTyped(document, (typed) => ui.holdReload(key, typed ? "typed" : null));
  }, [ui, preview]);
}
