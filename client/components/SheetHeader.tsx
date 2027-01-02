import { useCallback, useId, useRef, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { measureWords } from "../canvas/measureText.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { ASKS } from "../lib/doubleTap.ts";
import { ownMovesRef } from "../lib/ownMoves.ts";
import { GRAB_ATTR, GRAB_STYLE, type SheetControls } from "../lib/sheetSwipe.ts";
import { theme } from "../lib/theme.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Act, Leave } from "./kinds/index.ts";
import { wear } from "./kinds/look.ts";
import { SheetGrabber, useGrabberRoom, useSheetArrows } from "./SheetGrabber.tsx";
import { useTooltip } from "./Tooltip.tsx";
import { useAnswers } from "./useAnswers.ts";
import { useEscapeStep } from "./useEscapeStep.ts";

/**
 * Where a header's back button leads. `label` is its accessible name,
 * "Back to" and the parent's name ("Back to Menu"), while its visible
 * content is the back icon only.
 *
 * `armed` is a question the back button asks before it leaves, such as
 * "Discard changes?" in the encounter editor: while set, the button shows
 * it beside the icon in the armed danger look, and it becomes the name, so
 * what a screen reader hears is what the tap will confirm.
 */
export type HeaderBack = { label: string; onBack(): void } & HeaderAsks;

/** A header that can ask says how its question goes away unanswered (`onStay`), which is what Escape does to it. */
export type HeaderAsks = { armed?: null; onStay?: undefined } | { armed: string | null; onStay(): void };

/** Hide, for the side panel and a sideways sheet alike (docs/design/design-v1-layout-hierarchy.md 4.1, 4.2): one icon wherever a panel goes away and stays mounted. */
export function HideButton(props: { label: string; onClick(): void }) {
  return (
    <Act icon="collapsePanel" alone="bare" onClick={props.onClick}>
      {props.label}
    </Act>
  );
}

/** The side padding of a button in `actions`: 12 px, and 8 on a row of their own, so two names of common length share it on a 320 px phone at 130%. */
const ACTION_PAD = "--rvtt-action-pad";
export const actionPadding = `0 var(${ACTION_PAD}, ${theme.space(3)}px)`;

const TITLE_STYLE = {
  flex: 1,
  // A few letters stay when the trailing actions crowd the row, as the top bar's room name does.
  minWidth: 40,
  margin: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;

const WRAPPED_TITLE = { overflow: "visible", whiteSpace: "normal", overflowWrap: "break-word", paddingBlock: theme.space(3) } as const;

/**
 * The one header of sheets, dialogs and panel subpages
 * (docs/design/design-v1-visual.md 2.3): a 56 px row with an optional back
 * button, the title at 18 px weight 700, optional trailing actions, and
 * the close button. A header without a back button indents its title to
 * the body's text, so the two line up.
 *
 * `actions` sit between the title and the close button, such as the
 * folded token bar and the alerts summary when the dock has no room
 * (3.2.1). A short title then stays whole while those can spare the room
 * (`titleRoom`), and else it shrinks first. The row's side padding halves,
 * so Back, the title's few letters, both actions and the close fit a
 * 320 px phone at 130%: 240 layout px, where the sheet has 244. With
 * Expand sheet there too, a sheet that fills the screen gives them a row
 * of their own under the title's (`actionsBelow`).
 *
 * `dots` open the page's own menu (HeaderDots.tsx). They stand after the
 * actions, so they keep their place as the dock's buttons come and go.
 *
 * While the back button asks its question ("Discard changes?"), the
 * question takes the title's place, and any actions in its row and the
 * dots step aside until it is answered or put away. A question beside the
 * title and the actions ran past the sheet's edge on a small phone, and the
 * close with it. The title stays in the page, hidden, so the sheet keeps
 * its name.
 */
export function SheetHeader(props: {
  title: ReactNode;
  /** For `aria-labelledby` on the sheet or dialog. */
  titleId?: string;
  back?: HeaderBack | null;
  actions?: ReactNode;
  /** The page's own menu, from HeaderDots.tsx pageDots. */
  dots?: ReactNode;
  /**
   * The actions on a row of their own under the title's, where one row
   * would cut their names (actionsSqueezed). A name too long to share the
   * row takes a line of its own. They keep their place in the Tab order,
   * after Back. They stay while Back asks its question, which takes no
   * room from them there, so the body never jumps.
   */
  actionsBelow?: boolean;
  /** The px a title in words may take before the actions beside it shrink no further (titleRoom). Without it the title shrinks first. */
  titleRoom?: number;
  /** `pressedAt` is the press's own time, for a dialog that asks before it closes. */
  onClose?(pressedAt: number): void;
  /** The close button's name. "Close" and the title by default, so every close a test or a screen reader meets starts with "Close". */
  closeLabel?: string;
  /** The title takes as many lines as it needs, for a question that names what goes. It is never cut short. */
  wrapTitle?: boolean;
  backRef?: Ref<HTMLButtonElement>;
  closeRef?: Ref<HTMLButtonElement>;
  /**
   * The heading, which can take focus from script (`tabIndex={-1}`) but is
   * no Tab stop: entering a panel's subpage moves focus here
   * (features/panels.ts useSubpageFocus).
   */
  titleRef?: Ref<HTMLHeadingElement>;
  /** A line under the header, for a dialog whose body scrolls under it. */
  divider?: boolean;
  /**
   * Hide, for a sheet on the right of a phone held sideways
   * (docs/design/design-v1-layout-hierarchy.md 4.2): between the actions and the
   * close, named by the panel as the close is ("Hide Initiative").
   */
  onHide?(): void;
  hideLabel?: string;
  /**
   * Two rows where one would not fit its buttons and a few letters of the
   * title (sheetCap.ts headerStacks): Back at the left and the other
   * buttons at the right, then the title alone on one line. 78 px in all.
   */
  stacked?: boolean;
  /**
   * Lines under the title row, inside the header: what the dialog shows,
   * such as the handout viewer's size, bytes and credit
   * (docs/design/design-v1-pdf-handouts.md 8.4). In line with the title's text.
   */
  detail?: ReactNode;
  /** The detail lines' id, for a dialog that names them as its description. */
  detailId?: string;
  /** The header is the grab area of a sheet that swipes (lib/sheetSwipe.ts): a drag on it always moves the sheet. */
  grab?: boolean;
  /**
   * "Expand sheet", for a sheet that fills the screen when swiped up
   * (docs/design/design-v1-sheet-swipe.md 4.7): a chevron before the close,
   * up at rest, down and pressed while the sheet fills the screen. Its name
   * is the sheet's own, so a screen reader never hears it as the room's
   * Full screen, which fills the screen with the whole page.
   */
  expand?: { pressed: boolean; onPress(): void };
  /** The swipe's controls (lib/sheetSwipe.ts useSheetSwipe), for the step arrows beside the grabber where there is a mouse. Up is then Expand sheet, so the button before the close is not drawn. */
  controls?: SheetControls | null;
  /**
   * A header row of the side panel (docs/design/design-v1-side-headers.md): one
   * 44 px line with the title at 16 px, the size of a pane's title, in
   * place of 56 px and 18 px. A subpage there sits under its pane's tab
   * row or bar, which already name the panel, so it takes the rows' height.
   */
  compact?: boolean;
}) {
  const { back } = props;
  const grab = grabProps(props.grab);
  const controls = props.grab ? props.controls : null;
  const room = useGrabberRoom(controls);
  const arrows = useSheetArrows(controls);
  const asking = !!back?.armed;
  const below = !!props.actionsBelow && !props.stacked;
  const actions = asking && !below ? null : props.actions;
  const closeLabel = props.closeLabel ?? (typeof props.title === "string" ? `Close ${props.title}` : "Close");
  const padding = theme.space(actions && !below ? 1 : 2);
  // The side panel's own edge takes a drag 4 px into it (pages/PanelEdge.tsx), so nothing there reaches over the padding.
  const reach = props.compact ? 0 : padding;
  const backButton = back ? <BackButton back={back} reach={reach} ref={props.backRef} /> : null;
  const expand = arrows ? undefined : props.expand;
  // With no title between them, the room goes before the buttons after Back, so they stay together at the right.
  const push = asking && !props.stacked;
  const trailing = (
    <>
      {/* One box in both places, with no layout of its own in the row, so the buttons keep focus as they move between the two. */}
      {actions ? <div style={below ? ACTIONS_ROW : IN_ROW}>{actions}</div> : null}
      {asking ? null : props.dots}
      {push ? <span style={{ flex: 1 }} /> : null}
      {props.onHide ? <HideButton label={props.hideLabel ?? "Hide"} onClick={props.onHide} /> : null}
      {expand ? (
        <IconAlone look={wear("openIcon")} icon={expand.pressed ? "chevronDown" : "chevronUp"} name="Expand sheet" aria-pressed={expand.pressed} onClick={expand.onPress} />
      ) : null}
      {props.onClose ? (
        <span style={onTheEdge(reach)}>
          <Leave ref={props.closeRef} sign="close" onClick={(e) => props.onClose?.(e.timeStamp)}>
            {closeLabel}
          </Leave>
        </span>
      ) : null}
    </>
  );
  const heading = (stacked: boolean) => (
    <h2
      ref={props.titleRef}
      id={props.titleId}
      tabIndex={-1}
      hidden={asking}
      style={{
        ...TITLE_STYLE,
        ...(stacked || props.titleRoom === undefined || typeof props.title !== "string" ? null : { minWidth: titleLeast(props.title, props.titleRoom, back ? 0 : theme.space(2)) }),
        paddingLeft: back && !stacked ? 0 : theme.space(2),
        fontSize: props.compact ? theme.font.input : theme.font.heading,
        fontWeight: theme.weight.bold,
        lineHeight: stacked ? `${STACKED_TITLE_LINE}px` : theme.leading.tight,
        ...(props.wrapTitle ? { ...WRAPPED_TITLE, paddingInlineEnd: props.onClose ? 0 : theme.space(2) } : null),
      }}
    >
      {props.title}
    </h2>
  );
  const divider = props.divider ? `${theme.line.border}px solid ${theme.color.border}` : undefined;
  // A grab area's grabber wants more room above the buttons than a row or a stacked header keeps, so it grows its top padding by the difference, which the chosen design sets (SheetGrabber).
  const lift = props.grab ? room - ROW_TOP_SPACE : 0;
  const grabber = props.grab ? <SheetGrabber controls={controls} /> : null;
  const lead = grabber ? { position: "relative" as const } : null;
  if (props.stacked) {
    return (
      <header {...grab.attrs} style={{ flex: "none", display: "flex", flexDirection: "column", minWidth: 0, padding: `${STACKED_PAD + lift}px ${padding}px ${STACKED_PAD}px`, borderBottom: divider, ...grab.style, ...lead }}>
        {grabber}
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(1), minWidth: 0, height: theme.touch }}>
          {backButton}
          <span style={{ flex: 1 }} />
          {trailing}
        </div>
        {heading(true)}
      </header>
    );
  }
  const row = (
    <>
      {backButton}
      {heading(false)}
      {trailing}
    </>
  );
  // A row that never wraps would otherwise ask its parent for the title's whole width, before the title's ellipsis can act.
  const rowHeight = props.compact ? theme.touch : 56;
  const rowStyle: CSSProperties = { flex: "none", display: "flex", alignItems: "center", gap: theme.space(1), minWidth: 0, minHeight: rowHeight, padding: `0 ${padding}px` };
  if (props.detail) {
    return (
      <header {...grab.attrs} style={{ flex: "none", display: "flex", flexDirection: "column", minWidth: 0, paddingTop: lift, borderBottom: divider, ...grab.style, ...lead }}>
        {grabber}
        <div style={rowStyle}>{row}</div>
        <div id={props.detailId} style={{ minWidth: 0, padding: `0 ${padding + theme.space(2)}px ${theme.space(2)}px`, marginTop: -theme.space(2) }}>
          {props.detail}
        </div>
      </header>
    );
  }
  // Two rows of 44 px buttons, 4 px apart, with the room above and below them that one row keeps.
  const place: CSSProperties = below ? { minHeight: 0, flexWrap: "wrap", padding: `${lift + ROW_TOP_SPACE}px ${padding}px ${ROW_TOP_SPACE}px` } : { minHeight: lift + rowHeight, padding: `${lift}px ${padding}px 0` };
  return (
    <header {...grab.attrs} style={{ ...rowStyle, ...place, borderBottom: divider, ...grab.style, ...lead }}>
      {grabber}
      {row}
    </header>
  );
}

