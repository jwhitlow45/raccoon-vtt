import { useEffect, useMemo } from "react";
import { turnSeenLink } from "../../state/socket.ts";
import { useRoomStore, useRoomView } from "../../state/view.ts";
import { useRowFacts, useSortedEntries } from "../encounter/hooks.ts";
import { turnAlert, turnMark, turnStatus, type TurnMark } from "../encounter/logic.ts";
import { readServerAlerts } from "./server.ts";
import { syncTurnAlerts } from "./status.ts";
import type { RoomPage } from "./subscription.ts";

/** The turn a page names in its turnSeen: the round and the acting row, the mark the server keys its seen state by (D-261128-278). */
export type SeenTurn = { round: number; entry: string };

/**
 * What a page tells the server of its own turns
 * (docs/design/design-v1-turn-alerts.md 4.5 step 4, D-261128-274), and
 * when it closes its room's notification. Plain, so the unit test drives it.
 *
 * It sends turnSeen each time its own turn notice fires while the page is
 * visible, by the strip's own rule (features/encounter/logic.ts turnAlert),
 * when the page becomes visible during that turn, and when a socket comes
 * to send while the page is visible during it. It forgets what it
 * sent whenever the mark changes, so Next, Next and Previous back to the
 * player send it twice, as the server starts a new turn each time.
 */
export class TurnSeenPage {
  #prev: TurnMark | null = null;
  #turn: SeenTurn | null = null;
  #sentFor: string | null = null;
  readonly #deps: { send(turn: SeenTurn): boolean; visible(): boolean; close(): void };

  constructor(deps: { send(turn: SeenTurn): boolean; visible(): boolean; close(): void }) {
    this.#deps = deps;
  }

