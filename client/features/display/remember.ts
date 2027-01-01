import { useLayoutEffect } from "react";
import { formatRoomId } from "../../lib/roomId.ts";
import {
  applyAnimatedMaps,
  applyUiScale,
  applyWeatherMode,
  parseAnimatedMaps,
  parseUiScale,
  parseWeatherMode,
  restoreAnimatedMaps,
  restoreUiScale,
  restoreWeatherMode,
  setting,
  type UiScale,
  type WeatherMode,
} from "../device/settings.ts";
import type { AnimatedMapsChoice } from "../animmap/words.ts";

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

/** The display's own choices on this device: its camera mode, and whether it shows whose turn it is and the date and time. */
const MODE_KEY = "rvtt.display.mode";
const TURN_KEY = "rvtt.display.turn";
const DATE_KEY = "rvtt.display.date";

/** What a TV that never chose shows, which View as the TV starts at whatever this device keeps. */
export const NEW_DISPLAY = { mode: "fit", turn: false, date: false } as const;

/** What this device keeps under a display's key, or null where it keeps nothing. */
function kept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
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

export const readDisplayTurn = (): boolean => keptOn(TURN_KEY, NEW_DISPLAY.turn);
export const readDisplayDate = (): boolean => keptOn(DATE_KEY, NEW_DISPLAY.date);

/**
 * The display's text size, apart from the device's interface size
 * (`rvtt.uiScale`): with "Open on this device" the display is a window of
 * the DM's own browser, and the two must not resize each other.
 */
const SCALE_KEY = "rvtt.displayUiScale";

export function readDisplayUiScale(): UiScale {
  try {
    return parseUiScale(localStorage.getItem(SCALE_KEY));
  } catch {
    return 1;
  }
}

/**
 * The text size a new TV picks for a window of this height. Every height is
 * 100% for now. View as the TV draws at it (features/dm/PlayerPreview.tsx),
 * since it reads no choice this device keeps.
 */
export function newDisplayUiScale(_height: number): UiScale {
  return 1;
}

/**
 * The display menu's Text size: kept under the display's own key, and shown
 * on this page only. Any of the six sizes shows as chosen, 200% in a
 * 390 px window included: the display's chrome never zooms, so its size
 * takes no fit (device/settings.ts applyUiScale).
 */
export function chooseDisplayUiScale(scale: UiScale): void {
  try {
    localStorage.setItem(SCALE_KEY, String(scale));
  } catch {
    // The size lasts until the page closes.
  }
  applyUiScale(scale);
}

/**
 * The display's own text size, never the device's interface size, for this
 * page only (device/settings.ts applyUiScale). The stored size goes back when
 * the display closes, should the same window open a room next.
 *
 * It is taken in a layout effect rather than during render, since a render
 * must not change a store other components read. The map still mounts at
 * this size: the display room draws a black screen until its socket store
 * exists, which a later effect makes, and a layout effect runs before the
 * first paint.
 */
export function useDisplayTextSize(): void {
  useLayoutEffect(() => {
    applyUiScale(readDisplayUiScale());
    return () => restoreUiScale();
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
  try {
    localStorage.setItem(WEATHER_KEY, mode);
  } catch {
    // The choice lasts until the page closes.
  }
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
  try {
    localStorage.setItem(ANIMATED_MAPS_KEY, choice);
  } catch {
    // The choice lasts until the page closes.
  }
  applyAnimatedMaps(choice);
}

/** The display's own Animated maps for this page, given back when it closes, as useDisplayWeather does. */
export function useDisplayAnimatedMaps(): void {
  useLayoutEffect(() => {
    applyAnimatedMaps(readDisplayAnimatedMaps());
    return () => restoreAnimatedMaps();
  }, []);
}

export function saveDisplayChoices(choices: { mode: "follow" | "fit"; turn: boolean; date: boolean }): void {
  try {
    localStorage.setItem(MODE_KEY, choices.mode);
    localStorage.setItem(TURN_KEY, choices.turn ? "on" : "off");
    localStorage.setItem(DATE_KEY, choices.date ? "on" : "off");
  } catch {
    // The choices last until the page closes.
  }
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