/**
 * A bare icon that ends a sheet's header: `reach` px past the header's side
 * padding, so that its paint ends where the lines under the header end, as
 * an Add's plus starts where they start. Its 44 px then end on the sheet's
 * own edge, which would cut the focus ring, so the ring goes inside.
 */
function onTheEdge(reach: number): CSSProperties {
  return reach > 0 ? { flex: "none", display: "flex", marginInlineEnd: -reach, ...RING_INSIDE } : IN_ROW;
}
const RING_INSIDE = { ["--rvtt-ring-offset" as string]: "-2px" };

/** A grab area's mark and style, or nothing. */
function grabProps(on: boolean | undefined): { attrs: Record<string, string>; style: CSSProperties | null } {
  return on ? { attrs: { [GRAB_ATTR]: "" }, style: GRAB_STYLE } : { attrs: {}, style: null };
}

/** The stacked header's padding above and below, and its title's line: 6 + 44 + 22 + 6 = 78 px (sheetCap.ts SHEET_HEADER_STACKED), and more as a grab area, for its grabber: 4 px for the default. */
const STACKED_PAD = 6;
const STACKED_TITLE_LINE = 22;
/** The room above a 56 px row's 44 px buttons, before a grab area grows it for its grabber. */
const ROW_TOP_SPACE = (56 - theme.touch) / 2;
/** The actions as flex items of the title's row. */
const IN_ROW: CSSProperties = { display: "contents" };
/** The actions' own row, after the title's whatever its place in the Tab order. */
const ACTIONS_ROW = { order: 1, flex: "1 0 100%", minWidth: 0, display: "flex", flexWrap: "wrap", gap: theme.space(1), [ACTION_PAD]: `${theme.space(2)}px` } as CSSProperties;

