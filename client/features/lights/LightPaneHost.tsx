import { useEffect } from "react";
import { useStore } from "zustand";
import type { Scene } from "#shared/model.ts";
import type { Insets, Size } from "../../lib/camera.ts";
import { useChromeCamera, type ChromeCamera } from "../../state/liveCamera.ts";
import { retryableLazy } from "../../lib/retryableLazy.ts";
import { useAlertsLane } from "../../pages/fold.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { lightSlot } from "../builder/lightTap.ts";
import { builderSlot } from "../builder/store.ts";
import { panePlacement } from "../builder/labelEdit.ts";
import { PANE_HEIGHT_UNMEASURED } from "../builder/labelPaneFrame.ts";
import { MapPaneHost } from "../builder/MapPaneHost.tsx";
import { lightScreenBox } from "./paneBox.ts";
import { lightModeSlot } from "./store.ts";

const LightPane = retryableLazy(() => import("./LightPane.tsx"), { roles: ["dm"] });

/**
 * Where the canvas mounts the pane of the light tapped in the builder's
 * Light mode (docs/design/design-v1-maps-vision.md section 4.3.1), for the DM.
 * Its code loads only for a DM. It closes on its own when it no longer
 * applies: the light is gone or on another scene, or the tool or the
 * builder's mode moved on.
 */
export function LightPaneHost(props: { scene: Scene; chrome: ChromeCamera; viewport: Size; insets: Insets }) {
  const modeStore = useScoped(lightModeSlot).store;
  const paneOpen = useStore(modeStore, (s) => s.paneOpen);
  const lightId = useStore(useScoped(lightSlot), (s) => s.lightId);
  const lightMode = useStore(useScoped(builderSlot).store, (b) => b.mode === "light");
  const building = useRoomView((s) => s.local.tool === "build");
  const role = useRoomView((s) => s.you?.role ?? "player");
  const light = useRoomView((s) => (lightId ? s.floorView?.lights[lightId] : undefined));
  const open = paneOpen && role === "dm" && building && lightMode && light !== undefined && light.sceneId === props.scene.id;
  const lane = useAlertsLane(props.viewport);
  useEffect(() => {
    if (paneOpen && !open) modeStore.setState({ paneOpen: false });
  }, [paneOpen, open, modeStore]);
  // At the camera the canvas last drew, subscribed only while it shows (docs/design/design-v1-relief-pan.md 6.3).
  const at = useChromeCamera(props.chrome, open);
  if (!open || !light || !at) return null;
  const close = () => modeStore.setState({ paneOpen: false });
  const place = panePlacement({ viewport: props.viewport, insets: props.insets, box: lightScreenBox(light, at.camera), height: PANE_HEIGHT_UNMEASURED, lane });
  return (
    <MapPaneHost what="light editor" place={place} tool="build" close={close}>
      <LightPane light={light} camera={at.camera} viewport={props.viewport} insets={props.insets} onClose={close} />
    </MapPaneHost>
  );
}
