import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clientSources, scanControlSites, type ControlScan } from "./controlSites.ts";

/*
 * The controls that don't come from components/kinds. A kind's look says what
 * a tap does, and a control drawn by hand can say anything, so each one is
 * listed here with the reason it stands outside the kinds. A new one fails
 * until someone decides that no kind fits.
 *
 * Containers (Popover, Dialog), shared parts with one look of their own
 * (Swatches, Term, Tag, CountPips) and everything in client/components are
 * not checked. A control whose role or handler comes through a spread is not
 * seen by the scan, such as the outliner's groups and rows.
 */

/** Components that a kind has replaced, or that a screen could pass off as one. */
const OLD_COMPONENTS: readonly string[] = [
  "client/components/Field.tsx#Field",
  "client/components/Field.tsx#Input",
  "client/components/Field.tsx#Select",
  "client/components/Field.tsx#TextArea",
  "client/components/Row.tsx#Row",
];

const NOT_CHECKED = /^client\/(components|dev)\//;

/** `sites` counts the element in the file, since a line number moves with every edit. */
type Listed = { file: string; tag: string; sites: number; why: string };

/** These stay: no kind fits, or the control wears a kind's look through kinds/look.ts or barChip.ts. */
const OWN_LOOK: readonly Listed[] = [
  { file: "client/canvas/TokenActionBar.tsx", tag: "button", sites: 1, why: "Corner handles that a drag resizes the card by." },
  { file: "client/canvas/TokenActionBar.tsx", tag: "button", sites: 1, why: "Picture tiles with the condition's name under each. Yellow edge when on, which is what Pick any does." },
  { file: "client/canvas/TokenActionBar.tsx", tag: "button", sites: 1, why: "The size button of the card's corner, whose words show only at rest. It wears the kind's look." },
  { file: "client/canvas/TokenActionBar.tsx", tag: "button", sites: 1, why: "The alert count in the card's header, an amber sign that opens what it counts." },
  { file: "client/features/areas/FromControl.tsx", tag: "button", sites: 1, why: "An option in a tool's row. It wears the shared option look with the Open arrow." },
  { file: "client/features/attach/AttachButton.tsx", tag: "Row", sites: 1, why: "A list row with an arrow to the next list." },
  { file: "client/features/builder/stamps/StampPicker.tsx", tag: "button", sites: 1, why: "Picture tiles: the stamp is the choice. They wear the shared tile look." },
  { file: "client/features/clock/ClockChip.tsx", tag: "button", sites: 1, why: "A chip in the top bar. It wears the shared chip box and the Open arrow." },
  { file: "client/features/device/DiceSetPicker.tsx", tag: "input", sites: 1, why: "Picture tiles of the dice sets, in the look of Choose one." },
  { file: "client/features/dice/RollOptions.tsx", tag: "button", sites: 1, why: "A cell of a grid with a small tag for its preset. It wears the kind's look." },
  { file: "client/features/dice/RollOptions.tsx", tag: "button", sites: 1, why: "Tabs with a creature's picture and what it has left. They wear the look of Switch view." },
  { file: "client/features/dice/Roller.tsx", tag: "button", sites: 1, why: "The newest result itself, which opens to its dice." },
  { file: "client/features/dice/groupSave/GroupOptions.tsx", tag: "button", sites: 1, why: "A cell of a grid. It wears the shared framed look." },
  { file: "client/features/display/DisplayPages.tsx", tag: "input", sites: 1, why: "One large field for a code read across a room." },
  { file: "client/features/display/TvButton.tsx", tag: "button", sites: 1, why: "Buttons sized for a TV. They wear the kinds' looks." },
  { file: "client/features/dm/JoinRequests.tsx", tag: "Row", sites: 1, why: "A list row that holds the person's name and the two answers." },
  { file: "client/features/dungeon/PresetSlider.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/edits/Versions.tsx", tag: "div", sites: 1, why: "A text to read that scrolls in its box, which the arrow keys can only do once it has the focus." },
  { file: "client/features/encounter/InitiativeStrip.tsx", tag: "button", sites: 1, why: "It lies over the whole strip, so that all of it can be pressed." },
  { file: "client/features/encounter/Row.tsx", tag: "button", sites: 1, why: "A creature's own line, with its picture and numbers." },
  { file: "client/features/encounter/Row.tsx", tag: "span", sites: 1, why: "A handle that a drag moves the creature by." },
  { file: "client/features/encounter/Row.tsx", tag: "button", sites: 1, why: "A number that turns into a field, in the field's look." },
  { file: "client/features/encounter/Row.tsx", tag: "input", sites: 1, why: "A number that turns into a field, in the field's look." },
  { file: "client/features/encounter/parts.tsx", tag: "button", sites: 1, why: "End turn in the look of a Main, as low as the strip it stands in." },
  { file: "client/features/encounter/parts.tsx", tag: "button", sites: 1, why: "Next in the look of a Main, as low as the chip it stands in." },
  { file: "client/features/encounters/EncountersPanel.tsx", tag: "Row", sites: 1, why: "A list row that holds a creature's name and numbers." },
  { file: "client/features/floors/FloorButton.tsx", tag: "button", sites: 1, why: "A button over the map that wears the shared chip box and the Open arrow." },
  { file: "client/features/floors/FloorsMenu.tsx", tag: "input", sites: 1, why: "Rows of a menu with the floor's marks beside its name, in the look of Choose one." },
  { file: "client/features/guide/GuideContents.tsx", tag: "a", sites: 4, why: "Links of a contents list, where every line goes somewhere." },
  { file: "client/features/guide/GuideDocument.tsx", tag: "a", sites: 1, why: "A card that is a link to the next page." },
  { file: "client/features/handouts/HandoutLists.tsx", tag: "button", sites: 1, why: "Picture tiles: the picture is what opens." },
  { file: "client/features/handouts/HandoutsSection.tsx", tag: "button", sites: 2, why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/CropEditor.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/images/IconsTab.tsx", tag: "button", sites: 1, why: "Picture tiles: the icon is the choice." },
  { file: "client/features/images/ImagePicker.tsx", tag: "button", sites: 1, why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/LibraryGrid.tsx", tag: "button", sites: 2, why: "Picture tiles: the picture is the choice." },
  { file: "client/features/images/PasteImage.tsx", tag: "div", sites: 1, why: "Touch devices paste only into something that can be typed into." },
  { file: "client/features/measure/controls.tsx", tag: "button", sites: 2, why: "A line of text that opens to its whole length." },
  { file: "client/features/measure/controls.tsx", tag: "button", sites: 1, why: "An option in a tool's row. It wears the shared option look with the Open arrow." },
  { file: "client/features/measure/controls.tsx", tag: "input", sites: 2, why: "Tiles and rows of a tool's picker, in the look of Choose one, with a drawing in each." },
  { file: "client/features/measure/optionKinds.tsx", tag: "button", sites: 1, why: "An option in a tool's row. It wears the shared option look with the Open arrow." },
  { file: "client/features/measure/optionKinds.tsx", tag: "button", sites: 1, why: "One half of a stepper that is as low as the tool's row." },
  { file: "client/features/models/ModelPreview.tsx", tag: "canvas", sites: 1, why: "A drawing that a drag or the arrow keys turn." },
  { file: "client/features/models/ModelSheet.tsx", tag: "button", sites: 1, why: "Picture tiles: the model is the choice." },
  { file: "client/features/monsters/AbilityGrid.tsx", tag: "button", sites: 1, why: "An ability box with its numbers and the Open arrow." },
  { file: "client/features/monsters/MonsterList.tsx", tag: "Row", sites: 1, why: "A list row that holds a creature's name and numbers." },
  { file: "client/features/party/PartyBar.tsx", tag: "button", sites: 1, why: "A heading that folds its list. It wears the kind's look." },
  { file: "client/features/party/PartyBar.tsx", tag: "button", sites: 2, why: "A character's name and HP. Pressing it goes to the token." },
  { file: "client/features/party/PartyBar.tsx", tag: "button", sites: 1, why: "Ask, drawn 32 px high in a 44 px target so that the line stays low. It wears the kind's look." },
  { file: "client/features/pcstats/ShapePicker.tsx", tag: "Row", sites: 1, why: "A list row that holds a creature's name and numbers." },
  { file: "client/features/placing/PlaceMarker.tsx", tag: "div", sites: 1, why: "A thing on the map itself, moved with the arrow keys." },
  { file: "client/features/rolls/PickGrid.tsx", tag: "input", sites: 1, why: "A grid of equal boxes in the look of Pick any." },
  { file: "client/features/rolls/PlayerRolls.tsx", tag: "button", sites: 1, why: "A whole card in the corner of the map that opens the request." },
  { file: "client/features/rolls/parts.tsx", tag: "button", sites: 1, why: "The first line of every folding card, with a name, a count and a sign beside the arrow. It wears the look of Open line." },
  { file: "client/features/scenes/FloorsGroup.tsx", tag: "input", sites: 1, why: "A hidden file field that a kind's button opens." },
  { file: "client/features/scenes/NewScene.tsx", tag: "button", sites: 1, why: "Picture tiles: the map is the choice." },
  { file: "client/features/scenes/controls.tsx", tag: "input", sites: 2, why: "The settings' own number and color fields. They wear the kind's look." },
  { file: "client/features/scenes/controls.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/search/SearchSheet.tsx", tag: "input", sites: 1, why: "The search field at the head of the sheet, on which the whole sheet hangs." },
  { file: "client/features/search/SearchSheet.tsx", tag: "div", sites: 1, why: "An option of the search field's list, so that arrow keys move through it while the field keeps focus." },
  { file: "client/features/search/SearchSheet.tsx", tag: "button", sites: 2, why: "They look like the field that they open." },
  { file: "client/features/sound/device/DeviceSound.tsx", tag: "input", sites: 2, why: "Sliders, for which there is no kind. All sliders share one look." },
  { file: "client/features/sound/device/Speaker.tsx", tag: "button", sites: 1, why: "An icon that opens a slider over it and shows the level. It wears the kind's look." },
  { file: "client/features/sound/mini/NowChip.tsx", tag: "button", sites: 3, why: "A chip in the top bar, in two boxes. It wears the shared chip box." },
  { file: "client/features/sound/music/Library.tsx", tag: "Row", sites: 1, why: "A list row that holds a track's name and what can be done." },
  { file: "client/features/sound/music/NowFull.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/sound/music/parts.tsx", tag: "button", sites: 1, why: "A handle that a drag moves the track by." },
  { file: "client/features/sound/panel/controls.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/starter/StarterBrowser.tsx", tag: "button", sites: 1, why: "Picture tiles: the picture is the choice." },
  { file: "client/features/tokens/AltImages.tsx", tag: "button", sites: 1, why: "Picture tiles: the picture is the choice." },
  { file: "client/features/tokens/CharactersPanel.tsx", tag: "Row", sites: 1, why: "A list row that holds a character's name and numbers." },
  { file: "client/features/tokens/CreatureHeader.tsx", tag: "button", sites: 1, why: "The name itself is the button that renames it, with a pencil after its last word." },
  { file: "client/features/tokens/CreatureHeader.tsx", tag: "input", sites: 1, why: "The heading's own field, on the drafts' rules, in the heading's size." },
  { file: "client/features/tokens/CreatureHeader.tsx", tag: "button", sites: 1, why: "An underlined word inside a line of text." },
  { file: "client/features/tokens/EffectsSection.tsx", tag: "button", sites: 1, why: "Picture tiles: the condition is the choice. They wear the shared tile look." },
  { file: "client/features/tokens/HpSection.tsx", tag: "button", sites: 1, why: "Death save pips are read like the ones on paper, and each has a full touch target." },
  { file: "client/features/tokens/SheetLink.tsx", tag: "a", sites: 1, why: "A link to another site, with the arrow that says it opens there." },
  { file: "client/features/tokens/ui.tsx", tag: "input", sites: 2, why: "The panel's own fields, on the drafts' rules. They wear the kind's look." },
  { file: "client/features/tokens/ui.tsx", tag: "FieldSelect", sites: 1, why: "The panel's own select. It wears the kind's look." },
  { file: "client/features/view/ViewMenu.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/weather/WeatherSettings.tsx", tag: "input", sites: 1, why: "A slider, for which there is no kind. All sliders share one look." },
  { file: "client/features/xcard/XCardButton.tsx", tag: "button", sites: 2, why: "The X-card's own look, so that anyone finds it at once." },
  { file: "client/pages/ChipMenus.tsx", tag: "button", sites: 1, why: "The one place that draws the top bar's chips. It wears the shared chip box and the Open arrow." },
  { file: "client/pages/DmGuide.tsx", tag: "a", sites: 1, why: "The page's name, which leads to its start." },
  { file: "client/pages/Docs.tsx", tag: "a", sites: 1, why: "Cards of an index, where every one goes somewhere." },
  { file: "client/pages/PanelEdge.tsx", tag: "div", sites: 1, why: "An edge that a drag or the arrow keys move." },
  { file: "client/pages/Room.tsx", tag: "button", sites: 1, why: "A tool of the tool bar, which is in hand, open or neither, on a panel or over the map." },
  { file: "client/pages/RoomChrome.tsx", tag: "button", sites: 1, why: "An icon alone in the top bar. It wears the kind's look." },
  { file: "client/pages/RoomDock.tsx", tag: "button", sites: 1, why: "An Act whose words shrink before the close button does. It wears the kind's look." },
  { file: "client/pages/SideTabs.tsx", tag: "button", sites: 2, why: "The side panel's tabs, whose width is measured." },
  { file: "client/pages/SplitBar.tsx", tag: "div", sites: 1, why: "An edge that a drag or the arrow keys move." },
  { file: "client/pages/SplitBar.tsx", tag: "button", sites: 1, why: "The name of the panel under the bar, which opens the list of panels. It wears the look of the side panel's names." },
  { file: "client/pages/ToastParts.tsx", tag: "button", sites: 1, why: "The whole note can be pressed, and it says where it leads." },
  { file: "client/panels/LogPanel.tsx", tag: "button", sites: 1, why: "The line of messages that wait, in the words of the log." },
  { file: "client/panels/MembersPanel.tsx", tag: "Row", sites: 1, why: "A list row that holds a person's name and what can be done." },
];

/** These should become a kind, or go. The list only gets shorter. */
const TO_MOVE: readonly Listed[] = [
  { file: "client/features/display/DisplayRoom.tsx", tag: "MenuButton", sites: 13, why: "The TV's menu draws acts, choices and switches in one old look, and two of them change their words instead of being a switch." },
  { file: "client/features/display/DisplayRoom.tsx", tag: "button", sites: 1, why: "The button that the TV's menu is made of." },
  { file: "client/pages/RoomDock.tsx", tag: "button", sites: 1, why: "It brings the token card back and shows an arrow right, which stands for leaving." },
  { file: "client/pages/RoomDock.tsx", tag: "button", sites: 1, why: "It opens the alerts and shows an arrow right, which stands for leaving." },
  { file: "client/panels/LogPanel.tsx", tag: "button", sites: 1, why: "\"Edited\" shows the earlier words under the message, and nothing says that it can be pressed." },
];

const scan = scanControlSites(clientSources());
const LISTED = [...OWN_LOOK, ...TO_MOVE];
const keyOf = (file: string, tag: string) => `${file} <${tag}>`;
const total = <T>(items: readonly T[], key: (item: T) => string, amount: (item: T) => number) => {
  const sums = new Map<string, number>();
  for (const item of items) sums.set(key(item), (sums.get(key(item)) ?? 0) + amount(item));
  return sums;
};

/** Every control outside components that is a raw element or an old component, counted by file and element. */
function byHand({ sites, primitives }: ControlScan): Map<string, number> {
  const old = new Set(OLD_COMPONENTS);
  // A kind that a screen gives a role or a tab stop is found by that attribute, and is still a kind.
  const kinds = new Set(primitives.filter((p) => p.startsWith("client/components/kinds/")).map((p) => p.split("#")[1]!));
  const found = sites.filter((s) => !NOT_CHECKED.test(s.file) && (s.kind === "primitive" ? s.primitive !== undefined && old.has(s.primitive) : !kinds.has(s.tag)));
  return total(found, (s) => keyOf(s.file, s.tag), () => 1);
}

function compare(found: ReadonlyMap<string, number>, listed: readonly Listed[]): string[] {
  const allowed = total(listed, (e) => keyOf(e.file, e.tag), (e) => e.sites);
  const more = [...found].filter(([key, n]) => n > (allowed.get(key) ?? 0));
  const fewer = [...allowed].filter(([key, n]) => n > (found.get(key) ?? 0));
  return [
    ...more.map(([key, n]) => `${key}: ${n} drawn by hand, ${allowed.get(key) ?? 0} listed. Use a kind (components/kinds/index.ts says which one). Where none fits, add it to OWN_LOOK with the reason`),
    ...fewer.map(([key, n]) => `${key}: ${n} listed, ${found.get(key) ?? 0} drawn by hand. Take it off the list, or lower its count`),
  ];
}

describe("controls drawn outside the kinds", () => {
  test("every one is listed with its reason", () => {
    assert.deepEqual(compare(byHand(scan), LISTED), []);
  });

  test("every entry gives a reason, and an element is listed under one reason once", () => {
    assert.deepEqual(LISTED.filter((e) => e.sites < 1 || e.why.trim().length < 15), []);
    const seen = total(LISTED, (e) => `${keyOf(e.file, e.tag)}: ${e.why}`, () => 1);
    assert.deepEqual([...seen].filter(([, n]) => n > 1).map(([key]) => key), []);
  });

  test("a raw control and an old component outside components are found, and a kind is not", () => {
    const files: Record<string, string> = {
      "client/components/Row.tsx": "export function Row() { return <button type=\"button\">Old</button>; }",
      "client/components/kinds/Actions.tsx": "export function Act() { return <button type=\"button\">Act</button>; }",
      "client/panels/Example.tsx": [
        'import { Row } from "../components/Row.tsx";',
        'import { Act } from "../components/kinds/Actions.tsx";',
        "export const Example = () => <><Row /><Act /><Act role=\"option\" /><button type=\"button\">By hand</button><button type=\"button\">Again</button></>;",
      ].join("\n"),
    };
    const example = scanControlSites({ files: Object.keys(files), read: (file) => files[file] });
    assert.deepEqual([...byHand(example)].sort(), [
      ["client/panels/Example.tsx <Row>", 1],
      ["client/panels/Example.tsx <button>", 2],
    ]);
  });

  // Without this, a scan that finds nothing would pass as soon as the lists are empty.
  test("a control that is not listed, or no longer there, is reported", () => {
    const file = "client/panels/Example.tsx";
    const found = new Map([[keyOf(file, "button"), 2]]);
    const entry = (sites: number): Listed => ({ file, tag: "button", sites, why: "An example with a reason." });
    assert.equal(compare(found, []).length, 1);
    assert.equal(compare(found, [entry(1)]).length, 1);
    assert.equal(compare(found, [entry(3)]).length, 1);
    assert.equal(compare(new Map(), [entry(1)]).length, 1);
    assert.deepEqual(compare(found, [entry(2)]), []);
  });

  test("the scan still knows the old components by these names", () => {
    const known = new Set(scan.primitives);
    assert.deepEqual(OLD_COMPONENTS.filter((name) => !known.has(name)).map((name) => `${name} is gone: take it off OLD_COMPONENTS`), []);
  });
});
