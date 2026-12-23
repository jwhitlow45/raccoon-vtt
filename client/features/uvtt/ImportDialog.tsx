import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LIMITS } from "#shared/limits.ts";
import { GROUND_FLOOR, NEW_FLOOR } from "#shared/reducer/floors.ts";
import { Button } from "../../components/Button.tsx";
import { Checkbox } from "../../components/Checkbox.tsx";
import { Dialog } from "../../components/Dialog.tsx";
import { ErrorText, Field } from "../../components/Field.tsx";
import { Loading } from "../../components/Loading.tsx";
import { buttonLook } from "../../components/looks.ts";
import { Help, Note } from "../../components/Panel.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { ApiError } from "../../lib/api.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import type { OpAnswer } from "../../state/types.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { addPhase } from "../phases/rules.ts";
import { companionsNow, sceneMade, type Left } from "../scenes/arrival.ts";
import { newSceneIntent, newScenePreset, pickNow, withPlayersSee } from "../scenes/create.ts";
import { floorAddRefusal, floorCreateOf, floorNameOf } from "../scenes/floorSource.ts";
import { uploadErrorText, uploadMap } from "../scenes/upload.ts";
import { importOps, importScene, placeMap, type SceneInput } from "./batch.ts";
import { UvttWorker, type Progress } from "./client.ts";
import type { ImportOptions, ImportPlan } from "./convert.ts";
import { count, EXTENSIONS, GRID_PROBLEM, type Device } from "./limits.ts";
import type { ReadInfo } from "./messages.ts";
import {
  addAnswer,
  CHECK_MS,
  earlyShapeProblem,
  floorOutcomeText,
  importName,
  importOutcome,
  importSight,
  movedOn,
  mustCount,
  NO_ANSWERS,
  outcomeText,
  perPlayerNote,
  sceneShown,
  sentContents,
  storedContents,
  workerKind,
  type Answers,
  type Contents,
  type ImportTarget,
} from "./rules.ts";
import { foundLine, imageNote, notes, shapeNote, sizeText, summaryLight } from "./summary.ts";
import type { LightLevel, Scene, ScenePreset } from "#shared/model.ts";
import { NewScenePlayersSee, type PlayersSeeValue } from "../vision/PlayersSee.tsx";
import { walllessFile } from "../vision/playersSeeRules.ts";
import { lightOf } from "../vision/settings.ts";
import { IMPORT_CHOICE_NAME, UvttLightChoice } from "../vision/UvttLightChoice.tsx";
import { lightsLead, startingLight, type LightProposal, whyShown } from "../vision/uvttLight.ts";

/**
 * The Universal VTT import's dialog (docs/design/design-v1-maps-vision.md section
 * 3.1, "DM behavior"): reading the file in the worker, a summary sheet to
 * check it against the map, then the image upload and the ops, each step
 * saying what it is doing, and every path ending in the new scene or a
 * plain sentence. Opened from a scene's phases, it adds only the image.
 * A new scene starts on what players see by the room's default, or Like
 * the scene on the DM's screen (docs/design/design-v1-map-discovery.md 8.1). A
 * map that brings its own lights starts dark under party vision instead,
 * and the summary leads by saying so (D-261028-08).
 *
 * Once the walls are being sent, closing the dialog only hides it. The
 * ops go on, and the import still ends in the new scene or a toast.
 *
 * Aimed at a floor (docs/design/design-v1-floors.md phase 3, 3.6), it makes
 * a floor just above or below the floor `beside` in place of a scene: the
 * same summary and steps, Like naming the floor beside, the add's refusals
 * asked before the upload and again after it, and a first op that makes the
 * floor with the file's own settings (scenes/floorSource.ts).
 */

export type { ImportTarget };

type Step =
  | { k: "reading"; progress: Progress | null }
  | { k: "summary" }
  | { k: "image" }
  | { k: "upload"; bytes: number; waiting: boolean }
  | { k: "walls"; answered: number; total: number }
  /** Answers were lost with the connection, so the new scene is opened and its contents counted. */
  | { k: "checking" }
  /** `back` returns to the summary, for a failure the DM can try again from. */
  | { k: "failed"; error: string; back: boolean };

