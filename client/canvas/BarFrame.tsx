import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { RETURN_RANK, useSheetReturnFocus } from "../components/sheetFocus.ts";
import { Icon } from "../components/Icon.tsx";
import { Act } from "../components/kinds/index.ts";
import { wear } from "../components/kinds/look.ts";
import { inPopoverBox } from "../components/Popover.tsx";
import { SCROLL_FADE_ATTR, SCROLL_FOR_MORE_PX, SCROLL_LINE_PX, ScrollForMore } from "../components/ScrollForMore.tsx";
import { useTooltip } from "../components/Tooltip.tsx";
import { GRIP_ATTR, PaneHeader, STICKY_HEADER_ATTR, type PaneHandle } from "../components/SheetHeader.tsx";
import { effectiveZoom, useLayoutSize } from "../features/device/layout.ts";
import { useUiScale } from "../features/device/settings.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { holdMapPress, useReturnOnClose } from "../lib/opener.ts";
import { bodyHoldsField, useTypingWithin } from "../lib/keyboardInset.ts";
import type { Point, Size } from "../lib/camera.ts";
import { TAP_SLOP_PX } from "../lib/gestures.ts";
import { spendEscape } from "../lib/escape.ts";
import { theme } from "../lib/theme.ts";
import { dockSlot, foldsUnderSheet, sideSheetRoom, usePublishBar } from "../pages/fold.ts";
import { useScoped } from "../state/scope.ts";
import { barKeysSlot } from "../state/shortcuts.ts";
import { sheetOpen } from "../state/panels.ts";
import { anchoredSpot, arrowStep, barDockSlot, barChrome, clampMove, clearShift, DEFAULT_SPOT, expandedRoom, expandOffered, freeArea, handleCorner, hangBox, hasSize, headerLayout, heldOrOpenMode, heldPlace, isDefaultSpot, keySize, keySpot, laneLeft, limitMet, NO_SIZE, placeBar, releaseSize, releaseSpot, fadeHeight, RESET_WORDS, RESIZE_BAND, resizeBox, resizeLimits, REST_HEIGHT, REST_TIGHT, WAYS_ROW, rowsGoOver, sizeWords, toastFootSlot, spotWords, stripSqueezed, writeSize, writeSpot, type BarFacts, type BarMode, type BarSize, type Box, type Corner, type HeaderLayout, type HeaderSummary, type ResizeLimits, type ResizePart, type RestState, type Spot, topStays, NOTE_INSET, REST_UNDER_TOP } from "./barDock.ts";
import { OPENER_ROW_ATTR } from "./openerRow.ts";
import { barShort, waysForm, cardWaysForm, type WaysForm } from "./barButtons.ts";
import { CARD_GAP } from "./CardParts.tsx";
import { useRoomView } from "../state/view.ts";
import { CutName, titleNeeds } from "../components/CutName.tsx";
import { useBoardFontEpoch } from "./boardFont.ts";
import { type Label } from "../lib/labels.ts";

/** Marks the card's top, "stays" while it does, so what scrolls into view keeps clear of it (BarFrame's measure). */
export const CARD_TOP_ATTR = "data-card-top";

/**
 * What a bar's frame hands its header and its rows: the header's handle,
 * with its grip, and stickiness, Reset while the window docks away from
 * its default (docs/design/design-v1-token-window.md 4.4), an upright phone's
 * resting strip and its Expand and Collapse (docs/design/design-v1-bar-compact.md
 * 9.2), the narrow header's grip and badge (7.1), and whether the bar is
 * short.
 */
export type FrameControls = {
  handle: PaneHandle | null;
  sticky: boolean;
  place: { moved: boolean; reset(): void; closeRef: RefObject<HTMLButtonElement | null>; onResetFocus(focused: boolean): void } | null;
  /**
   * The bar spans an upright phone: it rests as the strip or is expanded,
   * and the button left of Close switches. `scrolls` is the strip where
   * Expand is not offered, which holds the whole bar under its quick row
   * and scrolls (5.4). `words` is a strip wide enough for Expand's and
   * Collapse's words beside the chevron. Null where the bar docks or opens
   * compact.
   */
  rest: { resting: boolean; scrolls: boolean; expand(): void; collapse(): void; words: boolean } | null;
  /** The grip a button, its dots or nothing, whether the header holds the menu, and where an elevation badge goes, by the card's width (barDock.ts headerLayout). */
  header: HeaderLayout;
  /** How far from the card's top its vitals and HP rows stay while the rest scrolls, or null where the card is too short for that. */
  pinTop: number | null;
  /** How far from the card's top the row whose button opened a list stays while the list scrolls (PlayRow), and its height, or null with no list open or where that leaves the list too little room. */
  openerRow: { top: number; height: number } | null;
  /** The bar has under 300 px where it stands (barButtons.ts barShort), whatever its content. */
  short: boolean;
  /** How the open card's HP entry shows its ways (barButtons.ts cardWaysForm). */
  ways: WaysForm;
  /** Hears whether the HP field holds something (HpEntry's onHolds). */
  onHpHolds(holds: boolean): void;
  /** Stands the bar over the notices while a popover of its own is open (docs/design/design-v1-tool-options.md 7.6). */
  raiseAttach(on: boolean): void;
  raiseViewAs(on: boolean): void;
  /** The strip's own controls for its header, while the bar spans an upright phone. */
  strip: StripControls | null;
  /** The frame's place for what stands outside its scroller, which would clip it (BarHeader's note). Null outside a frame, and until it is drawn. */
  outside: HTMLElement | null;
  /** The frame is folded under a portrait sheet, its controls out of reach, so no key opens anything in it. */
  folded: boolean;
  /** Whether a row that comes with a step of the elevation goes over the stepper (barDock.ts rowsGoOver). `measured` once the bar's own height says so, not the last bar's. */
  comingRows: { over: boolean; measured: boolean };
};

/**
 * What the strip's header needs of its frame (docs/design/design-v1-bar-compact.md
 * 3.5 and 5.4): Scroll for more and the way back to the top in the
 * scrolling strip, and the alerts' summary row while it stands in the
 * header for want of a spot over the band. `width` is the strip's, in layout
 * px, which says how much of the quick row's rest the header takes
 * (barButtons.ts restHeadButtons). `ways` is how the HP entry shows its ways
 * at rest (barButtons.ts waysForm).
 */
type StripControls = { scrollMore(): void; toTop(): void; summary: HeaderSummary | null; width: number; ways: WaysForm };

/** The header outside a frame. */
const WHOLE_HEADER: HeaderLayout = { grip: "button", menu: true, badge: true };

const NO_RAISE = () => {};

export const FrameContext = createContext<FrameControls>({ handle: null, sticky: false, place: null, rest: null, header: WHOLE_HEADER, pinTop: null, openerRow: null, short: false, ways: "frame", onHpHolds: () => {}, raiseAttach: NO_RAISE, raiseViewAs: NO_RAISE, strip: null, outside: null, folded: false, comingRows: { over: false, measured: false } });

/**
 * The strip's width, in layout px, from which Expand and Collapse show
 * their words beside the chevron (docs/design/design-v1-icons-2.md 8): 374, the
 * strip of a 390 x 844 phone at 100%, and the 57 the words add to the
 * button. From there the title keeps the 252 px it has on that phone with
 * the chevron alone, the room the bar design fits the HP entry's sentences
 * to, so the words never send a sentence such as "7 damage, not Goblin 1,
 * Goblin 2" from its line to the title's two lines. That leaves the words
 * to a phone at 85%, such as 390 x 844 (443 px).
 */
const EXPAND_WORDS_MIN = 431;