/**
 * With less than this for one of the dock's buttons, or for both, they take
 * a row of their own. One is about "Goblin 1" with its arrow. Both reach it
 * in a 480 px header, wider than an upright phone and about where
 * "Goblin 1" and "Concentration save" fit whole beside the title.
 */
const ACTION_READS = 118;
const BOTH_READ = 280;

/**
 * Whether one row `width` px across leaves its `count` actions less than
 * they read in, once Back, a few letters of the title, Expand sheet
 * and Close have their room and the gaps theirs. From the layout alone, as
 * headerStacks is, so the header never flickers between two shapes.
 */
export function actionsSqueezed(width: number, count: number): boolean {
  if (count === 0) return false;
  const others = 3 * theme.touch + TITLE_STYLE.minWidth + (3 + count) * theme.space(1) + 2 * theme.space(1);
  return width - others < (count === 1 ? ACTION_READS : BOTH_READ);
}

/** The dock's button beside a title that keeps its words: the arrow and "Goblin 1" whole. Both buttons share as much. */
const ACTION_LEAST = 110;

/**
 * The px a header's one row `width` px across can give the title's words:
 * what is left beside its `others`, the 44 px buttons, once `count` of the
 * dock's buttons keep ACTION_LEAST. The button names the creature in full to
 * a screen reader and the map shows it, while "To..." names no panel.
 */
