import { LIMITS } from "#shared/limits.ts";
import type { Scene } from "#shared/model.ts";
import { action, inside, section, setting, type Place } from "../search/catalog/write.ts";
import type { CatalogEntry, SearchContext } from "../search/catalog/types.ts";
import { NEW_SCENE_PAGE } from "../search/route.ts";
import { serverSound } from "../sound/engine/store.ts";
import { lightChoiceOf, lightChoices } from "../vision/settings.ts";
import { SCENE_GROUP_LABELS } from "./settingsFolds.ts";

/*
 * Scenes in the room search (docs/design/design-v1-qol.md 5, What it finds
 * and What keeps it current): New scene, and the settings of the scene in
 * view, which the panel shows under the list (panels/ScenesPanel.tsx). A DM's
 * alone, so these load with the DM's catalog only (catalog/dm.ts): nothing
 * but that file imports this one. Each anchor is the `search=` id on its
 * control in SceneSettings.tsx and the parts it draws. The scenes themselves
 * are the index's rows, and Show a phase is the DM menu's phase items' twin
 * (catalog/dm.ts TWINS), with no row of its own.
 */

const SCENES: Place = { panel: "scenes", where: "Scenes", icon: "scenes" };
const NEW: Place = { ...inside(SCENES, "New scene"), page: NEW_SCENE_PAGE };
const FLOORS = inside(SCENES, SCENE_GROUP_LABELS.floors, "floors");
const LIGHT = inside(SCENES, SCENE_GROUP_LABELS.light, "light");
const SOUND = inside(SCENES, SCENE_GROUP_LABELS.sound, "sound");
const PLAYERS = inside(SCENES, SCENE_GROUP_LABELS.players, "players");
const MAP = inside(SCENES, SCENE_GROUP_LABELS.map, "map");
const GRID = inside(SCENES, SCENE_GROUP_LABELS.grid, "grid");
const WALLS = inside(SCENES, SCENE_GROUP_LABELS.walls, "walls");
const SIZE = inside(SCENES, SCENE_GROUP_LABELS.scene, "scene");
const EXPORT = inside(SCENES, SCENE_GROUP_LABELS.export, "export");

/** A group's own place: the panel with the group's fold, read as the panel's. */
const at = (group: Place): Place => ({ ...group, where: SCENES.where });

/** The scene in view, whose settings the panel shows. Null with none, as in a room with no scene. */
function viewing(ctx: SearchContext): Scene | null {
  const id = ctx.state.sceneId;
  return (id ? ctx.state.view?.scenes[id] : undefined) ?? null;
}
const shown = (ctx: SearchContext) => viewing(ctx) !== null;
/** Party vision on the scene in view, with which its settings list whose sight players get (vision/VisionSettings.tsx Sources). */
const partySees = (ctx: SearchContext) => viewing(ctx)?.vision?.on === true;
/** The controls on a floor's page, which only a scene with floors has (FloorPage.tsx). */
const onFloor = (ctx: SearchContext) => viewing(ctx)?.floor !== undefined;

/** Whether the room takes another scene. The server counts every floor. */
const hasRoom = (ctx: SearchContext) => Object.keys(ctx.state.view?.scenes ?? {}).length < LIMITS.scenesPerRoom;

