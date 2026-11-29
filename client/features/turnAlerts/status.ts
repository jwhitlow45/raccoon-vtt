import { useSyncExternalStore } from "react";
import { turnAlerts } from "./browser.ts";
import type { StoreStatus } from "./store.ts";
import type { LeaveOutcome, Outcome, Role, RoomPage, TurnAlerts } from "./subscription.ts";
import { browserSupport, type TurnAlertSupport } from "./support.ts";
import { TURN_ALERTS_ANNOUNCE, TURN_ALERTS_FAILURE_WORDS, type TurnAlertsFailure } from "./words.ts";

/*
 * What the Turn alerts group shows besides the switch's own state
 * (docs/design/design-v1-turn-alerts.md 1 and 6): whether turning on is
 * under way, the last refusal or stop, and what the polite live region
 * says. One store for the page, since a room open's sync can stop alerts
 * while This device is closed, and the group says so when it opens.
 */

export type TurnAlertsStatus = {
  /** Turning on is under way: the switch takes no second tap. */
  busy: boolean;
  /** The line under the switch in the warning color, until the next tap. */
  failure: TurnAlertsFailure | null;
  /** The live region's words, numbered so the same words twice are said twice. */
  said: { text: string; n: number } | null;
  /** What the browser allows, read again after each tap and as the page shows. */
  support: TurnAlertSupport;
  /** The store the switch's choice is kept in (store.ts), as the page's one controller reports it. */
  storage: StoreStatus;
  /** A Leave room or Forget not done yet, for Home to say while it lasts (pages/Home.tsx). */
  leavePending: boolean;
};

const START: TurnAlertsStatus = { busy: false, failure: null, said: null, support: "none", storage: "loading", leavePending: false };

const listeners = new Set<() => void>();
let status: TurnAlertsStatus = START;
let supportRead = false;
let storageWatched = false;

function update(patch: Partial<TurnAlertsStatus>): void {
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
}

function say(text: string): Partial<TurnAlertsStatus> {
  return { said: { text, n: (status.said?.n ?? 0) + 1 } };
}

/** Whether a room's Leave may not be done: a journal or waits that cannot be read may hold one (D-261129-481). */
export function leaveWaits(controller: Pick<TurnAlerts, "waiting">): boolean {
  const { rooms, readable } = controller.waiting();
  return !readable || rooms.length > 0;
}

/** The controllers whose Leaves the notice follows. */
const followed = new WeakSet<Pick<TurnAlerts, "waiting" | "watchWaiting">>();
/** Home's notice from what the controller says waits, at each change, so it shows while a Leave is not done and goes once it is (LP67-LEAVE-1, D-261129-500). */
function followLeaves(controller: Pick<TurnAlerts, "waiting" | "watchWaiting">): void {
  if (followed.has(controller)) return;
  followed.add(controller);
  controller.watchWaiting(() => {
    const now = leaveWaits(controller);
    if (now !== status.leavePending) update({ leavePending: now });
  });
}

/**
 * The first read in a browser takes what the browser allows and the
 * store's status without telling anyone, as it happens while React reads
 * the snapshot. The store's later changes come through its watch.
 */
function readFirst(): void {
  if (typeof window === "undefined") return;
  if (!supportRead) {
    supportRead = true;
    status = { ...status, support: browserSupport() };
  }
  if (!storageWatched) {
    storageWatched = true;
    const controller = turnAlerts();
    // What waits already says so at once, and a DELETE owed once the controller has read the store, so Home after a reload still says it (TA-B-OPUS-26, LP67-LEAVE-1).
    status = { ...status, storage: controller.storage(), leavePending: leaveWaits(controller) };
    controller.watchStorage((storage) => {
      if (storage !== status.storage) update({ storage });
    });
    followLeaves(controller);
  }
}

/** Reads the browser's support again, as a permission changed in its settings shows when the page comes back. */
export function readSupport(): void {
  supportRead = true;
  const support = browserSupport();
  if (support !== status.support) update({ support });
}

function onVisible(): void {
  if (document.visibilityState === "visible") readSupport();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0 && typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
  };
}

const get = () => {
  readFirst();
  return status;
};

