/** A level 1 Fighter's D&D Beyond character of 30 HP as its JSON holds it, with a weapon for each name, for tests of a read (shared/ddb/read.ts). */
export function ddbSheet(name: string, weapons: readonly string[]) {
  const scores = (value: number | null) => [1, 2, 3, 4, 5, 6].map((id) => ({ id, value }));
  const weapon = (id: number, name: string) => ({ equipped: true, definition: { id, name, filterType: "Weapon", attackType: 1, damage: { diceString: "1d6" }, damageType: "Slashing", properties: [], grantedModifiers: [] } });
  return {
    name,
    stats: scores(14),
    overrideHitPoints: 30,
    // The reader takes a character only with each of these parts, empty or not.
    bonusStats: scores(null),
    overrideStats: scores(null),
    modifiers: { race: [], class: [], background: [], item: [], feat: [], condition: [] },
    classes: [{ level: 1, definition: { name: "Fighter" } }],
    inventory: weapons.map((of, i) => weapon(i + 1, of)),
    actions: { race: [], class: [], feat: [] },
  };
}
