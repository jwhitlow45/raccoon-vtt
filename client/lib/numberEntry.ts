/**
 * Entering a box that holds a number selects the number, so typing replaces it. A tap put the caret where it landed, and
 * "24" typed into "10" made "2410". A press in a box that already has focus places the caret as the browser does.
 *
 * One listener does it for the whole app, by markup alone, so a new number box needs no code: it is a text box with
 * `inputMode` "numeric" or "decimal", or with `data-number` where the keypad must keep its minus sign. A box that keeps a
 * half-typed amount for the next press, as HP change does, carries `data-entry` and keeps its caret
 * (numberEntry.scan.test.ts finds a number box with neither mark).
 */

/** The input types with a selection the page may set. Any other throws. */
const TEXT_TYPES = new Set(["text", "search", "tel"]);
const DIGIT_KEYPADS = new Set(["numeric", "decimal"]);

type NumberBox = Pick<HTMLInputElement, "value" | "selectionStart" | "selectionEnd" | "setSelectionRange">;

/** The parts of an element `isNumberBox` reads, so a test needs no page. */
type BoxLike = { tagName?: unknown; type?: unknown; inputMode?: unknown; readOnly?: unknown; disabled?: unknown; dataset?: { number?: string; entry?: string } };

/** Whether `el` is a box that holds a number and can be typed in now. */
export function isNumberBox(el: unknown): el is NumberBox {
  if (typeof el !== "object" || el === null) return false;
  const box = el as BoxLike;
  if (box.tagName !== "INPUT" || typeof box.type !== "string" || !TEXT_TYPES.has(box.type)) return false;
  if (box.readOnly === true || box.disabled === true || box.dataset?.entry !== undefined) return false;
  return box.dataset?.number !== undefined || (typeof box.inputMode === "string" && DIGIT_KEYPADS.has(box.inputMode));
}

function selectWhole(box: NumberBox): void {
  // Never select(): iOS ignores it on a box the viewer tapped.
  box.setSelectionRange(0, box.value.length);
}

/** The parts of an event these rules read. */
export type EntryEvent = { target?: unknown; button?: number; isPrimary?: boolean };
type Listen = (type: string, listener: (e: EntryEvent) => void, options?: AddEventListenerOptions) => void;
export type EntryPage = { readonly activeElement: unknown; addEventListener: Listen; removeEventListener: Listen };
export type EntryWindow = Pick<EntryPage, "addEventListener" | "removeEventListener">;

/** The number box a press on `target` enters, and whether the press is on the box itself or on its label. */
function pressed(target: unknown): { box: NumberBox; onBox: boolean } | null {
  if (isNumberBox(target)) return { box: target, onBox: true };
  const label = (target as { closest?(selector: string): { control?: unknown } | null } | null | undefined)?.closest?.("label");
  return isNumberBox(label?.control) ? { box: label.control, onBox: false } : null;
}

/**
 * Listens on `page` for boxes being entered. Returns a stop for tests.
 *
 * It listens on the document, below the window, on purpose: a sheet that changes its mode takes focus from its field, or
 * from one in a dialog over it, and gives it back while the window swallows every focus event (modalDialog.ts deafToFocus). Heard here, the first digit
 * typed as a phone's keyboard opens would be selected, and the second would replace it.
 */
export function trackNumberEntry(page: EntryPage, win: EntryWindow): () => void {
  /**
   * The box this press is entering. A press on it places a caret on the way down and again on the way up, after focus, so
   * its number is selected at the click. On a phone focus itself comes after the pointer is up, so the note outlives that.
   */
  let entering: ReturnType<typeof pressed> = null;
  /** What had focus as the window lost it: the browser gives focus back there, which is no new entry. */
  let away: unknown = null;

  const onPointerDown = (e: EntryEvent) => {
    entering = null;
    if (e.button !== 0 || e.isPrimary === false) return;
    const press = pressed(e.target);
    if (press !== null && page.activeElement !== press.box) entering = press;
  };
  const onPointerCancel = () => {
    entering = null;
  };
  const onFocusIn = (e: EntryEvent) => {
    const back = away;
    away = null;
    if (!isNumberBox(e.target) || e.target === back) return;
    // A press on a label places no caret, so only one on the box waits for its click.
    if (entering?.onBox && entering.box === e.target) {
      // A box left with its number selected has that selection again by now, and a press inside a selection places its caret only after the click, over what the click selects.
      // A caret already in place, as from a browser that places it before focus, stays: a drag starts from it.
      if (e.target.selectionStart !== e.target.selectionEnd) e.target.setSelectionRange(0, 0);
      return;
    }
    selectWhole(e.target);
  };
  const onClick = (e: EntryEvent) => {
    if (entering === null) return;
    const { box } = entering;
    const focused = page.activeElement === box;
    // A label is clicked first, then it focuses its box and clicks that.
    if (!focused && e.target !== box) return;
    entering = null;
    // A drag that selected part of the number keeps its part.
    if (focused && isNumberBox(box) && box.selectionStart === box.selectionEnd) selectWhole(box);
  };
  const onWindowBlur = () => {
    away = page.activeElement;
  };

  const heard = [
    ["pointerdown", onPointerDown],
    ["pointercancel", onPointerCancel],
    ["focusin", onFocusIn],
    ["click", onClick],
  ] as const;
  // Capture, so a handler that stops the event does not hide it from here.
  const options: AddEventListenerOptions = { capture: true, passive: true };
  for (const [type, listener] of heard) page.addEventListener(type, listener, options);
  // No capture here: it would hear every element's blur too.
  win.addEventListener("blur", onWindowBlur);
  return () => {
    for (const [type, listener] of heard) page.removeEventListener(type, listener, options);
    win.removeEventListener("blur", onWindowBlur);
  };
}

/** Starts it for the page, once. */
export function startNumberEntry(): void {
  trackNumberEntry(document as unknown as EntryPage, window as unknown as EntryWindow);
}