type Read = { info: ReadInfo; plan: ImportPlan | null; problem: string | null; preview: string };

const READING_TEXT: Record<Progress["stage"], string> = {
  reading: "Reading the file…",
  checking: "Checking the map…",
  decoding: "Reading the map image…",
  converting: "Working out the walls…",
  resizing: "Resizing the map image…",
};

export function ImportDialog(props: {
  file: File;
  target: ImportTarget;
  device: Device;
  onClose(): void;
  /** A floor's import ended complete with the dialog open: the Floors group opens the floor's page on its name. */
  onFloor?(floorId: string): void;
}) {
  const actions = useRoomActions();
  const store = useRoomStore();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const roomId = useRoomView((s) => s.roomId);
  const feetPerCell = useRoomView((s) => s.view?.meta.settings.feetPerCell ?? 5);
  const phaseScene = useRoomView((s) => (props.target.kind === "phase" ? s.view?.scenes[props.target.sceneId] : undefined));
  const floorTarget = props.target.kind === "floor" ? props.target : null;
  /** The floor beside the new one, which Like copies and the words name. */
  const beside = useRoomView((s) => (floorTarget ? s.view?.scenes[floorTarget.beside] : undefined));
  const [file, setFile] = useState(props.file);
  const [step, setStep] = useState<Step>({ k: "reading", progress: null });
  const [read, setRead] = useState<Read | null>(null);
  const [name, setName] = useState(() => importName(props.file.name, props.target));
  const [objects, setObjects] = useState(true);
  const [portals, setPortals] = useState<ImportOptions["portals"]>("window");
  const setting = useRoomView((s) => s.view?.meta.settings.newScenePlayers);
  const shape = useRoomView((s) => shapeNote(s.view?.meta.settings.newScenes));
  const onScreen = useRoomView((s) => (s.sceneId ? s.view?.scenes[s.sceneId] : undefined));
  // A floor's Like is the floor beside it, named for the floor: "Like Ground floor". A scene's one floor takes that name with its first add.
  const besideName = beside?.floor?.name ?? GROUND_FLOOR;
  const current = floorTarget ? (beside ? { ...beside, name: besideName } : undefined) : onScreen;
  /** The DM's pick of Players see. Until there is one, Explore for a map that brings lights, else the room's default for an import. */
  const [seen, setSeen] = useState<PlayersSeeValue | null>(null);
  /** The DM's pick of the scene's light level. Until there is one, the file's proposal, else Bright. */
  const [light, setLight] = useState<LightLevel | null>(null);
  /** A light picked in the row or by the lead since Like was picked, which a floor then sends whole (rules.ts `importSight`). */
  const [lightTouched, setLightTouched] = useState(false);
  const [converting, setConverting] = useState(false);
  /** The options the plan on screen was worked out with. */
  const [planKey, setPlanKey] = useState<string | null>(null);
  const workerRef = useRef<UvttWorker | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const options: ImportOptions = { objects, portals, feetPerCell };
  // A string, so a target object made afresh by each render of the opener never starts the worker over.
  const kind = workerKind(props.target);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      workerRef.current?.terminate();
      abortRef.current?.abort();
    };
  }, []);

  // Each file gets its own worker, so a second pick never races the first.
  useEffect(() => {
    workerRef.current?.terminate();
    const worker = new UvttWorker((progress) => setStep((s) => (s.k === "reading" ? { k: "reading", progress } : s)));
    workerRef.current = worker;
    setRead(null);
    setPlanKey(null);
    // Players see and light start from each file's own proposal, so a pick made for a file that failed never stands over the next.
    setSeen(null);
    setLight(null);
    setLightTouched(false);
    setStep({ k: "reading", progress: null });
    let preview: string | null = null;
    const asked = optionsRef.current;
    worker.read(file, props.device, kind, asked).then(
      (result) => {
        if (workerRef.current !== worker) return;
        preview = URL.createObjectURL(result.info.image.blob);
        setRead({ ...result, preview });
        setPlanKey(JSON.stringify(asked));
        setStep({ k: "summary" });
      },
      (err: unknown) => {
        if (workerRef.current !== worker || isAbort(err)) return;
        setStep({ k: "failed", error: errorText(err), back: false });
      },
    );
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [file, props.device, kind]);

  // The walls change with the options, so the counts are worked out again. A change made meanwhile runs once that finishes.
  const optionsKey = JSON.stringify(options);
  useEffect(() => {
    const worker = workerRef.current;
    if (!read || !worker || kind !== "scene" || converting || planKey === null || planKey === optionsKey) return;
    setConverting(true);
    worker.convert(optionsRef.current).then(
      (result) => {
        if (workerRef.current !== worker) return;
        setRead((r) => (r ? { ...r, plan: result.plan, problem: result.problem } : r));
        setPlanKey(optionsKey);
        setConverting(false);
      },
      (err: unknown) => {
        if (workerRef.current !== worker || isAbort(err)) return;
        setConverting(false);
        setStep({ k: "failed", error: errorText(err), back: false });
      },
    );
  }, [read, converting, planKey, optionsKey, kind]);

  const busy = step.k === "image" || step.k === "upload" || step.k === "walls" || step.k === "checking";
  // Open, it holds a file the DM picked and read, unless that file gave nothing to go on with.
  useReloadHold(step.k !== "failed" || step.back, busy ? "upload" : "typed");
  const phase = props.target.kind === "phase";
  const roomDefault = newScenePreset(setting, "uvtt");
  const proposal = summaryLight(read);
  const start = startingLight(proposal, roomDefault);
  const picked = { seen: seen ?? start.seen, light: light ?? start.light };
  const lead = phase ? null : lightsLead(proposal, picked, roomDefault);
  const why = whyShown(proposal, picked);

  const pickAnother = (next: File) => {
    abortRef.current?.abort();
    setName(importName(next.name, props.target));
    setFile(next);
  };

  /** The image as the server will keep it: the file's own, or the worker's smaller copy. */
  const uploadImage = async (signal: AbortSignal) => {
    const worker = workerRef.current;
    if (!worker || !read) throw new Error("Choose the file again.");
    setStep({ k: "image" });
    const image = await worker.image();
    setStep({ k: "upload", bytes: image.blob.size, waiting: false });
    const ext = image.blob.type === "image/png" ? "png" : image.blob.type === "image/jpeg" ? "jpg" : "webp";
    const upload = new File([image.blob], `${name.trim() || "map"}.${ext}`, { type: image.blob.type });
    return uploadMap(roomId, upload, { signal, onWaiting: (waiting) => setStep((s) => (s.k === "upload" ? { ...s, waiting } : s)) });
  };

  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    if (busy) return;
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      await work(abort.signal);
    } catch (err) {
      if (!mounted.current) return;
      if (abort.signal.aborted || isAbort(err)) {
        setStep({ k: "summary" });
        return;
      }
      setStep({ k: "failed", error: errorText(err), back: true });
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
    }
  };

  /**
   * How the import ended, said whether the dialog is open or hidden. A lost
   * answer can hide a refusal, so when some are lost the new scene is
   * counted against what was sent. A DM device holds only the contents of
   * the scene it shows (design 7.3), so the scene opens first. A DM who hid
   * the dialog and went to another scene has moved on: the new scene does
   * not pull them away, and a toast says how it ended.
   */
  const finish = async (scene: SceneInput, plan: ImportPlan, answers: Answers, startScene: string | null, floor: { name: string; scene: string } | null) => {
    const id = scene.id;
    const exists = () => store.getState().view?.scenes[id] !== undefined;
    const mayOpen = () => mounted.current || !movedOn(startScene, store.getState(), id);
    let opened = false;
    let left: Left | null = null;
    const open = () => {
      if (opened) return;
      opened = true;
      // Read before the switch, which takes the old scene's tokens away.
      left = companionsNow(scope);
      actions.switchScene(id);
    };
    let contents: Contents | null = null;
    if (mustCount(answers, exists()) && mayOpen()) {
      if (mounted.current) setStep({ k: "checking" });
      open();
      const view = (await sceneShown(store, id, CHECK_MS)) ? store.getState().view : null;
      contents = view ? storedContents(view, id) : null;
    }
    const outcome = importOutcome(answers, { exists: exists(), contents }, sentContents(plan));
    if (outcome.k === "complete" && mayOpen()) open();
    // Recorded at the outcome and not at the switch, so a scene opened only to be counted raises no notice while its import may still have failed (D-261222-381 r1). A floor is no new scene.
    if (outcome.k === "complete" && opened && floor === null) sceneMade(scope, id, left);
    const { text, tone } = floor ? floorOutcomeText(outcome, store.getState().view?.scenes[id]?.floor?.name ?? floor.name, floor.scene, opened) : outcomeText(outcome, scene.name, opened);
    if (!mounted.current) {
      ui.notify(text, tone);
      return;
    }
    if (outcome.k !== "complete") {
      setStep({ k: "failed", back: false, error: text });
      return;
    }
    if (outcome.checked) ui.notify(text, tone);
    if (floor) props.onFloor?.(id);
    props.onClose();
  };

  /** Why the floor cannot be added now, on the latest view, or null: a scene or a phase is never refused here. */
  const floorRefusal = (): string | null => {
    const view = store.getState().view;
    return floorTarget && view ? floorAddRefusal(view, floorTarget) : null;
  };

  const createScene = () =>
    run(async (signal) => {
      const plan = read?.plan;
      if (!read || !plan) return;
      // A floor's add is asked before the upload and again once it answers, so a change made meanwhile that refuses it sends nothing (3.6).
      const early = floorRefusal();
      if (early) throw new Error(early);
      // Like holds its scene by id through the upload, and reads it after (create.ts `pickNow`).
      const intent = newSceneIntent(picked.seen, current);
      const asset = await uploadImage(signal);
      const map = placeMap(plan, { assetId: asset.id, width: asset.width, height: asset.height, fileImageWidth: read.info.image.width });
      if (!map) throw new Error(GRID_PROBLEM);
      const late = floorRefusal();
      if (late) throw new Error(late);
      const level = picked.light;
      const { pick, gone } = pickNow(intent, store.getState().view, "uvtt");
      if (gone) ui.notify(gone);
      const scene = withPlayersSee(importScene(plan, map, { id: actions.newId(), name, light: level }), pick, level);
      const ops = importOps(scene, plan, actions.newId);
      // The floor's add in place of the scene's, the rest unchanged: Like untouched sends no fog or vision, any other pick all of it.
      if (floorTarget) ops[0] = floorCreateOf(scene, floorTarget, name, importSight(picked.seen, lightTouched));
      const sentName = floorNameOf(name);
      const floor = floorTarget ? { name: sentName === "" ? NEW_FLOOR : sentName, scene: store.getState().view?.scenes[floorTarget.beside]?.name ?? beside?.name ?? "" } : null;
      // One undo group, so one undo takes the whole scene back (design 7.7).
      const group = actions.newId();
      // The dialog covers the room, so the DM can go to another scene only once it is hidden.
      const startScene = store.getState().sceneId;
      let answers = NO_ANSWERS;
      let answered = 0;
      setStep({ k: "walls", answered: 0, total: ops.length });
      await new Promise<void>((resolve) => {
        const settle = (answer: OpAnswer) => {
          answers = addAnswer(answers, answer);
          answered++;
          if (mounted.current) setStep({ k: "walls", answered, total: ops.length });
          if (answered === ops.length) resolve();
        };
        for (const op of ops) {
          if (actions.dispatch(op, { group, groupScope: "setup", onAnswer: settle }) === null) settle("refused");
        }
      });
      await finish(scene, plan, answers, startScene, floor);
    });

  const addAsPhase = () =>
    run(async (signal) => {
      if (props.target.kind !== "phase" || !read) return;
      const sceneId = props.target.sceneId;
      const asset = await uploadImage(signal);
      // The scene as it is now: the DM may have changed its grid or phases during the upload.
      const latest = store.getState().view?.scenes[sceneId];
      if (!latest) throw new Error("That scene was deleted.");
      const edit = addPhase(latest, { assetId: asset.id, widthPx: asset.width, heightPx: asset.height, name }, actions.newId);
      if ("problem" in edit) throw new Error(edit.problem);
      actions.dispatch({ t: "scene.update", sceneId, patch: { phases: edit.phases } });
      props.onClose();
    });

  const shapeProblem = phase && read && phaseScene ? earlyShapeProblem(phaseScene, { ...read.info.image, resize: read.info.resize }) : null;
  const canCreate = !!read && !busy && !converting && (phase ? !shapeProblem && !!phaseScene : !!read.plan && planKey === optionsKey);
  const primaryLabel = phase ? (busy ? "Adding…" : `Add as a phase of ${phaseScene?.name ?? "the scene"}`) : floorTarget ? (busy ? "Adding…" : "Add the floor") : busy ? "Creating…" : "Create scene";
  const title = phase ? "Add a phase from a Universal VTT file" : floorTarget ? `Import a floor ${floorTarget.side} ${besideName}` : "Import a Universal VTT map";

  return (
    <Dialog
      title={title}
      onClose={props.onClose}
      width="lg"
      phone="fill"
      footer={
        <>
          {step.k === "image" || step.k === "upload" ? (
            <Button onClick={() => abortRef.current?.abort()}>Cancel</Button>
          ) : (
            <Button onClick={props.onClose}>{step.k === "walls" ? "Hide (keep this page open)" : step.k === "checking" ? "Hide" : "Close"}</Button>
          )}
          {step.k === "failed" || step.k === "reading" ? null : (
            <Button variant="primary" busy={busy} disabled={!canCreate && !busy} onClick={() => void (phase ? addAsPhase() : createScene())}>
              {primaryLabel}
            </Button>
          )}
        </>
      }
    >
      <div style={{ display: "grid", gap: theme.space(3), fontSize: theme.font.body14 }}>
        {step.k === "reading" ? <ReadingProgress progress={step.progress} /> : null}
        {step.k === "failed" ? (
          <>
            <ErrorText>{step.error}</ErrorText>
            <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
              {step.back && read ? <Button onClick={() => setStep({ k: "summary" })}>Back</Button> : null}
              <FilePicker label="Choose another file" device={props.device} onFile={pickAnother} />
            </div>
          </>
        ) : null}
        {read && step.k !== "reading" && step.k !== "failed" ? (
          <Summary
            read={read}
            phase={phase}
            floor={floorTarget !== null}
            shape={floorTarget ? null : shape}
            name={name}
            onName={setName}
            disabled={busy}
            lead={
              lead ? (
                <LightsLead
                  text={lead.text}
                  action={lead.action}
                  disabled={busy}
                  onPick={() => {
                    setSeen(lead.to.seen);
                    setLight(lead.to.light);
                    setLightTouched(true);
                  }}
                />
              ) : null
            }
            options={
              phase ? null : (
                <Options
                  read={read}
                  objects={objects}
                  onObjects={setObjects}
                  portals={portals}
                  onPortals={setPortals}
                  setting={setting}
                  seen={picked.seen}
                  like={current}
                  onSeen={(v) => {
                    setSeen(v);
                    // Like brings the scene's light too, which the light row then shows and the DM can still change.
                    if (v === "like" && current) setLight(lightOf(current));
                    setLightTouched(false);
                  }}
                  light={picked.light}
                  onLight={(v) => {
                    setLight(v);
                    setLightTouched(true);
                  }}
                  perPlayerNote={floorTarget && beside?.vision?.perPlayer && picked.seen !== "like" ? perPlayerNote(besideName) : null}
                  why={why}
                  disabled={busy}
                />
              )
            }
            problem={shapeProblem ?? (phase ? null : read.problem)}
            converting={converting}
          />
        ) : null}
        <CreateProgress step={step} floor={floorTarget !== null} />
      </div>
    </Dialog>
  );
}