/** Reset's name and tooltip, on every device. */
const RESET_LABEL = "Reset window position and size";

/**
 * A sentence of the HP entry's that the strip shows over its title or in
 * its note (docs/design/design-v1-bar-compact.md 3.3): the content measures it,
 * decides where it goes, and cuts it for the note.
 */
type RestSentence = { text: string; error: boolean; place: "title" | "note" };

/**
 * The bar's header: the grip while it docks, its name on at most two
 * lines, the elevation badge, the menu's dots, Reset while the window is away from its
 * default, Expand or Collapse while it spans an upright phone, and Close.
 * Sticky while it docks or is expanded.
 *
 * While the strip rests (docs/design/design-v1-bar-compact.md 3.3) the name takes
 * one line, where a cut keeps the creature's number (`label` is the name in
 * parts), as it does on the second of two lines, and `status`, which the content passes, the line under it. A
 * `sentence` placed "title" takes both lines in their place, and one
 * placed "note" stands on the strip's top edge, its words the field's
 * description already, so the note itself is hidden from screen readers.
 * Where Expand is not offered the header scrolls with the strip, and
 * Scroll for more takes Expand's place (5.4). The alerts' summary row,
 * where no spot is left for it over the band, stands left of that button
 * (3.5), and else what the quick row had no room for (`kept`,
 * barButtons.ts restHeadButtons).
 */
export function BarHeader(props: { title: string; label?: Label; status?: ReactNode; hidden?: string | null; sentence?: RestSentence | null; kept?: ReactNode; actions?: ReactNode; menu?: ReactElement | null; onClose(): void; closeLabel?: string }) {
  const frame = useContext(FrameContext);
  const { place, rest, strip } = frame;
  const resting = rest?.resting === true;
  // An error or a refusal brings the scrolling strip's header and quick row back into view as it comes, and leaves the strip to the viewer after (5.4, review BB-OPUS-1).
  const error = resting && props.sentence?.error === true ? props.sentence.text : null;
  const errorWas = useRef<string | null>(null);
  useLayoutEffect(() => {
    const came = error !== null && error !== errorWas.current;
    errorWas.current = error;
    if (came && rest?.scrolls) strip?.toTop();
  }, [error, rest?.scrolls, strip]);
  const summary = resting && strip?.summary ? <HeaderSummaryButton summary={strip.summary} /> : null;
  const sizeName = rest?.resting ? "Expand" : "Collapse";
  // The name on hover, keyboard focus and a long press, while the chevron stands alone.
  const sizeTip = useTooltip(sizeName);
  const nameRef = useRef<HTMLSpanElement>(null);
  const wordsRef = useRef<HTMLSpanElement>(null);
  // Whether this token's name fits whole beside Expand's words, read on the strip for each name. Unread, as for a name that changed while expanded, the chevron stands alone.
  const [nameFit, setNameFit] = useState<{ title: string; fits: boolean } | null>(null);
  const nameFits = nameFit !== null && nameFit.title === props.title && nameFit.fits;
  // Expand and Collapse change the whole bar, so they say so in words beside the chevron where the strip is wide enough, the name still fits whole and no summary stands beside them, else the chevron alone names itself (D-261024-37 amended, D-261024-46).
  const restWords = rest !== null && rest.words && nameFits && summary === null;
  useLayoutEffect(() => {
    const name = nameRef.current;
    const words = wordsRef.current;
    const button = words?.parentElement;
    if (!name || !words || !button || !rest?.words) return;
    // Text widths by ranges, which an ellipsis or a clip leaves whole, all in the screen's px.
    const textWidth = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width;
    };
    const zoom = button.offsetWidth > 0 ? button.getBoundingClientRect().width / button.offsetWidth : 1;
    const nameWidth = textWidth(name);
    const room = name.getBoundingClientRect().width;
    /*
     * Shown, the words keep their place while the name is whole. Hidden,
     * they come back only where the name keeps a pixel to spare beside the
     * room they would take: their width, the small chevron, the gap, the
     * button's padding and border, less what the chevron alone draws. The
     * pixel apart is what keeps a name right at the edge from flipping the
     * look on every render.
     */
    const fits = restWords
      ? nameWidth <= room + 0.5
      : nameWidth <= room - (textWidth(words) + (theme.icon.sm + theme.space(2) + 2 * theme.space(3) + 2 * theme.line.border) * zoom - button.getBoundingClientRect().width) - zoom;
    if (nameFit === null || nameFit.title !== props.title || nameFit.fits !== fits) setNameFit({ title: props.title, fits });
  });
  const { style: sizeLook, ...sizeMarks } = wear(restWords ? "actQuiet" : "actIcon");
  const sizeButton = !rest ? null : rest.scrolls ? (
    <Act alone="bare" icon="scrollMore" onClick={() => strip?.scrollMore()}>
      Scroll for more
    </Act>
  ) : (
    // One button in both looks, its words hidden from sight but kept as its name while the chevron stands alone, so focus stays on it as they come and go (D-261024-46).
    <>
      <button
        type="button"
        data-bar-size=""
        {...sizeMarks}
        {...(restWords ? null : sizeTip.anchor())}
        onClick={rest.resting ? rest.expand : rest.collapse}
        style={{ ...sizeLook, ...SIZE_BUTTON, padding: restWords ? `0 ${theme.space(3)}px` : 0 }}
      >
        <Icon name={rest.resting ? "chevronUp" : "chevronDown"} size={restWords ? "sm" : "md"} />
        <span ref={wordsRef} style={restWords ? undefined : VISUALLY_HIDDEN}>
          {sizeName}
        </span>
      </button>
      {restWords ? null : sizeTip.tip}
    </>
  );
  // Reset shows only while the window docks, and the size only while the bar spans, so the two never stand together.
  const beforeClose = (
    <>
      {props.menu}
      {place?.moved ? (
        <Act alone="bare" icon="windowHome" onClick={place.reset} onFocus={() => place.onResetFocus(true)} onBlur={() => place.onResetFocus(false)}>
          {RESET_LABEL}
        </Act>
      ) : (
        <>
          {summary ?? (resting ? props.kept : null)}
          {sizeButton}
        </>
      )}
    </>
  );
  const { grip } = frame.header;
  const handle = frame.handle && grip !== "button" ? { ...frame.handle, grip: { ...frame.handle.grip, drawn: grip } } : frame.handle;
  const sentence = resting ? (props.sentence ?? null) : null;
  const status = resting && props.status !== undefined ? props.status : null;
  const name = { label: props.label ?? { name: props.title }, fontPx: theme.font.input, weight: theme.weight.bold };
  const title =
    sentence?.place === "title" ? (
      <span style={{ ...SENTENCE_LINES, fontSize: theme.font.small, fontWeight: theme.weight.regular, color: sentence.error ? theme.color.dangerText : theme.color.text }}>{sentence.text}</span>
    ) : status !== null ? (
      <>
        <CutName ref={nameRef} {...name} />
        <span style={{ ...UNDER_NAME, color: theme.color.textMuted, fontSize: theme.font.small, fontWeight: theme.weight.regular }}>{status}</span>
      </>
    ) : props.hidden && !resting ? (
      // The name keeps to one line over it, so hiding a creature moves nothing under the head.
      <>
        <CutName {...name} />
        <span style={{ ...UNDER_NAME, color: theme.color.textMuted, fontSize: theme.font.small, fontWeight: theme.weight.regular }}>{props.hidden}</span>
      </>
    ) : props.label ? (
      <CutName {...name} lines={2} />
    ) : (
      props.title
    );
  return (
    <>
      <PaneHeader
        title={title}
        actions={props.actions}
        beforeClose={beforeClose}
        onClose={props.onClose}
        closeLabel={props.closeLabel}
        closeRef={place?.closeRef}
        handle={handle ?? undefined}
        sticky={frame.sticky}
        lines={status === null && sentence?.place !== "title" ? 2 : undefined}
      />
      {sentence?.place === "note" && frame.outside
        ? createPortal(
            <div aria-hidden data-rest-note="" style={{ ...NOTE_BOX, color: sentence.error ? theme.color.dangerText : theme.color.text }}>
              <span style={SENTENCE_LINES}>{sentence.text}</span>
            </div>,
            frame.outside,
          )
        : null}
    </>
  );
}

