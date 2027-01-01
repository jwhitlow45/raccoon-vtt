import type Konva from "konva";

/**
 * Where a shape's stage shows the ground: the stage's canvas corners taken
 * back through the shape's absolute transform, and the screen pixels one
 * cell takes there, the transform's area scale, so a squashed isometric
 * ground counts by both its axes.
 */
export function groundInView(shape: Konva.Shape): { corners: { x: number; y: number }[]; pxPerCell: number } | null {
  const stage = shape.getStage();
  if (!stage) return null;
  const t = shape.getAbsoluteTransform();
  const [a = 1, b = 0, c = 0, d = 1] = t.getMatrix();
  const back = t.copy().invert();
  const W = stage.width();
  const H = stage.height();
  return { corners: [back.point({ x: 0, y: 0 }), back.point({ x: W, y: 0 }), back.point({ x: W, y: H }), back.point({ x: 0, y: H })], pxPerCell: Math.sqrt(Math.abs(a * d - b * c)) };
}