/** An upload's own wording for server answers, the worker's sentence for everything else. */
function errorText(err: unknown): string {
  if (err instanceof ApiError) return uploadErrorText(err);
  return err instanceof Error ? err.message : String(err);
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** How far a step has got. In muted text, as the spinner beside it is: progress is a status, and the accent means "act here". */
function Bar(props: { fraction: number }) {
  return (
    <div aria-hidden style={{ height: 6, borderRadius: theme.radius.pill, background: theme.color.surfaceRaised, overflow: "hidden" }}>
      <div style={{ width: `${Math.round(Math.min(1, Math.max(0, props.fraction)) * 100)}%`, height: "100%", background: theme.color.textMuted }} />
    </div>
  );
}

function ReadingProgress(props: { progress: Progress | null }) {
  const stage = props.progress?.stage ?? "reading";
  const { done, total } = props.progress ?? {};
  const fraction = stage === "reading" && done !== undefined && total ? done / total : null;
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      <Loading delay={0} text={READING_TEXT[stage]} detail={fraction === null ? null : `${Math.floor(fraction * 100)}%`} />
      {fraction === null ? null : <Bar fraction={fraction} />}
    </div>
  );
}

function CreateProgress(props: { step: Step; floor: boolean }) {
  const { step } = props;
  if (step.k === "image") return <Loading delay={0} text="Getting the map image ready…" />;
  if (step.k === "upload") {
    return (
      <div style={{ display: "grid", gap: theme.space(1) }}>
        <Loading delay={0} text="Uploading the map…" detail={sizeText(step.bytes)} />
        {step.waiting ? <Help>Waiting for the server…</Help> : null}
      </div>
    );
  }
  if (step.k === "walls") {
    return (
      <div style={{ display: "grid", gap: theme.space(2) }}>
        <Loading delay={0} text="Adding walls…" detail={`${count(step.answered)} of ${count(step.total)} steps`} />
        <Bar fraction={step.answered / Math.max(1, step.total)} />
        <Note>Keep this page open until the walls are added.</Note>
      </div>
    );
  }
  if (step.k === "checking") return <Loading delay={0} text={props.floor ? "Checking the new floor…" : "Checking the new scene…"} detail="The connection dropped while the walls were sent." />;
  return null;
}

