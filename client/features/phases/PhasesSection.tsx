import { useEffect, useRef, useState } from "react";
import type { MapPhase, Scene } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { Button } from "../../components/Button.tsx";
import { ErrorText, Input } from "../../components/Field.tsx";
import { aboutOf } from "../../components/kinds/asking.ts";
import { Loading, Spinner } from "../../components/Loading.tsx";
import { buttonLook } from "../../components/looks.ts";
import { Help } from "../../components/Panel.tsx";
import { Tag } from "../../components/Tag.tsx";
import { accessibleName } from "../../lib/a11y.ts";
import { useEscapeDiscard } from "../../lib/escape.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { isVideoFile } from "../animmap/firstFrame.ts";
import { ProbeHost, StillPick, useVideoUpload } from "../animmap/MapVideoRow.tsx";
import { useServerAnimatedMaps } from "../animmap/status.ts";
import { animatedUploadText, mapAccept, stepText, VIDEO_PICK_HELP } from "../animmap/upload.ts";
import { PHASE_VIDEO_TAG } from "../animmap/words.ts";
import { ConfirmButton } from "../scenes/controls.tsx";
import { PasteButton, PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { nameFromFile, type MapAsset } from "../scenes/create.ts";
import { uploadErrorText, uploadMap } from "../scenes/upload.ts";
import { UvttAddPhase } from "../uvtt/UvttImport.tsx";
import { activePhaseId, addPhase, canAddPhase, movePhase, phasesOf, removeButtonProps, removePhase, renamePhase } from "./rules.ts";

/**
 * A map's phases in the scene's settings (docs/design/design-v1-maps-vision.md
 * section 3.4): the same place as another image, such as night or on fire.
 * A row of chips switches the map with one tap and no confirmation, since
 * the DM prepared it and the switch is the point. The list below adds,
 * renames, reorders and removes phases.
 *
 * Players get only the phase showing. Adding, renaming or reordering the
 * others changes nothing they receive, so none of it asks first.
 *
 * It sits in the Map and grid group under the map image's row
 * (docs/design/design-v1-map-discovery.md 8.4), a part of the group named as a
 * setting is, with a heading a level under the group's.
 */
export function PhasesSection(props: { scene: Scene }) {
  const { scene } = props;
  const actions = useRoomActions();
  const store = useRoomStore();
  const roomId = useRoomView((s) => s.roomId);
  const [editing, setEditing] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ busy: boolean; waiting: boolean; error: string | null; step?: string; video?: boolean }>({ busy: false, waiting: false, error: null });
  useReloadHold(upload.busy, "upload");
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);
  // A phase may be a video (docs/design/design-v1-animated-maps.md 4.1), while the server's switch is on.
  const videos = useServerAnimatedMaps();
  const video = useVideoUpload(roomId);
  useEffect(() => {
    setEditing(null);
    setUpload((u) => (u.busy ? u : { busy: false, waiting: false, error: null }));
  }, [scene.id]);
  // Only with focus in its row, since it uploads at once and the row is on screen whenever the scene's settings are (docs/design/design-v1-paste.md 1.2).
  const addRef = useRef<HTMLDivElement>(null);
  const paste = usePasteTarget(addRef, { accepts: "image", takes: "focus", disabled: upload.busy, onFile: (f) => void add(f, true) });

  if (!scene.map) return null;
  const phases = phasesOf(scene);
  const active = activePhaseId(scene, phases);
  const send = (list: MapPhase[] | null) => {
    if (list) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { phases: list } });
  };

  /** `still` is the DM's own image for a video whose first frame this device could not read. */
  const add = async (file: File, pasted = false, still?: File) => {
    const sceneId = scene.id;
    const animated = !pasted && videos && isVideoFile(file);
    const abort = new AbortController();
    abortRef.current = abort;
    setUpload({ busy: true, waiting: false, error: null, video: animated });
    const onWaiting = (waiting: boolean) => setUpload((u) => ({ ...u, waiting }));
    try {
      let asset: MapAsset;
      if (animated) {
        const done = await video.run(file, { signal: abort.signal, onWaiting, still, onStep: (step) => setUpload((u) => ({ ...u, step: stepText(step) })) });
        if (!done) {
          setUpload({ busy: false, waiting: false, error: null });
          return;
        }
        asset = done.asset;
      } else asset = await uploadMap(roomId, file, { pasted, signal: abort.signal, onWaiting });
      // The scene as it is now: the DM may have changed its grid or phases during the upload.
      const latest = store.getState().view?.scenes[sceneId];
      if (!latest) {
        video.cancel();
        setUpload({ busy: false, waiting: false, error: null });
        return;
      }
      const edit = addPhase(latest, { assetId: asset.id, widthPx: asset.width, heightPx: asset.height, name: nameFromFile(file.name), ...(asset.video ? { video: asset.video } : null) }, actions.newId);
      if ("problem" in edit) {
        video.cancel();
        setUpload({ busy: false, waiting: false, error: edit.problem });
        return;
      }
      setUpload({ busy: false, waiting: false, error: null });
      actions.dispatch({ t: "scene.update", sceneId, patch: { phases: edit.phases } });
      video.taken();
    } catch (err) {
      if (abort.signal.aborted) video.cancel();
      else setUpload({ busy: false, waiting: false, error: animated ? animatedUploadText(err) : uploadErrorText(err) });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  // One column that never grows past the panel: a phase name from a file can be 80 characters on one line.
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), minWidth: 0, padding: `${theme.space(2)}px 0` }}>
      <h4 style={{ margin: 0, fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight }}>
        Map phases
      </h4>
      {phases.length > 1 ? (
        <div role="group" aria-label="Show a phase" data-search="scenes.map.phases" style={{ display: "flex", alignItems: "center", gap: theme.space(1), flexWrap: "wrap" }}>
          {phases.map((phase) => {
            const title = phase.id === active ? `${phase.name} is showing` : `Show ${phase.name}`;
            return (
              <Button
                key={phase.id}
                size="sm"
                title={title}
                aria-label={accessibleName(phase.name, title)}
                pressed={phase.id === active}
                onClick={() => {
                  if (phase.id !== active) actions.dispatch({ t: "scene.setPhase", sceneId: scene.id, phaseId: phase.id });
                }}
                style={{ flex: "0 1 auto", minWidth: 0, maxWidth: "100%" }}
              >
                <span style={ellipsis}>{phase.name}</span>
              </Button>
            );
          })}
        </div>
      ) : null}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, borderBottom: `${theme.line.border}px solid ${theme.color.border}` }}>
        {phases.map((phase, i) => (
          <PhaseRow
            key={phase.id || "first"}
            about={aboutOf(scene.id, phase.id)}
            phase={phase}
            showing={phase.id === active}
            editing={editing === phase.id}
            onEdit={() => setEditing(editing === phase.id ? null : phase.id)}
            first={i === 0}
            last={i === phases.length - 1}
            canRemove={phases.length > 1}
            remove={removeButtonProps(phases, phase, phase.id === active)}
            onRename={(name) => send(renamePhase(scene, phase.id, name, actions.newId))}
            onMove={(delta) => send(movePhase(scene, phase.id, delta))}
            onRemove={() => {
              setEditing(null);
              send(removePhase(scene, phase.id));
            }}
          />
        ))}
      </ul>
      <Help>
        {canAddPhase(phases)
          ? "Another image of this same map, such as night or on fire. Players see only the phase showing. Tokens, fog and the build stay where they are."
          : `A map can have at most ${LIMITS.phasesPerScene} phases.`}
      </Help>
      {canAddPhase(phases) ? (
        <div ref={addRef} style={{ position: "relative", display: "grid", gap: theme.space(2), justifyItems: "start" }}>
          <ProbeHost host={video.host} />
          <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
            <AddPicker busy={upload.busy} step={upload.step} accept={mapAccept(videos)} onFile={(f) => void add(f)} />
            <PasteButton paste={paste} />
          </div>
          {upload.busy && upload.video ? (
            <Button
              size="sm"
              onClick={() => {
                abortRef.current?.abort();
                video.cancel();
                setUpload({ busy: false, waiting: false, error: null });
              }}
            >
              Cancel
            </Button>
          ) : null}
          {video.pending ? (
            <>
              <StillPick pending={video.pending} busy={upload.busy} onStill={(still) => void add(video.pending!.file, false, still)} onRetry={() => void add(video.pending!.file)} />
              {upload.busy ? null : (
                <Button size="sm" onClick={video.cancel}>
                  Cancel
                </Button>
              )}
            </>
          ) : null}
          {videos ? <Help>{VIDEO_PICK_HELP}</Help> : null}
          <PasteStatus paste={paste} />
          <UvttAddPhase scene={scene} />
        </div>
      ) : null}
      <Loading text="Waiting for the server…" active={upload.waiting} />
      <ErrorText>{upload.error}</ErrorText>
    </div>
  );
}

