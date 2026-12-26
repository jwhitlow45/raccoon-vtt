import type { CSSProperties, ReactNode } from "react";
import { Loading } from "../../components/Loading.tsx";
import { paneBodyPadding } from "../../components/Sheet.tsx";
import { theme } from "../../lib/theme.ts";
import { useFrameLane } from "../../pages/fold.ts";
import type { PanePlacement } from "./labelEdit.ts";
import { labelPaneFrame } from "./labelPaneFrame.ts";

/*
 * A map pane host's frames (a label's, pin's, light's or trap's), while
 * the pane's code downloads and after it failed to. Each takes the box the
 * pane will take, and as a card keeps out of the fight's alerts as the pane
 * does, publishing its place (pages/fold.ts useFrameLane). Otherwise, where
 * the lane leaves no room beside it, the column's full cards would cover
 * the frame and its retry. `close` is the host's own close, which the
 * column's summary row runs, as it runs the pane's.
 */

export function PaneLoadingFrame(props: { text: string; place: PanePlacement; close(): void }) {
  useFrameLane(props.place, props.close);
  // Even padding: the pane's slight top padding is for its header, which a loading notice does not have.
  return <Loading text={props.text} style={{ ...labelPaneFrame(props.place), padding: theme.space(3) }} />;
}

export function PaneFailedFrame(props: { place: PanePlacement; close(): void; children: ReactNode }) {
  useFrameLane(props.place, props.close);
  return <div style={{ ...labelPaneFrame(props.place), padding: theme.space(3), color: theme.color.text }}>{props.children}</div>;
}

/**
 * The same box for a pane that scrolls as a whole. Mark it `data-pane-body`,
 * and its Foot (components/kinds/ActionRow.tsx, `card`) stays in view at its
 * lower edge, so what ends the pane is never out of sight under it. The Foot
 * brings all the air under its buttons, as much as over them, whether it
 * stays in view or stands at the card's end. So the pane has none of its own.
 */
export function scrollingPaneFrame(place: PanePlacement): CSSProperties {
  // Beside a phone's cutout the wider side counts for both. What the foot's fill covers past the pane is cut off there.
  const x = place.kind === "sheet" ? `calc(max(${theme.safe.left}, ${theme.safe.right}) + ${theme.space(4)}px)` : theme.space(3);
  return { ...labelPaneFrame(place, 0), ...paneBodyPadding(theme.space(1), x, 0), overflowY: "auto", overscrollBehavior: "contain", color: theme.color.text };
}
