import { useSyncExternalStore } from "react";
import { api, type ServerConfig } from "../../lib/api.ts";
import { serverSwitch } from "../../lib/value.ts";

/**
 * What GET /api/config says of turn alerts (docs/design/design-v1-turn-alerts.md
 * 4.1 and 4.8): on with the server's push key, off, or unknown. Only an
 * answer of null is off. A failed read, or a server older than turn alerts
 * that leaves the field out, is unknown and never taken as off, so nothing
 * unsubscribes or unregisters on a blip.
 */
export type ServerAlerts = { kind: "on"; key: string } | { kind: "off" } | { kind: "unknown" };

export const UNKNOWN: ServerAlerts = { kind: "unknown" };

export function serverAlerts(config: Pick<ServerConfig, "turnAlerts">): ServerAlerts {
  const alerts = config.turnAlerts;
  if (alerts === null) return { kind: "off" };
  return alerts && typeof alerts.key === "string" && alerts.key !== "" ? { kind: "on", key: alerts.key } : UNKNOWN;
}

/** A fresh read, for the work that needs the key as the server has it now. Never rejects. */
export function readServerAlerts(): Promise<ServerAlerts> {
  return api.getConfig().then(serverAlerts, () => UNKNOWN);
}

// ---------------------------------------------------------------- the group's switch

/**
 * Whether the server sends turn alerts, for the group and its search
 * entries. The group shows only while it does (D-261128-232), so a failed
 * read hides it.
 */
const sends = serverSwitch(() => readServerAlerts().then((alerts) => (alerts.kind === "unknown" ? null : alerts.kind === "on")));

export const askServerTurnAlerts = sends.ask;

/** Whether the server sends turn alerts now, null until it is known. */
export const serverTurnAlertsNow = sends.now;

/** Whether the group shows: false until the server says it sends turn alerts. The first reader asks. */
export function useServerTurnAlerts(): boolean {
  return useSyncExternalStore(sends.subscribe, sends.now, sends.now) === true;
}

export const resetServerTurnAlertsForTests = sends.resetForTests;