const ellipsis = { display: "block", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

function PhaseRow(props: {
  /** The scene and the phase, since the first phase of every scene has the same id. */
  about: string;
  phase: MapPhase;
  showing: boolean;
  editing: boolean;
  first: boolean;
  last: boolean;
  canRemove: boolean;
  remove: ReturnType<typeof removeButtonProps>;
  onEdit(): void;
  onRename(name: string): void;
  onMove(delta: -1 | 1): void;
  onRemove(): void;
}) {
  const { phase } = props;
  return (
    <li style={{ borderTop: `${theme.line.border}px solid ${theme.color.border}`, padding: `${theme.space(2)}px 0` }}>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(3) }}>
        <Thumb assetId={phase.assetId} />
        <div style={{ flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5), justifyItems: "start" }}>
          <div style={{ display: "flex", alignItems: "center", gap: theme.space(1), maxWidth: "100%", minWidth: 0 }}>
            <div style={{ ...ellipsis, fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight }}>{phase.name}</div>
            {/* After a video phase's name (docs/design/design-v1-animated-maps.md 4.2). */}
            {phase.video ? (
              <span style={{ flex: "none", display: "flex" }}>
                <Tag dense>{PHASE_VIDEO_TAG}</Tag>
              </span>
            ) : null}
          </div>
          {props.showing ? (
            <Tag tone="turn">Showing now</Tag>
          ) : (
            <div style={{ fontSize: theme.font.small, lineHeight: theme.leading.tight, color: theme.color.textMuted }}>
              {phase.widthPx} × {phase.heightPx} px
            </div>
          )}
        </div>
        <Button size="sm" aria-label={props.editing ? undefined : `Edit ${phase.name}`} title={props.editing ? undefined : `Edit ${phase.name}`} pressed={props.editing} onClick={props.onEdit}>
          {props.editing ? "Done" : "Edit"}
        </Button>
      </div>
      {/* The name keeps its arrows on its line, and Remove takes a line of its own under them, so nothing wraps alone. */}
      {props.editing ? (
        <div style={{ display: "grid", gap: theme.space(2), justifyItems: "start", padding: `${theme.space(2)}px 0 0` }}>
          <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), width: "100%", minWidth: 0 }}>
            <PhaseName name={phase.name} onSave={props.onRename} />
            <Button size="sm" icon="arrowUp" iconOnly="always" aria-label={`Move ${phase.name} up`} disabled={props.first} onClick={() => props.onMove(-1)} />
            <Button size="sm" icon="arrowDown" iconOnly="always" aria-label={`Move ${phase.name} down`} disabled={props.last} onClick={() => props.onMove(1)} />
          </div>
          {props.canRemove ? (
            <ConfirmButton about={props.about} {...props.remove} onConfirm={props.onRemove} />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The phase's own small image, or a plain swatch while it loads or if it will not. */
function Thumb(props: { assetId: string }) {
  const assets = useAssets();
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [props.assetId]);
  const box = { flex: "none", width: 64, height: 44, borderRadius: theme.radius.sm, background: theme.color.surfaceRaised, objectFit: "cover" } as const;
  if (broken) return <span aria-hidden style={{ ...box, display: "block" }} />;
  return <img src={assets.url(props.assetId, "thumb")} alt="" loading="lazy" onError={() => setBroken(true)} style={box} />;
}

function PhaseName(props: { name: string; onSave(name: string): void }) {
  const [text, setText] = useState(props.name);
  // Enter saves, and the blur that follows must not save the same name again.
  const saved = useRef(props.name);
  useEffect(() => {
    setText(props.name);
    saved.current = props.name;
  }, [props.name]);
  const save = () => {
    const trimmed = text.trim();
    if (trimmed && trimmed !== saved.current) {
      saved.current = trimmed;
      props.onSave(trimmed);
    } else if (!trimmed) {
      setText(props.name);
    }
  };
  const drop = useEscapeDiscard(() => setText(props.name));
  return (
    <div style={{ flex: "1 1 0", minWidth: 0, display: "flex" }}>
      <Input
        aria-label="Phase name"
        value={text}
        {...{ [SAVED_VALUE_ATTR]: props.name }}
        maxLength={80}
        onChange={(e) => {
          drop.onType();
          setText(e.target.value);
        }}
        onFocus={drop.onFocus}
        onBlur={() => (drop.blurSaves() ? save() : undefined)}
        onKeyDown={(e) => {
          drop.onKeyDown(e);
          if (e.key === "Enter") save();
        }}
        style={{ flex: 1, width: "100%", minWidth: 0 }}
      />
    </div>
  );
}

function AddPicker(props: { busy: boolean; step?: string; accept: string; onFile(file: File): void }) {
  return (
    <label
      style={{
        position: "relative",
        display: "inline-grid",
        placeItems: "center",
        minHeight: theme.touch,
        padding: `0 ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        fontSize: theme.font.body14,
        fontWeight: theme.weight.strong,
        cursor: props.busy ? "default" : "pointer",
        ...buttonLook("secondary", { disabled: props.busy }),
      }}
    >
      {props.busy ? (
        <span style={{ display: "inline-flex", alignItems: "center", gap: theme.space(2) }}>
          <Spinner size={theme.icon.sm} />
          {props.step ?? "Uploading…"}
        </span>
      ) : (
        "Add a phase"
      )}
      <input
        type="file"
        accept={props.accept}
        aria-label="Add a phase from an image"
        disabled={props.busy}
        // An empty title, or Chrome shows "No file chosen" on hover over the whole button.
        title=""
        style={{ position: "absolute", inset: 0, opacity: 0, width: "100%", cursor: "pointer" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) props.onFile(f);
        }}
      />
    </label>
  );
}
