import { useMemo } from "react";
import { useStore } from "zustand";
import type { EditRoom } from "#shared/edits.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi } from "../../state/view.ts";
import { draftsEdits, keptEditsSlot, saveEdit, type EditHost, type KeptEdits, type SaveHow, type Written } from "./kept.ts";

/** The edits this Room page keeps, and what they need of it. */
export function useEdits(): { kept: KeptEdits; host: EditHost; save(written: Written, how?: SaveHow): void } {
  const kept = useScoped(keptEditsSlot);
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  return useMemo(() => {
    const host: EditHost = {
      room: {
        getState: () => {
          const { view, toasts, renamedIds, confirmed } = store.getState();
          return { view, toasts, renamedIds, confirmed: (confirmed as unknown as EditRoom | null | undefined) ?? view };
        },
      },
      actions,
      ui,
    };
    return { kept, host, save: (written, how) => saveEdit(kept, host, written, how) };
  }, [kept, store, actions, ui]);
}

/** What became of the saves of an open editor's draft, by the key that lives with the draft. */
export function useDraftsEdits(draft: string): ReturnType<typeof draftsEdits> {
  const kept = useScoped(keptEditsSlot);
  const edits = useStore(kept.store, (s) => s.edits);
  return useMemo(() => draftsEdits(kept, draft), [kept, draft, edits]);
}
