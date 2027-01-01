import { useId, type ReactNode } from "react";
import { theme } from "../lib/theme.ts";

export type SettingIds = {
  /** The name's id, for the control's `aria-labelledby` (or a kind's `labelledBy`). */
  nameId: string;
  /** The help's id, for the control's `aria-describedby`, when there is help. */
  helpId: string | undefined;
};

export type SettingRowProps = {
  name: string;
  help?: ReactNode;
  wide?: boolean;
  /** The room search's anchor id (features/search/entry.ts) on the whole row, so a landing shows the setting's name over its control and focuses the control. */
  search?: string;
  /** What the row holds is a list or another block with a control only at times, if any. The row is then a group of the setting's name and takes the search's focus itself. */
  group?: boolean;
  children: ReactNode | ((ids: SettingIds) => ReactNode);
};

/**
 * One setting in a panel (docs/design/design-v1-visual.md 2.3): its name at 16 px
 * weight 600, the help under it, and its control at the right, or under
 * both when `wide` (a ChooseOne with several options, a long field). The
 * DM tab, Room settings, This device, Scenes and Initiative lay their
 * settings out this way, so one setting looks like another wherever it is.
 *
 * The control comes as a function of the row's ids, so it is named by the
 * setting's name and described by its help without the caller making ids
 * of its own. A setting that is simply on or off is a TurnOn, which is a
 * whole row itself.
 */
export function SettingRow(props: SettingRowProps) {
  const nameId = useId();
  const helpId = useId();
  const ids: SettingIds = { nameId, helpId: props.help ? helpId : undefined };
  const row = {
    display: "flex",
    flexWrap: props.wide ? "wrap" : "nowrap",
    alignItems: "center",
    gap: `${theme.space(2)}px ${theme.space(3)}px`,
    minHeight: theme.touch,
    padding: `${theme.space(2)}px 0`,
  } as const;
  const words = (
    <>
      <span
        id={nameId}
        style={{
          fontSize: theme.font.input,
          fontWeight: theme.weight.strong,
          lineHeight: theme.leading.tight,
          color: theme.color.text,
        }}
      >
        {props.name}
      </span>
      {props.help ? (
        <span id={helpId} style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
          {props.help}
        </span>
      ) : null}
    </>
  );
  const control = typeof props.children === "function" ? props.children(ids) : props.children;
  return (
    // Marked for the spacing check (e2e/helpers/spacing.ts), which holds a settings section's label one distance over its first row.
    <div data-setting-row="" data-search={props.search} {...(props.group ? { role: "group", "aria-labelledby": nameId, tabIndex: -1 } : {})} style={row}>
      <div style={{ flex: props.wide ? "1 1 100%" : "1 1 auto", minWidth: 0, display: "grid", gap: theme.space(0.5) }}>{words}</div>
      <div style={{ flex: props.wide ? "1 1 100%" : "none", minWidth: 0, display: "flex", justifyContent: props.wide ? "flex-start" : "flex-end" }}>{control}</div>
    </div>
  );
}
