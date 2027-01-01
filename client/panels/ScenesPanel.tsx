import { useCallback, useMemo, useState } from "react";
import { useStore } from "zustand";
import { LIMITS } from "#shared/limits.ts";
import type { Scene } from "#shared/model.ts";
import { mainFloorId, sameScene } from "#shared/rules/floors.ts";
import { Act, Line } from "../components/kinds/index.ts";
import { Loading } from "../components/Loading.tsx";
import { Help } from "../components/Panel.tsx";
import { roomPasteSlot } from "../features/images/roomPaste.ts";
import { usePanelHeader, type PanelProps } from "../features/panels.ts";
import type { FloorsAsk } from "../features/scenes/FloorsGroup.tsx";
import { SCENES_FULL } from "../features/scenes/floorSource.ts";
import { NewScene } from "../features/scenes/NewScene.tsx";
import { isFilledIn, newSceneSlot } from "../features/scenes/newSceneDraft.ts";
import { SceneList } from "../features/scenes/SceneList.tsx";
import { SceneSettings } from "../features/scenes/SceneSettings.tsx";
import { NEW_SCENE_PAGE, recordId, useRouteRequest } from "../features/search/route.ts";
import { useScoped } from "../state/scope.ts";
import { useRoomView } from "../state/view.ts";

/**
 * The DM's scenes (design sections 5, 12 and 13): switch the DM's view, move
 * the players, create and arrange scenes, and edit the one on screen.
 * Players never load this panel. Their projection holds only the player
 * scene, so there is nothing for them to pick.
 *
 * All scenes come first, with New scene at the end of them, then the
 * settings of the scene on screen. New scene is a page of its own, so its
 * form never stands over the settings of a scene that is there already. A
 * room with no scene opens on it, and so does a panel that was left with it
 * filled in. Both pages stay mounted while the other one shows: a map upload
 * in either is never cut short, a picture a paste hands New scene finds it,
 * and a folder's name typed in the list is still there on the way back.
 */
export default function ScenesPanel(props: PanelProps) {
  const scenes = useRoomView((s) => s.view?.scenes);
  const startId = useRoomView((s) => s.view?.meta.playerSceneId ?? null);
  const shownId = useRoomView((s) => s.sceneId);
  const role = useRoomView((s) => s.you?.role ?? "player");
  /** Whether New scene's page shows. Null until the room is here, whose scenes decide what the panel opens on. */
  const [making, setMaking] = useState<boolean | null>(null);
  const draft = useScoped(newSceneSlot);
  if (making === null && scenes && role === "dm") setMaking(Object.keys(scenes).length === 0 || (draft.getState().open && isFilledIn(draft.getState())));
  const show = (page: boolean) => {
    setMaking(page);
    draft.setState({ open: page });
  };
  usePanelHeader(role === "dm" && making ? { title: "New scene", parent: "Scenes", id: NEW_SCENE_PAGE, onBack: () => show(false), backTo: [NEW_SCENE], keeps: true } : null);
  const uploading = useStore(useScoped(roomPasteSlot), (s) => s.busy.scene);
  /*
   * A scene is one row, by its main floor (docs/design/design-v1-floors.md 7.1,
   * D-261107-225): "you are here" and "players here" hold on any floor of
   * it, while the settings under the list set the floor shown, `shownId`.
   */
  const list = useMemo(
    () =>
      Object.values(scenes ?? {})
        .filter((s) => s.floor === undefined || s.floor.of === s.id)
        .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1)),
    [scenes],
  );
  /** The server's limit counts every floor, not every row (shared/limits.ts scenesPerRoom). */
  const sceneCount = Object.keys(scenes ?? {}).length;
  const viewingId = useMemo(() => (shownId && scenes ? mainFloorId({ scenes }, shownId) : null), [scenes, shownId]);
  const playerSceneId = useMemo(() => (startId && scenes ? mainFloorId({ scenes }, startId) : null), [scenes, startId]);
  /** Move players here starts them on the floor the DM shows, or on the main floor of a scene the DM is not on. */
  const moveTarget = useCallback(
    (row: Scene): Scene => {
      const shown = shownId && scenes ? scenes[shownId] : undefined;
      return shown && scenes && sameScene({ scenes }, shown.id, row.id) ? shown : row;
    },
    [scenes, shownId],
  );
  /*
   * The search's route to a scene (features/search/route.ts) opens Scenes
   * at its row, never moving the DM's view or the players, and opens the
   * row's folder for now if this device folded it. The route to Delete scene
   * is one to the three dots of the scene in view.
   */
  const [shownFolder, setShownFolder] = useState<string | null>(null);
  // A control on a floor's page (scenes.floor.*) needs the page open to land on, and the Floors group's own (scenes.floors.*) need it shut.
  const [floorsAsk, setFloorsAsk] = useState<FloorsAsk | null>(null);
  const [dotsAsk, setDotsAsk] = useState<object | null>(null);
  useRouteRequest("scenes", (request) => {
    const dots = request.anchor === "scenes.delete";
    if (dots) setDotsAsk({});
    const id = dots ? viewingId : recordId("scene", request.page);
    setShownFolder((id !== null ? scenes?.[id]?.folder : undefined) ?? null);
    if (request.anchor?.startsWith("scenes.floor.")) setFloorsAsk({ for: "page" });
    else if (request.anchor?.startsWith("scenes.floors.")) setFloorsAsk({ for: "list" });
    // Any other page or control is on the first one.
    if (request.anchor !== undefined || request.page !== undefined) show(request.page === NEW_SCENE_PAGE);
  });
  if (role !== "dm") return null;
  const current = shownId ? scenes?.[shownId] : undefined;
  const full = sceneCount >= LIMITS.scenesPerRoom;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div hidden={making === true}>
        <SceneList
          scenes={list}
          viewingId={viewingId}
          playerSceneId={playerSceneId}
          moveTarget={moveTarget}
          shownFolder={shownFolder}
          onShownFolderTap={() => setShownFolder(null)}
          dotsAsk={dotsAsk}
          // New scene's page may stand over the list, and keeps what is filled in.
          onAsk={() => show(false)}
          end={
            full ? (
              // It takes the button's place and its anchor, for the search and the next step's notice, which lead there. Only one of the two is ever drawn.
              <div {...{ "data-search": "scenes.new" }} tabIndex={-1}>
                <Help>{SCENES_FULL}</Help>
              </div>
            ) : (
              <Line>
                <Act search="scenes.new" data-opener={NEW_SCENE} onClick={() => show(true)}>
                  New scene…
                </Act>
                {uploading ? <Loading small text="Uploading a map…" /> : null}
              </Line>
            )
          }
        />
      </div>
      <NewScene shown={making === true} sceneCount={sceneCount} close={props.close} onShow={() => show(true)} onLeave={() => show(false)} />
      {current ? (
        <div hidden={making === true}>
          <SceneSettings key={viewingId ?? current.id} scene={current} close={props.close} floorsAsk={floorsAsk} />
        </div>
      ) : null}
    </div>
  );
}

/** New scene's button, where focus goes back to from its page. */
const NEW_SCENE = "new-scene";