const SIZE_BUTTON: CSSProperties = { flex: "none", position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(2) };

/** Under the name in the card's head while players don't see the creature. */
export const HIDDEN_WORDS = "Hidden from players";

/** The line under the name in the header's title, cut with an ellipsis. */
const UNDER_NAME: CSSProperties = { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

/** A sentence over the title's two lines, or the note's: never more than two, on the status line's 18 px lines. */
export const SENTENCE_LINES: CSSProperties = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "normal", lineHeight: "18px", overflowWrap: "anywhere" };

/**
 * The strip's note (3.3): on its top edge across the frame, its words
 * barDock.ts NOTE_INSET in from each side and 8 px from its top and foot, so two
 * lines take the 52 px the band and the gap hold above the strip. It is
 * drawn in the frame and not in the scroller, which places what it holds
 * (globals.css) and would clip it whole.
 */
const NOTE_BOX: CSSProperties = {
  position: "absolute",
  left: -theme.line.border,
  right: -theme.line.border,
  bottom: "100%",
  boxSizing: "border-box",
  padding: `${theme.space(2)}px ${NOTE_INSET}px`,
  background: theme.color.surface,
  border: `${theme.line.border}px solid ${theme.color.border}`,
  borderRadius: theme.radius.lg,
  boxShadow: theme.shadow.pane,
  fontSize: theme.font.small,
  pointerEvents: "none",
};

/** The alerts' summary row standing in the strip's header (3.5): its count, named and tipped by its words, with the row's own tap. */
function HeaderSummaryButton(props: { summary: HeaderSummary }) {
  const tip = useTooltip(props.summary.name);
  return (
    <>
      <button
        type="button"
        data-rest-summary=""
        aria-label={props.summary.name}
        onClick={props.summary.press}
        {...tip.anchor()}
        style={{
          flex: "none",
          width: theme.touch,
          height: theme.touch,
          borderRadius: theme.radius.md,
          border: `${theme.line.border}px solid ${theme.color.warning}`,
          background: theme.color.warningFill,
          color: theme.color.text,
          fontFamily: theme.font.body,
          fontSize: theme.font.body14,
          fontWeight: theme.weight.bold,
          cursor: "pointer",
        }}
      >
        {props.summary.count}
      </button>
      {tip.tip}
    </>
  );
}

/** The least room in which a card keeps its vitals and HP rows in place: their 236 px with the header, and about as much again under them for the rest. */
const PIN_ROOM = 464;

/** How long the window's keys rest before its status speaks. */
const KEYS_REST_MS = 500;

/**
 * A drag in progress: a move of the window by its header or grip, or a
 * resize by its handle or a band, with the pointer, where it went down,
 * the box the window had then and has now, and the limits a resize meets.
 */
type Drag = { kind: "move" | ResizePart; pointerId: number; el: HTMLElement; x: number; y: number; start: Box; box: Box | null; limits: ResizeLimits };

/**
 * Where a bar sits (docs/design/design-v1-bar-dock.md). From 600 layout px up, and
 * on a phone on its side, it docks in the map's free area as the token
 * window, at the top right unless the viewer moved it there by its
 * header, its grip or the grip's arrow keys, and this device remembers
 * the spot (`rvtt.tokenBarSpot`, barDock.ts). Reset in its header brings
 * it home (docs/design/design-v1-token-window.md 4). A
 * phone held upright rests it as a strip at the foot of the map's free
 * area, 114 px tall, or 162 with a row for the HP entry's ways, which never
 * follows its token, and Expand grows it up
 * from the same foot (docs/design/design-v1-bar-compact.md). Where Expand would
 * add less than a header, the strip scrolls to the rest of the bar instead.
 * A screen too short for either opens it compact: a taller overlay over
 * the Multi-select bar, and over the toolbar when even that is short,
 * which scrolls as a whole and does not move. In each, a bar that meets
 * the fight alerts column across shares the right lane with it
 * (barDock.ts shareLane), and once it is drawn it publishes its box for
 * the column, the notices and the camera.
 *
 * It scrolls inside when its content outgrows its room, with a "Scroll
 * for more" fade at the bottom while anything is hidden, so Duplicate or
 * Delete never sit out of view without a hint. The fade keeps off the HP
 * rows, lower where they leave it less room (barDock.ts fadeHeight), and
 * once a number is typed the card shows every button that takes it. While it docks or is
 * expanded its header sticks to the top, so the handle and Close never
 * scroll away. The resting strip draws no fade, and its scrolling form's
 * header scrolls with it, Scroll for more in Expand's place.
 *
 * The strip clears its own token once, by moving the map, as the viewer
 * opens it or shows another token in it, and as it comes back after a
 * drop: it consumes the dock store's `clearRequest`, which Stage sets for
 * those alone (3.6). Expand clears the expanded bar's token the same way.
 *
 * Under a portrait sheet it folds (pages/fold.ts, docs/design/design-v1-visual.md
 * 3.2.1): the frame takes the `hidden` attribute, which the global
 * `[hidden]` rule keeps over the body's inline `display: grid`, so its
 * controls leave the focus order and the accessibility tree while the body
 * stays mounted. A half-typed HP entry, an open Conditions drawer and an
 * armed Delete all survive the fold. Meanwhile the dock on the sheet's edge shows the bar's name with Show and Close
 * (`dock`), and once the sheet closes the frame is where focus returns,
 * after a roll card the sheet was hiding (components/sheetFocus.ts).
 */
