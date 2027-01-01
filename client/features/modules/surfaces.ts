import type { ModuleId } from "./registry.ts";

/**
 * Every client file that holds a control site, each placed once
 * (docs/design/design-v1-features.md 14, checks 5 and 6). A drawn surface is
 * a row of the design's surface table, which parts.markup.test.ts draws. A
 * probe names the e2e check that covers it, a runtime gate its test, and a
 * core file its reason. `sites` is the file's control-site count from
 * controlSites.ts, so a control added anywhere, in any branch, fails
 * surfaces.scan.test.ts until its entry is placed again (D-261127-420).
 *
 * The first list was written from the scan in one go and then read file by
 * file (D-261127-425). It is plain data from then on: when the scan fails,
 * place the entry by hand.
 */

/** Where a file's controls are checked. `covers` names the parts its drawing, probe or test must show. */
export type Placement =
  | { kind: "drawn"; surface: string; covers: readonly ModuleId[] }
  | { kind: "probe"; probe: string; covers: readonly ModuleId[] }
  | { kind: "runtime"; test: string; covers: readonly ModuleId[] }
  | { kind: "core"; reason: string };

export type SurfaceEntry = { file: string; sites: number } & Placement;

/* Drawn surfaces: section 14's table, one row each, drawn by parts.markup.test.ts. */

/** Open, Table display unfolded. */
const DM_PANEL: Placement = { kind: "drawn", surface: "DM panel", covers: ["tableDisplay"] };
/** Every group open, on a one-floor and a floored scene. */
const SCENE_SETTINGS: Placement = { kind: "drawn", surface: "Scene settings", covers: ["floors", "weather", "sound", "isometric", "builder"] };
/** Builder scene picked. */
const NEW_SCENE: Placement = { kind: "drawn", surface: "New scene", covers: ["builder", "dungeon"] };
/** Each mode, Wing included. */
const BUILDER_OPTIONS: Placement = { kind: "drawn", surface: "Builder options", covers: ["builder", "dungeon"] };
/** Open, a fight with a turn card holding full and folded Uses, and its Opportunity Attacks. The Initiative rows and the turn card mount the Uses list. */
const ROOM_PANELS: Placement = { kind: "drawn", surface: "Time, Sound, Initiative, Log, Members", covers: ["time", "sound", "classResources", "spellSlots", "opportunity"] };
/** A page with classes, slots, resources and companions, its stat block row, the Rest section with the Short Rest card open. */
const CHARACTERS: Placement = { kind: "drawn", surface: "Characters", covers: ["spellSlots", "hitDice", "classResources", "companions", "ddb"] };
/** A character's token, a companion token, a monster with Make a companion open, and a picture carrying a 3D model, whose 3D model button is Isometric view's (D-261127-692). */
const TOKEN_PANEL: Placement = { kind: "drawn", surface: "Token panel", covers: ["companions", "classResources", "isometric"] };
/** The drawer and the strip's folded form. */
const ACTION_BAR_USES: Placement = { kind: "drawn", surface: "Action bar Uses", covers: ["classResources", "spellSlots"] };
/**
 * ResourceSheet, alone and as the Room's host draws it, the Classes sheet,
 * the stat block editor (Fill from), the paste dialog with an image (Stamp
 * row). The Classes sheet counts for both slot parts and hides only while
 * both do (docs/design/design-v1-slots.md 4), so no one part marks it and it
 * covers neither. parts.markup.test.ts draws that gate on its own.
 */
const DIALOGS: Placement = { kind: "drawn", surface: "Dialogs and sheets", covers: ["classResources", "ddb", "builder"] };
/** A cast block, a slot offer in the options store with RollOptions.tsx's fallback line, an area group save, which GroupSave.tsx draws. */
const DICE: Placement = { kind: "drawn", surface: "Dice", covers: ["areas", "spellSlots"] };
/** A page in the editor. The panel's page view holds Pin to the map. */
const JOURNAL: Placement = { kind: "drawn", surface: "Journal", covers: ["time", "pins"] };
/** The DM menu and the You menu drawn through ChipMenuBody. */
const CHIP_MENUS: Placement = { kind: "drawn", surface: "Chip menus", covers: ["time", "isometric"] };
/** Drawn with its device stores seeded (D-261127-390). */
const THIS_DEVICE: Placement = { kind: "drawn", surface: "This device", covers: ["weather", "sound", "diceAnimation"] };

/* e2e probes in features.e2e.ts, for what Room cannot draw to markup and for the controls inside a part's own panel, tool or top bar chip. */

const ROOM_CHROME: Placement = { kind: "probe", probe: "ft-2: the toolbar, top bar, Panels list, More and Hidden tools menu", covers: ["ruler", "areas", "draw", "ping", "pins", "traps", "builder", "sound", "time", "journal", "encounters", "outliner", "isometric"] };
const SIDE_TABS: Placement = { kind: "probe", probe: "ft-2: the side tab row and its More menu", covers: ["sound", "time", "journal", "encounters", "outliner"] };
/** Menu's page cannot draw to markup (search/anchors.test.ts). */
const MENU_VIEW: Placement = { kind: "probe", probe: "ft-2: Menu's View row", covers: ["isometric"] };
const VIEW_MENU: Placement = { kind: "probe", probe: "ft-2: the top bar's view chip and its menu", covers: ["isometric"] };
const NOW_PLAYING: Placement = { kind: "probe", probe: "ft-2: the top bar's now playing chip", covers: ["sound"] };
const VOLUME: Placement = { kind: "probe", probe: "ft-2: the top bar's volume chip and its dialog", covers: ["sound"] };
const CLOCK_CHIP: Placement = { kind: "probe", probe: "ft-2: the top bar's clock chip", covers: ["time"] };
const TIME_INSIDE: Placement = { kind: "probe", probe: "ft-2: the Time panel's rows and dialogs, hidden with the panel", covers: ["time"] };
const SOUND_INSIDE: Placement = { kind: "probe", probe: "ft-2: the Sound panel's music and upload pages, hidden with the panel", covers: ["sound"] };
const RULER: Placement = { kind: "probe", probe: "ft-2: the Ruler tool, its options and the Kept rulers chip", covers: ["ruler"] };
const AREAS: Placement = { kind: "probe", probe: "ft-2: the Area tool, its options and the Areas panel", covers: ["areas"] };
const DRAW: Placement = { kind: "probe", probe: "ft-2: the Draw tool and its options", covers: ["draw"] };
const PING: Placement = { kind: "probe", probe: "ft-2: the Ping tool and its options", covers: ["ping"] };
const PINS: Placement = { kind: "probe", probe: "ft-2: the Pin tool and a pin's pane", covers: ["pins"] };
const TRAPS: Placement = { kind: "probe", probe: "ft-2: the Trap tool, its options and pane", covers: ["traps"] };
const BUILDER: Placement = { kind: "probe", probe: "ft-2: the Build tool, its mode options and panes", covers: ["builder"] };
/** Wing mode is the generator's, refused while it hides (D-261127-395). */
const WING: Placement = { kind: "probe", probe: "ft-2 and ft-3: the builder's Wing pane", covers: ["dungeon"] };
const DUNGEON: Placement = { kind: "probe", probe: "ft-2: the generated dungeon dialog, its choices and the room pane", covers: ["dungeon"] };
const ENCOUNTERS: Placement = { kind: "probe", probe: "ft-2: the Encounters panel", covers: ["encounters"] };
const OUTLINER: Placement = { kind: "probe", probe: "ft-2: the Outliner panel", covers: ["outliner"] };

