import { screenHeight } from "../features/device/layout.ts";
import type { KeyboardView } from "../lib/keyboardInset.ts";
import { theme } from "../lib/theme.ts";

/**
 * How tall a bottom sheet stands (components/Sheet.tsx), as CSS for the
 * sheet and in numbers for whoever must know whether something fits
 * above it (docs/design/design-v1-visual.md 2.3 and 3.2.1).
 *
 * Every panel rests at one height (sheetRest), whatever it holds, so its
 * Close stays in one place from panel to panel and as content comes and
 * goes: half the screen, or SHEET_REST_MIN where that is taller, under
 * the cap (sheetCap). Short content leaves room below it, and long
 * content scrolls.
 *
 * The cap is 60% of the screen, and keeps a gap free between the top bars
 * and the sheet's top edge: 24 px, so the map still shows above it, or
 * `reserveTop` when something docks there (the folded token bar and the
 * fight alerts, 3.2.1). It never goes below SHEET_MIN_HEIGHT: the
 * 60 px header of a sheet that swipes, one 44 px row and the start of the
 * next, so its body still reads as a list that scrolls. When the bars, the
 * safe areas and the reserve leave less than that, the sheet keeps its
 * minimum and the gap gives way.
 *
 * While the on-screen keyboard is open (lib/keyboardInset.ts) the sheet
 * rides on it: its foot stands at the visible area's bottom where the
 * keyboard reaches above the toolbar, and its top stays clear of the bars
 * or, where the browser has panned the page up to show a field, of the
 * visible area's top, the same gap or reserve below that. Both shares
 * stay the screen's, so a keyboard never makes a sheet taller.
 */

export const SHEET_MIN_HEIGHT = 120;
/** The map that stays in view above a sheet when nothing docks there. */
export const SHEET_TOP_GAP = 24;
/** The share of the screen's height a sheet may take. */
export const SHEET_SCREEN_SHARE = 60;
/** The share of the screen's height a sheet rests at. */
export const SHEET_REST_SHARE = 50;
/** The least a sheet rests at where the cap has room for it: the Dice panel's newest result, field, d20 row, Adv and Dis in one view on a small phone and at a large interface size. */
export const SHEET_REST_MIN = 300;

export type SheetSpace = {
  /** The layout's height, in the chrome's own pixels (features/device/layout.ts layoutSize). */
  height: number;
  safeTop: number;
  safeBottom: number;
  /** The top bars' and the toolbar's heights, before the safe areas, as the Sheet's `inset` takes them. */
  insetTop: number;
  insetBottom: number;
  /** What docks on the sheet's top edge, with its gap. */
  reserveTop?: number;
  /** The on-screen keyboard's view, in the chrome's own pixels (sheetKeyboard). */
  keyboard?: SheetKeyboard | null;
};

/** The keyboard's view (lib/keyboardInset.ts) in the chrome's own pixels: where the visible area starts, and how much of the layout's bottom it hides. */
export type SheetKeyboard = { top: number; inset: number };

/** The keyboard's view in a sheet's own pixels, at the interface size `zoom`. */
export function sheetKeyboard(view: KeyboardView | null, zoom: number): SheetKeyboard | null {
  return view ? { top: view.top / zoom, inset: view.inset / zoom } : null;
}

/**
 * The page's height in the chrome's own pixels as the sheet lays out in it: the keyboard's view added up (its top, its visible height and the part it
 * hides), which is the short page where a browser shrank the layout for its keyboard and the view hides nothing more, else the room's steady `height`.
 */
export function pageHeightOf(view: KeyboardView | null, zoom: number, height: number): number {
  return view ? (view.top + view.height + view.inset) / zoom : height;
}

/** The pixels between the top bars and the toolbar left for the sheet once the gap or reserve above it is kept. Under SHEET_MIN_HEIGHT, the dock does not fit (3.2.1). */
export function sheetRoom(space: SheetSpace): number {
  const kb = space.keyboard;
  const above = Math.max(space.safeTop + space.insetTop, kb?.top ?? 0);
  const below = Math.max(space.safeBottom + space.insetBottom, kb?.inset ?? 0);
  return space.height - above - below - Math.max(SHEET_TOP_GAP, space.reserveTop ?? 0);
}

/** The sheet's height cap in pixels: the rule sheetMaxHeight writes as CSS. */
export function sheetCap(space: SheetSpace): number {
  return Math.max(SHEET_MIN_HEIGHT, Math.min((space.height * SHEET_SCREEN_SHARE) / 100, sheetRoom(space)));
}