function Summary(props: {
  read: Read;
  phase: boolean;
  /** A floor's import: the name field names the floor and holds a floor name's 40 characters. */
  floor: boolean;
  /** Why the scene is made on squares, in a room whose new scenes start on hexes. */
  shape: string | null;
  name: string;
  onName(name: string): void;
  disabled: boolean;
  /** The line for a map that brings its own lights, which leads the summary. */
  lead: ReactNode;
  options: ReactNode;
  problem: string | null;
  converting: boolean;
}) {
  const { read } = props;
  const plan = read.plan;
  const frame = plan?.frame;
  return (
    <div style={{ display: "grid", gap: theme.space(3) }}>
      {props.lead}
      <img
        src={read.preview}
        alt="The map's image"
        style={{ display: "block", width: "100%", maxHeight: 220, objectFit: "contain", borderRadius: theme.radius.md, background: theme.color.bg }}
      />
      <Field
        label={props.phase ? "Phase name" : props.floor ? "Floor name" : "Scene name"}
        value={props.name}
        maxLength={props.floor ? LIMITS.floorNameChars : 80}
        disabled={props.disabled}
        onChange={(e) => props.onName(e.target.value)}
      />
      <p style={{ margin: 0, color: theme.color.textMuted }}>
        {frame ? `${count(frame.w)} × ${count(frame.h)} squares, ` : ""}
        {count(read.info.image.width)} × {count(read.info.image.height)} pixels
        {imageNote(read.info.image, read.info.resize)}.
      </p>
      {props.shape && !props.phase ? <Help>{props.shape}</Help> : null}
      {props.phase ? (
        <Help>Only the image is added. The scene keeps its own walls, doors and lights, and its grid lines up with the new image.</Help>
      ) : plan ? (
        <div style={{ display: "grid", gap: theme.space(1) }}>
          <span style={{ fontWeight: theme.weight.strong }}>What it found</span>
          <span>{foundLine(plan.summary)}</span>
          {notes(plan.summary).map((n) => (
            <Help key={n}>{n}</Help>
          ))}
        </div>
      ) : null}
      {props.options}
      {props.converting ? <Loading text="Working out the walls…" /> : null}
      {props.problem ? (
        <p role="alert" style={{ margin: 0, fontSize: theme.font.body14, color: theme.color.warning }}>
          {props.problem}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The summary's first line for a map that brings its own lights
 * (D-261028-08), with its one-tap choice beside it. The sentence is a
 * polite live region, so a screen reader hears where a tap left the scene.
 */
function LightsLead(props: { text: string; action: string; disabled: boolean; onPick(): void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
      <p aria-live="polite" style={{ flex: "1 1 16em", minWidth: 0, margin: 0, lineHeight: theme.leading.body }}>
        {props.text}
      </p>
      <Button disabled={props.disabled} onClick={props.onPick}>
        {props.action}
      </Button>
    </div>
  );
}

/** Exported for UvttLightChoice.test.ts, which renders it to check its choices are named in one style. */
export function Options(props: {
  read: Read;
  objects: boolean;
  onObjects(v: boolean): void;
  portals: ImportOptions["portals"];
  onPortals(v: ImportOptions["portals"]): void;
  setting: ScenePreset | undefined;
  seen: PlayersSeeValue;
  like: Scene | undefined;
  onSeen(v: PlayersSeeValue): void;
  light: LightLevel;
  onLight(v: LightLevel): void;
  /** The file's proposal, while the DM's pick is still it. */
  why: LightProposal | null;
  disabled: boolean;
  /** Under Players see on a floor beside a per-player floor: a preset keeps each player's own sight (3.6). */
  perPlayerNote?: string | null;
}) {
  const portalsId = useId();
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      {props.read.info.hasObjects ? <Checkbox label="Objects block sight and movement" checked={props.objects} disabled={props.disabled} onChange={props.onObjects} /> : null}
      {props.read.info.lightPortals > 0 ? (
        <div style={{ display: "grid", gap: theme.space(1) }}>
          <span id={portalsId} style={IMPORT_CHOICE_NAME}>
            Portals that don't block light import as
          </span>
          <Segmented<ImportOptions["portals"]>
            labelledBy={portalsId}
            value={props.portals}
            disabled={props.disabled}
            onChange={props.onPortals}
            options={[
              { value: "window", label: "Windows" },
              { value: "open", label: "Open doors" },
            ]}
          />
        </div>
      ) : null}
      <NewScenePlayersSee
        kind="uvtt"
        setting={props.setting}
        value={props.seen}
        like={props.like}
        wallless={props.read.plan ? walllessFile([...props.read.plan.edges.map((e) => e.feature), ...props.read.plan.walls.map((w) => w.f)]) : false}
        disabled={props.disabled}
        onChange={props.onSeen}
      />
      {props.perPlayerNote ? <Help>{props.perPlayerNote}</Help> : null}
      <UvttLightChoice value={props.light} proposal={props.why} disabled={props.disabled} onChange={props.onLight} />
    </div>
  );
}

/**
 * A button that opens the file picker. A computer's picker offers only the
 * three extensions. A phone's or an iPad's gets no filter, since iOS greys
 * out files of a type it does not know. With `onFiles` it takes several
 * files, as New scene does for a scene of several floors
 * (docs/design/design-v1-floors.md phase 4, 9.5), and hands over every
 * file picked.
 */
export function FilePicker(props: { label: string; device: Device; disabled?: boolean; onFile(file: File): void; onFiles?(files: File[]): void }) {
  return (
    <label
      style={{
        position: "relative",
        display: "inline-grid",
        placeItems: "center",
        justifySelf: "start",
        minHeight: theme.touch,
        padding: `0 ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        fontSize: theme.font.body14,
        fontWeight: theme.weight.strong,
        cursor: props.disabled ? "default" : "pointer",
        ...buttonLook("secondary", { disabled: props.disabled }),
      }}
    >
      {props.label}
      <input
        type="file"
        accept={props.device === "computer" ? EXTENSIONS.join(",") : undefined}
        aria-label={props.label}
        // An empty title, or Chrome shows "No file chosen" on hover over the whole button.
        title=""
        disabled={props.disabled}
        multiple={props.onFiles !== undefined}
        style={{ position: "absolute", inset: 0, width: "100%", opacity: 0, cursor: props.disabled ? "default" : "pointer" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 1 && props.onFiles) props.onFiles(files);
          else if (files[0]) props.onFile(files[0]);
        }}
      />
    </label>
  );
}
