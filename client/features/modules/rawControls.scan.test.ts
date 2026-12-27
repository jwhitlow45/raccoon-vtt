import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clientSources, REPO_ROOT, scanControlSites, type ControlScan } from "./controlSites.ts";

/*
 * The controls that don't come from components/kinds. A kind's look says what
 * a tap does, and a control drawn by hand can say anything, so each one is
 * listed here with the reason it stands outside the kinds. A new one fails
 * until someone decides that no kind fits. An entry is for one component's
 * control, so a listed one never makes room for another in the same file.
 *
 * Containers (Popover, Dialog), shared parts with one look of their own
 * (Swatches, Term, Tag, CountPips) and everything in client/components are
 * not checked. A control whose role or handler comes through a spread is not
 * seen by the scan, such as the outliner's groups and rows. Neither is a
 * button that takes the place of a listed button in the same component.
 */

/** Components that a kind has replaced, or that a screen could pass off as one. Two are kinds under another name, TickBox and ChooseCards, and a screen that takes one from components/kinds is not found. */
const OLD_COMPONENTS: readonly string[] = [
  "client/components/Checkbox.tsx#Checkbox",
  "client/components/Field.tsx#Field",
  "client/components/Field.tsx#Input",
  "client/components/Field.tsx#Select",
  "client/components/Field.tsx#TextArea",
  "client/components/RadioCards.tsx#RadioCards",
  "client/components/Row.tsx#Row",
];

/** The app, and the desktop app's own window. */
const FOLDERS = ["client", "desktop/window"] as const;
const NOT_CHECKED = /^client\/(components|dev)\//;
const KINDS = "client/components/kinds/";

/** `owner` is the component that draws the element, and `sites` how many of it that component draws where it is more than one. */
type Listed = { file: string; owner: string; tag: string; sites?: number; why: string };

