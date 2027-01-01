import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Scene } from "#shared/model.ts";
import { LEAVE_PLAYERS_ASK } from "#shared/limits.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { aboutOf, RemoveDialog } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { usePressExpect } from "../../state/press.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { recordPage } from "../search/route.ts";
import { deleteBlocked, leavesPlayers, sceneAfterDelete } from "./afterDelete.ts";

/** What a delete of a scene needs: whether it can go now, what goes with it, and the delete. */
export type SceneDelete = {
  /** Why it cannot be deleted now, or null. */
  blocked: string | null;
  floors: number;
  /** The players start on it or on one of its floors, so a delete leaves them with no map. */
  playersHere: boolean;
  /** What the delete takes, for the question that asks for it (components/kinds/asking.ts aboutOf). */
  about: string;
  /**
   * Deletes the scene and gives back true. `named` is whether the question
   * the DM answered said that the players lose their map. Where it did not
   * and they are there by now, nothing goes, and the question names them.
   */
  remove(named: boolean): boolean;
};

/**
 * A scene goes with all its floors (docs/design/design-v1-floors.md 7.1). The
 * players' map goes only with the DM's yes to leaving them with no map until
 * the DM moves them (docs/design/design-v1-player-limits.md 5.1). They can
 * arrive while a menu or a question is open, sent from another DM device, so
 * both read `playersHere` as they draw, a question about the scene
 * without them starts anew (`about`), and the delete reads the room again as
 * it goes. The floors can change too, so it names those its question counted
 * (docs/design/design-v1-one-roll-once.md 2). Undo brings all of it back,
 * with the players on it.
 */
export function useSceneDelete(scene: Scene, scenes: readonly Scene[], viewing: boolean): SceneDelete {
  const actions = useRoomActions();
  const store = useRoomStore();
  const playerSceneId = useRoomView((s) => s.view?.meta.playerSceneId ?? null);
  const floorKey = useRoomView((s) => (s.view ? floorsOf(s.view, scene.id).map((f) => f.id) : [scene.id]).join(","));
  const floorIds = floorKey.split(",");
  const pressed = usePressExpect({ t: "scene.delete", sceneId: scene.id });
  const playersHere = leavesPlayers(scene.id, playerSceneId, floorIds);
  return {
    blocked: deleteBlocked(scenes, scene.id),
    floors: floorIds.length,
    playersHere,
    // Floors that only change places are the same floors.
    about: aboutOf(scene.id, [...floorIds].sort(), playersHere),
    remove: (named) => {
      const next = sceneAfterDelete(scenes, scene.id);
      const now = store.getState().view;
      if (!next || !now) return false;
      const theyLose = leavesPlayers(scene.id, now.meta.playerSceneId, floorsOf(now, scene.id).map((f) => f.id));
      if (theyLose && !named) return false;
      actions.dispatch({ t: "scene.delete", sceneId: scene.id, ...(theyLose ? { leavePlayers: true as const } : {}), ...pressed });
      if (viewing) actions.switchScene(next.id, "floor");
      return true;
    },
  };
}

/** What goes with the scene. */
export function lostWith(floors: number): string {
  return floors > 1 ? "Removes every floor with its tokens, drawings, build and fog too." : "Removes its tokens, drawings, build and fog too.";
}

function question(scene: Scene, floors: number): string {
  const name = scene.name || "Untitled";
  return floors > 1 ? `Delete ${name} and its ${floors} floors?` : `Delete ${name}?`;
}

/** What marks a scene's row in the list (SceneList.tsx), by the search's name for the scene. */
const ROW = `[data-search-page^="${recordPage("scene", "")}"]`;

/**
 * Where focus goes as the scene whose dots these are leaves the list: the
 * dots of the next row, or of the one before the last, else, with every
 * scene left in a shut folder, the first folder. All of them stand before the
 * delete and after it.
 */
function besideRow(dots: HTMLElement | null): HTMLElement | null {
  const panel = dots?.closest<HTMLElement>("dialog, [data-pane-body]");
  const rows = [...(panel?.querySelectorAll<HTMLElement>(ROW) ?? [])];
  const at = rows.findIndex((row) => row.contains(dots));
  return (rows[at + 1] ?? rows[at - 1])?.querySelector<HTMLElement>("[aria-haspopup]") ?? panel?.querySelector<HTMLElement>("[aria-expanded]:not([aria-haspopup])") ?? null;
}

/** The question over the page, for the delete of a scene's menu. */
export function SceneDeleteDialog(props: { scene: Scene; deletion: SceneDelete; opener?: RefObject<HTMLElement | null>; onClose(): void }) {
  const { scene, deletion, opener } = props;
  // The dots go with their row, at once or as the server answers, so a delete sends focus on to a row that stays.
  const back = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    back.current = opener?.current ?? null;
  }, [opener]);
  return (
    <RemoveDialog
      about={deletion.about}
      title={question(scene, deletion.floors)}
      lost={
        <div style={{ display: "grid", gap: theme.space(2) }}>
          {deletion.playersHere ? <p style={{ margin: 0 }}>{LEAVE_PLAYERS_ASK}</p> : null}
          <p style={{ margin: 0 }}>{lostWith(deletion.floors)}</p>
        </div>
      }
      opener={back}
      onLeave={props.onClose}
      onRemove={() => {
        const beside = besideRow(back.current);
        if (!deletion.remove(deletion.playersHere)) return;
        back.current = beside;
        props.onClose();
      }}
    >
      Delete scene
    </RemoveDialog>
  );
}
