import { FORGET_ASK } from "#shared/protocol.ts";
import { Dialog } from "../../components/Dialog.tsx";
import { ActionRow, Leave, Main } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { BUILD_ASKING } from "./ask.ts";

/** The forget question's title, and what it says the yes does. */
export const FORGET_TITLE = "Remembered map";
export const FORGET_HELP = "Their map can keep only so much that changed out of their sight. The ground this change runs past that goes back under the fog for them, as if never seen, and neither Undo nor Undo setup in Setup history brings it back.";
export const FORGET_YES = "Go ahead";
export const FORGET_BUSY = "Saving";

/**
 * The builder's forget question (docs/design/design-v1-map-discovery.md 5.3): a
 * DM's builder op, a paste or a Clear the build that would push players'
 * remembered map past its cap is refused with FORGET_ASK, and this asks
 * once per gesture before it is sent again with `forget`
 * (RoomView.forgetAsk). Escape, Cancel or the close button answer no, and
 * the change stays unmade. Go ahead is busy until the server answers, and
 * takes no second tap. The dialog traps focus and gives it back to what
 * had it. Undo and Redo ask in their own toast instead (state/store.ts).
 */
export function ForgetQuestion() {
  const ask = useRoomView((s) => (s.you?.role === "dm" ? (s.forgetAsk ?? null) : null));
  const held = useRoomView((s) => s.buildHeldSince !== undefined);
  const ui = useRoomUi();
  if (!ask || ask.asks.length === 0) return null;
  return <ForgetDialog sending={ask.sending !== undefined} held={held} answer={ui.answerForget} />;
}

/** The question's presentation, including the server wait after its answer. */
export function ForgetDialog({ sending, held, answer }: { sending: boolean; held: boolean; answer(yes: boolean): void }) {
  return (
    <Dialog
      title={FORGET_TITLE}
      width="sm"
      phone="sheet"
      onClose={() => answer(false)}
      backClose
      dismissOnBackdrop={!sending}
      footer={
        <ActionRow
          leave={
            <Leave disabled={sending} onClick={() => answer(false)}>
              Cancel
            </Leave>
          }
          main={
            <Main busy={sending} busyWords={FORGET_BUSY} disabled={held && !sending} onClick={() => answer(true)}>
              {FORGET_YES}
            </Main>
          }
        />
      }
    >
      <div data-forget-question="" style={{ display: "grid", gap: theme.space(2) }}>
        <p role="status" style={{ margin: 0, fontSize: theme.font.input, fontWeight: theme.weight.bold, lineHeight: theme.leading.tight }}>
          {FORGET_ASK}
        </p>
        <Help>{FORGET_HELP}</Help>
        {held && !sending ? (
          <p role="status" style={{ margin: 0, color: theme.color.textMuted }}>{BUILD_ASKING}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
