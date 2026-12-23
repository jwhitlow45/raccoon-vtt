import { useLayoutEffect, useRef } from "react";

/**
 * Where focus goes as a sheet or an editor closes that the Room draws apart
 * from the control that opened it (features/tokens/SetupSheetsHost.tsx,
 * pcstats/PcStatsEditor.tsx PcStatsHost). The dialog gives focus back to
 * `opener` while that control stands (lib/modalDialog.ts). A Save can take
 * it away, as the first class takes Add your classes, and a panel drawn
 * anew while the sheet was open has another in its place. `fallback` then
 * finds the control to focus, on the page as it is after the close. Null
 * leaves focus to the dialog, which goes to the page home.
 */
export type HandBack = { opener: HTMLElement | null; fallback?: () => HTMLElement | null };

/**
 * The hand-back's one step, after the dialog closed and gave focus back
 * where it could. Focus that is somewhere else by now is no one's choice,
 * since the dialog held the rest of the page inert: the browser put it
 * there. It does so after a tablet turned across 900 px, where the panel
 * became a sheet under the open dialog and took focus on the way
 * (lib/modalDialog.ts raiseModalsAbove). A dialog open above this one
 * keeps its focus, as what it covers takes none.
 */
export function handBack(back: HandBack): void {
  if (back.opener?.isConnected) return;
  back.fallback?.()?.focus();
}

/** The openings in `before` that `now` no longer holds. */
export function closedSince<T>(before: readonly T[], now: readonly T[]): T[] {
  return before.filter((o) => !now.includes(o));
}

/**
 * For the host that draws the openings: hands focus back for each one that
 * closed. A layout effect, so it runs in the commit that took the dialog
 * out, after the dialog's own cleanup and before the page home it queued.
 */
export function useHandBack(open: readonly { back?: HandBack }[]): void {
  const drawn = useRef<readonly { back?: HandBack }[]>([]);
  useLayoutEffect(() => {
    const closed = closedSince(drawn.current, open);
    drawn.current = open;
    for (const o of closed) if (o.back) handBack(o.back);
  });
}
