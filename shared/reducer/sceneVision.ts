import type { SceneVision } from "../model.ts";

/**
 * A scene's vision after a patch (docs/design/design-v1-per-player-vision.md 6.7):
 * each part the patch names, and the rest as the scene has it, so two DMs
 * who change two parts keep both (docs/design/design-v1-two-at-once.md 6.3).
 * A scene that never had any reads as off and bright. `perPlayer` and
 * `byClock` are stored only while true. The level is stored as sent: the
 * daylight pass reads the time (docs/design/design-v1-calendar-c2c3.md 6.2).
 *
 * Its own module, since a scene's settings (room.ts) and a new floor's
 * own settings (floors.ts) both apply it, and room.ts imports floors.ts.
 */
export function patchedVision(
  was: SceneVision | undefined,
  patch: { on?: boolean | undefined; light?: SceneVision["light"] | undefined; perPlayer?: boolean | undefined; byClock?: boolean | undefined },
): SceneVision {
  return {
    on: patch.on ?? was?.on ?? false,
    light: patch.light ?? was?.light ?? "bright",
    ...((patch.perPlayer ?? was?.perPlayer === true) ? { perPlayer: true as const } : {}),
    ...((patch.byClock ?? was?.byClock === true) ? { byClock: true as const } : {}),
  };
}