export const SCENES_ENTRIES: readonly CatalogEntry[] = [
  action(SCENES, "scenes.new", "New scene", { names: ["add a scene", "add a map", "upload a map"] }),
  // Best bets, or Floors' "Map" and the scene in view's own map come first. Pressing Map image is safe while it uploads: it is the kind picked already. A full room draws no kinds, and New scene says why.
  action(NEW, "scenes.new.map", "New map image", { bets: ["map", "add a map", "add map", "add map image", "map image", "new map", "upload a map"], when: hasRoom }),
  setting(SCENES, "scenes.name", "Scene name", { names: ["rename the scene"], when: shown }),
  // Its press opens the scene's three dots, where Delete scene waits for a press of its own.
  action(SCENES, "scenes.delete", "Delete scene", { names: ["delete the scene", "remove the scene", "remove scene"], when: shown }),
  section(at(FLOORS), "scenes.floors", SCENE_GROUP_LABELS.floors, { names: ["levels", "storeys", "stories", "upstairs", "downstairs", "cellar", "basement", "tower", "roof"], when: shown }),
  setting(FLOORS, "scenes.floors.map", "Map", { names: ["floor from a file", "import a floor", "generate a floor", "dungeon floor"], when: shown }),
  // Adding a floor changes the room, so the search goes to the button and leaves the press to the DM.
  action(FLOORS, "scenes.floors.add-above", "Add a floor above", { names: ["new floor", "upper floor", "roof", "second floor"], press: false, when: shown }),
  action(FLOORS, "scenes.floors.add-below", "Add a floor below", { names: ["new floor", "lower floor", "cellar", "basement"], press: false, when: shown }),
  setting(FLOORS, "scenes.floor.name", "Floor name", { names: ["rename the floor"], when: onFloor }),
  setting(FLOORS, "scenes.floor.height", "Height above the floor below", { names: ["floor height", "storey height"], when: (ctx) => (viewing(ctx)?.floor?.level ?? 0) > 0 }),
  action(FLOORS, "scenes.floor.players", "Show a floor to players", { names: ["hide a floor from players", "reveal a floor", "open a floor"], press: false, when: onFloor }),
  action(FLOORS, "scenes.floor.order", "Move a floor up or down", { names: ["reorder the floors"], press: false, when: onFloor }),
  action(FLOORS, "scenes.floor.show", "Go to this floor", { names: ["switch floor", "look at a floor"], press: false, when: onFloor }),
  action(FLOORS, "scenes.floor.remove", "Remove floor", { names: ["delete a floor"], press: false, when: onFloor }),
  section(at(LIGHT), "scenes.light", SCENE_GROUP_LABELS.light, { when: shown }),
  setting(LIGHT, "scenes.light.level", "Light level", {
    names: ["bright", "dim", "darkness", "time of day", "daylight", "night"],
    bets: ["dark"],
    when: shown,
    valueNow: (ctx) => {
      const scene = viewing(ctx);
      return scene ? lightChoices(scene, true).find((l) => l.value === lightChoiceOf(scene))?.label : undefined;
    },
  }),
  setting(LIGHT, "scenes.light.weather", "Weather", { names: ["rain", "snow", "wind", "storm"], when: shown }),
  // Scene sound shows only while the server offers sound files (SceneSettings.tsx).
  section(at(SOUND), "scenes.sound", SCENE_GROUP_LABELS.sound, { names: ["scene music"], when: (ctx) => shown(ctx) && serverSound() === "on" }),
  section(at(PLAYERS), "scenes.players", SCENE_GROUP_LABELS.players, { names: ["fog of war", "line of sight"], when: shown }),
  setting(PLAYERS, "scenes.players.see", "Players see", { names: ["fog", "vision", "what players see", "sight sources"], when: shown }),
  // While party vision is off there are none, and the name leads to Players see, which turns it on.
  setting(PLAYERS, "scenes.players.sources", "Sight sources", { when: partySees }),
  section(at(MAP), "scenes.map", SCENE_GROUP_LABELS.map, { names: ["replace the map", "map phases"], when: shown }),
  section(at(GRID), "scenes.grid", SCENE_GROUP_LABELS.grid, { names: ["grid shape", "square count", "map and grid"], when: shown }),
  setting(GRID, "scenes.map.grid", "Grid lines", { names: ["show the grid"], when: shown }),
  section(at(WALLS), "scenes.walls", SCENE_GROUP_LABELS.walls, { when: shown }),
  setting(WALLS, "scenes.walls.block", "Walls and ledges block players' moves", { names: ["block movement"], when: shown }),
  setting(WALLS, "scenes.walls.auto", "Automatic walls", { when: shown }),
  action(WALLS, "scenes.walls.builder", "Open the builder", { names: ["build walls", "draw walls", "builder"], when: shown }),
  section(at(SIZE), "scenes.size", SCENE_GROUP_LABELS.scene, { names: ["scene size", "starting view"], when: shown }),
  action(SIZE, "scenes.size.save-view", "Save current view", { names: ["starting view"], when: shown }),
  section(at(EXPORT), "scenes.exports", SCENE_GROUP_LABELS.export, { names: ["export the scene", "download the scene"], when: shown }),
  action(EXPORT, "scenes.export", "Export as image", { names: ["export the map", "download the map", "png"], when: shown }),
  action(EXPORT, "scenes.export-vtt", "Export as VTT file", { names: ["universal vtt", "dd2vtt", "uvtt", "foundry", "export walls"], when: shown }),
];
