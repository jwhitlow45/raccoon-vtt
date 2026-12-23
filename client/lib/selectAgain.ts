import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** A text box as far as its selection goes. */
export type SelectableField = { value: string; selectionStart?: number | null; selectionEnd?: number | null };

/**
 * Whether the field's whole value is selected. An empty box has only its caret, so it counts for a number alone: a digit
 * typed at the end of a number that arrived under the caret would make another number. A select or a color input has no
 * selection, so it never counts.
 */
export function selectedWhole(field: SelectableField, number: boolean): boolean {
  return field.selectionStart === 0 && field.selectionEnd === field.value.length && (number || field.value !== "");
}

type Box = HTMLInputElement | HTMLTextAreaElement;

/**
 * A note that `field` was selected whole, taken before a value from outside is drawn into it. Call `draw` with the
 * focused element once it is drawn, and `drop` for a note that will never be drawn. A key can land between the two, and
 * what it typed must not be selected for the next key to replace, so input on the field spends the note.
 */
export function noteSelection(field: Pick<Box, "value" | "setSelectionRange" | "addEventListener" | "removeEventListener">): { draw(focused: unknown): void; drop(): void } {
  const was = field.value;
  let typed = false;
  const onInput = () => {
    typed = true;
  };
  field.addEventListener("input", onInput);
  const drop = () => field.removeEventListener("input", onInput);
  return {
    draw(focused) {
      drop();
      if (!typed && field.value !== was && focused === field) field.setSelectionRange(0, field.value.length);
    },
    drop,
  };
}

/**
 * A value drawn into a focused box drops its selection and leaves the caret at the end, so what was about to replace the
 * old value would be added to the new one. `own` holds the caller's boxes, and no other box is ever read or touched. Call
 * the returned function just before drawing a value from outside: a focused box of the caller's that was selected whole
 * is selected whole again. A caret or a part selection is left as the browser leaves it.
 */
export function useSelectAgain(own: readonly RefObject<Box | null>[], number = false): () => void {
  // Each ref is one object for the life of its owner, so the first list stands for all of them.
  const boxes = useRef(own);
  const pending = useRef<ReturnType<typeof noteSelection> | null>(null);
  // State, not the ref above, so the note is drawn in the commit that draws the value and never by a later one.
  const [noted, setNoted] = useState<ReturnType<typeof noteSelection> | null>(null);
  useLayoutEffect(() => {
    noted?.draw(document.activeElement);
  }, [noted]);
  return useCallback(() => {
    const field = boxes.current.map((box) => box.current).find((box) => box !== null && box === document.activeElement);
    if (!field || !selectedWhole(field, number)) return;
    pending.current?.drop();
    pending.current = noteSelection(field);
    setNoted(pending.current);
  }, [number]);
}
