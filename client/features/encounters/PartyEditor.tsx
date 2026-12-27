import { useEffect, useRef } from "react";
import type { PartyGroup } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { MAX_PARTY_GROUPS } from "#shared/protocol.ts";
import { MAX_LEVEL, MIN_LEVEL } from "#shared/srd/xp-budget.ts";
import { aboutOf, Act, Acts, Add, ChooseLong, Line, Part, Remove, Step, Together } from "../../components/kinds/index.ts";
import { useGoneFocus } from "../../components/movedFocus.ts";
import { Help } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { theme } from "../../lib/theme.ts";
import { partySize, type partyFromCharacters } from "./budget.ts";
import { addGroup, setGroup } from "./draft.ts";
import { useRows, type Likeness } from "./rows.ts";

/*
 * The party editor, shared by the Encounters panel's builder and the
 * dungeon generator's Monsters rows (docs/design/design-v1-dungeon-stock.md
 * 1, D-261127-071), so both budget for the same party the same way.
 */

const LEVEL_OPTIONS = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => ({ value: String(i + MIN_LEVEL), label: `Level ${i + MIN_LEVEL}` }));

/** A level is the group's name in this list, so one whose count another device changed is still the same. */
const SAME_GROUP: Likeness<PartyGroup> = [(g) => `${g.count} at ${g.level}`, (g) => `${g.level}`];
const NO_GROUPS: PartyGroup[] = [];
const LEVELS_FULL = `A party holds at most ${MAX_PARTY_GROUPS} levels. Remove one to add another.`;

/**
 * The party the budget is for. By default the room's player characters by
 * level, followed live, and a character without a level is named rather
 * than guessed at. Editing makes the party the caller's own, an encounter's
 * saved with it, for a fight planned for another table size or a level to
 * come. Edit the party moves focus to the first stepper.
 */
export function PartyEditor(props: { party: PartyGroup[] | null; roomParty: ReturnType<typeof partyFromCharacters>; onChange(next: PartyGroup[] | null): void }) {
  const { party, roomParty } = props;
  const { rows, change, remove, append } = useRows(party ?? NO_GROUPS, SAME_GROUP, props.onChange);
  const ids = rows.map((row) => row.id);
  const first = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const editing = party !== null;
  const full = editing && party.length >= MAX_PARTY_GROUPS;
  // Edit the party, Add a level and a level's Remove each bring another control up or down to where they stood.
  const guard = usePressGuard(party === null ? ["room"] : [...ids, "add"]);
  const { list, going } = useGoneFocus<HTMLDivElement>(ids, '[data-kind="removeIcon"]', '[data-kind="add"]');
  const opened = useRef(editing);
  useEffect(() => {
    // Opening moves focus to the first stepper, and closing back to Edit the party, so the keyboard never drops to the page.
    if (editing && !opened.current) first.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
    if (!editing && opened.current) edit.current?.focus({ preventScroll: true });
    opened.current = editing;
  }, [editing]);
  if (party === null) {
    const size = partySize(roomParty.groups);
    return (
      <div {...guard}>
        <Part>
          <Together>
            <Help>The room's characters{size > 0 ? `: ${groupsText(roomParty.groups)}` : ""}.</Help>
            {roomParty.unleveled.length > 0 ? (
              <Help>
                The budget leaves out {listText(roomParty.unleveled)}, who {roomParty.unleveled.length === 1 ? "has" : "have"} no level yet. Set one on {roomParty.unleveled.length === 1 ? "the" : "each"} character's card, or edit the party here.
              </Help>
            ) : null}
            {size === 0 && roomParty.unleveled.length === 0 ? <Help>This room has no characters yet. Edit the party to budget for one.</Help> : null}
          </Together>
          <Acts>
            <Act ref={edit} onClick={() => props.onChange(roomParty.groups.length > 0 ? roomParty.groups : [{ count: Math.max(1, roomParty.unleveled.length), level: 1 }])}>
              Edit the party
            </Act>
          </Acts>
        </Part>
      </div>
    );
  }
  return (
    <div ref={list} {...guard}>
      <Part>
        <Together>
          {rows.map(({ id, value: g }, i) => (
            <div key={id} ref={i === 0 ? first : undefined} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
              <Step label="Characters" value={g.count} min={1} max={LIMITS.charactersPerRoom} onChange={(count) => change(id, (groups, at) => setGroup(groups, at, { ...groups[at]!, count }, LIMITS.charactersPerRoom))} />
              {/* The level and its Remove wrap together, so on a narrow column Remove never stands alone under them. */}
              <div style={{ marginInlineStart: "auto", minWidth: 0 }}>
                <Line>
                  <ChooseLong
                    aria-label="Their level"
                    value={String(g.level)}
                    onChange={(e) => {
                      const level = Number(e.target.value);
                      change(id, (groups, at) => setGroup(groups, at, { ...groups[at]!, level }, LIMITS.charactersPerRoom));
                    }}
                  >
                    {LEVEL_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </ChooseLong>
                  <Remove
                    about={aboutOf(id, g)}
                    alone
                    onRemove={() => {
                      going(i);
                      remove(id);
                    }}
                  >
                    Remove this level
                  </Remove>
                </Line>
              </div>
            </div>
          ))}
          {party.length === 0 ? <Help>No characters: add a level for the budget.</Help> : null}
          <Line>
            <Add onClick={() => append(addGroup)} why={full ? LEVELS_FULL : undefined}>
              Add a level
            </Add>
          </Line>
          {full ? <Help>{LEVELS_FULL}</Help> : null}
        </Together>
        <Acts>
          <Act onClick={() => props.onChange(null)}>Use the room's characters</Act>
        </Acts>
      </Part>
    </div>
  );
}

export default PartyEditor;

/** "4 at level 3, 1 at level 4". */
export function groupsText(groups: readonly PartyGroup[]): string {
  return groups.map((g) => `${g.count} at level ${g.level}`).join(", ");
}

/** "Thorn", "Thorn and Vex", "Ash, Thorn and Vex". */
export function listText(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
