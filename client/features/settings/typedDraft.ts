import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { useReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";

/**
 * What is typed on Room settings' page and not saved yet, by its setting,
 * and null for a field that shows the room's own value. Kept for the Room
 * page rather than in the panel, since Back, another tab and a phone's sheet
 * closed all take the page away, and only its Save sends the text.
 */
export type TypedSettings = { name: string | null; feetPerCell: string | null };

const NOTHING: TypedSettings = { name: null, feetPerCell: null };

export const typedSettingsSlot = scopeSlot(() => createStore<TypedSettings>(() => NOTHING));

/** One typed setting's field over `current`, the room's value, which it follows until something else is typed. */
export function useTypedSetting(key: keyof TypedSettings, current: string): { text: string; dirty: boolean; type(text: string): void; saved(): void } {
  const store = useScoped(typedSettingsSlot);
  const text = useStore(store, (s) => s[key]) ?? current;
  // An emptied field is no setting to come back to. It shows the room's value again.
  useEffect(
    () => () => {
      if (store.getState()[key]?.trim() === "") store.setState({ [key]: null });
    },
    [store, key],
  );
  return {
    text,
    dirty: text.trim() !== current,
    type: (typed) => store.setState({ [key]: typed === current ? null : typed }),
    saved: () => store.setState({ [key]: null }),
  };
}

/** What the page's own reload waits for while the page keeps something typed. */
export const TYPED_SETTINGS_UNTIL = "save what you typed in Room settings";

/** Holds the reload for what Room settings keeps, beside the page, and lets it go once a DM is made a player. */
export function TypedSettingsHold(): null {
  const store = useScoped(typedSettingsSlot);
  const typed = useStore(store);
  const role = useRoomView((s) => s.you?.role);
  const name = useRoomView((s) => s.view?.meta.name);
  const feet = useRoomView((s) => s.view?.meta.settings.feetPerCell);
  useEffect(() => {
    if (role === "player") store.setState(NOTHING);
  }, [role, store]);
  const differs = (text: string | null, from: string) => text !== null && text.trim() !== "" && text.trim() !== from;
  useReloadHold(role === "dm" && (differs(typed.name, name ?? "") || differs(typed.feetPerCell, String(feet))), "typed", TYPED_SETTINGS_UNTIL);
  return null;
}
