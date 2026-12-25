import { useMemo } from "react";
import type { EditRoom } from "#shared/edits.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi } from "../../state/view.ts";
import { keptEditsSlot, saveEdit, type EditHost, type KeptEdit, type KeptEdits, type OnSaveEnd } from "./kept.ts";

/** The edits this Room page keeps, and what they need of it. */
export function useEdits(): { kept: KeptEdits; host: EditHost; save(edit: Pick<KeptEdit, "name" | "target" | "parts" | "seen">, onEnd?: OnSaveEnd, shows?: () => boolean): void } {
  const kept = useScoped(keptEditsSlot);
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  return useMemo(() => {
    const host: EditHost = {
      room: {
        getState: () => {
          const { view, toasts, confirmed } = store.getState();
          return { view, toasts, confirmed: (confirmed as unknown as EditRoom | null | undefined) ?? view };
        },
      },
      actions,
      ui,
    };
    return { kept, host, save: (edit, onEnd, shows) => saveEdit(kept, host, edit, onEnd, shows) };
  }, [kept, store, actions, ui]);
}
