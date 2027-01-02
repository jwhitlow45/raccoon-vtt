import type { StoreApi } from "zustand/vanilla";
import { labelsOf } from "../../state/labels.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";
import { FIGHT_OVER } from "../tokens/formStops.ts";
import { entryName, valuesNotice, valuesOps, valuesStand, type SentValue, type ValuesOp, type ValuesStand } from "./logic.ts";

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
 * with no rows where there is nothing to say.
 */
export function sendValues(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ops: readonly ValuesOp[], opts: { oneStep?: boolean; told(stand: ValuesStand | null): void }): number[] {
  const startSeq = room.getState().view?.encounter?.startSeq;
  const group = opts.oneStep && ops.length > 1 ? { group: actions.newId() } : undefined;
  const sent: number[] = [];
  const heard: SentValue[] = [];
  const later = new Set<string>();
  let ended = false;
  const note = () => {
    for (const { n, first, op } of room.getState().pending) {
      if ((first ?? n) <= sent.at(-1)!) continue;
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
    else sent.push(n);
  }
  if (waits > 0) stop = room.subscribe(note);
  return sent;
}

/** Sends the values the DM typed, and tells in a notice which rows are not at theirs, whose button sends those again over what the notice named. */
export function saveValues(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ui: Pick<RoomUi, "notify">, values: readonly SentValue[], names: ReadonlyMap<string, string>): void {
  sendValues(room, actions, valuesOps(values), {
    told: (stand) => {
      const s = room.getState();
      const entries = new Map(s.view?.encounter?.entries.map((e) => [e.id, e]));
      // A row that left the fight is named as it was when its value was typed.
      const name = (id: string) => (s.view && entries.has(id) ? entryName(s.view, entries.get(id)!, labelsOf(s)) : (names.get(id) ?? "Unknown creature"));
      const notice = stand ? valuesNotice(stand, name) : { text: FIGHT_OVER };
      if (!notice) return;
      const again = (stand?.off ?? []).map(({ entryId, value, now }) => ({ entryId, value, was: now }));
      ui.notify(notice.text, "info", undefined, notice.button === undefined ? undefined : { label: notice.button, run: () => saveValues(room, actions, ui, again, new Map(again.map((v) => [v.entryId, name(v.entryId)]))) });
    },
  });
}
