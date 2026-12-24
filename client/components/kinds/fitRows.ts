import { effectiveZoom } from "../../features/device/layout.ts";

/**
 * What only a measurement can tell of a row of actions (ActionRow.tsx), on
 * the elements themselves: React draws none of it, so a render keeps it, and
 * a popover can ask for it again in the middle of its own measuring, before
 * anything is painted (Popover.tsx `place`).
 */

/** Lets `work` lay the element out another way for a moment while it holds its height, or Safari would scroll the page up around one that grows shorter near its end. */
function holding(el: HTMLElement, work: () => void): void {
  const { height } = el.style;
  el.style.height = `${el.getBoundingClientRect().height / effectiveZoom(el)}px`;
  work();
  el.style.height = height;
}

/** Whether one stands wholly under or over the other, so on another line of a row that wraps. */
function onOtherLines(a: HTMLElement, b: HTMLElement): boolean {
  return a.offsetTop >= b.offsetTop + b.offsetHeight || b.offsetTop >= a.offsetTop + a.offsetHeight;
}

/** Marks a group whose boxes don't all fit in a row (Acts). */
export function fitGroup(group: HTMLElement): void {
  holding(group, () => {
    group.removeAttribute("data-stacked");
    const boxes = [...group.querySelectorAll<HTMLElement>(":scope > :is([data-kind], [data-main])")];
    group.toggleAttribute("data-stacked", boxes.some((box, i) => i > 0 && onOtherLines(box, boxes[i - 1]!)));
  });
}

/**
 * Fits a row of actions and the groups in it.
 *
 * The row is a container, whose rules read its width, and a container counts
 * as 0 px wide in a box that sizes to its content, as a popover does. So the
 * width that all of it takes on one line is measured without that and given
 * back as the size it counts for.
 */
export function fitRow(container: HTMLElement): void {
  const row = container.querySelector<HTMLElement>(":scope > [data-actions]");
  if (!row) return;
  const groups = [...row.querySelectorAll<HTMLElement>("[data-acts]")];
  const pair = row.querySelector<HTMLElement>(":scope > [data-pair]");
  holding(container, () => {
    for (const group of groups) group.removeAttribute("data-stacked");
    pair?.removeAttribute("data-own-line");
    const { containerType } = container.style;
    container.style.containerType = "normal";
    row.style.width = "max-content";
    // Rounded up, or a last fraction of a pixel would send the last one onto a line of its own.
    const whole = Math.ceil(row.getBoundingClientRect().width / effectiveZoom(row));
    row.style.width = "";
    container.style.containerType = containerType;
    container.style.setProperty("contain-intrinsic-inline-size", `${whole}px`);
    for (const group of groups) fitGroup(group);
    // Where the main and its way out have a line to themselves, both ends of it are the row's edges, and the letters of the way out stand on one.
    const others = [...row.children].filter((c) => c !== pair) as HTMLElement[];
    if (pair) pair.toggleAttribute("data-own-line", others.length > 0 && others.every((c) => onOtherLines(c, pair)));
  });
}

/** The widest column in which a page's row ends in its main too, as it does over the page. In any row that narrow the main takes the free room (globals.css has the same width). */
const COLUMN = 480;

/** Whether a row stands in a column that narrow, or null while it is not drawn. */
export function inColumn(container: HTMLElement): boolean | null {
  const width = container.getBoundingClientRect().width / effectiveZoom(container);
  return width > 0 ? width <= COLUMN : null;
}

/** Fits every row and group of a box that is about to take the size of its content. */
export function fitRowsIn(box: HTMLElement): void {
  for (const container of box.querySelectorAll<HTMLElement>("[data-actions-room]")) fitRow(container);
  for (const group of box.querySelectorAll<HTMLElement>("[data-acts]")) if (!group.closest("[data-actions]")) fitGroup(group);
}
