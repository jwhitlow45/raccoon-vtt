/**
 * The controls of the app, one per thing a tap can do. Pick by what the tap
 * does, never by how important the control is, and the look comes with it:
 *
 * - Main does what this area is for. At most one in a card or a sheet.
 * - Act does something now. Three dots: it asks for more first. ActFile takes
 *   a file, from the picker or dropped on it.
 * - Remove takes something away. It asks first or offers Undo. What it asks
 *   in, where the button's own words are not enough, is a RemoveStep under it
 *   or a RemoveDialog over the page. AskRow is their two buttons alone, for a
 *   dialog's own foot that asks.
 * - Leave backs out or closes, and saves and deletes nothing.
 * - Add puts in an empty place to fill, and saves nothing yet.
 * - Open and OpenLine show or hide more right here.
 * - Go, GoRow and GoLink take you to something else, and change nothing.
 * - SwitchView shows another part in the same place, and sets nothing.
 * - ChooseOne moves the pick of exactly one. ChooseCards explains each,
 *   ChooseLong is for more than six, and ChooseFolded is for a phone's one
 *   row where the frame has no room.
 * - PickAny holds Pills, any number of which are in. A long list is TickBoxes.
 * - TurnOn turns one thing on or off, at once. TickBox waits for a button.
 * - Type takes words or a number.
 * - FillIn types a ready value into the field beside it.
 * - Step moves one number up or down.
 *
 * In a menu an Act and a Remove are items of the app's own Menu, of kind "act"
 * and "remove" (components/Menu.tsx), which has the keys and the question.
 *
 * None takes a style. ActionRow, Acts, Line, Foot, Parts, Part, Fold and
 * Together place them, so a screen writes no gap either. dev/Kinds.tsx shows them all.
 */
export { ActFile } from "./ActFile.tsx";
export { ActionRow, Acts, EndsWith, Foot, Line } from "./ActionRow.tsx";
export { Act, Add, FillIn, Leave, Main } from "./Actions.tsx";
export { ChooseFolded } from "./ChooseFolded.tsx";
export { oneLineWidth } from "./choiceLine.ts";
export { ChooseOne, PickAny, Pill, SwitchView, type Choice, type LineWidth } from "./Choices.tsx";
export { Go, GoLink, GoRow } from "./Go.tsx";
export { Open, OpenLine } from "./Open.tsx";
export { Fold, Part, Parts, Together } from "./Parts.tsx";
export { aboutOf } from "./asking.ts";
export { AskRow, Remove, RemoveStep, wordsOf } from "./Remove.tsx";
export { RemoveDialog } from "./RemoveDialog.tsx";
export type { RemoveSign } from "./signs.ts";
export { Step } from "./Step.tsx";
export { TurnOn, TurnOnInBar, TurnOnMark } from "./TurnOn.tsx";
export { ChooseLong, Type, TypeAlone, TypeLong } from "./Type.tsx";
export { Checkbox as TickBox } from "../Checkbox.tsx";
export { RadioCards as ChooseCards } from "../RadioCards.tsx";
