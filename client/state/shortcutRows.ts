import { isoOffered } from "../features/view/choice.ts";

// ------------------------------------------------------------ the rest of the sheet

/*
 * The sheet holds keys, and keys or a mouse button other than the left
 * one with a click, a drag or the wheel (the project owner, 2026-10-16). A
 * plain click, tap, drag or pinch is described with its feature in
 * FEATURES.md instead. Every change to a key or a key-plus-pointer
 * combination updates SHORTCUTS (shortcuts.ts) or BEHAVIORS here, and FEATURES.md's
 * Shortcuts tables, in the same change. A key that works only inside one
 * surface, such as a dialog or the handout viewer, goes in that surface's
 * section. shortcuts.test.ts fails when FEATURES.md and these tables
 * disagree.
 */

/**
 * Where a row applies: keys on a keyboard that SHORTCUTS does not hold
 * (Escape, or the keys inside one surface), a key or a button with the
 * mouse, or Android's Back button.
 */
export type BehaviorDevice = "keys" | "mouse" | "android" | "pointer";

/** The surfaces whose own keys get a section of the sheet, in the sheet's order. */
export const SURFACES = [
  "Search",
  "Toolbar",
  "Tool options",
  "Placing",
  "Side panel tabs",
  "Side panel width",
  "Two panels",
  "Outliner",
  "Handout viewer",
  "Token window",
  "Initiative",
  "Music",
  "Dice",
  "Roll requests",
  "Token and character fields",
  "Label, pin and light panes",
  "Doors",
  "Dialogs",
  "Images",
  "3D model preview",
  "Setup history",
] as const;

export type Surface = (typeof SURFACES)[number];

/**
 * One row the sheet lists beside SHORTCUTS. Only the words live here. The
 * behavior itself lives in the code each row cites, which is what to read
 * again when either changes.
 */
export type Behavior = {
  id: string;
  /** What you do, as the sheet and FEATURES.md write it: "Shift or Ctrl+click a token (Cmd on a Mac)". */
  input: string;
  /** What it does. */
  does: string;
  roles: readonly ("dm" | "player")[];
  /** Any condition beyond the role, in lowercase, as FEATURES.md writes it after the role: "with the Select tool". */
  when?: string;
  device: BehaviorDevice;
  /** A screen reader gesture: its words say tap whatever the pointer, so the sheet keeps them. */
  touch?: true;
  /** The surface it works in, which names its section. Left out, the map or the whole room. */
  surface?: Surface;
};

const EVERYONE = ["dm", "player"] as const;
const DM = ["dm"] as const;
const PLAYER = ["player"] as const;

/**
 * The isometric view's row beside its keys (docs/design/design-v1-isometric-view.md
 * 6.2: the standees' tap, in canvas/Stage.tsx and state/selection.ts), in
 * the table only once Isometric is offered, as VIEW_SHORTCUTS are.
 */
export const VIEW_BEHAVIORS: readonly Behavior[] = [{ id: "tapAgain", input: "Tap a standee again", does: "Pick the one behind it, in isometric", roles: EVERYONE, device: "pointer" }];

