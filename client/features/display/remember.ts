import { useLayoutEffect } from "react";
import { formatRoomId } from "../../lib/roomId.ts";
import {
  applyAnimatedMaps,
  applyUiScale,
  applyWeatherMode,
  parseAnimatedMaps,
  parseWeatherMode,
  restoreAnimatedMaps,
  restoreUiScale,
  restoreWeatherMode,
  setting,
  UI_SCALES,
  type UiScale,
  type WeatherMode,
} from "../device/settings.ts";
import type { AnimatedMapsChoice } from "../animmap/words.ts";
import { SCREEN_PER_SIZE, sizeFor } from "./tvType.ts";

/** A display's own page for its room, `/display/K7QH-2MXA`. */
export function displayPath(roomId: string): string {
  return `/display/${formatRoomId(roomId)}`;
}

/**
 * The room this device shows as a table display, so Home can offer it again
 * after the TV's browser is closed. Only a convenience: the display's
 * session cookie is what lets it in, and Leave forgets both.
 */
const KEY = "rvtt.display.room";

export function rememberDisplayRoom(roomId: string): void {
  try {
    localStorage.setItem(KEY, roomId);
  } catch {
    // Storage blocked: Home simply does not offer it.
  }
}

export function rememberedDisplayRoom(): string | null {
  return kept(KEY);
}

/** Forgets this room, and only this one: another tab or window may have paired this device with another room since. */
export function forgetDisplayRoom(roomId: string): void {
  try {
    if (localStorage.getItem(KEY) === roomId) localStorage.removeItem(KEY);
  } catch {
    // As above.
  }
}

/**
 * The display's own choices on this device: its camera mode, and whether it
 * shows whose turn it is and the date and time. Each is written by a pick in
 * the display's menu alone, so what a TV shows at first can change for every
 * TV where nobody has picked.
 */
const MODE_KEY = "rvtt.display.mode";
const TURN_KEY = "rvtt.display.turnShown";
const DATE_KEY = "rvtt.display.date";
/** Where the turn stood while it started off. Every display wrote "off" here on its first visit, so it holds no pick. */
const OLD_TURN_KEY = "rvtt.display.turn";

/** What a TV that never chose shows, which View as the TV starts at whatever this device keeps. */
export const NEW_DISPLAY = { mode: "fit", turn: true, date: false } as const;

/** What this device keeps under a display's key, or null where it keeps nothing. */
function kept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The choice lasts until the page closes.
  }
}

/** A choice of on or off as this device keeps it, else a new TV's. */
function keptOn(key: string, otherwise: boolean): boolean {
  const raw = kept(key);
  return raw === null ? otherwise : raw === "on";
}

export function readDisplayMode(): "follow" | "fit" {
  const raw = kept(MODE_KEY);
  return raw === null ? NEW_DISPLAY.mode : raw === "follow" ? "follow" : "fit";
}

export function readDisplayTurn(): boolean {
  try {
    localStorage.removeItem(OLD_TURN_KEY);
  } catch {
    // Nothing is kept here, the old one neither.
  }
  return keptOn(TURN_KEY, NEW_DISPLAY.turn);
}

export const readDisplayDate = (): boolean => keptOn(DATE_KEY, NEW_DISPLAY.date);

export const keepDisplayMode = (mode: "follow" | "fit"): void => keep(MODE_KEY, mode);
export const keepDisplayTurn = (on: boolean): void => keep(TURN_KEY, on ? "on" : "off");
export const keepDisplayDate = (on: boolean): void => keep(DATE_KEY, on ? "on" : "off");

/**
 * The display's text size, apart from the device's interface size
 * (`rvtt.uiScale`): with "Open on this device" the display is a window of
 * the DM's own browser, and the two must not resize each other. Only a pick
 * in the display's menu writes it, so a size kept here was chosen.
 */
const SCALE_KEY = "rvtt.displayUiScale";

/** The size picked on this page, which holds until it closes where the browser stores nothing. */
let pickedScale: UiScale | null = null;

/** The size somebody picked on this display, or null where nobody has. */
function displayScalePick(): UiScale | null {
  const raw = kept(SCALE_KEY);
  return pickedScale ?? UI_SCALES.find((scale) => String(scale) === raw) ?? null;
}

/**
 * The text size of a display in a window of this height until somebody picks
 * one (tvType.ts SCREEN_PER_SIZE). View as the TV draws at it
 * (features/dm/PlayerPreview.tsx), since it reads no choice this device
 * keeps.
 */
export function newDisplayUiScale(height: number): UiScale {
  return sizeFor(height, SCREEN_PER_SIZE);
}

/** The text size this display shows in a window of this height. */
export function displayUiScale(height: number): UiScale {
  return displayScalePick() ?? newDisplayUiScale(height);
}

/**
 * The display menu's Text size: kept under the display's own key, and shown
 * on this page only. Any of the six sizes shows as chosen, 200% in a
 * 390 px window included: the display's chrome never zooms, so its size
 * takes no fit (device/settings.ts applyUiScale).
 */