/** The one height every panel's sheet rests at, in pixels: the rule sheetRestHeight writes as CSS. */
export function sheetRest(space: SheetSpace): number {
  return Math.min(sheetCap(space), Math.max((space.height * SHEET_REST_SHARE) / 100, SHEET_REST_MIN));
}

/** A header that swipes (SheetHeader.tsx): the row and its grabber. */
const SHEET_HEADER_GRAB = 60;
/** One notice as tall as its 44 px button makes it, borders and all. Only the gap to the body goes where the sheet has no room for it. */
const NOTICE_LINE = 54;
/** One notice whose buttons stand in a row of their own under its words (components/Notice.tsx `whole`), with the gap to the body. */
const NOTICE_ROWS = NOTICE_LINE + 2 * theme.space(2) + theme.touch;
/** The body the notices leave an upright sheet: two 44 px rows and most of a third, so the panel still reads as a list that scrolls. */
const BODY_UNDER_NOTICES = 120;

/**
 * The most an upright sheet `height` px tall gives the room's lasting
 * notices between its header and its body (pages/modalSlot.tsx): what
 * leaves the body BODY_UNDER_NOTICES, and one notice's line at least. The
 * notices take their room from the body and never from the sheet's height,
 * so Close stays where it is as one comes and as it goes.
 *
 * `rows` is for while one stands whose buttons have a row of their own.
 * The sheet of a 320 x 568 phone at 130% is too short for that notice and
 * BODY_UNDER_NOTICES, and cut the buttons that answer it in half. There
 * the body gives way, down to the least any sheet keeps (SHEET_BODY_MIN).
 */
export function sheetNoticesCap(height: number, rows = false): number {
  const room = height - 2 * theme.line.border - SHEET_HEADER_GRAB;
  const cap = Math.max(NOTICE_LINE, room - BODY_UNDER_NOTICES);
  return rows ? Math.max(cap, Math.min(NOTICE_ROWS, room - SHEET_BODY_MIN)) : cap;
}

/** The body that always stays in view under the notices: one field with its gaps. */
const BODY_LEAST = 60;

/**
 * What the notices in a phone's sheet may take of `room`, the px under the
 * sheet's header as it stands, or null before that is measured. `beside`
 * is an upright sheet's own cap (sheetNoticesCap), null for a full one,
 * which has none.
 *
 * `opened` is their height while one of them is opened with More: the
 * person asked to read it, so it takes all but BODY_LEAST of the room.
 * With the on-screen keyboard up they take no more than that either, and
 * where not one line of a notice is left, they wait unseen until it closes
 * (`waits`), since the field being typed in comes first.
 */
export function sheetNoticesRoom(a: { room: number | null; beside: number | null; keyboard: boolean }): { cap: number | null; opened: number | null; waits: boolean } {
  if (a.room === null) return { cap: a.beside, opened: a.beside, waits: false };
  const most = Math.max(NOTICE_LINE, a.room - BODY_LEAST);
  return {
    cap: a.beside !== null ? Math.min(a.beside, most) : a.keyboard ? most : null,
    opened: most,
    waits: a.keyboard && a.room - BODY_LEAST < NOTICE_LINE,
  };
}

/** The bottom sheet's `height`: sheetRest's rule. */
export function sheetRestHeight(inset: { top: number; bottom: number }, reserveTop = 0, keyboard: SheetKeyboard | null = null): string {
  return `min(${sheetMaxHeight(inset, reserveTop, keyboard)}, max(${screenHeight(SHEET_REST_SHARE)}, ${SHEET_REST_MIN}px))`;
}

/**
 * The most a bottom sheet's `height` comes to: sheetCap's rule. The safe
 * areas stay CSS (`env()`), and the share of the screen goes through
 * screenHeight, which divides out the interface size's zoom. With the
 * keyboard open it is sheetRoom's rule, with the sheet's top and foot from
 * sheetTop and sheetFoot.
 */
export function sheetMaxHeight(inset: { top: number; bottom: number }, reserveTop = 0, keyboard: SheetKeyboard | null = null): string {
  const gap = Math.max(SHEET_TOP_GAP, reserveTop);
  const room = keyboard
    ? `calc(100% - ${sheetTop(inset.top, keyboard)} - ${sheetFoot(inset.bottom, keyboard)} - ${gap}px)`
    : `calc(100% - ${theme.safe.top} - ${theme.safe.bottom} - ${inset.top + inset.bottom + gap}px)`;
  return `max(${SHEET_MIN_HEIGHT}px, min(${screenHeight(SHEET_SCREEN_SHARE)}, ${room}))`;
}

