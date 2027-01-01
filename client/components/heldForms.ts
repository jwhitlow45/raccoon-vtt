import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { joinWords } from "../features/resources/logic.ts";
import { NOT_DM } from "../features/tokens/formStops.ts";
import { heldFormsSlot, type HeldForm, type Stops } from "../lib/drafts.ts";
import { useScoped, useScopedIfAny } from "../state/scope.ts";
import type { ReloadHold } from "../state/types.ts";
import { useRoomStore, useRoomStoreIfAny, useRoomUi } from "../state/view.ts";

const NOTHING = () => {};

/** Why the room stops a form now, or null. Outside a room nothing does. */
export function useStops(stops: Stops): string | null {
  const store = useRoomStoreIfAny();
  const subscribe = useCallback((listener: () => void) => store?.subscribe(listener) ?? NOTHING, [store]);
  const read = () => (store ? stops(store.getState()) : null);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Names what a form holds, null for nothing, so that LostForms tells of it
 * once the right to the form goes. Returns what lets go of it at once, for a
 * press that sends the form and takes its own right away, as a folder's new
 * name takes the old folder.
 */
export function useHeldForm(form: HeldForm | null): () => void {
  const forms = useScopedIfAny(heldFormsSlot);
  const [key] = useState(() => Symbol("form"));
  useLayoutEffect(() => forms?.hold(key, form));
  useLayoutEffect(() => () => forms?.hold(key, null), [forms, key]);
  return useCallback(() => forms?.hold(key, null), [forms, key]);
}

/** Whether a hold of the page's reload is of something typed or picked that the seat may take along. A chat message and another room's link stay. */
const typedHere = (hold: ReloadHold): boolean => hold === "typed" || (typeof hold === "object" && !hold.chat && !hold.place && hold.loses === undefined);

/** What is said of forms lost together. `others` is whether more than these was being typed as the DM seat went, such as in a dialog, whose words nobody has. */
export function lostWords(of: readonly string[], why: string, others = false): string {
  return `Not saved: ${joinWords(others ? [...of, of.length > 0 ? "anything else typed on a DM's page" : "anything typed on a DM's page"] : of)}. ${why}`;
}

/**
 * Tells of every form whose right went while it held something: its creature
 * was given to another player or left the map, the fight ended, the DM seat
 * went. It hears the room itself, since most of these forms leave the page in
 * the very render that would tell of it. Beside the page, once for each Room.
 */
export function LostForms(): null {
  const store = useRoomStore();
  const ui = useRoomUi();
  const forms = useScoped(heldFormsSlot);
  const latest = useRef(ui);
  latest.current = ui;
  useEffect(
    () =>
      store.subscribe((s, was) => {
        const lost = forms.takeStopped(s);
        if (was.you?.role === "dm" && s.you?.role === "player") {
          const of = [...lost.values()].flat();
          const others = latest.current.reloadHolds().filter(typedHere).length > of.length;
          if (of.length > 0 || others) latest.current.notify(lostWords(of, NOT_DM, others));
        } else for (const [why, of] of lost) latest.current.notify(lostWords(of, why));
      }),
    [store, forms],
  );
  return null;
}
