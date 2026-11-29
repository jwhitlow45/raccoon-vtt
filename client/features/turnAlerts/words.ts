import type { StoreStatus } from "./store.ts";
import type { TurnAlertSupport } from "./support.ts";

/*
 * Turn alerts' words (docs/design/design-v1-turn-alerts.md 1 and 6), in one
 * place for the group, its folded line, the search and their tests. The
 * notification's own words are the worker's (public/sw.js), which imports
 * nothing.
 */

export const TURN_ALERTS_LABEL = "Turn alerts";
export const TURN_ALERTS_SWITCH = "Alert me on my turn";
export const TURN_ALERTS_HELP = 'When your turn comes and RaccoonVTT isn\'t on screen, this device shows "Your turn" and the room\'s name, even with the screen locked.';
/** Added to the help in a room where this device is the DM (D-261128-233). */
export const TURN_ALERTS_DM_HELP = "As the DM you get no alerts here. They come in rooms where you play.";
export const TURN_ALERTS_ON_LINE = "On for every room you play in on this device.";
export const TURN_ALERTS_COMPUTER_LINE = "On a computer, alerts come while the browser is running.";
export const TURN_ALERTS_TURNING_ON = "Turning on…";
/** Past 200 ms while the page opens the store the switch's choice is kept in. */
export const TURN_ALERTS_LOADING = "Loading…";
export const TURN_ALERTS_HOME_SCREEN =
  "On an iPhone or iPad, alerts come only to the RaccoonVTT app on your Home Screen. In Safari, tap Share, then Add to Home Screen. Open the app, join the room there, and turn this on.";

/** Why turn alerts did not turn on, or stopped, each said on the line under the switch in the warning color. */
export type TurnAlertsFailure = "blocked" | "none" | "service" | "failed" | "network" | "busy" | "keyChanged" | "unsaved";

export const TURN_ALERTS_FAILURE_WORDS: Readonly<Record<TurnAlertsFailure, string>> = {
  blocked: "Notifications are blocked for RaccoonVTT on this device. Allow them in the browser's settings for this site, or on an iPhone in Settings, Notifications, RaccoonVTT. Then turn this on.",
  none: "This browser can't show alerts while RaccoonVTT is in the background. A private window can't either.",
  service: "This browser's alert service isn't one this server reaches.",
  failed: "Turn alerts didn't turn on. Try again.",
  network: "The server didn't answer. Try again.",
  /** The server's 429, past the session's calls for the hour (LP67-BUCKET-2). */
  busy: "The server is busy. Try again in a few minutes.",
  keyChanged: "Turn alerts stopped after a server change. Turn them on again.",
  unsaved: "This browser didn't save the change. Try again.",
};

/**
 * The line under the switch while the store is not usable (store.ts), in
 * the warning color, ahead of the On line. A failed store's line says, while
 * the switch reads on, that the Off still works (TA-B-OPUS-22).
 */
export const TURN_ALERTS_STORAGE_WORDS: Readonly<Record<Exclude<StoreStatus, "loading" | "ready"> | "failedOn", string>> = {
  failed: "This page can't reach this browser's site data. Reload the page to turn alerts on.",
  failedOn: "This page can't reach this browser's site data. You can still turn alerts off. Reload the page to change anything else.",
  blocked: "Turn alerts need this browser to keep site data for RaccoonVTT, which some private windows don't. Allow site data in the browser's settings, then reload the page.",
};

/**
 * Home's notice while a Leave room or Forget is not done: the browser could
 * not save it yet, a fresh store's check of an old subscription has not run,
 * or its DELETE has not reached the server (D-261129-500). Shown until it is.
 */
export const TURN_ALERTS_LEAVE_PENDING = "Turn alerts for that room haven't stopped yet. RaccoonVTT keeps trying while it's open and stops them as soon as it can.";

/** What the switch's state changes say in the polite live region. A refusal says its own words. */
export const TURN_ALERTS_ANNOUNCE = { on: "Turn alerts on.", off: "Turn alerts off." } as const;

/** The group's folded line. */
export type TurnAlertsState = "off" | "on" | Exclude<TurnAlertSupport, "ready"> | "siteData";

export const TURN_ALERTS_STATE_WORDS: Readonly<Record<TurnAlertsState, string>> = {
  off: "Off",
  on: "On",
  blocked: "Blocked",
  homeScreen: "Home Screen app only",
  none: "Not in this browser",
  siteData: "Needs site data",
};

/** The group's state from what the browser allows, this device's switch and the store it is kept in. */
export function turnAlertsState(support: TurnAlertSupport, on: boolean, storage: StoreStatus = "ready"): TurnAlertsState {
  if (support !== "ready") return support;
  // A blocked store turns nothing on. The switch reads on there only for a subscription made before, which still alerts, so that reads On.
  if (storage === "blocked" && !on) return "siteData";
  return on ? "on" : "off";
}
