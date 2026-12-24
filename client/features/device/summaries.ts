import { grabberDesign, type GrabberId } from "../../components/grabberDesigns.ts";
import type { ThisDeviceSection } from "../../lib/folds.ts";
import type { AnimatedMapsChoice } from "../animmap/words.ts";
import { MUTED } from "../sound/panel/words.ts";
import { fitSummary } from "./fit.ts";
import { THEME_CHOICE_WORDS, WEATHER_MODE_WORDS, type ThemeChoice, type UiScale, type WeatherMode } from "./settings.ts";

/*
 * What a folded part of This device says it holds
 * (docs/design/design-v1-panel-groups.md 6.2): each setting's value in the
 * words its control shows. Plain functions, for node --test.
 */

/** Map images' two image sizes, as its cards name them. */
export const MAP_IMAGE_WORDS: Readonly<Record<"mobile" | "full", string>> = { mobile: "Phone size", full: "Full size" };

export type DeviceValues = {
  /** The interface size chosen. */
  scale: UiScale;
  /** The size the room shows, smaller than the chosen one where the window is too small for it (fit.ts). */
  shownScale: UiScale;
  theme: ThemeChoice;
  lowPower: boolean;
  /** The map images this device asks for, before Low power's rule. */
  variant: "mobile" | "full";
  /** The Animated maps choice, or null while the server offers no animated maps and the row is hidden. */
  animatedMaps: AnimatedMapsChoice | null;
  weather: WeatherMode;
  /** Weather shows on this device (docs/design/design-v1-features.md 3). */
  weatherShown: boolean;
  /** A reason keeps the weather still though Moving is chosen (weather/store.ts weatherStillReason). */
  weatherHeld: boolean;
  /** A reason keeps every animated map still though Moving is chosen (AnimMapController.tsx useDeviceStillReason). */
  animatedHeld: boolean;
  /** This device's Volume and whether it is muted (sound/engine/store.ts useDeviceVolume). */
  volume: { readonly muted: boolean; readonly volume: number };
  /** Sound shows on this device: hidden, its part holds Ping sound alone, which no volume speaks for. */
  soundShown: boolean;
  /** Roll animation's switch, which is the role's Dice animation on this device (D-261127-301). */
  diceAnimation: boolean;
  handle: GrabberId;
  /** How many panels This device's Tab row keeps out of the side panel's row, for the viewer's role. */
  tabsLeftOut: number;
};

/** How a thing that may move stands on this device now: a reason that holds it still is as still as the choice (weather/store.ts, AnimMapController.tsx). */
function moves(name: string, choice: WeatherMode | AnimatedMapsChoice, held: boolean): string {
  return `${name} ${choice === "moving" && held ? "still" : WEATHER_MODE_WORDS[choice].toLowerCase()}`;
}

/** Every part's value, or undefined for Sounds while Sound hides. */
export function deviceSummaries(v: DeviceValues): Readonly<Record<ThisDeviceSection, string | undefined>> {
  return {
    size: fitSummary(v.scale, v.shownScale),
    theme: THEME_CHOICE_WORDS[v.theme],
    map: [
      // The value the cards show: Low power loads the phone size whatever is chosen.
      MAP_IMAGE_WORDS[v.lowPower ? "mobile" : v.variant],
      v.animatedMaps ? moves("Maps", v.animatedMaps, v.animatedHeld) : null,
      v.weatherShown ? moves("Weather", v.weather, v.weatherHeld) : null,
    ]
      .filter((words) => words !== null)
      .join(" · "),
    sounds: v.soundShown ? (v.volume.muted ? MUTED : `Volume ${v.volume.volume}%`) : undefined,
    rolls: `Animation ${v.diceAnimation ? "on" : "off"}`,
    handle: grabberDesign(v.handle).name,
    tabRow: v.tabsLeftOut === 0 ? "Every panel" : `${v.tabsLeftOut} only in More`,
  };
}
