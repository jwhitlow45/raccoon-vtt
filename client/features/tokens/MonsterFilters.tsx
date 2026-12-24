import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { CONDITION_KEYS, CR_VALUES } from "#shared/model.ts";
import { Dialog } from "../../components/Dialog.tsx";
import { Act, ActionRow, ChooseLong, Fold, Leave, Open, Part, Parts, PickAny, Pill, Together, TurnOn } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { theme } from "../../lib/theme.ts";
import {
  ALIGNMENTS,
  chipFocusAfter,
  CREATURE_TYPES,
  DAMAGE_TYPES,
  filterChips,
  matchesText,
  MOVEMENT_LABEL,
  MOVEMENTS,
  NO_FILTERS,
  SENSES,
  SIZES,
  titleWords,
  toggled,
  type CrValue,
  type MonsterFilters,
} from "./monsterFilters.ts";

/**
 * The search row with its Filters button, the filters that are on as chips
 * under it, and the filters sheet, for the monster browser and the
 * encounter builder. Phone first: the sheet rises from the bottom on a
 * phone and floats as a card on a wider screen, and every filter applies
 * as it is tapped, with the number of monsters it leaves on the sheet's
 * button.
 */
export function MonsterFilterBar(props: {
  filters: MonsterFilters;
  onChange(next: MonsterFilters): void;
  /** All the monsters the search and the filters leave, even where the list shows only the first few, or null while the SRD list loads. */
  count: number | null;
  /** The search field, which shares the row with the Filters button. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const chips = filterChips(props.filters);
  const close = useCallback(() => setOpen(false), []);
  const chipRow = useRef<HTMLDivElement>(null);
  // A filter taken out brings the next one to where it stood.
  const guard = usePressGuard(chips.map((c) => c.key));
  // A removed chip takes its focus with it, which would drop a keyboard or screen reader user at the top of the page.
  const refocus = useRef<number | "filters" | null>(null);
  useLayoutEffect(() => {
    const target = refocus.current;
    if (target === null) return;
    refocus.current = null;
    const chip = target === "filters" ? undefined : chipRow.current?.querySelectorAll<HTMLButtonElement>("button[data-chip]")[target];
    (chip ?? button.current)?.focus({ preventScroll: true });
  });
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2) }}>
        <div style={{ flex: "1 1 120px", minWidth: 0, display: "flex" }}>{props.children}</div>
        <Open ref={button} icon="filter" open={open} menu="dialog" onClick={() => setOpen(true)}>
          {chips.length > 0 ? `Filters (${chips.length})` : "Filters"}
        </Open>
      </div>
      {chips.length > 0 ? (
        <div ref={chipRow} {...guard}>
          <PickAny label="Filters that are on">
            {chips.map((chip, i) => (
              <Pill
                key={chip.key}
                out
                data-chip=""
                onClick={() => {
                  refocus.current = chipFocusAfter(i, chips.length - 1) ?? "filters";
                  props.onChange(chip.without);
                }}
              >
                {chip.label}
              </Pill>
            ))}
            <Act
              onClick={() => {
                refocus.current = "filters";
                props.onChange(NO_FILTERS);
              }}
            >
              Clear filters
            </Act>
          </PickAny>
        </div>
      ) : null}
      {open ? <FilterSheet filters={props.filters} onChange={props.onChange} count={props.count} onClose={close} opener={button} /> : null}
    </>
  );
}

type CrChoice = CrValue | "any";

const CR_OPTIONS: readonly { value: CrChoice; label: string }[] = [{ value: "any", label: "Any" }, ...CR_VALUES.map((cr) => ({ value: cr, label: `CR ${cr}` }))];

function FilterSheet(props: {
  filters: MonsterFilters;
  onChange(next: MonsterFilters): void;
  count: number | null;
  onClose(): void;
  opener: RefObject<HTMLButtonElement | null>;
}) {
  const { filters, onChange, onClose } = props;
  const set = (patch: Partial<MonsterFilters>) => onChange({ ...filters, ...patch });
  const crChoice = (choice: CrChoice) => (choice === "any" ? null : choice);
  const any = filterChips(filters).length > 0;

  // A phone gets a sheet from the bottom. From 600 px wide it floats as a card, as the image picker's dialog does.
  return (
    <Dialog
      title="Monster filters"
      onClose={onClose}
      opener={props.opener}
      phone="sheet"
      width="md"
      backClose
      bodyStyle={{ fontSize: theme.font.body14 }}
      // The whole count, also where a list shows only its first rows, so the DM sees how much each filter narrows.
      status={<span role="status">{matchesText(props.count)}</span>}
      footer={
        <ActionRow
          leave={<Leave onClick={onClose}>Done</Leave>}
          away={
            <Act onClick={() => onChange(NO_FILTERS)} disabled={!any}>
              Clear filters
            </Act>
          }
        />
      }
    >
      {/* The chips under the search follow this order (filterChips). */}
      <Parts>
        <Part title="Challenge rating" about="Or type it in the search: cr 5, cr 1-5, cr 1/2-3.">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 112px), 1fr))", gap: theme.space(2) }}>
            <CrSelect label="Lowest CR" value={filters.crMin ?? "any"} onChange={(v) => set({ crMin: crChoice(v) })} />
            <CrSelect label="Highest CR" value={filters.crMax ?? "any"} onChange={(v) => set({ crMax: crChoice(v) })} />
          </div>
        </Part>
        <Part title="Creature type" about="Any type picked.">
          <Picks title="Creature type" options={CREATURE_TYPES} picked={filters.types} label={titleWords} onChange={(types) => set({ types })} />
        </Part>
        <Part title="Legendary and lair">
          <Together>
            <TurnOn on={filters.legendary} onChange={(legendary) => set({ legendary })} help="Has Legendary Actions.">
              Legendary
            </TurnOn>
            <TurnOn on={filters.lair} onChange={(lair) => set({ lair })} help="More XP or legendary uses in its lair.">
              Has a lair
            </TurnOn>
          </Together>
        </Part>
        <Part title="Size" about="Any size picked. A Medium or Small creature counts as both.">
          <Picks title="Size" options={SIZES} picked={filters.sizes} label={titleWords} onChange={(sizes) => set({ sizes })} />
        </Part>
        <div>
          <FoldedFilter title="Condition immunities" picked={filters.conditionImmunities.length} hint="Immune to every condition picked.">
            <Picks title="Condition immunities" options={CONDITION_KEYS} picked={filters.conditionImmunities} label={titleWords} onChange={(conditionImmunities) => set({ conditionImmunities })} />
          </FoldedFilter>
          <FoldedFilter title="Damage immunities" picked={filters.damageImmunities.length} hint="Immune to every damage type picked.">
            <Picks title="Damage immunities" options={DAMAGE_TYPES} picked={filters.damageImmunities} label={titleWords} onChange={(damageImmunities) => set({ damageImmunities })} />
          </FoldedFilter>
          <FoldedFilter title="Damage resistances" picked={filters.resistances.length} hint="Resists every damage type picked.">
            <Picks title="Damage resistances" options={DAMAGE_TYPES} picked={filters.resistances} label={titleWords} onChange={(resistances) => set({ resistances })} />
          </FoldedFilter>
          <FoldedFilter title="Damage vulnerabilities" picked={filters.vulnerabilities.length} hint="Vulnerable to every damage type picked.">
            <Picks title="Damage vulnerabilities" options={DAMAGE_TYPES} picked={filters.vulnerabilities} label={titleWords} onChange={(vulnerabilities) => set({ vulnerabilities })} />
          </FoldedFilter>
          <FoldedFilter title="Movement" picked={filters.movement.length} hint="Every kind picked.">
            <Picks title="Movement" options={MOVEMENTS} picked={filters.movement} label={(m) => MOVEMENT_LABEL[m]} onChange={(movement) => set({ movement })} />
          </FoldedFilter>
          <FoldedFilter title="Senses" picked={filters.senses.length} hint="Every sense picked.">
            <Picks title="Senses" options={SENSES} picked={filters.senses} label={titleWords} onChange={(senses) => set({ senses })} />
          </FoldedFilter>
          <FoldedFilter title="Alignment" picked={filters.alignments.length} hint="Any alignment picked.">
            <Picks title="Alignment" options={ALIGNMENTS} picked={filters.alignments} label={titleWords} onChange={(alignments) => set({ alignments })} />
          </FoldedFilter>
        </div>
      </Parts>
    </Dialog>
  );
}

