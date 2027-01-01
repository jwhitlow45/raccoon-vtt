import { useStore } from "zustand";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { useModule } from "../modules/Gate.tsx";
import { accessOf, drawSlot, hasText } from "./store.ts";

/** What the page's own reload waits for while the Draw tool keeps words nobody has added to the map. */
export const TEXT_UNTIL = "add or cancel the text you typed in Draw";

/** Holds the reload for them, beside the page, as the tool may be put down meanwhile. Not while nobody could add or cancel them, with drawing turned off or Draw hidden in Features. */
export function DrawTextHold(): null {
  const shown = useModule("draw");
  const access = useRoomView(accessOf);
  const waits = useStore(useScoped(drawSlot).store, hasText);
  useReloadHold(shown && access === "draw" && waits, "typed", TEXT_UNTIL);
  return null;
}
