import type { Label } from "#shared/model.ts";
import { MAX_NAME, type OpOf } from "#shared/protocol.ts";
import type { LabelBox } from "#shared/rules/labels.ts";
import { paneLane, SUMMARY_ROW, type PaneLane, type PaneLaneBox } from "../../canvas/barDock.ts";
import type { Insets, Size } from "../../lib/camera.ts";
import type { BuildMode } from "./store.ts";

/**
 * The rules of a map label's edit pane (features section 3): which taps
 * open it, what it offers, when Delete fires and where the pane sits. Plain
 * functions, so they run under node --test. LabelPane.tsx draws the pane,
 * and labelTap.ts and the canvas feed it taps.
 */

/** Label sizes in cells, for placing a label and in its pane. */
export const LABEL_SIZES = [
  { value: 0.45, label: "S" },
  { value: 0.7, label: "M" },
  { value: 1.1, label: "L" },
] as const;

export type SizeOption = { value: number; label: string };

function sameSize(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

/**
 * The sizes the pane offers for a label of size `current`. A label can hold
 * a size the list lacks (from a backup, or a list that changed since), and
 * that size stays a choice of its own, so Done never resizes a label the DM
 * did not resize.
 */
export function paneSizes(current: number): SizeOption[] {
  // A listed size off by a rounding error takes the label's own value, so it shows as chosen.
  const list: SizeOption[] = LABEL_SIZES.map((o) => ({ value: sameSize(o.value, current) ? current : o.value, label: o.label }));
  if (list.some((o) => o.value === current)) return list;
  return [...list, { value: current, label: String(Math.round(current * 100) / 100) }].sort((a, b) => a.value - b.value);
}

/** What the pane needs to know about the tool in use. */
export type PaneTool = {
  role: "dm" | "player";
  /** The active tool's id. */
  tool: string;
  /** The builder's mode, which matters only while the builder is the tool. */
  mode: BuildMode;
};

/**
 * Whether a label's pane may be open. Labels are the DM's to edit. The
 * builder's other modes put a tap to their own use (paint, erase, a wall),
 * and the other tools to theirs, so only Select and the builder's Label
 * mode open it.
 */
export function labelPaneAllowed(t: PaneTool): boolean {
  return t.role === "dm" && (t.tool === "select" || (t.tool === "build" && t.mode === "label"));
}

export type LabelTapOutcome = { kind: "open"; labelId: string } | { kind: "close" } | { kind: "pass" };

/**
 * What a tap on the map does to the pane. A tap on a label opens its pane,
 * and a tap away from one closes the pane that is open, without placing a
 * label or letting go of anything else. Otherwise the tap is the tool's
 * (`pass`): the builder places a label, Select lets go of the selection.
 */
export function labelTapOutcome(input: PaneTool & { hit: string | null; open: string | null }): LabelTapOutcome {
  if (!labelPaneAllowed(input)) return { kind: "pass" };
  if (input.hit !== null) return { kind: "open", labelId: input.hit };
  return input.open !== null ? { kind: "close" } : { kind: "pass" };
}

/**
 * A label's text as typed, made fit to send: a pasted tab or line break,
 * which the protocol refuses in single-line text, becomes a space, and the
 * ends are trimmed.
 */
export function cleanLabelText(text: string): string {
  return text.replace(/[\p{Cc}\u2028\u2029]/gu, " ").trim();
}

type LabelPatch = Partial<Pick<Label, "x" | "y" | "text" | "size">>;

/** The op for one change to a label. It names the fields changed, so the room keeps what another DM has done to the others. */
export function labelChange(label: Label, patch: LabelPatch): OpOf<"build.label"> {
  const { x, y, text, size } = { ...label, ...patch };
  return { t: "build.label", sceneId: label.sceneId, labelId: label.id, label: { x, y, text, size }, only: Object.keys(patch) as (keyof LabelPatch)[] };
}

export type LabelDraft = Pick<Label, "text" | "size">;

/** The draft with a field changed. Only what stands as the DM set it is in it, and the rest follows the label, as does a field put back to what the label has. */
export function editLabel(label: LabelDraft, draft: Partial<LabelDraft>, change: Partial<LabelDraft>): Partial<LabelDraft> {
  const next = { ...draft, ...change };
  if (next.text === label.text) delete next.text;
  if (next.size === label.size) delete next.size;
  return next;
}

export type LabelCommit =
  /** The fields the DM changed. */
  | { kind: "update"; patch: Partial<LabelDraft> }
  /** Nothing changed, so Done sends nothing and leaves no empty step to undo. */
  | { kind: "unchanged" }
  /** No text left. Delete is how a label goes. */
  | { kind: "empty" }
  | { kind: "tooLong" };

/** What Done sends for a draft. A text its DM has not touched stays as it is, such as one with spaces at its ends from an import. */
export function commitDraft(label: LabelDraft, draft: LabelDraft): LabelCommit {
  const text = draft.text === label.text ? draft.text : cleanLabelText(draft.text);
  if (!text) return { kind: "empty" };
  if (text.length > MAX_NAME) return { kind: "tooLong" };
  const patch = { ...(text === label.text ? {} : { text }), ...(sameSize(draft.size, label.size) ? {} : { size: draft.size }) };
  return Object.keys(patch).length === 0 ? { kind: "unchanged" } : { kind: "update", patch };
}

/**
 * Whether an Escape closes the pane. A modal dialog over the room takes it,
 * and so does a text field outside the pane, which uses Escape to drop its
 * own edit. Inside the pane Escape closes it, dropping the draft. The room
 * marks an Escape it used for something nearer (a phone's sheet) as
 * handled. An Escape that ends an input method's composing belongs to the
 * input method, so `composing` is required: a caller that forgets
 * `isComposing(e)` fails the typecheck.
 */
export function paneEscape(input: { key: string; handled: boolean; dialogOpen: boolean; editingElsewhere: boolean; composing: boolean }): boolean {
  return input.key === "Escape" && !input.composing && !input.handled && !input.dialogOpen && !input.editingElsewhere;
}

/**
 * Where to pan the map so a label shows above its bottom sheet, as
 * fractions of the canvas (encounter/pan.ts requestPan), or null when it
 * already shows between the top bar and the sheet. On a phone the sheet
 * and the builder's option bar together cover most of the lower half, where
 * the label tapped often is.
 */
export function sheetPanAnchor(input: { viewport: Size; insets: Insets; sheetHeight: number; box: LabelBox }): { x: number; y: number } | null {
  const { viewport, box } = input;
  const top = input.insets.top + MARGIN;
  const bottom = viewport.height - input.insets.bottom - input.sheetHeight - MARGIN;
  if (bottom <= top) return null;
  const shows = box.y0 >= top && box.y1 <= bottom && box.x0 >= 0 && box.x1 <= viewport.width;
  return shows ? null : { x: 0.5, y: (top + bottom) / 2 / viewport.height };
}

/** Below this canvas width the pane is a bottom sheet, as panels are on a phone. */
export const SHEET_BELOW_PX = 600;
export const PANE_WIDTH = 296;
/** The gap between a label and its pane. */
const GAP = 10;
const MARGIN = 8;
/** A pane squeezed past this scrolls rather than shrinking further. */
export const PANE_MIN_HEIGHT = 120;
/** With less than this over and under its thing, a card that needs more stands beside it. Less than a light's, a pin's, stairs' or a trap's card takes, so one that grows as a group in it unfolds stays where it is. */
const ROOM_ENOUGH = 360;

/**
 * `overBars`: a pane that stands over the top bars, where they leave it
 * less than its least height (labelPaneFrame draws it over them). `lane`: a card's place against the alerts column while it shows
 * a card (canvas/barDock.ts paneLane), which the pane publishes so the
 * column shows its summary row for "summary".
 */
export type PanePlacement =
  | { kind: "sheet"; bottom: number; maxHeight: number; overBars?: true }
  | { kind: "card"; left: number; top: number; width: number; maxHeight: number; lane?: PaneLane; overBars?: true };

/** The height between the bars (`insets`) that a bottom sheet pane may take, less its margins. Where that is under PANE_MIN_HEIGHT, the pane keeps PANE_MIN_HEIGHT all the same, over the top bars. */
export function sheetPaneRoom(input: { viewport: Size; insets: Insets }): number {
  return input.viewport.height - input.insets.bottom - input.insets.top - 2 * MARGIN;
}

/**
 * Where the pane sits over the canvas. On a narrow screen it is a bottom
 * sheet just above the toolbar and the tool's options. Otherwise it hangs
 * under the label, or over it when there is more room there, clear of the
 * bars along each side (`insets`), and scrolls inside when it fits neither.
 * With little room both over and under it, the card stands beside the label
 * where a side holds it, as high as it needs to be between the bars, so a
 * low screen shows more of it than its header and one row.
 * `box` is the label's box on screen, in pixels from the canvas's top left.
 *
 * A bottom sheet keeps its least height, 120 px, where the bars leave it
 * less, as at 480 x 320 at 130%, where they leave 78 px beside the Trap
 * tool's options. Shrunk to the room, its header alone would fill it, with
 * no room left to edit in. So there it stands over the top bars instead
 * (`overBars`), which would otherwise hide its header and Close, up to the
 * screen's top at most.
 *
 * A card with less than its least height under the label rises over the
 * label, its foot on the bottom bars' edge, rather than reach under them,
 * as at 844 x 390 at 130% in a fight, where the turn band takes the room
 * and the toolbar would take a tap on its Done. Where the tool's hint line
 * takes the room between the bars under its least height too, the card
 * stands over the top bars as a sheet does.
 *
 * A card keeps out of the fight's alerts while their column shows a card
 * (`lane`, canvas/barDock.ts paneLaneBox), whose cards would otherwise
 * cover its header, Close and folds (docs/design/design-v1-look-pass-2.md 2.8):
 * left of the lane where the room there holds it, else under the
 * column's summary row where it meets the lane across. A bottom sheet
 * leaves the lane to usePaneDock (pages/RoomDock.tsx), which folds the
 * column.
 */
export function panePlacement(input: { viewport: Size; insets: Insets; box: LabelBox; height: number; lane: PaneLaneBox | null }): PanePlacement {
  const { viewport, insets, box, height, lane } = input;
  const bottomLimit = viewport.height - insets.bottom - MARGIN;
  if (viewport.width < SHEET_BELOW_PX) {
    const room = sheetPaneRoom(input);
    if (room >= PANE_MIN_HEIGHT) return { kind: "sheet", bottom: insets.bottom, maxHeight: room };
    return { kind: "sheet", bottom: insets.bottom, maxHeight: Math.max(0, Math.min(PANE_MIN_HEIGHT, viewport.height - insets.bottom)), overBars: true };
  }
  const width = Math.min(PANE_WIDTH, viewport.width - insets.left - insets.right - 2 * MARGIN);
  const side = lane ? paneLane({ laneLeft: lane.left, roomLeft: insets.left, width }) : null;
  const rightLimit = Math.min(viewport.width - insets.right, side === "beside" && lane ? lane.left : Infinity) - MARGIN;
  const center = (box.x0 + box.x1) / 2;
  const left = Math.max(insets.left + MARGIN, Math.min(center - width / 2, rightLimit - width));
  // Under the summary row only where the card reaches across into the lane: elsewhere the row is not in its way.
  const topAt = (cardLeft: number) => (side === "summary" && lane !== null && cardLeft + width > lane.left ? Math.max(insets.top, lane.top + SUMMARY_ROW) : insets.top) + MARGIN;
  const topLimit = topAt(left);
  const belowTop = Math.max(topLimit, box.y1 + GAP);
  const spaceBelow = bottomLimit - belowTop;
  const aboveBottom = Math.min(bottomLimit, box.y0 - GAP);
  const spaceAbove = aboveBottom - topLimit;
  const placed = side === null ? null : { lane: side };
  const cardAt = (cardLeft: number, top: number, maxHeight: number): PanePlacement => {
    const highest = bottomLimit - PANE_MIN_HEIGHT;
    if (highest >= topAt(cardLeft)) return { kind: "card", left: cardLeft, top: Math.min(top, highest), width, maxHeight: Math.max(PANE_MIN_HEIGHT, maxHeight), ...placed };
    const over = Math.max(MARGIN, highest);
    return { kind: "card", left: cardLeft, top: over, width, maxHeight: Math.min(PANE_MIN_HEIGHT, bottomLimit - over), overBars: true, ...placed };
  };
  const room = Math.max(spaceBelow, spaceAbove);
  if (room < Math.min(height, ROOM_ENOUGH)) {
    const right = Math.max(insets.left + MARGIN, box.x1 + GAP);
    const over = Math.min(rightLimit, box.x0 - GAP) - width;
    const beside = right + width <= rightLimit ? right : over >= insets.left + MARGIN ? over : null;
    const highest = beside === null ? Infinity : topAt(beside);
    if (beside !== null && bottomLimit - highest > room) {
      const tall = Math.min(height, bottomLimit - highest);
      const top = Math.max(highest, Math.min((box.y0 + box.y1 - tall) / 2, bottomLimit - tall));
      return cardAt(beside, top, bottomLimit - top);
    }
  }
  if (height <= spaceBelow || spaceBelow >= spaceAbove) {
    // Below its least height under the label, cardAt lifts it over the label rather than run it under the bottom bars, whose toolbar would take a tap on its Done.
    return cardAt(left, belowTop, spaceBelow);
  }
  return cardAt(left, Math.max(topLimit, aboveBottom - height), spaceAbove);
}