export function titleRoom(width: number, others: number, count: number): number {
  return width - 2 * theme.space(1) - others * theme.touch - (others + count) * theme.space(1) - ACTION_LEAST;
}

/** What a panel's name takes at most, "Compendium". A creature's longer one gives way to the actions past this. */
const TITLE_WHOLE = 120;

/** The least width of a title beside the actions, with the `pad` before its words. */
function titleLeast(words: string, room: number, pad: number): number {
  const whole = Math.ceil(measureWords(words, theme.font.heading, theme.weight.bold)) + 1;
  return Math.max(TITLE_STYLE.minWidth, Math.min(pad + Math.min(whole, TITLE_WHOLE), room));
}

/** A pane's frame pads its top by this much above its header (builder/labelPaneFrame.ts), and a pane's 48 px header row centers its 44 px buttons under that. */
const PANE_FRAME_TOP = theme.space(1);
/** The room a 48 px header row keeps under its 44 px buttons. */
const PANE_ROW_SPACE = (48 - theme.touch) / 2;
const PANE_TOP_SPACE = PANE_FRAME_TOP + PANE_ROW_SPACE;
/** What a pane standing as a bottom sheet pads at its sides (builder/labelPaneFrame.ts), up to the sheet's edge. */
const SHEET_SIDE = theme.space(4);

