import type { CSSProperties, ReactNode } from "react";
import { ABILITY_KEYS, SKILL_KEYS, type Character, type PcRoll } from "#shared/model.ts";
import { statsDefenses, pcActorNumbers, pcDerived, sortedRolls } from "#shared/rules/pcStats.ts";
import { ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";
import { signed } from "#shared/statBlock.ts";
import { capitalized } from "#shared/text.ts";
import { Fold } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import type { BlockRoller } from "../dice/blockRolls.ts";
import { RollGroup } from "../dice/RollGroup.tsx";
import { AbilityGrid } from "../monsters/AbilityGrid.tsx";
import { useFold } from "../tokens/useFold.ts";
import { defenseLinesOf, rollReading, rollTitle } from "./reading.ts";

/**
 * A player character's stat block, read only (docs/design/design-v1-pc-stats.md
 * 7.3), in the stat block view's type and in up to four parts that fold,
 * each as this device left it, with what it holds beside its name while it
 * is shut. Abilities and skills opens first: the level and proficiency, the
 * six abilities with their saves, the skills that differ from the plain
 * modifier, initiative and Passive Perception, and defenses. Then weapons,
 * spells and the other rolls, one line per roll. React text, never Markdown. Only its six ability boxes
 * roll, and only with `roll` (docs/design/design-v1-stat-block-rolls.md). The rest
 * of the rolls are made in the Dice panel, which Roll attacks and Roll
 * spells open at them where the boxes roll.
 */
export function PcStatsView(props: { character: Pick<Character, "stats" | "level">; roll?: BlockRoller | null | undefined }) {
  const fold = useFold();
  const stats = props.character.stats;
  if (!stats) return null;
  const level = props.character.level;
  const d = pcDerived(stats, level);
  const actorNumbers = pcActorNumbers(stats, level);
  const skills = SKILL_KEYS.filter((s) => stats.skills[s] !== undefined || (stats.adjust.skills?.[s] ?? 0) !== 0);
  const defenses = defenseLinesOf(statsDefenses(stats));
  const rolls = sortedRolls(stats.rolls);
  const group = (kind: PcRoll["kind"]) => rolls.filter((r) => r.kind === kind);
  const weapons = group("weapon");
  const spells = group("spell");
  const other = group("other");
  const lines = (list: readonly PcRoll[]) =>
    list.map((roll) => (
      <p key={roll.id} style={LINE}>
        {rollLine(roll)}
      </p>
    ));
  return (
    <div data-pc-stats="" style={{ minWidth: 0, fontSize: theme.font.body14, lineHeight: 1.45, overflowWrap: "anywhere" }}>
      <Fold level={4} title="Abilities and skills" value={skillsWords(skills.map((s) => `${SKILLS[s].name} ${signed(d.skills[s].total)}`))} {...fold("sheet.abilities")}>
        <Lines>
          <p style={LINE}>
            <strong>Level {level ?? "not set"}</strong>, PB {signed(d.pb)}
          </p>
          <AbilityGrid abilities={ABILITY_KEYS.map((a) => ({ key: a, score: String(stats.abilities[a]), mod: signed(d.mods[a]), save: signed(d.saves[a].total), proficient: stats.saves.includes(a) }))} roll={props.roll} />
          {skills.length > 0 ? <Labeled label="Skills">{skills.map((s) => `${SKILLS[s].name} ${signed(d.skills[s].total)}`).join(", ")}</Labeled> : null}
          {stats.jack ? <Labeled label="Jack of All Trades">{`${signed(Math.floor(d.pb / 2))} to skills with neither`}</Labeled> : null}
          <p style={LINE}>
            <strong>Initiative</strong> {signed(actorNumbers.initBonus)}, <strong>Passive Perception</strong> {actorNumbers.passivePerception}
          </p>
          {defenses.map((line) => (
            <Labeled key={line.label} label={line.label}>
              {line.text}
            </Labeled>
          ))}
          {stats.evasion ? <Labeled label="Evasion">A Dexterity save for half takes none on a pass, half on a fail.</Labeled> : null}
        </Lines>
      </Fold>
      {weapons.length > 0 || stats.critOn ? (
        <Fold level={4} title="Weapons" value={weapons.length > 0 ? String(weapons.length) : undefined} {...fold("sheet.weapons")}>
          {props.roll && weapons.length > 0 ? <RollGroup roller={props.roll} group="actions" /> : null}
          <Lines>
            {stats.critOn ? <Labeled label="Critical Hits">{`Weapon attacks score a Critical Hit on ${stats.critOn} or higher.`}</Labeled> : null}
            {lines(weapons)}
          </Lines>
        </Fold>
      ) : null}
      {spells.length > 0 || d.spell ? (
        <Fold level={4} title="Spells" value={d.spell ? `DC ${d.spell.dc.total}, attack ${signed(d.spell.attack.total)}` : String(spells.length)} {...fold("sheet.spells")}>
          {props.roll && spells.length > 0 ? <RollGroup roller={props.roll} group="spells" /> : null}
          <Lines>
            {d.spell ? <Labeled label="Spellcasting">{`${ABILITY_NAMES[d.spell.ability]}, save DC ${d.spell.dc.total}, attack ${signed(d.spell.attack.total)}`}</Labeled> : null}
            {lines(spells)}
          </Lines>
        </Fold>
      ) : null}
      {other.length > 0 ? (
        <Fold level={4} title="Other rolls" value={String(other.length)} {...fold("sheet.other")}>
          <Lines>{lines(other)}</Lines>
        </Fold>
      ) : null}
    </div>
  );

  function rollLine(roll: PcRoll): ReactNode {
    const reading = rollReading(stats!, level, roll);
    return (
      <>
        <strong>{rollTitle(roll)}.</strong>
        {reading ? ` ${capitalized(reading)}.` : null}
      </>
    );
  }
}

const LINE: CSSProperties = { margin: 0 };

function Labeled(props: { label: string; children: ReactNode }) {
  return (
    <p style={LINE}>
      <strong>{props.label}</strong> {props.children}
    </p>
  );
}

/** The lines of one part, which are one text. */
function Lines(props: { children: ReactNode }) {
  return <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>{props.children}</div>;
}

/** The first skill, which is what fits, and how many more. */
function skillsWords(skills: readonly string[]): string | undefined {
  return skills.length > 1 ? `${skills[0]}, ${skills.length - 1} more` : skills[0];
}
