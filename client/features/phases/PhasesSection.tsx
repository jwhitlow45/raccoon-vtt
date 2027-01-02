import { useEffect, useId, useRef, useState } from "react";
import type { MapPhase, Scene } from "#shared/model.ts";
import type { PhaseChange } from "#shared/protocol.ts";
import { PHASE_WORDS, phasesOf } from "#shared/reducer/phases.ts";
import { LossRow } from "../../components/DeletePart.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { useFoldMark } from "../../components/foldMark.ts";
import { aboutOf, Act, ActFile, Acts, ChooseOne, Leave, Line, Open, Part, Remove, Together, TypeAlone } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { useGoneFocus, useMovedFocus } from "../../components/movedFocus.ts";
import { Help } from "../../components/Panel.tsx";
import { Tag } from "../../components/Tag.tsx";
import { useSavedName } from "../../components/useSavedField.ts";
import { theme } from "../../lib/theme.ts";
import type { OnAnswer } from "../../state/types.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { ProbeHost, StillPick } from "../animmap/MapVideoRow.tsx";
import { mapAccept, VIDEO_PICK_HELP } from "../animmap/upload.ts";
import { PHASE_VIDEO_TAG } from "../animmap/words.ts";
import { PasteStatus, usePasteTarget } from "../images/PasteImage.tsx";
import { nameFromFile } from "../scenes/create.ts";
import { useMapUpload } from "../scenes/mapUploads.ts";
import { UvttAddPhase } from "../uvtt/UvttImport.tsx";
import { activePhaseId, addPhase, canAddPhase, movePhase, removePhase, removingSwitchesTo, renamePhase } from "./rules.ts";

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
  const ui = useRoomUi();
  const roomId = useRoomView((s) => s.roomId);
  const [editing, setEditing] = useState<string | null>(null);
  const { upload: kept, now: upload, pending, videos, ...row } = useMapUpload(`phase:${scene.id}`, roomId, { close: () => {} }, { stands: (view, waits) => hasRow(view.scenes[scene.id], waits) });
  useEffect(() => setEditing(null), [scene.id]);
  // Only with focus in its row, since it uploads at once and the row is on screen whenever the scene's settings are (docs/design/design-v1-paste.md 1.2).
  const addRef = useRef<HTMLDivElement>(null);
  const paste = usePasteTarget(addRef, { accepts: "image", takes: "focus", disabled: upload.busy, onFile: (f) => void add(f, true) });

  const phases = phasesOf(scene);
  const ids = phases.map((p) => p.id);
  const moveFocus = useMovedFocus(ids);
  const { list, going } = useGoneFocus<HTMLUListElement>(ids, EDIT, EDIT);
  useFoldMark(upload.busy ? "Uploading a phase…" : pending ? (pending.problem ?? "A phase needs a still image") : null);
  if (!scene.map) return null;
  const active = activePhaseId(scene, phases);
  /** A name's row may be gone with its phase by the time it saves. The room says so then. */
  const rename = (phaseId: string, name: string) => {
    const now = store.getState().view?.scenes[scene.id];
    if (now) send(renamePhase(now, phaseId, name));
  };
  const send = (phase: PhaseChange | null) => {
    if (phase) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { phase } });
  };

  /** `still` is the DM's own image for a video whose first frame this device could not read. */
  const add = (file: File, pasted = false, still?: File) =>
    row.bring(file, {
      pasted,
      still,
      words: { of: scene.name, still: `${scene.name}'s new map phase needs a still image. Scene settings asks for it.`, gone: `${scene.name || "Untitled"} was deleted, so its new map phase was not added.` },
      land({ asset }, _, seen) {
        // The scene as it is now: the DM may have changed its grid or phases during the upload.
        const latest = store.getState().view?.scenes[scene.id];
        if (!latest) return { kept: false };
        const edit = addPhase(latest, { assetId: asset.id, widthPx: asset.width, heightPx: asset.height, name: nameFromFile(file.name), ...(asset.video ? { video: asset.video } : null) }, actions.newId);
        if ("problem" in edit) return { kept: false, problem: edit.problem };
        // Another DM may take the last place in the list first, so it is in only once the room says so.
        const onAnswer: OnAnswer = (answer, _refusal, unknown) => {
          // With the connection lost before the answer, the next snapshot says whether it is in.
          const landed = answer === "taken" || (unknown === "snapshot" && store.getState().view?.scenes[scene.id]?.phases?.some((p) => p.id === edit.add.id));
          if (landed && !seen) ui.notify(`${latest.name} has a new map phase, ${edit.add.name}.`);
        };
        actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { phase: edit } }, { onAnswer });
        return { kept: true };
      },
    });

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
            key={phase.id}
            about={aboutOf(scene.id, phase.id)}
            phase={phase}
            showing={phase.id === active}
            editing={editing === phase.id}
            onEdit={() => setEditing(editing === phase.id ? null : phase.id)}
            first={i === 0}
            last={i === phases.length - 1}
            canRemove={phases.length > 1}
            switchesTo={removingSwitchesTo(phases, phase.id, phase.id === active)}
            onRename={(name) => rename(phase.id, name)}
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
            : PHASE_WORDS.full}
        </Help>
        {canAddPhase(phases) ? (
          <div ref={addRef} style={{ position: "relative", minWidth: 0 }}>
            <ProbeHost host={kept.host} />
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
              {pending ? <StillPick says={kept.says} pending={pending} busy={upload.busy} onStill={(still) => void add(pending.file, false, still)} onRetry={() => void add(pending.file)} /> : null}
              {upload.busy || pending ? (
                <Line>
                  <Leave onClick={row.cancel}>Cancel</Leave>
                </Line>
              ) : null}
              {videos ? <Help>{VIDEO_PICK_HELP}</Help> : null}
              <PasteStatus paste={paste} />
              <UvttAddPhase scene={scene} />
            </Together>
          </div>
        ) : null}
        <Loading text="Waiting for the server…" active={upload.waiting} />
        <ErrorText ref={kept.says}>{upload.error}</ErrorText>
      </Together>
    </Part>
  );
}

/** Whether a phase on its way still has a scene, and one whose video waits for a still the row that asks for it, which goes with the map and while the list is full. */
const hasRow = (scene: Scene | undefined, waits: boolean) => scene !== undefined && (!waits || (scene.map !== undefined && canAddPhase(phasesOf(scene))));

/** A row's Edit, which takes the focus once a removed row's own is gone. */
const EDIT = "[data-phase-edit]";

/** As wide as "Showing now" in its tag, the gap and Edit. */
const WORDS_PX = 190;

const ellipsis = { display: "block", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

function PhaseRow(props: {
  /** The scene and the phase. */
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
  const { field } = useSavedName(props.name, props.onSave);
  return (
    <div style={{ flex: "1 1 0", minWidth: 0, display: "flex" }}>
      <TypeAlone aria-label="Phase name" maxLength={80} {...field} />
    </div>
  );
}
