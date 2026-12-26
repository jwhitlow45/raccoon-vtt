import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MAX_LIGHT_FT, type Token, type TokenLight } from "#shared/model.ts";
import { Act, ChooseOne, Leave, Open, TypeAlone, type Choice } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { isComposing } from "../../lib/composing.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { useSelectAgain } from "../../lib/selectAgain.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { CARRIED_LIGHTS, clampFeet, isCustom, lightText, presetOf } from "./presets.ts";
import { radiusCapFt } from "./reach.ts";

/** What a card shows of Light: its button alone, its choices too, or also the fields of Custom. */
export type LightShows = "button" | "choices" | "fields";

/**
 * Light on a token's action bar (docs/design/design-v1-maps-vision.md section
 * 4.3.1): None, the SRD's carried lights, or Custom radii up to 120 ft
 * each, for the DM and the token's owners. A player lights their own torch
 * here. Its light reaches other players only as what the party sees.
 *
 * It shows on a scene with party vision, where light does something, and
 * on any scene while the token carries a light, so it can be put out. The
 * card keeps it while its choices are open, or None would take them away
 * from under the finger, and holds what it `shows`, since a second tap where
 * the choices moved does nothing anywhere on the card.
 *
 * It says no value: a longer one would push the button beside it onto
 * another line and the choices down with it. The line under them says it.
 */
export function LightChip(props: { token: Pick<Token, "id" | "sceneId" | "light">; shows: LightShows; onShows(shows: LightShows): void }) {
  const { token, onShows } = props;
  const actions = useRoomActions();
  // It goes with the part of the card it stands in, and starts shut when that opens again.
  useEffect(() => () => onShows("button"), [onShows]);
  const open = props.shows !== "button";
  const set = (light: TokenLight | null) => actions.dispatch({ t: "token.update", tokenId: token.id, patch: { light } });
  return (
    <>
      <Open open={open} onClick={() => onShows(open ? "button" : "choices")}>
        Light
      </Open>
      {open ? <LightChoices light={token.light} onChoose={set} onShows={onShows} style={{ order: 1 }} /> : null}
    </>
  );
}

/** What the choices hold beside a light's own name: no light at all, and radii typed in. */
const NONE = "None";
const CUSTOM = "Custom";

/** Seven, one more than a ChooseOne is for: a browser's list would take a tap more to light a torch, and hide what there is. */
const LIGHTS: readonly Choice<string>[] = [
  { value: NONE, label: NONE },
  ...CARRIED_LIGHTS.map((p) => ({ value: p.name, label: p.name, title: `${p.name}: ${lightText(p)}` })),
  { value: CUSTOM, label: CUSTOM },
];

/**
 * The choices, a row of their own. On the token card `order` puts them
 * under the buttons on Light's own line, so those keep their places, and
 * they scroll into view where the card has run out of room. So do the fields
 * of Custom once a press opens them, and `onShows` tells the card of both.
 *
 * What the line under them says fits on one line for every light, so no
 * change of light moves what stands under it.
 */
