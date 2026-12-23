import type { ReactNode, RefObject } from "react";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { Dialog } from "../Dialog.tsx";
import { AskRow, type Asks } from "./Remove.tsx";

/**
 * The question of a Remove over the page, where what is lost is more than the
 * place of the Remove can hold, or the Remove stands on the map or in a menu.
 * `title` is the question and names what goes ("Forget The Drowned Abbey?"),
 * `lost` says what is lost with it, and `children` is the deed in its own
 * words ("Forget room").
 *
 * It opens with the focus on itself, so a screen reader hears the question
 * and what is lost, and gives it back to what opened it, or to `opener`.
 * Escape, Back, a tap beside it and a swipe down are its Cancel. While busy it
 * stays, as its Cancel does.
 */
export function RemoveDialog(props: Asks & { title: string; lost: ReactNode; opener?: RefObject<HTMLElement | null> }) {
  const { title, lost, opener, onLeave, busy = false } = props;
  return (
    <Dialog
      question
      title={title}
      phone="sheet"
      width="sm"
      backClose
      opener={opener}
      onClose={() => {
        if (!busy) onLeave();
      }}
      footer={<AskRow {...props} />}
    >
      {/* A sheet swiped down springs back while it can't close. */}
      <UnsavedInput unsaved={busy} />
      <div style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "break-word" }}>{lost}</div>
    </Dialog>
  );
}
