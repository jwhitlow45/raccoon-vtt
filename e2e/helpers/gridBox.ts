import type { Page } from "playwright-core";

/**
 * Line up grid's box as the map draws it (features/grid/GridLayer.tsx, the
 * rectangle with the faint yellow fill), in world squares, with the
 * camera of its stage and the canvas's size, or null while none is drawn.
 */
export function gridBox(page: Page) {
  return page.evaluate(() => {
    type Node = { x(): number; y(): number; width(): number; fill(): unknown };
    type KStage = { x(): number; y(): number; scaleX(): number; width(): number; height(): number; find(selector: string): Node[] };
    const konva = (globalThis as unknown as { Konva?: { stages: KStage[] } }).Konva;
    for (const stage of konva?.stages ?? []) {
      const box = stage.find("Rect").find((r) => r.fill() === "rgba(247, 223, 0, 0.08)");
      if (box) return { x: box.x(), y: box.y(), size: box.width(), stageX: stage.x(), stageY: stage.y(), scale: stage.scaleX(), width: stage.width(), height: stage.height() };
    }
    return null;
  });
}
