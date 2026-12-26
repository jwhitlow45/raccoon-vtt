import { useRef, type ReactNode, type RefObject } from "react";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { Dialog } from "../Dialog.tsx";
import { aboutOf } from "./asking.ts";
import { Answers, useEndsUnseen, wordsOf, type Asks } from "./Remove.tsx";

/**
 * The question of a Remove over the page, where what is lost is more than the
 * place of the Remove can hold, or the Remove stands on the map or in a menu.
 * `title` is the question and names what goes ("Delete The Drowned Abbey?"),
 * `lost` says what is lost with it, and `children` is the deed in its own
 * words ("Delete scene").
 *
 * It opens with the focus on itself, so a screen reader hears the question
 * and what is lost, and gives it back to what opened it, or to `opener`.
 * Escape, Back, a tap beside it and a swipe down are its Cancel. While busy it
 * stays, as its Cancel does, and one the browser closes by itself, as Chrome
 * does under a held Escape, opens again on what it says. It ends by itself
 * where another thing would go and its words stay as they are (useEndsUnseen).
 */
export function RemoveDialog(props: Asks & { title: string; lost: ReactNode; opener?: RefObject<HTMLElement | null> }) {
  const { about, title, lost, opener, onLeave, busy = false } = props;
  const said = useRef<HTMLDivElement>(null);
  const answered = useRef(false);
  useEndsUnseen(props, () => `${title}\n${said.current?.textContent ?? ""}`);
  return (
    <Dialog
      question
      title={title}
      phone="sheet"
      width="sm"
      backClose
      opener={opener}
      {...(busy ? { keepOpen: said } : null)}
      onClose={() => {
        if (busy) return;
        // By a swipe or by Android's Back, which close it with no press the page hears of in that moment (Remove.tsx useQuietAfter).
        answered.current = true;
        onLeave();
      }}
      footer={<Answers {...props} overPage={answered} about={aboutOf(about, title, wordsOf(lost))} />}
    >
      {/* A sheet swiped down springs back while it can't close. */}
      <UnsavedInput unsaved={busy} />
      <div ref={said} aria-live="polite" tabIndex={-1} style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "break-word", outline: "none" }}>
        {lost}
      </div>
    </Dialog>
  );
}
