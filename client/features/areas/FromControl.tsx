import { useEffect, useId, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Icon } from "../../components/Icon.tsx";
import { wear } from "../../components/kinds/look.ts";
import { SIGNS } from "../../components/kinds/signs.ts";
import { SmallTrack } from "../../components/kinds/TurnOn.tsx";
import { Popover, usePopover } from "../../components/Popover.tsx";
import { theme } from "../../lib/theme.ts";
import { POPOVER_MIN } from "../../pages/optionsLayout.ts";
import { Portrait } from "../encounter/parts.tsx";
import { ChoiceRows, chipLook, Labelled, StableWords, useOpenInSlot, usePopoverFrame, useSlotPlace, type RowOption, type SlotForm } from "../measure/controls.tsx";
import { OptTurnOn } from "../measure/optionKinds.tsx";
import type { AreaCreature, FromControl as FromState } from "./caster.ts";

/**
 * The area tool's From control (docs/design/design-v1-area-from-character.md
 * 3.2): who the area comes from, first in its row.
 *
 * - One creature: a switch, "From Thorn", with a fixed name.
 * - Two or more: a choice chip whose words are the value, "From Pip" or
 *   "No caster", drawn at the widest of them, whose "Cast from" popover
 *   lists them with their pictures, and No caster last.
 * - None of the player's creatures here: the toggle, disabled, still a Tab
 *   stop described by the reason, so the row never changes shape when a
 *   creature comes or goes.
 *
 * All three are one button, so focus stays on it when a companion arrives
 * and the toggle becomes the chip. Its compact form is a 44 px square
 * holding the creature's picture. A long name ends in an ellipsis past
 * about ten characters, so it never sets the row's width, and the whole
 * name stays in the control's name and tooltip.
 */

export type ShownFrom = Exclude<FromState, { form: "none" }>;

export const NO_CREATURE = "None of your creatures is on this scene.";

/** The radio value of No caster: no token id is empty. */
const NONE = "";

export function FromControl(props: { control: ShownFrom; onPick(offer: AreaCreature | null): void }) {
  const place = useSlotPlace();
  if (place?.at === "measure") return <span {...look(props.control, place.form, false)}>{face(props.control, place.form, false)}</span>;
  if (place?.at === "more" || place?.at === "popover") return <FromInMore {...props} />;
  return <LiveFrom {...props} form={place?.form ?? "full"} />;
}

function LiveFrom(props: { control: ShownFrom; onPick(offer: AreaCreature | null): void; form: SlotForm }) {
  const { control, onPick } = props;
  const handle = usePopover({ kind: "dialog" });
  const frame = usePopoverFrame();
  const reasonId = useId();
  const chip = control.form === "chip";
  const disabled = control.form === "disabled";
  useOpenInSlot(handle.open);
  // A companion leaving turns the chip back into the toggle, and its popover goes with it.
  const { open, close } = handle;
  useEffect(() => {
    if (!chip && open) close("state");
  }, [chip, open, close]);
  const words = wordsOf(control);
  return (
    <>
      <button
        type="button"
        ref={handle.anchorProps.ref}
        aria-label={words}
        role={chip ? undefined : "switch"}
        aria-checked={chip ? undefined : control.form === "toggle" && control.on}
        aria-haspopup={chip ? "dialog" : undefined}
        aria-expanded={chip ? open : undefined}
        aria-controls={chip ? handle.anchorProps["aria-controls"] : undefined}
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? reasonId : undefined}
        title={disabled ? NO_CREATURE : control.form === "toggle" ? `Cast areas from ${control.offer.name}` : words}
        onClick={(e) => {
          if (control.form === "chip") handle.anchorProps.onClick(e);
          else if (control.form === "toggle") onPick(control.on ? null : control.offer);
        }}
        {...look(control, props.form, open)}
      >
        {face(control, props.form, open)}
      </button>
      {disabled ? (
        <span id={reasonId} hidden>
          {NO_CREATURE}
        </span>
      ) : null}
      {control.form === "chip" ? (
        <Popover handle={handle} side="above" bound={frame.bound} rise={frame.rise} gap={frame.gap} minHeight={POPOVER_MIN} title="Cast from">
          <PickRows control={control} onPick={onPick} close={() => close("pick")} />
        </Popover>
      ) : null}
    </>
  );
}