export function BarFrame(props: {
  /** The ways that the bar's HP entry has, or null where it has no entry. */
  hpAccess: "all" | "relative" | null;
  anchor: Point;
  viewport: Size;
  /** How far the token's top stands above `anchor` as drawn (barDock.ts clearShift's `tokenHeight`). */
  tokenHeight: number;
  /** What the bar opened for: the token's id, or "group". */
  opening: string;
  onShift?(shiftAt: (down: number) => number, dropped: boolean): void;
  onClearWindow?(tokenId: string): void;
  label: string;
  dock: { text: string; who?: Label; show: string; closeLabel: string; close(): void };
  children: ReactNode;
}) {
  const layout = useLayoutSize();
  const zoom = useUiScale();
  const anySheet = useRoomView((s) => sheetOpen(s.local));
  const foldDock = useScoped(dockSlot);
  const full = useStore(foldDock, (s) => s.sheetFull);
  // "View as a player" reads this device's spot and size and keeps its own changes to itself, since nothing done there is saved.
  const preview = usePreview() !== null;
  const dockStore = useScoped(barDockSlot);
  const measured = useStore(dockStore, (s) => s.chrome);
  const lasting = useStore(dockStore, (s) => s.lasting);
  const chrome = useMemo(() => barChrome({ chrome: measured, lasting }), [measured, lasting]);
  // While someone types with the on-screen keyboard up, the bar is placed over it (barDock.ts Typing).
  const typing = useStore(dockStore, (s) => s.typing);
  // Beside a sideways sheet that leaves it too little room for its header, the window folds into the sheet's header (docs/design/design-v1-token-window.md 7.1).
  const folded = foldsUnderSheet({ ...layout, sheetOpen: anySheet, full, sideRoom: sideSheetRoom(props.viewport, chrome) });
  const spot = useStore(dockStore, (s) => s.spot);
  const size = useStore(dockStore, (s) => s.size);
  const finePointer = useStore(dockStore, (s) => s.finePointer);
  const width = useStore(dockStore, (s) => s.defaultWidth);
  const column = useStore(dockStore, (s) => s.column);
  const foot = useStore(dockStore, (s) => s.foot);
  const heldMode = useStore(dockStore, (s) => s.heldMode);
  const cardAt = useStore(dockStore, (s) => s.cardAt);
  const expanded = useStore(dockStore, (s) => s.expanded);
  const expandedHeight = useStore(dockStore, (s) => s.expandedHeight);
  const clearRequest = useStore(dockStore, (s) => s.clearRequest);
  const headerSummary = useStore(dockStore, (s) => s.headerSummary);
  /*
   * An upright phone's strip (docs/design/design-v1-bar-compact.md 2 and 3): its
   * mode as held or as the opening rule gives it, the foot it stands on (a
   * roll card that would take the free area under 148 folds into the
   * alerts instead, stripSqueezed), whether Expand is offered there, and
   * whether it rests, is expanded or scrolls where Expand is not offered.
   * A bar expanded when Expand stops being offered keeps `expanded` and
   * scrolls until it is offered again.
   */
  const spans = heldOrOpenMode({ layout, free: freeArea(props.viewport, chrome, foot), foot, cardAt, heldMode }) === "span";
  const restFoot = spans && stripSqueezed({ viewport: props.viewport, chrome, foot, held: true }) ? 0 : foot;
  const stripFree = freeArea(props.viewport, chrome, restFoot);
  const offered = spans && expandOffered({ layout, free: stripFree });
  const waysAs = props.hpAccess === null ? null : waysForm({ layout, free: stripFree, access: props.hpAccess });
  const ways = waysAs === "frame";
  const restState: RestState = spans && expanded && offered ? "expanded" : "rest";
  const scrolls = spans && !offered;
  const barRef = useRef<HTMLDivElement>(null);
  // State, not a ref, so what stands there is drawn once it is on the page.
  const [outside, setOutside] = useState<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [barHeight, setBarHeight] = useState(() => dockStore.getState().lastHeight);
  // The content has been measured, not taken from the last bar's height.
  const [contentMeasured, setContentMeasured] = useState(false);
  const [clipped, setClipped] = useState(false);
  const [pad, setPad] = useState({ header: 0, top: 0, row: 0, bottom: 0 });
  const [stays, setStays] = useState(true);
  /** The HP field holds something, so the buttons under it take a press. */
  const [typed, setTyped] = useState(false);
  const typedNow = useRef(typed);
  typedNow.current = typed;
  /** How tall the fade may stand without lying over an HP row that takes a press, or 0. */
  const [fade, setFade] = useState(SCROLL_FOR_MORE_PX);
  const [status, setStatus] = useState("");
  const statusSeq = useRef(0);
  const handleDescription = useId();
  // The handle is an icon alone on a computer, so it names itself in the shared tooltip, on hover and on keyboard focus (docs/design/design-v1-icons.md 3.2).
  const handleTip = useTooltip("Resize window");
  /*
   * What the window's status says after its keys or Reset. It is cleared,
   * then set on the next frame, so the same words twice are spoken again
   * rather than heard as no change. A drop clears it, so it never names a
   * place the window has left.
   */
  const say = (text: string) => {
    const id = ++statusSeq.current;
    setStatus("");
    if (!text) return;
    requestAnimationFrame(() => {
      if (statusSeq.current === id) setStatus(text);
    });
  };
  // Spoken once the keys rest, so a held key is heard once, from where they left the window.
  const restTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sayAtRest = (words: () => string) => {
    if (restTimer.current !== null) clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => {
      restTimer.current = null;
      say(words());
    }, KEYS_REST_MS);
  };
  useEffect(
    () => () => {
      if (restTimer.current !== null) clearTimeout(restTimer.current);
    },
    [],
  );
  const [dragBox, setDragBox] = useState<Box | null>(null);
  const dragRef = useRef<Drag | null>(null);
  // A closed sibling can mount or unmount while a popover is open. It must clear only its own raise.
  const [attachRaised, setAttachRaised] = useState(false);
  const [viewAsRaised, setViewAsRaised] = useState(false);
  useSheetReturnFocus(barRef, RETURN_RANK.tokenBar);
  // Closed with focus inside, by Close, Escape or a selection let go of, focus goes back to what opened the window, else the map. The next token's window takes it in place of this one (D-261222-092).
  useReturnOnClose(barRef, { successor: () => foldDock.getState().bar?.frame.current ?? null });
  usePublishBar({ label: props.label, ...props.dock, frame: barRef });
  useHpDigits(barRef, folded);
  /*
   * The content's whole height, whether anything is cut off below, and the
   * scroll padding that keeps a control scrolled into view clear of what
   * stays above, the header and the HP rows, and the "Scroll for more" fade
   * below (5.7).
   */
  const measure = () => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    // Folded, the bar has no size: it keeps the last one it had, for where it unfolds.
    if (!scroller || !content || content.offsetHeight === 0) return;
    const height = content.offsetHeight + 2;
    setBarHeight(height);
    setContentMeasured(true);
    if (dockStore.getState().lastHeight !== height || dockStore.getState().stripWays !== ways) dockStore.setState({ lastHeight: height, stripWays: ways });
    const cut = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 4;
    setClipped(cut);
    const header = content.querySelector<HTMLElement>(`[${STICKY_HEADER_ATTR}]`);
    // The fade is the scroller's last child where it draws, a zero-height row whose one child is the drawn fade.
    const last = scroller.lastElementChild;
    const drawnFade = cut && last instanceof HTMLElement && last.hasAttribute(SCROLL_FADE_ATTR) ? (last.firstElementChild as HTMLElement | null) : null;
    const headerHeight = header?.offsetHeight ?? 0;
    const top = content.querySelector<HTMLElement>(`[${CARD_TOP_ATTR}]`);
    const pinned = top?.getAttribute(CARD_TOP_ATTR) === "stays";
    // Less the room it keeps under its rows while it stays, so its height is the same either way.
    const topHeight = top ? top.offsetHeight - (pinned ? theme.space(2) : 0) : 0;
    setStays((was) => topStays(was, { scrolled: scroller.scrollTop, top: headerHeight + topHeight, room: scroller.clientHeight }));
    const above = headerHeight + (pinned ? top.offsetHeight : 0);
    const opener = content.querySelector<HTMLElement>(`[${OPENER_ROW_ATTR}]`)?.offsetHeight ?? 0;
    const next = { header: headerHeight, top: above, row: scroller.clientHeight - above - opener >= REST_UNDER_TOP ? opener : 0, bottom: drawnFade?.offsetHeight ?? 0 };
    setPad((prev) => (prev.header === next.header && prev.top === next.top && prev.row === next.row && prev.bottom === next.bottom ? prev : next));
    // The buttons under the field take nothing until it holds something, so till then the fade keeps off the field's own row alone.
    const rows = content.querySelector<HTMLElement>("[data-hp-rows]");
    const pressed = typedNow.current ? rows : rows?.firstElementChild;
    if (!pressed) return setFade(SCROLL_FOR_MORE_PX);
    const [box, own] = [scroller.getBoundingClientRect(), pressed.getBoundingClientRect()];
    const by = effectiveZoom(scroller, box.width);
    setFade(fadeHeight({ top: (own.top - box.top) / by, bottom: (own.bottom - box.top) / by }, { room: scroller.clientHeight, fade: SCROLL_FOR_MORE_PX, least: SCROLL_LINE_PX }));
  };
  // One wrapper holds every section, so a section that opens after the bar does (the conditions drawer, death saves) resizes it too.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  // Every mode places a bar, so a placement always comes back. While someone types in it, it keeps its mode: a page a browser shrinks for its keyboard would turn it compact under the field (docs/design/design.md 14.4).
  const typingHere = useTypingWithin(barRef);
  const lastMode = useRef<BarMode | null>(null);
  /*
   * Where its body under the bars is too short for the field typed in and
   * what goes with it, as a window on a phone held sideways at 130%, it
   * takes the visible area from its top, over the bars, until the keyboard
   * closes: never as focus moves on to Spend, which a tap would miss.
   */
  const [overBars, setOverBars] = useState(false);
  const placed = placeBar({ layout, viewport: props.viewport, chrome, foot, spot, height: barHeight, column, width, size, resizable: finePointer, heldMode, cardAt, state: restState, expandedHeight, restFoot, ways, typing, keepMode: typingHere ? lastMode.current : null, overBars: overBars && typing !== null })!;
  lastMode.current = placed.mode;
  const { free, mode, resizable } = placed;
  // Over the keyboard the room is the field's: no "Scroll for more" lies over it or what goes with it.
  const fades = clipped && fade > 0 && !(mode === "span" && restState === "rest") && !(typingHere && typing !== null);
  // The fade's height, once it shows or goes, what the top covers, once it stays or scrolls, and the HP rows the fade keeps off.
  useLayoutEffect(measure, [fades, fade, stays, typed]);
  useLayoutEffect(() => {
    if (typing === null) setOverBars(false);
    // Once the scroll padding has dropped the fade that went, as bodyHoldsField reads it.
    else if (!overBars && !(pad.bottom > 0 && !fades) && scrollRef.current && bodyHoldsField(scrollRef.current, theme.space(2)) === false) setOverBars(true);
  });
  /*
   * A number just typed, with no keyboard over the page, brings the buttons
   * under the field up where the card's foot cuts them, and so does a change
   * of the card's room. Over a keyboard the field's own scroll does
   * (lib/keyboardInset.ts).
   */
  const bare = typed && typing === null && !(mode === "span" && restState === "rest");
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const rows = scroller?.querySelector("[data-hp-rows]");
    if (!bare || !scroller || !rows) return;
    const [box, own] = [scroller.getBoundingClientRect(), rows.getBoundingClientRect()];
    const by = effectiveZoom(scroller, box.width);
    const cut = (own.bottom - box.top) / by + theme.space(1) - scroller.clientHeight;
    if (cut > 0) scroller.scrollTop += Math.min(cut, Math.max(0, (own.top - box.top) / by - pad.header));
  }, [bare, placed.hang.room]);
  // The strip and the expanded bar draw exactly their room, never their content's height (3.1).
  const drawnHeight = mode === "span" ? placed.hang.room : barHeight;

  // Actions in the Multi-select bar shows the bar and focuses its frame, once it is drawn.
  useLayoutEffect(() => {
    if (!dockStore.getState().focusFrame) return;
    dockStore.setState({ focusFrame: false });
    if (!folded) barRef.current?.focus({ preventScroll: true });
  }, [folded, dockStore]);

  /*
   * The box the bar draws, for the column, the notices and the camera. A
   * drag or a resize publishes nothing new until it ends, so the column does
   * not jump as the bar passes under it. Only a drag that moved holds it
   * back: a plain press on the header publishes as ever, and the end of a
   * drag, dropped, put back by Escape or cancelled, publishes the latest,
   * alerts that arrived meanwhile included.
   */
  const facts: BarFacts | null = folded ? null : { box: hangBox(placed.hang, drawnHeight), mode, lane: placed.lane, laneLeft: laneLeft(free), freeRight: free.left + free.width, ...(mode === "span" && restState === "rest" ? { rests: true } : null), ...(resizable ? { resizes: true } : null) };
  const factsKey = facts ? JSON.stringify(facts) : "";
  const dragging = dragBox !== null;
  useLayoutEffect(() => {
    if (dragging) return;
    dockStore.setState({ bar: facts });
    // The facts are read through factsKey, which changes exactly when they do.
  }, [factsKey, dockStore, dragging]);
  useLayoutEffect(() => () => dockStore.setState({ bar: null }), [dockStore]);

  const setSpot = (next: Spot) => {
    dockStore.setState({ spot: next });
    if (!preview) writeSpot(next);
  };
  const setSize = (next: BarSize) => {
    dockStore.setState({ size: next });
    if (!preview) writeSize(next);
  };

  /*
   * The strip's mode is held from the moment it shows (2), so a free area
   * that shrinks later never turns it compact. Stage lets it go as the
   * selection goes, the screen turns or the interface size changes.
   */
  useLayoutEffect(() => {
    if (mode === "span" && dockStore.getState().heldMode !== "span") dockStore.setState({ heldMode: "span" });
  }, [mode, dockStore]);

  /*
   * Expand and Collapse (5.3). The expanded bar's height is worked out at
   * Expand, for each new token (each token's bar is a frame of its own)
   * and on a change of the map's frame, from its content then, and frozen
   * otherwise (5.1, review BC-OPUS-8): a stat block that loads late or a
   * drawer opened inside scrolls under Scroll for more. The dock store
   * keeps what it was worked out for, since a drag unmounts the frame
   * and the bar it shows again is the same token's (3.6). Collapse moves
   * nothing (R3). Expand moves the map once, as a clear request does, for
   * the expanded bar's top (5.2).
   */
  const expand = () => {
    shiftOnExpand.current = true;
    dockStore.setState({ expanded: true, expandedHeight: null, expandedFor: null });
  };
  const collapse = () => dockStore.setState({ expanded: false, expandedHeight: null, expandedFor: null });
  const shiftOnExpand = useRef(false);
  // The column's content counts, since a card that comes after the first changes the room it leaves (barDock.ts firstFoot).
  const frozenKey = JSON.stringify([props.opening, layout.width, layout.height, props.viewport.width, props.viewport.height, chrome, restFoot, ways, column ? [column.top, column.first, column.content] : null]);
  useLayoutEffect(() => {
    if (restState !== "expanded") return;
    const content = contentRef.current;
    if (dockStore.getState().expandedFor === frozenKey || !content || content.offsetHeight === 0) return;
    const height = expandedRoom({ layout, free: stripFree, column, content: content.offsetHeight + 2 * theme.line.border, ways });
    dockStore.setState({ expandedHeight: height, expandedFor: frozenKey });
  });

  /*
   * The clearing move (3.6, 5.2): once for each clear request this frame
   * can use, as the viewer opens the bar, shows another token in it or
   * drops a token, and once at the Expand press, after the expanded bar's
   * height is known and before paint. The move clears the token's label
   * of the bar's top and goes through Stage, which bounds it by the
   * camera's limits (lib/camera.ts barShift). An expanded bar clears the
   * token of its own top, its frozen height, and stays expanded, a drop
   * included (5.3, D-261024-22). Any other window stands beside the map or
   * over a side of it, so once its height is known Stage moves the map
   * clear of it (`onClearWindow`), except after a drop. A folded one drops
   * a request. A request for another token is not this frame's.
   */
  const toasts = useScoped(toastFootSlot);
  const [waited, setWaited] = useState<typeof clearRequest>(null);
  useLayoutEffect(() => {
    const request = clearRequest;
    if (request === null && !shiftOnExpand.current) return;
    const wait = request !== null && request !== waited ? clearWaitMs() : 0;
    if (wait > 0) {
      const timer = setTimeout(() => setWaited(request), wait);
      return () => clearTimeout(timer);
    }
    const mine = request !== null && (props.opening === "group" || request.tokenId === props.opening);
    if (request !== null && mine && mode !== "span" && !folded && request.drop !== true) {
      if (!contentMeasured) return;
      dockStore.setState({ clearRequest: null });
      props.onClearWindow?.(request.tokenId);
      return;
    }
    const usable = mode === "span" && !folded;
    if (usable && restState === "expanded" && expandedHeight === null) return;
    const asked = usable && (shiftOnExpand.current || mine);
    shiftOnExpand.current = false;
    if (request !== null) dockStore.setState({ clearRequest: null });
    if (!asked) return;
    const top = hangBox(placed.hang, placed.hang.room).top;
    const { anchor, tokenHeight } = props;
    const toastFoot = toasts.foot;
    props.onShift?.((down) => clearShift({ anchor: { ...anchor, y: anchor.y + down }, tokenHeight, free: stripFree, barTop: top, toastFoot }), request?.drop === true);
    // Read as the request comes, from the frame as it stands then.
  }, [clearRequest, restState, expandedHeight, mode, folded, waited, contentMeasured]);

  // A request left when the frame goes is for a bar no longer shown: a close, a switch away from Select, a drag's start or a blackout.
  useLayoutEffect(
    () => () => {
      if (dockStore.getState().clearRequest !== null) dockStore.setState({ clearRequest: null });
    },
    [dockStore],
  );
  /*
   * Escape or a cancelled pointer during a drag or a resize puts the window
   * back as the drag began and keeps it open, storing nothing. A press on
   * the header focuses the frame, so the header never sees the key: a
   * capture listener on the window, there only while a drag is under way,
   * takes it first, and its preventDefault leaves Room's Escape
   * (RoomChrome.tsx useEscape) alone.
   */
  const endDrag = useRef(() => {});
  const onEscape = useRef((e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    spendEscape(e);
    endDrag.current();
  });
  endDrag.current = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    window.removeEventListener("keydown", onEscape.current, true);
    if (drag?.el.hasPointerCapture(drag.pointerId)) drag.el.releasePointerCapture(drag.pointerId);
    setDragBox(null);
  };
  useEffect(() => () => window.removeEventListener("keydown", onEscape.current, true), []);
  // A rotation that changes how the window opens ends a drag under way, storing nothing (5.4).
  useEffect(() => {
    if (dragRef.current) endDrag.current();
  }, [mode, resizable]);
  const layerBox = (el: HTMLElement): Box | null => {
    const layer = el.offsetParent;
    if (!layer) return null;
    const r = el.getBoundingClientRect();
    const l = layer.getBoundingClientRect();
    return { left: (r.left - l.left) / zoom, top: (r.top - l.top) / zoom, width: r.width / zoom, height: r.height / zoom };
  };

  /** A press that may become a move of the window, or a resize by its handle or a band. */
  const startDrag = (e: ReactPointerEvent<HTMLElement>, kind: Drag["kind"]) => {
    const frame = barRef.current;
    const start = frame ? layerBox(frame) : null;
    if (!start) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const limits = resizeLimits({ box: start, corner: spot.corner, room: placed.room, defaultWidth: width, content: barHeight });
    dragRef.current = { kind, pointerId: e.pointerId, el: e.currentTarget, x: e.clientX, y: e.clientY, start, box: null, limits };
  };
  const dragMove = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    // A short press moves and resizes nothing: the window changes once the pointer passes the slop a tap on the map has.
    if (!drag.box && Math.hypot(dx, dy) <= TAP_SLOP_PX) return;
    if (!drag.box) window.addEventListener("keydown", onEscape.current, true);
    drag.box =
      drag.kind === "move"
        ? clampMove({ ...drag.start, left: drag.start.left + dx / zoom, top: drag.start.top + dy / zoom }, free, resizable)
        : resizeBox({ start: drag.start, corner: spot.corner, part: drag.kind, dx: dx / zoom, dy: dy / zoom, limits: drag.limits });
    setDragBox(drag.box);
  };
  const dragUp = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.box && drag.kind === "move") {
      setSpot(releaseSpot(drag.box, free));
      say("");
    } else if (drag.box) {
      // The anchored edges keep the spot's corner, and the far edges store the new size (5.4).
      setSize(releaseSize({ stored: size, start: drag.start, box: drag.box, defaultWidth: width, tallest: drag.limits.maxHeight }));
      setSpot(anchoredSpot(drag.box, free, spot.corner));
      revealFocusSoon.current = true;
    }
    endDrag.current();
  };
  const dragCancel = (e: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) endDrag.current();
  };
  /*
   * After a resize ends, a focused control the new size hides scrolls into
   * view, inside the scroll padding (5.8). It runs after the render that
   * draws the new size.
   */
  const revealFocusSoon = useRef(false);
  useLayoutEffect(() => {
    if (!revealFocusSoon.current) return;
    revealFocusSoon.current = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && scrollRef.current?.contains(active)) active.scrollIntoView({ block: "nearest" });
  });

  const handle: PaneHandle | null =
    mode === "dock"
      ? {
          dragging: dragBox !== null,
          onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
            if (e.button !== 0 || dragRef.current) return;
            // The grip is a button that takes the drag too. The header's other buttons keep their presses, and so does the open menu of its dots, whose lines are no buttons.
            if (e.target instanceof Element && (inPopoverBox(e.target) || (e.target.closest("button, a, input, select, textarea") && !e.target.closest(`[${GRIP_ATTR}]`)))) return;
            startDrag(e, "move");
          },
          onPointerMove: dragMove,
          onPointerUp: dragUp,
          onPointerCancel: dragCancel,
          grip: {
            label: "Move window",
            description: "Drag to move the window. With this focused, the arrow keys move it, and Shift moves it faster. Reset, beside Close, puts it back.",
            onKeyDown: moveByKeys,
          },
        }
      : null;
  /*
   * The grip's arrow keys (docs/design/design-v1-token-window.md 4.3): each step
   * starts from the box as drawn, so a step the lane took back starts from
   * where the lane put the window, is clamped into its room, and is stored
   * at once as the nearest corner's spot, unsnapped. The handled key's
   * default is prevented, so the room's shortcuts pass over it and no
   * selected token moves. Escape is left to close the bar.
   */
  function moveByKeys(e: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = arrowStep(e.key, e.shiftKey);
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const frame = barRef.current;
    const box = frame ? layerBox(frame) : null;
    if (!box) return;
    setSpot(keySpot(clampMove({ ...box, left: box.left + step.dx, top: box.top + step.dy }, free, resizable), free));
    sayAtRest(() => spotWords(dockStore.getState().spot));
  }
  /*
   * The handle's arrow keys (5.5) move its corner 8 px, or 64 with Shift,
   * with the sense of a drag of it, and store each press at once, unsnapped.
   * A press against a limit changes nothing, and the status says which.
   */
  function resizeByKeys(e: ReactKeyboardEvent<HTMLButtonElement>) {
    const step = arrowStep(e.key, e.shiftKey);
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const frame = barRef.current;
    const box = frame ? layerBox(frame) : null;
    if (!box) return;
    const limits = resizeLimits({ box, corner: spot.corner, room: placed.room, defaultWidth: width, content: barHeight });
    const next = resizeBox({ start: box, corner: spot.corner, part: "corner", dx: step.dx, dy: step.dy, limits });
    const limit = limitMet({ start: box, box: next, dx: step.dx, dy: step.dy, corner: spot.corner, limits });
    if (Math.abs(next.width - box.width) > 0.5 || Math.abs(next.height - box.height) > 0.5) {
      setSize(keySize({ stored: size, start: box, box: next, defaultWidth: width, tallest: limits.maxHeight }));
      setSpot(anchoredSpot(next, free, spot.corner));
      revealFocusSoon.current = true;
    }
    sayAtRest(() => sizeWords(next, limit));
  }
  // A size stored on a device whose window does not resize counts as none (4.4).
  const moved = !isDefaultSpot(spot) || (finePointer && hasSize(size));
  /*
   * Reset leaves with the press that brings the window home, or with a drag
   * back to its default. Whatever takes it away while it has focus, focus
   * goes to Close rather than to the page (4.4).
   */
  const resetFocused = useRef(false);
  useLayoutEffect(() => {
    if (moved || !resetFocused.current) return;
    resetFocused.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) closeRef.current?.focus();
  }, [moved]);
  const place: FrameControls["place"] =
    mode === "dock"
      ? {
          moved,
          closeRef,
          onResetFocus: (focused) => {
            resetFocused.current = focused;
          },
          reset: () => {
            // Reset goes away with the press, so focus moves to Close first.
            resetFocused.current = false;
            closeRef.current?.focus();
            setSpot(DEFAULT_SPOT);
            setSize(NO_SIZE);
            say(RESET_WORDS);
          },
        }
      : null;
  // Read from where the bar stands at rest, never from its content or a drag under way, so the short layout, an opened "More stats" and a resize never flip it mid-gesture.
  const room = { layout, viewport: props.viewport, chrome, foot, restFoot, anchor: props.anchor, spot, column, width, size, resizable: finePointer, heldMode, cardAt };
  const short = barShort(room);
  // Its font arrives after the first draw, and the widths with it.
  useBoardFontEpoch();
  const header = headerLayout(placed.hang.width, finePointer, props.dock.who && titleNeeds(props.dock.who, theme.font.input, theme.weight.bold));
  const scrollsWhole = mode === "compact" || scrolls;
  const pinTop = scrollsWhole || placed.hang.room < PIN_ROOM || !stays ? null : pad.header;
  const rest: FrameControls["rest"] = mode === "span" ? { resting: restState === "rest", scrolls, expand, collapse, words: placed.hang.width >= EXPAND_WORDS_MIN } : null;
  /*
   * The scrolling strip (5.4): Scroll for more brings the row at its foot
   * to its top, its window less a quick row, and the header and quick row
   * come back as the HP field takes focus or an error shows.
   */
  const toTop = () => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollTop = 0;
  };
  const strip: StripControls | null =
    mode === "span"
      ? {
          scrollMore: () => {
            const scroller = scrollRef.current;
            if (scroller) scroller.scrollBy({ top: Math.max(0, scroller.clientHeight - theme.touch) });
          },
          toTop,
          summary: headerSummary,
          width: placed.hang.width,
          ways: waysAs ?? "frame",
        }
      : null;
  const controls: FrameControls = { handle, sticky: mode === "dock" || (mode === "span" && !scrolls), place, rest, header, pinTop, openerRow: pad.row > 0 ? { top: pad.top, height: pad.row } : null, short, ways: cardWaysForm({ short, width: placed.hang.width }), onHpHolds: setTyped, raiseAttach: setAttachRaised, raiseViewAs: setViewAsRaised, strip, outside, folded, comingRows: { over: rowsGoOver(placed.hang, mode, barHeight), measured: contentMeasured } };

  const { hang } = placed;
  // Placed on the page as it is while someone types, which a browser may have made shorter than the room it keeps (barDock.ts Typing).
  const pageHeight = typing ? typing.page : props.viewport.height;
  const where = dragBox
    ? heldPlace(dragBox, spot.corner, props.viewport)
    : mode === "span"
      ? { left: hang.left, bottom: pageHeight - hang.at, width: hang.width, height: hang.room }
      : hang.anchor === "top"
        ? { left: hang.left, top: hang.at, width: hang.width, maxHeight: hang.room }
        : { left: hang.left, bottom: pageHeight - hang.at, width: hang.width, maxHeight: hang.room };
  // The resting strip's paddings and gap, which give way in that order where the free area makes it shorter than it is with all its room (3.1).
  const pads = mode === "span" && restState === "rest" ? stripPads(hang.room, ways) : null;
  // The handle stands at the corner opposite the spot's, and its bands along the two edges that meet there (5.3).
  const handleAt = handleCorner(spot.corner);
  const resizeHandlers = (kind: ResizePart) => ({
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (e.button !== 0 || dragRef.current) return;
      startDrag(e, kind);
    },
    onPointerMove: dragMove,
    onPointerUp: dragUp,
    onPointerCancel: dragCancel,
  });
  const corner = resizeHandlers("corner");
  return (
    <div
      ref={barRef}
      role="dialog"
      aria-label={props.label}
      hidden={folded}
      data-bar-mode={mode}
      data-bar-state={mode === "span" ? (scrolls ? "scrolls" : restState) : undefined}
      // Focusable from script, not by Tab: the dock's Show, a closing sheet and Actions move focus here, which announces the bar and opens no keyboard. The home Escape from a field in it goes to (lib/opener.ts homeOf).
      tabIndex={-1}
      data-focus-home=""
      style={{
        position: "absolute",
        ...where,
        // The frame keeps the box, and a scroller inside it scrolls, so the handle and its bands stand outside what scrolls and clips (5.7).
        display: "flex",
        flexDirection: "column",
        background: theme.color.surface,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        borderRadius: theme.radius.lg,
        boxShadow: theme.shadow.pane,
        color: theme.color.text,
        fontSize: theme.font.body14,
        // The group bar often stands over the tokens it names, so a mouse drag that starts on it selects none of its words (LP53).
        ...(props.opening === "group" ? { userSelect: "none" as const, WebkitUserSelect: "none" as const } : {}),
        zIndex: attachRaised || viewAsRaised ? theme.z.popover : overBars && typing !== null ? theme.z.overBars : mode === "compact" ? theme.z.barOverlay : theme.z.pane,
      }}
    >
      <div
        ref={scrollRef}
        data-bar-scroll=""
        onScroll={measure}
        onFocus={(e) => {
          // The HP field taking focus brings the scrolling strip's header and quick row back into view (5.4).
          if (scrolls && e.target instanceof Element && e.target.closest("[data-rest-row]") && e.target.matches("input")) toTop();
        }}
        style={{
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          overscrollBehavior: "contain",
          borderRadius: theme.radius.lg - theme.line.border,
          scrollbarWidth: "thin",
          scrollPaddingTop: pad.top + pad.row,
          // At least the foot's own room, so a button scrolled to at either end of its row stands clear of the round corners. Over a keyboard a field and its buttons need all there is.
          scrollPaddingBottom: typing !== null ? pad.bottom : Math.max(pad.bottom, theme.space(3)),
        }}
      >
        <FrameContext.Provider value={controls}>
          <div
            ref={contentRef}
            style={{
              padding: pads ? `${pads.top}px ${theme.space(3)}px ${pads.bottom}px` : `${theme.space(1)}px ${theme.space(3)}px ${theme.space(3)}px`,
              display: "grid",
              // One column no wider than the bar: an auto column grows to its widest unbreakable child, such as a long name, and pushes the buttons out of view.
              gridTemplateColumns: "minmax(0, 1fr)",
              gap: pads ? pads.gap : CARD_GAP,
            }}
          >
            {props.children}
          </div>
        </FrameContext.Provider>
        {fades ? <ScrollForMore height={fade} /> : null}
      </div>
      <div ref={setOutside} style={{ display: "contents" }} />
      {resizable && !folded ? (
        <>
          <div aria-hidden data-resize-band="" {...resizeHandlers("height")} style={bandStyle(handleAt, "height")} />
          <div aria-hidden data-resize-band="" {...resizeHandlers("width")} style={bandStyle(handleAt, "width")} />
          <button
            type="button"
            aria-label="Resize window"
            data-resize-handle=""
            // A press that starts a drag closes the tooltip, as any mouse press on a control does.
            {...handleTip.anchor({ onPointerDown: corner.onPointerDown, onPointerUp: corner.onPointerUp, onPointerCancel: corner.onPointerCancel, "aria-describedby": handleDescription })}
            onPointerMove={corner.onPointerMove}
            onKeyDown={resizeByKeys}
            style={handleStyle(handleAt, dragBox !== null)}
          >
            <Icon name="resize" size={16} style={handleAt === "tr" || handleAt === "bl" ? { transform: "rotate(90deg)" } : undefined} />
          </button>
          {handleTip.tip}
          <span id={handleDescription} style={VISUALLY_HIDDEN}>
            Drag to resize the window. With this focused, the arrow keys resize it, and Shift resizes it faster. Reset, beside Close, puts it back.
          </span>
        </>
      ) : null}
      <div role="status" style={VISUALLY_HIDDEN}>
        {status}
      </div>
    </div>
  );
}

