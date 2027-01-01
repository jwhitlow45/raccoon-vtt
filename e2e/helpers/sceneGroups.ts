/**
 * The scene settings page's groups in order (docs/design/design-v1-scenes-reorg.md 3,
 * client/features/scenes/settingsFolds.ts), for every file that opens or
 * measures them. Scene sound draws only while the server offers sound files.
 */
export const SCENE_GROUP_NAMES = ["Floors", "Light and weather", "Scene sound", "Fog and vision", "Map image", "Grid", "Walls and movement", "Size and view", "Export"] as const;