export function chooseDisplayUiScale(scale: UiScale): void {
  pickedScale = scale;
  keep(SCALE_KEY, String(scale));
  applyUiScale(scale);
}

/**
 * The display's own text size, never the device's interface size, for this
 * page only (device/settings.ts applyUiScale). It follows the window's
 * height until somebody picks one, so a laptop's window made full screen on
 * the TV takes the TV's size. The device's size goes back when the display
 * closes, should the same window open a room next.
 *
 * It is taken in a layout effect rather than during render, since a render
 * must not change a store other components read. The map still mounts at
 * this size: the display room draws a black screen until its socket store
 * exists, which a later effect makes, and a layout effect runs before the
 * first paint.
 */
export function useDisplayTextSize(): void {
  useLayoutEffect(() => {
    const take = () => applyUiScale(displayUiScale(window.innerHeight));
    take();
    window.addEventListener("resize", take);
    return () => {
      window.removeEventListener("resize", take);
      restoreUiScale();
    };
  }, []);
}

/**
 * The display menu's Weather (docs/design/design-v1-weather.md 4.3), kept
 * apart from the device's own `rvtt.weather` for the same reason as the
 * text size: the display may be a window of a member's own browser.
 */
const WEATHER_KEY = "rvtt.displayWeather";

export function readDisplayWeather(): WeatherMode {
  try {
    return parseWeatherMode(localStorage.getItem(WEATHER_KEY));
  } catch {
    return "moving";
  }
}

/** The display menu's Weather: kept under the display's own key, and taken on this page only. */
export function chooseDisplayWeather(mode: WeatherMode): void {
  keep(WEATHER_KEY, mode);
  applyWeatherMode(mode);
}

/** The display's own weather for this page, given back when it closes, as useDisplayTextSize does for the text size. */
export function useDisplayWeather(): void {
  useLayoutEffect(() => {
    applyWeatherMode(readDisplayWeather());
    return () => restoreWeatherMode();
  }, []);
}

/**
 * The display menu's Animated maps (docs/design/design-v1-animated-maps.md
 * 4.4), kept apart from the device's own `rvtt.animatedMaps` for the same
 * reason as its weather.
 */
const ANIMATED_MAPS_KEY = "rvtt.displayAnimatedMaps";

export function readDisplayAnimatedMaps(): AnimatedMapsChoice {
  try {
    return parseAnimatedMaps(localStorage.getItem(ANIMATED_MAPS_KEY));
  } catch {
    return "moving";
  }
}

/** The display menu's Animated maps: kept under the display's own key, and taken on this page only. */
export function chooseDisplayAnimatedMaps(choice: AnimatedMapsChoice): void {
  keep(ANIMATED_MAPS_KEY, choice);
  applyAnimatedMaps(choice);
}

/** The display's own Animated maps for this page, given back when it closes, as useDisplayWeather does. */
export function useDisplayAnimatedMaps(): void {
  useLayoutEffect(() => {
    applyAnimatedMaps(readDisplayAnimatedMaps());
    return () => restoreAnimatedMaps();
  }, []);
}

/**
 * Whether the display plays (docs/design/design-v1-music.md 4.5): on at
 * first, kept apart from a member's mute for the same reason as its
 * weather. Its menu's Volume Off stores "off" and keeps the level below
 * (docs/design/design-v1-volume.md 7).
 */
export const DISPLAY_SOUND_KEY = "rvtt.displaySound";

export function parseDisplaySound(raw: string | null): boolean {
  return raw !== "off";
}

const displaySoundSetting = setting<boolean>(DISPLAY_SOUND_KEY, parseDisplaySound, (on) => (on ? "on" : "off"));

export const displaySound = displaySoundSetting.get;
export const chooseDisplaySound = displaySoundSetting.set;
export const useDisplaySound = displaySoundSetting.use;
export const subscribeDisplaySound = displaySoundSetting.subscribe;

/**
 * The display's Volume (docs/design/design-v1-volume.md 7): 25, 50, 75 or
 * 100, 100 at first, the level a choice after Off returns to. A few
 * choices rather than a slider, since a TV remote's arrows step through
 * the menu's buttons. Anything else stored reads as 100.
 */
export const DISPLAY_VOLUME_KEY = "rvtt.displayVolume";
export const DISPLAY_VOLUMES = [25, 50, 75, 100] as const;
export type DisplayVolume = (typeof DISPLAY_VOLUMES)[number];

export function parseDisplayVolume(raw: string | null): DisplayVolume {
  return DISPLAY_VOLUMES.find((v) => raw === String(v)) ?? 100;
}

const displayVolumeSetting = setting<DisplayVolume>(DISPLAY_VOLUME_KEY, parseDisplayVolume, String);

export const displayVolume = displayVolumeSetting.get;
export const chooseDisplayVolume = displayVolumeSetting.set;
export const useDisplayVolume = displayVolumeSetting.use;
/** The engine's, so a change while sound plays applies at once, as a member's mix does. */
export const subscribeDisplayVolume = displayVolumeSetting.subscribe;
