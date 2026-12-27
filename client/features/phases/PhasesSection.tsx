import { useEffect, useId, useRef, useState } from "react";
import type { MapPhase, Scene } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import { LossRow } from "../../components/DeletePart.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { useFoldMark } from "../../components/foldMark.ts";
import { aboutOf, Act, ActFile, Acts, ChooseOne, Leave, Line, Open, Part, Remove, Together, TypeAlone } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { useGoneFocus, useMovedFocus } from "../../components/movedFocus.ts";
import { Help } from "../../components/Panel.tsx";
import { Tag } from "../../components/Tag.tsx";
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
import { PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { nameFromFile, type MapAsset } from "../scenes/create.ts";
import { uploadErrorText, uploadMap } from "../scenes/upload.ts";
import { UvttAddPhase } from "../uvtt/UvttImport.tsx";
import { activePhaseId, addPhase, canAddPhase, movePhase, phasesOf, removePhase, removingSwitchesTo, renamePhase } from "./rules.ts";

/**
 * A map's phases in the scene's settings (docs/design/design-v1-maps-vision.md
 * section 3.4): the same place as another image, such as night or on fire.
 * Show a phase switches the map with one tap and no confirmation, since
 * the DM prepared it and the switch is the point. The list below adds,
 * renames, reorders and removes phases.
 *
 * Players get only the phase showing. Adding, renaming or reordering the
 * others changes nothing they receive, so none of it asks first.
 *
 * It sits in the Map image group under the image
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

  const phases = phasesOf(scene);
  const ids = phases.map((p) => p.id);
  const moveFocus = useMovedFocus(ids);
  const { list, going } = useGoneFocus<HTMLUListElement>(ids, EDIT, EDIT);
  useFoldMark(upload.busy ? "Uploading a phase…" : video.pending ? (video.pending.problem ?? "A phase needs a still image") : null);
  if (!scene.map) return null;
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

  const cancel = () => {
    abortRef.current?.abort();
    video.cancel();
    setUpload({ busy: false, waiting: false, error: null });
  };

  return (
    <Part title="Map phases" level={4}>
      {phases.length > 1 ? (
        <ChooseOne<string>
          label="Show a phase"
          search="scenes.map.phases"
          value={active ?? null}
          choices={phases.map((phase) => ({ value: phase.id, label: phase.name }))}
          onChange={(phaseId) => actions.dispatch({ t: "scene.setPhase", sceneId: scene.id, phaseId })}
        />
      ) : null}
      <ul ref={list} style={{ listStyle: "none", margin: 0, padding: 0, borderBottom: `${theme.line.border}px solid ${theme.color.border}` }}>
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
            switchesTo={removingSwitchesTo(phases, phase.id, phase.id === active)}
            onRename={(name) => send(renamePhase(scene, phase.id, name, actions.newId))}
            onMove={(delta) => {
              moveFocus();
              send(movePhase(scene, phase.id, delta));
            }}
            onRemove={() => {
              going(i);
              setEditing(null);
              send(removePhase(scene, phase.id));
            }}
          />
        ))}
      </ul>
      <Together>
        <Help>
          {canAddPhase(phases)
            ? "Another image of this same map, such as night or on fire. Players see only the phase showing. Tokens, fog and the build stay where they are."
            : `A map can have at most ${LIMITS.phasesPerScene} phases.`}
        </Help>
        {canAddPhase(phases) ? (
          <div ref={addRef} style={{ position: "relative", minWidth: 0 }}>
            <ProbeHost host={video.host} />
            <Together>
              <Acts>
                <ActFile accept={mapAccept(videos)} busy={upload.busy} busyWords="Uploading" onFiles={([file]) => (file ? void add(file) : undefined)}>
                  Add a phase
                </ActFile>
                <Act disabled={paste.disabled && !paste.reading} busy={paste.reading} busyWords="Pasting" onClick={paste.press}>
                  Paste an image
                </Act>
              </Acts>
              {/* The button over it says that it uploads, so a screen reader hears that once and no percents. */}
              {upload.busy ? <Loading small delay={0} live={false} text={upload.step ?? "Uploading…"} /> : null}
              {video.pending ? <StillPick pending={video.pending} busy={upload.busy} onStill={(still) => void add(video.pending!.file, false, still)} onRetry={() => void add(video.pending!.file)} /> : null}
              {(upload.busy && upload.video) || (video.pending && !upload.busy) ? (
                <Line>
                  <Leave onClick={cancel}>Cancel</Leave>
                </Line>
              ) : null}
              {videos ? <Help>{VIDEO_PICK_HELP}</Help> : null}
              <PasteStatus paste={paste} />
              <UvttAddPhase scene={scene} />
            </Together>
          </div>
        ) : null}
        <Loading text="Waiting for the server…" active={upload.waiting} />
        <ErrorText>{upload.error}</ErrorText>
      </Together>
    </Part>
  );
}

/** A row's Edit, which takes the focus once a removed row's own is gone. */
const EDIT = "[data-phase-edit]";

/** As wide as "Showing now" in its tag, the gap and Edit. */
const WORDS_PX = 190;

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
  /** The phase the map shows once this one is removed, where that changes what it shows. */
  switchesTo: MapPhase | undefined;
  onEdit(): void;
  onRename(name: string): void;
  onMove(delta: -1 | 1): void;
  onRemove(): void;
}) {
  const { phase } = props;
  const partId = useId();
  return (
    <li style={{ borderTop: `${theme.line.border}px solid ${theme.color.border}`, padding: `${theme.space(2)}px 0` }}>
      {/* Where the line is too short for "Showing now" beside Edit, the two go under the picture together. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: `${theme.space(2)}px ${theme.space(3)}px` }}>
        <Thumb assetId={phase.assetId} />
        <div style={{ flex: `1 1 ${WORDS_PX}px`, minWidth: 0, display: "flex", alignItems: "center", gap: theme.space(3) }}>
          <div style={{ flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5), justifyItems: "start" }}>
            <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), maxWidth: "100%", minWidth: 0 }}>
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
          <Open data-phase-edit="" aria-label={`Edit ${phase.name}`} open={props.editing} controls={partId} onClick={props.onEdit}>
            Edit
          </Open>
        </div>
      </div>
      {/* The name keeps its arrows on its line, and Remove takes a line of its own under them, so nothing wraps alone. */}
      {props.editing ? (
        <div id={partId} style={{ paddingTop: theme.space(2) }}>
          <Together>
            <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), minWidth: 0 }}>
              <PhaseName name={phase.name} onSave={props.onRename} />
              <Act alone="boxed" icon="arrowUp" why={props.first ? "It is the first already." : undefined} onClick={() => props.onMove(-1)}>
                {`Move ${phase.name} up`}
              </Act>
              <Act alone="boxed" icon="arrowDown" why={props.last ? "It is the last already." : undefined} onClick={() => props.onMove(1)}>
                {`Move ${phase.name} down`}
              </Act>
            </div>
            {props.canRemove ? (
              <LossRow lost={props.switchesTo ? `Removing it switches the map to ${props.switchesTo.name}.` : undefined}>
                <Remove about={aboutOf(props.about, props.switchesTo?.id, props.switchesTo?.name)} aria-label={`Remove ${phase.name}`} onRemove={props.onRemove}>
                  Remove
                </Remove>
              </LossRow>
            ) : null}
          </Together>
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
      <TypeAlone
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
      />
    </div>
  );
}
