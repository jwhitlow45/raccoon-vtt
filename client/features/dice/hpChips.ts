import { useMemo } from "react";
import { useRoomView } from "../../state/view.ts";
import { hpChips, type HpChip } from "./options.ts";

/** The newest rolled amounts in this mode. Which of them an entry offers is for the landings to say (apply.ts offeredChips). */
export function useHpChips(kind: "damage" | "heal"): HpChip[] {
  const log = useRoomView((s) => s.view?.log);
  const me = useRoomView((s) => s.you?.memberId);
  const members = useRoomView((s) => s.view?.members);
  return useMemo(() => (log ? hpChips(log, me ?? "", kind, (id) => members?.[id]?.name ?? "someone") : []), [kind, log, me, members]);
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
