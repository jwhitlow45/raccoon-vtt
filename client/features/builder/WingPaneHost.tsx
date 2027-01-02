import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import type { Scene } from "#shared/model.ts";
import { barDockSlot } from "../../canvas/barDock.ts";
import type { Insets, Size } from "../../lib/camera.ts";
import { retryableLazy } from "../../lib/retryableLazy.ts";
import { useAlertsLane } from "../../pages/fold.ts";
import { useChromeCamera, type ChromeCamera } from "../../state/liveCamera.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { Choices } from "../dungeon/Choices.tsx";
import { useModule } from "../modules/Gate.tsx";
import { MapPaneHost } from "./MapPaneHost.tsx";
import { builderSlot } from "./store.ts";
import { insetsUnderNotices, wingPlace } from "./wingPanePlacement.ts";

const WingPane = retryableLazy(() => import("./WingPane.tsx"), { roles: ["dm"] });

/**
 * Where the canvas mounts the wing pane (WingPane.tsx), for the DM, beside
 * the label and stairs panes (LabelPaneHost.tsx). The pane loads only for
 * a DM. It closes on its own once it no longer applies: the tool or mode
 * moved on, the area or join it opened for is gone, on this scene, or the
 * Dungeon generator hides on this device, which takes its ghost and room
 * edits with it (docs/design/design-v1-features.md 8).
 */
export function WingPaneHost(props: { scene: Scene; tool: string; chrome: ChromeCamera; viewport: Size; insets: Insets }) {
  const { store } = useScoped(builderSlot);
  const wingOpen = useStore(store, (b) => b.wingOpen);
  const mode = useStore(store, (b) => b.mode);
  const picks = useStore(store, (b) => b.wing);
  const role = useRoomView((s) => s.you?.role ?? "player");
  const dungeonShown = useModule("dungeon");
  const area = picks?.sceneId === props.scene.id ? picks.area : null;
  const join = picks?.sceneId === props.scene.id ? picks.join : null;
  const open = wingOpen && props.tool === "build" && mode === "wing" && role === "dm" && dungeonShown && area !== null && join !== null;
  const lane = useAlertsLane(props.viewport);
  const lasting = useStore(useScoped(barDockSlot), (s) => s.lasting);
  const insets = useMemo(() => insetsUnderNotices({ viewport: props.viewport, insets: props.insets, lasting }), [props.viewport, props.insets, lasting]);
  useEffect(() => {
    if (wingOpen && !open) store.setState({ wingOpen: false, wingGhost: null, wingEdit: false, wingRoom: null });
  }, [wingOpen, open, store]);
  const at = useChromeCamera(props.chrome, open);
  if (!open || !picks || !area || !join || !at) return null;
  const close = () => store.setState({ wingOpen: false, wingGhost: null, wingEdit: false, wingRoom: null });
  const place = wingPlace({ scene: props.scene, area, camera: at.camera, viewport: props.viewport, insets, lane });
  return (
    <MapPaneHost what="wing pane" place={place} tool={props.tool} close={close}>
      <WingPane
        scene={props.scene}
        picks={{ ...picks, area, join }}
        camera={at.camera}
        viewport={props.viewport}
        insets={insets}
        onClose={close}
        choices={Choices}
      />
    </MapPaneHost>
  );
}
