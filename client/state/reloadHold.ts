import { useEffect, useState } from "react";
import type { RoomUi } from "./store.ts";
import type { ReloadHold } from "./types.ts";
import { useRoomUiIfAny } from "./view.ts";

/**
 * What this page's own reload for an update waits for besides its unsaved
 * changes (state/socket.ts reloadWaits): something typed or picked that
 * only a later button sends, and an upload under way. A reload would throw
 * it away, at a moment nobody chose (D-261223-150).
 *
 * Each form reports for itself while it is on the page, and its report
 * goes with it: a form that closes, sends or is emptied holds nothing. A
 * draft kept for its closed panel is reported beside the page instead, by
 * a component of its own (features/encounters/kept.ts EncounterHold).
 *
 * `until` is for work that may be out of sight: what the person does with
 * it, for the notice to say (types.ts ReloadHeld). `what` may be
 * such words itself, as one constant, since a new object at each draw
 * would be reported anew.
 */
export function useReloadHold(held: boolean, what: ReloadHold = "typed", until?: string): void {
  const ui = useRoomUiIfAny();
  const [key] = useState(() => Symbol("reload hold"));
  // Apart from the effect that lets go: with nothing held for a moment as an upload turns into something typed, the page would say it reloads, and then not do it.
  useEffect(() => {
    if (ui && held) ui.holdReload(key, until === undefined ? what : { until });
  }, [ui, key, held, what, until]);
  useEffect(() => {
    if (!ui || !held) return;
    return () => ui.holdReload(key, null);
  }, [ui, key, held]);
}

/**
 * Holds the reload for a field whose text only a button sends, while that
 * text differs from `over`, what the field had before anyone typed. The
 * field with focus is watched for all fields at once (pages/typedHold.ts),
 * but such a text stays unsent once the focus is elsewhere. One emptied
 * holds nothing, as the page's notice promises. Null is no field.
 */
export function useTypedText(text: string | null, over: string, until?: string): void {
  const typed = text?.trim() ?? "";
  useReloadHold(typed !== "" && typed !== over.trim(), "typed", until);
}

/** Holds the reload while `held` says so of a store, for work that goes on with its panel closed, such as a queue of uploads. `what` may follow the store too, among constants, so one that turns into another never lets go between the two. */
export function followReloadHold<S>(ui: Pick<RoomUi, "holdReload">, store: { getState(): S; subscribe(listener: () => void): () => void }, held: (s: S) => boolean, what: ReloadHold | ((s: S) => ReloadHold)): () => void {
  const key = Symbol("reload hold");
  let was: ReloadHold | null = null;
  const read = () => {
    const state = store.getState();
    const now = !held(state) ? null : typeof what === "function" ? what(state) : what;
    if (now === was) return;
    was = now;
    ui.holdReload(key, now);
  };
  const unsubscribe = store.subscribe(read);
  read();
  return () => {
    unsubscribe();
    if (was) ui.holdReload(key, null);
    was = null;
  };
}
