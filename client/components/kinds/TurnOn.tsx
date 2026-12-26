import { useId, type MouseEvent, type ReactNode, type Ref } from "react";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import type { IconName } from "../Icon.tsx";
import { Spinner } from "../Loading.tsx";
import { SwitchTrack } from "../Switch.tsx";
import { atWork, PARTS, wear } from "./look.ts";
import { Press, Sign, Words, type Busy, type Keys, type OwnProps, type Why } from "./Press.tsx";
import { Said } from "./Said.tsx";
import type { IconPair, OwnIcon } from "./signs.ts";

/**
 * Turns one thing on or off, at once. It is named for what on means
 * ("Hidden", "Turn sound"), and the name never changes with the state. What
 * waits for a Save or a Send is a TickBox.
 *
 * The whole line taps, with the switch at its end, or under the words where
 * their longest one leaves it no room, as on a phone at 200%. `hint` is help
 * where a line under the name has no room: a mouse and a screen reader get
 * it, and a finger does not, so nothing may depend on it. `why` says why it
 * is off for now, and it keeps the focus then, so a keyboard reaches those
 * words. `busy` false says that it may have to wait for the server: the
 * spinner's room before the switch is kept. While it waits it keeps the
 * state it had, so `busyWords` are all that a screen reader hears of the tap.
 */
export function TurnOn(props: Busy & { ref?: Ref<HTMLButtonElement>; children: string; on: boolean; onChange(on: boolean): void; disabled?: boolean; why?: string; keys?: Keys; search?: string } & ({ help?: ReactNode; hint?: undefined } | { help?: undefined; hint?: string })) {
  const { on, busy, why } = props;
  const nameId = useId();
  const helpId = useId();
  const disabled = useHeld(props.disabled);
  const inert = !disabled && why !== undefined;
  const off = disabled || inert;
  const { style, ...marks } = wear("turnOn", off ? (on ? "offChosen" : "off") : busy ? atWork(on) : on ? "chosen" : "rest");
  const help = why ?? props.help;
  return (
    <>
      <button
        ref={props.ref}
        type="button"
        role="switch"
        {...marks}
        data-search={props.search}
        disabled={disabled}
        aria-checked={on}
        aria-labelledby={nameId}
        aria-describedby={help ? helpId : undefined}
        aria-description={help ? undefined : props.hint}
        aria-busy={busy ? true : undefined}
        aria-disabled={inert ? true : undefined}
        aria-keyshortcuts={props.keys?.aria}
        title={[props.hint, props.keys?.title].filter(Boolean).join(" ") || undefined}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          if (busy || inert) {
            e.preventDefault();
            return;
          }
          props.onChange(!on);
        }}
        style={{ ...style, display: "flex", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", gap: `${theme.space(1)}px ${theme.space(3)}px`, width: "100%", textAlign: "start" }}
      >
        <span data-lines="" style={{ flex: "1 1 min-content", minWidth: 0, display: "flex", flexDirection: "column", gap: theme.space(0.5), lineHeight: theme.leading.tight }}>
          <Words id={nameId} style={{ overflowWrap: "break-word" }}>
            {props.children}
          </Words>
          {help ? (
            <Words id={helpId} style={{ fontSize: theme.font.small, fontWeight: theme.weight.regular, lineHeight: theme.leading.body, color: off ? theme.color.textDisabled : theme.color.textMuted, overflowWrap: "break-word" }}>
              {help}
            </Words>
          ) : null}
        </span>
        <span style={{ flex: "none", display: "flex", alignItems: "center", gap: theme.space(3) }}>
          {busy === undefined ? null : <span style={{ flex: "none", width: theme.icon.sm }}>{busy ? <Spinner size={theme.icon.sm} /> : null}</span>}
          <SwitchTrack on={on} disabled={off} />
        </span>
      </button>
      <Said busy={busy} busyWords={props.busyWords} />
    </>
  );
}

/** The 26 x 16 switch of a tool's bar, whose edge is all of its box that a phone shows, so the knob says the state by its end. */
function SmallTrack(props: { on: boolean; off: boolean }) {
  const { on, off } = props;
  const look = PARTS.track[off ? (on ? "offChosen" : "off") : on ? "chosen" : "rest"];
  return (
    <span aria-hidden style={{ flex: "none", position: "relative", width: 26, height: 16, borderRadius: theme.radius.pill, borderWidth: theme.line.border, borderStyle: "solid", backgroundColor: look.backgroundColor, borderColor: look.borderColor }}>
      <span data-knob="" style={{ position: "absolute", top: 2, left: on ? 12 : 2, width: 10, height: 10, borderRadius: theme.radius.round, backgroundColor: look.knob }} />
    </span>
  );
}

/**
 * A TurnOn in a tool's bar, or beside a few boxes. `icons` are the two forms
 * of one icon, such as a speaker and a crossed speaker: a box whose icon
 * changes with the state while its words stay. On it is also lit, so it
 * reads without the icon.
 *
 * Where no icon has two such forms, leave `icons` out: words and a small
 * switch with no box around them, since a switch in a button reads as two
 * controls.
 *
 * A tool's options stand in one line over the map, and what finds no room
 * there waits behind three dots, a tap further. So there the icon may stand
 * `alone`, with `children` as its name, and one without two such icons is
 * `lit`: a box that fills and takes a ring while it is on, in place of a
 * switch, whose 34 px would push another option out.
 *
 * `once` is for what holds for one deed and then lets go by itself, such as
 * the next drag. A switch would promise to stay, so this is a lit button
 * that is pressed, and its words say how long it holds.
 *
 * `patched` is for the place beside a ChooseOne that may be empty, such as
 * Secret beside Adv and Dis: it has that one's fill in place of an edge.
 */
export function TurnOnInBar(props: Omit<OwnProps, "onClick"> & Why & { children: string; on: boolean; onChange(on: boolean): void } & ({ icons?: IconPair; alone?: undefined; lit?: undefined; patched?: undefined } | { icons: IconPair; alone: true; lit?: undefined; patched?: undefined } | { icons: IconPair; alone?: undefined; lit?: undefined; patched: true } | { icons?: undefined; alone?: undefined; lit: true; patched?: undefined; once?: true })) {
  const { children, icons, alone, lit, patched, once, on, onChange, ...rest } = { once: undefined, ...props };
  const says = once ? { "aria-pressed": on } : { role: "switch", "aria-checked": on };
  const off = useHeld(rest.disabled);
  const boxed = icons !== undefined || lit === true;
  const face = lit ? { words: children } : icons ? { before: <Sign name={on ? icons.on : icons.off} />, words: children } : { words: children, after: <SmallTrack on={on} off={off} /> };
  return <Press {...rest} kind={patched ? "turnOnPatch" : boxed ? "turnOnBar" : "turnOnWords"} state={on ? "chosen" : "rest"} {...says} face={face} alone={alone ? { icon: on ? icons.on : icons.off, name: children } : undefined} onClick={() => onChange(!on)} />;
}

/** A TurnOn in a text's own bar, such as bold: the lit icon, with `children` as its name. */
export function TurnOnMark(props: Omit<OwnProps, "onClick"> & { children: string; icon: OwnIcon; on: boolean; onChange(on: boolean): void }) {
  const { children, icon, on, onChange, ...rest } = props;
  return <Press {...rest} kind="turnOnIcon" state={on ? "chosen" : "rest"} aria-pressed={on} face={{}} alone={{ icon: icon satisfies IconName, name: children }} onClick={() => onChange(!on)} />;
}
