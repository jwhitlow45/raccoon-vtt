import { box, cylinder, sphere, type Triangles } from "../client/features/models/fixtures.testutil.ts";

type Point = readonly [number, number];

const SEGMENTS = 32;

/** A solid turned about an upright axis through (x, z), from its foot up: each ring is a radius and a height. */
function turned([x, z]: Point, rings: readonly Point[]): Triangles {
  const out: Triangles = [];
  const at = ([radius, y]: Point, s: number) => [x + radius * Math.cos((2 * Math.PI * s) / SEGMENTS), y, z - radius * Math.sin((2 * Math.PI * s) / SEGMENTS)] as const;
  const [foot, top] = [rings[0]!, rings.at(-1)!];
  for (let s = 0; s < SEGMENTS; s++) {
    for (let r = 0; r + 1 < rings.length; r++) {
      const [a, b, c, d] = [at(rings[r]!, s), at(rings[r]!, s + 1), at(rings[r + 1]!, s + 1), at(rings[r + 1]!, s)];
      out.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    out.push(x, top[1], z, ...at(top, s), ...at(top, s + 1), x, foot[1], z, ...at(foot, s + 1), ...at(foot, s));
  }
  return out;
}

/** A convex plate seen from the front, its corners (x, y) counterclockwise, from z0 to z1. */
function plate(corners: readonly Point[], z0: number, z1: number): Triangles {
  const out: Triangles = [];
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length]!;
    const [cx, cy] = corners[0]!;
    out.push(ax, ay, z1, ax, ay, z0, bx, by, z0, ax, ay, z1, bx, by, z0, bx, by, z1);
    if (i > 0 && i + 1 < corners.length) out.push(cx, cy, z1, ax, ay, z1, bx, by, z1, cx, cy, z0, bx, by, z0, ax, ay, z0);
  });
  return out;
}

/**
 * The guide's mini: a knight with a shield and a raised sword on a round
 * base 1 wide, about 1.6 tall, its front toward +Z and Y up. Plain shapes
 * laid together here, never art.
 */
export function knight(): Triangles {
  return [
    ...turned([0, 0], [[0.5, 0], [0.5, 0.05], [0.46, 0.09]]),
    // Boots and legs, a stride apart.
    ...box([-0.2, 0.09, -0.08], [-0.06, 0.17, 0.17]),
    ...box([0.06, 0.09, -0.12], [0.2, 0.17, 0.13]),
    ...turned([-0.13, 0.02], [[0.07, 0.15], [0.085, 0.36], [0.1, 0.56]]),
    ...turned([0.13, -0.02], [[0.07, 0.15], [0.085, 0.36], [0.1, 0.56]]),
    // The skirt of mail, the waist and the breastplate.
    ...turned([0, 0], [[0.27, 0.46], [0.18, 0.68], [0.26, 0.94], [0.22, 1.05], [0.08, 1.1]]),
    // The cloak.
    ...plate([[-0.3, 0.2], [0.3, 0.2], [0.2, 1.04], [-0.2, 1.04]], -0.27, -0.22),
    // The helm with its visor and crest.
    ...turned([0, 0], [[0.13, 1.07], [0.155, 1.14], [0.155, 1.3], [0.11, 1.41], [0, 1.45]]),
    ...box([-0.1, 1.22, 0.1], [0.1, 1.26, 0.19]),
    ...box([-0.02, 1.3, -0.2], [0.02, 1.53, 0.13]),
    // The shield arm, and a shield as broad as the chest.
    ...sphere([-0.28, 0.98, 0], 0.12, 24, 12),
    ...cylinder([-0.32, 0.02], 0.065, 0.66, 0.96, 20),
    ...plate([[-0.34, 0.34], [-0.1, 0.62], [-0.1, 0.98], [-0.58, 0.98], [-0.58, 0.62]], 0.2, 0.26),
    ...sphere([-0.34, 0.76, 0.26], 0.06, 20, 10),
    // The sword arm, bent forward, and the sword upright in its fist.
    ...sphere([0.28, 0.98, 0], 0.12, 24, 12),
    ...cylinder([0.33, 0.02], 0.065, 0.7, 0.96, 20),
    ...box([0.27, 0.66, 0], [0.39, 0.78, 0.24]),
    ...sphere([0.33, 0.72, 0.24], 0.085, 20, 10),
    ...cylinder([0.33, 0.24], 0.025, 0.56, 0.86, 12),
    ...box([0.18, 0.84, 0.21], [0.48, 0.88, 0.27]),
    ...plate([[0.285, 0.88], [0.375, 0.88], [0.375, 1.45], [0.33, 1.58], [0.285, 1.45]], 0.225, 0.255),
  ];
}
