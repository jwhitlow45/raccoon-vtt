import { critRuleOf } from "#shared/dice/crit.ts";
import type { AoeCoverage, AoeInclusion, CritRule, DiagonalRule, MemberId, MoveAnyToken, OrderReveal, RoomSettings, ScenePreset, WhichPlayers } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { healRevivesDead } from "#shared/migrate.ts";
import { playersTypeTotals } from "#shared/permissions.ts";
import { orderRevealOf } from "#shared/rules/initiative.ts";
import { opportunityNoticesOn } from "#shared/rules/opportunity.ts";
import { MAX_NAME, type ClientOp } from "#shared/protocol.ts";
import { TIMER_CHOICES, timerChoices } from "../encounter/timer.ts";
import { NEW_SCENES_HELP, shapeChoice, type ShapeChoice } from "../grid/words.ts";
import { IMAGE_STEPS_DOWN, PLAYERS_SEE } from "../vision/playersSeeRules.ts";

/**
 * The room settings form (design section 6, RoomSettings), as data: which
 * control each setting gets, its plain label and a short explanation. The
 * panel renders whatever is listed here, and the tests check that every
 * setting appears exactly once, so a setting added to the model cannot be
 * forgotten in the form without a failing test.
 */

type BoolKey = { [K in keyof RoomSettings]-?: NonNullable<RoomSettings[K]> extends boolean ? K : never }[keyof RoomSettings];
type ChoiceKey = "diagonal" | "aoeCoverage" | "aoeInclusion" | "critRule" | "playersSeeOrder";

export type Choice<V extends string> = { value: V; label: string; help: string };

export type SettingField =
  | { kind: "toggle"; key: BoolKey; label: string; help: string }
  | { kind: "choice"; key: "diagonal"; label: string; help: string; options: Choice<DiagonalRule>[] }
  | { kind: "choice"; key: "aoeCoverage"; label: string; help: string; options: Choice<AoeCoverage>[] }
  | { kind: "choice"; key: "aoeInclusion"; label: string; help: string; options: Choice<AoeInclusion>[] }
  | { kind: "choice"; key: "critRule"; label: string; help: string; options: Choice<CritRule>[] }
  | { kind: "choice"; key: "playersSeeOrder"; label: string; help: string; options: Choice<OrderReveal>[] }
  | { kind: "number"; key: "feetPerCell"; label: string; help: string; min: number; max: number }
  | { kind: "seconds"; key: "turnTimerSec"; label: string; help: string; options: { value: number; label: string }[] }
  | { kind: "movers"; key: "playersMoveAny"; label: string; help: string; options: Choice<MoveAnyMode>[] }
  | { kind: "drawers"; key: "playersDraw"; label: string; help: string; options: Choice<MoveAnyMode>[] }
  /** What players see on new scenes, with "As before" offered only while a room has never set it, since no op takes the setting away. */
  | { kind: "newScenes"; key: "newScenePlayers"; label: string; help: string; options: Choice<ScenePreset>[]; before: Choice<"before"> }
  /**
   * The grid shape new battle mats and map images start with (docs/design/design-v1-hex-grids.md HX-D19). Squares, absent, store nothing.
   * No options of its own: it draws a scene's own Grid shape choice, with that choice's words (docs/design/design-v1-design-pass.md 4.2).
   */
  | { kind: "gridShape"; key: "newScenes"; label: string; help: string };

export type SettingGroup = { heading: string; fields: SettingField[] };

export const FEET_PER_CELL = { min: 1, max: 100 } as const;

