import type { OwnIcon } from "../../components/kinds/signs.ts";
import { scenesFoldsSlot, useFolds, type ScenesSection } from "../../lib/folds.ts";

/*
 * The scene settings page's groups (docs/design/design-v1-scenes-reorg.md 3):
 * their order, names and icons. Their folds are Scenes' surface in the
 * fold store (lib/folds.ts SCENES_FOLDS), which keeps the key and the
 * stored values these groups always had, so a device's folds carry over.
 */

/**
 * The groups in the page's order, after the scene's name. Floors comes first, since it picks which floor the
 * groups below set (docs/design/design-v1-floors.md 7.1).
 */
export const SCENE_GROUPS = ["floors", "light", "sound", "players", "map", "grid", "walls", "scene", "export"] as const satisfies readonly ScenesSection[];
export type SceneGroup = (typeof SCENE_GROUPS)[number];

/**
 * Short names in the table's terms, each saying what the group sets
 * (D-261102-861). Fog and vision keeps What players see's key, so a device
 * that folded it finds it folded. Size and view is named for what it holds,
 * so it never echoes the "This scene" label over the page (D-261028-07).
 */
export const SCENE_GROUP_LABELS: Readonly<Record<SceneGroup, string>> = {
  floors: "Floors",
  light: "Light and weather",
  sound: "Scene sound",
  players: "Fog and vision",
  map: "Map image",
  grid: "Grid",
  walls: "Walls and movement",
  scene: "Size and view",
  // Short, so it never echoes its button, "Export as image…" (docs/design/design-v1-scenes-reorg.md 6).
  export: "Export",
};

/** Each group's icon, before its name (docs/design/design-v1-design-pass.md 4.1). */
export const SCENE_GROUP_ICONS: Readonly<Record<SceneGroup, OwnIcon>> = {
  floors: "floors",
  light: "weather",
  sound: "music",
  // No eye: it stands before what shows a thing to players or hides it.
  players: "fogRoom",
  map: "image",
  grid: "grid",
  walls: "walls",
  scene: "scenes",
  export: "download",
};

/** A group's fold for its `Group`, kept up to date with every tap and reveal. */
export function useSceneFolds(): (section: ScenesSection) => { open: boolean; onToggle(): void } {
  return useFolds(scenesFoldsSlot);
}