/** Every row beside the keys, in the order the sheet lists them. */
export const BEHAVIORS: readonly Behavior[] = [
  // The whole room: components/Tooltip.tsx, which takes the key first for a name focus shows, then components/Popover.tsx, then lib/escape.ts, pages/RoomChrome.tsx useEscape, state/selection.ts dismissal and barDismiss. The bar's open Conditions take it before the room does (canvas/TokenActionBar.tsx QuickConditions).
  {
    id: "escape",
    input: "Escape",
    does: "Put away the name that keyboard focus shows beside a button first. Then close a field's open step, such as an amount. The question under a raised Max HP is such a step wherever focus is, except in a text field. Then close an open pop-up, dialog or a sheet over the whole screen, then a panel's sheet unless you are typing in it, then a map pane, then stop placing (Add token and a waiting pin go back to Select). In a field, leave it: a change that saves on leaving is thrown away, and an amount not yet applied, such as HP change, stays typed. Then close the token's action bar, else let go of the selection and end Multi-select. With focus in the bar's Conditions, close them first, back on their button. While the token's panel shows one token, the bar closes and keeps it. While the panel is open, a group whose bar is hidden stays until Done. A stopped walk's note closes with the first Escape no other layer used, or with the one that lets go of the selection. In View as the party, the TV or a player, Escape leaves the preview, after it closes the TV's open menu",
    roles: EVERYONE,
    device: "keys",
  },
  // canvas/Stage.tsx, which takes the key before all of those while a drag is under way.
  { id: "tokenDragEscape", input: "Escape", does: "Put a dragged token back where it was, with all that moves with it", roles: EVERYONE, when: "while you drag it", device: "keys" },
  { id: "toolDragEscape", input: "Escape", does: "Take back what you drag or draw with a tool, such as a ruler, an area, a drawing, a pin or a fog stroke", roles: EVERYONE, when: "while you drag", device: "keys" },
  // lib/backClose.ts. Only Android has the button.
  { id: "back", input: "Back button", does: "Put away a question that waits for an answer first, such as whether to delete a token. Then close what opened last, such as a pop-up, a sheet, a dialog, a handout or the action bar", roles: EVERYONE, device: "android" },
  // A paste no image entry took: features/images/pasteRouter.ts, and the offer in features/images/RoomPaste.tsx. The app hears the paste, never the key, so it is not rebound.
  {
    id: "roomPaste",
    input: "Ctrl+V (Cmd+V on a Mac)",
    does: "Use a copied image as a new scene, the selected token's picture, a stamp or a handout",
    roles: DM,
    when: "with nothing open that takes it",
    device: "keys",
  },

  // The map with a key or another button: canvas/Stage.tsx, canvas/TokenNode.tsx, state/selection.ts addsToSelection.
  {
    id: "selectAdd",
    input: "Shift or Ctrl+click a token (Cmd on a Mac)",
    does: "Add it to the selection, or take it out, as Multi-select does",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "mouse",
  },
  {
    id: "box",
    input: "Shift or Ctrl+drag on empty map (Cmd on a Mac)",
    does: "Draw a box that adds the tokens in it to the selection",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "mouse",
  },
  // Stage.tsx interaction.menu, which no tool takes over.
  {
    id: "selectMenu",
    input: "Right-click a token",
    does: "Select it alone, whatever the tool. With the Select tool its action bar opens too",
    roles: EVERYONE,
    when: "with Multi-select off",
    device: "mouse",
  },
  // Snap off for a drag (docs/design/design-v1-snap-off.md 4): canvas/Stage.tsx reads Alt on every pointer move and at the drop, features/movement/free.ts.
  {
    id: "altDrag",
    input: "Alt+drag a token (Option on a Mac)",
    does: "Place it between squares, where you drop it",
    roles: EVERYONE,
    when: "on a square scene, on a token you may move",
    device: "mouse",
  },
  { id: "buttonPan", input: "Drag with the right or middle button", does: "Move the map", roles: EVERYONE, when: "with any tool", device: "mouse" },
  // pages/mapFocus.ts spaceMovesMap.
  { id: "spacePan", input: "Space+drag", does: "Move the map", roles: EVERYONE, when: "with any tool, while nothing has focus, or the map, the room's name or an alert card does", device: "mouse" },
  // lib/camera.ts wheelZoomFactor: a trackpad's pinch arrives as the wheel with Ctrl.
  {
    id: "ctrlWheel",
    input: "Ctrl+wheel, or a pinch on a trackpad",
    does: "Zoom in or out at the pointer, faster than the wheel alone",
    roles: EVERYONE,
    when: "with any tool",
    device: "mouse",
  },
  // features/handouts/HandoutViewer.tsx's own wheel listener, which also keeps the browser from zooming the page. A surface lists only keys, so this row is the room's.
  {
    id: "viewerCtrlWheel",
    input: "Ctrl+wheel, or a pinch on a trackpad",
    does: "Zoom the picture or the pages in or out at the pointer, down to a whole page",
    roles: EVERYONE,
    when: "in the handout viewer",
    device: "mouse",
  },

  // Dragging attached tokens, with a mouse or a finger alike (docs/design/design-v1-attach.md 4.2 and 4.6): canvas/Stage.tsx and features/attach/groups.ts dragLead, dragNamed.
  {
    id: "dragHolder",
    input: "Drag a token that carries others",
    does: "Move it with what it carries, and what those carry. A press in its middle takes it, even on a small token it carries or one that token carries",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "pointer",
  },
  {
    id: "dragRider",
    input: "Drag the rider of a controlled mount",
    does: "Move the mount, the rider riding. So does a drag of a rider that covers its whole mount",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "pointer",
  },
  {
    id: "dragCarried",
    input: "Drag any other carried token",
    does: "Move it alone, from nearer its holder's edge than its middle. Dropped on its holder, or within 5 ft of the creature dragging it, it stays attached, and anywhere else it comes loose",
    roles: EVERYONE,
    when: "with the Select tool",
    device: "pointer",
  },
  // The token bar's one-drag toggle (docs/design/design-v1-snap-off.md 4): canvas/TokenActionBar.tsx and the placeFreelySlot in state/store.ts.
  { id: "placeFreely", input: "Place freely once, then drag the token", does: "The same, for one drag", roles: EVERYONE, when: "from the token's bar, on a square scene", device: "pointer" },
  ...(isoOffered ? VIEW_BEHAVIORS : []),

  // A roll button's one-roll options (docs/design/design-v1-roll-mode-menu.md 3): features/dice/useRollModeMenu.tsx and rollPress.ts. The keys are each surface's own, below.
  {
    id: "rollOptionsRight",
    input: "Right-click a roll button",
    does: "Open its one-roll options, such as Advantage or Secret, without rolling. Right-click it again to close them",
    roles: EVERYONE,
    device: "mouse",
  },
  // The side panel's edge (docs/design/design-v1-panel-size.md 4.1): pages/PanelEdge.tsx and pages/panelWidth.ts resetWrite.
  { id: "panelEdgeDouble", input: "Double-click the side panel's edge", does: "Put it back to its default width", roles: EVERYONE, device: "mouse" },
  { id: "rollOptionsHold", input: "Touch and hold a roll button", does: "Open its one-roll options after half a second, without rolling. Tap a choice to roll once that way", roles: EVERYONE, device: "pointer" },
  { id: "rollOptionsReader", input: "Double-tap and hold a roll button with a screen reader", does: "Open its one-roll options. A plain double-tap still rolls", roles: EVERYONE, device: "pointer", touch: true },
  // A stat block's ability boxes and the rolls they open (docs/design/design-v1-stat-block-rolls.md 3.3 and 5.1): features/dice/useAbilityMenu.tsx. Their keys are under Token and character fields.
  {
    id: "abilityBoxOpen",
    input: "Tap, hold or right-click an ability box in a stat block",
    does: "Open its rolls: the check, the save, its skills, and Initiative under Dexterity. Tap one to roll it",
    roles: EVERYONE,
    when: "where you may roll for the creature",
    device: "pointer",
  },
  {
    id: "abilityRollHold",
    input: "Touch and hold or right-click a roll in an ability's rolls",
    does: "Show its one-roll options in their place, without rolling",
    roles: EVERYONE,
    when: "in an ability's rolls",
    device: "pointer",
  },
  // Generated dungeons' room edits and Add a wing (docs/design: dungeon generator phase 3, 4.1 and 3.1): dungeon/Preview.tsx and builder/wingGhost.ts ghostRoomAt for a room, builder/wingPick.ts withWingMode for the area and the join.
  { id: "roomEdits", input: "Tap a room in the preview or the wing's ghost", does: "Open its edits", roles: DM, when: "in Generate a dungeon, or in Add a wing with Edit rooms on", device: "pointer" },
  { id: "wingArea", input: "Drag in Add a wing", does: "Set the wing's area", roles: DM, when: "in the Map builder", device: "pointer" },
  { id: "wingJoin", input: "Tap a wall in Add a wing", does: "Set where the wing joins", roles: DM, when: "in the Map builder", device: "pointer" },
  { id: "linkMove", input: "Drag an end of stairs, a ladder or an opening", does: "Move that floor's end, or both ends of an opening", roles: DM, when: "in Between floors, in the Map builder", device: "pointer" },
  { id: "linkResize", input: "Drag the handle at an open end's corner", does: "Resize the pair", roles: DM, when: "in Between floors, in the Map builder", device: "pointer" },
  // The fight's cards have no surface of their own: features/encounter/CardRoll.tsx for concentration, save-ends and death-save cards.
  {
    id: "cardRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a fight card's focused Roll",
    device: "keys",
  },
  { id: "cardRollOptionsKeys", input: "Up, Down, Home, End", does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on", roles: EVERYONE, when: "in a fight card's roll options", device: "keys" },

  // The toolbar: state/shortcuts.ts toolShortcut, components/Menu.tsx in Setup and the tool menu (pages/RoomToolbar.tsx Toolbar).
  // Keys are drawn whole on one line in the sheet, so a row's key stays short and its condition goes in `when`.
  {
    id: "toolKeyShow",
    input: "The tool's key",
    does: "Show its hidden options and go to its next main choice, such as Area's next shape. With Shift on a letter key, the one before. It never hides them",
    roles: EVERYONE,
    when: "for the tool in use",
    device: "keys",
    surface: "Toolbar",
  },
  {
    id: "toolMenuKeys",
    input: "Arrow keys, Home, End",
    does: "Move to a tool, as a letter does to one whose name starts with it. Enter or Space picks it, or on the tool in use hides or shows its options. Escape closes the menu, and Tab closes it and moves on",
    roles: EVERYONE,
    when: "in Setup or the tool menu",
    device: "keys",
    surface: "Toolbar",
  },
  {
    id: "toolPairMenuKeys",
    input: "Down or Up",
    does: "Open every tool, with focus on the tool in use",
    roles: EVERYONE,
    when: "on the tool beside Select, where only two tools show",
    device: "keys",
    surface: "Toolbar",
  },

  // A tool's options row and its pop-ups: components/Popover.tsx, features/measure/controls.tsx ValueChip and PickCloses.
  {
    id: "optionsOpenKey",
    input: "Enter, Space",
    does: "Open its pop-up with the keyboard in it",
    roles: EVERYONE,
    when: "on a button that shows a value, or on More options",
    device: "keys",
    surface: "Tool options",
  },
  {
    id: "optionsChoiceKeys",
    input: "Arrow keys",
    does: "Change the choice and keep the pop-up open. Enter or Space picks it and closes the pop-up",
    roles: EVERYONE,
    when: "in a pop-up's choice",
    device: "keys",
    surface: "Tool options",
  },

  // The placement marker: features/placing/PlaceMarker.tsx, and the nudge row above while its focus is elsewhere.
  {
    id: "placingArrows",
    input: "Arrow keys",
    does: "Move the marker one square, or one hex on a hex scene, 5 with Shift. Hold to keep moving. The first press shows it in the middle of the map in view",
    roles: DM,
    when: "while Add token or the Pin tool places something",
    device: "keys",
    surface: "Placing",
  },
  { id: "placingEnter", input: "Enter", does: "Place what the marker shows, there", roles: DM, when: "with the marker focused", device: "keys", surface: "Placing" },

  // The side panel's tabs and More's list: pages/SideTabs.tsx, pages/tabFit.ts, components/Menu.tsx and menuKeys.ts, components/Popover.tsx, lib/a11y.ts tabKeyIndex.
  {
    id: "tabsSide",
    input: "Left, Right",
    does: "Switch to the tab beside it, wrapping around at the ends. On More, or on the panel open below, stop there and switch nothing",
    roles: EVERYONE,
    device: "keys",
    surface: "Side panel tabs",
  },
  { id: "tabsEnds", input: "Home, End", does: "Go to the first tab, or to More, the last, switching as Left and Right do", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  { id: "tabsMoreKeys", input: "Enter, Space, Down, Up on More", does: "Open the list, at the open panel or the first, or with Up the last", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  { id: "tabsListMove", input: "Up, Down, Home, End in the list", does: "Move through it, wrapping around at the ends", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  { id: "tabsListType", input: "Letters in the list", does: "Go to the next panel whose name starts with them", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },
  {
    id: "tabsListPick",
    input: "Enter, Space in the list",
    does: "Open the panel, or turn Two panels on or off, and close the list. More then shows the panel's name",
    roles: EVERYONE,
    device: "keys",
    surface: "Side panel tabs",
  },
  {
    id: "tabsListLeave",
    input: "Tab, Shift+Tab in the list",
    does: "Close it. Tab goes on to the next control, Shift+Tab back to More",
    roles: EVERYONE,
    device: "keys",
    surface: "Side panel tabs",
  },
  { id: "tabsListEscape", input: "Escape in the list", does: "Close it, back to More", roles: EVERYONE, device: "keys", surface: "Side panel tabs" },

  // The side panel's width from its edge: pages/PanelEdge.tsx, pages/panelWidth.ts edgeKey, keyWrite and resetWrite.
  { id: "panelEdgeKeys", input: "Left, Right", does: "Widen or narrow the side panel 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its edge focused", device: "keys", surface: "Side panel width" },
  { id: "panelEdgeEnds", input: "Home, End", does: "Make it its default width, or its widest", roles: EVERYONE, when: "with its edge focused", device: "keys", surface: "Side panel width" },
  { id: "panelEdgeEscape", input: "Escape", does: "Put the edge back where it was", roles: EVERYONE, when: "while you drag it", device: "keys", surface: "Side panel width" },

  // Two panels in the side panel: pages/SplitBar.tsx, pages/splitPanes.ts gripStep, components/Menu.tsx and menuKeys.ts for its list.
  { id: "splitGripKeys", input: "Up, Down", does: "Move the bar 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its grip focused", device: "keys", surface: "Two panels" },
  { id: "splitDragEscape", input: "Escape", does: "Put the bar back where it was", roles: EVERYONE, when: "while you drag it", device: "keys", surface: "Two panels" },
  {
    id: "splitNameKeys",
    input: "Enter, Space, Down, Up on the bottom panel's name",
    does: "Open its list of panels, at the one open or the first, or with Up the last. The list takes More's list keys",
    roles: EVERYONE,
    device: "keys",
    surface: "Two panels",
  },

  // The outliner's tree: features/outliner/OutlinerPanel.tsx WindowedList and treeTarget. The arrows are the tree's own, so no token moves (NAVIGATES).
  { id: "outlinerMove", input: "Up, Down, Home, End", does: "Move to the line above or below, or to the first or last line", roles: EVERYONE, device: "keys", surface: "Outliner" },
  { id: "outlinerRight", input: "Right", does: "Open a folded group, or from an open group go to its first line", roles: EVERYONE, device: "keys", surface: "Outliner" },
  { id: "outlinerLeft", input: "Left", does: "Go from a line to its group, or fold an open group", roles: EVERYONE, device: "keys", surface: "Outliner" },
  { id: "outlinerPick", input: "Enter, Space", does: "Fold or open a group, or show a line's item on the map and pick it", roles: EVERYONE, device: "keys", surface: "Outliner" },

  // The handout viewer: features/handouts/HandoutViewer.tsx, zoom.ts viewerKey.
  { id: "viewerZoom", input: "+, -", does: "Zoom in, zoom out", roles: EVERYONE, device: "keys", surface: "Handout viewer" },
  { id: "viewerReset", input: "0", does: "Reset the zoom", roles: EVERYONE, device: "keys", surface: "Handout viewer" },
  {
    id: "viewerArrows",
    input: "Arrow keys",
    does: "Move the zoomed picture, or a handout's pages",
    roles: EVERYONE,
    when: "while it is larger than the viewer",
    device: "keys",
    surface: "Handout viewer",
  },
  {
    id: "viewerScreen",
    input: "Page Down, Page Up",
    does: "Scroll down or up about a screen",
    roles: EVERYONE,
    when: "on a handout of pages taller than the viewer",
    device: "keys",
    surface: "Handout viewer",
  },
  {
    id: "viewerSpace",
    input: "Space, Shift+Space",
    does: "Scroll down or up about a screen, as Page Down and Page Up do",
    roles: EVERYONE,
    when: "on a handout of pages taller than the viewer, with focus on the viewer rather than a button",
    device: "keys",
    surface: "Handout viewer",
  },
  {
    id: "viewerEnds",
    input: "Home, End",
    does: "Go to the top of the first page or the end of the last",
    roles: EVERYONE,
    when: "on a handout of pages taller than the viewer",
    device: "keys",
    surface: "Handout viewer",
  },

  // The token window, the action bar where it docks: canvas/BarFrame.tsx BarFrame.
  { id: "barEscape", input: "Escape", does: "Put it back where it was", roles: EVERYONE, when: "while you drag its header or resize it", device: "keys", surface: "Token window" },
  { id: "windowMoveKeys", input: "Arrow keys", does: "Move it 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its grip focused", device: "keys", surface: "Token window" },
  { id: "windowResizeKeys", input: "Arrow keys", does: "Resize it 8 px, or 64 px with Shift", roles: EVERYONE, when: "with its corner handle focused, on a computer", device: "keys", surface: "Token window" },

  // The initiative tracker: features/encounter/Row.tsx, ValueEntry.tsx.
  { id: "initEnter", input: "Enter", does: "Save the Initiative you typed", roles: EVERYONE, when: "in a row's Initiative box", device: "keys", surface: "Initiative" },
  { id: "initEscape", input: "Escape", does: "Drop the Initiative you typed and go back to its box", roles: EVERYONE, when: "in a row's Initiative box", device: "keys", surface: "Initiative" },
  {
    id: "initSeveral",
    input: "Enter",
    does: "Go to the next box, and save after the last",
    roles: DM,
    when: "while typing several values",
    device: "keys",
    surface: "Initiative",
  },
  // A roll's one-roll options in the tracker: features/encounter/Row.tsx and AutoInitiative.tsx.
  {
    id: "initRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a focused Roll or Auto Initiative",
    device: "keys",
    surface: "Initiative",
  },
  {
    id: "initRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Initiative",
  },

  // The track handles in Up next (the Sound panel) and the playlist maker's pop-up: features/sound/music/UpNext.tsx, Maker.tsx and parts.tsx (docs/design/design-v1-music-player.md 4.3, 5).
  { id: "musicMove", input: "Up, Down", does: "Move the track one place", roles: DM, when: "on a track's handle in Up next or the playlist maker", device: "keys", surface: "Music" },
  { id: "musicEnds", input: "Home, End", does: "Move the track to the first or the last place", roles: DM, when: "on a track's handle in Up next or the playlist maker", device: "keys", surface: "Music" },
  { id: "musicDragEscape", input: "Escape", does: "Put the track back", roles: DM, when: "while dragging a track", device: "keys", surface: "Music" },

  // The Dice panel's formula field: features/dice/Roller.tsx. The field's own keys, so the room's shortcuts stand aside there.
  { id: "diceEnter", input: "Enter", does: "Roll what the field holds", roles: EVERYONE, when: "in the Dice panel's formula field", device: "keys", surface: "Dice" },
  {
    id: "diceHistory",
    input: "Up, Down",
    does: "Go back through the formulas this device rolled, newest first, or forward again to what was being typed",
    roles: EVERYONE,
    when: "in the formula field",
    device: "keys",
    surface: "Dice",
  },
  // A throw of your own dice: features/dice/throw/store.ts, through the capture-phase listeners of each rolling surface, DicePanel.tsx and a stat block's panel (BlockHeader.tsx, docs/design/design-v1-roll-animation.md 3.5, docs/design/design-v1-token-roll-header.md 4.3). A tap is listed with the key, as the two do the same.
  {
    id: "diceThrowEnd",
    input: "Any tap or key",
    does: "Show the result at once, then do its own job",
    roles: EVERYONE,
    when: "in the Dice panel or a stat block's panel while your dice are in the air",
    device: "keys",
    surface: "Dice",
  },
  // The group save's damage field: features/dice/groupSave/GroupSave.tsx (docs/design/design-v1-roll-options.md 14).
  { id: "groupDamageEnter", input: "Enter", does: "Roll the parts, or take the typed numbers", roles: DM, when: "in the group save's damage field", device: "keys", surface: "Dice" },
  // A player's creature tabs: features/dice/RollOptions.tsx CreatureTabs, lib/a11y.ts tabKeyIndex (docs/design/design-v1-dice-pass.md 6.6).
  { id: "diceTabs", input: "Left, Right, Home, End", does: "Pick another creature to roll for", roles: EVERYONE, when: "in the Dice panel's creature tabs", device: "keys", surface: "Dice" },
  // A roll button's one-roll options: features/dice/useRollModeMenu.tsx, components/Menu.tsx and menuKeys.ts for its list (docs/design/design-v1-roll-mode-menu.md 3.3).
  {
    id: "diceRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a focused roll button",
    device: "keys",
    surface: "Dice",
  },
  {
    id: "diceRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Dice",
  },

  // Request a roll's fields: features/rolls/RequestSheet.tsx, one form whose submit is Send (docs/design/design-v1-roll-request.md 8).
  { id: "rollAskEnter", input: "Enter", does: "Send the request", roles: DM, when: "in Request a roll's DC or note field", device: "keys", surface: "Roll requests" },
  // The player's roll card: features/rolls/PlayerRolls.tsx. Send always took Enter in the field for the player's own dice, and the sheet now lists it.
  { id: "rollCardSend", input: "Enter", does: "Send the total you typed", roles: PLAYER, when: "in a roll card's Own dice field", device: "keys", surface: "Roll requests" },
  { id: "rollCardRoll", input: "Enter", does: "Roll, with the bonus and extra dice you typed", roles: PLAYER, when: "in a roll card's Your bonus or Extra bonus field", device: "keys", surface: "Roll requests" },
  // A request's Roll, the player's card and the DM's waiting row: features/rolls/PlayerRolls.tsx and DmDesk.tsx.
  {
    id: "rollCardRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a request's focused Roll",
    device: "keys",
    surface: "Roll requests",
  },
  {
    id: "rollCardRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Roll requests",
  },

  // The token's and characters' one-line fields: components/DraftField.tsx TextField and NumberField.
  { id: "fieldEnter", input: "Enter", does: "Save the field and leave it", roles: EVERYONE, when: "in a one-line field", device: "keys", surface: "Token and character fields" },
  { id: "fieldEscape", input: "Escape", does: "Drop what you typed and leave the field", roles: EVERYONE, when: "in a text field that saves when you leave it, such as a note, a name or a number", device: "keys", surface: "Token and character fields" },
  // A stat block's ability boxes and their rolls: features/dice/useAbilityMenu.tsx, with the shared Menu's keys (components/Menu.tsx).
  {
    id: "abilityBoxKeys",
    input: "Enter, Space, Down, ContextMenu, Shift+F10",
    does: "Open its rolls, the first one focused",
    roles: EVERYONE,
    when: "on a focused ability box",
    device: "keys",
    surface: "Token and character fields",
  },
  { id: "abilityBoxKeyUp", input: "Up", does: "Open its rolls, the last one focused", roles: EVERYONE, when: "on a focused ability box", device: "keys", surface: "Token and character fields" },
  {
    id: "abilityRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Show its one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a roll in an ability's rolls",
    device: "keys",
    surface: "Token and character fields",
  },
  {
    id: "abilityRollsEscape",
    input: "Escape",
    does: "From a roll's options, go back to the ability's rolls. From the rolls, close them back on the box",
    roles: EVERYONE,
    when: "in an ability's rolls",
    device: "keys",
    surface: "Token and character fields",
  },
  {
    id: "abilityRollsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the rolls or the choices",
    roles: EVERYONE,
    when: "in an ability's rolls",
    device: "keys",
    surface: "Token and character fields",
  },
  // HP's Death Save Roll, in the token's bar and panel and the character sheet: features/tokens/HpSection.tsx.
  {
    id: "fieldRollOptions",
    input: "ContextMenu, Shift+F10",
    does: "Open the roll's one-roll options, the first choice focused. Enter and Space still roll as before",
    roles: EVERYONE,
    when: "on a focused Death Save Roll in HP",
    device: "keys",
    surface: "Token and character fields",
  },
  {
    id: "fieldRollOptionsKeys",
    input: "Up, Down, Home, End",
    does: "Move through the choices. Enter or Space rolls once that way, Escape closes them back on the roll button, and Tab closes them and moves on",
    roles: EVERYONE,
    when: "in roll options",
    device: "keys",
    surface: "Token and character fields",
  },

  // The map panes: features/builder/LabelPane.tsx, features/pins/PinPane.tsx, features/lights/LightPane.tsx.
  { id: "paneEnter", input: "Enter", does: "Finish the text, as Done does, or save a light's name", roles: DM, device: "keys", surface: "Label, pin and light panes" },
  { id: "paneEscape", input: "Escape", does: "Close the pane", roles: DM, device: "keys", surface: "Label, pin and light panes" },

  // features/doors/DoorPill.tsx.
  { id: "doorEscape", input: "Escape", does: "Close the door's pop-up", roles: EVERYONE, device: "keys", surface: "Doors" },

  // Every dialog: components/Dialog.tsx, lib/modalDialog.ts, features/journal/JournalEditor.tsx, features/monsters/MonsterEditor.tsx.
  { id: "dialogEscape", input: "Escape", does: "Close it. A journal page or a monster with unsaved changes asks first", roles: EVERYONE, device: "keys", surface: "Dialogs" },
  { id: "dialogTab", input: "Tab, Shift+Tab", does: "Move through its controls without leaving it", roles: EVERYONE, device: "keys", surface: "Dialogs" },
  // features/dungeon/PresetSlider.tsx (D-261102-839).
  { id: "dungeonMarks", input: "Page Up, Page Down", does: "In Generate a dungeon, move Heights, Traps, Secret doors or Lit rooms to its next or previous mark", roles: DM, device: "keys", surface: "Dialogs" },

  { id: "setupUndo", input: "Ctrl+Z (Cmd+Z on a Mac)", does: "Undo the next setup step", roles: DM, device: "keys", surface: "Setup history" },
  { id: "setupRedo", input: "Ctrl+Shift+Z (Cmd+Shift+Z on a Mac)", does: "Redo the next setup step", roles: DM, device: "keys", surface: "Setup history" },
  { id: "setupEscape", input: "Escape", does: "Close the sheet and return focus to its opener", roles: DM, device: "keys", surface: "Setup history" },
  { id: "historyDoubleClick", input: "Double-tap Undo or Redo", does: "Take back or restore one step. A second tap in the same double-click sequence never takes the following step", roles: EVERYONE, device: "pointer" },
  // A panel shown as a sheet: lib/backSwipe.ts, from components/Sheet.tsx.
  {
    id: "panelSwipeBack",
    input: "Swipe right in a panel",
    does: "Go back, as the panel's Back does: to the list of panels, or from a page inside a panel, such as Members, to the panel. Not from something that can still scroll left or drags sideways itself, or from the screen's left edge",
    roles: EVERYONE,
    when: "where panels open as sheets, as on a phone",
    device: "pointer",
  },
  // Every box that holds a number, by its markup: lib/numberEntry.ts. HP change is the one that keeps its caret (features/tokens/HpSection.tsx).
  {
    id: "numberBox",
    input: "Tap a number box",
    does: "Select its number, so typing replaces it. A second tap places the caret. HP change keeps an amount left half typed",
    roles: EVERYONE,
    device: "pointer",
  },

  // Every image entry: features/images/pasteRouter.ts, which picks the one a paste lands in (docs/design/design-v1-paste.md 1.3).
  {
    id: "pickerPaste",
    input: "Ctrl+V (Cmd+V on a Mac)",
    does: "Paste a copied image there. Choose an image also takes an https link",
    roles: EVERYONE,
    device: "keys",
    surface: "Images",
  },

  // The 3D model sheet's preview: features/models/ModelPreview.tsx onKey (docs/design/design-v1-token-models.md 7, D-261127-386).
  { id: "modelPreviewTurn", input: "Left, Right", does: "Turn the model a view left or right, 45 degrees", roles: EVERYONE, when: "with the preview focused", device: "keys", surface: "3D model preview" },

  // The room search: features/search/SearchSheet.tsx, its field's own keys (docs/design/design-v1-qol.md 5, Keys). Its field keeps Home, End, Left and Right.
  { id: "searchMove", input: "Up, Down", does: "Move through the results", roles: EVERYONE, device: "keys", surface: "Search" },
  { id: "searchGo", input: "Enter", does: "Go there, or do it", roles: EVERYONE, device: "keys", surface: "Search" },
  { id: "searchGoOnly", input: "Shift+Enter", does: "Only go there", roles: EVERYONE, device: "keys", surface: "Search" },
  { id: "searchClose", input: "Escape, Ctrl+K", does: "Close it, back where you were", roles: EVERYONE, device: "keys", surface: "Search" },
];