export const SETTING_GROUPS: SettingGroup[] = [
  {
    heading: "Players",
    fields: [
      {
        kind: "movers",
        key: "playersMoveAny",
        label: "Who can move any token",
        help: "Players always move their own tokens. This lets them also drag any other token they can see that is not locked.",
        options: [
          { value: "none", label: "No one", help: "Players move only their own tokens. The default." },
          { value: "all", label: "Every player", help: "Any player may move any visible, unlocked token." },
          { value: "some", label: "Chosen players", help: "Only the players you pick below." },
        ],
      },
      {
        kind: "drawers",
        key: "playersDraw",
        label: "Who can draw",
        help: "A player who may not draw cannot add drawings. Their drawings stay, and their Draw tool keeps only the eraser while they have any. Rulers, pings and the laser stay for everyone.",
        options: [
          { value: "none", label: "No one", help: "Only you draw on the map." },
          { value: "all", label: "Every player", help: "Any player may draw. The default." },
          { value: "some", label: "Chosen players", help: "Only the players you pick below." },
        ],
      },
      {
        kind: "toggle",
        key: "playersCreateCharacters",
        label: "Players can create their own characters",
        help: `Each player may make up to ${LIMITS.charactersPerPlayer} characters of their own and place their tokens on the players' scene. You can still edit, take over or delete them. On by default in new rooms.`,
      },
      {
        kind: "toggle",
        key: "playersApplyDamage",
        label: "Players can apply damage and healing",
        help: "Players may deal damage to or heal any creature they can see. Off by default.",
      },
      {
        kind: "toggle",
        key: "playersTypeTotals",
        label: "Players may type their roll totals",
        help: "Players may answer a roll you ask for, or set their Initiative, with a total they rolled at the table. Off, they press Roll and the app rolls for them. On by default.",
      },
      {
        kind: "toggle",
        key: "pcHpVisibleToParty",
        label: "Players see the party's HP",
        help: "Every player sees the exact HP of the other player characters. Off shows them only Healthy, Bloodied or Dying.",
      },
      {
        kind: "toggle",
        key: "playersSeeAoeOfOthers",
        label: "Players see each other's areas",
        help: "Players see the areas of effect other players place. Off hides them. The DM's areas follow their own visibility.",
      },
    ],
  },
  {
    heading: "Combat",
    fields: [
      {
        kind: "toggle",
        key: "monstersDieAtZero",
        label: "Monsters die at 0 HP",
        help: "Off makes monsters and NPCs fall Unconscious and make Death Saving Throws at 0 HP, like player characters.",
      },
      {
        kind: "toggle",
        key: "healRevives",
        label: "Healing brings back the dead",
        help: "Healing a dead creature, or setting its HP above 0, brings it back with that HP. Off follows the rules as written: healing does nothing to the dead, and only the DM's Revive brings a creature back.",
      },
      {
        kind: "toggle",
        key: "skipDefeated",
        label: "Skip defeated creatures",
        help: "Next turn passes over dead creatures in the Initiative order, player characters included.",
      },
      {
        kind: "toggle",
        key: "monsterInitScore",
        label: "Use Initiative scores for monsters",
        help: "Monsters added to combat get their fixed Initiative score (10 + Dexterity modifier) instead of a typed roll. You can still change it.",
      },
      {
        kind: "toggle",
        key: "revealHiddenOnTurn",
        label: "Reveal hidden combatants on their turn",
        help: "A hidden creature is revealed when its first turn comes. Players then see it as they see any creature: out of the fog, and in the party's sight when the scene has party vision.",
      },
      {
        kind: "choice",
        key: "playersSeeOrder",
        label: "Initiative order players see",
        help: "Which creatures players see in the order before those creatures act. A creature you hide stays out of their order either way.",
        options: [
          {
            value: "party",
            label: "Player characters, the rest on their turn",
            help: "Players see the creatures players play and the characters in the party from the start. Every other creature joins their order when its first turn comes, and stays for the fight. The default for new rooms.",
          },
          { value: "allies", label: "Player characters and allies, the rest on their turn", help: "As above, and creatures with the Ally ring show from the start too." },
          { value: "all", label: "Everyone", help: "Players see the whole order from the start." },
        ],
      },
      {
        kind: "choice",
        key: "critRule",
        label: "Critical Hit damage",
        help: "How a Critical Hit rolls its damage, riders included, for every attack in this room.",
        options: [
          { value: "rollTwice", label: "Roll the dice twice", help: "2d6+3 crits as 4d6+3. The 2024 rule." },
          { value: "maxPlusRoll", label: "Max plus a roll", help: "The dice at their highest, plus a roll: 12 + 2d6 + 3." },
          { value: "doubleDice", label: "Double the dice rolled", help: "The dice roll once and count twice: (2d6 × 2) + 3." },
          { value: "doubleTotal", label: "Double the total", help: "The whole damage counts twice: (2d6 + 3) × 2." },
        ],
      },
      {
        kind: "seconds",
        key: "turnTimerSec",
        label: "Turn timer",
        help: "Counts each turn down where everyone can see it, and nudges whoever acts when it runs out. It never ends a turn. Off by default.",
        options: [...TIMER_CHOICES],
      },
      {
        kind: "toggle",
        key: "opportunityNotices",
        label: "Opportunity Attack notices",
        help: "Tell the DM and the mover when a creature's move in a fight leaves an enemy's reach. Nothing rolls, and no move is stopped.",
      },
    ],
  },
  {
    heading: "Grid and distance",
    fields: [
      {
        kind: "number",
        key: "feetPerCell",
        label: "Feet per square",
        help: "How far one grid square is. 5 by default, 1 to 100.",
        min: FEET_PER_CELL.min,
        max: FEET_PER_CELL.max,
      },
      {
        kind: "choice",
        key: "diagonal",
        label: "Diagonal moves",
        help: "How the ruler and ranges count a diagonal step.",
        options: [
          { value: "five", label: "Every square is 5 ft", help: "Diagonals cost the same as straight moves. The 2024 rule." },
          { value: "fiveTen", label: "Alternate 5 ft and 10 ft", help: "Every second diagonal costs double. An optional rule." },
          { value: "euclid", label: "True distance", help: "Measures the straight line, rounded to the nearest foot." },
        ],
      },
      {
        kind: "gridShape",
        key: "newScenes",
        label: "Grid on new scenes",
        help: NEW_SCENES_HELP,
      },
    ],
  },
  {
    heading: "Areas of effect",
    fields: [
      {
        kind: "choice",
        key: "aoeCoverage",
        label: "Which squares an area covers",
        help: "Decides which grid squares are shaded as inside an area.",
        options: [
          { value: "half", label: "At least half the square", help: "The 2024 rule." },
          { value: "any", label: "Any part of the square", help: "Even a sliver of the area counts." },
          { value: "center", label: "The square's center", help: "Only squares whose center is inside." },
        ],
      },
      {
        kind: "choice",
        key: "aoeInclusion",
        label: "Which creatures an area catches",
        help: "Decides who is in an area, at the creature's own height.",
        options: [
          { value: "anyCell", label: "Any square the creature is in", help: "A creature is caught if any of its squares is covered. The default." },
          { value: "center", label: "The creature's center", help: "Only when the center of its space is inside." },
          { value: "majority", label: "Most of the creature", help: "When more than half of its space is inside." },
        ],
      },
    ],
  },
  {
    heading: "New scenes",
    fields: [
      {
        kind: "newScenes",
        key: "newScenePlayers",
        label: "Players see on new scenes",
        help: `New scenes start on this. ${IMAGE_STEPS_DOWN}`,
        options: PLAYERS_SEE.map((p) => ({ value: p.value, label: p.label, help: p.help })),
        before: { value: "before", label: "As before", help: "Maps and the builder start under fog, battle mats without." },
      },
    ],
  },
];

