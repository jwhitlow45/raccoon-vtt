import { useContext, type ReactNode } from "react";
import { Press, Sign, type Busy, type OnWhy, type OwnProps, type Why } from "./Press.tsx";
import { playersSign, SIGNS, type ActSign, type OwnIcon, type Players } from "./signs.ts";
import { TurnContext } from "./stand.ts";

/** What stands before the words: what the control is about, or the eye where it shows something to players. */
export type Lead = { icon?: OwnIcon; players?: undefined } | { icon?: undefined; players?: Players };

function leadIcon(lead: { icon?: OwnIcon; players?: Players }) {
  return lead.players ? playersSign(lead.players) : lead.icon;
}

export function leadSign(lead: { icon?: OwnIcon; players?: Players }): ReactNode {
  const name = leadIcon(lead);
  return name ? <Sign name={name} /> : undefined;
}

/**
 * What a control whose words, icon or eye change with the state shows over
 * time, such as Save and then Saved. List every face, the one it shows now
 * too, so the list is one constant: it is as wide as the widest of them from
 * the start, and a change moves nothing beside it.
 */
type Faces = { faces?: readonly (Lead & { words: string })[] };

function faceOf(lead: { words: string; icon?: OwnIcon; players?: Players }) {
  return { before: leadSign(lead), words: lead.words };
}

/**
 * Does what this area is for: Send, Save, Place on the map. At most one in a
 * card, a dialog or a sheet, and it is the only control in the solid accent.
 * No clear one? Then use Act for all.
 *
 * Of two steps, such as Save and then Place on the map, the solid look moves
 * with the state while both keep their place, their width and the focus. In
 * one row ActionRow's `turn` says whose turn it is. Where the two stand
 * apart, each has `solid`, one with the state and one with its opposite
 * (`solid={!heal}` and `solid={heal}`). The other has the box of an Act.
 */
export function Main(props: OwnProps & Lead & Busy & Faces & Why & OnWhy & { children: string; solid?: boolean; submit?: boolean; href?: string; download?: string }) {
  const { icon, players, faces, children, solid = true, ...rest } = props;
  const turn = useContext(TurnContext);
  return <Press {...rest} kind={(turn ?? solid) ? "main" : "act"} face={faceOf({ words: children, icon, players })} others={faces?.map(faceOf)} />;
}

/**
 * Does something now, and is named by a verb. Three dots end its words
 * where it asks for more before it does anything ("Change image...").
 *
 * An icon stands alone only for a meaning everyone knows, with `children` as
 * its name: `boxed` in a bar among other boxes, `bare` in a list, a row or a
 * header, where a box would crowd. In a menu it is an item of kind "act"
 * (components/Menu.tsx).
 *
 * `quiet` has no box, for what helps a value beside it: Copy, Show password,
 * Select all. It always has an icon of its own, since words alone are a
 * Leave. It is never what a card is for, and two never stand in a row.
 *
 * `line` is a line of a popover that lists what a tool can do, with the look
 * of a menu's line, where the popover is no Menu since fields and choices
 * stand in it too. It has no box, so it always wears a sign: beside a
 * setting or a text, words alone don't say that a tap does something. A
 * `line="list"` stands among nothing but such lines, and needs none.
 */
export function Act(props: OwnProps & Busy & Faces & Why & OnWhy & { children: string; submit?: boolean; href?: string; download?: string } & ((Lead & { alone?: "boxed" | "bare"; quiet?: undefined; line?: undefined }) | { quiet: true; icon: OwnIcon; players?: undefined; alone?: undefined; line?: undefined } | (ActSign & { line: true; alone?: undefined; quiet?: undefined }) | { line: "list"; icon?: undefined; players?: undefined; alone?: undefined; quiet?: undefined })) {
  const { icon, players, faces, children, alone, quiet, line, ...rest } = props;
  const lone = alone ? leadIcon({ icon, players }) : undefined;
  if (lone) return <Press {...rest} kind={alone === "boxed" ? "act" : "actIcon"} face={{}} alone={{ icon: lone, name: children }} />;
  return <Press {...rest} kind={line ? "actLine" : quiet ? "actQuiet" : "act"} line={line !== undefined} edges={quiet ? { start: icon } : undefined} face={faceOf({ words: children, icon, players })} others={faces?.map(faceOf)} />;
}

/**
 * Backs out or closes, and saves and deletes nothing: Cancel, Back, Close,
 * Dismiss, and Done where everything is saved already. Words alone, so it
 * stands beside another control or in a header. What throws work away is a
 * Remove, and what saves is a Main.
 *
 * `sign` is the form of a header: the arrow or the cross alone, with
 * `children` as its name. A question that asks before a deed has the words
 * and no cross. The cross also ends a row of a list that is not saved yet,
 * and takes the row out of it, such as a track out of a playlist before its
 * Save. The track itself stays in the library. And it stands for a task's
 * Cancel in a tool's options row too narrow for the word
 * (measure/optionKinds.tsx).
 *
 * `folds` puts the arrow up before the words, for what folds away the thing
 * it stands under, which an Act or a Main opened: Hide the player link.
 *
 * `line` is a line of a popover that lists what a tool can do, as an Act's,
 * and wears the cross before its words.
 */
export function Leave(props: OwnProps & { children: string } & ({ sign?: "back" | "close"; folds?: undefined; line?: undefined } | { sign?: undefined; folds: true; line?: undefined } | { sign?: undefined; folds?: undefined; line: true })) {
  const { children, sign, folds, line, ...rest } = props;
  if (sign) return <Press {...rest} kind="leaveIcon" face={{}} alone={{ icon: SIGNS[sign], name: children }} />;
  return <Press {...rest} kind={line ? "actLine" : "leave"} line={line} face={{ before: folds ? <Sign name={SIGNS.opened} /> : line ? <Sign name={SIGNS.close} /> : undefined, words: children }} />;
}

/**
 * Puts in an empty place to fill, and saves nothing yet: a line of a list, a
 * second damage. It stands where the new thing will appear, at the end of
 * its list. What creates and saves at once is an Act, with no plus.
 *
 * A list that is full gives its `why`, and the same words stand under the
 * Add. It takes no `disabled`, which would leave people to guess.
 */
export function Add(props: Omit<OwnProps, "disabled"> & Why & { children: string }) {
  const { children, ...rest } = props;
  return <Press {...rest} kind="add" face={{ before: <Sign name={SIGNS.add} />, words: children }} edges={{ start: SIGNS.add }} />;
}

/**
 * Types a ready value into the field beside it, which you can still edit: a
 * die, a usual difficulty. It never stays marked. What applies the value at
 * once is an Act, and a value that stays marked is a ChooseOne.
 */
export function FillIn(props: OwnProps & { children: string }) {
  const { children, ...rest } = props;
  return <Press {...rest} kind="fillIn" face={{ words: children }} />;
}
