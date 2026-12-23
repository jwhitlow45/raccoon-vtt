import { takesTypedText } from "./inputModality.ts";

/*
 * A number whose field went before it was all typed: another device ended
 * the fight under a row's Initiative, or took the row off. No key press
 * says so, and the next digits then land outside any field, where a digit
 * starts an HP change of the selected creatures, the Enter meant for the
 * number applies it, and Backspace deletes the tokens. The field counts
 * from the moment it takes focus, since it can go before the first digit.
 *
 * So the keys a number is typed with do nothing until the number is over:
 * at the first other key, Enter too, at a click or a tap, or as the window
 * loses focus, since after a switch to another program and back a digit
 * that did nothing would look broken. No clock ends it, since a slow
 * typist's next digit would then deal the damage, and the worst it costs is
 * a digit meant for the HP, typed again. Letters stay as they are, so a
 * tool's key works at once.
 */

const NUMBER_KEYS = /^(?:[0-9.,+-]|Backspace|Delete)$/;

/** The keys that finish or leave a field. What follows them was never the field's. */
const FINISHES = new Set(["Enter", "Escape", "Tab"]);

type RestPress = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; target: unknown };

export type NumberRest = {
  /** Hears every key press. Whether this one belongs to a number whose field is gone. */
  key(e: RestPress): boolean;
  /** What takes focus, by a press or by the app. */
  focus(target: unknown): void;
  /** What a click or a tap lands on. */
  pointer(target: unknown): void;
  /** The window lost focus. */
  away(): void;
};

type Field = { isConnected: boolean };

const fieldOf = (target: unknown): Field | null => (takesTypedText(target) ? (target as Field) : null);

export function numberRest(): NumberRest {
  let field: Field | null = null;
  return {
    key(e) {
      const typedIn = fieldOf(e.target);
      if (typedIn !== null) {
        field = FINISHES.has(e.key) ? null : typedIn;
        return false;
      }
      // Shift goes down before a plus sign.
      if (e.key === "Shift") return false;
      if (field !== null && !field.isConnected && !e.ctrlKey && !e.metaKey && !e.altKey && NUMBER_KEYS.test(e.key)) return true;
      field = null;
      return false;
    },
    focus(target) {
      const taken = fieldOf(target);
      // Focus the app hands on from a field that is gone, as to the panel's tab, leaves the number as unfinished as it was.
      if (taken !== null || field?.isConnected) field = taken;
    },
    pointer(target) {
      // A click in the field that has focus only moves the caret, and tells of no focus.
      field = fieldOf(target);
    },
    away() {
      field = null;
    },
  };
}
