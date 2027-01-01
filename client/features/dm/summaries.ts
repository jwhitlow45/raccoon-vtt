import type { DmDevice } from "../../lib/api.ts";
import { counted } from "../../lib/words.ts";

/*
 * What a folded part of the DM panel and of Members says it holds
 * (docs/design/design-v1-panel-groups.md 6.2). Table display's is
 * `displaysSummary` (tableDisplay.ts), beside its open line. Plain
 * functions, for node --test.
 */

/** Members' DM devices: how many are signed in as a DM, and the table displays beside them, or nothing while the list is on its way. */
export function devicesSummary(devices: readonly Pick<DmDevice, "display">[] | null): string | undefined {
  if (devices === null) return undefined;
  const displays = devices.filter((d) => d.display).length;
  const dms = devices.length - displays;
  return displays === 0 ? counted(dms, "device", "devices") : `${counted(dms, "device", "devices")} · ${counted(displays, "display", "displays")}`;
}

/** Preview: whether Party sight veils the DM's map, or nothing where the scene has none (`null`), since View as a player keeps no state to say. */
export function checkSummary(partySight: boolean | null): string | undefined {
  return partySight === null ? undefined : `Party sight ${partySight ? "on" : "off"}`;
}
