import type { CSSProperties } from "react";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { useDelayed } from "../Loading.tsx";
import { useMeasuring } from "../measuring.ts";

/** Work done sooner than this is told by its result alone. */
const SAID_AFTER_MS = 300;

/**
 * Words of a control that only a screen reader gets. They lie at the head of
 * what they are placed by, and not beside their control. A panel's page
 * places nothing, so far down a long one they would reach under the sheet
 * around it, and focus could then scroll the sheet's header away.
 */
export const UNSEEN: CSSProperties = { ...VISUALLY_HIDDEN, top: 0, left: 0 };

/**
 * What a screen reader hears of a control and nobody sees: a question as it
 * is put, or the work it has under way ("Saving") once that has lasted a
 * moment, so a quick save says nothing. It stands there from the start,
 * empty, since a live region that comes with its words is often not read. A
 * copy of a control drawn only to be measured says nothing.
 */
export function Said(props: { asks?: string; busy?: boolean; busyWords?: string }) {
  const { asks, busy, busyWords } = props;
  const measuring = useMeasuring();
  const lasts = useDelayed(busy === true, SAID_AFTER_MS);
  if (measuring || (asks === undefined && busyWords === undefined)) return null;
  return (
    <span role="status" style={UNSEEN}>
      {asks || (lasts ? busyWords : "")}
    </span>
  );
}
