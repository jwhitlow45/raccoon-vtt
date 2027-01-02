import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { LabelBox } from "#shared/rules/labels.ts";
import { paneBodyPadding } from "../../components/Sheet.tsx";
import { STICKY_HEADER_ATTR } from "../../components/SheetHeader.tsx";
import type { Insets, Size } from "../../lib/camera.ts";
import { useReturnOnClose } from "../../lib/opener.ts";
import { DraftScope, useDraftRegistry, useSheetSwipe, type SheetControls } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { paneDockFits, useAlertsLane, usePublishPaneBox, usePublishPaneLane } from "../../pages/fold.ts";
import { PaneDockRow, usePaneDock } from "../../pages/RoomDock.tsx";
import { useRoomScope } from "../../state/scope.ts";
import { requestPan } from "../encounter/pan.ts";
import { panePlacement, SHEET_BELOW_PX, sheetPanAnchor, type PanePlacement } from "./labelEdit.ts";
import { heightAsSheet, labelPaneFrame, PANE_HEIGHT_UNMEASURED } from "./labelPaneFrame.ts";
import { usePaneBack } from "./usePaneBack.ts";
import { usePaneEscape } from "./usePaneEscape.ts";
import { usePaneHeight } from "./usePaneHeight.ts";

/**
 * The frame of a map pane, for the DM: what edits one thing on the map (a
 * label, stairs, a light, a pin or a trap). It hangs beside the thing on a
 * wide screen and is a bottom sheet on a phone (labelEdit.ts panePlacement).
 * Escape, Back and a swipe down close it, and focus then goes back to what
 * opened it, else to the map (lib/opener.ts).
 *
 * `thing` is what it edits, and `at` where that stands in its scene, null
 * for nowhere. `box` is the thing's box on screen. `children` draws the
 * editor, keyed by the thing, so nothing half done in it carries over to the
 * next thing tapped.
 */
export function MapPane(props: {
  name: string;
  thing: { id: string; sceneId: string };
  at: { x: number; y: number } | null;
  box: LabelBox;
  viewport: Size;
  insets: Insets;
  onClose(): void;
  /** What Escape does, where that is more than to close. */
  onEscape?(): void;
  /** The map picks something for the thing. Back and Escape belong to that pick, and the pane stands over nothing, with its folds kept. */
  hidden?: boolean;
  /** An attribute the e2e steps find it by. */
  mark?: Readonly<Record<string, string>>;
  children(sheet: boolean, controls: SheetControls | null): ReactNode;
}) {
  const { thing, at, box, viewport, onClose, hidden = false } = props;
  const paneRef = useRef<HTMLDivElement>(null);
  useReturnOnClose(paneRef, !hidden);
  usePaneBack(paneRef, onClose, !hidden);
  usePaneEscape(paneRef, props.onEscape ?? onClose, !hidden);

  /** The pane's height once laid out, which placing it and panning to its thing wait for. */
  const height = usePaneHeight(paneRef);

  // As a bottom sheet it folds the alerts column, so its header and Close stay in reach, and their summary row docks on its top edge in room kept free under the top bars, and a toast that shows meanwhile starts under its header (pages/RoomDock.tsx usePaneDock).
  // As a card it keeps left of the column's cards, or under the summary row it has the column show where the lane leaves it no room (labelEdit.ts panePlacement). A lone turn card makes way for it.
  const sheet = viewport.width < SHEET_BELOW_PX;
  const dock = usePaneDock(sheet && !hidden, paneDockFits({ viewport, insets: props.insets }), paneRef);
  const insets = dock.reserve > 0 ? { ...props.insets, top: props.insets.top + dock.reserve } : props.insets;
  const lane = useAlertsLane(viewport);
  const place = panePlacement({ viewport, insets, box, height: height ?? PANE_HEIGHT_UNMEASURED, lane });
  usePublishPaneLane(place.kind === "card" && !hidden ? (place.lane ?? null) : null, onClose);
  // Once it is measured, before it is painted: the turn card keeps what it gave way for, and that is where the pane stands.
  usePublishPaneBox(thing.id, { viewport, insets }, hidden || height === null ? null : place, height ?? PANE_HEIGHT_UNMEASURED);

  // A bottom sheet brings its thing into view above it, once for each, so a later pan away is the DM's to keep.
  const scope = useRoomScope();
  const pannedFor = useRef<string | null>(null);
  useEffect(() => {
    if (place.kind !== "sheet" || height === null || hidden || pannedFor.current === thing.id) return;
    pannedFor.current = thing.id;
    const anchor = sheetPanAnchor({ viewport, insets, sheetHeight: heightAsSheet(paneRef.current, height), box });
    if (anchor && at) requestPan(scope, { sceneId: thing.sceneId, how: "anchor", x: at.x, y: at.y, anchor });
  });

  // As a bottom sheet it swipes down to close, as its close does (docs/design/design-v1-sheet-swipe.md section 3). It springs back while the editor says that it holds a draft, which only its own button sends (4.5). In one that sends each choice as it is made, the focus rule alone holds it (4.6).
  const drafts = useDraftRegistry();
  const swipe = useSheetSwipe(paneRef, { enabled: sheet && !hidden, onClose, item: thing.id, clip: "foot", riders: dock.riders, drafts });

  // A control that Tab brings into view stops under the header, which a mouse's step arrows and a title of two lines make taller.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    const head = pane?.querySelector<HTMLElement>(`[${STICKY_HEADER_ATTR}]`);
    if (pane && head) pane.style.scrollPaddingTop = `${head.offsetHeight}px`;
  });

  return (
    <>
      <div
        ref={paneRef}
        role="dialog"
        aria-label={props.name}
        data-map-pane=""
        data-pane-body=""
        {...props.mark}
        hidden={hidden}
        style={{ ...scrollingPaneFrame(place), ...(hidden ? { display: "none" } : null) }}
      >
        <DraftScope value={drafts}>{props.children(sheet, swipe.controls)}</DraftScope>
      </div>
      {dock.summary && place.kind === "sheet" && !hidden ? <PaneDockRow ref={dock.row} pane={paneRef} bottom={place.bottom} summary={dock.summary} onClose={onClose} /> : null}
    </>
  );
}

/**
 * The pane's box (labelPaneFrame.ts), which scrolls as a whole. Marked
 * `data-pane-body`, its Foot (components/kinds/ActionRow.tsx, `card`) stays in view at its
 * lower edge, so what ends the pane is never out of sight under it, and its
 * header stays at the upper edge (PaneHeader `sticky`), also as a question
 * over the foot makes it taller than the room over its thing. The Foot
 * brings all the air under its buttons, as much as over them, whether it
 * stays in view or stands at the card's end. So the pane has none of its own.
 */
function scrollingPaneFrame(place: PanePlacement): CSSProperties {
  // Beside a phone's cutout the wider side counts for both. What the foot's fill covers past the pane is cut off there.
  const x = place.kind === "sheet" ? `calc(max(${theme.safe.left}, ${theme.safe.right}) + ${theme.space(4)}px)` : theme.space(3);
  return { ...labelPaneFrame(place, 0), ...paneBodyPadding(theme.space(1), x, 0), overflowY: "auto", overscrollBehavior: "contain", color: theme.color.text };
}
