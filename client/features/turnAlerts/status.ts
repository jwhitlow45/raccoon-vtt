import { useSyncExternalStore } from "react";
import { turnAlerts } from "./browser.ts";
import type { Outcome, Role, TurnAlerts } from "./subscription.ts";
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
};

const listeners = new Set<() => void>();
let status: TurnAlertsStatus = { busy: false, failure: null, said: null, support: "none" };
let supportRead = false;

function update(patch: Partial<TurnAlertsStatus>): void {
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
}

function say(text: string): Partial<TurnAlertsStatus> {
  return { said: { text, n: (status.said?.n ?? 0) + 1 } };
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
  if (!supportRead && typeof window !== "undefined") {
    supportRead = true;
    status = { ...status, support: browserSupport() };
  }
  return status;
};

/** The status now, outside React. */
export const turnAlertsStatusNow = (): TurnAlertsStatus => status;

export function useTurnAlertsStatus(): TurnAlertsStatus {
  return useSyncExternalStore(subscribe, get, get);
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
      return {};
  }
}

/**
 * The switch's tap. Turning on shows busy until it ends, on or with its
 * refusal. Turning off reads off at once and says so, whatever the cleanup
 * behind it meets (D-261128-268).
 */
export async function flipTurnAlerts(on: boolean, roomId: string, role: Role, controller: TurnAlerts = turnAlerts()): Promise<void> {
  if (status.busy) return;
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

/** A player's room open. A stop shows its words under the switch. */
export async function syncTurnAlerts(roomId: string, controller: TurnAlerts = turnAlerts()): Promise<void> {
  let outcome: Outcome;
  try {
    outcome = await controller.sync(roomId);
  } catch {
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

/** Leave room and Forget (panels/MenuPanel.tsx, pages/Home.tsx). Never rejects. */
export function forgetTurnAlerts(roomId: string): void {
  void turnAlerts()
    .forget(roomId)
    .catch(() => undefined);
}

export function resetTurnAlertsStatusForTests(): void {
  status = { busy: false, failure: null, said: null, support: "none" };
  supportRead = false;
}
