import type { CSSProperties, ReactNode } from "react";
import type { Actor, Character, Token } from "#shared/model.ts";
import { pcShape } from "#shared/rules/pcStats.ts";
import { AcBadge, acBadgeBox } from "../../components/AcBadge.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Term } from "../../components/Term.tsx";
import { theme } from "../../lib/theme.ts";
import { elevationBadge } from "../../lib/tokenView.ts";
import { useCharacterInitiative } from "../pcstats/useRollNumbers.ts";
import { OVER_REACH, SheetLink } from "./SheetLink.tsx";
import { quickUnit, type QuickUnit, type VitalItem } from "./statSummary.ts";

/**
 * The numbers a table asks for most, under a token's name at the top of its
 * panel (docs/design/design-v1-dice-ui.md 5.1): AC on its shield, speed after the
 * footprints, Passive Perception, initiative, the elevation off the
 * ground, and the sheet link where the viewer's copy holds one. Each
 * number is one unbreakable unit, speed breaking only between its modes,
 * that names itself in full for a
 * screen reader and in its tooltip ("Passive Perception 14"), and keeps a
 * short visible word where its icon alone would not be read at once on a
 * touch screen ("PP 14", "Init +2"). "PP" and "Init" are terms, which say
 * what they mean on a press (components/Term.tsx).
 *
 * So no number stands alone on a line, as "Init +1" did under the others
 * in a narrow panel, AC and the speed make one part of the line and the
 * rest another, Passive Perception, initiative, the elevation and the
 * sheet link, as the action bar's summary parts AC and HP from the rest
 * (StatSummary.tsx VitalsLine, D-261024-42). Each part wraps as a whole,
 * so where the line does not hold them all, the second stands together on
 * a line of its own. A speed of several modes stays whole in the first
 * part (D-261026-15), and where that part alone is wider than the line it
 * wraps between the speed's modes, never inside one.
 *
 * `character` is the one the actor belongs to, if any, whose shape can
 * change what its Initiative roll adds (ShapedInit).
 */
export function QuickNumbers(props: { items: readonly VitalItem[]; actor: Partial<Actor> | undefined; character: Character | undefined; token: Pick<Token, "elevation" | "kind"> }) {
  // Each unit drawn with the margin it takes when another follows it: AC and the speed first, the rest after.
  type Draw = (between: CSSProperties | undefined) => ReactNode;
  const lead: Draw[] = [];
  const units: Draw[] = [];
  let sheetUrl: string | null = null;
  for (let n = 0; n < props.items.length; n++) {
    const item = props.items[n]!;
    if (item.key === "ac") {
      const ac = item.units[0];
      if (ac?.kind === "ac") {
        lead.push((between) => (
          <span key="ac" style={{ display: "inline-flex", ...between }}>
            <AcBadge ac={ac.ac} />
          </span>
        ));
      }
    } else if (item.key === "sheet") {
      const sheet = item.units[0];
      if (sheet?.kind === "sheet") sheetUrl = sheet.url;
    } else {
      const unit = quickUnit(item);
      if (unit) (unit.key === "speed" ? lead : units).push((between) => <QuickNumberUnit key={unit.key} unit={unit} style={between} />);
    }
  }
  // Only where the viewer's copy holds the actor's own bonus, in a shape too, so a shape never shows a player more.
  const init = props.actor?.initBonus;
  if (props.token.kind !== "object" && typeof init === "number") {
    const shaped = props.character !== undefined && pcShape(props.character) !== "none" ? props.character.id : null;
    units.push((between) => (shaped !== null ? <ShapedInit key="init" characterId={shaped} style={between} /> : <Init key="init" bonus={init} style={between} />));
  }
  const height = elevationBadge(props.token.elevation);
  if (height) {
    units.push((between) => (
      <Unit key="elevation" name={`Elevation ${props.token.elevation} ft`} style={between}>
        <strong>{height} ft</strong>
      </Unit>
    ));
  }
  if (sheetUrl) {
    const url = sheetUrl;
    // Last, as the one unit that leaves the page: its icon says a new tab, as every outside link's does.
    units.push(() => <SheetLink key="sheet" url={url} />);
  }
  if (lead.length + units.length === 0) return null;
  /*
   * The line's own gap is 4 px, the speed's between its modes, and a unit
   * another follows adds 8 more, so the units stand 12 px apart, across the
   * parts too. A trailing margin can only send a unit to the next line a
   * little early. A negative one let the speed stay on a line it ran 8 px
   * past (FU31 review F10).
   */
  const drawn = [...lead, ...units];
  const last = drawn.length - 1;
  const part = (name: string, draws: Draw[], from: number) =>
    draws.length > 0 ? (
      <span data-quick-part={name} style={name === "lead" ? { ...QUICK_PART, minHeight: SHIELD_LINE } : QUICK_PART}>
        {draws.map((draw, i) => draw(from + i < last ? BETWEEN : undefined))}
      </span>
    ) : null;
  return (
    <div data-quick-numbers="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(1), rowGap: theme.space(1), fontSize: theme.font.body14, fontVariantNumeric: "tabular-nums" }}>
      {part("lead", lead, 0)}
      {part("rest", units, lead.length)}
    </div>
  );
}

function Init(props: { bonus: number; style: CSSProperties | undefined }) {
  const { bonus } = props;
  return <Term term="initiative" word="Init" value={bonus < 0 ? `−${-bonus}` : `+${bonus}`} wordStyle={MUTED} style={props.style} />;
}