function CrSelect(props: { label: string; value: CrChoice; onChange(value: CrChoice): void }) {
  return (
    <ChooseLong label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value as CrChoice)}>
      {CR_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </ChooseLong>
  );
}

/**
 * A filter folded away until it is wanted, so the sheet opens short on a
 * phone. It starts open when something in it is picked, so a filter that
 * is on is never hidden, and its line counts the picks.
 */
function FoldedFilter(props: { title: string; hint: string; picked: number; children: ReactNode }) {
  const [open, setOpen] = useState(props.picked > 0);
  return (
    <Fold title={props.title} value={props.picked > 0 ? `${props.picked} on` : undefined} open={open} onToggle={() => setOpen((o) => !o)}>
      <Together>
        <Help>{props.hint}</Help>
        {props.children}
      </Together>
    </Fold>
  );
}

/** One pill per option, in the options' order. */
function Picks<T extends string>(props: { title: string; options: readonly T[]; picked: readonly T[]; label(value: NoInfer<T>): string; onChange(next: T[]): void }) {
  return (
    <PickAny label={props.title}>
      {props.options.map((o) => (
        <Pill key={o} picked={props.picked.includes(o)} onClick={() => props.onChange(toggled(props.options, props.picked, o))}>
          {props.label(o)}
        </Pill>
      ))}
    </PickAny>
  );
}
