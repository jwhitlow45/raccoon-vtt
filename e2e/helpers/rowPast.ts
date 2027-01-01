import type { Locator } from "playwright-core";

/** How many pixels taller a control is than the scrolling panel around it, below 0 for one that fits, and 0 where nothing scrolls. */
export function rowPast(control: Locator): Promise<number> {
  return control.evaluate((el) => {
    let at = el.parentElement;
    while (at && !(at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY))) at = at.parentElement;
    return at ? Math.ceil(el.getBoundingClientRect().height - at.getBoundingClientRect().height) : 0;
  });
}