/**
 * Init for a character in a shape: the bonus its roll adds, which in Wild
 * Shape is not the druid's own (OPUS-TERMS-7). Nothing while the beast's
 * numbers are not here, rather than a number no roll would use. A
 * component of its own, so only a shaped character's panel reads the room
 * and loads the rolls table for it.
 */
function ShapedInit(props: { characterId: string; style: CSSProperties | undefined }) {
  const bonus = useCharacterInitiative(props.characterId);
  return bonus === null ? null : <Init bonus={bonus} style={props.style} />;
}

/** The part with the shield is as tall as it. A dead creature shows no AC, and Mark dead and Revive, which stand under it, then stay in place. */
export const SHIELD_LINE = acBadgeBox(10, "md")!.height;

/** A part of the quick numbers that wraps as a whole, and inside itself only where it alone is wider than the line. */
const QUICK_PART: CSSProperties = { display: "inline-flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(1), rowGap: theme.space(1), minWidth: 0, maxWidth: "100%" };

/** A number's short word, quieter than the number. */
const MUTED: CSSProperties = { color: theme.color.textMuted };

/** What a header unit that another follows adds to the line's 4 px gap. */
const BETWEEN: CSSProperties = { marginInlineEnd: theme.space(2) };

/**
 * Speed after the footprints or Passive Perception after "PP", as one
 * quick number. The token window's summary line draws its speed and
 * Passive Perception with this too (StatSummary.tsx VitalsLine), so a
 * creature's numbers read alike wherever they are summed up.
 */
export function QuickNumberUnit(props: { unit: QuickUnit; style?: CSSProperties }) {
  const { unit } = props;
  if (unit.key === "speed") {
    return (
      // Five speeds outrun a side panel's column or a narrow window, so this unit alone wraps, between its modes and never inside one.
      <Unit name={unit.name} wraps style={props.style}>
        <Icon name="speed" size="sm" style={{ color: theme.color.textMuted }} />
        {unit.modes.map((mode, i) => (
          <strong key={i} data-unit="speed" style={{ whiteSpace: "nowrap" }}>
            {i < unit.modes.length - 1 ? `${mode},` : mode}
          </strong>
        ))}
      </Unit>
    );
  }
  return <Term term="passivePerception" word="PP" value={unit.value} wordStyle={MUTED} style={props.style} />;
}

type SpeedUnit = Extract<QuickUnit, { key: "speed" }>;
type PerceptionUnit = Extract<QuickUnit, { key: "passivePerception" }>;

/**
 * A speed of two modes or more with Passive Perception after it, as the
 * panel's header and a summary line draw them (StatSummary.tsx
 * VitalsLine): the speed's last mode and Passive Perception wrap as one
 * part, so where the modes do not fit on one line, the last never stands
 * alone under the others, as "Climb 40 ft" did in More stats on the
 * narrowest phone (FU30-NOTED). The speed keeps its whole name, so a
 * screen reader hears it once, and the last mode drawn beside Passive
 * Perception is hidden from it. Under a pointer the last mode names the
 * whole speed and takes the taps over the sheet link's reach, as the rest
 * of the speed does (FU31 review F7).
 *
 * The two parts are the line's own items, not one box around them: a box
 * whose contents wrap takes its whole line, and the item after Passive
 * Perception then stood alone under it where it fit beside it, as
 * "Init +0" did under "Burrow 30 ft PP 21" (FU31 review F1). So the
 * speed stands from its last mode by the gap of the line they stand in,
 * the modes' own 4 px, in the panel's header and a summary line alike
 * (FU31-SUMMARY-GAP). No margin on the speed takes it back, since a
 * negative one let the speed stay on a line it ran past (FU31 review F10). `style` goes on the part
 * with Passive Perception, which ends this.
 */
export function SpeedThenPerception(props: { speed: SpeedUnit; pp: PerceptionUnit; style?: CSSProperties }) {
  const { speed } = props;
  const last = speed.modes.length - 1;
  return (
    <span data-speed-pp="" style={{ display: "contents" }}>
      <Unit name={speed.name} wraps>
        <Icon name="speed" size="sm" style={{ color: theme.color.textMuted }} />
        {speed.modes.slice(0, last).map((mode, i) => (
          <strong key={i} data-unit="speed" style={{ whiteSpace: "nowrap" }}>
            {`${mode},`}
          </strong>
        ))}
      </Unit>
      <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", rowGap: theme.space(1), columnGap: theme.space(3), minWidth: 0, maxWidth: "100%", ...props.style }}>
        <strong data-unit="speed" aria-hidden="true" title={speed.name} style={{ whiteSpace: "nowrap", ...OVER_REACH }}>
          {speed.modes[last]}
        </strong>
        <QuickNumberUnit unit={props.pp} />
      </span>
    </span>
  );
}

function Unit(props: { name: string; wraps?: boolean; style?: CSSProperties; children: ReactNode }) {
  const wrap = props.wraps ? { flexWrap: "wrap", minWidth: 0, maxWidth: "100%" } as const : { whiteSpace: "nowrap" } as const;
  return (
    <span role="img" aria-label={props.name} title={props.name} style={{ display: "inline-flex", alignItems: "center", gap: theme.space(1), ...wrap, ...OVER_REACH, ...props.style }}>
      {props.children}
    </span>
  );
}