/**
 * The bar's HP field for the keys 1 to 9 (docs/design/design-v1-qol.md 3, Q3): the
 * entry's field (`data-rest-field`, the one input every HP entry marks),
 * while the frame shows unfolded and the field is drawn.
 */
function useHpDigits(barRef: RefObject<HTMLDivElement | null>, folded: boolean): void {
  const keys = useScoped(barKeysSlot);
  const foldedNow = useRef(folded);
  foldedNow.current = folded;
  useLayoutEffect(() => {
    const field = () => {
      const el = foldedNow.current ? null : barRef.current?.querySelector<HTMLInputElement>("input[data-rest-field]");
      return el && el.getClientRects().length > 0 ? el : null;
    };
    const hp = {
      ready: () => field() !== null,
      start: (digit: string) => {
        const el = field();
        if (el) startHpEntry(el, digit);
      },
    };
    keys.hp = hp;
    return () => {
      if (keys.hp === hp) keys.hp = null;
    };
  }, [keys, barRef]);
}

/**
 * A digit pressed outside any field starts the bar's HP change
 * (docs/design/design-v1-qol.md 3, Q3, QD-OPUS-26). The field takes focus,
 * its caret at the end, and the press keeps its default, so the browser types
 * the digit there. A browser that types nothing into a field focused during
 * the key's own event gets the digit here once the event is done, by an input
 * event as typing sends one, so the entry's own state takes it and hpDraft is
 * never touched. Enter then sends it, and once the field has emptied, which
 * the change being taken does, focus goes back to where it was, so N, H and
 * the next digit work again, and a last press on the map stands as before
 * (holdMapPress), so the bar still closes to the map. A refused change keeps
 * its text and focus. An entry started any other way keeps the field's Enter
 * as it is.
 */
