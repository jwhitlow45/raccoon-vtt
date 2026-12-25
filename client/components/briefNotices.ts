/**
 * What the room's notices take from the body of a sheet that holds them
 * (pages/modalSlot.tsx) while they show, for a part that sizes itself from
 * that body: each one's height and the gap it brings, the column's gap or
 * the places' foot padding, which globals.css keeps the same.
 */
export type NoticePlace = "turn" | "toasts" | "connection";

/** The places of notices that go by themselves within seconds. */
const PASSING: readonly NoticePlace[] = ["turn", "toasts"];
/** Those, and the connection's, whose notice goes by itself too, once the room is back. */
const BRIEF: readonly NoticePlace[] = [...PASSING, "connection"];

/**
 * What a notice of a few seconds takes. A part such as the round header
 * (panels/TrackerPanel.tsx) adds it back, so none ever changes it. A notice
 * that lasts keeps its room taken. 0 outside such a sheet.
 */
export function passingNoticesPx(inside: Element): number {
  return noticesPx(inside, PASSING);
}

/** The same with the connection's notice, for a part that stays where it is while the page connects again: the turn buttons under the order, and every foot (kinds/ActionRow.tsx). */
export function briefNoticesPx(inside: Element): number {
  return noticesPx(inside, BRIEF);
}

function noticesPx(inside: Element, names: readonly NoticePlace[]): number {
  const notices = inside.closest("dialog")?.querySelector("[data-rvtt-modal-notices]");
  if (!notices || notices.hasAttribute("data-rvtt-notices-wait")) return 0;
  const gap = parseFloat(getComputedStyle(notices).rowGap) || 0;
  let px = 0;
  for (const name of names) {
    const place = notices.querySelector<HTMLElement>(`[data-rvtt-modal-slot="${name}"]`);
    if (place && place.offsetHeight > 0) px += place.offsetHeight + gap;
  }
  return px;
}
