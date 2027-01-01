import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { layoutWidth } from "../features/device/layout.ts";
import { useUiScale } from "../features/device/settings.ts";
import { useBackClose } from "../lib/backClose.ts";
import { backAnswersQuestion } from "../lib/escapeFirst.ts";
import { bodyHoldsField, useFieldInView, useKeyboardView } from "../lib/keyboardInset.ts";
import { ASKS } from "../lib/doubleTap.ts";
import { useModalDialog } from "../lib/modalDialog.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { DraftScope, useDraftRegistry, useSheetSwipe } from "../lib/sheetSwipe.ts";
import { statusBand, theme } from "../lib/theme.ts";
import { Notice } from "./Notice.tsx";
import { RowHintScope } from "./Field.tsx";
import { HeldScope } from "./Held.tsx";
import { StandContext } from "./kinds/stand.ts";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { risesAnew } from "./rowsInPlace.ts";
import { SheetHeader, type HeaderBack } from "./SheetHeader.tsx";
import { useAnswersAbout } from "./useAnswers.ts";

/** Below this layout width a dialog takes a phone's shape: the whole screen, or a sheet from the bottom. */
export const DIALOG_PHONE_MAX = 600;

export type DialogWidth = keyof typeof theme.layout.dialog | number;

export type DialogProps = {
  /** The dialog's accessible name and its header's title. */
  title: string;
  onClose(): void;
  /**
   * It asks before something is lost, and the title is the question. It has
   * no cross, since Cancel in its foot is the one way out, and Escape, a tap
   * beside the card and a swipe down mean the same. The title wraps, so a
   * name in it is read whole, and the body is read out with it. The foot is
   * an ActionRow. To take something away, use RemoveDialog
   * (kinds/RemoveDialog.tsx), which is all of it.
   */
  question?: boolean;
  children: ReactNode;
  /** The buttons at the foot: Cancel (secondary) then the main action (primary), at the right. */
  footer?: ReactNode;
  /**
   * What happened to the thing it edits while it is open, such as a save of
   * someone else's: a line under the header, in view wherever the body
   * stands. The body scrolls by the line's height as it comes and goes, so
   * nothing in it moves under the finger. Pass null while there is none, and
   * its place is there for a screen reader to hear the first one.
   */
  news?: ReactNode;
  /** Told as the line comes to stand on the screen, and as a phone's keyboard leaves no room for it (useAnswers.ts useNewsOnceRead). */
  onNews?(shown: boolean): void;
  /** A short line at the footer's left: what the main button will do, or why it cannot yet. */
  status?: ReactNode;
  /**
   * The status takes the line's spare room ahead of the buttons. When a
   * caller gives its buttons flex-grow, a button beside the status keeps
   * its own width and one that wraps under it fills its line. Buttons do
   * not grow by default. Off, the status keeps its usual flex sizing.
   */
  statusGrow?: boolean;
  /**
   * The status takes a line of its own over the buttons: for the question
   * a Cancel asks, whose two answers stand under it in the buttons' place
   * (features/clock/DiscardFoot.tsx). Beside the buttons it pushed them
   * along, and the main button came to stand under the finger that had
   * pressed Cancel.
   */
  statusAbove?: boolean;
  /** The card's width on a computer: `layout.dialog.sm`, `md`, `lg` or `xl`. */
  width?: DialogWidth;
  /**
   * The shape on a phone. `fill` takes the whole screen, for editors with
   * many fields. `sheet` rises from the bottom and fits its content, for
   * short pickers. `tall` rises from the bottom as tall as the screen less
   * its top inset and a strip of the room, for a window that keeps the
   * sheet's grabber and swipe, such as the playlist maker
   * (docs/design/design-v1-sound-layout.md 4.5). On a computer `fill` and
   * `tall` keep one height while their content changes, and `sheet` fits
   * its content there too.
   */
  phone?: "fill" | "sheet" | "tall";
  /**
   * For a `tall` one that would stand half empty, on a computer too: no
   * taller than what it holds as it opens, and it keeps that height while
   * parts of it fold and its words change. The number is the room, in px, it
   * leaves for what a first press adds to its foot.
   */
  fits?: number;
  /** The backdrop. `theme.color.scrim` by default. The handout keeps a deeper one, since a dim map helps read it. */
  scrim?: string;
  /** False leaves out the title row, for the X-card, whose card is its own message. The title still names the dialog. */
  header?: boolean;
  /** A back button in the header, for a dialog that is a step of another. */
  back?: HeaderBack | null;
  /** Between the title and the close button. */
  headerActions?: ReactNode;
  /** Lines under the title inside the header, such as the handout viewer's details (SheetHeader `detail`). They describe the dialog, so a screen reader hears them as it opens. */
  headerDetail?: ReactNode;
  /** Where focus returns on close, when not to whatever had it as the dialog opened. */
  opener?: RefObject<HTMLElement | null>;
  /** Android's Back closes the dialog (lib/backClose.ts) rather than leaving the room. */
  backClose?: boolean;
  /** Set while the owner refuses every close: a close the browser makes itself opens the dialog again with focus here (lib/modalDialog.ts `keepOpen`). */
  keepOpen?: RefObject<HTMLElement | null>;
  /** False keeps the dialog at 100% whatever the interface size, for one with pointer math of its own (lib/modalDialog.ts). */
  zoom?: boolean;
  /** A tap on the backdrop beside the card closes the dialog. On by default. */
  dismissOnBackdrop?: boolean;
  /** For the scrolling body, such as a smaller font or no padding. */
  bodyStyle?: CSSProperties;
  /**
   * The phone's whole-screen card at any width, for the handout viewer: a
   * short layout, where a card would leave a sliver of dim room around it,
   * and its states that fill the window (features/handouts/HandoutViewer.tsx).
   */
  full?: boolean;
  /**
   * For a dialog that another device brings up, such as the X-card: it
   * takes no press at first, not even Escape, or a press on its way
   * elsewhere would close it unread (rowsInPlace.ts `rises`). The words name
   * what it shows, so the next thing to come in the open dialog, such as a
   * second handout, starts anew. Left out while the person asked for it.
   */
  rises?: string;
};

