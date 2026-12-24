import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { useDelayed } from "../Loading.tsx";
import { useMeasuring } from "../measuring.ts";

/** Work done sooner than this is told by its result alone. */
const SAID_AFTER_MS = 300;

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
    <span role="status" style={VISUALLY_HIDDEN}>
      {asks || (lasts ? busyWords : "")}
    </span>
  );
}
