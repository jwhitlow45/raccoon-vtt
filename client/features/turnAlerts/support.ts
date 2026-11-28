/**
 * Whether this browser can show turn alerts (docs/design/design-v1-turn-alerts.md
 * 1 and 4.9), from the facts below, so a unit test can give each one:
 * - ready: it can, once a tap turns them on.
 * - homeScreen: an iPhone or iPad in Safari, whose tabs have no push. Only
 *   the app added to the Home Screen gets alerts (iOS 16.4 and later).
 * - none: no secure context, no service worker, no push or no
 *   notifications, as in a private window or an old browser.
 * - blocked: the person, or the browser for them, refused notifications
 *   for this site.
 */
export type TurnAlertSupport = "ready" | "homeScreen" | "none" | "blocked";

export type SupportFacts = {
  secure: boolean;
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  /** Notification.permission, or null without the API. */
  permission: "default" | "granted" | "denied" | null;
  /** An iPhone, iPod or iPad, an iPad that asks for desktop pages and calls itself a Mac included. */
  appleMobile: boolean;
  /** Opened from the Home Screen rather than in a Safari tab. */
  standalone: boolean;
};

export function supportOf(f: SupportFacts): TurnAlertSupport {
  if (!f.secure) return "none";
  // Safari gives a tab no PushManager at all, which a Home Screen app on iOS 16.4 and later has.
  if (f.appleMobile && !f.pushManager && !f.standalone) return "homeScreen";
  if (!f.serviceWorker || !f.pushManager || !f.notification) return "none";
  if (f.permission === "denied") return "blocked";
  return "ready";
}

/** An iPad asking for desktop pages names a Mac, and only its touch screen tells it apart from one. */
export function appleMobile(input: { userAgent: string; platform: string; maxTouchPoints: number }): boolean {
  return /iPhone|iPad|iPod/.test(input.userAgent) || (input.platform === "MacIntel" && input.maxTouchPoints > 1);
}

/** The facts as this browser has them now. Each API is looked for before it is read, as plain HTTP lacks them all. */
export function browserFacts(): SupportFacts {
  const nav = typeof navigator === "undefined" ? null : navigator;
  const notification = typeof Notification !== "undefined";
  return {
    secure: typeof isSecureContext !== "undefined" && isSecureContext,
    serviceWorker: nav !== null && "serviceWorker" in nav,
    pushManager: typeof PushManager !== "undefined",
    notification,
    permission: notification ? Notification.permission : null,
    appleMobile: nav !== null && appleMobile({ userAgent: nav.userAgent, platform: nav.platform, maxTouchPoints: nav.maxTouchPoints ?? 0 }),
    standalone: (nav as (Navigator & { standalone?: boolean }) | null)?.standalone === true || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches),
  };
}

export function browserSupport(): TurnAlertSupport {
  return supportOf(browserFacts());
}