/*
 * e2e probes in models.e2e.ts for Isometric view's 3D models (D-261127-692):
 * the sheet reads a file in a worker and draws its views, and the monster
 * page and the Library wait on the room's monsters and the server's
 * listing, none of which a drawing to markup holds.
 */

const MODEL_SHEET: Placement = { kind: "probe", probe: "md-1 to md-11 and md-18: the 3D model sheet and its preview in every state, and none with Isometric view hidden", covers: ["isometric"] };
const MONSTER_MODEL: Placement = { kind: "probe", probe: "md-7 and md-18: a monster page's 3D model button, gone with Isometric view hidden and back by its Show", covers: ["isometric"] };
const LIBRARY_MODELS: Placement = { kind: "probe", probe: "md-18: the Library's 3D models, gone with Isometric view hidden and back by its Show", covers: ["isometric"] };

/* Core-exempt, each with its reason from section 2's core list. */

const LIBRARY: Placement = { kind: "core", reason: "core: shared controls, their sites count again where they are used" };
const APP: Placement = { kind: "core", reason: "core: the app's routes and the pages outside a room" };
const DEV: Placement = { kind: "core", reason: "core: development fixture pages, which App.tsx loads only in development" };
const MAP: Placement = { kind: "core", reason: "core: the map and scenes, fog, vision and light, walls, doors, lights and labels (design section 2)" };
const FLOORS: Placement = { kind: "core", reason: "core: a floored scene shows its floors (design section 2, D-261127-112)" };
const TOKENS: Placement = { kind: "core", reason: "core: tokens with HP, AC, conditions, elevation and movement, Add token and the Select tool (design section 2)" };
const DDB_REVIEW: Placement = { kind: "core", reason: "core: the import and re-sync review stays whole once open (design section 2, D-261127-306)" };
const CHARACTERS_CORE: Placement = { kind: "core", reason: "core: the Characters and Monsters panels, the party bar, Library and Scenes (design section 2)" };
const DICE_CORE: Placement = { kind: "core", reason: "core: dice, roll requests and answers, and group saves (design section 2)" };
const INITIATIVE: Placement = { kind: "core", reason: "core: Initiative, turns, turn cards, death saves, concentration and rests (design section 2)" };
const PROMPT: Placement = { kind: "core", reason: "core: a prompt or a choice inside an action, never hidden (design sections 2 and 4)" };
const LOG: Placement = { kind: "core", reason: "core: the Log, chat, whispers and handouts (design section 2)" };
const MEMBERS: Placement = { kind: "core", reason: "core: joining, Members, DM devices, the player link, the X-card and View as a player (design section 2)" };
const CHROME: Placement = { kind: "core", reason: "core: search, Undo, Setup history, the Menu, This device and Features, the shortcut sheet, the DM guide and About (design section 2)" };
const KEPT_WRITING: Placement = { kind: "core", reason: "core: what a person wrote and the room does not hold is never hidden from them" };
const SETTINGS: Placement = { kind: "core", reason: "core: Room settings, exempt by the design (design section 14, check 5)" };
const SHELL: Placement = { kind: "core", reason: "core: the room's frame, layout and loading, which hold no part of their own" };
const DISPLAY: Placement = { kind: "core", reason: "core: the table display ignores this device's choices (design section 2, D-261127-126)" };

