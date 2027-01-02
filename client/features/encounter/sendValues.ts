import type { StoreApi } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, RoomView, ToastAction } from "../../state/types.ts";
import { FIGHT_OVER } from "../tokens/formStops.ts";
import { valuesNotice, valuesOps, valuesStand, type SentValue, type ValuesOp, type ValuesStand } from "./logic.ts";

type Room = Pick<StoreApi<RoomView>, "getState" | "subscribe">;

/** The rows whose initiative an op sets or takes out of the fight: all of them where it ends, none for any other op. */
function rowsOf(op: ClientOp): readonly string[] | "all" {
  if (op.t === "encounter.setValue") return [op.entryId];
  if (op.t === "encounter.setValues") return op.values.map((v) => v.entryId);
  if (op.t === "encounter.remove") return op.entryIds;
  return op.t === "encounter.end" ? "all" : [];
}

/** The numbers an op sets. */
const numbersOf = (op: ClientOp): readonly { entryId: string; value: number | null }[] => (op.t === "encounter.setValue" ? [op] : op.t === "encounter.setValues" ? op.values : []);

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
 * with no rows where there is nothing to say, and with the values of the ops
 * the room took. Returns whether any answer is still to come.
 */
export function sendValues(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ops: readonly ValuesOp[], opts: { oneStep?: boolean; told(stand: ValuesStand | null, taken: readonly SentValue[]): void }): boolean {
  const startSeq = room.getState().view?.encounter?.startSeq;
  const group = opts.oneStep && ops.length > 1 ? { group: actions.newId() } : undefined;
  let newest = 0;
  const heard: SentValue[] = [];
  const later = new Set<string>();
  let ended = false;
  const note = () => {
    for (const { n, first, op } of room.getState().pending) {
      if ((first ?? n) <= newest) continue;
      const rows = rowsOf(op);
      if (rows === "all") ended = true;
      else for (const id of rows) later.add(id);
    }
  };
  let stop = () => {};
  let waits = ops.length;
  const settled = () => {
    if (--waits > 0) return;
    stop();
    const s = room.getState();
    const stand = heard.length > 0 && s.confirmed && s.you?.role === "dm" ? valuesStand(heard, startSeq, s.confirmed.encounter, later) : NOTHING;
    opts.told(stand === null && ended ? NOTHING : stand, heard);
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
 * One whose later Save the room refused replaced nothing, so its notice
 * stands. And it goes by what the room holds for as long as it stands (tell).
 */
export function saveValues(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ui: Pick<RoomUi, "notify" | "dismissToast">, values: readonly SentValue[], names: ReadonlyMap<string, string>): void {
  sendValues(room, actions, valuesOps(values), {
    told: (stand, taken) => {
      if (stand === null) return ui.notify(FIGHT_OVER, "info");
      const rows = new Set(taken.map((v) => v.entryId));
      const { toasts, confirmed } = room.getState();
      const now = new Map(confirmed?.encounter?.entries.map((e) => [e.id, e.value]));
      const off = [...stand.off];
      const called = new Map(names);
      for (const { id, action } of toasts) {
        const offer = action && offers.get(action);
        if (!offer?.off.some((v) => rows.has(v.entryId))) continue;
        ui.dismissToast(id);
        for (const v of offer.off) {
          if (rows.has(v.entryId)) continue;
          off.push(...asNow([v], now));
          called.set(v.entryId, offer.names.get(v.entryId)!);
        }
      }
      tell(room, actions, ui, { ...stand, off }, called);
    },
  });
}

/** These rows at the numbers they have by now, less those that left or are at the one sent. */
function asNow(off: ValuesStand["off"], now: ReadonlyMap<string, number | null>): ValuesStand["off"] {
  return off.flatMap((v) => (now.has(v.entryId) && now.get(v.entryId) !== v.value ? [{ ...v, now: now.get(v.entryId)! }] : []));
}

/**
 * The notice of these rows, which goes by what the room has confirmed for as
 * long as it stands, whoever changed it. A row leaves it as it leaves the
 * fight, has the number sent, or got another from this page in any way, such
 * as its own box or a roll. Another DM's number for it stands there in place
 * of the one before.
 */
function tell(room: Room, actions: Pick<RoomActions, "dispatch" | "newId">, ui: Pick<RoomUi, "notify" | "dismissToast">, { off, left }: ValuesStand, names: ReadonlyMap<string, string>): void {
  const notice = valuesNotice({ off, left }, (id) => names.get(id) ?? "Unknown creature");
  if (!notice) return;
  if (notice.button === undefined) return ui.notify(notice.text, "info");
  const again = off.map(({ entryId, value, now: was }) => ({ entryId, value, was }));
  const action = { label: notice.button, of: JSON.stringify(again), run: () => saveValues(room, actions, ui, again, names) };
  offers.set(action, { off, names });
  ui.notify(notice.text, "info", undefined, action);
  /** What this page's ops that wait for their answer set, by the number each went out under first. */
  let waiting = new Map<number, ReturnType<typeof numbersOf>>();
  /** The rows this page has given another number since. */
  const mine = new Set<string>();
  const look = (s: RoomView) => {
    const toast = s.toasts.find((t) => t.action === action);
    if (!toast) return stop();
    const now = new Map(s.confirmed?.encounter?.entries.map((e) => [e.id, e.value]));
    const waits = new Map(s.pending.map(({ n, first, op }) => [first ?? n, numbersOf(op)] as const));
    // An op that waits no more may have been refused, have expired unsent, or have passed over a row set meanwhile. So the number in the room says whether it landed.
    for (const [first, values] of waiting) if (!waits.has(first)) for (const v of values) if (now.get(v.entryId) === v.value) mine.add(v.entryId);
    waiting = waits;
    const rest = asNow(off.filter((v) => !mine.has(v.entryId)), now);
    if (rest.length === off.length && rest.every((v, i) => v.now === off[i]!.now)) return;
    stop();
    ui.dismissToast(toast.id);
    if (rest.length > 0) tell(room, actions, ui, { off: rest, left }, names);
  };
  const stop = room.subscribe(look);
  look(room.getState());
}
