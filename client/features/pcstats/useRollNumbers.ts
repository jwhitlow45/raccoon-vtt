import { useMemo } from "react";
import { creatureBonus, creatureNumbers, type RollNumbers, type RollSources } from "#shared/dice/bonus.ts";
import type { DiceView } from "../dice/creature.ts";
import { useDiceView } from "../dice/useDiceView.ts";

const NONE: readonly never[] = [];

/** The records a character's numbers are read from, out of this viewer's copy of the room. */
function sourcesOf({ view, srd }: DiceView): RollSources {
  return { tokens: view.tokens, characters: view.characters, companionBlocks: view.companionBlocks, monsters: view.monsters, srd: srd.rolls };
}

/**
 * The numbers a character rolls with as the server works them out (doc 1's
 * creatureNumbers over doc 3's SRD table), so a shape's saves on the bar
 * and in its section are the bonuses its rolls get
 * (docs/design/design-v1-pc-stats.md 3.6 and 7.4). The table loads only for a
 * character in a shape. `loading` while it does, `failed` when it did not.
 */
export function useCharacterRollNumbers(characterId: string | null): { numbers: RollNumbers | null; loading: boolean; failed: boolean } {
  const creatures = useMemo(() => (characterId === null ? NONE : [{ characterId }]), [characterId]);
  const { dice, chunkFailed } = useDiceView(creatures);
  // The numbers wait on the rolls table alone, so a stat block that did not load never says they failed.
  const failed = chunkFailed.rolls;
  return useMemo(() => {
    if (characterId === null || !dice) return { numbers: null, loading: false, failed: false };
    const character = dice.view.characters[characterId];
    if (!character) return { numbers: null, loading: false, failed: false };
    const shaped = character.actor.srdId !== undefined;
    if (shaped && dice.srd.rolls === null) return { numbers: null, loading: !failed, failed };
    return { numbers: creatureNumbers(sourcesOf(dice), { characterId }), loading: false, failed: false };
  }, [characterId, dice, failed]);
}

/**
 * The bonus a character's Initiative roll adds, by the roll's own rule
 * (creatureBonus): in Wild Shape with a stat block it has the beast's
 * Dexterity, while the actor keeps the druid's own `initBonus`. Null while
 * the rolls table loads or after it failed, where that rule needs it.
 */
export function useCharacterInitiative(characterId: string): number | null {
  const creatures = useMemo(() => [{ characterId }], [characterId]);
  const { dice } = useDiceView(creatures);
  return useMemo(() => (dice ? creatureBonus(sourcesOf(dice), { characterId }, { kind: "initiative" }) : null), [characterId, dice]);
}
