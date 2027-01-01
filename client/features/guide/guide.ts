/**
 * The DM guide in the app. docs/dm-guide.md is the source, read on GitHub
 * and bundled into the app by the build (pages/DmGuide.tsx), so the page at
 * GUIDE_PATH is always the guide of the build that serves it.
 */
export const GUIDE_PATH = "/docs/dm-guide";

/** The guide, or one of its sections by its heading's anchor, such as "areas". */
export function guideHref(section?: string): string {
  return section ? `${GUIDE_PATH}#${section}` : GUIDE_PATH;
}

/**
 * The guide's screenshots are 1280 by 800, a computer's window, except the
 * ones taken on a phone, the table display's, which stops above the
 * pairing QR code so no address shows, and the desktop app's window, which
 * is drawn at its own size. The page gives each image its size
 * before it loads, so the text never moves under a reader who followed a link
 * to a section. guide.test.ts reads every file's real size against this.
 */
const DEFAULT_SIZE = { width: 1280, height: 800 };
const PHONE_SIZE = { width: 390, height: 844 };
const TABLE_DISPLAY_SIZE = { width: 1280, height: 491 };
const DESKTOP_WINDOW_SIZE = { width: 440, height: 720 };
const PHONE_SHOTS = new Set(["floors-opening-window.webp", "floors-fly-strip.webp", "floors-fly-up.webp", "screen-phone.webp", "reveal-blackout.webp", "phone-strip.webp", "discovery-player.webp", "sheet-handle.webp", "ask-to-join.webp", "sheet-arrows.webp", "music-up-next.webp", "floors-viewing.webp", "floors-climb-strip.webp", "floors-climb-landed.webp", "floors-ruler-button.webp", "floors-ruler-carried.webp", "local-join-only.webp", "local-host-page.webp", "map-edge.webp", "armed-confirm.webp", "x-card.webp", "spell-slots-turn.webp", "short-rest-dice.webp", "features.webp", "turn-alerts.webp"]);

export function guideImageSize(fileName: string): { width: number; height: number } {
  if (fileName === "table-display.webp") return TABLE_DISPLAY_SIZE;
  if (fileName === "desktop-window.webp") return DESKTOP_WINDOW_SIZE;
  return PHONE_SHOTS.has(fileName) ? PHONE_SIZE : DEFAULT_SIZE;
}

/** The file name an image line names, such as "fog.webp" for `dm-guide/fog.webp`. Null for a path outside the guide's folder. */
export function guideImageName(src: string): string | null {
  const m = /^dm-guide\/([A-Za-z0-9_-]+\.webp)$/.exec(src);
  return m ? m[1]! : null;
}

/**
 * The DM quick start's and the player guide's pictures, in
 * docs/quick-start/: a part of a phone's screen, 390 by 380 at twice the
 * pixels. Wider than they are high, they would fill the column without the
 * page's word that they are a phone's.
 */
export const START_IMAGE_SIZE = { width: 780, height: 760 };

/** The file name a quick start's image line names, as guideImageName reads the DM guide's. */
export function startImageName(src: string): string | null {
  const m = /^quick-start\/([A-Za-z0-9_-]+\.webp)$/.exec(src);
  return m ? m[1]! : null;
}
