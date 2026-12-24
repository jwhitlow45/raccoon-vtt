/*
 * What a folded part of the DM panel says it holds
 * (docs/design/design-v1-panel-groups.md 6.2). Table display's is
 * `displaysSummary` (tableDisplay.ts), beside its open line. Plain
 * functions, for node --test.
 */

/** Preview: whether Party sight veils the DM's map, or nothing where the scene has none (`null`), since View as a player keeps no state to say. */
export function checkSummary(partySight: boolean | null): string | undefined {
  return partySight === null ? undefined : `Party sight ${partySight ? "on" : "off"}`;
}
