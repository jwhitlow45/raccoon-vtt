import type { ChangeEvent, KeyboardEvent, RefObject } from "react";
import { useDraft } from "../features/tokens/ui.tsx";
import { isComposing } from "../lib/composing.ts";
import { SAVED_VALUE_ATTR } from "../lib/sheetSwipe.ts";

export type SavedField = {
  /** What the field shows. */
  text: string;
  /** For the input itself. */
  field: {
    ref: RefObject<(HTMLInputElement & HTMLTextAreaElement) | null>;
    value: string;
    onFocus(): void;
    onChange(e: ChangeEvent<HTMLInputElement>): void;
    onBlur(): void;
    onKeyDown(e: KeyboardEvent<HTMLInputElement>): void;
  } & { readonly [SAVED_VALUE_ATTR]: string };
};

/**
 * A line that saves on Enter and as its field is left, and is never sent
 * letter by letter: a scene's name, a light's radius. It follows `saved`,
 * the room's value, until somebody types in it. From then on the text is
 * theirs, whoever changes the value meanwhile, and a field taken off the
 * page saves it too (tokens/ui.tsx useDraft). Escape lets it go.
 *
 * `save` hears what was typed, and only where something was. The field shows
 * the room's value again after it, so a text that saves nothing, such as an
 * empty name, goes back by itself. Where `save` answers "stays" the text
 * stands as it was typed, for the error under it.
 *
 * A field taken off the page may go because somebody else took away what it
 * is a part of, and its save would put that back. `stands` is asked then,
 * and no leaves the room alone. A `save` that reads the room as it is by
 * then needs none.
 */
export function useSavedField(saved: string, save: (typed: string) => "stays" | void, how: { number?: boolean; stands?(): boolean; onType?(): void; onDiscard?(): void } = {}): SavedField {
  const [text, setText, focus, leave, box] = useDraft(saved, how.number);
  leave.current = () => {
    if (how.stands?.() !== false) save(text);
  };
  const left = () => {
    if (!focus.onBlur()) return;
    if (save(text) === "stays") focus.onType();
    else focus.reset();
  };
  return {
    text,
    field: {
      ref: box,
      value: text,
      [SAVED_VALUE_ATTR]: saved,
      onFocus: focus.onFocus,
      onChange: (e) => {
        focus.onType();
        setText(e.target.value);
        how.onType?.();
      },
      onBlur: left,
      onKeyDown: (e) => {
        if (e.key === "Enter" && !isComposing(e.nativeEvent)) left();
        if (focus.onKeyDown(e)) how.onDiscard?.();
      },
    },
  };
}

/** A name that saves so, trimmed. An empty one goes back to what it was, and one that is the same sends nothing. */
export function useSavedName(saved: string, save: (name: string) => "stays" | void, how?: Parameters<typeof useSavedField>[2]): SavedField {
  return useSavedField(
    saved,
    (typed) => {
      const name = typed.trim();
      if (name !== "" && name !== saved) return save(name);
    },
    how,
  );
}
