import { useCallback, useLayoutEffect, useState } from "react";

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

/**
 * A value drawn into a focused box drops its selection and leaves the caret at the end, so what was about to replace the
 * old value would be added to the new one. Call the returned function just before drawing a value from outside: a focused
 * box that was selected whole is selected whole again. A caret or a part selection is left as the browser leaves it.
 */
export function useSelectAgain(number = false): () => void {
  // State, not a ref, so the note is read in the commit that draws the value and never by a later one, such as a keystroke's.
  const [noted, setNoted] = useState<{ field: HTMLInputElement; was: string } | null>(null);
  useLayoutEffect(() => {
    if (noted && noted.field.value !== noted.was && document.activeElement === noted.field) noted.field.setSelectionRange(0, noted.field.value.length);
  }, [noted]);
  return useCallback(() => {
    const field = document.activeElement as HTMLInputElement | null;
    if (field && selectedWhole(field, number)) setNoted({ field, was: field.value });
  }, [number]);
}
