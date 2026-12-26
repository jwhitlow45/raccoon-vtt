import { useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { Dialog } from "../../components/Dialog.tsx";
import { Card } from "../../components/Field.tsx";
import { Part, Parts } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { useCloseAsks } from "../../lib/useCloseAsks.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomStore, useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { KEPT_DAYS, placeOfEdits, sweepKeptEdits, type DeviceStorage } from "./device.ts";
import { askWho, endKept, hear, heardRoom, keptEditsSlot, look, openKept, type KeptEdit, type WindowMessage } from "./kept.ts";
import { useEdits } from "./useEdits.ts";
import { Versions, Yours } from "./Versions.tsx";

/** Everything written here that waits for its writer, wherever it was typed, and what is on its way with no copy on the device. */
export function useUnsaved(): { edits: KeptEdit[]; show(): void } {
  const kept = useScoped(keptEditsSlot);
  const { edits, loose } = useStore(kept.store);
  return useMemo(() => ({ edits: edits.filter((e) => e.sent === null || loose.has(e.id)), show: () => kept.store.setState({ open: true }) }), [kept, edits, loose]);
}

/** Storage that is blocked throws where it is named, not where it is read. */
const deviceStorage: DeviceStorage = {
  get length() {
    return localStorage.length;
  },
  key: (i) => localStorage.key(i),
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
};

const UNTIL = "save or discard your unsaved writing";

/**
 * Beside the room's page, so it goes on with every panel closed: it takes up
 * what this device kept of the member's writing (kept.ts), follows the
 * member's other windows and the room, and shows the dialog Unsaved writing.
 * A preview saves nothing, so it keeps nothing.
 */
export function UnsavedHost() {
  const { kept, host } = useEdits();
  const preview = usePreview() !== null;
  const roomId = useRoomView((s) => s.roomId);
  const me = useRoomView((s) => s.you?.memberId ?? null);
  const snapshots = useRoomView((s) => s.snapshots ?? 0);
  const ended = useRoomView((s) => s.ended ?? null) !== null;
  const prefix = preview || ended || me === null ? null : placeOfEdits(roomId, me);
  const store = useRoomStore();
  const windows = useRef<BroadcastChannel | null>(null);
  // Both ahead of the one that takes up what is kept, or lets go of the place.
  useEffect(() => sweepKeptEdits(), []);
  useEffect(() => {
    if (ended) endKept(kept, host);
  }, [kept, host, ended]);
  useEffect(() => {
    if (prefix === null) return;
    // In a browser without it no window ever answers, and what each has on its way asks in the others too.
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(prefix);
    windows.current = channel;
    channel?.addEventListener("message", (e: MessageEvent<WindowMessage>) => hear(kept, host, e.data));
    // A null key is the whole storage cleared.
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith(prefix)) look(kept, host);
    };
    // A window that slept missed both, and one beside it may be closed by now.
    const onShown = () => {
      if (document.visibilityState !== "visible") return;
      look(kept, host);
      askWho(kept, host);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onShown);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      channel?.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onShown);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [kept, host, prefix]);
  useEffect(() => {
    if (snapshots > 0 || prefix === null) openKept(kept, host, prefix === null ? null : { prefix, storage: deviceStorage, post: (message) => windows.current?.postMessage(message) });
  }, [kept, host, prefix, snapshots]);
  useEffect(() => store.subscribe((now, was) => heardRoom(kept, host, now, was)), [kept, host, store]);
  const { edits } = useUnsaved();
  const { open, loose } = useStore(kept.store);
  // One on its way holds it as every unanswered change does (state/socket.ts reloadWaits), and nobody can settle it yet.
  useReloadHold(edits.some((e) => e.sent === null && loose.has(e.id)), "typed", UNTIL);
  useCloseAsks(loose.size > 0);
  const shown = open && edits.length > 0 && !ended;
  // The last one settled closes it, and one that comes later does not open it by itself.
  useEffect(() => {
    if (open && !shown) kept.store.setState({ open: false });
  }, [kept, open, shown]);
  if (!shown) return null;
  return (
    <Dialog title="Unsaved writing" phone="sheet" width="md" backClose onClose={() => kept.store.setState({ open: false })}>
      <Parts>
        {edits.some((edit) => !loose.has(edit.id)) ? <Help>{`Kept on this device for ${KEPT_DAYS} days.`}</Help> : null}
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
