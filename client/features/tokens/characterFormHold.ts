import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { useHeldForm, useStops } from "../../components/heldForms.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { characterPageSlot, patchForm, type PanelForm } from "./characterPage.ts";
import { characterFormStops } from "./formStops.ts";

/** Whether leaving the form would lose something typed. A companion whose Add is on its way has been sent. */
function unsent(form: PanelForm | null): boolean {
  if (form === null || form.kind === "blocks" || form.kept === undefined) return false;
  return !(form.kind === "companion" && form.sending) && JSON.stringify(form.kept.typed) !== form.kept.start;
}

const goesOn = () => null;

/**
 * Holds the page's own reload, beside the page, for New character and Add a
 * companion: the Characters panel shows the form again as it was left, while
 * the form's own report ends with the panel. Once the right to the form goes,
 * with its character or the players' leave to make one, it closes. One whose
 * Add was sent stays, as the answer to it is said there.
 */
export function CharacterFormHold(): null {
  const store = useScoped(characterPageSlot);
  const form = useStore(store, (s) => s.form);
  const stops = form === null ? goesOn : characterFormStops(form);
  const stopped = useStops(stops) !== null;
  const whose = useRoomView((s) => (form?.kind === "companion" ? (s.view?.characters[form.characterId]?.name ?? "") : ""));
  const held = !stopped && unsent(form);
  const name = form?.kind === "blocks" ? "" : ((form?.kept?.typed as { name?: string } | undefined)?.name ?? "").trim();
  useHeldForm(held ? { of: form?.kind === "companion" ? `${name || "the companion"} for ${whose}` : name ? `the new character ${name}` : "your new character", stops } : null);
  useReloadHold(held, "typed", form?.kind === "companion" ? "add or cancel your companion" : "create or cancel your new character");
  const id = form?.id ?? null;
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (form?.kind === "companion" && form.sending) sent.current = form.id;
  }, [form]);
  useEffect(() => {
    if (stopped && id !== null && id !== sent.current) patchForm(store, id, () => null);
  }, [store, stopped, id]);
  return null;
}