/**
 * One `<button>` in both states, so arming it changes its content, name
 * and look but keeps the element, and keyboard focus stays on it: the
 * Enter that arms is followed by the Enter that confirms. As two elements
 * (an icon alone, then a text button) React replaced the node, and focus
 * fell to the page. So it wears the looks of a Leave and of a Remove that
 * asks, and is neither.
 *
 * `reach` is how far its 44 px go over the header's side padding, up to the
 * sheet's edge: its arrow then stands within 2 px of the edge of the text
 * under it. The question has a box, which keeps half of that from the edge.
 *
 * Escape takes the question back and nothing else, as any question's, and
 * the focus stays here.
 */
function BackButton(props: { back: HeaderBack; reach: number; ref?: Ref<HTMLButtonElement> }) {
  const { back, reach, ref } = props;
  const armed = back.armed ? back.armed : null;
  const own = useRef<HTMLButtonElement>(null);
  const refs = useCallback(
    (el: HTMLButtonElement | null) => {
      own.current = el;
      if (typeof ref === "function") return ref(el);
      if (ref) ref.current = el;
      return undefined;
    },
    [ref],
  );
  useEscapeStep(own, armed, () => back.onStay?.());
  const answers = useAnswers(armed !== null);
  const { style, ...marks } = armed ? wear("remove", "armed") : wear("leaveIcon");
  return (
    <button
      ref={refs}
      type="button"
      {...marks}
      {...(armed ? ASKS : null)}
      aria-label={armed ?? back.label}
      title={armed ?? back.label}
      onClick={(e) => {
        if (answers(e.timeStamp)) back.onBack();
      }}
      style={{
        ...style,
        flex: "none",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: theme.space(1),
        padding: armed ? `0 ${theme.space(3)}px 0 ${theme.space(2)}px` : 0,
        fontSize: theme.font.body14,
        whiteSpace: "nowrap",
        marginInlineStart: armed ? -reach / 2 : -reach,
        ...(reach > 0 && !armed ? RING_INSIDE : null),
      }}
    >
      <Icon name="back" />
      {armed}
    </button>
  );
}

/**
 * What makes a pane's header a handle to move the pane by (the docked
 * token window, canvas/TokenActionBar.tsx): the pointer handlers on its
 * row, whether a drag is under way, for the cursor, and the grip at its
 * start, a button named by `grip.label` that takes the same drag and,
 * while it has focus, the arrow keys (`grip.onKeyDown`). A tap on the grip
 * does nothing. `grip.description` names its keys for a screen reader.
 * `grip.drawn` draws the grip as its dots alone, no button, or not at all,
 * where a narrow window on a touch device needs the room (barDock.ts
 * headerLayout): the row still drags.
 */
