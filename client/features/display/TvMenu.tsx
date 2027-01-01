import { useId, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { opensStep } from "../../components/kinds/asking.ts";
import { shareOf } from "../../components/kinds/choiceLine.ts";
import { framed, wear } from "../../components/kinds/look.ts";
import { Words } from "../../components/kinds/Press.tsx";
import { SIGNS, type OwnIcon } from "../../components/kinds/signs.ts";
import { Spinner } from "../../components/Loading.tsx";
import { FOCUS_ON_ACCENT } from "../../components/looks.ts";
import { SwitchTrack } from "../../components/SwitchTrack.tsx";
import { useTooltip } from "../../components/Tooltip.tsx";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import type { KindName, KindState } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { BAR_WORDS, barGap } from "./handoutFit.ts";
import type { BarButton } from "./logic.ts";
import { TV_LOOKS, tvLooksAt } from "./tvLooks.ts";
import { TV_ICON, TV_SIGN, TV_TEXT } from "./tvType.ts";

/*
 * The controls of the display's menu and of its handout bar, one per thing a
 * tap can do, as components/kinds has them for the rest of the app. They wear
 * the same looks at the TV's size (tvLooks.ts), and are items of a menu, so a
 * remote's arrow keys go from one to the next (DisplayRoom.tsx useMenu) and a
 * screen reader hears a menu.
 */

/**
 * For the box around them. The ring that shows where the arrow keys are is as
 * wide as the couch needs (globals.css [data-tv-ring]), and in the color of
 * the words: in the accent, a choice that only has the focus would pass for
 * the one that is picked.
 */
export const TV_RING: { "data-tv-ring": ""; style: CSSProperties } = { "data-tv-ring": "", style: { ["--rvtt-focus" as string]: FOCUS_ON_ACCENT } };

/** The wide ring of a choice, as far inside its edge as the app's own is, so the 2 px edge of the picked one still shows around it. */
const RING_INSIDE = { "--rvtt-ring-offset": "-6px" };
/** Around a line without a box, clear of the words that start on its edge. */
const RING_CLEAR = { "--rvtt-ring-offset": "4px" };

const CENTERED: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(2), textAlign: "center", lineHeight: theme.leading.tight };

type Pressed = (e: MouseEvent<HTMLButtonElement>) => void;

/**
 * A row of the menu: its name, and beside it what it sets. The names share a
 * column, so all that is set starts on one edge. Where the menu is too narrow
 * for the two, the name stands above (globals.css .rvtt-tv-row). `unnamed` is
 * for the menu's first row, whose two choices say all of it.
 */
export function TvRow(props: { name: string; unnamed?: boolean; children: ReactNode }) {
  return (
    <div role="group" aria-label={props.name} className={props.unnamed ? undefined : "rvtt-tv-row"}>
      {props.unnamed ? null : <span style={{ display: "flex", alignItems: "center", fontSize: TV_TEXT.body, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight }}><Words>{props.name}</Words></span>}
      {props.children}
    </div>
  );
}

/** What a choice has beside its words: its two paddings and its two edges. In a named row, which has less room, they are close. */
const SIDES = 2 * theme.space(4) + 2;
const CLOSE_SIDES = 2 * theme.space(1) + 2;

/** Exactly one of a few, at once: one frame around all, and a ring on the picked one. */
export function TvChoose<V extends string | number>(props: { value: V; choices: readonly { value: V; label: string; describedBy?: string }[]; close?: boolean; onChange(value: NoInfer<V>): void }) {
  const { choices, close } = props;
  return (
    <div data-kind-frame="" style={{ ...framed(false), display: "flex", flexWrap: "wrap" }}>
      {choices.map((c) => {
        const picked = c.value === props.value;
        const { style, ...marks } = wear("choose", picked ? "chosen" : "rest", TV_LOOKS.choose);
        return (
          <button key={String(c.value)} type="button" role="menuitemradio" {...marks} aria-checked={picked} aria-describedby={c.describedBy} onClick={() => props.onChange(c.value)} style={{ ...style, ...CENTERED, ...RING_INSIDE, backgroundClip: "padding-box", whiteSpace: "nowrap", ...(close ? { paddingInline: theme.space(1) } : null), ...shareOf(choices, c, close ? CLOSE_SIDES : SIDES) }}>
            <Words>{c.label}</Words>
          </button>
        );
      })}
    </div>
  );
}

/** One thing on or off, at once, named for what on means: its words, and a switch at the end of its line. */
export function TvTurnOn(props: { on: boolean; onChange(on: boolean): void; children: string }) {
  const { on } = props;
  const { style, ...marks } = wear("turnOn", on ? "chosen" : "rest", TV_LOOKS.turnOn);
  return (
    <button type="button" role="menuitemcheckbox" {...marks} aria-checked={on} onClick={() => props.onChange(!on)} style={{ ...style, ...RING_CLEAR, display: "flex", alignItems: "center", justifyContent: "space-between", gap: theme.space(3), width: "100%", textAlign: "start", lineHeight: theme.leading.tight }}>
      <Words>{props.children}</Words>
      <SwitchTrack on={on} />
    </button>
  );
}

