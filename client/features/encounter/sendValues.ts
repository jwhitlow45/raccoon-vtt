import type { StoreApi } from "zustand/vanilla";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, RoomView, ToastAction } from "../../state/types.ts";
import { FIGHT_OVER } from "../tokens/formStops.ts";
import { valuesNotice, valuesOps, valuesStand, type SentValue, type ValuesOp, type ValuesStand } from "./logic.ts";

type Room = Pick<StoreApi<RoomView>, "getState" | "subscribe">;

const NOTHING: ValuesStand = { off: [], left: [] };

/**
 * Sends several initiative values and tells how their rows stand once every
 * op of them is answered (logic.ts valuesStand). The answer names no row it
 * passed over, so the room as it then stands says it. An op the room
 * refused has its own notice and is left out, and so is one too old to send,
 * which the store tells of.
 *
 * Until the answer this page's later changes are noted, since one message or
 * one snapshot may settle both: a number typed again, or gone with a row or
 * the fight this page ended, is no news to who did it. An Undo waits for the
 * answer (state/history.ts), so it is never among them. `told` hears once,
 * with no rows where there is nothing to say. Returns whether any answer is
 * still to come.
 */
export function sendValues(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ops: readonly ValuesOp[], opts: { oneStep?: boolean; told(stand: ValuesStand | null): void }): boolean {
  const startSeq = room.getState().view?.encounter?.startSeq;
  const group = opts.oneStep && ops.length > 1 ? { group: actions.newId() } : undefined;
  let newest = 0;
  const heard: SentValue[] = [];
  const later = new Set<string>();
  let ended = false;
  const note = () => {
    for (const { n, first, op } of room.getState().pending) {
      if ((first ?? n) <= newest) continue;
      if (op.t === "encounter.setValue") later.add(op.entryId);
      else if (op.t === "encounter.setValues") for (const v of op.values) later.add(v.entryId);
      else if (op.t === "encounter.remove") for (const id of op.entryIds) later.add(id);
      else if (op.t === "encounter.end") ended = true;
    }
  };
  let stop = () => {};
  let waits = ops.length;
  const settled = () => {
    if (--waits > 0) return;
    stop();
    const s = room.getState();
    const stand = heard.length > 0 && s.confirmed && s.you?.role === "dm" ? valuesStand(heard, startSeq, s.confirmed.encounter, later) : NOTHING;
    opts.told(stand === null && ended ? NOTHING : stand);
  };
  for (const op of ops) {
    const n = actions.dispatch(op, {
      ...group,
      onAnswer: (answer, _refusal, unknown) => {
        if (answer === "taken" || unknown === "snapshot") heard.push(...op.values);
        settled();
      },
    });
    if (n === null) settled();
    else newest = n;
  }
  if (waits === 0) return false;
  stop = room.subscribe(note);
  return true;
}

/** What each notice's button would send again, so that a later Save of the same rows takes its place. */
const offers = new WeakMap<ToastAction, { off: ValuesStand["off"]; names: ReadonlyMap<string, string> }>();

/**
 * Sends the values the DM typed, and tells in a notice which rows are not at
 * theirs, whose button sends those again over what the notice named. `names`
 * are the rows' as the DM read them.
 *
 * A notice that stands from an earlier Save offers a number this one has
 * replaced, so it goes, and what it offers for other rows joins the new one.
 */
export function saveValues(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ui: Pick<RoomUi, "notify" | "dismissToast">, values: readonly SentValue[], names: ReadonlyMap<string, string>): void {
  const rows = new Set(values.map((v) => v.entryId));
  sendValues(room, actions, valuesOps(values), {
    told: (stand) => {
      if (stand === null) return ui.notify(FIGHT_OVER, "info");
      const { toasts, confirmed } = room.getState();
      const now = new Map(confirmed?.encounter?.entries.map((e) => [e.id, e.value]));
      const off = [...stand.off];
      const called = new Map(names);
      for (const { id, action } of toasts) {
        const offer = action && offers.get(action);
        if (!offer?.off.some((v) => rows.has(v.entryId))) continue;
        ui.dismissToast(id);
        for (const v of offer.off) {
          if (rows.has(v.entryId) || !now.has(v.entryId) || now.get(v.entryId) === v.value) continue;
          off.push({ ...v, now: now.get(v.entryId)! });
          called.set(v.entryId, offer.names.get(v.entryId)!);
        }
      }
      const notice = valuesNotice({ ...stand, off }, (id) => called.get(id) ?? "Unknown creature");
      if (!notice) return;
      if (notice.button === undefined) return ui.notify(notice.text, "info");
      const again = off.map(({ entryId, value, now: was }) => ({ entryId, value, was }));
      const action = { label: notice.button, of: JSON.stringify(again), run: () => saveValues(room, actions, ui, again, called) };
      offers.set(action, { off, names: called });
      ui.notify(notice.text, "info", undefined, action);
    },
  });
}
