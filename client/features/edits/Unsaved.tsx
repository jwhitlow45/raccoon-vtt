import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { Dialog } from "../../components/Dialog.tsx";
import { Card } from "../../components/Field.tsx";
import { Part, Parts } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { KEPT_DAYS, keyOfEdits, sweepKeptEdits } from "./device.ts";
import { endKept, keptEditsSlot, openKept, reread, unsavedOf, type KeptEdit, type KeptEdits } from "./kept.ts";
import { useEdits } from "./useEdits.ts";
import { Versions, Yours } from "./Versions.tsx";

/** Everything written on this device that the room does not hold, wherever it was typed. */
export function useUnsaved(): { edits: KeptEdit[]; show(): void } {
  const kept = useScoped(keptEditsSlot);
  const edits = useStore(kept.store, (s) => s.edits);
  return useMemo(() => ({ edits: unsavedOf(edits), show: () => kept.store.setState({ open: true }) }), [kept, edits]);
}

/** Storage that is blocked throws where it is named, not where it is read. */
const deviceStorage: NonNullable<KeptEdits["place"]>["storage"] = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

const UNTIL = "save or discard your unsaved writing";

/**
 * Beside the room's page, so it goes on with every panel closed: it takes up
 * what this device kept of the member's writing (kept.ts), follows the
 * member's other windows, and shows the dialog Unsaved writing. A preview
 * saves nothing, so it keeps nothing.
 */
export function UnsavedHost() {
  const { kept, host } = useEdits();
  const preview = usePreview() !== null;
  const roomId = useRoomView((s) => s.roomId);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const snapshots = useRoomView((s) => s.snapshots ?? 0);
  const ended = useRoomView((s) => s.ended ?? null) !== null;
  const key = preview || ended || me === null ? null : keyOfEdits(roomId, me);
  // Both ahead of the one that takes up what is kept, or lets go of the place.
  useEffect(() => sweepKeptEdits(), []);
  useEffect(() => {
    if (ended) endKept(kept, host);
  }, [kept, host, ended]);
  useEffect(() => {
    if (snapshots > 0 || key === null) openKept(kept, host, key === null ? null : { key, storage: deviceStorage });
  }, [kept, host, key, snapshots]);
  useEffect(() => {
    if (key === null) return;
    // A null key is the whole storage cleared.
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) reread(kept);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [kept, key]);
  const { edits } = useUnsaved();
  const { open, durable } = useStore(kept.store);
  useReloadHold(!durable, "typed", UNTIL);
  const shown = open && edits.length > 0 && !ended;
  // The last one settled closes it, and one that comes later does not open it by itself.
  useEffect(() => {
    if (open && !shown) kept.store.setState({ open: false });
  }, [kept, open, shown]);
  if (!shown) return null;
  return (
    <Dialog title="Unsaved writing" phone="sheet" width="md" backClose onClose={() => kept.store.setState({ open: false })}>
      <Parts>
        <Help>{`Kept on this device for ${KEPT_DAYS} days.`}</Help>
        {edits.map((edit) => (
          <Part key={edit.id} title={edit.name}>
            <Versions edit={edit} />
          </Part>
        ))}
      </Parts>
    </Dialog>
  );
}

/** What was written here and never saved, on the page that says this device is out of the room. The device keeps it no longer (kept.ts endKept). */
export function LastWords() {
  const { edits } = useUnsaved();
  if (edits.length === 0) return null;
  return (
    <Card title="Your unsaved writing">
      <p style={{ margin: 0 }}>This device no longer keeps it. It is gone once this page closes.</p>
      {edits.map((edit) => (
        <Part key={edit.id} title={edit.name}>
          <Yours edit={edit} />
        </Part>
      ))}
    </Card>
  );
}