/** The status now, outside React, such as the search's value for the switch. */
export const turnAlertsStatusNow = (): TurnAlertsStatus => get();

export function useTurnAlertsStatus(): TurnAlertsStatus {
  return useSyncExternalStore(subscribe, get, get);
}

const leavePendingNow = () => get().leavePending;

/** Whether a Leave room or Forget is not done yet, apart from the rest so Home renders only for it. */
export function useTurnAlertsLeavePending(): boolean {
  return useSyncExternalStore(subscribe, leavePendingNow, leavePendingNow);
}

/** What a call's outcome shows. */
export function shownAfter(outcome: Outcome): Partial<TurnAlertsStatus> {
  switch (outcome.kind) {
    case "on":
      return { failure: null, ...say(TURN_ALERTS_ANNOUNCE.on) };
    case "off":
      return { failure: null, ...say(TURN_ALERTS_ANNOUNCE.off) };
    case "refused":
    case "stopped":
      return { failure: outcome.failure, ...say(TURN_ALERTS_FAILURE_WORDS[outcome.failure]) };
    case "synced":
    case "superseded":
    case "unready":
      return {};
  }
}

/**
 * The switch's tap. Turning on shows busy until it ends, on or with its
 * refusal. Turning off reads off at once and says so, whatever the cleanup
 * behind it meets (D-261128-268). While the store opens the page takes no
 * tap at all, since a tap held until then could commit after a later one
 * in another tab (TURNALERTB-SOL-14).
 */
export async function flipTurnAlerts(on: boolean, roomId: string, role: Role, controller: TurnAlerts = turnAlerts()): Promise<void> {
  if (status.busy || controller.storage() === "loading") return;
  if (!on) {
    const done = controller.turnOff(roomId, role);
    update({ failure: null, ...say(TURN_ALERTS_ANNOUNCE.off) });
    await done;
    return;
  }
  const done = controller.turnOn(roomId, role);
  update({ busy: true, failure: null });
  let outcome: Outcome;
  try {
    outcome = await done;
  } catch {
    outcome = { kind: "refused", failure: "failed" };
  }
  readSupport();
  update({ busy: false, ...shownAfter(outcome) });
}

/**
 * A player's room open, with the page's guard for an Open that waits for
 * the store (useTurnAlerts.ts). A stop shows its words under the switch,
 * and so does a call that could not run, as one stopped by a journal or a
 * subscription it could not read, so a failure that keeps alerts from
 * being stored never passes in silence (TA-B-OPUS-23).
 */
export async function syncTurnAlerts(roomId: string, page?: RoomPage, controller: TurnAlerts = turnAlerts()): Promise<void> {
  let outcome: Outcome;
  try {
    outcome = await controller.sync(roomId, page);
  } catch {
    update({ failure: "unsaved" });
    return;
  }
  if (outcome.kind === "stopped") update({ failure: outcome.failure });
}

/** At every page load (client/main.tsx), whatever the page: the worker and subscription go while the server sends no alerts. Never rejects. */
export function dropTurnAlertsIfOff(): void {
  void turnAlerts()
    .dropIfOff()
    .catch(() => undefined);
}

/**
 * Leave room and Forget (panels/MenuPanel.tsx, pages/Home.tsx). One not
 * done yet, kept in the page's journal, waiting on a revoke, or with its
 * DELETE not landed, is said on Home until it is, since alerts for the room
 * still come meanwhile. A rejection reads the same, as nothing says it is
 * done, until the controller next says what waits. Never rejects.
 */
export async function forgetTurnAlerts(roomId: string, controller: TurnAlerts = turnAlerts()): Promise<LeaveOutcome> {
  followLeaves(controller);
  let outcome: LeaveOutcome;
  try {
    outcome = await controller.forget(roomId);
  } catch {
    outcome = "pending";
  }
  const now = outcome === "pending" || leaveWaits(controller);
  if (now !== status.leavePending) update({ leavePending: now });
  return outcome;
}

/** A fresh status, as a page load starts with, plus what the test sets. The store's watch is left alone. */
export function resetTurnAlertsStatusForTests(patch: Partial<TurnAlertsStatus> = {}): void {
  status = { ...START, ...patch };
  supportRead = false;
}
