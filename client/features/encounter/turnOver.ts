import { useEffect } from "react";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { labelsOf } from "../../state/labels.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomView } from "../../state/types.ts";
import { useRoomStore, useRoomUi, type RoomViewStore } from "../../state/view.ts";
import { linesSince } from "../announce/readers.ts";
import { entryName, ownsEntry } from "./logic.ts";

/*
 * "Morgan's turn is over.", on every device of the player who plays Morgan.
 * End turn leaves the strip by itself when the DM presses Next, so without
 * a word a player goes on waiting to press it.
 *
 * The end of a turn is read from two confirmed encounters, one after the
 * other, and never from a turn line of the log: a turn that passes to a
 * creature the player cannot see sends that player no line. The words are
 * the same whoever pressed and whoever is next, so they tell nothing about
 * either.
 */

/** What the reader needs of the room: what the server is known to hold, never the predicted view. */
export type TurnOverState = Pick<RoomView, "you" | "confirmed" | "snapshots">;

export type TurnOverRead = {
  /** A turn of this player's that ended with the newest `ev`, by its row, and the notice's words. */
  over: { entryId: string; text: string } | null;
  /** The row that acts now in the player's copy. A notice about its turn is no longer true. */
  acting: string | null;
};

type Baseline = {
  confirmed: NonNullable<RoomView["confirmed"]>;
  snapshots: number;
  memberId: string;
  /** The acting row, while the player plays it. */
  own: string | null;
};

export function turnOverText(name: string): string {
  return `${name}'s turn is over.`;
}

/**
 * Whether a Previous took the row's turn back since `was`, which is no end
 * of it. Such a line always reaches the row's own players
 * (shared/project.ts). One `ev` may carry several presses, so the row's
 * newest line decides: a turn begun again after the Previous ends as any
 * other. A turn put back by an Undo or a second Previous in that same `ev`
 * may have no line of its own, and its end is then left unsaid.
 */
function takenBack(was: readonly LogEntry[], now: readonly LogEntry[], entryId: string): boolean {
  const { cursor } = linesSince(null, was);
  const newest = linesSince(cursor, now).fresh.findLast(({ data }) => data?.type === "turn" && data.entryId === entryId)?.data;
  return newest?.type === "turn" && newest.back === true;
}

/**
 * Compares each confirmed state with the one before it. A snapshot, a
 * change of member and a state with nothing confirmed, as every state of
 * "view as a player" is, only start over, so a reload, a reconnect and a
 * turn missed offline say nothing.
 *
 * A row that left the player's copy says nothing either: the copy of a row
 * the DM hid in the middle of its turn, which goes on, is the same as that
 * of one removed whose turn passed to an unseen creature.
 */
export function createTurnOver(): { read(state: TurnOverState): TurnOverRead } {
  let last: Baseline | null = null;
  return {
    read({ you, confirmed, snapshots = 0 }) {
      const was = last;
      if (!confirmed || you?.role !== "player") {
        last = null;
        return { over: null, acting: null };
      }
      const view = confirmed as unknown as RoomState;
      const acting = view.encounter?.activeEntryId ?? null;
      const active = view.encounter?.entries.find((e) => e.id === acting);
      last = { confirmed, snapshots, memberId: you.memberId, own: active && ownsEntry(view, you.memberId, active) ? active.id : null };
      if (was === null || was.snapshots !== snapshots || was.memberId !== you.memberId || was.own === null || was.own === acting) return { over: null, acting };
      const ended = view.encounter?.entries.find((e) => e.id === was.own);
      if (!ended || takenBack(was.confirmed.log, view.log, ended.id)) return { over: null, acting };
      return { over: { entryId: ended.id, text: turnOverText(entryName(view, ended, labelsOf({ view, you }))) }, acting };
    },
  };
}

/**
 * Shows the notice as a toast, and takes it away once its row acts again,
 * as after a quick Previous, so it never stands while it is false. Returns
 * what stops it.
 *
 * It subscribes to the store itself: React may draw two commits as one, and
 * a turn that ended in the first would be missed.
 */
export function watchTurnOver(store: Pick<RoomViewStore, "getState" | "subscribe">, ui: Pick<RoomUi, "notify" | "dismissToast">): () => void {
  const reader = createTurnOver();
  /** The toast that says each row's turn is over, by the row. */
  const said = new Map<string, number>();
  const look = () => {
    const { over, acting } = reader.read(store.getState());
    const stale = acting === null ? undefined : said.get(acting);
    if (acting !== null && stale !== undefined) {
      said.delete(acting);
      ui.dismissToast(stale);
    }
    if (over) {
      ui.notify(over.text, "info");
      const toast = store.getState().toasts.find((t) => t.text === over.text);
      if (toast) said.set(over.entryId, toast.id);
    }
  };
  look();
  return store.subscribe(look);
}

/** Runs the notice for this Room page while `on`: a player's own page, never the DM's "view as a player". */
export function useTurnOver(on: boolean): void {
  const store = useRoomStore();
  const ui = useRoomUi();
  useEffect(() => (on ? watchTurnOver(store, ui) : undefined), [on, store, ui]);
}