/**
 * The words that name the grid's cell in Room settings, as a room with hex
 * scenes reads them (docs/design/design-v1-hex-grids.md section 6, the Room
 * settings row): while the room holds a hex scene or starts new ones on
 * hexes, "square" becomes "square or hex", and Diagonal moves says what its
 * rule counts on hexes. A square room reads SETTING_GROUPS as it is.
 */
const HEX_WORDS: Partial<Record<SettingField["key"], { label?: string; help?: string; options?: Record<string, { label?: string; help?: string }> }>> = {
  feetPerCell: { label: "Feet per square or hex", help: "How far one grid square or hex is. 5 by default, 1 to 100." },
  diagonal: { help: "How the ruler and ranges count a diagonal step. On hex scenes every hex is one step. This rule counts only height there." },
  aoeCoverage: {
    label: "Which squares or hexes an area covers",
    help: "Decides which grid squares or hexes are shaded as inside an area.",
    options: {
      half: { label: "At least half the square or hex" },
      any: { label: "Any part of the square or hex" },
      center: { label: "The square's or hex's center", help: "Only squares or hexes whose center is inside." },
    },
  },
  aoeInclusion: {
    options: {
      anyCell: { label: "Any square or hex the creature is in", help: "A creature is caught if any of its squares or hexes is covered. The default." },
    },
  },
};

