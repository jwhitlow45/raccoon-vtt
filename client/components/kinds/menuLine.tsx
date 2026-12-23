import type { CSSProperties, ReactNode } from "react";
import type { KindState } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { asQuestion, opensStep } from "./asking.ts";
import { wear } from "./look.ts";
import { Faces, Sign, type Face } from "./Press.tsx";
import { playersSign, SIGNS, type OwnIcon, type Players, type RemoveSign } from "./signs.ts";

/**
 * A line of a menu that does something, an Act or a Remove, as the app's
 * Menu draws it (components/Menu.tsx). The menu owns the element, its focus,
 * its keys and the question of a Remove, so this says only how the line
 * looks and what it holds.
 */
export type MenuDeed = {
  title: string;
  /** "act" does something now, and three dots end its title where it asks for more first. "remove" takes something away. */
  kind: "act" | "remove";
  /** What an act's line is about, or the eye where it shows something to players or takes it back. */
  icon?: OwnIcon;
  players?: Players;
  /** What stands before a remove's words, a bin unless given. */
  sign?: RemoveSign;
  /**
   * How a remove asks, as in Remove.tsx. "again", the default: the first tap
   * turns the line's own words into a question and the menu stays, and the
   * second picks. "step": its words end in dots, and the pick opens what
   * asks. "undo": the pick is made at once, and the app offers Undo.
   */
  asks?: "again" | "step" | "undo";
  /** `false` on one that may wait keeps the spinner's room. */
  busy?: boolean;
};

export function menuLine(it: MenuDeed, at: { off?: boolean; armed?: boolean } = {}): { marks: Record<`data-${string}`, string | undefined>; style: CSSProperties; words: ReactNode } {
  const remove = it.kind === "remove";
  const state: KindState = at.off ? "off" : it.busy ? "busy" : at.armed ? "armed" : "rest";
  const { style, ...marks } = wear(remove ? "removeLine" : "actLine", state);
  const icon = remove ? SIGNS[it.sign ?? "bin"] : it.players ? playersSign(it.players) : it.icon;
  const before = icon ? <Sign name={icon} /> : undefined;
  const own: Face = { before, words: remove && it.asks === "step" ? opensStep(it.title) : it.title };
  const question: Face = { before, words: asQuestion(it.title) };
  return {
    marks,
    style: { ...style, ...LINE },
    // The question's room is kept from the start, since the menu takes its width once, as it opens.
    words: (
      // A flex box, since the words would stand on the baseline of a line of text, off the middle.
      <span style={{ display: "flex", flex: "1 1 auto", minWidth: 0 }}>
        <Faces face={at.armed ? question : own} others={remove && (it.asks ?? "again") === "again" ? [own, question] : []} busy={it.busy} start />
      </span>
    ),
  };
}

/** Its words start where those of the menu's other rows and headings do. */
const LINE: CSSProperties = { display: "flex", alignItems: "center", gap: theme.space(2), paddingInline: theme.space(3), textAlign: "start", lineHeight: theme.leading.tight, overflowWrap: "break-word" };