/** The scrolling body's padding, which `PINNED_FOOT` reaches into, and a row pinned to the body's top too. */
export const BODY_PAD = theme.space(4);

/** A question's foot: 12 px above and below, and its ends in line with the body's. */
const QUESTION_FOOT = `${theme.space(3)}px ${BODY_PAD}px`;

/** The footer status's share of its line's spare room under `statusGrow`, so far over a button's 1 that a button beside it grows by less than a pixel. */
const STATUS_GROW = 999;

/**
 * A row at the end of a dialog's body that stays in view while the body
 * scrolls, such as a picker's chosen picture and its Use, which a phone
 * held sideways or a large interface size would otherwise leave under the
 * fold: stuck to the body's foot over what scrolls under it, and where it
 * would sit anyway once the body reaches its end. Its padding reaches into
 * the gap above it and the body's padding below, so it draws the same
 * either way, on a ground that hides what passes under it.
 */
export const PINNED_FOOT: CSSProperties = {
  position: "sticky",
  // A browser sticks it to the body's padding edge, as the dungeon preview's `top` has it, and what scrolls would show in the strip under it.
  bottom: -BODY_PAD,
  zIndex: 1,
  background: theme.color.surface,
  paddingTop: theme.space(2),
  marginTop: -theme.space(2),
  paddingBottom: BODY_PAD,
  marginBottom: -BODY_PAD,
};

function widthPx(width: DialogWidth): number {
  return typeof width === "number" ? width : theme.layout.dialog[width];
}

/** The strip of the room a tall sheet leaves in view above it, below the top inset, so it reads as a sheet over the room. */
export const TALL_SHEET_GAP = 12;

/** Whether the card takes the whole screen at a layout width, its ground reaching the screen's top. */
export function fillsScreen(layoutPx: number, props: Pick<DialogProps, "phone" | "full">): boolean {
  return props.full === true || (layoutPx < DIALOG_PHONE_MAX && props.phone !== "sheet" && props.phone !== "tall");
}

