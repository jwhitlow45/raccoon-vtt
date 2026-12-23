import { useStore } from "zustand";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { characterPageSlot, type PanelForm } from "./characterPage.ts";

/** Whether leaving the form would lose something typed. A companion whose Add is on its way has been sent. */
function unsent(form: PanelForm | null): boolean {
  if (form === null || form.kind === "blocks" || form.kept === undefined) return false;
  return !(form.kind === "companion" && form.sending) && JSON.stringify(form.kept.typed) !== form.kept.start;
}

/** Holds the page's own reload, beside the page, for New character and Add a companion: the Characters panel shows the form again as it was left, while the form's own report ends with the panel. */
export function CharacterFormHold(): null {
  const form = useStore(useScoped(characterPageSlot), (s) => s.form);
  // The panel shows a companion's form only while its character is in view.
  const shows = useRoomView((s) => form?.kind !== "companion" || s.view?.characters[form.characterId] !== undefined);
  useReloadHold(shows && unsent(form), "typed", form?.kind === "companion" ? "add or cancel your companion" : "create or cancel your new character");
  return null;
}
