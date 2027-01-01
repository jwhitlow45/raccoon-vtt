/**
 * A click that the page hands from where it landed to the control it was
 * meant for, such as a button that scrolled from under the finger. The browser
 * trusts no click a script makes, and what guards against a double tap lets a
 * script's click pass. This one is still a person's press, so they read it here.
 */

/** When the person made each, on the page's clock. */
const handed = new WeakMap<object, number>();

/** Gives `click` to `control` as its own. */
export function handClick(control: EventTarget, click: MouseEvent): void {
  const own = new MouseEvent("click", click);
  handed.set(own, click.timeStamp);
  control.dispatchEvent(own);
}

/** When a person made this press, on the page's clock, or undefined for a click that is a script's alone. React's event holds the browser's own. */
export function pressedByPerson(press: Pick<Event, "isTrusted" | "timeStamp"> & { nativeEvent?: object }): number | undefined {
  return press.isTrusted ? press.timeStamp : handed.get(press.nativeEvent ?? press);
}