/** The card's shape at a layout width: a sheet from the bottom, the whole screen, or a card in the middle. */
export function dialogCard(layoutPx: number, props: Pick<DialogProps, "phone" | "width" | "full">): { card: CSSProperties; bottom: boolean } {
  const phone = layoutPx < DIALOG_PHONE_MAX;
  if (fillsScreen(layoutPx, props)) {
    return {
      card: {
        width: "100%",
        height: "100%",
        // At the screen's edges a border frames nothing, and takes 2 px from a short screen.
        border: "none",
        borderRadius: 0,
        paddingTop: theme.safe.top,
        paddingBottom: theme.safe.bottom,
        paddingLeft: theme.safe.left,
        paddingRight: theme.safe.right,
      },
      bottom: false,
    };
  }
  if (phone) {
    return {
      card: {
        width: "100%",
        // A tall sheet holds one height whatever it shows, so a change of tab or step never moves its header.
        ...(props.phone === "tall" ? { height: `calc(100% - ${theme.safe.top} - ${TALL_SHEET_GAP}px)` } : { maxHeight: "92%" }),
        borderRadius: `${theme.radius.lg}px ${theme.radius.lg}px 0 0`,
        paddingBottom: theme.safe.bottom,
        paddingLeft: theme.safe.left,
        paddingRight: theme.safe.right,
      },
      bottom: true,
    };
  }
  const sheet = props.phone === "sheet";
  return {
    card: {
      width: `min(${widthPx(props.width ?? "md")}px, calc(100% - ${theme.space(8)}px))`,
      // An editor keeps one height while its tabs and sections change. A picker fits what it shows.
      ...(sheet ? { maxHeight: `min(88%, 760px)` } : { height: `min(calc(100% - ${theme.space(8)}px), 760px)` }),
      borderRadius: theme.radius.lg,
    },
    bottom: false,
  };
}

/**
 * The one dialog shell (docs/design/design-v1-visual.md 2.3): a modal `<dialog>`
 * opened with showModal (lib/modalDialog.ts), so the room behind it is
 * inert, Escape and the close button close it, and focus goes back to
 * what opened it. It renders into document.body, clear of the sheets and
 * the canvas.
 *
 * Its structure is a contract that e2e/size.e2e.ts checks for every
 * dialog: the card is the dialog's first `section`, one direct child of
 * that section scrolls (up and down only), the header is SheetHeader with
 * a close button whose name starts with "Close", but for a `question`, and
 * the footer's buttons sit in a `footer` element.
 *
 * The card is sized by shares of the dialog, which covers the screen,
 * never by viewport units: the dialog takes the interface size with CSS
 * `zoom`, which multiplies viewport units too, and a card of `100dvh` ran
 * off a phone at 130% with its Save button out of reach
 * (features/device/layout.ts).
 *
 * The bottom card swipes down to close (lib/sheetSwipe.ts): from its
 * header, or from anywhere once its body is at its top. It provides its
 * body the context that reports unsaved input, which makes a swipe spring
 * back instead.
 *
 * While the on-screen keyboard is open (lib/keyboardInset.ts) the dialog
 * covers only what shows above it, so a sheet from the bottom stands on
 * the keyboard and a whole-screen card ends there, and the field with
 * focus scrolls into view in the body with its form. Where the body is
 * then too short for the field and what goes with it, as on a phone held
 * sideways at 130%, the card takes all of what shows and its header steps
 * out of sight (the dialog keeps its name), so the field and the footer's
 * buttons show together, until the keyboard closes.
 */
