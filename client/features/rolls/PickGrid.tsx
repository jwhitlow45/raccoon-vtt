import { useId } from "react";
import { framed, wear } from "../../components/kinds/look.ts";
import { Words } from "../../components/kinds/Press.tsx";
import { useHeld } from "../../components/Held.tsx";
import { theme } from "../../lib/theme.ts";

export type GridChoice<V extends string> = { value: V; label: string; title?: string; disabled?: boolean };

/**
 * A Choose one of short words in columns of one width, in the look of the
 * kind (components/kinds/Choices.tsx): the six abilities in one line, or the
 * 18 skills down three columns. ChooseOne has no columns, and a list of the
 * browser's own hides 18 skills behind one more tap.
 *
 * Every word stands in the middle of its cell with the same room on both
 * sides, whatever its length: 12 px and more at a skill's, and at least 2 px
 * inside the ring where a cell is too narrow for that. The cells keep their
 * size as the pick moves, and globals.css says how many go side by side in
 * the room there is.
 */
export function PickGrid<V extends string>(props: { label: string; columns: "abilities" | "skills"; value: V | null; choices: readonly GridChoice<V>[]; onChange(value: V): void }) {
  const name = useId();
  const held = useHeld();
  return (
    <div style={{ containerType: "inline-size", minWidth: 0 }}>
      <div role="radiogroup" aria-label={props.label} aria-disabled={held ? true : undefined} data-kind-frame="" className={`rvtt-pick-grid rvtt-pick-${props.columns}`} style={framed(held)}>
        {props.choices.map((c) => {
          const picked = c.value === props.value;
          const off = held || c.disabled === true;
          const { style, ...marks } = wear("choose", off ? (picked ? "offChosen" : "off") : picked ? "chosen" : "rest");
          return (
            <label key={c.value} className="rvtt-choice" title={c.title} {...marks} style={{ ...style, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", lineHeight: theme.leading.tight, minWidth: 0, paddingInline: SIDES[props.columns], backgroundClip: "padding-box" }}>
              <input
                type="radio"
                name={name}
                value={c.value}
                checked={picked}
                disabled={off}
                aria-label={c.title && c.title !== c.label ? `${c.label}, ${c.title}` : undefined}
                onChange={() => props.onChange(c.value)}
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "inherit" }}
              />
              <Words>{c.label}</Words>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/** The least room beside a cell's words. "Investigation", the longest single word, is 88 px wide, and where it leaves less than 12 px on a side a name of more words still breaks into two lines. */
const SIDES = { abilities: 2, skills: "clamp(2px, (100% - 90px) / 2, 12px)" } as const;
