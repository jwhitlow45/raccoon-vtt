import { FillIn, Line } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";

/**
 * A save's recent DCs beside its DC field (docs/design/design-v1-qol.md 3, Q9): "Recent",
 * then each DC this device sent last for a save, lowest first (logic.ts
 * lowestFirst). A tap types one into the field. The request sheet and the
 * group save draw the same row.
 */
export function RecentDcs(props: { dcs: readonly number[]; onTap(dc: number): void }) {
  return (
    <Line dense label="Recent DCs">
      <span aria-hidden="true" style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
        Recent
      </span>
      {props.dcs.map((dc) => (
        <FillIn key={dc} aria-label={`DC ${dc}`} onClick={() => props.onTap(dc)}>
          {String(dc)}
        </FillIn>
      ))}
    </Line>
  );
}
