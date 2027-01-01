import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { theme } from "../../lib/theme.ts";
import { useRoomUi } from "../../state/view.ts";
import { usePanelShown } from "../panels.ts";

/** What a list says of its last tap, in one line under its rows: why it was refused, or why the button it was on is off. */
export type RowStatus = { text: string; refused: boolean } | null;

/**
 * That line, for a list whose ops are `quiet`, which leaves a refusal to
 * it. One that comes with the list out of sight is said over the page
 * instead: gone with its card or its panel right after the press, in a
 * phone's sheet that is hidden and keeps it, or in a menu that closed
 * (`open`). A spend that was refused would look like one that was taken.
 */
export function useRowStatus(open = true): [status: RowStatus, say: (status: RowStatus) => void] {
  const ui = useRoomUi();
  const [status, setStatus] = useState<RowStatus>(null);
  const shown = usePanelShown() && open;
  const seen = useRef(false);
  useLayoutEffect(() => {
    seen.current = shown;
    return () => {
      seen.current = false;
    };
  }, [shown]);
  const say = useCallback(
    (next: RowStatus) => {
      if (next === null || seen.current) setStatus(next);
      else if (next.refused) ui.notify(next.text, "error");
    },
    [ui],
  );
  return [status, say];
}

/** For what never reached the server. */
export const NOT_SENT: RowStatus = { text: "That could not be sent.", refused: true };

/** The line itself, red where something went wrong. */
export function StatusLine(props: { status: RowStatus }) {
  if (!props.status) return null;
  return (
    <p role="status" style={{ margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: props.status.refused ? theme.color.dangerText : theme.color.textMuted }}>
      {props.status.text}
    </p>
  );
}
