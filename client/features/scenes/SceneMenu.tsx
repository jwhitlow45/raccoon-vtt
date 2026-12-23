import { pointerWords } from "../../lib/pointerWords.ts";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { RoomState, Scene } from "#shared/model.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { Button } from "../../components/Button.tsx";
import { Dialog } from "../../components/Dialog.tsx";
import { ErrorText, Input } from "../../components/Field.tsx";
import { IconButton } from "../../components/IconButton.tsx";
import { Spinner } from "../../components/Loading.tsx";
import { Help } from "../../components/Panel.tsx";
import { LEAVE_PLAYERS_ASK, LIMITS } from "#shared/limits.ts";
import { UnsavedInput, useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useAssets, useRoomActions, useRoomStore, useRoomView } from "../../state/view.ts";
import { DUPLICATE_DEFAULTS, duplicateOp, fogHint, type DuplicateInclude } from "./duplicate.ts";
import { cleanFolderName } from "./folders.ts";
import { openMadeScene } from "./arrival.ts";
import { deleteBlocked, leavesPlayers, sceneAfterDelete } from "./afterDelete.ts";
import { SCENES_FULL } from "./floorSource.ts";
import { makeThumbnail, thumbsSlot } from "./thumbs.ts";
import { CheckRow, SceneSheet, SheetRow } from "./SceneSheet.tsx";

type Step = "menu" | "duplicate" | "folder";

/**
 * A scene's menu in the Scenes panel, opened from the more button on its row. One
 * sheet stays open through its steps, so Back and Escape always close the
 * same thing.
 */