export function LightChoices(props: { light: TokenLight | undefined; onChoose(light: TokenLight | null): void; onShows?(shows: LightShows): void; style?: CSSProperties }) {
  const { light, onShows } = props;
  const onCard = onShows !== undefined;
  const ref = useRef<HTMLDivElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (onCard) ref.current?.scrollIntoView({ block: "nearest" });
  }, [onCard]);
  const lit = light !== undefined && (light.bright > 0 || light.dim > 0);
  const feetPerCell = useRoomView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const cap = radiusCapFt(feetPerCell);
  const [custom, setCustom] = useState(isCustom(light, CARRIED_LIGHTS));
  const [bright, setBright] = useState(String(light?.bright ?? 20));
  const [dim, setDim] = useState(String(light?.dim ?? 20));
  // A token's light stores only its radii, so which of two presets with the same radii was tapped lives here.
  const [picked, setPicked] = useState<string | null>(null);
  const own = isCustom(light, CARRIED_LIGHTS);
  const typed = Number(bright) !== (light?.bright ?? 20) || Number(dim) !== (light?.dim ?? 20);
  const chosen = custom ? null : presetOf(light, CARRIED_LIGHTS, picked);
  // Only what a press here opened comes into view: a light from another device scrolls nobody's card.
  const [pressed, setPressed] = useState(false);
  const follow = () => {
    setCustom(own);
    setPressed(false);
    setBright(String(light?.bright ?? 20));
    setDim(String(light?.dim ?? 20));
  };
  // When the light changes, here or on another device, the choices follow it. This keys on the
  // radii alone, since `light` is a new object on every edit of the token.
  const radii = light ? `${light.bright}/${light.dim}` : "";
  useEffect(follow, [radii]);
  // Cancel goes once pressed, and the focus to the light that holds again.
  const back = useRef(false);
  useLayoutEffect(() => {
    if (!back.current) return;
    back.current = false;
    ref.current?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (onCard && custom && pressed) fields.current?.scrollIntoView({ block: "nearest" });
  }, [onCard, custom, pressed]);
  useLayoutEffect(() => onShows?.(custom ? "fields" : "choices"), [custom, onShows]);
  const pick = (name: string) => {
    setCustom(name === CUSTOM);
    setPressed(name === CUSTOM);
    if (name === CUSTOM) return;
    const preset = CARRIED_LIGHTS.find((p) => p.name === name);
    setPicked(preset?.name ?? null);
    props.onChoose(preset ? { bright: preset.bright, dim: preset.dim } : null);
  };
  const apply = () => {
    const next = { bright: clampFeet(Number(bright)), dim: clampFeet(Number(dim)) };
    // The fields then hold what was sent. Radii that come out as the light's own change nothing that would bring them back.
    setBright(String(next.bright));
    setDim(String(next.dim));
    props.onChoose(next);
  };
  return (
    <div ref={ref} role="group" aria-label="Light" style={{ flexBasis: "100%", minWidth: 0, display: "grid", justifyItems: "start", gap: GAPS.group, ...props.style }}>
      <ChooseOne label="Light it carries" value={custom ? CUSTOM : lit ? (chosen?.name ?? null) : NONE} choices={LIGHTS} onChange={pick} />
      <Help>{lit ? lightText(light, feetPerCell) : "No light"}.</Help>
      {custom ? (
        <div ref={fields} style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: theme.space(2) }}>
          <FeetField label="Bright, ft" value={bright} over={String(light?.bright ?? 20)} onChange={setBright} onEnter={apply} />
          <FeetField label="Dim beyond, ft" value={dim} over={String(light?.dim ?? 20)} onChange={setDim} onEnter={apply} />
          <div style={{ display: "flex", gap: theme.space(2) }}>
            <Act onClick={apply}>Set</Act>
            {/* Neither Custom nor what is typed is sent before Set, so there is a way back from both. Its room stays once it has nothing to put back, or the two would fit beside the fields again and Set would leave the finger that pressed it. */}
            <div style={{ display: "flex", visibility: own && !typed ? "hidden" : undefined }}>
              <Leave
                onClick={() => {
                  back.current = true;
                  follow();
                }}
              >
                Cancel
              </Leave>
            </div>
          </div>
        </div>
      ) : null}
      {custom ? (
        <Help>
          Each radius stops at {cap} ft{cap < MAX_LIGHT_FT ? " on this grid" : ""}.
        </Help>
      ) : null}
    </div>
  );
}

/** How far Up and Down step a radius, in feet: every preset's radii are multiples of it. */
const FEET_STEP = 5;

/** Whether a radius box takes this text: digits with at most one point. clampFeet reads anything else, such as "20ft", as 0, which would put the light out. */
export function takesFeet(text: string): boolean {
  return /^\d*\.?\d*$/.test(text);
}

/** The next multiple of 5 above or below what is typed, from 0 to the largest radius. */
export function stepFeet(text: string, by: 1 | -1): string {
  const now = Number(text) || 0;
  const next = by === 1 ? Math.floor(now / FEET_STEP) + 1 : Math.ceil(now / FEET_STEP) - 1;
  return String(Math.min(MAX_LIGHT_FT, Math.max(0, next * FEET_STEP)));
}

function FeetField(props: { label: string; value: string; over: string; onChange(v: string): void; onEnter(): void }) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const selectAgain = useSelectAgain([box], true);
  return (
    <div style={{ display: "grid", gap: GAPS.label }}>
      <label htmlFor={id} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>
        {props.label}
      </label>
      <TypeAlone
        ref={box}
        id={id}
        number
        value={props.value}
        typedOver={props.over}
        // Stopped before it lands, so a letter typed over the selected number leaves it selected for the digits after it.
        onBeforeInput={(e) => {
          if (!/^\s*[\d.]+\s*$/.test(e.data)) e.preventDefault();
        }}
        onChange={(e) => {
          const next = e.target.value.trim();
          if (takesFeet(next)) props.onChange(next);
        }}
        onKeyDown={(e) => {
          if (isComposing(e.nativeEvent)) return;
          if (e.key === "Enter") props.onEnter();
          if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          selectAgain();
          props.onChange(stepFeet(props.value, e.key === "ArrowUp" ? 1 : -1));
        }}
      />
    </div>
  );
}