  /** Each change of the mark once the room's state has loaded, with the turn it names while it is the player's. */
  mark(mark: TurnMark, turn: SeenTurn | null): void {
    const prev = this.#prev;
    const notice = turnAlert(prev, mark);
    if (prev?.key !== mark.key) this.#sentFor = null;
    this.#prev = mark;
    this.#turn = mark.status === "yours" ? turn : null;
    if (notice && this.#deps.visible()) this.#send();
    // The turn left the player, so the lock screen's "Your turn" is stale (D-261128-237).
    if (prev?.status === "yours" && mark.status !== "yours") this.#deps.close();
  }

  /** The page became visible: its notification goes, and a turn of its own it has not yet named is named. */
  shown(): void {
    this.#deps.close();
    if (this.#turn && this.#sentFor !== this.#prev?.key) this.#send();
  }

  /**
   * A socket came to send: a turn of its own the visible page has not yet
   * named is named, since its notice may have fired while the socket's
   * config read was out and its turnSeen was dropped (TURNALERTB-OPUS-05).
   */
  sendable(): void {
    if (this.#turn && this.#sentFor !== this.#prev?.key && this.#deps.visible()) this.#send();
  }

  #send(): void {
    const turn = this.#turn;
    // A send the socket dropped is not remembered, so the page's next showing names the turn again.
    if (turn && this.#deps.send(turn)) this.#sentFor = this.#prev?.key ?? null;
  }
}

/** The worker's word that it showed this room's alert (public/sw.js). */
export function isShownMessage(data: unknown, roomId: string): boolean {
  return typeof data === "object" && data !== null && (data as { t?: unknown }).t === "turnAlertShown" && (data as { room?: unknown }).room === roomId;
}

const visible = () => typeof document !== "undefined" && document.visibilityState === "visible";

/** What a room page's guard reads the page's visibility from, so the unit test can drive it. */
export type PageVisibility = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

/**
 * The guard a room open's sync carries (subscription.ts RoomPage): an Open
 * that waits for the store is written only while this page still shows the
 * room, and once the page is visible, so a page the person has gone from
 * never lists the room after another tab's Leave. `close` is the sync
 * effect's cleanup, on unmount or a change of room. Closed, the page is no
 * longer shown, and `visible` never resolves, so a waiting Open is dropped
 * and leaves no listener behind.
 */
export function roomPageGuard(doc: PageVisibility): RoomPage & { close(): void } {
  let open = true;
  const waiting = new Set<() => void>();
  return {
    shown: () => open,
    visible: () => {
      if (!open) return new Promise<void>(() => {});
      if (doc.visibilityState === "visible") return Promise.resolve();
      return new Promise<void>((resolve) => {
        const onChange = () => {
          if (doc.visibilityState !== "visible") return;
          stop();
          resolve();
        };
        const stop = () => {
          doc.removeEventListener("visibilitychange", onChange);
          waiting.delete(stop);
        };
        waiting.add(stop);
        doc.addEventListener("visibilitychange", onChange);
      });
    },
    close: () => {
      open = false;
      for (const stop of [...waiting]) stop();
    },
  };
}

/** Closes the room's turn alert, which the worker tags by room. Each API is looked for first. */
async function closeRoomAlerts(roomId: string): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    for (const alert of (await reg?.getNotifications({ tag: `turn:${roomId}` })) ?? []) alert.close();
  } catch {
    // Nothing to close.
  }
}

/**
 * Turn alerts' part of a player's own room page (docs/design/design-v1-turn-alerts.md
 * 4.9), mounted by pages/Room.tsx, never on a table display or in a DM's
 * view as a player: the room open's sync, each socket's config read for
 * turnSeen (4.1), turnSeen itself, and closing the room's notification
 * when the page shows, when the turn leaves the player, and when the
 * worker says it showed one while the page is visible. It runs whatever
 * this device's switch says, since a visible page mutes every device of
 * its member (D-261128-223).
 */
export function useTurnAlerts(enabled: boolean): void {
  const store = useRoomStore();
  const roomId = useRoomView((s) => s.roomId);
  const entries = useSortedEntries();
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const facts = useRowFacts();
  const loaded = useRoomView((s) => s.view !== null);

  useEffect(() => {
    if (!enabled) return;
    const guard = roomPageGuard(document);
    void syncTurnAlerts(roomId, guard);
    return guard.close;
  }, [enabled, roomId]);

  const page = useMemo(
    () =>
      new TurnSeenPage({
        send: (turn) => turnSeenLink(store)?.send(turn) ?? false,
        visible,
        close: () => void closeRoomAlerts(roomId),
      }),
    [store, roomId],
  );

  useEffect(() => {
    if (!enabled) return;
    return turnSeenLink(store)?.gate(
      () => readServerAlerts().then((alerts) => alerts.kind === "on"),
      () => page.sendable(),
    );
  }, [enabled, store, page]);

  const mark = useMemo(() => {
    const status = enabled && encounter ? turnStatus({ entries, activeEntryId: encounter.activeEntryId, mine: facts.mine }) : "none";
    return turnMark(encounter, status);
  }, [enabled, encounter, entries, facts]);
  const round = encounter?.round ?? null;
  const entry = encounter?.activeEntryId ?? null;

  useEffect(() => {
    // Until the snapshot comes there is no fight to know of, as the strip's notice waits (InitiativeStrip.tsx useTurnNotice).
    if (!enabled || !loaded) return;
    page.mark(mark, round !== null && entry !== null ? { round, entry } : null);
  }, [enabled, loaded, page, mark, round, entry]);

  useEffect(() => {
    if (!enabled) return;
    const onVisibility = () => {
      if (visible()) page.shown();
    };
    document.addEventListener("visibilitychange", onVisibility);
    // Opening the room is the page showing.
    if (visible()) void closeRoomAlerts(roomId);
    const workers = typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
    const onMessage = (event: MessageEvent) => {
      if (isShownMessage(event.data, roomId) && visible()) void closeRoomAlerts(roomId);
    };
    workers?.addEventListener("message", onMessage);
    // A page the worker does not control hears its posts once it starts its queue, which a listener added this way does not do by itself.
    workers?.startMessages();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      workers?.removeEventListener("message", onMessage);
    };
  }, [enabled, page, roomId]);
}
