import { compareLogIds } from "./keys.ts";
import { lineNumber } from "./logRings.ts";
import type { LogEntry } from "./model.ts";

type Named = { tokenId?: string; characterId?: string };

/** Whether two lines name one creature, by its token or its character: damage may land on one and a heal on the other. */
export function sameCreature(a: Named, b: Named): boolean {
  return (a.tokenId !== undefined && a.tokenId === b.tokenId) || (a.characterId !== undefined && a.characterId === b.characterId);
}

/**
 * Whether what line `id` says of a creature was taken back: the newest Undo
 * or Redo that names it is an Undo. The top bar's name whole ops. The HP
 * Log's names one too, and takes back that creature's change alone. The
 * DM's copy names the ops, a player's their own lines of them (project.ts
 * linesNamed). An Undo from before change format 77 names nothing but the
 * HP Log's own line, so what else it took back still reads as standing.
 */
export function takenBack(log: readonly Pick<LogEntry, "id" | "data">[], id: string, about: Named): boolean {
  const op = lineNumber(id);
  const last = log.findLast(({ id: later, data }) => {
    if ((data?.type !== "correction" && !(data?.type === "hp" && data.back)) || compareLogIds(later, id) < 0) return false;
    if (data.type === "hp" && data.of === id) return true;
    return (data.type === "correction" || sameCreature(about, data)) && (data.ops?.includes(op) === true || data.lines?.includes(id) === true);
  })?.data;
  return last?.type === "hp" || (last?.type === "correction" && last.from === "undo");
}
