/** Which key an event is of. */
type KeyLike = { key: string; code: string };

/** What the window hears of a key. */
type KeyPress = Event & KeyLike & { repeat: boolean };

/** The physical key, or what it types where a device names none, as an on-screen keyboard does. */
const keyOf = (e: KeyLike) => e.code || e.key;

/**
 * Keeps the key that just picked something from pressing what the pick
 * opened. Until it is let go its repeats reach nothing and its keyup clicks
 * nothing, wherever focus went. A control that acts on keydown and sends
 * focus on needs this: a browser presses a focused button at each repeat of
 * a held Enter, and as a held Space is let go, so one long press on a
 * door's row in the Outliner would open the door too (D-261222-842).
 *
 * It follows the key and not a list of them, so no key that presses is
 * forgotten. Leaving the window ends it, since the keyup goes elsewhere. So
 * does a new press of the key, whose keyup went unheard, as macOS sends
 * none for a key let go with Command down.
 */
export function holdKey(pressed: KeyLike, host: EventTarget = window): void {
  const held = keyOf(pressed);
  const isHeld = (e: Event) => keyOf(e as KeyPress) === held;
  const onDown = (e: Event) => {
    if (!isHeld(e)) return;
    if (!(e as KeyPress).repeat) {
      end();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const onUp = (e: Event) => {
    if (!isHeld(e)) return;
    e.preventDefault();
    end();
  };
  const end = () => {
    host.removeEventListener("keydown", onDown, true);
    host.removeEventListener("keyup", onUp, true);
    host.removeEventListener("blur", end);
  };
  // At the window first, before the control that has focus by then.
  host.addEventListener("keydown", onDown, true);
  host.addEventListener("keyup", onUp, true);
  host.addEventListener("blur", end);
}

const REPEATS_ATTR = "data-key-repeats";

/** Marks a group of buttons that a held Enter goes on pressing, such as a stepper's − and +. */
export const KEY_REPEATS = { [REPEATS_ATTR]: "" } as const;

/**
 * Makes a held Enter one press, all over the page. A browser clicks a
 * focused button again at each repeat, about thirty times a second, so one
 * long press on Next turn sent a dozen turns, and on End the fight it armed
 * the button and then pressed it again, which is the second look a two-press
 * button is there to ask for. A repeat reaches no field's or form's Enter
 * either, and nothing a press opened, wherever it sent focus.
 *
 * It holds for the page rather than for each button, so a button added
 * later is covered too. Two places keep the repeats of a press that began on
 * them: text of several lines, where each is a new line, and what is marked
 * KEY_REPEATS, whose value a hold runs through. Space needs none of this: a
 * browser clicks once, as it is let go. Arrows move on while held.
 */
export function pressEnterOnce(host: EventTarget = window): void {
  let began: EventTarget | null = null;
  // At the window first, before the control that has focus.
  host.addEventListener(
    "keydown",
    (event) => {
      const e = event as KeyPress & Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "isComposing">;
      if (e.key !== "Enter" || e.isComposing) return;
      if (!e.repeat) {
        began = e.target;
        return;
      }
      if (e.target === began && !e.ctrlKey && !e.metaKey && repeatsEnter(e.target as Element | null)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
}

/** Not a stepper's own number field: there Enter saves the value, or sends its form. */
function repeatsEnter(el: Element | null): boolean {
  if (typeof el?.matches !== "function") return false;
  return el.matches(`textarea, [${REPEATS_ATTR}] button`);
}
