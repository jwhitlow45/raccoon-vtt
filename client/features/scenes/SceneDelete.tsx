import type { RefObject } from "react";
import type { Scene } from "#shared/model.ts";
import { LEAVE_PLAYERS_ASK } from "#shared/limits.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { DeletePart } from "../../components/DeletePart.tsx";
import { aboutOf, RemoveDialog } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { deleteBlocked, leavesPlayers, sceneAfterDelete } from "./afterDelete.ts";

/** What each of the two places that delete a scene needs: whether it can go now, what goes with it, and the delete. */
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
 * every place reads `playersHere` as it draws, a question about the scene
 * without them starts anew (`about`), and the delete reads the room again as
 * it goes. Undo brings all of it back, with the players on it.
 */
export function useSceneDelete(scene: Scene, scenes: readonly Scene[], viewing: boolean): SceneDelete {
  const actions = useRoomActions();
  const store = useRoomStore();
  const playerSceneId = useRoomView((s) => s.view?.meta.playerSceneId ?? null);
  const floorKey = useRoomView((s) => (s.view ? floorsOf(s.view, scene.id).map((f) => f.id) : [scene.id]).join(","));
  const floorIds = floorKey.split(",");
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
      actions.dispatch(theyLose ? { t: "scene.delete", sceneId: scene.id, leavePlayers: true } : { t: "scene.delete", sceneId: scene.id });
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

/** The question over the page, for the delete of a scene's menu. */
export function SceneDeleteDialog(props: { scene: Scene; deletion: SceneDelete; opener?: RefObject<HTMLElement | null>; onClose(): void }) {
  const { scene, deletion } = props;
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
      opener={props.opener}
      onLeave={props.onClose}
      onRemove={() => {
        if (deletion.remove(deletion.playersHere)) props.onClose();
      }}
    >
      Delete scene
    </RemoveDialog>
  );
}

/** The last section of the scene's settings. On an upper floor it is still the whole scene that goes, since a floor has its own page and its own Remove (FloorPage.tsx). */
export function SceneDeletePart(props: { scene: Scene; scenes: readonly Scene[] }) {
  const scene = props.scenes.find((s) => s.id === (props.scene.floor?.of ?? props.scene.id)) ?? props.scene;
  const deletion = useSceneDelete(scene, props.scenes, true);
  const asked = question(scene, deletion.floors);
  return (
    <DeletePart key={scene.id} about={deletion.about} lost={lostWith(deletion.floors)} why={deletion.blocked} ask={deletion.playersHere ? `${asked} ${LEAVE_PLAYERS_ASK}` : asked} deed="Delete scene" onRemove={() => deletion.remove(deletion.playersHere)}>
      Delete scene
    </DeletePart>
  );
}
