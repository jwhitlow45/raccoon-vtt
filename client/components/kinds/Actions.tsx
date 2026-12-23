import { useContext, type ReactNode } from "react";
import { busyFaces, Press, Sign, type Busy, type Face, type OwnProps, type Why } from "./Press.tsx";
import { playersSign, SIGNS, type OwnIcon, type Players } from "./signs.ts";
import { TurnContext } from "./stand.ts";

/** What stands before the words: what the control is about, or the eye where it shows something to players. */
type Lead = { icon?: OwnIcon; players?: undefined } | { icon?: undefined; players?: Players };

function leadIcon(lead: { icon?: OwnIcon; players?: Players }) {
  return lead.players ? playersSign(lead.players) : lead.icon;
}

function leadSign(lead: { icon?: OwnIcon; players?: Players }): ReactNode {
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

/** What it shows now over all else it can show: its other faces and its busy one. */
function allFaces(lead: { icon?: OwnIcon; players?: Players }, words: string, busy: { busy?: boolean; busyWords?: string }, faces: Faces["faces"] = []): { face: Face; others: (Face | null)[] } {
  const now = busyFaces({ before: leadSign(lead), words }, busy as Busy);
  return { face: now.face, others: [...now.others, ...faces.map((f) => ({ before: leadSign(f), words: f.words }))] };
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
export function Main(props: OwnProps & Lead & Busy & Faces & Why & { children: string; solid?: boolean; submit?: boolean; href?: string }) {
  const { icon, players, busy, busyWords, faces, children, solid = true, ...rest } = props;
  const turn = useContext(TurnContext);
  return <Press {...rest} kind={(turn ?? solid) ? "main" : "act"} {...allFaces({ icon, players }, children, { busy, busyWords }, faces)} busy={busy} />;
}

/**
 * Does something now, and is named by a verb. Three dots end its words
 * where it asks for more before it does anything ("Change image...").
 *
 * `menu` is the form of a menu's line, as wide as the menu. An icon stands
 * alone only for a meaning everyone knows, with `children` as its name:
 * `boxed` in a bar among other boxes, `bare` in a list, a row or a header,
 * where a box would crowd.
 */
export function Act(props: OwnProps & Lead & Busy & Faces & Why & { children: string; menu?: boolean; alone?: "boxed" | "bare"; submit?: boolean; href?: string }) {
  const { icon, players, busy, busyWords, faces, children, menu, alone, ...rest } = props;
  const lone = alone ? leadIcon({ icon, players }) : undefined;
  if (lone) return <Press {...rest} kind={alone === "boxed" ? "act" : "actIcon"} face={{}} alone={{ icon: lone, name: children }} busy={busy} />;
  return <Press {...rest} kind={menu ? "actLine" : "act"} {...allFaces({ icon, players }, children, { busy, busyWords }, faces)} busy={busy} start={menu} />;
}

/**
 * Backs out or closes, and changes nothing: Cancel, Back, Close, Dismiss,
 * and Done where everything is saved already. Words alone, so it stands
 * beside another control or in a header. What throws work away is a Remove,
 * and what saves is a Main.
 *
 * `sign` is the form of a header: the arrow or the cross alone, with
 * `children` as its name. A question that asks before a deed has the words
 * and no cross.
 */
export function Leave(props: OwnProps & { children: string; sign?: "back" | "close" }) {
  const { children, sign, ...rest } = props;
  if (sign) return <Press {...rest} kind="leaveIcon" face={{}} alone={{ icon: SIGNS[sign], name: children }} />;
  return <Press {...rest} kind="leave" face={{ words: children }} />;
}

/**
 * Puts in an empty place to fill, and saves nothing yet: a line of a list, a
 * second damage. It stands where the new thing will appear, at the end of
 * its list. What creates and saves at once is an Act, with no plus.
 */
export function Add(props: OwnProps & { children: string }) {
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
