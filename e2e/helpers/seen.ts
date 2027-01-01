import type { Locator } from "playwright-core";
import sharp from "sharp";

/** The share of a box whose pixels must change as it is hidden. The map under it moves far less than this by itself. */
const SEEN_SHARE = 0.5;

/**
 * Whether a box is seen: its own pixels on the page change as it is hidden.
 * Its text and its rectangle say nothing of a scroller that clips it or of
 * what lies over it.
 */
export async function isSeen(box: Locator): Promise<boolean> {
  const at = await box.boundingBox();
  if (!at) return false;
  // Cut out of the whole page's picture: a clipped capture left parts of the page undrawn in the next one.
  const pixels = async () => {
    const picture = sharp(await box.page().screenshot());
    const scale = (await picture.metadata()).width / (box.page().viewportSize()?.width ?? at.width);
    const [left, top, width, height] = [at.x, at.y, at.width, at.height].map((n) => Math.round(n * scale)) as [number, number, number, number];
    return (await picture.extract({ left, top, width, height }).removeAlpha().raw().toBuffer()) as Uint8Array;
  };
  const shown = (on: boolean) =>
    box.evaluate((el, on) => {
      (el as unknown as { style: { visibility: string } }).style.visibility = on ? "" : "hidden";
    }, on);
  const before = await pixels();
  await shown(false);
  const without = await pixels().finally(() => shown(true));
  let changed = 0;
  for (let i = 0; i < before.length; i += 3) if ([0, 1, 2].some((c) => Math.abs(before[i + c]! - without[i + c]!) > 3)) changed++;
  return changed / (before.length / 3) >= SEEN_SHARE;
}