export function Dialog(props: DialogProps) {
  const { onClose, header = true } = props;
  // On the server's render, with no window, the computer's card.
  const layoutPx = typeof window === "undefined" ? DIALOG_PHONE_MAX : layoutWidth();
  const { card: shape, bottom } = dialogCard(layoutPx, props);
  const dialog = useRef<HTMLDialogElement>(null);
  const detailId = useId();
  const bodyId = useId();
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    openedAt.current = performance.now();
  }, []);
  const back = () => {
    if (!backAnswersQuestion(dialog.current)) onClose();
  };
  useBackClose(props.backClose === true, back, "dialog");
  useModalDialog(dialog, { onClose, ...(props.opener ? { returnFocus: props.opener } : null), ...(props.zoom === false ? { zoom: false } : null), ...(props.keepOpen ? { keepOpen: props.keepOpen } : null) });
  useStepFocus(dialog, props.title);
  const { rises } = props;
  useLayoutEffect(() => (rises === undefined ? undefined : risesAnew(dialog.current)), [rises]);
  const card = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const fitted = useFittedHeight(card, props.fits);
  const cardStyle = fitted === null ? shape : { ...shape, height: `min(${fitted}px, ${shape.height})` };
  const drafts = useDraftRegistry();
  const deviceScale = useUiScale();
  const scale = props.zoom === false ? 1 : deviceScale;
  // A whole-screen card covers its backdrop's status strip, so it draws its own over its shadow, inside its top padding. Both are tokens.
  const cardShadow = fillsScreen(layoutPx, props) ? `${statusBand(scale)}, ${theme.shadow.dialog}` : theme.shadow.dialog;
  const view = useKeyboardView();
  // Decided once the body has laid out over the keyboard, and kept until it closes, so nothing moves under a finger on its way to Add.
  const [cramped, setCramped] = useState(false);
  useLayoutEffect(() => {
    if (view === null) setCramped(false);
    else if (!cramped && body.current && bodyHoldsField(body.current, theme.space(2)) === false) setCramped(true);
  }, [view, cramped]);
  const tight = cramped && view !== null;
  const { onNews } = props;
  useLayoutEffect(() => onNews?.(!tight), [onNews, tight]);
  useFieldInView(body, useMemo(() => ({ view, tight }), [view, tight]), theme.space(2));
  // Its title names its step, as the scene menu's do, so a new step ends a drag.
  const swipe = useSheetSwipe(card, { enabled: bottom, onClose, scroller: body, item: props.title, clip: "screen", drafts });
  const headlessSheet = bottom && !header;
  // A close that asks "Throw away your changes?" is answered by the close button too. The owner draws the question, so the press looks for it.
  const answers = useAnswersAbout();
  const closePressed = (pressedAt: number) => {
    if (answers("", dialog.current?.querySelector("[data-asks]") != null, pressedAt)) onClose();
  };

  // The dialog element is the dimmed layer over the whole screen, so a tap on it outside the card closes the card.
  return createPortal(
    <OverThePage>
      <dialog
        ref={dialog}
        aria-modal="true"
        data-shows={props.title}
        aria-label={props.title}
        aria-describedby={props.question ? bodyId : header && props.headerDetail ? detailId : undefined}
        tabIndex={-1}
        onClick={(e) => {
          if (props.dismissOnBackdrop === false || e.target !== e.currentTarget) return;
          // The second half of a double tap on what opened it would take the question away unread.
          if (props.question && e.timeStamp - openedAt.current < PRESS_AGAIN_MS) return;
          onClose();
        }}
        style={{
          position: "fixed",
          // The dialog's own px are zoomed by the interface size (useModalDialog), and the keyboard's are the page's.
          inset: view ? `${view.top / scale}px 0 ${view.inset / scale}px` : 0,
          width: "100%",
          height: view ? "auto" : "100%",
          maxWidth: "none",
          maxHeight: "none",
          margin: 0,
          padding: 0,
          border: "none",
          display: "flex",
          alignItems: bottom ? "flex-end" : "center",
          justifyContent: "center",
          background: props.scrim ?? theme.color.scrim,
          // The iPhone home-screen app's black strip under its status bar on a light page, which App's own strip cannot rise over the top layer to draw. Every backdrop reaches the screen's top.
          boxShadow: statusBand(scale),
          fontFamily: theme.font.body,
          color: theme.color.text,
          outline: "none",
          overflow: "hidden",
        }}
      >
        <section
          ref={card}
          style={{
            display: "flex",
            flexDirection: "column",
            background: theme.color.surface,
            border: `${theme.line.border}px solid ${theme.color.border}`,
            overflow: "hidden",
            ...cardStyle,
            boxShadow: cardShadow,
            ...(tight ? { alignSelf: "stretch", height: "auto", maxHeight: "none" } : null),
          }}
        >
          {header && !tight ? <SheetHeader title={props.title} back={props.back} actions={props.headerActions} detail={props.headerDetail} detailId={detailId} onClose={props.question ? undefined : closePressed} wrapTitle={props.question} divider grab={bottom} controls={swipe.controls} /> : null}
          {props.news !== undefined && !tight ? <News body={body}>{props.news}</News> : null}
          <div ref={body} id={props.question ? bodyId : undefined} style={{ flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", padding: BODY_PAD, ...props.bodyStyle, ...(headlessSheet ? { position: "relative" } : null) }}>
            {/* With no header to hold it, the X-card's grabber sits at the top of its body, all it has to swipe by, in the 20 px its content keeps above its first line. */}
            {headlessSheet ? <SheetGrabber /> : null}
            <DraftScope value={drafts}>
              <RowHintScope>{props.children}</RowHintScope>
            </DraftScope>
          </div>
          {props.footer || props.status ? (
            <footer
              style={{
                flex: "none",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: theme.space(2),
                padding: props.question ? QUESTION_FOOT : theme.space(3),
                borderTop: `${theme.line.border}px solid ${theme.color.border}`,
              }}
            >
              {props.status ? (
                <span style={{ flex: props.statusAbove ? "1 0 100%" : `${props.statusGrow ? STATUS_GROW : 1} 1 160px`, minWidth: 0, fontSize: theme.font.small, color: theme.color.textMuted, lineHeight: theme.leading.body }}>{props.status}</span>
              ) : null}
              {props.footer}
            </footer>
          ) : null}
        </section>
      </dialog>
    </OverThePage>,
    document.body,
  );
}

function News(props: { body: RefObject<HTMLElement | null>; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(0);
  useLayoutEffect(() => {
    const now = box.current?.offsetHeight ?? 0;
    if (props.body.current && now !== was.current) props.body.current.scrollTop += now - was.current;
    was.current = now;
  }, [props.body, props.children]);
  return (
    <div ref={box} role="status" style={{ flex: "none" }}>
      {props.children ? (
        <Notice tone="warning" style={{ borderRadius: 0, borderWidth: `0 0 ${theme.line.border}px`, paddingInline: BODY_PAD }}>
          {props.children}
        </Notice>
      ) : null}
    </div>
  );
}

/**
 * What a dialog's content no longer takes from around its opener. The portal
 * leaves any held fieldset there, so its controls act and must look it
 * (Held.tsx). And a row of actions in it stands over the page, also where
 * the opener stands in one (kinds/stand.ts).
 */
function OverThePage(props: { children: ReactNode }) {
  return (
    <HeldScope>
      <StandContext.Provider value="over">{props.children}</StandContext.Provider>
    </HeldScope>
  );
}

/**
 * "Throw away your changes?", in an editor's status line once its close
 * asks before it discards (the journal's and the monster's editors). It is
 * an alert, so a screen reader hears the question as it appears, as an
 * Escape may ask it. The next Escape means no (useAskedClose.ts).
 */
export function DiscardQuestion() {
  return (
    <span role="alert" {...ASKS} style={{ fontSize: theme.font.body14, color: theme.color.text }}>
      Throw away your changes?
    </span>
  );
}

/**
 * A dialog that moves to another step in place, such as a scene menu's
 * Duplicate and Move to folder, swaps its body under the same `<dialog>`,
 * and the row or back button that had focus goes with it. Focus then fell
 * to the page under a modal dialog, and a screen reader heard nothing of
 * the new step. The dialog takes focus as it does when it opens, which
 * reads out its new title. A title that changes while focus stays inside,
 * such as a page renamed from another device, moves nothing.
 */
function useStepFocus(dialog: RefObject<HTMLDialogElement | null>, title: string): void {
  const shown = useRef(title);
  useLayoutEffect(() => {
    if (shown.current === title) return;
    shown.current = title;
    const el = dialog.current;
    const active = document.activeElement;
    if (el?.open && (active === null || active === document.body)) el.focus({ preventScroll: true });
  }, [dialog, title]);
}

/** The height of all a card holds as it opens, with `spare` px more, and anew where its width changes, as in a phone that turns. Null while it need not fit. */
function useFittedHeight(card: RefObject<HTMLElement | null>, spare: number | undefined): number | null {
  const [height, setHeight] = useState<number | null>(null);
  const fits = spare !== undefined;
  const room = useRef(0);
  room.current = spare ?? 0;
  useLayoutEffect(() => {
    const el = card.current;
    if (!el || !fits) return;
    let width = 0;
    const fit = () => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      const was = el.style.height;
      el.style.height = "auto";
      const all = el.offsetHeight;
      el.style.height = was;
      setHeight(all + room.current);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [card, fits]);
  return height;
}