export function SceneMenuButton(props: { scene: Scene; viewing: boolean; scenes: readonly Scene[]; folders: readonly string[] }) {
  const { scene } = props;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton ref={button} icon="more" label={`More for ${scene.name || "Untitled"}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} />
      {open ? <SceneMenu scene={scene} viewing={props.viewing} scenes={props.scenes} folders={props.folders} opener={button} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SceneMenu(props: { scene: Scene; viewing: boolean; scenes: readonly Scene[]; folders: readonly string[]; opener: RefObject<HTMLButtonElement | null>; onClose(): void }) {
  const { scene, onClose } = props;
  const [step, setStep] = useState<Step>("menu");
  const duplicate = useDuplicate(scene, onClose);
  const name = scene.name || "Untitled";
  const floors = useRoomView((s) => (s.view ? floorsOf(s.view, scene.id).length : 1));
  const full = useRoomView((s) => (s.view ? !copyFits(s.view, scene.id) : false));

  if (step === "folder") {
    return (
      <SceneSheet title={`Move ${name} to a folder`} opener={props.opener} onClose={onClose} onBack={() => setStep("menu")}>
        <FolderPicker scene={scene} folders={props.folders} onDone={onClose} />
      </SceneSheet>
    );
  }

  if (step === "duplicate") {
    return (
      <SceneSheet
        title={`Duplicate ${name}`}
        opener={props.opener}
        onClose={onClose}
        onBack={duplicate.busy ? undefined : () => setStep("menu")}
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={full} busy={duplicate.busy} onClick={duplicate.start}>
              {duplicate.busy ? "Duplicating…" : "Duplicate"}
            </Button>
          </>
        }
      >
        <div style={{ display: "grid", gap: theme.space(1) }}>
          {/* Only Duplicate sends the choices, so a swipe springs back once any changed, inside the sheet whose swipe it holds (docs/design/design-v1-sheet-swipe.md 4.5). */}
          <UnsavedInput unsaved={!duplicate.busy && duplicate.changed} />
          <Help style={{ marginBottom: theme.space(2) }}>
            The copy, {`"${name} (copy)"`}, always gets the map and its phases, the build, labels, stamps and lights{floors > 1 ? ` of each of its ${floors} floors, with their weather and sound` : ""}. Also copy:
          </Help>
          <CheckRow label="Monsters, NPCs and objects" checked={duplicate.include.creatures} disabled={duplicate.busy} onChange={(creatures) => duplicate.set({ creatures })} />
          <CheckRow
            label="Player characters"
            hint="Their tokens point at the same characters. Moving the players brings no tokens: copy them here, or place them after the move."
            checked={duplicate.include.characters}
            disabled={duplicate.busy}
            onChange={(characters) => duplicate.set({ characters })}
          />
          <CheckRow
            label="Fog"
            hint={fogHint(scene, duplicate.include.fog)}
            checked={duplicate.include.fog}
            disabled={duplicate.busy}
            onChange={(fog) => duplicate.set({ fog })}
          />
          <CheckRow label="Drawings and placed areas" checked={duplicate.include.drawings} disabled={duplicate.busy} onChange={(drawings) => duplicate.set({ drawings })} />
          {full ? <Help>{SCENES_FULL}</Help> : null}
          <ErrorText>{duplicate.error}</ErrorText>
        </div>
      </SceneSheet>
    );
  }

  return (
    <SceneSheet title={name} opener={props.opener} onClose={onClose}>
      <div style={{ display: "grid", gap: theme.space(2) }}>
        <SheetRow label="Duplicate…" hint="A copy next to this scene, with what you choose." onClick={() => setStep("duplicate")} />
        <SheetRow label="Move to folder…" hint={scene.folder === undefined ? "In no folder now." : `In ${scene.folder} now.`} onClick={() => setStep("folder")} />
        <UpdateThumbnail scene={scene} viewing={props.viewing} />
        <DeleteScene scene={scene} viewing={props.viewing} scenes={props.scenes} onDone={onClose} />
      </div>
    </SceneSheet>
  );
}

/** Whether the room has room for a copy of the scene: each floor is a scene of its own to the limit, in the room and in the copy. */
export function copyFits(view: Pick<RoomState, "scenes">, sceneId: string): boolean {
  return Object.keys(view.scenes).length + floorsOf(view, sceneId).length <= LIMITS.scenesPerRoom;
}

/**
 * Sends the duplicate and waits for the server, which copies everything in
 * one step. The button ignores taps meanwhile, so a second tap never makes
 * a second copy. Once the copy is taken it opens, under the scene loading
 * notice like any switch (design 14.7), even if the DM closed the sheet.
 */
function useDuplicate(scene: Scene, close: () => void) {
  const actions = useRoomActions();
  const store = useRoomStore();
  const scope = useRoomScope();
  const [include, setInclude] = useState<DuplicateInclude>(DUPLICATE_DEFAULTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const finish = (newSceneId: string, opened: boolean, message: string | null) => {
    if (opened) {
      close();
      openMadeScene(scope, actions, newSceneId);
      return;
    }
    if (!mounted.current) return;
    setBusy(false);
    setError(message);
  };

  const start = () => {
    if (busy) return;
    const newSceneId = actions.newId();
    setBusy(true);
    setError(null);
    const n = actions.dispatch(duplicateOp(scene.id, newSceneId, scene.name, include), {
      onAnswer: (answer) => {
        if (answer === "taken") finish(newSceneId, true, null);
        // The answer was lost with the connection. The snapshot that followed says whether the copy exists.
        else if (answer === "unknown") finish(newSceneId, store.getState().view?.scenes[newSceneId] !== undefined, "The connection dropped before the server answered, and the copy was not made. Try again.");
        else finish(newSceneId, false, "The scene was not duplicated.");
      },
    });
    if (n === null) finish(newSceneId, false, "The scene could not be duplicated.");
  };

  const changed = (Object.keys(DUPLICATE_DEFAULTS) as (keyof DuplicateInclude)[]).some((k) => include[k] !== DUPLICATE_DEFAULTS[k]);
  return { include, set: (patch: Partial<DuplicateInclude>) => setInclude((i) => ({ ...i, ...patch })), busy, error, start, changed };
}

/**
 * The folders that exist, plus a new one by name. A folder is only a name
 * on its scenes, so typing an existing name moves the scene into it.
 */
function FolderPicker(props: { scene: Scene; folders: readonly string[]; onDone(): void }) {
  const { scene } = props;
  const actions = useRoomActions();
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  // A new folder's name typed and not yet created keeps the menu from a swipe's close (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(draft.trim() !== "");
  const fieldId = useId();
  const move = (folder: string | null) => {
    if (folder !== (scene.folder ?? null)) actions.dispatch({ t: "scene.update", sceneId: scene.id, patch: { folder } });
    props.onDone();
  };
  const create = () => {
    const name = cleanFolderName(draft);
    if (name === null) setInvalid(true);
    else move(name);
  };
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      {props.folders.map((folder) => (
        <SheetRow key={folder} label={folder} hint={folder === scene.folder ? "This scene is here now." : undefined} disabled={folder === scene.folder} onClick={() => move(folder)} />
      ))}
      {scene.folder !== undefined ? <SheetRow label="No folder" hint="Back to the top of the list." onClick={() => move(null)} /> : null}
      <div style={{ display: "grid", gap: theme.space(1), marginTop: theme.space(2) }}>
        <label htmlFor={fieldId} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>
          New folder…
        </label>
        <div style={{ display: "flex", gap: theme.space(2), alignItems: "center" }}>
          <Input
            id={fieldId}
            aria-label="New folder name"
            placeholder="Act one"
            value={draft}
            maxLength={LIMITS.folderNameChars}
            onChange={(e) => {
              setDraft(e.target.value);
              setInvalid(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") create();
            }}
            style={{ flex: 1, width: 0 }}
          />
          <Button variant="primary" disabled={draft.trim() === ""} onClick={create}>
            Move
          </Button>
        </div>
        {invalid ? (
          <p role="alert" style={{ margin: 0, fontSize: theme.font.small, color: theme.color.warning }}>
            A folder name is 1 to {LIMITS.folderNameChars} characters on one line.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "Update thumbnail": a wait the DM asked for, so it says "Updating…" until
 * done and says so if it fails (docs/design/design-v1-maps-vision.md section 3.3).
 * Only the scene on screen can be drawn, since the DM's view holds no other
 * scene's build.
 */
function UpdateThumbnail(props: { scene: Scene; viewing: boolean }) {
  const { scene, viewing } = props;
  const store = useRoomStore();
  const actions = useRoomActions();
  const assets = useAssets();
  const scope = useRoomScope();
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = async () => {
    const room = store.getState().view;
    if (status === "busy" || !viewing || !room) return;
    setStatus("busy");
    let next: "done" | "failed" = "done";
    try {
      await makeThumbnail(scope.get(thumbsSlot), { store, actions, assets }, scene.id, room);
    } catch {
      next = "failed";
    }
    if (mounted.current) setStatus(next);
  };
  const busy = status === "busy";
  return (
    <>
      <SheetRow
        label={
          busy ? (
            <span style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
              <Spinner size={16} />
              Updating…
            </span>
          ) : (
            "Update thumbnail"
          )
        }
        hint={viewing ? (status === "done" ? "Updated." : "Draws this scene's map and build again.") : "Open this scene first. Only the scene on screen can be drawn."}
        disabled={!viewing}
        onClick={() => void run()}
      />
      <ErrorText>{status === "failed" ? "The thumbnail could not be updated. Check the connection and try again." : null}</ErrorText>
    </>
  );
}

/**
 * Delete with the app's two taps: the first arms the row where it stands, the
 * second deletes. The row keeps its size armed, so the second tap lands on it.
 * A tap anywhere else, or the 4 seconds ConfirmButton allows, disarms it.
 *
 * On the players' map one tap asks instead (LEAVE_PLAYERS_ASK,
 * docs/design/design-v1-player-limits.md 5.1): a yes deletes it and leaves
 * them with no map until the DM moves them, and Undo brings it back with
 * them on it. The question is a dialog of its own over the menu, so a screen
 * reader reads it once as it opens, and focus starts on Cancel, so Enter
 * keeps the map. The players can arrive while the menu is open, sent from
 * another DM device, so an armed row disarms then, and the tap that was
 * coming asks rather than deletes.
 */
function DeleteScene(props: { scene: Scene; viewing: boolean; scenes: readonly Scene[]; onDone(): void }) {
  const { scene } = props;
  const actions = useRoomActions();
  const [armed, setArmed] = useState(false);
  const [asking, setAsking] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const next = sceneAfterDelete(props.scenes, scene.id);
  const playerSceneId = useRoomView((s) => s.view?.meta.playerSceneId ?? null);
  // A scene with floors goes with all of them (docs/design/design-v1-floors.md 7.1).
  const floorKey = useRoomView((s) => (s.view ? floorsOf(s.view, scene.id).map((f) => f.id) : [scene.id]).join(","));
  const floorIds = floorKey.split(",");
  const floorCount = floorIds.length;
  const blocked = deleteBlocked(props.scenes, scene.id);
  const playersHere = leavesPlayers(scene.id, playerSceneId, floorIds);
  useEffect(() => {
    if (playersHere) setArmed(false);
  }, [playersHere]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    const away = (e: Event) => {
      if (!row.current?.contains(e.target as Node)) setArmed(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", away, true);
    };
  }, [armed]);
  const remove = (leavePlayers: boolean) => {
    if (!next) return;
    actions.dispatch(leavePlayers ? { t: "scene.delete", sceneId: scene.id, leavePlayers: true } : { t: "scene.delete", sceneId: scene.id });
    if (props.viewing) actions.switchScene(next.id);
    props.onDone();
  };
  const press = () => {
    if (!next || blocked !== null) return;
    if (playersHere) {
      setAsking(true);
      return;
    }
    if (!armed) {
      setArmed(true);
      return;
    }
    remove(false);
  };
  const name = scene.name || "Untitled";
  return (
    <div ref={row} style={{ display: "grid" }}>
      <SheetRow
        label={armed ? (floorCount > 1 ? `Delete ${name} and its ${floorCount} floors` : pointerWords("Tap again to delete")) : "Delete"}
        hint={blocked ?? (floorCount > 1 ? "Removes every floor with its tokens, drawings, build and fog too." : "Removes its tokens, drawings, build and fog too.")}
        danger={armed ? "armed" : "rest"}
        disabled={!next}
        onClick={press}
      />
      {asking ? <LeavePlayersAsk title={floorCount > 1 ? `Delete ${name} and its ${floorCount} floors` : `Delete ${name}`} onCancel={() => setAsking(false)} onDelete={() => remove(true)} /> : null}
    </div>
  );
}

/**
 * The question before the players' map goes (LEAVE_PLAYERS_ASK). The dialog
 * takes the first focus as it opens, which reads its name. Cancel takes it
 * next, once the dialog is open, and carries the question as its
 * description, so a screen reader hears the question once and Enter keeps
 * the map.
 */
function LeavePlayersAsk(props: { title: string; onCancel(): void; onDelete(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const words = useId();
  // A passive effect, so it runs after the dialog's own layout effect has opened it: a closed dialog's button takes no focus.
  useEffect(() => cancel.current?.focus({ preventScroll: true }), []);
  return (
    <Dialog
      title={props.title}
      phone="sheet"
      width="sm"
      onClose={props.onCancel}
      footer={
        <>
          {/* Each fills the line it stands on, so the pair wrapped on a narrow phone keeps one edge (docs/design/design-v1-polish.md R6). */}
          <Button ref={cancel} aria-describedby={words} style={{ flex: "1 1 auto" }} onClick={props.onCancel}>
            Cancel
          </Button>
          <Button variant="danger" style={{ flex: "1 1 auto" }} onClick={props.onDelete}>
            Delete
          </Button>
        </>
      }
    >
      <p id={words} style={{ margin: 0, overflowWrap: "anywhere" }}>
        {LEAVE_PLAYERS_ASK}
      </p>
    </Dialog>
  );
}
