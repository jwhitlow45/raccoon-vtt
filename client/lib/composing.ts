import type { KeyboardEvent } from "react";

/**
 * Whether a key press belongs to an input method, such as the Escape that
 * cancels a Japanese or Chinese word, so no handler of ours may take it.
 * `isComposing` alone misses one: Safari ends the composing before it sends
 * the key press that closed it, so that closing Escape arrives with
 * `isComposing` false and `keyCode` 229, the code browsers give a key the
 * input method took. `keyCode` is deprecated and nothing else tells the two
 * apart.
 */
export function isComposing(e: { readonly isComposing?: boolean; readonly keyCode?: number }): boolean {
  return e.isComposing === true || e.keyCode === INPUT_METHOD_KEY;
}

const INPUT_METHOD_KEY = 229;

/** For a form's `onKeyDown`: Enter sends the form from a text field alone. On a radio or a checkbox a browser would send it too. */
export function enterFromText(e: KeyboardEvent<HTMLElement>): void {
  const target = e.target as HTMLElement;
  if (e.key === "Enter" && target instanceof HTMLInputElement && (target.type === "radio" || target.type === "checkbox")) e.preventDefault();
}