/** Where a sheet's foot stands above the layout's bottom: on the toolbar `bottom` px tall, or on the keyboard where that reaches higher. */
export function sheetFoot(bottom: number, keyboard: SheetKeyboard | null): string {
  const bar = `calc(${theme.safe.bottom} + ${bottom}px)`;
  return keyboard ? `max(${bar}, ${keyboard.inset}px)` : bar;
}

/** Where a sheet on the right starts below the layout's top, and the line a bottom sheet keeps its gap under: the top bars `top` px tall, or the visible area's top where the page is panned past them. */
export function sheetTop(top: number, keyboard: SheetKeyboard | null): string {
  const bars = `calc(${theme.safe.top} + ${top}px)`;
  return keyboard ? `max(${bars}, ${keyboard.top}px)` : bars;
}

/**
 * A bottom sheet's widest, in the chrome's own pixels: a medium dialog's
 * (docs/design/design-v1-look-pass.md 2.8). A sheet as wide as a tablet held
 * upright set a field's label 600 px from its input and ran help past 90
 * characters a line, so a wider screen centers the sheet over the map at
 * this width. A phone, under 560 px across, never meets it. The sheet on
 * the right of a phone held sideways has its own width (sideSheetWidth),
 * and the very short mode keeps the whole screen.
 */
export const SHEET_MAX_WIDTH = theme.layout.dialog.md;

/** A sheet's width in the chrome's own pixels, its borders included, for a layout `layoutWidth` across. */
export function sheetWidth(mode: "bottom" | "side" | "full", layoutWidth: number): number {
  if (mode === "side") return sideSheetWidth(layoutWidth);
  return mode === "bottom" ? Math.min(layoutWidth, SHEET_MAX_WIDTH) : layoutWidth;
}

// ------------------------------------------------------------ sideways sheets (docs/design/design-v1-layout-hierarchy.md 4.2)

/** A sheet header's one row, and the stacked header of a narrow sheet: 6 px, the 44 px row, a 22 px title line, 6 px. */
export const SHEET_HEADER = 56;
export const SHEET_HEADER_STACKED = 78;
/** The least body a sheet keeps below its header: two 44 px rows, one whole control and room to see there is more. */
export const SHEET_BODY_MIN = 88;
/** A header's title never shrinks below a few letters and the ellipsis (SheetHeader.tsx). */
const TITLE_MIN = 40;
const HEADER_GAP = theme.space(1);
/** Back while it asks "Discard changes?" (SheetHeader.tsx BackButton): its icon, the words and its padding, with a few px for a wider font. */
const ASKING_BACK = 176;

/** Whether a header `width` px across holds Back asking its question beside Expand sheet and Close. Where it does not, Expand sheet steps aside until the question is answered, as the header's actions do, or Close would run past the sheet's edge. */
export function askFitsExpand(width: number): boolean {
  return width >= ASKING_BACK + 2 * (theme.touch + HEADER_GAP) + 2 * theme.space(2);
}

/**
 * Whether a sheet's header stacks: its buttons at 44 px each, a title of
 * at least 40 px, a 4 px gap between each two and the header's side
 * padding (8 px, or 4 px when it holds actions such as the dock's) do not
 * fit in one row. Back, Hide and Close need 200 px, or 192 with actions.
 * `width` is the header's: the sheet's width less its side padding (the
 * safe areas it holds) and its 1 px borders, which Room knows from the
 * layout, so the header never flickers between two shapes as it measures.
 */
export function headerStacks(input: { width: number; buttons: number; actions: boolean }): boolean {
  const padding = input.actions ? theme.space(1) : theme.space(2);
  return input.width < input.buttons * (theme.touch + HEADER_GAP) + TITLE_MIN + 2 * padding;
}

/** A sheet docked on the right of a phone held sideways: 340 px, or 60% of a narrower layout (Sheet.tsx). */
export function sideSheetWidth(layoutWidth: number): number {
  return Math.min(theme.layout.landscapeSheetWidth, layoutWidth * 0.6);
}

/**
 * A sideways sheet runs from under the top bars (52 px, and 48 more while
 * the turn strip is a band) to the toolbar (60 px), inside the safe areas.
 * Where that leaves its body under 88 px below its header, inside its 1 px
 * borders, it opens in the very short mode, "full": the whole screen,
 * modal, over the bars. All of it comes from the layout, never from a
 * measure.
 */
export function sheetMode(input: { height: number; safeTop: number; safeBottom: number; topBars: number; header: number }): "side" | "full" {
  const body = input.height - input.safeTop - input.topBars - input.safeBottom - theme.layout.toolbar - input.header - 2 * theme.line.border;
  return body < SHEET_BODY_MIN ? "full" : "side";
}
