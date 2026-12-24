import { useKeyHints, withKey } from "../../state/shortcuts.ts";

/** A key that does the same as a control, as a TurnOn and a Step take it. */
export type Keyed = { title: string; aria: string };

/**
 * The shortcuts of the controls on a creature's card and panel: `of` for a
 * TurnOn or a Step, `on` as the attributes of a button. Nothing for a viewer
 * who can press no key (state/shortcuts.ts useKeyHints).
 */
export function useKeyed() {
  const hints = useKeyHints();
  const of = (shortcut: string, name: string, part?: number): Keyed | undefined => {
    const hint = hints(shortcut, part);
    return hint ? { title: withKey(name, hint), aria: hint.aria } : undefined;
  };
  const on = (shortcut: string, name: string): { title: string; "aria-keyshortcuts": string } | null => {
    const keys = of(shortcut, name);
    return keys ? { title: keys.title, "aria-keyshortcuts": keys.aria } : null;
  };
  /** A shortcut of two keys, up first in its row, for the two buttons of a Step. */
  const step = (shortcut: string, down: string, up: string): { down: Keyed; up: Keyed } | undefined => {
    const lower = of(shortcut, down, 1);
    const higher = of(shortcut, up, 0);
    return lower && higher ? { down: lower, up: higher } : undefined;
  };
  return { of, on, step };
}