export type PaneHandle = {
  dragging: boolean;
  onPointerDown(e: ReactPointerEvent<HTMLDivElement>): void;
  onPointerMove(e: ReactPointerEvent<HTMLDivElement>): void;
  onPointerUp(e: ReactPointerEvent<HTMLDivElement>): void;
  onPointerCancel(e: ReactPointerEvent<HTMLDivElement>): void;
  grip: { label: string; description: string; ref?: Ref<HTMLButtonElement>; onKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>): void; drawn?: "dots" | "none" };
};

/** A header's own icon button that no kind draws: the grip, which is dragged, and Expand sheet, whose chevron says which way the sheet goes. */
function IconAlone(props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "name"> & { ref?: Ref<HTMLButtonElement>; look: ReturnType<typeof wear>; icon: IconName; name: string }) {
  const { look, icon, name, style, "aria-describedby": describedBy, ...rest } = props;
  const { style: worn, ...marks } = look;
  const tooltip = useTooltip(name);
  return (
    <>
      <button type="button" {...marks} aria-label={name} {...rest} {...tooltip.anchor({ "aria-describedby": describedBy })} style={{ ...worn, flex: "none", display: "inline-grid", placeItems: "center", padding: 0, ...style }}>
        <Icon name={icon} />
      </button>
      {tooltip.tip}
    </>
  );
}

/** Marks the grip, so the header's handle takes a press on it while it skips the header's other buttons. */
export const GRIP_ATTR = "data-pane-grip";
/** Marks a sticky header, so the frame that scrolls under it can keep a control it scrolls into view clear of it. */
export const STICKY_HEADER_ATTR = "data-sticky-header";

/**
 * The header of a pane over the map (docs/design/design-v1-visual.md 2.3): the
 * token action bar, the label, pin and light panes, the door card and the
 * stop note. One 48 px row, the title at 16 px weight 700 and a close
 * button, so no pane needs negative margins to tuck its close into a
 * corner. The close is named "Close" unless the pane says more ("Close
 * without saving").
 *
 * The token window asks for more (docs/design/design-v1-bar-dock.md,
 * docs/design/design-v1-token-window.md 4): `handle` makes the row the pane's
 * handle, with its grip button at the start and no scrolling or zooming
 * under a finger on it. `sticky` keeps the row at the top of the pane's
 * scrolling frame on an opaque fill that reaches across the frame's 12 px
 * side padding, so the handle and the close never scroll away. In a frame
 * that says its own padding (Sheet.tsx paneBodyPadding), as a map pane does,
 * `sticky` is "pane", and the fill goes over the sides as its foot's does. `lines`
 * lets the title wrap to that many lines before it is cut short. Its lines
 * break only between words, and a word longer than its line ends in an
 * ellipsis (TITLE_STYLE), so a narrow window shows "Gob…" over "1" rather
 * than "Gobli" over "n 1". The title's text keeps the whole name.
 * `beforeClose` sits left of the close, after the actions, as the
 * window's Reset does.
 */
