import { useMemo } from "react";
import type { SrdMonster } from "#shared/srd/monsters.ts";
import { useRoomView } from "../../state/view.ts";
import { viewOf } from "./draft.ts";
import type { Listed } from "./MonsterList.tsx";
import { useSrdMonsters } from "./StatBlockView.tsx";

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** A monster browser's rows before its search: the room's own by name, and the SRD's in their order, which load with the first browser that opens. */
export function useListedMonsters(): { own: Listed[]; srd: Listed[]; monsters: readonly SrdMonster[] | null; failed: boolean } {
  const { monsters, failed } = useSrdMonsters();
  const roomMonsters = useRoomView((s) => s.view?.monsters);
  const own = useMemo(
    () => Object.values(roomMonsters ?? {}).sort(byName).map((m): Listed => ({ key: `room:${m.id}`, source: "room", monster: m, view: viewOf(m) })),
    [roomMonsters],
  );
  const srd = useMemo(() => (monsters ?? []).map((m): Listed => ({ key: `srd:${m.srdId}`, source: "srd", srd: m, view: m })), [monsters]);
  return { own, srd, monsters, failed };
}