export const SURFACES: readonly SurfaceEntry[] = [
  // DM panel
  { file: "client/features/dm/TableDisplay.tsx", sites: 12, ...DM_PANEL },
  { file: "client/panels/DmPanel.tsx", sites: 7, ...DM_PANEL },
  // Scene settings
  { file: "client/features/scenes/FloorPage.tsx", sites: 9, ...SCENE_SETTINGS },
  { file: "client/features/scenes/SceneFold.tsx", sites: 1, ...SCENE_SETTINGS },
  { file: "client/features/scenes/FloorsGroup.tsx", sites: 10, ...SCENE_SETTINGS },
  { file: "client/features/scenes/SceneSettings.tsx", sites: 52, ...SCENE_SETTINGS },
  { file: "client/features/scenes/SceneSoundSettings.tsx", sites: 1, ...SCENE_SETTINGS },
  { file: "client/features/weather/WeatherSettings.tsx", sites: 7, ...SCENE_SETTINGS },
  // New scene
  { file: "client/features/scenes/NewScene.tsx", sites: 25, ...NEW_SCENE },
  // Builder options
  { file: "client/features/builder/Options.tsx", sites: 30, ...BUILDER_OPTIONS },
  // Time, Sound, Initiative, Log, Members
  { file: "client/features/clock/TimePanel.tsx", sites: 10, ...ROOM_PANELS },
  { file: "client/features/combat/TurnCard.tsx", sites: 10, ...ROOM_PANELS },
  { file: "client/features/encounter/Row.tsx", sites: 36, ...ROOM_PANELS },
  { file: "client/features/sound/panel/EffectsBoard.tsx", sites: 8, ...ROOM_PANELS },
  { file: "client/features/sound/panel/LoopsSection.tsx", sites: 6, ...ROOM_PANELS },
  { file: "client/features/sound/panel/NowPlaying.tsx", sites: 19, ...ROOM_PANELS },
  { file: "client/features/sound/panel/PlayerSound.tsx", sites: 5, ...ROOM_PANELS },
  { file: "client/features/sound/panel/SoundPage.tsx", sites: 5, ...ROOM_PANELS },
  { file: "client/features/sound/panel/SoundPanel.tsx", sites: 28, ...ROOM_PANELS },
  { file: "client/features/sound/panel/StorageLine.tsx", sites: 1, ...ROOM_PANELS },
  { file: "client/features/sound/panel/controls.tsx", sites: 2, ...ROOM_PANELS },
  { file: "client/panels/LogPanel.tsx", sites: 27, ...ROOM_PANELS },
  { file: "client/panels/MembersPanel.tsx", sites: 11, ...ROOM_PANELS },
  { file: "client/panels/TrackerPanel.tsx", sites: 54, ...ROOM_PANELS },
  // Characters
  { file: "client/features/pcstats/PcStatBlock.tsx", sites: 13, ...CHARACTERS },
  { file: "client/features/pcstats/Resync.tsx", sites: 18, ...CHARACTERS },
  { file: "client/features/tokens/CharacterCard.tsx", sites: 36, ...CHARACTERS },
  { file: "client/features/tokens/CharactersPanel.tsx", sites: 30, ...CHARACTERS },
  { file: "client/features/tokens/CompanionsSection.tsx", sites: 30, ...CHARACTERS },
  { file: "client/features/tokens/RestSection.tsx", sites: 8, ...CHARACTERS },
  { file: "client/features/tokens/SetupGroup.tsx", sites: 4, ...CHARACTERS },
  { file: "client/features/slots/HitDiceRows.tsx", sites: 7, ...CHARACTERS },
  { file: "client/features/slots/SlotsMenu.tsx", sites: 2, ...CHARACTERS },
  // Token panel
  { file: "client/features/combat/UsesSection.tsx", sites: 8, ...TOKEN_PANEL },
  { file: "client/features/tokens/CompanionBlocks.tsx", sites: 18, ...TOKEN_PANEL },
  { file: "client/panels/TokenPanel.tsx", sites: 74, ...TOKEN_PANEL },
  { file: "client/features/images/ImageField.tsx", sites: 10, ...TOKEN_PANEL },
  // Action bar Uses
  { file: "client/canvas/CardParts.tsx", sites: 5, ...ACTION_BAR_USES },
  { file: "client/canvas/BarFrame.tsx", sites: 7, ...ACTION_BAR_USES },
  { file: "client/canvas/TokenActionBar.tsx", sites: 97, ...ACTION_BAR_USES },
  { file: "client/features/combat/CombatUses.tsx", sites: 8, ...ACTION_BAR_USES },
  { file: "client/features/resources/ResourceRows.tsx", sites: 10, ...ACTION_BAR_USES },
  { file: "client/features/slots/SlotRows.tsx", sites: 10, ...ACTION_BAR_USES },
  // Dialogs and sheets
  { file: "client/features/images/RoomPaste.tsx", sites: 6, ...DIALOGS },
  { file: "client/features/pcstats/PcStatsEditor.tsx", sites: 101, ...DIALOGS },
  { file: "client/features/resources/ResourceSheet.tsx", sites: 21, ...DIALOGS },
  { file: "client/features/slots/ClassesSheet.tsx", sites: 13, ...DIALOGS },
  { file: "client/features/tokens/SetupSheetsHost.tsx", sites: 3, ...DIALOGS },
  // Dice
  { file: "client/features/dice/DicePanel.tsx", sites: 8, ...DICE },
  { file: "client/features/dice/RollOptions.tsx", sites: 67, ...DICE },
  { file: "client/features/slots/SlotOffer.tsx", sites: 3, ...DICE },
  { file: "client/features/dice/cast/CastBlock.tsx", sites: 14, ...DICE },
  { file: "client/features/dice/groupSave/GroupSave.tsx", sites: 66, ...DICE },
  // Journal
  { file: "client/features/journal/JournalEditor.tsx", sites: 22, ...JOURNAL },
  { file: "client/features/journal/JournalPanel.tsx", sites: 14, ...JOURNAL },
  // Chip menus
  { file: "client/pages/ChipMenus.tsx", sites: 32, ...CHIP_MENUS },
  // This device
  { file: "client/features/device/DiceSetPicker.tsx", sites: 2, ...THIS_DEVICE },
  { file: "client/features/device/ThisDevice.tsx", sites: 28, ...THIS_DEVICE },
  { file: "client/features/sound/device/DeviceSound.tsx", sites: 5, ...THIS_DEVICE },
  { file: "client/features/turnAlerts/TurnAlertsGroup.tsx", sites: 1, ...THIS_DEVICE },
  // ft-2: the toolbar, top bar, Panels list, More and Hidden tools menu
  { file: "client/pages/Room.tsx", sites: 53, ...ROOM_CHROME },
  { file: "client/pages/RoomTopBar.tsx", sites: 20, ...ROOM_CHROME },
  { file: "client/pages/RoomChrome.tsx", sites: 17, ...ROOM_CHROME },
  { file: "client/pages/RoomSidePanel.tsx", sites: 8, ...ROOM_CHROME },
  { file: "client/pages/RoomToasts.tsx", sites: 1, ...ROOM_CHROME },
  { file: "client/pages/RoomToolbar.tsx", sites: 9, ...ROOM_CHROME },
  // ft-2: the side tab row and its More menu
  { file: "client/pages/SideTabs.tsx", sites: 6, ...SIDE_TABS },
  // ft-2: Menu's View row
  { file: "client/panels/MenuPanel.tsx", sites: 22, ...MENU_VIEW },
  // ft-2: the top bar's view chip and its menu
  { file: "client/features/view/ViewMenu.tsx", sites: 5, ...VIEW_MENU },
  // ft-2: the top bar's now playing chip
  { file: "client/features/sound/mini/NowChip.tsx", sites: 8, ...NOW_PLAYING },
  { file: "client/features/sound/mini/NowPlayer.tsx", sites: 6, ...NOW_PLAYING },
  // ft-2: the top bar's volume chip and its dialog
  { file: "client/features/sound/device/Speaker.tsx", sites: 4, ...VOLUME },
  // ft-2: the top bar's clock chip
  { file: "client/features/clock/ClockChip.tsx", sites: 1, ...CLOCK_CHIP },
  // ft-2: the Time panel's rows and dialogs, hidden with the panel
  { file: "client/features/clock/CalendarDialog.tsx", sites: 18, ...TIME_INSIDE },
  { file: "client/features/clock/DateFieldsEditor.tsx", sites: 4, ...TIME_INSIDE },
  { file: "client/features/clock/DaylightRow.tsx", sites: 5, ...TIME_INSIDE },
  { file: "client/features/clock/SetTimeDialog.tsx", sites: 5, ...TIME_INSIDE },
  { file: "client/features/clock/StartClock.tsx", sites: 7, ...TIME_INSIDE },
  { file: "client/features/clock/StepButtons.tsx", sites: 7, ...TIME_INSIDE },
  // ft-2: the Sound panel's music and upload pages, hidden with the panel
  { file: "client/features/sound/music/Library.tsx", sites: 14, ...SOUND_INSIDE },
  { file: "client/features/sound/music/Maker.tsx", sites: 19, ...SOUND_INSIDE },
  { file: "client/features/sound/music/MakerDialog.tsx", sites: 3, ...SOUND_INSIDE },
  { file: "client/features/sound/music/MakerHost.tsx", sites: 4, ...SOUND_INSIDE },
  { file: "client/features/sound/music/NowFull.tsx", sites: 15, ...SOUND_INSIDE },
  { file: "client/features/sound/music/UpNext.tsx", sites: 2, ...SOUND_INSIDE },
  { file: "client/features/sound/music/parts.tsx", sites: 7, ...SOUND_INSIDE },
  { file: "client/features/sound/upload/AddSounds.tsx", sites: 4, ...SOUND_INSIDE },
  // ft-2: the Ruler tool, its options and the Kept rulers chip
  { file: "client/features/measure/KeptRulers.tsx", sites: 3, ...RULER },
  { file: "client/features/measure/RulerTool.tsx", sites: 7, ...RULER },
  // ft-2: the Area tool, its options and the Areas panel
  { file: "client/features/areas/AreaOptions.tsx", sites: 66, ...AREAS },
  { file: "client/features/areas/AreaSaveStart.tsx", sites: 1, ...AREAS },
  { file: "client/features/areas/AreasPanel.tsx", sites: 7, ...AREAS },
  { file: "client/features/areas/FromControl.tsx", sites: 8, ...AREAS },
  // ft-2: the Draw tool and its options
  { file: "client/features/drawings/DrawTool.tsx", sites: 22, ...DRAW },
  // ft-2: the Ping tool and its options
  { file: "client/features/pings/PingTool.tsx", sites: 3, ...PING },
  // ft-2: the Pin tool and a pin's pane
  { file: "client/features/pins/PinPane.tsx", sites: 10, ...PINS },
  { file: "client/features/pins/PinPaneHost.tsx", sites: 2, ...PINS },
  { file: "client/features/pins/PinTool.tsx", sites: 7, ...PINS },
  // ft-2: the Trap tool, its options and pane
  { file: "client/features/traps/TrapPane.tsx", sites: 78, ...TRAPS },
  { file: "client/features/traps/TrapPaneHost.tsx", sites: 2, ...TRAPS },
  { file: "client/features/traps/TrapTool.tsx", sites: 9, ...TRAPS },
  // ft-2: the Build tool, its mode options and panes
  { file: "client/features/builder/LabelPane.tsx", sites: 7, ...BUILDER },
  { file: "client/features/builder/LabelPaneHost.tsx", sites: 5, ...BUILDER },
  { file: "client/features/builder/LinkPane.tsx", sites: 9, ...BUILDER },
  { file: "client/features/builder/LinkPaneHost.tsx", sites: 2, ...BUILDER },
  { file: "client/features/builder/heights/HeightOptions.tsx", sites: 6, ...BUILDER },
  { file: "client/features/builder/stamps/StampOptions.tsx", sites: 11, ...BUILDER },
  { file: "client/features/builder/stamps/StampPicker.tsx", sites: 12, ...BUILDER },
  { file: "client/features/builder/tool.tsx", sites: 1, ...BUILDER },
  { file: "client/features/lights/LightOptions.tsx", sites: 2, ...BUILDER },
  // ft-2 and ft-3: the builder's Wing pane
  { file: "client/features/builder/WingPane.tsx", sites: 12, ...WING },
  // ft-2: the generated dungeon dialog, its choices and the room pane
  { file: "client/features/dungeon/Choices.tsx", sites: 21, ...DUNGEON },
  { file: "client/features/dungeon/GenerateDialog.tsx", sites: 19, ...DUNGEON },
  { file: "client/features/dungeon/LookCloser.tsx", sites: 2, ...DUNGEON },
  { file: "client/features/dungeon/PresetSlider.tsx", sites: 2, ...DUNGEON },
  { file: "client/features/dungeon/RoomPanel.tsx", sites: 18, ...DUNGEON },
  { file: "client/features/dungeon/WingDungeonDialog.tsx", sites: 5, ...DUNGEON },
  // ft-2: the Encounters panel
  { file: "client/features/encounters/Budget.tsx", sites: 1, ...ENCOUNTERS },
  { file: "client/features/encounters/EncountersPanel.tsx", sites: 30, ...ENCOUNTERS },
  { file: "client/features/encounters/PartyEditor.tsx", sites: 6, ...ENCOUNTERS },
  // ft-2: the Outliner panel
  { file: "client/features/outliner/OutlinerPanel.tsx", sites: 3, ...OUTLINER },
  // models.e2e.ts: the 3D model sheet, a monster page's 3D model button and the Library's 3D models
  { file: "client/features/models/ModelPreview.tsx", sites: 3, ...MODEL_SHEET },
  { file: "client/features/models/ModelSheet.tsx", sites: 23, ...MODEL_SHEET },
  { file: "client/features/monsters/MonsterImage.tsx", sites: 15, ...MONSTER_MODEL },
  { file: "client/features/images/LibraryGrid.tsx", sites: 28, ...LIBRARY_MODELS },
  // Runtime gates that draw no control of their own (check 6, D-261127-422).
  { file: "client/features/pings/PingController.ts", sites: 0, kind: "runtime", test: "pings/PingController.test.ts and ft-3: hold to ping sends no ping while Ping hides (D-261127-392)", covers: ["ping"] },
  { file: "client/features/sound/engine/SoundHost.tsx", sites: 0, kind: "runtime", test: "sound/engine/SoundHost.test.ts: hidden Sound plays nothing here and the playing page yields", covers: ["sound"] },
  { file: "client/features/sound/engine/useSoundAsk.ts", sites: 0, kind: "runtime", test: "sound/engine/SoundHost.test.ts: hidden Sound never asks to play here", covers: ["sound"] },
  { file: "client/features/clock/useClockToasts.ts", sites: 0, kind: "runtime", test: "useClockToasts.test.ts: hidden Date and time shows no clock toast", covers: ["time"] },
  { file: "client/features/combat/opportunityToasts.ts", sites: 0, kind: "runtime", test: "combat/opportunityToasts.test.ts: hidden Opportunity Attacks runs no job and shows no toast", covers: ["opportunity"] },
  { file: "client/features/dice/throw/useThrows.ts", sites: 0, kind: "runtime", test: "dice/throw/useThrows.test.ts with throw/store.test.ts, and ft-3: a throw in the air ends as Dice animation hides", covers: ["diceAnimation"] },
  { file: "client/features/dice/throw/hooks.ts", sites: 0, kind: "runtime", test: "ft-3: hidden Dice animation loads no dice chunk and throws nothing", covers: ["diceAnimation"] },
  { file: "client/features/view/store.ts", sites: 0, kind: "runtime", test: "view/store.test.ts: hidden Isometric view draws Top-down and keeps the stored view", covers: ["isometric"] },
  { file: "client/features/weather/store.ts", sites: 0, kind: "runtime", test: "weather/store.test.ts: hidden Weather draws Off", covers: ["weather"] },
  { file: "client/features/builder/WingPaneHost.tsx", sites: 2, kind: "runtime", test: "ft-3: Wing with a ghost as Dungeon generator hides, the pane and ghost gone", covers: ["dungeon"] },
  // Shared controls
  { file: "client/components/Checkbox.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/ConnectionStatus.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/Dialog.tsx", sites: 4, ...LIBRARY },
  { file: "client/components/DraftField.tsx", sites: 4, ...LIBRARY },
  { file: "client/components/Field.tsx", sites: 4, ...LIBRARY },
  { file: "client/components/HeaderDots.tsx", sites: 3, ...LIBRARY },
  { file: "client/components/KeptFold.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/LoadBoundary.tsx", sites: 4, ...LIBRARY },
  { file: "client/components/LoadFailed.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/Markdown.tsx", sites: 29, ...LIBRARY },
  { file: "client/components/Menu.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/Notice.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/Panel.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/RadioCards.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/Row.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/ScrollStrip.tsx", sites: 3, ...LIBRARY },
  { file: "client/components/Sheet.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/SheetGrabber.tsx", sites: 3, ...LIBRARY },
  { file: "client/components/SheetHeader.tsx", sites: 11, ...LIBRARY },
  { file: "client/components/Swatches.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/Term.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/DeletePart.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/useLeaveAsk.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/kinds/ActFile.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/kinds/Actions.tsx", sites: 7, ...LIBRARY },
  { file: "client/components/kinds/Choices.tsx", sites: 4, ...LIBRARY },
  { file: "client/components/kinds/ChooseFolded.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/kinds/Go.tsx", sites: 4, ...LIBRARY },
  { file: "client/components/kinds/Open.tsx", sites: 3, ...LIBRARY },
  { file: "client/components/kinds/Parts.tsx", sites: 1, ...LIBRARY },
  { file: "client/components/kinds/Press.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/kinds/Remove.tsx", sites: 5, ...LIBRARY },
  { file: "client/components/kinds/RemoveDialog.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/kinds/Step.tsx", sites: 2, ...LIBRARY },
  { file: "client/components/kinds/TurnOn.tsx", sites: 3, ...LIBRARY },
  { file: "client/components/kinds/Type.tsx", sites: 7, ...LIBRARY },
  { file: "client/features/clock/DiscardFoot.tsx", sites: 1, ...LIBRARY },
  { file: "client/features/dm/controls.tsx", sites: 4, ...LIBRARY },
  { file: "client/features/measure/controls.tsx", sites: 12, ...LIBRARY },
  { file: "client/features/measure/optionKinds.tsx", sites: 17, ...LIBRARY },
  { file: "client/features/scenes/controls.tsx", sites: 3, ...LIBRARY },
  // The app outside a room
  { file: "client/App.tsx", sites: 27, ...APP },
  { file: "client/features/admin/LoginCard.tsx", sites: 3, ...APP },
  { file: "client/features/admin/RoomsCard.tsx", sites: 6, ...APP },
  { file: "client/features/admin/StorageCard.tsx", sites: 2, ...APP },
  { file: "client/main.tsx", sites: 1, ...APP },
  { file: "client/pages/Admin.tsx", sites: 9, ...APP },
  { file: "client/pages/Home.tsx", sites: 39, ...APP },
  { file: "client/pages/Join.tsx", sites: 16, ...APP },
  // Development pages
  { file: "client/dev/DevRoom.tsx", sites: 4, ...DEV },
  { file: "client/dev/Kinds.tsx", sites: 266, ...DEV },
  { file: "client/dev/Kit.tsx", sites: 113, ...DEV },
  // Map and scenes
  { file: "client/canvas/BarWidthProbe.tsx", sites: 3, ...MAP },
  { file: "client/canvas/SceneLoading.tsx", sites: 1, ...MAP },
  { file: "client/canvas/Stage.tsx", sites: 9, ...MAP },
  { file: "client/features/animmap/MapVideoRow.tsx", sites: 3, ...MAP },
  { file: "client/features/doors/DoorButton.tsx", sites: 1, ...MAP },
  { file: "client/features/doors/DoorPill.tsx", sites: 3, ...MAP },
  { file: "client/features/fog/Options.tsx", sites: 15, ...MAP },
  { file: "client/features/fog/tool.tsx", sites: 1, ...MAP },
  { file: "client/features/grid/Options.tsx", sites: 16, ...MAP },
  { file: "client/features/grid/ShapeRow.tsx", sites: 1, ...MAP },
  { file: "client/features/grid/tool.tsx", sites: 1, ...MAP },
  { file: "client/features/builder/MapPane.tsx", sites: 1, ...MAP },
  { file: "client/features/builder/MapPaneHost.tsx", sites: 1, ...MAP },
  { file: "client/features/lights/LightPane.tsx", sites: 11, ...MAP },
  { file: "client/features/lights/LightPaneHost.tsx", sites: 2, ...MAP },
  { file: "client/features/mapexport/MapExport.tsx", sites: 9, ...MAP },
  { file: "client/features/mapexport/UvttExport.tsx", sites: 4, ...MAP },
  { file: "client/features/mapexport/made.tsx", sites: 2, ...MAP },
  { file: "client/features/mapexport/rows.tsx", sites: 6, ...MAP },
  { file: "client/features/phases/PhaseMenu.tsx", sites: 1, ...MAP },
  { file: "client/features/phases/PhasesSection.tsx", sites: 14, ...MAP },
  { file: "client/features/scenes/ArrivalNotice.tsx", sites: 4, ...MAP },
  { file: "client/features/scenes/BlackMapNotice.tsx", sites: 7, ...MAP },
  { file: "client/features/scenes/FrameView.tsx", sites: 4, ...MAP },
  { file: "client/features/scenes/SceneDelete.tsx", sites: 1, ...MAP },
  { file: "client/features/scenes/SceneList.tsx", sites: 14, ...MAP },
  { file: "client/features/scenes/SceneMenu.tsx", sites: 19, ...MAP },
  { file: "client/features/scenes/SceneSheet.tsx", sites: 1, ...MAP },
  { file: "client/features/uvtt/FloorsImportDialog.tsx", sites: 7, ...MAP },
  { file: "client/features/uvtt/ImportDialog.tsx", sites: 14, ...MAP },
  { file: "client/features/uvtt/UvttImport.tsx", sites: 5, ...MAP },
  { file: "client/features/vision/CopySettings.tsx", sites: 7, ...MAP },
  { file: "client/features/vision/LightChip.tsx", sites: 8, ...MAP },
  { file: "client/features/vision/PartySightToggle.tsx", sites: 1, ...MAP },
  { file: "client/features/vision/PlayersSee.tsx", sites: 4, ...MAP },
  { file: "client/features/vision/TokenSight.tsx", sites: 4, ...MAP },
  { file: "client/features/vision/UvttLightChoice.tsx", sites: 1, ...MAP },
  { file: "client/features/vision/VisionSettings.tsx", sites: 18, ...MAP },
  // Floors on a floored scene
  { file: "client/features/floors/ClimbButton.tsx", sites: 1, ...FLOORS },
  { file: "client/features/floors/FloorButton.tsx", sites: 7, ...FLOORS },
  { file: "client/features/floors/FloorsMenu.tsx", sites: 4, ...FLOORS },
  { file: "client/features/floors/ViewingNotice.tsx", sites: 2, ...FLOORS },
  // Tokens
  { file: "client/features/attach/AttachButton.tsx", sites: 10, ...TOKENS },
  { file: "client/features/attach/BarParts.tsx", sites: 4, ...TOKENS },
  { file: "client/features/attach/SteerControl.tsx", sites: 1, ...TOKENS },
  { file: "client/features/measure/RangeRingsSection.tsx", sites: 5, ...TOKENS },
  { file: "client/features/movement/GroundNotice.tsx", sites: 1, ...TOKENS },
  { file: "client/features/movement/SceneSetting.tsx", sites: 1, ...TOKENS },
  { file: "client/features/movement/StopNote.tsx", sites: 3, ...TOKENS },
  { file: "client/features/pcstats/PcStatsView.tsx", sites: 7, ...TOKENS },
  { file: "client/features/pcstats/ShapePicker.tsx", sites: 17, ...TOKENS },
  { file: "client/features/select/SelectOptions.tsx", sites: 3, ...TOKENS },
  { file: "client/features/tokens/AltImages.tsx", sites: 7, ...TOKENS },
  { file: "client/features/tokens/AwayRow.tsx", sites: 2, ...TOKENS },
  { file: "client/features/tokens/LeaveRow.tsx", sites: 2, ...TOKENS },
  { file: "client/features/tokens/MonsterParts.tsx", sites: 11, ...TOKENS },
  { file: "client/features/tokens/PanelFold.tsx", sites: 1, ...TOKENS },
  { file: "client/features/tokens/CreatureHeader.tsx", sites: 6, ...TOKENS },
  { file: "client/features/tokens/EffectsSection.tsx", sites: 35, ...TOKENS },
  { file: "client/features/tokens/GroupHpEntry.tsx", sites: 1, ...TOKENS },
  { file: "client/features/tokens/GroupMoreSheet.tsx", sites: 15, ...TOKENS },
  { file: "client/features/tokens/HpSection.tsx", sites: 38, ...TOKENS },
  { file: "client/features/tokens/MaxHpChoice.tsx", sites: 4, ...TOKENS },
  { file: "client/features/tokens/MoveToFloor.tsx", sites: 1, ...TOKENS },
  { file: "client/features/tokens/QuickBand.tsx", sites: 2, ...TOKENS },
  { file: "client/features/tokens/QuickNumbers.tsx", sites: 8, ...TOKENS },
  { file: "client/features/tokens/Revive.tsx", sites: 1, ...TOKENS },
  { file: "client/features/tokens/SaveEndsFields.tsx", sites: 4, ...TOKENS },
  { file: "client/features/tokens/SheetDialog.tsx", sites: 1, ...TOKENS },
  { file: "client/features/tokens/SheetLink.tsx", sites: 1, ...TOKENS },
  { file: "client/features/tokens/StatBlockSection.tsx", sites: 15, ...TOKENS },
  { file: "client/features/tokens/StatSummary.tsx", sites: 8, ...TOKENS },
  { file: "client/features/tokens/StatsSection.tsx", sites: 15, ...TOKENS },
  { file: "client/features/tokens/TokenNotes.tsx", sites: 3, ...TOKENS },
  { file: "client/features/tokens/placeTool.tsx", sites: 8, ...TOKENS },
  { file: "client/features/placing/PlaceMarker.tsx", sites: 2, ...TOKENS },
  { file: "client/features/placing/PlaceRow.tsx", sites: 2, ...TOKENS },
  // Import and re-sync review
  { file: "client/features/pcstats/SyncReview.tsx", sites: 19, ...DDB_REVIEW },
  // Characters, Monsters, Library and Scenes
  { file: "client/features/images/CreditLine.tsx", sites: 2, ...CHARACTERS_CORE },
  { file: "client/features/images/CropEditor.tsx", sites: 5, ...CHARACTERS_CORE },
  { file: "client/features/images/IconsTab.tsx", sites: 8, ...CHARACTERS_CORE },
  { file: "client/features/images/ImagePicker.tsx", sites: 21, ...CHARACTERS_CORE },
  { file: "client/features/images/PasteImage.tsx", sites: 4, ...CHARACTERS_CORE },
  { file: "client/features/monsters/AbilityGrid.tsx", sites: 3, ...CHARACTERS_CORE },
  { file: "client/features/monsters/EditorHost.tsx", sites: 1, ...CHARACTERS_CORE },
  { file: "client/features/monsters/MonsterEditor.tsx", sites: 62, ...CHARACTERS_CORE },
  { file: "client/features/monsters/MonsterList.tsx", sites: 3, ...CHARACTERS_CORE },
  { file: "client/features/monsters/MonsterPicker.tsx", sites: 14, ...CHARACTERS_CORE },
  { file: "client/features/monsters/SrdLoadFailed.tsx", sites: 3, ...CHARACTERS_CORE },
  { file: "client/features/monsters/StatBlockView.tsx", sites: 4, ...CHARACTERS_CORE },
  { file: "client/features/party/PartyBar.tsx", sites: 10, ...CHARACTERS_CORE },
  { file: "client/features/party/PartyDock.tsx", sites: 1, ...CHARACTERS_CORE },
  { file: "client/features/party/PartyPanel.tsx", sites: 1, ...CHARACTERS_CORE },
  { file: "client/features/starter/StarterBrowser.tsx", sites: 9, ...CHARACTERS_CORE },
  { file: "client/features/starter/StarterDialog.tsx", sites: 3, ...CHARACTERS_CORE },
  { file: "client/features/tokens/MonsterFilters.tsx", sites: 30, ...CHARACTERS_CORE },
  { file: "client/features/tokens/MonstersPanel.tsx", sites: 20, ...CHARACTERS_CORE },
  { file: "client/panels/LibraryPanel.tsx", sites: 3, ...CHARACTERS_CORE },
  { file: "client/panels/ScenesPanel.tsx", sites: 4, ...CHARACTERS_CORE },
  // Dice and roll requests
  { file: "client/features/dice/AbilityMenu.tsx", sites: 2, ...DICE_CORE },
  { file: "client/features/dice/ApplyTo.tsx", sites: 5, ...DICE_CORE },
  { file: "client/features/dice/BonusPopover.tsx", sites: 3, ...DICE_CORE },
  { file: "client/features/dice/OptionFold.tsx", sites: 1, ...DICE_CORE },
  { file: "client/features/dice/RecentRolls.tsx", sites: 6, ...DICE_CORE },
  { file: "client/features/dice/RollGroup.tsx", sites: 1, ...DICE_CORE },
  { file: "client/features/dice/RollModeMenu.tsx", sites: 2, ...DICE_CORE },
  { file: "client/features/dice/Roller.tsx", sites: 11, ...DICE_CORE },
  { file: "client/features/dice/cast/CastCard.tsx", sites: 5, ...DICE_CORE },
  { file: "client/features/dice/groupSave/GroupOptions.tsx", sites: 17, ...DICE_CORE },
  { file: "client/features/dice/groupSave/ReplaceConfirm.tsx", sites: 2, ...DICE_CORE },
  { file: "client/features/dice/useAbilityMenu.tsx", sites: 2, ...DICE_CORE },
  { file: "client/features/dice/useRollModeMenu.tsx", sites: 1, ...DICE_CORE },
  { file: "client/features/rolls/AskRow.tsx", sites: 2, ...DICE_CORE },
  { file: "client/features/rolls/DmDesk.tsx", sites: 17, ...DICE_CORE },
  { file: "client/features/rolls/PickGrid.tsx", sites: 1, ...DICE_CORE },
  { file: "client/features/rolls/PlayerRolls.tsx", sites: 24, ...DICE_CORE },
  { file: "client/features/rolls/RecentDcs.tsx", sites: 1, ...DICE_CORE },
  { file: "client/features/rolls/RequestSheet.tsx", sites: 21, ...DICE_CORE },
  { file: "client/features/rolls/RollAlerts.tsx", sites: 2, ...DICE_CORE },
  { file: "client/features/rolls/parts.tsx", sites: 1, ...DICE_CORE },
  // Initiative and turns
  { file: "client/features/combat/DeathSaveCard.tsx", sites: 1, ...INITIATIVE },
  { file: "client/features/combat/RegenerationCard.tsx", sites: 1, ...INITIATIVE },
  { file: "client/features/encounter/AutoInitiative.tsx", sites: 8, ...INITIATIVE },
  { file: "client/features/encounter/CardRoll.tsx", sites: 5, ...INITIATIVE },
  { file: "client/features/encounter/HpLog.tsx", sites: 4, ...INITIATIVE },
  { file: "client/features/encounter/ConcentrationCard.tsx", sites: 3, ...INITIATIVE },
  { file: "client/features/encounter/FightAlerts.tsx", sites: 13, ...INITIATIVE },
  { file: "client/features/encounter/InitiativeStrip.tsx", sites: 11, ...INITIATIVE },
  { file: "client/features/encounter/ReactionSection.tsx", sites: 5, ...INITIATIVE },
  { file: "client/features/encounter/ReadyControls.tsx", sites: 6, ...INITIATIVE },
  { file: "client/features/encounter/RechargeCard.tsx", sites: 1, ...INITIATIVE },
  { file: "client/features/encounter/SaveEndsCard.tsx", sites: 5, ...INITIATIVE },
  { file: "client/features/encounter/ValueEntry.tsx", sites: 5, ...INITIATIVE },
  { file: "client/features/encounter/parts.tsx", sites: 2, ...INITIATIVE },
  // Prompts and choices inside an action
  { file: "client/features/builder/ForgetQuestion.tsx", sites: 4, ...PROMPT },
  { file: "client/features/traps/FallCard.tsx", sites: 6, ...PROMPT },
  { file: "client/features/traps/TrapCard.tsx", sites: 6, ...PROMPT },
  { file: "client/features/traps/TrapSaveStart.tsx", sites: 1, ...PROMPT },
  // Log and handouts
  { file: "client/features/handouts/HandoutLists.tsx", sites: 2, ...LOG },
  { file: "client/features/handouts/HandoutPopup.tsx", sites: 4, ...LOG },
  { file: "client/features/handouts/HandoutViewer.tsx", sites: 9, ...LOG },
  { file: "client/features/handouts/HandoutsSection.tsx", sites: 18, ...LOG },
  { file: "client/features/handouts/pdf/JobBlock.tsx", sites: 19, ...LOG },
  { file: "client/features/log/ExportLog.tsx", sites: 9, ...LOG },
  // Joining and members
  { file: "client/features/dm/Access.tsx", sites: 39, ...MEMBERS },
  { file: "client/features/dm/JoinRequests.tsx", sites: 8, ...MEMBERS },
  { file: "client/features/dm/PlayerLinkShare.tsx", sites: 3, ...MEMBERS },
  { file: "client/features/dm/PlayerPreview.tsx", sites: 12, ...MEMBERS },
  { file: "client/features/dm/PreviewWait.tsx", sites: 1, ...MEMBERS },
  { file: "client/features/dm/ViewControls.tsx", sites: 13, ...MEMBERS },
  { file: "client/features/dm/viewAs.tsx", sites: 1, ...MEMBERS },
  { file: "client/features/xcard/XCardButton.tsx", sites: 4, ...MEMBERS },
  { file: "client/features/xcard/XCardHost.tsx", sites: 5, ...MEMBERS },
  { file: "client/pages/AskToJoin.tsx", sites: 9, ...MEMBERS },
  { file: "client/pages/Claim.tsx", sites: 8, ...MEMBERS },
  { file: "client/pages/DmLinkEntry.tsx", sites: 3, ...MEMBERS },
  // Search, Menu, This device, guide and About
  { file: "client/features/about/TokenIconsCredit.tsx", sites: 4, ...CHROME },
  { file: "client/features/edits/NoteField.tsx", sites: 3, ...KEPT_WRITING },
  { file: "client/features/edits/Unsaved.tsx", sites: 3, ...KEPT_WRITING },
  { file: "client/features/edits/Versions.tsx", sites: 12, ...KEPT_WRITING },
  { file: "client/features/device/ShortcutSheet.tsx", sites: 9, ...CHROME },
  { file: "client/features/guide/DocsFrame.tsx", sites: 2, ...CHROME },
  { file: "client/features/guide/GuideContents.tsx", sites: 10, ...CHROME },
  { file: "client/features/guide/GuideDocument.tsx", sites: 16, ...CHROME },
  { file: "client/features/guide/GuideLink.tsx", sites: 6, ...CHROME },
  { file: "client/features/modules/FeaturesPage.tsx", sites: 9, ...CHROME },
  { file: "client/features/modules/Gate.tsx", sites: 1, ...CHROME },
  { file: "client/features/search/SearchSheet.tsx", sites: 17, ...CHROME },
  { file: "client/pages/DmGuide.tsx", sites: 10, ...CHROME },
  { file: "client/pages/Docs.tsx", sites: 2, ...CHROME },
  { file: "client/pages/StartGuide.tsx", sites: 3, ...CHROME },
  { file: "client/panels/AboutPanel.tsx", sites: 12, ...CHROME },
  { file: "client/panels/SetupHistory.tsx", sites: 9, ...CHROME },
  // Room settings
  { file: "client/features/settings/ExportSection.tsx", sites: 2, ...SETTINGS },
  { file: "client/features/settings/ImportRoomCard.tsx", sites: 9, ...SETTINGS },
  { file: "client/panels/SettingsPanel.tsx", sites: 19, ...SETTINGS },
  // The room's frame
  { file: "client/pages/LiveRoom.tsx", sites: 3, ...SHELL },
  { file: "client/pages/PanelEdge.tsx", sites: 1, ...SHELL },
  { file: "client/pages/QuietLoadNotice.tsx", sites: 2, ...SHELL },
  { file: "client/features/announce/LifeNotice.tsx", sites: 2, ...SHELL },
  { file: "client/features/nextStep/NextStepNotice.tsx", sites: 6, ...SHELL },
  { file: "client/pages/RoomDock.tsx", sites: 8, ...SHELL },
  { file: "client/pages/RoomRoute.tsx", sites: 8, ...SHELL },
  { file: "client/pages/SplitBar.tsx", sites: 5, ...SHELL },
  { file: "client/pages/ToastParts.tsx", sites: 9, ...SHELL },
  { file: "client/pages/UpdateNotice.tsx", sites: 2, ...SHELL },
  { file: "client/panels/Panels.tsx", sites: 3, ...SHELL },
  // Table display
  { file: "client/features/display/DisplayPages.tsx", sites: 10, ...DISPLAY },
  { file: "client/features/display/DisplayRoom.tsx", sites: 32, ...DISPLAY },
  { file: "client/features/display/HandoutFrame.tsx", sites: 4, ...DISPLAY },
  { file: "client/features/display/TvButton.tsx", sites: 1, ...DISPLAY },
  { file: "client/features/display/TvMenu.tsx", sites: 8, ...DISPLAY },
  { file: "client/features/display/HomeCard.tsx", sites: 2, ...DISPLAY },
];
