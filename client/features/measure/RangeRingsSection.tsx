import { useId } from "react";
import type { Token } from "#shared/model.ts";
import { MAX_RANGE_RINGS, MAX_RANGE_RING_FT, type TokenPatch } from "#shared/protocol.ts";
import { Button } from "../../components/Button.tsx";
import { Chip, ChipRow } from "../../components/Chip.tsx";
import { Help, Section } from "../../components/Panel.tsx";
import { useTerm } from "../../components/Term.tsx";
import { theme } from "../../lib/theme.ts";
import { NumberField } from "../tokens/ui.tsx";
import { RING_PRESETS, ringsText } from "./rings.ts";

/**
 * The token menu's range rings (features section 4): common ranges to tap
 * on and off, any other distance typed in, at most four. The DM and the
 * token's owners set them, and everyone who sees the token sees them.
 *
 * The presets are circle Chips (docs/design/design-v1-visual.md 2.3), quick picks
 * that show pressed while their ring is on. Each is named by its distance,
 * a name that stays the same on and off (3.7), in a group named "Range
 * rings in feet". The field for another distance ends the same row, its
 * placeholder saying what it takes, so the section is one block of
 * controls with no lines of help under it. Its name starts with the
 * placeholder's words, so a voice user says what they see.
 *
 * With four rings on, one muted line says so. The presets that are off and
 * the field stay in the tab order, `aria-disabled` and described by that
 * line, so a keyboard or screen reader user finds them and learns why
 * they do nothing. The label opens what range rings are.
 */
export function RangeRingsSection(props: { token: Pick<Token, "rangeRings">; canEdit: boolean; update(patch: TokenPatch): void }) {
  const rings = props.token.rangeRings ?? [];
  const fullId = useId();
  const label = useTerm({ term: "rangeRings", word: "Range rings" });
  if (!props.canEdit) {
    return rings.length > 0 ? (
      <Section label={label.button}>
        {label.popover}
        <Help>{ringsText(rings)}</Help>
      </Section>
    ) : null;
  }
  const full = rings.length >= MAX_RANGE_RINGS;
  const set = (next: number[]) => props.update({ rangeRings: [...new Set(next)].sort((a, b) => a - b) });
  const toggle = (ft: number) => set(rings.includes(ft) ? rings.filter((r) => r !== ft) : [...rings, ft]);
  const custom = rings.filter((ft) => !(RING_PRESETS as readonly number[]).includes(ft));
  return (
    <Section
      label={label.button}
      action={
        rings.length > 0 ? (
          <Button size="sm" variant="danger" icon="eraser" aria-label="Remove every range ring" title="Remove every range ring" onClick={() => set([])}>
            Clear
          </Button>
        ) : null
      }
    >
      {label.popover}
      <ChipRow label="Range rings in feet">
        {[...RING_PRESETS, ...custom].map((ft) => {
          const on = rings.includes(ft);
          return (
            <Chip key={ft} circle pressed={on} unavailable={!on && full} describedBy={!on && full ? fullId : undefined} title={`A ring at ${ft} ft`} onClick={() => toggle(ft)}>
              {ft}
            </Chip>
          );
        })}
        {/*
         * Wide enough for its placeholder at the 16 px fields keep, which the number fields' 88 px cuts, and growing
         * to fill its line, so where the presets leave it no room beside them it is a line of its own rather than a
         * field alone under them (docs/design/design-v1-token-sections.md 7). Its box takes the field's font, so the two
         * measure ch alike.
         */}
        <span style={{ display: "flex", flex: "1 0 calc(9.5ch + 26px)", fontSize: theme.font.input }}>
          {/* Keyed by the rings, so the field empties once its distance is added. */}
          <NumberField
            key={rings.join(",")}
            label="Custom ring distance in feet"
            placeholder="Custom ft"
            width="100%"
            value={undefined}
            min={5}
            max={MAX_RANGE_RING_FT}
            unavailable={full}
            describedBy={full ? fullId : undefined}
            onCommit={(ft) => !full && ft !== null && set([...rings, ft])}
          />
        </span>
      </ChipRow>
      {full ? <Help id={fullId}>At most {MAX_RANGE_RINGS} rings. Turn one off to add another.</Help> : null}
    </Section>
  );
}
