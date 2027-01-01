import { MOVING_PLAYERS } from "../features/scenes/movePlayers.ts";

/**
 * The words of the top bar's chips and their menus
 * (docs/design/design-v1-qol.md 4, Words, with 3, Q11's whole-document
 * showings), keyed, so the menus, the search's rows for menu items and the
 * tests read the same text. A word with a name, a title or a scene in it takes
 * it as an argument.
 */

/**
 * Each kind of item the DM menu and the Blackout menu hold (design-v1-qol.md
 * 4, C1 and C2). The search pairs each kind with its twin, the panel control
 * that does the same (design-v1-qol.md 5, Acting). Time, Now playing, Volume, View, Floor
 * and Redo stand in for the bar's parts that gave way, and the search
 * leaves them out: it reaches Time and Now playing as panels, Volume in
 * This device, and the rest by what each does.
 */
export type DmItemKind =
  | "hideHandout"
  | "showRecent"
  | "showHandout"
  | "blackout"
  | "follow"
  | "bringEveryone"
  | "movePlayers"
  | "phase"
  | "viewAsParty"
  | "viewAsTv"
  | "viewAs"
  | "time"
  | "nowPlaying"
  | "volume"
  | "view"
  | "floor"
  | "redo"
  | "endBlackout"
  | "showPlayers";

/**
 * The DM menu's sections in order, each shown only while it holds
 * something. During a blackout its two items lead, above a line. Redo and
 * This device come first after them: they hold what the bar had no
 * room for, where a row last in a long menu would sit below its fold
 * (docs/design/design-v1-volume.md 3, D-261108-382).
 */
export type DmMenuSection = "changes" | "thisDevice" | "handouts" | "screens" | "phase" | "preview" | "time" | "nowPlaying";

export const DM_MENU_SECTIONS: readonly DmMenuSection[] = ["changes", "thisDevice", "handouts", "screens", "phase", "preview", "time", "nowPlaying"];

export const DM_MENU_HEADINGS: Readonly<Record<DmMenuSection, string>> = {
  // Over Redo, which takes back the last Undo of the DM's own.
  changes: "Your changes",
  // Over the row Volume, so the word never shows twice, and apart from Now playing's room sound (D-261108-386).
  thisDevice: "This device",
  handouts: "Handouts",
  screens: "Players' screens",
  phase: "Map phase",
  // The DM panel's group name after the polish pass (D-261106-077).
  preview: "Preview",
  time: "Time",
  nowPlaying: "Now playing",
};

/** Each fixed word, by its place. */
export const CHIP_WORDS = {
  dmChip: "DM",
  dmChipName: "DM options",
  dmDotDescription: "You are the DM",
  eyeName: "DM options. Players see black",
  dmMenuName: "DM",
  showing: "Showing",
  showHandout: "Show a handout…",
  blackout: "Black out players' screens",
  follow: "Follow me",
  bringEveryone: "Bring everyone here",
  bringEveryoneDone: "Players' maps moved to what you see now.",
  movePlayers: "Move players here",
  moveAnyway: "Move players anyway",
  showAnyway: "Show players anyway",
  cancel: "Cancel",
  moving: MOVING_PLAYERS,
  /** A reveal whose answer was lost, with the players on its scene and the blackout on. */
  notShown: "The players are on that map and still see black.",
  playersSeeBlack: "Players see black",
  blackoutMenuName: "Blackout",
  endBlackout: "End the blackout",
  endBlackoutDescription: "Players see the map again.",
  showPlayersDescription: "Moves the players here and ends the blackout in one step.",
  // The four steps are StepButtons' own (clock/words.ts STEPS and To dawn), which the popover reuses (design-v1-qol.md 4, C5).
  timeTitle: "Time",
  openTime: "Open Time",
  next: "Next",
  start: "Start",
  nextName: "Next turn",
  youMenuName: "You",
  makeCharacter: "Make your character",
  // The bar's button says the same (RoomChrome.tsx FindButton).
  findMine: "Find my token",
  xcard: "X-card…",
  // What it is for, under its name.
  xcardLine: "Safety tool. Ask the table to edit out what just happened.",
  // The speaker's row in the DM menu and the You menu where it left the bar, its note the level (docs/design/design-v1-volume.md 9).
  volume: "Volume",
  // The bar's own words for the parts it folds into those menus.
  view: "View",
  floor: "Floor",
  redo: "Redo",
  handoutDialogTitle: "Show a handout",
  rememberedTitleHint: "This device keeps the title for the next time you show this image.",
  document: "Document",
  // The DM panel's Preview buttons say the same (features/dm/ViewControls.tsx).
  viewAsParty: "View as the party",
  viewAsTv: "View as the TV",
} as const;

export type ChipWord = keyof typeof CHIP_WORDS;

export const hideTitle = (title: string) => `Hide ${title}`;
export const showTitle = (title: string) => `Show ${title}`;
export const showPlayers = (scene: string) => `Show players ${scene}`;
/** Move players here's detail, the scene the DM looks at. */
export const onScene = (scene: string) => `on ${scene}`;
/** Follow me's detail while the DM looks at another scene than the players, and its description. */
export const followOnly = (playersScene: string) => `only on ${playersScene}`;
export const followOnlyDescription = (playersScene: string) => `Players' maps follow yours only while you look at their scene, ${playersScene}.`;
/** Why Bring everyone here is off and Follow me stays put on a floor of the players' scene that they have not reached. */
export const notReached = (floor: string) => `Players haven't reached ${floor}, so their maps stay.`;
/** A refused move, with the refusal's own sentence (reasonText). */
export const moveRefused = (reason: string) => `Players not moved. ${reason}`;
/** Why a move whose answer was lost did not move the players, where its snapshot has them instead. */
export const playersOn = (scene: string) => `They are on ${scene}.`;
export const viewAs = (player: string) => `View as ${player}`;
export const youChipName = (name: string) => `${name}, your options`;
export const sheetOf = (character: string) => `${character}'s sheet`;

/** Names in a sentence: "Pat", "Pat and Ana", "Pat, Ana and Bree" (handouts.ts audienceText). */
function joined(names: readonly string[]): string {
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * A recent handout's detail by its audience: "to everyone", "to Pat", "to
 * Pat and Ana", or past two "to 3 players", whose description names them.
 * `names` are the players a re-show goes to, as recent.ts offers it.
 */
export function audienceDetail(names: "all" | readonly string[]): string {
  if (names === "all") return "to everyone";
  return names.length <= 2 ? `to ${joined(names)}` : `to ${names.length} players`;
}

/** The item's description: "Shows it to Pat again." */
export function audienceDescription(names: "all" | readonly string[]): string {
  return `Shows it to ${names === "all" ? "everyone" : joined(names)} again.`;
}

/** A recent showing's detail: its audience, after "Document" for a whole document (design-v1-qol.md 3, Q11: a document has no page of its own). */
export function recentDetail(kind: "image" | "doc", names: "all" | readonly string[]): string {
  return kind === "doc" ? `${CHIP_WORDS.document} · ${audienceDetail(names)}` : audienceDetail(names);
}
