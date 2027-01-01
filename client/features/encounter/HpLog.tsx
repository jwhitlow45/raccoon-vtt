import { useMemo } from "react";
import { takenBackLines } from "#shared/logRings.ts";
import type { LogEntry } from "#shared/model.ts";
import { Empty } from "../../components/Empty.tsx";
import { Act, Line, Open, Together } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { describeEvent, type LogNames } from "../log/format.ts";
import { useLogNames } from "../log/names.ts";
import { usePartyLog } from "../log/partyLog.ts";
import { useConfirmedSeq, useSend, useYou } from "./hooks.ts";
import { canTakeBack, fightHpLines, type HpLine } from "./hpLog.ts";

const EMPTY: LogEntry[] = [];
/** Lines shown before "Show all", so the last ones are in reach without a long scroll. */
const FIRST_LINES = 6;

/** How many HP changes the fight has, in words for the folded part's line. Nothing in the party's view, which is sent none and cannot say how many players read. */
export function useHpChanges(): string | undefined {
  const log = useRoomView((s) => s.view?.log ?? EMPTY);
  const count = useMemo(() => fightHpLines(log).length, [log]);
  const party = usePartyLog("HP changes") !== null;
  if (party) return undefined;
  return count === 0 ? "None yet" : `${count} this fight`;
}

/**
 * The fight's HP changes, newest first (features section 10): "The DM
 * applied 7 damage to Goblin 2, 3/7 left." The DM can take any of them
 * back while the creature is as that change left it, and a change that an
 * Undo took back stays in the list and says so. `all` shows every one
 * of them, and is the page's to keep, since the fold around them closes.
 */
export function HpLog(props: { all: boolean; onAll(all: boolean): void }) {
  const { all } = props;
  const you = useYou();
  const log = useRoomView((s) => s.view?.log ?? EMPTY);
  const confirmedSeq = useConfirmedSeq();
  const names = useLogNames();
  const party = usePartyLog("HP changes");
  const lines = useMemo(() => fightHpLines(log), [log]);
  const takenBack = useMemo(() => takenBackLines(log), [log]);
  if (lines.length === 0) return <Empty>{party ?? "No HP changes yet this fight."}</Empty>;
  const shown = all ? lines : lines.slice(0, FIRST_LINES);
  return (
    <Together>
      <ol aria-label="HP changes this fight" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
        {shown.map((line) => (
          <HpLogLine key={line.entry.id} line={line} names={names} undone={takenBack.has(line.entry.id)} canUndo={you.role === "dm" && canTakeBack(names, takenBack, line, confirmedSeq)} />
        ))}
      </ol>
      {lines.length > FIRST_LINES ? (
        <Line>
          <Open open={all} onClick={() => props.onAll(!all)}>
            {all ? "Show fewer" : `Show all ${lines.length}`}
          </Open>
        </Line>
      ) : null}
    </Together>
  );
}

function HpLogLine(props: { line: HpLine; names: LogNames; undone: boolean; canUndo: boolean }) {
  const { line } = props;
  return (
    <li style={{ minHeight: theme.touch, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", alignContent: "center", color: line.data.back || props.undone ? theme.color.textMuted : theme.color.text }}>
      <Line>
        <span style={{ flex: "1 1 0", minWidth: 0, overflowWrap: "anywhere" }}>{describeEvent(line.data, props.names)}{props.undone ? " Undone." : null}</span>
        {props.canUndo ? <TakeBack logId={line.entry.id} /> : null}
      </Line>
    </li>
  );
}

/** The DM's undo of one HP change from the log. An undo always waits for the server, which answers with a toast. */
export function TakeBack(props: { logId: string }) {
  const { send, waiting } = useSend();
  return (
    <Act alone="bare" icon="undo" busy={waiting} busyWords="Undoing it" onClick={() => send({ t: "undo", log: props.logId })}>
      Undo this change
    </Act>
  );
}
