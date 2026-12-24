import type { Locator } from "playwright-core";

type Box = { parentElement: Box | null; scrollHeight: number; clientHeight: number; getBoundingClientRect(): { height: number } };
type Styles = { getComputedStyle(b: Box): { overflowY: string } };

/** How many pixels taller a control is than the scrolling panel around it, below 0 for one that fits, and 0 where nothing scrolls. */
export function rowPast(control: Locator): Promise<number> {
  return control.evaluate((el) => {
    const { getComputedStyle } = globalThis as unknown as Styles;
    let at = (el as unknown as Box).parentElement;
    while (at && !(at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY))) at = at.parentElement;
    return at ? Math.ceil((el as unknown as Box).getBoundingClientRect().height - at.getBoundingClientRect().height) : 0;
  });
}