/** The name of the players' ticks under a choice of who may act, which appear while the DM picks Chosen players. */
export const CHOSEN_PLAYERS: Readonly<Record<"playersMoveAny" | "playersDraw", string>> = {
  playersMoveAny: "Players who can move any token",
  playersDraw: "Players who can draw",
};

/** A heading or a setting key as an anchor id's part: "Grid and distance" is "grid-and-distance", "feetPerCell" "feet-per-cell". */
function idPart(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const HEADING_OF: ReadonlyMap<SettingField["key"], string> = new Map(SETTING_GROUPS.flatMap((g) => g.fields.map((f) => [f.key, g.heading] as const)));

/**
 * The room search's anchor ids (features/search/entry.ts) for a group and
 * for a setting, made from this file's own data, so a setting added here is
 * found by the search with no id to write by hand: the panel draws them
 * (panels/SettingsPanel.tsx) and the DM's catalog routes to them
 * (features/settings/search.ts).
 */
export function groupAnchor(heading: string): string {
  return `menu.room-settings.${idPart(heading)}`;
}

export function settingAnchor(key: SettingField["key"]): string {
  return `${groupAnchor(HEADING_OF.get(key) ?? "")}.${idPart(key)}`;
}

/** The form's groups in the room's words: SETTING_GROUPS, or with HEX_WORDS over it while the room has hexes (grid/words.ts `roomHasHexes`). */
export function settingGroups(hexes: boolean): SettingGroup[] {
  if (!hexes) return SETTING_GROUPS;
  return SETTING_GROUPS.map((g) => ({
    ...g,
    fields: g.fields.map((f) => {
      const words = HEX_WORDS[f.key];
      if (!words) return f;
      const next = { ...f, ...(words.label ? { label: words.label } : null), ...(words.help ? { help: words.help } : null) };
      if ("options" in next && words.options) {
        const over = words.options;
        const options = (next.options as readonly { value: string | number }[]).map((o) => ({ ...o, ...over[String(o.value)] }));
        return { ...next, options } as SettingField;
      }
      return next as SettingField;
    }),
  }));
}

/** The grid new scenes start on, as the form shows it: absent is squares. */
export function newScenesShape(settings: Pick<RoomSettings, "newScenes">): ShapeChoice {
  return shapeChoice(settings.newScenes);
}

/** Players see on new scenes as the form shows it: the room's pick, or "As before" in a room from before the setting (docs/design/design-v1-map-discovery.md 8.2). */
export function newScenesChoice(settings: Pick<RoomSettings, "newScenePlayers">): ScenePreset | "before" {
  return settings.newScenePlayers ?? "before";
}

/** The options the New scenes group offers: "As before" only while it is still the room's, since picking another leaves it for good. */
export function newScenesOptions(field: Extract<SettingField, { kind: "newScenes" }>, settings: Pick<RoomSettings, "newScenePlayers">): Choice<ScenePreset | "before">[] {
  return settings.newScenePlayers === undefined ? [...field.options, field.before] : [...field.options];
}

/**
 * The three answers the DM picks from, for who can move any token and who
 * can draw. "some" is a list, even an empty one, so the picks show while
 * none is ticked.
 */
export type MoveAnyMode = "none" | "all" | "some";

/** Who can draw, as the room reads it: absent, in rooms from before the setting, is every player (docs/design/design-v1-dm-tools.md 3.9). */
export function drawersOf(settings: Pick<RoomSettings, "playersDraw">): WhichPlayers {
  return settings.playersDraw ?? "all";
}

/**
 * Whether a switch shows on. A setting a room may lack reads as its rule
 * reads it, so "Healing brings back the dead" shows on in a room from
 * before it, as healing there does bring back the dead.
 */
export function toggleOn(settings: RoomSettings, key: BoolKey): boolean {
  if (key === "healRevives") return healRevivesDead(settings);
  if (key === "playersTypeTotals") return playersTypeTotals(settings);
  if (key === "opportunityNotices") return opportunityNoticesOn(settings);
  return settings[key] === true;
}

/**
 * Which choice shows picked. A choice a room may lack reads as its rule
 * reads it: the 2024 critical hit rule, and the whole order for players.
 */
export function choiceOf(settings: RoomSettings, key: ChoiceKey): string {
  if (key === "critRule") return critRuleOf(settings);
  if (key === "playersSeeOrder") return orderRevealOf(settings);
  return settings[key];
}

/** A setting picked from a list of cards, which folds to a line with its value (lib/folds.ts ROOM_SETTINGS_SECTIONS). */
export type FoldedSetting = Extract<SettingField, { kind: "choice" | "seconds" | "movers" | "drawers" | "newScenes" }>;

export function foldsAway(field: SettingField): field is FoldedSetting {
  return field.kind !== "toggle" && field.kind !== "number" && field.kind !== "gridShape";
}

/** A folded setting's value on its line and in the search: the picked card's words, and how many players are chosen, since "Chosen players" with none ticked is no one. */
export function chosenWords(field: FoldedSetting, settings: RoomSettings): string {
  switch (field.kind) {
    case "choice":
      return labelOf(field.options, choiceOf(settings, field.key));
    case "seconds": {
      const value = settings[field.key] ?? 0;
      return labelOf(timerChoices(value), value);
    }
    case "movers":
      return whoWords(field, settings.playersMoveAny);
    case "drawers":
      return whoWords(field, drawersOf(settings));
    case "newScenes":
      return labelOf(newScenesOptions(field, settings), newScenesChoice(settings));
  }
}

function labelOf(options: readonly { value: string | number; label: string }[], value: string | number): string {
  return options.find((o) => o.value === value)?.label ?? "";
}

function whoWords(field: Extract<SettingField, { kind: "movers" | "drawers" }>, who: WhichPlayers): string {
  if (!Array.isArray(who)) return labelOf(field.options, who);
  return who.length === 0 ? "No players chosen" : `${who.length} chosen ${who.length === 1 ? "player" : "players"}`;
}

export function moveAnyMode(value: MoveAnyToken): MoveAnyMode {
  return Array.isArray(value) ? "some" : value;
}

/** The setting for a mode the DM picked. Choosing "Chosen players" again keeps the players already chosen. */
export function moveAnyFor(mode: MoveAnyMode, current: MoveAnyToken): MoveAnyToken {
  if (mode !== "some") return mode;
  return Array.isArray(current) ? current : [];
}

/** The chosen players with one player ticked or unticked. */
export function withMover(current: MoveAnyToken, memberId: MemberId, on: boolean): MoveAnyToken {
  const chosen = Array.isArray(current) ? current.filter((id) => id !== memberId) : [];
  return on ? [...chosen, memberId] : chosen;
}

export function allFields(): SettingField[] {
  return SETTING_GROUPS.flatMap((g) => g.fields);
}

/** The settings that differ from the current ones. Null when nothing changed, so no op is sent. */
export function settingsPatch(current: RoomSettings, next: Partial<RoomSettings>): Partial<RoomSettings> | null {
  const patch: Partial<RoomSettings> = {};
  let changed = false;
  for (const key of Object.keys(next) as (keyof RoomSettings)[]) {
    const value = next[key];
    // The one list among the settings compares by its contents.
    if (value === undefined || JSON.stringify(value) === JSON.stringify(current[key])) continue;
    // Squares are stored as no shape, so picking them in a room that never left squares changes nothing.
    if (key === "newScenes" && (value as unknown) === "squares" && current.newScenes === undefined) continue;
    (patch as Record<string, unknown>)[key] = value;
    changed = true;
  }
  return changed ? patch : null;
}

export function settingsOp(current: RoomSettings, next: Partial<RoomSettings>): Extract<ClientOp, { t: "room.update" }> | null {
  const patch = settingsPatch(current, next);
  return patch ? { t: "room.update", settings: patch } : null;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** A whole number of feet from 1 to 100, as the op schema bounds it. */
export function parseFeetPerCell(text: string): Parsed<number> {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: "Enter a whole number of feet." };
  const value = Number(trimmed);
  if (value < FEET_PER_CELL.min || value > FEET_PER_CELL.max) {
    return { ok: false, error: `Between ${FEET_PER_CELL.min} and ${FEET_PER_CELL.max} feet.` };
  }
  return { ok: true, value };
}

export function parseRoomName(text: string): Parsed<string> {
  const name = text.trim();
  if (name === "") return { ok: false, error: "The room needs a name." };
  if (name.length > MAX_NAME) return { ok: false, error: `At most ${MAX_NAME} characters.` };
  return { ok: true, value: name };
}
