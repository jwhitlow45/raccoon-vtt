import type { CSSProperties, ReactNode, Ref } from "react";
import { theme } from "../../lib/theme.ts";

/** One card of the fight alerts column (FightAlerts.tsx FightAlerts), shared by every kind so they stack alike. */
export const alertCard: CSSProperties = {
  pointerEvents: "auto",
  padding: `${theme.space(2)}px ${theme.space(3)}px`,
  borderRadius: theme.radius.md,
  background: theme.color.surfaceRaised,
  border: `${theme.line.border}px solid ${theme.color.border}`,
  color: theme.color.text,
  boxShadow: theme.shadow.float,
};

/**
 * A card that shows a title and a line over what it asks: the concentration,
 * death save, Regeneration, recharge and save-ends cards. The turn card folds
 * to a row, and draws its own.
 */
export function AlertCard(props: { ref?: Ref<HTMLElement>; kind: "concentration" | "deathSave" | "notice"; id: string; label: string; title: ReactNode; line?: ReactNode; children: ReactNode }) {
  return (
    // Focusable from script, not by Tab, so the dock's summary can show it (pages/fold.ts focusAlert).
    <section
      ref={props.ref}
      role="group"
      aria-label={props.label}
      tabIndex={-1}
      data-focus-home=""
      data-alert={props.kind}
      data-alert-id={props.id}
      style={{ ...alertCard, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}
    >
      <div>
        <div style={{ fontWeight: theme.weight.bold }}>{props.title}</div>
        {props.line ? <div style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>{props.line}</div> : null}
      </div>
      {props.children}
    </section>
  );
}

/** What a card's roll or answer came to, and what went wrong with it, read out as they change. Trouble that refused nothing is `muted`. */
export function CardStatus(props: { result: ReactNode; trouble: string | null | undefined; muted?: boolean }) {
  if (!props.result && !props.trouble) return null;
  return (
    <div role="status" style={{ display: "grid", gap: theme.space(1), fontSize: theme.font.body14 }}>
      {props.result}
      {props.trouble ? <span style={{ color: props.muted ? theme.color.textMuted : theme.color.dangerText }}>{props.trouble}</span> : null}
    </div>
  );
}
