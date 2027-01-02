import { pointerWords } from "../../lib/pointerWords.ts";
import type { CSSProperties, Ref, RefObject } from "react";
import type { MapVideo, Scene, SceneMap } from "#shared/model.ts";
import { Act, ActFile, Acts } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { LOW_POWER_STOPPED, NO_FIRST_FRAME } from "./firstFrame.ts";
import { useVideoPlayback } from "./useVideoPlayback.ts";
import { playbackLine, USE_STILL_ONLY, videoRowHelp } from "./words.ts";

/**
 * The DM's side of an animated map in the scene's settings
 * (docs/design/design-v1-animated-maps.md 4.1 and 4.2): the Map image row's
 * help and this device's playback line, Use the still only, and the form
 * that asks for a still image when this device cannot read the first frame.
 */

/** The Map image row's help for an animated map, with this device's line under it, muted. */
export function MapVideoHelp(props: { video: MapVideo }) {
  const playback = useVideoPlayback(props.video);
  return (
    <>
      <span style={{ display: "block" }}>{videoRowHelp(props.video)}</span>
      <span data-animmap-line="" style={{ display: "block" }}>
        {playback ? playbackLine(playback, props.video) : <Loading small live={false} text="Checking this device…" />}
      </span>
    </>
  );
}

/**
 * Drops the video and keeps the still as a plain map, as one Setup history
 * step (scene.setMap is a setup op). On a map with phases it names the one
 * on screen, since another DM may show another before it lands.
 */
export function UseStillOnly(props: { scene: Scene; disabled?: boolean }) {
  const actions = useRoomActions();
  const { map, phaseId } = props.scene;
  if (!map?.video) return null;
  return (
    <Act disabled={props.disabled} onClick={() => actions.dispatch({ t: "scene.setMap", sceneId: props.scene.id, map: stillOnly(map), ...(phaseId !== undefined ? { phaseId } : null) })}>
      {USE_STILL_ONLY}
    </Act>
  );
}

/** The map as it is, without its video: the still, its grid kept. */
export function stillOnly(map: SceneMap): SceneMap {
  const { video: _dropped, ...still } = map;
  return still;
}

/** A video waiting for a still the DM picks, after the first frame could not be read. `problem` is why the last picked still was not used. */
export type PendingStill = { file: File; lowPower: boolean; problem: string | null };

/**
 * Where the first-frame probe sits: in the form, 1 × 1 px, so it works
 * before any scene or board exists. Hidden from screen readers with it.
 */
export function ProbeHost(props: { host: RefObject<HTMLDivElement | null> }) {
  return <div ref={props.host} aria-hidden style={PROBE_HOST} />;
}

// Out of the form's flow, so it adds no gap to the column it sits in.
const PROBE_HOST: CSSProperties = { position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "hidden", pointerEvents: "none" };

/**
 * When this device cannot read the first frame (4.1): the reason, Pick a
 * still image, and, after iOS Low Power Mode refused `play()`, Try again,
 * whose tap allows `play()`. A still of the wrong shape says so here too.
 */
export function StillPick(props: { pending: PendingStill; busy: boolean; /** Its words. */ says?: Ref<HTMLParagraphElement>; onStill(file: File): void; onRetry(): void }) {
  const { pending } = props;
  return (
    <div style={{ display: "grid", gap: theme.space(2), justifyItems: "start" }}>
      <p ref={props.says} role="alert" style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.text, overflowWrap: "anywhere" }}>
        {pending.problem ?? (pending.lowPower ? pointerWords(LOW_POWER_STOPPED) : NO_FIRST_FRAME)}
      </p>
      <Acts>
        <ActFile accept="image/*" disabled={props.busy} onFiles={(files) => props.onStill(files[0]!)}>
          Pick a still image
        </ActFile>
        {pending.lowPower && !pending.problem ? (
          <Act disabled={props.busy} onClick={props.onRetry}>
            Try again
          </Act>
        ) : null}
      </Acts>
    </div>
  );
}

/**
 * A video where a picture would be (4.6): a strip of film on the surface's
 * raised color, its holes in the border color, since a video has no small
 * copy of its own (D-261102-456). The Library's tile and the viewer's page
 * under Still both draw it.
 */
export function FilmStrip() {
  const holes = `repeating-linear-gradient(90deg, ${theme.color.border} 0 6px, transparent 6px 12px)`;
  const band: CSSProperties = { flex: "none", height: 8, margin: "4px 6px", background: holes, borderRadius: theme.radius.sm };
  return (
    <span aria-hidden style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: theme.color.surfaceRaised }}>
      <span style={band} />
      <span style={{ flex: 1, margin: "0 6px", border: `${theme.line.border}px solid ${theme.color.border}`, borderRadius: theme.radius.sm }} />
      <span style={band} />
    </span>
  );
}
