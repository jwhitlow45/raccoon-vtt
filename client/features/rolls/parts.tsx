import type { CSSProperties, ReactNode, Ref } from "react";
import { Icon } from "../../components/Icon.tsx";
import { wear } from "../../components/kinds/look.ts";
import { atTheEnd, SIGNS } from "../../components/kinds/signs.ts";
import { Tag } from "../../components/Tag.tsx";
import { theme } from "../../lib/theme.ts";

/** A card in the fight alerts column, as the concentration card there looks. */
export const cardStyle: CSSProperties = {
  pointerEvents: "auto",
  padding: `${theme.space(2)}px ${theme.space(3)}px`,
  borderRadius: theme.radius.md,
  background: theme.color.surfaceRaised,
  border: `${theme.line.border}px solid ${theme.color.border}`,
  color: theme.color.text,
  boxShadow: theme.shadow.float,
};

/**
 * The first line of a card there, whose tap folds the card. It wears the look
 * of an OpenLine and is a button of its own, since it is no heading, is as low
 * as the buttons beside it, holds marked words, and takes the focus back.
 *
 * `last` where nothing stands after it, so its arrow ends on the card's edge.
 */
export function CardFold(props: { buttonRef: Ref<HTMLButtonElement>; open: boolean; onToggle(): void; name?: string; describedBy?: string; last?: boolean; children: ReactNode }) {
  const { open } = props;
  return (
    <button ref={props.buttonRef} type="button" {...FOLD_MARKS} aria-expanded={open} aria-label={props.name} aria-describedby={props.describedBy} onClick={props.onToggle} style={FOLD}>
      {props.children}
      <Icon name={open ? SIGNS.opened : SIGNS.opens} size="sm" style={{ flex: "none", color: theme.color.textMuted, ...(props.last ? atTheEnd(SIGNS.opens) : null) }} />
    </button>
  );
}

const { style: FOLD_LOOK, ...FOLD_MARKS } = wear("openLine");
const FOLD: CSSProperties = { ...FOLD_LOOK, flex: 1, minWidth: 0, minHeight: theme.touch, paddingBlock: 0, display: "flex", alignItems: "center", gap: theme.space(2), textAlign: "start" };

/** What such a card is about, in its first line. */
export const CARD_TITLE: CSSProperties = { flex: 1, minWidth: 0, fontWeight: theme.weight.bold, fontSize: theme.font.body14 };

/** Pass or Fail as a word in its tone, never color alone, or "Mark it" while a roll with no DC waits for the DM. */
export function ResultBadge(props: { result: "pass" | "fail" | undefined; wantsMark?: boolean }) {
  if (props.result === undefined && !props.wantsMark) return null;
  const tone = props.result === "pass" ? "success" : props.result === "fail" ? "danger" : "warning";
  const text = props.result === "pass" ? "Pass" : props.result === "fail" ? "Fail" : "Mark it";
  return (
    <Tag tone={tone} dense>
      {text}
    </Tag>
  );
}

/**
 * Whether an element can take focus now: on the page and drawn, so not
 * folded under a `hidden` ancestor (a sheet's dock folds the alerts
 * column), where focus() would do nothing.
 */
export function focusable(el: HTMLElement | null): el is HTMLElement {
  return el !== null && el.isConnected && el.getClientRects().length > 0 && el.closest("[hidden]") === null;
}
