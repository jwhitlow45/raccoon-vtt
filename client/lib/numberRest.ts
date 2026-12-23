import { takesTypedText } from "./inputModality.ts";

/*
 * The rest of a number whose field went while it was typed: another device
 * ended the fight under a row's Initiative, or took the row off. No key
 * press says so, and the next digits then land outside any field, where a
 * digit starts an HP change of the selected creatures, the Enter meant for
 * the number applies it, and Backspace deletes the tokens.
 *
 * So the keys a number is typed with do nothing until the number is over:
 * at the first other key, Enter too, or at a click or a tap. No clock ends
 * it, since a slow typist's next digit would then deal the damage, and the
 * worst it costs is a digit meant for the HP, typed again. Letters stay as
 * they are, so a tool's key works at once.
 */

const NUMBER_KEYS = /^(?:[0-9.,+-]|Backspace|Delete)$/;

/** The keys that finish or leave a field. What follows them was never the field's. */
const FINISHES = new Set(["Enter", "Escape", "Tab"]);

type RestPress = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; target: unknown };

export type NumberRest = {
  /** Hears every key press. Whether this one belongs to a number whose field is gone. */
  key(e: RestPress): boolean;
  /** A click or a tap: whatever was typed is over. */
  pointer(): void;
};

export function numberRest(): NumberRest {
  let field: { isConnected: boolean } | null = null;
  return {
    key(e) {
      if (takesTypedText(e.target)) {
        field = FINISHES.has(e.key) ? null : (e.target as { isConnected: boolean });
        return false;
      }
      // Shift goes down before a plus sign.
      if (e.key === "Shift") return false;
      if (field !== null && !field.isConnected && !e.ctrlKey && !e.metaKey && !e.altKey && NUMBER_KEYS.test(e.key)) return true;
      field = null;
      return false;
    },
    pointer() {
      field = null;
    },
  };
}
