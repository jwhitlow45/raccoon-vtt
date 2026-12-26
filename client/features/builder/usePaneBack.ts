import type { RefObject } from "react";
import { useBackClose } from "../../lib/backClose.ts";
import { backAnswersQuestion } from "../../lib/escapeFirst.ts";

/**
 * Back closes a map pane, but a question that stands in it, such as a Delete
 * that has asked, takes the first one. Closed at once, a label's pane would
 * lose the text typed in it to a tap on Delete that was only a slip.
 */
export function usePaneBack(paneRef: RefObject<HTMLElement | null>, close: () => void, open = true): void {
  useBackClose(open, () => {
    if (!backAnswersQuestion(paneRef.current)) close();
  });
}
