import { theme } from "../../lib/theme.ts";

/**
 * Interface size's six sizes, and the size a room shows for the chosen one
 * on a window (docs/design/design-v1-interface-sizes.md). Plain functions,
 * with no store and no window, for node --test: settings.ts keeps the
 * chosen and the shown size, and layout.ts hands it the window to fit.
 */

/** "Interface size": 85%, 100% (the default), 115%, 130%, 150% or 200%. */
export const UI_SCALES = [0.85, 1, 1.15, 1.3, 1.5, 2] as const;
export type UiScale = (typeof UI_SCALES)[number];

/** A stored size, or 100% for anything that is not one of the six, such as "1.6" or an older build's value. */
export function parseUiScale(raw: string | null): UiScale {
  const n = Number(raw);
  return UI_SCALES.find((s) => s === n) ?? 1;
}

/** "85%", for the setting's choices. */
export function uiScaleLabel(scale: UiScale): string {
  return `${percent(scale)}%`;
}

function percent(scale: UiScale): number {
  return Math.round(scale * 100);
}

/*
 * The floors are the narrowest and the shortest window the full alignment
 * sweep measures, each at 130%: a 320 px phone and a 390 px phone held
 * sideways. They are kept as those whole numbers, so the test below is
 * exact at a threshold: 450 px tall at 150% lays out exactly 300 px, which
 * a division in floating point could put a hair under the floor.
 */
const FLOOR_WINDOW = { width: 320, height: 390 } as const;
const FLOOR_PERCENT = 130;

/** The narrowest and the shortest layout the full alignment sweep measures: a 320 px phone and a 390 px sideways phone, each at 130%. */
export const FIT_FLOOR = { width: FLOOR_WINDOW.width / (FLOOR_PERCENT / 100), height: FLOOR_WINDOW.height / (FLOOR_PERCENT / 100) } as const;

/** The largest size that always shows as chosen, and the least a larger choice ever shows. */
const ALWAYS = 1.3;

/** Whether a size lays a window out at least as wide and as tall as the floors, each side on its own. */
function keepsFloors(scale: UiScale, screen: { width: number; height: number }): boolean {
  const p = percent(scale);
  return screen.width * FLOOR_PERCENT >= FLOOR_WINDOW.width * p && screen.height * FLOOR_PERCENT >= FLOOR_WINDOW.height * p;
}

/**
 * The size a room shows for the chosen one on a window this size (CSS px,
 * the steady size layout.ts holds while a keyboard is open). 85% to 130%
 * show as chosen. A larger choice shows the largest size at or under it
 * whose layout keeps both floors, and never under 130%, even where 130%
 * itself breaks one, as a 130% choice shows there today. There is no
 * margin around a threshold: the answer depends on the choice and the
 * window alone.
 */
export function fitScale(chosen: UiScale, screen: { width: number; height: number }): UiScale {
  if (chosen <= ALWAYS) return chosen;
  for (let i = UI_SCALES.length - 1; i >= 0; i--) {
    const s = UI_SCALES[i]!;
    if (s <= ALWAYS) break;
    if (s <= chosen && keepsFloors(s, screen)) return s;
  }
  return ALWAYS;
}

/**
 * Whether This device offers Tab row in a window this wide: wherever some
 * interface size gives it the side panel, which the smallest does from
 * 765 px. Every size to 130% shows as chosen, so the window's width alone
 * decides. A laptop at 200% can then pick its tabs for when the row is
 * back, and an upright phone never sees a setting with nothing to change.
 */
export function tabRowOffered(windowWidth: number): boolean {
  return windowWidth * 100 >= theme.layout.wideMinWidth * percent(UI_SCALES[0]);
}

/** This device's line under the sizes while the room shows a smaller one than chosen, else null. */
export function fitNote(chosen: UiScale, shown: UiScale): string | null {
  return chosen === shown ? null : `This screen is too small for ${uiScaleLabel(chosen)}, so the room shows at ${uiScaleLabel(shown)}.`;
}

/** The same line outside a room, where the size button's dialog shows it (pages/Home.tsx). */
export function entryFitNote(chosen: UiScale, shown: UiScale): string | null {
  return chosen === shown ? null : `This screen is too small for ${uiScaleLabel(chosen)}, so it shows ${uiScaleLabel(shown)}.`;
}

/** The size as a folded group and the room search say it: "200%, shown at 150%" while the fit shows another, else the chosen size alone. */
export function fitSummary(chosen: UiScale, shown: UiScale): string {
  return chosen === shown ? uiScaleLabel(chosen) : `${uiScaleLabel(chosen)}, shown at ${uiScaleLabel(shown)}`;
}