/**
 * The chip's rows. A pick closes the popover: a pointer's click on a row,
 * or Enter or Space on one. The arrows move the choice and leave it open,
 * as every choice popover does (docs/design/design-v1-tool-options.md 7.5).
 */
function PickRows(props: { control: Extract<ShownFrom, { form: "chip" }>; onPick(offer: AreaCreature | null): void; close?: () => void }) {
  const { control, close } = props;
  const isRadio = (t: EventTarget): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === "radio";
  const onClick = (e: ReactMouseEvent) => {
    if (close && e.detail > 0 && isRadio(e.target)) close();
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!close || (e.key !== "Enter" && e.key !== " ") || !isRadio(e.target)) return;
    e.preventDefault();
    if (!e.target.checked) e.target.click();
    close();
  };
  const options: RowOption<string>[] = [
    ...control.offers.map(
      (o): RowOption<string> => ({ value: o.tokenId, label: o.name, picture: <Picture creature={o} />, ...(o.kind === "companion" ? { detail: "companion" } : {}) }),
    ),
    { value: NONE, label: "No caster", picture: <Icon name="noCaster" size={theme.layout.options.disk} /> },
  ];
  return (
    <div onClick={onClick} onKeyDown={onKeyDown} style={{ display: "contents" }}>
      <ChoiceRows label="Cast from" value={control.on ?? NONE} options={options} onChange={(v) => props.onPick(control.offers.find((o) => o.tokenId === v) ?? null)} />
    </div>
  );
}

/** In ⋯, where the fit sends it only when even the priority-1 controls do not fit: a row, or the chip's rows under its title. */
function FromInMore(props: { control: ShownFrom; onPick(offer: AreaCreature | null): void }) {
  const { control, onPick } = props;
  if (control.form === "chip") {
    return (
      <Labelled label="Cast from">
        <PickRows control={control} onPick={onPick} />
      </Labelled>
    );
  }
  if (control.form === "disabled") {
    return (
      <OptTurnOn on={false} why={NO_CREATURE} onChange={() => undefined}>
        {wordsOf(control)}
      </OptTurnOn>
    );
  }
  return (
    <OptTurnOn on={control.on} onChange={(on) => onPick(on ? control.offer : null)}>
      {wordsOf(control)}
    </OptTurnOn>
  );
}

/** Its whole words, which are its name: "From Thorn", "No caster" or "From you". */
function wordsOf(control: ShownFrom): string {
  if (control.form === "toggle") return `From ${control.offer.name}`;
  if (control.form === "disabled") return control.name === null ? "From you" : `From ${control.name}`;
  const on = control.offers.find((o) => o.tokenId === control.on);
  return on ? `From ${on.name}` : "No caster";
}

