import { Suspense, useEffect, useMemo, useState, type RefObject } from "react";
import { useStore, type StoreApi } from "zustand";
import { Dialog } from "../../components/Dialog.tsx";
import { LoadBoundary } from "../../components/LoadBoundary.tsx";
import { Loading } from "../../components/Loading.tsx";
import { retryableLazy } from "../../lib/retryableLazy.ts";
import { RoomLoadNotice } from "../../panels/Panels.tsx";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { builderSlot, pickBuildMode, type BuilderState } from "../builder/store.ts";
import { useModule } from "../modules/Gate.tsx";
import { openMadeScene } from "../scenes/arrival.ts";
import { newSceneIntent, newScenePreset } from "../scenes/create.ts";

const GenerateDialog = retryableLazy(() => import("./GenerateDialog.tsx"), { roles: ["dm"] });

/** Where Custom starts, as New scene's Dungeon does. */
const START_SIZE = { w: 40, h: 30 } as const;

/** What the dialog starts from: the scene Add a wing was on, which the new one stands in for, so it takes that scene's grid and suggested view. */
export function wingDungeonStart(s: Pick<RoomView, "view" | "sceneId">) {
  const scene = s.sceneId === null ? undefined : s.view?.scenes[s.sceneId];
  return {
    intent: newSceneIntent(newScenePreset(s.view?.meta.settings.newScenePlayers, "builder"), scene),
    grid: scene?.gridShape ?? ("squares" as const),
    ...(scene?.suggestedView !== undefined ? { view: scene.suggestedView } : {}),
  };
}

/**
 * Generate a dungeon as Add a wing opens it on a scene with no wall to
 * join. Room draws it beside the map and not in the tool's options, which
 * go as ⋯ closes, as the scene changes, and as a tablet turned upright
 * brings its panel over them, so the choices made in it stay.
 *
 * It goes with the room's last scene, as the Map builder does, and with
 * the Dungeon generator hidden on this device, and either way it is over:
 * it never comes back unasked.
 */
export function WingDungeonDialog() {
  const { store } = useScoped(builderSlot);
  const asked = useStore(store, (b) => b.wingGenerate);
  const shown = useModule("dungeon");
  const noScene = useRoomView((s) => s.view !== null && Object.keys(s.view.scenes).length === 0);
  const open = asked && shown && !noScene;
  useEffect(() => {
    if (asked && !open) store.setState({ wingGenerate: false });
  }, [asked, open, store]);
  useEffect(() => () => store.setState({ wingGenerate: false }), [store]);
  return open ? <Opened onClose={() => store.setState({ wingGenerate: false })} /> : null;
}

/** Holds the row's Generate a dungeon until a send has ended, however it went. Only the send clears it: the dialog may be hidden, and its page gone. */
export function makingUntil(builder: Pick<StoreApi<BuilderState>, "setState">, ended: Promise<unknown>): void {
  builder.setState({ wingMaking: true });
  const over = () => builder.setState({ wingMaking: false });
  void ended.then(over, over);
}

function Opened(props: { onClose(): void }) {
  const scope = useRoomScope();
  const { store: builder, wingOpener } = useScoped(builderSlot);
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  const roomId = useRoomView((s) => s.roomId);
  // Held from the press, since the scene may be deleted while the dialog is open.
  const [start] = useState(() => wingDungeonStart(store.getState()));
  const opener = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return wingOpener.find?.() ?? null;
      },
    }),
    [wingOpener],
  );
  // Add a wing has nothing to do on the new scene, so the DM lands on Brush, whether the dialog was still open or hidden.
  const toBrush = () => {
    ui.setTool("build");
    pickBuildMode(scope, "paint");
  };
  const frame = { title: "Generate a dungeon", onClose: props.onClose, width: "xl", phone: "fill", opener } as const;
  return (
    <LoadBoundary
      fallback={(f) => (
        <Dialog {...frame}>
          <RoomLoadNotice {...f} subject="The dungeon generator" verb="load" reopen={{ tool: "build" }} />
        </Dialog>
      )}
    >
      <Suspense
        fallback={
          <Dialog {...frame}>
            <Loading text="Loading the dungeon generator…" />
          </Dialog>
        }
      >
        <GenerateDialog
          roomId={roomId}
          name=""
          form={START_SIZE}
          {...start}
          opener={opener}
          onClose={props.onClose}
          onMade={(id, left) => {
            props.onClose();
            openMadeScene(scope, actions, id, left);
            toBrush();
          }}
          onMadeHidden={toBrush}
          onSent={(ended) => makingUntil(builder, ended)}
        />
      </Suspense>
    </LoadBoundary>
  );
}
