import type { Scene } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { frameWords } from "../../lib/cellWords.ts";
import { useRoomViewChoice } from "../view/ViewMenu.tsx";
import { mapDescription } from "./words.ts";

/**
 * The map's description, which its focus target names with
 * aria-describedby (FE-21, A5): the scene, how its columns and rows run,
 * and where the list of what is on it opens. The focus target keeps
 * tabIndex -1 (D-261222-174), so this is heard wherever focus lands on it.
 */
export function MapWords(props: { id: string; scene: Scene | null; outliner: { key: string | null } | null }) {
  const iso = useRoomViewChoice().shown.kind === "isometric";
  const scene = props.scene;
  const text = scene ? mapDescription(scene.name, frameWords(sceneGrid(scene), scene.bounds, iso), props.outliner) : "";
  return (
    <span id={props.id} hidden={text === ""} style={VISUALLY_HIDDEN}>
      {text}
    </span>
  );
}