/** "From Thorn", with a long name cut at theme.layout.options.name. */
function FromWords(props: { name: string | null }) {
  if (props.name === null) return <span style={{ whiteSpace: "nowrap" }}>From you</span>;
  return (
    <span style={{ whiteSpace: "nowrap" }}>
      From{" "}
      <span style={{ display: "inline-block", maxWidth: theme.layout.options.name, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", verticalAlign: "top" }}>
        {props.name}
      </span>
    </span>
  );
}

function face(control: ShownFrom, form: SlotForm, open: boolean): ReactNode {
  const chip = control.form === "chip";
  if (form === "compact") {
    return (
      <>
        <CompactPicture control={control} />
        {chip ? (
          // As the toolbar's menu buttons carry it (docs/design/design-v1-tool-options.md 5.1).
          <span aria-hidden style={{ position: "absolute", top: theme.space(0.5), right: theme.space(0.5), display: "grid" }}>
            <Icon name={open ? SIGNS.opened : SIGNS.opens} size={theme.icon.sm - 4} />
          </span>
        ) : null}
      </>
    );
  }
  if (control.form !== "chip") {
    const off = control.form === "disabled";
    return (
      <>
        <FromWords name={off ? control.name : control.offer.name} />
        <SmallTrack on={!off && control.on} off={off} />
      </>
    );
  }
  const current = control.offers.find((o) => o.tokenId === control.on);
  return (
    <>
      <StableWords current={current ? <FromWords name={current.name} /> : "No caster"} all={[...control.offers.map((o) => <FromWords key={o.tokenId} name={o.name} />), "No caster"]} />
      <Icon name={open ? SIGNS.opened : SIGNS.opens} size="sm" />
    </>
  );
}

function CompactPicture(props: { control: ShownFrom }) {
  const { control } = props;
  if (control.form === "toggle") {
    return (
      <Marked state={control.on ? "on" : "off"}>
        <Picture creature={control.offer} />
      </Marked>
    );
  }
  if (control.form === "disabled") {
    return control.characterId !== undefined ? (
      <Marked state="disabled">
        <Portrait entry={{ characterId: control.characterId, label: control.name ?? "" }} size={theme.layout.options.disk} ring={theme.color.textDisabled} ink={theme.color.textDisabled} />
      </Marked>
    ) : (
      <Icon name="noCaster" size={theme.layout.options.disk} />
    );
  }
  const on = control.offers.find((o) => o.tokenId === control.on);
  return on ? <Picture creature={on} /> : <Icon name="noCaster" size={theme.layout.options.disk} />;
}

/**
 * The square's words are gone, so its picture says the state as well as its
 * fill does (WCAG 1.4.1): on, the portrait as it is. Off, the portrait
 * faded under the no-caster slash. Disabled, grey under a slash in the
 * disabled text color, with the dim outline of a chosen option that cannot
 * change (lib/kindLooks.ts offChosen). It keeps full opacity, since the tokens
 * forbid fading a disabled control (D-261101-302).
 */
function Marked(props: { state: "on" | "off" | "disabled"; children: ReactNode }) {
  const { state } = props;
  return (
    <span data-rvtt-from={state} style={{ position: "relative", display: "grid", placeItems: "center" }}>
      <span style={{ display: "grid", opacity: state === "off" ? 0.5 : 1, filter: state === "disabled" ? "grayscale(1)" : undefined }}>{props.children}</span>
      {state === "on" ? null : (
        <span aria-hidden style={{ position: "absolute", inset: -(SLASH - theme.layout.options.disk) / 2, display: "grid", placeItems: "center" }}>
          <Icon name="noCaster" size={SLASH} />
        </span>
      )}
    </span>
  );
}

/** The slash's circle stands just outside the 24 px portrait. */
const SLASH = 32;

/** The creature's portrait as the tracker draws it: the token's image, else its character's, else initials. */
function Picture(props: { creature: AreaCreature }) {
  const { creature } = props;
  return <Portrait entry={{ tokenId: creature.tokenId, ...(creature.characterId !== undefined ? { characterId: creature.characterId } : {}), label: creature.name }} size={theme.layout.options.disk} />;
}

/**
 * The look of what a tap does: the toggle is words with a small switch, as a
 * tool's other options are (components/kinds/TurnOn.tsx TurnOnInBar), and
 * the chip is a value chip (controls.tsx chipLook). Both are a 44 px square
 * in the compact form, where the toggle's box fills while it is on, over the
 * picture's two forms.
 */
function look(control: ShownFrom, form: SlotForm, open: boolean) {
  const square = form === "compact";
  if (control.form === "chip") {
    const { style, ...marks } = chipLook(open, false);
    return { ...marks, style: square ? { ...style, ...SQUARE } : style };
  }
  const { style, ...marks } = wear(square ? "turnOnBar" : "turnOnWords", control.form === "disabled" ? "off" : control.on ? "chosen" : "rest");
  return { ...marks, style: { ...style, ...(square ? SQUARE : TOGGLE) } };
}

const TOGGLE: CSSProperties = { flex: "none", boxSizing: "border-box", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(2) };
const SQUARE: CSSProperties = { flex: "none", boxSizing: "border-box", position: "relative", display: "grid", placeItems: "center", width: theme.touch, height: theme.touch, padding: 0 };
