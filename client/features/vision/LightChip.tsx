import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { MAX_LIGHT_FT, type Token, type TokenLight } from "#shared/model.ts";
import { Button } from "../../components/Button.tsx";
import { Input } from "../../components/Field.tsx";
import { Help } from "../../components/Panel.tsx";
import { isComposing } from "../../lib/composing.ts";
import { useSelectAgain } from "../../lib/selectAgain.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { CARRIED_LIGHTS, clampFeet, isCustom, lightText, presetOf } from "./presets.ts";
import { radiusCapFt } from "./reach.ts";
import { visionOn } from "./sightMode.ts";

/**
 * Light on a token's action bar (docs/design/design-v1-maps-vision.md section
 * 4.3.1): None, the SRD's carried lights, or Custom radii up to 120 ft
 * each, for the DM and the token's owners. A player lights their own torch
 * here. Its light reaches other players only as what the party sees.
 *
 * It shows on a scene with party vision, where light does something, and
 * on any scene while the token carries a light, so it can be put out.
 */
export function LightChip(props: { token: Pick<Token, "id" | "sceneId" | "light"> }) {
  const { token } = props;
  const actions = useRoomActions();
  const vision = useRoomView((s) => {
    const scene = s.floorView?.scenes[token.sceneId];
    return scene !== undefined && visionOn(scene);
  });
  const feetPerCell = useRoomView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const [open, setOpen] = useState(false);
  const lit = token.light !== undefined && (token.light.bright > 0 || token.light.dim > 0);
  if (!vision && !lit) return null;
  const set = (light: TokenLight | null) => actions.dispatch({ t: "token.update", tokenId: token.id, patch: { light } });
  return (
    <>
      {/* It stands only in the bar's play row, whose buttons grow to share their line (canvas/TokenActionBar.tsx ButtonRow). */}
      <Button size="sm" pressed={open || lit} aria-label={lit ? `Light: ${lightText(token.light, feetPerCell)}` : undefined} title={lit ? `Light: ${lightText(token.light, feetPerCell)}` : "Light"} onClick={() => setOpen(!open)} style={{ flex: "1 1 auto" }}>
        Light
      </Button>
      {open ? <LightChoices light={token.light} onChoose={set} reveal style={{ order: -1 }} /> : null}
    </>
  );
}

/**
 * The choices, a row of their own. On the action bar `order` puts them
 * above the bar's buttons, where its Conditions open too, so the buttons
 * keep their places, and `reveal` scrolls a bar that has run out of room.
 */
export function LightChoices(props: { light: TokenLight | undefined; onChoose(light: TokenLight | null): void; reveal?: boolean; style?: CSSProperties }) {
  const { light } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.reveal) ref.current?.scrollIntoView({ block: "nearest" });
  }, [props.reveal]);
  const lit = light !== undefined && (light.bright > 0 || light.dim > 0);
  const feetPerCell = useRoomView((s) => s.floorView?.meta.settings.feetPerCell ?? 5);
  const cap = radiusCapFt(feetPerCell);
  const [custom, setCustom] = useState(isCustom(light, CARRIED_LIGHTS));
  const [bright, setBright] = useState(String(light?.bright ?? 20));
  const [dim, setDim] = useState(String(light?.dim ?? 20));
  // A token's light stores only its radii, so which of two presets with the same radii was tapped lives here.
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = custom ? null : presetOf(light, CARRIED_LIGHTS, picked);
  // When the light changes, here or on another device, the choices follow it. This keys on the
  // radii alone, since `light` is a new object on every edit of the token.
  const radii = light ? `${light.bright}/${light.dim}` : "";
  useEffect(() => {
    setCustom(isCustom(light, CARRIED_LIGHTS));
    setBright(String(light?.bright ?? 20));
    setDim(String(light?.dim ?? 20));
  }, [radii]);
  const apply = () => {
    const next = { bright: clampFeet(Number(bright)), dim: clampFeet(Number(dim)) };
    // The fields then hold what was sent. Radii that come out as the light's own change nothing that would bring them back.
    setBright(String(next.bright));
    setDim(String(next.dim));
    props.onChoose(next);
  };
  return (
    <div ref={ref} role="group" aria-label="Light" style={{ flexBasis: "100%", display: "grid", gap: theme.space(1), ...props.style }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(1) }}>
        <ChipButton pressed={!lit && !custom} onClick={() => {
            setCustom(false);
            setPicked(null);
            props.onChoose(null);
          }}>
          None
        </ChipButton>
        {CARRIED_LIGHTS.map((p) => (
          <ChipButton key={p.name} pressed={chosen?.name === p.name} label={`${p.name}: ${lightText(p)}`} onClick={() => {
              setCustom(false);
              setPicked(p.name);
              props.onChoose({ bright: p.bright, dim: p.dim });
            }}>
            {p.name}
          </ChipButton>
        ))}
        <ChipButton pressed={custom} onClick={() => setCustom(!custom)}>
          Custom
        </ChipButton>
      </div>
      {custom ? (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: theme.space(2) }}>
          <FeetField label="Bright, ft" value={bright} over={String(light?.bright ?? 20)} onChange={setBright} onEnter={apply} />
          <FeetField label="Dim beyond, ft" value={dim} over={String(light?.dim ?? 20)} onChange={setDim} onEnter={apply} />
          <Button size="sm" onClick={apply}>
            Set
          </Button>
        </div>
      ) : null}
      <Help>
        {lit ? lightText(light, feetPerCell) : "No light"}. Each radius stops at {cap} ft{cap < MAX_LIGHT_FT ? " on this grid" : ""}.
      </Help>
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
    <div style={{ display: "grid", gap: theme.space(0.5) }}>
      <label htmlFor={id} style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
        {props.label}
      </label>
      <Input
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

/**
 * A quick pick among the lights, in the Chip's look (components/Chip.tsx):
 * a pill, the chosen one pressed. A small Button rather than a Chip, since
 * a preset's name says its radii ("Torch: 20 ft bright, 20 ft dim"), which
 * its visible word alone does not.
 */
function ChipButton(props: { onClick(): void; children: ReactNode; label?: string; pressed?: boolean }) {
  return (
    <Button size="sm" pressed={props.pressed} aria-label={props.label} title={props.label} onClick={props.onClick} style={{ borderRadius: theme.radius.pill }}>
      {props.children}
    </Button>
  );
}
