import { grabberDesign, type GrabberId } from "../../components/grabberDesigns.ts";
import type { ThisDeviceSection } from "../../lib/folds.ts";
import { ANIMATED_MAPS_WORDS, type AnimatedMapsChoice } from "../animmap/words.ts";
import { MUTED } from "../sound/panel/words.ts";
import { TURN_ALERTS_STATE_WORDS, type TurnAlertsState } from "../turnAlerts/words.ts";
import { fitSummary } from "./fit.ts";
import { THEME_CHOICE_WORDS, WEATHER_MODE_WORDS, type ThemeChoice, type UiScale, type WeatherMode } from "./settings.ts";

/*
 * What a folded group of This device says it holds
 * (docs/design/design-v1-panel-groups.md 6.2): each setting's value in the
 * words its control shows. Plain functions, for node --test.
 */

/** Map detail's two image sizes, as its cards name them. */
export const MAP_IMAGE_WORDS: Readonly<Record<"mobile" | "full", string>> = { mobile: "Phone size", full: "Full size" };

export type DeviceValues = {
  /** The interface size chosen. */
  scale: UiScale;
  /** The size the room shows, smaller than the chosen one where the window is too small for it (fit.ts). */
  shownScale: UiScale;
  theme: ThemeChoice;
  fullscreen: boolean;
  lowPower: boolean;
  /** The map images this device asks for, before Low power's rule. */
  variant: "mobile" | "full";
  /** The Animated maps choice, or null while the server offers no animated maps and the row is hidden. */
  animatedMaps: AnimatedMapsChoice | null;
  weather: WeatherMode;
  /** Weather shows on this device (docs/design/design-v1-features.md 3): hidden, the section holds its way back alone. */
  weatherShown: boolean;
  /** A reason keeps the weather still though Moving is chosen (weather/store.ts weatherStillReason). */
  weatherHeld: boolean;
  /** A reason keeps every animated map still though Moving is chosen (AnimMapController.tsx useDeviceStillReason). */
  animatedHeld: boolean;
  /** This device's Volume and whether it is muted (sound/engine/store.ts useDeviceVolume). */
  volume: { readonly muted: boolean; readonly volume: number };
  /** Sound shows on this device: hidden, the section holds Turn sound and Ping sound alone, which no volume speaks for. */
  soundShown: boolean;
  /** Turn alerts' state (features/turnAlerts/words.ts), or null while the server sends none and the group is hidden. */
  turnAlerts: TurnAlertsState | null;
  /** Roll animation's switch, which is the role's Dice animation on this device (D-261127-301). */
  diceAnimation: boolean;
  handle: GrabberId;
  /** Say token moves (features/announce), on by default. */
  sayMoves: boolean;
  /** How many panels This device's Tab row keeps out of the side panel's row, for the viewer's role. */
  tabsLeftOut: number;
};

const join = (parts: readonly (string | null)[]): string => parts.filter((p) => p !== null).join(" · ");
const onOff = (name: string, on: boolean): string => `${name} ${on ? "on" : "off"}`;

/** Every group's summary, or undefined for Shortcuts, which holds no setting, for Sounds while Sound hides, and for Turn alerts while hidden. */
export function deviceSummaries(v: DeviceValues): Readonly<Record<ThisDeviceSection, string | undefined>> {
  return {
    size: fitSummary(v.scale, v.shownScale),
    theme: THEME_CHOICE_WORDS[v.theme],
    screen: onOff("Full screen", v.fullscreen),
    battery: onOff("Low power", v.lowPower),
    // The value the cards show: Low power loads the phone size whatever is chosen.
    mapDetail: join([MAP_IMAGE_WORDS[v.lowPower ? "mobile" : v.variant], v.animatedMaps ? ANIMATED_MAPS_WORDS[v.animatedMaps] : null, v.animatedMaps === "moving" && v.animatedHeld ? "Held still" : null]),
    // Held still only says something while Moving is chosen: Still and Off are still already.
    weather: v.weatherShown ? join([WEATHER_MODE_WORDS[v.weather], v.weather === "moving" && v.weatherHeld ? "Held still" : null]) : "Hidden",
    sounds: v.soundShown ? (v.volume.muted ? MUTED : `Volume ${v.volume.volume}%`) : undefined,
    turnAlerts: v.turnAlerts ? TURN_ALERTS_STATE_WORDS[v.turnAlerts] : undefined,
    rolls: onOff("Roll animation", v.diceAnimation),
    shortcuts: undefined,
    screenReader: onOff("Say token moves", v.sayMoves),
    handle: grabberDesign(v.handle).name,
    tabRow: v.tabsLeftOut === 0 ? "Every panel" : `${v.tabsLeftOut} only in More`,
  };
}
