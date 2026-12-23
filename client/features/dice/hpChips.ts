import { useCallback, useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { hpChips, type HpChip } from "./options.ts";
import { rollKey } from "./targets.ts";

/*
 * The damage and healing lines this device already applied through an HP
 * entry's chip (docs/design/design-v1-roll-options.md 4.3), kept for the Room page
 * so the chip goes on every entry at once, the token bar's and the panel's
 * alike. Applying is this device's own act, so nothing is sent for it and
 * another viewer still sees the line as a chip.
 */
type AppliedChips = { applied: ReadonlySet<string> };

const appliedSlot = scopeSlot(() => createStore<AppliedChips>(() => ({ applied: new Set<string>() })));

/** The chips a log offers in one mode, each with its roll's key, which its lines in view do not change (targets.ts rollKey). */
export function keyedChips(log: readonly LogEntry[], me: string, kind: "damage" | "heal", opts: { applied: ReadonlySet<string>; nameOf(memberId: string): string }): HpChip[] {
  return hpChips(log, me, kind, opts).map((chip) => {
    const line = log.find((entry) => entry.id === chip.lineId);
    return line ? { ...chip, roll: rollKey(line) } : chip;
  });
}

/** The chips an HP entry offers in this mode, none for Set and Temp. */
export function useHpChips(kind: "damage" | "heal" | null): HpChip[] {
  const applied = useStore(useScoped(appliedSlot), (s) => s.applied);
  const log = useRoomView((s) => s.view?.log);
  const me = useRoomView((s) => s.you?.memberId);
  const members = useRoomView((s) => s.view?.members);
  return useMemo(
    () => (kind && log ? keyedChips(log, me ?? "", kind, { applied, nameOf: (id) => members?.[id]?.name ?? "someone" }) : []),
    [kind, log, me, members, applied],
  );
}

/** Whose roll each amount is, by its chip's line, for a chip too short to name its whole roll: the member's name, or null for this viewer's own. */
export function useChipOwners(chips: readonly HpChip[]): ReadonlyMap<string, string | null> {
  const log = useRoomView((s) => s.view?.log);
  const me = useRoomView((s) => s.you?.memberId);
  const members = useRoomView((s) => s.view?.members);
  return useMemo(
    () =>
      new Map(
        chips.map((chip) => {
          const line = log?.find((e) => e.id === chip.lineId);
          const by = line?.kind === "event" && line.data?.type === "dice" ? line.data.by : undefined;
          return [chip.lineId, by === undefined || by === me ? null : (members?.[by]?.name ?? null)] as const;
        }),
      ),
    [chips, log, me, members],
  );
}

/** Marks a chip's lines applied once its amount went out, every line of its roll, so its chip goes. */
export function useMarkChipApplied(): (lineIds: readonly string[]) => void {
  const store = useScoped(appliedSlot);
  return useCallback((lineIds: readonly string[]) => store.setState((s) => ({ applied: new Set([...s.applied, ...lineIds]) })), [store]);
}
