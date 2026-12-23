import { useLayoutEffect, useRef } from "react";
import { LoadFailed } from "../../components/LoadFailed.tsx";
import { Loading } from "../../components/Loading.tsx";
import { BOARD_SCOPE, theme } from "../../lib/theme.ts";
import { chromeZoom } from "../device/layout.ts";
import type { PreviewWords } from "./preview.ts";

/**
 * What the preview waits on, centered over the stage at the interface
 * size: "Loading what Ana sees…" after the shared delay, or that it could
 * not load, with Try again (docs/design/design-v1-design-pass.md 4.4). The wait
 * speaks through one status, mounted from the start with no words, so a
 * screen reader hears it as it comes. The failure is an alert beside that
 * status, never read inside it. The stage around them keeps the window's
 * own size. `zoom` is the interface size (useUiScale). It fills the box it
 * stands in: the preview's dialog, or under View as the TV's banner.
 *
 * Try again leaves as it is pressed, so the status takes focus from it:
 * it is mounted before the failure and after it, while the loading line
 * waits out its delay. Once the view lands the wait goes, and the dialog
 * takes focus back from the status, so focus stays inside the preview
 * rather than fall to the page.
 *
 * It lies on the preview's black stage, so it keeps the dark palette and
 * the dark accent in either scheme, Try again's fill and focus ring
 * included (D-261102-364). Its text color is set under that scope, since
 * the one it would inherit is the page's.
 */
export function PreviewWait(props: { words: Pick<PreviewWords, "loading" | "failed">; failed: boolean; zoom: number; onRetry(): void }) {
  const status = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = status.current;
    return () => {
      if (el && el === document.activeElement) el.closest("dialog")?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div data-preview-wait={props.failed ? "failed" : "loading"} style={{ ...BOARD_SCOPE, position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: theme.space(4), fontFamily: theme.font.body, color: theme.color.text }}>
      <div style={{ ...chromeZoom(props.zoom), display: "grid", justifyItems: "center", maxWidth: 420, minWidth: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "anywhere" }}>
        <div ref={status} role="status" tabIndex={-1} style={{ minWidth: 0 }}>
          {props.failed ? null : <Loading live={false} text={props.words.loading} />}
        </div>
        {props.failed ? (
          <LoadFailed centered retry={props.onRetry} focusTo={() => status.current}>
            {props.words.failed}
          </LoadFailed>
        ) : null}
      </div>
    </div>
  );
}