/** What every one with words is made of: its look, a sign before the words, and the two in the middle. */
function Deed(props: { ref?: Ref<HTMLButtonElement>; kind: KindName; state?: KindState; sign?: IconName; busy?: boolean; disabled?: boolean; describedBy?: string; grow?: boolean; onClick: Pressed; children: string }) {
  const { kind, state = "rest", sign, busy } = props;
  const { style, ...marks } = wear(kind, props.disabled ? "off" : state, TV_LOOKS[kind]);
  return (
    <button ref={props.ref} type="button" role="menuitem" {...marks} disabled={props.disabled} aria-busy={busy ? true : undefined} aria-describedby={props.describedBy} onClick={busy ? undefined : props.onClick} style={{ ...style, ...CENTERED, ...(props.grow ? { flex: "1 1 auto" } : null), ...(busy ? { cursor: "default" } : null) }}>
      {busy ? <Spinner size={TV_SIGN} /> : sign ? <Icon name={sign} size={TV_SIGN} /> : null}
      <Words>{props.children}</Words>
    </button>
  );
}

/** Does something now. It shares its line with the others there. */
export function TvAct(props: { icon: OwnIcon; describedBy?: string; onClick(): void; children: string }) {
  return (
    <Deed kind="act" sign={props.icon} describedBy={props.describedBy} grow onClick={props.onClick}>
      {props.children}
    </Deed>
  );
}

/** Opens the question that a TvQuestion asks. Red words, and the door of what leaves. */
export function TvLeaves(props: { ref: Ref<HTMLButtonElement>; onClick(): void; children: string }) {
  return (
    <Deed ref={props.ref} kind="remove" sign={SIGNS.door} onClick={props.onClick}>
      {opensStep(props.children)}
    </Deed>
  );
}

/**
 * What asks before the display is gone for good: what is lost, then Cancel
 * beside the deed, as a RemoveStep of the app asks (components/kinds/
 * Remove.tsx). It stands over the button that opened it. The menu grows
 * upward from the foot of the screen, so that button stays where it was
 * pressed and neither answer comes up under the finger.
 *
 * `cancel` takes the focus as it opens (DisplayRoom.tsx), so OK on a remote
 * pressed twice says no.
 */
export function TvQuestion(props: { about: string; lost: string; cancel: Ref<HTMLButtonElement>; busy: boolean; onLeave(): void; onRemove(): void; children: string }) {
  const answers = useAnswersOnceRead(props.about);
  const lostId = useId();
  return (
    <div role="group" aria-labelledby={lostId} style={{ display: "grid", gap: theme.space(2) }}>
      <p id={lostId} style={{ margin: 0, fontSize: TV_TEXT.body, lineHeight: theme.leading.body }}>
        {props.lost}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: theme.space(2) }}>
        <Deed ref={props.cancel} kind="leave" disabled={props.busy} onClick={props.onLeave}>
          Cancel
        </Deed>
        <Deed kind="remove" state="armed" sign={SIGNS.door} busy={props.busy} onClick={(e) => (answers(e.timeStamp) ? props.onRemove() : undefined)}>
          {props.children}
        </Deed>
      </div>
    </div>
  );
}

/** Each button of a handout's bar, by its place in the keys' order (logic.ts BAR_BUTTONS): a box for what steps the pages, and none for Close, which leaves. */
const BAR_LOOKS = { previous: { kind: "act", icon: "arrowLeft" }, next: { kind: "act", icon: "arrowRight" }, close: { kind: "leave", icon: SIGNS.close } } as const satisfies Record<BarButton, { kind: KindName; icon: IconName }>;

/** A button of the handout's bar at a Text size, its sign before its words, or `alone` where the bar has no room for them. `onClick` is told when the press was made. */
export function TvBarButton(props: { is: BarButton; size: number; alone?: boolean; disabled?: boolean; onClick(at: number): void }) {
  const { is, size, alone } = props;
  const { kind, icon } = BAR_LOOKS[is];
  const { style, ...marks } = wear(kind, props.disabled ? "off" : "rest", tvLooksAt(size)[kind]);
  const words = BAR_WORDS[is];
  const tooltip = useTooltip(words);
  return (
    <>
      <button type="button" data-bar={is} {...marks} {...(alone ? { "aria-label": words, ...tooltip.anchor() } : null)} disabled={props.disabled} onClick={(e) => props.onClick(e.timeStamp)} style={{ ...style, ...CENTERED, gap: barGap(size), whiteSpace: "nowrap", ...(alone ? { paddingInline: 0 } : null) }}>
        <Icon name={icon} size={(alone ? TV_ICON : TV_SIGN) * size} />
        {alone ? null : <Words>{words}</Words>}
      </button>
      {alone ? tooltip.tip : null}
    </>
  );
}
