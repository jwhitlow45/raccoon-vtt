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