/** These stay: no kind fits, or the control wears a kind's look through kinds/look.ts or barChip.ts. */
const OWN_LOOK: readonly Listed[] = [
  { file: "client/canvas/TokenActionBar.tsx", owner: "BarFrame", tag: "button", why: "Corner handles that a drag resizes the card by." },
  { file: "client/canvas/TokenActionBar.tsx", owner: "QuickConditions", tag: "button", why: "Picture tiles with the condition's name under each. Yellow edge when on, which is what Pick any does." },
  { file: "client/canvas/TokenActionBar.tsx", owner: "BarHeader", tag: "button", why: "The size button of the card's corner. It is one button with its words or with an icon alone, so that it keeps the focus as they come and go. It wears the kinds' looks." },
  { file: "client/canvas/TokenActionBar.tsx", owner: "HeaderSummaryButton", tag: "button", why: "The alert count in the card's header, an amber sign that opens what it counts." },
  { file: "client/features/areas/FromControl.tsx", owner: "LiveFrom", tag: "button", why: "An option in a tool's row. It wears the shared option look with the Open arrow." },
  { file: "client/features/attach/AttachButton.tsx", owner: "AttachList", tag: "Row", why: "A list row with an arrow to the next list." },
  { file: "client/features/builder/stamps/StampPicker.tsx", owner: "Tile", tag: "button", why: "Picture tiles: the stamp is the choice. They wear the shared tile look." },
  { file: "client/features/clock/ClockChip.tsx", owner: "ClockChip", tag: "button", why: "A chip in the top bar. It wears the shared chip box and the Open arrow." },
  { file: "client/features/device/DiceSetPicker.tsx", owner: "DiceSetTiles", tag: "input", why: "Picture tiles of the dice sets, in the look of Choose one." },
  { file: "client/features/dice/RollOptions.tsx", owner: "OptionCell", tag: "button", why: "A cell of a grid with a small tag for its preset. It wears the kind's look." },
  { file: "client/features/dice/RollOptions.tsx", owner: "CreatureTabs", tag: "button", why: "Tabs with a creature's picture and what it has left. They wear the look of Switch view." },
  { file: "client/features/dice/Roller.tsx", owner: "LastResult", tag: "button", why: "The newest result itself, which opens to its dice." },
  { file: "client/features/dice/groupSave/GroupOptions.tsx", owner: "Cell", tag: "button", why: "A cell of a grid. It wears the shared framed look." },
  { file: "client/features/display/DisplayPages.tsx", owner: "CodePage", tag: "input", why: "One large field for a code read across a room." },
  { file: "client/features/display/TvButton.tsx", owner: "TvButton", tag: "button", why: "Buttons sized for a TV. They wear the kinds' looks." },
  { file: "client/features/dm/JoinRequests.tsx", owner: "RequestRow", tag: "Row", why: "A list row that holds the person's name and the two answers." },
  { file: "client/features/dungeon/PresetSlider.tsx", owner: "PresetSlider", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/edits/Versions.tsx", owner: "Version", tag: "div", why: "A text to read that scrolls in its box, which the arrow keys can only do once it has the focus." },
  { file: "client/features/encounter/InitiativeStrip.tsx", owner: "TrackerTarget", tag: "button", why: "It lies over the whole strip, so that all of it can be pressed." },
  { file: "client/features/encounter/Row.tsx", owner: "CreatureLine", tag: "button", why: "A creature's own line, with its picture and numbers." },
  { file: "client/features/encounter/Row.tsx", owner: "DragHandle", tag: "span", why: "A handle that a drag moves the creature by." },
  { file: "client/features/encounter/Row.tsx", owner: "ValueBox", tag: "button", why: "A number that turns into a field, in the field's look." },
  { file: "client/features/encounter/Row.tsx", owner: "ValueBox", tag: "input", why: "A number that turns into a field, in the field's look." },
  { file: "client/features/encounter/parts.tsx", owner: "EndTurnPill", tag: "button", why: "End turn in the look of a Main, as low as the strip it stands in." },
  { file: "client/features/encounter/parts.tsx", owner: "NextPill", tag: "button", why: "Next in the look of a Main, as low as the chip it stands in." },
  { file: "client/features/encounters/EncountersPanel.tsx", owner: "AddRow", tag: "Row", why: "A list row that holds a creature's name and numbers." },
  { file: "client/features/floors/FloorButton.tsx", owner: "FloorFace", tag: "button", why: "A button over the map that wears the shared chip box and the Open arrow." },
  { file: "client/features/floors/FloorsMenu.tsx", owner: "FloorsMenuBody", tag: "input", why: "Rows of a menu with the floor's marks beside its name, in the look of Choose one." },
  { file: "client/features/guide/GuideContents.tsx", owner: "GuideContents", tag: "a", sites: 3, why: "Links of a contents list, where every line goes somewhere." },
  { file: "client/features/guide/GuideContents.tsx", owner: "GuideOutlineNav", tag: "a", why: "Links of a contents list, where every line goes somewhere." },
  { file: "client/features/guide/GuideDocument.tsx", owner: "EndLink", tag: "a", why: "A card that is a link to the next page." },
  { file: "client/features/handouts/HandoutLists.tsx", owner: "HandoutLists", tag: "button", why: "Picture tiles: the picture is what opens." },
  { file: "client/features/handouts/HandoutsSection.tsx", owner: "ShowHandoutForm", tag: "button", sites: 2, why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/CropEditor.tsx", owner: "CropEditor", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/images/IconsTab.tsx", owner: "IconTile", tag: "button", why: "Picture tiles: the icon is the choice." },
  { file: "client/features/images/ImagePicker.tsx", owner: "SearchTile", tag: "button", why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/LibraryGrid.tsx", owner: "PickTile", tag: "button", why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/LibraryGrid.tsx", owner: "TileLibrary", tag: "button", why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/PasteImage.tsx", owner: "PasteBox", tag: "div", why: "Touch devices paste only into something that can be typed into." },
  { file: "client/features/measure/controls.tsx", owner: "OptionsLine", tag: "button", sites: 2, why: "A line of text that opens to its whole length." },
  { file: "client/features/measure/controls.tsx", owner: "LiveChip", tag: "button", why: "An option in a tool's row. It wears the shared option look with the Open arrow." },
  { file: "client/features/measure/controls.tsx", owner: "ChoiceTiles", tag: "input", why: "Tiles and rows of a tool's picker, in the look of Choose one, with a drawing in each." },
  { file: "client/features/measure/controls.tsx", owner: "ChoiceRows", tag: "input", why: "Tiles and rows of a tool's picker, in the look of Choose one, with a drawing in each." },
  { file: "client/features/measure/optionKinds.tsx", owner: "OptOpen", tag: "button", why: "An option in a tool's row. It wears the shared option look with the Open arrow." },
  { file: "client/features/measure/optionKinds.tsx", owner: "StepPart", tag: "button", why: "One half of a stepper that is as low as the tool's row." },
  { file: "client/features/models/ModelPreview.tsx", owner: "ModelPreview", tag: "canvas", why: "A drawing that a drag or the arrow keys turn." },
  { file: "client/features/models/ModelSheet.tsx", owner: "FrontView", tag: "button", why: "Picture tiles: the model is the choice." },
  { file: "client/features/monsters/AbilityGrid.tsx", owner: "RollingBox", tag: "button", why: "An ability box with its numbers and the Open arrow." },
  { file: "client/features/monsters/MonsterList.tsx", owner: "MonsterRow", tag: "Row", why: "A list row that holds a creature's name and numbers." },
  { file: "client/features/party/PartyBar.tsx", owner: "PartyBar", tag: "button", why: "A heading that folds its list. It wears the kind's look." },
  { file: "client/features/party/PartyBar.tsx", owner: "FoldedParty", tag: "button", why: "A character's name and HP. Pressing it goes to the token." },
  { file: "client/features/party/PartyBar.tsx", owner: "Entry", tag: "button", why: "A character's name and HP. Pressing it goes to the token." },
  { file: "client/features/party/PartyBar.tsx", owner: "AskPill", tag: "button", why: "Ask, drawn 32 px high in a 44 px target so that the line stays low. It wears the kind's look." },
  { file: "client/features/pcstats/ShapePicker.tsx", owner: "ShapePicker", tag: "Row", why: "A list row that holds a creature's name and numbers." },
  { file: "client/features/placing/PlaceMarker.tsx", owner: "PlaceMarker", tag: "div", why: "A thing on the map itself, moved with the arrow keys." },
  { file: "client/features/rolls/PickGrid.tsx", owner: "PickGrid", tag: "input", why: "A grid of equal boxes in the look of Pick any." },
  { file: "client/features/rolls/PlayerRolls.tsx", owner: "RollChip", tag: "button", why: "A whole card in the corner of the map that opens the request." },
  { file: "client/features/rolls/parts.tsx", owner: "CardFold", tag: "button", why: "The first line of every folding card, with a name, a count and a sign beside the arrow. It wears the look of Open line." },
  { file: "client/features/scenes/FloorsGroup.tsx", owner: "FloorsGroup", tag: "input", why: "A hidden file field that a kind's button opens." },
  { file: "client/features/scenes/NewScene.tsx", owner: "MapStrip", tag: "button", why: "Picture tiles: the map is the choice." },
  { file: "client/features/scenes/controls.tsx", owner: "NumberInput", tag: "input", why: "The settings' own number and color fields. They wear the kind's look." },
  { file: "client/features/scenes/controls.tsx", owner: "ColorInput", tag: "input", why: "The settings' own number and color fields. They wear the kind's look." },
  { file: "client/features/scenes/controls.tsx", owner: "Slider", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/search/SearchSheet.tsx", owner: "SearchDialog", tag: "input", why: "The search field at the head of the sheet, on which the whole sheet hangs." },
  { file: "client/features/search/SearchSheet.tsx", owner: "ResultRow", tag: "div", why: "An option of the search field's list, so that arrow keys move through it while the field keeps focus." },
  { file: "client/features/search/SearchSheet.tsx", owner: "SearchButton", tag: "button", why: "They look like the field that they open." },
  { file: "client/features/search/SearchSheet.tsx", owner: "PanelsSearchField", tag: "button", why: "They look like the field that they open." },
  { file: "client/features/sound/device/DeviceSound.tsx", owner: "DeviceSound", tag: "input", sites: 2, why: "Sliders, for which there is no kind. All sliders share one look." },
  { file: "client/features/sound/device/Speaker.tsx", owner: "Speaker", tag: "button", why: "An icon that opens a slider over it and shows the level. It wears the kind's look." },
  { file: "client/features/sound/mini/NowChip.tsx", owner: "NowChip", tag: "button", sites: 3, why: "A chip in the top bar, in two boxes. It wears the shared chip box." },
  { file: "client/features/sound/music/Library.tsx", owner: "Library", tag: "Row", why: "A list row that holds a track's name and what can be done." },
  { file: "client/features/sound/music/NowFull.tsx", owner: "NowFullView", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/sound/music/parts.tsx", owner: "Handle", tag: "button", why: "A handle that a drag moves the track by." },
  { file: "client/features/sound/panel/controls.tsx", owner: "VolumeSlider", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/starter/StarterBrowser.tsx", owner: "WorkTile", tag: "button", why: "Picture tiles: the picture is the choice." },
  { file: "client/features/tokens/AltImages.tsx", owner: "ImageButton", tag: "button", why: "Picture tiles: the picture is the choice." },
  { file: "client/features/tokens/CharactersPanel.tsx", owner: "PartyRow", tag: "Row", why: "A list row that holds a character's name and numbers." },
  { file: "client/features/tokens/CreatureHeader.tsx", owner: "RenamableName", tag: "button", why: "The name itself is the button that renames it, with a pencil after its last word." },
  { file: "client/features/tokens/CreatureHeader.tsx", owner: "NameField", tag: "input", why: "The heading's own field, on the drafts' rules, in the heading's size." },
  { file: "client/features/tokens/CreatureHeader.tsx", owner: "CompanionOfLink", tag: "button", why: "A link in a line of text whose touch area reaches above and below the line. Go in a sentence is only as high as its line." },
  { file: "client/features/tokens/EffectsSection.tsx", owner: "EffectPicker", tag: "button", why: "Picture tiles: the condition is the choice. They wear the shared tile look." },
  { file: "client/features/tokens/HpSection.tsx", owner: "DeathSavePip", tag: "button", why: "Death save pips are read like the ones on paper, and each has a full touch target." },
  { file: "client/features/tokens/SheetLink.tsx", owner: "SheetLink", tag: "a", why: "A link to another site, with the arrow that says it opens there." },
  { file: "client/features/tokens/ui.tsx", owner: "TextField", tag: "input", why: "The panel's own fields, on the drafts' rules. They wear the kind's look." },
  { file: "client/features/tokens/ui.tsx", owner: "DraftNumber", tag: "input", why: "The panel's own fields, on the drafts' rules. They wear the kind's look." },
  { file: "client/features/tokens/ui.tsx", owner: "Select", tag: "FieldSelect", why: "The panel's own select. It wears the kind's look." },
  { file: "client/features/view/ViewMenu.tsx", owner: "ViewMenuBody", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/weather/WeatherSettings.tsx", owner: "Compass", tag: "input", why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/xcard/XCardButton.tsx", owner: "XCardButton", tag: "button", why: "The X-card's own look, so that anyone finds it at once." },
  { file: "client/features/xcard/XCardButton.tsx", owner: "XCardCard", tag: "button", why: "The X-card's own look, so that anyone finds it at once." },
  { file: "client/pages/ChipMenus.tsx", owner: "ChipButton", tag: "button", why: "The one place that draws the top bar's chips. It wears the shared chip box and the Open arrow." },
  { file: "client/pages/DmGuide.tsx", owner: "DmGuide", tag: "a", why: "The page's name, which leads to its start." },
  { file: "client/pages/Docs.tsx", owner: "Docs", tag: "a", why: "Cards of an index, where every one goes somewhere." },
  { file: "client/pages/PanelEdge.tsx", owner: "PanelEdge", tag: "div", why: "An edge that a drag or the arrow keys move." },
  { file: "client/pages/Room.tsx", owner: "ToolButton", tag: "button", why: "A tool of the tool bar, which is in hand, open or neither, on a panel or over the map." },
  { file: "client/pages/RoomChrome.tsx", owner: "IconButton", tag: "button", why: "An icon alone in the top bar. It wears the kind's look." },
  { file: "client/pages/RoomDock.tsx", owner: "DockRow", tag: "button", why: "A quiet Act over the sheet, whose words end in an ellipsis. It wears the kind's look." },
  { file: "client/pages/RoomDock.tsx", owner: "SummaryButton", tag: "button", why: "An Act over the sheet, whose words end in an ellipsis. It wears the kind's look." },
  { file: "client/pages/RoomDock.tsx", owner: "HeaderButton", tag: "button", why: "An Act whose words shrink before the close button does. It wears the kind's look." },
  { file: "client/pages/SideTabs.tsx", owner: "SideTabs", tag: "button", why: "The side panel's tabs, whose width is measured." },
  { file: "client/pages/SideTabs.tsx", owner: "PanelTab", tag: "button", why: "The side panel's tabs, whose width is measured." },
  { file: "client/pages/SplitBar.tsx", owner: "SplitBar", tag: "div", why: "An edge that a drag or the arrow keys move." },
  { file: "client/pages/SplitBar.tsx", owner: "SplitBar", tag: "button", why: "The name of the panel under the bar, which opens the list of panels. It wears the look of the side panel's names." },
  { file: "client/pages/ToastParts.tsx", owner: "ToastNote", tag: "button", why: "The whole note can be pressed, and it says where it leads." },
  { file: "client/panels/LogPanel.tsx", owner: "EntryRow", tag: "button", why: "\"Edited\" in a line of small text, where the box of an Open would be too large. It wears the look of a quiet act with the Open arrow." },
  { file: "client/panels/LogPanel.tsx", owner: "WaitingLine", tag: "button", why: "The line of messages that wait, in the words of the log." },
  { file: "client/panels/MembersPanel.tsx", owner: "MembersPanel", tag: "Row", why: "A list row that holds a person's name and what can be done." },
];

/** These should become a kind, or go. The list only gets shorter. */
const TO_MOVE: readonly Listed[] = [
  { file: "client/features/display/DisplayRoom.tsx", owner: "DisplayMenu", tag: "MenuButton", sites: 6, why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", owner: "DisplayView", tag: "MenuButton", sites: 3, why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", owner: "TextSize", tag: "MenuButton", why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", owner: "WeatherRow", tag: "MenuButton", why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", owner: "AnimatedMapsRow", tag: "MenuButton", why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", owner: "SoundRow", tag: "MenuButton", why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", owner: "MenuButton", tag: "button", why: "The button that the TV's menu is made of." },
];

const scan = scanControlSites(clientSources(REPO_ROOT, FOLDERS));
const LISTED = [...OWN_LOOK, ...TO_MOVE];
const keyOf = (at: { file: string; owner: string; tag: string }) => `${at.file} ${at.owner} <${at.tag}>`;
const total = <T>(items: readonly T[], key: (item: T) => string, amount: (item: T) => number) => {
  const sums = new Map<string, number>();
  for (const item of items) sums.set(key(item), (sums.get(key(item)) ?? 0) + amount(item));
  return sums;
};

/** Every control outside components that is a raw element or an old component, counted by the component that draws it and by element. */
function byHand({ sites }: ControlScan): Map<string, number> {
  const old = new Set(OLD_COMPONENTS);
  // What a screen takes from components/kinds is a kind by any name, also with a role or a tab stop of the screen's own.
  const found = sites.filter((s) => !NOT_CHECKED.test(s.file) && !s.from?.startsWith(KINDS) && (s.kind !== "primitive" || (s.primitive !== undefined && old.has(s.primitive))));
  return total(found, keyOf, () => 1);
}

function compare(found: ReadonlyMap<string, number>, listed: readonly Listed[]): string[] {
  const allowed = total(listed, keyOf, (e) => e.sites ?? 1);
  const more = [...found].filter(([key, n]) => n > (allowed.get(key) ?? 0));
  const fewer = [...allowed].filter(([key, n]) => n > (found.get(key) ?? 0));
  return [
    ...more.map(([key, n]) => `${key}: ${n} drawn by hand, ${allowed.get(key) ?? 0} listed. Use a kind (components/kinds/index.ts says which one). Where none fits, add it to OWN_LOOK with the reason`),
    ...fewer.map(([key, n]) => `${key}: ${n} listed, ${found.get(key) ?? 0} drawn by hand. Take it off the list, or lower its count`),
  ];
}

/** The scan of files that are only text. */
const scanOf = (files: Record<string, string>) => scanControlSites({ files: Object.keys(files), read: (file) => files[file] });

describe("controls drawn outside the kinds", () => {
  test("every one is listed with its reason", () => {
    assert.deepEqual(compare(byHand(scan), LISTED), []);
  });

  test("the app is read, and the desktop app's window", () => {
    for (const file of ["client/panels/LogPanel.tsx", "desktop/window/ui.tsx"]) assert.ok(scan.scanned.includes(file), file);
  });

  test("every entry gives a reason, and a component's element is listed once", () => {
    assert.deepEqual(LISTED.filter((e) => (e.sites ?? 2) < 2 || e.why.trim().length < 15), []);
    assert.deepEqual([...total(LISTED, keyOf, () => 1)].filter(([, n]) => n > 1).map(([key]) => key), []);
  });

  test("a raw control and an old component outside components are found, and a kind is not", () => {
    const example = scanOf({
      "client/components/Row.tsx": "export function Row() { return <button type=\"button\">Old</button>; }",
      "client/components/Checkbox.tsx": "export function Checkbox() { return <input type=\"checkbox\" />; }",
      "client/components/kinds/Actions.tsx": "export function Act() { return <button type=\"button\">Act</button>; }",
      "client/components/kinds/index.ts": 'export { Act } from "./Actions.tsx";\nexport { Checkbox as TickBox } from "../Checkbox.tsx";',
      "client/panels/Example.tsx": [
        'import { Row } from "../components/Row.tsx";',
        'import { Act, TickBox } from "../components/kinds/index.ts";',
        "export const Example = () => <><Row /><Act /><Act role=\"option\" /><TickBox /><button type=\"button\">By hand</button><button type=\"button\">Again</button></>;",
      ].join("\n"),
      // The old component, under the name that the kinds give it.
      "client/panels/Renamed.tsx": 'import { Checkbox as TickBox } from "../components/Checkbox.tsx";\nexport const Renamed = () => <TickBox />;',
      "desktop/window/Section.tsx": 'export const Section = () => <button type="button">By hand</button>;',
    });
    assert.deepEqual([...byHand(example)].sort(), [
      ["client/panels/Example.tsx Example <Row>", 1],
      ["client/panels/Example.tsx Example <button>", 2],
      ["client/panels/Renamed.tsx Renamed <TickBox>", 1],
      ["desktop/window/Section.tsx Section <button>", 1],
    ]);
  });

  // Without this, a scan that finds nothing would pass as soon as the lists are empty.
  test("a control that is not listed, or no longer there, is reported", () => {
    const at = { file: "client/panels/Example.tsx", owner: "Example", tag: "button" };
    const found = new Map([[keyOf(at), 2]]);
    const entry = (sites?: number): Listed => ({ ...at, sites, why: "An example with a reason." });
    assert.equal(compare(found, []).length, 1);
    assert.equal(compare(found, [entry()]).length, 1);
    assert.equal(compare(found, [entry(3)]).length, 1);
    assert.equal(compare(new Map(), [entry()]).length, 1);
    assert.deepEqual(compare(found, [entry(2)]), []);
  });

  test("a listed control does not make room for another one in its file", () => {
    const file = "client/panels/Example.tsx";
    const drawn = (code: string) => byHand(scanOf({ [file]: code }));
    const handle = 'export function Handle() { return <button type="button">Drag</button>; }\n';
    const listed: Listed[] = [{ file, owner: "Handle", tag: "button", why: "A handle that a drag moves it by." }];
    assert.deepEqual(compare(drawn(handle + "export function Save() { return null; }"), listed), []);
    const swapped = compare(drawn('export function Handle() { return null; }\nexport function Save() { return <button type="button">Save</button>; }'), listed);
    assert.deepEqual(swapped.map((line) => line.slice(0, line.indexOf(":"))), [`${file} Save <button>`, `${file} Handle <button>`]);
  });

  test("the scan still knows the old components by these names", () => {
    const known = new Set(scan.primitives);
    assert.deepEqual(OLD_COMPONENTS.filter((name) => !known.has(name)).map((name) => `${name} is gone: take it off OLD_COMPONENTS`), []);
  });
});