export function PaneHeader(props: {
  title: ReactNode;
  onClose?(): void;
  closeLabel?: string;
  closeRef?: Ref<HTMLButtonElement>;
  /** Between the title and the close button. */
  actions?: ReactNode;
  beforeClose?: ReactNode;
  handle?: PaneHandle;
  sticky?: boolean | "pane";
  lines?: number;
  /** The grab area of a pane standing as a bottom sheet, which swipes (lib/sheetSwipe.ts). */
  grab?: boolean;
  /** Its swipe's controls, for the step arrows where there is a mouse. */
  controls?: SheetControls | null;
}) {
  const { handle, sticky, lines } = props;
  const grab = grabProps(props.grab);
  const controls = props.grab ? props.controls : null;
  const room = useGrabberRoom(controls);
  const descriptionId = useId();
  const grip = handle?.grip.drawn === "none" ? null : handle?.grip.drawn === "dots" ? (
    <span aria-hidden {...{ [GRIP_ATTR]: "" }} style={{ flex: "none", width: 16, display: "grid", placeItems: "center", color: theme.color.textMuted }}>
      <Icon name="grip" size={20} style={{ margin: "0 -2px" }} />
    </span>
  ) : handle ? (
    <>
      {/* A tap on it does nothing, so it is no kind and only wears a look. */}
      <IconAlone
        look={wear("actIcon")}
        ref={handle.grip.ref}
        icon="grip"
        name={handle.grip.label}
        aria-describedby={descriptionId}
        {...{ [GRIP_ATTR]: "" }}
        onKeyDown={handle.grip.onKeyDown}
        style={{ cursor: handle.dragging ? "grabbing" : "grab", touchAction: "none" }}
      />
      <span id={descriptionId} style={VISUALLY_HIDDEN}>
        {handle.grip.description}
      </span>
    </>
  ) : null;
  const title = (
    <strong
      style={{
        ...TITLE_STYLE,
        fontSize: theme.font.input,
        fontWeight: theme.weight.bold,
        lineHeight: theme.leading.tight,
        ...(lines ? { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", whiteSpace: "normal" } : null),
      }}
    >
      {props.title}
    </strong>
  );
  const close = props.onClose ? (
    <span style={onTheEdge(props.grab ? SHEET_SIDE : 0)}>
      <Leave ref={props.closeRef} sign="close" onClick={props.onClose}>
        {props.closeLabel ?? "Close"}
      </Leave>
    </span>
  ) : null;
  /*
   * A grab area reaches up over the frame's top padding, taken back from
   * its margin, so the grabber drawn there is on the header and a drag that
   * starts on it moves the pane as one on the header does. A sticky header
   * reaches up already. Either grows its top padding by what the chosen
   * grabber needs beyond the room it had above its buttons (SheetGrabber).
   */
  const lift = props.grab ? room - PANE_TOP_SPACE : 0;
  const reach: CSSProperties | null = props.grab && !sticky ? { position: "relative", marginTop: -PANE_FRAME_TOP, paddingTop: PANE_FRAME_TOP + lift, minHeight: 48 + PANE_FRAME_TOP + lift } : null;
  return (
    <div
      ref={handle ? ownMovesRef : undefined}
      {...(sticky ? { [STICKY_HEADER_ATTR]: "" } : {})}
      {...grab.attrs}
      onPointerDown={handle?.onPointerDown}
      onPointerMove={handle?.onPointerMove}
      onPointerUp={handle?.onPointerUp}
      onPointerCancel={handle?.onPointerCancel}
      style={{
        display: "flex",
        alignItems: "center",
        gap: theme.space(1),
        minWidth: 0,
        minHeight: 48,
        ...grab.style,
        ...reach,
        ...(handle ? { touchAction: "none", cursor: handle.dragging ? "grabbing" : "grab" } : null),
        ...(sticky
          ? {
              position: "sticky",
              top: 0,
              zIndex: 1,
              /*
               * The frame's 4 px top padding and 12 px side padding, taken
               * back so the fill covers what scrolls under it, and given back
               * as padding with the 2 px a 48 px row keeps above and below
               * its buttons, so its Close and title stand where a pane's own
               * header puts them.
               */
              margin: `-${PANE_FRAME_TOP}px -${theme.space(3)}px 0`,
              padding: `${PANE_TOP_SPACE + lift}px ${theme.space(3)}px ${PANE_ROW_SPACE}px`,
              minHeight: 48 + PANE_FRAME_TOP + lift,
              background: theme.color.surface,
            }
          : null),
        ...(sticky === "pane"
          ? {
              // A sticky box keeps inside its scroller's padding, where what scrolls would show over it.
              top: "calc(-1 * var(--pane-pad-top, 0px))",
              // Its own edges stay where the foot's are (Sheet.tsx stickyPaneFoot), and shadows of its fill cover the sides.
              margin: `-${PANE_FRAME_TOP}px 0 0`,
              padding: `${PANE_TOP_SPACE + lift}px 0 ${PANE_ROW_SPACE}px`,
              boxShadow: theme.shadow.paneSides(theme.color.surface),
            }
          : null),
      }}
    >
      {props.grab ? <SheetGrabber controls={controls} /> : null}
      {grip}
      {title}
      {props.actions}
      {props.beforeClose}
      {close}
    </div>
  );
}