function startHpEntry(field: HTMLInputElement, digit: string): void {
  const active = document.activeElement;
  const before = active instanceof HTMLElement && active !== document.body && active !== field ? active : null;
  const mapPress = holdMapPress();
  field.focus();
  const end = field.value.length;
  field.setSelectionRange(end, end);
  /*
   * The browser's typing comes as an input event. Without one by the time
   * the key's event is done, or by the next key in the field, whichever
   * comes first (a test's or a fast typist's Enter can come before a
   * timer), the digit goes in here. Never after: a field that a press just
   * emptied must not get the digit back.
   */
  let open = true;
  const typed = () => {
    open = false;
    field.removeEventListener("input", typed);
  };
  const settle = () => {
    if (!open) return;
    typed();
    if (document.activeElement !== field) return;
    field.setRangeText(digit, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  field.addEventListener("input", typed);
  setTimeout(settle, 0);
  const stop = () => {
    settle();
    field.removeEventListener("keydown", onKey, true);
    field.removeEventListener("blur", stop);
  };
  const onKey = (e: KeyboardEvent) => {
    settle();
    if (e.key !== "Enter" || e.isComposing) return;
    // After the form's own submit and the render it brings.
    setTimeout(() => {
      if (document.activeElement !== field || field.value !== "") return;
      stop();
      if (before?.isConnected) before.focus({ preventScroll: true });
      else {
        // The page, not the map's focus target: focus there after a key draws its ring around the whole map.
        field.blur();
        mapPress();
      }
    }, 0);
  };
  field.addEventListener("keydown", onKey, true);
  field.addEventListener("blur", stop);
}

/**
 * The resting strip's top padding, the gap between its header and quick
 * row, and its bottom padding (3.1): 4, 8 and 8 at its 114 px, given up in
 * that order as the strip shortens, so its header and quick row stay whole
 * down to 94. With a row of `ways` over the quick row both are 48 more.
 */
function stripPads(height: number, ways: boolean): { top: number; gap: number; bottom: number } {
  let short = Math.max(0, Math.min(REST_HEIGHT - REST_TIGHT, REST_HEIGHT + (ways ? WAYS_ROW : 0) - height));
  const give = (pad: number) => {
    const given = Math.min(pad, short);
    short -= given;
    return pad - given;
  };
  const top = give(theme.space(1));
  const gap = give(theme.space(2));
  return { top, gap, bottom: give(theme.space(2)) };
}

/** The resize handle's disc. Its center sits on the frame's outer corner, so half of it lies past the window, inside the handle's reach (barDock.ts HANDLE_REACH). */
const HANDLE_PX = 24;

function handleStyle(at: Corner, dragging: boolean): CSSProperties {
  const off = -(HANDLE_PX / 2) - theme.line.border;
  return {
    position: "absolute",
    [at[0] === "t" ? "top" : "bottom"]: off,
    [at[1] === "l" ? "left" : "right"]: off,
    width: HANDLE_PX,
    height: HANDLE_PX,
    padding: 0,
    display: "grid",
    placeItems: "center",
    borderRadius: theme.radius.pill,
    background: theme.color.surface,
    border: `${theme.line.border}px solid ${theme.color.border}`,
    color: theme.color.textMuted,
    cursor: at === "tl" || at === "br" ? "nwse-resize" : "nesw-resize",
    touchAction: "none",
    zIndex: 2,
    ...(dragging ? { color: theme.color.accent } : null),
  };
}

/** A band along the edge at the handle's side: across the top or bottom for the height, down the left or right for the width. */
function bandStyle(at: Corner, part: "width" | "height"): CSSProperties {
  const off = -RESIZE_BAND - theme.line.border;
  const band: CSSProperties =
    part === "height"
      ? { left: 0, right: 0, height: RESIZE_BAND, [at[0] === "t" ? "top" : "bottom"]: off, cursor: "ns-resize" }
      : { top: 0, bottom: 0, width: RESIZE_BAND, [at[1] === "l" ? "left" : "right"]: off, cursor: "ew-resize" };
  return { position: "absolute", touchAction: "none", zIndex: 1, ...band };
}

/**
 * How long the frame holds a clear request before it uses it: none, or
 * the page's `rvttClearWaitMs` where a run sets it. A test hook, so
 * e2e/barrest.e2e.ts can put a finger down on the map before the clearing
 * move, which Stage then cancels (3.6, review BB-OPUS-5). Nothing in the
 * app sets it.
 */
function clearWaitMs(): number {
  const hook = (globalThis as { rvttClearWaitMs?: unknown }).rvttClearWaitMs;
  return typeof hook === "number" && hook > 0 ? hook : 0;
}
